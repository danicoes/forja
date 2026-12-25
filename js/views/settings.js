// Perfil y ajustes: perfil, preferencias, notificaciones, seguridad (PIN), copias de seguridad,
// exportación, datos de demostración, borrado total, servicios externos e instalación.
import { html, raw, esc, fmt, num, uid, today, download, pickFile, readFile, toCSV, blobToDataURL, dataURLToBlob } from '../core/utils.js';
import { icon, onAction, modal, confirmDialog, toast, field, selectField, switchField, seg, dayChips, bindInputs } from '../core/ui.js';
import { db, kv, exportAll, importAll, clearAll, storageEstimate, requestPersistence } from '../core/db.js';
import { getProfile, saveProfile, getSettings, saveSettings, invalidateCaches, EMPTY_PROFILE } from '../domain/store.js';
import { GOALS, ACTIVITY, EXPERIENCE, SEX, REMINDER_TYPES, MEASURE_FIELDS } from '../domain/constants.js';
import { bmr, tdee, autoTargets } from '../domain/calc.js';
import { lock, encryptJSON, decryptJSON, bufToB64, b64ToBuf } from '../core/crypto.js';
import { notifSupported, notifPermission, requestNotifPermission } from '../core/notify.js';
import { isDemoLoaded, loadDemo, removeDemo } from '../domain/demo.js';
import { makeXlsx } from '../core/xlsx.js';
import { zipStore } from '../core/zip.js';
import { applyTheme } from '../app.js';
import { targetsDialog } from './nutrition.js';
import { invalidateFoods } from '../domain/foods.js';

const APP_VERSION = '1.0.0';

export default {
  async render(root, ctx) {
    const [profile, settings, lockCfg, demo, est, persisted] = await Promise.all([getProfile(), getSettings(), lock.config(), isDemoLoaded(), storageEstimate(), navigator.storage?.persisted?.().catch(() => false) ?? false]);
    const p = { ...EMPTY_PROFILE, ...(profile || {}) };
    const b = bmr(p, p.weight), t = tdee(p, p.weight), auto = autoTargets(p, p.weight);
    const perm = notifPermission();
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const sec = ctx.query.s;

    root.innerHTML = String(html`
      <div class="page-head"><div><h1>Perfil y ajustes</h1><div class="sub">Tus datos se guardan solo en este dispositivo</div></div></div>
      <div class="chips scroll mb-2">${[['perfil', 'Perfil'], ['preferencias', 'Preferencias'], ['avisos', 'Notificaciones'], ['seguridad', 'Seguridad'], ['datos', 'Datos y copias'], ['servicios', 'Servicios externos'], ['app', 'Instalar']].map(([k, l]) => html`<a class="chip" href="#ajustes-${k}" data-jump="${k}">${l}</a>`)}</div>

      <div class="card" id="ajustes-perfil">
        <div class="card-head"><div class="card-title">${icon('user', 16)}Perfil</div>${profile ? html`<span class="small muted">Actualizado ${new Date(profile.updatedAt || Date.now()).toLocaleDateString('es-ES')}</span>` : html`<span class="badge warn">Sin completar</span>`}</div>
        <form class="form-grid cols-4" data-profile>
          ${field({ label: 'Nombre', bind: 'name', value: p.name, cls: 'full' })}
          ${field({ label: 'Edad', bind: 'age', value: p.age, numeric: true, inputmode: 'numeric', suffix: 'años' })}
          ${selectField({ label: 'Sexo', bind: 'sex', value: p.sex, options: Object.entries(SEX), hint: 'Para las fórmulas de gasto' })}
          ${field({ label: 'Altura', bind: 'height', value: p.height, numeric: true, suffix: 'cm' })}
          ${field({ label: 'Peso actual', bind: 'weight', value: p.weight, numeric: true, suffix: 'kg' })}
          ${field({ label: 'Peso objetivo', bind: 'targetWeight', value: p.targetWeight, numeric: true, suffix: 'kg' })}
          ${field({ label: 'Grasa corporal', bind: 'bodyFat', value: p.bodyFat, numeric: true, suffix: '%', hint: 'Opcional' })}
          ${field({ label: 'Masa muscular', bind: 'musclePct', value: p.musclePct, numeric: true, suffix: '%', hint: 'Opcional' })}
          ${field({ label: 'Horas de sueño', bind: 'sleepHours', value: p.sleepHours, numeric: true, suffix: 'h' })}
          ${selectField({ label: 'Objetivo', bind: 'goal', value: p.goal, options: Object.entries(GOALS), cls: 'full' })}
          ${selectField({ label: 'Nivel de actividad', bind: 'activity', value: p.activity, options: ACTIVITY.map((a) => [a.id, `${a.label} · ${a.desc}`]), cls: 'full' })}
          ${selectField({ label: 'Experiencia en el gimnasio', bind: 'experience', value: p.experience, options: Object.entries(EXPERIENCE), cls: 'full' })}
          <div class="full"><div class="label mb-2">Días disponibles para entrenar</div>${dayChips(p.trainingDays || [], 'trainingDays')}</div>
          ${field({ label: 'Lesiones o limitaciones', bind: 'injuries', value: p.injuries, cls: 'full', placeholder: 'Ej. tendinitis en el hombro derecho (para registrar el seguimiento, usa el Asistente)' })}
          <label class="check full small"><input type="checkbox" data-logweight checked>Guardar también el peso en Evolución física (hoy)</label>
          <div class="full btn-row"><button type="button" class="btn btn-primary" data-action="saveProfile">${icon('check', 18)}Guardar perfil</button></div>
        </form>
        <div class="notice neutral mt-2">${icon('info', 16)}<div class="small">El perfil personaliza estimaciones, estadísticas y recomendaciones. <b>Nunca modifica tu rutina ni tu dieta</b> automáticamente.</div></div>
        ${b ? html`<div class="grid g-4 mt-2">
          <div class="card tight flat"><div class="kpi-label">Metabolismo basal (est.)</div><div class="mid num">${fmt(b.mifflin)} <small class="small muted">kcal</small></div><div class="tiny faint">Mifflin-St Jeor${b.katch ? ` · Katch-McArdle ${fmt(b.katch)}` : ''}</div></div>
          <div class="card tight flat"><div class="kpi-label">Gasto diario (est.)</div><div class="mid num">${fmt(t.value)} <small class="small muted">kcal</small></div><div class="tiny faint">Basal × ${fmt(t.factor, 2)}</div></div>
          <div class="card tight flat"><div class="kpi-label">Objetivo automático</div><div class="mid num">${fmt(auto.kcal)} <small class="small muted">kcal</small></div><div class="tiny faint">P ${auto.protein} · H ${auto.carbs} · G ${auto.fat} g</div></div>
          <div class="card tight flat"><div class="kpi-label">IMC</div><div class="mid num">${p.height ? fmt(p.weight / (p.height / 100) ** 2, 1) : '—'}</div><div class="tiny faint">Orientativo; no distingue músculo de grasa</div></div>
        </div><p class="tiny faint mt-1">Todas las cifras son estimaciones con un margen de error habitual de ±10 %. <a href="#" data-action="targets">Configurar objetivos nutricionales</a> (automáticos, manuales o según tu dieta).</p>` : html`<p class="small muted mt-2">Completa edad, sexo, altura y peso para ver tu gasto energético estimado.</p>`}
      </div>

      <div class="card mt-2" id="ajustes-preferencias">
        <div class="card-title">${icon('sliders', 16)}Preferencias</div>
        <div class="setting-row"><div class="grow"><div class="t">Tema</div><div class="d">Automático sigue el modo de tu dispositivo</div></div>${seg('theme', [['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Oscuro']], settings.theme)}</div>
        <div class="setting-row"><div class="grow"><div class="t">Esfuerzo por serie</div><div class="d">RIR: repeticiones en reserva · RPE: esfuerzo percibido 1-10</div></div>${seg('effort', [['rir', 'RIR'], ['rpe', 'RPE'], ['both', 'Ambos']], settings.effortField)}</div>
        <div class="setting-row"><div class="grow"><div class="t">Descanso por defecto</div><div class="d">Si el ejercicio no indica otro</div></div><select data-set="restDefault" style="width:120px">${[45, 60, 75, 90, 120, 150, 180, 240].map((v) => html`<option value="${v}" ${v === settings.restDefault ? 'selected' : ''}>${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')} min</option>`)}</select></div>
        ${switchField({ label: 'Iniciar el descanso al marcar una serie', checked: settings.autoRest, data: 'data-set="autoRest"' })}
        ${switchField({ label: 'Sonido al terminar el descanso', checked: settings.sound, data: 'data-set="sound"' })}
        ${switchField({ label: 'Vibración', checked: settings.vibrate, data: 'data-set="vibrate"' })}
        ${switchField({ label: 'Mantener la pantalla encendida al entrenar', desc: 'Si el navegador lo permite', checked: settings.keepAwake, data: 'data-set="keepAwake"' })}
        <div class="setting-row"><div class="grow"><div class="t">Cantidad por toque de agua</div></div><select data-set="waterStep" style="width:120px">${[150, 200, 250, 330, 500].map((v) => html`<option value="${v}" ${v === settings.waterStep ? 'selected' : ''}>${v} ml</option>`)}</select></div>
      </div>

      <div class="card mt-2" id="ajustes-avisos">
        <div class="card-title">${icon('bell', 16)}Notificaciones y recordatorios</div>
        ${!notifSupported() ? html`<div class="notice warn mt-2">${icon('alert', 16)}<div class="small">Este navegador no admite notificaciones. Los avisos se mostrarán dentro de la app y puedes exportarlos a tu calendario.</div></div>` : ''}
        ${switchField({ label: 'Notificaciones', desc: perm === 'denied' ? 'Bloqueadas en el navegador: permítelas en la configuración del sitio' : perm === 'granted' ? 'Permiso concedido' : 'Se pedirá permiso al activarlas', checked: settings.notif.master && perm === 'granted', data: 'data-master' })}
        ${Object.entries(REMINDER_TYPES).map(([k, v]) => switchField({ label: v.label, checked: settings.notif[k] !== false, data: `data-notif="${k}"` }))}
        ${switchField({ label: 'Fin del descanso entre series', desc: 'Aviso cuando la app está en segundo plano', checked: settings.notif.rest !== false, data: 'data-notif="rest"' })}
        <div class="setting-row"><div class="grow"><div class="t">Días de pesaje</div></div>${dayChips(settings.weighDays || [], 'weighDays')}</div>
        <div class="setting-row"><div class="grow"><div class="t">Días de compra</div></div>${dayChips(settings.shoppingDays || [], 'shoppingDays')}</div>
        <div class="setting-row"><div class="grow"><div class="t">Mediciones cada</div></div><select data-set="measureEveryDays" style="width:120px">${[7, 14, 21, 28, 30].map((v) => html`<option value="${v}" ${v === settings.measureEveryDays ? 'selected' : ''}>${v} días</option>`)}</select></div>
        <div class="setting-row"><div class="grow"><div class="t">Fotos de progreso cada</div></div><select data-set="photoEveryDays" style="width:120px">${[14, 21, 28, 30, 60].map((v) => html`<option value="${v}" ${v === settings.photoEveryDays ? 'selected' : ''}>${v} días</option>`)}</select></div>
        <p class="small muted mt-2">Los recordatorios concretos (hora y días) se crean en el <a href="#/calendario">Calendario</a>. Sin un servidor de notificaciones, el navegador solo avisa con la app abierta o en segundo plano reciente; para avisos garantizados, exporta los recordatorios a tu calendario.</p>
      </div>

      <div class="card mt-2" id="ajustes-seguridad">
        <div class="card-title">${icon('lock', 16)}Seguridad y privacidad</div>
        <div class="setting-row"><div class="grow"><div class="t">Bloqueo con PIN</div><div class="d">${lockCfg ? 'Activado: la app pide el PIN al abrirse y las fotos se guardan cifradas (AES-GCM).' : 'Protege la app con un PIN y cifra tus fotos de progreso.'}</div></div>
          ${lockCfg ? html`<div class="btn-row"><button class="btn btn-sm" data-action="changePin">Cambiar</button><button class="btn btn-sm btn-danger" data-action="disablePin">Desactivar</button></div>` : html`<button class="btn btn-sm btn-primary" data-action="setPin">Activar</button>`}</div>
        ${lockCfg ? html`<div class="setting-row"><div class="grow"><div class="t">Bloquear tras</div><div class="d">Tiempo con la app en segundo plano</div></div><select data-autolock style="width:130px">${[[0, 'Inmediato'], [1, '1 minuto'], [5, '5 minutos'], [15, '15 minutos'], [60, '1 hora']].map(([v, l]) => html`<option value="${v}" ${v === (lockCfg.autoLockMin ?? 5) ? 'selected' : ''}>${l}</option>`)}</select></div>` : ''}
        <div class="notice neutral mt-2">${icon('shield', 16)}<div class="small">No hay cuentas ni servidores: nada sale de tu dispositivo salvo las búsquedas que hagas en Open Food Facts (solo el texto o código buscado). Si olvidas el PIN no se pueden recuperar las fotos cifradas: haz copias de seguridad.</div></div>
      </div>

      <div class="card mt-2" id="ajustes-datos">
        <div class="card-title">${icon('database', 16)}Datos y copias de seguridad</div>
        <div class="setting-row"><div class="grow"><div class="t">Copia de seguridad</div><div class="d">Archivo .json con todos tus datos (opcionalmente cifrado con contraseña)</div></div><button class="btn btn-sm btn-primary" data-action="backup">${icon('download', 16)}Crear</button></div>
        <div class="setting-row"><div class="grow"><div class="t">Restaurar copia</div><div class="d">Sustituye los datos actuales por los de la copia</div></div><button class="btn btn-sm" data-action="restore">${icon('upload', 16)}Restaurar</button></div>
        <div class="setting-row"><div class="grow"><div class="t">Exportar a Excel</div><div class="d">Entrenamientos, series, diario, medidas, rutinas y dietas</div></div><button class="btn btn-sm" data-action="xlsx">${icon('download', 16)}Excel</button></div>
        <div class="setting-row"><div class="grow"><div class="t">Exportar a CSV</div><div class="d">Un archivo CSV por tabla, dentro de un ZIP</div></div><button class="btn btn-sm" data-action="csv">${icon('download', 16)}CSV</button></div>
        <div class="setting-row"><div class="grow"><div class="t">Datos de demostración</div><div class="d">${demo ? 'Cargados. Se eliminan sin tocar tus datos reales.' : 'Rellena la app con datos de ejemplo para probarla.'}</div></div>${demo ? html`<button class="btn btn-sm" data-action="removeDemo">${icon('trash', 16)}Quitar demo</button>` : html`<button class="btn btn-sm" data-action="loadDemo">${icon('sparkles', 16)}Cargar demo</button>`}</div>
        <div class="setting-row"><div class="grow"><div class="t">Almacenamiento</div><div class="d">${est ? `${fmt((est.usage || 0) / 1048576, 1)} MB usados${est.quota ? ` de ${fmt(est.quota / 1073741824, 1)} GB disponibles` : ''}` : 'No disponible'} · ${persisted ? 'protegido frente a borrado automático' : 'el navegador podría liberarlo si falta espacio'}</div></div>${persisted ? '' : html`<button class="btn btn-sm" data-action="persist">Proteger</button>`}</div>
        <div class="setting-row"><div class="grow"><div class="t" style="color:var(--bad)">Borrar todos los datos</div><div class="d">Elimina perfil, registros, fotos y ajustes de este dispositivo</div></div><button class="btn btn-sm btn-danger" data-action="wipe">${icon('trash', 16)}Borrar</button></div>
      </div>

      <div class="card mt-2" id="ajustes-servicios">
        <div class="card-title">${icon('external', 16)}Servicios externos (gratuitos, sin cuenta)</div>
        ${switchField({ label: 'Open Food Facts', desc: 'Búsqueda de productos y códigos de barras. Base de datos abierta; solo se envía el texto o código buscado. Límite aprox. de 10 búsquedas por minuto. Sin conexión: alimentos propios, base genérica incluida o foto de la etiqueta.', checked: settings.offEnabled, data: 'data-set="offEnabled"' })}
        ${switchField({ label: 'Lectura de PDF y fotos (PDF.js y Tesseract.js)', desc: 'Librerías gratuitas que se descargan la primera vez desde cdn.jsdelivr.net y quedan guardadas para usarlas sin conexión. El reconocimiento de texto se hace en tu dispositivo. Alternativa: pegar el texto o introducir los datos a mano.', checked: settings.ocrEnabled, data: 'data-set="ocrEnabled"' })}
        <p class="tiny faint mt-1">La base de alimentos incluida contiene valores de referencia aproximados (USDA FoodData Central y etiquetado típico en España). Para productos envasados, usa el código de barras o la etiqueta.</p>
      </div>

      <div class="card mt-2" id="ajustes-app">
        <div class="card-title">${icon('install', 16)}Instalar la app</div>
        ${standalone ? html`<p class="small mt-2">${icon('check', 14)} Ya estás usando Forja como app instalada.</p>`
          : window.__installPrompt ? html`<div class="row between mt-2"><p class="small muted">Instálala para abrirla desde la pantalla de inicio y usarla sin conexión.</p><button class="btn btn-primary" data-action="install">${icon('install', 18)}Instalar</button></div>`
          : isIOS ? html`<p class="small muted mt-2">En iPhone o iPad: abre la app en Safari, pulsa el botón <b>Compartir</b> y elige <b>Añadir a pantalla de inicio</b>.</p>`
          : html`<p class="small muted mt-2">En Chrome o Edge: menú del navegador → <b>Instalar aplicación</b> (o «Añadir a pantalla de inicio» en Android). Funciona sin conexión una vez abierta.</p>`}
        <p class="tiny faint mt-2">Forja ${APP_VERSION} · Datos locales en IndexedDB · Funciona sin conexión</p>
      </div>
      <div style="height:30px"></div>`);

    if (sec) setTimeout(() => document.getElementById('ajustes-' + sec)?.scrollIntoView({ behavior: 'smooth' }), 50);
    root.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); document.getElementById('ajustes-' + a.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));

    // Perfil (borrador enlazado)
    const draft = { ...p };
    bindInputs(root.querySelector('[data-profile]'), draft);
    // Ajustes inmediatos
    root.querySelectorAll('[data-set]').forEach((el) => el.addEventListener('change', async () => {
      const k = el.dataset.set;
      const v = el.type === 'checkbox' ? el.checked : num(el.value);
      await saveSettings({ [k]: v });
      toast('Ajuste guardado', 'good', 1400);
    }));
    root.querySelectorAll('[data-notif]').forEach((el) => el.addEventListener('change', async () => { const s = await getSettings(); await saveSettings({ notif: { ...s.notif, [el.dataset.notif]: el.checked } }); toast('Ajuste guardado', 'good', 1400); }));
    root.querySelector('[data-master]')?.addEventListener('change', async (e) => {
      const s = await getSettings();
      if (e.target.checked) {
        const r = await requestNotifPermission();
        if (r !== 'granted') { e.target.checked = false; toast(r === 'denied' ? 'Permiso denegado en el navegador' : 'No se pudo activar', 'warn'); return; }
      }
      await saveSettings({ notif: { ...s.notif, master: e.target.checked } });
      toast(e.target.checked ? 'Notificaciones activadas' : 'Notificaciones desactivadas', 'info');
    });
    const daysBind = { weighDays: settings.weighDays || [], shoppingDays: settings.shoppingDays || [] };
    root.querySelectorAll('[data-days="weighDays"],[data-days="shoppingDays"]').forEach((w) => w.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-day]'); if (!b) return;
      b.classList.toggle('active');
      daysBind[w.dataset.days] = [...w.querySelectorAll('[data-day].active')].map((x) => Number(x.dataset.day));
      await saveSettings({ [w.dataset.days]: daysBind[w.dataset.days] });
    }));
    root.querySelector('[data-autolock]')?.addEventListener('change', async (e) => { const c = await lock.config(); await kv.set('lock', { ...c, autoLockMin: Number(e.target.value) }); toast('Ajuste guardado', 'good', 1400); });

    onAction(root, {
      'seg:theme': async (v) => { await saveSettings({ theme: v }); applyTheme(v); },
      'seg:effort': async (v) => { await saveSettings({ effortField: v }); toast('Ajuste guardado', 'good', 1400); },
      targets: () => targetsDialog(),
      saveProfile: async () => {
        const errs = [];
        const rng = (k, lo, hi, l) => { if (draft[k] != null && (draft[k] < lo || draft[k] > hi)) errs.push(`${l} fuera de rango (${lo}–${hi})`); };
        rng('age', 12, 100, 'Edad'); rng('height', 120, 230, 'Altura'); rng('weight', 30, 300, 'Peso'); rng('targetWeight', 30, 300, 'Peso objetivo'); rng('bodyFat', 3, 60, 'Grasa corporal'); rng('musclePct', 10, 70, 'Masa muscular'); rng('sleepHours', 0, 16, 'Horas de sueño');
        if (errs.length) return toast(errs[0], 'warn', 3500);
        if (draft.age != null) draft.age = Math.round(draft.age);
        const firstTime = !profile;
        if (firstTime && draft.weight) draft.startWeight = draft.weight;
        await saveProfile({ ...draft, trainingDays: draft.trainingDays || [] });
        if (draft.weight && root.querySelector('[data-logweight]').checked && draft.weight !== profile?.weight) {
          const ex = (await db.byIndex('measurements', 'date', today()))[0];
          await db.put('measurements', ex ? { ...ex, weight: draft.weight } : { id: uid('m'), date: today(), weight: draft.weight, bodyFat: draft.bodyFat ?? null });
        }
        toast('Perfil guardado');
        ctx.rerender();
      },
      setPin: () => pinFlow(ctx, false),
      changePin: () => pinFlow(ctx, true),
      disablePin: async () => {
        if (!(await confirmDialog('Se quitará el PIN y las fotos se guardarán sin cifrar en este dispositivo.', { ok: 'Desactivar', danger: true }))) return;
        await lock.disable(); toast('Bloqueo desactivado'); ctx.rerender();
      },
      backup: () => backupFlow(),
      restore: () => restoreFlow(),
      xlsx: async () => { download(await exportXlsx(), `forja-datos-${today()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); toast('Excel descargado'); },
      csv: async () => { const tables = await exportTables(); download(zipStore(tables.map((x) => ({ name: x.name + '.csv', data: toCSV(x.rows) }))), `forja-csv-${today()}.zip`, 'application/zip'); toast('ZIP con CSV descargado'); },
      loadDemo: async () => { toast('Cargando datos de demostración…', 'info'); await loadDemo(); invalidateCaches(); invalidateFoods(); toast('Datos de demostración cargados'); ctx.rerender(); },
      removeDemo: async () => { if (!(await confirmDialog('Se eliminarán solo los datos de demostración. Tus datos reales se conservan.', { ok: 'Quitar demo' }))) return; const n = await removeDemo(); invalidateCaches(); invalidateFoods(); toast(`Datos de demostración eliminados${typeof n === 'number' ? ` (${n})` : ''}`); ctx.rerender(); },
      persist: async () => { const ok = await requestPersistence(); toast(ok ? 'Almacenamiento protegido' : 'El navegador no lo ha permitido (suele concederse al instalar la app)', ok ? 'good' : 'info', 3500); ctx.rerender(); },
      install: async () => { const pr = window.__installPrompt; if (!pr) return; pr.prompt(); const r = await pr.userChoice; window.__installPrompt = null; if (r.outcome === 'accepted') toast('App instalada'); ctx.rerender(); },
      wipe: async () => {
        const r = await modal({
          title: 'Borrar todos los datos',
          body: `<form class="stack"><div class="notice bad">${icon('alert', 18)}<div class="small">Se eliminarán de este dispositivo tu perfil, entrenamientos, rutinas, diario, dietas, medidas, <b>fotos</b> y ajustes. <b>No se puede deshacer.</b> Si quieres conservarlos, crea antes una copia de seguridad.</div></div>
            <label class="field"><span>Escribe BORRAR para confirmar</span><input name="c" autocomplete="off" autofocus></label></form>`,
          actions: [{ label: 'Cancelar' }, { label: 'Borrar todo', kind: 'btn-danger solid', handler: ({ form }) => { if (form.c.value.trim().toUpperCase() !== 'BORRAR') { toast('Escribe BORRAR para confirmar', 'warn'); return false; } return true; } }],
        });
        if (!r) return;
        await clearAll();
        lock.lockNow();
        try { localStorage.clear(); } catch {}
        invalidateCaches();
        toast('Todos los datos se han borrado');
        setTimeout(() => { location.hash = '#/inicio'; location.reload(); }, 600);
      },
    });
  },
};

async function pinFlow(ctx, change) {
  const r = await modal({
    title: change ? 'Cambiar PIN' : 'Activar bloqueo con PIN',
    body: `<form class="stack"><p class="small muted">Usa entre 4 y 8 dígitos. Las fotos se cifrarán con una clave derivada del PIN. <b>Si lo olvidas no podrás recuperarlas</b>.</p>
      <label class="field"><span>Nuevo PIN</span><input name="a" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" autofocus></label>
      <label class="field"><span>Repite el PIN</span><input name="b" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></label></form>`,
    actions: [{ label: 'Cancelar' }, { label: 'Guardar', kind: 'btn-primary', handler: ({ form }) => {
      const a = form.a.value.trim(), b2 = form.b.value.trim();
      if (!/^\d{4,8}$/.test(a)) { toast('El PIN debe tener entre 4 y 8 dígitos', 'warn'); return false; }
      if (a !== b2) { toast('Los PIN no coinciden', 'warn'); return false; }
      return a;
    } }],
  });
  if (!r) return;
  toast('Cifrando…', 'info', 1500);
  await lock.setPin(r);
  toast(change ? 'PIN cambiado' : 'Bloqueo activado: tus fotos están cifradas');
  ctx.rerender();
}

/* ---------- Copias de seguridad ---------- */
export async function serializeAll(includePhotos) {
  const data = await exportAll();
  const photos = [];
  if (includePhotos) {
    for (const p of data.photos || []) {
      const o = { ...p };
      if (p.blob) { o.blob = null; o.blobDataURL = await blobToDataURL(p.blob); }
      if (p.enc) o.enc = { iv: bufToB64(p.enc.iv), data: bufToB64(p.enc.data), b64: true };
      photos.push(o);
    }
  }
  data.photos = photos;
  return { format: 'forja-backup', version: 1, app: APP_VERSION, createdAt: new Date().toISOString(), includesPhotos: !!includePhotos, stores: data };
}
export async function deserialize(payload) {
  const data = payload.stores;
  for (const p of data.photos || []) {
    if (p.blobDataURL) { p.blob = await dataURLToBlob(p.blobDataURL); delete p.blobDataURL; }
    if (p.enc?.b64) p.enc = { iv: b64ToBuf(p.enc.iv), data: b64ToBuf(p.enc.data).buffer };
  }
  return data;
}
async function backupFlow() {
  const r = await modal({
    title: 'Crear copia de seguridad',
    body: `<form class="stack">
      <label class="check"><input type="checkbox" name="photos" checked>Incluir fotos de progreso (el archivo será más grande)</label>
      <label class="field"><span>Contraseña para cifrar la copia (opcional)</span><input name="pw" type="password" autocomplete="new-password" placeholder="Recomendado si vas a guardarla en la nube"></label>
      <p class="small muted">Guarda el archivo en un lugar seguro (por ejemplo, tu nube personal). Sin contraseña, cualquiera con el archivo podría leer tus datos.</p></form>`,
    actions: [{ label: 'Cancelar' }, { label: 'Descargar', kind: 'btn-primary', handler: ({ form }) => {
      const pw = form.pw.value;
      if (pw && pw.length < 6) { toast('Usa una contraseña de al menos 6 caracteres', 'warn'); return false; }
      return { photos: form.photos.checked, pw };
    } }],
  });
  if (!r) return;
  try {
    const payload = await serializeAll(r.photos);
    const out = r.pw ? await encryptJSON(r.pw, payload) : payload;
    download(JSON.stringify(out), `forja-copia-${today()}${r.pw ? '-cifrada' : ''}.json`, 'application/json');
    await kv.set('lastBackup', Date.now());
    toast('Copia de seguridad descargada');
  } catch (e) { console.error(e); toast('No se pudo crear la copia: ' + e.message, 'bad', 4000); }
}
async function restoreFlow() {
  const file = (await pickFile('.json,application/json'))?.[0];
  if (!file) return;
  let payload;
  try { payload = JSON.parse(await readFile(file)); } catch { return toast('El archivo no es una copia válida', 'bad'); }
  if (payload.format === 'forja-backup-cifrado') {
    const pw = await modal({ title: 'Copia cifrada', body: '<form><label class="field"><span>Contraseña de la copia</span><input name="pw" type="password" autofocus></label></form>', actions: [{ label: 'Cancelar' }, { label: 'Descifrar', kind: 'btn-primary', handler: ({ form }) => form.pw.value }] });
    if (!pw) return;
    try { payload = await decryptJSON(pw, payload); } catch (e) { return toast(e.message, 'bad', 4000); }
  }
  if (payload.format !== 'forja-backup' || !payload.stores) return toast('El archivo no es una copia de Forja', 'bad');
  const s = payload.stores;
  const summary = `${(s.sessions || []).length} entrenamientos, ${(s.diary || []).length} registros de comida, ${(s.measurements || []).length} mediciones, ${(s.photos || []).length} fotos`;
  if (!(await confirmDialog(`Copia del ${new Date(payload.createdAt).toLocaleString('es-ES')} con ${summary}. Se sustituirán TODOS los datos actuales de este dispositivo.`, { title: 'Restaurar copia', ok: 'Restaurar', danger: true }))) return;
  try {
    const data = await deserialize(payload);
    // Si la copia no trae fotos, se conservan las actuales junto con su configuración de cifrado (PIN).
    const keepPhotos = !payload.includesPhotos ? await db.getAll('photos') : null;
    const keepLock = keepPhotos ? await kv.get('lock', null) : undefined;
    await importAll(data, { replace: true });
    if (keepPhotos?.length) await db.putMany('photos', keepPhotos);
    if (keepLock !== undefined) { if (keepLock) await kv.set('lock', keepLock); else await kv.del('lock'); }
    invalidateCaches(); invalidateFoods();
    toast('Copia restaurada');
    setTimeout(() => location.reload(), 700);
  } catch (e) { console.error(e); toast('Error al restaurar: ' + e.message, 'bad', 4000); }
}

/* ---------- Exportación tabular ---------- */
async function exportTables() {
  const [sessions, diary, ms, routines, diets, foods] = await Promise.all([db.getAll('sessions'), db.getAll('diary'), db.getAll('measurements'), db.getAll('routines'), db.getAll('diets'), db.getAll('foods')]);
  const tSets = [['Fecha', 'Sesión', 'Estado', 'Ejercicio', 'Grupo muscular', 'Serie', 'Tipo', 'Peso (kg)', 'Repeticiones', 'RIR', 'RPE', 'Hecha']];
  for (const s of [...sessions].sort((a, b) => (a.date < b.date ? -1 : 1))) for (const e of s.exercises || []) (e.sets || []).forEach((x, i) => tSets.push([s.date, s.dayName || '', s.status === 'incomplete' ? 'Incompleto' : 'Completado', e.name, e.muscle, i + 1, x.type === 'warmup' ? 'Calentamiento' : x.type === 'drop' ? 'Descendente' : 'Normal', x.weight ?? '', x.reps ?? '', x.rir ?? '', x.rpe ?? '', x.done ? 'Sí' : 'No']));
  const tDiary = [['Fecha', 'Comida', 'Alimento', 'Cantidad', 'Unidad', 'Gramos', 'Kcal', 'Proteínas', 'Hidratos', 'Grasas', 'Fibra', 'Azúcares', 'Saturadas', 'Sal', 'Origen']];
  for (const e of [...diary].sort((a, b) => (a.date < b.date ? -1 : 1))) { const n = e.nutrients || {}; tDiary.push([e.date, e.meal, e.name, e.qty ?? '', e.unit || '', e.grams != null ? Math.round(e.grams) : '', ...['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'salt'].map((k) => (n[k] == null ? '' : Math.round(n[k] * 10) / 10)), e.source || '']); }
  const tMs = [['Fecha', ...MEASURE_FIELDS.map((f) => `${f.label} (${f.unit})`), 'Notas'], ...[...ms].sort((a, b) => (a.date < b.date ? -1 : 1)).map((m) => [m.date, ...MEASURE_FIELDS.map((f) => m[f.key] ?? ''), m.notes || ''])];
  const tRoutines = [['Rutina', 'Estado', 'Día', 'Ejercicio', 'Grupo', 'Series', 'Reps', 'Peso (kg)', 'Descanso (s)', 'RIR', 'RPE', 'Superserie', 'Alternativas', 'Notas']];
  for (const r of routines) for (const d of r.days) for (const e of d.exercises) tRoutines.push([r.name, r.status, d.name, e.name, e.muscle, e.sets, e.repsTarget, e.weight ?? '', e.rest ?? '', e.rir ?? '', e.rpe ?? '', e.supersetGroup || '', (e.alternatives || []).join(', '), e.notes || '']);
  const tDiets = [['Dieta', 'Estado', 'Plan', 'Comida', 'Hora', 'Alimento', 'Cantidad', 'Unidad', 'Estado (crudo/cocinado)']];
  for (const d of diets) for (const p of d.dayPlans) for (const m of p.meals) for (const i of m.items) tDiets.push([d.name, d.status, p.name, m.name, m.time || '', i.name, i.qty ?? '', i.unit || '', i.state || '']);
  const tFoods = [['Alimento', 'Marca', 'Código', 'Origen', 'Kcal/100', 'Proteínas', 'Hidratos', 'Grasas', 'Fibra', 'Azúcares', 'Saturadas', 'Sal']];
  for (const f of foods) tFoods.push([f.name, f.brand || '', f.barcode || '', f.source || '', ...['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'salt'].map((k) => f.per100?.[k] ?? '')]);
  return [{ name: 'series', title: 'Series', rows: tSets }, { name: 'diario', title: 'Diario', rows: tDiary }, { name: 'medidas', title: 'Medidas', rows: tMs }, { name: 'rutinas', title: 'Rutinas', rows: tRoutines }, { name: 'dietas', title: 'Dietas', rows: tDiets }, { name: 'alimentos', title: 'Alimentos propios', rows: tFoods }];
}
async function exportXlsx() { return makeXlsx((await exportTables()).map((x) => ({ name: x.title, rows: x.rows }))); }
