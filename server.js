'use strict';
/**
 * MyWay — servidor (Coolify / Docker)
 * ------------------------------------------------------------------
 * Ejecuta la app de seguimiento de proyectos (los mismos archivos .gs
 * y .html de la versión Apps Script) con:
 *   - base de datos SQLite en DATA_DIR (volumen persistente)
 *   - ingreso con correo y contraseña (y "Entrar con Google" opcional)
 *   - conector de Claude integrado en /mcp/<llave>
 *   - tareas diarias (avance, recordatorios del daily) y respaldo diario
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Almacen } = require('./runtime/almacen');
const { crearEntorno } = require('./runtime/gas');
const { crearServidorMcp } = require('./runtime/mcp');
const paginas = require('./runtime/paginas');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');

const VERSION = require('./package.json').version;
const CFG = {
  puerto: Number(process.env.PORT) || 3000,
  datos: process.env.DATA_DIR || path.join(__dirname, 'datos'),
  url: String(process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
  admin: String(process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  claveInicial: process.env.ADMIN_PASSWORD_INICIAL || '',
  adminReset: process.env.ADMIN_RESET || '',
  diasSesion: Number(process.env.SESSION_DAYS) || 7,
  googleId: process.env.GOOGLE_CLIENT_ID || '',
  googleSecreto: process.env.GOOGLE_CLIENT_SECRET || '',
  smtp: process.env.SMTP_HOST ? {
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT) || 587, user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '', from: process.env.SMTP_FROM || process.env.SMTP_USER || ''
  } : null,
  tz: 'America/La_Paz',
  diasRespaldo: Number(process.env.BACKUP_DAYS) || 14,
  maxAdjuntoMB: Number(process.env.MAX_ADJUNTO_MB) || 25,
  maxTotalAdjuntosMB: Number(process.env.MAX_ADJUNTOS_TOTAL_MB) || 5120
};
const DIR_APP = path.join(__dirname, 'app');
/** Solo vuelve a direcciones internas de la app del tipo /?p=PRY-0001&tab=avance (evita redirecciones abiertas). */
const destinoSeguro = s => (typeof s === 'string' && /^\/\?[A-Za-z0-9=&._%-]{1,200}$/.test(s)) ? s : '';
const respaldoExterno = require('./runtime/respaldoExterno');

/**
 * Papelera de adjuntos: en lugar de borrar un archivo, se mueve a /data/respaldos/papelera
 * con la fecha delante. Se conserva tantos días como los respaldos (BACKUP_DAYS) y luego se borra.
 * Así un archivo borrado por error se puede recuperar.
 */
function aPapelera(datos, ruta) {
  const dir = path.join(datos, 'respaldos', 'papelera');
  fs.mkdirSync(dir, { recursive: true });
  const fecha = new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
  const destino = path.join(dir, fecha + '__' + path.basename(ruta));
  try { fs.renameSync(ruta, destino); } catch (e) {
    if (e.code === 'ENOENT') return false;
    fs.copyFileSync(ruta, destino); fs.unlinkSync(ruta);
  }
  return true;
}
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const seguro = CFG.url.startsWith('https://');

// ------------------------------------------------------------ correo (opcional)
let enviarCorreo = null;
if (CFG.smtp) {
  const nodemailer = require('nodemailer');
  const t = nodemailer.createTransport({ host: CFG.smtp.host, port: CFG.smtp.port, secure: CFG.smtp.port === 465,
    auth: CFG.smtp.user ? { user: CFG.smtp.user, pass: CFG.smtp.pass } : undefined });
  enviarCorreo = o => t.sendMail({ from: `MyWay <${CFG.smtp.from}>`, to: o.to, subject: o.subject, html: o.htmlBody, text: o.body, headers: o.headers })
    .catch(e => console.error('Correo no enviado a', o.to, '-', e.message));
}

// ------------------------------------------------------------ arranque de la app
function iniciar(opciones) {
  const op = Object.assign({}, CFG, opciones || {});
  const almacen = new Almacen(path.join(op.datos, 'myway.db'));
  const entorno = crearEntorno({ dirApp: DIR_APP, almacen, adminEmail: op.admin, urlPublica: op.url, correo: op.correo || enviarCorreo, ahora: op.ahora });

  if (!entorno.inicializado() && !op.admin) throw new Error('Falta ADMIN_EMAIL: el correo del primer administrador.');
  // setup() es idempotente: crea tablas nuevas, catálogos iniciales y el primer administrador
  entorno.ejecutar(op.admin, a => a.setup());
  // Dirección del conector de Claude = esta misma app
  entorno.ejecutar(op.admin, a => {
    a.Auth._reset(); a.Db._reset();
    if (op.url && a.ajuste_('conector.url') !== op.url) a.api('saveAjustes', { valores: { 'conector.url': op.url } });
  });
  // Bot de Telegram (avisos de proyectos): solo vive en la variable de entorno, se copia al arrancar
  if (process.env.TELEGRAM_BOT_TOKEN) almacen.setProp('TELEGRAM_BOT_TOKEN', String(process.env.TELEGRAM_BOT_TOKEN).trim()); else almacen.delProp('TELEGRAM_BOT_TOKEN');
  if (process.env.TELEGRAM_API) almacen.setProp('TELEGRAM_API', process.env.TELEGRAM_API); else almacen.delProp('TELEGRAM_API');
  if (!almacen.getProp('CONECTOR_SECRETO')) almacen.setProp('CONECTOR_SECRETO', 'srv_' + crypto.randomBytes(24).toString('hex'));

  // Contraseña inicial del administrador (se pide cambiarla en el primer ingreso)
  const db = almacen.db;
  if (op.admin && op.claveInicial && !db.prepare('SELECT 1 FROM credenciales WHERE email = ?').get(op.admin)) {
    guardarClave(db, op.admin, op.claveInicial, true);
  }
  // Restablecer la contraseña del administrador: poner ADMIN_RESET con cualquier texto nuevo.
  // Se aplica una sola vez por cada valor distinto (vuelve a la contraseña inicial y pide cambiarla).
  const reset = String(op.adminReset || '').trim();
  if (op.admin && op.claveInicial && reset && almacen.getProp('ADMIN_RESET_APLICADO') !== sha(reset)) {
    guardarClave(db, op.admin, op.claveInicial, true);
    db.prepare('DELETE FROM sesiones WHERE email = ?').run(op.admin);
    almacen.setProp('ADMIN_RESET_APLICADO', sha(reset));
    console.log('Contraseña del administrador restablecida a la inicial.');
  }
  return { almacen, entorno, op };
}

// ------------------------------------------------------------ contraseñas y sesiones
function hashClave(clave, sal) { return crypto.scryptSync(String(clave), sal, 64, { N: 16384, r: 8, p: 1 }).toString('hex'); }
function guardarClave(db, email, clave, debeCambiar) {
  const sal = crypto.randomBytes(16).toString('hex');
  db.prepare(`INSERT INTO credenciales (email, hash, sal, debe_cambiar, actualizado) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, sal = excluded.sal, debe_cambiar = excluded.debe_cambiar, actualizado = excluded.actualizado`)
    .run(email, hashClave(clave, sal), sal, debeCambiar ? 1 : 0, new Date().toISOString());
}
function claveCorrecta(db, email, clave) {
  const c = db.prepare('SELECT hash, sal, debe_cambiar FROM credenciales WHERE email = ?').get(email);
  if (!c) { hashClave(clave, 'x'.repeat(32)); return null; } // mismo tiempo de respuesta
  const ok = crypto.timingSafeEqual(Buffer.from(hashClave(clave, c.sal), 'hex'), Buffer.from(c.hash, 'hex'));
  return ok ? { debeCambiar: !!c.debe_cambiar } : null;
}
function validarClaveNueva(clave, clave2) {
  if (String(clave || '').length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (clave !== clave2) return 'Las contraseñas no coinciden.';
  if (/^(.)\1+$/.test(clave) || /^(0123456789|1234567890|contraseña|password)/i.test(clave)) return 'Elige una contraseña menos predecible.';
  return null;
}

function crearApp(ctx) {
  const { almacen, entorno, op } = ctx;
  const db = almacen.db;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Encabezados de seguridad
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com"
    });
    if (seguro) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // ---------------------------------------------------------- sesiones
  const COOKIE = 'myway_s';
  function leerCookie(req, nombre) {
    const c = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(nombre + '='));
    return c ? decodeURIComponent(c.substring(nombre.length + 1)) : '';
  }
  function crearSesion(res, email, req) {
    const id = crypto.randomBytes(32).toString('hex');
    const vence = new Date(Date.now() + op.diasSesion * 864e5);
    db.prepare('INSERT INTO sesiones (id_hash, email, creada, vence, ip) VALUES (?, ?, ?, ?, ?)').run(sha(id), email, new Date().toISOString(), vence.toISOString(), req.ip || '');
    res.append('Set-Cookie', `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${op.diasSesion * 86400}${seguro ? '; Secure' : ''}`);
  }
  function sesion(req) {
    const id = leerCookie(req, COOKIE);
    if (!/^[0-9a-f]{64}$/.test(id)) return null;
    const s = db.prepare('SELECT email, vence FROM sesiones WHERE id_hash = ?').get(sha(id));
    if (!s) return null;
    if (s.vence < new Date().toISOString()) { db.prepare('DELETE FROM sesiones WHERE id_hash = ?').run(sha(id)); return null; }
    return { email: s.email, idHash: sha(id) };
  }
  function exigirSesion(tipo) {
    return (req, res, next) => {
      const s = sesion(req);
      const u = s ? entorno.usuario(s.email) : null;
      if (!s || !u || !u.activo) {
        if (s && (!u || !u.activo)) db.prepare('DELETE FROM sesiones WHERE id_hash = ?').run(s.idHash);
        const sig = req.path === '/' ? destinoSeguro(req.originalUrl) : '';
        return tipo === 'api' ? res.status(401).json({ ok: false, error: 'Tu sesión terminó. Vuelve a ingresar.' }) : res.redirect('/ingresar' + (sig ? '?sig=' + encodeURIComponent(sig) : ''));
      }
      const c = db.prepare('SELECT debe_cambiar FROM credenciales WHERE email = ?').get(s.email);
      if (c && c.debe_cambiar && req.path !== '/cuenta') {
        return tipo === 'api' ? res.status(428).json({ ok: false, error: 'Cambia tu contraseña inicial.' }) : res.redirect('/cuenta?primera=1');
      }
      req.usuario = s.email; req.sesion = s;
      next();
    };
  }

  // Límite de intentos de ingreso (por IP y por correo)
  const intentos = new Map();
  function bloqueado(clave) { const x = intentos.get(clave); return x && x.n >= 8 && Date.now() - x.desde < 15 * 60000; }
  function fallo(clave) {
    if (intentos.size > 5000) { const t = Date.now(); intentos.forEach((v, k) => { if (t - v.desde > 15 * 60000) intentos.delete(k); }); }
    const x = intentos.get(clave); if (!x || Date.now() - x.desde > 15 * 60000) intentos.set(clave, { n: 1, desde: Date.now() }); else x.n++; }

  const form = express.urlencoded({ extended: false, limit: '20kb' });

  // ---------------------------------------------------------- páginas de acceso
  app.get('/ingresar', (req, res) => {
    if (sesion(req)) return res.redirect(destinoSeguro(req.query.sig) || '/');
    const errores = { google: 'Tu cuenta de Google no está registrada o está inactiva en MyWay.', googlefallo: 'No se pudo completar el ingreso con Google. Intenta de nuevo.' };
    res.type('html').send(paginas.ingresar({ sig: destinoSeguro(req.query.sig), google: !!(op.googleId && op.googleSecreto), error: errores[req.query.e] || '', aviso: req.query.ok ? 'Contraseña creada. Ya puedes ingresar.' : '' }));
  });
  app.post('/ingresar', form, (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const clave = String(req.body.clave || '');
    const kIp = 'ip:' + req.ip, kMail = 'mail:' + email;
    if (bloqueado(kIp) || bloqueado(kMail)) return res.status(429).type('html').send(paginas.ingresar({ email, sig: destinoSeguro(req.body.sig), google: !!(op.googleId && op.googleSecreto), error: 'Demasiados intentos. Espera 15 minutos.' }));
    const u = email ? entorno.usuario(email) : null;
    const r = u && u.activo ? claveCorrecta(db, email, clave) : (claveCorrecta(db, '', clave), null);
    if (!r) {
      fallo(kIp); fallo(kMail);
      return res.status(401).type('html').send(paginas.ingresar({ email, sig: destinoSeguro(req.body.sig), google: !!(op.googleId && op.googleSecreto), error: 'Correo o contraseña incorrectos.' }));
    }
    intentos.delete(kMail);
    crearSesion(res, email, req);
    res.redirect(r.debeCambiar ? '/cuenta?primera=1' : (destinoSeguro(req.body.sig) || '/'));
  });
  app.get('/salir', (req, res) => {
    const s = sesion(req);
    if (s) db.prepare('DELETE FROM sesiones WHERE id_hash = ?').run(s.idHash);
    res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${seguro ? '; Secure' : ''}`);
    res.redirect('/ingresar');
  });

  function enlaceValido(token) {
    if (!/^[0-9a-f]{48}$/.test(String(token || ''))) return null;
    const e = db.prepare('SELECT email, vence, usado FROM enlaces WHERE token_hash = ?').get(sha(token));
    if (!e || e.usado || e.vence < new Date().toISOString()) return null;
    return e;
  }
  app.get('/activar', (req, res) => {
    const e = enlaceValido(req.query.t);
    if (!e) return res.status(410).type('html').send(paginas.mensaje('Enlace no válido', 'Este enlace venció o ya se usó. Pide uno nuevo al administrador.'));
    res.type('html').send(paginas.activar({ token: req.query.t, email: e.email }));
  });
  app.post('/activar', form, (req, res) => {
    const e = enlaceValido(req.body.t);
    if (!e) return res.status(410).type('html').send(paginas.mensaje('Enlace no válido', 'Este enlace venció o ya se usó. Pide uno nuevo al administrador.'));
    const err = validarClaveNueva(req.body.clave, req.body.clave2);
    if (err) return res.status(400).type('html').send(paginas.activar({ token: req.body.t, email: e.email, error: err }));
    guardarClave(db, e.email, req.body.clave, false);
    db.prepare('UPDATE enlaces SET usado = 1 WHERE token_hash = ?').run(sha(req.body.t));
    db.prepare('DELETE FROM sesiones WHERE email = ?').run(e.email); // cierra sesiones anteriores
    crearSesion(res, e.email, req);
    res.redirect('/');
  });

  // ---------------------------------------------------------- avisos por correo (enlace personal, sin sesión)
  const avisosDe = (t) => ctx.entorno.ejecutar('', a => a.avisosPorToken(t));
  const cambiarAviso = (t, tipo, activo) => ctx.entorno.ejecutar('', a => a.avisosCambiar(t, tipo, activo));
  const sinAvisos = res => res.status(404).type('html').send(paginas.mensaje('Enlace no válido', 'Este enlace de avisos no existe. Usa el que viene al pie de un correo de MyWay.'));
  app.get('/avisos', (req, res) => {
    const d = avisosDe(req.query.t);
    if (!d) return sinAvisos(res);
    res.type('html').send(paginas.avisos({ token: req.query.t, datos: d, tipo: req.query.tipo }));
  });
  app.post('/avisos', form, (req, res) => {
    const activo = req.body.activo === '1';
    const d = cambiarAviso(req.body.t, req.body.tipo, activo);
    if (!d) return sinAvisos(res);
    const nombre = (d.items.find(i => i.tipo === req.body.tipo) || {}).nombre;
    res.type('html').send(paginas.avisos({ token: req.body.t, datos: d, tipo: req.body.tipo,
      aviso: req.body.tipo === 'TODOS' ? (activo ? 'Activaste todos los avisos.' : 'Desactivaste todos los avisos.') : (nombre ? (activo ? 'Volverás a recibir: ' : 'Dejarás de recibir: ') + nombre + '.' : '') }));
  });
  // Baja con un clic desde el botón «Cancelar suscripción» del programa de correo (RFC 8058)
  app.post('/avisos/baja', form, (req, res) => {
    const d = cambiarAviso(req.query.t, req.query.tipo, false);
    if (!d) return res.status(404).end();
    res.status(200).end();
  });
  // Quien abre el enlace desde un navegador (GET) ve la página para decidir
  app.get('/avisos/baja', (req, res) => res.redirect('/avisos?t=' + encodeURIComponent(req.query.t || '') + '&tipo=' + encodeURIComponent(req.query.tipo || '')));

  app.get('/cuenta', exigirSesion('pagina'), (req, res) => {
    const enlaceAvisos = req.query.primera ? '' : ctx.entorno.ejecutar(req.usuario, a => a.enlaceAvisos_(req.usuario, '')).replace(/^https?:\/\/[^/]+/, '');
    res.type('html').send(paginas.cuenta({ email: req.usuario, primera: !!req.query.primera, enlaceAvisos }));
  });
  app.post('/cuenta', form, exigirSesion('pagina'), (req, res) => {
    const primera = !!(db.prepare('SELECT debe_cambiar FROM credenciales WHERE email = ?').get(req.usuario) || {}).debe_cambiar;
    if (!claveCorrecta(db, req.usuario, req.body.actual)) return res.status(400).type('html').send(paginas.cuenta({ email: req.usuario, primera, error: 'La contraseña actual no es correcta.' }));
    const err = validarClaveNueva(req.body.clave, req.body.clave2) || (req.body.clave === req.body.actual ? 'La nueva contraseña debe ser distinta.' : null);
    if (err) return res.status(400).type('html').send(paginas.cuenta({ email: req.usuario, primera, error: err }));
    guardarClave(db, req.usuario, req.body.clave, false);
    db.prepare('DELETE FROM sesiones WHERE email = ? AND id_hash <> ?').run(req.usuario, req.sesion.idHash);
    if (primera) return res.redirect('/');
    res.type('html').send(paginas.cuenta({ email: req.usuario, ok: 'Contraseña actualizada.' }));
  });

  // ---------------------------------------------------------- Entrar con Google (opcional)
  if (op.googleId && op.googleSecreto) {
    const redirect = op.url + '/auth/google/callback';
    app.get('/auth/google', (req, res) => {
      const estado = crypto.randomBytes(16).toString('hex');
      res.append('Set-Cookie', `myway_g=${estado}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${seguro ? '; Secure' : ''}`);
      res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: op.googleId, redirect_uri: redirect, response_type: 'code', scope: 'openid email profile', state: estado, prompt: 'select_account'
      }));
    });
    app.get('/auth/google/callback', async (req, res) => {
      try {
        if (!req.query.state || req.query.state !== leerCookie(req, 'myway_g')) throw new Error('estado');
        const tok = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code: String(req.query.code || ''), client_id: op.googleId, client_secret: op.googleSecreto, redirect_uri: redirect, grant_type: 'authorization_code' }) })).json();
        const info = await (await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok.id_token || ''))).json();
        if (info.aud !== op.googleId || String(info.email_verified) !== 'true') throw new Error('token');
        const email = String(info.email).toLowerCase();
        const u = entorno.usuario(email);
        if (!u || !u.activo) return res.redirect('/ingresar?e=google');
        crearSesion(res, email, req);
        res.redirect('/');
      } catch (e) {
        console.error('Google:', e.message);
        res.redirect('/ingresar?e=googlefallo');
      }
    });
  }

  // ---------------------------------------------------------- la app
  const RUN = `<script>window.MYWAY_SERVER=true;(function(){function mk(ok,fail){return{withSuccessHandler:function(f){return mk(f,fail)},withFailureHandler:function(f){return mk(ok,f)},
api:function(a,p){fetch('/api',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-MyWay':'1'},body:JSON.stringify({accion:a,payload:p||{}})})
.then(function(r){if(r.status===401){location.href='/ingresar';return new Promise(function(){})}if(r.status===428){location.href='/cuenta?primera=1';return new Promise(function(){})}return r.json()})
.then(function(j){ok&&ok(j)}).catch(function(e){fail&&fail(e)})}}}window.google={script:{run:mk(null,null)}}})();
document.addEventListener('DOMContentLoaded',function(){var t=document.querySelector('.topbar');if(!t)return;
var w=document.createElement('div');w.className='menu-u';var av=document.createElement('button');av.type='button';av.className='av';av.title='Tu cuenta';av.setAttribute('aria-haspopup','true');av.setAttribute('aria-label','Tu cuenta');
var im=new Image();im.alt='';im.onload=function(){av.textContent='';av.appendChild(im)};im.src='/avatar';
var m=document.createElement('div');m.className='menu-u-lista';m.hidden=true;var nom=document.createElement('div');nom.className='menu-u-nombre';m.appendChild(nom);
function it(h,tx){var a=document.createElement('a');a.href=h;a.textContent=tx;m.appendChild(a);return a}
it('/cuenta','Mi cuenta y foto');if(window.MYWAY_ADMIN){it('/exportar.xlsx','Descargar todo en Excel')}it('/salir','Salir');
av.onclick=function(e){e.stopPropagation();m.hidden=!m.hidden};document.addEventListener('click',function(){m.hidden=true});
var ini=function(){var n=(document.getElementById('tbUser')||{}).textContent||'';nom.textContent=n;n=n.split('·')[0].trim();if(!n)return false;if(!av.querySelector('img'))av.textContent=n.split(' ').filter(Boolean).slice(0,2).map(function(x){return x.charAt(0)}).join('').toUpperCase();return true};
var k=0,iv=setInterval(function(){if(ini()||++k>20)clearInterval(iv)},400);w.appendChild(av);w.appendChild(m);t.appendChild(w);});</script>`;
  function renderIndex() {
    const nombre = entorno.app.APP.NOMBRE, version = entorno.app.APP.VERSION;
    let h = fs.readFileSync(path.join(DIR_APP, 'Index.html'), 'utf8');
    h = h.replace(/<\?!=\s*include\('([A-Za-z]+)'\)\s*\?>/g, (m, n) => fs.readFileSync(path.join(DIR_APP, n + '.html'), 'utf8'));
    h = h.replace(/<\?=\s*appNombre\s*\?>/g, paginas.esc(nombre)).replace(/<\?=\s*appVersion\s*\?>/g, paginas.esc(version));
    h = h.replace('<head>', '<head>\n  <meta name="viewport" content="width=device-width, initial-scale=1">');
    return h.replace('<script>window.APP_VERSION', RUN + '\n  <script>window.APP_VERSION');
  }

  // ---- Logo e íconos (públicos: los usa también la pantalla de ingreso)
  const IMAGENES = new Set(['logo-completo.png', 'marca.png', 'marca-grande.png', 'icono-32.png', 'icono-180.png', 'icono-192.png', 'icono-512.png', 'favicon.ico']);
  const enviarImagen = (nombre, res) => res.set('Cache-Control', 'public, max-age=86400').sendFile(nombre, { root: path.join(DIR_APP, 'img') });
  app.get('/img/:nombre', (req, res) => IMAGENES.has(req.params.nombre) ? enviarImagen(req.params.nombre, res) : res.status(404).end());
  app.get('/favicon.ico', (req, res) => enviarImagen('favicon.ico', res));
  app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').set('Cache-Control', 'public, max-age=86400').json({
    name: 'MyWay · Gestión de proyectos', short_name: 'MyWay', start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#1f3a5f',
    icons: [{ src: '/img/icono-192.png', sizes: '192x192', type: 'image/png' }, { src: '/img/icono-512.png', sizes: '512x512', type: 'image/png' }] }));
  const INDEX = renderIndex();
  app.get('/', exigirSesion('pagina'), (req, res) => res.type('html').set('Cache-Control', 'no-store')
    .send(entorno.esAdmin(req.usuario) ? INDEX.replace('window.MYWAY_SERVER=true;', 'window.MYWAY_SERVER=true;window.MYWAY_ADMIN=true;') : INDEX));


  // ---- Foto de perfil: JPEG de hasta 300 KB (el navegador la recorta y reduce antes de enviarla)
  const dirAvatares = path.join(op.datos, 'avatares');
  fs.mkdirSync(dirAvatares, { recursive: true });
  const cambiosAvatar = new Map();
  const archAvatar = email => path.join(dirAvatares, sha(String(email).toLowerCase()).substring(0, 40) + '.jpg');
  app.post('/avatar', exigirSesion('api'), express.raw({ type: '*/*', limit: '300kb' }), (req, res) => {
    if (req.headers['x-myway'] !== '1') return res.status(403).json({ ok: false, error: 'Solicitud no permitida.' });
    const buf = req.body, ahora = Date.now(), uso = cambiosAvatar.get(req.usuario) || { desde: ahora, n: 0 };
    if (ahora - uso.desde > 3600e3) { uso.desde = ahora; uso.n = 0; }
    if (++uso.n > 10) { cambiosAvatar.set(req.usuario, uso); return res.status(429).json({ ok: false, error: 'Demasiados cambios de foto. Intenta en un rato.' }); }
    cambiosAvatar.set(req.usuario, uso);
    if (!Buffer.isBuffer(buf) || buf.length < 200 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF || buf[buf.length - 2] !== 0xFF || buf[buf.length - 1] !== 0xD9)
      return res.status(400).json({ ok: false, error: 'La foto debe ser una imagen JPG válida de hasta 300 KB.' });
    const destino = archAvatar(req.usuario), tmp = destino + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, destino);
    res.json({ ok: true });
  });
  app.post('/avatar/quitar', exigirSesion('api'), (req, res) => {
    if (req.headers['x-myway'] !== '1') return res.status(403).json({ ok: false, error: 'Solicitud no permitida.' });
    try { fs.unlinkSync(archAvatar(req.usuario)); } catch (e) { /* no tenía foto */ }
    res.json({ ok: true });
  });
  // La ve cualquier persona que haya iniciado sesión (herramienta interna); sin parámetro devuelve la propia
  app.get('/avatar', exigirSesion('api'), (req, res) => {
    const de = req.query.u ? String(req.query.u).toLowerCase() : req.usuario;
    if (de.length > 254 || !/^[^\s@\/\\]+@[^\s@\/\\]+$/.test(de)) return res.status(404).end();
    const f = archAvatar(de);
    if (!fs.existsSync(f)) return res.status(404).end();
    res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=300' });
    res.sendFile(f);
  });

  // ---- Respaldos: archivos adjuntos a actividades e historias
  const dirAdjuntos = path.join(op.datos, 'adjuntos');
  fs.mkdirSync(dirAdjuntos, { recursive: true });
  const subidas = new Map();
  const MIME_SEGURO = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i;

  const firmaOk = (ext, b) => {
    const h = (...x) => x.every((v, i) => b[i] === v);
    if (ext === 'pdf') return h(0x25, 0x50, 0x44, 0x46);
    if (['png'].includes(ext)) return h(0x89, 0x50, 0x4e, 0x47);
    if (['jpg', 'jpeg'].includes(ext)) return h(0xff, 0xd8, 0xff);
    if (ext === 'gif') return h(0x47, 0x49, 0x46);
    if (['docx', 'xlsx', 'xlsm', 'pptx', 'zip', 'odt', 'ods'].includes(ext)) return h(0x50, 0x4b);
    return true;
  };

  app.post('/adjuntos/subir', exigirSesion('api'), express.raw({ type: '*/*', limit: op.maxAdjuntoMB * 1024 * 1024 }), (req, res) => {
    if (req.headers['x-myway'] !== '1') return res.status(403).json({ ok: false, error: 'Solicitud no permitida.' });
    try {
      const d = JSON.parse(decodeURIComponent(String(req.headers['x-adjunto'] || '{}')));
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('El archivo llegó vacío.');
      // Límites: 40 subidas por hora y por persona, y tope total de espacio
      const ahora = Date.now(), uso = subidas.get(req.usuario) || { desde: ahora, n: 0 };
      if (ahora - uso.desde > 3600e3) { uso.desde = ahora; uso.n = 0; }
      if (++uso.n > 40) { subidas.set(req.usuario, uso); throw new Error('Demasiadas subidas seguidas. Intenta en un rato.'); }
      subidas.set(req.usuario, uso);
      const usado = fs.readdirSync(dirAdjuntos).reduce((t, f) => { try { return t + fs.statSync(path.join(dirAdjuntos, f)).size; } catch (e) { return t; } }, 0);
      if (usado + buf.length > op.maxTotalAdjuntosMB * 1048576) throw new Error('El espacio de respaldos del servidor está lleno. Avisa al administrador para que limpie proyectos cerrados.');
      const nombre = String(d.nombre || '').replace(/[\\/\0]/g, '_').slice(0, 150);
      const ext = (nombre.toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';
      const prep = entorno.api(req.usuario, 'prepararArchivo', { proyectoId: d.proyectoId, itemTipo: d.itemTipo, itemId: d.itemId, nombre });
      if (!prep.ok) return res.json(prep);
      if (!firmaOk(ext, buf)) throw new Error('El contenido no corresponde a la extensión .' + ext + '.');
      const guardado = crypto.randomBytes(16).toString('hex') + '.' + ext;
      fs.writeFileSync(path.join(dirAdjuntos, guardado), buf, { flag: 'wx' });
      const mime = MIME_SEGURO.test(String(d.mime || '')) ? String(d.mime) : 'application/octet-stream';
      const r = entorno.api(req.usuario, 'registrarArchivo', { proyectoId: d.proyectoId, itemTipo: d.itemTipo, itemId: d.itemId, nombre, nota: d.nota,
        archivo: guardado, mime, tamano: buf.length });
      if (!r.ok) { try { fs.unlinkSync(path.join(dirAdjuntos, guardado)); } catch (e) {} }
      res.json(r);
    } catch (e) { res.json({ ok: false, error: e.message }); }
  });

  app.get('/adjuntos/:id', exigirSesion('pagina'), (req, res) => {
    const r = entorno.api(req.usuario, 'verAdjunto', { id: req.params.id });
    if (!r.ok) return res.status(404).send(r.error);
    if (r.data.tipo === 'ENLACE') return res.redirect(r.data.url);
    const f = path.join(dirAdjuntos, path.basename(r.data.archivo || ''));
    if (!r.data.archivo || !fs.existsSync(f)) return res.status(404).send('El archivo ya no está en el servidor.');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.download(f, r.data.nombre);
  });

  app.post('/adjuntos/:id/quitar', exigirSesion('api'), express.json({ limit: '10kb' }), (req, res) => {
    if (req.headers['x-myway'] !== '1') return res.status(403).json({ ok: false, error: 'Solicitud no permitida.' });
    const r = entorno.api(req.usuario, 'eliminarAdjunto', { id: req.params.id });
    if (r.ok && r.data.archivo) { try { aPapelera(op.datos, path.join(dirAdjuntos, path.basename(r.data.archivo))); } catch (e) { console.error('Papelera:', e.message); } }
    res.json(r.ok ? { ok: true, data: { quitado: true } } : r);
  });

  // RPC: el mismo api(accion, payload) de Apps Script
  app.post('/api', express.json({ limit: '5mb' }), exigirSesion('api'), (req, res) => {
    const origen = req.headers.origin;
    if (req.headers['x-myway'] !== '1' || (origen && op.url && origen !== op.url && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen))) {
      return res.status(403).json({ ok: false, error: 'Solicitud no permitida.' });
    }
    const accion = String((req.body || {}).accion || '');
    const payload = (req.body || {}).payload || {};
    if (ACCIONES_SERVIDOR[accion]) {
      try { return res.json({ ok: true, data: ACCIONES_SERVIDOR[accion](req.usuario, payload) }); } catch (e) { return res.json({ ok: false, error: e.message }); }
    }
    res.json(entorno.api(req.usuario, accion, payload));
  });

  const ACCIONES_SERVIDOR = {
    /** Limpieza de respaldos de un proyecto cerrado (administrador): borra registros y archivos. */
    limpiarAdjuntosProyecto(email, q) {
      const r = entorno.api(email, 'limpiarAdjuntosProyecto', q);
      if (!r.ok) throw new Error(r.error);
      r.data.archivos.forEach(f => { try { aPapelera(op.datos, path.join(dirAdjuntos, path.basename(f))); } catch (e) { /* ya no estaba */ } });
      return { quitados: r.data.quitados };
    },
    /** Enlace de un solo uso para crear o restablecer la contraseña de un usuario (solo administradores). */
    authEnlaceAcceso(email, q) {
      if (!entorno.esAdmin(email)) throw new Error('Solo los administradores generan enlaces de acceso.');
      const destino = String(q.email || '').trim().toLowerCase();
      const u = entorno.usuario(destino);
      if (!u || !u.activo) throw new Error('El usuario no existe o está inactivo.');
      const token = crypto.randomBytes(24).toString('hex');
      const horas = 72;
      db.prepare('UPDATE enlaces SET usado = 1 WHERE email = ? AND usado = 0').run(destino);
      db.prepare('INSERT INTO enlaces (token_hash, email, vence, usado, creado_por) VALUES (?, ?, ?, 0, ?)').run(sha(token), destino, new Date(Date.now() + horas * 3600e3).toISOString(), email);
      const url = (op.url || '') + '/activar?t=' + token;
      let enviado = false;
      if (enviarCorreo || op.correo) {
        (op.correo || enviarCorreo)({ to: destino, subject: 'Tu acceso a MyWay',
          htmlBody: `<p>Hola ${paginas.esc(u.nombre)},</p><p>Crea tu contraseña de MyWay con este enlace (vence en ${horas} horas y sirve una sola vez):</p><p><a href="${url}">${url}</a></p>` });
        enviado = true;
      }
      return { url, horas, enviado };
    }
  };

  // ---------------------------------------------------------- exportar a Excel (administradores)
  app.get('/exportar.xlsx', exigirSesion('pagina'), async (req, res) => {
    if (!entorno.esAdmin(req.usuario)) return res.status(403).send('Solo administradores.');
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    Object.values(almacen.hojas).sort((a, b) => a.nombre.localeCompare(b.nombre)).forEach(h => {
      const ws = wb.addWorksheet(h.nombre.substring(0, 31));
      h.data.forEach(f => ws.addRow((f || []).map(v => (v instanceof Date ? v : v))));
      if (ws.rowCount) ws.getRow(1).font = { bold: true };
    });
    res.set('Content-Disposition', `attachment; filename="myway-${new Date().toISOString().substring(0, 10)}.xlsx"`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await wb.xlsx.write(res);
    res.end();
  });

  // ---------------------------------------------------------- conector de Claude (MCP)
  const usoMcp = new Map();
  app.post('/mcp/:llave', express.json({ limit: '1mb' }), async (req, res) => {
    const llave = req.params.llave;
    if (!/^spk_[0-9a-f]{64}$/.test(llave)) return res.status(404).json({ error: 'Dirección del conector inválida. Genera la tuya en MyWay (botón "Claude").' });
    const k = llave.substring(0, 16), ahora = Date.now(), u = usoMcp.get(k) || { desde: ahora, n: 0 };
    if (ahora - u.desde > 60000) { u.desde = ahora; u.n = 0; }
    u.n++; usoMcp.set(k, u);
    if (u.n > 60) return res.status(429).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Demasiadas solicitudes: espera un minuto.' }, id: null });
    const secreto = almacen.getProp('CONECTOR_SECRETO');
    const servidor = crearServidorMcp(async (accion, payload) => {
      const r = entorno.ejecutar('', a => a.conectorEjecutar_({ secreto, llave, accion, payload }));
      if (!r.ok) throw new Error(r.error);
      return r.data;
    });
    const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transporte.close(); servidor.close(); });
    try {
      await servidor.connect(transporte);
      await transporte.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('MCP:', e.message);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Error interno del conector.' }, id: null });
    }
  });
  app.get('/mcp/:llave', (req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Usa POST (Streamable HTTP).' }));
  app.delete('/mcp/:llave', (req, res) => res.status(405).set('Allow', 'POST').end());

  app.get('/salud', (req, res) => {
    let externo = null;
    try { const e = JSON.parse(ctx.almacen.getProp('RESPALDO_EXTERNO') || 'null'); if (e) externo = { fecha: e.fecha, ok: e.ok }; } catch (e) { /* sin dato */ }
    res.json({ ok: true, servicio: 'myway', version: VERSION, respaldoExterno: respaldoExterno.configDesdeEntorno() ? (externo || 'pendiente') : 'no configurado' });
  });
  app.use((req, res) => res.status(404).type('text/plain').send('No encontrado.'));
  return app;
}

// ------------------------------------------------------------ tareas programadas
function horaLocal(tz, d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(d || new Date()).map(x => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) % 24, minuto: Number(p.minute) };
}

function tareasPendientes(ctx, ahora) {
  const { almacen, entorno, op } = ctx;
  const t = horaLocal(op.tz, ahora);
  const horas = entorno.ejecutar('', a => { a.Db._reset(); return { sm: Number(a.ajuste_('daily.horaAvisoSM')) || 15, acu: Number(a.ajuste_('acuerdos.horaAviso')) || 9, res: Number(a.ajuste_('avisos.horaResumen')) || 8 }; });
  const tareas = [
    ['snapshot', 6, () => entorno.ejecutar('', a => a.snapshotDiario())],
    ['avisoSM', horas.sm, () => entorno.ejecutar('', a => a.avisoDailySM())],
    ['acuerdos', horas.acu, () => entorno.ejecutar('', a => a.avisoAcuerdos())],
    ['respaldo', 2, () => respaldar(ctx, t.fecha)],
    ['limpiezaAdjuntos', 3, () => limpiarAdjuntos(ctx)],
    ['resumenDiario', horas.res, () => enviarResumenes(ctx, t.fecha)]
  ];
  const hechas = [];
  tareas.forEach(([nombre, hora, fn]) => {
    const clave = 'TAREA_' + nombre;
    // Se reclama antes de ejecutar: no se repite aunque falle ni aunque haya dos procesos a la vez
    if (t.hora >= hora && almacen.getProp(clave) !== t.fecha && almacen.reclamar(clave, t.fecha)) {
      try { fn(); hechas.push(nombre); } catch (e) { console.error('Tarea', nombre, 'falló:', e.message); }
    }
  });
  return hechas;
}

/** Resumen diario por persona (solo de lunes a viernes; cada persona recibe uno, y solo si tiene pendientes). */
function enviarResumenes(ctx, fecha) {
  const dia = new Date(fecha + 'T12:00:00Z').getUTCDay();
  if (dia === 0 || dia === 6) return 0;
  let n = 0;
  ctx.entorno.ejecutar('', a => a.usuariosResumen_()).forEach(email => {
    if (!ctx.almacen.reclamar('RESUMEN_' + email, fecha)) return; // ya recibió el de hoy
    try { if (ctx.entorno.ejecutar(email, a => a.resumenDiarioDe_()) > 0) n++; } catch (e) { console.error('Resumen', email, e.message); }
  });
  return n;
}

/** Borra archivos de /adjuntos que ya no tienen registro (respaldo o proyecto eliminado). */
function limpiarAdjuntos(ctx) {
  const dir = path.join(ctx.op.datos, 'adjuntos');
  if (!fs.existsSync(dir)) return 0;
  const vigentes = new Set(ctx.entorno.ejecutar('', a => a.archivosAdjuntosVigentes()));
  const limite = Date.now() - 24 * 3600 * 1000; // no toca archivos recién subidos
  let n = 0;
  fs.readdirSync(dir).forEach(f => {
    const ruta = path.join(dir, f);
    if (!vigentes.has(f) && fs.statSync(ruta).mtimeMs < limite) { aPapelera(ctx.op.datos, ruta); n++; }
  });
  return n;
}

function respaldar(ctx, fecha) {
  const dir = path.join(ctx.op.datos, 'respaldos');
  const archivoDb = path.join(dir, `myway-${fecha}.db`);
  ctx.almacen.respaldar(archivoDb);
  // Copia externa cifrada (si está configurada): no bloquea a la app
  if (respaldoExterno.configDesdeEntorno()) respaldoExterno.respaldarExterno(ctx, fecha, archivoDb).catch(e => console.error('Respaldo externo:', e.message));
  // Fotos de perfil del día (la base ya quedó como .db)
  respaldoExterno.crearLocal({ datos: ctx.op.datos, destino: path.join(dir, `fotos-${fecha}.tar.gz`) }).catch(e => console.error('Respaldo de fotos:', e.message));
  podarRespaldos(ctx, fecha);
}

/** Conserva solo los últimos BACKUP_DAYS días de base, fotos y papelera. */
function podarRespaldos(ctx, fecha) {
  const dir = path.join(ctx.op.datos, 'respaldos');
  const dias = ctx.op.diasRespaldo;
  [/^myway-\d{4}-\d{2}-\d{2}\.db$/, /^fotos-\d{4}-\d{2}-\d{2}\.tar\.gz$/].forEach(re => {
    const archivos = fs.readdirSync(dir).filter(f => re.test(f)).sort();
    archivos.slice(0, Math.max(0, archivos.length - dias)).forEach(f => fs.unlinkSync(path.join(dir, f)));
  });
  const pap = path.join(dir, 'papelera');
  if (!fs.existsSync(pap)) return;
  const limite = new Date(fecha + 'T12:00:00Z'); limite.setUTCDate(limite.getUTCDate() - dias);
  const corte = limite.toISOString().substring(0, 10);
  fs.readdirSync(pap).forEach(f => { const m = f.match(/^(\d{4}-\d{2}-\d{2})__/); if (m && m[1] < corte) fs.unlinkSync(path.join(pap, f)); });
}

// ------------------------------------------------------------ inicio
if (require.main === module) {
  const ctx = iniciar();
  const app = crearApp(ctx);
  app.listen(CFG.puerto, () => console.log(`MyWay ${VERSION} escuchando en el puerto ${CFG.puerto} · datos en ${CFG.datos}`));
  setInterval(() => { try { tareasPendientes(ctx); } catch (e) { console.error('Programador:', e.message); } }, 60000);
  const cerrar = () => { try { ctx.almacen.guardar(); ctx.almacen.cerrar(); } catch (e) { /* noop */ } process.exit(0); };
  process.on('SIGTERM', cerrar); process.on('SIGINT', cerrar);
}

module.exports = { iniciar, crearApp, tareasPendientes, guardarClave, limpiarAdjuntos, enviarResumenes, respaldar, podarRespaldos };
