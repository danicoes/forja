// Datos de demostración opcionales. Todos los registros llevan demo:true y se eliminan con un clic.
import { db, kv } from '../core/db.js';
import { uid, today, addDays, weekdayIdx, rangeDates, round } from '../core/utils.js';
import { newExercise, newDay, newRoutine, newDiet, newDayPlan, newMeal, newDietItem } from './parsers.js';
import { foodsMap, invalidateFoods } from './foods.js';
import { makeEntry, itemNutrients } from './nutrition.js';
import { invalidateCaches, getCircumstances, saveCircumstances } from './store.js';
import { packPhoto } from '../core/crypto.js';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export async function isDemoLoaded() { return !!(await kv.get('demoLoaded', false)); }

let loading = null;
export function loadDemo() { return (loading ||= doLoadDemo().finally(() => { loading = null; })); }
async function doLoadDemo() {
  if (await isDemoLoaded()) return;
  const R = rng(20261202);
  const t = today();
  const D = (o) => ({ ...o, demo: true });

  // Perfil (solo si no existe uno propio)
  const existing = await kv.get('profile', null);
  if (!existing) {
    await kv.set('profile', D({ name: 'Álex (demo)', age: 31, sex: 'male', height: 178, weight: 79.5, targetWeight: 82, bodyFat: 17, musclePct: 42, activity: 'moderate', experience: 'intermediate', trainingDays: [0, 1, 3, 4], sleepHours: 7, injuries: '', goal: 'gain', createdAt: Date.now() }));
  }

  // Rutina
  const ex = (name, muscle, sets, reps, rest, extra = {}) => newExercise({ name, muscle, sets, repsTarget: reps, rest, rir: '1-2', ...extra });
  const days = [
    newDay('Torso A', { weekdays: [0], exercises: [
      ex('Press banca con barra', 'Pecho', 4, '6-8', 150, { warmupSets: 2, alternatives: ['Press banca con mancuernas'] }),
      ex('Remo con barra', 'Espalda', 4, '8-10', 120, { alternatives: ['Remo en máquina'] }),
      ex('Press militar con barra', 'Hombros', 3, '6-8', 120),
      ex('Jalón al pecho', 'Espalda', 3, '10-12', 90),
      ex('Elevaciones laterales', 'Hombros', 3, '12-15', 60, { dropSet: true, notes: 'Última serie con descendente' }),
    ] }),
    newDay('Pierna A', { weekdays: [1], exercises: [
      ex('Sentadilla con barra', 'Cuádriceps', 4, '5-7', 180, { warmupSets: 3 }),
      ex('Peso muerto rumano', 'Isquiotibiales', 3, '8-10', 150),
      ex('Prensa de piernas', 'Cuádriceps', 3, '10-12', 120),
      ex('Curl femoral tumbado', 'Isquiotibiales', 3, '10-12', 90),
      ex('Elevación de talones de pie', 'Gemelos', 4, '10-15', 60),
    ] }),
    newDay('Torso B', { weekdays: [3], exercises: [
      ex('Press inclinado con mancuernas', 'Pecho', 3, '8-10', 120),
      ex('Dominadas', 'Espalda', 4, '6-10', 120, { notes: 'Con lastre si superas 10 repeticiones' }),
      ex('Remo en polea baja', 'Espalda', 3, '10-12', 90),
      ex('Curl con barra', 'Bíceps', 3, '8-12', 60, { supersetGroup: 'A' }),
      ex('Press francés', 'Tríceps', 3, '8-12', 60, { supersetGroup: 'A' }),
    ] }),
    newDay('Pierna B', { weekdays: [4], exercises: [
      ex('Peso muerto', 'Lumbares', 3, '4-6', 180, { warmupSets: 3 }),
      ex('Sentadilla búlgara', 'Cuádriceps', 3, '8-10', 120),
      ex('Hip thrust', 'Glúteos', 3, '8-12', 120),
      ex('Extensión de cuádriceps', 'Cuádriceps', 3, '12-15', 60),
      ex('Plancha', 'Abdominales', 3, '45 s', 60),
    ] }),
  ];
  const hasActiveRoutine = (await db.getAll('routines')).some((r) => r.status === 'active');
  const routine = D(newRoutine({ name: 'Torso / Pierna 4 días (demo)', description: 'Rutina de ejemplo de 4 días con doble progresión.', status: hasActiveRoutine ? 'draft' : 'active', scheduleMode: 'weekdays', days, createdAt: Date.now() - 80 * 864e5 }));
  const oldRoutine = D(newRoutine({ name: 'Full body 3 días (demo, anterior)', status: 'archived', archivedAt: Date.now() - 82 * 864e5, createdAt: Date.now() - 200 * 864e5, days: [newDay('Full body A', { exercises: [ex('Sentadilla con barra', 'Cuádriceps', 3, '8', 150), ex('Press banca con barra', 'Pecho', 3, '8', 150), ex('Remo con barra', 'Espalda', 3, '8', 120)] })] }));
  await db.putMany('routines', [routine, oldRoutine]);

  // Sesiones (10 semanas)
  const cfg = {
    'Press banca con barra': { base: 70, gain: 0.9, lo: 6, hi: 8 }, 'Remo con barra': { base: 62.5, gain: 0.8, lo: 8, hi: 10 }, 'Press militar con barra': { base: 42.5, gain: 0.5, lo: 6, hi: 8, stall: 5 },
    'Jalón al pecho': { base: 55, gain: 0.6, lo: 10, hi: 12 }, 'Elevaciones laterales': { base: 9, gain: 0.15, lo: 12, hi: 15 },
    'Sentadilla con barra': { base: 90, gain: 1.4, lo: 5, hi: 7, dip: true }, 'Peso muerto rumano': { base: 80, gain: 1, lo: 8, hi: 10 }, 'Prensa de piernas': { base: 160, gain: 3, lo: 10, hi: 12 },
    'Curl femoral tumbado': { base: 35, gain: 0.4, lo: 10, hi: 12 }, 'Elevación de talones de pie': { base: 60, gain: 1, lo: 10, hi: 15 },
    'Press inclinado con mancuernas': { base: 24, gain: 0.3, lo: 8, hi: 10 }, Dominadas: { base: 0, gain: 0, lo: 6, hi: 10, bw: true }, 'Remo en polea baja': { base: 55, gain: 0.7, lo: 10, hi: 12 },
    'Curl con barra': { base: 30, gain: 0.3, lo: 8, hi: 12 }, 'Press francés': { base: 25, gain: 0.3, lo: 8, hi: 12 },
    'Peso muerto': { base: 120, gain: 1.8, lo: 4, hi: 6 }, 'Sentadilla búlgara': { base: 16, gain: 0.3, lo: 8, hi: 10 }, 'Hip thrust': { base: 100, gain: 2, lo: 8, hi: 12 },
    'Extensión de cuádriceps': { base: 45, gain: 0.6, lo: 12, hi: 15 }, Plancha: { base: 0, gain: 0, lo: 45, hi: 45, bw: true },
  };
  const start = addDays(t, -70);
  const sessions = [];
  const dates = rangeDates(start, addDays(t, -1));
  const lastDates = {};
  dates.forEach((date) => { const d = days.find((x) => x.weekdays.includes(weekdayIdx(date))); if (d) lastDates[d.id] = date; });
  for (const date of dates) {
    const wd = weekdayIdx(date);
    const day = days.find((d) => d.weekdays.includes(wd));
    if (!day) continue;
    if (R() < 0.08 && date < addDays(t, -10)) continue; // alguna falta
    const week = Math.floor((new Date(date) - new Date(start)) / (7 * 864e5));
    const incomplete = R() < 0.06;
    const startedAt = new Date(date + 'T18:30:00').getTime() + Math.round(R() * 30) * 60000;
    const exs = [];
    day.exercises.forEach((e, ei) => {
      if (incomplete && ei >= 3) return;
      const c = cfg[e.name];
      const sets = [];
      const effWeek = c.stall && week > 10 - c.stall ? 10 - c.stall : week;
      let w = c.bw ? 0 : Math.round((c.base + c.gain * effWeek) / 2.5) * 2.5;
      if (c.base < 30 && !c.bw) w = Math.round((c.base + c.gain * effWeek) * 2) / 2;
      for (let k = 0; k < (e.warmupSets || 0); k++) sets.push({ type: 'warmup', weight: round(w * (0.4 + k * 0.2), 1), reps: 8 - k * 2, rir: null, rpe: null, done: true });
      const isDip = c.dip && date === lastDates[day.id];
      for (let s = 0; s < e.sets; s++) {
        let reps = c.lo + Math.floor(R() * (c.hi - c.lo + 1)) - (s > 1 ? Math.round(R()) : 0);
        if (c.bw && e.name === 'Dominadas') reps = Math.min(12, 6 + Math.floor(week / 3) + Math.round(R() * 2) - s);
        if (isDip) reps = Math.max(1, reps - 2);
        const rir = Math.max(0, Math.min(3, Math.round(1 + R() * 2 - s * 0.4)));
        sets.push({ type: 'normal', weight: w || null, reps: e.name === 'Plancha' ? 45 : Math.max(1, reps), rir, rpe: 10 - rir, done: true });
      }
      if (e.dropSet) sets.push({ type: 'drop', weight: round(w * 0.7, 1), reps: 10, rir: 0, rpe: 10, done: true });
      exs.push({ exerciseId: e.id, name: e.name, muscle: e.muscle, supersetGroup: e.supersetGroup, sets, notes: '', rest: e.rest, repsTarget: e.repsTarget });
    });
    if (incomplete) day.exercises.slice(3).forEach((e) => exs.push({ exerciseId: e.id, name: e.name, muscle: e.muscle, supersetGroup: e.supersetGroup, sets: Array.from({ length: e.sets }, () => ({ type: 'normal', weight: null, reps: null, rir: null, rpe: null, done: false })), notes: '', rest: e.rest, repsTarget: e.repsTarget }));
    sessions.push(D({ id: uid('s'), date, startedAt, endedAt: startedAt + (incomplete ? 42 : 62 + Math.round(R() * 20)) * 60000, routineId: routine.id, routineName: routine.name, dayId: day.id, dayName: day.name, status: incomplete ? 'incomplete' : 'completed', notes: incomplete ? 'Me faltó tiempo (demo)' : '', sessionRpe: 7 + Math.round(R() * 2), exercises: exs }));
  }
  await db.putMany('sessions', sessions);

  // Mediciones
  const ms = [];
  let w = 77.8;
  rangeDates(start, t).forEach((date, i) => {
    w += 0.036 + (R() - 0.5) * 0.25;
    if (i % 2 && i % 7 !== 0) return;
    const m = D({ id: uid('m'), date, weight: round(w + (R() - 0.5) * 0.6, 1) });
    if (i % 7 === 0) {
      const k = i / 70;
      Object.assign(m, {
        bodyFat: round(17.6 - k * 0.6 + (R() - 0.5) * 0.8, 1), muscleMass: round(33.4 + k * 0.9 + (R() - 0.5) * 0.3, 1), waist: round(81.5 + k * 0.4 + (R() - 0.5) * 0.6, 1),
        abdomen: round(84 + k * 0.3 + (R() - 0.5) * 0.6, 1), chest: round(100 + k * 1.6, 1), bicepL: round(35.6 + k * 0.8, 1), bicepR: round(36 + k * 0.8, 1),
        forearmL: round(29.5 + k * 0.3, 1), forearmR: round(29.8 + k * 0.3, 1), hip: round(96 + k * 0.4, 1), thighL: round(57 + k * 1, 1), thighR: round(57.4 + k * 1, 1),
        calfL: round(37 + k * 0.3, 1), calfR: round(37.2 + k * 0.3, 1), neck: round(38 + k * 0.2, 1), restingHR: 58 + Math.round(R() * 4),
        sleep: round(6.4 + R() * 1.6, 1), energy: 3 + Math.round(R() * 2), recovery: 3 + Math.round(R() * 2),
      });
      if (m.weight && m.bodyFat) m.fatMass = round((m.weight * m.bodyFat) / 100, 1);
    }
    ms.push(m);
  });
  await db.putMany('measurements', ms);

  // Receta y alimentos
  const recipe = D({ id: uid('rc'), name: 'Tortitas de avena y claras (demo)', servings: 2, cookedWeight: null, notes: 'Mezclar y hacer a la plancha.', ingredients: [
    { foodId: 'b:avena', name: 'Copos de avena', qty: 80, unit: 'g' }, { foodId: 'b:clara', name: 'Clara de huevo', qty: 6, unit: 'unidad' }, { foodId: 'b:platano', name: 'Plátano', qty: 1, unit: 'unidad' },
  ] });
  await db.put('recipes', recipe);
  invalidateFoods();

  // Dieta
  const I = (foodId, name, qty, unit, extra = {}) => newDietItem({ foodId, name, qty, unit, ...extra });
  const train = newDayPlan('Día de entrenamiento', 'train', { meals: [
    newMeal('desayuno', { time: '08:00', items: [I('b:avena', 'Copos de avena', 80, 'g'), I('b:leche-semi', 'Leche semidesnatada', 300, 'ml'), I('b:platano', 'Plátano', 1, 'unidad'), I('b:nueces', 'Nueces', 20, 'g')] }),
    newMeal('media', { time: '11:00', items: [I('b:yogur-griego-0', 'Yogur griego 0 %', 2, 'unidad'), I('b:manzana', 'Manzana', 1, 'unidad'), I('b:almendras', 'Almendras', 25, 'g')] }),
    newMeal('comida', { time: '14:30', items: [I('b:arroz-blanco', 'Arroz blanco', 100, 'g', { state: 'crudo' }), I('b:pollo-pechuga', 'Pechuga de pollo', 200, 'g', { state: 'crudo' }), I('b:brocoli', 'Brócoli', 150, 'g'), I('b:aceite-oliva', 'Aceite de oliva', 1, 'cucharada'), I(null, 'Salsa de tomate casera', 50, 'g', { note: 'Sin datos nutricionales: asígnale un alimento' })] }),
    newMeal('merienda', { time: '18:00', items: [I('b:pan-integral', 'Pan integral', 2, 'rebanada'), I('b:atun-natural', 'Atún al natural', 1, 'lata'), I('b:tomate', 'Tomate', 1, 'unidad')] }),
    newMeal('cena', { time: '21:30', items: [I('b:salmon', 'Salmón', 150, 'g'), I('b:patata', 'Patata', 250, 'g'), I('b:judias-verdes', 'Judías verdes', 150, 'g'), I('b:aceite-oliva', 'Aceite de oliva', 1, 'cucharada')] }),
  ] });
  const rest = newDayPlan('Día de descanso', 'rest', { meals: [
    newMeal('desayuno', { time: '08:30', items: [I('r:' + recipe.id, 'Tortitas de avena y claras', 1, 'ración'), I('b:leche-semi', 'Leche semidesnatada', 250, 'ml'), I('b:fresas', 'Fresas', 150, 'g')] }),
    newMeal('comida', { time: '14:30', items: [I('b:arroz-blanco', 'Arroz cocido', 200, 'g', { state: 'cocinado' }), I('b:pavo-pechuga', 'Pechuga de pavo', 180, 'g'), I('b:calabacin', 'Calabacín', 1, 'unidad'), I('b:aceite-oliva', 'Aceite de oliva', 1, 'cucharada')] }),
    newMeal('merienda', { time: '18:00', items: [I('b:queso-batido-0', 'Queso batido 0 %', 250, 'g'), I('b:arandanos', 'Arándanos', 100, 'g'), I('b:nueces', 'Nueces', 20, 'g')] }),
    newMeal('cena', { time: '21:30', items: [I('b:huevo', 'Huevos', 3, 'unidad'), I('b:espinacas', 'Espinacas', 150, 'g'), I('b:pan-integral', 'Pan integral', 2, 'rebanada'), I('b:aguacate', 'Aguacate', 0.5, 'unidad')] }),
  ] });
  const hasActiveDiet = (await db.getAll('diets')).some((d) => d.status === 'active');
  const diet = D(newDiet({ name: 'Volumen limpio (demo)', author: 'Nutricionista (ejemplo)', notes: 'Pesos en crudo salvo que se indique. Dieta de ejemplo para probar la app.', status: hasActiveDiet ? 'draft' : 'active', dayPlans: [train, rest], createdAt: Date.now() - 30 * 864e5 }));
  await db.put('diets', diet);

  // Diario de los últimos 14 días (realizado vs planificado)
  const foods = await foodsMap();
  const entries = [], dayLogs = [];
  const existingDays = new Set((await db.getAll('days')).map((d) => d.date));
  for (const date of rangeDates(addDays(t, -13), t)) {
    const isTrain = [0, 1, 3, 4].includes(weekdayIdx(date));
    const plan = isTrain ? train : rest;
    const log = D({ date, waterMl: date === t ? 1250 : 1750 + Math.round(R() * 6) * 250, meals: {} });
    const nowH = new Date().getHours();
    for (const meal of plan.meals) {
      if (date === t && Number(meal.time.slice(0, 2)) > nowH) continue;
      const roll = R();
      if (roll < 0.08) { log.meals[meal.id] = { status: 'skipped', at: Date.now() }; continue; }
      const ids = [];
      const subs = [];
      for (const it of meal.items) {
        const f = it.foodId ? foods.get(it.foodId) : null;
        let qty = it.qty, name = it.name, food = f, source = 'plan', note = '';
        if (roll > 0.9 && it.foodId === 'b:pollo-pechuga') { food = foods.get('b:pavo-pechuga'); name = food.name; source = 'substitution'; note = `En lugar de ${it.name}`; subs.push({ from: it.name, to: name }); }
        else if (roll > 0.82 && roll <= 0.9 && unitIsG(it.unit)) qty = Math.round(it.qty * 1.2);
        const e = D(makeEntry({ date, meal: meal.key, food, qty, unit: it.unit, state: it.state, name, source, note, planRef: { dietId: diet.id, planId: plan.id, mealId: meal.id, itemId: it.id } }));
        entries.push(e); ids.push(e.id);
      }
      log.meals[meal.id] = { status: subs.length ? 'substituted' : roll > 0.82 ? 'modified' : 'done', at: Date.now(), entryIds: ids, substitutions: subs };
    }
    if (R() < 0.3 && date !== t) entries.push(D(makeEntry({ date, meal: 'extra', food: foods.get('b:chocolate-85'), qty: 20, unit: 'g', source: 'extra' })));
    if (!existingDays.has(date)) dayLogs.push(log);
  }
  await db.putMany('diary', entries);
  await db.putMany('days', dayLogs);
  await db.put('savedMeals', D({ id: uid('sm'), name: 'Desayuno habitual (demo)', items: train.meals[0].items.map((i) => ({ foodId: i.foodId, name: i.name, qty: i.qty, unit: i.unit })) }));

  // Recordatorios, despensa, precios
  await db.putMany('reminders', [
    D({ id: uid('rm'), title: 'Pesarse en ayunas', type: 'weigh', time: '08:00', days: [0, 3], enabled: true }),
    D({ id: uid('rm'), title: 'Entrenamiento', type: 'workout', time: '18:15', days: [0, 1, 3, 4], enabled: true }),
    D({ id: uid('rm'), title: 'Hacer la compra', type: 'shopping', time: '10:00', days: [5], enabled: true }),
    D({ id: uid('rm'), title: 'Medidas y fotos de progreso', type: 'measure', time: '09:00', days: [6], enabled: true }),
    D({ id: uid('rm'), title: 'Preparar táperes de la semana', type: 'custom', time: '19:00', days: [6], enabled: false }),
  ]);
  await db.putMany('pantry', [D({ id: 'b:arroz-blanco', name: 'Arroz blanco', qty: 1000, unit: 'g' }), D({ id: 'b:aceite-oliva', name: 'Aceite de oliva', qty: 500, unit: 'ml' }), D({ id: 'b:avena', name: 'Copos de avena', qty: 400, unit: 'g' })]);
  await db.putMany('prices', [
    D({ id: 'b:pollo-pechuga', name: 'Pechuga de pollo', price: 7.2, per: 'kg' }), D({ id: 'b:salmon', name: 'Salmón', price: 14.5, per: 'kg' }), D({ id: 'b:arroz-blanco', name: 'Arroz blanco', price: 1.6, per: 'kg' }),
    D({ id: 'b:avena', name: 'Copos de avena', price: 1.9, per: 'kg' }), D({ id: 'b:huevo', name: 'Huevos', price: 0.27, per: 'unidad' }), D({ id: 'b:leche-semi', name: 'Leche semidesnatada', price: 1, per: 'l' }),
    D({ id: 'b:platano', name: 'Plátano', price: 0.25, per: 'unidad' }), D({ id: 'b:yogur-griego-0', name: 'Yogur griego 0 %', price: 0.45, per: 'unidad' }),
  ]);
  await db.put('shopExtras', D({ id: uid('x'), name: 'Papel de cocina (demo)', qty: '1 paquete', category: 'Otros productos' }));

  // Fotos de ejemplo (dibujadas, claramente marcadas como demo)
  const photoDates = [addDays(t, -63), addDays(t, -35), addDays(t, -7)];
  const photos = [];
  for (const [i, date] of photoDates.entries()) for (const pose of ['front', 'side', 'back']) {
    const blob = await demoPhoto(pose, i, date);
    if (blob) photos.push(D({ id: uid('ph'), date, pose, notes: 'Imagen de ejemplo', ...(await packPhoto(blob)) }));
  }
  await db.putMany('photos', photos);

  const c = await getCircumstances();
  c.injuries = [...(c.injuries || []), { id: uid('inj'), area: 'Hombro izquierdo', note: 'Molestia leve en press por encima de la cabeza (demo)', from: addDays(t, -5), to: null, active: true, demo: true }];
  await saveCircumstances(c);
  await kv.set('demoLoaded', true);
  invalidateCaches();
}
function unitIsG(u) { return u === 'g' || u === 'ml'; }

async function demoPhoto(pose, stage, date) {
  try {
    const c = document.createElement('canvas');
    c.width = 360; c.height = 480;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 480);
    grad.addColorStop(0, '#2b2b3a'); grad.addColorStop(1, '#14141c');
    g.fillStyle = grad; g.fillRect(0, 0, 360, 480);
    g.fillStyle = '#5a5a78';
    const s = 1 + stage * 0.04;
    g.beginPath(); g.ellipse(180, 95, 34, 40, 0, 0, Math.PI * 2); g.fill();
    const w = (pose === 'side' ? 70 : 120) * s;
    g.beginPath(); g.roundRect(180 - w / 2, 145, w, 170, 40); g.fill();
    g.beginPath(); g.roundRect(180 - w / 2 + 6, 300, w / 2 - 10, 150, 20); g.fill();
    g.beginPath(); g.roundRect(184, 300, w / 2 - 10, 150, 20); g.fill();
    if (pose !== 'side') { g.beginPath(); g.roundRect(180 - w / 2 - 34 * s, 150, 30 * s, 150, 16); g.fill(); g.beginPath(); g.roundRect(180 + w / 2 + 4, 150, 30 * s, 150, 16); g.fill(); }
    g.fillStyle = '#fff'; g.font = 'bold 20px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('FOTO DE DEMOSTRACIÓN', 180, 34);
    g.font = '15px system-ui, sans-serif';
    g.fillText(`${{ front: 'Frente', side: 'Perfil', back: 'Espalda' }[pose]} · ${date}`, 180, 470);
    return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
  } catch { return null; }
}

export async function removeDemo() {
  const stores = ['routines', 'sessions', 'foods', 'recipes', 'diary', 'days', 'savedMeals', 'diets', 'measurements', 'photos', 'reminders', 'pantry', 'prices', 'shopExtras'];
  let n = 0;
  for (const s of stores) n += await db.deleteWhere(s, (r) => r.demo === true);
  const p = await kv.get('profile', null);
  if (p?.demo) await kv.del('profile');
  const c = await getCircumstances();
  c.injuries = (c.injuries || []).filter((i) => !i.demo);
  c.vacations = (c.vacations || []).filter((v) => !v.demo);
  await saveCircumstances(c);
  await kv.set('demoLoaded', false);
  invalidateCaches(); invalidateFoods();
  return n;
}
