// Cálculos: metabolismo, objetivos nutricionales orientativos, 1RM, regresión y tendencias.
// Todas las cifras son ESTIMACIONES con fines orientativos.
import { ACTIVITY } from './constants.js';
import { diffDays, avg, fmt, addDays } from '../core/utils.js';

export function bmr(profile, weightKg) {
  const w = weightKg ?? profile?.weight;
  const h = profile?.height, a = profile?.age;
  if (!w || !h || !a) return null;
  const mifflin = 10 * w + 6.25 * h - 5 * a + (profile.sex === 'female' ? -161 : 5);
  const lbm = profile.bodyFat ? w * (1 - profile.bodyFat / 100) : null;
  const katch = lbm ? 370 + 21.6 * lbm : null;
  return { value: mifflin, mifflin, katch, lbm };
}
export function activityFactor(profile) { return ACTIVITY.find((a) => a.id === profile?.activity)?.f || 1.55; }
export function tdee(profile, weightKg) {
  const b = bmr(profile, weightKg);
  return b ? { value: b.value * activityFactor(profile), bmr: b, factor: activityFactor(profile) } : null;
}

const GOAL_FACTORS = {
  gain: { kcal: 1.1, protein: 1.8, label: 'superávit moderado (~10 %)' },
  lose: { kcal: 0.8, protein: 2.2, label: 'déficit moderado (~20 %)' },
  recomp: { kcal: 0.95, protein: 2.2, label: 'ligero déficit (~5 %)' },
  strength: { kcal: 1.05, protein: 1.8, label: 'ligero superávit (~5 %)' },
  maintain: { kcal: 1.0, protein: 1.6, label: 'mantenimiento' },
};
/** Objetivos orientativos a partir del perfil. Nunca sustituyen a los de un profesional. */
export function autoTargets(profile, weightKg) {
  const t = tdee(profile, weightKg);
  const w = weightKg ?? profile?.weight;
  if (!t || !w) return null;
  const g = GOAL_FACTORS[profile.goal] || GOAL_FACTORS.maintain;
  const kcal = Math.round((t.value * g.kcal) / 10) * 10;
  const protein = Math.round(w * g.protein);
  let fat = Math.round(w * 0.9);
  if (fat * 9 < kcal * 0.2) fat = Math.round((kcal * 0.2) / 9);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return {
    kcal, protein, carbs, fat,
    fiber: Math.round((kcal / 1000) * 14),
    sugar: Math.round((kcal * 0.1) / 4),
    satFat: Math.round((kcal * 0.1) / 9),
    salt: 5,
    water: Math.round((w * 35) / 50) * 50,
    explain: `GET estimado ${fmt(t.value)} kcal × ${g.label}; proteína ${g.protein} g/kg; grasa ≈0,9 g/kg; resto en hidratos.`,
  };
}

/** 1RM estimada. Usa repeticiones + RIR (repeticiones efectivas). Media Epley/Brzycki hasta 10 reps. */
export function e1rm(weight, reps, rir = 0) {
  if (!weight || !reps || reps < 1) return null;
  const r = reps + (rir && rir > 0 ? Math.min(rir, 5) : 0);
  if (r > 15) return weight * (1 + 15 / 30);
  if (r === 1) return weight;
  const epley = weight * (1 + r / 30);
  if (r > 10) return epley;
  const brzycki = (weight * 36) / (37 - r);
  return (epley + brzycki) / 2;
}

export function linreg(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = avg(points.map((p) => p.x)), my = avg(points.map((p) => p.y));
  let num = 0, den = 0, ss = 0;
  for (const p of points) { num += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; ss += (p.y - my) ** 2; }
  if (!den) return { slope: 0, intercept: my, r2: 0 };
  const slope = num / den;
  const r2 = ss ? (num * num) / (den * ss) : 0;
  return { slope, intercept: my - slope * mx, r2 };
}

/** Media móvil de los últimos N días (por fecha, no por número de registros). */
export function movingAverage(points, days = 7) {
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : 1));
  return sorted.map((p) => {
    const from = addDays(p.date, -(days - 1));
    const win = sorted.filter((q) => q.date >= from && q.date <= p.date).map((q) => q.y);
    return { date: p.date, y: avg(win), n: win.length };
  });
}

/** Tendencia del peso: pendiente en kg/semana con los registros de los últimos `days` días. */
export function weightTrend(entries, days = 28) {
  const pts = entries.filter((e) => e.weight != null).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1].date;
  const recent = pts.filter((p) => diffDays(p.date, last) < days);
  if (recent.length < 4) return { insufficient: true, n: recent.length };
  const span = diffDays(recent[0].date, last);
  if (span < 10) return { insufficient: true, n: recent.length, span };
  const lr = linreg(recent.map((p) => ({ x: diffDays(recent[0].date, p.date), y: p.weight })));
  const kgWeek = lr.slope * 7;
  const ref = avg(recent.map((p) => p.weight));
  return { kgWeek, pctWeek: (kgWeek / ref) * 100, n: recent.length, span, r2: lr.r2, current: lr.intercept + lr.slope * span };
}

/** Interpreta el ritmo de cambio de peso según el objetivo (no todo aumento es negativo). */
export function interpretWeightRate(goal, pctWeek) {
  if (pctWeek == null) return null;
  const p = pctWeek;
  const r = (status, text) => ({ status, text });
  switch (goal) {
    case 'gain':
      if (p > 0.75) return r('warn', 'Subes de peso más rápido de lo habitual para ganar músculo (>0,75 %/sem). Parte del aumento puede ser grasa; valora reducir ligeramente el superávit.');
      if (p >= 0.1) return r('good', 'Ritmo de aumento adecuado para ganar masa muscular (≈0,1–0,5 %/sem).');
      if (p > -0.1) return r('info', 'Peso prácticamente estable. Si buscas ganar músculo y la fuerza no sube, puede faltar algo de energía.');
      return r('warn', 'Estás perdiendo peso aunque tu objetivo es ganar masa muscular. Revisa la ingesta calórica.');
    case 'lose':
      if (p < -1.2) return r('warn', 'Pierdes peso muy rápido (>1,2 %/sem): aumenta el riesgo de perder masa muscular y rendimiento.');
      if (p <= -0.3) return r('good', 'Ritmo de pérdida adecuado (≈0,3–1 %/sem).');
      if (p < 0.1) return r('info', 'Pérdida lenta o peso estable. Puede ser normal si estás en recomposición o hay retención de líquidos.');
      return r('warn', 'El peso está subiendo aunque tu objetivo es perder grasa. Revisa la adherencia y la ingesta.');
    case 'recomp':
      if (Math.abs(p) <= 0.3) return r('good', 'Peso estable, coherente con la recomposición. Vigila cintura y fuerza como indicadores principales.');
      return r('info', `El peso cambia ${p > 0 ? 'al alza' : 'a la baja'} (${fmt(p, 2)} %/sem). En recomposición se espera un peso bastante estable.`);
    case 'strength':
      if (p > 0.6) return r('warn', 'Subes de peso rápido; para fuerza suele bastar un ligero superávit.');
      if (p < -0.5) return r('warn', 'Pérdida de peso que podría limitar tu progreso de fuerza.');
      return r('good', 'Peso estable o ligeramente al alza: compatible con mejorar la fuerza.');
    default:
      if (Math.abs(p) <= 0.25) return r('good', 'Peso estable: dentro de lo esperado para mantenimiento.');
      return r('info', `El peso se desplaza ${fmt(p, 2)} %/sem; para mantenimiento suele buscarse un cambio menor de ±0,25 %/sem.`);
  }
}
/** Semanas estimadas hasta el peso objetivo si la tendencia va en la dirección correcta. */
export function etaWeeks(current, target, kgWeek) {
  if (current == null || target == null || kgWeek == null) return null;
  const diff = target - current;
  if (Math.abs(diff) < 0.2) return 0;
  if (Math.abs(kgWeek) < 0.03 || Math.sign(diff) !== Math.sign(kgWeek)) return null;
  const w = diff / kgWeek;
  return w > 260 ? null : w;
}
/** Dirección deseable de cada medida según el objetivo: 1 subir, -1 bajar, 0 neutra. */
export function desiredDirection(key, goal) {
  const up = { gain: ['weight', 'muscleMass', 'chest', 'bicepL', 'bicepR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'calfL', 'calfR', 'energy', 'recovery', 'sleep'], lose: ['muscleMass', 'energy', 'recovery', 'sleep'], recomp: ['muscleMass', 'chest', 'bicepL', 'bicepR', 'energy', 'recovery', 'sleep'], strength: ['muscleMass', 'energy', 'recovery', 'sleep'], maintain: ['energy', 'recovery', 'sleep'] };
  const down = { gain: ['restingHR'], lose: ['weight', 'bodyFat', 'fatMass', 'waist', 'abdomen', 'hip', 'restingHR'], recomp: ['bodyFat', 'fatMass', 'waist', 'abdomen', 'restingHR'], strength: ['restingHR'], maintain: ['restingHR'] };
  const g = goal || 'maintain';
  if ((up[g] || []).includes(key)) return 1;
  if ((down[g] || []).includes(key)) return -1;
  return 0;
}
/** Margen de error aproximado por tipo de medida (para no sobreinterpretar cambios pequeños). */
export const MEASURE_NOISE = { weight: 1.0, bodyFat: 1.5, muscleMass: 1.0, fatMass: 1.0, waist: 1.0, abdomen: 1.0, chest: 1.0, hip: 1.0, neck: 0.5, bicepL: 0.5, bicepR: 0.5, forearmL: 0.5, forearmR: 0.5, thighL: 1.0, thighR: 1.0, calfL: 0.5, calfR: 0.5, restingHR: 3, sleep: 0.5, energy: 0.5, recovery: 0.5 };
