// Arranque de la aplicación: navegación, tema, bloqueo, PWA y enrutado.
import { openDB, kv, requestPersistence } from './core/db.js';
import { icon, toast, modal, closeAllModals } from './core/ui.js';
import { esc } from './core/utils.js';
import { getSettings, getProfile } from './domain/store.js';
import { lock } from './core/crypto.js';
import { initTimer } from './core/timer.js';
import { startReminderLoop } from './core/notify.js';

export const NAV = [
  { id: 'inicio', label: 'Inicio', icon: 'home', load: () => import('./views/dashboard.js') },
  { id: 'entreno', label: 'Entrenamiento', short: 'Entreno', icon: 'dumbbell', load: () => import('./views/workout.js') },
  { id: 'rutinas', label: 'Rutinas', icon: 'clipboard', load: () => import('./views/routines.js') },
  { id: 'nutricion', label: 'Nutrición', icon: 'apple', load: () => import('./views/nutrition.js') },
  { id: 'dieta', label: 'Dieta', icon: 'utensils', load: () => import('./views/diet.js') },
  { id: 'compra', label: 'Lista de la compra', short: 'Compra', icon: 'cart', load: () => import('./views/shopping.js') },
  { id: 'evolucion', label: 'Evolución física', short: 'Evolución', icon: 'scale', load: () => import('./views/body.js') },
  { id: 'estadisticas', label: 'Estadísticas', icon: 'chart', load: () => import('./views/stats.js') },
  { id: 'calendario', label: 'Calendario', icon: 'calendar', load: () => import('./views/calendar.js') },
  { id: 'asistente', label: 'Asistente', icon: 'sparkles', load: () => import('./views/assistant.js') },
  { id: 'ajustes', label: 'Perfil y ajustes', short: 'Perfil', icon: 'user', load: () => import('./views/settings.js') },
];
const TABS = ['inicio', 'entreno', 'nutricion', 'evolucion'];

let current = null;
let currentMod = null;
let routeSeq = 0;

export function applyTheme(theme) {
  const dark = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a0a0e' : '#f4f4f7');
  try { localStorage.setItem('forja-theme', JSON.stringify(theme)); } catch {}
}

function renderShell() {
  const sb = document.getElementById('sidebar');
  sb.innerHTML = `<div class="brand"><span class="avatar" style="background:var(--accent);color:#fff">${icon('dumbbell', 22)}</span><div>Forja<small>Entreno · Nutrición · Progreso</small></div></div>
    <nav aria-label="Menú principal">${NAV.map((n) => `<a class="nav-item" href="#/${n.id}" data-nav="${n.id}">${icon(n.icon, 19)}<span>${esc(n.label)}</span></a>`).join('')}</nav>
    <div class="sidebar-foot">Tus datos se guardan solo en este dispositivo.</div>`;
  const tb = document.getElementById('tabbar');
  tb.innerHTML = TABS.map((id) => { const n = NAV.find((x) => x.id === id); return `<a class="tab" href="#/${id}" data-nav="${id}"><span class="tab-ico">${icon(n.icon, 21)}</span>${esc(n.short || n.label)}</a>`; }).join('')
    + `<button class="tab" data-more aria-label="Más secciones"><span class="tab-ico">${icon('grid', 21)}</span>Más</button>`;
  tb.querySelector('[data-more]').addEventListener('click', openMore);
}
function openMore() {
  const body = `<div class="grid g-3" style="grid-template-columns:repeat(3,minmax(0,1fr))">${NAV.map((n) => `<a href="#/${n.id}" class="card tight click center" data-go style="padding:14px 6px"><div style="display:grid;place-items:center;color:var(--accent-text);margin-bottom:6px">${icon(n.icon, 24)}</div><div class="small bold">${esc(n.short || n.label)}</div></a>`).join('')}</div>`;
  modal({ title: 'Secciones', body, onMount: (el, close) => el.addEventListener('click', (e) => { if (e.target.closest('[data-go]')) setTimeout(() => close(), 10); }) });
}
function markNav(id) {
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === id));
  const more = document.querySelector('[data-more]');
  if (more) more.classList.toggle('active', !TABS.includes(id));
}

export function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  return { id: parts[0] || 'inicio', params: parts.slice(1), query };
}
export function navigate(hash) { if (location.hash === hash) route(); else location.hash = hash; }

async function route({ keepScroll = false } = {}) {
  const seq = ++routeSeq;
  const { id, params, query } = parseHash();
  const item = NAV.find((n) => n.id === id) || NAV[0];
  markNav(item.id);
  const viewEl = document.getElementById('view');
  const scroll = window.scrollY;
  try { currentMod?.destroy?.(); } catch {}
  let mod;
  try { mod = (await item.load()).default; } catch (e) {
    console.error(e);
    viewEl.innerHTML = `<div class="empty"><h3>No se pudo cargar la sección</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  if (seq !== routeSeq) return;
  const root = document.createElement('div');
  root.className = 'view-inner';
  viewEl.replaceChildren(root);
  current = item.id; currentMod = mod;
  document.title = `${item.label} · Forja`;
  const ctx = { params, query, navigate, rerender: () => route({ keepScroll: true }) };
  try {
    await mod.render(root, ctx);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="empty"><div class="e-ico">${icon('alert', 26)}</div><h3>Ha ocurrido un error</h3><p>${esc(e.message || String(e))}</p><button class="btn" onclick="location.reload()">Recargar</button></div>`;
  }
  if (keepScroll) window.scrollTo(0, scroll); else window.scrollTo(0, 0);
}
export const rerender = () => route({ keepScroll: true });

/* ---------------- Bloqueo con PIN ---------------- */
function showLock() {
  return new Promise((resolve) => {
    const host = document.getElementById('lock-root');
    let pin = '';
    host.innerHTML = `<div class="lock"><div class="box">
      <div class="avatar" style="margin:0 auto 14px;width:64px;height:64px;border-radius:20px;background:var(--accent);color:#fff">${icon('lock', 30)}</div>
      <h2>Forja está bloqueada</h2><p class="muted small mt-1">Introduce tu PIN para acceder a tus datos.</p>
      <div class="pin-dots">${'<i></i>'.repeat(8)}</div><p class="small t-bad" data-err style="min-height:20px"></p>
      <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('')}<button data-k="del" aria-label="Borrar">${icon('left', 22)}</button><button data-k="0">0</button><button data-k="ok" style="background:var(--accent);color:#fff" aria-label="Desbloquear">${icon('check', 24)}</button></div>
      <button class="btn btn-ghost btn-sm mt-3" data-forgot>He olvidado el PIN</button></div></div>`;
    const dots = host.querySelectorAll('.pin-dots i');
    const upd = () => dots.forEach((d, i) => { d.classList.toggle('on', i < pin.length); d.style.display = i < Math.max(4, pin.length) ? '' : 'none'; });
    upd();
    const tryUnlock = async () => {
      if (pin.length < 4) return;
      host.querySelector('[data-err]').textContent = 'Comprobando…';
      if (await lock.unlock(pin)) { host.innerHTML = ''; document.removeEventListener('keydown', onKey); resolve(); }
      else { host.querySelector('[data-err]').textContent = 'PIN incorrecto'; pin = ''; upd(); }
    };
    const press = (k) => { if (k === 'del') pin = pin.slice(0, -1); else if (k === 'ok') return tryUnlock(); else if (pin.length < 8) pin += k; upd(); };
    const onKey = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('del'); else if (e.key === 'Enter') press('ok'); };
    document.addEventListener('keydown', onKey);
    host.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-k]');
      if (b) press(b.dataset.k);
      if (e.target.closest('[data-forgot]')) {
        const ok = confirm('Sin el PIN no es posible descifrar tus fotos. ¿Quieres BORRAR TODOS LOS DATOS de la app y empezar de cero? Esta acción no se puede deshacer.');
        if (ok) { const { clearAll } = await import('./core/db.js'); await clearAll(); localStorage.clear(); location.reload(); }
      }
    });
  });
}
let hiddenAt = null;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!(await lock.isEnabled())) return;
  const cfg = await lock.config();
  const mins = cfg?.autoLockMin ?? 5;
  if (hiddenAt && Date.now() - hiddenAt > mins * 60000) { lock.lockNow(); await showLock(); rerender(); }
});

/* ---------------- PWA ---------------- */
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('Nueva versión disponible: recarga para actualizar', 'info', 6000); });
    });
  }).catch((e) => console.warn('SW', e));
}
function offlineIndicator() {
  const upd = () => {
    let el = document.querySelector('.offline-pill');
    if (navigator.onLine) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'offline-pill'; el.innerHTML = `${icon('cloudOff', 14)} Sin conexión · todo sigue funcionando`; document.body.appendChild(el); }
  };
  window.addEventListener('online', upd); window.addEventListener('offline', upd); upd();
}

async function onboarding() {
  if (await kv.get('onboarded', false)) return;
  const p = await getProfile();
  if (p) { await kv.set('onboarded', true); return; }
  const r = await modal({
    title: 'Bienvenido a Forja',
    body: `<div class="stack"><p class="muted">Tu centro de entrenamiento, nutrición y evolución física. Todo se guarda <b>solo en este dispositivo</b>, funciona sin conexión y puedes instalarla como app.</p>
      <div class="notice neutral">${icon('info', 18)}<div>Puedes empezar creando tu perfil o explorar todas las secciones con <b>datos de demostración</b> que se eliminan con un clic desde Ajustes.</div></div></div>`,
    actions: [{ label: 'Probar con datos demo', value: 'demo' }, { label: 'Crear mi perfil', value: 'profile', kind: 'btn-primary' }],
  });
  await kv.set('onboarded', true);
  if (r === 'demo') {
    const { loadDemo } = await import('./domain/demo.js');
    toast('Cargando datos de demostración…', 'info');
    await loadDemo();
    toast('Datos de demostración cargados');
    rerender();
  } else if (r === 'profile') navigate('#/ajustes');
}

async function init() {
  renderShell();
  try { await openDB(); } catch (e) {
    document.getElementById('view').innerHTML = `<div class="empty"><div class="e-ico">${icon('alert', 26)}</div><h3>No se puede usar el almacenamiento</h3><p>${esc(e.message)} Si estás en modo privado, abre la app en una ventana normal.</p></div>`;
    return;
  }
  const s = await getSettings();
  applyTheme(s.theme);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', async () => applyTheme((await getSettings()).theme));
  if (await lock.isEnabled()) await showLock();
  requestPersistence();
  registerSW();
  offlineIndicator();
  initTimer();
  startReminderLoop();
  window.addEventListener('hashchange', () => { closeAllModals(); route(); });
  await route();
  onboarding();
}
init();
