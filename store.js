// The only file that knows where data is kept. To sync two phones later, send
// and receive entries here: for each id, keep the copy with the newest
// updatedAt. Deleted entries stay in the list (deleted: true) so that a delete
// can reach the other phone too.

const ENTRIES = 'baby-tracker:entries:v1';
const SETTINGS = 'baby-tracker:settings:v1';
const DEVICE = 'baby-tracker:device';

export function newId() {
  return crypto.randomUUID ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function deviceId() {
  let id = localStorage.getItem(DEVICE);
  if (!id) localStorage.setItem(DEVICE, (id = newId()));
  return id;
}

export function getEntries() {
  const raw = localStorage.getItem(ENTRIES);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (Array.isArray(list)) return list;
  } catch { /* handled below */ }
  // Unreadable data: set it aside rather than overwrite it.
  localStorage.setItem(`${ENTRIES}:damaged:${Date.now()}`, raw);
  localStorage.removeItem(ENTRIES);
  return [];
}

// Adds or replaces entries by id. Throws if the phone refuses to save.
export function putEntries(changed) {
  const byId = new Map(getEntries().map((e) => [e.id, e]));
  const now = Date.now();
  for (const e of changed) {
    const old = byId.get(e.id);
    byId.set(e.id, {
      ...e,
      deleted: Boolean(e.deleted),
      createdAt: old?.createdAt ?? now,
      updatedAt: Math.max(now, (old?.updatedAt ?? 0) + 1),
      deviceId: deviceId(),
    });
  }
  localStorage.setItem(ENTRIES, JSON.stringify([...byId.values()]));
}

export function getSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS)) || {}; } catch { /* use defaults */ }
  return { theme: 'auto', unit: 'oz', ...saved };
}

export function putSettings(change) {
  localStorage.setItem(SETTINGS, JSON.stringify({ ...getSettings(), ...change }));
}

// Fires when the app is also open in another tab and that one saves something.
export function onOutsideChange(fn) {
  window.addEventListener('storage', fn);
}
