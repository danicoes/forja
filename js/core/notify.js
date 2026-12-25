// Notificaciones y recordatorios.
// Limitación honesta: sin un servidor de notificaciones push (servicio externo), el navegador solo
// puede avisar mientras la app está abierta o en segundo plano reciente. Para avisos garantizados
// con la app cerrada se ofrece exportar los recordatorios al calendario del móvil (.ics).
import { db, kv } from './db.js';
import { getSettings } from '../domain/store.js';
import { today, weekdayIdx, nowTime } from './utils.js';
import { toast } from './ui.js';

export const notifSupported = () => 'Notification' in window;
export const notifPermission = () => (notifSupported() ? Notification.permission : 'unsupported');
export async function requestNotifPermission() {
  if (!notifSupported()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return 'denied'; }
}
export async function notify(title, body, tag = 'forja') {
  const s = await getSettings();
  if (!s.notif.master || notifPermission() !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', lang: 'es-ES' });
    else new Notification(title, { body, tag });
    return true;
  } catch { return false; }
}

const toMin = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
async function checkReminders() {
  const s = await getSettings();
  const reminders = await db.getAll('reminders');
  const fired = await kv.get('remindersFired', {});
  const t = today();
  const wd = weekdayIdx(t);
  const now = toMin(nowTime());
  let changed = false;
  for (const r of reminders) {
    if (!r.enabled || s.notif[r.type] === false) continue;
    const dayOk = r.date ? r.date === t : (r.days || []).includes(wd);
    if (!dayOk || fired[r.id] === t) continue;
    const diff = now - toMin(r.time);
    if (diff < 0 || diff > 30) continue;
    fired[r.id] = t; changed = true;
    const shown = await notify(r.title || 'Recordatorio', r.note || 'Recordatorio de Forja', 'rem-' + r.id);
    toast(`🔔 ${r.title}`, 'info', 6000);
    if (!shown && s.vibrate && navigator.vibrate) navigator.vibrate(200);
  }
  if (changed) await kv.set('remindersFired', fired);
}
let loopId = null;
export function startReminderLoop() {
  clearInterval(loopId);
  checkReminders().catch(() => {});
  loopId = setInterval(() => checkReminders().catch(() => {}), 30000);
}

const ICS_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const icsEsc = (s) => String(s || '').replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
/** Exporta recordatorios a iCalendar para que el calendario del móvil avise aunque la app esté cerrada. */
export function remindersToICS(reminders) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Forja//Recordatorios//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Forja'];
  for (const r of reminders.filter((x) => x.enabled)) {
    const [h, m] = (r.time || '09:00').split(':');
    const date = (r.date || today()).replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${r.id}@forja.local`, `DTSTAMP:${stamp}`, `DTSTART:${date}T${h.padStart(2, '0')}${(m || '00').padStart(2, '0')}00`, 'DURATION:PT15M', `SUMMARY:${icsEsc(r.title)}`);
    if (!r.date && r.days?.length) lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${r.days.map((d) => ICS_DAYS[d]).join(',')}`);
    if (r.note) lines.push(`DESCRIPTION:${icsEsc(r.note)}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(r.title)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
