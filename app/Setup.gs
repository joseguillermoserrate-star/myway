/**
 * =====================================================================
 *  Instalación — ejecutar setup() UNA vez desde el editor de Apps Script
 * =====================================================================
 *  - Crea (o completa) todas las hojas con sus encabezados y formatos.
 *  - Registra al dueño del script como Administrador.
 *  - Carga el catálogo de motivos y los feriados de Bolivia (año actual
 *    y siguiente).
 *  - Agrega el menú "MyWay" en la hoja.
 *  Es seguro ejecutarlo más de una vez: no borra datos.
 * =====================================================================
 */

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Ejecuta setup() desde el editor del Apps Script vinculado a la hoja.');
  PropertiesService.getScriptProperties().setProperty(APP.PROP_SPREADSHEET_ID, ss.getId());
  ss.setSpreadsheetTimeZone(APP.TZ);

  Object.keys(SCHEMA).forEach(function (name) { asegurarHoja_(ss, name, SCHEMA[name]); });

  // Hoja por defecto "Hoja 1"/"Sheet1" vacía -> se elimina
  ['Hoja 1', 'Sheet1', 'Hoja1'].forEach(function (n) {
    const sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });

  Db.tx(function (tx) {
    // 1) Administrador inicial
    const owner = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
    if (owner && !Db.get('Usuarios', owner)) {
      tx.insert('Usuarios', { email: owner, nombre: owner.split('@')[0], rolGlobal: 'Admin', area: 'Inteligencia de Negocios', activo: true });
    }
    // 1b) Roles y permisos
    if (!Db.all('Roles').length) {
      tx.insertMany('Roles', ROLES_INICIALES.map(function (r, i) {
        return { nombre: r[0], tipoProyecto: r[1], permisos: r[2], descripcion: r[3], esSistema: true, orden: i + 1, activo: true };
      }));
    }
    // 2) Áreas
    if (!Db.all('Areas').length) {
      tx.insertMany('Areas', AREAS_INICIALES.map(function (a, i) { return { nombre: a, orden: i + 1, activo: true }; }));
    }
    // 2b) Motivos de desfase
    if (!Db.all('Motivos').length) {
      tx.insertMany('Motivos', MOTIVOS_INICIALES.map(function (m) {
        return { codigo: m[0], motivo: m[1], categoria: m[2], activo: true };
      }));
    }
    // 3) Feriados nacionales (año actual y siguiente)
    const existentes = {};
    Db.all('Feriados').forEach(function (f) { existentes[f.fecha] = true; });
    const y = Number(Utilities.formatDate(new Date(), APP.TZ, 'yyyy'));
    const nuevos = [];
    [y, y + 1].forEach(function (anio) {
      Calc.feriadosBolivia(anio).forEach(function (f) {
        if (!existentes[f[0]]) nuevos.push({ fecha: f[0], descripcion: f[1], alcance: 'NACIONAL', proyectoId: '', activo: true });
      });
    });
    tx.insertMany('Feriados', nuevos);
  });

  instalarTriggers_();
  ordenarHojas_(ss);
  SpreadsheetApp.getActive().toast('Instalación completa. Ahora publica la web app (Implementar → Nueva implementación).', APP.NOMBRE, 8);
  return 'OK';
}

function asegurarHoja_(ss, name, d) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  const headers = d.cols.map(function (c) { return c[0]; });
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const actuales = sh.getLastRow() > 0 ? sh.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  // Valida que las columnas existentes no estén desordenadas
  for (let i = 0; i < actuales.length && i < headers.length; i++) {
    if (actuales[i] && actuales[i] !== headers[i]) {
      throw new Error('La hoja "' + name + '" tiene la columna "' + actuales[i] + '" donde se esperaba "' + headers[i] + '". No reordenes columnas manualmente.');
    }
  }
  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#1f3a5f').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  // Formatos por tipo (filas 2..1000 para no inflar la hoja)
  const rows = Math.max(sh.getMaxRows() - 1, 1);
  d.cols.forEach(function (c, i) {
    const r = sh.getRange(2, i + 1, rows, 1);
    if (c[1] === 'date') r.setNumberFormat('yyyy-mm-dd');
    else if (c[1] === 'datetime') r.setNumberFormat('yyyy-mm-dd hh:mm:ss');
    else if (c[1] === 'string') r.setNumberFormat('@');
  });
  // Protección: solo el dueño edita (los usuarios trabajan por la web app)
  const prot = sh.protect().setDescription('Editado solo por la web app');
  prot.setWarningOnly(false);
  const me = Session.getEffectiveUser();
  prot.addEditor(me);
  prot.removeEditors(prot.getEditors().filter(function (u) { return u.getEmail() !== me.getEmail(); }));
  if (prot.canDomainEdit()) prot.setDomainEdit(false);
}

function ordenarHojas_(ss) {
  Object.keys(SCHEMA).forEach(function (name, i) {
    const sh = ss.getSheetByName(name);
    if (sh) { ss.setActiveSheet(sh); ss.moveActiveSheet(i + 1); }
  });
  ss.setActiveSheet(ss.getSheetByName('Proyectos'));
}

/** Tarea diaria: foto del avance de cada proyecto (alimenta el resumen por área). */
function instalarTriggers_() {
  const existe = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'snapshotDiario'; });
  if (!existe) ScriptApp.newTrigger('snapshotDiario').timeBased().everyDays(1).atHour(6).inTimezone(APP.TZ).create();
  // Recordatorios del daily: se reinstalan con la hora vigente en Ajustes
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['recordatorioDaily', 'avisoDailySM'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('recordatorioDaily').timeBased().everyDays(1).atHour(Number(ajuste_('daily.horaRecordatorio')) || 11).inTimezone(APP.TZ).create();
  ScriptApp.newTrigger('avisoDailySM').timeBased().everyDays(1).atHour(Number(ajuste_('daily.horaAvisoSM')) || 15).inTimezone(APP.TZ).create();
}

/** Menú en la hoja (para el administrador). */
function onOpen() {
  SpreadsheetApp.getUi().createMenu(APP.NOMBRE)
    .addItem('Instalar / actualizar estructura', 'setup')
    .addItem('Abrir la web app', 'abrirWebApp_')
    .addItem('Limpiar caché', 'limpiarCache_')
    .addToUi();
}

function abrirWebApp_() {
  const url = ScriptApp.getService().getUrl();
  const html = url
    ? '<p>Abre la aplicación aquí:</p><p><a href="' + url + '" target="_blank">' + url + '</a></p>'
    : '<p>Aún no publicaste la web app. Ve a <b>Implementar → Nueva implementación → Aplicación web</b>.</p>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(420).setHeight(140), APP.NOMBRE);
}

function limpiarCache_() {
  Object.keys(SCHEMA).forEach(function (t) { if (SCHEMA[t].cache) Db.invalidate(t); });
  SpreadsheetApp.getActive().toast('Caché limpiada', APP.NOMBRE, 3);
}
