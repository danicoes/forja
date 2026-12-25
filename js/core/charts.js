// Gráficas SVG interactivas sin dependencias: líneas, barras, anillos, mapa de calor.
// Cada gráfica muestra tooltip al pasar el dedo/ratón y se redibuja al cambiar de tamaño.
import { esc, fmt, fmtDate, dateMs, toISO, raw, clamp } from './utils.js';

let seq = 0;
const ro = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver((entries) => {
    for (const e of entries) {
      const el = e.target;
      const w = Math.round(e.contentRect.width);
      if (el.__chart && el.__chartW !== w && w > 0) { el.__chartW = w; draw(el); }
    }
  })
  : null;

function draw(el) {
  const c = el.__chart;
  if (!c || !el.isConnected) return;
  if (c.type === 'line') drawLine(el, c.opts);
  else drawBar(el, c.opts);
}
export function lineChart(el, opts) { if (!el) return; el.classList.add('chart'); el.__chart = { type: 'line', opts }; draw(el); ro?.observe(el); }
export function barChart(el, opts) { if (!el) return; el.classList.add('chart'); el.__chart = { type: 'bar', opts }; draw(el); ro?.observe(el); }

function niceNum(range, rnd) {
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  const nf = rnd ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10);
  return nf * 10 ** exp;
}
export function niceScale(min, max, n = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
  if (min === max) { const d = Math.abs(min) * 0.05 || 1; min -= d; max += d; }
  const step = niceNum(niceNum(max - min, false) / Math.max(1, n - 1), true);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, step, ticks };
}

function legendHtml(series, id) {
  if (series.length < 2) return '';
  return `<div class="chart-legend" data-legend="${id}">${series.map((s, i) => `<button type="button" data-si="${i}" class="${s.hidden ? 'off' : ''}"><i class="${s.kind === 'bar' || s.dotsOnly ? 'dot' : ''}" style="background:${s.color}"></i>${esc(s.name)}</button>`).join('')}</div>`;
}
function bindLegend(el) {
  el.querySelector('.chart-legend')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-si]');
    if (!b) return;
    const s = el.__chart.opts.series[Number(b.dataset.si)];
    const visible = el.__chart.opts.series.filter((x) => !x.hidden).length;
    if (!s.hidden && visible <= 1) return;
    s.hidden = !s.hidden;
    draw(el);
  });
}
const defaultFmt = (v) => fmt(v, Math.abs(v) < 10 ? 1 : 0);

/* ======================= LÍNEAS ======================= */
function drawLine(el, o) {
  const id = ++seq;
  const series = o.series || [];
  const isDate = o.xType !== 'number';
  const X = (p) => (isDate ? dateMs(p.x) : p.x);
  const vis = series.filter((s) => !s.hidden && s.points?.some((p) => p.y != null && Number.isFinite(p.y)));
  const H = o.height || 200;
  const W = Math.max(240, el.clientWidth || el.getBoundingClientRect().width || 320);
  const yFmt = o.yFormat || defaultFmt;
  const legend = o.legend === false ? '' : legendHtml(series, id);
  if (!vis.length) { el.innerHTML = legend + `<div class="chart-empty" style="height:${H}px">${esc(o.empty || 'Sin datos suficientes todavía')}</div>`; bindLegend(el); return; }

  const pts = vis.flatMap((s) => s.points.filter((p) => p.y != null && Number.isFinite(p.y)));
  let xMin = o.xMin != null ? (isDate ? dateMs(o.xMin) : o.xMin) : Math.min(...pts.map(X));
  let xMax = o.xMax != null ? (isDate ? dateMs(o.xMax) : o.xMax) : Math.max(...pts.map(X));
  if (xMin === xMax) { const d = isDate ? 86400000 * 3 : 1; xMin -= d; xMax += d; }
  const refY = (o.refLines || []).map((r) => r.y).filter((v) => v != null && o.refInDomain !== false);
  let yVals = pts.map((p) => p.y).concat(refY);
  let yMin = Math.min(...yVals), yMax = Math.max(...yVals);
  if (o.yZero) yMin = Math.min(0, yMin);
  const padY = (yMax - yMin) * 0.08 || Math.abs(yMax) * 0.02 || 1;
  if (!o.yZero) yMin -= padY;
  yMax += padY;
  const sc = niceScale(yMin, yMax, o.yTicks || 4);
  const labels = sc.ticks.map(yFmt);
  const padL = Math.min(64, 10 + Math.max(...labels.map((l) => String(l).length)) * 6.6);
  const pad = { l: padL, r: 14, t: 12, b: 26 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
  const sy = (y) => pad.t + (1 - (y - sc.lo) / (sc.hi - sc.lo)) * ph;

  let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.ariaLabel || 'Gráfica')}"><defs>`;
  vis.forEach((s, i) => { if (s.area) svg += `<linearGradient id="lg${id}_${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${s.color};stop-opacity:.22"/><stop offset="1" style="stop-color:${s.color};stop-opacity:0"/></linearGradient>`; });
  svg += `</defs><g class="grid">`;
  sc.ticks.forEach((t) => { svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${sy(t).toFixed(1)}" y2="${sy(t).toFixed(1)}"/>`; });
  svg += `</g><g class="ax">`;
  sc.ticks.forEach((t, i) => { svg += `<text x="${pad.l - 8}" y="${(sy(t) + 4).toFixed(1)}" text-anchor="end">${esc(labels[i])}</text>`; });
  // Eje X
  const nT = Math.max(2, Math.min(o.xTicks || 6, Math.floor(pw / 74)));
  const spanDays = (xMax - xMin) / 86400000;
  // Eje por categorías (enteros con etiqueta propia): marcas solo en valores enteros
  const intAxis = !isDate && o.xFormat && Number.isInteger(xMin) && Number.isInteger(xMax);
  const step = intAxis ? Math.max(1, Math.ceil((xMax - xMin) / (nT - 1))) : 0;
  const xTicks = intAxis ? Array.from({ length: Math.floor((xMax - xMin) / step) + 1 }, (_, i) => xMin + i * step) : Array.from({ length: nT }, (_, i) => xMin + ((xMax - xMin) * i) / (nT - 1));
  for (let i = 0; i < xTicks.length; i++) {
    const xv = xTicks[i];
    let lab;
    if (isDate) { const iso = toISO(new Date(xv)); lab = spanDays > 330 ? fmtDate(iso, 'month').replace(/^(\w{3})\w*/, '$1') : fmtDate(iso, 'short').replace(/ \d{4}$/, ''); }
    else lab = o.xFormat ? o.xFormat(Math.round(xv)) : fmt(xv);
    svg += `<text x="${sx(xv).toFixed(1)}" y="${H - 6}" text-anchor="${intAxis ? (xv === xMin && xTicks.length > 1 ? 'start' : xv === xMax ? 'end' : 'middle') : i === 0 ? 'start' : i === nT - 1 ? 'end' : 'middle'}">${esc(lab)}</text>`;
  }
  svg += `</g><line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ph}" y2="${pad.t + ph}"/>`;
  // Bandas de referencia
  for (const b of o.bands || []) {
    const y1 = sy(Math.min(sc.hi, b.to)), y2 = sy(Math.max(sc.lo, b.from));
    if (y2 > y1) svg += `<rect x="${pad.l}" width="${pw}" y="${y1}" height="${y2 - y1}" style="fill:${b.color || 'var(--good)'};opacity:.08"/>`;
  }
  // Líneas de referencia
  for (const r of o.refLines || []) {
    if (r.y == null || r.y < sc.lo || r.y > sc.hi) continue;
    const y = sy(r.y);
    svg += `<g class="ref"><line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" style="stroke:${r.color || 'var(--text-3)'}"/>${r.label ? `<text x="${W - pad.r}" y="${y - 5}" text-anchor="end" style="fill:${r.color || 'var(--text-3)'}">${esc(r.label)}</text>` : ''}</g>`;
  }
  // Series
  vis.forEach((s, i) => {
    const p = s.points.filter((q) => q.y != null && Number.isFinite(q.y)).sort((a, b) => X(a) - X(b));
    if (!s.dotsOnly) {
      const d = p.map((q, j) => `${j ? 'L' : 'M'}${sx(X(q)).toFixed(1)},${sy(q.y).toFixed(1)}`).join('');
      if (s.area && p.length > 1) svg += `<path d="${d}L${sx(X(p[p.length - 1])).toFixed(1)},${pad.t + ph}L${sx(X(p[0])).toFixed(1)},${pad.t + ph}Z" style="fill:url(#lg${id}_${i})"/>`;
      svg += `<path d="${d}" fill="none" style="stroke:${s.color}" stroke-width="${s.width || 2}" stroke-linejoin="round" stroke-linecap="round" ${s.dashed ? 'stroke-dasharray="5 4"' : ''}/>`;
    }
    const showDots = s.dotsOnly || s.dots || (s.dots !== false && p.length <= 24);
    if (showDots) p.forEach((q) => { svg += `<circle cx="${sx(X(q)).toFixed(1)}" cy="${sy(q.y).toFixed(1)}" r="${s.dotsOnly ? 3 : 3.5}" style="fill:${s.dotsOnly ? s.color : 'var(--chart-surface)'};stroke:${s.color};${s.dotsOnly ? 'opacity:.55' : ''}" stroke-width="2"/>`; });
    if (s.highlight) p.filter((q) => q.mark).forEach((q) => { svg += `<circle cx="${sx(X(q)).toFixed(1)}" cy="${sy(q.y).toFixed(1)}" r="5.5" style="fill:${q.markColor || 'var(--good)'};stroke:var(--chart-surface)" stroke-width="2"/>`; });
  });
  svg += `<line class="cross" x1="0" x2="0" y1="${pad.t}" y2="${pad.t + ph}" style="display:none"/><g class="hl"></g>`;
  svg += `<rect class="hit" x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  el.innerHTML = legend + svg + `<div class="chart-tip" hidden></div>`;
  bindLegend(el);

  // Interacción
  const svgEl = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  const cross = svgEl.querySelector('.cross');
  const hl = svgEl.querySelector('.hl');
  const xsSorted = [...new Set(vis.flatMap((s) => s.points.filter((p) => p.y != null).map(X)))].sort((a, b) => a - b);
  const show = (clientX) => {
    const rect = svgEl.getBoundingClientRect();
    const mx = ((clientX - rect.left) / rect.width) * W;
    const xv = xMin + ((mx - pad.l) / pw) * (xMax - xMin);
    let best = xsSorted[0];
    for (const x of xsSorted) if (Math.abs(x - xv) < Math.abs(best - xv)) best = x;
    const cx = sx(best);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.display = '';
    const tol = (xMax - xMin) / Math.max(10, xsSorted.length * 2);
    let rows = '', topY = H;
    hl.innerHTML = '';
    vis.forEach((s) => {
      let q = null;
      for (const p of s.points) if (p.y != null && Math.abs(X(p) - best) <= tol && (!q || Math.abs(X(p) - best) < Math.abs(X(q) - best))) q = p;
      if (!q) return;
      const y = sy(q.y);
      topY = Math.min(topY, y);
      hl.innerHTML += `<circle cx="${cx}" cy="${y}" r="5" style="fill:${s.color};stroke:var(--chart-surface)" stroke-width="2"/>`;
      rows += `<div class="tr"><i style="background:${s.color}"></i>${esc(s.name)}<b>${esc((s.format || yFmt)(q.y))}${s.unit ? ' ' + esc(s.unit) : o.unit ? ' ' + esc(o.unit) : ''}</b></div>${q.note ? `<div class="tr tiny">${esc(q.note)}</div>` : ''}`;
    });
    const title = isDate ? fmtDate(toISO(new Date(best)), 'wshort') : o.xFormat ? o.xFormat(best) : fmt(best);
    tip.innerHTML = `<div class="tt">${esc(title)}</div>${rows}`;
    tip.hidden = false;
    const px = (cx / W) * rect.width;
    const half = tip.offsetWidth / 2 + 4;
    tip.style.left = clamp(px, half, rect.width - half) + 'px';
    const legendH = el.querySelector('.chart-legend')?.offsetHeight || 0;
    tip.style.top = Math.max(tip.offsetHeight + 4, (topY / H) * rect.height - 10) + legendH + 'px';
  };
  const hide = () => { tip.hidden = true; cross.style.display = 'none'; hl.innerHTML = ''; };
  svgEl.addEventListener('pointermove', (e) => show(e.clientX));
  svgEl.addEventListener('pointerdown', (e) => show(e.clientX));
  svgEl.addEventListener('pointerleave', hide);
}

/* ======================= BARRAS ======================= */
function barPath(x, y, w, h, r) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function drawBar(el, o) {
  const id = ++seq;
  const labels = o.labels || [];
  const series = o.series || [];
  const vis = series.filter((s) => !s.hidden);
  const H = o.height || 200;
  const W = Math.max(240, el.clientWidth || 320);
  const yFmt = o.yFormat || defaultFmt;
  series.forEach((s) => (s.kind = 'bar'));
  const legend = o.legend === false ? '' : legendHtml(series, id);
  const hasData = vis.some((s) => s.values.some((v) => v));
  if (!labels.length || !hasData) { el.innerHTML = legend + `<div class="chart-empty" style="height:${H}px">${esc(o.empty || 'Sin datos en este periodo')}</div>`; bindLegend(el); return; }
  const totals = labels.map((_, i) => (o.stacked ? vis.reduce((a, s) => a + (s.values[i] || 0), 0) : Math.max(...vis.map((s) => s.values[i] || 0))));
  const refs = (o.refLines || []).map((r) => r.y).concat(o.band ? [o.band.to] : []);
  const sc = niceScale(0, Math.max(...totals, ...refs, 1) * 1.05, o.yTicks || 4);
  const lbls = sc.ticks.map(yFmt);
  const pad = { l: Math.min(56, 10 + Math.max(...lbls.map((l) => String(l).length)) * 6.6), r: 10, t: 12, b: o.rotate ? 44 : 26 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const slot = pw / labels.length;
  const groups = o.stacked ? 1 : vis.length;
  const bw = Math.max(4, Math.min(o.maxBar || 34, (slot * 0.68) / groups));
  const sy = (v) => pad.t + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * ph;
  let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.ariaLabel || 'Gráfica de barras')}"><g class="grid">`;
  sc.ticks.forEach((t) => { svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${sy(t)}" y2="${sy(t)}"/>`; });
  svg += `</g><g class="ax">`;
  sc.ticks.forEach((t, i) => { svg += `<text x="${pad.l - 8}" y="${sy(t) + 4}" text-anchor="end">${esc(lbls[i])}</text>`; });
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(pw / (o.rotate ? 22 : 42))));
  labels.forEach((l, i) => {
    if (i % every) return;
    const cx = pad.l + slot * i + slot / 2;
    svg += o.rotate
      ? `<text x="${cx}" y="${H - pad.b + 14}" text-anchor="end" transform="rotate(-40 ${cx} ${H - pad.b + 14})">${esc(l)}</text>`
      : `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>`;
  });
  svg += `</g>`;
  if (o.band) {
    const y1 = sy(Math.min(sc.hi, o.band.to)), y2 = sy(o.band.from);
    svg += `<rect x="${pad.l}" width="${pw}" y="${y1}" height="${Math.max(0, y2 - y1)}" style="fill:var(--good);opacity:.08"/>`;
    if (o.band.label) svg += `<text x="${W - pad.r}" y="${y1 - 4}" text-anchor="end" style="fill:var(--good);font-size:11px;font-weight:600">${esc(o.band.label)}</text>`;
  }
  labels.forEach((_, i) => {
    const x0 = pad.l + slot * i + (slot - bw * groups - (groups - 1) * 2) / 2;
    let acc = 0;
    vis.forEach((s, j) => {
      const v = s.values[i] || 0;
      if (!v) return;
      const color = (s.colors && s.colors[i]) || s.color;
      if (o.stacked) {
        const yTop = sy(acc + v), yBot = sy(acc);
        const isTop = vis.slice(j + 1).every((t) => !(t.values[i] || 0));
        const h = yBot - yTop - (acc > 0 ? 2 : 0);
        svg += isTop ? `<path d="${barPath(x0, yTop, bw, h, 4)}" style="fill:${color}"/>` : `<rect x="${x0}" y="${yTop}" width="${bw}" height="${Math.max(0, h)}" style="fill:${color}"/>`;
        acc += v;
      } else {
        const x = x0 + j * (bw + 2);
        svg += `<path d="${barPath(x, sy(v), bw, sy(0) - sy(v), 4)}" style="fill:${color}"/>`;
      }
    });
  });
  for (const r of o.refLines || []) {
    if (r.y == null) continue;
    svg += `<g class="ref"><line x1="${pad.l}" x2="${W - pad.r}" y1="${sy(r.y)}" y2="${sy(r.y)}" style="stroke:${r.color || 'var(--text-3)'}"/>${r.label ? `<text x="${W - pad.r}" y="${sy(r.y) - 5}" text-anchor="end" style="fill:${r.color || 'var(--text-3)'}">${esc(r.label)}</text>` : ''}</g>`;
  }
  svg += `<line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ph}" y2="${pad.t + ph}"/>`;
  labels.forEach((_, i) => { svg += `<rect class="hit" data-i="${i}" x="${pad.l + slot * i}" y="${pad.t}" width="${slot}" height="${ph}" fill="transparent"/>`; });
  svg += `</svg>`;
  el.innerHTML = legend + svg + `<div class="chart-tip" hidden></div>`;
  bindLegend(el);
  const svgEl = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  const show = (i) => {
    const rect = svgEl.getBoundingClientRect();
    const rows = vis.map((s) => `<div class="tr"><i style="background:${(s.colors && s.colors[i]) || s.color}"></i>${esc(s.name)}<b>${esc((s.format || yFmt)(s.values[i] || 0))}${o.unit ? ' ' + esc(o.unit) : ''}</b></div>`).join('');
    const extra = o.tipExtra ? o.tipExtra(i) : '';
    tip.innerHTML = `<div class="tt">${esc((o.tipLabels || labels)[i])}</div>${rows}${extra ? `<div class="tr tiny">${esc(extra)}</div>` : ''}`;
    tip.hidden = false;
    const cx = ((pad.l + slot * i + slot / 2) / W) * rect.width;
    const half = tip.offsetWidth / 2 + 4;
    tip.style.left = clamp(cx, half, rect.width - half) + 'px';
    const legendH = el.querySelector('.chart-legend')?.offsetHeight || 0;
    tip.style.top = Math.max(tip.offsetHeight + 4, (sy(totals[i]) / H) * rect.height - 8) + legendH + 'px';
  };
  svgEl.addEventListener('pointermove', (e) => { const h = e.target.closest('.hit'); if (h) show(Number(h.dataset.i)); });
  svgEl.addEventListener('pointerdown', (e) => { const h = e.target.closest('.hit'); if (h) show(Number(h.dataset.i)); });
  svgEl.addEventListener('pointerleave', () => { tip.hidden = true; });
}

/* ======================= ANILLO ======================= */
export function ring({ value = 0, max = 1, size = 120, stroke = 12, color = 'var(--accent)', track = 'var(--surface-3)', label = '', overColor = 'var(--bad)' }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? clamp(value / max, 0, 1) : 0;
  const over = max > 0 && value > max * 1.05;
  const h = size / 2;
  return raw(`<div class="ring-wrap" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${h}" cy="${h}" r="${r}" fill="none" style="stroke:${track}" stroke-width="${stroke}"/>
    <circle cx="${h}" cy="${h}" r="${r}" fill="none" style="stroke:${over ? overColor : color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - pct)).toFixed(2)}" transform="rotate(-90 ${h} ${h})"/>
  </svg><div class="ring-label">${label}</div></div>`);
}

/* ======================= MAPA DE CALOR ======================= */
/** levels: Map iso -> 0..4 ; tips: Map iso -> texto */
export function heatmap({ endDate, weeks = 16, levels, tips }) {
  const end = endDate;
  const endD = new Date(dateMs(end));
  const endIdx = (endD.getDay() + 6) % 7;
  const start = new Date(endD); start.setDate(start.getDate() - endIdx - (weeks - 1) * 7);
  let out = '<div class="heat" role="img" aria-label="Calendario de actividad">';
  const d = new Date(start);
  for (let i = 0; i < weeks * 7; i++) {
    const iso = toISO(d);
    const lv = levels.get(iso) || 0;
    const fut = iso > end;
    out += `<i class="l${lv} ${fut ? 'future' : ''}" data-date="${iso}" title="${esc(fmtDate(iso, 'wshort') + (tips?.get(iso) ? ' · ' + tips.get(iso) : ''))}"></i>`;
    d.setDate(d.getDate() + 1);
  }
  return raw(out + '</div>');
}

/* ======================= SPARKLINE ======================= */
export function sparkline(values, { w = 110, h = 32, color = 'var(--series-1)' } = {}) {
  const v = values.filter((x) => x != null && Number.isFinite(x));
  if (v.length < 2) return raw('');
  const mn = Math.min(...v), mx = Math.max(...v);
  const rng = mx - mn || 1;
  const d = v.map((y, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - ((y - mn) / rng) * (h - 6)).toFixed(1)}`).join('');
  return raw(`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}" fill="none" style="stroke:${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
}
