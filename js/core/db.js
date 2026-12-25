// Base de datos local persistente (IndexedDB). Todo se guarda en el dispositivo.

const DB_NAME = 'forja';
const DB_VERSION = 1;

export const STORES = {
  kv: { keyPath: 'key' },
  routines: { keyPath: 'id' },
  sessions: { keyPath: 'id', indexes: ['date'] },
  foods: { keyPath: 'id', indexes: ['barcode'] },
  recipes: { keyPath: 'id' },
  diary: { keyPath: 'id', indexes: ['date'] },
  days: { keyPath: 'date' },
  savedMeals: { keyPath: 'id' },
  diets: { keyPath: 'id' },
  measurements: { keyPath: 'id', indexes: ['date'] },
  photos: { keyPath: 'id', indexes: ['date'] },
  reminders: { keyPath: 'id' },
  pantry: { keyPath: 'id' },
  prices: { keyPath: 'id' },
  shopExtras: { keyPath: 'id' },
};

let dbPromise = null;
const listeners = new Set();

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('Este navegador no permite almacenamiento local (IndexedDB).'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, def] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const os = db.createObjectStore(name, { keyPath: def.keyPath });
          for (const idx of def.indexes || []) os.createIndex(idx, idx, { unique: false });
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo abrir la base de datos'));
    req.onblocked = () => reject(new Error('La base de datos está bloqueada por otra pestaña. Cierra otras pestañas de la app.'));
  });
  return dbPromise;
}

function reqP(req) {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}
async function tx(stores, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(stores, mode);
}
function done(t) {
  return new Promise((resolve, reject) => { t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error('Operación cancelada')); });
}
function emit(store) { for (const fn of listeners) { try { fn(store); } catch (e) { console.error(e); } } }
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// Si el «índice» es la clave primaria del almacén (p. ej. days.date), se consulta el almacén directamente.
const source = (t, store, index) => { const os = t.objectStore(store); return STORES[store].keyPath === index ? os : os.index(index); };

export const db = {
  async get(store, key) { const t = await tx(store); return reqP(t.objectStore(store).get(key)); },
  async getAll(store) { const t = await tx(store); return reqP(t.objectStore(store).getAll()); },
  async count(store) { const t = await tx(store); return reqP(t.objectStore(store).count()); },
  async put(store, value) {
    const t = await tx(store, 'readwrite');
    t.objectStore(store).put(value);
    await done(t); emit(store); return value;
  },
  async putMany(store, values) {
    if (!values.length) return;
    const t = await tx(store, 'readwrite');
    const os = t.objectStore(store);
    for (const v of values) os.put(v);
    await done(t); emit(store);
  },
  async del(store, key) {
    const t = await tx(store, 'readwrite');
    t.objectStore(store).delete(key);
    await done(t); emit(store);
  },
  async delMany(store, keys) {
    if (!keys.length) return;
    const t = await tx(store, 'readwrite');
    const os = t.objectStore(store);
    for (const k of keys) os.delete(k);
    await done(t); emit(store);
  },
  async clear(store) {
    const t = await tx(store, 'readwrite');
    t.objectStore(store).clear();
    await done(t); emit(store);
  },
  /** Rango por índice (p. ej. fechas entre from y to, ambos incluidos). */
  async range(store, index, from, to) {
    const t = await tx(store);
    const range = from != null && to != null ? IDBKeyRange.bound(from, to) : from != null ? IDBKeyRange.lowerBound(from) : to != null ? IDBKeyRange.upperBound(to) : null;
    return reqP(source(t, store, index).getAll(range));
  },
  async byIndex(store, index, value) {
    const t = await tx(store);
    return reqP(source(t, store, index).getAll(value));
  },
  async deleteWhere(store, pred) {
    const all = await this.getAll(store);
    const keyPath = STORES[store].keyPath;
    const keys = all.filter(pred).map((x) => x[keyPath]);
    await this.delMany(store, keys);
    return keys.length;
  },
};

export const kv = {
  async get(key, def = null) { const r = await db.get('kv', key); return r ? r.value : def; },
  async set(key, value) { await db.put('kv', { key, value }); return value; },
  async del(key) { await db.del('kv', key); },
};

/** Exporta todos los almacenes. Los Blobs se devuelven tal cual (el llamador los serializa). */
export async function exportAll() {
  const out = {};
  for (const name of Object.keys(STORES)) out[name] = await db.getAll(name);
  return out;
}
export async function importAll(data, { replace = true } = {}) {
  const names = Object.keys(STORES);
  const t = await tx(names, 'readwrite');
  for (const name of names) {
    const os = t.objectStore(name);
    if (replace) os.clear();
    for (const rec of data[name] || []) os.put(rec);
  }
  await done(t);
  emit('*');
}
export async function clearAll() {
  const names = Object.keys(STORES);
  const t = await tx(names, 'readwrite');
  for (const name of names) t.objectStore(name).clear();
  await done(t);
  emit('*');
}

/** Pide al navegador que no borre los datos automáticamente cuando falte espacio. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) return await navigator.storage.persist();
    return true;
  } catch { return false; }
}
export async function storageEstimate() {
  try { return await navigator.storage.estimate(); } catch { return null; }
}
