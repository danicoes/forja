// Seguridad local: bloqueo con PIN, cifrado AES-GCM de fotos y de copias de seguridad.
// La clave se deriva del PIN con PBKDF2 (SHA-256) y solo vive en memoria mientras la app está desbloqueada.
import { kv, db } from './db.js';

const ITER = 210000;
const te = new TextEncoder();
const td = new TextDecoder();

export function bufToB64(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBuf(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
export async function deriveKey(secret, salt, iterations = ITER) {
  const base = await crypto.subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv, data };
}
export async function decryptBytes(key, iv, data) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
}

/* ---------------- Bloqueo con PIN ---------------- */
let sessionKey = null;
export const lock = {
  async config() { return kv.get('lock', null); },
  async isEnabled() { return !!(await kv.get('lock', null)); },
  isUnlocked() { return !!sessionKey; },
  key() { return sessionKey; },
  async unlock(pin) {
    const cfg = await this.config();
    if (!cfg) return true;
    try {
      const key = await deriveKey(pin, b64ToBuf(cfg.salt), cfg.iter);
      const plain = await decryptBytes(key, b64ToBuf(cfg.verifier.iv), b64ToBuf(cfg.verifier.data));
      if (td.decode(plain) !== 'forja-ok') return false;
      sessionKey = key;
      return true;
    } catch { return false; }
  },
  lockNow() { sessionKey = null; },
  /** Activa o cambia el PIN. Vuelve a cifrar las fotos con la nueva clave. */
  async setPin(pin) {
    const oldKey = sessionKey;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(pin, salt);
    const v = await encryptBytes(key, te.encode('forja-ok'));
    const photos = await db.getAll('photos');
    const updated = [];
    for (const p of photos) {
      const bytes = await photoBytes(p, oldKey);
      if (!bytes) continue;
      const e = await encryptBytes(key, bytes);
      updated.push({ ...p, blob: null, enc: { iv: e.iv, data: e.data } });
    }
    await db.putMany('photos', updated);
    await kv.set('lock', { salt: bufToB64(salt), iter: ITER, verifier: { iv: bufToB64(v.iv), data: bufToB64(v.data) }, autoLockMin: (await this.config())?.autoLockMin ?? 5 });
    sessionKey = key;
  },
  async disable() {
    const photos = await db.getAll('photos');
    const updated = [];
    for (const p of photos) {
      if (!p.enc) continue;
      const bytes = await photoBytes(p, sessionKey);
      if (!bytes) continue;
      updated.push({ ...p, enc: null, blob: new Blob([bytes], { type: p.mime || 'image/jpeg' }) });
    }
    await db.putMany('photos', updated);
    await kv.del('lock');
    sessionKey = null;
  },
};

/** Devuelve los bytes de una foto (descifrándola si hace falta). */
export async function photoBytes(p, key = sessionKey) {
  if (p.enc) {
    if (!key) return null;
    try { return new Uint8Array(await decryptBytes(key, p.enc.iv, p.enc.data)); } catch { return null; }
  }
  if (p.blob) return new Uint8Array(await p.blob.arrayBuffer());
  return null;
}
export async function photoURL(p) {
  const bytes = await photoBytes(p);
  if (!bytes) return null;
  return URL.createObjectURL(new Blob([bytes], { type: p.mime || 'image/jpeg' }));
}
/** Prepara una foto para guardarla (cifrada si el bloqueo está activo). */
export async function packPhoto(blob) {
  if (sessionKey && (await lock.isEnabled())) {
    const e = await encryptBytes(sessionKey, new Uint8Array(await blob.arrayBuffer()));
    return { blob: null, enc: { iv: e.iv, data: e.data }, mime: blob.type || 'image/jpeg' };
  }
  return { blob, enc: null, mime: blob.type || 'image/jpeg' };
}

/* ---------------- Copias de seguridad cifradas ---------------- */
export async function encryptJSON(password, obj) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  const e = await encryptBytes(key, te.encode(JSON.stringify(obj)));
  return { format: 'forja-backup-cifrado', version: 1, iter: ITER, salt: bufToB64(salt), iv: bufToB64(e.iv), data: bufToB64(e.data) };
}
export async function decryptJSON(password, payload) {
  const key = await deriveKey(password, b64ToBuf(payload.salt), payload.iter || ITER);
  try {
    const plain = await decryptBytes(key, b64ToBuf(payload.iv), b64ToBuf(payload.data));
    return JSON.parse(td.decode(plain));
  } catch { throw new Error('Contraseña incorrecta o archivo dañado.'); }
}
