// Asistente: análisis conjunto con explicación de los datos usados, preguntas rápidas y circunstancias.
// Nunca modifica rutinas ni dietas automáticamente y no realiza diagnósticos médicos.
import { html, fmt, uid, today, fmtDate, isISO, sortBy } from '../core/utils.js';
import { icon, onAction, modal, confirmDialog, toast, field, dayChips } from '../core/ui.js';
import { getCircumstances, saveCircumstances, getProfile, saveProfile } from '../domain/store.js';
import { gatherContext, computeMetrics, buildInsights, QUESTIONS, answer } from '../domain/insights.js';

const LEVEL = { alert: ['alert', 'Importante'], warning: ['alert', 'Atención'], info: ['info', 'Información'], positive: ['trendUp', 'Bien'] };
const ORDER = { alert: 0, warning: 1, info: 2, positive: 3 };

export default {
  async render(root, ctx) {
    const actx = await gatherContext();
    const m = await computeMetrics(actx);
    const insights = sortBy(buildInsights(actx, m), (i) => ORDER[i.level] ?? 9);
    const areas = [...new Set(insights.map((i) => i.area))];
    const counts = Object.fromEntries(Object.keys(LEVEL).map((k) => [k, insights.filter((i) => i.level === k).length]));
    const circ = actx.circ;
    const profile = actx.profile;
    const q = ctx.query.q;
    const ans = q ? answer(q, actx, m) : null;
    const t = today();

    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Asistente</h1><div class="sub">Análisis de tu entrenamiento, nutrición y evolución con los datos que has registrado</div></div></div>
      <div class="notice neutral mb-2">${icon('shield', 18)}<div class="small">Las recomendaciones son orientativas y se explican con los datos en que se basan. <b>El asistente nunca cambia tu rutina ni tu dieta</b>: tú decides qué aplicar. No sustituye a un médico, dietista-nutricionista ni entrenador; ante dolor, lesión o síntomas, consulta a un profesional sanitario.</div></div>
      <div class="row wrap mb-2" style="gap:6px">
        ${counts.alert ? html`<span class="badge bad">${icon('alert', 12)}${counts.alert} importante${counts.alert > 1 ? 's' : ''}</span>` : ''}
        ${counts.warning ? html`<span class="badge warn">${icon('alert', 12)}${counts.warning} para revisar</span>` : ''}
        ${counts.positive ? html`<span class="badge good">${icon('trendUp', 12)}${counts.positive} en buen camino</span>` : ''}
        ${counts.info ? html`<span class="badge info">${icon('info', 12)}${counts.info} informativo${counts.info > 1 ? 's' : ''}</span>` : ''}
      </div>

      <div class="card mb-2">
        <div class="card-title">${icon('chat', 16)}Preguntas rápidas</div>
        <div class="chips mt-2">${QUESTIONS.map((x) => html`<a class="chip ${q === x.id ? 'active' : ''}" href="#/asistente?q=${x.id}">${x.q}</a>`)}</div>
        ${ans ? html`<div class="insight info mt-2"><div class="ii">${icon('sparkles', 18)}</div><div class="grow"><h4>${QUESTIONS.find((x) => x.id === q)?.q}</h4><p>${ans.text}</p>
          ${ans.basis?.length ? html`<details class="mt-1"><summary class="small muted" style="cursor:pointer">En qué me baso</summary><ul class="basis">${ans.basis.map((b) => html`<li>${b}</li>`)}</ul></details>` : ''}</div></div>` : ''}
      </div>

      ${!insights.length ? html`<div class="card"><p class="muted">Aún no hay suficientes datos para generar recomendaciones. Registra entrenamientos, comidas y peso durante unos días.</p></div>` : ''}
      ${areas.map((a) => html`<div class="section-title">${a}</div><div class="stack">${insights.filter((i) => i.area === a).map((i) => html`<div class="card"><div class="insight ${i.level}">
        <div class="ii">${icon(LEVEL[i.level]?.[0] || 'info', 18)}</div>
        <div class="grow"><div class="row between top"><h4>${i.title}</h4><span class="badge ${i.level === 'alert' ? 'bad' : i.level === 'warning' ? 'warn' : i.level === 'positive' ? 'good' : 'info'}">${LEVEL[i.level]?.[1]}</span></div>
          <p>${i.text}</p>
          ${i.basis?.length ? html`<details class="mt-1"><summary class="small muted" style="cursor:pointer">${icon('database', 12)} Datos en los que se basa</summary><ul class="basis">${i.basis.map((b) => html`<li>${b}</li>`)}</ul></details>` : ''}
          ${i.action ? html`<a class="btn btn-xs mt-2" href="${i.action.href}">${i.action.label}${icon('right', 12)}</a>` : ''}</div></div></div>`)}</div>`)}

      <div class="section-title">Tus circunstancias</div>
      <p class="small muted mb-2">Indica cambios en tu vida para que el análisis los tenga en cuenta (por ejemplo, no contar como falta de constancia los días de vacaciones).</p>
      <div class="grid md-2">
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('sun', 16)}Vacaciones o pausas</div><button class="btn btn-xs" data-action="addVac">${icon('plus', 12)}Añadir</button></div>
          ${circ.vacations?.length ? html`<div class="list">${sortBy(circ.vacations, (v) => v.from, -1).map((v) => html`<div class="item"><div class="grow"><div class="t">${fmtDate(v.from, 'long')}${v.to && v.to !== v.from ? ' – ' + fmtDate(v.to, 'long') : ''}</div><div class="s">${v.note || 'Sin nota'}${v.from <= t && (!v.to || v.to >= t) ? ' · en curso' : ''}</div></div><button class="btn btn-ghost btn-icon btn-sm" data-action="delVac" data-id="${v.id}" aria-label="Eliminar">${icon('trash', 16)}</button></div>`)}</div>` : html`<p class="small muted">Sin periodos registrados.</p>`}
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('heart', 16)}Lesiones o molestias</div><button class="btn btn-xs" data-action="addInj">${icon('plus', 12)}Añadir</button></div>
          ${circ.injuries?.length ? html`<div class="list">${sortBy(circ.injuries, (i) => i.from, -1).map((i) => { const active = i.active !== false && (!i.to || i.to >= t); return html`<div class="item"><div class="grow"><div class="t">${i.area} ${active ? html`<span class="badge warn">Activa</span>` : html`<span class="badge good">Resuelta</span>`}</div><div class="s">Desde ${fmtDate(i.from)}${i.note ? ' · ' + i.note : ''}</div></div>
            ${active ? html`<button class="btn btn-xs" data-action="resolveInj" data-id="${i.id}">Resuelta</button>` : ''}<button class="btn btn-ghost btn-icon btn-sm" data-action="delInj" data-id="${i.id}" aria-label="Eliminar">${icon('trash', 16)}</button></div>`; })}</div>` : html`<p class="small muted">Sin lesiones registradas.</p>`}
        </div>
        <div class="card">
          <div class="card-title">${icon('calendar', 16)}Disponibilidad y horario</div>
          <div class="mt-2"><div class="label mb-2">Días disponibles para entrenar</div>${dayChips(profile?.trainingDays || [], 'days')}</div>
          <label class="field mt-2"><span>Horario o situación actual</span><textarea data-schedule rows="3" placeholder="Ej. este mes entreno por la mañana; turnos rotativos; solo 45 min por sesión…">${circ.scheduleNote || ''}</textarea></label>
          <div class="row between mt-2"><a class="small" href="#/ajustes">Cambiar objetivo en el perfil</a><button class="btn btn-sm btn-primary" data-action="saveSched">Guardar</button></div>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('book', 16)}Notas de contexto</div><button class="btn btn-xs" data-action="addLog">${icon('plus', 12)}Añadir</button></div>
          ${circ.log?.length ? html`<div class="list">${sortBy(circ.log, (l) => l.date, -1).slice(0, 10).map((l) => html`<div class="item"><div class="grow"><div class="t" style="font-size:14px">${l.text}</div><div class="s">${fmtDate(l.date, 'long')}</div></div><button class="btn btn-ghost btn-icon btn-sm" data-action="delLog" data-id="${l.id}" aria-label="Eliminar">${icon('trash', 16)}</button></div>`)}</div>` : html`<p class="small muted">Anota situaciones que afecten a tu rendimiento: estrés, enfermedad, viajes, cambios de trabajo…</p>`}
        </div>
      </div>`);

    let availDays = [...(profile?.trainingDays || [])];
    root.querySelector('[data-days]')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]'); if (!b) return;
      b.classList.toggle('active');
      availDays = [...root.querySelectorAll('[data-days] [data-day].active')].map((x) => Number(x.dataset.day));
    });
    const saveC = async (msg) => { await saveCircumstances(circ); if (msg) toast(msg); ctx.rerender(); };
    onAction(root, {
      addVac: async () => {
        const r = await modal({ title: 'Vacaciones o pausa', body: String(html`<form class="stack"><div class="form-grid">${field({ label: 'Desde', name: 'from', type: 'date', value: t })}${field({ label: 'Hasta', name: 'to', type: 'date', value: t })}</div>${field({ label: 'Nota', name: 'note', placeholder: 'Viaje, descanso planificado…' })}</form>`),
          actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => { if (!isISO(form.from.value)) { toast('Fecha no válida', 'warn'); return false; } if (form.to.value && form.to.value < form.from.value) { toast('La fecha final es anterior a la inicial', 'warn'); return false; } return { from: form.from.value, to: form.to.value || form.from.value, note: form.note.value.trim() }; } }] });
        if (!r) return;
        circ.vacations = [...(circ.vacations || []), { id: uid('vac'), ...r }];
        saveC('Periodo guardado');
      },
      delVac: async (el) => { circ.vacations = circ.vacations.filter((v) => v.id !== el.dataset.id); saveC(); },
      addInj: async () => {
        const r = await modal({ title: 'Lesión o molestia', body: String(html`<form class="stack">${field({ label: 'Zona', name: 'area', placeholder: 'Ej. rodilla derecha, lumbar, hombro…', autofocus: true })}${field({ label: 'Desde', name: 'from', type: 'date', value: t })}${field({ label: 'Descripción (opcional)', name: 'note', placeholder: 'Qué movimientos molestan, indicaciones del fisioterapeuta…' })}
          <p class="small muted">Se usará para señalar los ejercicios de tu rutina que podrían afectar a esa zona. No es un diagnóstico.</p></form>`),
          actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => { const area = form.area.value.trim(); if (!area) { toast('Indica la zona', 'warn'); return false; } return { area, from: form.from.value || t, note: form.note.value.trim() }; } }] });
        if (!r) return;
        circ.injuries = [...(circ.injuries || []), { id: uid('inj'), ...r, to: null, active: true }];
        saveC('Registrada');
      },
      resolveInj: async (el) => { const i = circ.injuries.find((x) => x.id === el.dataset.id); i.active = false; i.to = t; saveC('Marcada como resuelta'); },
      delInj: async (el) => { if (await confirmDialog('¿Eliminar este registro?', { danger: true, ok: 'Eliminar' })) { circ.injuries = circ.injuries.filter((x) => x.id !== el.dataset.id); saveC(); } },
      addLog: async () => {
        const r = await modal({ title: 'Nota de contexto', body: String(html`<form class="stack">${field({ label: 'Fecha', name: 'date', type: 'date', value: t })}${field({ label: 'Nota', name: 'text', autofocus: true, placeholder: 'Ej. semana con mucho estrés en el trabajo' })}</form>`),
          actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => { const text = form.text.value.trim(); if (!text) { toast('Escribe la nota', 'warn'); return false; } return { date: form.date.value || t, text }; } }] });
        if (!r) return;
        circ.log = [...(circ.log || []), { id: uid('log'), ...r }];
        saveC('Nota guardada');
      },
      delLog: async (el) => { circ.log = circ.log.filter((l) => l.id !== el.dataset.id); saveC(); },
      saveSched: async () => {
        circ.scheduleNote = root.querySelector('[data-schedule]').value.trim();
        await saveCircumstances(circ);
        const p = await getProfile();
        if (p) await saveProfile({ ...p, trainingDays: availDays });
        else if (availDays.length) toast('Crea tu perfil para guardar los días disponibles', 'info');
        toast('Disponibilidad guardada'); ctx.rerender();
      },
    });
  },
};
