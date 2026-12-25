// Nutrición: diario de alimentos por comidas, agua, objetivos (auto/manual/dieta) y objetivo vs real.
import { html, raw, esc, fmt, num, today, addDays, fmtDate, relDay, isISO, sortBy, uid } from '../core/utils.js';
import { icon, onAction, modal, actionSheet, confirmDialog, toast, field, selectField, seg, switchField, progressBar, promptDialog } from '../core/ui.js';
import { db } from '../core/db.js';
import { ring } from '../core/charts.js';
import { getProfile, getSettings, currentWeight, getActiveDiet, getActiveRoutine } from '../domain/store.js';
import { MEALS, NUTRIENTS, mealLabel } from '../domain/constants.js';
import { diaryFor, makeEntry, addEntry, deleteEntry, dayLog, addWater, targetsFor, getTargetsConfig, saveTargetsConfig, totalsOf, dayPlanFor, planTotals } from '../domain/nutrition.js';
import { getFood, foodsMap, unitOptions, toGrams, nutrientsFor } from '../domain/foods.js';
import { bmr, tdee, autoTargets } from '../domain/calc.js';
import { pickFood, recipesDialog, macroLine, qtyText, quickEntryDialog } from './foodpicker.js';

const SOURCE = { plan: ['accent', 'Plan'], substitution: ['warn', 'Sustitución'], extra: ['info', 'Fuera de plan'] };

export default {
  async render(root, ctx) {
    const date = isISO(ctx.query.fecha) ? ctx.query.fecha : today();
    const [entries, log, targets, settings, diet, routine, profile, fmap] = await Promise.all([diaryFor(date), dayLog(date), targetsFor(date), getSettings(), getActiveDiet(), getActiveRoutine(), getProfile(), foodsMap()]);
    const tot = totalsOf(entries);
    const plan = diet ? dayPlanFor(diet, date, routine, profile) : null;
    const planTot = plan ? planTotals(plan, fmap) : null;
    const kcalT = targets.kcal;
    const water = log.waterMl || 0;
    const waterT = targets.water || 2500;
    const glasses = Math.ceil(waterT / settings.waterStep);
    const missingK = tot.missing.kcal;
    const go = (d) => ctx.navigate(`#/nutricion${d === today() ? '' : '?fecha=' + d}`);

    const status = (k, actual, target) => {
      if (target == null || actual == null) return html`<span class="faint">—</span>`;
      const pct = (actual / target) * 100;
      if (['sugar', 'satFat', 'salt'].includes(k)) return pct <= 105 ? html`<span class="badge good">${icon('check', 12)}Dentro del límite</span>` : html`<span class="badge bad">${icon('arrowUp', 12)}Por encima</span>`;
      if (pct < 90) return html`<span class="badge warn">${icon('arrowDown', 12)}Por debajo</span>`;
      if (pct <= 110) return html`<span class="badge good">${icon('check', 12)}En objetivo</span>`;
      return ['protein', 'fiber'].includes(k) ? html`<span class="badge good">${icon('arrowUp', 12)}Superado</span>` : html`<span class="badge bad">${icon('arrowUp', 12)}Por encima</span>`;
    };

    const mealCard = (m) => {
      const es = entries.filter((e) => e.meal === m.key);
      const mt = totalsOf(es);
      if (!es.length && m.key === 'extra') return html`<div class="card tight"><div class="row between"><div><b>${m.label}</b><div class="small muted">Picoteos y alimentos fuera de las comidas</div></div><button class="btn btn-sm" data-action="add" data-meal="${m.key}" aria-label="Añadir a ${m.label}">${icon('plus', 16)}Añadir</button></div></div>`;
      return html`<div class="card ${es.length ? '' : 'tight'}">
        <div class="row between"><div class="grow"><div class="row" style="gap:8px"><b style="font-size:16px">${m.label}</b>${es.length ? html`<span class="small num muted">${fmt(mt.kcal)} kcal${mt.missing.kcal ? '*' : ''}</span>` : ''}</div>
          ${es.length ? html`<div class="tiny muted num">P ${fmt(mt.protein)} g · H ${fmt(mt.carbs)} g · G ${fmt(mt.fat)} g</div>` : ''}</div>
          ${es.length ? html`<button class="btn btn-ghost btn-icon btn-sm" data-action="mealMenu" data-meal="${m.key}" aria-label="Opciones de ${m.label}">${icon('more', 18)}</button>` : ''}
          <button class="btn btn-sm ${es.length ? 'btn-ghost' : ''}" data-action="add" data-meal="${m.key}" aria-label="Añadir a ${m.label}">${icon('plus', 16)}${es.length ? '' : 'Añadir'}</button></div>
        ${es.length ? html`<div class="list mt-1">${es.map((e) => html`<div class="item click" data-action="edit" data-id="${e.id}" style="padding:9px 2px">
          <div class="grow"><div class="t ellipsis" style="font-size:14px">${e.name}${e.brand ? html` <span class="faint">· ${e.brand}</span>` : ''} ${SOURCE[e.source] ? html`<span class="badge ${SOURCE[e.source][0]}" style="font-size:10.5px;padding:1px 6px">${SOURCE[e.source][1]}</span>` : ''}</div>
          <div class="s">${e.qty != null ? qtyText(e.qty, e.unit) : ''}${e.grams != null && !['g', 'ml'].includes(e.unit) ? ` (${e.approx ? '≈' : ''}${fmt(e.grams)} g)` : ''}${e.state === 'cocinado' ? ' · cocinado' : ''} · ${html`<span class="num">P ${e.nutrients.protein == null ? 's/d' : fmt(e.nutrients.protein, 1)} · H ${e.nutrients.carbs == null ? 's/d' : fmt(e.nutrients.carbs, 1)} · G ${e.nutrients.fat == null ? 's/d' : fmt(e.nutrients.fat, 1)}</span>`}</div></div>
          <div class="bold num">${e.nutrients.kcal == null ? html`<span class="t-warn small">s/d</span>` : fmt(e.nutrients.kcal)}</div></div>`)}</div>` : ''}
      </div>`;
    };

    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Nutrición</h1><div class="sub">${targets.training ? 'Día de entrenamiento' : 'Día de descanso'} · ${targets.label}</div></div>
        <div class="actions"><button class="btn btn-sm" data-action="targets">${icon('target', 16)}Objetivos</button><button class="btn btn-sm" data-action="recipes">${icon('book', 16)}Recetas</button><button class="btn btn-sm btn-icon" data-action="dayMenu" aria-label="Más opciones">${icon('more', 18)}</button></div></div>
      <div class="row between mb-2">
        <button class="btn btn-icon" data-action="prev" aria-label="Día anterior">${icon('left', 20)}</button>
        <label class="grow center" style="position:relative;cursor:pointer"><div class="bold">${relDay(date)}</div><div class="small muted">${fmtDate(date, 'full')}</div>
          <input type="date" data-date value="${date}" style="position:absolute;inset:0;opacity:0;cursor:pointer" aria-label="Elegir fecha"></label>
        <button class="btn btn-icon" data-action="next" aria-label="Día siguiente">${icon('right', 20)}</button>
      </div>
      ${date !== today() ? html`<div class="center mb-2"><button class="btn btn-xs" data-action="today">Volver a hoy</button></div>` : ''}
      <div class="grid lg-3">
        <div class="card lg-span-2">
          <div class="row wrap" style="gap:20px;align-items:center">
            ${ring({ value: tot.kcal, max: kcalT || 1, size: 132, stroke: 12, label: raw(`<div class="big num" style="font-size:26px">${fmt(tot.kcal)}</div><div class="tiny muted">${kcalT ? `de ${fmt(kcalT)} kcal` : 'kcal'}</div>`) })}
            <div class="grow stack" style="gap:10px;min-width:200px">
              ${[['protein', 'Proteínas', 'var(--p)'], ['carbs', 'Hidratos', 'var(--c)'], ['fat', 'Grasas', 'var(--f)']].map(([k, l, c]) => html`<div class="macro"><div class="row between"><span class="small"><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${c};margin-right:6px"></i>${l}</span><span class="small num"><b>${fmt(tot[k])}</b><span class="faint"> / ${targets[k] ? fmt(targets[k]) : '—'} g</span></span></div>${progressBar(tot[k], targets[k] || 0, { color: c, allowOver: k !== 'protein' })}</div>`)}
              <div class="small ${kcalT && tot.kcal > kcalT * 1.05 ? 't-bad' : 'muted'}">${kcalT ? (tot.kcal <= kcalT ? `Quedan ${fmt(kcalT - tot.kcal)} kcal` : `${fmt(tot.kcal - kcalT)} kcal por encima del objetivo`) : html`<a href="#" data-action="targets">Define tus objetivos</a> o completa tu perfil.`}</div>
            </div>
          </div>
          ${missingK ? html`<div class="notice warn mt-2">${icon('alert', 16)}<div class="small">${missingK} ${missingK === 1 ? 'alimento no tiene' : 'alimentos no tienen'} dato de calorías: el total real puede ser mayor. Los marcados con «s/d» no tienen ese dato.</div></div>` : ''}
          ${plan ? html`<div class="divider"></div><div class="row between wrap"><div class="small"><b>Plan de hoy:</b> ${plan.name} · ${planTot.kcal ? fmt(planTot.kcal) + ' kcal planificadas' : 'sin datos de kcal'} · consumido ${fmt(tot.kcal)} kcal</div><a class="btn btn-xs" href="#/dieta${date !== today() ? '?fecha=' + date : ''}">${icon('utensils', 14)}Ver dieta</a></div>` : ''}
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('droplet', 16)}Agua</div><span class="small num"><b>${fmt(water / 1000, 2)}</b> / ${fmt(waterT / 1000, 1)} l</span></div>
          <div class="water-glasses">${Array.from({ length: Math.min(20, glasses) }, (_, i) => raw(`<i class="${i < Math.round(water / settings.waterStep) ? 'on' : ''}"></i>`))}</div>
          <div class="mt-2">${progressBar(water, waterT, { color: 'var(--water)', allowOver: false })}</div>
          <div class="btn-row mt-2"><button class="btn btn-sm" data-action="water" data-ml="-${settings.waterStep}" aria-label="Quitar ${settings.waterStep} ml">${icon('minus', 16)}</button><button class="btn btn-sm btn-primary grow" data-action="water" data-ml="${settings.waterStep}">${icon('plus', 16)}${settings.waterStep} ml</button><button class="btn btn-sm" data-action="water" data-ml="500">+500</button></div>
        </div>
      </div>
      <div class="section-title">Comidas</div>
      <div class="stack">${MEALS.map(mealCard)}</div>
      <div class="section-title">Objetivo vs real</div>
      <div class="card"><div class="table-wrap"><table class="table">
        <thead><tr><th>Nutriente</th><th class="r">Objetivo</th><th class="r">Real</th><th class="r">Diferencia</th><th>Estado</th></tr></thead>
        <tbody>${NUTRIENTS.map((n) => { const t = targets[n.key]; const a = tot[n.key]; const d = t != null ? a - t : null; return html`<tr><td>${n.label}${tot.missing[n.key] ? html` <span class="faint tiny">(${tot.missing[n.key]} s/d)</span>` : ''}</td><td class="r">${t != null ? fmt(t, n.dec) + ' ' + n.unit : '—'}</td><td class="r"><b>${fmt(a, n.dec)}</b> ${n.unit}</td><td class="r">${d == null ? '—' : html`<span class="${Math.abs(d) <= (t || 0) * 0.1 ? 't-good' : ''}">${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), n.dec)}</span>`}</td><td>${status(n.key, a, t)}</td></tr>`; })}
        <tr><td>Agua</td><td class="r">${fmt(waterT)} ml</td><td class="r"><b>${fmt(water)}</b> ml</td><td class="r">${water - waterT > 0 ? '+' : '−'}${fmt(Math.abs(water - waterT))}</td><td>${water >= waterT * 0.9 ? html`<span class="badge good">${icon('check', 12)}En objetivo</span>` : html`<span class="badge warn">${icon('arrowDown', 12)}Por debajo</span>`}</td></tr></tbody></table></div>
        <p class="tiny faint mt-2">${targets.source === 'auto' ? 'Objetivos calculados como estimación orientativa a partir de tu perfil (no sustituyen a un profesional).' : targets.label}. Fibra, azúcares, saturadas y sal se comparan con recomendaciones generales si no los defines.</p></div>
    `);

    onAction(root, {
      prev: () => go(addDays(date, -1)),
      next: () => go(addDays(date, 1)),
      today: () => go(today()),
      water: async (el) => { await addWater(date, Number(el.dataset.ml)); ctx.rerender(); },
      targets: () => targetsDialog().then((ok) => ok && ctx.rerender()),
      recipes: async () => { await recipesDialog(); ctx.rerender(); },
      add: async (el) => { if (await addFlow(date, el.dataset.meal)) ctx.rerender(); },
      edit: async (el) => { if (await editEntry(entries.find((e) => e.id === el.dataset.id))) ctx.rerender(); },
      mealMenu: async (el) => {
        const meal = el.dataset.meal;
        const es = entries.filter((e) => e.meal === meal);
        const v = await actionSheet(mealLabel(meal), [
          { label: 'Guardar como comida', icon: 'star', value: 'save', sub: 'Para añadirla de nuevo con un toque' },
          { label: 'Copiar a otro día', icon: 'copy', value: 'copy' },
          { label: 'Mover a otra comida', icon: 'move', value: 'move' },
          { label: 'Vaciar comida', icon: 'trash', value: 'clear', danger: true },
        ]);
        if (v === 'save') {
          const name = await promptDialog('Nombre', { title: 'Guardar como comida', value: `${mealLabel(meal)} ${fmtDate(date, 'dm')}` });
          if (!name) return;
          await db.put('savedMeals', { id: uid('sm'), name, createdAt: Date.now(), items: es.map((e) => ({ foodId: e.foodId, name: e.name, qty: e.qty, unit: e.unit, state: e.state, declared: e.foodId ? null : e.nutrients })) });
          toast('Comida guardada');
        } else if (v === 'copy') {
          const d = await modal({ title: 'Copiar a…', body: String(html`<form>${field({ label: 'Fecha', name: 'd', type: 'date', value: addDays(date, 1) })}${selectField({ label: 'Comida', name: 'm', value: meal, options: MEALS.map((m) => [m.key, m.label]) })}</form>`), actions: [{ label: 'Cancelar' }, { label: 'Copiar', kind: 'btn-primary', handler: ({ form }) => ({ d: form.d.value, m: form.m.value }) }] });
          if (!d?.d) return;
          await db.putMany('diary', es.map((e) => ({ ...e, id: uid('d'), date: d.d, meal: d.m, source: e.source === 'plan' ? 'manual' : e.source, planRef: null, createdAt: Date.now() })));
          toast(`Copiado a ${relDay(d.d).toLowerCase()}`);
        } else if (v === 'move') {
          const to = await actionSheet('Mover a…', MEALS.filter((m) => m.key !== meal).map((m) => ({ label: m.label, value: m.key, icon: 'utensils' })));
          if (!to) return;
          await db.putMany('diary', es.map((e) => ({ ...e, meal: to })));
          ctx.rerender();
        } else if (v === 'clear') {
          if (!(await confirmDialog(`¿Eliminar los ${es.length} alimentos de ${mealLabel(meal).toLowerCase()}?`, { danger: true, ok: 'Vaciar' }))) return;
          await db.delMany('diary', es.map((e) => e.id));
          ctx.rerender();
        }
      },
      dayMenu: async () => {
        const v = await actionSheet('Día', [
          { label: 'Copiar todo del día anterior', icon: 'copy', value: 'yesterday', sub: fmtDate(addDays(date, -1), 'long') },
          { label: 'Entrada rápida', icon: 'zap', value: 'quick', sub: 'Solo calorías y macros conocidos' },
          { label: 'Vaciar el día', icon: 'trash', value: 'clear', danger: true },
        ]);
        if (v === 'yesterday') {
          const prev = await diaryFor(addDays(date, -1));
          if (!prev.length) return toast('El día anterior no tiene registros', 'info');
          if (!(await confirmDialog(`Se añadirán ${prev.length} alimentos del día anterior a ${relDay(date).toLowerCase()}.`, { ok: 'Copiar' }))) return;
          await db.putMany('diary', prev.map((e) => ({ ...e, id: uid('d'), date, source: e.source === 'plan' ? 'manual' : e.source, planRef: null, createdAt: Date.now() })));
          toast('Día copiado'); ctx.rerender();
        } else if (v === 'quick') {
          const r = await quickEntryDialog();
          if (r) { await addEntry(makeEntry({ date, meal: 'extra', name: r.name, declared: r.declared, qty: 1, unit: 'ración' })); ctx.rerender(); }
        } else if (v === 'clear') {
          if (!entries.length) return;
          if (!(await confirmDialog(`¿Eliminar los ${entries.length} registros de este día?`, { danger: true, ok: 'Vaciar' }))) return;
          await db.delMany('diary', entries.map((e) => e.id)); ctx.rerender();
        }
      },
    });
    root.querySelector('[data-date]').addEventListener('change', (e) => { if (isISO(e.target.value)) go(e.target.value); });
  },
};

/** Flujo de añadir: selector → entrada(s) en el diario. Devuelve true si se añadió algo. */
export async function addFlow(date, meal, { source = 'manual' } = {}) {
  const r = await pickFood({ meal });
  if (!r) return false;
  if (r.type === 'food') {
    await addEntry(makeEntry({ date, meal: r.meal, food: r.food, qty: r.qty, unit: r.unit, state: r.state, source }));
    toast(`${r.food.name} añadido a ${mealLabel(r.meal).toLowerCase()}`);
  } else if (r.type === 'quick') {
    await addEntry(makeEntry({ date, meal: r.meal, name: r.name, declared: r.declared, qty: 1, unit: 'ración', source }));
    toast('Añadido');
  } else if (r.type === 'saved') {
    const fmap = await foodsMap();
    const es = r.saved.items.map((i) => makeEntry({ date, meal: r.meal, food: i.foodId ? fmap.get(i.foodId) : null, qty: i.qty, unit: i.unit, state: i.state, name: i.name, declared: i.declared, source }));
    await db.putMany('diary', es);
    toast(`«${r.saved.name}» añadida`);
  }
  return true;
}

async function editEntry(e) {
  if (!e) return false;
  const food = e.foodId ? await getFood(e.foodId) : null;
  const units = food ? unitOptions(food) : [];
  if (food && e.unit && !units.some((u) => u.id === e.unit)) units.push({ id: e.unit, label: e.unit });
  const r = await modal({
    title: e.name,
    body: String(html`<form class="stack">
      ${food ? html`<div class="form-grid">${field({ label: 'Cantidad', name: 'qty', numeric: true, value: e.qty, autofocus: true })}${selectField({ label: 'Unidad', name: 'unit', value: e.unit, options: units.map((u) => [u.id, u.label]) })}
        ${food.cookedFactor ? selectField({ label: 'Peso en', name: 'state', value: e.state || '', options: [['', 'Crudo'], ['cocinado', 'Cocinado']], cls: 'full' }) : ''}</div>`
      : html`<div class="notice neutral">${icon('info', 16)}<div class="small">Entrada con valores introducidos manualmente.</div></div>
        ${field({ label: 'Descripción', name: 'name', value: e.name })}<div class="form-grid">${NUTRIENTS.slice(0, 5).map((n) => field({ label: `${n.label} (${n.unit})`, name: 'n_' + n.key, numeric: true, value: e.nutrients[n.key] ?? '' }))}</div>`}
      ${selectField({ label: 'Comida', name: 'meal', value: e.meal, options: MEALS.map((m) => [m.key, m.label]) })}
      ${field({ label: 'Nota', name: 'note', value: e.note || '' })}
      <p class="small muted" data-prev>${macroLine(e.nutrients)}</p>
    </form>`),
    actions: [{ label: 'Eliminar', kind: 'btn-danger', value: 'del' }, { label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => {
      const out = { ...e, meal: form.meal.value, note: form.note.value.trim() };
      if (food) {
        const qty = num(form.qty.value);
        if (!qty || qty <= 0) { toast('Cantidad no válida', 'warn'); return false; }
        const state = form.state ? form.state.value || null : e.state;
        const g = toGrams(food, qty, form.unit.value);
        if (!g) { toast('Esa unidad no se puede convertir', 'warn'); return false; }
        Object.assign(out, { qty, unit: form.unit.value, state, grams: g.grams, approx: g.approx, nutrients: nutrientsFor(food, g.grams, state) });
      } else {
        out.name = form.name.value.trim() || e.name;
        out.nutrients = { ...e.nutrients };
        for (const n of NUTRIENTS.slice(0, 5)) out.nutrients[n.key] = num(form['n_' + n.key].value);
      }
      return { save: out };
    } }],
    onMount: (el) => {
      if (!food) return;
      const f = el.querySelector('form');
      const upd = () => { const g = toGrams(food, num(f.qty.value), f.unit.value); el.querySelector('[data-prev]').innerHTML = g ? String(macroLine(nutrientsFor(food, g.grams, f.state ? f.state.value || null : e.state))) : 'Unidad no convertible'; };
      f.addEventListener('input', upd); f.addEventListener('change', upd);
    },
  });
  if (r === 'del') { await deleteEntry(e.id); toast('Eliminado'); return true; }
  if (r?.save) { await addEntry(r.save); return true; }
  return false;
}

/** Objetivos: automático (estimación), manual (p. ej. plan del nutricionista) o según la dieta activa. */
export async function targetsDialog() {
  const cfg = await getTargetsConfig();
  const profile = await getProfile();
  const w = (await currentWeight())?.value;
  const b = profile ? bmr(profile, w) : null;
  const t = profile ? tdee(profile, w) : null;
  const auto = profile ? autoTargets(profile, w) : null;
  const diet = await getActiveDiet();
  const d = JSON.parse(JSON.stringify(cfg));
  const r = await modal({
    title: 'Objetivos nutricionales', size: 'wide', body: '<div data-t></div>',
    actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: () => {
      if (d.mode === 'manual' && !d.manual.kcal) { toast('Indica al menos las calorías objetivo', 'warn'); return false; }
      return true;
    } }],
    onMount: (el) => {
      const host = el.querySelector('[data-t]');
      const draw = () => {
        host.innerHTML = String(html`<div class="stack">
          ${seg('tmode', [['auto', 'Automático'], ['manual', 'Manual'], ['diet', 'Según mi dieta']], d.mode, { full: true })}
          <div class="card tight flat"><div class="card-title">${icon('flame', 14)}Estimaciones de tu gasto</div>
            ${b ? html`<div class="grid g-3 mt-1" style="grid-template-columns:repeat(3,1fr)">
              <div><div class="kpi-label">Metabolismo basal</div><div class="mid num">${fmt(b.mifflin)}</div><div class="tiny faint">Mifflin-St Jeor</div></div>
              ${b.katch ? html`<div><div class="kpi-label">Basal (con % grasa)</div><div class="mid num">${fmt(b.katch)}</div><div class="tiny faint">Katch-McArdle</div></div>` : html`<div></div>`}
              <div><div class="kpi-label">Gasto total diario</div><div class="mid num">${fmt(t.value)}</div><div class="tiny faint">× ${fmt(t.factor, 2)} actividad</div></div></div>
              <p class="tiny faint mt-1">Son estimaciones con un margen de error habitual de ±10 %. Ajusta según la evolución real de tu peso.</p>`
            : html`<p class="small muted">Completa sexo, edad, altura, peso y nivel de actividad en tu <a href="#/ajustes">perfil</a> para ver estimaciones.</p>`}</div>
          ${d.mode === 'auto' ? html`${auto ? html`<div class="grid g-4">${[['kcal', 'kcal'], ['protein', 'g proteína'], ['carbs', 'g hidratos'], ['fat', 'g grasa']].map(([k, l]) => html`<div class="card tight center"><div class="mid num">${fmt(auto[k])}</div><div class="tiny muted">${l}</div></div>`)}</div><p class="small muted">${auto.explain}</p>` : ''}
            <div class="notice neutral">${icon('info', 16)}<div class="small">Se recalculan solos cuando cambian tu peso, tu objetivo o tu actividad. Si sigues el plan de un nutricionista, usa «Manual».</div></div>` : ''}
          ${d.mode === 'manual' ? html`<div class="form-grid cols-4">${[...NUTRIENTS, { key: 'water', label: 'Agua', unit: 'ml' }].map((n) => field({ label: `${n.label} (${n.unit})`, name: 'm_' + n.key, numeric: true, value: d.manual[n.key] ?? '', placeholder: auto?.[n.key] != null ? String(Math.round(auto[n.key])) : '' }))}</div>
            ${switchField({ label: 'Objetivos distintos en días de descanso', desc: 'Según los días de entrenamiento de tu rutina', name: 'restOn', checked: d.rest.enabled })}
            ${d.rest.enabled ? html`<div class="form-grid cols-4">${NUTRIENTS.slice(0, 4).map((n) => field({ label: `Descanso · ${n.label}`, name: 'r_' + n.key, numeric: true, value: d.rest[n.key] ?? '' }))}</div>` : ''}` : ''}
          ${d.mode === 'diet' ? (diet ? html`<div class="notice good">${icon('check', 16)}<div class="small">Los objetivos de cada día serán la suma de lo planificado en «${diet.name}» (plan de entrenamiento o de descanso según el día). Los alimentos sin datos no suman.</div></div>`
            : html`<div class="notice warn">${icon('alert', 16)}<div class="small">No tienes una dieta activa. Crea o importa una en <a href="#/dieta">Dieta</a>; mientras tanto se usarán los objetivos automáticos.</div></div>`) : ''}
          ${d.mode === 'diet' ? field({ label: 'Agua (ml)', name: 'm_water', numeric: true, value: d.manual.water ?? '' }) : ''}
        </div>`);
      };
      draw();
      host.addEventListener('click', (e) => { const b2 = e.target.closest('[data-seg="tmode"] button'); if (b2) { d.mode = b2.dataset.value; draw(); } });
      host.addEventListener('input', (e) => {
        const n = e.target.name || '';
        if (n.startsWith('m_')) d.manual[n.slice(2)] = num(e.target.value);
        if (n.startsWith('r_')) d.rest[n.slice(2)] = num(e.target.value);
      });
      host.addEventListener('change', (e) => { if (e.target.name === 'restOn') { d.rest.enabled = e.target.checked; draw(); } });
    },
  });
  if (!r) return false;
  await saveTargetsConfig(d);
  toast('Objetivos guardados');
  return true;
}
