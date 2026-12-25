// Intérpretes de texto libre y tablas: rutinas, dietas y etiquetas nutricionales.
// El resultado SIEMPRE se muestra al usuario para revisar y corregir antes de guardar.
import { uid, num, normalize } from '../core/utils.js';
import { guessMuscle } from './exercises.js';
import { canonicalUnit, matchFood, UNIT_WORDS } from './foods.js';
import { MEALS, mealLabel } from './constants.js';

/* ======================= Modelos ======================= */
export const newExercise = (over = {}) => ({ id: uid('e'), name: '', muscle: 'Otro', sets: 3, repsTarget: '8-12', weight: null, rest: 90, rir: null, rpe: null, warmupSets: 0, dropSet: false, supersetGroup: '', alternatives: [], notes: '', ...over });
export const newDay = (name = 'Día', over = {}) => ({ id: uid('day'), name, weekdays: [], exercises: [], notes: '', ...over });
export const newRoutine = (over = {}) => ({ id: uid('r'), name: 'Nueva rutina', description: '', status: 'draft', scheduleMode: 'weekdays', days: [], createdAt: Date.now(), updatedAt: Date.now(), ...over });

export const newDietItem = (over = {}) => ({ id: uid('i'), name: '', foodId: null, qty: null, unit: 'g', state: null, declared: null, note: '', ...over });
export const newMeal = (key = 'extra', over = {}) => ({ id: uid('m'), key, name: mealLabel(key), time: MEALS.find((m) => m.key === key)?.time || '', items: [], ...over });
export const newDayPlan = (name = 'Plan diario', type = 'any', over = {}) => ({ id: uid('p'), name, type, weekdays: [], meals: [], ...over });
export const newDiet = (over = {}) => ({
  id: uid('diet'), name: 'Mi dieta', author: '', notes: '', status: 'draft', createdAt: Date.now(), updatedAt: Date.now(),
  dayPlans: [newDayPlan('Día de entrenamiento', 'train', { meals: MEALS.slice(0, 5).map((m) => newMeal(m.key)) }), newDayPlan('Día de descanso', 'rest', { meals: MEALS.slice(0, 5).map((m) => newMeal(m.key)) })],
  ...over,
});

const WEEKDAY_RE = [/\blunes\b/, /\bmartes\b/, /\bmiercoles\b/, /\bjueves\b/, /\bviernes\b/, /\bsabado\b/, /\bdomingo\b/];
function weekdaysIn(text) { const n = normalize(text); return WEEKDAY_RE.map((re, i) => (re.test(n) ? i : -1)).filter((i) => i >= 0); }
const LETTERS = 'ABCDEFGH';

/* ======================= RUTINAS ======================= */
const SET_RE = /(\d{1,2})\s*(?:x|×|\*)\s*(\d{1,3}(?:\s*[-–/]\s*\d{1,3})*(?:\s*(?:s|seg|segundos|"|''|min)\b)?|amrap|al fallo|fallo|m[aá]x(?:imo)?)/i;
const SERIES_RE = /(\d{1,2})\s*(?:series|sets|rondas)\b/i;

function toSec(v, u) {
  const n = num(v);
  if (n == null) return null;
  const unit = (u || '').toLowerCase();
  if (unit === "''" || unit === '"' || /^s|^seg/.test(unit)) return Math.round(n);
  if (/^m|^min|'/.test(unit)) return Math.round(n * 60);
  return n <= 5 ? Math.round(n * 60) : Math.round(n);
}
function cleanReps(b) {
  const s = String(b).trim();
  if (/amrap/i.test(s)) return 'AMRAP';
  if (/fallo/i.test(s)) return 'Al fallo';
  if (/m[aá]x/i.test(s)) return 'Máx.';
  return s.replace(/\s+/g, '').replace(/–/g, '-').replace(/seg(undos)?/i, ' s').replace(/(\d)s$/, '$1 s');
}
function isRoutineDayHeader(line) {
  if (SET_RE.test(line) || SERIES_RE.test(line)) return false;
  const n = normalize(line);
  if (!n || n.length > 60) return false;
  if (/^(dia|day|sesion|entreno|entrenamiento|workout|rutina|semana|bloque)\s*([0-9]+|[a-f])\b/.test(n)) return true;
  if (WEEKDAY_RE.some((re) => re.test(n)) && n.split(' ').length <= 8) return true;
  if (/^(push|pull|legs|pierna|piernas|torso|upper|lower|full ?body|cuerpo completo|empuje|traccion|tren superior|tren inferior|pecho|espalda|hombro|brazo)/.test(n) && n.split(' ').length <= 7 && !/\d/.test(n)) return true;
  if (/:\s*$/.test(line) && !/\d+\s*x\s*\d+/i.test(line)) return true;
  const letters = line.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '');
  if (letters.length >= 4 && letters === letters.toUpperCase() && !/\d+\s*x/i.test(line)) return true;
  return false;
}
function prettyHeader(line) {
  let s = line.replace(/[:\-–]+\s*$/, '').trim();
  if (s === s.toUpperCase()) s = s.charAt(0) + s.slice(1).toLowerCase();
  return s;
}

/** Interpreta una línea con uno o varios ejercicios. Devuelve [{...ejercicio}] o null. */
export function parseExerciseLine(line) {
  let s = ` ${line} `;
  let group = null;
  const ss = s.match(/^\s*([A-H])\s?([1-9])\s*[.):\-–]?\s+/i);
  if (ss) { group = ss[1].toUpperCase(); s = s.slice(ss[0].length); }
  s = s.replace(/^\s*\d{1,2}\s*[.)\-–]\s+/, ' ');
  // «Curl 3x12 + Extensión 3x12»: cada parte es un ejercicio con sus propias series (superserie)
  const plus = s.split(/\s\+\s/);
  if (plus.length > 1 && plus.slice(1).every((x) => /^\s*[a-záéíóúñ]/i.test(x) && !/^\s*(drop|descendente|stripping|calentamiento|aprox|warm)/i.test(x))) {
    const res = plus.flatMap((x) => parseExerciseLine(x.replace(/\b(superserie|super-serie|biserie)\b\s*:?/gi, ' ')) || []);
    if (res.length > 1) {
      const ref = res.find((e) => !e._noSets);
      res.forEach((e) => { e._ss = true; e._multi = true; if (group) e.supersetGroup = group; if (e._noSets && ref) { e.sets = ref.sets; e.repsTarget = e.repsTarget || ref.repsTarget; e._noSets = false; } });
      return res;
    }
  }
  const p = { sets: null, reps: null, weight: null, rest: null, rir: null, rpe: null, warmup: 0, drop: false, alternatives: [], notes: [], superset: false };
  s = s.replace(/\(?\s*(?:alternativas?|alternativos?|alt\.?|o bien|sustituto|sustituible por|sustituir por)\s*[:.]?\s*([^)|;]+)\)?/i, (m, a) => { p.alternatives = a.split(/\s*(?:\/|,|\so\s)\s*/).map((x) => x.trim()).filter(Boolean); return ' '; });
  s = s.replace(/\+?\s*(\d+)\s*(?:series?\s*(?:de\s*)?)?(?:calentamiento|aproximaci[oó]n(?:es)?|aprox\.?|warm-?ups?)\b/i, (m, n) => { p.warmup = Number(n); return ' '; });
  if (/drop\s*-?\s*sets?|series?\s+descendentes?|descendentes?|stripping/i.test(s)) { p.drop = true; s = s.replace(/\+?\s*(?:drop\s*-?\s*sets?|series?\s+descendentes?|descendentes?|stripping)/gi, ' '); }
  if (/\b(superserie|super-serie|biserie|ss)\b/i.test(s)) { p.superset = true; s = s.replace(/\b(superserie|super-serie|biserie)\b\s*(con)?/gi, ' ').replace(/\bss\b/gi, ' '); }
  s = s.replace(/(?:(?:descanso|desc\.?|rest|recuperaci[oó]n|rec\.)\s*[:=]?\s*)?\b(\d{1,2}):([0-5]\d)\b\s*(?:min(?:utos?)?)?/i, (m, mi, se) => { p.rest = Number(mi) * 60 + Number(se); return ' '; });
  if (p.rest == null) s = s.replace(/(?:descanso|desc\.?|rest|recuperaci[oó]n|rec\.)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(min(?:utos?)?|m\b|''|'|seg(?:undos)?|s\b|")?/i, (m, v, u) => { p.rest = toSec(v, u); return ' '; });
  s = s.replace(/\bRIR\s*[:=]?\s*(\d+(?:[.,]5)?(?:\s*[-–]\s*\d+)?)/i, (m, v) => { p.rir = v.replace(/\s/g, ''); return ' '; });
  s = s.replace(/\bRPE\s*[:=]?\s*(\d+(?:[.,]5)?(?:\s*[-–]\s*\d+(?:[.,]5)?)?)/i, (m, v) => { p.rpe = v.replace(/\s/g, ''); return ' '; });
  s = s.replace(/@\s*(\d+(?:[.,]\d+)?)\s*(?:kg|kgs|kilos?)\b/i, (m, v) => { p.weight = num(v); return ' '; });
  s = s.replace(/@\s*(\d+(?:[.,]5)?)(?![\d.,])/, (m, v) => { if (num(v) <= 10) { p.rpe = v; return ' '; } return m; });
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*(?:kg|kgs|kilos?)\b/i, (m, v) => { p.weight = num(v); return ' '; });
  s = s.replace(SET_RE, (m, a, b) => { p.sets = Number(a); p.reps = cleanReps(b); return ' '; });
  if (p.sets == null) {
    const m = s.match(/(\d{1,2})\s*(?:series|sets|rondas)\s*(?:de|x|of)?\s*(\d{1,3}(?:\s*[-–/]\s*\d{1,3})*)?\s*(?:reps?|repeticiones)?/i);
    if (m) { p.sets = Number(m[1]); if (m[2]) p.reps = cleanReps(m[2]); s = s.replace(m[0], ' '); }
  }
  if (p.reps == null) {
    const m = s.match(/(\d{1,3}(?:\s*[-–/]\s*\d{1,3})*)\s*(?:reps?|repeticiones)\b/i);
    if (m) { p.reps = cleanReps(m[1]); s = s.replace(m[0], ' '); }
  }
  if (p.sets == null) {
    const m = s.match(/\b(\d{1,2}(?:\s*[-/]\s*\d{1,2}){2,})\b/);
    if (m) { const parts = m[1].split(/[-/]/).map((x) => x.trim()); p.sets = parts.length; p.reps = parts.join('/'); s = s.replace(m[0], ' '); }
  }
  if (p.rest == null) s = s.replace(/(\d+(?:[.,]\d+)?)\s*(min(?:utos?)?|''|'|"|seg(?:undos)?)(?=[\s,;)]|$)/i, (m, v, u) => { p.rest = toSec(v, u); return ' '; });
  s = s.replace(/\(([^)]*)\)/g, (m, t) => { if (t.trim()) p.notes.push(t.trim()); return ' '; });
  const parts = s.split(/\s(?:—|–|-|\/\/|\|)\s|\s\|\s|\t/).map((x) => x.trim()).filter(Boolean);
  let name = (parts.shift() || '').replace(/^[\s:,.;\-–]+|[\s:,.;\-–]+$/g, '').replace(/\s+/g, ' ');
  for (const x of parts) { const t = x.replace(/^[\s:,.;\-–]+|[\s:,.;\-–]+$/g, ''); if (t && /[a-záéíóúñ]/i.test(t)) p.notes.push(t); }
  if (!name || !/[a-záéíóúñ]{2,}/i.test(name)) return null;
  if (p.sets == null && p.reps == null && p.weight == null && p.rest == null && name.split(' ').length > 9) return null;
  const names = name.split(/\s\+\s|\s+\+\s*|\s*\+\s+/).map((x) => x.trim()).filter(Boolean);
  if (names.length > 1) p.superset = true;
  return names.map((nm) => newExercise({
    name: nm.charAt(0).toUpperCase() + nm.slice(1), muscle: guessMuscle(nm), sets: p.sets ?? 3, repsTarget: p.reps ?? '', weight: p.weight, rest: p.rest ?? 90,
    rir: p.rir, rpe: p.rpe, warmupSets: p.warmup, dropSet: p.drop, supersetGroup: group || '', alternatives: p.alternatives, notes: p.notes.join(' · '),
    _ss: p.superset, _multi: names.length > 1, _noSets: p.sets == null,
  }));
}

function finalizeRoutine(days, warnings, name) {
  for (const d of days) {
    const counts = {};
    d.exercises.forEach((e) => { if (e.supersetGroup) counts[e.supersetGroup] = (counts[e.supersetGroup] || 0) + 1; });
    d.exercises.forEach((e) => { if (e.supersetGroup && counts[e.supersetGroup] < 2) e.supersetGroup = ''; delete e._ss; delete e._multi; delete e._noSets; });
  }
  const filled = days.filter((d) => d.exercises.length);
  if (days.length !== filled.length) warnings.push(`Se omitieron ${days.length - filled.length} encabezado(s) sin ejercicios.`);
  return { routine: newRoutine({ name: name || 'Rutina importada', days: filled, scheduleMode: filled.some((d) => d.weekdays.length) ? 'weekdays' : 'rotation' }), warnings };
}

export function parseRoutineText(text, { name } = {}) {
  const days = [];
  const warnings = [];
  let cur = null, pendingGroup = null, letterIdx = 0, lastEx = null, explicitMap = {};
  let title = name;
  const ensureDay = () => { if (!cur) { cur = newDay(`Día ${days.length + 1}`); days.push(cur); } return cur; };
  const nextLetter = () => { const used = new Set((cur?.exercises || []).map((e) => e.supersetGroup)); while (used.has(LETTERS[letterIdx % 8])) letterIdx++; return LETTERS[letterIdx++ % 8]; };
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  for (const raw of lines) {
    let line = raw.replace(/\t+/g, ' | ').replace(/[  ]+/g, ' ').trim();
    line = line.replace(/^#+\s*/, '').replace(/^[-•*·▪►>✓✔]+\s*/, '').replace(/^\|\s*|\s*\|$/g, '').trim();
    if (!line || /^[|\-\s]+$/.test(line)) { pendingGroup = null; continue; }
    if (isRoutineDayHeader(line)) {
      if (!days.length && !title && /rutina|programa|plan/i.test(line) && !/d[ií]a\s*\d/i.test(line) && !weekdaysIn(line).length) { title = prettyHeader(line); continue; }
      cur = newDay(prettyHeader(line), { weekdays: weekdaysIn(line).slice(0, 1) });
      days.push(cur); lastEx = null; pendingGroup = null; letterIdx = 0; explicitMap = {};
      continue;
    }
    // Línea solo con series × reps → completa el ejercicio anterior
    if (lastEx && lastEx._noSets && /^\s*(\d{1,2})\s*(x|×|series)/i.test(line)) {
      const parsed = parseExerciseLine('X ' + line);
      if (parsed) { const p = parsed[0]; Object.assign(lastEx, { sets: p.sets, repsTarget: p.repsTarget || lastEx.repsTarget, weight: p.weight ?? lastEx.weight, rest: p.rest ?? lastEx.rest, rir: p.rir ?? lastEx.rir, rpe: p.rpe ?? lastEx.rpe }); lastEx._noSets = false; continue; }
    }
    if (/^(notas?|observaciones?|obs\.?)\s*[:\-]/i.test(line)) { ensureDay().notes += (cur.notes ? '\n' : '') + line.replace(/^[^:\-]+[:\-]\s*/, ''); continue; }
    if (!days.length && !title && !SET_RE.test(line) && !SERIES_RE.test(line) && line.split(' ').length <= 8) { title = prettyHeader(line); continue; }
    const exs = parseExerciseLine(line);
    if (!exs) { warnings.push(`No se interpretó la línea: «${line.slice(0, 80)}»`); continue; }
    const day = ensureDay();
    // Letras explícitas (A1, A2…) que coinciden con una superserie ya asignada en el día → se reasignan
    if (exs[0].supersetGroup) {
      const L = exs[0].supersetGroup;
      if (!explicitMap[L]) { const used = new Set(day.exercises.map((e) => e.supersetGroup).filter(Boolean)); explicitMap[L] = used.has(L) ? nextLetter() : L; }
      exs.forEach((e) => (e.supersetGroup = explicitMap[L]));
    }
    if (exs.length > 1 && !exs[0].supersetGroup) { const g = nextLetter(); exs.forEach((e) => (e.supersetGroup = g)); }
    else if (exs[0]._ss && !exs[0].supersetGroup) { const g = pendingGroup || nextLetter(); exs[0].supersetGroup = g; pendingGroup = g; }
    else if (pendingGroup && !exs[0].supersetGroup) { exs[0].supersetGroup = pendingGroup; pendingGroup = null; }
    day.exercises.push(...exs);
    lastEx = exs[exs.length - 1];
  }
  if (!days.length) warnings.push('No se ha encontrado ningún ejercicio. Revisa el formato o añade los ejercicios manualmente.');
  return finalizeRoutine(days, warnings, title);
}

const ROUTINE_HDR = {
  day: /^(d[ií]a|sesi[oó]n|day|jornada|entreno)$/, name: /(ejercicio|exercise|movimiento|nombre)/, muscle: /(grupo|m[uú]sculo|muscle)/, sets: /^(series|sets|n[º°o]?\.? ?series|nº series)$/,
  reps: /(reps|repeticiones|rango)/, weight: /(peso|kg|carga|load)/, rest: /(descanso|rest|recuperaci)/, rir: /^rir/, rpe: /^rpe/, notes: /(notas?|observaciones|comentarios|notes|indicaciones)/,
  superset: /(superserie|^ss$|bloque)/, alt: /(alternativ|sustitu)/, warmup: /(calentamiento|aproximaci)/, drop: /(drop|descendente)/,
};
function headerMap(row, defs) {
  const map = {};
  row.forEach((c, i) => { const n = normalize(c); if (!n) return; for (const [k, re] of Object.entries(defs)) if (map[k] == null && re.test(n)) { map[k] = i; break; } });
  return map;
}
export function parseRoutineTable(sheets, { name } = {}) {
  const days = [];
  const warnings = [];
  let anyHeader = false;
  for (const sh of sheets) {
    const rows = sh.rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
    let hIdx = -1, map = null;
    for (let i = 0; i < Math.min(8, rows.length); i++) { const m = headerMap(rows[i], ROUTINE_HDR); if (m.name != null && Object.keys(m).length >= 2) { hIdx = i; map = m; break; } }
    if (!map) {
      const text = (sheets.length > 1 ? sh.name + '\n' : '') + rows.map((r) => r.map((c) => String(c ?? '').trim()).filter(Boolean).join(' ')).join('\n');
      const res = parseRoutineText(text);
      days.push(...res.routine.days);
      warnings.push(...res.warnings);
      continue;
    }
    anyHeader = true;
    let cur = null;
    const sheetDay = sheets.length > 1 && map.day == null ? sh.name : null;
    for (const r of rows.slice(hIdx + 1)) {
      const get = (k) => (map[k] != null ? String(r[map[k]] ?? '').trim() : '');
      const exName = get('name');
      const dayVal = get('day');
      const filled = r.filter((c) => String(c ?? '').trim() !== '');
      if (!exName && filled.length === 1) { cur = newDay(prettyHeader(String(filled[0])), { weekdays: weekdaysIn(String(filled[0])).slice(0, 1) }); days.push(cur); continue; }
      if (dayVal && (!cur || cur.name !== dayVal)) { cur = newDay(dayVal, { weekdays: weekdaysIn(dayVal).slice(0, 1) }); days.push(cur); }
      if (!exName) continue;
      if (!cur) { cur = newDay(sheetDay || `Día ${days.length + 1}`, { weekdays: weekdaysIn(sheetDay || '').slice(0, 1) }); days.push(cur); }
      const repsRaw = get('reps');
      const setsRaw = get('sets');
      let sets = num(setsRaw), reps = repsRaw ? cleanReps(repsRaw) : '';
      if (sets == null && SET_RE.test(setsRaw)) { const m = setsRaw.match(SET_RE); sets = Number(m[1]); reps = cleanReps(m[2]); }
      const restRaw = get('rest');
      const rm = restRaw.match(/(\d+(?:[.,]\d+)?)\s*(min(?:utos?)?|''|'|"|seg(?:undos)?|s|m)?/i);
      cur.exercises.push(newExercise({
        name: exName, muscle: get('muscle') || guessMuscle(exName), sets: sets ?? 3, repsTarget: reps, weight: num(get('weight')),
        rest: rm ? toSec(rm[1], rm[2]) : 90, rir: get('rir') || null, rpe: get('rpe') || null, notes: get('notes'),
        supersetGroup: (get('superset').match(/[A-H]/i)?.[0] || '').toUpperCase(), alternatives: get('alt') ? get('alt').split(/\s*[/,]\s*/) : [],
        warmupSets: num(get('warmup')) || 0, dropSet: /s[ií]|yes|x|true|1/i.test(get('drop')),
      }));
    }
  }
  if (!anyHeader && !days.length) warnings.push('No se ha reconocido la estructura de la tabla.');
  return finalizeRoutine(days, warnings, name);
}

/* ======================= DIETAS ======================= */
const MEAL_DEFS = [
  [/^desayuno/, 'desayuno'], [/^(media\s*manana|almuerzo|tentempie|a media manana)/, 'media'], [/^comida/, 'comida'], [/^merienda/, 'merienda'], [/^cena/, 'cena'],
  [/^(pre[\s-]?entreno|post[\s-]?entreno|recena|snack|resopon|antes de (dormir|acostarse)|intra[\s-]?entreno|suplementacion|suplementos)/, 'extra'],
];
function mealHeader(line) {
  const n = normalize(line.replace(/^[-•*#\s]+/, ''));
  for (const [re, key] of MEAL_DEFS) {
    const m = n.match(re);
    if (m) return { key, label: key === 'extra' ? line.replace(/^[-•*#\s]+/, '').split(/:|\(|\s[\-–]\s|\s(?:a las\s)?\d{1,2}[:.h]\d{2}/)[0].trim() : mealLabel(key) };
  }
  return null;
}
function isDietDayHeader(line) {
  const n = normalize(line);
  if (n.length > 60) return null;
  if (/(dia|dias|jornada)s?\s+(de\s+)?(entreno|entrenamiento|training)|^entreno\b|^entrenamiento\b|^training/.test(n)) return { type: 'train' };
  if (/(dia|dias)s?\s+(de\s+)?(descanso|libre|off)|^descanso\b|^rest\b/.test(n)) return { type: 'rest' };
  const wds = weekdaysIn(line);
  if (wds.length && n.split(' ').length <= 8 && !/\d+\s*(g|gr|ml)\b/.test(n)) return { type: 'any', weekdays: wds };
  if (/^(dia|opcion|menu|plan)\s*\d+\b/.test(n)) return { type: 'any' };
  return null;
}
const WORD_NUM = { '½': 0.5, '¼': 0.25, '¾': 0.75, medio: 0.5, media: 0.5, un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
function parseQty(s) {
  const t = String(s).trim().toLowerCase();
  if (WORD_NUM[t] != null) return WORD_NUM[t];
  if (/^\d+\/\d+$/.test(t)) { const [a, b] = t.split('/').map(Number); return b ? a / b : null; }
  return num(t);
}
const UNIT_ALT = [...UNIT_WORDS].sort((a, b) => b.length - a.length).map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const QTY = '(\\d+(?:[.,]\\d+)?|\\d+/\\d+|½|¼|¾|medio|media|una|uno|un|dos|tres|cuatro|cinco|seis)';
const LEAD_RE = new RegExp(`^${QTY}\\s*(${UNIT_ALT})?(?![a-záéíóúñ])\\.?\\s*(?:de\\s+)?(.+)$`, 'i');
const TRAIL_RE = new RegExp(`^(.+?)\\s*[:\\-–,]?\\s+${QTY}\\s*(${UNIT_ALT})?(?![a-záéíóúñ])\\.?$`, 'i');

export function parseDietItem(text, foods = []) {
  let s = String(text || '').replace(/^[-•*·▪]+\s*/, '').trim();
  if (!s || !/[a-záéíóúñ]{2,}/i.test(s)) return null;
  const item = newDietItem();
  const n = normalize(s);
  if (/\b(en crudo|crudo|cruda|crudos|crudas|en seco|peso en crudo)\b/.test(n)) item.state = 'crudo';
  else if (/\b(cocido|cocida|cocidos|cocidas|cocinado|cocinada|hervido|hervida|peso cocinado|en cocido)\b/.test(n)) item.state = 'cocinado';
  const declared = {};
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*kcal/i, (m, v) => { declared.kcal = num(v); return ' '; });
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*g\s*(?:de\s*)?(?:prot(?:e[ií]nas?)?|p)\b/i, (m, v) => { declared.protein = num(v); return ' '; });
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*g\s*(?:de\s*)?(?:hc|hidratos|carbohidratos|carbs?)\b/i, (m, v) => { declared.carbs = num(v); return ' '; });
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*g\s*(?:de\s*)?(?:grasas?|g\.?)\b(?!\s*sat)/i, (m, v) => { declared.fat = num(v); return ' '; });
  if (Object.keys(declared).length) item.declared = declared;
  let alt = null;
  const notes = [];
  s = s.replace(/\(([^)]*)\)/g, (m, inner) => {
    const g = inner.match(/(\d+(?:[.,]\d+)?)\s*(g|gr|grs|gramos|ml)\b/i);
    if (g && !alt) alt = { qty: num(g[1]), unit: canonicalUnit(g[2]) };
    const rest = inner.replace(/(\d+(?:[.,]\d+)?)\s*(g|gr|grs|gramos|ml)\b/i, '').replace(/\b(en )?(crudo|cocido|cocinado|peso)\b/gi, '').trim();
    if (rest && /[a-z]{3,}/i.test(rest)) notes.push(rest);
    return ' ';
  });
  s = s.replace(/\s+/g, ' ').trim().replace(/[.;:]+$/, '');
  let m = s.match(LEAD_RE);
  if (m) { item.qty = parseQty(m[1]); item.unit = m[2] ? canonicalUnit(m[2]) : 'unidad'; item.name = m[3]; }
  else if ((m = s.match(TRAIL_RE))) { item.name = m[1]; item.qty = parseQty(m[2]); item.unit = m[3] ? canonicalUnit(m[3]) : 'unidad'; }
  else { item.name = s; item.qty = null; item.unit = 'g'; }
  if (alt && !['g', 'ml'].includes(item.unit)) { notes.unshift(`${String(item.qty ?? '').replace('.', ',')} ${item.unit}`.trim()); item.qty = alt.qty; item.unit = alt.unit; }
  else if (alt && item.qty == null) { item.qty = alt.qty; item.unit = alt.unit; }
  item.name = item.name.replace(/^(de|del)\s+/i, '').replace(/\b(en crudo|peso en crudo|en seco|en cocido|peso cocinado)\b/gi, '').replace(/\s+/g, ' ').replace(/^[\s,.\-–]+|[\s,.\-–]+$/g, '').trim();
  if (!item.name) return null;
  item.name = item.name.charAt(0).toUpperCase() + item.name.slice(1);
  item.note = notes.join(' · ');
  const match = foods.length ? matchFood(foods, item.name) : null;
  if (match) item.foodId = match.food.id;
  return item;
}
function splitItems(text) {
  return String(text).split(/\s*(?:\+|;|\|)\s*|,(?!\d)\s*|\s+y\s+(?=\d|un\s|una\s)/i).map((x) => x.trim()).filter(Boolean);
}

export function parseDietText(text, foods = [], { name } = {}) {
  const plans = [];
  const warnings = [];
  let plan = null, meal = null, title = name || '';
  const ensurePlan = () => { if (!plan) { plan = newDayPlan('Plan diario', 'any'); plans.push(plan); } return plan; };
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  for (const raw of lines) {
    const line = raw.replace(/\t+/g, ' | ').replace(/[  ]+/g, ' ').replace(/^#+\s*/, '').trim();
    if (!line || /^[|\-=\s_]+$/.test(line)) continue;
    const dh = isDietDayHeader(line);
    const mh = mealHeader(line);
    if (dh && !mh) {
      plan = newDayPlan(line.replace(/[:\-–]+\s*$/, '').trim(), dh.type, { weekdays: dh.weekdays || [] });
      plans.push(plan); meal = null; continue;
    }
    if (mh) {
      ensurePlan();
      const time = line.match(/(\d{1,2})\s*[:.h]\s*(\d{2})/);
      meal = newMeal(mh.key, { name: mh.label, time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : MEALS.find((x) => x.key === mh.key)?.time || '' });
      plan.meals.push(meal);
      // Quita la hora (p. ej. «(8:00)», «a las 14.30 h») antes de buscar el separador entre el nombre y los alimentos
      let rest = line.replace(/^[-•*#\s]+/, '').replace(/\(?\s*(?:a las\s*)?\d{1,2}\s*[:.h]\s*\d{2}\s*h?\s*\)?/i, ' ');
      const sep = rest.match(/:|\s[\-–]\s|[\-–]\s*$/);
      rest = sep ? rest.slice(sep.index + sep[0].length).trim() : '';
      for (const part of splitItems(rest)) { const it = parseDietItem(part, foods); if (it) meal.items.push(it); }
      continue;
    }
    if (!meal) {
      if (!plans.length && !title && !/\d/.test(line) && line.split(' ').length <= 8) { title = line.replace(/[:\-–]+$/, ''); continue; }
      const it = parseDietItem(line, foods);
      if (it && it.qty != null) { ensurePlan(); meal = newMeal('extra', { name: 'Otras' }); plan.meals.push(meal); meal.items.push(it); }
      else warnings.push(`No se interpretó la línea: «${line.slice(0, 80)}»`);
      continue;
    }
    if (/^(notas?|observaciones?|total)\b/i.test(line)) { if (/^notas?|^observ/i.test(line)) plan.notes = (plan.notes ? plan.notes + '\n' : '') + line; continue; }
    for (const part of splitItems(line)) { const it = parseDietItem(part, foods); if (it) meal.items.push(it); else warnings.push(`Ingrediente no reconocido: «${part.slice(0, 60)}»`); }
  }
  for (const p of plans) p.meals = p.meals.filter((m) => m.items.length);
  const filled = plans.filter((p) => p.meals.length);
  if (!filled.length) warnings.push('No se ha encontrado ninguna comida. Revisa el formato o introduce la dieta manualmente.');
  const unmatched = filled.flatMap((p) => p.meals.flatMap((m) => m.items)).filter((i) => !i.foodId && !i.declared).length;
  if (unmatched) warnings.push(`${unmatched} ingrediente(s) sin datos nutricionales: asígnales un alimento de la base de datos o introduce sus valores. No se inventan valores.`);
  return { diet: newDiet({ name: title || 'Dieta importada', dayPlans: filled }), warnings };
}

const DIET_HDR = {
  day: /^(d[ií]a|plan|jornada|tipo)/, meal: /^(comida|toma|momento|meal|ingesta)$/, name: /(alimento|ingrediente|producto|food|descripci)/,
  qty: /(cantidad|gramos|^g$|qty|peso)/, unit: /^(unidad|ud|medida|unit)/, kcal: /(kcal|calor)/, protein: /prote/, carbs: /(hidratos|hc|carbo)/, fat: /^grasa/, notes: /(notas?|observ)/, time: /^(hora|horario)/,
};
export function parseDietTable(sheets, foods = [], { name } = {}) {
  const plans = [];
  const warnings = [];
  for (const sh of sheets) {
    const rows = sh.rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
    let hIdx = -1, map = null;
    for (let i = 0; i < Math.min(8, rows.length); i++) { const m = headerMap(rows[i], DIET_HDR); if (m.name != null && Object.keys(m).length >= 2) { hIdx = i; map = m; break; } }
    if (!map) {
      const text = (sheets.length > 1 ? sh.name + '\n' : '') + rows.map((r) => r.map((c) => String(c ?? '').trim()).filter(Boolean).join(' ')).join('\n');
      const res = parseDietText(text, foods);
      plans.push(...res.diet.dayPlans); warnings.push(...res.warnings);
      continue;
    }
    let plan = null, meal = null;
    for (const r of rows.slice(hIdx + 1)) {
      const get = (k) => (map[k] != null ? String(r[map[k]] ?? '').trim() : '');
      const dayVal = get('day') || (sheets.length > 1 ? sh.name : '');
      if (!plan || (dayVal && plan.name !== dayVal)) {
        const dh = isDietDayHeader(dayVal || '') || { type: 'any' };
        plan = newDayPlan(dayVal || 'Plan diario', dh.type, { weekdays: dh.weekdays || [] }); plans.push(plan); meal = null;
      }
      const mealVal = get('meal');
      if (mealVal && (!meal || meal.name.toLowerCase() !== (mealHeader(mealVal)?.label || mealVal).toLowerCase())) {
        const mh = mealHeader(mealVal) || { key: 'extra', label: mealVal };
        meal = newMeal(mh.key, { name: mh.label, time: get('time') || MEALS.find((x) => x.key === mh.key)?.time || '' }); plan.meals.push(meal);
      }
      const nm = get('name');
      if (!nm) continue;
      if (!meal) { meal = newMeal('extra', { name: 'Otras' }); plan.meals.push(meal); }
      const base = parseDietItem(`${get('qty')} ${get('unit')} ${nm}`.trim(), foods) || newDietItem({ name: nm });
      if (get('qty') && num(get('qty')) != null) { base.qty = num(get('qty')); base.unit = get('unit') ? canonicalUnit(get('unit')) : base.unit || 'g'; }
      const decl = {};
      for (const k of ['kcal', 'protein', 'carbs', 'fat']) if (num(get(k)) != null) decl[k] = num(get(k));
      if (Object.keys(decl).length) base.declared = decl;
      if (get('notes')) base.note = get('notes');
      meal.items.push(base);
    }
  }
  const filled = plans.filter((p) => p.meals.some((m) => m.items.length));
  if (!filled.length) warnings.push('No se ha reconocido la estructura de la tabla.');
  return { diet: newDiet({ name: name || 'Dieta importada', dayPlans: filled }), warnings };
}

/* ======================= ETIQUETA NUTRICIONAL (OCR) ======================= */
export function parseNutritionLabel(text) {
  const lines = String(text || '').toLowerCase().replace(/,/g, '.').replace(/o(?=\d)|(?<=\d)o/g, '0').split('\n').map((l) => l.trim()).filter(Boolean);
  const numsIn = (l) => (l.match(/<?\s*\d+(?:\.\d+)?/g) || []).map((x) => parseFloat(x.replace(/[<\s]/g, '')));
  const find = (re, not) => {
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i]) && !(not && not.test(lines[i]))) {
        let ns = numsIn(lines[i].replace(re, ' '));
        if (!ns.length && lines[i + 1]) ns = numsIn(lines[i + 1]);
        if (ns.length) return ns[0];
      }
    }
    return null;
  };
  const out = { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, salt: null };
  const all = lines.join(' ');
  const kc = all.match(/(\d+(?:\.\d+)?)\s*kcal/);
  if (kc) out.kcal = parseFloat(kc[1]);
  else { const kj = all.match(/(\d+(?:\.\d+)?)\s*kj/); if (kj) out.kcal = Math.round(parseFloat(kj[1]) / 4.184); }
  out.fat = find(/grasas?|l[ií]pidos|\bfat\b/, /saturad|satur|trans|mono|poli/);
  out.satFat = find(/saturad|saturates|satur/);
  out.carbs = find(/hidratos|carbohidratos|carbohydrate/);
  out.sugar = find(/az[uú]car|sugars?/);
  out.fiber = find(/fibra|fibre|fiber/);
  out.protein = find(/prote[ií]na|protein/);
  out.salt = find(/\bsal\b|\bsalt\b/);
  const found = Object.values(out).filter((v) => v != null).length;
  return { per100: out, found };
}
