// Evolución física: peso, composición, perímetros, bienestar, gráficas, comparativas y fotos privadas.
import { html, raw, esc, fmt, num, uid, today, addDays, addMonths, diffDays, fmtDate, isISO, sortBy, avg, pctChange, pickFile, MONTHS } from '../core/utils.js';
import { icon, onAction, modal, actionSheet, confirmDialog, toast, emptyState, field, selectField, seg, progressBar, delta } from '../core/ui.js';
import { db } from '../core/db.js';
import { lineChart } from '../core/charts.js';
import { getProfile } from '../domain/store.js';
import { MEASURE_FIELDS, MEASURE_GROUPS, measureField, PHOTO_POSES, GOALS } from '../domain/constants.js';
import { weightTrend, interpretWeightRate, etaWeeks, movingAverage, desiredDirection, MEASURE_NOISE } from '../domain/calc.js';
import { lock, photoURL, packPhoto } from '../core/crypto.js';

let urls = [];
const track = (u) => { if (u) urls.push(u); return u; };

export default {
  destroy() { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; },
  async render(root, ctx) {
    const tab = ctx.query.tab || 'resumen';
    const [profile, msAll] = await Promise.all([getProfile(), db.getAll('measurements')]);
    const ms = sortBy(msAll, (m) => m.date);
    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Evolución física</h1><div class="sub">${ms.length} registros${ms.length ? ` · desde ${fmtDate(ms[0].date, 'long')}` : ''}</div></div>
        <div class="actions"><button class="btn btn-primary" data-action="new">${icon('plus', 18)}Nuevo registro</button></div></div>
      <div class="mb-2">${seg('tab', [['resumen', 'Resumen'], ['graficas', 'Gráficas'], ['comparar', 'Comparar'], ['registros', 'Registros'], ['fotos', 'Fotos']], tab)}</div>
      <div data-body></div>`);
    const body = root.querySelector('[data-body]');
    onAction(root, {
      'seg:tab': (v) => ctx.navigate(`#/evolucion?tab=${v}`),
      new: async () => { if (await entryDialog(null, ms)) ctx.rerender(); },
    });
    if (tab === 'graficas') await renderCharts(body, ctx, ms, profile);
    else if (tab === 'comparar') await renderCompare(body, ctx, ms, profile);
    else if (tab === 'registros') await renderRecords(body, ctx, ms);
    else if (tab === 'fotos') await renderPhotos(body, ctx);
    else await renderSummary(body, ctx, ms, profile);
    if (ctx.query.nuevo) { history.replaceState(null, '', `#/evolucion${tab !== 'resumen' ? '?tab=' + tab : ''}`); if (await entryDialog(null, ms)) ctx.rerender(); }
  },
};

/* ---------- Utilidades de series ---------- */
const seriesOf = (ms, key) => ms.filter((m) => m[key] != null).map((m) => ({ date: m.date, y: m[key] }));
function judge(key, d, goal) {
  if (d == null) return null;
  const noise = MEASURE_NOISE[key] ?? 0.5;
  if (Math.abs(d) <= noise) return { cls: 'warn', icon: 'trendFlat', label: 'Estable', note: 'dentro del margen de error' };
  const dir = desiredDirection(key, goal);
  if (dir === 0) return { cls: 'info', icon: d > 0 ? 'trendUp' : 'trendDown', label: d > 0 ? 'Sube' : 'Baja', note: '' };
  return d * dir > 0 ? { cls: 'good', icon: d > 0 ? 'trendUp' : 'trendDown', label: 'Avance', note: '' } : { cls: 'bad', icon: d > 0 ? 'trendUp' : 'trendDown', label: 'Retroceso', note: '' };
}
const judgeBadge = (j) => (j ? html`<span class="badge ${j.cls}" title="${j.note}">${icon(j.icon, 12)}${j.label}</span>` : html`<span class="faint">—</span>`);

/* ======================= RESUMEN ======================= */
async function renderSummary(el, ctx, ms, profile) {
  if (!ms.length) { el.innerHTML = String(html`<div class="card">${emptyState('scale', 'Sin registros todavía', 'Registra tu peso y medidas para ver tendencias, comparativas y una estimación de cuándo alcanzarás tu objetivo.', html`<button class="btn btn-primary" data-action="new">${icon('plus', 18)}Primer registro</button>`)}</div>`); return; }
  const goal = profile?.goal || 'maintain';
  const ws = seriesOf(ms, 'weight');
  const last = ws[ws.length - 1], prev = ws[ws.length - 2], first = ws[0];
  const ma = movingAverage(ws, 7);
  const maNow = ma[ma.length - 1]?.y;
  const trend = weightTrend(ms, 28);
  const interp = trend && !trend.insufficient ? interpretWeightRate(goal, trend.pctWeek) : null;
  const target = profile?.targetWeight;
  const eta = trend && !trend.insufficient && target ? etaWeeks(maNow, target, trend.kgWeek) : null;
  const startW = profile?.startWeight ?? first?.y;
  const goalPct = target && startW && maNow != null && startW !== target ? Math.max(0, Math.min(100, ((startW - maNow) / (startW - target)) * 100)) : null;
  // Tendencia mensual (media de cada mes)
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const m0 = addMonths(today().slice(0, 8) + '01', -i);
    const m1 = addDays(addMonths(m0, 1), -1);
    const v = avg(ws.filter((p) => p.date >= m0 && p.date <= m1).map((p) => p.y));
    months.push({ label: MONTHS[Number(m0.slice(5, 7)) - 1].slice(0, 3), v });
  }
  while (months.length > 1 && months[0].v == null) months.shift(); // sin meses vacíos al principio
  const fields = MEASURE_FIELDS.filter((f) => f.key !== 'weight' && ms.some((m) => m[f.key] != null));
  const lastOf = (k) => { const s = seriesOf(ms, k); return { last: s[s.length - 1], prev: s[s.length - 2], first: s[0], n: s.length }; };

  el.innerHTML = String(html`
    <div class="grid lg-3">
      <div class="card lg-span-2">
        <div class="card-head"><div class="card-title">${icon('scale', 16)}Peso corporal</div><span class="small muted">${last ? 'Último: ' + fmtDate(last.date, 'long') : ''}</span></div>
        <div class="row wrap" style="gap:22px">
          <div><div class="kpi-label">Último registro</div><div class="big num">${last ? fmt(last.y, 1) : '—'}<small>kg</small></div></div>
          <div><div class="kpi-label">Media 7 días</div><div class="big num">${maNow != null ? fmt(maNow, 1) : '—'}<small>kg</small></div></div>
          <div><div class="kpi-label">vs anterior</div><div class="mid">${delta(prev ? last.y - prev.y : null, { unit: 'kg', goodDir: desiredDirection('weight', goal), flat: 0.1 })}</div></div>
          <div><div class="kpi-label">vs inicio (${first ? fmtDate(first.date) : '—'})</div><div class="mid">${delta(first && last !== first ? last.y - first.y : null, { unit: 'kg', goodDir: desiredDirection('weight', goal), flat: 0.2 })}</div><div class="tiny muted">${first && last !== first ? `${fmt(pctChange(first.y, last.y), 1)} %` : ''}</div></div>
        </div>
        <div class="chart mt-2" data-chart="w"></div>
        <p class="tiny faint mt-1">El peso puede variar ±1 kg de un día a otro por agua, glucógeno, sal o digestión. Por eso se interpreta la media de 7 días y la tendencia, no un registro aislado.</p>
      </div>
      <div class="card">
        <div class="card-title">${icon('target', 16)}Objetivo: ${GOALS[goal] || 'Mantener'}</div>
        ${trend && !trend.insufficient ? html`<div class="mt-2"><div class="kpi-label">Tendencia (últimas 4 semanas)</div><div class="mid num">${trend.kgWeek > 0 ? '+' : trend.kgWeek < 0 ? '−' : ''}${fmt(Math.abs(trend.kgWeek), 2)} kg/sem <span class="small muted">(${fmt(trend.pctWeek, 2)} %)</span></div></div>
          ${interp ? html`<div class="notice ${interp.status === 'good' ? 'good' : interp.status === 'warn' ? 'warn' : ''} mt-2">${icon(interp.status === 'good' ? 'check' : interp.status === 'warn' ? 'alert' : 'info', 16)}<div class="small">${interp.text}</div></div>` : ''}`
          : html`<p class="small muted mt-2">Necesitas al menos 4 pesajes repartidos en 10 días o más para calcular una tendencia fiable${trend?.n ? ` (tienes ${trend.n})` : ''}.</p>`}
        ${target ? html`<div class="divider"></div><div class="row between"><span class="small">Peso objetivo</span><b class="num">${fmt(target, 1)} kg</b></div>
          ${goalPct != null ? html`<div class="mt-1">${progressBar(goalPct, 100, { allowOver: false })}</div><div class="small muted mt-1">${fmt(goalPct)} % del camino · faltan ${fmt(Math.abs(target - maNow), 1)} kg</div>` : ''}
          <div class="small mt-1">${eta === 0 ? html`<span class="t-good">${icon('check', 14)} Objetivo alcanzado</span>` : eta ? html`Al ritmo actual: <b>≈ ${fmt(Math.ceil(eta))} semanas</b> (${fmtDate(addDays(today(), Math.round(eta * 7)), 'month')})` : html`<span class="muted">Sin estimación: la tendencia actual no va hacia el objetivo o es demasiado plana.</span>`}</div>
          <p class="tiny faint mt-1">Estimación lineal orientativa; el ritmo real suele variar.</p>`
          : html`<p class="small muted mt-2">Define un peso objetivo en <a href="#/ajustes">tu perfil</a> para ver el progreso y la fecha estimada.</p>`}
      </div>
    </div>
    <div class="grid md-2 mt-2">
      <div class="card"><div class="card-title">${icon('calendar', 16)}Tendencia mensual del peso</div><div class="chart mt-2" data-chart="months"></div>
        <div class="small muted mt-1">${(() => { const v = months.filter((m) => m.v != null); return v.length >= 2 ? `Último mes vs anterior: ${v[v.length - 1].v - v[v.length - 2].v >= 0 ? '+' : '−'}${fmt(Math.abs(v[v.length - 1].v - v[v.length - 2].v), 1)} kg (media mensual)` : 'Se necesitan registros de al menos dos meses.'; })()}</div></div>
      <div class="card"><div class="card-title">${icon('layers', 16)}Composición corporal</div>
        ${(() => { const bf = lastOf('bodyFat'), mm = lastOf('muscleMass'), fm = lastOf('fatMass'); if (!bf.n && !mm.n && !fm.n) return html`<p class="small muted mt-2">Añade % de grasa o masa muscular (báscula de bioimpedancia, plicometría…) para analizar tu composición.</p>`;
          return html`<div class="list mt-1">${[['bodyFat', bf], ['muscleMass', mm], ['fatMass', fm]].filter(([, s]) => s.n).map(([k, s]) => { const f = measureField(k); const d = s.first && s.last !== s.first ? s.last.y - s.first.y : null; return html`<div class="item"><div class="grow"><div class="t">${f.label}</div><div class="s">${fmt(s.last.y, 1)} ${f.unit} · desde el inicio ${d == null ? '—' : (d > 0 ? '+' : '−') + fmt(Math.abs(d), 1) + ' ' + f.unit}</div></div>${judgeBadge(judge(k, d, goal))}</div>`; })}</div>
          <p class="tiny faint mt-1">La bioimpedancia puede variar ±1–2 % según hidratación y hora. Compara siempre en condiciones similares.</p>`; })()}
      </div>
    </div>
    ${fields.length ? html`<div class="section-title">Medidas</div>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Medida</th><th class="r">Actual</th><th class="r">vs anterior</th><th class="r">vs inicio</th><th class="r">%</th><th>Lectura</th></tr></thead>
      <tbody>${fields.map((f) => { const s = lastOf(f.key); const dPrev = s.prev ? s.last.y - s.prev.y : null; const dFirst = s.first && s.n > 1 ? s.last.y - s.first.y : null; const dir = desiredDirection(f.key, goal); return html`<tr>
        <td><a href="#/evolucion?tab=graficas&param=${f.key}">${f.label}</a><div class="tiny faint">${fmtDate(s.last.date)}</div></td>
        <td class="r"><b>${fmt(s.last.y, f.dec)}</b> ${f.unit}</td>
        <td class="r">${delta(dPrev, { dec: f.dec, goodDir: dir, flat: (MEASURE_NOISE[f.key] ?? 0.5) / 2 })}</td>
        <td class="r">${delta(dFirst, { dec: f.dec, goodDir: dir, flat: MEASURE_NOISE[f.key] ?? 0.5 })}</td>
        <td class="r num">${dFirst != null && s.first.y ? fmt(pctChange(s.first.y, s.last.y), 1) + ' %' : '—'}</td>
        <td>${judgeBadge(judge(f.key, dFirst, goal))}</td></tr>`; })}</tbody></table></div>
      <p class="tiny faint mt-2">«Avance» o «Retroceso» se valora según tu objetivo (${GOALS[goal] || 'mantener'}). Los cambios menores que el margen de error habitual de cada medida se marcan como «Estable».</p></div>` : ''}
  `);
  const from = ws.length && diffDays(ws[0].date, today()) > 120 ? addDays(today(), -120) : ws[0]?.date;
  lineChart(el.querySelector('[data-chart="w"]'), {
    height: 210, unit: 'kg', yFormat: (v) => fmt(v, 1), xMin: from,
    refLines: target ? [{ y: target, label: `Objetivo ${fmt(target, 1)}`, color: 'var(--good)' }] : [],
    series: [
      { name: 'Registro diario', color: 'var(--series-muted)', dotsOnly: true, points: ws.filter((p) => p.date >= from).map((p) => ({ x: p.date, y: p.y })) },
      { name: 'Media 7 días', color: 'var(--series-1)', width: 2.5, points: ma.filter((p) => p.date >= from).map((p) => ({ x: p.date, y: p.y })) },
    ],
  });
  lineChart(el.querySelector('[data-chart="months"]'), {
    height: 170, unit: 'kg', yFormat: (v) => fmt(v, 1), empty: 'Sin datos mensuales', xType: 'number', xMin: 0, xMax: months.length - 1,
    xFormat: (i) => months[Math.round(i)]?.label || '',
    series: [{ name: 'Media mensual', color: 'var(--series-1)', dots: true, width: 2, points: months.map((m, i) => ({ x: i, y: m.v == null ? null : Math.round(m.v * 10) / 10 })) }],
  });
  onAction(el, { new: async () => { if (await entryDialog(null, ms)) ctx.rerender(); } });
}

/* ======================= GRÁFICAS ======================= */
async function renderCharts(el, ctx, ms, profile) {
  const avail = MEASURE_FIELDS.filter((f) => ms.some((m) => m[f.key] != null));
  if (!avail.length) { el.innerHTML = String(html`<div class="card">${emptyState('chart', 'Sin datos', 'Añade registros para ver gráficas.')}</div>`); return; }
  const key = avail.some((f) => f.key === ctx.query.param) ? ctx.query.param : avail[0].key;
  const range = ctx.query.rango || '3m';
  const f = measureField(key);
  const from = { '1m': addDays(today(), -30), '3m': addDays(today(), -91), '6m': addDays(today(), -182), '1a': addDays(today(), -365) }[range] || null;
  const pts = seriesOf(ms, key).filter((p) => !from || p.date >= from);
  const ma = movingAverage(seriesOf(ms, key), 7).filter((p) => !from || p.date >= from);
  const showMA = key === 'weight' || pts.length > 8;
  const vals = pts.map((p) => p.y);
  const d = pts.length > 1 ? pts[pts.length - 1].y - pts[0].y : null;
  const goal = profile?.goal || 'maintain';
  const pair = { bicepL: 'bicepR', forearmL: 'forearmR', thighL: 'thighR', calfL: 'calfR' };
  const pairKey = pair[key] || Object.keys(pair).find((k) => pair[k] === key);
  el.innerHTML = String(html`
    <div class="chips scroll mb-2">${avail.map((x) => html`<a class="chip ${x.key === key ? 'active' : ''}" href="#/evolucion?tab=graficas&param=${x.key}&rango=${range}">${x.label}</a>`)}</div>
    <div class="card">
      <div class="card-head"><div><h3 style="font-size:17px">${f.label}</h3><div class="small muted">${pts.length} registros en el periodo</div></div>${seg('range', [['1m', '1 mes'], ['3m', '3 meses'], ['6m', '6 meses'], ['1a', '1 año'], ['todo', 'Todo']], range)}</div>
      <div class="chart" data-chart="p"></div>
      <div class="grid g-4 mt-2">
        <div><div class="kpi-label">Actual</div><div class="mid num">${pts.length ? fmt(pts[pts.length - 1].y, f.dec) : '—'} <small class="small muted">${f.unit}</small></div></div>
        <div><div class="kpi-label">Cambio en el periodo</div><div class="mid">${delta(d, { dec: f.dec, unit: f.unit, goodDir: desiredDirection(key, goal), flat: MEASURE_NOISE[key] ?? 0.5 })}</div></div>
        <div><div class="kpi-label">Mínimo</div><div class="mid num">${vals.length ? fmt(Math.min(...vals), f.dec) : '—'}</div></div>
        <div><div class="kpi-label">Máximo</div><div class="mid num">${vals.length ? fmt(Math.max(...vals), f.dec) : '—'}</div></div>
      </div>
      <div class="mt-2">${judgeBadge(judge(key, d, goal))} <span class="small muted">Margen de error habitual: ±${fmt(MEASURE_NOISE[key] ?? 0.5, 1)} ${f.unit}</span></div>
    </div>`);
  const series = [{ name: showMA ? 'Registros' : f.label, color: showMA ? 'var(--series-muted)' : 'var(--series-1)', dotsOnly: showMA, dots: true, points: pts.map((p) => ({ x: p.date, y: p.y })) }];
  if (showMA) series.push({ name: 'Media 7 días', color: 'var(--series-1)', width: 2.5, points: ma.map((p) => ({ x: p.date, y: p.y })) });
  if (pairKey) { const other = measureField(pairKey); series.push({ name: other.label, color: 'var(--series-2)', dots: true, dashed: true, points: seriesOf(ms, pairKey).filter((p) => !from || p.date >= from).map((p) => ({ x: p.date, y: p.y })) }); }
  lineChart(el.querySelector('[data-chart="p"]'), {
    height: 260, unit: f.unit, yFormat: (v) => fmt(v, f.dec),
    refLines: key === 'weight' && profile?.targetWeight ? [{ y: profile.targetWeight, label: 'Objetivo', color: 'var(--good)' }] : [],
    series,
  });
  onAction(el, { 'seg:range': (v) => ctx.navigate(`#/evolucion?tab=graficas&param=${key}&rango=${v}`) });
}

/* ======================= COMPARAR ======================= */
async function renderCompare(el, ctx, ms, profile) {
  if (ms.length < 2) { el.innerHTML = String(html`<div class="card">${emptyState('swap', 'Necesitas al menos dos registros', 'Cuando tengas varios registros podrás comparar dos fechas cualesquiera.')}</div>`); return; }
  const dates = ms.map((m) => m.date);
  const a = dates.includes(ctx.query.a) ? ctx.query.a : dates[0];
  const b = dates.includes(ctx.query.b) ? ctx.query.b : dates[dates.length - 1];
  const A = ms.find((m) => m.date === a), B = ms.find((m) => m.date === b);
  const goal = profile?.goal || 'maintain';
  const opts = [...dates].reverse().map((d) => [d, fmtDate(d, 'long')]);
  const fields = MEASURE_FIELDS.filter((f) => A[f.key] != null || B[f.key] != null);
  el.innerHTML = String(html`<div class="card">
    <div class="form-grid">${selectField({ label: 'Fecha inicial', name: 'a', value: a, options: opts })}${selectField({ label: 'Fecha final', name: 'b', value: b, options: opts })}</div>
    <p class="small muted mt-2">${Math.abs(diffDays(a, b))} días entre ambos registros.</p>
    <div class="table-wrap mt-2"><table class="table"><thead><tr><th>Medida</th><th class="r">${fmtDate(a)}</th><th class="r">${fmtDate(b)}</th><th class="r">Diferencia</th><th class="r">%</th><th>Lectura</th></tr></thead>
    <tbody>${fields.map((f) => { const va = A[f.key], vb = B[f.key]; const d = va != null && vb != null ? vb - va : null; return html`<tr><td>${f.label}</td><td class="r">${va != null ? fmt(va, f.dec) : '—'}</td><td class="r">${vb != null ? fmt(vb, f.dec) : '—'}</td>
      <td class="r">${delta(d, { dec: f.dec, unit: f.unit, goodDir: desiredDirection(f.key, goal), flat: MEASURE_NOISE[f.key] ?? 0.5 })}</td><td class="r num">${d != null && va ? fmt(pctChange(va, vb), 1) + ' %' : '—'}</td><td>${judgeBadge(judge(f.key, d, goal))}</td></tr>`; })}</tbody></table></div>
    <p class="tiny faint mt-2">Para comparar fotos de esas fechas, ve a la pestaña Fotos.</p></div>`);
  el.querySelectorAll('select').forEach((s) => s.addEventListener('change', () => ctx.navigate(`#/evolucion?tab=comparar&a=${el.querySelector('[name=a]').value}&b=${el.querySelector('[name=b]').value}`)));
}

/* ======================= REGISTROS ======================= */
async function renderRecords(el, ctx, ms) {
  const list = [...ms].reverse();
  el.innerHTML = String(list.length ? html`<div class="card"><div class="list">${list.map((m) => { const n = MEASURE_FIELDS.filter((f) => m[f.key] != null).length; return html`<div class="item click" data-action="edit" data-id="${m.id}">
      <span class="ico accent">${icon(n > 2 ? 'ruler' : 'scale', 18)}</span><div class="grow"><div class="t">${fmtDate(m.date, 'long')}</div>
      <div class="s">${m.weight != null ? `${fmt(m.weight, 1)} kg · ` : ''}${n} ${n === 1 ? 'dato' : 'datos'}${m.notes ? ' · ' + m.notes : ''}</div></div>${icon('right', 18)}</div>`; })}</div></div>`
    : html`<div class="card">${emptyState('list', 'Sin registros', 'Pulsa «Nuevo registro» para empezar.')}</div>`);
  onAction(el, { edit: async (x) => { if (await entryDialog(ms.find((m) => m.id === x.dataset.id), ms)) ctx.rerender(); } });
}

const RANGES = { weight: [25, 350], bodyFat: [2, 70], muscleMass: [5, 120], fatMass: [1, 200], restingHR: [25, 150], sleep: [0, 24], energy: [1, 5], recovery: [1, 5] };
/** Formulario de registro (nuevo o edición). Si ya existe un registro en esa fecha, se completa. */
export async function entryDialog(entry, ms = null) {
  ms = ms || (await db.getAll('measurements'));
  const e = entry ? { ...entry } : { id: uid('m'), date: today() };
  const r = await modal({
    title: entry ? 'Editar registro' : 'Nuevo registro', size: 'wide',
    body: String(html`<form class="stack">
      <div class="form-grid">${field({ label: 'Fecha', name: 'date', type: 'date', value: e.date })}${field({ label: 'Peso corporal', name: 'weight', numeric: true, suffix: 'kg', value: e.weight ?? '', autofocus: true })}</div>
      ${MEASURE_GROUPS.map((g) => html`<details ${g.id === 'comp' || MEASURE_FIELDS.some((f) => f.group === g.id && e[f.key] != null) ? 'open' : ''}><summary class="bold" style="cursor:pointer;padding:6px 0">${g.label}</summary>
        <div class="form-grid cols-4 mt-1">${MEASURE_FIELDS.filter((f) => f.group === g.id && f.key !== 'weight').map((f) => f.scale
          ? selectField({ label: f.label, name: f.key, value: e[f.key] ?? '', options: [['', '—'], ['1', '1 · Muy baja'], ['2', '2 · Baja'], ['3', '3 · Normal'], ['4', '4 · Buena'], ['5', '5 · Excelente']] })
          : field({ label: f.label, name: f.key, numeric: true, suffix: f.unit, value: e[f.key] ?? '', hint: f.hint || '' }))}</div></details>`)}
      ${field({ label: 'Notas', name: 'notes', value: e.notes || '', placeholder: 'Condiciones: en ayunas, tras entrenar, báscula usada…' })}
      <p class="tiny faint">Para comparar bien, mídete en condiciones similares (por la mañana, en ayunas, tras ir al baño). Deja vacío lo que no midas.</p></form>`),
    actions: [entry && { label: 'Eliminar', kind: 'btn-danger', value: 'del' }, { label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => {
      const out = { ...e, date: form.date.value, notes: form.notes.value.trim() };
      if (!isISO(out.date)) { toast('Fecha no válida', 'warn'); return false; }
      if (out.date > today()) { toast('La fecha no puede ser futura', 'warn'); return false; }
      for (const f of MEASURE_FIELDS) {
        const v = num(form[f.key].value);
        const [lo, hi] = RANGES[f.key] || [5, 250];
        if (v != null && (v < lo || v > hi)) { toast(`${f.label}: valor fuera de rango (${lo}–${hi} ${f.unit})`, 'warn', 3500); return false; }
        out[f.key] = v;
      }
      if (out.fatMass == null && out.weight != null && out.bodyFat != null) out.fatMass = Math.round(out.weight * out.bodyFat) / 100;
      if (!MEASURE_FIELDS.some((f) => out[f.key] != null)) { toast('Introduce al menos un dato', 'warn'); return false; }
      return out;
    } }].filter(Boolean),
  });
  if (r === 'del') { if (await confirmDialog('¿Eliminar este registro?', { danger: true, ok: 'Eliminar' })) { await db.del('measurements', e.id); toast('Registro eliminado'); return true; } return false; }
  if (!r) return false;
  const same = ms.find((m) => m.date === r.date && m.id !== r.id);
  if (same) {
    const merged = { ...same };
    for (const f of MEASURE_FIELDS) if (r[f.key] != null) merged[f.key] = r[f.key];
    merged.notes = [same.notes, r.notes].filter(Boolean).join(' · ');
    await db.put('measurements', merged);
    if (entry) await db.del('measurements', r.id);
    toast('Añadido al registro existente de esa fecha');
  } else { await db.put('measurements', { ...r, updatedAt: Date.now() }); toast('Registro guardado'); }
  return true;
}

/* ======================= FOTOS ======================= */
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const max = 1600;
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.85));
  } catch { return file; }
}
async function renderPhotos(el, ctx) {
  const photos = sortBy(await db.getAll('photos'), (p) => p.date + p.pose, -1);
  const locked = await lock.isEnabled();
  const byDate = new Map();
  photos.forEach((p) => byDate.set(p.date, [...(byDate.get(p.date) || []), p]));
  const poses = Object.keys(PHOTO_POSES).filter((k) => photos.some((p) => p.pose === k));
  const cmpPose = poses.includes(ctx.query.pose) ? ctx.query.pose : poses[0];
  const posePhotos = sortBy(photos.filter((p) => p.pose === cmpPose), (p) => p.date);
  const pa = posePhotos.find((p) => p.id === ctx.query.pa) || posePhotos[0];
  const pb = posePhotos.find((p) => p.id === ctx.query.pb) || posePhotos[posePhotos.length - 1];
  el.innerHTML = String(html`
    <div class="notice ${locked ? 'good' : 'neutral'} mb-2">${icon(locked ? 'lock' : 'shield', 18)}<div class="small">${locked ? 'Tus fotos se guardan cifradas en este dispositivo con tu PIN.' : raw(`Las fotos se guardan solo en este dispositivo, nunca se suben a internet. Para cifrarlas, activa el <a href="#/ajustes">bloqueo con PIN</a>.`)}</div></div>
    <div class="card"><div class="row between wrap"><div><b>Añadir fotos</b><div class="small muted">Frente, perfil y espalda, con la misma luz y postura</div></div>
      <div class="btn-row"><button class="btn" data-action="add" data-cam="1">${icon('camera', 18)}Cámara</button><button class="btn btn-primary" data-action="add">${icon('image', 18)}Galería</button></div></div></div>
    ${!photos.length ? html`<div class="card mt-2">${emptyState('camera', 'Sin fotos de progreso', 'Las fotos muestran cambios que la báscula no ve. Hazte fotos cada 2–4 semanas en las mismas condiciones.')}</div>` : html`
    ${pa && pb && pa !== pb ? html`<div class="section-title">Comparar</div>
    <div class="card">
      <div class="form-grid cols-3">${selectField({ label: 'Pose', name: 'pose', value: cmpPose, options: poses.map((k) => [k, PHOTO_POSES[k]]) })}${selectField({ label: 'Antes', name: 'pa', value: pa.id, options: posePhotos.map((p) => [p.id, fmtDate(p.date, 'long')]) })}${selectField({ label: 'Después', name: 'pb', value: pb.id, options: posePhotos.map((p) => [p.id, fmtDate(p.date, 'long')]) })}</div>
      <div class="compare mt-2" data-compare><img data-img="${pa.id}" alt="Antes"><img class="after" data-img="${pb.id}" alt="Después"><div class="divider" style="left:50%"></div><span class="lb" style="left:8px">${fmtDate(pa.date)}</span><span class="lb" style="right:8px">${fmtDate(pb.date)}</span></div>
      <input type="range" min="0" max="100" value="50" data-slider class="mt-2" style="width:100%" aria-label="Deslizar comparación">
      <p class="small muted center">${Math.abs(diffDays(pa.date, pb.date))} días de diferencia · desliza para comparar</p>
    </div>` : ''}
    <div class="section-title">Galería</div>
    ${[...byDate].map(([d, ps]) => html`<div class="mb-2"><div class="small bold mb-2">${fmtDate(d, 'long')}</div><div class="photo-grid">${ps.map((p) => html`<div class="photo" data-action="view" data-id="${p.id}"><img data-img="${p.id}" alt="${PHOTO_POSES[p.pose] || ''} ${fmtDate(p.date)}" loading="lazy"><span class="cap">${PHOTO_POSES[p.pose] || 'Foto'}</span></div>`)}</div></div>`)}`}
  `);
  // Carga de imágenes (descifrado bajo demanda)
  const cache = new Map();
  for (const img of el.querySelectorAll('[data-img]')) {
    const p = photos.find((x) => x.id === img.dataset.img);
    if (!p) continue;
    if (!cache.has(p.id)) cache.set(p.id, track(await photoURL(p)));
    const u = cache.get(p.id);
    if (u) img.src = u; else img.alt = 'No se puede mostrar (cifrada)';
  }
  const slider = el.querySelector('[data-slider]');
  slider?.addEventListener('input', () => { const v = slider.value; el.querySelector('[data-compare] .after').style.clipPath = `inset(0 0 0 ${v}%)`; el.querySelector('[data-compare] .divider').style.left = v + '%'; });
  el.querySelectorAll('[name=pose],[name=pa],[name=pb]').forEach((s) => s.addEventListener('change', () => {
    const q = s.name === 'pose' ? `pose=${s.value}` : `pose=${cmpPose}&pa=${el.querySelector('[name=pa]').value}&pb=${el.querySelector('[name=pb]').value}`;
    ctx.navigate(`#/evolucion?tab=fotos&${q}`);
  }));
  onAction(el, {
    add: async (b) => {
      const files = await pickFile('image/*', { capture: !!b.dataset.cam, multiple: !b.dataset.cam });
      if (!files?.length) return;
      const r = await modal({
        title: `Guardar ${files.length} ${files.length === 1 ? 'foto' : 'fotos'}`,
        body: String(html`<form class="stack">${field({ label: 'Fecha', name: 'date', type: 'date', value: today() })}
          ${[...files].map((f, i) => selectField({ label: files.length > 1 ? `Foto ${i + 1}: ${f.name}` : 'Pose', name: 'pose' + i, value: Object.keys(PHOTO_POSES)[i % 3], options: Object.entries(PHOTO_POSES) }))}
          ${field({ label: 'Nota (opcional)', name: 'notes' })}</form>`),
        actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => ({ date: form.date.value, notes: form.notes.value.trim(), poses: [...files].map((_, i) => form['pose' + i].value) }) }],
      });
      if (!r) return;
      for (let i = 0; i < files.length; i++) {
        const blob = await shrink(files[i]);
        await db.put('photos', { id: uid('ph'), date: isISO(r.date) ? r.date : today(), pose: r.poses[i], notes: r.notes, createdAt: Date.now(), ...(await packPhoto(blob)) });
      }
      toast(files.length === 1 ? 'Foto guardada' : 'Fotos guardadas');
      ctx.rerender();
    },
    view: async (x) => {
      const p = photos.find((y) => y.id === x.dataset.id);
      const u = cache.get(p.id);
      const v = await modal({
        title: `${PHOTO_POSES[p.pose] || 'Foto'} · ${fmtDate(p.date, 'long')}`, size: 'wide',
        body: String(html`${u ? html`<img src="${u}" alt="Foto de progreso" style="border-radius:14px;max-height:70vh;margin:0 auto">` : html`<p class="muted">No se puede mostrar la foto.</p>`}${p.notes ? html`<p class="small muted mt-2">${p.notes}</p>` : ''}`),
        actions: [{ label: 'Eliminar', kind: 'btn-danger', value: 'del' }, { label: 'Cerrar', kind: 'btn-primary' }],
      });
      if (v === 'del' && (await confirmDialog('¿Eliminar esta foto definitivamente?', { danger: true, ok: 'Eliminar' }))) { await db.del('photos', p.id); toast('Foto eliminada'); ctx.rerender(); }
    },
  });
}
