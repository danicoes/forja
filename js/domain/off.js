// Cliente de Open Food Facts (https://world.openfoodfacts.org): base de datos abierta y gratuita,
// sin clave de API. Solo se envía el término de búsqueda o el código de barras.
// Límites del servicio: ~10 búsquedas/minuto y ~100 consultas de producto/minuto.
// Si no hay conexión, la app ofrece introducir los datos manualmente o por foto de la etiqueta.
import { uid } from '../core/utils.js';
import { guessCategory } from './foods.js';

const BASE = 'https://world.openfoodfacts.org';
const FIELDS = 'code,product_name,product_name_es,generic_name_es,brands,nutriments,serving_quantity,quantity,categories_tags,image_front_small_url';

function n(v) { const x = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v; return Number.isFinite(x) ? x : null; }
function mapProduct(p) {
  const nu = p.nutriments || {};
  let kcal = n(nu['energy-kcal_100g']);
  if (kcal == null && n(nu.energy_100g) != null) kcal = Math.round(n(nu.energy_100g) / 4.184);
  const name = (p.product_name_es || p.product_name || p.generic_name_es || '').trim();
  if (!name) return null;
  const liquid = /\bml\b|\bcl\b|\bl\b|litro/i.test(p.quantity || '') || (p.categories_tags || []).some((c) => /beverages|bebidas|milks|leches/.test(c));
  const serving = n(p.serving_quantity);
  return {
    id: 'off:' + p.code, name, brand: String([].concat(p.brands || [])[0] || '').split(',')[0].replace(/^[a-z]{2}:/, '').trim(), barcode: p.code, source: 'off',
    sourceNote: 'Open Food Facts (datos aportados por la comunidad; verifica con la etiqueta)',
    category: guessCategory(name),
    per100: { kcal, protein: n(nu.proteins_100g), carbs: n(nu.carbohydrates_100g), fat: n(nu.fat_100g), fiber: n(nu.fiber_100g), sugar: n(nu.sugars_100g), satFat: n(nu['saturated-fat_100g']), salt: n(nu.salt_100g) },
    unit: liquid ? 'ml' : 'g', density: 1, units: serving ? [{ name: 'ración', g: serving }] : [], image: p.image_front_small_url || null, quantity: p.quantity || '',
  };
}
async function getJSON(url, timeout = 12000) {
  if (!navigator.onLine) throw new Error('Sin conexión a Internet. Puedes añadir el alimento manualmente o desde la etiqueta.');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (r.status === 429) throw Object.assign(new Error('Open Food Facts limita las búsquedas por minuto. Espera un momento y vuelve a intentarlo.'), { rateLimited: true });
    if (!r.ok) throw new Error(`Open Food Facts no responde (error ${r.status}).`);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Open Food Facts tarda demasiado en responder. Inténtalo de nuevo.');
    throw e;
  } finally { clearTimeout(t); }
}
// Buscadores oficiales de Open Food Facts, por orden. Si uno está caído o tarda, se prueba el siguiente;
// si avisa de demasiadas búsquedas (429) no se insiste con otro.
const SEARCH_URLS = [
  (t) => `https://es.openfoodfacts.org/cgi/search.pl?search_terms=${t}&search_simple=1&action=process&json=1&page_size=24&lc=es&cc=es&fields=${FIELDS}`,
  (t) => `https://search.openfoodfacts.org/search?q=${t}&langs=es&page_size=24&fields=${FIELDS}`,
  (t) => `${BASE}/cgi/search.pl?search_terms=${t}&search_simple=1&action=process&json=1&page_size=24&lc=es&cc=es&fields=${FIELDS}`,
];
export async function searchOFF(q) {
  let error;
  for (const url of SEARCH_URLS) {
    try {
      const data = await getJSON(url(encodeURIComponent(q)), 8000);
      return (data.products || data.hits || []).map(mapProduct).filter((p) => p && p.per100.kcal != null);
    } catch (e) { error = e; if (e.rateLimited || !navigator.onLine) break; }
  }
  throw error;
}
export async function productByBarcode(code) {
  const clean = String(code).replace(/\D/g, '');
  if (clean.length < 6) throw new Error('Código de barras no válido.');
  const data = await getJSON(`${BASE}/api/v2/product/${clean}.json?fields=${FIELDS}`);
  if (data.status !== 1 || !data.product) return null;
  return mapProduct({ ...data.product, code: clean });
}
export const newCustomFood = (over = {}) => ({ id: uid('f'), name: '', brand: '', barcode: '', source: 'custom', category: 'Otros productos', per100: { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, salt: null }, unit: 'g', density: 1, units: [], cookedFactor: null, ...over });
