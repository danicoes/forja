// Entrenamiento: inicio de sesión, registro serie a serie (offline), descanso, historial.
import { html, raw, esc, fmt, fmtDate, today, uid, num, durationStr, sortBy, debounce, relDay, mmss } from '../core/utils.js';
import { icon, onAction, modal, actionSheet, confirmDialog, toast, emptyState, field, selectField, trendBadge } from '../core/ui.js';
import { db, kv } from '../core/db.js';
import { getProfile, getActiveRoutine, getSettings } from '../domain/store.js';
import { getSessions, scheduledDay, lastExerciseLog, sessionVolume, sessionSets, sessionCompletion, detectNewPRs, buildHistory, progressionAdvice, workSets } from '../domain/training.js';
import { EXERCISE_LIBRARY, guessMuscle, exerciseKey } from '../domain/exercises.js';
import { MUSCLES } from '../domain/constants.js';
import { startRest, stopRest } from '../core/timer.js';
import { gatherContext, computeMetrics } from '../domain/insights.js';

let tickId = null;
let wakeLock = null;
const saveActive = debounce((s) => kv.set('activeSession', s), 250);

function setFromPrev(type, prev, plan = {}) {
  return { id: uid('set'), type, weight: null, reps: null, rir: null, rpe: null, done: false, prevWeight: prev?.weight ?? null, prevReps: prev?.reps ?? null, prevRir: prev?.rir ?? null, targetWeight: num(plan.weight), targetReps: plan.repsTarget || null };
}
export function exerciseFromPlan(e, sessions) {
  const last = lastExerciseLog(sessions, e.name);
  const lw = last?.sets.filter((s) => s.type === 'normal') || [];
  const lwu = last?.sets.filter((s) => s.type === 'warmup') || [];
  const ld = last?.sets.filter((s) => s.type === 'drop') || [];
  const sets = [];
  for (let i = 0; i < (e.warmupSets || 0); i++) sets.push(setFromPrev('warmup', lwu[i], {}));
  for (let i = 0; i < (e.sets || 3); i++) sets.push(setFromPrev('normal', lw[i] || lw[lw.length - 1], e));
  if (e.dropSet) sets.push(setFromPrev('drop', ld[0], {}));
  return {
    uid: uid('x'), exerciseId: e.id || null, name: e.name, muscle: e.muscle || guessMuscle(e.name), supersetGroup: e.supersetGroup || '', sets,
    repsTarget: e.repsTarget || '', rest: e.rest || null, rirTarget: e.rir || null, rpeTarget: e.rpe || null, planNotes: e.notes || '', alternatives: e.alternatives || [],
    notes: '', lastDate: last?.date || null, lastSets: last?.sets || [],
  };
}
async function createSession({ routine, day, date = today() }) {
  const sessions = await getSessions();
  const s = {
    id: uid('s'), routineId: routine?.id || null, routineName: routine?.name || '', dayId: day?.id || null, dayName: day?.name || 'Entreno libre',
    date, startedAt: Date.now(), exercises: (day?.exercises || []).map((e) => exerciseFromPlan(e, sessions)), notes: '',
  };
  await kv.set('activeSession', s);
  return s;
}
async function requestWakeLock() {
  try { if ((await getSettings()).keepAwake && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}

export default {
  destroy() { clearInterval(tickId); tickId = null; try { wakeLock?.release(); } catch {} wakeLock = null; },
  async render(root, ctx) {
    const [a, b, c] = ctx.params;
    if (a === 'empezar' && b) {
      const r = await db.get('routines', b);
      const day = r?.days.find((d) => d.id === c);
      const existing = await kv.get('activeSession', null);
      if (existing && !(await confirmDialog('Ya tienes un entrenamiento en curso. ¿Quieres descartarlo y empezar uno nuevo?', { ok: 'Empezar nuevo', danger: true }))) { history.replaceState(null, '', '#/entreno'); return this.render(root, { ...ctx, params: [] }); }
      if (r && day) await createSession({ routine: r, day, date: ctx.query.fecha || today() });
      history.replaceState(null, '', '#/entreno');
    }
    const active = await kv.get('activeSession', null);
    if (active) return renderLogger(root, ctx, active);
    return renderOverview(root, ctx);
  },
};

/* ======================= VISTA GENERAL ======================= */
async function renderOverview(root, ctx) {
  const [profile, routine, sessions] = await Promise.all([getProfile(), getActiveRoutine(), getSessions()]);
  const t = today();
  const day = scheduledDay(routine, profile, t, sessions);
  const doneToday = sessions.some((s) => s.date === t);
  const list = sortBy(sessions, (s) => s.date + (s.startedAt || ''), -1);
  const shown = list.slice(0, Number(ctx.query.n || 30));
  root.innerHTML = String(html`
    <div class="page-head"><div><h1>Entrenamiento</h1><div class="sub">${routine ? `Rutina activa: ${routine.name}` : 'Sin rutina activa'}</div></div>
      <div class="actions"><button class="btn btn-sm" data-action="timer">${icon('timer', 16)}Cronómetro</button><button class="btn btn-sm" data-action="past">${icon('history', 16)}Entreno pasado</button></div></div>
    ${day ? html`<div class="card hero"><div class="card-title">${icon('dumbbell', 16)}${doneToday ? 'Hoy ya has entrenado · programado' : 'Programado para hoy'}</div>
        <div class="big mt-1">${day.name}</div><p class="muted mt-1">${day.exercises.length} ejercicios · ${[...new Set(day.exercises.map((e) => e.muscle))].join(' · ')}</p>
        <div class="btn-row mt-2"><a class="btn btn-primary btn-lg" href="#/entreno/empezar/${routine.id}/${day.id}">${icon('play', 18)}Empezar</a></div></div>`
      : html`<div class="card"><div class="row"><span class="ico accent avatar">${icon('moon', 20)}</span><div><div class="bold">${routine ? 'Hoy no hay entrenamiento programado' : 'Crea una rutina para programar tus entrenos'}</div><div class="small muted">Puedes elegir cualquier día de tu rutina o hacer un entreno libre.</div></div></div></div>`}
    ${routine ? html`<div class="section-title">Días de la rutina</div>
      <div class="grid md-2">${routine.days.map((d) => html`<div class="card tight"><div class="row between"><div class="grow"><div class="bold">${d.name}</div><div class="small muted ellipsis">${d.exercises.length} ejercicios · ${d.exercises.slice(0, 3).map((e) => e.name).join(', ')}${d.exercises.length > 3 ? '…' : ''}</div></div><a class="btn btn-sm btn-primary" href="#/entreno/empezar/${routine.id}/${d.id}">${icon('play', 14)}Empezar</a></div></div>`)}</div>` : ''}
    <div class="btn-row mt-2"><button class="btn" data-action="free">${icon('plus', 18)}Entreno libre</button>${!routine ? html`<a class="btn btn-primary" href="#/rutinas">${icon('clipboard', 18)}Crear rutina</a>` : ''}</div>
    <div class="section-title">Historial <span class="faint" style="text-transform:none;letter-spacing:0">${sessions.length} sesiones</span></div>
    ${!list.length ? html`<div class="card">${emptyState('history', 'Sin entrenamientos todavía', 'Cuando registres tu primer entrenamiento aparecerá aquí con su volumen, series y récords.')}</div>`
      : html`<div class="card"><div class="list">${shown.map((s) => html`<div class="item click" data-action="detail" data-id="${s.id}">
          <span class="ico ${s.status === 'incomplete' ? '' : 'accent'}">${icon(s.status === 'incomplete' ? 'alert' : 'check', 18)}</span>
          <div class="grow"><div class="t">${s.dayName || 'Entrenamiento'} ${s.status === 'incomplete' ? html`<span class="badge warn">Incompleto</span>` : ''}</div>
          <div class="s">${relDay(s.date)} · ${sessionSets(s)} series · ${fmt(sessionVolume(s))} kg${s.endedAt ? ' · ' + durationStr(s.endedAt - s.startedAt) : ''}</div></div>${icon('right', 18)}</div>`)}</div>
          ${list.length > shown.length ? html`<button class="btn btn-block btn-ghost mt-1" data-action="more">Ver más</button>` : ''}</div>`}
  `);
  onAction(root, {
    free: async () => { await createSession({}); ctx.rerender(); },
    timer: () => quickTimer(),
    more: () => ctx.navigate(`#/entreno?n=${shown.length + 30}`),
    past: async () => {
      const opts = routine ? routine.days.map((d) => [d.id, d.name]) : [];
      const r = await modal({
        title: 'Registrar entrenamiento pasado',
        body: String(html`<form class="stack">${field({ label: 'Fecha', name: 'date', type: 'date', value: today() })}${selectField({ label: 'Día de rutina', name: 'day', options: [['', 'Entreno libre'], ...opts] })}<p class="small muted">Se abrirá el registro con los pesos de la sesión anterior como referencia.</p></form>`),
        actions: [{ label: 'Cancelar' }, { label: 'Continuar', kind: 'btn-primary', handler: ({ form }) => ({ date: form.date.value, day: form.day.value }) }],
      });
      if (!r) return;
      const d = routine?.days.find((x) => x.id === r.day);
      await createSession({ routine: d ? routine : null, day: d, date: r.date || today() });
      ctx.rerender();
    },
    detail: async (el) => sessionDetail(el.dataset.id, ctx),
  });
}

export async function quickTimer() {
  const s = await getSettings();
  const r = await actionSheet('Cronómetro de descanso', [30, 60, 90, 120, 150, 180, 240, 300].map((v) => ({ label: mmss(v) + ' min', value: v, icon: 'timer', sub: v === s.restDefault ? 'Predeterminado' : '' })));
  if (r) startRest(r, 'Descanso');
}

async function sessionDetail(id, ctx) {
  const s = await db.get('sessions', id);
  if (!s) return;
  const all = await getSessions();
  const prs = detectNewPRs(s, all.filter((x) => x.date < s.date || (x.date === s.date && (x.startedAt || 0) < (s.startedAt || 0))));
  const body = html`<div class="stack">
    <div class="row wrap" style="gap:6px"><span class="badge">${fmtDate(s.date, 'long')}</span>${s.endedAt ? html`<span class="badge">${durationStr(s.endedAt - s.startedAt)}</span>` : ''}<span class="badge">${fmt(sessionVolume(s))} kg</span><span class="badge ${s.status === 'incomplete' ? 'warn' : 'good'}">${s.status === 'incomplete' ? 'Incompleto' : 'Completado'} · ${fmt(sessionCompletion(s) * 100)} %</span>${s.sessionRpe ? html`<span class="badge">RPE sesión ${s.sessionRpe}</span>` : ''}</div>
    ${prs.length ? html`<div class="notice good">${icon('trophy', 18)}<div><b>Récords:</b> ${prs.map((p) => `${p.name} (${p.type}: ${p.value})`).join(' · ')}</div></div>` : ''}
    ${s.notes ? html`<div class="notice neutral">${icon('edit', 18)}<div>${s.notes}</div></div>` : ''}
    ${s.exercises.map((ex) => html`<div><div class="row between"><b>${ex.name}</b><span class="small muted">${ex.muscle}${ex.supersetGroup ? ' · Superserie ' + ex.supersetGroup : ''}${ex.substitutedFrom ? ' · sustituye a ' + ex.substitutedFrom : ''}</span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>#</th><th class="r">kg</th><th class="r">Reps</th><th class="r">RIR</th><th class="r">RPE</th><th></th></tr></thead><tbody>
      ${ex.sets.map((st, i) => html`<tr style="${st.done ? '' : 'opacity:.45'}"><td>${st.type === 'warmup' ? 'C' : st.type === 'drop' ? 'D' : i + 1 - ex.sets.filter((x, j) => j < i && x.type !== 'normal').length}</td><td class="r">${st.weight != null ? fmt(st.weight, 1) : '—'}</td><td class="r">${st.reps ?? '—'}</td><td class="r">${st.rir ?? '—'}</td><td class="r">${st.rpe ?? '—'}</td><td>${st.done ? '' : 'no hecha'}</td></tr>`)}
      </tbody></table></div>${ex.notes ? html`<p class="small muted">${ex.notes}</p>` : ''}</div>`)}
  </div>`;
  const r = await modal({ title: s.dayName || 'Entrenamiento', size: 'wide', body: String(body), actions: [{ label: 'Eliminar', kind: 'btn-danger', value: 'del' }, { label: 'Editar', value: 'edit', kind: 'btn-primary' }] });
  if (r === 'del') {
    if (await confirmDialog('¿Eliminar este entrenamiento del historial? No se puede deshacer.', { danger: true, ok: 'Eliminar' })) { await db.del('sessions', id); toast('Entrenamiento eliminado'); ctx.rerender(); }
  } else if (r === 'edit') {
    if (await kv.get('activeSession', null)) return toast('Termina o descarta primero el entrenamiento en curso', 'warn');
    await kv.set('activeSession', { ...s, editingId: s.id, exercises: s.exercises.map((e) => ({ ...e, uid: e.uid || uid('x'), sets: e.sets.map((x) => ({ ...x, id: x.id || uid('set') })) })) });
    ctx.rerender();
  }
}

/* ======================= REGISTRO EN CURSO ======================= */
async function renderLogger(root, ctx, s) {
  const settings = await getSettings();
  const sessions = await getSessions();
  const hist = buildHistory(sessions.filter((x) => x.id !== s.editingId));
  let recoveryLow = false;
  try { const actx = await gatherContext(); recoveryLow = (await computeMetrics(actx)).recoveryLow; } catch {}
  const showRir = settings.effortField !== 'rpe';
  const showRpe = settings.effortField !== 'rir';
  const both = showRir && showRpe;
  const plannedRoutine = s.routineId ? await db.get('routines', s.routineId) : null;
  requestWakeLock();

  const persist = () => saveActive(s);
  const exIdx = (u) => s.exercises.findIndex((e) => e.uid === u);
  const setLabel = (ex, i) => { const st = ex.sets[i]; if (st.type === 'warmup') return 'C'; if (st.type === 'drop') return 'D'; return String(ex.sets.slice(0, i + 1).filter((x) => x.type === 'normal').length); };

  const draw = () => {
    const scroll = window.scrollY;
    const doneSets = s.exercises.reduce((a, e) => a + e.sets.filter((x) => x.done && x.type !== 'warmup').length, 0);
    const totalSets = s.exercises.reduce((a, e) => a + e.sets.filter((x) => x.type !== 'warmup').length, 0);
    const vol = s.exercises.reduce((a, e) => a + workSets(e).reduce((b, x) => b + (x.weight || 0) * (x.reps || 0), 0), 0);
    let lastGroup = null;
    const cards = s.exercises.map((ex, idx) => {
      const groupStart = ex.supersetGroup && ex.supersetGroup !== lastGroup;
      lastGroup = ex.supersetGroup || null;
      const h = hist.get(exerciseKey(ex.name)) || [];
      const advice = progressionAdvice(ex.name, h, { repsTarget: ex.repsTarget }, { recoveryLow });
      const prevTxt = ex.lastSets?.filter((x) => x.type !== 'warmup').map((x) => `${x.weight != null ? fmt(x.weight, 1) : 'PC'}×${x.reps ?? '?'}`).join(' · ');
      return html`${groupStart ? html`<div class="ss-label">${icon('layers', 14)}Superserie ${ex.supersetGroup} · sin descanso entre ejercicios</div>` : ''}
      <div class="card ex-card ${ex.supersetGroup ? 'superset' : ''} mb-2" data-ex="${ex.uid}">
        <div class="ex-head"><div class="grow"><h3>${ex.name}</h3>
          <div class="ex-meta">${ex.muscle}${ex.repsTarget ? ` · ${ex.sets.filter((x) => x.type === 'normal').length}×${ex.repsTarget}` : ''}${ex.rirTarget ? ` · RIR ${ex.rirTarget}` : ''}${ex.rpeTarget ? ` · RPE ${ex.rpeTarget}` : ''}${ex.rest ? ` · descanso ${mmss(ex.rest)}` : ''}${ex.substitutedFrom ? ` · sustituye a ${ex.substitutedFrom}` : ''}</div></div>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="exMenu" data-u="${ex.uid}" aria-label="Opciones del ejercicio">${icon('more', 20)}</button></div>
        ${ex.planNotes ? html`<div class="small muted mt-1">${icon('info', 13)} ${ex.planNotes}</div>` : ''}
        ${prevTxt ? html`<div class="prev-line">${icon('history', 14)}<span><b>Última vez</b> (${fmtDate(ex.lastDate)}): ${prevTxt}</span></div>` : html`<div class="prev-line">${icon('info', 14)}Primera vez con este ejercicio</div>`}
        ${h.length ? html`<div class="small mt-1 ${advice.kind === 'good' ? 't-good' : advice.kind === 'bad' ? 't-bad' : advice.kind === 'warn' ? 't-warn' : 'muted'}">${icon(advice.kind === 'good' ? 'trendUp' : 'sparkles', 13)} ${advice.text}</div>` : ''}
        <div class="sets">
          <div class="set-row head ${both ? 'rpe-on' : ''}"><span>Serie</span><span>Anterior</span><span>kg</span><span>Reps</span>${showRir ? raw('<span>RIR</span>') : ''}${showRpe ? raw('<span>RPE</span>') : ''}<span>✓</span></div>
          ${ex.sets.map((st, i) => html`<div class="set-row ${both ? 'rpe-on' : ''} ${st.done ? 'done' : ''}" data-set="${i}">
            <button class="set-type ${st.type}" data-action="setType" data-u="${ex.uid}" data-i="${i}" title="Cambiar tipo de serie">${setLabel(ex, i)}</button>
            <span class="prev">${st.prevWeight != null || st.prevReps != null ? html`${st.prevWeight != null ? fmt(st.prevWeight, 1) : 'PC'}<br>×${st.prevReps ?? '?'}` : '—'}</span>
            <input inputmode="decimal" data-f="weight" data-u="${ex.uid}" data-i="${i}" value="${st.weight != null ? String(st.weight).replace('.', ',') : ''}" placeholder="${String(st.prevWeight ?? st.targetWeight ?? '').replace('.', ',')}" aria-label="Peso en kg">
            <input inputmode="numeric" data-f="reps" data-u="${ex.uid}" data-i="${i}" value="${st.reps ?? ''}" placeholder="${st.prevReps ?? (String(st.targetReps || '').match(/\d+/)?.[0] || '')}" aria-label="Repeticiones">
            ${showRir ? html`<input inputmode="decimal" data-f="rir" data-u="${ex.uid}" data-i="${i}" value="${st.rir ?? ''}" placeholder="${st.type === 'warmup' ? '' : String(ex.rirTarget || '').split('-').pop()}" aria-label="RIR">` : ''}
            ${showRpe ? html`<input inputmode="decimal" data-f="rpe" data-u="${ex.uid}" data-i="${i}" value="${st.rpe ?? ''}" placeholder="${ex.rpeTarget || ''}" aria-label="RPE">` : ''}
            <button class="set-check" data-action="check" data-u="${ex.uid}" data-i="${i}" aria-label="Marcar serie como hecha">${icon('check', 20)}</button></div>`)}
        </div>
        <div class="btn-row mt-2">
          <button class="btn btn-xs" data-action="addSet" data-u="${ex.uid}" data-t="normal">${icon('plus', 14)}Serie</button>
          <button class="btn btn-xs" data-action="addSet" data-u="${ex.uid}" data-t="warmup">${icon('plus', 14)}Calentamiento</button>
          <button class="btn btn-xs" data-action="addSet" data-u="${ex.uid}" data-t="drop">${icon('plus', 14)}Descendente</button>
          <button class="btn btn-xs" data-action="rest" data-u="${ex.uid}">${icon('timer', 14)}Descanso</button>
        </div>
        <input class="mt-2" data-note="${ex.uid}" value="${ex.notes || ''}" placeholder="Observaciones del ejercicio…" style="font-size:14px;padding:8px 10px">
      </div>`;
    });
    root.innerHTML = String(html`
      <div class="page-head"><div><h1>${s.dayName || 'Entreno'}</h1><div class="sub">${s.editingId ? 'Editando · ' : ''}${fmtDate(s.date, 'long')} · <span data-elapsed>${durationStr(Date.now() - s.startedAt)}</span></div></div>
        <div class="actions"><button class="btn btn-sm" data-action="timer" aria-label="Temporizador de descanso">${icon('timer', 16)}</button><button class="btn btn-sm" data-action="sessionMenu" aria-label="Opciones del entrenamiento">${icon('more', 16)}</button><button class="btn btn-primary" data-action="finish">${icon('flag', 16)}Terminar</button></div></div>
      <div class="card tight mb-2"><div class="row between small"><span><b class="num">${doneSets}</b>/${totalSets} series</span><span><b class="num">${fmt(vol)}</b> kg de volumen</span><span class="muted">${s.exercises.length} ejercicios</span></div>
        <div class="progress thin mt-1"><i style="width:${totalSets ? (doneSets / totalSets) * 100 : 0}%"></i></div></div>
      ${s.exercises.length ? cards : html`<div class="card">${emptyState('dumbbell', 'Entreno vacío', 'Añade ejercicios para empezar a registrar series.')}</div>`}
      <button class="btn btn-block btn-lg mt-1" data-action="addEx">${icon('plus', 18)}Añadir ejercicio</button>
      <textarea class="mt-2" data-sessnote placeholder="Notas de la sesión (sensaciones, molestias, contexto…)" rows="2">${s.notes || ''}</textarea>
      <div style="height:90px"></div>
    `);
    window.scrollTo(0, scroll);
  };

  draw();
  clearInterval(tickId);
  tickId = setInterval(() => { const el = root.querySelector('[data-elapsed]'); if (el) el.textContent = durationStr(Date.now() - s.startedAt); }, 15000);

  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.f) {
      const ex = s.exercises[exIdx(t.dataset.u)];
      const st = ex.sets[Number(t.dataset.i)];
      const v = num(t.value);
      st[t.dataset.f] = t.dataset.f === 'reps' && v != null ? Math.round(v) : v;
      if (t.dataset.f === 'rir' && v != null && !showRpe) st.rpe = Math.max(1, 10 - v);
      if (t.dataset.f === 'rpe' && v != null && !showRir) st.rir = Math.max(0, 10 - v);
      persist();
    } else if (t.dataset.note) { s.exercises[exIdx(t.dataset.note)].notes = t.value; persist(); }
    else if (t.hasAttribute('data-sessnote')) { s.notes = t.value; persist(); }
  });

  const restFor = (ex, st) => {
    if (st.type === 'warmup') return Math.min(60, ex.rest || settings.restDefault);
    if (ex.supersetGroup) {
      const group = s.exercises.filter((e) => e.supersetGroup === ex.supersetGroup);
      if (group[group.length - 1].uid !== ex.uid) return 0; // pasa al siguiente ejercicio de la superserie
    }
    return ex.rest || settings.restDefault;
  };

  onAction(root, {
    check: (el) => {
      const ex = s.exercises[exIdx(el.dataset.u)];
      const st = ex.sets[Number(el.dataset.i)];
      if (!st.done) {
        if (st.weight == null) st.weight = st.prevWeight ?? st.targetWeight ?? null;
        if (st.reps == null) st.reps = st.prevReps ?? num(String(st.targetReps || '').match(/\d+/)?.[0]);
        if (st.reps == null) { toast('Indica las repeticiones realizadas', 'warn'); return; }
        if (st.rir == null && st.rpe != null) st.rir = Math.max(0, 10 - st.rpe);
        if (st.rpe == null && st.rir != null) st.rpe = Math.max(1, 10 - st.rir);
        st.done = true;
        const rest = restFor(ex, st);
        if (settings.autoRest && rest) startRest(rest, `${ex.name} · serie ${setLabel(ex, Number(el.dataset.i))}`);
        if (settings.vibrate && navigator.vibrate) navigator.vibrate(30);
      } else st.done = false;
      persist(); draw();
    },
    setType: (el) => {
      const st = s.exercises[exIdx(el.dataset.u)].sets[Number(el.dataset.i)];
      st.type = st.type === 'normal' ? 'warmup' : st.type === 'warmup' ? 'drop' : 'normal';
      persist(); draw();
    },
    addSet: (el) => {
      const ex = s.exercises[exIdx(el.dataset.u)];
      const type = el.dataset.t;
      const lastDone = [...ex.sets].reverse().find((x) => x.done && x.type !== 'warmup');
      const ns = { id: uid('set'), type, weight: null, reps: null, rir: null, rpe: null, done: false, prevWeight: null, prevReps: null };
      if (type === 'drop' && lastDone?.weight) ns.targetWeight = Math.round(lastDone.weight * 0.75 * 2) / 2;
      else if (type === 'normal') { const ref = [...ex.sets].reverse().find((x) => x.type === 'normal'); if (ref) { ns.prevWeight = ref.prevWeight; ns.prevReps = ref.prevReps; ns.targetWeight = ref.weight ?? ref.targetWeight; ns.targetReps = ref.targetReps; } }
      if (type === 'warmup') { const firstWork = ex.sets.findIndex((x) => x.type !== 'warmup'); ex.sets.splice(firstWork < 0 ? ex.sets.length : firstWork, 0, ns); }
      else ex.sets.push(ns);
      persist(); draw();
    },
    rest: (el) => { const ex = s.exercises[exIdx(el.dataset.u)]; startRest(ex.rest || settings.restDefault, ex.name); },
    timer: () => quickTimer(),
    exMenu: async (el) => {
      const i = exIdx(el.dataset.u);
      const ex = s.exercises[i];
      const r = await actionSheet(ex.name, [
        { label: 'Sustituir ejercicio', icon: 'swap', value: 'swap', sub: ex.alternatives?.length ? `Alternativas: ${ex.alternatives.join(', ')}` : 'Elige otro ejercicio' },
        { label: 'Ver historial', icon: 'history', value: 'hist' },
        { label: 'Eliminar última serie', icon: 'minus', value: 'delSet' },
        i > 0 && { label: 'Mover arriba', icon: 'arrowUp', value: 'up' },
        i < s.exercises.length - 1 && { label: 'Mover abajo', icon: 'arrowDown', value: 'down' },
        { label: ex.supersetGroup ? `Quitar de la superserie ${ex.supersetGroup}` : 'Hacer superserie con el siguiente', icon: 'layers', value: 'ss' },
        { label: 'Eliminar ejercicio', icon: 'trash', value: 'del', danger: true },
      ]);
      if (r === 'swap') {
        const name = await pickExercise('Sustituir por…', ex.alternatives);
        if (!name) return;
        const sessionsNow = await getSessions();
        const fresh = exerciseFromPlan({ name: name.name, muscle: name.muscle, sets: ex.sets.filter((x) => x.type === 'normal').length, repsTarget: ex.repsTarget, rest: ex.rest, rir: ex.rirTarget }, sessionsNow);
        s.exercises[i] = { ...fresh, supersetGroup: ex.supersetGroup, substitutedFrom: ex.substitutedFrom || ex.name, alternatives: [ex.name, ...(ex.alternatives || []).filter((a) => a !== name.name)] };
        toast(`${ex.name} sustituido por ${name.name}`);
      } else if (r === 'hist') return exerciseHistory(ex.name);
      else if (r === 'delSet') { const k = ex.sets.map((x) => x.done).lastIndexOf(false); ex.sets.splice(k >= 0 ? k : ex.sets.length - 1, 1); }
      else if (r === 'up' || r === 'down') { const j = r === 'up' ? i - 1 : i + 1; [s.exercises[i], s.exercises[j]] = [s.exercises[j], s.exercises[i]]; }
      else if (r === 'ss') {
        if (ex.supersetGroup) ex.supersetGroup = '';
        else if (s.exercises[i + 1]) { const used = new Set(s.exercises.map((e) => e.supersetGroup)); const g = 'ABCDEFGH'.split('').find((l) => !used.has(l)); ex.supersetGroup = g; s.exercises[i + 1].supersetGroup = g; }
      } else if (r === 'del') { if (!(await confirmDialog(`¿Quitar ${ex.name} de este entrenamiento?`, { ok: 'Quitar', danger: true }))) return; s.exercises.splice(i, 1); }
      else return;
      persist(); draw();
    },
    addEx: async () => {
      const r = await pickExercise('Añadir ejercicio');
      if (!r) return;
      s.exercises.push(exerciseFromPlan({ name: r.name, muscle: r.muscle, sets: 3, repsTarget: '8-12', rest: settings.restDefault }, await getSessions()));
      persist(); draw();
      window.scrollTo(0, document.body.scrollHeight);
    },
    sessionMenu: async () => {
      const r = await actionSheet('Entrenamiento', [
        { label: 'Cambiar fecha', icon: 'calendar', value: 'date', sub: fmtDate(s.date, 'long') },
        plannedRoutine && { label: 'Restablecer desde la rutina', icon: 'refresh', value: 'reset', sub: 'Vuelve a cargar los ejercicios del día' },
        { label: 'Descartar entrenamiento', icon: 'trash', value: 'discard', danger: true },
      ]);
      if (r === 'discard') {
        if (await confirmDialog(s.editingId ? '¿Descartar los cambios? El entrenamiento guardado no se modificará.' : '¿Descartar este entrenamiento? Se perderán las series registradas.', { ok: 'Descartar', danger: true })) { await kv.del('activeSession'); stopRest(); ctx.rerender(); }
      } else if (r === 'date') {
        const v = await modal({ title: 'Fecha del entrenamiento', body: String(html`<form>${field({ label: 'Fecha', name: 'd', type: 'date', value: s.date })}</form>`), actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => form.d.value }] });
        if (v) { s.date = v; persist(); draw(); }
      } else if (r === 'reset') {
        const day = plannedRoutine.days.find((d) => d.id === s.dayId);
        if (day && (await confirmDialog('Se sustituirán los ejercicios actuales por los de la rutina.', { ok: 'Restablecer' }))) { s.exercises = day.exercises.map((e) => exerciseFromPlan(e, sessions)); persist(); draw(); }
      }
    },
    finish: async () => finishSession(s, ctx),
  });
}

async function pickExercise(title, alternatives = []) {
  const all = new Map(EXERCISE_LIBRARY.map(([n, m]) => [n, m]));
  for (const s of await getSessions()) for (const e of s.exercises) if (!all.has(e.name)) all.set(e.name, e.muscle);
  const routines = await db.getAll('routines');
  for (const r of routines) for (const d of r.days) for (const e of d.exercises) if (!all.has(e.name)) all.set(e.name, e.muscle);
  const list = [...all.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'));
  return modal({
    title,
    body: String(html`<div class="stack">
      ${alternatives.length ? html`<div><div class="label mb-2">Alternativas previstas</div><div class="chips">${alternatives.map((a) => html`<button class="chip" data-pick="${a}">${a}</button>`)}</div></div>` : ''}
      <input data-q placeholder="Buscar o escribir un ejercicio nuevo…" autofocus>
      <div class="list" data-list style="max-height:46vh;overflow:auto"></div></div>`),
    onMount: (el, close) => {
      const q = el.querySelector('[data-q]'), box = el.querySelector('[data-list]');
      const paint = () => {
        const v = q.value.trim().toLowerCase();
        const res = list.filter(([n, m]) => !v || n.toLowerCase().includes(v) || m.toLowerCase().includes(v)).slice(0, 60);
        box.innerHTML = (v && !res.some(([n]) => n.toLowerCase() === v) ? `<div class="item click" data-new="1"><span class="ico accent">${icon('plus', 18)}</span><div class="grow"><div class="t">Añadir «${esc(q.value.trim())}»</div><div class="s">Grupo detectado: ${esc(guessMuscle(q.value))}</div></div></div>` : '')
          + res.map(([n, m]) => `<div class="item click" data-pick="${esc(n)}" data-m="${esc(m)}"><div class="grow"><div class="t">${esc(n)}</div><div class="s">${esc(m)}</div></div>${icon('plus', 18)}</div>`).join('');
      };
      q.addEventListener('input', paint); paint();
      el.addEventListener('click', (e) => {
        const p = e.target.closest('[data-pick]');
        if (p) return close({ name: p.dataset.pick, muscle: p.dataset.m || all.get(p.dataset.pick) || guessMuscle(p.dataset.pick) });
        if (e.target.closest('[data-new]')) close({ name: q.value.trim().replace(/^./, (c) => c.toUpperCase()), muscle: guessMuscle(q.value) });
      });
    },
  });
}

export async function exerciseHistory(name) {
  const hist = buildHistory(await getSessions()).get(exerciseKey(name)) || [];
  const rows = [...hist].reverse().slice(0, 20);
  await modal({
    title: name, size: 'wide',
    body: String(rows.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Fecha</th><th>Series</th><th class="r">Máx.</th><th class="r">1RM est.</th><th class="r">Volumen</th></tr></thead><tbody>
      ${rows.map((e) => html`<tr><td>${fmtDate(e.date)}</td><td class="small">${e.sets.map((x) => `${x.weight != null ? fmt(x.weight, 1) : 'PC'}×${x.reps}`).join(', ')}</td><td class="r">${e.topWeight ? fmt(e.topWeight, 1) : '—'}</td><td class="r">${e.bestE1rm ? fmt(e.bestE1rm, 1) : '—'}</td><td class="r">${fmt(e.volume)}</td></tr>`)}</tbody></table></div>`
      : html`<p class="muted">Sin registros previos.</p>`),
    actions: [{ label: 'Cerrar' }],
  });
}

async function finishSession(s, ctx) {
  const pending = s.exercises.reduce((a, e) => a + e.sets.filter((x) => !x.done && x.type !== 'warmup').length, 0);
  const done = s.exercises.reduce((a, e) => a + e.sets.filter((x) => x.done).length, 0);
  if (!done) return toast('Marca al menos una serie como hecha antes de terminar', 'warn');
  const r = await modal({
    title: 'Terminar entrenamiento',
    body: String(html`<form class="stack">
      ${pending ? html`<div class="notice warn">${icon('alert', 18)}<div>Quedan <b>${pending}</b> series sin marcar. Puedes guardarlo como <b>incompleto</b>: quedará registrado igualmente.</div></div>` : html`<div class="notice good">${icon('check', 18)}<div>¡Todas las series completadas!</div></div>`}
      ${selectField({ label: 'Estado', name: 'status', value: pending ? 'incomplete' : 'completed', options: [['completed', 'Completado'], ['incomplete', 'Incompleto']] })}
      ${field({ label: 'Esfuerzo percibido de la sesión (RPE 1-10)', name: 'rpe', numeric: true, value: s.sessionRpe ?? '', placeholder: 'Ej. 8' })}
      <label class="field"><span>Notas</span><textarea name="notes" rows="3" placeholder="¿Cómo te has sentido?">${esc(s.notes || '')}</textarea></label></form>`),
    actions: [{ label: 'Seguir entrenando' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => ({ status: form.status.value, rpe: num(form.rpe.value), notes: form.notes.value.trim() }) }],
  });
  if (!r) return;
  const session = {
    ...s, id: s.editingId || s.id, status: r.status, sessionRpe: r.rpe, notes: r.notes, endedAt: s.editingId ? s.endedAt : Date.now(),
    exercises: s.exercises.map((e) => ({ uid: e.uid, exerciseId: e.exerciseId, name: e.name, muscle: e.muscle, supersetGroup: e.supersetGroup, substitutedFrom: e.substitutedFrom || null, rest: e.rest, repsTarget: e.repsTarget, notes: e.notes, sets: e.sets.map(({ id, type, weight, reps, rir, rpe, done: d }) => ({ id, type, weight, reps, rir, rpe, done: d })) })),
  };
  delete session.editingId;
  const prev = (await getSessions()).filter((x) => x.id !== session.id && (x.date < session.date || (x.date === session.date && (x.startedAt || 0) < session.startedAt)));
  await db.put('sessions', session);
  await kv.del('activeSession');
  stopRest();
  const prs = detectNewPRs(session, prev);
  await modal({
    title: prs.length ? '¡Nuevos récords! 🏆' : 'Entrenamiento guardado',
    body: String(html`<div class="stack"><div class="grid g-3" style="grid-template-columns:repeat(3,1fr)">
      <div class="card tight center"><div class="kpi-label">Duración</div><div class="mid">${durationStr((session.endedAt || Date.now()) - session.startedAt)}</div></div>
      <div class="card tight center"><div class="kpi-label">Series</div><div class="mid">${sessionSets(session)}</div></div>
      <div class="card tight center"><div class="kpi-label">Volumen</div><div class="mid">${fmt(sessionVolume(session))} kg</div></div></div>
      ${prs.length ? html`<div class="list">${prs.map((p) => html`<div class="item"><span class="ico" style="background:var(--warn-soft);color:var(--warn)">${icon('trophy', 18)}</span><div class="grow"><div class="t">${p.name}</div><div class="s">${p.type}: ${p.value} (antes ${p.prev})</div></div></div>`)}</div>` : html`<p class="muted small">Sigue así. Revisa tu progreso en Estadísticas.</p>`}</div>`),
    actions: [{ label: 'Cerrar', kind: 'btn-primary' }],
  });
  ctx.rerender();
}
