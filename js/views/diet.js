// Dieta: plan del día (hecha / ajustar / sustituir / omitir), planificado vs consumido,
// lista de dietas, editor por días y comidas, e importación con revisión.
import { html, raw, esc, fmt, num, uid, today, addDays, fmtDate, relDay, isISO, deepClone, sortBy, pickFile, download, slug, WEEKDAYS, WEEKDAYS_3 } from '../core/utils.js';
import { icon, onAction, modal, actionSheet, confirmDialog, toast, emptyState, field, selectField, seg, dayChips, bindInputs, progressBar } from '../core/ui.js';
import { db, kv } from '../core/db.js';
import { getProfile, getActiveRoutine } from '../domain/store.js';
import { MEALS, NUTRIENTS, mealLabel } from '../domain/constants.js';
import { diaryFor, dayLog, saveDayLog, dayPlanFor, itemNutrients, mealTotals, planTotals, logPlannedMeal, setMealStatus, dietAdherence, totalsOf } from '../domain/nutrition.js';
import { foodsMap, allFoods, unitOptions, sumNutrients } from '../domain/foods.js';
import { newDiet, newDayPlan, newMeal, newDietItem, parseDietText, parseDietTable, parseDietItem } from '../domain/parsers.js';
import { fileToContent, sheetsToText, ACCEPT_DOCS } from '../core/importers.js';
import { pickFood, macroLine, qtyText } from './foodpicker.js';
import { addFlow } from './nutrition.js';
import { PdfDoc } from '../core/pdfwriter.js';

const STATUS = { active: ['good', 'Activa'], draft: ['', 'Borrador'], archived: ['', 'Archivada'] };
const MEAL_ST = {
  done: ['good', 'check', 'Hecha'], modified: ['info', 'edit', 'Modificada'], substituted: ['warn', 'swap', 'Con sustituciones'], skipped: ['', 'x', 'Omitida'],
};
const PLAN_TYPES = [['train', 'Día de entrenamiento'], ['rest', 'Día de descanso'], ['any', 'Cualquier día']];
const kc = (t) => (t.count && t.missing.kcal === t.count ? '—' : fmt(t.kcal));

export default {
  async render(root, ctx) {
    const [mode, id] = ctx.params;
    if (mode === 'lista') return renderList(root, ctx);
    if (mode === 'editar') return renderEditor(root, ctx, id);
    if (mode === 'importar') return renderImport(root, ctx);
    return renderDay(root, ctx);
  },
};

export async function activateDiet(d) {
  for (const o of await db.getAll('diets')) if (o.status === 'active' && o.id !== d.id) await db.put('diets', { ...o, status: 'archived', archivedAt: Date.now() });
  await db.put('diets', { ...d, status: 'active', activatedAt: Date.now(), updatedAt: Date.now() });
}

/* ======================= DÍA ======================= */
async function renderDay(root, ctx) {
  const date = isISO(ctx.query.fecha) ? ctx.query.fecha : today();
  const diets = await db.getAll('diets');
  const diet = diets.find((d) => d.status === 'active');
  if (!diet) {
    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Dieta</h1><div class="sub">Tu plan de alimentación por días y comidas</div></div>
        <div class="actions">${diets.length ? html`<a class="btn" href="#/dieta/lista">${icon('list', 18)}Mis dietas</a>` : ''}</div></div>
      <div class="card">${emptyState('utensils', diets.length ? 'No hay ninguna dieta activa' : 'Aún no tienes una dieta', 'Introduce tu plan a mano o importa el de tu nutricionista (texto, PDF, Word, Excel o foto). Podrás marcar comidas como hechas, ajustar cantidades y sustituir alimentos.',
        html`<a class="btn" href="#/dieta/importar">${icon('upload', 18)}Importar</a><a class="btn btn-primary" href="#/dieta/editar/nueva">${icon('plus', 18)}Crear dieta</a>`)}</div>`);
    return;
  }
  const [routine, profile, fmap, log, entries] = await Promise.all([getActiveRoutine(), getProfile(), foodsMap(), dayLog(date), diaryFor(date)]);
  const override = log.planOverride?.[diet.id] || null;
  const plan = dayPlanFor(diet, date, routine, profile, override);
  const autoPlan = dayPlanFor(diet, date, routine, profile);
  const pt = plan ? planTotals(plan, fmap) : null;
  const consumed = totalsOf(entries);
  const adh = await dietAdherence(addDays(today(), -6), today(), { diet, routine, profile });
  const planEntryIds = new Set(Object.values(log.meals || {}).flatMap((m) => m.entryIds || []));
  const outside = entries.filter((e) => !planEntryIds.has(e.id));
  const go = (d) => ctx.navigate(`#/dieta${d === today() ? '' : '?fecha=' + d}`);

  const itemRow = (it) => {
    const n = itemNutrients(it, fmap);
    const food = it.foodId ? fmap.get(it.foodId) : null;
    return html`<div class="item" style="padding:8px 2px">
      <div class="grow"><div class="t" style="font-size:14px">${it.name}${it.state ? html` <span class="faint small">(${it.state})</span>` : ''}</div>
      <div class="s">${it.qty != null ? qtyText(it.qty, it.unit) : 'Cantidad sin indicar'}${n.grams != null && !['g', 'ml'].includes(it.unit) ? ` (${n.approx ? '≈' : ''}${fmt(n.grams)} g)` : ''}${it.note ? ' · ' + it.note : ''}
        ${n.unknown ? html` · <a href="#" data-action="link" data-item="${it.id}" class="t-warn">${icon('alert', 12)} sin datos · asignar alimento</a>` : n.declared && !food ? html` · <span class="faint">valores del plan</span>` : ''}</div></div>
      <div class="num small bold">${n.kcal == null ? html`<span class="faint">—</span>` : fmt(n.kcal)}</div></div>`;
  };
  const mealCard = (m) => {
    const st = log.meals?.[m.id];
    const mt = mealTotals(m, fmap);
    const logged = st?.entryIds?.length ? entries.filter((e) => st.entryIds.includes(e.id)) : [];
    const S = st ? MEAL_ST[st.status] : null;
    return html`<div class="card" style="${st?.status === 'skipped' ? 'opacity:.6' : ''}">
      <div class="row between top"><div class="grow"><div class="row wrap" style="gap:8px"><b style="font-size:16px">${m.name || mealLabel(m.key)}</b>${m.time ? html`<span class="small faint">${m.time}</span>` : ''}${S ? html`<span class="badge ${S[0]}">${icon(S[1], 12)}${S[2]}</span>` : html`<span class="badge">Pendiente</span>`}</div>
        <div class="tiny muted num mt-1">Plan: ${kc(mt)} kcal${mt.missing.kcal && mt.missing.kcal < mt.count ? '*' : ''} · P ${fmt(mt.protein)} · H ${fmt(mt.carbs)} · G ${fmt(mt.fat)} g</div></div></div>
      <div class="list mt-1">${m.items.map(itemRow)}</div>
      ${st && logged.length && st.status !== 'done' ? html`<div class="notice neutral mt-1"><div class="small"><b>Consumido:</b> ${logged.map((e) => `${e.name} ${qtyText(e.qty, e.unit)}`).join(', ')} · ${fmt(totalsOf(logged).kcal)} kcal${st.substitutions?.length ? html`<br>${icon('swap', 12)} ${st.substitutions.map((s) => `${s.from} → ${s.to}`).join(' · ')}` : ''}</div></div>` : ''}
      <div class="btn-row mt-2">${st
        ? html`<button class="btn btn-sm" data-action="undo" data-meal="${m.id}">${icon('refresh', 14)}Deshacer</button>${st.status !== 'skipped' ? html`<a class="btn btn-sm btn-ghost" href="#/nutricion${date !== today() ? '?fecha=' + date : ''}">${icon('apple', 14)}Ver en el diario</a>` : ''}`
        : html`<button class="btn btn-sm btn-good" data-action="done" data-meal="${m.id}">${icon('check', 14)}Hecha</button>
          <button class="btn btn-sm" data-action="adjust" data-meal="${m.id}">${icon('edit', 14)}Modificar</button>
          <button class="btn btn-sm" data-action="adjust" data-meal="${m.id}" data-sub="1">${icon('swap', 14)}Sustituir</button>
          <button class="btn btn-sm btn-ghost" data-action="skip" data-meal="${m.id}">${icon('x', 14)}Omitir</button>`}</div>
    </div>`;
  };
  const cmpRow = (k, label, unit, dec, color) => {
    const p = pt[k], c = consumed[k];
    const pMissing = pt.count && pt.missing[k] === pt.count;
    return html`<div class="macro"><div class="row between"><span class="small">${color ? raw(`<i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:6px"></i>`) : ''}${label}</span>
      <span class="small num"><b>${fmt(c, dec)}</b><span class="faint"> consumido / ${pMissing ? '—' : fmt(p, dec)} ${unit} plan</span></span></div>${progressBar(c, pMissing ? 0 : p, { color })}</div>`;
  };
  const unknownCount = plan ? plan.meals.flatMap((m) => m.items).filter((i) => itemNutrients(i, fmap).unknown).length : 0;

  root.innerHTML = String(html`
    <div class="page-head"><div><h1>Dieta</h1><div class="sub">${diet.name}${diet.author ? ' · ' + diet.author : ''}</div></div>
      <div class="actions"><a class="btn btn-sm" href="#/dieta/lista">${icon('list', 16)}Mis dietas</a><a class="btn btn-sm" href="#/dieta/editar/${diet.id}">${icon('edit', 16)}Editar</a><a class="btn btn-sm" href="#/compra">${icon('cart', 16)}Compra</a></div></div>
    <div class="row between mb-2">
      <button class="btn btn-icon" data-action="prev" aria-label="Día anterior">${icon('left', 20)}</button>
      <label class="grow center" style="position:relative;cursor:pointer"><div class="bold">${relDay(date)}</div><div class="small muted">${fmtDate(date, 'full')}</div>
        <input type="date" data-date value="${date}" style="position:absolute;inset:0;opacity:0;cursor:pointer" aria-label="Elegir fecha"></label>
      <button class="btn btn-icon" data-action="next" aria-label="Día siguiente">${icon('right', 20)}</button>
    </div>
    ${diet.dayPlans.length > 1 ? html`<div class="mb-2">${seg('plan', diet.dayPlans.map((p) => [p.id, p.name]), plan?.id)}${override && override !== autoPlan?.id ? html` <button class="btn btn-xs btn-ghost" data-action="resetPlan">${icon('refresh', 12)}Usar el automático</button>` : ''}</div>` : ''}
    ${!plan ? html`<div class="card">${emptyState('utensils', 'Esta dieta no tiene planes', 'Edita la dieta para añadir comidas.', html`<a class="btn btn-primary" href="#/dieta/editar/${diet.id}">Editar dieta</a>`)}</div>` : html`
    <div class="grid lg-3">
      <div class="card lg-span-2">
        <div class="card-head"><div class="card-title">${icon('target', 16)}Planificado vs consumido</div><span class="badge">${plan.type === 'train' ? 'Entrenamiento' : plan.type === 'rest' ? 'Descanso' : 'Plan diario'}</span></div>
        <div class="row" style="gap:18px;align-items:flex-end"><div><div class="kpi-label">Planificado</div><div class="big num">${kc(pt)}<small>kcal</small></div></div><div><div class="kpi-label">Consumido</div><div class="big num">${fmt(consumed.kcal)}<small>kcal</small></div></div>
          <div class="grow right small ${pt.kcal && Math.abs(consumed.kcal - pt.kcal) > pt.kcal * 0.1 ? 't-warn' : 'muted'}">${pt.kcal ? `${consumed.kcal - pt.kcal >= 0 ? '+' : '−'}${fmt(Math.abs(consumed.kcal - pt.kcal))} kcal respecto al plan` : ''}</div></div>
        <div class="stack mt-2" style="gap:10px">${cmpRow('protein', 'Proteínas', 'g', 0, 'var(--p)')}${cmpRow('carbs', 'Hidratos', 'g', 0, 'var(--c)')}${cmpRow('fat', 'Grasas', 'g', 0, 'var(--f)')}</div>
        ${unknownCount ? html`<div class="notice warn mt-2">${icon('alert', 16)}<div class="small">${unknownCount} ${unknownCount === 1 ? 'alimento del plan no tiene' : 'alimentos del plan no tienen'} datos nutricionales, así que no suman. Pulsa «asignar alimento» para vincularlos a la base de datos; no se inventan valores.</div></div>` : ''}
      </div>
      <div class="card">
        <div class="card-title">${icon('check', 16)}Cumplimiento (7 días)</div>
        ${adh ? html`<div class="big num mt-1">${fmt(adh.pct)}<small>%</small></div><div class="mt-1">${progressBar(adh.pct, 100, { allowOver: false, color: adh.pct >= 80 ? 'var(--good)' : adh.pct >= 50 ? 'var(--warn-mark)' : 'var(--bad)' })}</div><div class="small muted mt-1">${adh.done} de ${adh.planned} comidas registradas</div>`
          : html`<p class="small muted mt-1">Marca tus comidas para ver el cumplimiento.</p>`}
        <div class="divider"></div>
        <button class="btn btn-block" data-action="allDone">${icon('check', 16)}Marcar pendientes como hechas</button>
      </div>
    </div>
    <div class="section-title">Comidas del plan · ${plan.name}</div>
    <div class="stack">${sortBy(plan.meals, (m) => m.time || '99').map(mealCard)}</div>`}
    <div class="section-title">Fuera del plan <button class="btn btn-xs" data-action="extra">${icon('plus', 14)}Añadir alimento no planificado</button></div>
    <div class="card">${outside.length ? html`<div class="list">${outside.map((e) => html`<div class="item" style="padding:8px 2px"><div class="grow"><div class="t" style="font-size:14px">${e.name}</div><div class="s">${mealLabel(e.meal)} · ${e.qty != null ? qtyText(e.qty, e.unit) : ''}</div></div><div class="num small bold">${e.nutrients.kcal == null ? '—' : fmt(e.nutrients.kcal)}</div></div>`)}</div><p class="small muted mt-1">Total fuera del plan: <b>${fmt(totalsOf(outside).kcal)} kcal</b></p>`
      : html`<p class="small muted">Nada registrado fuera del plan este día.</p>`}</div>
  `);

  const mealById = (mid) => plan.meals.find((m) => m.id === mid);
  const persistDiet = async () => { diet.updatedAt = Date.now(); await db.put('diets', diet); };
  onAction(root, {
    prev: () => go(addDays(date, -1)),
    next: () => go(addDays(date, 1)),
    'seg:plan': async (pid) => { log.planOverride = { ...(log.planOverride || {}), [diet.id]: pid }; await saveDayLog(log); ctx.rerender(); },
    resetPlan: async () => { if (log.planOverride) delete log.planOverride[diet.id]; await saveDayLog(log); ctx.rerender(); },
    done: async (el) => { const m = mealById(el.dataset.meal); await logPlannedMeal({ date, diet, plan, meal: m, items: m.items, foods: fmap }); toast(`${m.name} registrada en el diario`); ctx.rerender(); },
    skip: async (el) => { await setMealStatus(date, el.dataset.meal, 'skipped'); ctx.rerender(); },
    undo: async (el) => { await setMealStatus(date, el.dataset.meal, null); toast('Registro deshecho'); ctx.rerender(); },
    adjust: async (el) => { if (await adjustMeal({ date, diet, plan, meal: mealById(el.dataset.meal), fmap, substitute: !!el.dataset.sub })) ctx.rerender(); },
    allDone: async () => {
      const pending = plan.meals.filter((m) => !log.meals?.[m.id]);
      if (!pending.length) return toast('No hay comidas pendientes', 'info');
      if (!(await confirmDialog(`Se registrarán ${pending.length} comidas tal y como están planificadas.`, { ok: 'Registrar' }))) return;
      for (const m of pending) await logPlannedMeal({ date, diet, plan, meal: m, items: m.items, foods: fmap });
      toast('Comidas registradas'); ctx.rerender();
    },
    extra: async () => { if (await addFlow(date, 'extra', { source: 'extra' })) ctx.rerender(); },
    link: async (el) => {
      const all = diet.dayPlans.flatMap((p) => p.meals.flatMap((m) => m.items));
      const it = all.find((i) => i.id === el.dataset.item);
      if (!it) return;
      const r = await pickFood({ title: `Asignar «${it.name}»`, showMeal: false, allowQuick: false, allowSaved: false, initialQuery: it.name });
      if (r?.type !== 'food') return;
      const same = all.filter((i) => !i.foodId && i.name.toLowerCase() === it.name.toLowerCase());
      for (const i of same) { i.foodId = r.food.id; if (i.qty == null) { i.qty = r.qty; i.unit = r.unit; } if (r.state) i.state = r.state; }
      await persistDiet();
      toast(same.length > 1 ? `Asignado en ${same.length} apariciones de «${it.name}»` : 'Alimento asignado');
      ctx.rerender();
    },
  });
  root.querySelector('[data-date]').addEventListener('change', (e) => { if (isISO(e.target.value)) go(e.target.value); });
}

/** Ajustar una comida antes de registrarla: cantidades, quitar, sustituir o añadir. */
async function adjustMeal({ date, diet, plan, meal, fmap, substitute }) {
  const rows = meal.items.map((i) => ({ ...i, originalId: i.id, include: true, origQty: i.qty, source: 'plan' }));
  const r = await modal({
    title: `${substitute ? 'Sustituir en' : 'Modificar'} ${meal.name || mealLabel(meal.key)}`, size: 'wide', body: '<div data-adj></div>',
    actions: [{ label: 'Cancelar' }, { label: 'Registrar comida', kind: 'btn-primary', handler: () => {
      const items = rows.filter((x) => x.include);
      if (!items.length) { toast('No queda ningún alimento: usa «Omitir» si no la has hecho', 'warn'); return false; }
      return items;
    } }],
    onMount: (el) => {
      const host = el.querySelector('[data-adj]');
      const draw = () => {
        const tot = sumNutrients(rows.filter((x) => x.include).map((x) => itemNutrients(x, fmap)));
        host.innerHTML = String(html`<div class="stack">
          <p class="small muted">${substitute ? 'Pulsa «Cambiar» en el alimento que hayas sustituido y elige el que has tomado.' : 'Ajusta las cantidades que has tomado realmente, desmarca lo que no comiste o añade algo más.'} El plan original no se modifica.</p>
          <div class="list">${rows.map((x, i) => { const n = itemNutrients(x, fmap); return html`<div class="item" style="flex-wrap:wrap;${x.include ? '' : 'opacity:.5'}">
            <input type="checkbox" data-inc="${i}" ${x.include ? 'checked' : ''} aria-label="Incluir">
            <div class="grow" style="min-width:140px"><div class="t" style="font-size:14px">${x.name}${x.source === 'substitution' ? html` <span class="badge warn">sustituye a ${x.substitutedFrom}</span>` : x.source === 'extra' ? html` <span class="badge info">añadido</span>` : ''}</div>
              <div class="s num">${n.kcal == null ? 'sin datos' : fmt(n.kcal) + ' kcal'}${x.origQty != null && x.source === 'plan' && x.qty !== x.origQty ? ` · plan: ${qtyText(x.origQty, x.unit)}` : ''}</div></div>
            <div style="width:84px"><input data-qty="${i}" inputmode="decimal" value="${x.qty != null ? String(x.qty).replace('.', ',') : ''}" aria-label="Cantidad" style="padding:8px;text-align:right"></div>
            <span class="small muted" style="min-width:50px">${x.unit}</span>
            <button type="button" class="btn btn-xs" data-swap="${i}">${icon('swap', 13)}Cambiar</button></div>`; })}</div>
          <button type="button" class="btn btn-sm" data-addx>${icon('plus', 14)}Añadir otro alimento</button>
          <div class="card tight flat"><b>Total:</b> ${macroLine(tot)}${tot.missing.kcal ? html` <span class="faint small">(${tot.missing.kcal} sin datos)</span>` : ''}</div></div>`);
      };
      draw();
      host.addEventListener('change', (e) => {
        if (e.target.dataset.inc != null) { rows[+e.target.dataset.inc].include = e.target.checked; draw(); }
        if (e.target.dataset.qty != null) { rows[+e.target.dataset.qty].qty = num(e.target.value); draw(); }
      });
      host.addEventListener('click', async (e) => {
        const sw = e.target.closest('[data-swap]');
        if (sw) {
          const x = rows[+sw.dataset.swap];
          const p = await pickFood({ title: `Sustituir ${x.name}`, showMeal: false, allowQuick: true, allowSaved: false });
          if (!p) return;
          const repl = p.type === 'food' ? { foodId: p.food.id, name: p.food.name, qty: p.qty, unit: p.unit, state: p.state, declared: null } : { foodId: null, name: p.name, qty: 1, unit: 'ración', state: null, declared: p.declared };
          if (p.type === 'food') fmap.set(p.food.id, p.food);
          Object.assign(x, repl, { id: uid('i'), source: 'substitution', substitutedFrom: x.substitutedFrom || meal.items.find((o) => o.id === x.originalId)?.name || x.name, include: true, origQty: null });
          return draw();
        }
        if (e.target.closest('[data-addx]')) {
          const p = await pickFood({ title: 'Añadir a la comida', showMeal: false, allowSaved: false });
          if (!p) return;
          if (p.type === 'food') { fmap.set(p.food.id, p.food); rows.push({ id: uid('i'), foodId: p.food.id, name: p.food.name, qty: p.qty, unit: p.unit, state: p.state, include: true, source: 'extra', origQty: null }); }
          else if (p.type === 'quick') rows.push({ id: uid('i'), foodId: null, name: p.name, qty: 1, unit: 'ración', declared: p.declared, include: true, source: 'extra', origQty: null });
          draw();
        }
      });
    },
  });
  if (!r) return false;
  const changed = r.length !== meal.items.length || r.some((x) => x.source !== 'plan' || x.qty !== x.origQty);
  const status = r.some((x) => x.source === 'substitution') ? 'substituted' : changed ? 'modified' : 'done';
  await logPlannedMeal({ date, diet, plan, meal, items: r.map((x) => ({ ...x, source: x.source === 'plan' ? 'plan' : x.source })), status, foods: fmap });
  toast('Comida registrada');
  return true;
}

/* ======================= LISTA ======================= */
async function renderList(root, ctx) {
  const diets = await db.getAll('diets');
  const fmap = await foodsMap();
  const groups = [['active', 'Dieta activa'], ['draft', 'Borradores'], ['archived', 'Historial']];
  const card = (d) => html`<div class="card click" data-action="open" data-id="${d.id}">
    <div class="row between top"><div class="grow"><div class="row wrap" style="gap:6px"><h3 style="font-size:17px">${d.name}</h3><span class="badge ${STATUS[d.status]?.[0]}">${STATUS[d.status]?.[1]}</span></div>
      ${d.author ? html`<div class="small muted">${d.author}</div>` : ''}</div>
      <button class="btn btn-ghost btn-icon btn-sm" data-action="menu" data-id="${d.id}" aria-label="Opciones">${icon('more', 20)}</button></div>
    <div class="row wrap mt-2" style="gap:6px">${d.dayPlans.map((p) => { const t = planTotals(p, fmap); return html`<span class="chip sm">${p.name} · ${kc(t)} kcal</span>`; })}</div>
  </div>`;
  root.innerHTML = String(html`
    <div class="page-head"><div><a class="small muted" href="#/dieta">${icon('left', 14)} Dieta</a><h1 class="mt-1">Mis dietas</h1></div>
      <div class="actions"><a class="btn" href="#/dieta/importar">${icon('upload', 18)}Importar</a><a class="btn btn-primary" href="#/dieta/editar/nueva">${icon('plus', 18)}Nueva</a></div></div>
    ${!diets.length ? html`<div class="card">${emptyState('utensils', 'Sin dietas', 'Crea una dieta o importa la de tu nutricionista.')}</div>` : ''}
    ${groups.map(([st, label]) => { const l = sortBy(diets.filter((d) => d.status === st), (d) => d.updatedAt || 0, -1); return l.length ? html`<div class="section-title">${label}</div><div class="stack">${l.map(card)}</div>` : ''; })}
  `);
  onAction(root, {
    open: (el) => ctx.navigate(`#/dieta/editar/${el.dataset.id}`),
    menu: async (el, e) => {
      e.stopPropagation();
      const d = diets.find((x) => x.id === el.dataset.id);
      const v = await actionSheet(d.name, [
        d.status !== 'active' && { label: 'Activar', icon: 'check', value: 'act', sub: 'Se usará en Dieta, Nutrición y Compra' },
        { label: 'Editar', icon: 'edit', value: 'edit' },
        { label: 'Duplicar', icon: 'copy', value: 'dup' },
        { label: 'Exportar PDF', icon: 'printer', value: 'pdf' },
        d.status !== 'archived' && { label: 'Archivar', icon: 'archive', value: 'arch' },
        { label: 'Eliminar', icon: 'trash', value: 'del', danger: true },
      ]);
      if (v === 'act') { await activateDiet(d); toast('Dieta activada'); ctx.rerender(); }
      else if (v === 'edit') ctx.navigate(`#/dieta/editar/${d.id}`);
      else if (v === 'dup') {
        const c = deepClone(d);
        Object.assign(c, { id: uid('diet'), name: `${d.name} (copia)`, status: 'draft', createdAt: Date.now(), updatedAt: Date.now() });
        c.dayPlans.forEach((p) => { p.id = uid('p'); p.meals.forEach((m) => { m.id = uid('m'); m.items.forEach((i) => (i.id = uid('i'))); }); });
        await db.put('diets', c); toast('Dieta duplicada'); ctx.rerender();
      } else if (v === 'pdf') download(dietPdf(d, fmap), `dieta-${slug(d.name)}.pdf`, 'application/pdf');
      else if (v === 'arch') { await db.put('diets', { ...d, status: 'archived', archivedAt: Date.now() }); ctx.rerender(); }
      else if (v === 'del') { if (await confirmDialog(`¿Eliminar «${d.name}»? Lo ya registrado en tu diario se conserva.`, { danger: true, ok: 'Eliminar' })) { await db.del('diets', d.id); ctx.rerender(); } }
    },
  });
}
function dietPdf(d, fmap) {
  const doc = new PdfDoc({ title: d.name, subtitle: d.author || 'Plan de alimentación' });
  if (d.notes) doc.paragraph(d.notes);
  for (const p of d.dayPlans) {
    const t = planTotals(p, fmap);
    doc.heading(`${p.name}${p.weekdays?.length ? ' · ' + p.weekdays.map((w) => WEEKDAYS[w]).join(', ') : ''}`, 1);
    doc.stats([{ label: 'kcal', value: kc(t) }, { label: 'Proteínas', value: fmt(t.protein) + ' g' }, { label: 'Hidratos', value: fmt(t.carbs) + ' g' }, { label: 'Grasas', value: fmt(t.fat) + ' g' }]);
    for (const m of p.meals) {
      doc.heading(`${m.name || mealLabel(m.key)}${m.time ? ' · ' + m.time : ''}`, 2);
      doc.table([{ label: 'Alimento', w: 0.46 }, { label: 'Cantidad', w: 0.18, align: 'right' }, { label: 'kcal', w: 0.12, align: 'right' }, { label: 'P/H/G (g)', w: 0.24, align: 'right' }],
        m.items.map((i) => { const n = itemNutrients(i, fmap); return [`${i.name}${i.state ? ' (' + i.state + ')' : ''}`, i.qty != null ? qtyText(i.qty, i.unit) : '—', n.kcal == null ? 's/d' : fmt(n.kcal), n.unknown ? 's/d' : `${fmt(n.protein)}/${fmt(n.carbs)}/${fmt(n.fat)}`]; }));
    }
  }
  return doc.toBlob();
}

/* ======================= IMPORTAR ======================= */
const EXAMPLE = `Dieta definición - Dra. García
DÍA DE ENTRENAMIENTO
Desayuno (08:00): 80 g copos de avena, 250 ml leche semidesnatada, 1 plátano
Media mañana: 2 yogures griegos 0%, 20 g nueces
Comida: 120 g arroz (peso en crudo), 200 g pechuga de pollo, ensalada con 1 cucharada de aceite de oliva
Merienda: 2 tostadas de pan integral con 60 g pavo
Cena: 200 g merluza, 300 g verduras, 1 cucharada de aceite
DÍA DE DESCANSO
Desayuno: 3 huevos, 60 g pan integral, 1 kiwi
Comida: 150 g lentejas cocidas, 150 g ternera magra
Cena: tortilla de 2 huevos y 3 claras, ensalada`;

async function renderImport(root, ctx) {
  root.innerHTML = String(html`
    <div class="page-head"><div><a class="small muted" href="#/dieta/lista">${icon('left', 14)} Mis dietas</a><h1 class="mt-1">Importar dieta</h1><div class="sub">Texto, PDF, Word, Excel o foto. Revisarás todo antes de guardar.</div></div></div>
    <div class="grid md-2">
      <div class="card stack"><div class="card-title">${icon('upload', 16)}Desde archivo</div>
        <div class="btn-row"><button class="btn" data-action="file">${icon('file', 18)}Elegir archivo</button><button class="btn" data-action="photo">${icon('camera', 18)}Hacer foto</button></div>
        <div data-progress class="small muted"></div>
        <div class="notice neutral">${icon('info', 18)}<div class="small">PDF y fotos usan lectores gratuitos (PDF.js y Tesseract.js) que se descargan la primera vez. Sin conexión, pega el texto.</div></div></div>
      <div class="card stack"><div class="card-title">${icon('list', 16)}Qué se reconoce</div>
        <ul class="small muted" style="margin:0;padding-left:18px;line-height:1.7">
          <li>Días: «Día de entrenamiento», «Descanso», «Lunes»…</li>
          <li>Comidas: desayuno, media mañana, comida, merienda, cena, extra (con hora opcional)</li>
          <li>Ingredientes: <span class="kbd">80 g avena</span>, <span class="kbd">2 huevos</span>, <span class="kbd">1 cucharada de aceite</span></li>
          <li>Crudo/cocinado, y kcal o macros si el plan los indica</li>
          <li>Los alimentos se vinculan a la base de datos; los que no se encuentren quedarán <b>sin datos</b> para que los asignes tú</li>
        </ul></div>
    </div>
    <div class="card mt-2 stack">
      <div class="row between"><div class="card-title">${icon('edit', 16)}Texto de la dieta</div><button class="btn btn-xs btn-ghost" data-action="example">Usar ejemplo</button></div>
      ${field({ label: 'Nombre (opcional)', name: 'dname' })}
      <textarea data-text rows="12" placeholder="${EXAMPLE}"></textarea>
      <button class="btn btn-primary btn-lg" data-action="parse">${icon('sparkles', 18)}Interpretar y revisar</button>
    </div>`);
  const ta = root.querySelector('[data-text]');
  const prog = root.querySelector('[data-progress]');
  const nameVal = () => root.querySelector('[name=dname]').value.trim() || undefined;
  const handle = async (file) => {
    if (!file) return;
    prog.innerHTML = `<span class="spinner"></span> Leyendo ${esc(file.name)}…`;
    try {
      const c = await fileToContent(file, (m) => { prog.innerHTML = `<span class="spinner"></span> ${esc(m)}`; });
      if (c.kind === 'table') {
        const { diet, warnings } = parseDietTable(c.sheets, await allFoods(), { name: nameVal() });
        if (diet.dayPlans.length) { prog.textContent = ''; return review(diet, warnings); }
        ta.value = sheetsToText(c.sheets);
        prog.textContent = 'No se reconocieron las columnas; se ha convertido a texto. Revísalo y pulsa «Interpretar».';
      } else {
        ta.value = c.text.trim();
        prog.innerHTML = c.ocr ? `${icon('alert', 14)} Texto obtenido por OCR: corrige posibles errores antes de interpretar.` : 'Texto extraído. Revísalo y pulsa «Interpretar y revisar».';
      }
    } catch (e) { prog.innerHTML = `<span class="t-bad">${esc(e.message)}</span>`; }
  };
  const review = async (diet, warnings) => { await kv.set('dietDraft', { diet, warnings }); ctx.navigate('#/dieta/editar/nueva?importada=1'); };
  onAction(root, {
    file: async () => handle((await pickFile(ACCEPT_DOCS))?.[0]),
    photo: async () => handle((await pickFile('image/*', { capture: true }))?.[0]),
    example: () => { ta.value = EXAMPLE; },
    parse: async () => {
      if (!ta.value.trim()) return toast('Pega el texto de la dieta o sube un archivo', 'warn');
      const { diet, warnings } = parseDietText(ta.value, await allFoods(), { name: nameVal() });
      if (!diet.dayPlans.length) return toast('No se ha reconocido ninguna comida. Revisa el formato.', 'bad');
      review(diet, warnings);
    },
  });
}

/* ======================= EDITOR ======================= */
async function renderEditor(root, ctx, id) {
  let d, warnings = [], isNew = false;
  if (!id || id === 'nueva') {
    isNew = true;
    const imp = ctx.query.importada ? await kv.get('dietDraft', null) : null;
    if (imp) { d = imp.diet; warnings = imp.warnings || []; } else d = newDiet();
  } else {
    const x = await db.get('diets', id);
    if (!x) return ctx.navigate('#/dieta/lista');
    d = deepClone(x);
  }
  const fmap = await foodsMap();
  let pi = 0, dirty = false;
  const draw = () => {
    const scroll = window.scrollY;
    const p = d.dayPlans[pi];
    const pt = p ? planTotals(p, fmap) : null;
    const unknown = d.dayPlans.flatMap((x) => x.meals.flatMap((m) => m.items)).filter((i) => itemNutrients(i, fmap).unknown).length;
    root.innerHTML = String(html`
      <div class="page-head"><div><a class="small muted" href="#/dieta/lista" data-action="leave">${icon('left', 14)} Mis dietas</a><h1 class="mt-1">${isNew ? (ctx.query.importada ? 'Revisar dieta importada' : 'Nueva dieta') : 'Editar dieta'}</h1></div>
        <div class="actions"><button class="btn" data-action="leave">Cancelar</button><button class="btn btn-primary" data-action="save">${icon('check', 18)}Guardar</button></div></div>
      ${warnings.length ? html`<div class="notice warn mb-2">${icon('alert', 18)}<div><b>Revisa la importación.</b><ul style="margin:6px 0 0;padding-left:18px">${warnings.slice(0, 8).map((w) => html`<li class="small">${w}</li>`)}</ul></div></div>` : ''}
      ${unknown ? html`<div class="notice mb-2">${icon('info', 18)}<div class="small"><b>${unknown}</b> alimento(s) sin datos nutricionales (marcados en naranja). Pulsa <b>Asignar</b> para vincularlos a un alimento de la base de datos o crear uno con los valores de su etiqueta.</div></div>` : ''}
      <div class="card"><div class="form-grid">${field({ label: 'Nombre', bind: 'name', value: d.name })}${field({ label: 'Profesional / autor (opcional)', bind: 'author', value: d.author })}${field({ label: 'Notas', bind: 'notes', value: d.notes, cls: 'full', placeholder: 'Indicaciones generales, suplementación, agua…' })}</div></div>
      <div class="row between mt-3 wrap"><div class="chips scroll">${d.dayPlans.map((x, i) => html`<button class="chip ${i === pi ? 'active' : ''}" data-action="plan" data-i="${i}">${x.name}</button>`)}</div>
        <button class="btn btn-sm" data-action="addPlan">${icon('plus', 14)}Plan de día</button></div>
      ${!p ? html`<div class="card mt-2">${emptyState('utensils', 'Sin planes', 'Añade un plan de día para empezar.')}</div>` : html`
      <div class="card mt-2">
        <div class="form-grid">${field({ label: 'Nombre del plan', bind: `dayPlans.${pi}.name`, value: p.name })}${selectField({ label: 'Se usa en', bind: `dayPlans.${pi}.type`, value: p.type, options: PLAN_TYPES })}</div>
        <div class="row between wrap mt-2"><span class="small muted">Días fijos de la semana (opcional, tiene prioridad)</span>${dayChips(p.weekdays || [], `dayPlans.${pi}.weekdays`)}</div>
        <div class="row between mt-2 wrap"><div class="small"><b>Total del plan:</b> ${macroLine(pt)}${pt.missing.kcal ? html` <span class="t-warn">(${pt.missing.kcal} sin datos)</span>` : ''}</div>
          <div class="btn-row"><button class="btn btn-xs" data-action="dupPlan">${icon('copy', 12)}Duplicar</button><button class="btn btn-xs btn-danger" data-action="delPlan">${icon('trash', 12)}Eliminar plan</button></div></div>
      </div>
      ${p.meals.map((m, mi) => { const mt = mealTotals(m, fmap); return html`<div class="card mt-2">
        <div class="row"><div class="grow">${field({ bind: `dayPlans.${pi}.meals.${mi}.name`, value: m.name, placeholder: 'Nombre de la comida' })}</div>
          <div style="width:110px">${field({ bind: `dayPlans.${pi}.meals.${mi}.time`, value: m.time, type: 'time' })}</div>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="mealUp" data-m="${mi}" ${mi === 0 ? 'disabled' : ''} aria-label="Subir">${icon('arrowUp', 16)}</button>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="delMeal" data-m="${mi}" aria-label="Eliminar comida">${icon('trash', 16)}</button></div>
        <div class="list mt-1">${m.items.map((it, ii) => { const n = itemNutrients(it, fmap); const food = it.foodId ? fmap.get(it.foodId) : null; const units = food ? unitOptions(food).map((u) => u.id) : ['g', 'ml', 'unidad', 'ración', 'cucharada']; if (it.unit && !units.includes(it.unit)) units.push(it.unit); return html`<div class="item" style="flex-wrap:wrap;gap:8px">
          <div class="grow" style="min-width:150px"><input data-bind="dayPlans.${pi}.meals.${mi}.items.${ii}.name" value="${it.name}" style="padding:8px">
            <div class="tiny mt-1 ${n.unknown ? 't-warn' : 'muted'}">${food ? html`${icon('check', 11)} ${food.name}${food.brand ? ' · ' + food.brand : ''}` : n.declared ? 'Valores del plan' : html`${icon('alert', 11)} Sin datos`} · ${n.kcal == null ? '— kcal' : fmt(n.kcal) + ' kcal'}</div></div>
          <div style="width:76px"><input data-bind="dayPlans.${pi}.meals.${mi}.items.${ii}.qty" data-type="num" inputmode="decimal" value="${it.qty != null ? String(it.qty).replace('.', ',') : ''}" placeholder="Cant." style="padding:8px;text-align:right"></div>
          <div style="width:100px"><select data-bind="dayPlans.${pi}.meals.${mi}.items.${ii}.unit" style="padding:8px 26px 8px 8px">${units.map((u) => html`<option ${u === it.unit ? 'selected' : ''}>${u}</option>`)}</select></div>
          ${food?.cookedFactor ? html`<div style="width:110px"><select data-bind="dayPlans.${pi}.meals.${mi}.items.${ii}.state" style="padding:8px 26px 8px 8px"><option value="" ${!it.state ? 'selected' : ''}>crudo</option><option value="cocinado" ${it.state === 'cocinado' ? 'selected' : ''}>cocinado</option></select></div>` : ''}
          <button class="btn btn-xs ${n.unknown ? 'btn-primary' : ''}" data-action="assign" data-m="${mi}" data-it="${ii}">${icon('search', 12)}${food ? 'Cambiar' : 'Asignar'}</button>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="delItem" data-m="${mi}" data-it="${ii}" aria-label="Quitar">${icon('x', 16)}</button></div>`; })}</div>
        <div class="row between mt-2 wrap"><div class="btn-row"><button class="btn btn-xs" data-action="addItem" data-m="${mi}">${icon('plus', 12)}Alimento</button><button class="btn btn-xs" data-action="addText" data-m="${mi}">${icon('edit', 12)}Escribir ingredientes</button></div>
          <span class="small num muted">${kc(mt)} kcal · P ${fmt(mt.protein)} · H ${fmt(mt.carbs)} · G ${fmt(mt.fat)}</span></div>
      </div>`; })}
      <button class="btn btn-block mt-2" data-action="addMeal">${icon('plus', 16)}Añadir comida</button>`}
      <div style="height:40px"></div>`);
    window.scrollTo(0, scroll);
  };
  draw();
  bindInputs(root, d, (path, v, el, type) => {
    dirty = true;
    if (type === 'change' && /\.(qty|unit|state)$/.test(path)) { if (path.endsWith('.state') && !v) setPathNull(path); draw(); }
    if (type === 'change' && /dayPlans\.\d+\.name$/.test(path)) draw();
  });
  function setPathNull(path) { const parts = path.split('.'); let o = d; for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]]; o[parts[parts.length - 1]] = null; }
  const P = () => d.dayPlans[pi];
  onAction(root, {
    plan: (el) => { pi = +el.dataset.i; draw(); },
    addPlan: async () => {
      const v = await actionSheet('Nuevo plan de día', [{ label: 'Vacío', value: 'empty', icon: 'plus' }, P() && { label: `Copia de «${P().name}»`, value: 'copy', icon: 'copy' }]);
      if (!v) return;
      if (v === 'copy') { const c = deepClone(P()); c.id = uid('p'); c.name += ' (copia)'; c.weekdays = []; c.meals.forEach((m) => { m.id = uid('m'); m.items.forEach((i) => (i.id = uid('i'))); }); d.dayPlans.push(c); }
      else d.dayPlans.push(newDayPlan(`Plan ${d.dayPlans.length + 1}`, 'any', { meals: MEALS.slice(0, 5).map((m) => newMeal(m.key)) }));
      pi = d.dayPlans.length - 1; dirty = true; draw();
    },
    dupPlan: () => { const c = deepClone(P()); c.id = uid('p'); c.name += ' (copia)'; c.weekdays = []; c.meals.forEach((m) => { m.id = uid('m'); m.items.forEach((i) => (i.id = uid('i'))); }); d.dayPlans.splice(pi + 1, 0, c); pi++; dirty = true; draw(); },
    delPlan: async () => { if (!(await confirmDialog(`¿Eliminar el plan «${P().name}»?`, { danger: true, ok: 'Eliminar' }))) return; d.dayPlans.splice(pi, 1); pi = Math.max(0, pi - 1); dirty = true; draw(); },
    addMeal: async () => {
      const k = await actionSheet('Añadir comida', MEALS.map((m) => ({ label: m.label, value: m.key, icon: 'utensils' })));
      if (!k) return;
      P().meals.push(newMeal(k)); P().meals = sortBy(P().meals, (m) => m.time || '99'); dirty = true; draw();
    },
    mealUp: (el) => { const i = +el.dataset.m; const ms = P().meals; [ms[i - 1], ms[i]] = [ms[i], ms[i - 1]]; dirty = true; draw(); },
    delMeal: async (el) => { const m = P().meals[+el.dataset.m]; if (m.items.length && !(await confirmDialog(`¿Eliminar ${m.name} y sus ${m.items.length} alimentos?`, { danger: true, ok: 'Eliminar' }))) return; P().meals.splice(+el.dataset.m, 1); dirty = true; draw(); },
    delItem: (el) => { P().meals[+el.dataset.m].items.splice(+el.dataset.it, 1); dirty = true; draw(); },
    addItem: async (el) => {
      const r = await pickFood({ title: 'Añadir al plan', showMeal: false, allowSaved: false });
      if (!r) return;
      const m = P().meals[+el.dataset.m];
      if (r.type === 'food') { fmap.set(r.food.id, r.food); m.items.push(newDietItem({ foodId: r.food.id, name: r.food.name, qty: r.qty, unit: r.unit, state: r.state })); }
      else if (r.type === 'quick') m.items.push(newDietItem({ name: r.name, qty: 1, unit: 'ración', declared: r.declared }));
      dirty = true; draw();
    },
    addText: async (el) => {
      const txt = await modal({ title: 'Escribir ingredientes', body: `<form><label class="field"><span>Uno por línea o separados por comas</span><textarea name="t" rows="5" placeholder="80 g avena&#10;250 ml leche&#10;1 plátano" autofocus></textarea></label></form>`, actions: [{ label: 'Cancelar' }, { label: 'Añadir', kind: 'btn-primary', handler: ({ form }) => form.t.value }] });
      if (!txt?.trim()) return;
      const foods = await allFoods();
      const items = txt.split(/\n|,(?!\d)/).map((x) => parseDietItem(x, foods)).filter(Boolean);
      P().meals[+el.dataset.m].items.push(...items);
      const miss = items.filter((i) => !i.foodId).length;
      toast(`${items.length} alimento(s) añadidos${miss ? ` · ${miss} sin vincular` : ''}`, miss ? 'warn' : 'good');
      dirty = true; draw();
    },
    assign: async (el) => {
      const it = P().meals[+el.dataset.m].items[+el.dataset.it];
      const r = await pickFood({ title: `Asignar «${it.name}»`, showMeal: false, allowQuick: false, allowSaved: false, initialQuery: it.name });
      if (r?.type !== 'food') return;
      fmap.set(r.food.id, r.food);
      it.foodId = r.food.id;
      if (it.qty == null || !unitOptions(r.food).some((u) => u.id === it.unit) && !['g', 'ml'].includes(it.unit)) { it.qty = r.qty; it.unit = r.unit; }
      if (r.state) it.state = r.state;
      dirty = true; draw();
    },
    leave: async () => {
      if (dirty && !(await confirmDialog('Hay cambios sin guardar. ¿Salir sin guardar?', { ok: 'Salir', danger: true }))) return;
      if (isNew) await kv.del('dietDraft');
      ctx.navigate(isNew ? '#/dieta/lista' : '#/dieta/lista');
    },
    save: async () => {
      d.name = (d.name || '').trim();
      if (!d.name) return toast('Pon un nombre a la dieta', 'warn');
      d.dayPlans.forEach((p) => { p.meals.forEach((m) => { m.items = m.items.filter((i) => i.name?.trim()); if (!m.name) m.name = mealLabel(m.key); }); });
      if (!d.dayPlans.some((p) => p.meals.some((m) => m.items.length))) return toast('La dieta no tiene alimentos', 'warn');
      d.updatedAt = Date.now();
      let activate = false;
      if (d.status !== 'active') {
        const cur = (await db.getAll('diets')).find((x) => x.status === 'active');
        const v = await modal({ title: 'Guardar dieta', body: `<p class="muted">${cur ? `Tu dieta activa es «${esc(cur.name)}». Si activas esta, la anterior pasará al historial.` : '¿Quieres empezar a seguir esta dieta ya?'}</p>`, actions: [{ label: 'Guardar como borrador', value: 'draft' }, { label: 'Guardar y activar', kind: 'btn-primary', value: 'active' }] });
        if (!v) return;
        activate = v === 'active';
      }
      await db.put('diets', d);
      if (activate) await activateDiet(d);
      if (isNew) await kv.del('dietDraft');
      dirty = false;
      toast(activate ? 'Dieta guardada y activada' : 'Dieta guardada');
      ctx.navigate(activate || d.status === 'active' ? '#/dieta' : '#/dieta/lista');
    },
  });
}
