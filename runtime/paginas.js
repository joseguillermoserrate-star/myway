'use strict';
/** Páginas de acceso (ingresar, activar cuenta, cambiar contraseña). */

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function marco(titulo, cuerpo) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)} · MyWay</title>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f1f5f9;color:#1e293b;
  min-height:100vh;display:grid;place-items:center;padding:20px}
  .caja{width:100%;max-width:400px;background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(15,23,42,.08);padding:32px}
  .marca{font-weight:800;font-size:26px;color:#1e3a5f;letter-spacing:-.5px} .sub{color:#64748b;font-size:14px;margin:2px 0 24px}
  label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px;color:#334155}
  input{width:100%;padding:11px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px;font-family:inherit}
  input:focus{outline:2px solid #3b82f6;border-color:transparent}
  button,.btn{display:block;width:100%;margin-top:20px;padding:12px;border:0;border-radius:8px;background:#1e3a5f;color:#fff;font-size:15px;font-weight:600;cursor:pointer;text-align:center;text-decoration:none;font-family:inherit}
  .google{background:#fff;color:#1e293b;border:1px solid #cbd5e1;margin-top:12px}
  .sep{display:flex;align-items:center;gap:10px;color:#94a3b8;font-size:12px;margin:18px 0 0}.sep:before,.sep:after{content:"";flex:1;height:1px;background:#e2e8f0}
  .error{background:#fee2e2;color:#991b1b;padding:10px 12px;border-radius:8px;font-size:14px;margin-bottom:6px}
  .ok{background:#dcfce7;color:#166534;padding:10px 12px;border-radius:8px;font-size:14px;margin-bottom:6px}
  .nota{color:#64748b;font-size:13px;margin-top:16px;line-height:1.5} a{color:#2563eb}
</style></head><body><main class="caja"><div class="marca">MyWay</div><div class="sub">Seguimiento de proyectos</div>${cuerpo}</main></body></html>`;
}

function ingresar({ error, email, google, aviso }) {
  return marco('Ingresar', `
    ${error ? `<div class="error">${esc(error)}</div>` : ''}${aviso ? `<div class="ok">${esc(aviso)}</div>` : ''}
    <form method="post" action="/ingresar" autocomplete="on">
      <label for="email">Correo</label><input id="email" name="email" type="email" required autofocus value="${esc(email)}" autocomplete="username">
      <label for="clave">Contraseña</label><input id="clave" name="clave" type="password" required autocomplete="current-password">
      <button type="submit">Ingresar</button>
    </form>
    ${google ? `<div class="sep">o</div><a class="btn google" href="/auth/google">Entrar con Google</a>` : ''}
    <p class="nota">¿Primera vez o no recuerdas tu contraseña? Pide al administrador un <b>enlace de acceso</b>.</p>`);
}

function activar({ token, email, error }) {
  return marco('Crear contraseña', `
    ${error ? `<div class="error">${esc(error)}</div>` : ''}
    <p class="nota" style="margin-top:0">Crea tu contraseña para <b>${esc(email)}</b>. Mínimo 10 caracteres.</p>
    <form method="post" action="/activar">
      <input type="hidden" name="t" value="${esc(token)}">
      <label for="c1">Nueva contraseña</label><input id="c1" name="clave" type="password" minlength="10" required autofocus autocomplete="new-password">
      <label for="c2">Repítela</label><input id="c2" name="clave2" type="password" minlength="10" required autocomplete="new-password">
      <button type="submit">Guardar y entrar</button>
    </form>`);
}

function cuenta({ email, error, ok, primera, enlaceAvisos }) {
  return marco('Mi cuenta', `
    ${error ? `<div class="error">${esc(error)}</div>` : ''}${ok ? `<div class="ok">${esc(ok)}</div>` : ''}
    <p class="nota" style="margin-top:0">${primera ? 'Por seguridad, cambia la contraseña inicial antes de continuar.' : 'Cambiar la contraseña de'} <b>${esc(email)}</b></p>
    <form method="post" action="/cuenta">
      <label for="a">Contraseña actual</label><input id="a" name="actual" type="password" required autocomplete="current-password">
      <label for="c1">Nueva contraseña</label><input id="c1" name="clave" type="password" minlength="10" required autocomplete="new-password">
      <label for="c2">Repítela</label><input id="c2" name="clave2" type="password" minlength="10" required autocomplete="new-password">
      <button type="submit">Cambiar contraseña</button>
    </form>
    ${primera || !enlaceAvisos ? '' : `<p class="nota"><a href="${esc(enlaceAvisos)}">Mis avisos por correo</a> (recordatorios del daily y acuerdos)</p>`}
    ${primera ? '' : '<p class="nota"><a href="/">← Volver a MyWay</a></p>'}`);
}

function mensaje(titulo, texto) {
  return marco(titulo, `<p class="nota" style="margin-top:0">${texto}</p><a class="btn" href="/ingresar">Ir a ingresar</a>`);
}

/** Avisos por correo: cada persona activa o desactiva lo que recibe, sin iniciar sesión. */
function avisos({ token, datos, tipo, aviso }) {
  const filas = datos.items.map(i => `
    <div style="border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;margin-top:12px;${i.tipo === tipo ? 'outline:2px solid #3b82f6;' : ''}">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><b style="font-size:14px">${esc(i.nombre)}</b>
        <span style="font-size:12px;font-weight:700;color:${i.activo ? '#166534' : '#991b1b'}">${i.activo ? 'Activo' : 'Desactivado'}</span></div>
      <div class="nota" style="margin:4px 0 0">${esc(i.detalle)}</div>
      <form method="post" action="/avisos"><input type="hidden" name="t" value="${esc(token)}"><input type="hidden" name="tipo" value="${esc(i.tipo)}">
        <input type="hidden" name="activo" value="${i.activo ? '0' : '1'}">
        <button type="submit" style="margin-top:10px;padding:8px;${i.activo ? 'background:#fff;color:#991b1b;border:1px solid #fca5a5' : ''}">${i.activo ? 'Dejar de recibirlo' : 'Volver a recibirlo'}</button></form>
    </div>`).join('');
  const todosOff = datos.items.every(i => !i.activo);
  return marco('Mis avisos por correo', `
    <p class="nota" style="margin-top:0">Avisos que <b>${esc(datos.nombre || datos.email)}</b> recibe en <b>${esc(datos.email)}</b>.</p>
    ${aviso ? `<div class="ok">${esc(aviso)}</div>` : ''}${filas}
    <form method="post" action="/avisos"><input type="hidden" name="t" value="${esc(token)}"><input type="hidden" name="tipo" value="TODOS"><input type="hidden" name="activo" value="${todosOff ? '1' : '0'}">
      <button type="submit" style="background:#fff;color:#1e3a5f;border:1px solid #cbd5e1">${todosOff ? 'Activar todos' : 'Desactivar todos'}</button></form>
    <p class="nota">Puedes cambiar esto cuando quieras con el enlace al pie de cualquier aviso. Los correos de acceso a tu cuenta no se pueden desactivar.</p>`);
}

module.exports = { ingresar, activar, cuenta, mensaje, avisos, esc };
