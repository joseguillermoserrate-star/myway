/**
 * =====================================================================
 *  Respaldos: enlaces (Drive, SharePoint, etc.) y archivos
 * =====================================================================
 *  Se adjuntan a una actividad (Tradicional) o a una historia (Scrum).
 *  Los enlaces viven en la base; los archivos los guarda el servidor en
 *  /data/adjuntos (ver server.js) y aquí solo queda su registro.
 * =====================================================================
 */

const ACCIONES_ADJUNTOS = {
  listAdjuntos: apiListAdjuntos_,
  agregarEnlace: apiAgregarEnlace_,
  prepararArchivo: apiPrepararArchivo_,
  registrarArchivo: apiRegistrarArchivo_,
  eliminarAdjunto: apiEliminarAdjunto_,
  verAdjunto: apiVerAdjunto_,
  limpiarAdjuntosProyecto: apiLimpiarAdjuntosProyecto_
};

const EXT_ADJUNTO = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx', 'odt', 'ods', 'csv', 'txt', 'md', 'json',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'zip', 'rar', '7z', 'msg', 'eml'];

function extAdjunto_(nombre) {
  const m = String(nombre || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/);
  return m ? m[1] : '';
}

/** El elemento al que se adjunta debe existir y ser del proyecto. */
function itemAdjunto_(pid, tipo, id) {
  const t = String(tipo || '').toUpperCase();
  const item = t === 'ACTIVIDAD' ? Db.get('Actividades', id) : t === 'HISTORIA' ? Db.get('Historias', id) : null;
  if (!['ACTIVIDAD', 'HISTORIA'].includes(t)) throw new Error('Los respaldos se adjuntan a una actividad o a una historia.');
  if (!item || item.proyectoId !== pid) throw new Error('No encontré ese elemento en el proyecto.');
  return { tipo: t, item: item };
}

function puedeBorrarAdjunto_(r) {
  return String(r.email).toLowerCase() === Auth.email() || Auth.can(r.proyectoId, 'PLAN_EDITAR') || Auth.isAdmin();
}

/** Quien trabaja el proyecto puede adjuntar; en proyectos cerrados también (para guardar el cierre), siendo miembro o administrador. */
function puedeAdjuntar_(pid) {
  if (Auth.cerrado(pid)) return Auth.isAdmin() || !!Auth.projectRole(pid);
  return Auth.canWork(pid);
}

function requireAdjuntar_(pid) {
  Auth.requireUser();
  if (!puedeAdjuntar_(pid)) throw new Error('Solo quienes trabajan en el proyecto agregan respaldos.');
}

function apiListAdjuntos_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.requireView(pid);
  const it = itemAdjunto_(pid, q.itemTipo, requerido_(q.itemId, 'elemento'));
  return {
    puedeAgregar: puedeAdjuntar_(pid),
    items: Db.where('Adjuntos', { proyectoId: pid, itemTipo: it.tipo, itemId: it.item.id })
      .sort(function (a, b) { return a.creado < b.creado ? 1 : -1; })
      .map(function (r) {
        return { id: r.id, tipo: r.tipo, nombre: r.nombre, url: r.tipo === 'ENLACE' ? r.url : '/adjuntos/' + r.id, mime: r.mime, tamano: r.tamano,
          nota: r.nota, usuario: nombreUsuario_(r.email), creado: r.creado, puedeBorrar: puedeBorrarAdjunto_(r) };
      })
  };
}

function apiAgregarEnlace_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  requireAdjuntar_(pid);
  const it = itemAdjunto_(pid, q.itemTipo, requerido_(q.itemId, 'elemento'));
  const url = txt_(requerido_(q.url, 'Enlace'), 1000);
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('El enlace debe empezar con http:// o https:// (por ejemplo, el enlace de Drive o SharePoint).');
  let host = '';
  try { host = url.replace(/^https?:\/\//i, '').split(/[\/?#]/)[0]; } catch (e) { host = 'enlace'; }
  return Db.tx(function (tx) {
    return tx.insert('Adjuntos', { proyectoId: pid, itemTipo: it.tipo, itemId: it.item.id, tipo: 'ENLACE', nombre: txt_(q.nombre, 150) || host,
      url: url, archivo: '', mime: '', tamano: 0, nota: txt_(q.nota, 300), email: Auth.email() });
  });
}

/** Valida permisos, elemento y tipo de archivo antes de que el servidor guarde los bytes. */
function apiPrepararArchivo_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  requireAdjuntar_(pid);
  itemAdjunto_(pid, q.itemTipo, requerido_(q.itemId, 'elemento'));
  const nombre = txt_(requerido_(q.nombre, 'Nombre del archivo'), 150);
  if (EXT_ADJUNTO.indexOf(extAdjunto_(nombre)) < 0) throw new Error('Ese tipo de archivo no se admite. Usa: ' + EXT_ADJUNTO.join(', ') + '. Para otros, sube el archivo a Drive y agrega el enlace.');
  return { ok: true };
}

function apiRegistrarArchivo_(q) {
  apiPrepararArchivo_(q);
  const it = itemAdjunto_(q.proyectoId, q.itemTipo, q.itemId);
  return Db.tx(function (tx) {
    return tx.insert('Adjuntos', { proyectoId: q.proyectoId, itemTipo: it.tipo, itemId: it.item.id, tipo: 'ARCHIVO', nombre: txt_(q.nombre, 150), url: '',
      archivo: txt_(q.archivo, 100), mime: txt_(q.mime, 100), tamano: Number(q.tamano) || 0, nota: txt_(q.nota, 300), email: Auth.email() });
  });
}

function adjuntoDe_(id) {
  const r = Db.get('Adjuntos', requerido_(id, 'respaldo'));
  if (!r) throw new Error('Respaldo no encontrado.');
  return r;
}

function apiEliminarAdjunto_(q) {
  const r = adjuntoDe_(q.id);
  requireAdjuntar_(r.proyectoId);
  if (!puedeBorrarAdjunto_(r)) throw new Error('Solo quien lo subió o quien gestiona el plan puede quitar este respaldo.');
  Db.tx(function (tx) { tx.remove('Adjuntos', r.id); });
  return { archivo: r.archivo || '' };
}

function apiVerAdjunto_(q) {
  const r = adjuntoDe_(q.id);
  Auth.requireView(r.proyectoId);
  return { tipo: r.tipo, nombre: r.nombre, archivo: r.archivo, mime: r.mime, url: r.url };
}

/** Archivos guardados que ya no tienen registro (proyecto o respaldo eliminado). */
function archivosAdjuntosVigentes() {
  Db._reset();
  return Db.all('Adjuntos').filter(function (r) { return r.archivo; }).map(function (r) { return r.archivo; });
}

/** Resumen de respaldos de un proyecto (para la pestaña Cierre). */
function resumenAdjuntos_(pid) {
  const l = Db.where('Adjuntos', { proyectoId: pid });
  const arch = l.filter(function (r) { return r.tipo === 'ARCHIVO'; });
  return { total: l.length, enlaces: l.length - arch.length, archivos: arch.length, bytes: arch.reduce(function (s, r) { return s + (Number(r.tamano) || 0); }, 0) };
}

/** Solo administradores y solo en proyectos cerrados: borra todos los respaldos. Devuelve los archivos para que el servidor los elimine. */
function apiLimpiarAdjuntosProyecto_(q) {
  if (!Auth.isAdmin()) throw new Error('Solo un administrador limpia los respaldos de un proyecto.');
  const pid = requerido_(q.proyectoId, 'proyecto');
  const p = Db.get('Proyectos', pid);
  if (!p) throw new Error('El proyecto no existe.');
  if (p.estado !== 'Cerrado') throw new Error('Solo se limpian los respaldos de proyectos cerrados.');
  const l = Db.where('Adjuntos', { proyectoId: pid });
  if (q.soloArchivos === true || q.soloArchivos === 'true') {
    const arch = l.filter(function (r) { return r.tipo === 'ARCHIVO'; });
    Db.tx(function (tx) { arch.forEach(function (r) { tx.remove('Adjuntos', r.id); }); });
    return { quitados: arch.length, archivos: arch.map(function (r) { return r.archivo; }) };
  }
  Db.tx(function (tx) { l.forEach(function (r) { tx.remove('Adjuntos', r.id); }); });
  return { quitados: l.length, archivos: l.filter(function (r) { return r.archivo; }).map(function (r) { return r.archivo; }) };
}
