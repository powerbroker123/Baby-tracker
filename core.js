// Pure logic: no screen, no storage. Everything here is covered by tests/core.test.js.
//
// An entry looks like this (all times are milliseconds since 1970, amounts are ml):
//   { id, type: 'diaper' | 'feed' | 'nap', start, end,
//     pee, poop, consistency, color,           // diapers (last two: poops only, optional)
//     method: 'left' | 'right' | 'bottle', ml, // feeds
//     createdAt, updatedAt, deleted, deviceId } // used when syncing two phones
// A nap or nursing entry whose end is null is a timer that is still running.

export const MIN = 60000;
export const HOUR = 60 * MIN;
export const ML_PER_OZ = 29.5735;
// Feeds this close together (switching sides, a bottle top-up) count as one feed.
export const SAME_FEED_GAP = 15 * MIN;

export const KINDS = {
  pee: { label: 'Pee', icon: '💧', color: 'pee', fields: { type: 'diaper', pee: true, poop: false } },
  poop: { label: 'Poop', icon: '💩', color: 'poop', fields: { type: 'diaper', pee: false, poop: true } },
  both: { label: 'Both', icon: '💧💩', color: 'both', fields: { type: 'diaper', pee: true, poop: true } },
  left: { label: 'Left breast', icon: '🤱', color: 'feed', fields: { type: 'feed', method: 'left' } },
  right: { label: 'Right breast', icon: '🤱', color: 'feed', fields: { type: 'feed', method: 'right' } },
  bottle: { label: 'Bottle', icon: '🍼', color: 'feed', fields: { type: 'feed', method: 'bottle' } },
  nap: { label: 'Nap', icon: '😴', color: 'nap', fields: { type: 'nap' } },
};

export const CONSISTENCIES = {
  watery: 'Watery', seedy: 'Seedy', soft: 'Soft', mucus: 'Mucus', firm: 'Firm', hard: 'Hard',
};
export const COLORS = {
  yellow: 'Yellow', green: 'Green', brown: 'Brown', orange: 'Orange', black: 'Black', red: 'Red', pale: 'White/gray',
};

// 'Seedy, Yellow', or '' when nothing was picked.
export const poopNote = (e) =>
  (e.poop ? [CONSISTENCIES[e.consistency], COLORS[e.color]].filter(Boolean).join(', ') : '');

export function colorWarning(color) {
  if (color === 'red') return 'Red can be blood. Call your doctor about it.';
  if (color === 'pale') return 'White or gray poop needs a prompt call to your doctor.';
  if (color === 'black') return 'Black is normal in the first few days. After that, call your doctor.';
  return '';
}

export function kindOf(e) {
  if (e.type === 'nap') return 'nap';
  if (e.type === 'feed') return e.method;
  return e.pee && e.poop ? 'both' : e.poop ? 'poop' : 'pee';
}

// The log also holds the older child's days and the children's names.
export const isLog = (e) => ['diaper', 'feed', 'nap'].includes(e.type);
export const isTimed = (kind) => kind === 'left' || kind === 'right' || kind === 'nap';
export const isRunning = (e) => !e.deleted && isTimed(kindOf(e)) && e.end == null;
export const visible = (entries) => entries.filter((e) => !e.deleted);

export function dayStart(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function finish(e, now) {
  if (isRunning(e)) return Math.max(now, e.start);
  return isTimed(kindOf(e)) ? e.end : e.start;
}

export function feedSessions(entries, now) {
  const feeds = visible(entries).filter((e) => e.type === 'feed').sort((a, b) => a.start - b.start);
  const sessions = [];
  for (const e of feeds) {
    const last = sessions[sessions.length - 1];
    if (last && e.start - last.end <= SAME_FEED_GAP) {
      last.end = Math.max(last.end, finish(e, now));
      last.kind = kindOf(e);
    } else {
      sessions.push({ start: e.start, end: finish(e, now), kind: kindOf(e) });
    }
  }
  return sessions;
}

export function summarize(entries, now) {
  const live = visible(entries);
  const today = dayStart(now);
  // Sleep or nursing that crosses midnight only counts the part since midnight.
  const timeToday = (list) =>
    list.reduce((sum, e) => sum + Math.max(0, finish(e, now) - Math.max(e.start, today)), 0);
  const latest = (list, time) => list.reduce((best, e) => (!best || time(e) > time(best) ? e : best), null);

  const diapers = live.filter((e) => e.type === 'diaper');
  const naps = live.filter((e) => e.type === 'nap');
  const sessions = feedSessions(entries, now);
  const todays = diapers.filter((e) => e.start >= today);

  return {
    lastFeed: sessions[sessions.length - 1] || null, // measured from its start
    lastDiaper: latest(diapers, (e) => e.start),
    lastNap: latest(naps.filter((e) => e.end != null), (e) => e.end), // measured from waking up
    napRunning: naps.find(isRunning) || null,
    nursingRunning: live.find((e) => e.type === 'feed' && isRunning(e)) || null,
    today: {
      pee: todays.filter((e) => e.pee).length,
      poop: todays.filter((e) => e.poop).length,
      feeds: sessions.filter((s) => s.start >= today).length,
      bottleMl: live
        .filter((e) => kindOf(e) === 'bottle' && e.start >= today)
        .reduce((sum, e) => sum + e.ml, 0),
      nursingMs: timeToday(live.filter((e) => ['left', 'right'].includes(kindOf(e)))),
      napMs: timeToday(naps),
    },
  };
}

// Turns "10 minutes left, 5 right, finished at 3:15" into one or two sides, back to back.
export function pastNursing(leftMin, rightMin, first, end) {
  const sides = [{ kind: 'left', ms: leftMin * MIN }, { kind: 'right', ms: rightMin * MIN }];
  if (first === 'right') sides.reverse();
  let start = end - (leftMin + rightMin) * MIN;
  return sides.filter((s) => s.ms > 0).map(({ kind, ms }) => {
    const side = { kind, start, end: start + ms };
    start = side.end;
    return side;
  });
}

// A nursing entry already in the log that covers part of this time, or undefined.
export const nursingBetween = (entries, from, to, now) => visible(entries).find((e) =>
  ['left', 'right'].includes(kindOf(e)) && e.start < to && finish(e, now) > from);

// ---------- Text ----------
export function formatSpan(ms) {
  const mins = Math.floor(Math.max(0, ms) / MIN);
  const h = Math.floor(mins / 60);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}

const two = (n) => String(n).padStart(2, '0');

export function formatClock(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export const toUnit = (ml, unit) => (unit === 'oz' ? Math.round((ml / ML_PER_OZ) * 10) / 10 : Math.round(ml));
export const fromUnit = (n, unit) => (unit === 'oz' ? n * ML_PER_OZ : n);
export const formatAmount = (ml, unit) => `${toUnit(ml, unit)} ${unit}`;

const isoDate = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const isoTime = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
export const fileDate = (t) => isoDate(new Date(t));

// The format <input type="datetime-local"> uses.
export function toInput(t) {
  const d = new Date(t);
  return `${isoDate(d)}T${isoTime(d)}`;
}

// ---------- Checks and export ----------
// Is this really an entry? Used on anything that arrives from outside the phone.
export function isValid(e) {
  const time = (t) => Number.isSafeInteger(t) && t > 0;
  if (!e || typeof e.id !== 'string' || !/^[0-9A-Za-z-]{1,64}$/.test(e.id)) return false;
  if (!time(e.start) || !(e.end === null || time(e.end)) || !time(e.updatedAt)) return false;
  if (typeof e.deleted !== 'boolean') return false;
  if (e.type === 'day') {
    return ['nap1Start', 'nap1End', 'nap2Start', 'nap2End', 'bed'].every((k) => e[k] === null || time(e[k]));
  }
  if (e.type === 'plan') {
    return ['nap1Start', 'nap1End', 'nap2Start', 'nap2End', 'bed'].every((k) => time(e[k]) && e[k] <= 12 * HOUR);
  }
  if (e.type === 'names') return [e.a, e.b].every((n) => typeof n === 'string' && n.length <= 20);
  if (e.type === 'diaper') return typeof e.pee === 'boolean' && typeof e.poop === 'boolean';
  if (e.type === 'feed' && e.method === 'bottle') return Number.isFinite(e.ml);
  return e.type === 'nap' || (e.type === 'feed' && ['left', 'right'].includes(e.method));
}

// Returns a message to show, or null when the entry is fine.
export function problemWith(entry, entries, now) {
  const kind = kindOf(entry);
  if (!Number.isFinite(entry.start)) return 'Pick a start time.';
  // The time picker has no seconds, so allow up to a minute.
  if (entry.start > now + MIN) return "The time can't be in the future.";
  if (kind === 'bottle' && !(entry.ml > 0)) return 'Enter an amount above zero.';
  if (!isTimed(kind)) return null;
  if (entry.end == null) {
    const clash = entries.some((e) => e.id !== entry.id && isRunning(e) && e.type === entry.type);
    return clash ? 'Another timer is already running. Stop it first.' : null;
  }
  if (!Number.isFinite(entry.end)) return 'Pick an end time.';
  if (entry.end > now + MIN) return "The end can't be in the future.";
  if (entry.end < entry.start) return 'The end is before the start.';
  if (entry.end - entry.start > 24 * HOUR) return "That's over 24 hours. Check the dates.";
  return null;
}

export function toCSV(entries) {
  const header = ['Date', 'Start time', 'End date', 'End time', 'Type', 'Detail', 'Pee', 'Poop',
    'Minutes', 'Amount (oz)', 'Amount (ml)', 'Consistency', 'Color'];
  const rows = visible(entries).sort((a, b) => a.start - b.start).map((e) => {
    const kind = kindOf(e);
    const start = new Date(e.start);
    const end = isTimed(kind) && e.end != null ? new Date(e.end) : null;
    return [
      isoDate(start), isoTime(start), end ? isoDate(end) : '', end ? isoTime(end) : '',
      { diaper: 'Diaper', feed: 'Feed', nap: 'Nap' }[e.type],
      isRunning(e) ? `${KINDS[kind].label} (still running)` : KINDS[kind].label,
      e.type === 'diaper' ? Number(e.pee) : '', e.type === 'diaper' ? Number(e.poop) : '',
      end ? Math.round((e.end - e.start) / MIN) : '',
      kind === 'bottle' ? toUnit(e.ml, 'oz') : '', kind === 'bottle' ? toUnit(e.ml, 'ml') : '',
      (e.poop && CONSISTENCIES[e.consistency]) || '', (e.poop && COLORS[e.color]) || '',
    ];
  });
  // The leading mark tells Excel the file is UTF-8.
  return '\uFEFF' + [header, ...rows].map((r) => r.join(',')).join('\r\n') + '\r\n';
}
