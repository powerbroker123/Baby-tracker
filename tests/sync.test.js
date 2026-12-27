import test from 'node:test';
import assert from 'node:assert/strict';
import { newCode, readCode, keysFrom, encrypt, decrypt } from '../crypto.js';
import { isValid } from '../core.js';

const saved = new Map();
globalThis.localStorage = {
  getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k),
};
const store = await import('../store.js');
const nap = (id, updatedAt, extra) => ({ id, type: 'nap', start: 5, end: null, deleted: false, updatedAt, ...extra });

test('codes survive messy pasting and typos are caught', async () => {
  for (let i = 0; i < 50; i++) {
    const code = await newCode();
    assert.match(code, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    assert.equal(await readCode(`Here it is:\n ${code.toLowerCase()} x`), code);
    assert.equal(await readCode(code.replace(/-/g, ' ').replace(/0/g, 'O').replace(/1/g, 'l')), code);
    const typo = (code[0] === '7' ? '8' : '7') + code.slice(1);
    assert.equal(await readCode(typo), null);
  }
  assert.equal(await readCode(''), null);
  assert.equal(await readCode('hello'), null);
});

test('only the right code can read an entry, and copies cannot be swapped', async () => {
  const a = await keysFrom(await newCode());
  const b = await keysFrom(await newCode());
  assert.match(a.family, /^[0-9a-f]{64}$/);
  assert.notEqual(a.family, b.family);
  const text = await encrypt(a.key, nap('x', 7));
  assert.ok(!atob(text).includes('nap'));
  assert.deepEqual(await decrypt(a.key, 'x', 7, text), nap('x', 7));
  await assert.rejects(decrypt(b.key, 'x', 7, text));
  await assert.rejects(decrypt(a.key, 'y', 7, text));
  await assert.rejects(decrypt(a.key, 'x', 8, text));
});

test('merging keeps the newest copy and adds what is missing', () => {
  saved.clear();
  store.mergeRemote([nap('a', 10), nap('b', 10)]);
  assert.equal(store.mergeRemote([nap('a', 9, { end: 6 })]), false);
  assert.equal(store.mergeRemote([nap('a', 10)]), false);
  assert.equal(store.mergeRemote([nap('b', 11, { deleted: true }), nap('c', 1)]), true);
  const got = Object.fromEntries(store.getEntries().map((e) => [e.id, e]));
  assert.equal(got.a.end, null);
  assert.equal(got.b.deleted, true);
  assert.equal(Object.keys(got).length, 3);
});

test('junk from outside is refused', () => {
  assert.ok(isValid(nap('a', 1)));
  assert.ok(isValid({ id: 'a', type: 'feed', method: 'bottle', ml: 90, start: 1, end: null, deleted: false, updatedAt: 1 }));
  for (const bad of [null, {}, nap('"><img>', 1), nap('a', 1, { start: '<b>' }), nap('a', 1, { type: 'x' }),
    nap('a', 1, { type: 'feed', method: 'bottle', ml: '<i>' })]) assert.ok(!isValid(bad));
});
