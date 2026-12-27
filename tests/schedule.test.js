import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../schedule.js';
import { isValid } from '../core.js';

const at = (h, m = 0) => new Date(2027, 0, 5, h, m).getTime();
const day = (extra) => ({ ...p.blankDay(at(7)), ...extra });

test('a 7:00 wake-up gives the planned day', () => {
  assert.deepEqual(p.planDay(day(), at(8)),
    { nap1Start: at(10), nap1End: at(11, 30), nap2Start: at(15), nap2End: at(16), bed: at(20) });
});

test('logged times move the rest of the day', () => {
  const t = p.planDay(day({ nap1Start: at(10, 15), nap1End: at(11) }), at(12));
  assert.deepEqual([t.nap2Start, t.nap2End, t.bed], [at(14, 30), at(15, 30), at(19, 30)]);
});

test('a nap that runs over pushes the rest back, a late start does not', () => {
  assert.equal(p.planDay(day({ nap1Start: at(10) }), at(12)).nap2Start, at(15, 30));
  assert.equal(p.planDay(day({ nap1Start: at(10) }), at(11)).nap2Start, at(15));
  assert.equal(p.planDay(day(), at(10, 40)).nap1Start, at(10));
});

test('the next step follows the clock when nothing is logged', () => {
  const next = (h, m, d = day()) => p.nextStep(d, at(h, m));
  assert.equal(next(8, 0), 'nap1Start');
  assert.equal(next(10, 30), 'nap1Start');
  assert.equal(next(12, 0), 'nap2Start');
  assert.equal(next(16, 30), 'bed');
  assert.equal(next(10, 30, day({ nap1Start: at(10) })), 'nap1End');
  assert.equal(next(11, 0, day({ nap1Start: at(10), nap1End: at(10, 40) })), 'nap2Start');
  assert.equal(next(15, 30, day({ nap2Start: at(15) })), 'nap2End');
  assert.equal(next(21, 0, day({ bed: at(20) })), null);
});

test('changed lengths move the plan and the next step', () => {
  const longer = { ...p.PLAN, nap1Start: 3.25 * 3600000, nap2End: 45 * 60000 };
  const t = p.planDay(day(), at(8), longer);
  assert.deepEqual([t.nap1Start, t.nap1End, t.nap2Start, t.nap2End, t.bed],
    [at(10, 15), at(11, 45), at(15, 15), at(16), at(20)]);
  assert.equal(p.nextStep(day(), at(11, 40)), 'nap2Start');
  assert.equal(p.nextStep(day(), at(11, 40), longer), 'nap1Start');
  assert.equal(p.changeLength(p.LENGTH_STEP, -p.LENGTH_STEP), p.LENGTH_STEP);
  const saved = { id: 'plan', type: 'plan', start: 1, end: null, deleted: false, updatedAt: 1, ...longer };
  assert.ok(isValid(saved));
  assert.ok(!isValid({ ...saved, bed: 0 }));
});

test('bad days are refused', () => {
  assert.equal(p.problemWithDay(day({ nap1Start: at(10), nap1End: at(11) }), at(12)), null);
  assert.ok(p.problemWithDay(day({ nap1Start: at(6) }), at(12)));
  assert.ok(p.problemWithDay(day({ nap1End: at(11) }), at(12)));
  assert.ok(p.problemWithDay(day({ nap1Start: at(13) }), at(12)));
});

test('days pass the sync check and export', () => {
  assert.ok(isValid({ ...day(), deleted: false, updatedAt: 1 }));
  assert.ok(!isValid({ ...day({ bed: '<b>' }), deleted: false, updatedAt: 1 }));
  assert.match(p.daysToCSV([day({ nap1Start: at(10), nap1End: at(11, 30) })]), /2027-01-05,07:00,10:00,11:30,90,,,,\r\n/);
});
