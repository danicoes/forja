// Cronómetro de descanso global (sobrevive a recargas y funciona en segundo plano por marcas de tiempo).
import { mmss, esc } from './utils.js';
import { icon } from './icons.js';
import { getSettings } from '../domain/store.js';
import { notify } from './notify.js';

const KEY = 'forja-rest-timer';
let state = null;
try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { state = null; }
let interval = null;
let audioCtx = null;
let hideTimeout = null;

const save = () => { try { state ? localStorage.setItem(KEY, JSON.stringify(state)) : localStorage.removeItem(KEY); } catch {} };
function unlockAudio() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {}
}
function beep() {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  [0, 0.25, 0.5].forEach((d, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = i === 2 ? 1320 : 880;
    g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.35, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
    o.connect(g).connect(audioCtx.destination); o.start(t0 + d); o.stop(t0 + d + 0.2);
  });
}

export function startRest(seconds, label = 'Descanso') {
  if (!seconds || seconds <= 0) return;
  unlockAudio();
  clearTimeout(hideTimeout);
  state = { endAt: Date.now() + seconds * 1000, total: seconds, label, done: false };
  save(); loop();
}
export function adjustRest(delta) { if (!state) return; state.endAt += delta * 1000; state.total = Math.max(5, state.total + delta); state.done = false; save(); tick(); }
export function stopRest() { state = null; save(); clearInterval(interval); interval = null; render(); }
export const restActive = () => !!state && !state.done;

async function finish() {
  state.done = true; save();
  const s = await getSettings();
  if (s.sound) beep();
  if (s.vibrate && navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 300]);
  if (document.hidden && s.notif.rest) notify('Descanso terminado', `${state.label}: ¡a por la siguiente serie!`, 'rest');
  hideTimeout = setTimeout(() => { if (state?.done) stopRest(); }, 6000);
}
function tick() {
  if (!state) return render();
  const rem = (state.endAt - Date.now()) / 1000;
  if (rem <= 0 && !state.done) finish();
  render(rem);
}
function loop() { clearInterval(interval); interval = setInterval(tick, 250); tick(); }

function render(rem) {
  const host = document.getElementById('timer-bar');
  if (!host) return;
  if (!state) { host.innerHTML = ''; return; }
  const left = Math.max(0, rem ?? (state.endAt - Date.now()) / 1000);
  const pct = state.done ? 100 : Math.min(100, (1 - left / state.total) * 100);
  if (!host.firstElementChild) {
    host.innerHTML = `<div class="timer" role="timer" aria-live="polite">
      <span>${icon('timer', 22)}</span>
      <div class="grow"><div class="tm"></div><div class="lbl"></div></div>
      <button class="btn btn-sm" data-t="-15" aria-label="Restar 15 segundos">−15</button>
      <button class="btn btn-sm" data-t="15" aria-label="Sumar 15 segundos">+15</button>
      <button class="btn btn-sm btn-icon" data-t="x" aria-label="Terminar descanso">${icon('x', 18)}</button>
      <div class="bar"></div></div>`;
    host.onclick = (e) => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      if (b.dataset.t === 'x') stopRest(); else adjustRest(Number(b.dataset.t));
    };
  }
  const el = host.firstElementChild;
  el.classList.toggle('done', !!state.done);
  el.querySelector('.tm').textContent = state.done ? '¡Listo!' : mmss(left);
  el.querySelector('.lbl').innerHTML = esc(state.done ? 'Descanso terminado' : state.label);
  el.querySelector('.bar').style.width = pct + '%';
}
export function initTimer() { if (state) { if (state.done) state = null, save(); else loop(); } render(); }
