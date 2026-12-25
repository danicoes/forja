// Asistente: análisis conjunto de entrenamiento, nutrición y evolución física.
// Motor de reglas local y transparente: cada recomendación indica los datos en que se basa.
// Nunca modifica rutinas ni dietas, y no realiza diagnósticos médicos.
import { db } from '../core/db.js';
import { today, addDays, diffDays, avg, fmt, sortBy, fmtDate, rangeDates, normalize, weekdayIdx } from '../core/utils.js';
import { getProfile, getActiveRoutine, getActiveDiet, getCircumstances, vacationDaysSet, currentWeight } from './store.js';
import { getSessions, buildHistory, trendForExercise, plannedDates, sessionCompletion, trainingWeekdays } from './training.js';
import { targetsFor, dietAdherence } from './nutrition.js';
import { foodsMap } from './foods.js';
import { weightTrend, interpretWeightRate, etaWeeks, movingAverage, MEASURE_NOISE } from './calc.js';
import { GOALS } from './constants.js';

const INJURY_MAP = [
  [/hombro|manguito|deltoid/, ['Hombros', 'Pecho']], [/rodilla|menisco|ligamento cruzado|rotul/, ['Cuádriceps', 'Isquiotibiales', 'Glúteos']],
  [/lumbar|espalda baja|hernia|ciatic/, ['Lumbares', 'Espalda', 'Isquiotibiales']], [/espalda|dorsal/, ['Espalda']], [/codo|epicondil|epitrocle/, ['Bíceps', 'Tríceps', 'Antebrazos']],
  [/muneca|mano/, ['Antebrazos', 'Bíceps', 'Pecho']], [/tobillo|aquiles|pie/, ['Gemelos', 'Cuádriceps']], [/cadera|pubalgia|ingle/, ['Glúteos', 'Aductores', 'Isquiotibiales']],
  [/cuello|cervical/, ['Trapecio', 'Hombros']], [/pecho|pectoral/, ['Pecho']],
];

export async function gatherContext() {
  const [profile, routine, diet, sessions, measurements, circ, foods, days] = await Promise.all([
    getProfile(), getActiveRoutine(), getActiveDiet(), getSessions(), db.getAll('measurements'), getCircumstances(), foodsMap(), db.getAll('days'),
  ]);
  return { profile, routine, diet, sessions, measurements: sortBy(measurements, (m) => m.date), circ, foods, days, today: today() };
}

/** Métricas compartidas por el asistente, el panel y los informes. */
export async function computeMetrics(ctx) {
  const t = ctx.today;
  const vac = vacationDaysSet(ctx.circ);
  const m = { vacation: vac.has(t) };
  // Entrenamiento
  const hist = buildHistory(ctx.sessions);
  const recentKeys = [...hist.entries()].filter(([, e]) => diffDays(e[e.length - 1].date, t) <= 60);
  m.exercises = recentKeys.map(([key, entries]) => ({ key, name: entries[entries.length - 1].name, entries, trend: trendForExercise(entries) }));
  m.stagnant = m.exercises.filter((e) => e.trend.status === 'stagnant');
  m.declining = m.exercises.filter((e) => e.trend.status === 'down');
  m.dips = m.exercises.filter((e) => e.trend.status === 'dip');
  m.improving = m.exercises.filter((e) => e.trend.status === 'up');
  m.strengthChanges = m.exercises.map((e) => {
    const recent = e.entries.filter((x) => diffDays(x.date, t) <= 56 && x.bestE1rm);
    if (recent.length < 2) return null;
    const a = recent[0].bestE1rm, b = recent[recent.length - 1].bestE1rm;
    return { name: e.name, from: a, to: b, pct: ((b - a) / a) * 100, fromDate: recent[0].date, toDate: recent[recent.length - 1].date };
  }).filter(Boolean);
  // Constancia (4 semanas)
  const from28 = addDays(t, -27);
  const planned = plannedDates(ctx.routine, ctx.profile, from28, t, vac);
  const done = ctx.sessions.filter((s) => s.date >= from28 && s.date <= t);
  m.training = { planned: planned.length, done: done.length, pct: planned.length ? Math.min(100, (done.length / planned.length) * 100) : null, incomplete: done.filter((s) => s.status === 'incomplete' || sessionCompletion(s) < 0.8).length };
  const lastS = ctx.sessions[ctx.sessions.length - 1];
  m.daysSinceWorkout = lastS ? diffDays(lastS.date, t) : null;
  m.avgSessionRpe = avg(done.slice(-6).map((s) => s.sessionRpe));
  // Nutrición (últimos 7 días con registros)
  const from7 = addDays(t, -6);
  const diary = await db.range('diary', 'date', from7, t);
  const byDay = new Map();
  for (const e of diary) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  const loggedDays = [...byDay.keys()].filter((d) => d < t || byDay.get(d).length >= 3).sort();
  const dayStats = [];
  for (const d of loggedDays) {
    const ents = byDay.get(d);
    const tot = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    for (const e of ents) for (const k of Object.keys(tot)) tot[k] += e.nutrients?.[k] || 0;
    const tg = await targetsFor(d, { profile: ctx.profile, routine: ctx.routine, diet: ctx.diet, foods: ctx.foods });
    dayStats.push({ date: d, ...tot, target: tg });
  }
  m.nutrition = {
    days: dayStats.length,
    avgKcal: avg(dayStats.map((d) => d.kcal)), avgProtein: avg(dayStats.map((d) => d.protein)), avgCarbs: avg(dayStats.map((d) => d.carbs)), avgFat: avg(dayStats.map((d) => d.fat)),
    avgTargetKcal: avg(dayStats.map((d) => d.target.kcal)), avgTargetProtein: avg(dayStats.map((d) => d.target.protein)),
    proteinLowDays: dayStats.filter((d) => d.target.protein && d.protein < d.target.protein * 0.9).length,
    kcalOffDays: dayStats.filter((d) => d.target.kcal && Math.abs(d.kcal - d.target.kcal) > d.target.kcal * 0.1).length,
    source: dayStats[0]?.target.source,
  };
  m.dietAdherence = ctx.diet ? await dietAdherence(addDays(t, -13), t, { diet: ctx.diet, routine: ctx.routine, profile: ctx.profile }) : null;
  // Peso y composición
  const weights = ctx.measurements.filter((x) => x.weight != null);
  m.weightTrend = weightTrend(weights, 28);
  m.weightRate = m.weightTrend && !m.weightTrend.insufficient ? interpretWeightRate(ctx.profile?.goal, m.weightTrend.pctWeek) : null;
  const ma = movingAverage(weights.map((w) => ({ date: w.date, y: w.weight })), 7);
  m.weightAvg = ma.length ? ma[ma.length - 1].y : (await currentWeight())?.value ?? null;
  m.weightLast = weights.length ? weights[weights.length - 1] : null;
  const w14 = weights.filter((x) => diffDays(x.date, t) <= 14);
  m.weightChange14 = w14.length >= 2 ? w14[w14.length - 1].weight - w14[0].weight : null;
  m.eta = ctx.profile?.targetWeight && m.weightTrend && !m.weightTrend.insufficient ? etaWeeks(m.weightAvg, ctx.profile.targetWeight, m.weightTrend.kgWeek) : null;
  // Composición: último registro vs uno de hace ≥ 21 días
  const comp = ctx.measurements.filter((x) => x.waist != null || x.bodyFat != null || x.muscleMass != null);
  if (comp.length >= 2) {
    const last = comp[comp.length - 1];
    const ref = [...comp].reverse().find((x) => diffDays(x.date, last.date) >= 21) || comp[0];
    if (ref !== last) m.composition = { last, ref };
  }
  // Recuperación (14 días)
  const well = ctx.measurements.filter((x) => diffDays(x.date, t) <= 14);
  m.recovery = {
    sleep: avg(well.map((x) => x.sleep)) ?? ctx.profile?.sleepHours ?? null,
    sleepFromProfile: !well.some((x) => x.sleep != null),
    recovery: avg(well.map((x) => x.recovery)), energy: avg(well.map((x) => x.energy)),
    hr: avg(well.map((x) => x.restingHR)), hrBase: avg(ctx.measurements.filter((x) => diffDays(x.date, t) > 14 && diffDays(x.date, t) <= 60).map((x) => x.restingHR)),
  };
  m.recoveryLow = (m.recovery.sleep != null && m.recovery.sleep < 6.5) || (m.recovery.recovery != null && m.recovery.recovery <= 2.5) || (m.recovery.energy != null && m.recovery.energy <= 2.5);
  return m;
}

const pct = (v) => `${fmt(v, 0)} %`;
export function buildInsights(ctx, m) {
  const out = [];
  const add = (area, level, title, text, basis = [], action = null) => out.push({ area, level, title, text, basis, action });
  const goal = ctx.profile?.goal || 'maintain';
  if (!ctx.profile) add('Perfil', 'info', 'Completa tu perfil', 'Con tu edad, altura, peso, objetivo y nivel de actividad las estimaciones y recomendaciones serán personalizadas.', [], { label: 'Ir al perfil', href: '#/ajustes' });

  // Circunstancias
  if (m.vacation) add('Circunstancias', 'info', 'Modo vacaciones activo', 'Durante las vacaciones no se contabilizan los entrenamientos ni las comidas no registradas como falta de constancia.', ['Periodo de vacaciones definido en el asistente']);
  const activeInjuries = (ctx.circ.injuries || []).filter((i) => i.active !== false && (!i.to || i.to >= ctx.today));
  for (const inj of activeInjuries) {
    const n = normalize(inj.area + ' ' + (inj.note || ''));
    const muscles = new Set(INJURY_MAP.filter(([re]) => re.test(n)).flatMap(([, ms]) => ms));
    const affected = (ctx.routine?.days || []).flatMap((d) => d.exercises.filter((e) => muscles.has(e.muscle)).map((e) => `${e.name} (${d.name})`));
    add('Circunstancias', 'warning', `Lesión o molestia: ${inj.area}`,
      `Evita el dolor y consulta con un profesional sanitario. ${affected.length ? 'Revisa estos ejercicios de tu rutina; puedes sustituirlos por sus alternativas durante el entrenamiento.' : 'No se han encontrado ejercicios directamente relacionados en tu rutina activa.'} La app no modificará tu rutina sin tu permiso.`,
      [`Registrada desde ${fmtDate(inj.from)}${inj.note ? ': ' + inj.note : ''}`, ...affected.slice(0, 6)], { label: 'Revisar rutina', href: '#/rutinas' });
  }
  const availDays = (ctx.profile?.trainingDays || []).length;
  const routineDays = ctx.routine ? (ctx.routine.scheduleMode === 'rotation' ? ctx.routine.days.length : trainingWeekdays(ctx.routine, ctx.profile).length) : 0;
  if (ctx.routine && availDays && ctx.routine.scheduleMode !== 'rotation' && routineDays > availDays) {
    add('Circunstancias', 'warning', 'Tu rutina tiene más días de los que tienes disponibles',
      `Has indicado ${availDays} días disponibles y tu rutina programa ${routineDays}. Puedes reorganizar los días, pasar la rutina a modo rotación o combinar sesiones.`, [`Días disponibles en el perfil: ${availDays}`, `Días programados en «${ctx.routine.name}»: ${routineDays}`], { label: 'Reorganizar rutina', href: '#/rutinas' });
  }

  // Entrenamiento
  if (m.improving.length || m.strengthChanges.some((c) => c.pct > 3)) {
    const best = m.strengthChanges.filter((c) => c.pct > 2).sort((a, b) => b.pct - a.pct).slice(0, 4);
    if (best.length) add('Entrenamiento', 'positive', 'Mejoras de fuerza', `Tu 1RM estimada ha mejorado en ${best.length} ejercicio(s) durante las últimas 8 semanas.`, best.map((c) => `${c.name}: ${fmt(c.from, 1)} → ${fmt(c.to, 1)} kg (${c.pct > 0 ? '+' : ''}${fmt(c.pct, 1)} %)`));
  }
  if (m.stagnant.length) {
    add('Entrenamiento', 'warning', `Estancamiento en ${m.stagnant.length} ejercicio(s)`,
      'Llevas varias sesiones sin superar tu mejor marca. Puedes variar el rango de repeticiones, añadir una serie, revisar descansos o probar una variante. Antes, comprueba sueño y alimentación.',
      m.stagnant.slice(0, 5).map((e) => `${e.name}: ${e.trend.sincePR} sesiones (${Math.round(e.trend.daysSincePR / 7)} sem.) sin récord; ${e.trend.metric === 'reps' ? `mejor marca en una serie: ${fmt(e.trend.best)}` : `mejor 1RM est. ${fmt(e.trend.best, 1)} kg`}`), { label: 'Ver rendimiento', href: '#/estadisticas' });
  }
  if (m.declining.length) {
    add('Entrenamiento', 'alert', 'Disminución persistente del rendimiento',
      'El rendimiento ha bajado de forma sostenida (no puntual) en algunos ejercicios. Suele relacionarse con fatiga acumulada, falta de sueño o de energía.',
      m.declining.slice(0, 5).map((e) => `${e.name}: media de las 3 últimas sesiones ${fmt(e.trend.dropPct, 1)} % frente a las 3 anteriores`), { label: 'Ver rendimiento', href: '#/estadisticas' });
  }
  if (m.dips.length && !m.declining.length) {
    add('Entrenamiento', 'info', 'Bajadas puntuales (no son retroceso)', 'En la última sesión rendiste algo menos en algunos ejercicios. Un mal día es normal; solo se considerará un descenso real si se mantiene varias sesiones.', m.dips.slice(0, 4).map((e) => `${e.name}: ${fmt(e.trend.lastDelta, 1)} % frente a la media reciente`));
  }
  // Recuperación
  const recBasis = [];
  if (m.recovery.sleep != null) recBasis.push(`Sueño medio: ${fmt(m.recovery.sleep, 1)} h${m.recovery.sleepFromProfile ? ' (dato del perfil)' : ' (últimos 14 días)'}`);
  if (m.recovery.recovery != null) recBasis.push(`Recuperación media: ${fmt(m.recovery.recovery, 1)}/5`);
  if (m.recovery.energy != null) recBasis.push(`Energía media: ${fmt(m.recovery.energy, 1)}/5`);
  if (m.recovery.hr != null && m.recovery.hrBase != null && m.recovery.hr - m.recovery.hrBase >= 5) recBasis.push(`FC en reposo: ${fmt(m.recovery.hr)} lpm (base ${fmt(m.recovery.hrBase)} lpm)`);
  if (m.recoveryLow || (m.declining.length && recBasis.length)) {
    add('Recuperación', m.declining.length && m.recoveryLow ? 'alert' : 'warning', 'Posible falta de recuperación',
      `${m.declining.length ? 'El descenso de rendimiento coincide con indicadores de recuperación bajos. ' : ''}Prioriza dormir 7-9 h, gestiona el volumen y valora una semana de descarga si persiste. Si notas síntomas inusuales, consulta a un profesional.`, recBasis);
  }
  // Nutrición
  const n = m.nutrition;
  if (n.days < 4) {
    add('Nutrición', 'info', 'Registro nutricional incompleto', `Solo hay ${n.days} día(s) con registros en la última semana. Con al menos 4-5 días el análisis de calorías y proteína es más fiable.`, [], { label: 'Ir al diario', href: '#/nutricion' });
  }
  if (n.days >= 3 && n.avgTargetProtein) {
    const ratio = n.avgProtein / n.avgTargetProtein;
    if (ratio < 0.85) add('Nutrición', 'warning', 'Proteína por debajo del objetivo', `Tu ingesta media de proteína está un ${fmt((1 - ratio) * 100, 0)} % por debajo del objetivo establecido.`, [`Media: ${fmt(n.avgProtein)} g/día · objetivo ${fmt(n.avgTargetProtein)} g`, `${n.proteinLowDays} de ${n.days} días por debajo del 90 %`, `Objetivo: ${n.source === 'manual' ? 'manual' : n.source === 'diet' ? 'según tu dieta' : 'estimación automática'}`]);
    else if (ratio >= 0.95) add('Nutrición', 'positive', 'Proteína en objetivo', 'Estás cubriendo tu objetivo de proteína de forma constante.', [`Media: ${fmt(n.avgProtein)} g/día · objetivo ${fmt(n.avgTargetProtein)} g`]);
  }
  if (n.days >= 3 && n.avgTargetKcal) {
    const dev = ((n.avgKcal - n.avgTargetKcal) / n.avgTargetKcal) * 100;
    if (Math.abs(dev) > 10) {
      const coherent = (dev < 0 && goal === 'lose') || (dev > 0 && goal === 'gain');
      add('Nutrición', coherent ? 'info' : 'warning', `Calorías ${dev > 0 ? 'por encima' : 'por debajo'} del objetivo`,
        `De media consumes un ${fmt(Math.abs(dev), 0)} % ${dev > 0 ? 'más' : 'menos'} de lo previsto.${coherent ? ' La dirección coincide con tu objetivo, pero conviene ajustarte a lo planificado para que la progresión sea predecible.' : ' Esto puede alejarte de tu objetivo de ' + GOALS[goal].toLowerCase() + '.'}`,
        [`Media: ${fmt(n.avgKcal)} kcal/día · objetivo ${fmt(n.avgTargetKcal)} kcal`, `${n.kcalOffDays} de ${n.days} días fuera de ±10 %`]);
    } else add('Nutrición', 'positive', 'Calorías alineadas con el objetivo', 'Tu ingesta media está dentro de ±10 % del objetivo.', [`Media: ${fmt(n.avgKcal)} kcal/día · objetivo ${fmt(n.avgTargetKcal)} kcal`]);
  }
  if (m.dietAdherence) {
    const a = m.dietAdherence;
    if (a.pct < 70) add('Constancia', 'warning', 'Adherencia a la dieta mejorable', `Has marcado como realizadas el ${pct(a.pct)} de las comidas planificadas en 14 días.`, [`${a.done} de ${a.planned} comidas registradas`], { label: 'Ver dieta', href: '#/dieta' });
    else if (a.pct >= 85) add('Constancia', 'positive', 'Buena adherencia a la dieta', `${pct(a.pct)} de las comidas planificadas registradas en 14 días.`, [`${a.done} de ${a.planned} comidas`]);
  }
  // Constancia de entrenamiento
  if (m.training.planned >= 4 && !m.vacation) {
    if (m.training.pct < 70) add('Constancia', 'warning', 'Falta de constancia en el entrenamiento', `Has completado el ${pct(m.training.pct)} de los entrenamientos previstos en las últimas 4 semanas.`, [`${m.training.done} sesiones de ${m.training.planned} previstas (excluye vacaciones)`, m.daysSinceWorkout != null ? `Último entrenamiento hace ${m.daysSinceWorkout} días` : 'Sin entrenamientos registrados'], { label: 'Ir a entrenamiento', href: '#/entreno' });
    else if (m.training.pct >= 90) add('Constancia', 'positive', 'Gran constancia', `Has completado el ${pct(m.training.pct)} de los entrenamientos previstos en 4 semanas.`, [`${m.training.done} de ${m.training.planned} sesiones`]);
  }
  if (m.training.incomplete >= 3) add('Entrenamiento', 'info', 'Varias sesiones incompletas', 'Si te falta tiempo con frecuencia, valora reducir el volumen por sesión o reorganizar la rutina. Tú decides los cambios.', [`${m.training.incomplete} sesiones con menos del 80 % de series realizadas en 4 semanas`]);
  // Peso
  if (m.weightTrend && !m.weightTrend.insufficient && m.weightRate) {
    const levelMap = { good: 'positive', warn: 'warning', info: 'info', bad: 'alert' };
    add('Composición corporal', levelMap[m.weightRate.status], `Peso: ${m.weightTrend.kgWeek > 0 ? '+' : ''}${fmt(m.weightTrend.kgWeek, 2)} kg/semana`, m.weightRate.text + ' Se usa la tendencia (no el dato de un día) porque el peso diario fluctúa por líquidos, sal y glucógeno.',
      [`${m.weightTrend.n} registros en ${m.weightTrend.span} días`, `Ritmo: ${fmt(m.weightTrend.pctWeek, 2)} % del peso corporal por semana`, `Objetivo: ${GOALS[goal]}`]);
  } else if (m.weightTrend?.insufficient) {
    add('Composición corporal', 'info', 'Pocos datos de peso', 'Registra tu peso 3-4 veces por semana (en ayunas, tras ir al baño) para calcular una tendencia fiable.', [`${m.weightTrend.n} registros en las últimas 4 semanas`], { label: 'Registrar peso', href: '#/evolucion' });
  }
  if (m.weightChange14 != null && m.weightAvg && Math.abs(m.weightChange14) / m.weightAvg > 0.025) {
    add('Composición corporal', 'warning', 'Cambio de peso significativo', `El peso ha variado ${fmt(m.weightChange14, 1)} kg en 14 días (más del 2,5 %). Si no es intencionado o no se explica por cambios de dieta, revisa la ingesta y la hidratación.`, [`De ${fmt(m.weightAvg - m.weightChange14, 1)} a ${fmt(m.weightAvg, 1)} kg aprox.`]);
  }
  if (m.composition) {
    const { last, ref } = m.composition;
    const parts = [], basis = [];
    const cmp = (k, label, unit, good) => {
      if (last[k] == null || ref[k] == null) return;
      const d = last[k] - ref[k];
      basis.push(`${label}: ${fmt(ref[k], 1)} → ${fmt(last[k], 1)} ${unit} (${fmtDate(ref.date)} → ${fmtDate(last.date)})`);
      if (Math.abs(d) < MEASURE_NOISE[k]) return;
      if (good === Math.sign(d)) parts.push(`${label} ${d > 0 ? 'sube' : 'baja'} ${fmt(Math.abs(d), 1)} ${unit}`);
    };
    cmp('waist', 'Cintura', 'cm', -1);
    cmp('bodyFat', '% de grasa', 'pts', -1);
    cmp('muscleMass', 'Masa muscular', 'kg', 1);
    if (parts.length) add('Composición corporal', 'positive', 'Progreso en composición corporal', parts.join('; ') + '. Las mediciones de bioimpedancia tienen un margen de error de ±1-2 puntos: valora tendencias, no un dato aislado.', basis);
    else if (basis.length) add('Composición corporal', 'info', 'Composición corporal estable', 'Los cambios están dentro del margen de error típico de la medición. Mide siempre en condiciones similares (misma hora, hidratación y báscula).', basis);
  }
  if (m.eta != null && m.eta > 0) add('Composición corporal', 'info', 'Estimación hasta tu peso objetivo', `Al ritmo actual alcanzarías ${fmt(ctx.profile.targetWeight, 1)} kg en unas ${fmt(Math.ceil(m.eta))} semanas (≈ ${fmtDate(addDays(ctx.today, Math.round(m.eta * 7)), 'full')}). Es solo una proyección.`, [`Tendencia ${fmt(m.weightTrend.kgWeek, 2)} kg/semana`, `Peso medio actual ${fmt(m.weightAvg, 1)} kg`]);

  const order = { alert: 0, warning: 1, info: 2, positive: 3 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

export const QUESTIONS = [
  { id: 'progreso', q: '¿Estoy progresando?' },
  { id: 'proteina', q: '¿Cómo voy con la proteína?' },
  { id: 'calorias', q: '¿Cumplo mi objetivo calórico?' },
  { id: 'descarga', q: '¿Necesito una semana de descarga?' },
  { id: 'constancia', q: '¿Qué tal mi constancia?' },
  { id: 'objetivo', q: '¿Cuándo alcanzaré mi objetivo?' },
];
export function answer(id, ctx, m) {
  const goal = ctx.profile?.goal || 'maintain';
  switch (id) {
    case 'progreso': {
      const up = m.improving.length, st = m.stagnant.length, dn = m.declining.length, tot = m.exercises.length;
      if (!tot) return { text: 'Aún no hay suficientes entrenamientos registrados para valorar tu progreso. Registra al menos 3 sesiones por ejercicio.', basis: [] };
      return {
        text: `De ${tot} ejercicios con datos recientes: ${up} mejorando, ${st} estancados y ${dn} con descenso sostenido. ${m.weightRate ? 'Peso: ' + m.weightRate.text : ''}`,
        basis: m.strengthChanges.sort((a, b) => b.pct - a.pct).slice(0, 5).map((c) => `${c.name}: ${c.pct > 0 ? '+' : ''}${fmt(c.pct, 1)} % de 1RM estimada en 8 semanas`),
      };
    }
    case 'proteina': {
      const n = m.nutrition;
      if (!n.days) return { text: 'No hay registros nutricionales en los últimos 7 días.', basis: [] };
      return { text: n.avgTargetProtein ? `Media de ${fmt(n.avgProtein)} g/día frente a un objetivo de ${fmt(n.avgTargetProtein)} g (${fmt((n.avgProtein / n.avgTargetProtein) * 100)} %).` : `Media de ${fmt(n.avgProtein)} g/día. Define un objetivo para compararlo.`, basis: [`${n.days} días registrados`, `${n.proteinLowDays} días por debajo del 90 % del objetivo`, ctx.profile?.weight ? `Equivale a ${fmt(n.avgProtein / (m.weightAvg || ctx.profile.weight), 2)} g/kg de peso` : ''].filter(Boolean) };
    }
    case 'calorias': {
      const n = m.nutrition;
      if (!n.days || !n.avgTargetKcal) return { text: 'Necesito al menos unos días de registros y un objetivo calórico.', basis: [] };
      const dev = ((n.avgKcal - n.avgTargetKcal) / n.avgTargetKcal) * 100;
      return { text: `Consumes de media ${fmt(n.avgKcal)} kcal/día frente a ${fmt(n.avgTargetKcal)} kcal objetivo (${dev > 0 ? '+' : ''}${fmt(dev, 1)} %). ${Math.abs(dev) <= 10 ? 'Estás dentro de un margen razonable.' : 'Conviene acercarte al objetivo.'}`, basis: [`${n.kcalOffDays} de ${n.days} días fuera de ±10 %`] };
    }
    case 'descarga': {
      const reasons = [];
      if (m.declining.length) reasons.push(`Descenso sostenido en ${m.declining.length} ejercicio(s)`);
      if (m.recoveryLow) reasons.push('Indicadores de recuperación o sueño bajos');
      if (m.avgSessionRpe != null && m.avgSessionRpe >= 9) reasons.push(`Esfuerzo percibido medio de las sesiones muy alto (${fmt(m.avgSessionRpe, 1)}/10)`);
      if (m.stagnant.length >= 3) reasons.push(`${m.stagnant.length} ejercicios estancados`);
      return reasons.length >= 2
        ? { text: 'Hay varias señales de fatiga acumulada. Una semana de descarga (≈−10 % de carga y −30-40 % de series) podría ayudarte. Tú decides; no se cambiará la rutina automáticamente.', basis: reasons }
        : { text: reasons.length ? 'Hay alguna señal aislada, pero no suficiente para recomendar una descarga. Vigila cómo evoluciona.' : 'No se detectan señales claras de fatiga acumulada.', basis: reasons };
    }
    case 'constancia': {
      const t = m.training;
      return { text: t.planned ? `Has completado ${t.done} de ${t.planned} entrenamientos previstos en 4 semanas (${fmt(t.pct)} %).${m.dietAdherence ? ` Dieta: ${fmt(m.dietAdherence.pct)} % de comidas registradas en 14 días.` : ''}` : `Has registrado ${t.done} entrenamientos en 4 semanas. Programa días en tu rutina para medir la adherencia.`, basis: [m.daysSinceWorkout != null ? `Último entrenamiento hace ${m.daysSinceWorkout} días` : 'Sin entrenamientos'] };
    }
    case 'objetivo': {
      if (!ctx.profile?.targetWeight) return { text: 'Define un peso objetivo en tu perfil para estimar el tiempo restante.', basis: [] };
      if (m.eta == null) return { text: `Con los datos actuales no se puede estimar: ${m.weightTrend?.insufficient || !m.weightTrend ? 'faltan registros de peso' : 'la tendencia no va hacia tu objetivo'}. Objetivo: ${fmt(ctx.profile.targetWeight, 1)} kg (${GOALS[goal]}).`, basis: m.weightTrend && !m.weightTrend.insufficient ? [`Tendencia ${fmt(m.weightTrend.kgWeek, 2)} kg/semana`] : [] };
      return { text: `Al ritmo actual, unas ${fmt(Math.ceil(m.eta))} semanas (≈ ${fmtDate(addDays(ctx.today, Math.round(m.eta * 7)), 'full')}). Es una proyección que cambiará según tu evolución.`, basis: [`Peso medio actual ${fmt(m.weightAvg, 1)} kg`, `Tendencia ${fmt(m.weightTrend.kgWeek, 2)} kg/semana`] };
    }
    default: return { text: '', basis: [] };
  }
}
