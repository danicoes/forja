// Calendario interactivo: entrenos (hechos y previstos), descanso, comidas, pesajes, medidas, fotos,
// compra y recordatorios. Gestión de recordatorios y exportación a calendario (.ics).
import { html, raw, fmt, uid, today, addDays, addMonths, startOfMonth, endOfMonth, startOfWeek, weekdayIdx, fmtDate, isISO, rangeDates, WEEKDAYS, WEEKDAYS_3, MONTHS, download } from '../core/utils.js';
import { icon, onAction, modal, confirmDialog, toast, field, selectField, dayChips, emptyState } from '../core/ui.js';
import { db } from '../core/db.js';
import { getProfile, getActiveRoutine, getActiveDiet, getSettings, saveSettings, getCircumstances, vacationDaysSet } from '../domain/store.js';
import { getSessions, scheduledDay, isTrainingDay, sessionVolume } from '../domain/training.js';
import { dayPlanFor } from '../domain/nutrition.js';
import { REMINDER_TYPES, MEASURE_FIELDS } from '../domain/constants.js';
import { notifSupported, notifPermission, requestNotifPermission, remindersToICS } from '../core/notify.js';

const C = { done: 'var(--accent)', planned: 'var(--series-muted)', meals: 'var(--series-3)', weigh: 'var(--series-2)', measure: 'var(--series-1)', photo: 'var(--series-5)', shop: 'var(--series-4)', reminder: 'var(--text-3)' };
const LEGEND = [['done', 'Entreno hecho'], ['planned', 'Entreno previsto'], ['meals', 'Comidas registradas'], ['weigh', 'Pesaje'], ['measure', 'Medidas'], ['photo', 'Fotos'], ['shop', 'Día de compra']];

export default {
  async render(root, ctx) {
    const sel = isISO(ctx.query.fecha) ? ctx.query.fecha : today();
    const month = /^\d{4}-\d{2}$/.test(ctx.query.mes || '') ? ctx.query.mes + '-01' : startOfMonth(sel);
    const gridFrom = startOfWeek(month);
    const gridTo = addDays(startOfWeek(endOfMonth(month)), 6);
    const [profile, routine, diet, sessions, ms, photos, diary, days, reminders, settings, circ] = await Promise.all([
      getProfile(), getActiveRoutine(), getActiveDiet(), getSessions(), db.getAll('measurements'), db.getAll('photos'),
      db.range('diary', 'date', gridFrom, gridTo), db.range('days', 'date', gridFrom, gridTo), db.getAll('reminders'), getSettings(), getCircumstances(),
    ]);
    const vac = vacationDaysSet(circ);
    const t = today();
    const info = (d) => {
      const ss = sessions.filter((s) => s.date === d);
      const plannedDay = !ss.length && d >= t && !vac.has(d) ? scheduledDay(routine, profile, d, sessions) : null;
      const m = ms.find((x) => x.date === d);
      const measureN = m ? MEASURE_FIELDS.filter((f) => f.key !== 'weight' && m[f.key] != null).length : 0;
      const dEntries = diary.filter((e) => e.date === d);
      const log = days.find((x) => x.date === d);
      const rems = reminders.filter((r) => r.enabled && (r.date ? r.date === d : (r.days || []).includes(weekdayIdx(d))));
      return {
        sessions: ss, planned: plannedDay, rest: !ss.length && !plannedDay && routine && !isTrainingDay(routine, profile, d),
        weigh: m?.weight != null ? m.weight : null, measureN, photos: photos.filter((p) => p.date === d).length,
        meals: dEntries.length, kcal: dEntries.reduce((a, e) => a + (e.nutrients?.kcal || 0), 0), water: log?.waterMl || 0,
        shop: (settings.shoppingDays || []).includes(weekdayIdx(d)), weighPlanned: d >= t && (settings.weighDays || []).includes(weekdayIdx(d)) && m?.weight == null,
        rems, vacation: vac.has(d), plan: diet ? dayPlanFor(diet, d, routine, profile, log?.planOverride?.[diet.id]) : null,
      };
    };
    const cells = rangeDates(gridFrom, gridTo);
    const I = info(sel);
    const mLabel = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
    const perm = notifPermission();
    const go = (o) => { const q = new URLSearchParams({ mes: (o.mes || month).slice(0, 7), fecha: o.fecha || sel }); ctx.navigate(`#/calendario?${q}`); };

    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Calendario</h1><div class="sub">Entrenos, comidas, mediciones y recordatorios</div></div>
        <div class="actions"><button class="btn btn-sm" data-action="ics">${icon('download', 16)}Exportar a mi calendario</button><button class="btn btn-sm btn-primary" data-action="addRem">${icon('bell', 16)}Recordatorio</button></div></div>
      <div class="grid lg-3">
        <div class="card lg-span-2">
          <div class="row between mb-2"><button class="btn btn-icon" data-action="prevM" aria-label="Mes anterior">${icon('left', 20)}</button><h3 style="text-transform:capitalize">${mLabel}</h3><button class="btn btn-icon" data-action="nextM" aria-label="Mes siguiente">${icon('right', 20)}</button></div>
          <div class="cal">${WEEKDAYS_3.map((w) => html`<div class="dow">${w}</div>`)}
            ${cells.map((d) => { const x = info(d); const dots = [x.sessions.length && 'done', x.planned && 'planned', x.meals && 'meals', x.weigh != null && 'weigh', x.measureN && 'measure', x.photos && 'photo', x.shop && d >= t && 'shop'].filter(Boolean);
              return html`<div class="day ${d.slice(0, 7) !== month.slice(0, 7) ? 'out' : ''} ${d === t ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-action="pick" data-d="${d}" role="button" aria-label="${fmtDate(d, 'full')}">
                <span class="n">${Number(d.slice(8))}</span>${x.vacation ? html`<span class="tiny faint">${icon('sun', 11)}</span>` : ''}
                <div class="dots">${dots.map((k) => raw(k === 'planned' ? `<i class="dot" style="border:2px solid ${C.planned};background:transparent"></i>` : `<i class="dot" style="background:${C[k]}"></i>`))}</div></div>`; })}
          </div>
          <div class="legend mt-2">${LEGEND.map(([k, l]) => html`<span>${raw(k === 'planned' ? `<i style="border:2px solid ${C.planned};background:transparent"></i>` : `<i style="background:${C[k]}"></i>`)}${l}</span>`)}</div>
        </div>
        <div class="card">
          <div class="card-head"><div><div class="bold" style="text-transform:capitalize">${fmtDate(sel, 'full')}</div>${sel !== t ? html`<button class="btn btn-xs btn-ghost" data-action="today" style="padding-left:0">Ir a hoy</button>` : ''}</div>${I.vacation ? html`<span class="badge info">${icon('sun', 12)}Vacaciones</span>` : ''}</div>
          <div class="list">
            ${I.sessions.map((s) => html`<a class="item click" href="#/entreno" style="color:inherit"><span class="ico accent">${icon('dumbbell', 18)}</span><div class="grow"><div class="t">${s.dayName || 'Entrenamiento'}</div><div class="s">${s.status === 'incomplete' ? 'Incompleto · ' : ''}${fmt(sessionVolume(s))} kg de volumen</div></div></a>`)}
            ${I.planned ? html`<div class="item"><span class="ico">${icon('dumbbell', 18)}</span><div class="grow"><div class="t">${I.planned.name}</div><div class="s">Entrenamiento previsto · ${I.planned.exercises.length} ejercicios</div></div>${sel === t ? html`<a class="btn btn-xs btn-primary" href="#/entreno/empezar/${routine.id}/${I.planned.id}">${icon('play', 12)}Empezar</a>` : ''}</div>` : ''}
            ${I.rest ? html`<div class="item"><span class="ico">${icon('bed', 18)}</span><div class="grow"><div class="t">Descanso</div><div class="s">Sin entrenamiento programado</div></div></div>` : ''}
            ${I.meals || I.plan ? html`<a class="item click" href="#/nutricion?fecha=${sel}" style="color:inherit"><span class="ico">${icon('utensils', 18)}</span><div class="grow"><div class="t">${I.meals ? `${I.meals} alimentos · ${fmt(I.kcal)} kcal` : 'Sin comidas registradas'}</div><div class="s">${I.plan ? `Plan: ${I.plan.name}` : ''}${I.water ? ` · ${fmt(I.water / 1000, 2)} l de agua` : ''}</div></div>${icon('right', 16)}</a>` : ''}
            ${I.weigh != null ? html`<div class="item"><span class="ico">${icon('scale', 18)}</span><div class="grow"><div class="t">${fmt(I.weigh, 1)} kg</div><div class="s">Pesaje${I.measureN ? ` · ${I.measureN} medidas` : ''}</div></div></div>` : I.weighPlanned ? html`<div class="item"><span class="ico">${icon('scale', 18)}</span><div class="grow"><div class="t">Día de pesaje</div><div class="s">Según tus ajustes</div></div>${sel === t ? html`<a class="btn btn-xs" href="#/evolucion?nuevo=1">Registrar</a>` : ''}</div>` : ''}
            ${I.photos ? html`<a class="item click" href="#/evolucion?tab=fotos" style="color:inherit"><span class="ico">${icon('camera', 18)}</span><div class="grow"><div class="t">${I.photos} ${I.photos === 1 ? 'foto' : 'fotos'} de progreso</div></div></a>` : ''}
            ${I.shop ? html`<a class="item click" href="#/compra" style="color:inherit"><span class="ico">${icon('cart', 18)}</span><div class="grow"><div class="t">Día de compra</div><div class="s">Abre tu lista de la compra</div></div></a>` : ''}
            ${I.rems.map((r) => html`<div class="item"><span class="ico">${icon(REMINDER_TYPES[r.type]?.icon || 'bell', 18)}</span><div class="grow"><div class="t">${r.title}</div><div class="s">${r.time} · ${REMINDER_TYPES[r.type]?.label || 'Recordatorio'}</div></div></div>`)}
          </div>
          ${!I.sessions.length && !I.planned && !I.rest && !I.meals && I.weigh == null && !I.photos && !I.shop && !I.rems.length ? html`<p class="small muted">Nada registrado este día.</p>` : ''}
        </div>
      </div>

      <div class="section-title">Recordatorios</div>
      <div class="card">
        <div class="notice ${perm === 'granted' && settings.notif.master ? 'good' : 'neutral'} mb-2">${icon(perm === 'granted' && settings.notif.master ? 'bell' : 'info', 18)}<div class="small">
          ${!notifSupported() ? 'Este navegador no admite notificaciones: los recordatorios se mostrarán dentro de la app.' : perm === 'denied' ? 'Has bloqueado las notificaciones para esta app en el navegador. Puedes permitirlas en los ajustes del navegador.' : perm !== 'granted' || !settings.notif.master ? html`Las notificaciones están desactivadas. <button class="btn btn-xs btn-primary" data-action="perm">Activar notificaciones</button>` : 'Notificaciones activadas.'}
          <br><span class="muted">Sin un servidor externo, el navegador solo avisa mientras la app está abierta o en segundo plano reciente. Para avisos garantizados con la app cerrada, usa «Exportar a mi calendario». Cada tipo se puede activar o desactivar en <a href="#/ajustes">Ajustes</a>.</span></div></div>
        ${reminders.length ? html`<div class="list">${reminders.sort((a, b) => (a.time || '').localeCompare(b.time || '')).map((r) => html`<div class="item">
          <span class="ico ${r.enabled ? 'accent' : ''}">${icon(REMINDER_TYPES[r.type]?.icon || 'bell', 18)}</span>
          <div class="grow click" data-action="editRem" data-id="${r.id}" style="cursor:pointer"><div class="t">${r.title}</div><div class="s">${r.time} · ${r.date ? fmtDate(r.date, 'long') : (r.days || []).length === 7 ? 'Todos los días' : (r.days || []).map((d) => WEEKDAYS_3[d]).join(', ')}${settings.notif[r.type] === false ? ' · tipo desactivado en Ajustes' : ''}</div></div>
          <label class="switch" aria-label="Activar recordatorio"><input type="checkbox" data-toggle="${r.id}" ${r.enabled ? 'checked' : ''}><i></i></label></div>`)}</div>`
          : emptyState('bell', 'Sin recordatorios', 'Crea recordatorios para entrenar, comer, beber agua, pesarte, medirte, hacerte fotos o hacer la compra.')}
      </div>`);

    onAction(root, {
      pick: (el) => go({ fecha: el.dataset.d, mes: el.dataset.d.slice(0, 7) === month.slice(0, 7) ? month : el.dataset.d }),
      prevM: () => go({ mes: addMonths(month, -1), fecha: addMonths(month, -1) }),
      nextM: () => go({ mes: addMonths(month, 1), fecha: addMonths(month, 1) }),
      today: () => go({ mes: t, fecha: t }),
      addRem: async () => { if (await reminderDialog({ date: sel > t ? sel : null })) ctx.rerender(); },
      editRem: async (el) => { if (await reminderDialog(reminders.find((r) => r.id === el.dataset.id))) ctx.rerender(); },
      ics: () => {
        const on = reminders.filter((r) => r.enabled);
        if (!on.length) return toast('No hay recordatorios activos para exportar', 'warn');
        download(remindersToICS(on), 'forja-recordatorios.ics', 'text/calendar;charset=utf-8');
        toast('Archivo .ics descargado: ábrelo para añadirlo al calendario del móvil');
      },
      perm: async () => {
        const p = await requestNotifPermission();
        if (p === 'granted') { const s = await getSettings(); await saveSettings({ notif: { ...s.notif, master: true } }); toast('Notificaciones activadas'); }
        else toast('No se ha concedido el permiso', 'warn');
        ctx.rerender();
      },
    });
    root.querySelectorAll('[data-toggle]').forEach((c) => c.addEventListener('change', async () => {
      const r = reminders.find((x) => x.id === c.dataset.toggle);
      await db.put('reminders', { ...r, enabled: c.checked });
      toast(c.checked ? 'Recordatorio activado' : 'Recordatorio desactivado', 'info');
      ctx.rerender();
    }));
  },
};

export async function reminderDialog(rem) {
  const r = { id: uid('rm'), title: '', type: 'custom', time: '09:00', days: [0, 1, 2, 3, 4], date: null, note: '', enabled: true, ...(rem || {}) };
  const isEdit = !!rem?.id;
  const res = await modal({
    title: isEdit ? 'Editar recordatorio' : 'Nuevo recordatorio',
    body: '<div data-rem></div>',
    actions: [isEdit && { label: 'Eliminar', kind: 'btn-danger', value: 'del' }, { label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ el }) => {
      const f = el.querySelector('form');
      r.title = f.title.value.trim() || REMINDER_TYPES[f.type.value]?.label || 'Recordatorio';
      r.type = f.type.value; r.time = f.time.value || '09:00'; r.note = f.note.value.trim();
      r.date = f.repeat.value === 'once' ? (isISO(f.date.value) ? f.date.value : null) : null;
      if (f.repeat.value === 'once' && !r.date) { toast('Elige la fecha', 'warn'); return false; }
      if (f.repeat.value === 'weekly' && !r.days.length) { toast('Elige al menos un día de la semana', 'warn'); return false; }
      return 'save';
    } }].filter(Boolean),
    onMount: (el) => {
      const host = el.querySelector('[data-rem]');
      const draw = (repeat) => {
        host.innerHTML = String(html`<form class="stack">
          <div class="form-grid">${selectField({ label: 'Tipo', name: 'type', value: r.type, options: Object.entries(REMINDER_TYPES).map(([k, v]) => [k, v.label]) })}${field({ label: 'Hora', name: 'time', type: 'time', value: r.time })}</div>
          ${field({ label: 'Título', name: 'title', value: r.title, placeholder: REMINDER_TYPES[r.type]?.label })}
          ${selectField({ label: 'Repetición', name: 'repeat', value: repeat, options: [['weekly', 'Semanal (días concretos)'], ['once', 'Una sola vez']] })}
          ${repeat === 'once' ? field({ label: 'Fecha', name: 'date', type: 'date', value: r.date || today() }) : html`<div><div class="label mb-2">Días</div>${dayChips(r.days || [])}<input type="hidden" name="date"></div>`}
          ${field({ label: 'Nota (opcional)', name: 'note', value: r.note })}</form>`);
      };
      draw(r.date ? 'once' : 'weekly');
      host.addEventListener('change', (e) => { if (e.target.name === 'repeat') { const f = host.querySelector('form'); r.title = f.title.value; r.type = f.type.value; r.time = f.time.value; r.note = f.note.value; draw(e.target.value); } });
      host.addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (!b) return; b.classList.toggle('active'); r.days = [...host.querySelectorAll('[data-day].active')].map((x) => Number(x.dataset.day)); });
    },
  });
  if (res === 'del') { if (await confirmDialog(`¿Eliminar «${r.title}»?`, { danger: true, ok: 'Eliminar' })) { await db.del('reminders', r.id); toast('Recordatorio eliminado'); return true; } return false; }
  if (res !== 'save') return false;
  await db.put('reminders', r);
  toast('Recordatorio guardado');
  return true;
}
