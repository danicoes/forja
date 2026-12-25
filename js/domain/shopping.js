// Generación de la lista de la compra a partir de la dieta activa.
import { db, kv } from '../core/db.js';
import { rangeDates, normalize, fmt } from '../core/utils.js';
import { toGrams, guessCategory, canonicalUnit } from './foods.js';
import { dayPlanFor } from './nutrition.js';
import { SHOP_CATEGORIES } from './constants.js';

export const itemKey = (foodId, name) => foodId || 'n:' + normalize(name);

/**
 * Construye la lista: suma ingredientes repetidos, convierte cocinado→crudo cuando hay factor,
 * multiplica por personas, descuenta despensa y estima precios.
 */
export function buildShoppingList({ diet, from, to, persons = 1, routine, profile, foods, pantry = [], prices = [], extras = [], usePantry = true }) {
  const agg = new Map();
  const add = (key, data) => {
    if (!agg.has(key)) agg.set(key, { key, name: data.name, foodId: data.foodId, category: data.category, grams: 0, units: 0, unitName: null, ml: false, cookedGrams: 0, rawFromCooked: 0, unknown: [], approx: false, days: new Set(), notes: new Set() });
    return agg.get(key);
  };
  const dates = from && to ? rangeDates(from, to) : [];
  if (diet) {
    for (const date of dates) {
      const plan = dayPlanFor(diet, date, routine, profile);
      if (!plan) continue;
      for (const meal of plan.meals || []) {
        for (const it of meal.items || []) {
          const f = it.foodId ? foods.get(it.foodId) : null;
          if (f?.source === 'recipe' && f.recipe) {
            // Las recetas se desglosan en sus ingredientes
            const portions = toGrams(f, it.qty, it.unit);
            const factor = portions && f.totalWeight ? portions.grams / f.totalWeight : (canonicalUnit(it.unit) === 'ración' ? (it.qty || 1) / (f.recipe.servings || 1) : null);
            for (const ing of f.recipe.ingredients || []) {
              const fi = foods.get(ing.foodId);
              if (!fi) continue;
              const g = toGrams(fi, ing.qty, ing.unit);
              const row = add(itemKey(fi.id, fi.name), { name: fi.name, foodId: fi.id, category: fi.category || guessCategory(fi.name) });
              if (g && factor != null) { row.grams += g.grams * factor * persons; row.ml = fi.unit === 'ml'; }
              else row.unknown.push(`${ing.qty ?? ''} ${ing.unit ?? ''}`.trim());
              row.days.add(date);
            }
            continue;
          }
          const key = itemKey(f?.id, f?.name || it.name);
          const row = add(key, { name: f?.name || it.name, foodId: f?.id || null, category: f?.category || guessCategory(it.name) });
          row.days.add(date);
          const u = canonicalUnit(it.unit);
          const qty = (it.qty ?? 0) * persons;
          if (u === 'unidad' && f?.units?.some((x) => canonicalUnit(x.name) === 'unidad')) { row.units += qty; row.unitName = 'unidad'; }
          const g = f ? toGrams(f, qty, it.unit) : ['g', 'kg', 'ml', 'l'].includes(u) ? { grams: u === 'kg' || u === 'l' ? qty * 1000 : qty, approx: false } : null;
          if (g) {
            row.approx ||= g.approx;
            row.ml = (f?.unit || (u === 'ml' || u === 'l' ? 'ml' : 'g')) === 'ml';
            const grams = row.ml && f?.density ? g.grams / f.density : g.grams;
            if (it.state === 'cocinado' && f?.cookedFactor && f.cookedFactor !== 1) { row.cookedGrams += grams; row.rawFromCooked += grams / f.cookedFactor; row.grams += grams / f.cookedFactor; }
            else row.grams += grams;
          } else if (u === 'unidad' || !['g', 'ml'].includes(u)) {
            row.unknown.push(`${fmt(qty, 2)} ${it.unit || ''}`.trim());
          }
        }
      }
    }
  }
  for (const ex of extras) {
    const row = add(ex.id, { name: ex.name, foodId: null, category: ex.category || guessCategory(ex.name) });
    row.manual = ex;
  }
  const pantryMap = new Map(pantry.map((p) => [p.id, p]));
  const priceMap = new Map(prices.map((p) => [p.id, p]));
  const items = [];
  for (const row of agg.values()) {
    const p = usePantry ? pantryMap.get(row.key) : null;
    let need = row.grams;
    let needUnits = row.units;
    if (p?.qty) {
      if (p.unit === 'unidad') needUnits = Math.max(0, needUnits - p.qty);
      else need = Math.max(0, need - (p.unit === 'kg' || p.unit === 'l' ? p.qty * 1000 : p.qty));
    }
    const price = priceMap.get(row.key);
    let cost = null;
    if (price?.price != null) {
      if (price.per === 'unidad') cost = (needUnits || 0) * price.price;
      else if (price.per === 'kg' || price.per === 'l') cost = (need / 1000) * price.price;
    }
    items.push({
      ...row, days: row.days.size, notes: [...row.notes], needGrams: need, needUnits, pantry: p || null, price: price || null, cost,
      covered: p && ((row.units && needUnits <= 0) || (!row.units && row.grams > 0 && need <= 0)),
    });
  }
  const byCat = new Map(SHOP_CATEGORIES.map((c) => [c, []]));
  for (const it of items) { const c = SHOP_CATEGORIES.includes(it.category) ? it.category : 'Otros productos'; byCat.get(c).push(it); }
  for (const list of byCat.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { items, byCat, dates };
}

export function qtyLabel(it) {
  if (it.manual) return it.manual.qty || '';
  const parts = [];
  if (it.unitName && it.needUnits) {
    parts.push(`${fmt(Math.ceil(it.needUnits * 10) / 10, 1)} ${it.needUnits === 1 ? 'unidad' : 'unidades'}`);
    if (it.needUnits >= 12 && /huevo/i.test(it.name)) parts.push(`≈ ${fmt(it.needUnits / 12, 1)} docenas`);
    return parts.join(' · ');
  }
  if (it.needGrams > 0) {
    const v = it.needGrams;
    parts.push(it.ml ? (v >= 1000 ? `${fmt(v / 1000, 2)} l` : `${fmt(Math.ceil(v), 0)} ml`) : v >= 1000 ? `${fmt(v / 1000, 2)} kg` : `${fmt(Math.ceil(v), 0)} g`);
  }
  if (it.unknown.length) parts.push(it.unknown.slice(0, 3).join(' + ') + (it.unknown.length > 3 ? '…' : ''));
  return parts.join(' + ') || (it.covered ? 'En despensa' : '—');
}
export function rawCookedNote(it) {
  if (!it.cookedGrams) return '';
  return `≈ ${fmt(Math.round(it.rawFromCooked))} g en crudo equivalen a ${fmt(Math.round(it.cookedGrams))} g cocinados (factor aproximado)`;
}

export async function getShoppingState() {
  return kv.get('shoppingState', { checked: {}, removed: {}, period: 'week', from: null, to: null, persons: 1, hideChecked: false, usePantry: true });
}
export const saveShoppingState = (s) => kv.set('shoppingState', s);
export async function shoppingData() {
  const [pantry, prices, extras] = await Promise.all([db.getAll('pantry'), db.getAll('prices'), db.getAll('shopExtras')]);
  return { pantry, prices, extras };
}

/** Texto plano para compartir (WhatsApp, notas…). */
export function shoppingText(list, state, { title = 'Lista de la compra' } = {}) {
  const lines = [`🛒 ${title}`];
  for (const [cat, items] of list.byCat) {
    const vis = items.filter((i) => !state.removed[i.key] && !i.covered);
    if (!vis.length) continue;
    lines.push('', cat.toUpperCase());
    for (const i of vis) lines.push(`${state.checked[i.key] ? '☑' : '☐'} ${i.name} — ${qtyLabel(i)}`);
  }
  return lines.join('\n');
}
