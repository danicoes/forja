// Base de alimentos y cálculo nutricional.
//
// La base incluida contiene alimentos genéricos frecuentes con valores de referencia
// aproximados por 100 g de porción comestible (principalmente USDA FoodData Central;
// lácteos con valores típicos del etiquetado español). Los productos envasados varían:
// para ellos usa el código de barras, la foto de la etiqueta o la búsqueda en Open Food Facts.
// Cuando un dato no se conoce se deja en null (nunca se inventa).
import { db, kv } from '../core/db.js';
import { normalize, tokens, round } from '../core/utils.js';
import { NUTRIENT_KEYS } from './constants.js';

const SRC = 'Referencia genérica (USDA FDC, aprox.)';
// B(id, nombre, categoría, kcal, prot, hc, grasa, fibra, azúcar, saturada, extras)
function B(id, name, category, kcal, protein, carbs, fat, fiber, sugar, satFat, ext = {}) {
  return {
    id: 'b:' + id, name, category, source: 'base', sourceNote: ext.src || SRC,
    per100: { kcal, protein, carbs, fat, fiber, sugar, satFat, salt: ext.salt ?? null },
    unit: ext.ml ? 'ml' : 'g', density: ext.density || 1, units: ext.units || [], cookedFactor: ext.cf || null, aliases: ext.al || [],
  };
}
const ES = 'Valor típico del etiquetado en España (aprox.)';

export const BASE_FOODS = [
  // Carnes
  B('pollo-pechuga', 'Pechuga de pollo (cruda)', 'Carnes', 120, 22.5, 0, 2.6, 0, 0, 0.56, { cf: 0.75, al: ['pollo', 'pechuga', 'filete de pollo', 'pechugas de pollo'], units: [{ name: 'filete', g: 150 }] }),
  B('pollo-muslo', 'Contramuslo de pollo sin piel (crudo)', 'Carnes', 121, 19.7, 0, 4.1, 0, 0, 1.04, { cf: 0.75, al: ['muslo de pollo', 'contramuslo'] }),
  B('pavo-pechuga', 'Pechuga de pavo (cruda)', 'Carnes', 114, 23.7, 0, 1.5, 0, 0, 0.4, { cf: 0.75, al: ['pavo', 'filete de pavo'], units: [{ name: 'filete', g: 150 }] }),
  B('ternera-picada-5', 'Carne picada de vacuno 5 % grasa (cruda)', 'Carnes', 137, 21.4, 0, 5, 0, 0, 2.26, { cf: 0.75, al: ['carne picada', 'picada de ternera', 'ternera picada'] }),
  B('vacuno-picada-15', 'Carne picada de vacuno 15 % grasa (cruda)', 'Carnes', 215, 18.6, 0, 15, 0, 0, 5.7, { cf: 0.72, al: ['picada de vacuno'] }),
  B('cerdo-lomo', 'Lomo de cerdo magro (crudo)', 'Carnes', 143, 21.4, 0, 5.7, 0, 0, 1.95, { cf: 0.75, al: ['lomo', 'cinta de lomo', 'lomo de cerdo'], units: [{ name: 'filete', g: 120 }] }),
  // Pescados
  B('salmon', 'Salmón (crudo)', 'Pescados', 208, 20.4, 0, 13.4, 0, 0, 3.05, { cf: 0.8, al: ['salmon'], units: [{ name: 'lomo', g: 125 }] }),
  B('bacalao', 'Bacalao fresco (crudo)', 'Pescados', 82, 17.8, 0, 0.7, 0, 0, 0.13, { cf: 0.8, al: ['bacalao'] }),
  B('atun-natural', 'Atún al natural en lata (escurrido)', 'Pescados', 116, 25.5, 0, 0.8, 0, 0, 0.23, { al: ['atun', 'atun al natural', 'lata de atun'], units: [{ name: 'lata', g: 56 }] }),
  B('atun-aceite', 'Atún en aceite en lata (escurrido)', 'Pescados', 198, 29.1, 0, 8.2, 0, 0, 1.53, { al: ['atun en aceite'], units: [{ name: 'lata', g: 56 }] }),
  B('sardinas-aceite', 'Sardinas en aceite (escurridas)', 'Pescados', 208, 24.6, 0, 11.5, 0, 0, 1.53, { al: ['sardinas'], units: [{ name: 'lata', g: 85 }] }),
  B('gambas', 'Gambas / langostinos (crudos)', 'Pescados', 85, 20.1, 0, 0.5, 0, 0, 0.1, { al: ['gambas', 'langostinos'] }),
  // Huevos
  B('huevo', 'Huevo entero', 'Huevos', 143, 12.6, 0.7, 9.5, 0, 0.4, 3.13, { al: ['huevo', 'huevos', 'huevo entero'], units: [{ name: 'unidad', g: 55 }] }),
  B('clara', 'Clara de huevo', 'Huevos', 52, 10.9, 0.7, 0.2, 0, 0.7, 0, { al: ['clara', 'claras', 'claras de huevo'], units: [{ name: 'unidad', g: 33 }] }),
  // Lácteos
  B('leche-entera', 'Leche entera', 'Lácteos', 63, 3.1, 4.6, 3.6, 0, 4.6, 2.4, { ml: true, density: 1.03, src: ES, al: ['leche entera'], units: [{ name: 'vaso', g: 258 }] }),
  B('leche-semi', 'Leche semidesnatada', 'Lácteos', 46, 3.1, 4.7, 1.6, 0, 4.7, 1.0, { ml: true, density: 1.03, src: ES, al: ['leche', 'leche semi', 'leche semidesnatada'], units: [{ name: 'vaso', g: 258 }] }),
  B('leche-desnatada', 'Leche desnatada', 'Lácteos', 34, 3.2, 4.8, 0.2, 0, 4.8, 0.1, { ml: true, density: 1.03, src: ES, al: ['leche desnatada'], units: [{ name: 'vaso', g: 258 }] }),
  B('yogur-natural', 'Yogur natural', 'Lácteos', 61, 3.5, 4.7, 3.3, 0, 4.7, 2.1, { al: ['yogur', 'yogur natural'], units: [{ name: 'unidad', g: 125 }] }),
  B('yogur-griego-0', 'Yogur griego natural 0 %', 'Lácteos', 59, 10.2, 3.6, 0.4, 0, 3.2, 0.1, { al: ['yogur griego 0', 'griego 0', 'yogur griego desnatado'], units: [{ name: 'unidad', g: 125 }] }),
  B('yogur-griego', 'Yogur griego natural entero', 'Lácteos', 97, 9, 4, 5, 0, 4, 2.4, { al: ['yogur griego'], units: [{ name: 'unidad', g: 125 }] }),
  B('queso-batido-0', 'Queso fresco batido 0 %', 'Lácteos', 46, 8, 3.6, 0.2, 0, 3.6, 0.1, { src: ES, al: ['queso batido', 'queso fresco batido'] }),
  B('cottage', 'Queso cottage bajo en grasa', 'Lácteos', 81, 10.5, 4.8, 2.3, 0, 4, 1.24, { al: ['cottage', 'requeson'] }),
  B('mozzarella', 'Mozzarella', 'Lácteos', 300, 22.2, 2.2, 22.4, 0, 1, 13.2, { al: ['mozzarella'], units: [{ name: 'unidad', g: 125 }] }),
  // Cereales y legumbres
  B('arroz-blanco', 'Arroz blanco (crudo)', 'Cereales y legumbres', 365, 7.1, 80, 0.7, 1.3, 0.1, 0.18, { cf: 2.8, al: ['arroz', 'arroz blanco', 'arroz basmati'], units: [{ name: 'ración', g: 80 }] }),
  B('arroz-integral', 'Arroz integral (crudo)', 'Cereales y legumbres', 370, 7.9, 77.2, 2.9, 3.5, 0.9, 0.58, { cf: 2.9, al: ['arroz integral'], units: [{ name: 'ración', g: 80 }] }),
  B('pasta', 'Pasta seca', 'Cereales y legumbres', 371, 13, 74.7, 1.5, 3.2, 2.7, 0.28, { cf: 2.3, al: ['pasta', 'macarrones', 'espaguetis', 'spaghetti', 'fideos', 'tallarines'], units: [{ name: 'ración', g: 80 }] }),
  B('avena', 'Copos de avena', 'Cereales y legumbres', 379, 13.2, 67.7, 6.5, 10.1, 1, 1.11, { al: ['avena', 'copos de avena', 'harina de avena'] }),
  B('pan-blanco', 'Pan de molde blanco', 'Cereales y legumbres', 266, 8.9, 49.2, 3.3, 2.7, 5.7, 0.72, { al: ['pan', 'pan de molde', 'pan blanco'], units: [{ name: 'rebanada', g: 28 }] }),
  B('pan-integral', 'Pan integral', 'Cereales y legumbres', 252, 12.5, 42.7, 3.5, 6, 4.4, 0.72, { al: ['pan integral', 'pan de molde integral'], units: [{ name: 'rebanada', g: 30 }] }),
  B('tortitas-arroz', 'Tortitas de arroz', 'Cereales y legumbres', 387, 8.2, 81.5, 2.8, 4.2, 0.9, 0.6, { al: ['tortitas de arroz', 'tortita de arroz'], units: [{ name: 'unidad', g: 9 }] }),
  B('quinoa', 'Quinoa (cruda)', 'Cereales y legumbres', 368, 14.1, 64.2, 6.1, 7, null, 0.71, { cf: 3, al: ['quinoa', 'quinua'] }),
  B('lentejas', 'Lentejas secas (crudas)', 'Cereales y legumbres', 352, 24.6, 63.4, 1.1, 10.7, 2, 0.15, { cf: 2.9, al: ['lentejas'] }),
  B('garbanzos', 'Garbanzos secos (crudos)', 'Cereales y legumbres', 378, 20.5, 63, 6, 12.2, 10.7, 0.6, { cf: 2.3, al: ['garbanzos'] }),
  B('alubias', 'Alubias blancas secas (crudas)', 'Cereales y legumbres', 333, 23.4, 60.3, 0.9, 15.2, 2.1, 0.22, { cf: 2.5, al: ['alubias', 'judias blancas'] }),
  B('patata', 'Patata (cruda)', 'Verduras', 77, 2.1, 17.5, 0.1, 2.1, 0.8, 0.03, { cf: 1, al: ['patata', 'patatas'], units: [{ name: 'unidad', g: 200 }] }),
  B('boniato', 'Boniato (crudo)', 'Verduras', 86, 1.6, 20.1, 0.1, 3, 4.2, 0.02, { al: ['boniato', 'batata'], units: [{ name: 'unidad', g: 200 }] }),
  // Frutas
  B('platano', 'Plátano', 'Frutas', 89, 1.1, 22.8, 0.3, 2.6, 12.2, 0.11, { al: ['platano', 'platanos', 'banana'], units: [{ name: 'unidad', g: 120 }] }),
  B('manzana', 'Manzana', 'Frutas', 52, 0.3, 13.8, 0.2, 2.4, 10.4, 0.03, { al: ['manzana', 'manzanas'], units: [{ name: 'unidad', g: 180 }] }),
  B('naranja', 'Naranja', 'Frutas', 47, 0.9, 11.8, 0.1, 2.4, 9.4, 0.02, { al: ['naranja', 'naranjas'], units: [{ name: 'unidad', g: 150 }] }),
  B('mandarina', 'Mandarina', 'Frutas', 53, 0.8, 13.3, 0.3, 1.8, 10.6, 0.04, { al: ['mandarina', 'mandarinas'], units: [{ name: 'unidad', g: 75 }] }),
  B('fresas', 'Fresas', 'Frutas', 32, 0.7, 7.7, 0.3, 2, 4.9, 0.02, { al: ['fresas', 'fresa'] }),
  B('arandanos', 'Arándanos', 'Frutas', 57, 0.7, 14.5, 0.3, 2.4, 10, 0.03, { al: ['arandanos'] }),
  B('kiwi', 'Kiwi', 'Frutas', 61, 1.1, 14.7, 0.5, 3, 9, 0.03, { al: ['kiwi', 'kiwis'], units: [{ name: 'unidad', g: 75 }] }),
  B('pera', 'Pera', 'Frutas', 57, 0.4, 15.2, 0.1, 3.1, 9.8, 0.01, { al: ['pera', 'peras'], units: [{ name: 'unidad', g: 170 }] }),
  B('uvas', 'Uvas', 'Frutas', 69, 0.7, 18.1, 0.2, 0.9, 15.5, 0.05, { al: ['uvas', 'uva'] }),
  B('pina', 'Piña', 'Frutas', 50, 0.5, 13.1, 0.1, 1.4, 9.9, 0.01, { al: ['pina'] }),
  B('sandia', 'Sandía', 'Frutas', 30, 0.6, 7.6, 0.2, 0.4, 6.2, 0.02, { al: ['sandia'] }),
  B('melon', 'Melón', 'Frutas', 34, 0.8, 8.2, 0.2, 0.9, 7.9, 0.05, { al: ['melon'] }),
  B('melocoton', 'Melocotón', 'Frutas', 39, 0.9, 9.5, 0.3, 1.5, 8.4, 0.02, { al: ['melocoton', 'melocotones'], units: [{ name: 'unidad', g: 150 }] }),
  B('aguacate', 'Aguacate', 'Frutas', 160, 2, 8.5, 14.7, 6.7, 0.7, 2.13, { al: ['aguacate'], units: [{ name: 'unidad', g: 150 }] }),
  B('datiles', 'Dátiles (Medjool)', 'Frutas', 277, 1.8, 75, 0.2, 6.7, 66.5, 0, { al: ['datiles', 'datil'], units: [{ name: 'unidad', g: 24 }] }),
  // Verduras
  B('brocoli', 'Brócoli', 'Verduras', 34, 2.8, 6.6, 0.4, 2.6, 1.7, 0.04, { al: ['brocoli'] }),
  B('espinacas', 'Espinacas', 'Verduras', 23, 2.9, 3.6, 0.4, 2.2, 0.4, 0.06, { al: ['espinacas', 'espinaca'] }),
  B('lechuga', 'Lechuga romana', 'Verduras', 17, 1.2, 3.3, 0.3, 2.1, 1.2, 0.04, { al: ['lechuga', 'ensalada verde', 'mezclum'] }),
  B('tomate', 'Tomate', 'Verduras', 18, 0.9, 3.9, 0.2, 1.2, 2.6, 0.03, { al: ['tomate', 'tomates'], units: [{ name: 'unidad', g: 120 }] }),
  B('zanahoria', 'Zanahoria', 'Verduras', 41, 0.9, 9.6, 0.2, 2.8, 4.7, 0.04, { al: ['zanahoria', 'zanahorias'], units: [{ name: 'unidad', g: 70 }] }),
  B('cebolla', 'Cebolla', 'Verduras', 40, 1.1, 9.3, 0.1, 1.7, 4.2, 0.04, { al: ['cebolla'], units: [{ name: 'unidad', g: 110 }] }),
  B('pimiento-rojo', 'Pimiento rojo', 'Verduras', 31, 1, 6, 0.3, 2.1, 4.2, 0.03, { al: ['pimiento rojo', 'pimiento'], units: [{ name: 'unidad', g: 150 }] }),
  B('pimiento-verde', 'Pimiento verde', 'Verduras', 20, 0.9, 4.6, 0.2, 1.7, 2.4, 0.06, { al: ['pimiento verde'], units: [{ name: 'unidad', g: 120 }] }),
  B('calabacin', 'Calabacín', 'Verduras', 17, 1.2, 3.1, 0.3, 1, 2.5, 0.08, { al: ['calabacin'], units: [{ name: 'unidad', g: 200 }] }),
  B('pepino', 'Pepino', 'Verduras', 15, 0.7, 3.6, 0.1, 0.5, 1.7, 0.04, { al: ['pepino'], units: [{ name: 'unidad', g: 200 }] }),
  B('champinones', 'Champiñones', 'Verduras', 22, 3.1, 3.3, 0.3, 1, 2, 0.05, { al: ['champinones', 'setas'] }),
  B('judias-verdes', 'Judías verdes', 'Verduras', 31, 1.8, 7, 0.2, 2.7, 3.3, 0.05, { al: ['judias verdes'] }),
  B('coliflor', 'Coliflor', 'Verduras', 25, 1.9, 5, 0.3, 2, 1.9, 0.13, { al: ['coliflor'] }),
  B('berenjena', 'Berenjena', 'Verduras', 25, 1, 5.9, 0.2, 3, 3.5, 0.03, { al: ['berenjena'], units: [{ name: 'unidad', g: 250 }] }),
  B('esparragos', 'Espárragos verdes', 'Verduras', 20, 2.2, 3.9, 0.1, 2.1, 1.9, 0.04, { al: ['esparragos', 'esparragos verdes', 'trigueros'] }),
  B('ajo', 'Ajo', 'Verduras', 149, 6.4, 33.1, 0.5, 2.1, 1, 0.09, { al: ['ajo', 'diente de ajo'], units: [{ name: 'diente', g: 3 }] }),
  B('guisantes-cong', 'Guisantes congelados', 'Congelados', 77, 5.2, 13.6, 0.4, 4.5, null, 0.07, { al: ['guisantes'] }),
  // Frutos secos
  B('almendras', 'Almendras', 'Frutos secos', 579, 21.2, 21.6, 49.9, 12.5, 4.4, 3.8, { al: ['almendras', 'almendra'], units: [{ name: 'puñado', g: 25 }] }),
  B('nueces', 'Nueces', 'Frutos secos', 654, 15.2, 13.7, 65.2, 6.7, 2.6, 6.13, { al: ['nueces', 'nuez'], units: [{ name: 'puñado', g: 25 }] }),
  B('cacahuetes', 'Cacahuetes', 'Frutos secos', 567, 25.8, 16.1, 49.2, 8.5, 4.7, 6.28, { al: ['cacahuetes', 'cacahuete', 'mani'], units: [{ name: 'puñado', g: 25 }] }),
  B('anacardos', 'Anacardos', 'Frutos secos', 553, 18.2, 30.2, 43.9, 3.3, 5.9, 7.78, { al: ['anacardos'], units: [{ name: 'puñado', g: 25 }] }),
  B('pistachos', 'Pistachos (pelados)', 'Frutos secos', 560, 20.2, 27.2, 45.3, 10.6, 7.7, 5.91, { al: ['pistachos'], units: [{ name: 'puñado', g: 25 }] }),
  B('chia', 'Semillas de chía', 'Frutos secos', 486, 16.5, 42.1, 30.7, 34.4, null, 3.33, { al: ['chia', 'semillas de chia'], units: [{ name: 'cucharada', g: 12 }] }),
  // Otros
  B('aceite-oliva', 'Aceite de oliva virgen extra', 'Otros productos', 884, 0, 0, 100, 0, 0, 13.8, { ml: true, density: 0.92, salt: 0, al: ['aceite', 'aceite de oliva', 'aove', 'aceite de oliva virgen extra'], units: [{ name: 'cucharada', g: 10 }, { name: 'cucharadita', g: 4.5 }] }),
  B('mantequilla', 'Mantequilla', 'Lácteos', 717, 0.9, 0.1, 81.1, 0, 0.1, 51.4, { al: ['mantequilla'], units: [{ name: 'cucharadita', g: 5 }] }),
  B('miel', 'Miel', 'Otros productos', 304, 0.3, 82.4, 0, 0.2, 82.1, 0, { salt: 0, al: ['miel'], units: [{ name: 'cucharada', g: 21 }, { name: 'cucharadita', g: 7 }] }),
  B('azucar', 'Azúcar blanco', 'Otros productos', 387, 0, 100, 0, 0, 99.8, 0, { salt: 0, al: ['azucar'], units: [{ name: 'cucharadita', g: 4 }] }),
  B('chocolate-85', 'Chocolate negro 70-85 %', 'Otros productos', 598, 7.8, 45.9, 42.6, 10.9, 24, 24.5, { al: ['chocolate negro', 'chocolate'], units: [{ name: 'onza', g: 10 }] }),
  B('tofu', 'Tofu firme', 'Otros productos', 144, 15.8, 4.3, 8.7, 2.3, null, 1.26, { al: ['tofu'] }),
  B('agua', 'Agua', 'Bebidas', 0, 0, 0, 0, 0, 0, 0, { ml: true, salt: 0, al: ['agua'], units: [{ name: 'vaso', g: 250 }] }),
  B('cafe', 'Café solo', 'Bebidas', 1, 0.1, 0, 0, 0, 0, 0, { ml: true, al: ['cafe', 'cafe solo', 'espresso'], units: [{ name: 'taza', g: 60 }] }),
  B('zumo-naranja', 'Zumo de naranja natural', 'Bebidas', 45, 0.7, 10.4, 0.2, 0.2, 8.4, 0.02, { ml: true, al: ['zumo de naranja', 'zumo'], units: [{ name: 'vaso', g: 200 }] }),
];

/* Medidas caseras genéricas (aproximadas) cuando el alimento no define la suya */
export const GENERIC_UNITS = { cucharada: 15, cucharadita: 5, taza: 240, vaso: 200, puñado: 30, scoop: 30, cacito: 30, loncha: 20, rebanada: 30, pizca: 1 };

const UNIT_ALIASES = {
  g: ['g', 'gr', 'grs', 'gramo', 'gramos'], kg: ['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'], ml: ['ml', 'mililitro', 'mililitros', 'cc'], l: ['l', 'litro', 'litros', 'lt'], cl: ['cl'],
  unidad: ['unidad', 'unidades', 'ud', 'uds', 'u', 'pieza', 'piezas', 'und'], 'ración': ['racion', 'raciones', 'porcion', 'porciones', 'ración'],
  cucharada: ['cucharada', 'cucharadas', 'cda', 'cdas', 'cucharada sopera', 'cucharadas soperas'], cucharadita: ['cucharadita', 'cucharaditas', 'cdta', 'cdtas', 'cucharada de postre', 'cucharadas de postre'],
  taza: ['taza', 'tazas'], vaso: ['vaso', 'vasos'], 'puñado': ['puñado', 'puñados', 'punado', 'punados'], scoop: ['scoop', 'scoops', 'cacito', 'cacitos', 'cazo', 'cazos'],
  rebanada: ['rebanada', 'rebanadas'], loncha: ['loncha', 'lonchas'], lata: ['lata', 'latas'], filete: ['filete', 'filetes'], lomo: ['lomo', 'lomos'], diente: ['diente', 'dientes'], onza: ['onza', 'onzas'],
};
const UNIT_LOOKUP = {};
for (const [k, list] of Object.entries(UNIT_ALIASES)) for (const a of list) UNIT_LOOKUP[normalize(a)] = k;
export function canonicalUnit(u) { return UNIT_LOOKUP[normalize(u)] || (u ? normalize(u) : 'g'); }
export const UNIT_WORDS = Object.values(UNIT_ALIASES).flat();

/* ---------------- Acceso a alimentos ---------------- */
let userFoodsCache = null;
export function invalidateFoods() { userFoodsCache = null; }
export async function userFoods() {
  if (!userFoodsCache) userFoodsCache = await db.getAll('foods');
  return userFoodsCache;
}
export async function allFoods() {
  const user = await userFoods();
  const overridden = new Set(user.map((f) => f.id));
  return [...user, ...BASE_FOODS.filter((f) => !overridden.has(f.id))];
}
export async function getFood(id) {
  if (!id) return null;
  if (id.startsWith('r:')) {
    const r = await db.get('recipes', id.slice(2));
    return r ? recipeAsFood(r, await allFoods()) : null;
  }
  const u = (await userFoods()).find((f) => f.id === id);
  return u || BASE_FOODS.find((f) => f.id === id) || null;
}
export async function foodsMap() {
  const list = await allFoods();
  const m = new Map(list.map((f) => [f.id, f]));
  for (const r of await db.getAll('recipes')) m.set('r:' + r.id, recipeAsFood(r, list));
  return m;
}
export async function saveFood(f) { invalidateFoods(); return db.put('foods', f); }
export async function getFavorites() { return new Set(await kv.get('favorites', [])); }
export async function toggleFavorite(id) {
  const s = await getFavorites();
  s.has(id) ? s.delete(id) : s.add(id);
  await kv.set('favorites', [...s]);
  return s.has(id);
}

/* ---------------- Cantidades y nutrientes ---------------- */
export function unitOptions(food) {
  const opts = [];
  if (!food) return [{ id: 'g', label: 'g' }];
  opts.push({ id: 'g', label: 'gramos (g)' });
  if (food.unit === 'ml') opts.push({ id: 'ml', label: 'mililitros (ml)' });
  for (const u of food.units || []) opts.push({ id: u.name, label: `${u.name} (${round(u.g, 1)} g)` });
  if (!food.units?.some((u) => u.name === 'ración') && food.serving) opts.push({ id: 'ración', label: `ración (${food.serving} g)` });
  return opts;
}
/** Convierte cantidad + unidad a gramos. Devuelve { grams, approx } o null si no es posible. */
export function toGrams(food, qty, unit) {
  if (qty == null) return null;
  const u = canonicalUnit(unit || 'g');
  const density = food?.density || 1;
  if (u === 'g') return { grams: qty, approx: false };
  if (u === 'kg') return { grams: qty * 1000, approx: false };
  if (u === 'ml') return { grams: qty * density, approx: density !== 1 };
  if (u === 'l') return { grams: qty * 1000 * density, approx: density !== 1 };
  if (u === 'cl') return { grams: qty * 10 * density, approx: density !== 1 };
  const own = (food?.units || []).find((x) => canonicalUnit(x.name) === u);
  if (own) return { grams: qty * own.g, approx: false };
  if (u === 'ración' && food?.serving) return { grams: qty * food.serving, approx: false };
  if (u === 'unidad' && food?.units?.length === 1 && ['unidad'].includes(canonicalUnit(food.units[0].name))) return { grams: qty * food.units[0].g, approx: false };
  if (GENERIC_UNITS[u]) return { grams: qty * GENERIC_UNITS[u] * (['taza', 'vaso'].includes(u) ? density : 1), approx: true };
  return null;
}
export function emptyNutrients() { const o = {}; for (const k of NUTRIENT_KEYS) o[k] = null; return o; }
/** Nutrientes para X gramos. Si el estado es «cocinado» y hay factor, se convierte a peso en crudo. */
export function nutrientsFor(food, grams, state = null) {
  const out = emptyNutrients();
  if (!food?.per100 || grams == null) return out;
  let g = grams;
  if (state === 'cocinado' && food.cookedFactor) g = grams / food.cookedFactor;
  for (const k of NUTRIENT_KEYS) { const v = food.per100[k]; out[k] = v == null ? null : (v * g) / 100; }
  return out;
}
/** Suma nutrientes; para cada nutriente indica si falta información en algún elemento. */
export function sumNutrients(list) {
  const t = { ...emptyNutrients(), missing: {} };
  for (const k of NUTRIENT_KEYS) { t[k] = 0; t.missing[k] = 0; }
  for (const n of list) for (const k of NUTRIENT_KEYS) { if (n?.[k] == null) t.missing[k]++; else t[k] += n[k]; }
  t.count = list.length;
  return t;
}

/* ---------------- Recetas ---------------- */
export function recipeAsFood(r, foods) {
  const map = foods instanceof Map ? foods : new Map(foods.map((f) => [f.id, f]));
  let totalG = 0;
  const parts = [];
  for (const ing of r.ingredients || []) {
    const f = map.get(ing.foodId);
    const g = f ? toGrams(f, ing.qty, ing.unit) : null;
    if (g) totalG += g.grams;
    parts.push(f && g ? nutrientsFor(f, g.grams, ing.state) : emptyNutrients());
  }
  const tot = sumNutrients(parts);
  const weight = r.cookedWeight || totalG || null;
  const per100 = emptyNutrients();
  if (weight) for (const k of NUTRIENT_KEYS) per100[k] = tot.missing[k] ? null : (tot[k] / weight) * 100;
  const servings = r.servings || 1;
  return {
    id: 'r:' + r.id, name: r.name, category: 'Otros productos', source: 'recipe', recipe: r, per100, unit: 'g',
    units: weight ? [{ name: 'ración', g: weight / servings }] : [], totalWeight: weight, incomplete: Object.values(tot.missing).some(Boolean),
  };
}

/* ---------------- Búsqueda y emparejamiento ---------------- */
export function scoreFood(food, q) {
  const qn = normalize(q);
  if (!qn) return 0;
  const names = [food.name, ...(food.aliases || []), food.brand || ''].map(normalize).filter(Boolean);
  let best = 0;
  const qt = tokens(q);
  for (const n of names) {
    if (n === qn) return 100;
    let s = 0;
    if (n.startsWith(qn)) s = 80;
    else if (n.includes(qn)) s = 65;
    const nt = n.split(' ');
    const hits = qt.filter((t) => nt.some((x) => x === t || (t.length > 3 && (x.startsWith(t) || t.startsWith(x))))).length;
    if (qt.length) s = Math.max(s, (hits / qt.length) * 60 - Math.max(0, nt.length - qt.length) * 2);
    best = Math.max(best, s);
  }
  return best;
}
export function searchFoods(list, q, limit = 30) {
  if (!q?.trim()) return list.slice(0, limit);
  return list.map((f) => ({ f, s: scoreFood(f, q) })).filter((x) => x.s >= 30).sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.f);
}
/** Mejor coincidencia para un ingrediente importado (nombre libre). */
export function matchFood(list, name) {
  const clean = normalize(name).replace(/\b(en crudo|crudo|cruda|cocido|cocida|cocinado|cocinada|hervido|hervida|a la plancha|plancha|al horno|natural)\b/g, ' ').replace(/\s+/g, ' ').trim();
  let best = null, bestS = 0;
  for (const f of list) {
    const s = scoreFood(f, clean);
    if (s > bestS) { best = f; bestS = s; }
  }
  return bestS >= 55 ? { food: best, score: bestS } : null;
}
export function guessCategory(name) {
  const n = normalize(name);
  const rules = [
    ['Congelados', /congelad/], ['Carnes', /pollo|pavo|ternera|vacuno|cerdo|lomo|carne|jamon|chorizo|pechuga|hamburguesa|solomillo|conejo|cordero|salchich|pavo/],
    ['Pescados', /salmon|atun|merluza|bacalao|sardina|gamba|langostino|pescado|dorada|lubina|caballa|mejillon|calamar|pulpo|sepia|boqueron/],
    ['Huevos', /huevo|clara/], ['Lácteos', /leche|yogur|queso|kefir|nata|mantequilla|cuajada|requeson|skyr/],
    ['Frutas', /platano|manzana|naranja|fresa|arandano|kiwi|pera|uva|pina|sandia|melon|melocoton|aguacate|mandarina|fruta|datil|mango|cereza|limon/],
    ['Verduras', /brocoli|espinaca|lechuga|tomate|zanahoria|cebolla|pimiento|calabacin|pepino|champinon|seta|judia verde|coliflor|berenjena|esparrago|ajo|verdura|patata|boniato|calabaza|puerro|ensalada|rucula|canonigo/],
    ['Cereales y legumbres', /arroz|pasta|avena|pan|tortita|quinoa|lenteja|garbanzo|alubia|judia blanca|cereal|harina|cuscus|maiz|legumbre|wrap|tortilla de trigo|macarron|espagueti|fideo/],
    ['Frutos secos', /almendra|nuez|nueces|cacahuete|anacardo|pistacho|avellana|chia|semilla|crema de cacahuete|lino/],
    ['Bebidas', /agua|cafe|te |infusion|zumo|bebida|refresco|cerveza|vino/],
  ];
  for (const [cat, re] of rules) if (re.test(n)) return cat;
  return 'Otros productos';
}
