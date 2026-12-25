// Selector de alimentos compartido (Nutrición, Dieta, Recetas):
// búsqueda local + Open Food Facts, favoritos, recientes, recetas, comidas guardadas,
// entrada rápida, alimento personalizado, código de barras y foto de la etiqueta (OCR).
import { html, raw, esc, fmt, num, uid, today, addDays, pickFile, debounce, sortBy, round } from '../core/utils.js';
import { icon, modal, toast, field, selectField, seg, confirmDialog } from '../core/ui.js';
import { db, kv } from '../core/db.js';
import { getSettings } from '../domain/store.js';
import { allFoods, foodsMap, getFavorites, toggleFavorite, saveFood, invalidateFoods, unitOptions, toGrams, nutrientsFor, searchFoods, recipeAsFood, sumNutrients, guessCategory } from '../domain/foods.js';
import { MEALS, NUTRIENTS, SHOP_CATEGORIES } from '../domain/constants.js';
import { searchOFF, productByBarcode, newCustomFood } from '../domain/off.js';
import { ocrImage } from '../core/importers.js';
import { parseNutritionLabel } from '../domain/parsers.js';

const SRC_BADGE = { base: ['', 'Genérico'], off: ['info', 'Open Food Facts'], custom: ['accent', 'Personal'], recipe: ['good', 'Receta'], label: ['accent', 'Etiqueta'] };
export const srcBadge = (f) => { const b = SRC_BADGE[f?.source] || SRC_BADGE.custom; return html`<span class="badge ${b[0]}">${b[1]}</span>`; };
const v = (x, dec = 1) => (x == null ? 's/d' : fmt(x, dec));
export const macroLine = (n, { per = '' } = {}) => html`<span class="num">${n.kcal == null ? 's/d' : fmt(n.kcal)} kcal${per} · P ${v(n.protein)} · H ${v(n.carbs)} · G ${v(n.fat)}</span>`;

/** Valores por defecto de cantidad para un alimento. */
async function defaultQty(food) {
  const last = (await kv.get('lastQty', {}))[food.id];
  if (last) return last;
  const portion = (food.units || []).find((u) => u.name === 'ración') || (food.units || [])[0];
  if (portion) return { qty: 1, unit: portion.name };
  return { qty: 100, unit: food.unit === 'ml' ? 'ml' : 'g' };
}
async function rememberQty(food, qty, unit) {
  const m = await kv.get('lastQty', {});
  m[food.id] = { qty, unit };
  await kv.set('lastQty', m);
}

/**
 * Abre el selector. Devuelve:
 *  { type:'food', food, qty, unit, state, meal } | { type:'quick', name, declared, meal } | { type:'saved', saved, meal } | null
 */
export async function pickFood({ title = 'Añadir alimento', meal = 'desayuno', showMeal = true, allowQuick = true, allowSaved = true, allowRecipes = true, initialQuery = '' } = {}) {
  const settings = await getSettings();
  const [list, favs, recipes, saved] = await Promise.all([allFoods(), getFavorites(), allowRecipes ? db.getAll('recipes') : [], allowSaved ? db.getAll('savedMeals') : []]);
  const fmap = new Map(list.map((f) => [f.id, f]));
  const recipeFoods = recipes.map((r) => recipeAsFood(r, fmap));
  const everything = [...list, ...recipeFoods];
  const recentEntries = sortBy(await db.range('diary', 'date', addDays(today(), -60), today()), (e) => e.createdAt || 0, -1);
  const recentIds = [...new Set(recentEntries.map((e) => e.foodId).filter(Boolean))];
  const byId = new Map(everything.map((f) => [f.id, f]));
  const recent = recentIds.map((id) => byId.get(id)).filter(Boolean).slice(0, 40);

  const state = { screen: 'search', tab: 'todos', q: initialQuery, offResults: null, offLoading: false, offError: '', food: null, qty: null, unit: 'g', st: null, meal };

  return modal({
    title, size: 'wide',
    body: '<div data-fp></div>',
    onMount: (el, close) => {
      const host = el.querySelector('[data-fp]');
      const head = el.querySelector('.modal-head h2');
      const foodRow = (f) => html`<div class="item click" data-pick="${f.id}">
        <div class="grow"><div class="t ellipsis">${f.name}${f.brand ? html` <span class="faint">· ${f.brand}</span>` : ''}</div>
        <div class="s">${macroLine(f.per100 || {}, { per: '/100' + (f.unit === 'ml' ? ' ml' : ' g') })}</div></div>
        ${srcBadge(f)}${f.source !== 'recipe' ? html`<button class="btn btn-ghost btn-icon btn-sm" data-fav="${f.id}" aria-label="Favorito" style="color:${favs.has(f.id) ? 'var(--warn-mark)' : 'var(--text-3)'}">${icon('star', 18, favs.has(f.id) ? 'style="fill:currentColor"' : '')}</button>` : ''}</div>`;
      const listFor = () => {
        const q = state.q.trim();
        if (state.tab === 'favoritos') return everything.filter((f) => favs.has(f.id) && (!q || searchFoods([f], q).length));
        if (state.tab === 'recientes') return q ? searchFoods(recent, q, 40) : recent;
        if (state.tab === 'recetas') return q ? searchFoods(recipeFoods, q, 40) : recipeFoods;
        if (state.tab === 'mios') { const mine = list.filter((f) => f.source !== 'base'); return q ? searchFoods(mine, q, 60) : mine; }
        return q ? searchFoods(everything, q, 40) : [...recent.slice(0, 8), ...list.filter((f) => !recentIds.includes(f.id)).slice(0, 25)];
      };
      const drawSearch = () => {
        head.textContent = title;
        const tabs = [['todos', 'Todos'], ['favoritos', 'Favoritos'], ['recientes', 'Recientes'], allowRecipes && ['recetas', 'Recetas'], allowSaved && ['guardadas', 'Comidas guardadas'], ['mios', 'Mis alimentos']].filter(Boolean);
        const items = state.tab === 'guardadas' ? null : listFor();
        host.innerHTML = String(html`<div class="stack">
          <div class="row"><div class="grow"><input data-q type="search" placeholder="Buscar alimento, marca o receta…" value="${state.q}" autocomplete="off"></div></div>
          ${seg('fptab', tabs, state.tab)}
          <div class="btn-row">
            <button class="btn btn-sm" data-do="barcode">${icon('barcode', 16)}Código de barras</button>
            ${settings.ocrEnabled ? html`<button class="btn btn-sm" data-do="label">${icon('camera', 16)}Foto de etiqueta</button>` : ''}
            <button class="btn btn-sm" data-do="create">${icon('plus', 16)}Crear alimento</button>
            ${allowQuick ? html`<button class="btn btn-sm" data-do="quick">${icon('zap', 16)}Entrada rápida</button>` : ''}
          </div>
          ${showMeal ? selectField({ label: 'Comida', name: 'meal', value: state.meal, options: MEALS.map((m) => [m.key, m.label]) }) : ''}
          ${state.tab === 'guardadas'
            ? (saved.length ? html`<div class="list">${saved.map((s) => html`<div class="item click" data-saved="${s.id}"><span class="ico accent">${icon('utensils', 18)}</span><div class="grow"><div class="t">${s.name}</div><div class="s">${s.items.map((i) => i.name).join(', ')}</div></div><button class="btn btn-ghost btn-icon btn-sm" data-delsaved="${s.id}" aria-label="Eliminar">${icon('trash', 16)}</button></div>`)}</div>` : html`<p class="muted small center" style="padding:16px">Aún no tienes comidas guardadas. En Nutrición, abre el menú de una comida y pulsa «Guardar como comida».</p>`)
            : html`<div class="list" data-results>${items.length ? items.map(foodRow) : html`<p class="muted small center" style="padding:16px">${state.q ? 'Sin resultados en tus alimentos.' : 'No hay alimentos en esta lista.'}</p>`}</div>`}
          ${state.tab === 'todos' && state.q.trim().length >= 2 && settings.offEnabled ? html`<div>
            ${state.offResults ? html`<div class="section-title" style="margin-top:6px">Open Food Facts</div><div class="list">${state.offResults.length ? state.offResults.map(foodRow) : html`<p class="muted small">Sin resultados en Open Food Facts.</p>`}</div>`
              : html`<button class="btn btn-block" data-do="off" ${state.offLoading ? 'disabled' : ''}>${state.offLoading ? raw('<span class="spinner"></span>') : icon('search', 16)}Buscar «${state.q.trim()}» en Open Food Facts</button>`}
            ${state.offError ? html`<p class="small t-bad mt-1">${state.offError}</p>` : ''}
            <p class="tiny faint mt-1">Base de datos abierta y gratuita. Solo se envía el texto buscado.</p></div>` : ''}
        </div>`);
        const qi = host.querySelector('[data-q]');
        qi.addEventListener('input', debounce(() => { state.q = qi.value; state.offResults = null; state.offError = ''; const pos = qi.selectionStart; drawSearch(); const n = host.querySelector('[data-q]'); n.focus(); n.setSelectionRange(pos, pos); }, 180));
        setTimeout(() => qi.focus(), 50);
      };
      const preview = () => {
        const f = state.food;
        const g = toGrams(f, state.qty, state.unit);
        const n = g ? nutrientsFor(f, g.grams, state.st) : null;
        return { g, n };
      };
      const drawQty = async () => {
        const f = state.food;
        head.textContent = f.name;
        const units = unitOptions(f);
        if (!units.some((u) => u.id === state.unit)) units.push({ id: state.unit, label: state.unit });
        host.innerHTML = String(html`<div class="stack">
          <div class="row wrap" style="gap:6px">${srcBadge(f)}${f.brand ? html`<span class="badge">${f.brand}</span>` : ''}${f.incomplete ? html`<span class="badge warn">${icon('alert', 12)}Receta con datos incompletos</span>` : ''}</div>
          <div class="small muted">${macroLine(f.per100 || {}, { per: '/100' + (f.unit === 'ml' ? ' ml' : ' g') })}${f.sourceNote ? html`<br><span class="tiny faint">${f.sourceNote}</span>` : ''}</div>
          <div class="form-grid">
            ${field({ label: 'Cantidad', name: 'qty', value: state.qty, numeric: true, autofocus: true })}
            ${selectField({ label: 'Unidad', name: 'unit', value: state.unit, options: units.map((u) => [u.id, u.label]) })}
            ${f.cookedFactor ? html`<div class="full"><div class="label mb-2">Peso en</div>${seg('st', [['', 'Crudo'], ['cocinado', 'Cocinado']], state.st || '', { full: true })}<p class="tiny faint mt-1">Los valores son por peso en crudo; en cocinado se convierte con un factor aproximado (${fmt(f.cookedFactor, 2)}).</p></div>` : ''}
            ${showMeal ? html`<div class="full">${selectField({ label: 'Comida', name: 'meal', value: state.meal, options: MEALS.map((m) => [m.key, m.label]) })}</div>` : ''}
          </div>
          <div class="card tight flat" data-prev></div>
          <div class="btn-row"><button class="btn" data-do="back">${icon('left', 16)}Volver</button>
            ${f.source === 'custom' || f.source === 'off' || f.source === 'label' ? html`<button class="btn btn-ghost" data-do="editfood">${icon('edit', 16)}Editar alimento</button>` : ''}
            <button class="btn btn-primary grow" data-do="add">${icon('plus', 16)}Añadir</button></div>
        </div>`);
        const paint = () => {
          const { g, n } = preview();
          host.querySelector('[data-prev]').innerHTML = !g ? `<p class="small t-warn">${icon('alert', 14)} No se puede convertir esta unidad a gramos para este alimento. Usa gramos o añade la unidad al alimento.</p>`
            : String(html`<div class="row between"><b>${g.approx ? '≈ ' : ''}${fmt(g.grams)} ${f.unit === 'ml' && state.unit === 'ml' ? 'ml' : 'g'}</b><span class="mid num">${n.kcal == null ? 's/d' : fmt(n.kcal)} <small class="small muted">kcal</small></span></div>
              <div class="grid g-4 mt-1" style="grid-template-columns:repeat(4,1fr)">${[['protein', 'Prot.', 'var(--p)'], ['carbs', 'Hidr.', 'var(--c)'], ['fat', 'Grasa', 'var(--f)'], ['fiber', 'Fibra', '']].map(([k, l, c]) => html`<div class="center"><div class="tiny muted">${c ? raw(`<i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${c};margin-right:4px"></i>`) : ''}${l}</div><div class="bold num">${v(n[k])}${n[k] != null ? ' g' : ''}</div></div>`)}</div>
              ${g.approx ? html`<p class="tiny faint mt-1">Cantidad aproximada (medida casera o conversión).</p>` : ''}`);
        };
        paint();
        host.querySelector('[name=qty]').addEventListener('input', (e) => { state.qty = num(e.target.value); paint(); });
        host.querySelector('[name=unit]').addEventListener('change', (e) => { state.unit = e.target.value; paint(); });
        host.querySelector('[name=meal]')?.addEventListener('change', (e) => { state.meal = e.target.value; });
        host.querySelector('[data-seg="st"]')?.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; host.querySelectorAll('[data-seg="st"] button').forEach((x) => x.classList.toggle('active', x === b)); state.st = b.dataset.value || null; paint(); });
      };
      const choose = async (f) => {
        if (f.source === 'off' && !(await db.get('foods', f.id))) { await saveFood({ ...f, savedAt: Date.now() }); }
        state.food = f; state.st = null;
        const d = await defaultQty(f);
        state.qty = d.qty; state.unit = d.unit;
        state.screen = 'qty';
        drawQty();
      };
      const lookupBarcode = async (code) => {
        const local = (await db.byIndex('foods', 'barcode', code))[0];
        if (local) return choose(local);
        if (!settings.offEnabled) toast('La búsqueda en Open Food Facts está desactivada en Ajustes', 'info');
        else {
          try {
            toast('Buscando el producto…', 'info', 1500);
            const p = await productByBarcode(code);
            if (p) { await saveFood({ ...p, savedAt: Date.now() }); invalidateFoods(); return choose(p); }
            toast('Producto no encontrado en Open Food Facts. Introduce los datos de la etiqueta.', 'warn', 4000);
          } catch (e) { toast(e.message, 'bad', 4000); }
        }
        const f = await editFoodDialog(newCustomFood({ barcode: code }), { title: 'Nuevo producto' });
        if (f) choose(f);
      };
      el.addEventListener('click', async (e) => {
        const fav = e.target.closest('[data-fav]');
        if (fav) { e.stopPropagation(); const on = await toggleFavorite(fav.dataset.fav); on ? favs.add(fav.dataset.fav) : favs.delete(fav.dataset.fav); return drawSearch(); }
        const delS = e.target.closest('[data-delsaved]');
        if (delS) { e.stopPropagation(); if (await confirmDialog('¿Eliminar esta comida guardada?', { danger: true, ok: 'Eliminar' })) { await db.del('savedMeals', delS.dataset.delsaved); saved.splice(saved.findIndex((s) => s.id === delS.dataset.delsaved), 1); drawSearch(); } return; }
        const p = e.target.closest('[data-pick]');
        if (p) { const f = byId.get(p.dataset.pick) || state.offResults?.find((x) => x.id === p.dataset.pick); if (f) choose(f); return; }
        const s = e.target.closest('[data-saved]');
        if (s) return close({ type: 'saved', saved: saved.find((x) => x.id === s.dataset.saved), meal: host.querySelector('[name=meal]')?.value || state.meal });
        const segB = e.target.closest('[data-seg="fptab"] button');
        if (segB) { state.tab = segB.dataset.value; return drawSearch(); }
        const d = e.target.closest('[data-do]')?.dataset.do;
        if (!d) return;
        if (d === 'off') {
          state.offLoading = true; state.offError = ''; drawSearch();
          try { state.offResults = await searchOFF(state.q.trim()); state.offResults.forEach((f) => byId.set(f.id, f)); } catch (err) { state.offError = err.message; }
          state.offLoading = false; drawSearch();
        } else if (d === 'back') { state.screen = 'search'; drawSearch(); }
        else if (d === 'add') {
          if (!state.qty || state.qty <= 0) return toast('Indica una cantidad válida', 'warn');
          if (!toGrams(state.food, state.qty, state.unit)) return toast('Esa unidad no se puede convertir para este alimento', 'warn');
          await rememberQty(state.food, state.qty, state.unit);
          close({ type: 'food', food: state.food, qty: state.qty, unit: state.unit, state: state.st, meal: host.querySelector('[name=meal]')?.value || state.meal });
        } else if (d === 'editfood') {
          const f = await editFoodDialog(state.food);
          if (f) { state.food = f; byId.set(f.id, f); drawQty(); }
        } else if (d === 'create') {
          const f = await editFoodDialog(newCustomFood({ name: state.q.trim() ? state.q.trim().replace(/^./, (c) => c.toUpperCase()) : '' }));
          if (f) { list.unshift(f); byId.set(f.id, f); everything.unshift(f); choose(f); }
        } else if (d === 'quick') {
          const r = await quickEntryDialog();
          if (r) close({ type: 'quick', ...r, meal: host.querySelector('[name=meal]')?.value || state.meal });
        } else if (d === 'barcode') {
          const code = await scanBarcode();
          if (code) lookupBarcode(code);
        } else if (d === 'label') {
          const f = await labelToFood();
          if (f) { byId.set(f.id, f); choose(f); }
        }
      });
      el.addEventListener('change', (e) => { if (e.target.name === 'meal') state.meal = e.target.value; });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && state.screen === 'qty' && e.target.name === 'qty') { e.preventDefault(); el.querySelector('[data-do="add"]')?.click(); } });
      drawSearch();
    },
  });
}

/** Entrada rápida: nombre + valores declarados (sin alimento de base de datos). */
export async function quickEntryDialog(prefill = {}) {
  return modal({
    title: 'Entrada rápida',
    body: String(html`<form class="stack"><p class="small muted">Para comidas fuera de casa o cuando ya conoces los valores. Deja en blanco lo que no sepas: no se inventará.</p>
      ${field({ label: 'Descripción', name: 'name', value: prefill.name || '', placeholder: 'Ej. Menú del día', autofocus: true })}
      <div class="form-grid">${NUTRIENTS.slice(0, 5).map((n) => field({ label: `${n.label} (${n.unit})`, name: n.key, numeric: true, value: prefill.declared?.[n.key] ?? '' }))}</div></form>`),
    actions: [{ label: 'Cancelar' }, { label: 'Añadir', kind: 'btn-primary', handler: ({ form }) => {
      const name = form.name.value.trim();
      const declared = {};
      for (const n of NUTRIENTS) declared[n.key] = form[n.key] ? num(form[n.key].value) : null;
      if (!name) { toast('Escribe una descripción', 'warn'); return false; }
      if (declared.kcal == null && declared.protein == null && declared.carbs == null && declared.fat == null) { toast('Indica al menos las calorías o algún macronutriente', 'warn'); return false; }
      return { name, declared };
    } }],
  });
}

/** Crear / editar un alimento personalizado. Devuelve el alimento guardado. */
export async function editFoodDialog(food, { title, ocrNote = false } = {}) {
  const f = { ...newCustomFood(), ...food, per100: { ...newCustomFood().per100, ...(food.per100 || {}) } };
  const isBaseCopy = f.source === 'base';
  const portion = (f.units || []).find((u) => u.name === 'ración');
  const other = (f.units || []).find((u) => u.name !== 'ración');
  return modal({
    title: title || (food.name ? 'Editar alimento' : 'Nuevo alimento'), size: 'wide',
    body: String(html`<form class="stack">
      ${ocrNote ? html`<div class="notice warn">${icon('alert', 18)}<div>Valores leídos de la foto por OCR. <b>Compruébalos con la etiqueta</b> antes de guardar; los que no se han podido leer quedan en blanco.</div></div>` : ''}
      ${f.source === 'off' ? html`<div class="notice neutral">${icon('info', 18)}<div class="small">Datos de Open Food Facts (aportados por la comunidad). Puedes corregirlos con la etiqueta del envase.</div></div>` : ''}
      <div class="form-grid">
        ${field({ label: 'Nombre', name: 'name', value: f.name, cls: 'full', autofocus: !f.name })}
        ${field({ label: 'Marca (opcional)', name: 'brand', value: f.brand })}
        ${field({ label: 'Código de barras', name: 'barcode', value: f.barcode, inputmode: 'numeric' })}
        ${selectField({ label: 'Categoría (lista de la compra)', name: 'category', value: f.category || guessCategory(f.name), options: SHOP_CATEGORIES })}
        ${selectField({ label: 'Valores referidos a', name: 'unit', value: f.unit, options: [['g', '100 g'], ['ml', '100 ml']] })}
      </div>
      <div class="label">Información nutricional por 100 g / 100 ml</div>
      <div class="form-grid cols-4">${NUTRIENTS.map((n) => field({ label: `${n.label} (${n.unit})`, name: 'n_' + n.key, numeric: true, value: f.per100[n.key] ?? '' }))}</div>
      <div class="form-grid cols-4">
        ${field({ label: 'Ración (g o ml)', name: 'serving', numeric: true, value: portion?.g ?? '', hint: 'Para registrar por raciones' })}
        ${field({ label: 'Otra unidad', name: 'uname', value: other?.name || '', placeholder: 'unidad, rebanada…' })}
        ${field({ label: 'Peso de esa unidad (g)', name: 'ug', numeric: true, value: other?.g ?? '' })}
        ${field({ label: 'Factor cocinado/crudo', name: 'cf', numeric: true, value: f.cookedFactor ?? '', hint: 'Opcional. Ej. arroz 2,5; carne 0,75' })}
      </div>
      ${isBaseCopy ? html`<p class="small muted">Se guardará como alimento personal con tus correcciones; el genérico no se modifica.</p>` : ''}
    </form>`),
    actions: [{ label: 'Cancelar' }, { label: 'Guardar alimento', kind: 'btn-primary', handler: async ({ form }) => {
      const name = form.name.value.trim();
      if (!name) { toast('El alimento necesita un nombre', 'warn'); return false; }
      const per100 = {};
      for (const n of NUTRIENTS) per100[n.key] = num(form['n_' + n.key].value);
      if (per100.kcal == null && per100.protein == null && per100.carbs == null && per100.fat == null) { toast('Introduce al menos las calorías o un macronutriente', 'warn'); return false; }
      if (Object.values(per100).some((x) => x != null && x < 0)) { toast('Los valores no pueden ser negativos', 'warn'); return false; }
      if ((per100.protein || 0) + (per100.carbs || 0) + (per100.fat || 0) > 101) { toast('La suma de macronutrientes supera 100 g por 100 g: revisa los valores', 'warn'); return false; }
      const units = [];
      const sv = num(form.serving.value);
      if (sv) units.push({ name: 'ración', g: sv });
      const un = form.uname.value.trim().toLowerCase(), ug = num(form.ug.value);
      if (un && ug) units.push({ name: un, g: ug });
      const out = {
        ...f, id: isBaseCopy ? uid('f') : f.id, name, brand: form.brand.value.trim(), barcode: form.barcode.value.replace(/\D/g, ''), category: form.category.value,
        unit: form.unit.value, per100, units, cookedFactor: num(form.cf.value), source: f.source === 'base' ? 'custom' : f.source || 'custom', updatedAt: Date.now(),
      };
      if (f.source === 'off') out.sourceNote = 'Open Food Facts (corregido por el usuario)';
      await saveFood(out);
      toast('Alimento guardado');
      return out;
    } }],
  });
}

/** Escanea un código de barras con la cámara (BarcodeDetector) o permite escribirlo. */
export async function scanBarcode() {
  const supported = 'BarcodeDetector' in window;
  let stream = null, raf = null;
  const stop = () => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  const r = await modal({
    title: 'Código de barras',
    body: String(html`<div class="stack">
      ${supported ? html`<div style="position:relative;border-radius:14px;overflow:hidden;background:#000;aspect-ratio:4/3"><video data-v playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
        <div style="position:absolute;left:12%;right:12%;top:40%;height:20%;border:2px solid rgba(255,255,255,.8);border-radius:10px"></div></div>
        <p class="small muted" data-st>Iniciando cámara…</p>
        <button type="button" class="btn btn-sm" data-photo>${icon('image', 16)}Leer desde una foto</button>`
      : html`<div class="notice neutral">${icon('info', 18)}<div class="small">Este navegador no permite leer códigos con la cámara (función disponible en Chrome para Android, por ejemplo). Escribe los números que aparecen bajo las barras.</div></div>`}
      <form>${field({ label: 'Código (EAN/UPC)', name: 'code', inputmode: 'numeric', placeholder: 'Ej. 8410000000000', autofocus: !supported })}</form></div>`),
    actions: [{ label: 'Cancelar' }, { label: 'Buscar', kind: 'btn-primary', handler: ({ form }) => { const c = form.code.value.replace(/\D/g, ''); if (c.length < 6) { toast('Código no válido', 'warn'); return false; } return c; } }],
    onMount: async (el, close) => {
      if (!supported) return;
      const st = el.querySelector('[data-st]');
      let detector;
      try { detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] }); } catch { detector = new window.BarcodeDetector(); }
      el.querySelector('[data-photo]').addEventListener('click', async () => {
        const file = (await pickFile('image/*', { capture: true }))?.[0];
        if (!file) return;
        try { const bmp = await createImageBitmap(file); const codes = await detector.detect(bmp); if (codes[0]) { stop(); close(codes[0].rawValue); } else toast('No se ha detectado ningún código en la foto', 'warn'); } catch { toast('No se pudo leer la imagen', 'bad'); }
      });
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const video = el.querySelector('[data-v]');
        video.srcObject = stream; await video.play();
        st.textContent = 'Apunta al código de barras';
        const loop = async () => {
          if (!stream) return;
          try { const codes = await detector.detect(video); if (codes[0]?.rawValue) { if (navigator.vibrate) navigator.vibrate(60); stop(); return close(codes[0].rawValue); } } catch {}
          raf = requestAnimationFrame(() => setTimeout(loop, 120));
        };
        loop();
      } catch { st.textContent = 'No se pudo acceder a la cámara. Escribe el código o usa una foto.'; }
    },
  });
  stop();
  return r || null;
}

/** Foto de la etiqueta → OCR → formulario de alimento prerrellenado. */
export async function labelToFood(prefill = {}) {
  const file = (await pickFile('image/*', { capture: true }))?.[0];
  if (!file) return null;
  let status;
  const prog = modal({ title: 'Leyendo etiqueta', dismissable: false, body: `<div class="center" style="padding:20px"><span class="spinner"></span><p class="mt-2 muted" data-s>Preparando…</p></div>`, onMount: (el, close) => { status = { el, close }; } });
  try {
    const text = await ocrImage(file, (m) => { const s = status?.el.querySelector('[data-s]'); if (s) s.textContent = m; });
    status.close();
    await prog;
    const { per100, found } = parseNutritionLabel(text);
    if (!found) toast('No se han reconocido valores en la foto. Introdúcelos a mano.', 'warn', 4000);
    return editFoodDialog(newCustomFood({ ...prefill, source: 'label', sourceNote: 'Etiqueta del envase (OCR revisado por el usuario)', per100 }), { title: 'Datos de la etiqueta', ocrNote: !!found });
  } catch (e) {
    status?.close();
    toast(e.message || 'No se pudo leer la etiqueta', 'bad', 5000);
    return editFoodDialog(newCustomFood(prefill), { title: 'Nuevo alimento' });
  }
}

/* ======================= RECETAS ======================= */
export async function recipesDialog() {
  for (;;) {
    const [recipes, fmap] = await Promise.all([db.getAll('recipes'), foodsMap()]);
    const r = await modal({
      title: 'Recetas', size: 'wide',
      body: String(html`<div class="stack"><p class="small muted">Combina alimentos en una receta y regístrala por raciones o por gramos. Los valores se calculan a partir de sus ingredientes.</p>
        ${recipes.length ? html`<div class="list">${sortBy(recipes, (x) => x.name).map((rc) => { const f = fmap.get('r:' + rc.id); const per = f?.units?.[0]; const n = per ? nutrientsFor(f, per.g) : null; return html`<div class="item click" data-r="${rc.id}"><span class="ico accent">${icon('book', 18)}</span><div class="grow"><div class="t">${rc.name}</div><div class="s">${rc.ingredients.length} ingredientes · ${rc.servings || 1} raciones${n ? html` · por ración: ${macroLine(n)}` : ''}</div></div>${f?.incomplete ? html`<span class="badge warn">Incompleta</span>` : ''}${icon('right', 18)}</div>`; })}</div>` : html`<p class="muted center" style="padding:16px">Aún no hay recetas.</p>`}</div>`),
      actions: [{ label: 'Cerrar' }, { label: 'Nueva receta', kind: 'btn-primary', icon: 'plus', value: 'new' }],
      onMount: (el, close) => el.addEventListener('click', (e) => { const x = e.target.closest('[data-r]'); if (x) close({ edit: x.dataset.r }); }),
    });
    if (!r) return;
    const rc = r === 'new' ? { id: uid('rc'), name: '', servings: 1, cookedWeight: null, notes: '', ingredients: [] } : recipes.find((x) => x.id === r.edit);
    await editRecipe(rc, r === 'new');
  }
}
async function editRecipe(recipe, isNew) {
  const d = JSON.parse(JSON.stringify(recipe));
  const fmap = await foodsMap();
  await modal({
    title: isNew ? 'Nueva receta' : 'Editar receta', size: 'wide', body: '<div data-re></div>',
    actions: [!isNew && { label: 'Eliminar', kind: 'btn-danger', handler: async () => { if (!(await confirmDialog('¿Eliminar esta receta?', { danger: true, ok: 'Eliminar' }))) return false; await db.del('recipes', d.id); invalidateFoods(); toast('Receta eliminada'); } },
      { label: 'Cancelar' },
      { label: 'Guardar', kind: 'btn-primary', handler: async () => {
        d.name = d.name.trim();
        if (!d.name) { toast('Pon un nombre a la receta', 'warn'); return false; }
        if (!d.ingredients.length) { toast('Añade al menos un ingrediente', 'warn'); return false; }
        d.servings = Math.max(1, Math.round(d.servings || 1));
        await db.put('recipes', d); invalidateFoods(); toast('Receta guardada');
      } }].filter(Boolean),
    onMount: (el) => {
      const host = el.querySelector('[data-re]');
      const draw = () => {
        const f = recipeAsFood(d, fmap);
        const portion = f.units[0];
        const n = portion ? nutrientsFor(f, portion.g) : null;
        host.innerHTML = String(html`<div class="stack">
          <div class="form-grid cols-3">${field({ label: 'Nombre', name: 'rname', value: d.name, cls: 'full' })}${field({ label: 'Raciones', name: 'servings', numeric: true, value: d.servings })}${field({ label: 'Peso final cocinado (g)', name: 'cw', numeric: true, value: d.cookedWeight ?? '', hint: 'Opcional: para registrar por gramos de receta hecha' })}</div>
          <div class="label">Ingredientes</div>
          <div class="list">${d.ingredients.map((ing, i) => { const food = fmap.get(ing.foodId); const g = food ? toGrams(food, ing.qty, ing.unit) : null; const nn = g ? nutrientsFor(food, g.grams, ing.state) : null; return html`<div class="item"><div class="grow"><div class="t">${ing.name}${ing.state === 'cocinado' ? ' (cocinado)' : ''}</div><div class="s">${fmt(ing.qty, 1)} ${ing.unit}${nn ? html` · ${macroLine(nn)}` : html` · <span class="t-warn">sin datos</span>`}</div></div><button type="button" class="btn btn-ghost btn-icon btn-sm" data-del="${i}" aria-label="Quitar">${icon('trash', 16)}</button></div>`; })}</div>
          <button type="button" class="btn" data-add>${icon('plus', 16)}Añadir ingrediente</button>
          ${n ? html`<div class="card tight flat"><div class="small muted">Por ración (${fmt(portion.g)} g)</div><div class="bold">${macroLine(n)}</div>${f.incomplete ? html`<p class="tiny t-warn mt-1">Algún ingrediente no tiene todos los datos: los totales pueden estar incompletos.</p>` : ''}</div>` : ''}
          ${field({ label: 'Preparación / notas', name: 'notes', value: d.notes || '' })}</div>`);
      };
      draw();
      host.addEventListener('input', (e) => {
        if (e.target.name === 'rname') d.name = e.target.value;
        if (e.target.name === 'servings') d.servings = num(e.target.value) || 1;
        if (e.target.name === 'cw') d.cookedWeight = num(e.target.value);
        if (e.target.name === 'notes') d.notes = e.target.value;
      });
      host.addEventListener('change', (e) => { if (['servings', 'cw'].includes(e.target.name)) draw(); });
      host.addEventListener('click', async (e) => {
        const del = e.target.closest('[data-del]');
        if (del) { d.ingredients.splice(+del.dataset.del, 1); return draw(); }
        if (e.target.closest('[data-add]')) {
          const r = await pickFood({ title: 'Añadir ingrediente', showMeal: false, allowQuick: false, allowSaved: false, allowRecipes: false });
          if (r?.type === 'food') { fmap.set(r.food.id, r.food); d.ingredients.push({ foodId: r.food.id, name: r.food.name, qty: r.qty, unit: r.unit, state: r.state }); draw(); }
        }
      });
    },
  });
}

/** Línea corta de cantidad: «150 g», «2 unidad». */
export const qtyText = (qty, unit) => `${fmt(qty, qty % 1 ? 1 : 0)} ${unit === 'unidad' && qty !== 1 ? 'unidades' : unit === 'ración' && qty !== 1 ? 'raciones' : unit}`;
export { round };
