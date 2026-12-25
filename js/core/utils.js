// Utilidades generales: HTML seguro, fechas, números, ficheros.

/* ---------------- HTML seguro ---------------- */
export class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new Safe(String(s ?? ''));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
function renderVal(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(renderVal).join('');
  return esc(v);
}
/** Plantilla HTML que escapa automáticamente los valores interpolados. */
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += renderVal(vals[i]) + strings[i + 1];
  return new Safe(out);
}
export const attr = (cond, name, value = '') => (cond ? raw(` ${name}${value !== '' ? `="${esc(value)}"` : ''}`) : '');

/* ---------------- Identificadores ---------------- */
export function uid(prefix = '') {
  const r = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 14);
  return prefix ? `${prefix}_${r}` : r;
}

/* ---------------- Fechas (siempre ISO local AAAA-MM-DD) ---------------- */
export const WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const WEEKDAYS_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
export const WEEKDAYS_3 = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const MONTHS_3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toISO(new Date());
export function parseISO(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
export const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
export function addDays(iso, n) { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d); }
export function addMonths(iso, n) { const d = parseISO(iso); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(day, last)); return toISO(d); }
export const diffDays = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
/** 0 = lunes … 6 = domingo */
export const weekdayIdx = (iso) => (parseISO(iso).getDay() + 6) % 7;
export const startOfWeek = (iso) => addDays(iso, -weekdayIdx(iso));
export const startOfMonth = (iso) => iso.slice(0, 8) + '01';
export function endOfMonth(iso) { const d = parseISO(iso); return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)); }
export function rangeDates(from, to) { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }
export const dateMs = (iso) => parseISO(iso).getTime();

export function fmtDate(iso, style = 'short') {
  if (!iso) return '—';
  const d = parseISO(iso);
  const wd = WEEKDAYS[(d.getDay() + 6) % 7];
  switch (style) {
    case 'long': return `${wd.toLowerCase()}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`;
    case 'full': return `${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`;
    case 'weekday': return WEEKDAYS_3[(d.getDay() + 6) % 7];
    case 'dm': return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    case 'dmy': return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    case 'month': return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    case 'wshort': return `${WEEKDAYS_3[(d.getDay() + 6) % 7]} ${d.getDate()} ${MONTHS_3[d.getMonth()]}`;
    default: return `${d.getDate()} ${MONTHS_3[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
  }
}
export function relDay(iso) {
  const t = today();
  const n = diffDays(iso, t);
  if (n === 0) return 'Hoy';
  if (n === 1) return 'Ayer';
  if (n === -1) return 'Mañana';
  if (n > 1 && n < 7) return `Hace ${n} días`;
  return fmtDate(iso);
}
export const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function durationStr(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}
export const mmss = (sec) => { sec = Math.max(0, Math.round(sec)); return `${Math.floor(sec / 60)}:${pad(sec % 60)}`; };
export function ageFrom(birth) { if (!birth) return null; const b = parseISO(birth), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--; return a; }

/* ---------------- Números (formato es-ES) ---------------- */
const nfCache = {};
export function fmt(n, dec = 0) {
  if (n == null || Number.isNaN(n) || !Number.isFinite(n)) return '—';
  const k = dec;
  nfCache[k] ||= new Intl.NumberFormat('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: dec });
  return nfCache[k].format(n);
}
export const fmtFixed = (n, dec = 1) => (n == null || !Number.isFinite(n) ? '—' : new Intl.NumberFormat('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(n));
export const fmtSigned = (n, dec = 1) => (n == null || !Number.isFinite(n) ? '—' : (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n), dec));
export const fmtKg = (n, dec = 1) => (n == null ? '—' : `${fmt(n, dec)} kg`);
export const fmtEur = (n) => (n == null ? '—' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n));
export function fmtQty(grams, unit = 'g') {
  if (grams == null) return '—';
  if (unit === 'ml') return grams >= 1000 ? `${fmt(grams / 1000, 2)} l` : `${fmt(grams, 0)} ml`;
  return grams >= 1000 ? `${fmt(grams / 1000, 2)} kg` : `${fmt(grams, 0)} g`;
}
/** Convierte texto a número aceptando coma decimal. Devuelve null si no es válido. */
export function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
  if (s === '' || s === '-' || s === '.') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export const round = (n, dec = 0) => (n == null ? null : Math.round(n * 10 ** dec) / 10 ** dec);
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export const sum = (arr) => arr.reduce((a, b) => a + (Number(b) || 0), 0);
export function avg(arr) { const v = arr.filter((x) => x != null && Number.isFinite(x)); return v.length ? sum(v) / v.length : null; }
export const maxOf = (arr) => { const v = arr.filter((x) => x != null && Number.isFinite(x)); return v.length ? Math.max(...v) : null; };
export const minOf = (arr) => { const v = arr.filter((x) => x != null && Number.isFinite(x)); return v.length ? Math.min(...v) : null; };
export const pctChange = (from, to) => (from == null || to == null || from === 0 ? null : ((to - from) / Math.abs(from)) * 100);

/* ---------------- Texto ---------------- */
export const normalize = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ%.,/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'y', 'a', 'al', 'un', 'una', 'para', 'por', 'sin', 'o']);
export const tokens = (s) => normalize(s).split(' ').filter((t) => t && !STOP.has(t));
export const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
export const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;

/* ---------------- Colecciones ---------------- */
export function groupBy(arr, fn) { const m = new Map(); for (const x of arr) { const k = fn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; }
export const sortBy = (arr, fn, dir = 1) => [...arr].sort((a, b) => { const x = fn(a), y = fn(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
export const uniq = (arr) => [...new Set(arr)];
export const deepClone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

/* ---------------- Rutas tipo "a.b.0.c" ---------------- */
export function getPath(obj, path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj); }
export function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) { if (o[keys[i]] == null) o[keys[i]] = {}; o = o[keys[i]]; }
  o[keys[keys.length - 1]] = value;
}

/* ---------------- Tiempo ---------------- */
export function debounce(fn, ms = 300) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- Ficheros ---------------- */
export function download(data, filename, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function readFile(file, as = 'text') {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('No se pudo leer el archivo'));
    if (as === 'arrayBuffer') r.readAsArrayBuffer(file);
    else if (as === 'dataURL') r.readAsDataURL(file);
    else r.readAsText(file);
  });
}
export function pickFile(accept = '*', { capture = false, multiple = false } = {}) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept; inp.multiple = multiple;
    if (capture) inp.setAttribute('capture', 'environment');
    inp.style.display = 'none';
    inp.onchange = () => { resolve(multiple ? [...inp.files] : inp.files[0] || null); inp.remove(); };
    document.body.appendChild(inp);
    inp.click();
  });
}
export async function blobToDataURL(blob) { return readFile(blob, 'dataURL'); }
export async function dataURLToBlob(url) { const r = await fetch(url); return r.blob(); }
export function csvEscape(v) { const s = v == null ? '' : String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
/** CSV con separador «;» y BOM para que Excel en español lo abra bien. */
export function toCSV(rows) { return '﻿' + rows.map((r) => r.map((v) => csvEscape(typeof v === 'number' ? String(v).replace('.', ',') : v)).join(';')).join('\r\n'); }
export function slug(s) { return normalize(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'archivo'; }

/* ---------------- Formularios ---------------- */
export function formToObject(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') { o[el.name] = el.checked; continue; }
    if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; continue; }
    if (el.multiple) { o[el.name] = [...el.selectedOptions].map((x) => x.value); continue; }
    o[el.name] = el.dataset.type === 'num' ? num(el.value) : el.value.trim();
  }
  return o;
}
