// Rutinas: lista, historial, editor manual, importación (texto, PDF, Word, Excel, imagen) con revisión.
import { html, raw, esc, fmt, fmtDate, uid, num, deepClone, sortBy, WEEKDAYS, WEEKDAYS_3, mmss, pickFile, download, slug } from '../core/utils.js';
import { icon, onAction, modal, actionSheet, confirmDialog, toast, emptyState, field, selectField, switchField, seg, dayChips, bindInputs } from '../core/ui.js';
import { db, kv } from '../core/db.js';
import { getSessions } from '../domain/training.js';
import { newRoutine, newDay, newExercise, parseRoutineText, parseRoutineTable } from '../domain/parsers.js';
import { fileToContent, sheetsToText, ACCEPT_DOCS } from '../core/importers.js';
import { EXERCISE_LIBRARY, guessMuscle } from '../domain/exercises.js';
import { MUSCLES } from '../domain/constants.js';
import { PdfDoc } from '../core/pdfwriter.js';

const STATUS = { active: ['good', 'Activa'], draft: ['', 'Borrador'], archived: ['', 'Archivada'] };

export default {
  async render(root, ctx) {
    const [mode, id] = ctx.params;
    if (mode === 'editar') return renderEditor(root, ctx, id);
    if (mode === 'ver' && id) return renderView(root, ctx, id);
    if (mode === 'importar') return renderImport(root, ctx);
    return renderList(root, ctx);
  },
};

/* ======================= LISTA ======================= */
async function renderList(root, ctx) {
  const [routines, sessions] = await Promise.all([db.getAll('routines'), getSessions()]);
  const count = (r) => sessions.filter((s) => s.routineId === r.id).length;
  const active = routines.find((r) => r.status === 'active');
  const drafts = sortBy(routines.filter((r) => r.status === 'draft'), (r) => r.updatedAt, -1);
  const archived = sortBy(routines.filter((r) => r.status === 'archived'), (r) => r.archivedAt || r.updatedAt, -1);
  const card = (r) => html`<div class="card click" data-action="open" data-id="${r.id}">
    <div class="row between top"><div class="grow"><div class="row wrap" style="gap:6px"><h3 style="font-size:17px">${r.name}</h3><span class="badge ${STATUS[r.status]?.[0] || ''}">${STATUS[r.status]?.[1] || r.status}</span></div>
      ${r.description ? html`<p class="small muted mt-1">${r.description}</p>` : ''}</div>
      <button class="btn btn-ghost btn-icon btn-sm" data-action="menu" data-id="${r.id}" aria-label="Opciones">${icon('more', 20)}</button></div>
    <div class="row wrap mt-2" style="gap:6px">${r.days.map((d) => html`<span class="chip sm">${d.name}${r.scheduleMode !== 'rotation' && d.weekdays?.length ? ' · ' + d.weekdays.map((w) => WEEKDAYS_3[w]).join('/') : ''}</span>`)}</div>
    <div class="small muted mt-2">${r.days.length} días · ${r.days.reduce((a, d) => a + d.exercises.length, 0)} ejercicios · ${count(r)} sesiones registradas${r.status === 'archived' && r.archivedAt ? ` · archivada el ${fmtDate(new Date(r.archivedAt).toISOString().slice(0, 10))}` : ''}</div>
  </div>`;
  root.innerHTML = String(html`
    <div class="page-head"><div><h1>Rutinas</h1><div class="sub">Crea, importa y organiza tus planes de entrenamiento</div></div>
      <div class="actions"><a class="btn" href="#/rutinas/importar">${icon('upload', 18)}Importar</a><a class="btn btn-primary" href="#/rutinas/editar/nueva">${icon('plus', 18)}Nueva</a></div></div>
    ${!routines.length ? html`<div class="card">${emptyState('clipboard', 'Aún no tienes rutinas', 'Crea una rutina a mano o importa la que te ha pasado tu entrenador: texto pegado, PDF, Word, Excel o foto.', html`<a class="btn" href="#/rutinas/importar">${icon('upload', 18)}Importar</a><a class="btn btn-primary" href="#/rutinas/editar/nueva">${icon('plus', 18)}Crear rutina</a>`)}</div>` : ''}
    ${active ? html`<div class="section-title">Rutina activa</div>${card(active)}` : routines.length ? html`<div class="notice warn mt-2">${icon('info', 18)}<div>No hay ninguna rutina activa. Activa una para que aparezca en Inicio, Entrenamiento y Calendario.</div></div>` : ''}
    ${drafts.length ? html`<div class="section-title">Borradores</div><div class="stack">${drafts.map(card)}</div>` : ''}
    ${archived.length ? html`<div class="section-title">Historial de rutinas</div><div class="stack">${archived.map(card)}</div>` : ''}
  `);
  onAction(root, {
    open: (el, e) => { if (!e.target.closest('[data-action="menu"]')) ctx.navigate(`#/rutinas/ver/${el.dataset.id}`); },
    menu: async (el, e) => { e.stopPropagation(); await routineMenu(await db.get('routines', el.dataset.id), ctx); },
  });
}

async function routineMenu(r, ctx, { inView = false } = {}) {
  const v = await actionSheet(r.name, [
    r.status !== 'active' && { label: 'Activar', icon: 'check', value: 'activate', sub: 'Pasará a ser tu rutina actual' },
    { label: 'Editar', icon: 'edit', value: 'edit' },
    { label: 'Duplicar', icon: 'copy', value: 'dup', sub: 'Crea una copia como borrador' },
    { label: 'Exportar PDF', icon: 'printer', value: 'pdf' },
    { label: 'Copiar como texto', icon: 'file', value: 'text' },
    r.status !== 'archived' && { label: 'Archivar', icon: 'archive', value: 'archive', sub: 'Se conserva en el historial con sus sesiones' },
    { label: 'Eliminar', icon: 'trash', value: 'del', danger: true },
  ]);
  if (v === 'activate') { await activateRoutine(r); toast(`«${r.name}» es ahora tu rutina activa`); ctx.rerender(); }
  else if (v === 'edit') ctx.navigate(`#/rutinas/editar/${r.id}`);
  else if (v === 'dup') {
    const copy = deepClone(r);
    Object.assign(copy, { id: uid('r'), name: `${r.name} (copia)`, status: 'draft', createdAt: Date.now(), updatedAt: Date.now(), archivedAt: null });
    copy.days.forEach((d) => { d.id = uid('day'); d.exercises.forEach((e) => (e.id = uid('e'))); });
    await db.put('routines', copy);
    toast('Rutina duplicada');
    ctx.navigate(`#/rutinas/editar/${copy.id}`);
  } else if (v === 'pdf') download(routinePdf(r), `rutina-${slug(r.name)}.pdf`, 'application/pdf');
  else if (v === 'text') { try { await navigator.clipboard.writeText(routineText(r)); toast('Rutina copiada al portapapeles'); } catch { toast('No se pudo copiar', 'bad'); } }
  else if (v === 'archive') { await db.put('routines', { ...r, status: 'archived', archivedAt: Date.now(), updatedAt: Date.now() }); toast('Rutina archivada'); ctx.rerender(); }
  else if (v === 'del') {
    const n = (await getSessions()).filter((s) => s.routineId === r.id).length;
    if (await confirmDialog(`¿Eliminar «${r.name}»? ${n ? `Las ${n} sesiones registradas se conservarán en tu historial.` : ''} No se puede deshacer.`, { ok: 'Eliminar', danger: true })) {
      await db.del('routines', r.id); toast('Rutina eliminada');
      if (inView) ctx.navigate('#/rutinas'); else ctx.rerender();
    }
  }
}
export async function activateRoutine(r) {
  const all = await db.getAll('routines');
  for (const o of all) if (o.status === 'active' && o.id !== r.id) await db.put('routines', { ...o, status: 'archived', archivedAt: Date.now() });
  await db.put('routines', { ...r, status: 'active', activatedAt: Date.now(), updatedAt: Date.now() });
}

function exLine(e) {
  const bits = [`${e.sets}×${e.repsTarget || '?'}`];
  if (e.weight != null) bits.push(`${fmt(e.weight, 1)} kg`);
  if (e.rir) bits.push(`RIR ${e.rir}`);
  if (e.rpe) bits.push(`RPE ${e.rpe}`);
  if (e.rest) bits.push(`desc. ${mmss(e.rest)}`);
  if (e.warmupSets) bits.push(`+${e.warmupSets} calent.`);
  if (e.dropSet) bits.push('+ descendente');
  return bits.join(' · ');
}
function routineText(r) {
  return [r.name, r.description, '', ...r.days.flatMap((d) => [`${d.name}${d.weekdays?.length ? ' (' + d.weekdays.map((w) => WEEKDAYS[w]).join(', ') + ')' : ''}`, ...d.exercises.map((e) => `- ${e.supersetGroup ? '[' + e.supersetGroup + '] ' : ''}${e.name}: ${exLine(e)}${e.alternatives?.length ? ' (alt: ' + e.alternatives.join(' / ') + ')' : ''}${e.notes ? ' — ' + e.notes : ''}`), ''])].filter((x) => x != null).join('\n');
}
function routinePdf(r) {
  const doc = new PdfDoc({ title: r.name, subtitle: `${r.days.length} días · ${r.scheduleMode === 'rotation' ? 'rotación de días' : 'días fijos de la semana'}` });
  if (r.description) doc.paragraph(r.description);
  for (const d of r.days) {
    doc.heading(`${d.name}${d.weekdays?.length && r.scheduleMode !== 'rotation' ? ' · ' + d.weekdays.map((w) => WEEKDAYS[w]).join(', ') : ''}`, 2);
    doc.table([{ label: 'Ejercicio', w: 0.29 }, { label: 'Grupo', w: 0.13 }, { label: 'Series×Reps', w: 0.13, align: 'right' }, { label: 'Peso', w: 0.09, align: 'right' }, { label: 'RIR/RPE', w: 0.1, align: 'right' }, { label: 'Desc.', w: 0.08, align: 'right' }, { label: 'Notas', w: 0.18 }],
      d.exercises.map((e) => [`${e.supersetGroup ? e.supersetGroup + ' · ' : ''}${e.name}`, e.muscle, `${e.sets}×${e.repsTarget || '?'}`, e.weight != null ? `${fmt(e.weight, 1)} kg` : '', e.rir ? `RIR ${e.rir}` : e.rpe ? `RPE ${e.rpe}` : '', e.rest ? mmss(e.rest) : '', [e.warmupSets ? `${e.warmupSets} calent.` : '', e.dropSet ? 'descendente' : '', e.alternatives?.length ? 'alt: ' + e.alternatives.join('/') : '', e.notes].filter(Boolean).join('; ')]));
    if (d.notes) doc.paragraph(d.notes, { size: 9 });
  }
  return doc.toBlob();
}

/* ======================= DETALLE ======================= */
async function renderView(root, ctx, id) {
  const r = await db.get('routines', id);
  if (!r) { root.innerHTML = String(html`<div class="card">${emptyState('clipboard', 'Rutina no encontrada', 'Puede que se haya eliminado.', html`<a class="btn" href="#/rutinas">Volver</a>`)}</div>`); return; }
  const sessions = (await getSessions()).filter((s) => s.routineId === r.id);
  root.innerHTML = String(html`
    <div class="page-head"><div><a class="small muted" href="#/rutinas">${icon('left', 14)} Rutinas</a><h1 class="mt-1">${r.name}</h1>
      <div class="sub"><span class="badge ${STATUS[r.status]?.[0]}">${STATUS[r.status]?.[1]}</span> · ${r.days.length} días · ${sessions.length} sesiones · ${r.scheduleMode === 'rotation' ? 'Rotación (el siguiente día tras el último entrenado)' : 'Días fijos de la semana'}</div></div>
      <div class="actions">${r.status !== 'active' ? html`<button class="btn btn-primary" data-action="activate">${icon('check', 18)}Activar</button>` : ''}<a class="btn" href="#/rutinas/editar/${r.id}">${icon('edit', 18)}Editar</a><button class="btn btn-icon" data-action="menu" aria-label="Más opciones">${icon('more', 20)}</button></div></div>
    ${r.description ? html`<p class="muted mb-2">${r.description}</p>` : ''}
    <div class="stack">${r.days.map((d) => html`<div class="card">
      <div class="card-head"><div><h3 style="font-size:17px">${d.name}</h3><div class="small muted">${r.scheduleMode !== 'rotation' ? (d.weekdays?.length ? d.weekdays.map((w) => WEEKDAYS[w]).join(', ') : 'Sin día asignado') : 'En rotación'} · ${d.exercises.length} ejercicios</div></div>
        <a class="btn btn-sm btn-primary" href="#/entreno/empezar/${r.id}/${d.id}">${icon('play', 14)}Entrenar</a></div>
      <div class="list">${d.exercises.map((e, i) => html`<div class="item" style="${e.supersetGroup ? 'border-left:3px solid var(--accent);padding-left:10px' : ''}">
        <span class="pill-num faint" style="width:22px">${e.supersetGroup || i + 1}</span>
        <div class="grow"><div class="t">${e.name}</div><div class="s">${e.muscle} · ${exLine(e)}</div>
        ${e.alternatives?.length ? html`<div class="s">${icon('swap', 12)} Alternativas: ${e.alternatives.join(', ')}</div>` : ''}${e.notes ? html`<div class="s">${icon('info', 12)} ${e.notes}</div>` : ''}</div></div>`)}</div>
      ${d.notes ? html`<div class="notice neutral mt-2">${icon('edit', 16)}<div>${d.notes}</div></div>` : ''}</div>`)}</div>
  `);
  onAction(root, {
    activate: async () => { await activateRoutine(r); toast('Rutina activada'); ctx.rerender(); },
    menu: () => routineMenu(r, ctx, { inView: true }),
  });
}

/* ======================= IMPORTAR ======================= */
const EXAMPLE = `Rutina torso/pierna
Día 1 - Torso (lunes)
Press banca 4x6-8 80kg RIR 2 descanso 2min
Remo con barra 4x8 RIR 2
A1 Press militar 3x10
A2 Dominadas 3x máx
Curl bíceps 3x12 + drop set
Día 2 - Pierna (martes)
Sentadilla 2 series calentamiento + 4x5 @8 descanso 3min (alternativa: prensa)
Peso muerto rumano 3x8-10
Gemelos 4x15 descanso 60s`;

async function renderImport(root, ctx) {
  root.innerHTML = String(html`
    <div class="page-head"><div><a class="small muted" href="#/rutinas">${icon('left', 14)} Rutinas</a><h1 class="mt-1">Importar rutina</h1><div class="sub">Pega el texto o sube un archivo. Revisarás el resultado antes de guardar.</div></div></div>
    <div class="grid md-2">
      <div class="card stack">
        <div class="card-title">${icon('upload', 16)}Desde archivo</div>
        <p class="small muted">Formatos: PDF, Word (.docx), Excel (.xlsx), CSV, texto o foto/captura. Las fotos se leen con reconocimiento de texto (OCR) en tu dispositivo.</p>
        <div class="btn-row"><button class="btn" data-action="file">${icon('file', 18)}Elegir archivo</button><button class="btn" data-action="photo">${icon('camera', 18)}Hacer foto</button></div>
        <div data-progress class="small muted"></div>
        <div class="notice neutral">${icon('info', 18)}<div class="small">Para PDF y fotos se descarga la primera vez un lector gratuito (PDF.js / Tesseract.js) y queda guardado para usarlo sin conexión. Si no tienes conexión, copia y pega el texto.</div></div>
      </div>
      <div class="card stack">
        <div class="card-title">${icon('list', 16)}Consejos de formato</div>
        <ul class="small muted" style="margin:0;padding-left:18px;line-height:1.7">
          <li>Encabezados de día: «Día 1», «Lunes», «Torso», «PUSH»…</li>
          <li>Series y repeticiones: <span class="kbd">4x8</span>, <span class="kbd">3x8-12</span>, <span class="kbd">3 series de 10</span></li>
          <li>Peso, descanso y esfuerzo: <span class="kbd">80kg</span>, <span class="kbd">descanso 90s</span>, <span class="kbd">RIR 2</span>, <span class="kbd">@8</span></li>
          <li>Superseries: <span class="kbd">A1</span>/<span class="kbd">A2</span> o «+» entre ejercicios</li>
          <li>Extras: «2 series calentamiento», «drop set», «(alternativa: prensa)»</li>
        </ul>
      </div>
    </div>
    <div class="card mt-2 stack">
      <div class="row between"><div class="card-title">${icon('edit', 16)}Texto de la rutina</div><button class="btn btn-xs btn-ghost" data-action="example">Usar ejemplo</button></div>
      ${field({ label: 'Nombre de la rutina (opcional)', name: 'rname', placeholder: 'Se detecta automáticamente si viene en el texto' })}
      <textarea data-text rows="12" placeholder="${EXAMPLE}"></textarea>
      <div class="btn-row"><button class="btn btn-primary btn-lg" data-action="parse">${icon('sparkles', 18)}Interpretar y revisar</button></div>
    </div>
  `);
  const ta = root.querySelector('[data-text]');
  const prog = root.querySelector('[data-progress]');
  let tableSheets = null;
  const handleFile = async (file) => {
    if (!file) return;
    prog.innerHTML = `<span class="spinner"></span> Leyendo ${esc(file.name)}…`;
    try {
      const c = await fileToContent(file, (m) => { prog.innerHTML = `<span class="spinner"></span> ${esc(m)}`; });
      if (c.kind === 'table') {
        tableSheets = c.sheets;
        const { routine, warnings } = parseRoutineTable(c.sheets, { name: root.querySelector('[name=rname]').value.trim() || undefined });
        if (routine.days.length) { prog.textContent = ''; return goReview(routine, warnings, ctx); }
        ta.value = sheetsToText(c.sheets);
        prog.textContent = 'No se reconocieron columnas estándar; se ha convertido la tabla a texto. Revísalo y pulsa «Interpretar».';
      } else {
        ta.value = c.text.trim();
        prog.innerHTML = c.ocr ? `${icon('alert', 14)} Texto obtenido por OCR: revisa posibles errores de lectura antes de interpretar.` : 'Texto extraído. Revísalo y pulsa «Interpretar y revisar».';
      }
    } catch (e) { console.error(e); prog.innerHTML = `<span class="t-bad">${esc(e.message || 'No se pudo leer el archivo')}</span>`; }
  };
  onAction(root, {
    file: async () => handleFile((await pickFile(ACCEPT_DOCS))?.[0]),
    photo: async () => handleFile((await pickFile('image/*', { capture: true }))?.[0]),
    example: () => { ta.value = EXAMPLE; },
    parse: () => {
      const text = ta.value.trim();
      if (!text) return toast('Pega el texto de la rutina o sube un archivo', 'warn');
      const { routine, warnings } = parseRoutineText(text, { name: root.querySelector('[name=rname]').value.trim() || undefined });
      if (!routine.days.length) return toast('No se ha reconocido ningún ejercicio. Revisa el formato.', 'bad');
      goReview(routine, warnings, ctx);
    },
  });
}
async function goReview(routine, warnings, ctx) {
  await kv.set('routineDraft', { routine, warnings });
  ctx.navigate('#/rutinas/editar/nueva?importada=1');
}

/* ======================= EDITOR ======================= */
async function renderEditor(root, ctx, id) {
  let draft, warnings = [], isNew = false;
  if (!id || id === 'nueva') {
    isNew = true;
    const imp = ctx.query.importada ? await kv.get('routineDraft', null) : null;
    if (imp) { draft = imp.routine; warnings = imp.warnings || []; }
    else draft = newRoutine({ days: [newDay('Día 1', { exercises: [newExercise()] })] });
  } else {
    const r = await db.get('routines', id);
    if (!r) return ctx.navigate('#/rutinas');
    draft = deepClone(r);
  }
  const open = new Set(isNew && !ctx.query.importada ? draft.days.flatMap((d) => d.exercises.map((e) => e.id)) : []);
  let dirty = false;
  const library = [...new Set(EXERCISE_LIBRARY.map(([n]) => n))];

  const exEditor = (e, di, ei, day) => {
    const p = `days.${di}.exercises.${ei}`;
    const isOpen = open.has(e.id);
    return html`<div class="edit-ex ${isOpen ? 'open' : ''}" data-ex="${e.id}">
      <div class="row">
        <div class="grow click" data-action="toggle" data-id="${e.id}" style="cursor:pointer">
          <div class="bold ellipsis">${e.supersetGroup ? html`<span class="badge accent">${e.supersetGroup}</span> ` : ''}${e.name || html`<span class="t-warn">Ejercicio sin nombre</span>`}</div>
          <div class="small muted ellipsis">${e.muscle} · ${exLine(e)}</div></div>
        <button class="btn btn-ghost btn-icon btn-sm" data-action="exUp" data-d="${di}" data-e="${ei}" ${ei === 0 ? 'disabled' : ''} aria-label="Subir">${icon('arrowUp', 16)}</button>
        <button class="btn btn-ghost btn-icon btn-sm" data-action="exDown" data-d="${di}" data-e="${ei}" ${ei === day.exercises.length - 1 ? 'disabled' : ''} aria-label="Bajar">${icon('arrowDown', 16)}</button>
        <button class="btn btn-ghost btn-icon btn-sm" data-action="exMenu" data-d="${di}" data-e="${ei}" aria-label="Más">${icon('more', 18)}</button>
      </div>
      ${isOpen ? html`<div class="form-grid cols-4 mt-2">
        ${field({ label: 'Ejercicio', bind: `${p}.name`, value: e.name, cls: 'full', list: 'exlib', placeholder: 'Ej. Press banca' })}
        ${selectField({ label: 'Grupo muscular', bind: `${p}.muscle`, value: e.muscle, options: MUSCLES })}
        ${field({ label: 'Series', bind: `${p}.sets`, value: e.sets, numeric: true, inputmode: 'numeric' })}
        ${field({ label: 'Reps objetivo', bind: `${p}.repsTarget`, value: e.repsTarget, placeholder: '8-12' })}
        ${field({ label: 'Peso', bind: `${p}.weight`, value: e.weight, numeric: true, suffix: 'kg' })}
        ${field({ label: 'Descanso', bind: `${p}.rest`, value: e.rest, numeric: true, inputmode: 'numeric', suffix: 's' })}
        ${field({ label: 'RIR objetivo', bind: `${p}.rir`, value: e.rir, placeholder: '1-2' })}
        ${field({ label: 'RPE objetivo', bind: `${p}.rpe`, value: e.rpe, placeholder: '8' })}
        ${field({ label: 'Series de calentamiento', bind: `${p}.warmupSets`, value: e.warmupSets, numeric: true, inputmode: 'numeric' })}
        ${selectField({ label: 'Superserie', bind: `${p}.supersetGroup`, value: e.supersetGroup, options: [['', 'No'], ...'ABCDEFGH'.split('').map((l) => [l, 'Grupo ' + l])] })}
        <label class="field full"><span>Alternativas (separadas por comas)</span><input data-bind="${p}.alternatives" data-type="list" value="${(e.alternatives || []).join(', ')}" list="exlib" placeholder="Ej. Prensa, Hack squat"></label>
        ${field({ label: 'Notas técnicas', bind: `${p}.notes`, value: e.notes, cls: 'full', placeholder: 'Tempo, agarre, indicaciones…' })}
        <div class="full">${switchField({ label: 'Serie descendente (drop set) al final', bind: `${p}.dropSet`, checked: !!e.dropSet })}</div>
      </div>` : ''}
    </div>`;
  };
  const draw = () => {
    const scroll = window.scrollY;
    const wdUse = {};
    draft.days.forEach((d) => (d.weekdays || []).forEach((w) => { wdUse[w] = (wdUse[w] || 0) + 1; }));
    const clash = Object.entries(wdUse).filter(([, n]) => n > 1).map(([w]) => WEEKDAYS[w]);
    root.innerHTML = String(html`
      <div class="page-head"><div><a class="small muted" href="#/rutinas" data-action="back">${icon('left', 14)} Rutinas</a><h1 class="mt-1">${isNew ? (ctx.query.importada ? 'Revisar rutina importada' : 'Nueva rutina') : 'Editar rutina'}</h1></div>
        <div class="actions"><button class="btn" data-action="cancel">Cancelar</button><button class="btn btn-primary" data-action="save">${icon('check', 18)}Guardar</button></div></div>
      ${warnings.length ? html`<div class="notice warn mb-2">${icon('alert', 18)}<div><b>Revisa la importación.</b> Comprueba nombres, series y repeticiones antes de guardar.<ul style="margin:6px 0 0;padding-left:18px">${warnings.slice(0, 8).map((w) => html`<li class="small">${w}</li>`)}</ul></div></div>` : ''}
      ${ctx.query.importada && !warnings.length ? html`<div class="notice good mb-2">${icon('check', 18)}<div>Importación interpretada. Revisa cada día y ejercicio y pulsa <b>Guardar</b>.</div></div>` : ''}
      <div class="card stack">
        <div class="form-grid">${field({ label: 'Nombre', bind: 'name', value: draft.name, cls: 'full' })}${field({ label: 'Descripción u objetivo', bind: 'description', value: draft.description, cls: 'full', placeholder: 'Ej. Hipertrofia, 4 días, bloque de 8 semanas' })}</div>
        <div><div class="label mb-2">Programación</div>${seg('mode', [['weekdays', 'Días fijos de la semana'], ['rotation', 'Rotación de días']], draft.scheduleMode, { full: true })}
          <p class="small muted mt-1">${draft.scheduleMode === 'rotation' ? 'Cada entreno toca el siguiente día de la rutina tras el último que hiciste. Los días de entrenamiento de la semana se toman de tu perfil.' : 'Asigna cada día de la rutina a uno o varios días de la semana.'}</p></div>
        ${clash.length && draft.scheduleMode !== 'rotation' ? html`<div class="notice warn">${icon('alert', 18)}<div>${clash.join(', ')} ${clash.length > 1 ? 'tienen' : 'tiene'} más de un día de rutina asignado; se usará el primero.</div></div>` : ''}
      </div>
      ${draft.days.map((d, di) => html`<div class="card mt-2" data-day="${d.id}">
        <div class="row">
          <div class="grow">${field({ bind: `days.${di}.name`, value: d.name, placeholder: 'Nombre del día' })}</div>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="dayUp" data-d="${di}" ${di === 0 ? 'disabled' : ''} aria-label="Subir día">${icon('arrowUp', 16)}</button>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="dayDown" data-d="${di}" ${di === draft.days.length - 1 ? 'disabled' : ''} aria-label="Bajar día">${icon('arrowDown', 16)}</button>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="dayMenu" data-d="${di}" aria-label="Opciones del día">${icon('more', 18)}</button>
        </div>
        ${draft.scheduleMode !== 'rotation' ? html`<div class="row between mt-2 wrap"><span class="small muted">Días de la semana</span>${dayChips(d.weekdays || [], `days.${di}.weekdays`)}</div>` : ''}
        <div class="mt-2">${d.exercises.map((e, ei) => exEditor(e, di, ei, d))}</div>
        ${!d.exercises.length ? html`<p class="small muted center" style="padding:10px">Sin ejercicios</p>` : ''}
        <div class="btn-row"><button class="btn btn-sm" data-action="addEx" data-d="${di}">${icon('plus', 16)}Ejercicio</button><button class="btn btn-sm btn-ghost" data-action="expand" data-d="${di}">${icon('layers', 16)}Desplegar todo</button></div>
        <label class="field mt-2"><span>Notas del día</span><input data-bind="days.${di}.notes" value="${d.notes || ''}" placeholder="Calentamiento general, cardio final…"></label>
      </div>`)}
      <button class="btn btn-block btn-lg mt-2" data-action="addDay">${icon('plus', 18)}Añadir día</button>
      <datalist id="exlib">${library.map((n) => html`<option value="${n}">`)}</datalist>
      <div style="height:40px"></div>
    `);
    window.scrollTo(0, scroll);
  };
  draw();

  bindInputs(root, draft, (path, v, el, type) => {
    dirty = true;
    if (/\.name$/.test(path) && /exercises/.test(path) && type === 'change') {
      const [, di, , ei] = path.split('.');
      const e = draft.days[di].exercises[ei];
      if (e.muscle === 'Otro' || !e.muscle) { e.muscle = guessMuscle(v); draw(); }
    }
    if (/(sets|repsTarget|weight|rir|rpe|rest|supersetGroup|muscle|warmupSets|dropSet)$/.test(path) && type === 'change') {
      const box = el.closest('.edit-ex');
      if (box) { const [, di, , ei] = path.split('.'); const e = draft.days[di].exercises[ei]; const sub = box.querySelector('.small.muted'); if (sub) sub.textContent = `${e.muscle} · ${exLine(e)}`; }
    }
  });
  const swap = (arr, i, j) => { [arr[i], arr[j]] = [arr[j], arr[i]]; };
  onAction(root, {
    'seg:mode': (v) => { draft.scheduleMode = v; dirty = true; draw(); },
    toggle: (el) => { const k = el.dataset.id; open.has(k) ? open.delete(k) : open.add(k); draw(); },
    expand: (el) => { const d = draft.days[el.dataset.d]; const all = d.exercises.every((e) => open.has(e.id)); d.exercises.forEach((e) => (all ? open.delete(e.id) : open.add(e.id))); draw(); },
    exUp: (el) => { swap(draft.days[el.dataset.d].exercises, +el.dataset.e, +el.dataset.e - 1); dirty = true; draw(); },
    exDown: (el) => { swap(draft.days[el.dataset.d].exercises, +el.dataset.e, +el.dataset.e + 1); dirty = true; draw(); },
    dayUp: (el) => { swap(draft.days, +el.dataset.d, +el.dataset.d - 1); dirty = true; draw(); },
    dayDown: (el) => { swap(draft.days, +el.dataset.d, +el.dataset.d + 1); dirty = true; draw(); },
    addEx: (el) => { const e = newExercise({ rest: 90 }); draft.days[el.dataset.d].exercises.push(e); open.add(e.id); dirty = true; draw(); setTimeout(() => root.querySelector(`[data-ex="${e.id}"] input`)?.focus(), 30); },
    addDay: () => { draft.days.push(newDay(`Día ${draft.days.length + 1}`, { exercises: [] })); dirty = true; draw(); window.scrollTo(0, document.body.scrollHeight); },
    exMenu: async (el) => {
      const d = draft.days[el.dataset.d], ei = +el.dataset.e, e = d.exercises[ei];
      const others = draft.days.filter((x) => x !== d);
      const v = await actionSheet(e.name || 'Ejercicio', [
        { label: 'Duplicar', icon: 'copy', value: 'dup' },
        others.length && { label: 'Mover a otro día', icon: 'move', value: 'move' },
        ei < d.exercises.length - 1 && { label: e.supersetGroup ? 'Quitar superserie' : 'Superserie con el siguiente', icon: 'layers', value: 'ss' },
        { label: 'Eliminar', icon: 'trash', value: 'del', danger: true },
      ]);
      if (v === 'dup') { const c = { ...deepClone(e), id: uid('e') }; d.exercises.splice(ei + 1, 0, c); }
      else if (v === 'del') d.exercises.splice(ei, 1);
      else if (v === 'ss') {
        if (e.supersetGroup) { const g = e.supersetGroup; d.exercises.forEach((x) => { if (x.supersetGroup === g) x.supersetGroup = ''; }); }
        else { const used = new Set(d.exercises.map((x) => x.supersetGroup)); const g = 'ABCDEFGH'.split('').find((l) => !used.has(l)) || 'A'; e.supersetGroup = g; d.exercises[ei + 1].supersetGroup = g; }
      } else if (v === 'move') {
        const t = await actionSheet('Mover a…', others.map((o) => ({ label: o.name, value: o.id, icon: 'right' })));
        if (!t) return;
        d.exercises.splice(ei, 1); draft.days.find((x) => x.id === t).exercises.push(e);
      } else return;
      dirty = true; draw();
    },
    dayMenu: async (el) => {
      const di = +el.dataset.d, d = draft.days[di];
      const v = await actionSheet(d.name, [{ label: 'Duplicar día', icon: 'copy', value: 'dup' }, { label: 'Eliminar día', icon: 'trash', value: 'del', danger: true }]);
      if (v === 'dup') { const c = deepClone(d); c.id = uid('day'); c.name = `${d.name} (copia)`; c.weekdays = []; c.exercises.forEach((x) => (x.id = uid('e'))); draft.days.splice(di + 1, 0, c); }
      else if (v === 'del') { if (d.exercises.length && !(await confirmDialog(`¿Eliminar «${d.name}» y sus ${d.exercises.length} ejercicios?`, { ok: 'Eliminar', danger: true }))) return; draft.days.splice(di, 1); }
      else return;
      dirty = true; draw();
    },
    back: async (el, e) => { if (dirty && !(await confirmDialog('Hay cambios sin guardar. ¿Salir sin guardar?', { ok: 'Salir', danger: true }))) return; ctx.navigate('#/rutinas'); },
    cancel: async () => { if (dirty && !(await confirmDialog('Hay cambios sin guardar. ¿Salir sin guardar?', { ok: 'Salir', danger: true }))) return; if (isNew) await kv.del('routineDraft'); ctx.navigate(isNew ? '#/rutinas' : `#/rutinas/ver/${draft.id}`); },
    save: async () => {
      draft.name = (draft.name || '').trim();
      const errs = [];
      if (!draft.name) errs.push('Pon un nombre a la rutina.');
      if (!draft.days.length) errs.push('Añade al menos un día.');
      draft.days.forEach((d, i) => {
        if (!d.name?.trim()) d.name = `Día ${i + 1}`;
        d.exercises = d.exercises.filter((e) => e.name?.trim() || e.notes);
        d.exercises.forEach((e) => {
          e.name = e.name.trim();
          if (!e.name) errs.push(`Hay un ejercicio sin nombre en «${d.name}».`);
          e.sets = Math.max(1, Math.round(num(e.sets) || 1));
          e.warmupSets = Math.max(0, Math.round(num(e.warmupSets) || 0));
          if (e.rest != null) e.rest = Math.round(num(e.rest));
          if (!e.muscle) e.muscle = guessMuscle(e.name);
        });
      });
      if (errs.length) { toast(errs[0], 'bad', 3500); draw(); return; }
      if (!draft.days.some((d) => d.exercises.length)) return toast('La rutina no tiene ejercicios', 'bad');
      draft.updatedAt = Date.now();
      const existingActive = (await db.getAll('routines')).find((r) => r.status === 'active');
      let activate = false;
      if (draft.status !== 'active') {
        const v = await modal({ title: 'Guardar rutina', body: `<p class="muted">${existingActive ? `Ahora mismo tu rutina activa es «${esc(existingActive.name)}». Si activas esta, la anterior pasará al historial.` : '¿Quieres empezar a usar esta rutina ya?'}</p>`, actions: [{ label: 'Guardar como borrador', value: 'draft' }, { label: 'Guardar y activar', value: 'active', kind: 'btn-primary' }] });
        if (!v) return;
        activate = v === 'active';
      }
      await db.put('routines', draft);
      if (activate) await activateRoutine(draft);
      if (isNew) await kv.del('routineDraft');
      dirty = false;
      toast(activate ? 'Rutina guardada y activada' : 'Rutina guardada');
      ctx.navigate(`#/rutinas/ver/${draft.id}`);
    },
  });
}
