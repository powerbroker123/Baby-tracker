// Keeps two phones' logs the same. The phone's own copy (store.js) always comes
// first; this sends what the server lacks and merges in what the other phone
// did. For each entry, the copy with the newest updatedAt wins.
import * as store from './store.js';
import { isValid } from './core.js';
import { newCode, readCode, keysFrom, encrypt, decrypt } from './crypto.js';
import { config, emulator } from './firebase-config.js';

// Raise this whenever the app learns a new type of entry. A phone running an
// older version skips types it doesn't know; after updating, it reads the
// shared log from the start once and picks up what it skipped.
const FORMAT = 3;
const RETRY = 20000;
const PATIENCE = 20000;
// Re-read a little on each connection, in case server times arrive out of order.
const OVERLAP = 5 * 60000;

let notify = { changed() {}, status() {} };
let session = null; // { family, key, live, problem, stopListening }
let connection = null;
let pushing = null;
let pushAgain = false;
let hiddenAt = 0;

export function init(callbacks) {
  notify = callbacks;
  window.addEventListener('online', wake);
  window.addEventListener('offline', () => { if (session) { session.live = false; notify.status(); } });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake();
    else { hiddenAt = Date.now(); unlisten(); }
  });
  setInterval(() => {
    if (!document.hidden && session && (session.problem || pending().length || !session.stopListening)) wake();
  }, RETRY);
  start();
}

export const code = () => store.getSync().code ?? null;

function pending() {
  const { sent = {} } = store.getSync();
  return store.getEntries().filter((e) => sent[e.id] !== e.updatedAt);
}

export function status() {
  if (!code()) return { on: false };
  return {
    on: true,
    waiting: pending().length,
    problem: session?.problem ?? null,
    ok: Boolean(session?.live && !session.problem && navigator.onLine && !pending().length),
  };
}

// ---------- Connecting ----------
function patiently(promise) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'unavailable' })), PATIENCE);
  })]).finally(() => clearTimeout(timer));
}

function connect() {
  connection ??= (async () => {
    const fb = await import('./vendor/firebase.js');
    const app = fb.initializeApp(config);
    const auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
    const db = fb.initializeFirestore(app, {});
    if (emulator) {
      fb.connectAuthEmulator(auth, emulator.auth, { disableWarnings: true });
      fb.connectFirestoreEmulator(db, emulator.host, emulator.port);
    }
    return { fb, auth, db };
  })().catch((err) => { connection = null; throw err; });
  return connection;
}

async function signedIn() {
  const c = await connect();
  await c.auth.authStateReady();
  if (!c.auth.currentUser) await c.fb.signInAnonymously(c.auth);
  return c;
}

export function explain(err) {
  const c = String(err?.code ?? '');
  if (c.includes('resource-exhausted')) return "Today's free limit is used up. Syncing resumes tomorrow.";
  if (c.includes('permission-denied')) return 'The online database refused. Its rules may need setting up.';
  if (/unavailable|network|deadline|timed/.test(c) || !navigator.onLine) return "Can't reach the internet.";
  return `Something went wrong${c ? ` (${c})` : ''}.`;
}

function failed(s, err) {
  if (s !== session) return;
  console.warn('sync', err);
  s.problem = explain(err);
  notify.status();
}

async function start() {
  const saved = code();
  if (!saved) return;
  if (store.getSync().format !== FORMAT) store.putSync({ ...store.getSync(), format: FORMAT, seen: 0 });
  const s = { ...(await keysFrom(saved)), live: false, problem: null, stopListening: null };
  if (saved !== code()) return;
  session = s;
  notify.status();
  await wake();
}

async function wake() {
  const s = session;
  if (!s) return;
  try {
    const { fb, db } = await patiently(signedIn());
    // iPhones can leave a dead connection behind after a sleep, so start afresh.
    if (hiddenAt && Date.now() - hiddenAt > 30000) {
      hiddenAt = 0;
      await fb.disableNetwork(db);
      await fb.enableNetwork(db);
    }
    if (s !== session) return;
    s.problem = null;
    if (!document.hidden) listen(s, fb, db);
  } catch (err) {
    return failed(s, err);
  }
  push();
}

// ---------- Receiving ----------
function unlisten() {
  if (!session?.stopListening) return;
  session.stopListening();
  session.stopListening = null;
  session.live = false;
}

function listen(s, fb, db) {
  if (s.stopListening) return;
  const since = fb.Timestamp.fromMillis(Math.max(0, (store.getSync().seen ?? 0) - OVERLAP));
  const entries = fb.query(fb.collection(db, 'families', s.family, 'entries'), fb.where('t', '>', since), fb.orderBy('t'));
  let queue = Promise.resolve();
  const stop = fb.onSnapshot(entries, { includeMetadataChanges: true }, (snap) => {
    const docs = snap.docChanges().filter((c) => c.type !== 'removed').map((c) => c.doc);
    queue = queue.then(async () => {
      if (docs.length) await receive(s, docs);
      if (s !== session) return;
      // Only move the bookmark after a complete answer from the server has been
      // saved, or a phone that was offline for a while could skip entries.
      if (docs.length && !snap.metadata.fromCache) {
        store.markSent([], Math.max(store.getSync().seen ?? 0, ...docs.map((d) => d.data().t?.toMillis() ?? 0)));
      }
      if (s.stopListening !== stop) return;
      s.live = !snap.metadata.fromCache;
      if (s.live) s.problem = null;
      notify.status();
    }).catch((err) => failed(s, err));
  }, (err) => {
    if (s.stopListening === stop) { s.stopListening = null; s.live = false; }
    failed(s, err);
  });
  s.stopListening = stop;
}

async function open(s, id, data) {
  try {
    const entry = await decrypt(s.key, id, data.u, data.v);
    return entry.id === id && entry.updatedAt === data.u && isValid(entry) ? entry : null;
  } catch {
    return null; // damaged, or not written by one of our phones
  }
}

async function receive(s, docs) {
  const opened = await Promise.all(docs.map((d) => open(s, d.id, d.data())));
  if (s !== session) return;
  const changed = store.mergeRemote(opened.filter(Boolean));
  store.markSent(opened.filter(Boolean).map((e) => [e.id, e.updatedAt]));
  if (changed) notify.changed();
}

// ---------- Sending ----------
export function push() {
  if (!session) return;
  notify.status();
  if (pushing) { pushAgain = true; return; }
  const s = session;
  pushing = sendAll(s).catch((err) => failed(s, err)).finally(() => {
    pushing = null;
    notify.status();
    if (pushAgain) { pushAgain = false; push(); }
  });
}

async function sendAll(s) {
  if (!pending().length) return;
  const { fb, db } = await patiently(signedIn());
  for (let list = pending(); list.length && s === session; list = list.slice(10)) {
    await Promise.all(list.slice(0, 10).map((e) => patiently(sendOne(s, fb, db, e))));
  }
}

async function sendOne(s, fb, db, entry) {
  const ref = fb.doc(db, 'families', s.family, 'entries', entry.id);
  const v = await encrypt(s.key, entry);
  const newer = await fb.runTransaction(db, async (tx) => {
    const there = await tx.get(ref);
    if (there.exists() && there.data().u >= entry.updatedAt) return there;
    tx.set(ref, { v, u: entry.updatedAt, t: fb.serverTimestamp() });
    return null;
  });
  if (s !== session) return;
  if (newer) await receive(s, [newer]); // the other phone changed it later
  else store.markSent([[entry.id, entry.updatedAt]]);
}

// ---------- Sharing, joining, stopping ----------
async function begin(saved) {
  store.putSync({ code: saved, format: FORMAT, sent: {}, seen: 0 });
  await start();
}

export async function share() {
  const fresh = await newCode();
  const { family } = await keysFrom(fresh);
  const { fb, db } = await patiently(signedIn());
  await patiently(fb.setDoc(fb.doc(db, 'families', family), { t: fb.serverTimestamp() }));
  begin(fresh);
  return fresh;
}

// Returns a message if the code can't be used, or null once connected.
export async function join(input) {
  const tidy = await readCode(input);
  if (!tidy) return "That code isn't right. Copy all of it, or check for typos.";
  const { family } = await keysFrom(tidy);
  const { fb, db } = await patiently(signedIn());
  const there = await patiently(fb.getDocFromServer(fb.doc(db, 'families', family)));
  if (!there.exists()) return 'No shared log was found for that code.';
  begin(tidy);
  return null;
}

export function stop() {
  unlisten();
  session = null;
  store.putSync(null);
  notify.status();
}
