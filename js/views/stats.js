// Estadísticas: rendimiento por ejercicio, grupos musculares, récords e informes semanales/mensuales.
import { html, raw, fmt, today, addDays, startOfWeek, startOfMonth, diffDays, fmtDate, sortBy, avg, isISO, addMonths, download, durationStr } from '../core/utils.js';
import { icon, onAction, emptyState, seg, selectField, trendBadge, TREND, toast } from '../core/ui.js';
import { lineChart, barChart, sparkline } from '../core/charts.js';
import { getSessions, buildHistory, personalRecords, detectNewPRs, setsByMuscle, muscleSessions, trendForExercise, progressionAdvice, sessionVolume } from '../domain/training.js';
import { exerciseKey } from '../domain/exercises.js';
import { getActiveRoutine } from '../domain/store.js';
import { buildReport, reportToPDF, reportToCSV, reportToXlsx, periodBounds } from '../domain/reports.js';
import { exerciseHistory } from './workout.js';

const RANGES = [['week', 'Semana'], ['month', 'Mes'], ['quarter', 'Trimestre'], ['year', 'Año'], ['all', 'Todo']];
const rangeFrom = (r) => ({ week: addDays(today(), -6), month: addDays(today(), -29), quarter: addDays(today(), -90), year: addDays(today(), -364) }[r] || null);
const METRICS = [['e1rm', '1RM estimada'], ['weight', 'Peso máximo'], ['reps', 'Repeticiones'], ['volume', 'Volumen']];

export default {
  async render(root, ctx) {
    const tab = ctx.query.tab || 'rendimiento';
    root.innerHTML = String(html`<div class="page-head"><div><h1>Estadísticas</h1><div class="sub">Rendimiento, volumen, récords e informes</div></div></div>
      <div class="mb-2">${seg('tab', [['rendimiento', 'Rendimiento'], ['musculos', 'Grupos musculares'], ['records', 'Récords'], ['informes', 'Informes']], tab)}</div><div data-body></div>`);
    onAction(root, { 'seg:tab': (v) => ctx.navigate(`#/estadisticas?tab=${v}`) });
    const body = root.querySelector('[data-body]');
    const sessions = await getSessions();
    if (tab === 'informes') return renderReports(body, ctx);
    if (!sessions.length) { body.innerHTML = String(html`<div class="card">${emptyState('chart', 'Aún no hay entrenamientos', 'Registra entrenamientos para ver tu progreso, récords y volumen por grupo muscular.', html`<a class="btn btn-primary" href="#/entreno">${icon('dumbbell', 18)}Ir a Entrenamiento</a>`)}</div>`); return; }
    if (tab === 'musculos') return renderMuscles(body, ctx, sessions);
    if (tab === 'records') return renderRecords(body, ctx, sessions);
    return renderPerformance(body, ctx, sessions);
  },
};

/* ======================= RENDIMIENTO ======================= */
function aggregate(entries, metric, agg) {
  const val = (e) => (metric === 'e1rm' ? e.bestE1rm : metric === 'weight' ? e.topWeight : metric === 'reps' ? e.topReps : e.volume);
  if (agg === 'session') return entries.map((e) => ({ x: e.date, y: val(e) })).filter((p) => p.y != null);
  const keyOf = agg === 'week' ? startOfWeek : startOfMonth;
  const m = new Map();
  for (const e of entries) { const k = keyOf(e.date); const v = val(e); if (v == null) continue; m.set(k, metric === 'volume' ? (m.get(k) || 0) + v : Math.max(m.get(k) ?? -Infinity, v)); }
  return [...m].sort().map(([x, y]) => ({ x, y }));
}
async function renderPerformance(el, ctx, sessions) {
  const hist = buildHistory(sessions);
  const routine = await getActiveRoutine();
  const planEx = new Map((routine?.days || []).flatMap((d) => d.exercises.map((e) => [exerciseKey(e.name), e])));
  const list = sortBy([...hist].map(([key, entries]) => ({ key, entries, name: entries[entries.length - 1].name, muscle: entries[entries.length - 1].muscle, trend: trendForExercise(entries), last: entries[entries.length - 1].date })), (x) => x.last, -1);
  const key = hist.has(ctx.query.ej) ? ctx.query.ej : list[0].key;
  const sel = list.find((x) => x.key === key);
  const metric = ctx.query.m || 'e1rm';
  const range = ctx.query.rango || 'quarter';
  const agg = ctx.query.agg || 'session';
  const from = rangeFrom(range);
  const inRange = sel.entries.filter((e) => !from || e.date >= from);
  const pts = aggregate(inRange, metric, agg);
  const t = sel.trend;
  const advice = progressionAdvice(sel.name, sel.entries, planEx.get(key));
  const best = { e1rm: Math.max(...sel.entries.map((e) => e.bestE1rm || 0)), weight: Math.max(...sel.entries.map((e) => e.topWeight || 0)), vol: Math.max(...sel.entries.map((e) => e.volume || 0)) };
  const weeks = Math.max(1, (from ? diffDays(from, today()) + 1 : diffDays(sel.entries[0].date, today()) + 1) / 7);
  const freq = inRange.length / weeks;
  const counts = { up: 0, stable: 0, stagnant: 0, down: 0, dip: 0, insufficient: 0 };
  list.forEach((x) => counts[x.trend.status]++);
  // Comparación de sesiones
  const ents = sel.entries;
  const sa = ents.find((e) => e.sessionId === ctx.query.sa) || ents[Math.max(0, ents.length - 2)];
  const sb = ents.find((e) => e.sessionId === ctx.query.sb) || ents[ents.length - 1];
  const q = (o) => { const p = new URLSearchParams({ tab: 'rendimiento', ej: key, m: metric, rango: range, agg, ...o }); return `#/estadisticas?${p}`; };
  const metricFmt = (v) => (metric === 'volume' ? fmt(v) + ' kg' : metric === 'reps' ? fmt(v) + ' reps' : fmt(v, 1) + ' kg');

  el.innerHTML = String(html`
    <div class="row wrap mb-2" style="gap:6px">${Object.entries(counts).filter(([, n]) => n).map(([s, n]) => html`<span class="badge ${TREND[s].cls}">${icon(TREND[s].icon, 12)}${TREND[s].label}: ${n}</span>`)}</div>
    <div class="grid lg-3">
      <div class="card">
        <div class="card-title">${icon('dumbbell', 16)}Ejercicios</div>
        <div class="list mt-1" style="max-height:520px;overflow:auto">${list.map((x) => html`<a class="item click" href="${q({ ej: x.key, sa: '', sb: '' })}" style="color:inherit;${x.key === key ? 'background:var(--accent-soft);border-radius:10px;padding-left:8px' : ''}">
          <div class="grow"><div class="t ellipsis" style="font-size:14px">${x.name}</div><div class="s">${x.muscle} · ${x.entries.length} sesiones</div></div>
          <div class="right">${raw(String(sparkline(x.entries.slice(-10).map((e) => (x.trend.metric === 'reps' ? e.topReps : e.bestE1rm) || 0), { w: 64, h: 22 })))}<div>${trendBadge(x.trend.status)}</div></div></a>`)}</div>
      </div>
      <div class="lg-span-2 stack">
        <div class="card">
          <div class="card-head"><div><h3 style="font-size:18px">${sel.name}</h3><div class="small muted">${sel.muscle} · última vez ${fmtDate(sel.last, 'long')}</div></div>${trendBadge(t.status)}</div>
          <div class="row wrap" style="gap:8px">${seg('metric', METRICS, metric)}${seg('agg', [['session', 'Por sesión'], ['week', 'Semanal'], ['month', 'Mensual']], agg)}</div>
          <div class="mt-1">${seg('range', RANGES, range)}</div>
          <div class="chart mt-2" data-chart="ex"></div>
          <div class="grid g-4 mt-2">
            <div><div class="kpi-label">Mejor 1RM est.</div><div class="mid num">${best.e1rm ? fmt(best.e1rm, 1) : '—'} <small class="small muted">kg</small></div></div>
            <div><div class="kpi-label">Peso máximo</div><div class="mid num">${best.weight ? fmt(best.weight, 1) : '—'} <small class="small muted">kg</small></div></div>
            <div><div class="kpi-label">Volumen máx./sesión</div><div class="mid num">${fmt(best.vol)} <small class="small muted">kg</small></div></div>
            <div><div class="kpi-label">Frecuencia</div><div class="mid num">${fmt(freq, 1)} <small class="small muted">/sem</small></div></div>
          </div>
          ${t.status !== 'insufficient' ? html`<p class="small muted mt-2">Tendencia de la 1RM estimada: <b>${t.pctWeek > 0 ? '+' : ''}${fmt(t.pctWeek, 2)} %/semana</b> en las últimas ${Math.min(8, t.n)} sesiones · ${t.sincePR ? `${t.sincePR} sesiones desde tu mejor marca` : 'mejor marca en la última sesión'}.</p>` : html`<p class="small muted mt-2">Se necesitan al menos 3 sesiones para calcular la tendencia.</p>`}
          <div class="notice ${advice.kind === 'good' ? 'good' : advice.kind === 'bad' ? 'bad' : advice.kind === 'warn' ? 'warn' : ''} mt-2">${icon(advice.kind === 'good' ? 'trendUp' : advice.kind === 'bad' ? 'alert' : 'sparkles', 16)}<div class="small"><b>Sugerencia:</b> ${advice.text}</div></div>
          <div class="btn-row mt-2"><button class="btn btn-sm" data-action="hist">${icon('history', 14)}Ver todas las sesiones</button></div>
        </div>
        ${ents.length >= 2 ? html`<div class="card">
          <div class="card-title">${icon('swap', 16)}Comparar sesiones</div>
          <div class="form-grid mt-2">${selectField({ label: 'Sesión A', name: 'sa', value: sa.sessionId, options: [...ents].reverse().map((e) => [e.sessionId, fmtDate(e.date, 'long')]) })}${selectField({ label: 'Sesión B', name: 'sb', value: sb.sessionId, options: [...ents].reverse().map((e) => [e.sessionId, fmtDate(e.date, 'long')]) })}</div>
          <div class="table-wrap mt-2"><table class="table"><thead><tr><th></th><th class="r">${fmtDate(sa.date)}</th><th class="r">${fmtDate(sb.date)}</th><th class="r">Diferencia</th></tr></thead><tbody>
            ${[['Series', sa.sets.length, sb.sets.length, 0], ['Peso máximo (kg)', sa.topWeight, sb.topWeight, 1], ['Repeticiones totales', sa.totalReps, sb.totalReps, 0], ['Volumen (kg)', sa.volume, sb.volume, 0], ['1RM estimada (kg)', sa.bestE1rm, sb.bestE1rm, 1], ['RIR medio', sa.avgRir, sb.avgRir, 1]].map(([l, a, b, d]) => html`<tr><td>${l}</td><td class="r">${a != null ? fmt(a, d) : '—'}</td><td class="r">${b != null ? fmt(b, d) : '—'}</td><td class="r">${a != null && b != null ? html`<b class="${b - a > 0 ? 't-good' : b - a < 0 ? 't-bad' : ''}">${b - a > 0 ? '+' : b - a < 0 ? '−' : ''}${fmt(Math.abs(b - a), d)}</b>` : '—'}</td></tr>`)}
            <tr><td>Series (kg × reps)</td><td class="r small">${sa.sets.map((s) => `${s.weight != null ? fmt(s.weight, 1) : 'PC'}×${s.reps}`).join(', ')}</td><td class="r small">${sb.sets.map((s) => `${s.weight != null ? fmt(s.weight, 1) : 'PC'}×${s.reps}`).join(', ')}</td><td></td></tr>
          </tbody></table></div></div>` : ''}
      </div>
    </div>`);
  lineChart(el.querySelector('[data-chart="ex"]'), {
    height: 240, yFormat: (v) => fmt(v, metric === 'volume' || metric === 'reps' ? 0 : 1), unit: metric === 'reps' ? 'reps' : 'kg', empty: 'Sin sesiones en este periodo',
    series: [{ name: METRICS.find((m) => m[0] === metric)[1], color: 'var(--series-1)', dots: true, width: 2, points: pts, format: metricFmt }],
  });
  onAction(el, {
    'seg:metric': (v) => ctx.navigate(q({ m: v })),
    'seg:agg': (v) => ctx.navigate(q({ agg: v })),
    'seg:range': (v) => ctx.navigate(q({ rango: v })),
    hist: () => exerciseHistory(sel.name),
  });
  el.querySelectorAll('[name=sa],[name=sb]').forEach((s) => s.addEventListener('change', () => ctx.navigate(q({ sa: el.querySelector('[name=sa]').value, sb: el.querySelector('[name=sb]').value }))));
}

/* ======================= GRUPOS MUSCULARES ======================= */
async function renderMuscles(el, ctx, sessions) {
  const range = ctx.query.rango || '4w';
  const weeksN = { '1w': 1, '4w': 4, '12w': 12 }[range] || 4;
  const to = today();
  const from = range === '1w' ? startOfWeek(to) : addDays(to, -(weeksN * 7) + 1);
  const span = range === '1w' ? 1 : weeksN;
  const sets = setsByMuscle(sessions, from, to);
  const freq = muscleSessions(sessions, from, to);
  const rows = sortBy([...sets].map(([m, n]) => ({ m, perWeek: n / span, total: n, freq: (freq.get(m) || 0) / span })), (r) => r.perWeek, -1);
  // Volumen semanal (últimas 12 semanas)
  const weeks = [];
  for (let i = 11; i >= 0; i--) { const w0 = addDays(startOfWeek(to), -7 * i); const w1 = addDays(w0, 6); const ss = sessions.filter((s) => s.date >= w0 && s.date <= w1); weeks.push({ label: fmtDate(w0, 'dm'), vol: ss.reduce((a, s) => a + sessionVolume(s), 0), n: ss.length }); }
  el.innerHTML = String(html`
    <div class="card">
      <div class="card-head"><div class="card-title">${icon('layers', 16)}Series efectivas por semana</div>${seg('range', [['1w', 'Esta semana'], ['4w', '4 semanas'], ['12w', '12 semanas']], range)}</div>
      ${rows.length ? html`<div class="chart" data-chart="mus"></div>
      <div class="table-wrap mt-2"><table class="table"><thead><tr><th>Grupo</th><th class="r">Series/sem</th><th class="r">Frecuencia/sem</th><th>Lectura</th></tr></thead><tbody>
        ${rows.map((r) => html`<tr><td>${r.m}</td><td class="r"><b>${fmt(r.perWeek, 1)}</b></td><td class="r">${fmt(r.freq, 1)}</td><td>${r.perWeek < 10 ? html`<span class="badge warn">${icon('arrowDown', 12)}Bajo</span>` : r.perWeek <= 20 ? html`<span class="badge good">${icon('check', 12)}En rango</span>` : html`<span class="badge info">${icon('arrowUp', 12)}Alto</span>`}</td></tr>`)}
      </tbody></table></div>
      <p class="tiny faint mt-2">Se cuentan las series de trabajo completadas (sin calentamiento ni descendentes). El rango de 10–20 series semanales por grupo es una referencia general para hipertrofia; el volumen adecuado depende de tu experiencia, objetivo y recuperación.${range !== '1w' ? ` Media de ${weeksN} semanas.` : ''}</p>`
      : html`<p class="muted small">Sin series registradas en este periodo.</p>`}
    </div>
    <div class="grid md-2 mt-2">
      <div class="card"><div class="card-title">${icon('chart', 16)}Volumen total por semana</div><div class="chart mt-2" data-chart="vol"></div></div>
      <div class="card"><div class="card-title">${icon('calendar', 16)}Entrenamientos por semana</div><div class="chart mt-2" data-chart="ses"></div></div>
    </div>`);
  if (rows.length) barChart(el.querySelector('[data-chart="mus"]'), {
    labels: rows.map((r) => r.m), height: 230, rotate: rows.length > 6, band: { from: 10, to: 20, label: '10–20' }, yFormat: (v) => fmt(v, 0),
    series: [{ name: 'Series/semana', color: 'var(--series-1)', values: rows.map((r) => Math.round(r.perWeek * 10) / 10) }],
  });
  barChart(el.querySelector('[data-chart="vol"]'), { labels: weeks.map((w) => w.label), height: 190, rotate: true, yFormat: (v) => (v >= 1000 ? fmt(v / 1000, 1) + 'k' : fmt(v)), series: [{ name: 'Volumen (kg)', color: 'var(--series-1)', values: weeks.map((w) => Math.round(w.vol)) }] });
  barChart(el.querySelector('[data-chart="ses"]'), { labels: weeks.map((w) => w.label), height: 190, rotate: true, yFormat: (v) => fmt(v), series: [{ name: 'Entrenamientos', color: 'var(--series-3)', values: weeks.map((w) => w.n) }] });
  onAction(el, { 'seg:range': (v) => ctx.navigate(`#/estadisticas?tab=musculos&rango=${v}`) });
}

/* ======================= RÉCORDS ======================= */
async function renderRecords(el, ctx, sessions) {
  const recs = sortBy(personalRecords(buildHistory(sessions)), (r) => r.lastDate, -1);
  const recent = [];
  for (const s of sessions.filter((x) => diffDays(x.date, today()) <= 60)) { const before = sessions.filter((x) => x.date < s.date || (x.date === s.date && (x.startedAt || 0) < (s.startedAt || 0))); detectNewPRs(s, before).forEach((p) => recent.push({ ...p, date: s.date })); }
  el.innerHTML = String(html`
    ${recent.length ? html`<div class="card mb-2"><div class="card-title">${icon('trophy', 16)}Récords de los últimos 60 días</div>
      <div class="list mt-1">${sortBy(recent, (p) => p.date, -1).slice(0, 12).map((p) => html`<div class="item"><span class="ico" style="background:var(--warn-soft);color:var(--warn)">${icon('trophy', 18)}</span><div class="grow"><div class="t">${p.name}</div><div class="s">${p.type}: <b>${p.value}</b> (antes ${p.prev})</div></div><span class="small muted">${fmtDate(p.date)}</span></div>`)}</div></div>` : ''}
    <div class="card"><div class="row between"><div class="card-title">${icon('medal', 16)}Mejores marcas por ejercicio</div><input data-q placeholder="Filtrar…" style="max-width:200px;padding:7px 10px;font-size:14px"></div>
    <div class="table-wrap mt-2"><table class="table" data-table><thead><tr><th>Ejercicio</th><th class="r">Peso máximo</th><th class="r">1RM estimada</th><th class="r">Volumen máx.</th><th class="r">Reps máx. (sin lastre)</th></tr></thead><tbody>
      ${recs.map((r) => html`<tr data-name="${r.name.toLowerCase()} ${String(r.muscle).toLowerCase()}"><td><b>${r.name}</b><div class="tiny muted">${r.muscle}</div></td>
        <td class="r">${r.maxWeight ? html`${fmt(r.maxWeight.v, 1)} kg × ${r.maxWeight.reps}<div class="tiny faint">${fmtDate(r.maxWeight.date)}</div>` : '—'}</td>
        <td class="r">${r.maxE1rm ? html`<b>${fmt(r.maxE1rm.v, 1)} kg</b><div class="tiny faint">${fmtDate(r.maxE1rm.date)}</div>` : '—'}</td>
        <td class="r">${r.maxVolume ? html`${fmt(r.maxVolume.v)} kg<div class="tiny faint">${fmtDate(r.maxVolume.date)}</div>` : '—'}</td>
        <td class="r">${r.maxReps ? html`${r.maxReps.v}<div class="tiny faint">${fmtDate(r.maxReps.date)}</div>` : '—'}</td></tr>`)}
    </tbody></table></div>
    <p class="tiny faint mt-2">1RM estimada con la media de Epley y Brzycki, sumando las repeticiones en reserva (RIR) cuando se registran. Es orientativa y más precisa con series de hasta 10 repeticiones.</p></div>`);
  el.querySelector('[data-q]').addEventListener('input', (e) => { const v = e.target.value.trim().toLowerCase(); el.querySelectorAll('[data-table] tbody tr').forEach((tr) => tr.classList.toggle('hidden', !!v && !tr.dataset.name.includes(v))); });
}

/* ======================= INFORMES ======================= */
async function renderReports(el, ctx) {
  const type = ctx.query.tipo === 'month' ? 'month' : 'week';
  const ref = isISO(ctx.query.ref) ? ctx.query.ref : today();
  el.innerHTML = '<div class="empty"><span class="spinner"></span><p class="mt-2">Generando informe…</p></div>';
  const r = await buildReport(type, ref);
  const prevRef = type === 'week' ? addDays(r.from, -7) : addMonths(r.from, -1);
  const nextRef = type === 'week' ? addDays(r.from, 7) : addMonths(r.from, 1);
  const go = (o) => ctx.navigate(`#/estadisticas?tab=informes&tipo=${o.tipo || type}&ref=${o.ref || ref}`);
  const n = r.nutrition;
  el.innerHTML = String(html`
    <div class="row between wrap mb-2">${seg('tipo', [['week', 'Semanal'], ['month', 'Mensual']], type)}
      <div class="btn-row"><button class="btn btn-sm" data-action="pdf">${icon('download', 14)}PDF</button><button class="btn btn-sm" data-action="csv">${icon('download', 14)}CSV</button><button class="btn btn-sm" data-action="xlsx">${icon('download', 14)}Excel</button></div></div>
    <div class="row between mb-2"><button class="btn btn-icon" data-action="prev" aria-label="Periodo anterior">${icon('left', 20)}</button><div class="center"><div class="bold">${r.title}</div><div class="small muted">${fmtDate(r.from, 'long')} – ${fmtDate(r.to, 'long')}</div></div><button class="btn btn-icon" data-action="next" ${nextRef > today() ? 'disabled' : ''} aria-label="Periodo siguiente">${icon('right', 20)}</button></div>
    <div class="grid g-4">
      <div class="card tight"><div class="kpi-label">Entrenamientos</div><div class="mid num">${r.training.done}${r.training.planned ? html`<span class="faint small"> / ${r.training.planned}</span>` : ''}</div><div class="tiny muted">${r.training.adherence != null ? `${fmt(r.training.adherence)} % de adherencia` : 'sin plan'}${r.training.incomplete ? ` · ${r.training.incomplete} incompletos` : ''}</div></div>
      <div class="card tight"><div class="kpi-label">Dieta</div><div class="mid num">${r.diet ? fmt(r.diet.pct) + ' %' : '—'}</div><div class="tiny muted">${r.diet ? `${r.diet.done}/${r.diet.planned} comidas` : 'sin dieta activa'}</div></div>
      <div class="card tight"><div class="kpi-label">Calorías medias</div><div class="mid num">${n.days ? fmt(n.kcal) : '—'}</div><div class="tiny muted">${n.days ? `${n.days} días registrados${n.targetKcal ? ` · objetivo ${fmt(n.targetKcal)}` : ''}` : 'sin registros'}</div></div>
      <div class="card tight"><div class="kpi-label">Peso medio</div><div class="mid num">${r.weight ? fmt(r.weight.avg, 1) + ' kg' : '—'}</div><div class="tiny muted">${r.weight?.changeVsPrev != null ? `${r.weight.changeVsPrev > 0 ? '+' : '−'}${fmt(Math.abs(r.weight.changeVsPrev), 1)} kg vs periodo anterior` : r.weight ? `${r.weight.n} pesajes` : 'sin pesajes'}</div></div>
    </div>
    <div class="grid md-2 mt-2">
      <div class="card"><div class="card-title">${icon('trendUp', 16)}Lo que ha mejorado</div>${r.improved.length ? html`<ul class="small mt-1" style="padding-left:18px;margin:6px 0 0;line-height:1.6">${r.improved.map((x) => html`<li>${x}</li>`)}</ul>` : html`<p class="small muted mt-1">Nada destacable en este periodo.</p>`}</div>
      <div class="card"><div class="card-title">${icon('alert', 16)}A tener en cuenta</div>${r.attention.length ? html`<ul class="small mt-1" style="padding-left:18px;margin:6px 0 0;line-height:1.6">${r.attention.map((x) => html`<li>${x}</li>`)}</ul>` : html`<p class="small muted mt-1">Sin aspectos que requieran atención.</p>`}</div>
    </div>
    <div class="card mt-2"><div class="card-title">${icon('sparkles', 16)}Recomendaciones</div><ul class="small mt-1" style="padding-left:18px;margin:6px 0 0;line-height:1.6">${r.recommendations.map((x) => html`<li>${x}</li>`)}</ul></div>
    <div class="grid md-2 mt-2">
      <div class="card"><div class="card-title">${icon('dumbbell', 16)}Fuerza (1RM estimada)</div>
        ${r.strength.length ? html`<div class="table-wrap mt-1"><table class="table"><thead><tr><th>Ejercicio</th><th class="r">Mejor</th><th class="r">Cambio</th></tr></thead><tbody>${r.strength.slice(0, 12).map((s) => html`<tr><td>${s.name}</td><td class="r">${fmt(s.best, 1)} kg</td><td class="r">${s.pct == null ? html`<span class="faint">nuevo</span>` : html`<b class="${s.pct > 1 ? 't-good' : s.pct < -5 ? 't-bad' : 't-warn'}">${s.pct > 0 ? '+' : ''}${fmt(s.pct, 1)} %</b>`}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted mt-1">Sin entrenamientos en el periodo.</p>`}
        ${r.prs.length ? html`<div class="divider"></div><div class="small"><b>${icon('trophy', 13)} Récords:</b> ${r.prs.map((p) => `${p.name} (${p.type} ${p.value})`).join(' · ')}</div>` : ''}</div>
      <div class="card"><div class="card-title">${icon('apple', 16)}Nutrición media diaria</div>
        ${n.days ? html`<div class="table-wrap mt-1"><table class="table"><tbody>${[['Calorías', n.kcal, 'kcal', 0, n.targetKcal], ['Proteínas', n.protein, 'g', 0, n.targetProtein], ['Hidratos', n.carbs, 'g', 0], ['Grasas', n.fat, 'g', 0], ['Fibra', n.fiber, 'g', 1], ['Azúcares', n.sugar, 'g', 1], ['Sal', n.salt, 'g', 2]].map(([l, v, u, d, t]) => html`<tr><td>${l}</td><td class="r"><b>${fmt(v, d)}</b> ${u}</td><td class="r small muted">${t ? `objetivo ${fmt(t)} ${u}` : ''}</td></tr>`)}
          ${r.waterAvg ? html`<tr><td>Agua</td><td class="r"><b>${fmt(r.waterAvg / 1000, 2)}</b> l</td><td></td></tr>` : ''}</tbody></table></div>` : html`<p class="small muted mt-1">Sin registros de alimentación.</p>`}</div>
    </div>
    ${r.measures.length ? html`<div class="card mt-2"><div class="card-title">${icon('ruler', 16)}Medidas</div><div class="table-wrap mt-1"><table class="table"><thead><tr><th>Medida</th><th class="r">Valor</th><th class="r">Cambio</th></tr></thead><tbody>${r.measures.map((m) => html`<tr><td>${m.label}</td><td class="r">${fmt(m.value, 1)} ${m.unit}</td><td class="r">${m.change == null ? '—' : html`<span class="${m.dir && Math.abs(m.change) >= 0.5 ? (Math.sign(m.change) === m.dir ? 't-good' : 't-bad') : ''}">${m.change > 0 ? '+' : ''}${fmt(m.change, 1)}</span>`}</td></tr>`)}</tbody></table></div></div>` : ''}
    ${r.training.list.length ? html`<div class="card mt-2"><div class="card-title">${icon('list', 16)}Entrenamientos del periodo</div><div class="list mt-1">${r.training.list.map((s) => html`<div class="item"><div class="grow"><div class="t">${s.name}</div><div class="s">${fmtDate(s.date, 'long')} · ${s.sets} series · ${fmt(s.volume)} kg${s.duration ? ' · ' + durationStr(s.duration) : ''}</div></div>${s.status === 'incomplete' ? html`<span class="badge warn">Incompleto</span>` : html`<span class="badge good">${icon('check', 12)}</span>`}</div>`)}</div></div>` : ''}
  `);
  const fname = `informe-${type === 'week' ? 'semanal' : 'mensual'}-${r.from}`;
  onAction(el, {
    'seg:tipo': (v) => go({ tipo: v }),
    prev: () => go({ ref: prevRef }),
    next: () => go({ ref: nextRef }),
    pdf: () => { download(reportToPDF(r), fname + '.pdf', 'application/pdf'); toast('Informe PDF descargado'); },
    csv: () => { download(reportToCSV(r), fname + '.csv', 'text/csv;charset=utf-8'); toast('CSV descargado'); },
    xlsx: () => { download(reportToXlsx(r), fname + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); toast('Excel descargado'); },
  });
}
