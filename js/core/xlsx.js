// Excel (.xlsx) sin dependencias: escritura de libros con varias hojas y lectura básica.
import { zipStore, unzip } from './zip.js';

const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
function colIndex(letters) { let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }

/** sheets: [{ name, rows: [[celda, ...], ...], header: true }] -> Blob .xlsx */
export function makeXlsx(sheets) {
  const used = new Set();
  const safeName = (n, i) => {
    let s = String(n || `Hoja${i + 1}`).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || `Hoja${i + 1}`;
    let k = s, j = 2;
    while (used.has(k.toLowerCase())) k = s.slice(0, 28) + ' ' + j++;
    used.add(k.toLowerCase());
    return k;
  };
  const names = sheets.map((s, i) => safeName(s.name, i));
  const files = [];
  files.push({
    name: '[Content_Types].xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
  });
  files.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
  files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` });
  files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });
  files.push({ name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEBFF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` });
  sheets.forEach((s, si) => {
    const rows = s.rows || [];
    const widths = [];
    rows.forEach((r) => r.forEach((v, ci) => { widths[ci] = Math.min(60, Math.max(widths[ci] || 8, String(v ?? '').length + 2)); }));
    let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`;
    if (s.header !== false && rows.length) x += `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`;
    if (widths.length) x += `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
    x += '<sheetData>';
    rows.forEach((r, ri) => {
      x += `<row r="${ri + 1}">`;
      r.forEach((v, ci) => {
        if (v == null || v === '') return;
        const ref = colName(ci) + (ri + 1);
        const st = s.header !== false && ri === 0 ? ' s="1"' : '';
        if (typeof v === 'number' && Number.isFinite(v)) x += `<c r="${ref}"${st}><v>${v}</v></c>`;
        else if (typeof v === 'boolean') x += `<c r="${ref}" t="b"${st}><v>${v ? 1 : 0}</v></c>`;
        else x += `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
      });
      x += '</row>';
    });
    x += '</sheetData></worksheet>';
    files.push({ name: `xl/worksheets/sheet${si + 1}.xml`, data: x });
  });
  const blob = zipStore(files);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Lee un .xlsx y devuelve [{ name, rows: [[texto|número]] }]. */
export async function readXlsx(buffer) {
  const z = await unzip(buffer);
  const parse = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const shared = [];
  if (z.has('xl/sharedStrings.xml')) {
    const doc = parse(await z.get('xl/sharedStrings.xml').text());
    for (const si of doc.getElementsByTagName('si')) shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
  }
  const wb = parse(await z.get('xl/workbook.xml').text());
  const rels = z.has('xl/_rels/workbook.xml.rels') ? parse(await z.get('xl/_rels/workbook.xml.rels').text()) : null;
  const relMap = {};
  if (rels) for (const r of rels.getElementsByTagName('Relationship')) relMap[r.getAttribute('Id')] = r.getAttribute('Target');
  const sheets = [];
  const sheetEls = [...wb.getElementsByTagName('sheet')];
  for (let i = 0; i < sheetEls.length; i++) {
    const s = sheetEls[i];
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let target = relMap[rid] || `worksheets/sheet${i + 1}.xml`;
    target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    const path = 'xl/' + target;
    if (!z.has(path)) continue;
    const doc = parse(await z.get(path).text());
    const rows = [];
    for (const row of doc.getElementsByTagName('row')) {
      const r = [];
      for (const c of row.getElementsByTagName('c')) {
        const ref = c.getAttribute('r') || '';
        const ci = ref ? colIndex(ref.replace(/\d+/g, '')) : r.length;
        const t = c.getAttribute('t');
        const vEl = c.getElementsByTagName('v')[0];
        let v = vEl ? vEl.textContent : '';
        if (t === 's') v = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') v = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
        else if (t === 'b') v = v === '1';
        else if (t !== 'str' && v !== '' && !Number.isNaN(Number(v))) v = Number(v);
        r[ci] = v;
      }
      rows.push(Array.from(r, (x) => (x == null ? '' : x)));
    }
    sheets.push({ name: s.getAttribute('name'), rows });
  }
  return sheets;
}
