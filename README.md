# Forja — Entreno, nutrición y evolución física

Aplicación web (PWA) para gestionar entrenamiento, rutinas, rendimiento, diario de calorías, dietas, lista de la compra y evolución física. Está en español de España, usa el sistema métrico, funciona sin conexión y guarda **todos los datos en tu dispositivo** (IndexedDB). No hay cuentas, servidores ni dependencias de pago.

**Abrir la app:** <https://danicoes.github.io/forja/>

## Cómo abrirla en local

Necesita servirse por HTTP (los módulos JavaScript y el service worker no funcionan abriendo `index.html` con doble clic).

- **macOS:** doble clic en `iniciar.command` (la primera vez quizá tengas que hacer clic derecho → Abrir).
- **Cualquier sistema con Python 3:**

  ```bash
  python3 -m http.server 8765
  ```

  y abre <http://localhost:8765>.

### En el móvil

Para instalarla en el móvil hace falta servirla por **HTTPS** (requisito de los navegadores para las PWA). Opciones gratuitas: GitHub Pages, Netlify o Cloudflare Pages (sube la carpeta tal cual, no hay que compilar nada). Después, en el móvil:

- **Android (Chrome):** menú → *Instalar aplicación*.
- **iPhone (Safari):** botón *Compartir* → *Añadir a pantalla de inicio*.

Cada dispositivo tiene sus propios datos. Para pasarlos de uno a otro usa *Perfil y ajustes → Copia de seguridad* y *Restaurar*.

## Secciones

| Sección | Qué hace |
|---|---|
| Inicio | Entreno de hoy, calorías y macros, peso y tendencia, récords, agua, próximas comidas, resumen semanal y calendario de actividad |
| Entrenamiento | Registro serie a serie con valores de la sesión anterior, temporizador de descanso, calentamiento, superseries, series descendentes, alternativas y entrenos incompletos |
| Rutinas | Crear, editar, duplicar, activar y archivar; importar desde texto, PDF, Word, Excel, CSV o foto con revisión antes de guardar |
| Nutrición | Diario por comidas, búsqueda en base local y Open Food Facts, código de barras, foto de etiqueta, favoritos, recetas, comidas guardadas y objetivos |
| Dieta | Planes por día y comida (entreno / descanso), marcar comidas, modificar cantidades, sustituir y añadir extras, planificado frente a consumido |
| Lista de la compra | Generada desde la dieta para 1 día, 1 semana, 2 semanas, 1 mes o un periodo propio; suma por categorías, crudo/cocinado, personas, despensa, presupuesto, PDF y compartir |
| Evolución física | Peso, composición y perímetros con media móvil de 7 días, tendencias, objetivo y fecha estimada; fotos de progreso privadas con comparador |
| Estadísticas | Rendimiento por ejercicio (e1RM, peso, repeticiones, volumen), series por músculo, récords e informes semanales/mensuales en PDF, CSV y Excel |
| Calendario | Entrenos, comidas, pesajes, medidas, fotos y compras; recordatorios configurables y exportación a calendario (.ics) |
| Asistente | Detecta estancamientos, recuperación, proteína baja, desviaciones calóricas, constancia y progresos, explicando en qué datos se basa. Nunca cambia nada por sí mismo ni da diagnósticos médicos |
| Perfil y ajustes | Perfil, tema, preferencias, notificaciones, PIN, copias de seguridad, exportación, datos demo y borrado total |

## Servicios externos

Todos son gratuitos y no necesitan clave. Si no hay conexión o fallan, la app ofrece una alternativa manual.

| Servicio | Para qué | Qué se envía | Alternativa |
|---|---|---|---|
| [Open Food Facts](https://world.openfoodfacts.org) | Buscar productos y códigos de barras | Solo el texto o código buscado | Base genérica incluida, alimentos propios o foto de la etiqueta |
| [PDF.js](https://mozilla.github.io/pdf.js/) (cdn.jsdelivr.net) | Leer rutinas y dietas en PDF | Nada (se procesa en el dispositivo) | Pegar el texto |
| [Tesseract.js](https://tesseract.projectnaptha.com/) (cdn.jsdelivr.net) | Leer texto de fotos (OCR) | Nada (se procesa en el dispositivo) | Pegar el texto o escribir los datos |

Las librerías se descargan la primera vez que se usan y quedan guardadas para usarlas sin conexión. Se pueden desactivar en *Perfil y ajustes → Servicios externos*.

La app **no inventa valores nutricionales**: si un alimento no tiene datos, se marca como «sin datos» y se pide asignarlo. Las cifras de gasto energético (metabolismo basal y gasto diario) son **estimaciones**.

## Privacidad y seguridad

- Los datos se guardan en IndexedDB y nunca salen del dispositivo.
- Bloqueo opcional con PIN: las fotos de progreso se cifran con AES-GCM usando una clave derivada del PIN (PBKDF2). Si olvidas el PIN no se pueden recuperar las fotos.
- Las copias de seguridad pueden cifrarse con contraseña.
- *Borrar todos los datos* elimina todo de este dispositivo.

## Datos de demostración

Desde la bienvenida o *Perfil y ajustes → Datos de demostración* se carga un conjunto de ejemplo (rutina, entrenamientos, diario, dieta, medidas). Se elimina con un clic sin tocar los datos reales.

## Arquitectura

Sin paso de compilación: HTML, CSS y módulos ES nativos.

```
index.html, manifest.webmanifest, sw.js
css/styles.css
js/app.js            Navegación, tema, bloqueo, PWA
js/core/             Base de datos, UI, gráficos SVG, PDF, Excel, ZIP, cifrado, importadores, temporizador, notificaciones
js/domain/           Lógica: entrenamiento, nutrición, alimentos, dietas, compra, informes, asistente, analizadores de texto
js/views/            Una vista por sección
icons/               Iconos de la app
```

Los PDF, Excel (.xlsx) y ZIP se generan en el propio navegador sin librerías externas.
