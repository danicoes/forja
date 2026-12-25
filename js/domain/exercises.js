// Biblioteca de ejercicios y detección del grupo muscular a partir del nombre.
import { normalize } from '../core/utils.js';

// Reglas ordenadas de más específica a más general: [expresión, grupo]
const RULES = [
  [/curl (femoral|isquio|de pierna|tumbado|sentado)|femoral|isquio|nordic|buenos dias|good morning|peso muerto rumano|rumano|piernas rigidas|stiff/, 'Isquiotibiales'],
  [/curl (de )?mu[nñ]eca|antebrazo|wrist|farmer|paseo del granjero|agarre/, 'Antebrazos'],
  [/hip thrust|puente de gluteo|glute bridge|patada de gluteo|gluteo|abduccion|abductor|kickback de gluteo|frog pump/, 'Glúteos'],
  [/aduccion|aductor/, 'Aductores'],
  [/gemelo|pantorrilla|elevacion de talones|calf|soleo/, 'Gemelos'],
  [/encogimiento|shrug|trapecio/, 'Trapecio'],
  [/face ?pull|pajaro|posterior|vuelos? posterior|reverse fly|rear delt/, 'Hombros'],
  [/press (militar|de hombro|hombro|arnold|overhead)|militar|elevaciones? laterales?|elevaciones? frontales?|lateral raise|hombro|deltoide|remo al menton|upright row|landmine press|push press/, 'Hombros'],
  [/press frances|frances|extension(es)? de triceps|triceps|patada de triceps|press cerrado|fondos en banco|jm press|skull|extension en copa|tate press|pushdown|polea alta triceps/, 'Tríceps'],
  [/curl|biceps|martillo|predicador|scott|chin ?up/, 'Bíceps'],
  [/press (de )?banca|banca|press inclinado|press declinado|aperturas?|cruces? de polea|crossover|pec ?deck|contractor|flexiones|push ?up|fondos|dips|pullover|press (de )?pecho|chest/, 'Pecho'],
  [/dominada|pull ?up|jalon|remo|pulldown|pull down|row|espalda|dorsal|t-?bar|pendlay|seal row|meadows/, 'Espalda'],
  [/hiperextension|extension lumbar|lumbar|superman|peso muerto|deadlift/, 'Lumbares'],
  [/sentadilla|squat|prensa|leg press|zancada|lunge|bulgara|extension(es)? de cuadriceps|cuadriceps|hack|sissy|step ?up|subida al cajon|pistol/, 'Cuádriceps'],
  [/plancha|plank|crunch|abdominal|abs|elevacion de piernas|rueda abdominal|ab wheel|russian twist|pallof|leñador|lenador|mountain climber|dead bug|hollow|oblicuo|core/, 'Abdominales'],
  [/burpee|thruster|clean|snatch|arrancada|cargada|kettlebell swing|swing|turkish/, 'Cuerpo completo'],
  [/carrera|correr|cinta|bici|eliptica|remo ergometro|comba|saltar|hiit|cardio|caminar|andar|nadar|natacion|spinning|assault/, 'Cardio'],
];

export function guessMuscle(name) {
  const n = normalize(name);
  if (/remo (ergometro|en maquina de remo)/.test(n)) return 'Cardio';
  for (const [re, m] of RULES) if (re.test(n)) return m;
  return 'Otro';
}

export const LOWER_BODY = new Set(['Cuádriceps', 'Isquiotibiales', 'Glúteos', 'Aductores', 'Gemelos', 'Lumbares']);
export const isCompoundLower = (name) => /sentadilla|squat|peso muerto|deadlift|prensa|leg press|hip thrust|hack/.test(normalize(name));

export const EXERCISE_LIBRARY = [
  ['Press banca con barra', 'Pecho'], ['Press banca con mancuernas', 'Pecho'], ['Press inclinado con barra', 'Pecho'], ['Press inclinado con mancuernas', 'Pecho'],
  ['Press declinado', 'Pecho'], ['Aperturas con mancuernas', 'Pecho'], ['Cruces en polea', 'Pecho'], ['Pec deck (contractor)', 'Pecho'], ['Fondos en paralelas', 'Pecho'], ['Flexiones', 'Pecho'],
  ['Dominadas', 'Espalda'], ['Dominadas lastradas', 'Espalda'], ['Jalón al pecho', 'Espalda'], ['Jalón con agarre estrecho', 'Espalda'], ['Remo con barra', 'Espalda'], ['Remo con mancuerna', 'Espalda'],
  ['Remo en polea baja', 'Espalda'], ['Remo en máquina', 'Espalda'], ['Remo en T', 'Espalda'], ['Pullover en polea', 'Espalda'],
  ['Press militar con barra', 'Hombros'], ['Press de hombro con mancuernas', 'Hombros'], ['Elevaciones laterales', 'Hombros'], ['Elevaciones laterales en polea', 'Hombros'],
  ['Elevaciones frontales', 'Hombros'], ['Face pull', 'Hombros'], ['Pájaros (deltoides posterior)', 'Hombros'], ['Press Arnold', 'Hombros'],
  ['Curl con barra', 'Bíceps'], ['Curl con mancuernas', 'Bíceps'], ['Curl martillo', 'Bíceps'], ['Curl predicador', 'Bíceps'], ['Curl en polea', 'Bíceps'], ['Curl inclinado', 'Bíceps'],
  ['Press francés', 'Tríceps'], ['Extensión de tríceps en polea', 'Tríceps'], ['Extensión de tríceps sobre la cabeza', 'Tríceps'], ['Press cerrado', 'Tríceps'], ['Fondos en banco', 'Tríceps'],
  ['Sentadilla con barra', 'Cuádriceps'], ['Sentadilla frontal', 'Cuádriceps'], ['Sentadilla hack', 'Cuádriceps'], ['Prensa de piernas', 'Cuádriceps'], ['Zancadas', 'Cuádriceps'],
  ['Sentadilla búlgara', 'Cuádriceps'], ['Extensión de cuádriceps', 'Cuádriceps'], ['Peso muerto', 'Lumbares'], ['Peso muerto rumano', 'Isquiotibiales'], ['Curl femoral tumbado', 'Isquiotibiales'],
  ['Curl femoral sentado', 'Isquiotibiales'], ['Hip thrust', 'Glúteos'], ['Puente de glúteo', 'Glúteos'], ['Abducción de cadera en máquina', 'Glúteos'], ['Aducción de cadera en máquina', 'Aductores'],
  ['Elevación de talones de pie', 'Gemelos'], ['Elevación de talones sentado', 'Gemelos'], ['Encogimientos con mancuernas', 'Trapecio'], ['Hiperextensiones', 'Lumbares'],
  ['Plancha', 'Abdominales'], ['Crunch en polea', 'Abdominales'], ['Elevación de piernas colgado', 'Abdominales'], ['Rueda abdominal', 'Abdominales'], ['Pallof press', 'Abdominales'],
  ['Curl de muñeca', 'Antebrazos'], ['Paseo del granjero', 'Antebrazos'], ['Kettlebell swing', 'Cuerpo completo'], ['Burpees', 'Cuerpo completo'],
  ['Cinta de correr', 'Cardio'], ['Bicicleta estática', 'Cardio'], ['Elíptica', 'Cardio'], ['Remo ergómetro', 'Cardio'],
];
export const exerciseKey = (name) => normalize(name).replace(/\s+/g, ' ').trim();
