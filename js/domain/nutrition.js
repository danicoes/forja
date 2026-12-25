// Diario nutricional, objetivos, agua y relación entre dieta planificada y consumo real.
import { db, kv } from '../core/db.js';
import { uid, sortBy, rangeDates, weekdayIdx } from '../core/utils.js';
import { MEALS, NUTRIENT_KEYS } from './constants.js';
import { toGrams, nutrientsFor, sumNutrients, emptyNutrients, foodsMap } from './foods.js';
import { autoTargets } from './calc.js';
import { getProfile, currentWeight, getActiveRoutine, getActiveDiet } from './store.js';
import { isTrainingDay } from './training.js';

const mealOrder = (k) => { const i = MEALS.findIndex((m) => m.key === k); return i < 0 ? 99 : i; };

export async function diaryFor(date) {
  return sortBy(await db.byIndex('diary', 'date', date), (e) => mealOrder(e.meal) * 1e13 + (e.createdAt || 0));
}
export async function diaryRange(from, to) { return db.range('diary', 'date', from, to); }

/** Crea una entrada del diario con una «foto» de los nutrientes en ese momento. */
export function makeEntry({ date, meal, food, qty, unit, state = null, source = 'manual', planRef = null, note = '', declared = null, name }) {
  let grams = null, approx = false, nutrients = emptyNutrients();
  if (food) {
    const g = toGrams(food, qty, unit);
    if (g) { grams = g.grams; approx = g.approx || (state === 'cocinado' && !!food.cookedFactor); nutrients = nutrientsFor(food, grams, state); }
  }
  if ((!food || grams == null) && declared) { nutrients = { ...emptyNutrients(), ...declared }; }
  return {
    id: uid('d'), date, meal, foodId: food?.id || null, name: name || food?.name || 'Alimento', brand: food?.brand || '',
    qty, unit, state, grams, approx, nutrients, source, planRef, note, createdAt: Date.now(),
  };
}
export const addEntry = (e) => db.put('diary', e);
export const deleteEntry = (id) => db.del('diary', id);

export async function dayLog(date) { return (await db.get('days', date)) || { date, waterMl: 0, meals: {} }; }
export async function saveDayLog(d) { return db.put('days', d); }
export async function addWater(date, ml) {
  const d = await dayLog(date);
  d.waterMl = Math.max(0, (d.waterMl || 0) + ml);
  await saveDayLog(d);
  return d.waterMl;
}

/* ---------------- Objetivos ---------------- */
export const DEFAULT_TARGETS = {
  mode: 'auto',
  manual: { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, salt: null, water: null },
  rest: { enabled: false, kcal: null, protein: null, carbs: null, fat: null },
};
export async function getTargetsConfig() {
  const t = await kv.get('targets', null);
  return { ...DEFAULT_TARGETS, ...(t || {}), manual: { ...DEFAULT_TARGETS.manual, ...(t?.manual || {}) }, rest: { ...DEFAULT_TARGETS.rest, ...(t?.rest || {}) } };
}
export const saveTargetsConfig = (t) => kv.set('targets', t);

export async function targetsFor(date, ctx = {}) {
  const cfg = await getTargetsConfig();
  const profile = ctx.profile ?? (await getProfile());
  const routine = ctx.routine !== undefined ? ctx.routine : await getActiveRoutine();
  const training = isTrainingDay(routine, profile, date);
  const w = ctx.weight ?? (await currentWeight())?.value;
  const auto = profile ? autoTargets(profile, w) : null;
  let values = null, source = 'auto', label = 'Estimación automática según tu perfil';
  if (cfg.mode === 'manual' && cfg.manual.kcal) {
    values = { ...cfg.manual };
    source = 'manual'; label = 'Objetivos introducidos manualmente';
    if (cfg.rest.enabled && !training) {
      for (const k of ['kcal', 'protein', 'carbs', 'fat']) if (cfg.rest[k] != null) values[k] = cfg.rest[k];
      label += ' (día de descanso)';
    }
  } else if (cfg.mode === 'diet') {
    const diet = ctx.diet !== undefined ? ctx.diet : await getActiveDiet();
    const plan = diet ? dayPlanFor(diet, date, routine, profile, (await db.get('days', date))?.planOverride?.[diet.id]) : null;
    if (plan) {
      const tot = planTotals(plan, ctx.foods || (await foodsMap()));
      values = {};
      for (const k of NUTRIENT_KEYS) values[k] = tot.missing[k] === tot.count && tot.count ? null : tot[k];
      values.water = cfg.manual.water;
      source = 'diet'; label = `Según tu dieta: ${plan.name}`;
      if (Object.values(tot.missing).some(Boolean)) label += ' (algunos alimentos sin datos)';
    }
  }
  if (!values) values = auto ? { ...auto } : { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, salt: null, water: null };
  if (cfg.mode !== 'auto') { for (const k of ['fiber', 'sugar', 'satFat', 'salt']) if (values[k] == null && auto) values[k] = auto[k]; }
  values.water = values.water || cfg.manual.water || auto?.water || 2500;
  if (!values.kcal && !auto) label = 'Completa tu perfil o define objetivos manuales';
  return { ...values, source, label, training, auto };
}

/* ---------------- Dieta planificada ---------------- */
export function dayPlanFor(diet, date, routine, profile, overrideId = null) {
  const plans = diet?.dayPlans || [];
  if (!plans.length) return null;
  if (overrideId) { const o = plans.find((p) => p.id === overrideId); if (o) return o; }
  const wd = weekdayIdx(date);
  const byWd = plans.find((p) => (p.weekdays || []).includes(wd));
  if (byWd) return byWd;
  const training = isTrainingDay(routine, profile, date);
  const byType = plans.find((p) => p.type === (training ? 'train' : 'rest'));
  return byType || plans.find((p) => p.type === 'any') || plans[0];
}
export function itemNutrients(item, foods) {
  const f = item.foodId ? foods.get(item.foodId) : null;
  if (f) {
    const g = toGrams(f, item.qty, item.unit);
    if (g) return { ...nutrientsFor(f, g.grams, item.state), grams: g.grams, approx: g.approx || (item.state === 'cocinado' && !!f.cookedFactor) };
  }
  if (item.declared && Object.values(item.declared).some((v) => v != null)) return { ...emptyNutrients(), ...item.declared, declared: true };
  return { ...emptyNutrients(), unknown: true };
}
export function mealTotals(meal, foods) { return sumNutrients((meal.items || []).map((i) => itemNutrients(i, foods))); }
export function planTotals(plan, foods) { return sumNutrients((plan.meals || []).flatMap((m) => (m.items || []).map((i) => itemNutrients(i, foods)))); }

/** Registra en el diario los alimentos de una comida planificada. */
export async function logPlannedMeal({ date, diet, plan, meal, items, status = 'done', foods }) {
  const map = foods || (await foodsMap());
  const entries = [];
  for (const it of items) {
    const f = it.foodId ? map.get(it.foodId) : null;
    entries.push(makeEntry({
      date, meal: meal.key || 'extra', food: f, qty: it.qty, unit: it.unit, state: it.state, name: it.name,
      source: it.source || 'plan', declared: it.declared, note: it.note || '',
      planRef: { dietId: diet.id, planId: plan.id, mealId: meal.id, itemId: it.originalId || it.id },
    }));
  }
  await db.putMany('diary', entries);
  const d = await dayLog(date);
  d.meals = d.meals || {};
  d.meals[meal.id] = { status, at: Date.now(), entryIds: entries.map((e) => e.id), substitutions: items.filter((i) => i.source === 'substitution').map((i) => ({ from: i.substitutedFrom, to: i.name })) };
  await saveDayLog(d);
  return entries;
}
export async function setMealStatus(date, mealId, status) {
  const d = await dayLog(date);
  d.meals = d.meals || {};
  if (status == null) {
    const prev = d.meals[mealId];
    if (prev?.entryIds?.length) await db.delMany('diary', prev.entryIds);
    delete d.meals[mealId];
  } else d.meals[mealId] = { ...(d.meals[mealId] || {}), status, at: Date.now() };
  await saveDayLog(d);
}

/** Adherencia a la dieta en un periodo: comidas registradas / comidas planificadas. */
export async function dietAdherence(from, to, { diet, routine, profile } = {}) {
  diet = diet ?? (await getActiveDiet());
  if (!diet) return null;
  routine = routine ?? (await getActiveRoutine());
  profile = profile ?? (await getProfile());
  const created = diet.createdAt ? new Date(diet.createdAt).toISOString().slice(0, 10) : from;
  let planned = 0, done = 0;
  const days = await db.getAll('days');
  const dm = new Map(days.map((d) => [d.date, d]));
  for (const date of rangeDates(from < created ? created : from, to)) {
    const plan = dayPlanFor(diet, date, routine, profile, dm.get(date)?.planOverride?.[diet.id]);
    if (!plan) continue;
    for (const m of plan.meals || []) {
      planned++;
      const st = dm.get(date)?.meals?.[m.id]?.status;
      if (st === 'done' || st === 'modified' || st === 'substituted') done++;
    }
  }
  return planned ? { planned, done, pct: (done / planned) * 100 } : null;
}

export function totalsOf(entries) { return sumNutrients(entries.map((e) => e.nutrients)); }
