import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../core.js';

const at = (h, m = 0, day = 10) => new Date(2026, 2, day, h, m).getTime();
let n = 0;
const entry = (kind, start, extra = {}) =>
  ({ id: String(++n), ...c.KINDS[kind].fields, start, end: null, deleted: false, ...extra });

test('Both is one diaper with one pee and one poop', () => {
  const s = c.summarize([entry('both', at(8)), entry('pee', at(9)), entry('poop', at(23, 0, 9))], at(10));
  assert.equal(s.today.pee, 2);
  assert.equal(s.today.poop, 1);
  assert.equal(s.lastDiaper.start, at(9));
});

test('switching sides is one feed, timed from the first start', () => {
  const list = [entry('left', at(2), { end: at(2, 10) }), entry('right', at(2, 12), { end: at(2, 25) })];
  let s = c.summarize(list, at(4));
  assert.equal(s.today.feeds, 1);
  assert.equal(s.lastFeed.start, at(2));
  assert.equal(s.today.nursingMs, 23 * c.MIN);
  s = c.summarize([...list, entry('bottle', at(3, 30), { ml: 90 })], at(4));
  assert.equal(s.today.feeds, 2);
  assert.equal(s.lastFeed.start, at(3, 30));
});

test('a nap over midnight only counts the part since midnight', () => {
  const s = c.summarize([entry('nap', at(23, 0, 9), { end: at(1) })], at(3));
  assert.equal(s.today.napMs, c.HOUR);
  assert.equal(s.lastNap.end, at(1));
});

test('a running nap counts live, and the previous nap is still known', () => {
  const s = c.summarize([entry('nap', at(5), { end: at(6) }), entry('nap', at(9))], at(9, 30));
  assert.equal(s.today.napMs, 90 * c.MIN);
  assert.equal(s.napRunning.start, at(9));
  assert.equal(s.lastNap.end, at(6));
});

test('deleted entries are ignored everywhere', () => {
  const list = [entry('pee', at(8), { deleted: true }), entry('nap', at(8), { deleted: true })];
  const s = c.summarize(list, at(9));
  assert.equal(s.today.pee, 0);
  assert.equal(s.napRunning, null);
  assert.equal(c.toCSV(list).trim().split('\r\n').length, 1);
});

test('ounces survive being stored as ml', () => {
  for (let oz = 0.5; oz <= 12; oz += 0.5) assert.equal(c.toUnit(c.fromUnit(oz, 'oz'), 'oz'), oz);
});

test('a past nursing becomes back-to-back sides that count as one feed', () => {
  const sides = c.pastNursing(10, 5, 'right', at(3, 15));
  assert.deepEqual(sides, [
    { kind: 'right', start: at(3), end: at(3, 5) }, { kind: 'left', start: at(3, 5), end: at(3, 15) }]);
  const list = sides.map((s) => entry(s.kind, s.start, { end: s.end }));
  const s = c.summarize(list, at(4));
  assert.equal(s.today.feeds, 1);
  assert.equal(s.lastFeed.start, at(3));
  assert.equal(s.today.nursingMs, 15 * c.MIN);
  assert.equal(c.pastNursing(0, 5, 'left', at(3)).length, 1);
  assert.ok(c.nursingBetween(list, at(3, 10), at(3, 30), at(4)));
  assert.ok(!c.nursingBetween(list, at(3, 15), at(3, 30), at(4)));
  assert.ok(c.nursingBetween([entry('left', at(3))], at(3, 30), at(3, 40), at(4)));
});

test('bad entries are refused', () => {
  const now = at(12);
  const bad = (e, all = []) => c.problemWith(e, all, now);
  assert.equal(bad(entry('pee', at(11))), null);
  assert.ok(bad(entry('pee', at(13))));
  assert.ok(bad(entry('pee', NaN)));
  assert.ok(bad(entry('nap', at(11), { end: at(10) })));
  assert.ok(bad(entry('nap', at(11), { end: NaN })));
  assert.ok(bad(entry('bottle', at(11), { ml: NaN })));
  assert.ok(bad(entry('nap', at(11)), [entry('nap', at(10))]));
});

test('export has one row per entry, oldest first', () => {
  const rows = c.toCSV([
    entry('nap', at(9), { end: at(10, 5) }), entry('bottle', at(8), { ml: c.fromUnit(4, 'oz') }),
  ]).trim().split('\r\n');
  assert.equal(rows[1], '2026-03-10,08:00,,,Feed,Bottle,,,,4,118,,');
  assert.equal(rows[2], '2026-03-10,09:00,2026-03-10,10:05,Nap,Nap,,,65,,,,');
});

test('poop details show in notes and export, and are optional', () => {
  const full = entry('both', at(8), { consistency: 'seedy', color: 'pale' });
  assert.equal(c.poopNote(full), 'Seedy, White/gray');
  assert.equal(c.poopNote(entry('poop', at(8))), '');
  assert.match(c.toCSV([full]), /Diaper,Both,1,1,,,,Seedy,White\/gray/);
  assert.match(c.toCSV([entry('poop', at(8))]), /Diaper,Poop,0,1,,,,,\r\n/);
  for (const color of ['red', 'pale', 'black']) assert.ok(c.colorWarning(color));
  assert.equal(c.colorWarning('yellow'), '');
});
