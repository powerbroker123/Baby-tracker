import * as core from './core.js';
import * as plan from './schedule.js';
import * as store from './store.js';
import * as sync from './sync.js';

const { KINDS, kindOf, isRunning, isTimed } = core;
const $ = (id) => document.getElementById(id);
const sheet = $('sheet');

let all = store.getEntries(); // everything saved
let entries = all.filter(core.isLog); // the newborn's log
let settings = store.getSettings();
let view = 'home';

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// ---------- Saving and undo ----------
let undoList = null;
let toastTimer;

function toast(text, canUndo) {
  $('toast-text').textContent = text;
  $('undo').hidden = !canUndo;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; undoList = null; }, 10000);
}

// Every change goes through here, so every change can be undone.
function commit(changed, message) {
  const before = changed.map((e) => all.find((x) => x.id === e.id) || { ...e, deleted: true });
  if (!save(changed)) return false;
  undoList = before;
  toast(message, true);
  return true;
}

function save(changed) {
  try {
    store.putEntries(changed);
  } catch {
    toast("Couldn't save. Your phone's storage may be full.", false);
    return false;
  }
  refresh();
  sync.push();
  return true;
}

$('undo').onclick = () => {
  if (undoList && save(undoList)) {
    undoList = null;
    toast('Undone', false);
  }
};

const make = (kind, extra = {}) =>
  ({ id: store.newId(), start: Date.now(), end: null, ...KINDS[kind].fields, ...extra });

// ---------- Logging ----------
const summary = () => core.summarize(entries, Date.now());

function logDiaper(kind) {
  const entry = make(kind);
  if (commit([entry], `${KINDS[kind].label} saved, ${clock(entry.start)}`) && entry.poop) openPoop(entry);
}

function stop(entry) {
  const end = Math.max(Date.now(), entry.start);
  const name = KINDS[kindOf(entry)].label;
  commit([{ ...entry, end }], `${name} stopped, ${core.formatSpan(end - entry.start)}`);
}

function toggleNap() {
  const running = summary().napRunning;
  if (running) stop(running);
  else commit([make('nap')], `Nap started, ${clock(Date.now())}`);
}

// Starting a feed ends the nursing timer that was running, if any.
function startFeed(kind, extra, message) {
  const now = Date.now();
  const running = summary().nursingRunning;
  const changes = [make(kind, { start: now, ...extra })];
  if (running) changes.push({ ...running, end: Math.max(now, running.start) });
  commit(changes, message);
}

// A shaky double tap must not log twice or stop a timer that just started.
const lastTap = {};
$('pad').onclick = (ev) => {
  const act = ev.target.closest('button')?.dataset.act;
  if (!act || Date.now() - (lastTap[act] || 0) < 700) return;
  lastTap[act] = Date.now();
  if (act === 'feed') openFeed();
  else if (act === 'nap') toggleNap();
  else logDiaper(act);
};

// ---------- Pop-up sheets ----------
function openSheet(html) {
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  sheet.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => sheet.close(); });
}
sheet.addEventListener('click', (ev) => { if (ev.target === sheet) sheet.close(); });

// Consistency and color buttons. Tapping the picked one again clears it.
function pickers(box, picked, onPick) {
  const group = (name, title, options) => `<fieldset class="picks"><legend>${title}</legend>${
    Object.entries(options).map(([value, label]) => `<button type="button" data-pick="${name}" data-value="${value}">${
      name === 'color' ? `<i class="swatch ${value}"></i>` : ''}${label}</button>`).join('')}</fieldset>`;
  box.innerHTML = `${group('consistency', 'Consistency', core.CONSISTENCIES)}${group('color', 'Color', core.COLORS)}
    <p class="warning" role="status"></p>`;
  const show = () => {
    box.querySelectorAll('[data-pick]').forEach((b) =>
      b.setAttribute('aria-pressed', picked[b.dataset.pick] === b.dataset.value));
    box.querySelector('.warning').textContent = core.colorWarning(picked.color);
  };
  box.onclick = (ev) => {
    const b = ev.target.closest('[data-pick]');
    if (!b) return;
    const { pick, value } = b.dataset;
    picked[pick] = picked[pick] === value ? null : value;
    show();
    onPick?.();
  };
  show();
}

// The poop is already saved. Each pick is saved as it is tapped, so closing
// this any way at all loses nothing. Undo afterwards removes the whole diaper.
function openPoop(entry) {
  const undoWhole = undoList;
  const label = KINDS[kindOf(entry)].label;
  const picked = { consistency: null, color: null };
  let saved = true;
  clearTimeout(toastTimer);
  openSheet(`<h2>${label} saved. Add details?</h2><div id="picks"></div>
    <div class="row"><button class="strong" id="poop-done" data-close>Skip</button></div>`);
  pickers($('picks'), picked, () => {
    saved = save([{ ...entry, ...picked }]);
    $('poop-done').textContent = picked.consistency || picked.color ? 'Done' : 'Skip';
  });
  sheet.addEventListener('close', () => {
    if (!saved) return;
    undoList = undoWhole;
    const note = core.poopNote({ ...entry, ...picked });
    toast(`${label} saved, ${note || clock(entry.start)}`, true);
  }, { once: true });
}

function openFeed() {
  const running = summary().nursingRunning;
  const nursed = core.visible(entries)
    .filter((e) => ['left', 'right'].includes(kindOf(e)))
    .sort((a, b) => b.start - a.start)[0];
  const side = (kind, name) => {
    const on = running && kindOf(running) === kind;
    const note = on ? 'Tap to stop' : running ? 'Switch to this side'
      : nursed && kindOf(nursed) === kind ? 'Used last' : 'Start timer';
    return `<button data-feed="${kind}">${on ? `Stop ${name.toLowerCase()}` : name}<small>${note}</small></button>`;
  };
  openSheet(`<h2>Feed</h2><div class="choices">${side('left', 'Left')}${side('right', 'Right')}
    <button class="full" data-feed="bottle">Bottle<small>Choose an amount</small></button></div>
    <div class="row"><button id="past-feed">Forgot to start the timer?</button></div>
    <div class="row"><button data-close>Cancel</button></div>`);
  $('past-feed').onclick = openPastNursing;
  sheet.querySelectorAll('[data-feed]').forEach((b) => {
    b.onclick = () => {
      const kind = b.dataset.feed;
      if (kind === 'bottle') return openBottle();
      sheet.close();
      if (running && kindOf(running) === kind) stop(running);
      else startFeed(kind, {}, `${KINDS[kind].label} started, ${clock(Date.now())}`);
    };
  });
}

// For a nursing nobody timed: minutes on each side and when it finished.
function openPastNursing() {
  const opened = Date.now();
  const endText = core.toInput(opened);
  const side = (name, label) => `<li><span>${label}</span>
    <button type="button" data-side="${name}" data-by="-5" aria-label="5 minutes less, ${label}">−</button>
    <input name="${name}" type="text" inputmode="numeric" maxlength="3" value="0" aria-label="${label} minutes">
    <button type="button" data-side="${name}" data-by="5" aria-label="5 minutes more, ${label}">+</button></li>`;
  openSheet(`<h2>Add a past nursing</h2><form id="past" novalidate>
    <p class="group-title">Minutes on each side</p>
    <ul class="lengths">${side('left', 'Left')}${side('right', 'Right')}</ul>
    <fieldset class="seg" id="first-side"><legend>Which side was first?</legend>
      <label><input type="radio" name="first" value="left" checked><span>Left</span></label>
      <label><input type="radio" name="first" value="right"><span>Right</span></label></fieldset>
    <label class="field"><span>Finished at</span><input type="datetime-local" name="end" value="${endText}"></label>
    <p class="hint" id="past-note"></p>
    <p class="error" id="problem" role="alert"></p>
    <div class="row"><button type="button" data-close>Cancel</button><button class="strong">Save</button></div></form>`);
  const form = $('past');
  const f = form.elements;
  const read = () => {
    const minutes = (v) => (v.trim() === '' ? 0 : /^\d+$/.test(v.trim()) ? Number(v) : NaN);
    return {
      left: minutes(f.left.value),
      right: minutes(f.right.value),
      end: f.end.value === endText ? opened : new Date(f.end.value).getTime(),
    };
  };
  const show = () => {
    const { left, right, end } = read();
    $('problem').textContent = '';
    $('first-side').hidden = !(left > 0 && right > 0);
    const total = left + right;
    $('past-note').textContent = total > 0 && Number.isFinite(end)
      ? `Started ${clock(end - total * core.MIN)}, ${core.formatSpan(total * core.MIN)} in total.`
      : 'Still nursing? Start the timer instead, then tap its time to correct the start.';
  };
  form.oninput = show;
  form.onclick = (ev) => {
    const { side: name, by } = ev.target.closest('[data-side]')?.dataset ?? {};
    if (!name) return;
    f[name].value = Math.min(180, Math.max(0, (read()[name] || 0) + Number(by)));
    show();
  };
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const now = Date.now();
    const { left, right, end } = read();
    const say = (text) => { $('problem').textContent = text; };
    if (!(left <= 180 && right <= 180)) return say('Enter whole minutes, up to 180 a side.');
    if (left + right === 0) return say('Enter the minutes for at least one side.');
    const made = core.pastNursing(left, right, f.first.value, end)
      .map((s) => make(s.kind, { start: s.start, end: s.end }));
    const problem = made.map((e) => core.problemWith(e, entries, now)).find(Boolean);
    if (problem) return say(problem);
    const clash = core.nursingBetween(entries, made[0].start, end, now);
    if (clash) {
      return say(core.isRunning(clash) ? 'A nursing timer is running. Tap its time on Home to correct the start.'
        : `This overlaps a feed already saved at ${clock(clash.start)}. You can change that one in History.`);
    }
    sheet.close();
    const parts = made.map((e) => `${e.method} ${core.formatSpan(e.end - e.start)}`).join(', ');
    commit(made, `Nursing added: ${parts}`);
  };
  show();
}

const lastBottleMl = () => core.visible(entries)
  .filter((e) => kindOf(e) === 'bottle').sort((a, b) => b.start - a.start)[0]?.ml;

function openBottle() {
  const { unit } = settings;
  const step = unit === 'oz' ? 0.5 : 10;
  let amount = core.toUnit(lastBottleMl() ?? core.fromUnit(unit === 'oz' ? 3 : 90, unit), unit);
  openSheet(`<h2>Bottle</h2>
    <div class="stepper"><button id="less" aria-label="Less">−</button><output id="amount"></output><button id="more" aria-label="More">+</button></div>
    <div class="row"><button data-close>Cancel</button><button class="strong" id="save-bottle">Save</button></div>`);
  const show = () => { $('amount').textContent = `${amount} ${unit}`; };
  const change = (by) => {
    amount = Math.max(step, Math.round((amount + by) * 10) / 10);
    show();
  };
  $('less').onclick = () => change(-step);
  $('more').onclick = () => change(step);
  $('save-bottle').onclick = () => {
    sheet.close();
    startFeed('bottle', { ml: core.fromUnit(amount, unit) }, `Bottle saved, ${amount} ${unit}`);
  };
  show();
}

// Used for both adding (no entry) and editing.
function openEditor(entry) {
  const now = Date.now();
  const { unit } = settings;
  const kind = entry ? kindOf(entry) : 'pee';
  const startText = core.toInput(entry ? entry.start : now);
  const endText = core.toInput(entry?.end ?? now);
  const amountText = String(core.toUnit(entry?.ml ?? lastBottleMl() ?? core.fromUnit(3, 'oz'), unit));
  const short = { left: 'Left', right: 'Right' };

  openSheet(`<h2>${entry ? 'Edit entry' : 'Add entry'}</h2><form id="editor" novalidate>
    <fieldset class="seg"><legend>What</legend>${Object.keys(KINDS).map((k) =>
      `<label><input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span>${short[k] || KINDS[k].label}</span></label>`).join('')}</fieldset>
    <div id="picks"></div>
    <label class="field"><span id="start-label">Time</span><input type="datetime-local" name="start" value="${startText}"></label>
    <label class="field" id="end-field"><span>End</span><input type="datetime-local" name="end" value="${endText}"></label>
    <label class="check" id="going-field"><input type="checkbox" name="going" ${entry && isRunning(entry) ? 'checked' : ''}>Still going</label>
    <label class="field" id="amount-field"><span>Amount (${unit})</span><input name="amount" type="text" inputmode="decimal" autocomplete="off" value="${amountText}"></label>
    <p class="error" id="problem" role="alert"></p>
    <div class="row"><button type="button" data-close>Cancel</button><button class="strong">Save</button></div>
    ${entry ? '<div class="row"><button type="button" class="danger" id="delete">Delete entry</button></div>' : ''}
  </form>`);

  const form = $('editor');
  const f = form.elements;
  const picked = { consistency: entry?.consistency ?? null, color: entry?.color ?? null };
  pickers($('picks'), picked);
  const layout = () => {
    $('picks').hidden = !KINDS[f.kind.value].fields.poop;
    const timed = isTimed(f.kind.value);
    $('start-label').textContent = timed ? 'Start' : 'Time';
    $('going-field').hidden = !timed;
    $('end-field').hidden = !timed || f.going.checked;
    $('amount-field').hidden = f.kind.value !== 'bottle';
  };
  form.onchange = () => { $('problem').textContent = ''; layout(); };
  layout();

  form.onsubmit = (ev) => {
    ev.preventDefault();
    const kindNow = f.kind.value;
    // The picker drops seconds, so keep the exact time unless it was changed.
    const read = (input, original, text) =>
      (original != null && input.value === text ? original : new Date(input.value).getTime());
    const amount = f.amount.value === amountText && entry?.ml
      ? entry.ml : core.fromUnit(Number(f.amount.value.replace(',', '.')), unit);
    const next = {
      id: entry?.id ?? store.newId(),
      ...KINDS[kindNow].fields,
      start: read(f.start, entry?.start, startText),
      end: isTimed(kindNow) && !f.going.checked ? read(f.end, entry?.end, endText) : null,
      ...(kindNow === 'bottle' && { ml: amount }),
      ...(KINDS[kindNow].fields.poop && picked),
    };
    // Same minute for start and end, where only one side kept its seconds.
    if (next.end != null && next.end < next.start && f.start.value === f.end.value) next.end = next.start;
    const problem = core.problemWith(next, entries, Date.now());
    if (problem) { $('problem').textContent = problem; return; }
    sheet.close();
    commit([next], entry ? 'Entry changed' : `${KINDS[kindNow].label} added`);
  };
  if (entry) {
    $('delete').onclick = () => {
      sheet.close();
      commit([{ ...entry, deleted: true }], 'Entry deleted');
    };
  }
}

// ---------- Drawing the screen ----------
const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

// Runs every second. It only changes text, so it never disturbs a tap.
function tick() {
  const now = Date.now();
  const s = core.summarize(entries, now);
  const since = (t) => core.formatSpan(now - t);

  set('last-feed', s.lastFeed ? since(s.lastFeed.start) : '–');
  set('last-feed-note', s.lastFeed
    ? `${clock(s.lastFeed.start)} ${{ left: 'Left', right: 'Right', bottle: 'Bottle' }[s.lastFeed.kind]}` : 'None yet');
  set('last-diaper', s.lastDiaper ? since(s.lastDiaper.start) : '–');
  set('last-diaper-note', s.lastDiaper ? `${clock(s.lastDiaper.start)} ${KINDS[kindOf(s.lastDiaper)].label}` : 'None yet');
  set('last-nap-label', s.napRunning ? 'Asleep for' : s.lastNap ? 'Awake for' : 'Last nap');
  set('last-nap', s.napRunning ? since(s.napRunning.start) : s.lastNap ? since(s.lastNap.end) : '–');
  set('last-nap-note', s.napRunning ? `Since ${clock(s.napRunning.start)}`
    : s.lastNap ? `Slept ${core.formatSpan(s.lastNap.end - s.lastNap.start)}` : 'None yet');

  // '10h 45m' is too wide for its square at full size.
  document.querySelectorAll('.tile b').forEach((b) => b.classList.toggle('long', b.textContent.length > 6));

  set('t-pee', String(s.today.pee));
  set('t-poop', String(s.today.poop));
  set('t-feeds', String(s.today.feeds));
  set('t-bottle', core.formatAmount(s.today.bottleMl, settings.unit));
  set('t-nursing', core.formatSpan(s.today.nursingMs));
  set('t-nap', core.formatSpan(s.today.napMs));
  set('nap-label', s.napRunning ? 'Stop nap' : 'Nap');

  document.querySelectorAll('[data-since]').forEach((el) => {
    el.textContent = core.formatClock(now - Number(el.dataset.since));
  });
  drawDay();
  if (core.dayStart(now) !== drawnDay) drawHistory();
}

function drawTimers() {
  $('timers').innerHTML = entries.filter(isRunning).sort((a, b) => a.start - b.start).map((e) => {
    const k = KINDS[kindOf(e)];
    return `<div class="timer ${k.color}">
      <button class="info" data-edit="${e.id}" aria-label="Edit ${k.label} timer"><span>${k.label}, since ${clock(e.start)}</span><b data-since="${e.start}"></b></button>
      <button class="stop strong" data-stop="${e.id}" aria-label="Stop ${k.label}">Stop</button></div>`;
  }).join('');
}

let drawnDay = 0;
function drawHistory() {
  drawnDay = core.dayStart(Date.now());
  const yesterday = core.dayStart(drawnDay - 1);
  const dayName = (day) => (day === drawnDay ? 'Today' : day === yesterday ? 'Yesterday'
    : new Date(day).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }));
  if (settings.child === 'b') {
    $('history').innerHTML = days().map((d) => {
      const nap = (n) => (d[`nap${n}Start`] == null ? '' : `<small>Nap ${n}: ${clock(d[`nap${n}Start`])}${
        d[`nap${n}End`] == null ? '' : ` to ${clock(d[`nap${n}End`])}, ${core.formatSpan(d[`nap${n}End`] - d[`nap${n}Start`])}`}</small>`);
      return `<h2>${dayName(core.dayStart(d.start))}</h2><ul><li><button data-day="${d.id}"><span class="what">Woke up ${clock(d.start)}${
        nap(1)}${nap(2)}${d.bed == null ? '' : `<small>Bedtime: ${clock(d.bed)}</small>`}</span></button></li></ul>`;
    }).join('') || '<p class="hint">Nothing here yet. Enter a wake-up time on Home to start.</p>';
    return;
  }
  const byDay = new Map();
  for (const e of core.visible(entries).sort((a, b) => b.start - a.start)) {
    const day = core.dayStart(e.start);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(e);
  }
  const row = (e) => {
    const kind = kindOf(e);
    const note = kind === 'bottle' ? core.formatAmount(e.ml, settings.unit)
      : !isTimed(kind) ? core.poopNote(e) : isRunning(e) ? 'Still going'
        : `${core.formatSpan(e.end - e.start)}, until ${clock(e.end)}`;
    return `<li><button data-edit="${e.id}"><span class="dot ${KINDS[kind].color}"></span>
      <span class="what">${KINDS[kind].label}${note && `<small>${note}</small>`}</span><time>${clock(e.start)}</time></button></li>`;
  };
  $('history').innerHTML = byDay.size
    ? [...byDay].map(([day, list]) => `<h2>${dayName(day)}</h2><ul>${list.map(row).join('')}</ul>`).join('')
    : '<p class="hint">Nothing here yet. Tap a button on Home to log the first one.</p>';
}

function refresh() {
  all = store.getEntries();
  entries = all.filter(core.isLog);
  settings = store.getSettings();
  drawKids();
  drawTimers();
  drawHistory();
  tick();
}

document.querySelector('main').onclick = (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.day) return openDay(all.find((d) => d.id === b.dataset.day));
  const entry = entries.find((e) => e.id === (b.dataset.edit || b.dataset.stop));
  if (!entry) return;
  if (b.dataset.stop) stop(entry);
  else openEditor(entry);
};
$('add').onclick = () => openEditor(null);

document.querySelector('nav').onclick = (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  view = b.dataset.view;
  layout();
  document.querySelectorAll('nav button').forEach((x) => {
    if (x === b) x.setAttribute('aria-current', 'page');
    else x.removeAttribute('aria-current');
  });
  document.querySelector('main').scrollTop = 0;
};

// ---------- Two children ----------
// 'a' is the newborn's full log, 'b' the older child's nap plan.
function layout() {
  const b = settings.child === 'b';
  const home = view === 'home';
  for (const name of ['home', 'history', 'settings']) $(`view-${name}`).hidden = name !== view;
  $('log-header').hidden = b;
  $('timers').hidden = b;
  $('day').hidden = !b;
  $('add').hidden = b;
  $('pad').hidden = b || !home;
  $('day-pad').hidden = !b || !home;
  document.body.className = `${home ? 'home ' : ''}kid-${settings.child}`;
}

const names = () => {
  const saved = all.find((e) => e.type === 'names' && !e.deleted);
  return { a: saved?.a || 'Newborn', b: saved?.b || '10 months', saved };
};

function drawKids() {
  const { a, b, saved } = names();
  set('name-a', a);
  set('name-b', b);
  set('export', `Export ${settings.child === 'b' ? b : a} to spreadsheet`);
  document.querySelectorAll('[name=child]').forEach((x) => { x.checked = x.value === settings.child; });
  for (const k of ['a', 'b']) {
    const input = $('names').elements[k];
    if (input !== document.activeElement) input.value = saved?.[k] ?? '';
  }
  drawLengths();
  layout();
}

$('kids').onchange = (ev) => {
  try { store.putSettings({ child: ev.target.value }); } catch { /* still switches for now */ }
  settings.child = ev.target.value;
  drawKids();
  drawHistory();
  tick();
  document.querySelector('main').scrollTop = 0;
};

$('names').onsubmit = (ev) => { ev.preventDefault(); document.activeElement.blur(); };
$('names').onchange = () => {
  const f = $('names').elements;
  commit([{ id: 'names', type: 'names', start: 1, end: null, a: f.a.value.trim(), b: f.b.value.trim() }], 'Names saved');
};

const days = () => all.filter((e) => e.type === 'day' && !e.deleted).sort((a, b) => b.start - a.start);
const today = () => days().find((d) => d.id === plan.dayId(Date.now()));

const STEP_TEXT = {
  nap1Start: { next: 'Nap 1', button: 'Start nap 1', done: 'Nap 1 started' },
  nap1End: { next: 'Nap 1 so far', button: 'Woke from nap 1', done: 'Nap 1 ended' },
  nap2Start: { next: 'Nap 2', button: 'Start nap 2', done: 'Nap 2 started' },
  nap2End: { next: 'Nap 2 so far', button: 'Woke from nap 2', done: 'Nap 2 ended' },
  bed: { next: 'Bedtime', button: 'Asleep for the night', done: 'Bedtime saved' },
};

const lengths = () => {
  const saved = all.find((e) => e.type === 'plan' && !e.deleted);
  return Object.fromEntries(plan.STEPS.map((s) => [s, saved?.[s] ?? plan.PLAN[s]]));
};

function drawLengths() {
  const box = $('lengths');
  box.hidden = settings.child !== 'b';
  if (!box.firstChild) {
    box.innerHTML = `<h2 class="group-title">Wake windows and naps</h2><ul class="lengths">${plan.STEPS.map((s) => {
      const name = plan.LENGTH_NAMES[s];
      return `<li><span>${name}</span><button data-length="${s}" data-by="-1" aria-label="Shorter ${name}">−</button>
        <output id="length-${s}"></output><button data-length="${s}" data-by="1" aria-label="Longer ${name}">+</button></li>`;
    }).join('')}</ul>`;
  }
  const now = lengths();
  for (const s of plan.STEPS) set(`length-${s}`, core.formatSpan(now[s]));
}

$('lengths').onclick = (ev) => {
  const { length, by } = ev.target.closest('button')?.dataset ?? {};
  if (!length) return;
  const old = lengths();
  const next = plan.changeLength(old[length], Number(by) * plan.LENGTH_STEP);
  if (next === old[length]) return;
  commit([{ id: 'plan', type: 'plan', start: 1, end: null, ...old, [length]: next }],
    `${plan.LENGTH_NAMES[length]} is now ${core.formatSpan(next)}`);
};

let drawnPlan = null;
function drawDay() {
  const now = Date.now();
  const day = today();
  const step = day && plan.nextStep(day, now, lengths());
  $('day-earlier').hidden = Boolean(day);
  $('day-next').hidden = Boolean(day) && !step;
  set('day-next', day ? STEP_TEXT[step]?.button ?? '' : 'Woke up now');

  let html = '<p class="hint">Enter the morning wake-up time to see today\'s naps and bedtime.</p>';
  if (day) {
    const t = plan.planDay(day, now, lengths());
    const row = (label, note, when, look = '') =>
      `<li class="${look}"><button data-day="${day.id}"><span>${label}<small>${note}</small></span><span class="when">${when}</span></button></li>`;
    const nap = (n) => {
      const [from, to] = [`nap${n}Start`, `nap${n}End`];
      const note = plan.napping(day) === to ? 'Napping now'
        : day[from] == null ? `Planned, ${core.formatSpan(t[to] - t[from])}` : `Slept ${core.formatSpan(t[to] - t[from])}`;
      return row(`Nap ${n}`, note, `${clock(t[from])} to ${clock(t[to])}`);
    };
    // From waking up to the next sleep. 'from' is the wake-up, 'to' the sleep.
    const awake = (n, from, to) => {
      const [a, b] = [from === 'start' ? day.start : t[from], t[to]];
      const note = day[from] != null && day[to] != null ? `Awake ${core.formatSpan(b - a)}`
        : step === to && now >= a ? 'Awake now' : `Planned, ${core.formatSpan(b - a)}`;
      return row(`Wake window ${n}`, note, `${clock(a)} to ${clock(b)}`, 'awake');
    };
    let headline;
    if (!step) headline = '<span>Asleep for the night</span><b>Good night</b>';
    else if (plan.napping(day)) {
      headline = `<span>${STEP_TEXT[step].next}</span><b>${core.formatSpan(now - day[step.replace('End', 'Start')])}</b><span>Planned wake-up ${clock(t[step])}</span>`;
    } else {
      const left = t[step] - now;
      headline = `<span>${STEP_TEXT[step].next} at ${clock(t[step])}</span><b>${
        left >= core.MIN ? `in ${core.formatSpan(left)}` : left > -core.MIN ? 'Now' : `${core.formatSpan(-left)} ago`}</b>`;
    }
    html = `<div class="next">${headline}</div><ul class="plan">${row('Woke up', 'Tap to change', clock(day.start))}${awake(1, 'start', 'nap1Start')}${nap(1)}${
      awake(2, 'nap1End', 'nap2Start')}${nap(2)}${awake(3, 'nap2End', 'bed')}${
      row('Bedtime', day.bed == null ? 'Planned' : 'Done', clock(t.bed))}</ul>`;
  }
  // Redraw only when something changed, so a tap is never interrupted.
  if (html !== drawnPlan) $('day').innerHTML = drawnPlan = html;
}

$('day-next').onclick = () => {
  if (Date.now() - (lastTap.day || 0) < 700) return;
  lastTap.day = Date.now();
  const now = lastTap.day - (lastTap.day % core.MIN); // whole minutes, so lengths match the times shown
  const day = today();
  if (!day) return commit([plan.blankDay(now)], `Woke up, ${clock(now)}`);
  const step = plan.nextStep(day, now, lengths());
  if (step) commit([{ ...day, [step]: now }], `${STEP_TEXT[step].done}, ${clock(now)}`);
};
$('day-earlier').onclick = () => openDay(null);

function openDay(day) {
  const base = day ?? plan.blankDay(Date.now());
  const text = (t) => (t == null ? '' : core.toInput(t).slice(11));
  const field = (key, label) =>
    `<label class="field"><span>${label}</span><input type="time" name="${key}" value="${text(base[key])}"></label>`;
  openSheet(`<h2>${day ? 'Edit day' : 'Wake-up time'}</h2><form id="day-form" novalidate>
    ${field('start', 'Woke up')}
    ${day ? `<div class="pair">${field('nap1Start', 'Nap 1 start')}${field('nap1End', 'Nap 1 end')}${
      field('nap2Start', 'Nap 2 start')}${field('nap2End', 'Nap 2 end')}</div>${field('bed', 'Bedtime')}
      <p class="hint">Leave a time empty to use the plan.</p>` : ''}
    <p class="error" id="problem" role="alert"></p>
    <div class="row"><button type="button" data-close>Cancel</button><button class="strong">Save</button></div>
    ${day ? '<div class="row"><button type="button" class="danger" id="delete">Delete day</button></div>' : ''}</form>`);
  const f = $('day-form').elements;
  $('day-form').onchange = () => { $('problem').textContent = ''; };
  $('day-form').onsubmit = (ev) => {
    ev.preventDefault();
    const next = { ...base };
    for (const key of day ? ['start', ...plan.STEPS] : ['start']) {
      const value = f[key].value;
      if (value === text(base[key])) continue; // unchanged, so keep the exact time
      if (!value) { next[key] = null; continue; }
      const [h, m] = value.split(':').map(Number);
      const at = new Date(base.start);
      at.setHours(h, m, 0, 0);
      // A bedtime in the small hours belongs to the night after.
      if (key === 'bed' && next.start != null && at.getTime() < next.start) at.setDate(at.getDate() + 1);
      next[key] = at.getTime();
    }
    const problem = next.start == null ? 'Enter the wake-up time.' : plan.problemWithDay(next, Date.now());
    if (problem) { $('problem').textContent = problem; return; }
    sheet.close();
    commit([next], day ? 'Day changed' : `Woke up, ${clock(next.start)}`);
  };
  if (day) {
    $('delete').onclick = () => {
      sheet.close();
      commit([{ ...day, deleted: true }], 'Day deleted');
    };
  }
}

// ---------- Settings ----------
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}
systemDark.addEventListener('change', applyTheme);

for (const name of ['theme', 'unit']) {
  document.querySelectorAll(`input[name="${name}"]`).forEach((input) => {
    input.checked = input.value === settings[name];
    input.onchange = () => {
      try { store.putSettings({ [name]: input.value }); } catch { toast("Couldn't save that setting.", false); }
      refresh();
      applyTheme();
    };
  });
}

$('export').onclick = async () => {
  const b = settings.child === 'b';
  if (!(b ? days() : core.visible(entries)).length) return toast('Nothing to export yet', false);
  const name = `baby-tracker-${b ? 'naps-' : ''}${core.fileDate(Date.now())}.csv`;
  const file = new File([b ? plan.daysToCSV(days()) : core.toCSV(entries)], name, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // closed the share menu
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};

// ---------- Two phones ----------
function drawSync() {
  const s = sync.status();
  const waiting = s.waiting === 1 ? '1 change' : `${s.waiting} changes`;
  set('sync-note', !s.on ? '' : s.ok ? 'Synced' : s.waiting ? 'Not synced yet' : !navigator.onLine ? 'Offline' : s.problem ? 'Not connected' : 'Connecting…');
  const box = $('sync-box');
  const mode = s.on ? 'on' : 'off';
  if (box.dataset.mode !== mode) {
    box.dataset.mode = mode;
    box.innerHTML = s.on
      ? `<h2>Two phones</h2><p id="sync-status" role="status"></p>
        <div class="row"><button id="show-code">Show code</button><button id="stop-sync">Stop syncing</button></div>`
      : `<h2>Two phones</h2><div class="row"><button id="share-log">Share this log</button><button id="join-log">Join with a code</button></div>
        <p class="hint">Entries are saved only on this phone. Deleting the app deletes them, so export a copy now and then.</p>`;
  }
  if (s.on) {
    set('sync-status', s.ok ? 'Synced. This phone is up to date.'
      : [!navigator.onLine ? 'No internet right now.' : s.problem ?? 'Connecting…', s.waiting ? `${waiting} waiting to send. Saved safely on this phone.` : ''].join(' ').trim());
  }
}

$('sync-box').onclick = (ev) => {
  const id = ev.target.closest('button')?.id;
  if (id === 'share-log') openShare();
  if (id === 'join-log') openJoin();
  if (id === 'show-code') openCode(sync.code());
  if (id === 'stop-sync') openStop();
};

// Runs something that needs the internet, showing any trouble in the sheet.
async function online(button, work) {
  button.disabled = true;
  $('problem').textContent = '';
  let problem;
  try { problem = await work(); } catch (err) { problem = `${sync.explain(err)} Try again.`; }
  button.disabled = false;
  if (problem && $('problem')) $('problem').textContent = problem;
}

function openShare() {
  openSheet(`<h2>Share this log</h2>
    <p>This makes a private code for the other phone. Entries are scrambled before they go online, and only phones with the code can read them.</p>
    <p class="error" id="problem" role="alert"></p>
    <div class="row"><button data-close>Cancel</button><button class="strong" id="make-code">Make a code</button></div>`);
  $('make-code').onclick = (ev) => online(ev.currentTarget, async () => { openCode(await sync.share()); });
}

function openCode(code) {
  const groups = code.split('-');
  openSheet(`<h2>Your private code</h2>
    <p class="code">${groups.slice(0, 4).join('-')}-<br>${groups.slice(4).join('-')}</p>
    <p>On the other phone, open Settings, then <b>Join with a code</b>. Anyone with this code can see and change the log.</p>
    <p class="hint"><b>Keep a copy somewhere besides your phones.</b> It's the only way to get the log back if you lose them.</p>
    <p class="error" id="problem" role="alert"></p>
    <div class="row"><button data-close>Close</button><button class="strong" id="send-code">Send or copy</button></div>`);
  $('send-code').onclick = async () => {
    try {
      if (navigator.share) await navigator.share({ text: code });
      else {
        await navigator.clipboard.writeText(code);
        $('send-code').textContent = 'Copied';
      }
    } catch (err) {
      if (err.name !== 'AbortError') $('problem').textContent = "Couldn't send it. Press and hold the code to copy it.";
    }
  };
}

function openJoin() {
  openSheet(`<h2>Join with a code</h2><form id="join" novalidate>
    <p>Anything already logged on this phone is added to the shared log.</p><br>
    <label class="field"><span>Private code</span><input name="code" type="text" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>
    <p class="error" id="problem" role="alert"></p>
    <div class="row"><button type="button" data-close>Cancel</button><button class="strong" id="join-go">Join</button></div></form>`);
  $('join').onsubmit = (ev) => {
    ev.preventDefault();
    online($('join-go'), async () => {
      const problem = await sync.join($('join').elements.code.value);
      if (!problem) { sheet.close(); toast('Connected to the shared log', false); }
      return problem;
    });
  };
}

function openStop() {
  openSheet(`<h2>Stop syncing?</h2>
    <p>This phone keeps its entries but stops sending and receiving. The other phone isn't affected. You'll need the code to reconnect.</p>
    <div class="row"><button data-close>Keep syncing</button><button class="danger" id="stop-now">Stop syncing</button></div>`);
  $('stop-now').onclick = () => { sync.stop(); sheet.close(); };
}

// ---------- Start ----------
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
$('install').hidden = installed || !/iPhone|iPad|Android/.test(navigator.userAgent);

applyTheme();
refresh();
setInterval(() => { if (!document.hidden) tick(); }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
store.onOutsideChange(refresh);
drawSync();
sync.init({ changed: refresh, status: drawSync });
navigator.storage?.persist?.().catch(() => {});
navigator.serviceWorker?.register('sw.js').catch(() => {});
