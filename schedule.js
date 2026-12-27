// The nap plan for the older child. Pure logic, covered by tests/schedule.test.js.
//
// Each day is one entry: { id: 'day-2027-01-05', type: 'day', start: wake-up time,
//   end: null, nap1Start, nap1End, nap2Start, nap2End, bed } (null = not logged).
import { HOUR, MIN, fileDate } from './core.js';

// How long after the step before each step comes. These are the starting values;
// changes made in Settings are saved as one entry: { id: 'plan', type: 'plan', ... }.
export const PLAN = {
  nap1Start: 3 * HOUR, // awake
  nap1End: 1.5 * HOUR, // asleep
  nap2Start: 3.5 * HOUR, // awake
  nap2End: 1 * HOUR, // asleep
  bed: 4 * HOUR, // awake
};
export const STEPS = Object.keys(PLAN);
export const LENGTH_NAMES = {
  nap1Start: 'Wake window 1', nap1End: 'Nap 1', nap2Start: 'Wake window 2', nap2End: 'Nap 2', bed: 'Wake window 3',
};
export const LENGTH_STEP = 15 * MIN;
export const changeLength = (ms, by) => Math.min(12 * HOUR, Math.max(LENGTH_STEP, ms + by));

export const dayId = (t) => `day-${fileDate(t)}`;
export const blankDay = (wake) => ({
  id: dayId(wake), type: 'day', start: wake, end: null, ...Object.fromEntries(STEPS.map((s) => [s, null])),
});

// Every time of the day: what was logged where known, otherwise counted on from
// the step before. A nap still going past its planned end pushes the rest back.
export function planDay(day, now, lengths = PLAN) {
  const times = {};
  let t = day.start;
  for (const step of STEPS) {
    let next = day[step] ?? t + lengths[step];
    if (day[step] == null && step === napping(day)) next = Math.max(next, now);
    times[step] = t = next;
  }
  return times;
}

// The step that would end the nap being logged right now, or null.
export function napping(day) {
  if (day.nap1Start != null && day.nap1End == null && day.nap2Start == null && day.bed == null) return 'nap1End';
  if (day.nap2Start != null && day.nap2End == null && day.bed == null) return 'nap2End';
  return null;
}

// What happens next. Logging naps is optional: one that wasn't logged is taken
// to have gone to plan once its time has passed.
export function nextStep(day, now, lengths = PLAN) {
  if (day.bed != null) return null;
  const going = napping(day);
  if (going) return going;
  const times = planDay(day, now, lengths);
  if (day.nap1Start == null && day.nap2Start == null && now < times.nap1End) return 'nap1Start';
  if (day.nap2Start == null && now < times.nap2End) return 'nap2Start';
  return 'bed';
}

export function problemWithDay(day, now) {
  if (!Number.isFinite(day.start)) return 'Enter the wake-up time.';
  if (day.nap1End != null && day.nap1Start == null) return 'Nap 1 needs a start time.';
  if (day.nap2End != null && day.nap2Start == null) return 'Nap 2 needs a start time.';
  const logged = [day.start, ...STEPS.map((s) => day[s])].filter((t) => t != null);
  if (logged.some((t) => t > now + MIN)) return "Times can't be in the future.";
  if (logged.some((t, i) => i && t < logged[i - 1])) return 'These times are out of order.';
  return null;
}

export function daysToCSV(days) {
  const time = (t) => (t == null ? '' : new Date(t).toTimeString().slice(0, 5));
  const mins = (a, b) => (a == null || b == null ? '' : Math.round((b - a) / MIN));
  const rows = days.filter((d) => !d.deleted).sort((a, b) => a.start - b.start).map((d) => [
    fileDate(d.start), time(d.start), time(d.nap1Start), time(d.nap1End), mins(d.nap1Start, d.nap1End),
    time(d.nap2Start), time(d.nap2End), mins(d.nap2Start, d.nap2End), time(d.bed),
  ]);
  const header = ['Date', 'Woke up', 'Nap 1 start', 'Nap 1 end', 'Nap 1 minutes', 'Nap 2 start', 'Nap 2 end', 'Nap 2 minutes', 'Bedtime'];
  return '\uFEFF' + [header, ...rows].map((r) => r.join(',')).join('\r\n') + '\r\n';
}
