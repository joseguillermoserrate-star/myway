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
  ACUERDOS: { nombre: 'Acuerdos por vencer', detalle: 'Los acuerdos que te tocan, cuando vencen hoy o mañana.' }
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
