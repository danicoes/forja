// Informes semanales y mensuales + exportación a PDF, CSV y Excel.
import { db } from '../core/db.js';
import { addDays, startOfWeek, startOfMonth, endOfMonth, today, fmt, fmtDate, avg, diffDays, sortBy, toCSV, durationStr } from '../core/utils.js';
import { getSessions, buildHistory, detectNewPRs, plannedDates, sessionVolume, sessionSets, sessionCompletion } from './training.js';
import { dietAdherence, targetsFor } from './nutrition.js';
import { getProfile, getActiveRoutine, getActiveDiet, getCircumstances, vacationDaysSet } from './store.js';
import { foodsMap } from './foods.js';
import { MEASURE_FIELDS, GOALS } from './constants.js';
import { desiredDirection, MEASURE_NOISE } from './calc.js';
import { PdfDoc, PDF_COLORS } from '../core/pdfwriter.js';
import { makeXlsx } from '../core/xlsx.js';

export function periodBounds(type, ref) {
  if (type === 'week') { const from = startOfWeek(ref); return { from, to: addDays(from, 6) }; }
  return { from: startOfMonth(ref), to: endOfMonth(ref) };
}

export async function buildReport(type, ref) {
  const { from, to } = periodBounds(type, ref);
  const t = today();
  const end = to < t ? to : t;
  const [profile, routine, diet, sessionsAll, measurementsAll, circ, foods] = await Promise.all([getProfile(), getActiveRoutine(), getActiveDiet(), getSessions(), db.getAll('measurements'), getCircumstances(), foodsMap()]);
  const goal = profile?.goal || 'maintain';
  const sessions = sessionsAll.filter((s) => s.date >= from && s.date <= to);
  const vac = vacationDaysSet(circ);
  const planned = from <= end ? plannedDates(routine, profile, from, end, vac) : [];
  const rep = {
    type, from, to, title: type === 'week' ? `Semana del ${fmtDate(from, 'dm')} al ${fmtDate(to, 'dm')}` : fmtDate(from, 'month').replace(/^./, (c) => c.toUpperCase()),
    goal: GOALS[goal], profileName: profile?.name || '',
  };
  rep.training = {
    done: sessions.length, completed: sessions.filter((s) => s.status !== 'incomplete').length, incomplete: sessions.filter((s) => s.status === 'incomplete').length,
    planned: planned.length, adherence: planned.length ? Math.min(100, (sessions.length / planned.length) * 100) : null,
    volume: sessions.reduce((a, s) => a + sessionVolume(s), 0), sets: sessions.reduce((a, s) => a + sessionSets(s), 0),
    list: sessions.map((s) => ({ date: s.date, name: s.dayName || s.routineName || 'Entrenamiento', status: s.status, volume: sessionVolume(s), sets: sessionSets(s), completion: sessionCompletion(s), duration: s.endedAt && s.startedAt ? s.endedAt - s.startedAt : null })),
  };
  rep.diet = diet && from <= end ? await dietAdherence(from, end, { diet, routine, profile }) : null;
  // Peso
  const ms = sortBy(measurementsAll, (m) => m.date);
  const wIn = ms.filter((m) => m.weight != null && m.date >= from && m.date <= to);
  const wPrev = ms.filter((m) => m.weight != null && m.date < from && diffDays(m.date, from) <= (type === 'week' ? 7 : 31));
  rep.weight = wIn.length ? {
    first: wIn[0].weight, last: wIn[wIn.length - 1].weight, avg: avg(wIn.map((m) => m.weight)), n: wIn.length,
    change: wIn[wIn.length - 1].weight - wIn[0].weight, prevAvg: avg(wPrev.map((m) => m.weight)),
  } : null;
  if (rep.weight?.prevAvg != null) rep.weight.changeVsPrev = rep.weight.avg - rep.weight.prevAvg;
  // Medidas
  rep.measures = [];
  for (const f of MEASURE_FIELDS) {
    if (f.key === 'weight') continue;
    const inR = ms.filter((m) => m[f.key] != null && m.date <= to);
    const lastIn = [...inR].reverse().find((m) => m.date >= from);
    if (!lastIn) continue;
    const before = [...inR].reverse().find((m) => m.date < lastIn.date && (m.date < from || m !== lastIn));
    rep.measures.push({ key: f.key, label: f.label, unit: f.unit, value: lastIn[f.key], prev: before?.[f.key] ?? null, change: before ? lastIn[f.key] - before[f.key] : null, dir: desiredDirection(f.key, goal) });
  }
  // Fuerza
  const histIn = buildHistory(sessions);
  const histBefore = buildHistory(sessionsAll.filter((s) => s.date < from && diffDays(s.date, from) <= 56));
  rep.strength = [];
  for (const [key, entries] of histIn) {
    const best = Math.max(...entries.map((e) => e.bestE1rm || 0));
    const prevEntries = histBefore.get(key) || [];
    const prevBest = prevEntries.length ? Math.max(...prevEntries.map((e) => e.bestE1rm || 0)) : null;
    rep.strength.push({ name: entries[entries.length - 1].name, best, prevBest, pct: prevBest ? ((best - prevBest) / prevBest) * 100 : null, sessions: entries.length, topWeight: Math.max(...entries.map((e) => e.topWeight || 0)) });
  }
  rep.strength.sort((a, b) => (b.pct ?? -999) - (a.pct ?? -999));
  // Récords del periodo
  rep.prs = [];
  for (const s of sessions) {
    const before = sessionsAll.filter((x) => x.date < s.date || (x.date === s.date && (x.startedAt || 0) < (s.startedAt || 0)));
    for (const pr of detectNewPRs(s, before)) rep.prs.push({ date: s.date, ...pr });
  }
  // Nutrición
  const diary = await db.range('diary', 'date', from, to);
  const byDay = new Map();
  for (const e of diary) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  const days = [];
  for (const [d, ents] of [...byDay.entries()].sort()) {
    const tot = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, satFat: 0, salt: 0 };
    for (const e of ents) for (const k of Object.keys(tot)) tot[k] += e.nutrients?.[k] || 0;
    const tg = await targetsFor(d, { profile, routine, diet, foods });
    days.push({ date: d, ...tot, targetKcal: tg.kcal, targetProtein: tg.protein });
  }
  rep.nutrition = { days: days.length, perDay: days };
  for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'salt']) rep.nutrition[k] = avg(days.map((d) => d[k]));
  rep.nutrition.targetKcal = avg(days.map((d) => d.targetKcal));
  rep.nutrition.targetProtein = avg(days.map((d) => d.targetProtein));
  const daysW = await db.range('days', 'date', from, to);
  rep.waterAvg = avg(daysW.filter((d) => d.waterMl).map((d) => d.waterMl));
  // Valoración
  const improved = [], attention = [], recs = [];
  if (rep.training.adherence != null) (rep.training.adherence >= 85 ? improved : rep.training.adherence < 70 ? attention : []).push(`Adherencia a la rutina: ${fmt(rep.training.adherence)} % (${rep.training.done}/${rep.training.planned})`);
  if (rep.diet) (rep.diet.pct >= 85 ? improved : rep.diet.pct < 70 ? attention : []).push(`Adherencia a la dieta: ${fmt(rep.diet.pct)} % de comidas registradas`);
  const gains = rep.strength.filter((s) => s.pct != null && s.pct > 1);
  const drops = rep.strength.filter((s) => s.pct != null && s.pct < -5);
  if (gains.length) improved.push(`Fuerza: mejora en ${gains.length} ejercicio(s) (${gains.slice(0, 3).map((g) => `${g.name} +${fmt(g.pct, 1)} %`).join(', ')})`);
  if (drops.length) attention.push(`Fuerza: bajada en ${drops.length} ejercicio(s) (${drops.slice(0, 3).map((g) => `${g.name} ${fmt(g.pct, 1)} %`).join(', ')})`);
  if (rep.prs.length) improved.push(`${rep.prs.length} récord(s) personal(es) en el periodo`);
  for (const m of rep.measures) {
    if (m.change == null || !m.dir || Math.abs(m.change) < (MEASURE_NOISE[m.key] || 0.5)) continue;
    (Math.sign(m.change) === m.dir ? improved : attention).push(`${m.label}: ${m.change > 0 ? '+' : ''}${fmt(m.change, 1)} ${m.unit}`);
  }
  if (rep.weight && Math.abs(rep.weight.change) >= 0.3) {
    const dir = desiredDirection('weight', goal);
    if (dir) (Math.sign(rep.weight.change) === dir ? improved : attention).push(`Peso: ${rep.weight.change > 0 ? '+' : ''}${fmt(rep.weight.change, 1)} kg en el periodo (objetivo: ${GOALS[goal].toLowerCase()})`);
  }
  if (rep.nutrition.days >= 3 && rep.nutrition.targetProtein) {
    const r = rep.nutrition.protein / rep.nutrition.targetProtein;
    (r >= 0.95 ? improved : r < 0.85 ? attention : []).push(`Proteína media: ${fmt(rep.nutrition.protein)} g/día (objetivo ${fmt(rep.nutrition.targetProtein)} g)`);
    if (r < 0.85) recs.push('Añade una fuente de proteína en 1-2 comidas (lácteos, huevos, legumbres, carne o pescado) para acercarte al objetivo.');
  }
  if (rep.nutrition.days >= 3 && rep.nutrition.targetKcal) {
    const dev = ((rep.nutrition.kcal - rep.nutrition.targetKcal) / rep.nutrition.targetKcal) * 100;
    if (Math.abs(dev) > 10) { attention.push(`Calorías medias ${dev > 0 ? 'por encima' : 'por debajo'} del objetivo (${dev > 0 ? '+' : ''}${fmt(dev)} %)`); recs.push(`Ajusta tus raciones para acercarte a ${fmt(rep.nutrition.targetKcal)} kcal/día; planificar las comidas con antelación ayuda.`); }
  }
  if (rep.nutrition.days < (type === 'week' ? 4 : 15)) { attention.push(`Pocos días con registro nutricional (${rep.nutrition.days})`); recs.push('Registra la alimentación al menos 4-5 días por semana para que el análisis sea fiable.'); }
  if (rep.training.adherence != null && rep.training.adherence < 70) recs.push('Revisa si tus días de entrenamiento encajan con tu horario actual; puedes reorganizarlos o usar el modo rotación.');
  if (drops.length) recs.push('Para los ejercicios con bajada, repite cargas y vigila sueño y alimentación antes de subir; si persiste, valora una semana de descarga.');
  if (!recs.length) recs.push('Mantén la estrategia actual: buena consistencia y progresión. Sigue registrando para detectar tendencias a tiempo.');
  rep.improved = improved; rep.attention = attention; rep.recommendations = recs;
  return rep;
}

/* ---------------- Exportación ---------------- */
export function reportToPDF(r) {
  const pdf = new PdfDoc({ title: `Informe ${r.type === 'week' ? 'semanal' : 'mensual'}`, subtitle: r.title });
  if (r.profileName) pdf.paragraph(`${r.profileName} · Objetivo: ${r.goal}`, { color: PDF_COLORS.muted });
  pdf.stats([
    { label: 'Entrenamientos', value: `${r.training.done}${r.training.planned ? ' / ' + r.training.planned : ''}` },
    { label: 'Adherencia rutina', value: r.training.adherence != null ? `${fmt(r.training.adherence)} %` : '—' },
    { label: 'Adherencia dieta', value: r.diet ? `${fmt(r.diet.pct)} %` : '—' },
    { label: 'Cambio de peso', value: r.weight ? `${r.weight.change > 0 ? '+' : ''}${fmt(r.weight.change, 1)} kg` : '—' },
    { label: 'Kcal medias', value: r.nutrition.kcal != null ? fmt(r.nutrition.kcal) : '—' },
    { label: 'Proteína media', value: r.nutrition.protein != null ? `${fmt(r.nutrition.protein)} g` : '—' },
    { label: 'Volumen total', value: `${fmt(r.training.volume)} kg` },
    { label: 'Récords', value: String(r.prs.length) },
  ]);
  pdf.heading('Aspectos mejorados');
  r.improved.length ? pdf.bullets(r.improved) : pdf.paragraph('Sin cambios destacables.', { color: PDF_COLORS.muted });
  pdf.heading('Aspectos que requieren atención');
  r.attention.length ? pdf.bullets(r.attention) : pdf.paragraph('Nada destacable.', { color: PDF_COLORS.muted });
  pdf.heading('Recomendaciones para el siguiente periodo');
  pdf.bullets(r.recommendations);
  pdf.paragraph('Recomendaciones orientativas generadas a partir de tus datos. No constituyen consejo médico.', { size: 8.5, color: PDF_COLORS.muted });
  if (r.training.list.length) {
    pdf.heading('Entrenamientos realizados');
    pdf.table([{ label: 'Fecha', w: 0.16 }, { label: 'Sesión', w: 0.36 }, { label: 'Estado', w: 0.16 }, { label: 'Series', w: 0.1, align: 'right' }, { label: 'Volumen', w: 0.22, align: 'right' }],
      r.training.list.map((s) => [fmtDate(s.date, 'dmy'), s.name, s.status === 'incomplete' ? 'Incompleto' : 'Completado', String(s.sets), `${fmt(s.volume)} kg`]));
  }
  if (r.strength.length) {
    pdf.heading('Progreso de fuerza (1RM estimada)');
    pdf.table([{ label: 'Ejercicio', w: 0.46 }, { label: 'Mejor', w: 0.18, align: 'right' }, { label: 'Anterior', w: 0.18, align: 'right' }, { label: 'Cambio', w: 0.18, align: 'right' }],
      r.strength.map((s) => [s.name, `${fmt(s.best, 1)} kg`, s.prevBest ? `${fmt(s.prevBest, 1)} kg` : '—', s.pct != null ? `${s.pct > 0 ? '+' : ''}${fmt(s.pct, 1)} %` : '—']));
  }
  if (r.prs.length) {
    pdf.heading('Récords personales');
    pdf.table([{ label: 'Fecha', w: 0.16 }, { label: 'Ejercicio', w: 0.4 }, { label: 'Tipo', w: 0.2 }, { label: 'Marca', w: 0.24, align: 'right' }], r.prs.map((p) => [fmtDate(p.date, 'dmy'), p.name, p.type, p.value]));
  }
  pdf.heading('Nutrición (medias diarias)');
  pdf.table([{ label: 'Nutriente', w: 0.5 }, { label: 'Media', w: 0.25, align: 'right' }, { label: 'Objetivo', w: 0.25, align: 'right' }], [
    ['Calorías', `${fmt(r.nutrition.kcal)} kcal`, r.nutrition.targetKcal ? `${fmt(r.nutrition.targetKcal)} kcal` : '—'],
    ['Proteínas', `${fmt(r.nutrition.protein)} g`, r.nutrition.targetProtein ? `${fmt(r.nutrition.targetProtein)} g` : '—'],
    ['Hidratos de carbono', `${fmt(r.nutrition.carbs)} g`, '—'], ['Grasas', `${fmt(r.nutrition.fat)} g`, '—'], ['Fibra', `${fmt(r.nutrition.fiber)} g`, '—'],
    ['Azúcares', `${fmt(r.nutrition.sugar)} g`, '—'], ['Grasas saturadas', `${fmt(r.nutrition.satFat)} g`, '—'], ['Agua', r.waterAvg ? `${fmt(r.waterAvg / 1000, 2)} l` : '—', '—'],
  ]);
  pdf.paragraph(`${r.nutrition.days} día(s) con registros.`, { size: 9, color: PDF_COLORS.muted });
  if (r.weight || r.measures.length) {
    pdf.heading('Evolución corporal');
    const rows = [];
    if (r.weight) rows.push(['Peso (media)', `${fmt(r.weight.avg, 1)} kg`, r.weight.prevAvg != null ? `${fmt(r.weight.prevAvg, 1)} kg` : '—', r.weight.changeVsPrev != null ? `${r.weight.changeVsPrev > 0 ? '+' : ''}${fmt(r.weight.changeVsPrev, 1)} kg` : '—']);
    for (const m of r.measures) rows.push([m.label, `${fmt(m.value, 1)} ${m.unit}`, m.prev != null ? `${fmt(m.prev, 1)} ${m.unit}` : '—', m.change != null ? `${m.change > 0 ? '+' : ''}${fmt(m.change, 1)} ${m.unit}` : '—']);
    pdf.table([{ label: 'Medida', w: 0.4 }, { label: 'Actual', w: 0.2, align: 'right' }, { label: 'Anterior', w: 0.2, align: 'right' }, { label: 'Cambio', w: 0.2, align: 'right' }], rows);
  }
  return pdf.toBlob();
}
export function reportToRows(r) {
  const rows = [['Sección', 'Concepto', 'Valor']];
  const p = (s, c, v) => rows.push([s, c, v ?? '']);
  p('Periodo', r.type === 'week' ? 'Semana' : 'Mes', `${r.from} a ${r.to}`);
  p('Entrenamiento', 'Realizados', r.training.done); p('Entrenamiento', 'Previstos', r.training.planned); p('Entrenamiento', 'Adherencia (%)', r.training.adherence != null ? Math.round(r.training.adherence) : '');
  p('Entrenamiento', 'Incompletos', r.training.incomplete); p('Entrenamiento', 'Volumen total (kg)', Math.round(r.training.volume)); p('Entrenamiento', 'Series efectivas', r.training.sets);
  p('Dieta', 'Adherencia (%)', r.diet ? Math.round(r.diet.pct) : '');
  if (r.weight) { p('Peso', 'Media (kg)', +r.weight.avg.toFixed(2)); p('Peso', 'Cambio en el periodo (kg)', +r.weight.change.toFixed(2)); }
  for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'salt']) p('Nutrición (media diaria)', k, r.nutrition[k] != null ? +r.nutrition[k].toFixed(1) : '');
  for (const s of r.strength) p('Fuerza', s.name, s.pct != null ? `${s.best.toFixed(1)} kg (${s.pct > 0 ? '+' : ''}${s.pct.toFixed(1)} %)` : `${s.best.toFixed(1)} kg`);
  for (const x of r.prs) p('Récords', `${x.date} ${x.name}`, `${x.type}: ${x.value}`);
  for (const m of r.measures) p('Medidas', `${m.label} (${m.unit})`, m.value);
  r.improved.forEach((x) => p('Mejorado', '', x)); r.attention.forEach((x) => p('Requiere atención', '', x)); r.recommendations.forEach((x) => p('Recomendación', '', x));
  return rows;
}
export const reportToCSV = (r) => toCSV(reportToRows(r));
export function reportToXlsx(r) {
  return makeXlsx([
    { name: 'Resumen', rows: reportToRows(r) },
    { name: 'Entrenamientos', rows: [['Fecha', 'Sesión', 'Estado', 'Series', 'Volumen (kg)', 'Completado (%)', 'Duración'], ...r.training.list.map((s) => [s.date, s.name, s.status === 'incomplete' ? 'Incompleto' : 'Completado', s.sets, Math.round(s.volume), Math.round(s.completion * 100), s.duration ? durationStr(s.duration) : ''])] },
    { name: 'Fuerza', rows: [['Ejercicio', '1RM est. (kg)', 'Anterior (kg)', 'Cambio (%)', 'Sesiones'], ...r.strength.map((s) => [s.name, +s.best.toFixed(1), s.prevBest ? +s.prevBest.toFixed(1) : '', s.pct != null ? +s.pct.toFixed(1) : '', s.sessions])] },
    { name: 'Nutrición diaria', rows: [['Fecha', 'Kcal', 'Proteínas', 'Hidratos', 'Grasas', 'Fibra', 'Azúcares', 'Saturadas', 'Sal', 'Objetivo kcal'], ...r.nutrition.perDay.map((d) => [d.date, Math.round(d.kcal), +d.protein.toFixed(1), +d.carbs.toFixed(1), +d.fat.toFixed(1), +d.fiber.toFixed(1), +d.sugar.toFixed(1), +d.satFat.toFixed(1), +d.salt.toFixed(2), d.targetKcal ? Math.round(d.targetKcal) : ''])] },
    { name: 'Medidas', rows: [['Medida', 'Unidad', 'Valor', 'Anterior', 'Cambio'], ...r.measures.map((m) => [m.label, m.unit, m.value, m.prev ?? '', m.change != null ? +m.change.toFixed(2) : ''])] },
  ]);
}
