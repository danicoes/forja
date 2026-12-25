// Generador de PDF mínimo (A4, Helvetica) sin dependencias. Funciona sin conexión.

const REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333,
  556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const WINANSI = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
const SPECIAL_W = { 0x80: 556, 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0xbf: 611, 0xa1: 333, 0xba: 365, 0xaa: 370, 0xb7: 278, 0xb0: 400, 0xb1: 584, 0xd7: 584 };
const FALLBACK = { '≈': '~', '→': '->', '←': '<-', '▲': '+', '▼': '-', '−': '-', '≥': '>=', '≤': '<=', '✓': 'v', '×': 'x' };

function toWin(str) {
  let out = '';
  for (const ch of String(str ?? '')) {
    const c = ch.charCodeAt(0);
    if (c >= 32 && c < 127) out += ch;
    else if (WINANSI[ch]) out += String.fromCharCode(WINANSI[ch]);
    else if (c >= 160 && c <= 255) out += ch;
    else if (FALLBACK[ch]) out += FALLBACK[ch];
    else if (ch === '\n' || ch === '\t') out += ' ';
    else { const base = ch.normalize('NFD')[0]; out += base && base.charCodeAt(0) < 127 ? base : '?'; }
  }
  return out;
}
function charW(code, bold) {
  const t = bold ? BOLD : REG;
  if (code >= 32 && code < 127) return t[code - 32];
  if (SPECIAL_W[code]) return SPECIAL_W[code];
  const base = String.fromCharCode(code).normalize('NFD')[0].charCodeAt(0);
  if (base >= 32 && base < 127) return t[base - 32];
  return 556;
}
const escPdf = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const rgb = (c) => c.map((v) => (v > 1 ? v / 255 : v).toFixed(3)).join(' ');

export const PDF_COLORS = { text: [21, 21, 27], muted: [92, 93, 102], accent: [91, 71, 240], line: [226, 226, 232], soft: [244, 243, 255], good: [10, 143, 32], bad: [210, 50, 51], warn: [168, 106, 0] };

export class PdfDoc {
  constructor({ title = 'Documento', subtitle = '' } = {}) {
    this.W = 595.28; this.H = 841.89; this.M = 42;
    this.pages = [];
    this.title = title;
    this.addPage();
    this.header(title, subtitle);
  }
  addPage() { this.page = []; this.pages.push(this.page); this.y = this.M; }
  width(str, size = 10, bold = false) { const s = toWin(str); let w = 0; for (let i = 0; i < s.length; i++) w += charW(s.charCodeAt(i), bold); return (w / 1000) * size; }
  text(x, y, str, { size = 10, bold = false, color = PDF_COLORS.text, align = 'left' } = {}) {
    const s = toWin(str);
    let xx = x;
    if (align === 'right') xx = x - this.width(str, size, bold);
    else if (align === 'center') xx = x - this.width(str, size, bold) / 2;
    this.page.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${xx.toFixed(2)} ${(this.H - y).toFixed(2)} Td (${escPdf(s)}) Tj ET`);
  }
  rect(x, y, w, h, color) { this.page.push(`${rgb(color)} rg ${x.toFixed(2)} ${(this.H - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); }
  line(x1, y1, x2, y2, { color = PDF_COLORS.line, width = 0.8 } = {}) { this.page.push(`${rgb(color)} RG ${width} w ${x1.toFixed(2)} ${(this.H - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.H - y2).toFixed(2)} l S`); }
  wrap(str, maxW, size = 10, bold = false) {
    const words = String(str ?? '').split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (this.width(t, size, bold) <= maxW || !cur) cur = t;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }
  ensure(h) { if (this.y + h > this.H - this.M - 24) this.addPage(); }
  spacer(h = 8) { this.y += h; }
  header(title, subtitle) {
    this.rect(0, 0, this.W, 86, PDF_COLORS.accent);
    this.text(this.M, 38, 'FORJA', { size: 10, bold: true, color: [220, 215, 255] });
    this.text(this.M, 62, title, { size: 20, bold: true, color: [255, 255, 255] });
    if (subtitle) this.text(this.W - this.M, 62, subtitle, { size: 10, color: [230, 228, 255], align: 'right' });
    this.y = 112;
  }
  heading(str, level = 1) {
    const size = level === 1 ? 14 : 11.5;
    this.ensure(size + 18);
    this.y += level === 1 ? 10 : 6;
    this.text(this.M, this.y + size, str, { size, bold: true, color: level === 1 ? PDF_COLORS.accent : PDF_COLORS.text });
    this.y += size + 8;
    if (level === 1) { this.line(this.M, this.y - 2, this.W - this.M, this.y - 2, { color: PDF_COLORS.line }); this.y += 6; }
  }
  paragraph(str, { size = 10, color = PDF_COLORS.text, bold = false, indent = 0 } = {}) {
    const lines = this.wrap(str, this.W - this.M * 2 - indent, size, bold);
    for (const l of lines) { this.ensure(size + 4); this.text(this.M + indent, this.y + size, l, { size, color, bold }); this.y += size + 4; }
    this.y += 2;
  }
  bullets(items, { size = 10, color = PDF_COLORS.text } = {}) {
    for (const it of items) {
      const lines = this.wrap(it, this.W - this.M * 2 - 14, size);
      lines.forEach((l, i) => { this.ensure(size + 4); if (!i) this.text(this.M + 2, this.y + size, '•', { size, color: PDF_COLORS.accent, bold: true }); this.text(this.M + 14, this.y + size, l, { size, color }); this.y += size + 4; });
    }
    this.y += 2;
  }
  /** Fila de tarjetas de estadística: [{label, value}] */
  stats(items) {
    const cols = Math.min(4, items.length) || 1;
    const gap = 8;
    const w = (this.W - this.M * 2 - gap * (cols - 1)) / cols;
    for (let i = 0; i < items.length; i += cols) {
      this.ensure(52);
      items.slice(i, i + cols).forEach((it, j) => {
        const x = this.M + j * (w + gap);
        this.rect(x, this.y, w, 46, PDF_COLORS.soft);
        this.text(x + 10, this.y + 16, it.label, { size: 8.5, color: PDF_COLORS.muted });
        this.text(x + 10, this.y + 35, String(it.value), { size: 13, bold: true });
      });
      this.y += 54;
    }
  }
  /** columns: [{label, w (fracción), align}] ; rows: [[...]] */
  table(columns, rows, { size = 9 } = {}) {
    const total = this.W - this.M * 2;
    const ws = columns.map((c) => (c.w || 1 / columns.length) * total);
    const drawHead = () => {
      this.ensure(22);
      this.rect(this.M, this.y, total, 20, PDF_COLORS.soft);
      let x = this.M;
      columns.forEach((c, i) => { const al = c.align || 'left'; this.text(al === 'right' ? x + ws[i] - 6 : x + 6, this.y + 13.5, c.label, { size: 8.5, bold: true, color: PDF_COLORS.muted, align: al }); x += ws[i]; });
      this.y += 20;
    };
    drawHead();
    for (const r of rows) {
      const cells = r.map((v, i) => this.wrap(v == null ? '' : String(v), ws[i] - 12, size));
      const h = Math.max(...cells.map((c) => c.length)) * (size + 3) + 8;
      if (this.y + h > this.H - this.M - 24) { this.addPage(); drawHead(); }
      let x = this.M;
      cells.forEach((lines, i) => {
        const al = columns[i].align || 'left';
        lines.forEach((l, k) => this.text(al === 'right' ? x + ws[i] - 6 : x + 6, this.y + 4 + (k + 1) * (size + 3) - 2, l, { size, align: al }));
        x += ws[i];
      });
      this.y += h;
      this.line(this.M, this.y, this.M + total, this.y);
    }
    this.y += 8;
  }
  toBlob() {
    const date = new Date().toLocaleDateString('es-ES');
    const n = this.pages.length;
    this.pages.forEach((p, i) => {
      const save = this.page; this.page = p;
      this.text(this.M, this.H - 22, `Forja · ${this.title} · generado el ${date}`, { size: 8, color: PDF_COLORS.muted });
      this.text(this.W - this.M, this.H - 22, `Página ${i + 1} de ${n}`, { size: 8, color: PDF_COLORS.muted, align: 'right' });
      this.page = save;
    });
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add('PAGES');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    add(`<< /Title (${escPdf(toWin(this.title))}) /Producer (Forja) >>`);
    const kids = [];
    for (const p of this.pages) {
      const content = p.join('\n');
      const cId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >>`));
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return new Blob([bytes], { type: 'application/pdf' });
  }
}
