// Lista de la compra generada desde la dieta activa: periodos, personas, despensa, precios, PDF y compartir.
import { html, raw, esc, fmt, fmtEur, num, uid, today, addDays, addMonths, fmtDate, isISO, download, slug } from '../core/utils.js';
import { icon, onAction, modal, actionSheet, confirmDialog, toast, emptyState, field, selectField, seg, switchField } from '../core/ui.js';
import { db } from '../core/db.js';
import { getProfile, getActiveRoutine, getActiveDiet } from '../domain/store.js';
import { foodsMap, guessCategory } from '../domain/foods.js';
import { SHOP_CATEGORIES } from '../domain/constants.js';
import { buildShoppingList, qtyLabel, rawCookedNote, getShoppingState, saveShoppingState, shoppingData, shoppingText } from '../domain/shopping.js';
import { PdfDoc } from '../core/pdfwriter.js';

const PERIODS = [['day', '1 día'], ['week', '1 semana'], ['2weeks', '2 semanas'], ['month', '1 mes'], ['custom', 'Personalizado']];
function periodRange(st) {
  const from = isISO(st.from) ? st.from : today();
  if (st.period === 'day') return [from, from];
  if (st.period === '2weeks') return [from, addDays(from, 13)];
  if (st.period === 'month') return [from, addDays(addMonths(from, 1), -1)];
  if (st.period === 'custom') return [from, isISO(st.to) && st.to >= from ? st.to : addDays(from, 6)];
  return [from, addDays(from, 6)];
}

export default {
  async render(root, ctx) {
    const st = await getShoppingState();
    st.checked ||= {}; st.removed ||= {};
    const [diet, routine, profile, foods, data] = await Promise.all([getActiveDiet(), getActiveRoutine(), getProfile(), foodsMap(), shoppingData()]);
    const [from, to] = periodRange(st);
    const list = buildShoppingList({ diet, from, to, persons: st.persons || 1, routine, profile, foods, ...data, usePantry: st.usePantry !== false });
    const visible = list.items.filter((i) => !st.removed[i.key]);
    const toBuy = visible.filter((i) => !i.covered);
    const checkedN = toBuy.filter((i) => st.checked[i.key]).length;
    const priced = toBuy.filter((i) => i.cost != null);
    const budget = priced.reduce((a, i) => a + i.cost, 0);
    const pending = toBuy.filter((i) => !st.checked[i.key] && i.cost != null).reduce((a, i) => a + i.cost, 0);
    const removedItems = list.items.filter((i) => st.removed[i.key]);
    const covered = visible.filter((i) => i.covered);
    const save = async () => saveShoppingState(st);

    const itemEl = (i) => {
      const note = [rawCookedNote(i), i.approx ? 'cantidad aproximada (medidas caseras)' : '', i.unknown.length && i.needGrams > 0 ? 'parte sin convertir a peso' : '', i.manual ? 'añadido a mano' : '', i.pantry && !i.covered ? `descontado lo que tienes (${fmt(i.pantry.qty, 1)} ${i.pantry.unit})` : ''].filter(Boolean).join(' · ');
      return html`<div class="shop-item ${st.checked[i.key] ? 'checked' : ''} ${st.hideChecked && st.checked[i.key] ? 'hidden' : ''}" data-action="toggle" data-key="${i.key}">
        <span class="box">${icon('check', 18)}</span>
        <div class="grow" style="min-width:0"><div class="nm ellipsis">${i.name}</div>${note ? html`<div class="tiny muted">${note}</div>` : ''}${i.days && diet && !i.manual ? html`<div class="tiny faint">${i.days} ${i.days === 1 ? 'día' : 'días'} del plan</div>` : ''}</div>
        <div><div class="q">${qtyLabel(i)}</div>${i.cost != null ? html`<div class="tiny muted right">${fmtEur(i.cost)}</div>` : ''}</div>
        <button class="btn btn-ghost btn-icon btn-sm" data-action="itemMenu" data-key="${i.key}" aria-label="Opciones de ${i.name}">${icon('more', 18)}</button>
      </div>`;
    };

    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Lista de la compra</h1><div class="sub">${diet ? html`Desde tu dieta «${diet.name}» · se actualiza sola al cambiarla` : 'Sin dieta activa: añade productos a mano'}</div></div>
        <div class="actions"><button class="btn btn-sm" data-action="share">${icon('share', 16)}Compartir</button><button class="btn btn-sm" data-action="pdf">${icon('download', 16)}PDF</button><button class="btn btn-sm btn-icon" data-action="menu" aria-label="Más opciones">${icon('more', 18)}</button></div></div>
      ${!diet ? html`<div class="notice mb-2">${icon('info', 18)}<div class="small">Activa una dieta en <a href="#/dieta">Dieta</a> para generar la lista automáticamente con las cantidades sumadas.</div></div>` : ''}
      <div class="card stack">
        ${seg('period', PERIODS, st.period || 'week')}
        <div class="form-grid">
          ${field({ label: 'Desde', name: 'from', type: 'date', value: from })}
          ${st.period === 'custom' ? field({ label: 'Hasta', name: 'to', type: 'date', value: to }) : html`<div class="field"><span>Hasta</span><div style="padding:11px 0" class="small bold">${fmtDate(to, 'long')}</div></div>`}
        </div>
        <div class="row between wrap"><div class="row"><span class="small muted">Personas</span>
          <button class="btn btn-icon btn-sm" data-action="persons" data-d="-1" aria-label="Menos personas">${icon('minus', 16)}</button><b class="num" style="min-width:20px;text-align:center">${st.persons || 1}</b><button class="btn btn-icon btn-sm" data-action="persons" data-d="1" aria-label="Más personas">${icon('plus', 16)}</button></div>
          <div class="row" style="gap:14px"><label class="check small"><input type="checkbox" data-opt="hideChecked" ${st.hideChecked ? 'checked' : ''}>Ocultar marcados</label><label class="check small"><input type="checkbox" data-opt="usePantry" ${st.usePantry !== false ? 'checked' : ''}>Descontar despensa</label></div></div>
      </div>
      <div class="grid g-3 mt-2">
        <div class="card tight"><div class="kpi-label">Productos</div><div class="mid num">${checkedN}<span class="faint small"> / ${toBuy.length} en el carro</span></div></div>
        <div class="card tight"><div class="kpi-label">Presupuesto estimado</div><div class="mid num">${priced.length ? fmtEur(budget) : '—'}</div><div class="tiny muted">${priced.length < toBuy.length ? `${toBuy.length - priced.length} sin precio · ` : ''}<a href="#" data-action="prices">editar precios</a></div></div>
        <div class="card tight"><div class="kpi-label">Pendiente de comprar</div><div class="mid num">${priced.length ? fmtEur(pending) : '—'}</div><div class="tiny muted">${fmtDate(from, 'dm')} – ${fmtDate(to, 'dm')} · ${list.dates.length} días</div></div>
      </div>
      <form class="row mt-2" data-addform><input name="extra" placeholder="Añadir producto (p. ej. papel de cocina, 2 paquetes)" autocomplete="off"><button class="btn btn-primary" type="submit" aria-label="Añadir">${icon('plus', 18)}</button></form>
      ${!toBuy.length && !covered.length ? html`<div class="card mt-2">${emptyState('cart', 'La lista está vacía', diet ? 'No hay alimentos planificados en este periodo.' : 'Añade productos o activa una dieta.')}</div>` : ''}
      <div class="mt-1">${[...list.byCat].map(([cat, items]) => { const vis = items.filter((i) => !st.removed[i.key] && !i.covered); if (!vis.length) return ''; const done = vis.filter((i) => st.checked[i.key]).length; return html`<div class="shop-cat"><span>${cat}</span><span class="faint">${done}/${vis.length}</span></div>${vis.map(itemEl)}`; })}</div>
      ${covered.length ? html`<div class="section-title">Ya en tu despensa</div><div class="card tight"><div class="small muted">${covered.map((i) => i.name).join(', ')}</div></div>` : ''}
      ${removedItems.length ? html`<div class="section-title">Ya lo tengo en casa <button class="btn btn-xs btn-ghost" data-action="restoreAll">Restaurar todo</button></div>
        <div class="card tight"><div class="chips">${removedItems.map((i) => html`<button class="chip sm" data-action="restore" data-key="${i.key}">${icon('refresh', 12)}${i.name}</button>`)}</div></div>` : ''}
      <p class="tiny faint mt-2">Las cantidades se calculan a partir de tu dieta: se suman los alimentos repetidos, se multiplican por el número de personas y lo cocinado se pasa a crudo cuando hay un factor de conversión (aproximado). Los productos sin peso equivalente se muestran en su unidad original.</p>
    `);

    const byKey = (k) => list.items.find((i) => i.key === k);
    onAction(root, {
      'seg:period': async (v) => { st.period = v; if (v === 'custom' && !st.to) st.to = to; await save(); ctx.rerender(); },
      persons: async (el) => { st.persons = Math.max(1, Math.min(12, (st.persons || 1) + Number(el.dataset.d))); await save(); ctx.rerender(); },
      toggle: async (el, e) => {
        if (e.target.closest('[data-action="itemMenu"]')) return;
        const k = el.dataset.key;
        st.checked[k] = !st.checked[k];
        if (!st.checked[k]) delete st.checked[k];
        el.classList.toggle('checked', !!st.checked[k]);
        if (navigator.vibrate) navigator.vibrate(15);
        await save();
        if (st.hideChecked && st.checked[k]) setTimeout(() => ctx.rerender(), 250);
      },
      itemMenu: async (el) => {
        const it = byKey(el.dataset.key);
        const v = await actionSheet(it.name, [
          { label: 'Ya lo tengo en casa', icon: 'check', value: 'have', sub: 'Se quita de esta lista' },
          !it.manual && { label: 'Guardar en la despensa', icon: 'box', value: 'pantry', sub: 'Indica cuánto tienes y se descontará' },
          !it.manual && { label: 'Precio', icon: 'euro', value: 'price', sub: it.price ? `${fmtEur(it.price.price)} / ${it.price.per}` : 'Para estimar el presupuesto' },
          it.manual && { label: 'Eliminar', icon: 'trash', value: 'delExtra', danger: true },
        ]);
        if (v === 'have') { st.removed[it.key] = true; delete st.checked[it.key]; await save(); ctx.rerender(); }
        else if (v === 'pantry') { if (await pantryItemDialog({ id: it.key, name: it.name, qty: null, unit: it.unitName ? 'unidad' : it.ml ? 'ml' : 'g' })) ctx.rerender(); }
        else if (v === 'price') { if (await priceDialog(it)) ctx.rerender(); }
        else if (v === 'delExtra') { await db.del('shopExtras', it.key); ctx.rerender(); }
      },
      restore: async (el) => { delete st.removed[el.dataset.key]; await save(); ctx.rerender(); },
      restoreAll: async () => { st.removed = {}; await save(); ctx.rerender(); },
      prices: async () => { if (await pricesDialog(toBuy.filter((i) => !i.manual))) ctx.rerender(); },
      share: async () => {
        const text = shoppingText(list, st, { title: `Lista de la compra (${fmtDate(from, 'dm')}–${fmtDate(to, 'dm')})` });
        try {
          if (navigator.share) await navigator.share({ title: 'Lista de la compra', text });
          else { await navigator.clipboard.writeText(text); toast('Lista copiada: pégala en WhatsApp, notas o correo'); }
        } catch (e) { if (e.name !== 'AbortError') { try { await navigator.clipboard.writeText(text); toast('Lista copiada al portapapeles'); } catch { toast('No se pudo compartir', 'bad'); } } }
      },
      pdf: () => {
        const doc = new PdfDoc({ title: 'Lista de la compra', subtitle: `${fmtDate(from, 'dmy')} – ${fmtDate(to, 'dmy')}${(st.persons || 1) > 1 ? ` · ${st.persons} personas` : ''}` });
        if (diet) doc.paragraph(`Generada desde la dieta «${diet.name}».`, { size: 9 });
        if (priced.length) doc.stats([{ label: 'Productos', value: String(toBuy.length) }, { label: 'Presupuesto estimado', value: fmtEur(budget) }, { label: 'Sin precio', value: String(toBuy.length - priced.length) }]);
        for (const [cat, items] of list.byCat) {
          const vis = items.filter((i) => !st.removed[i.key] && !i.covered);
          if (!vis.length) continue;
          doc.heading(cat, 2);
          doc.table([{ label: '', w: 0.06 }, { label: 'Producto', w: 0.5 }, { label: 'Cantidad', w: 0.28, align: 'right' }, { label: 'Precio', w: 0.16, align: 'right' }],
            vis.map((i) => [st.checked[i.key] ? '[x]' : '[ ]', i.name, qtyLabel(i), i.cost != null ? fmtEur(i.cost) : '']));
        }
        download(doc.toBlob(), `lista-compra-${from}.pdf`, 'application/pdf');
      },
      menu: async () => {
        const v = await actionSheet('Lista de la compra', [
          { label: 'Despensa', icon: 'box', value: 'pantry', sub: `${data.pantry.length} productos guardados` },
          { label: 'Precios', icon: 'euro', value: 'prices', sub: `${data.prices.length} precios guardados` },
          { label: 'Desmarcar todo', icon: 'refresh', value: 'uncheck' },
          data.extras.length && { label: 'Quitar productos añadidos a mano', icon: 'trash', value: 'clearExtras', danger: true },
        ]);
        if (v === 'pantry') { await pantryDialog(); ctx.rerender(); }
        else if (v === 'prices') { if (await pricesDialog(toBuy.filter((i) => !i.manual))) ctx.rerender(); }
        else if (v === 'uncheck') { st.checked = {}; await save(); ctx.rerender(); }
        else if (v === 'clearExtras') { if (await confirmDialog(`¿Quitar los ${data.extras.length} productos añadidos a mano?`, { danger: true, ok: 'Quitar' })) { await db.clear('shopExtras'); ctx.rerender(); } }
      },
    });
    root.querySelector('[name=from]').addEventListener('change', async (e) => { if (isISO(e.target.value)) { st.from = e.target.value; await save(); ctx.rerender(); } });
    root.querySelector('[name=to]')?.addEventListener('change', async (e) => { if (isISO(e.target.value)) { st.to = e.target.value; await save(); ctx.rerender(); } });
    root.querySelectorAll('[data-opt]').forEach((c) => c.addEventListener('change', async () => { st[c.dataset.opt] = c.checked; await save(); ctx.rerender(); }));
    root.querySelector('[data-addform]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const txt = e.target.extra.value.trim();
      if (!txt) return;
      const m = txt.match(/^(.*?)(?:,\s*|\s+-\s+)(.+)$/);
      const name = (m ? m[1] : txt).replace(/^./, (c) => c.toUpperCase());
      await db.put('shopExtras', { id: uid('x'), name, qty: m ? m[2] : '', category: guessCategory(name), createdAt: Date.now() });
      ctx.rerender();
    });
  },
};

async function pantryItemDialog(p) {
  const r = await modal({
    title: `Despensa · ${p.name}`,
    body: String(html`<form class="form-grid">${field({ label: 'Cantidad que tienes', name: 'qty', numeric: true, value: p.qty ?? '', autofocus: true })}${selectField({ label: 'Unidad', name: 'unit', value: p.unit || 'g', options: ['g', 'kg', 'ml', 'l', 'unidad'] })}</form>`),
    actions: [p.qty != null && { label: 'Quitar de la despensa', kind: 'btn-danger', value: 'del' }, { label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => { const q = num(form.qty.value); if (q == null || q < 0) { toast('Cantidad no válida', 'warn'); return false; } return { qty: q, unit: form.unit.value }; } }].filter(Boolean),
  });
  if (r === 'del') { await db.del('pantry', p.id); return true; }
  if (!r) return false;
  await db.put('pantry', { ...p, ...r, updatedAt: Date.now() });
  toast('Despensa actualizada');
  return true;
}
async function pantryDialog() {
  for (;;) {
    const items = (await db.getAll('pantry')).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const r = await modal({
      title: 'Despensa',
      body: String(html`<div class="stack"><p class="small muted">Lo que tienes en casa se descuenta de la lista. Para añadir un producto de la lista, usa su menú «Guardar en la despensa».</p>
        ${items.length ? html`<div class="list">${items.map((p) => html`<div class="item click" data-p="${p.id}"><span class="ico">${icon('box', 18)}</span><div class="grow"><div class="t">${p.name}</div><div class="s">${fmt(p.qty, 1)} ${p.unit}</div></div>${icon('edit', 16)}</div>`)}</div>` : html`<p class="muted center" style="padding:14px">La despensa está vacía.</p>`}</div>`),
      actions: [{ label: 'Cerrar' }],
      onMount: (el, close) => el.addEventListener('click', (e) => { const x = e.target.closest('[data-p]'); if (x) close(x.dataset.p); }),
    });
    if (!r) return;
    await pantryItemDialog(items.find((p) => p.id === r));
  }
}
async function priceDialog(it) {
  const p = it.price || {};
  const r = await modal({
    title: `Precio · ${it.name}`,
    body: String(html`<form class="form-grid">${field({ label: 'Precio (€)', name: 'price', numeric: true, value: p.price ?? '', autofocus: true })}${selectField({ label: 'Por', name: 'per', value: p.per || (it.unitName ? 'unidad' : it.ml ? 'l' : 'kg'), options: [['kg', 'kilo'], ['l', 'litro'], ['unidad', 'unidad']] })}
      <p class="small muted full">Introduce el precio que pagas habitualmente. Se usa solo para estimar el presupuesto.</p></form>`),
    actions: [p.price != null && { label: 'Quitar precio', kind: 'btn-danger', value: 'del' }, { label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => { const v = num(form.price.value); if (v == null || v < 0) { toast('Precio no válido', 'warn'); return false; } return { price: v, per: form.per.value }; } }].filter(Boolean),
  });
  if (r === 'del') { await db.del('prices', it.key); return true; }
  if (!r) return false;
  await db.put('prices', { id: it.key, name: it.name, ...r, updatedAt: Date.now() });
  return true;
}
async function pricesDialog(items) {
  const rows = items.map((i) => ({ key: i.key, name: i.name, price: i.price?.price ?? null, per: i.price?.per || (i.unitName ? 'unidad' : i.ml ? 'l' : 'kg') }));
  const r = await modal({
    title: 'Precios', size: 'wide',
    body: String(html`<div class="stack"><p class="small muted">Precio habitual de cada producto de la lista actual. Deja en blanco los que no quieras contar.</p>
      ${rows.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Producto</th><th class="r">Precio (€)</th><th>Por</th></tr></thead><tbody>
      ${rows.map((x, i) => html`<tr><td>${x.name}</td><td class="r" style="width:110px"><input data-p="${i}" inputmode="decimal" value="${x.price != null ? String(x.price).replace('.', ',') : ''}" style="padding:7px;text-align:right"></td>
        <td style="width:110px"><select data-per="${i}" style="padding:7px 26px 7px 8px">${[['kg', 'kilo'], ['l', 'litro'], ['unidad', 'unidad']].map(([v, l]) => html`<option value="${v}" ${v === x.per ? 'selected' : ''}>${l}</option>`)}</select></td></tr>`)}</tbody></table></div>` : html`<p class="muted">No hay productos en la lista.</p>`}</div>`),
    actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ el }) => {
      el.querySelectorAll('[data-p]').forEach((inp) => { rows[+inp.dataset.p].price = num(inp.value); });
      el.querySelectorAll('[data-per]').forEach((s) => { rows[+s.dataset.per].per = s.value; });
      return rows;
    } }],
  });
  if (!r) return false;
  for (const x of r) {
    if (x.price == null) await db.del('prices', x.key);
    else await db.put('prices', { id: x.key, name: x.name, price: x.price, per: x.per, updatedAt: Date.now() });
  }
  toast('Precios guardados');
  return true;
}
