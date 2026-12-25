// Acceso a perfil, ajustes y circunstancias del usuario (persistidos en IndexedDB).
import { kv, db } from '../core/db.js';
import { DEFAULT_SETTINGS } from './constants.js';
import { sortBy, today, rangeDates } from '../core/utils.js';

let settingsCache = null;
let profileCache;

export const EMPTY_PROFILE = {
  name: '', age: null, sex: 'male', height: null, weight: null, targetWeight: null, bodyFat: null, musclePct: null,
  activity: 'moderate', experience: 'intermediate', trainingDays: [0, 2, 4], sleepHours: null, injuries: '', goal: 'gain',
};

export async function getProfile() {
  if (profileCache !== undefined) return profileCache;
  profileCache = await kv.get('profile', null);
  return profileCache;
}
export async function saveProfile(p) {
  profileCache = { ...EMPTY_PROFILE, ...p, updatedAt: Date.now() };
  if (!profileCache.createdAt) profileCache.createdAt = Date.now();
  await kv.set('profile', profileCache);
  return profileCache;
}
export function invalidateCaches() { settingsCache = null; profileCache = undefined; }

export async function getSettings() {
  if (settingsCache) return settingsCache;
  const s = await kv.get('settings', {});
  settingsCache = { ...DEFAULT_SETTINGS, ...s, notif: { ...DEFAULT_SETTINGS.notif, ...(s.notif || {}) } };
  return settingsCache;
}
export async function saveSettings(patch) {
  const cur = await getSettings();
  settingsCache = { ...cur, ...patch, notif: { ...cur.notif, ...(patch.notif || {}) } };
  await kv.set('settings', settingsCache);
  return settingsCache;
}

export async function getCircumstances() {
  return kv.get('circumstances', { vacations: [], injuries: [], scheduleNote: '', log: [] });
}
export async function saveCircumstances(c) { return kv.set('circumstances', c); }
export async function onVacation(date = today()) {
  const c = await getCircumstances();
  return (c.vacations || []).some((v) => v.from <= date && (!v.to || v.to >= date));
}
export function vacationDaysSet(c) {
  const set = new Set();
  for (const v of c.vacations || []) {
    if (!v.from) continue;
    for (const d of rangeDates(v.from, v.to || v.from)) set.add(d);
  }
  return set;
}

export async function getActiveRoutine() {
  const all = await db.getAll('routines');
  return all.find((r) => r.status === 'active') || null;
}
export async function getActiveDiet() {
  const all = await db.getAll('diets');
  return all.find((d) => d.status === 'active') || null;
}

/** Último peso conocido: el registro más reciente de Evolución o, si no hay, el del perfil. */
export async function currentWeight() {
  const ms = sortBy((await db.getAll('measurements')).filter((m) => m.weight != null), (m) => m.date);
  if (ms.length) return { value: ms[ms.length - 1].weight, date: ms[ms.length - 1].date, source: 'registro' };
  const p = await getProfile();
  return p?.weight ? { value: p.weight, date: null, source: 'perfil' } : null;
}
