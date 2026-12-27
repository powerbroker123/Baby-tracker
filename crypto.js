// The private code and the encryption. The code never leaves the phones: the
// online service only sees an address and scrambled text, both derived from it.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O or U
const utf8 = new TextEncoder();

function toText(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length * 8; i += 5) {
    let n = 0;
    for (let b = i; b < i + 5; b++) n = n * 2 + ((bytes[b >> 3] >> (7 - (b & 7))) & 1);
    out += ALPHABET[n];
  }
  return out;
}

function toBytes(text) {
  const bytes = new Uint8Array((text.length * 5) / 8);
  [...text].forEach((c, i) => {
    const n = ALPHABET.indexOf(c);
    for (let b = 0; b < 5; b++) if ((n >> (4 - b)) & 1) bytes[(i * 5 + b) >> 3] |= 128 >> ((i * 5 + b) & 7);
  });
  return bytes;
}

const checksum = async (secret) => new Uint8Array(await crypto.subtle.digest('SHA-256', secret)).slice(0, 4);

// 16 random bytes plus a 4 byte checksum, as XXXX-XXXX-... (8 groups).
export async function newCode() {
  const secret = crypto.getRandomValues(new Uint8Array(16));
  const bytes = new Uint8Array(20);
  bytes.set(secret);
  bytes.set(await checksum(secret), 16);
  return toText(bytes).match(/.{4}/g).join('-');
}

// Returns the tidy code, or null if it is mistyped or incomplete.
export async function readCode(input) {
  const text = input.toUpperCase();
  const found = text.match(/(?:[0-9A-Z]{4}-){7}[0-9A-Z]{4}/)?.[0] ?? text;
  const plain = found.replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(plain)) return null;
  const bytes = toBytes(plain);
  const sum = await checksum(bytes.slice(0, 16));
  return sum.every((b, i) => b === bytes[16 + i]) ? plain.match(/.{4}/g).join('-') : null;
}

export async function keysFrom(code) {
  const secret = toBytes(code.replace(/-/g, '')).slice(0, 16);
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const how = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8.encode(`baby-tracker ${info}`) });
  const id = new Uint8Array(await crypto.subtle.deriveBits(how('address'), base, 256));
  return {
    family: Array.from(id, (b) => b.toString(16).padStart(2, '0')).join(''),
    key: await crypto.subtle.deriveKey(how('encryption'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  };
}

// The entry's id and version are sealed in, so copies can't be swapped around.
const seal = (id, version) => utf8.encode(`${id}|${version}`);

export async function encrypt(key, entry) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: seal(entry.id, entry.updatedAt) }, key, utf8.encode(JSON.stringify(entry))));
  return btoa(String.fromCharCode(...iv, ...data));
}

export async function decrypt(key, id, version, text) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const data = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: seal(id, version) }, key, bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(data));
}
