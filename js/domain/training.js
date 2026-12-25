// Lógica de entrenamiento: historial por ejercicio, récords, volumen, tendencias y progresión.
import { db } from '../core/db.js';
import { avg, sortBy, diffDays, weekdayIdx, rangeDates, fmt, maxOf, minOf, num } from '../core/utils.js';
import { e1rm, linreg } from './calc.js';
import { exerciseKey, isCompoundLower } from './exercises.js';

export async function getSessions() {
  return sortBy(await db.getAll('sessions'), (s) => s.date + (s.startedAt || ''));
}
export const workSets = (ex) => (ex.sets || []).filter((s) => s.done && s.type !== 'warmup' && (s.reps || 0) > 0);
export const setVolume = (s) => (s.weight || 0) * (s.reps || 0);
export const exerciseVolume = (ex) => workSets(ex).reduce((a, s) => a + setVolume(s), 0);
export const sessionVolume = (s) => (s.exercises || []).reduce((a, ex) => a + exerciseVolume(ex), 0);
export const sessionSets = (s) => (s.exercises || []).reduce((a, ex) => a + workSets(ex).filter((x) => x.type !== 'drop').length, 0);
export function sessionCompletion(s) {
  let planned = 0, done = 0;
  for (const ex of s.exercises || []) for (const st of ex.sets || []) { if (st.type === 'warmup') continue; planned++; if (st.done) done++; }
  return planned ? done / planned : 0;
}

/** Historial por ejercicio: Map(clave -> [{date, sets, topWeight, bestE1rm, volume, ...}]) */
export function buildHistory(sessions) {
  const map = new Map();
  for (const s of sortBy(sessions, (x) => x.date + (x.startedAt || ''))) {
    for (const ex of s.exercises || []) {
      const sets = workSets(ex);
      if (!sets.length) continue;
      const key = exerciseKey(ex.name);
      let best = null, bestSet = null;
      for (const st of sets) { const v = e1rm(st.weight, st.reps, st.rir); if (v != null && (best == null || v > best)) { best = v; bestSet = st; } }
      const entry = {
        date: s.date, sessionId: s.id, name: ex.name, muscle: ex.muscle, sets,
        topWeight: maxOf(sets.map((x) => x.weight)), topReps: maxOf(sets.map((x) => x.reps)),
        bestE1rm: best, bestSet, volume: sets.reduce((a, x) => a + setVolume(x), 0), totalReps: sets.reduce((a, x) => a + (x.reps || 0), 0),
        avgRir: avg(sets.map((x) => x.rir)), avgRpe: avg(sets.map((x) => x.rpe)),
      };
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
  }
  return map;
}
/** Última sesión de un ejercicio (todas las series, incluidas calentamiento), para precargar el registro. */
export function lastExerciseLog(sessions, name, beforeSessionId = null) {
  const key = exerciseKey(name);
  const sorted = sortBy(sessions, (x) => x.date + (x.startedAt || ''), -1);
  for (const s of sorted) {
    if (s.id === beforeSessionId) continue;
    const ex = (s.exercises || []).find((e) => exerciseKey(e.name) === key && (e.sets || []).some((x) => x.done));
    if (ex) return { date: s.date, sets: ex.sets.filter((x) => x.done), notes: ex.notes };
  }
  return null;
}

/** Récords personales por ejercicio. */
export function personalRecords(history) {
  const out = [];
  for (const [key, entries] of history) {
    const rec = { key, name: entries[entries.length - 1].name, muscle: entries[entries.length - 1].muscle, maxWeight: null, maxE1rm: null, maxVolume: null, maxReps: null };
    for (const e of entries) {
      for (const s of e.sets) {
        if (s.weight && (!rec.maxWeight || s.weight > rec.maxWeight.v || (s.weight === rec.maxWeight.v && s.reps > rec.maxWeight.reps))) rec.maxWeight = { v: s.weight, reps: s.reps, date: e.date };
        if (!s.weight && (!rec.maxReps || s.reps > rec.maxReps.v)) rec.maxReps = { v: s.reps, date: e.date };
      }
      if (e.bestE1rm && (!rec.maxE1rm || e.bestE1rm > rec.maxE1rm.v)) rec.maxE1rm = { v: e.bestE1rm, date: e.date, w: e.bestSet?.weight, r: e.bestSet?.reps };
      if (e.volume && (!rec.maxVolume || e.volume > rec.maxVolume.v)) rec.maxVolume = { v: e.volume, date: e.date };
    }
    rec.lastDate = entries[entries.length - 1].date;
    out.push(rec);
  }
  return out;
}
/** Récords nuevos logrados en una sesión respecto al historial anterior. */
export function detectNewPRs(session, previousSessions) {
  const prev = personalRecords(buildHistory(previousSessions.filter((s) => s.id !== session.id)));
  const prevMap = new Map(prev.map((r) => [r.key, r]));
  const now = buildHistory([session]);
  const prs = [];
  for (const [key, [e]] of now) {
    const p = prevMap.get(key);
    if (!p) continue; // primera vez: no se considera récord
    if (e.bestE1rm && p.maxE1rm && e.bestE1rm > p.maxE1rm.v + 0.05) prs.push({ name: e.name, type: '1RM estimada', value: `${fmt(e.bestE1rm, 1)} kg`, prev: `${fmt(p.maxE1rm.v, 1)} kg` });
    if (e.topWeight && p.maxWeight && e.topWeight > p.maxWeight.v) prs.push({ name: e.name, type: 'Peso máximo', value: `${fmt(e.topWeight, 1)} kg`, prev: `${fmt(p.maxWeight.v, 1)} kg` });
    if (e.volume && p.maxVolume && e.volume > p.maxVolume.v) prs.push({ name: e.name, type: 'Volumen', value: `${fmt(e.volume)} kg`, prev: `${fmt(p.maxVolume.v)} kg` });
  }
  return prs;
}

export function setsByMuscle(sessions, from, to) {
  const m = new Map();
  for (const s of sessions) {
    if (s.date < from || s.date > to) continue;
    for (const ex of s.exercises || []) {
      const n = workSets(ex).filter((x) => x.type !== 'drop').length;
      if (n) m.set(ex.muscle || 'Otro', (m.get(ex.muscle || 'Otro') || 0) + n);
    }
  }
  return m;
}
export function muscleSessions(sessions, from, to) {
  const m = new Map();
  for (const s of sessions) {
    if (s.date < from || s.date > to) continue;
    const muscles = new Set((s.exercises || []).filter((ex) => workSets(ex).length).map((ex) => ex.muscle || 'Otro'));
    for (const mu of muscles) m.set(mu, (m.get(mu) || 0) + 1);
  }
  return m;
}

/* ---------------- Tendencia y progresión ---------------- */
export function trendForExercise(entries) {
  // Ejercicios con carga → 1RM estimado; con peso corporal (sin kg) → repeticiones de la mejor serie
  let pts = entries.filter((e) => e.bestE1rm).map((e) => ({ date: e.date, v: e.bestE1rm }));
  let metric = 'e1rm';
  if (pts.length < 3) { const r = entries.filter((e) => e.topReps).map((e) => ({ date: e.date, v: e.topReps })); if (r.length >= 3) { pts = r; metric = 'reps'; } }
  if (pts.length < 3) return { status: 'insufficient', n: pts.length };
  const recent = pts.slice(-8);
  const lr = linreg(recent.map((p) => ({ x: diffDays(recent[0].date, p.date), y: p.v })));
  const mean = avg(recent.map((p) => p.v));
  const pctWeek = lr ? ((lr.slope * 7) / mean) * 100 : 0;
  const ys = pts.map((p) => p.v);
  const last = ys[ys.length - 1];
  const prevBest = Math.max(...ys.slice(0, -1));
  const prevAvg = avg(ys.slice(-4, -1));
  const lastDelta = ((last - prevAvg) / prevAvg) * 100;
  const last3 = ys.slice(-3), before3 = ys.slice(-6, -3);
  const persistentDown = before3.length === 3 && avg(last3) < avg(before3) * 0.97 && last3.every((v) => v < avg(before3) * 0.995);
  let runMax = -Infinity, lastPrIdx = 0;
  ys.forEach((v, i) => { if (v > runMax + 0.01) { runMax = v; lastPrIdx = i; } });
  const sincePR = ys.length - 1 - lastPrIdx;
  const daysSincePR = diffDays(pts[lastPrIdx].date, pts[pts.length - 1].date);
  let status;
  if (persistentDown) status = 'down';
  else if (lastDelta < -4) status = 'dip';
  else if (last > prevBest + 0.01 || pctWeek > 0.4) status = 'up';
  else if (sincePR >= 4 && daysSincePR >= 21) status = 'stagnant';
  else status = 'stable';
  const dropPct = before3.length === 3 ? ((avg(last3) - avg(before3)) / avg(before3)) * 100 : null; // últimas 3 sesiones frente a las 3 anteriores
  return { status, metric, pctWeek, lastDelta, dropPct, sincePR, daysSincePR, n: pts.length, last, best: Math.max(...ys) };
}
export function parseRepRange(t) {
  if (t == null) return null;
  const s = String(t);
  const nums = (s.match(/\d+/g) || []).map(Number).filter((n) => n > 0 && n < 100);
  if (!nums.length || /amrap|fallo|seg|\bs\b|min/i.test(s)) return null;
  return [Math.min(...nums), Math.max(...nums)];
}
/**
 * Recomendación orientativa de progresión.
 * entries: historial del ejercicio; plan: ejercicio de la rutina (opcional); ctx: { recoveryLow, sleepLow }
 */
export function progressionAdvice(name, entries, plan, ctx = {}) {
  const last = entries?.[entries.length - 1];
  if (!last) return { kind: 'info', text: 'Sin registros previos: elige un peso con el que te queden 2-3 repeticiones en reserva (RIR 2-3).' };
  const trend = trendForExercise(entries);
  const range = parseRepRange(plan?.repsTarget);
  const top = last.topWeight || 0;
  const topSets = last.sets.filter((s) => (s.weight || 0) === top);
  const minReps = minOf(topSets.map((s) => s.reps)) || 0;
  const rir = avg(last.sets.map((s) => (s.rir != null ? s.rir : s.rpe != null ? 10 - s.rpe : null)));
  const inc = isCompoundLower(name) ? 5 : top >= 20 ? 2.5 : 2;
  const recNote = ctx.recoveryLow ? ' Tu recuperación o sueño recientes son bajos: ajusta según cómo te encuentres.' : '';
  if (trend.status === 'down') {
    return { kind: 'bad', text: `Rendimiento por debajo de lo habitual en las últimas 3 sesiones (${fmt(trend.dropPct, 1)} % respecto a las 3 anteriores). Antes de subir carga revisa sueño, estrés y alimentación; valora una semana de descarga (≈−10 % de carga y −30-40 % de series).${recNote}` };
  }
  if (trend.status === 'dip') {
    return { kind: 'info', text: `La última sesión fue un ${fmt(Math.abs(trend.lastDelta), 1)} % peor que la media reciente. Una bajada puntual es normal (descanso, estrés, comida) y no se considera retroceso: repite el mismo objetivo.` };
  }
  if (range && top && minReps >= range[1] && (rir == null || rir >= 1)) {
    return { kind: 'good', text: `Completaste ${range[1]} repeticiones en todas las series con ${fmt(top, 1)} kg${rir != null ? ` (RIR medio ${fmt(rir, 1)})` : ''}. Prueba ${fmt(top + inc, 1)} kg buscando ${range[0]} repeticiones.${recNote}` };
  }
  if (!range && top && rir != null && rir >= 3) {
    return { kind: 'good', text: `RIR medio alto (${fmt(rir, 1)}): hay margen para subir a ${fmt(top + inc, 1)} kg.${recNote}` };
  }
  if (range && minReps < range[0]) {
    return rir != null && rir <= 0.5
      ? { kind: 'warn', text: `No llegaste a ${range[0]} repeticiones yendo al fallo con ${fmt(top, 1)} kg. Mantén el peso; si se repite dos sesiones, baja un 5-10 %.` }
      : { kind: 'info', text: `Mantén ${fmt(top, 1)} kg y busca completar al menos ${range[0]} repeticiones en todas las series.` };
  }
  if (trend.status === 'stagnant') {
    return { kind: 'warn', text: `Sin mejorar tu mejor marca en ${trend.sincePR} sesiones (${Math.round(trend.daysSincePR / 7)} semanas). Opciones: cambiar el rango de repeticiones, añadir una serie, ajustar el descanso o probar una variante.` };
  }
  if (range && top) return { kind: 'info', text: `Doble progresión: mantén ${fmt(top, 1)} kg y suma 1 repetición por serie hasta llegar a ${range[1]}; entonces sube ${fmt(inc, 1)} kg.` };
  return { kind: 'info', text: top ? `Mantén ${fmt(top, 1)} kg e intenta superar las repeticiones de la última sesión.` : 'Intenta superar las repeticiones de la última sesión.' };
}

/* ---------------- Planificación ---------------- */
export function trainingWeekdays(routine, profile) {
  if (!routine) return profile?.trainingDays || [];
  if (routine.scheduleMode === 'rotation') return profile?.trainingDays || [];
  return [...new Set((routine.days || []).flatMap((d) => d.weekdays || []))];
}
export function isTrainingDay(routine, profile, date) {
  return trainingWeekdays(routine, profile).includes(weekdayIdx(date));
}
/** Día de rutina previsto para una fecha. En modo rotación, el siguiente al último realizado. */
export function scheduledDay(routine, profile, date, sessions = []) {
  if (!routine?.days?.length) return null;
  if (routine.scheduleMode === 'rotation') {
    if (!isTrainingDay(routine, profile, date)) return null;
    const done = sortBy(sessions.filter((s) => s.routineId === routine.id && s.date < date), (s) => s.date + (s.startedAt || ''));
    const last = done[done.length - 1];
    const idx = last ? routine.days.findIndex((d) => d.id === last.dayId) : -1;
    return routine.days[(idx + 1) % routine.days.length];
  }
  const wd = weekdayIdx(date);
  return routine.days.find((d) => (d.weekdays || []).includes(wd)) || null;
}
export function plannedDates(routine, profile, from, to, skip = new Set()) {
  const wds = trainingWeekdays(routine, profile);
  return rangeDates(from, to).filter((d) => wds.includes(weekdayIdx(d)) && !skip.has(d));
}
export function newSetFromPlan(type = 'normal', plan = {}) {
  return { type, weight: null, reps: null, rir: null, rpe: null, done: false, targetReps: plan.repsTarget || null, targetWeight: num(plan.weight) };
}
