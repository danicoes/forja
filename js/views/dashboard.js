// Inicio: panel con el resumen del día y la semana.
import { html, raw, fmt, fmtDate, today, addDays, startOfWeek, diffDays, avg, sortBy, weekdayIdx, WEEKDAYS, durationStr } from '../core/utils.js';
import { icon, onAction, progressBar, toast, trendBadge, emptyState } from '../core/ui.js';
import { ring, lineChart, heatmap } from '../core/charts.js';
import { db, kv } from '../core/db.js';
import { getProfile, getActiveRoutine, getActiveDiet, getSettings } from '../domain/store.js';
import { getSessions, scheduledDay, sessionVolume, detectNewPRs, plannedDates, trainingWeekdays } from '../domain/training.js';
import { diaryFor, targetsFor, dayLog, addWater, totalsOf, dayPlanFor, mealTotals, logPlannedMeal } from '../domain/nutrition.js';
import { foodsMap } from '../domain/foods.js';
import { movingAverage } from '../domain/calc.js';
import { gatherContext, computeMetrics, buildInsights } from '../domain/insights.js';
import { GOALS } from '../domain/constants.js';

export default {
  async render(root, ctx) {
    const t = today();
    const [profile, routine, diet, sessions, measurements, settings, foods] = await Promise.all([getProfile(), getActiveRoutine(), getActiveDiet(), getSessions(), db.getAll('measurements'), getSettings(), foodsMap()]);
    const [entries, targets, log] = await Promise.all([diaryFor(t), targetsFor(t, { profile, routine, diet, foods }), dayLog(t)]);
    const active = await kv.get('activeSession', null);
    const tot = totalsOf(entries);
    const todayDay = scheduledDay(routine, profile, t, sessions);
    const doneToday = sessions.filter((s) => s.date === t);
    // Peso
    const ws = sortBy(measurements.filter((m) => m.weight != null), (m) => m.date);
    const ma = movingAverage(ws.map((m) => ({ date: m.date, y: m.weight })), 7);
    const curW = ma.length ? ma[ma.length - 1].y : profile?.weight;
    const w30 = ma.filter((p) => diffDays(p.date, t) >= 28);
    const change30 = w30.length && curW != null ? curW - w30[w30.length - 1].y : null;
    // Semana
    const wkFrom = startOfWeek(t);
    const wkSessions = sessions.filter((s) => s.date >= wkFrom && s.date <= t);
    const wkPlanned = plannedDates(routine, profile, wkFrom, addDays(wkFrom, 6)).length;
    const monthSessions = sessions.filter((s) => s.date.slice(0, 7) === t.slice(0, 7));
    const wkDiary = await db.range('diary', 'date', wkFrom, t);
    const byDay = new Map();
    wkDiary.forEach((e) => byDay.set(e.date, (byDay.get(e.date) || []).concat(e)));
    const wkKcal = avg([...byDay.values()].map((es) => es.reduce((a, e) => a + (e.nutrients?.kcal || 0), 0)));
    const wkProt = avg([...byDay.values()].map((es) => es.reduce((a, e) => a + (e.nutrients?.protein || 0), 0)));
    const wkW = ws.filter((m) => m.date >= wkFrom);
    // Récords recientes
    const prs = [];
    const recent = sessions.filter((s) => diffDays(s.date, t) <= 30);
    for (const s of recent) { const before = sessions.filter((x) => x.date < s.date); detectNewPRs(s, before).forEach((p) => prs.push({ ...p, date: s.date })); }
    const prShow = sortBy(prs.filter((p) => p.type !== 'Volumen'), (p) => p.date, -1).slice(0, 5);
    // Próximas comidas
    const plan = diet ? dayPlanFor(diet, t, routine, profile, log.planOverride?.[diet.id]) : null;
    const upcoming = plan ? sortBy(plan.meals.filter((m) => !log.meals?.[m.id]), (m) => m.time || '99') : [];
    // Asistente
    const actx = await gatherContext();
    const metrics = await computeMetrics(actx);
    const insights = buildInsights(actx, metrics).filter((i) => i.level !== 'positive').slice(0, 2);
    // Heatmap
    const levels = new Map(), tips = new Map();
    const vols = sessions.map(sessionVolume).filter(Boolean).sort((a, b) => a - b);
    const q = (p) => vols[Math.floor(p * (vols.length - 1))] || 0;
    for (const s of sessions) {
      const v = sessionVolume(s);
      const lv = v >= q(0.75) ? 4 : v >= q(0.5) ? 3 : v >= q(0.25) ? 2 : 1;
      levels.set(s.date, Math.max(levels.get(s.date) || 0, lv));
      tips.set(s.date, `${s.dayName || 'Entreno'} · ${fmt(v)} kg`);
    }

    const kcalT = targets.kcal || 0;
    const name = profile?.name ? profile.name.split(' ')[0] : '';
    const hour = new Date().getHours();
    const greet = hour < 14 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';
    const waterGoal = targets.water || 2500;
    const glasses = Math.round(waterGoal / settings.waterStep);
    const startW = ws.length ? ws[0].weight : profile?.weight;
    const goalPct = profile?.targetWeight && startW != null && curW != null && startW !== profile.targetWeight ? Math.max(0, Math.min(100, ((curW - startW) / (profile.targetWeight - startW)) * 100)) : null;
    const trainWds = trainingWeekdays(routine, profile);
    let nextTrain = null;
    for (let i = 1; i <= 7 && !nextTrain; i++) { const d = addDays(t, i); if (trainWds.includes(weekdayIdx(d))) nextTrain = d; }

    let heroBody;
    if (active) {
      heroBody = html`<div class="card-title">${icon('zap', 16)}Entrenamiento en curso</div><div class="big mt-1">${active.dayName || 'Entreno libre'}</div>
        <p class="muted mt-1">Empezado a las ${new Date(active.startedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · ${durationStr(Date.now() - active.startedAt)}</p>
        <div class="btn-row mt-2"><a class="btn btn-primary btn-lg" href="#/entreno">${icon('play', 18)}Continuar</a></div>`;
    } else if (doneToday.length) {
      const s = doneToday[doneToday.length - 1];
      heroBody = html`<div class="card-title">${icon('check', 16)}${s.status === 'incomplete' ? 'Entrenamiento de hoy registrado (incompleto)' : 'Entrenamiento de hoy completado'}</div><div class="big mt-1">${s.dayName || 'Entrenamiento'}</div>
        <p class="muted mt-1">${fmt(sessionVolume(s))} kg de volumen · ${s.exercises.length} ejercicios${s.status === 'incomplete' ? ' · incompleto' : ''}</p>
        <div class="btn-row mt-2"><a class="btn" href="#/entreno">Ver detalle</a><a class="btn" href="#/estadisticas">Ver progreso</a></div>`;
    } else if (todayDay) {
      const muscles = [...new Set(todayDay.exercises.map((e) => e.muscle))].slice(0, 4).join(' · ');
      heroBody = html`<div class="card-title">${icon('dumbbell', 16)}Entrenamiento de hoy</div><div class="big mt-1">${todayDay.name}</div>
        <p class="muted mt-1">${todayDay.exercises.length} ejercicios · ${muscles}</p>
        <div class="btn-row mt-2"><a class="btn btn-primary btn-lg" href="#/entreno/empezar/${routine.id}/${todayDay.id}">${icon('play', 18)}Empezar entreno</a><a class="btn" href="#/rutinas/ver/${routine.id}">Ver rutina</a></div>`;
    } else if (routine) {
      heroBody = html`<div class="card-title">${icon('moon', 16)}Hoy toca descanso</div><div class="big mt-1">Recupera y crece</div>
        <p class="muted mt-1">${nextTrain ? `Próximo entreno: ${fmtDate(nextTrain, 'long')}` : 'Sin entrenamientos programados esta semana'}</p>
        <div class="btn-row mt-2"><a class="btn" href="#/entreno">Entrenar igualmente</a></div>`;
    } else {
      heroBody = html`<div class="card-title">${icon('clipboard', 16)}Sin rutina activa</div><div class="big mt-1">Crea o importa tu rutina</div>
        <p class="muted mt-1">Escríbela, pégala o impórtala desde PDF, Word, Excel o una foto.</p>
        <div class="btn-row mt-2"><a class="btn btn-primary" href="#/rutinas">${icon('plus', 18)}Añadir rutina</a><a class="btn" href="#/entreno">Entreno libre</a></div>`;
    }

    root.innerHTML = String(html`
      <div class="page-head"><div><h1>${greet}${name ? ', ' + name : ''}</h1><div class="sub">${fmtDate(t, 'long')}${profile?.goal ? ' · ' + GOALS[profile.goal] : ''}</div></div>
        <div class="actions"><a class="btn btn-sm" href="#/evolucion?nuevo=1">${icon('scale', 16)}Peso</a><a class="btn btn-sm" href="#/nutricion">${icon('plus', 16)}Comida</a></div></div>
      ${!profile ? html`<div class="notice mb-2">${icon('info', 18)}<div>Completa tu <a href="#/ajustes">perfil</a> para personalizar objetivos y estimaciones.</div></div>` : ''}
      <div class="grid lg-3">
        <div class="card hero lg-span-2">${heroBody}</div>
        <a class="card click" href="#/nutricion" style="color:inherit">
          <div class="card-head"><div class="card-title">${icon('flame', 16)}Calorías de hoy</div><span class="badge">${targets.source === 'manual' ? 'Manual' : targets.source === 'diet' ? 'Dieta' : 'Estimado'}</span></div>
          <div class="row" style="gap:16px">
            ${ring({ value: tot.kcal, max: kcalT || 1, size: 112, stroke: 11, label: raw(`<div class="mid num">${fmt(tot.kcal)}</div><div class="tiny muted">de ${kcalT ? fmt(kcalT) : '—'} kcal</div>`) })}
            <div class="grow stack" style="gap:8px">
              ${[['protein', 'Proteínas', 'var(--p)'], ['carbs', 'Hidratos', 'var(--c)'], ['fat', 'Grasas', 'var(--f)']].map(([k, l, c]) => html`<div class="macro"><div class="row between"><span class="small"><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${c};margin-right:6px"></i>${l}</span><span class="small num bold">${fmt(tot[k])}<span class="faint">/${targets[k] ? fmt(targets[k]) : '—'} g</span></span></div>${progressBar(tot[k], targets[k] || 0, { color: c, thin: true, allowOver: k !== 'protein' })}</div>`)}
            </div>
          </div>
          <div class="small muted mt-2">${kcalT ? (tot.kcal <= kcalT ? `Te quedan ${fmt(kcalT - tot.kcal)} kcal` : `${fmt(tot.kcal - kcalT)} kcal por encima`) : 'Define tus objetivos en Nutrición'}</div>
        </a>
      </div>

      <div class="grid g-2 g-4 mt-2">
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('droplet', 16)}Agua</div><span class="small num bold" style="white-space:nowrap">${fmt((log.waterMl || 0) / 1000, 2)} / ${fmt(waterGoal / 1000, 1)} l</span></div>
          <div class="water-glasses">${Array.from({ length: Math.min(16, glasses) }, (_, i) => raw(`<i class="${i < Math.round((log.waterMl || 0) / settings.waterStep) ? 'on' : ''}"></i>`))}</div>
          <div class="btn-row mt-2"><button class="btn btn-sm" data-action="water" data-ml="-${settings.waterStep}" aria-label="Quitar agua">${icon('minus', 16)}</button><button class="btn btn-sm btn-primary grow" data-action="water" data-ml="${settings.waterStep}">${icon('plus', 16)}${settings.waterStep} ml</button></div>
        </div>
        <a class="card click" href="#/evolucion" style="color:inherit">
          <div class="card-title">${icon('scale', 16)}Peso</div>
          <div class="big mt-1 num">${curW != null ? fmt(curW, 1) : '—'}<small>kg</small></div>
          <div class="small mt-1">${change30 != null ? html`<span class="${Math.abs(change30) < 0.3 ? 't-warn' : (profile?.goal === 'lose' ? change30 < 0 : profile?.goal === 'gain' ? change30 > 0 : Math.abs(change30) < 0.5) ? 't-good' : 't-bad'} bold">${change30 > 0 ? '▲ +' : '▼ '}${fmt(change30, 1)} kg</span> <span class="muted">en 30 días</span>` : html`<span class="muted">Media de 7 días</span>`}</div>
        </a>
        <a class="card click" href="#/entreno" style="color:inherit">
          <div class="card-title">${icon('dumbbell', 16)}Entrenos</div>
          <div class="big mt-1 num">${wkSessions.length}<small>/ ${wkPlanned || '—'} semana</small></div>
          <div class="small muted mt-1">${monthSessions.length} este mes · ${sessions.length} en total</div>
        </a>
        <a class="card click" href="#/evolucion" style="color:inherit">
          <div class="card-title">${icon('target', 16)}Objetivo</div>
          ${goalPct != null ? html`<div class="big mt-1 num">${fmt(goalPct)}<small>%</small></div><div class="mt-1">${progressBar(goalPct, 100, { allowOver: false })}</div><div class="small muted mt-1">${fmt(curW, 1)} → ${fmt(profile.targetWeight, 1)} kg${metrics.eta ? ` · ≈ ${Math.ceil(metrics.eta)} sem.` : ''}</div>` : html`<div class="small muted mt-2">Define un peso objetivo en tu perfil para ver el progreso.</div>`}
        </a>
      </div>

      <div class="grid md-2 mt-2">
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('scale', 16)}Evolución del peso</div><a class="btn btn-xs btn-ghost" href="#/evolucion">Ver todo ${icon('right', 14)}</a></div>
          <div data-chart="weight"></div>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('utensils', 16)}Próximas comidas</div><a class="btn btn-xs btn-ghost" href="#/dieta">Dieta ${icon('right', 14)}</a></div>
          ${!diet ? emptyState('utensils', 'Sin dieta activa', 'Introduce o importa tu dieta para ver aquí tus próximas comidas.', html`<a class="btn btn-sm" href="#/dieta">Añadir dieta</a>`)
            : !upcoming.length ? html`<div class="notice good">${icon('check', 18)}<div>Has registrado todas las comidas de hoy (${plan?.name || ''}).</div></div>`
              : html`<div class="list">${upcoming.slice(0, 4).map((m) => { const mt = mealTotals(m, foods); return html`<div class="item"><span class="ico accent">${icon('utensils', 18)}</span><div class="grow"><div class="t">${m.name} <span class="faint small">${m.time || ''}</span></div><div class="s ellipsis">${m.items.map((i) => i.name).join(', ')}</div></div><div class="right"><div class="small num bold">${mt.missing.kcal === mt.count ? '—' : fmt(mt.kcal) + ' kcal'}</div><button class="btn btn-xs btn-good mt-1" data-action="mealDone" data-meal="${m.id}">${icon('check', 14)}Hecha</button></div></div>`; })}</div>`}
        </div>
      </div>

      <div class="grid md-2 mt-2">
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('calendar', 16)}Resumen semanal</div><span class="small muted">desde ${fmtDate(wkFrom)}</span></div>
          <div class="grid g-2" style="gap:14px">
            <div><div class="kpi-label">Entrenamientos</div><div class="mid num">${wkSessions.length}${wkPlanned ? html`<span class="faint small"> / ${wkPlanned}</span>` : ''}</div></div>
            <div><div class="kpi-label">Volumen</div><div class="mid num">${fmt(wkSessions.reduce((a, s) => a + sessionVolume(s), 0) / 1000, 1)} t</div></div>
            <div><div class="kpi-label">Kcal medias</div><div class="mid num">${wkKcal != null ? fmt(wkKcal) : '—'}</div></div>
            <div><div class="kpi-label">Proteína media</div><div class="mid num">${wkProt != null ? fmt(wkProt) + ' g' : '—'}</div></div>
            <div><div class="kpi-label">Peso (semana)</div><div class="mid num">${wkW.length >= 2 ? (wkW[wkW.length - 1].weight - wkW[0].weight > 0 ? '+' : '') + fmt(wkW[wkW.length - 1].weight - wkW[0].weight, 1) + ' kg' : '—'}</div></div>
            <div><div class="kpi-label">Adherencia dieta</div><div class="mid num">${metrics.dietAdherence ? fmt(metrics.dietAdherence.pct) + ' %' : '—'}</div></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('trophy', 16)}Récords recientes</div><a class="btn btn-xs btn-ghost" href="#/estadisticas?tab=records">Todos ${icon('right', 14)}</a></div>
          ${prShow.length ? html`<div class="list">${prShow.map((p) => html`<div class="item"><span class="ico" style="background:var(--warn-soft);color:var(--warn)">${icon('trophy', 18)}</span><div class="grow"><div class="t ellipsis">${p.name}</div><div class="s">${p.type} · ${fmtDate(p.date)}</div></div><div class="right"><div class="bold num">${p.value}</div><div class="tiny faint">antes ${p.prev}</div></div></div>`)}</div>`
            : html`<p class="muted small">Aún no hay récords en los últimos 30 días. ¡Sigue registrando tus entrenos!</p>`}
        </div>
      </div>

      <div class="grid md-2 mt-2">
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('pulse', 16)}Calendario de actividad</div><a class="btn btn-xs btn-ghost" href="#/calendario">Calendario ${icon('right', 14)}</a></div>
          ${heatmap({ endDate: t, weeks: 18, levels, tips })}
          <div class="legend mt-2"><span>Menos</span>${[0, 1, 2, 3, 4].map((l) => raw(`<i style="border-radius:3px;background:var(--seq-${l})"></i>`))}<span>Más volumen</span></div>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('sparkles', 16)}Asistente</div><a class="btn btn-xs btn-ghost" href="#/asistente">Abrir ${icon('right', 14)}</a></div>
          ${insights.length ? html`<div class="stack">${insights.map((i) => html`<div class="insight ${i.level}"><div class="ii">${icon(i.level === 'alert' ? 'alert' : i.level === 'warning' ? 'info' : 'sparkles', 18)}</div><div><h4>${i.title}</h4><p class="small">${i.text.length > 160 ? i.text.slice(0, 157) + '…' : i.text}</p></div></div>`)}</div>`
            : html`<p class="muted small">Todo en orden. El asistente analizará tus tendencias a medida que registres datos.</p>`}
        </div>
      </div>
    `);

    lineChart(root.querySelector('[data-chart="weight"]'), {
      height: 190, unit: 'kg', yFormat: (v) => fmt(v, 1), empty: 'Registra tu peso para ver la evolución',
      xMin: ws.length ? (diffDays(ws[0].date, t) > 90 ? addDays(t, -90) : ws[0].date) : undefined,
      series: [
        { name: 'Peso diario', color: 'var(--series-muted)', dotsOnly: true, points: ws.filter((m) => diffDays(m.date, t) <= 90).map((m) => ({ x: m.date, y: m.weight })) },
        { name: 'Media 7 días', color: 'var(--series-1)', width: 2.5, dots: false, points: ma.filter((m) => diffDays(m.date, t) <= 90).map((m) => ({ x: m.date, y: m.y })) },
      ],
      refLines: profile?.targetWeight ? [{ y: profile.targetWeight, label: `Objetivo ${fmt(profile.targetWeight, 1)} kg`, color: 'var(--good)' }] : [],
      refInDomain: false,
    });

    onAction(root, {
      water: async (el) => { await addWater(t, Number(el.dataset.ml)); ctx.rerender(); },
      mealDone: async (el) => {
        const meal = plan.meals.find((m) => m.id === el.dataset.meal);
        await logPlannedMeal({ date: t, diet, plan, meal, items: meal.items, foods });
        toast(`${meal.name} registrada en el diario`);
        ctx.rerender();
      },
    });
    root.querySelector('.heat')?.addEventListener('click', (e) => { const d = e.target.closest('[data-date]'); if (d) ctx.navigate(`#/calendario?fecha=${d.dataset.date}`); });
  },
};
