// Componentes de interfaz reutilizables: avisos, diálogos, campos de formulario.
import { html, raw, esc, num, setPath, fmt } from './utils.js';
import { icon } from './icons.js';

export { icon };

/* ---------------- Toasts ---------------- */
export function toast(msg, kind = 'good', ms = 2600) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const ic = kind === 'bad' ? 'alert' : kind === 'warn' ? 'info' : kind === 'info' ? 'info' : 'check';
  el.innerHTML = `${icon(ic, 18)}<span>${esc(msg)}</span>`;
  host.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
}

/* ---------------- Modales ---------------- */
let openModals = 0;
const activeModals = new Set();
/** Cierra todos los diálogos abiertos (p. ej. al cambiar de sección). Se resuelven como «cancelado». */
export function closeAllModals() { for (const c of [...activeModals]) c(undefined); }
export function modal({ title = '', body = '', actions = [], size = '', onMount, dismissable = true } = {}) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="grab"></div>
      <div class="modal-head"><h2>${esc(title)}</h2><button class="btn btn-ghost btn-icon btn-sm" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body">${String(body)}</div>
      ${actions.length ? `<div class="modal-foot">${actions.map((a, i) => `<button type="button" class="btn ${a.kind || ''}" data-act="${i}">${a.icon ? icon(a.icon, 18) : ''}${esc(a.label)}</button>`).join('')}</div>` : ''}
    </div>`;
    const el = wrap.firstElementChild;
    let closed = false;
    const close = (val) => {
      if (closed) return;
      closed = true;
      activeModals.delete(close);
      wrap.remove();
      document.removeEventListener('keydown', onKey);
      openModals--;
      if (openModals <= 0) { openModals = 0; document.body.style.overflow = ''; }
      resolve(val);
    };
    const onKey = (e) => { if (e.key === 'Escape' && dismissable && root.lastElementChild === wrap) close(undefined); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && dismissable) wrap.dataset.down = '1'; });
    wrap.addEventListener('click', async (e) => {
      if (e.target === wrap && dismissable && wrap.dataset.down === '1') return close(undefined);
      wrap.dataset.down = '';
      if (e.target.closest('[data-close]')) return close(undefined);
      const b = e.target.closest('[data-act]');
      if (b && b.closest('.modal') === el) {
        const a = actions[Number(b.dataset.act)];
        if (a.handler) {
          b.disabled = true;
          try {
            const r = await a.handler({ el, close, form: el.querySelector('form') });
            if (r === false) { b.disabled = false; return; }
            close(r === undefined ? a.value : r);
          } catch (err) { b.disabled = false; console.error(err); toast(err.message || 'Error', 'bad'); }
        } else close(a.value);
      }
    });
    // Enviar formulario con Intro = primera acción primaria
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      const idx = actions.findIndex((a) => (a.kind || '').includes('btn-primary'));
      if (idx >= 0) el.querySelector(`[data-act="${idx}"]`)?.click();
    });
    root.appendChild(wrap);
    activeModals.add(close);
    openModals++;
    document.body.style.overflow = 'hidden';
    onMount?.(el, close);
    const first = el.querySelector('[autofocus]');
    if (first) setTimeout(() => first.focus(), 60);
  });
}

export async function confirmDialog(text, { title = 'Confirmar', ok = 'Aceptar', danger = false, cancel = 'Cancelar' } = {}) {
  const r = await modal({
    title,
    body: `<p class="muted">${esc(text)}</p>`,
    actions: [{ label: cancel, value: false }, { label: ok, value: true, kind: danger ? 'btn-danger solid' : 'btn-primary' }],
  });
  return r === true;
}

export async function promptDialog(label, { title = '', value = '', placeholder = '', ok = 'Guardar', type = 'text' } = {}) {
  const r = await modal({
    title: title || label,
    body: `<form><label class="field"><span>${esc(label)}</span><input name="v" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autofocus></label></form>`,
    actions: [{ label: 'Cancelar' }, { label: ok, kind: 'btn-primary', handler: ({ el }) => el.querySelector('[name=v]').value.trim() }],
  });
  return r == null ? null : r;
}

/** Menú de acciones (hoja inferior en móvil). */
export function actionSheet(title, items) {
  const body = `<div class="list">${items.filter(Boolean).map((it, i) => `<div class="item click" data-i="${i}" style="padding:12px 4px">
      <span class="ico ${it.danger ? '' : 'accent'}" ${it.danger ? 'style="color:var(--bad);background:var(--bad-soft)"' : ''}>${icon(it.icon || 'right', 18)}</span>
      <div class="grow"><div class="t" ${it.danger ? 'style="color:var(--bad)"' : ''}>${esc(it.label)}</div>${it.sub ? `<div class="s">${esc(it.sub)}</div>` : ''}</div></div>`).join('')}</div>`;
  const list = items.filter(Boolean);
  return modal({
    title,
    body,
    onMount: (el, close) => el.querySelector('.list').addEventListener('click', (e) => { const r = e.target.closest('[data-i]'); if (r) close(list[Number(r.dataset.i)].value); }),
  });
}

/* ---------------- Campos ---------------- */
export function field({ label, name = '', value = '', type = 'text', placeholder = '', suffix = '', hint = '', step, min, max, required, numeric, bind, cls = '', autofocus, list, inputmode, disabled }) {
  const isNum = numeric || type === 'number';
  const t = isNum ? 'text' : type;
  const v = value == null ? '' : isNum && typeof value === 'number' ? String(value).replace('.', ',') : value;
  const input = `<input ${name ? `name="${esc(name)}"` : ''} type="${t}" value="${esc(v)}" ${placeholder !== '' ? `placeholder="${esc(placeholder)}"` : ''}
    ${isNum ? `inputmode="${inputmode || 'decimal'}" data-type="num"` : inputmode ? `inputmode="${inputmode}"` : ''} ${step ? `step="${step}"` : ''} ${min != null ? `min="${min}"` : ''} ${max != null ? `max="${max}"` : ''}
    ${required ? 'required' : ''} ${bind ? `data-bind="${esc(bind)}"` : ''} ${autofocus ? 'autofocus' : ''} ${list ? `list="${esc(list)}"` : ''} ${disabled ? 'disabled' : ''} autocomplete="off">`;
  return raw(`<label class="field ${cls}">${label ? `<span>${esc(label)}</span>` : ''}${suffix ? `<div class="input-suffix">${input}<em>${esc(suffix)}</em></div>` : input}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</label>`);
}
export function selectField({ label, name = '', value = '', options = [], bind, cls = '', hint = '' }) {
  const opts = options.map((o) => (Array.isArray(o) ? { value: o[0], label: o[1] } : typeof o === 'string' ? { value: o, label: o } : o));
  return raw(`<label class="field ${cls}">${label ? `<span>${esc(label)}</span>` : ''}<select ${name ? `name="${esc(name)}"` : ''} ${bind ? `data-bind="${esc(bind)}"` : ''}>
    ${opts.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</label>`);
}
export function textareaField({ label, name = '', value = '', placeholder = '', rows = 4, bind, cls = '' }) {
  return raw(`<label class="field ${cls}">${label ? `<span>${esc(label)}</span>` : ''}<textarea ${name ? `name="${esc(name)}"` : ''} rows="${rows}" placeholder="${esc(placeholder)}" ${bind ? `data-bind="${esc(bind)}"` : ''}>${esc(value ?? '')}</textarea></label>`);
}
export function switchField({ name = '', checked = false, label = '', desc = '', bind, data = '' }) {
  return raw(`<label class="setting-row"><div class="grow"><div class="t">${esc(label)}</div>${desc ? `<div class="d">${esc(desc)}</div>` : ''}</div>
    <span class="switch"><input type="checkbox" ${name ? `name="${esc(name)}"` : ''} ${checked ? 'checked' : ''} ${bind ? `data-bind="${esc(bind)}"` : ''} ${data}><i></i></span></label>`);
}
export function seg(name, options, value, { full = false } = {}) {
  return raw(`<div class="seg ${full ? 'full' : ''}" data-seg="${esc(name)}">${options.map(([v, l]) => `<button type="button" data-value="${esc(v)}" class="${String(v) === String(value) ? 'active' : ''}">${esc(l)}</button>`).join('')}</div>`);
}
export function dayChips(selected = [], bind = '') {
  const L = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  return raw(`<div class="day-chips" ${bind ? `data-days="${esc(bind)}"` : ''}>${L.map((l, i) => `<button type="button" data-day="${i}" class="${selected.includes(i) ? 'active' : ''}" aria-label="${['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][i]}">${l}</button>`).join('')}</div>`);
}

/* ---------------- Delegación de eventos ---------------- */
export function onAction(root, handlers) {
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || !root.contains(el)) return;
    const fn = handlers[el.dataset.action];
    if (fn) { e.preventDefault(); Promise.resolve(fn(el, e)).catch((err) => { console.error(err); toast(err.message || 'Ha ocurrido un error', 'bad'); }); }
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-seg] button');
    if (!b || !root.contains(b)) return;
    const wrap = b.closest('[data-seg]');
    wrap.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    const fn = handlers['seg:' + wrap.dataset.seg];
    if (fn) Promise.resolve(fn(b.dataset.value, b)).catch((err) => { console.error(err); toast(err.message, 'bad'); });
  });
}
/** Vincula inputs con data-bind="ruta.a.campo" a un objeto borrador. */
export function bindInputs(root, draft, onChange) {
  const handler = (e) => {
    const t = e.target.closest('[data-bind]');
    if (!t || !root.contains(t)) return;
    let v = t.type === 'checkbox' ? t.checked : t.value;
    if (t.dataset.type === 'num') v = num(v);
    else if (t.dataset.type === 'list') v = v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    setPath(draft, t.dataset.bind, v);
    onChange?.(t.dataset.bind, v, t, e.type);
  };
  root.addEventListener('input', handler);
  root.addEventListener('change', handler);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-days] [data-day]');
    if (!b || !root.contains(b)) return;
    const wrap = b.closest('[data-days]');
    const path = wrap.dataset.days;
    if (!path) return;
    b.classList.toggle('active');
    const sel = [...wrap.querySelectorAll('[data-day].active')].map((x) => Number(x.dataset.day));
    setPath(draft, path, sel);
    onChange?.(path, sel, wrap, 'days');
  });
}

/* ---------------- Piezas visuales ---------------- */
export function pageHead(title, sub = '', actions = '') {
  return html`<div class="page-head"><div><h1>${title}</h1>${sub ? html`<div class="sub">${sub}</div>` : ''}</div>${actions ? html`<div class="actions">${actions}</div>` : ''}</div>`;
}
export function emptyState(ic, title, text, actions = '') {
  return html`<div class="empty"><div class="e-ico">${icon(ic, 26)}</div><h3>${title}</h3><p>${text}</p>${actions ? html`<div class="btn-row" style="justify-content:center">${actions}</div>` : ''}</div>`;
}
export function progressBar(value, max, { color = '', thin = false, allowOver = true } = {}) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const over = allowOver && max > 0 && value > max * 1.05;
  return raw(`<div class="progress ${thin ? 'thin' : ''} ${over ? 'over' : ''}"><i style="width:${pct.toFixed(1)}%;${color && !over ? `background:${color}` : ''}"></i></div>`);
}
export const TREND = {
  up: { cls: 'good', icon: 'trendUp', label: 'Mejora' },
  stable: { cls: 'warn', icon: 'trendFlat', label: 'Estable' },
  stagnant: { cls: 'warn', icon: 'trendFlat', label: 'Estancado' },
  down: { cls: 'bad', icon: 'trendDown', label: 'Descenso' },
  dip: { cls: 'info', icon: 'info', label: 'Bajada puntual' },
  insufficient: { cls: '', icon: 'info', label: 'Pocos datos' },
};
export function trendBadge(status, label) {
  const t = TREND[status] || TREND.insufficient;
  return html`<span class="badge ${t.cls}">${icon(t.icon, 13)}${label || t.label}</span>`;
}
/** Diferencia con color según si es deseable (goodDir: 1 sube=bueno, -1 baja=bueno, 0 neutro). */
export function delta(n, { dec = 1, unit = '', goodDir = 0, flat = 0 } = {}) {
  if (n == null || !Number.isFinite(n)) return raw('<span class="faint">—</span>');
  const cls = Math.abs(n) <= flat ? 'delta-flat' : goodDir === 0 ? '' : n * goodDir > 0 ? 'delta-up' : 'delta-down';
  const arrow = Math.abs(n) <= flat ? '=' : n > 0 ? '▲' : '▼';
  return raw(`<span class="${cls} num" style="font-weight:700">${arrow} ${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n), dec)}${unit ? ' ' + esc(unit) : ''}</span>`);
}
export function spinner() { return raw('<span class="spinner"></span>'); }
export function loading(root, text = 'Cargando…') { root.innerHTML = `<div class="empty"><span class="spinner"></span><p class="mt-2">${esc(text)}</p></div>`; }
