/**
 * =====================================================================
 *  Punto de entrada de la web app
 * =====================================================================
 */

/** true si quieres incrustar la app en tu Portal BI mediante <iframe>. */
const PERMITIR_IFRAME = false;

function doGet() {
  // La implementación pública (para el conector de Claude) no debe mostrar la app a usuarios anónimos
  let correo = '';
  try { correo = Session.getActiveUser().getEmail() || ''; } catch (e) { correo = ''; }
  if (!correo) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif;padding:40px;text-align:center">Esta dirección es solo para el conector de Claude.<br>' +
      'Entra al sistema con el enlace de la empresa y tu cuenta corporativa.</p>').setTitle(APP.NOMBRE);
  }
  const t = HtmlService.createTemplateFromFile('Index');
  t.appNombre = APP.NOMBRE;
  t.appVersion = APP.VERSION;
  const out = t.evaluate()
    .setTitle(APP.NOMBRE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  if (PERMITIR_IFRAME) out.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  return out;
}

/** Incluye un archivo HTML dentro de otro: <?!= include('Styles') ?> */
function include(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}

/**
 * Único punto de entrada desde el navegador:
 *   google.script.run.api('accion', {...})
 * Devuelve siempre { ok: true, data } o { ok: false, error }.
 */
function api(accion, payload) {
  try {
    Auth._reset(); Db._reset(); _ultimosSnapshots = null;
    const fn = ACCIONES[accion] || ACCIONES_TRAD[accion] || ACCIONES_AJUSTES[accion] || ACCIONES_CONTROL[accion] || ACCIONES_SCRUM[accion] || ACCIONES_INTEGRACIONES[accion] || ACCIONES_ADJUNTOS[accion];
    if (!fn) throw new Error('Acción no permitida: ' + accion);
    const data = fn(payload || {});
    return JSON.parse(JSON.stringify({ ok: true, data: data === undefined ? null : data }));
  } catch (e) {
    console.error(accion, e && e.stack ? e.stack : e);
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
}
