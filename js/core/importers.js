// Conversión de archivos a texto/tablas para importar rutinas y dietas.
// - TXT, CSV, XLSX y DOCX: se procesan localmente, sin conexión.
// - PDF: usa PDF.js (Mozilla, gratuito) cargado bajo demanda desde jsDelivr.
// - Imágenes: OCR con Tesseract.js (gratuito) cargado bajo demanda desde jsDelivr.
// Ambas librerías quedan en caché tras el primer uso. Si no hay conexión, se indica
// al usuario que pegue el texto manualmente (alternativa siempre disponible).
import { readFile } from './utils.js';
import { unzip } from './zip.js';
import { readXlsx } from './xlsx.js';

const PDFJS_VERSION = '4.10.38';
const PDFJS_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.mjs`;
const PDFJS_WORKER = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`;
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

export const ACCEPT_DOCS = '.txt,.md,.csv,.tsv,.xlsx,.docx,.pdf,image/*';

export function parseCSV(text) {
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const delim = (first.match(/\t/g) || []).length ? '\t' : (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}

async function readDocx(buffer) {
  const z = await unzip(buffer);
  const entry = z.get('word/document.xml');
  if (!entry) throw new Error('El documento Word no contiene texto legible.');
  const doc = new DOMParser().parseFromString(await entry.text(), 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  const lines = [];
  const paraText = (p) => {
    let s = '';
    p.querySelectorAll('*').forEach((n) => {
      if (n.localName === 't') s += n.textContent;
      else if (n.localName === 'tab') s += '\t';
      else if (n.localName === 'br') s += '\n';
    });
    return s;
  };
  for (const node of body.children) {
    if (node.localName === 'p') lines.push(...paraText(node).split('\n'));
    else if (node.localName === 'tbl') {
      for (const tr of node.getElementsByTagNameNS(W, 'tr')) {
        const cells = [...tr.getElementsByTagNameNS(W, 'tc')].map((tc) => [...tc.getElementsByTagNameNS(W, 'p')].map(paraText).join(' ').trim());
        lines.push(cells.join('\t'));
      }
    }
  }
  return lines.join('\n');
}

async function readPdf(buffer, onProgress) {
  let pdfjs;
  try {
    pdfjs = await import(/* @vite-ignore */ PDFJS_URL);
  } catch {
    throw new Error('Para leer PDF se necesita conexión la primera vez (se descarga PDF.js, gratuito). Sin conexión, copia el texto del PDF y pégalo.');
  }
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    onProgress?.(`Leyendo página ${i} de ${doc.numPages}…`);
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const rows = new Map();
    for (const it of tc.items) {
      if (!it.str?.trim()) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x: it.transform[4], s: it.str, w: it.width || 0 });
    }
    [...rows.entries()].sort((a, b) => b[0] - a[0]).forEach(([, items]) => {
      items.sort((a, b) => a.x - b.x);
      let line = '', lastEnd = null;
      for (const it of items) {
        if (lastEnd != null) line += it.x - lastEnd > 18 ? '\t' : it.x - lastEnd > 1.5 ? ' ' : '';
        line += it.s;
        lastEnd = it.x + it.w;
      }
      out.push(line);
    });
    out.push('');
  }
  if (!out.join('').trim()) throw new Error('El PDF no contiene texto seleccionable (puede ser una imagen escaneada). Prueba a importarlo como foto.');
  return out.join('\n');
}

let tesseractLoading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoading) return tesseractLoading;
  tesseractLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TESSERACT_URL;
    s.async = true;
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => { tesseractLoading = null; reject(new Error('El reconocimiento de texto (OCR) necesita conexión la primera vez para descargar Tesseract.js (gratuito). Sin conexión, introduce los datos a mano.')); };
    document.head.appendChild(s);
  });
  return tesseractLoading;
}
/** OCR de una imagen (español + inglés). Devuelve el texto reconocido. */
export async function ocrImage(file, onProgress) {
  const T = await loadTesseract();
  onProgress?.('Preparando reconocimiento de texto…');
  const worker = await T.createWorker(['spa', 'eng'], 1, {
    logger: (m) => { if (m.status === 'recognizing text') onProgress?.(`Reconociendo texto… ${Math.round(m.progress * 100)} %`); else if (m.status) onProgress?.('Descargando datos de idioma…'); },
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}

/**
 * Convierte un archivo en { kind: 'text', text } o { kind: 'table', sheets:[{name, rows}] }.
 */
export async function fileToContent(file, onProgress) {
  const name = (file.name || '').toLowerCase();
  const type = file.type || '';
  if (/\.(xls|doc|odt|ods|pages|numbers)$/.test(name)) {
    throw new Error('Formato no compatible. Guarda el archivo como .xlsx, .docx, .csv o .pdf, o copia y pega el texto.');
  }
  if (name.endsWith('.xlsx')) { onProgress?.('Leyendo Excel…'); return { kind: 'table', sheets: await readXlsx(await readFile(file, 'arrayBuffer')) }; }
  if (name.endsWith('.csv') || name.endsWith('.tsv')) return { kind: 'table', sheets: [{ name: file.name, rows: parseCSV(await readFile(file)) }] };
  if (name.endsWith('.docx')) { onProgress?.('Leyendo Word…'); return { kind: 'text', text: await readDocx(await readFile(file, 'arrayBuffer')) }; }
  if (name.endsWith('.pdf') || type === 'application/pdf') { onProgress?.('Cargando lector de PDF…'); return { kind: 'text', text: await readPdf(await readFile(file, 'arrayBuffer'), onProgress) }; }
  if (type.startsWith('image/')) return { kind: 'text', text: await ocrImage(file, onProgress), ocr: true };
  return { kind: 'text', text: await readFile(file) };
}

/** Aplana tablas a líneas de texto (cada fila = una línea, celdas separadas por tabulador). */
export function sheetsToText(sheets) {
  return sheets.map((s) => (sheets.length > 1 ? `${s.name}\n` : '') + s.rows.map((r) => r.map((c) => (c == null ? '' : String(c))).join('\t')).join('\n')).join('\n\n');
}
