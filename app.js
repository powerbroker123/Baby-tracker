import * as core from './core.js';
import * as store from './store.js';
import * as sync from './sync.js';

const { KINDS, kindOf, isRunning, isTimed } = core;
const $ = (id) => document.getElementById(id);
const sheet = $('sheet');

let entries = store.getEntries();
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
  const before = changed.map((e) => entries.find((x) => x.id === e.id) || { ...e, deleted: true });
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
    <div class="row"><button data-close>Cancel</button></div>`);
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
  const days = new Map();
  for (const e of core.visible(entries).sort((a, b) => b.start - a.start)) {
    const day = core.dayStart(e.start);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(e);
  }
  const row = (e) => {
    const kind = kindOf(e);
    const note = kind === 'bottle' ? core.formatAmount(e.ml, settings.unit)
      : !isTimed(kind) ? core.poopNote(e) : isRunning(e) ? 'Still going'
        : `${core.formatSpan(e.end - e.start)}, until ${clock(e.end)}`;
    return `<li><button data-edit="${e.id}"><span class="dot ${KINDS[kind].color}"></span>
      <span class="what">${KINDS[kind].label}${note && `<small>${note}</small>`}</span><time>${clock(e.start)}</time></button></li>`;
  };
  $('history').innerHTML = days.size
    ? [...days].map(([day, list]) => `<h2>${dayName(day)}</h2><ul>${list.map(row).join('')}</ul>`).join('')
    : '<p class="hint">Nothing here yet. Tap a button on Home to log the first one.</p>';
}

function refresh() {
  entries = store.getEntries();
  settings = store.getSettings();
  drawTimers();
  drawHistory();
  tick();
}

document.querySelector('main').onclick = (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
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
  for (const name of ['home', 'history', 'settings']) $(`view-${name}`).hidden = name !== view;
  $('pad').hidden = view !== 'home';
  document.body.classList.toggle('home', view === 'home');
  document.querySelectorAll('nav button').forEach((x) => {
    if (x === b) x.setAttribute('aria-current', 'page');
    else x.removeAttribute('aria-current');
  });
  document.querySelector('main').scrollTop = 0;
};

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
  if (!core.visible(entries).length) return toast('Nothing to export yet', false);
  const name = `baby-tracker-${core.fileDate(Date.now())}.csv`;
  const file = new File([core.toCSV(entries)], name, { type: 'text/csv' });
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
