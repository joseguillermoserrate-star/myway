/**
 * =====================================================================
 *  Avisos por correo que cada persona puede activar o desactivar
 * =====================================================================
 *  Cada correo opcional lleva al pie un enlace personal para dejar de
 *  recibir ese aviso (o administrar todos) sin iniciar sesión. El
 *  enlace usa una llave privada por persona. Sin registro = todo activo.
 * =====================================================================
 */

const TIPOS_AVISO = {
  DAILY_RECORDATORIO: { nombre: 'Recordatorio de daily pendiente', detalle: 'Si aún no registraste tu daily, te lo recordamos a media jornada.' },
  DAILY_AVISO_SM: { nombre: 'Aviso de quién no registró el daily', detalle: 'Para Scrum Master y líderes: quiénes del equipo no registraron su daily.' },
  ACUERDOS: { nombre: 'Acuerdos por vencer', detalle: 'Los acuerdos que te tocan, cuando vencen hoy o mañana.' },
  RESUMEN_DIARIO: { nombre: 'Resumen diario de mis pendientes', detalle: 'Un solo correo por la mañana con lo que te toca, con enlaces directos. Si no tienes nada, no llega.' }
};

function filaAvisos_(email, crear) {
  const e = String(email || '').toLowerCase();
  let f = Db.where('AvisosCorreo', { email: e })[0];
  if (!f && crear) {
    const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').substring(0, 48);
    Db.tx(function (tx) { tx.insert('AvisosCorreo', { email: e, token: token, silenciados: '', actualizado: new Date() }); });
    f = Db.where('AvisosCorreo', { email: e })[0];
  }
  return f || null;
}

function silenciadosDe_(f) {
  return String((f && f.silenciados) || '').split(',').filter(function (x) { return x; });
}

/** ¿Esta persona quiere recibir este aviso? (sin registro: sí) */
function avisoActivo_(email, tipo) {
  return silenciadosDe_(filaAvisos_(email, false)).indexOf(tipo) < 0;
}

/** Enlace personal para administrar los avisos (con el tipo resaltado, si se indica). */
function enlaceAvisos_(email, tipo) {
  const base = urlApp_();
  if (!base) return '';
  const f = filaAvisos_(email, true);
  return base + '/avisos?t=' + f.token + (tipo ? '&tipo=' + tipo : '');
}

/** Pie de cada correo opcional. */
function pieAvisos_(email, tipo) {
  const base = urlApp_();
  if (!base || !TIPOS_AVISO[tipo]) return '';
  const f = filaAvisos_(email, true);
  const enlace = base + '/avisos?t=' + f.token + '&tipo=' + tipo;
  return '<hr style="border:0;border-top:1px solid #e2e8f0;margin:20px 0 10px">' +
    '<p style="color:#64748b;font-size:12px">Recibes este correo: <i>' + TIPOS_AVISO[tipo].nombre + '</i>. ' +
    '<a href="' + enlace + '">Dejar de recibir este aviso</a> · <a href="' + base + '/avisos?t=' + f.token + '">Administrar mis avisos</a></p>';
}

/** Para la página pública: { email, items } o null si la llave no existe. */
function avisosPorToken(token) {
  const t = String(token || '');
  if (!/^[0-9a-f]{48}$/.test(t)) return null;
  Db._reset();
  const f = Db.where('AvisosCorreo', { token: t })[0];
  if (!f) return null;
  const sil = silenciadosDe_(f);
  return { email: f.email, nombre: nombreUsuario_(f.email),
    items: Object.keys(TIPOS_AVISO).map(function (k) { return { tipo: k, nombre: TIPOS_AVISO[k].nombre, detalle: TIPOS_AVISO[k].detalle, activo: sil.indexOf(k) < 0 }; }) };
}

/** Activa o desactiva un aviso (tipo 'TODOS' para todos). Devuelve la lista actualizada o null. */
function avisosCambiar(token, tipo, activo) {
  const t = String(token || '');
  if (!/^[0-9a-f]{48}$/.test(t)) return null;
  Db._reset();
  const f = Db.where('AvisosCorreo', { token: t })[0];
  if (!f) return null;
  const tipos = tipo === 'TODOS' ? Object.keys(TIPOS_AVISO) : (TIPOS_AVISO[tipo] ? [tipo] : []);
  if (!tipos.length) return avisosPorToken(t);
  let sil = silenciadosDe_(f).filter(function (x) { return tipos.indexOf(x) < 0; });
  if (!activo) sil = sil.concat(tipos);
  Db.tx(function (tx) { tx.update('AvisosCorreo', f.email, { silenciados: sil.join(','), actualizado: new Date() }); });
  return avisosPorToken(t);
}


// ============================================================ resumen diario
/**
 * Con el resumen diario activo, el correo es solo para el resumen (una vez al día por persona).
 * Los demás avisos (daily, acuerdos, quién falta en el daily) van solo al grupo de Telegram o Google Chat del proyecto.
 */
function soloResumenPorCorreo_() {
  return ajuste_('avisos.resumenDiario') !== false;
}

/** Personas que reciben el resumen hoy: activas y no ausentes. */
function usuariosResumen_() {
  Db._reset();
  if (ajuste_('avisos.resumenDiario') === false) return [];
  const hoy = hoy_();
  return Db.all('Usuarios').filter(function (u) { return u.activo && !Auth.ausente(String(u.email).toLowerCase(), hoy); })
    .map(function (u) { return String(u.email).toLowerCase(); });
}

/** Arma y envía el resumen de la persona actual. Devuelve cuántos pendientes incluyó (0 = no envió nada). */
function resumenDiarioDe_() {
  Db._reset();
  const yo = Auth.email();
  if (!yo || !avisoActivo_(yo, 'RESUMEN_DIARIO')) return 0;
  const p = apiMisPendientes_();
  const sc = p.scrum || { daily: [], acuerdos: [], borradores: [], historias: [] };
  const base = urlApp_();
  const ir = function (pid, tab) { return base ? base + '/?p=' + encodeURIComponent(pid) + '&tab=' + encodeURIComponent(tab) : ''; };
  const e = function (v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  const fila = function (titulo, detalle, url, boton) {
    return '<tr><td style="padding:10px 0;border-bottom:1px solid #e2e8f0"><b>' + e(titulo) + '</b><div style="color:#64748b;font-size:13px">' + detalle + '</div></td>' +
      '<td style="padding:10px 0 10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap">' +
      (url ? '<a href="' + e(url) + '" style="background:#1f3a5f;color:#fff;text-decoration:none;padding:7px 12px;border-radius:8px;font-size:13px">' + e(boton) + '</a>' : '') + '</td></tr>';
  };
  const filas = [];
  (sc.daily || []).forEach(function (x) {
    filas.push(fila('Registrar tu daily', e(x.proyecto) + ' · ' + e(x.sprint) + ' · toma un minuto', ir(x.proyectoId, 'daily'), 'Registrar'));
  });
  p.actividades.forEach(function (a) {
    const estado = a.vencida ? '<span style="color:#dc2626">venció el ' + fechaTxt_(a.fin) + '</span>'
      : a.porVencer ? '<span style="color:#d97706">vence el ' + fechaTxt_(a.fin) + '</span>'
      : a.atrasada ? '<span style="color:#d97706">va en ' + a.avance + '%, debería ir en ' + Math.round(a.esperado * 100) + '%</span>'
      : 'sin reportar avance hace ' + a.diasSinReporte + ' días';
    filas.push(fila(a.nombre, e(a.proyecto) + ' · ' + estado, ir(a.proyectoId, 'avance'), 'Reportar avance'));
  });
  sc.historias.forEach(function (h) {
    filas.push(fila(h.titulo, e(h.proyecto) + ' · ' + e(h.estado) + ' · ' + (h.vencida ? '<span style="color:#dc2626">comprometida al ' + fechaTxt_(h.fechaFinPlan) + '</span>' : 'vence hoy'), ir(h.proyectoId, 'tablero'), 'Ver tablero'));
  });
  sc.acuerdos.forEach(function (a) {
    filas.push(fila('Acuerdo: ' + a.descripcion, e(a.proyecto) + (a.fechaLimite ? ' · ' + (a.vencido ? '<span style="color:#dc2626">venció el ' + fechaTxt_(a.fechaLimite) + '</span>' : 'hasta ' + fechaTxt_(a.fechaLimite)) : ''), ir(a.proyectoId, 'eventos'), 'Ver'));
  });
  p.aprobaciones.forEach(function (a) {
    filas.push(fila('Aprobar cambio de línea base', e(a.proyecto) + ' · solicitó ' + e(a.solicitante), ir(a.proyectoId, 'lineaBase'), 'Revisar'));
  });
  sc.borradores.forEach(function (b) {
    filas.push(fila(b.cantidad + ' historia(s) por aprobar', e(b.proyecto), ir(b.proyectoId, 'backlog'), 'Revisar'));
  });
  p.incidencias.forEach(function (i) {
    filas.push(fila('Incidencia: ' + i.titulo, e(i.proyecto) + ' · prioridad ' + e(String(i.prioridad).toLowerCase()) + (i.vencida ? ' · <span style="color:#dc2626">vencida</span>' : ''), ir(i.proyectoId, 'control'), 'Ver'));
  });
  p.riesgos.forEach(function (r) {
    filas.push(fila('Revisar riesgo: ' + r.titulo, e(r.proyecto) + ' · revisión ' + fechaTxt_(r.fechaRevision), ir(r.proyectoId, 'control'), 'Ver'));
  });
  if (!filas.length) return 0;
  const n = filas.length;
  const html = '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:620px;color:#1e293b">' +
    '<p>Hola ' + e(nombreUsuario_(yo)) + ', esto es lo que te toca hoy en MyWay:</p>' +
    '<table style="width:100%;border-collapse:collapse">' + filas.join('') + '</table>' +
    (p.total > p.actividades.length ? '<p style="color:#64748b;font-size:13px">y ' + (p.total - p.actividades.length) + ' actividad(es) más.</p>' : '') +
    (base ? '<p style="margin-top:18px"><a href="' + e(base) + '/">Abrir Mi día</a></p>' : '') + '</div>';
  enviarCorreo_('RESUMEN_DIARIO', [yo], 'Tu día en MyWay: ' + n + ' pendiente' + (n === 1 ? '' : 's'), html);
  return n;
}
