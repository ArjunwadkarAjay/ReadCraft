// Passphrase protection for what ReadCraft keeps on this device: books and
// their files, notes, chats and library data (the storage backend), and the
// secrets in settings (API keys, tokens).
//
// The passphrase is turned into an AES-GCM key with PBKDF2 (SHA-256, 600 000
// rounds, random salt) using the browser's Web Crypto API. The key lives only
// in memory: after a reload the passphrase is asked again. Nothing can unlock
// the data without it, so a forgotten passphrase means starting over.
//
// This keeps casual eyes (someone else on the computer, a copied browser
// profile) out. It doesn't help against someone who knows the passphrase, or
// against harmful code running in the page itself.

const VAULT = "readcraft.vault.v1"; // localStorage: { v, salt, iter, check: { iv, ct } }
const ITER = 600_000;
const MAGIC = [0x52, 0x43, 0x45, 0x31]; // "RCE1": an encrypted file
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let key = null; // CryptoKey while unlocked
const listeners = new Set();
export const onVaultChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn());

const meta = () => {
  try {
    return JSON.parse(localStorage.getItem(VAULT) || "null");
  } catch {
    return null;
  }
};
export const isProtected = () => Boolean(meta());
export const isUnlocked = () => Boolean(key);
export const isLocked = () => isProtected() && !key;

async function derive(pass, salt, iter = ITER) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(k, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, bytes)) };
}
const open = async (k, iv, ct) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, k, ct));
const CHECK = "readcraft-vault-check";

// ---------- values ----------
const isSealedFile = (v) => v instanceof Uint8Array && v.length > 16 && MAGIC.every((b, i) => v[i] === b);
const isSealedJson = (v) => v && typeof v === "object" && v.__rce === 1;

async function sealValue(store, k, value) {
  if (store === "files") {
    const { iv, ct } = await seal(k, value instanceof Uint8Array ? value : new Uint8Array(value));
    const out = new Uint8Array(4 + 12 + ct.length);
    out.set(MAGIC, 0);
    out.set(iv, 4);
    out.set(ct, 16);
    return out;
  }
  const { iv, ct } = await seal(k, enc.encode(JSON.stringify(value)));
  // books are stored by their id, so it stays readable (it's a content hash)
  return { ...(store === "books" && value?.id ? { id: value.id } : {}), __rce: 1, iv: b64(iv), ct: b64(ct) };
}
async function openValue(k, value) {
  if (isSealedFile(value)) return open(k, value.subarray(4, 16), value.subarray(16));
  if (isSealedJson(value)) return JSON.parse(dec.decode(await open(k, unb64(value.iv), unb64(value.ct))));
  return value; // written before protection was turned on
}

// The storage backend, encrypting on the way in and decrypting on the way out.
export function protectBackend(raw) {
  const need = () => {
    if (isLocked()) throw new Error("locked");
  };
  const out = async (v) => (key && v !== undefined ? openValue(key, v) : v);
  return {
    ...raw,
    kind: raw.kind,
    async list(store) {
      need();
      return Promise.all((await raw.list(store)).map(out));
    },
    async get(store, k) {
      need();
      return out(await raw.get(store, k));
    },
    async put(store, k, value) {
      need();
      return raw.put(store, k, key ? await sealValue(store, key, value) : value);
    },
    raw,
  };
}

// Encrypt (or, with `to` = null, decrypt) everything already stored.
async function rewrite(raw, from, to, progress) {
  for (const store of ["books", "meta", "files"]) {
    const keys = await raw.keys(store);
    let i = 0;
    for (const k of keys) {
      const v = await raw.get(store, k);
      if (v === undefined) continue;
      const plain = from ? await openValue(from, v) : v;
      await raw.put(store, k, to ? await sealValue(store, to, plain) : plain);
      progress?.(++i, keys.length, store);
    }
  }
}

// ---------- settings secrets ----------
const SECRETS = "readcraft.secrets.v1"; // localStorage: { iv, ct } of the secret fields
export function splitSecrets(s) {
  const secrets = { conn: {}, github: {} };
  const clean = structuredClone(s);
  for (const c of clean.connections || []) if (c.apiKey) (secrets.conn[c.id] = c.apiKey), (c.apiKey = "");
  const g = clean.storage?.github || {};
  for (const f of ["token", "refreshToken"]) if (g[f]) (secrets.github[f] = g[f]), (g[f] = "");
  return { clean, secrets };
}
export function mergeSecrets(s, secrets) {
  for (const c of s.connections || []) if (secrets.conn?.[c.id] && !c.apiKey) c.apiKey = secrets.conn[c.id];
  for (const f of ["token", "refreshToken"]) if (secrets.github?.[f] && !s.storage.github[f]) s.storage.github[f] = secrets.github[f];
  return s;
}
export async function sealSecrets(secrets) {
  if (!key) return;
  const { iv, ct } = await seal(key, enc.encode(JSON.stringify(secrets)));
  localStorage.setItem(SECRETS, JSON.stringify({ iv: b64(iv), ct: b64(ct) }));
}
export async function openSecrets() {
  const s = JSON.parse(localStorage.getItem(SECRETS) || "null");
  if (!s || !key) return null;
  return JSON.parse(dec.decode(await open(key, unb64(s.iv), unb64(s.ct))));
}

// ---------- turning it on and off ----------
let hooks = { raw: null, settingsSecrets: null, applySecrets: null };
// raw: the unwrapped backend; settingsSecrets(): the secrets now in settings;
// applySecrets(secrets|null): put them back into settings (null: keep in plain).
export const vaultHooks = (h) => (hooks = { ...hooks, ...h });

export async function unlock(pass) {
  const m = meta();
  if (!m) return true;
  const k = await derive(pass, unb64(m.salt), m.iter);
  try {
    const text = dec.decode(await open(k, unb64(m.check.iv), unb64(m.check.ct)));
    if (text !== CHECK) return false;
  } catch {
    return false;
  }
  key = k;
  emit();
  return true;
}

export async function protect(pass, progress) {
  if (isProtected()) throw new Error("already");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await derive(pass, salt);
  await rewrite(hooks.raw, null, k, progress);
  const check = await seal(k, enc.encode(CHECK));
  key = k;
  localStorage.setItem(VAULT, JSON.stringify({ v: 1, salt: b64(salt), iter: ITER, check: { iv: b64(check.iv), ct: b64(check.ct) } }));
  await hooks.applySecrets?.("seal");
  emit();
}

export async function changePassphrase(oldPass, newPass, progress) {
  if (!(await unlock(oldPass))) return false;
  const from = key;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const to = await derive(newPass, salt);
  await rewrite(hooks.raw, from, to, progress);
  const check = await seal(to, enc.encode(CHECK));
  key = to;
  localStorage.setItem(VAULT, JSON.stringify({ v: 1, salt: b64(salt), iter: ITER, check: { iv: b64(check.iv), ct: b64(check.ct) } }));
  await hooks.applySecrets?.("seal");
  emit();
  return true;
}

export async function unprotect(pass, progress) {
  if (!(await unlock(pass))) return false;
  await rewrite(hooks.raw, key, null, progress);
  key = null;
  localStorage.removeItem(VAULT);
  await hooks.applySecrets?.("plain");
  localStorage.removeItem(SECRETS);
  emit();
  return true;
}

// Forgot the passphrase: nothing can be read, so everything on this device goes.
export async function eraseLocked() {
  for (const store of ["books", "meta", "files"]) await hooks.raw.clear(store);
  localStorage.removeItem(VAULT);
  localStorage.removeItem(SECRETS);
  key = null;
  emit();
}

// ---------- a passphrase to suggest ----------
const WORDS = (
  "amber anchor apple arrow aspen autumn badge bamboo banjo basil beacon berry birch bison blossom breeze brook bubble cabin cactus camel canal candle canyon carpet cedar cello chalk cherry cider cinder cliff clover cobalt comet copper coral cotton crane crater crisp crystal daisy dawn delta denim desert dolphin dove dragon drift drum dune eagle ember emerald falcon feather fern fiddle fjord flint forest fossil fox frost galaxy garden garnet ginger glacier globe granite grape gravel harbor harvest hazel heron hollow honey horizon iris island ivory jade jasmine jungle kayak kettle kite lagoon lantern lava lemon lilac linen lotus lunar magnet mango maple marble meadow melon mesa meteor mint mirror misty mosaic moss nectar nickel noble nutmeg oasis ocean olive onyx opal orbit orchid otter paddle palm panda paper pebble pepper petal pine planet plum polar pond poppy prairie quartz quill rain raven reef ribbon ridge river robin rocket saffron sage salmon sand satin shell sierra silver slate snow sonnet spark spruce star stone storm summit sunny swan tango thistle thunder tide timber topaz trail tulip tundra velvet violet walnut willow winter wren yarrow zephyr"
).split(" ");
export function suggestPassphrase(n = 6) {
  const r = crypto.getRandomValues(new Uint32Array(n));
  return [...r].map((x) => WORDS[x % WORDS.length]).join("-");
}
// Rough strength in bits, for a hint under the field.
export function strength(pass) {
  if (!pass) return 0;
  const words = pass.split(/[-\s_.]+/).filter(Boolean);
  if (words.length >= 3 && words.every((w) => WORDS.includes(w.toLowerCase()))) return Math.round(words.length * Math.log2(WORDS.length));
  let pool = 0;
  if (/[a-z]/.test(pass)) pool += 26;
  if (/[A-Z]/.test(pass)) pool += 26;
  if (/\d/.test(pass)) pool += 10;
  if (/[^\w]/.test(pass)) pool += 32;
  if (/[^\x00-\x7f]/.test(pass)) pool += 100;
  return Math.round(pass.length * Math.log2(pool || 1) * 0.8);
}
