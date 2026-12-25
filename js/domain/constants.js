// Constantes del dominio (textos en español de España, sistema métrico).

export const GOALS = {
  gain: 'Ganar masa muscular',
  lose: 'Perder grasa',
  recomp: 'Recomposición corporal',
  strength: 'Mejorar la fuerza',
  maintain: 'Mantenimiento',
};
export const ACTIVITY = [
  { id: 'sedentary', label: 'Sedentaria', desc: 'Trabajo sentado, poco movimiento diario', f: 1.2 },
  { id: 'light', label: 'Ligera', desc: 'Algo de movimiento o 1-3 entrenos/semana', f: 1.375 },
  { id: 'moderate', label: 'Moderada', desc: '3-5 entrenos/semana o trabajo activo', f: 1.55 },
  { id: 'high', label: 'Alta', desc: '6-7 entrenos/semana o trabajo físico', f: 1.725 },
  { id: 'very_high', label: 'Muy alta', desc: 'Doble sesión o trabajo muy físico', f: 1.9 },
];
export const EXPERIENCE = {
  novice: 'Principiante (menos de 1 año)',
  intermediate: 'Intermedio (1-3 años)',
  advanced: 'Avanzado (más de 3 años)',
};
export const SEX = { male: 'Hombre', female: 'Mujer' };

export const MUSCLES = ['Pecho', 'Espalda', 'Hombros', 'Bíceps', 'Tríceps', 'Antebrazos', 'Trapecio', 'Abdominales', 'Lumbares', 'Glúteos', 'Cuádriceps', 'Isquiotibiales', 'Aductores', 'Gemelos', 'Cuerpo completo', 'Cardio', 'Otro'];

export const MEALS = [
  { key: 'desayuno', label: 'Desayuno', time: '08:00' },
  { key: 'media', label: 'Media mañana', time: '11:00' },
  { key: 'comida', label: 'Comida', time: '14:30' },
  { key: 'merienda', label: 'Merienda', time: '18:00' },
  { key: 'cena', label: 'Cena', time: '21:30' },
  { key: 'extra', label: 'Comidas adicionales', time: '' },
];
export const mealLabel = (k) => MEALS.find((m) => m.key === k)?.label || k;

export const NUTRIENTS = [
  { key: 'kcal', label: 'Calorías', unit: 'kcal', dec: 0 },
  { key: 'protein', label: 'Proteínas', unit: 'g', dec: 1 },
  { key: 'carbs', label: 'Hidratos de carbono', unit: 'g', dec: 1 },
  { key: 'fat', label: 'Grasas', unit: 'g', dec: 1 },
  { key: 'fiber', label: 'Fibra', unit: 'g', dec: 1 },
  { key: 'sugar', label: 'Azúcares', unit: 'g', dec: 1 },
  { key: 'satFat', label: 'Grasas saturadas', unit: 'g', dec: 1 },
  { key: 'salt', label: 'Sal', unit: 'g', dec: 2 },
];
export const NUTRIENT_KEYS = NUTRIENTS.map((n) => n.key);

export const SHOP_CATEGORIES = ['Carnes', 'Pescados', 'Huevos', 'Lácteos', 'Frutas', 'Verduras', 'Cereales y legumbres', 'Frutos secos', 'Congelados', 'Bebidas', 'Otros productos'];

export const MEASURE_GROUPS = [
  { id: 'comp', label: 'Composición corporal' },
  { id: 'per', label: 'Perímetros' },
  { id: 'well', label: 'Bienestar y recuperación' },
];
// goal: dirección deseable según objetivo → la interpretación se hace en calc.js
export const MEASURE_FIELDS = [
  { key: 'weight', label: 'Peso corporal', unit: 'kg', group: 'comp', dec: 1 },
  { key: 'bodyFat', label: 'Grasa corporal', unit: '%', group: 'comp', dec: 1 },
  { key: 'muscleMass', label: 'Masa muscular', unit: 'kg', group: 'comp', dec: 1 },
  { key: 'fatMass', label: 'Masa grasa', unit: 'kg', group: 'comp', dec: 1, hint: 'Si lo dejas vacío se calcula con peso × % grasa' },
  { key: 'waist', label: 'Cintura', unit: 'cm', group: 'per', dec: 1 },
  { key: 'abdomen', label: 'Abdomen (ombligo)', unit: 'cm', group: 'per', dec: 1 },
  { key: 'chest', label: 'Pecho', unit: 'cm', group: 'per', dec: 1 },
  { key: 'bicepL', label: 'Bíceps izquierdo', unit: 'cm', group: 'per', dec: 1 },
  { key: 'bicepR', label: 'Bíceps derecho', unit: 'cm', group: 'per', dec: 1 },
  { key: 'forearmL', label: 'Antebrazo izquierdo', unit: 'cm', group: 'per', dec: 1 },
  { key: 'forearmR', label: 'Antebrazo derecho', unit: 'cm', group: 'per', dec: 1 },
  { key: 'hip', label: 'Cadera', unit: 'cm', group: 'per', dec: 1 },
  { key: 'thighL', label: 'Muslo izquierdo', unit: 'cm', group: 'per', dec: 1 },
  { key: 'thighR', label: 'Muslo derecho', unit: 'cm', group: 'per', dec: 1 },
  { key: 'calfL', label: 'Gemelo izquierdo', unit: 'cm', group: 'per', dec: 1 },
  { key: 'calfR', label: 'Gemelo derecho', unit: 'cm', group: 'per', dec: 1 },
  { key: 'neck', label: 'Cuello', unit: 'cm', group: 'per', dec: 1 },
  { key: 'restingHR', label: 'Frecuencia cardíaca en reposo', unit: 'lpm', group: 'well', dec: 0 },
  { key: 'sleep', label: 'Horas de sueño', unit: 'h', group: 'well', dec: 1 },
  { key: 'energy', label: 'Nivel de energía', unit: '/5', group: 'well', dec: 0, scale: true },
  { key: 'recovery', label: 'Estado de recuperación', unit: '/5', group: 'well', dec: 0, scale: true },
];
export const measureField = (k) => MEASURE_FIELDS.find((f) => f.key === k);

export const REMINDER_TYPES = {
  workout: { label: 'Entrenamiento', icon: 'dumbbell' },
  meal: { label: 'Comida', icon: 'utensils' },
  water: { label: 'Agua', icon: 'droplet' },
  weigh: { label: 'Registro de peso', icon: 'scale' },
  measure: { label: 'Mediciones corporales', icon: 'ruler' },
  photo: { label: 'Fotos de progreso', icon: 'camera' },
  shopping: { label: 'Compra', icon: 'cart' },
  custom: { label: 'Personalizado', icon: 'bell' },
};

export const PHOTO_POSES = { front: 'Frente', side: 'Perfil', back: 'Espalda' };

export const DEFAULT_SETTINGS = {
  theme: 'auto',
  effortField: 'rir', // 'rir' | 'rpe' | 'both'
  restDefault: 90,
  autoRest: true,
  sound: true,
  vibrate: true,
  keepAwake: true,
  waterStep: 250,
  shoppingDays: [5],
  weighDays: [0],
  measureEveryDays: 14,
  photoEveryDays: 28,
  offEnabled: true,
  ocrEnabled: true,
  notif: { master: false, workout: true, meal: true, water: false, weigh: true, measure: true, photo: true, shopping: true, custom: true, rest: true },
};
