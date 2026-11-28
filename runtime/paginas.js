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

function cuenta({ email, error, ok, primera }) {
  return marco('Mi cuenta', `
    ${error ? `<div class="error">${esc(error)}</div>` : ''}${ok ? `<div class="ok">${esc(ok)}</div>` : ''}
    <p class="nota" style="margin-top:0">${primera ? 'Por seguridad, cambia la contraseña inicial antes de continuar.' : 'Cambiar la contraseña de'} <b>${esc(email)}</b></p>
    <form method="post" action="/cuenta">
      <label for="a">Contraseña actual</label><input id="a" name="actual" type="password" required autocomplete="current-password">
      <label for="c1">Nueva contraseña</label><input id="c1" name="clave" type="password" minlength="10" required autocomplete="new-password">
      <label for="c2">Repítela</label><input id="c2" name="clave2" type="password" minlength="10" required autocomplete="new-password">
      <button type="submit">Cambiar contraseña</button>
    </form>
    ${primera ? '' : '<p class="nota"><a href="/">← Volver a MyWay</a></p>'}`);
}

function mensaje(titulo, texto) {
  return marco(titulo, `<p class="nota" style="margin-top:0">${texto}</p><a class="btn" href="/ingresar">Ir a ingresar</a>`);
}

module.exports = { ingresar, activar, cuenta, mensaje, esc };
