'use strict';
/* Prueba de punta a punta del servidor MyWay (sin red externa). */
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { iniciar, crearApp, tareasPendientes } = require('../server');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'myway-'));
const ADMIN = 'admin@empresa.com', CLAVE = 'ClaveInicial#2026';
const correos = [];
let n = 0; const ok = m => console.log('  ✓', m, ++n && '');

function arrancar() {
  const ctx = iniciar({ datos: DIR, admin: ADMIN, claveInicial: CLAVE, url: 'https://myway.test', correo: c => correos.push(c) });
  const app = crearApp(ctx);
  return new Promise(r => { const s = app.listen(0, () => r({ ctx, s, base: 'http://127.0.0.1:' + s.address().port })); });
}
function cliente(base) {
  let cookie = '';
  const f = async (ruta, o = {}) => {
    const r = await fetch(base + ruta, Object.assign({ redirect: 'manual' }, o, { headers: Object.assign({ cookie }, o.headers || {}) }));
    const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    sc.forEach(c => { const v = c.split(';')[0]; if (v.startsWith('myway_s=')) cookie = v.endsWith('=') ? '' : v; });
    return r;
  };
  f.form = (ruta, datos) => f(ruta, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(datos).toString() });
  f.api = async (accion, payload) => (await f('/api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MyWay': '1' }, body: JSON.stringify({ accion, payload }) })).json();
  return f;
}

(async () => {
  let { ctx, s, base } = await arrancar();
  const c = cliente(base);

  assert.equal((await (await c('/salud')).json()).ok, true); ok('salud');
  assert.equal((await c('/')).headers.get('location'), '/ingresar'); ok('sin sesión redirige a ingresar');
  assert.equal((await c.api('bootstrap')).ok, false); ok('api sin sesión responde 401');

  let r = await c.form('/ingresar', { email: ADMIN, clave: 'mala' });
  assert.equal(r.status, 401); ok('contraseña incorrecta rechazada');
  r = await c.form('/ingresar', { email: ADMIN, clave: CLAVE });
  assert.equal(r.headers.get('location'), '/cuenta?primera=1'); ok('primer ingreso pide cambiar contraseña');
  assert.equal((await c('/')).headers.get('location'), '/cuenta?primera=1'); ok('no deja entrar sin cambiarla');
  r = await c.form('/cuenta', { actual: CLAVE, clave: 'corta', clave2: 'corta' });
  assert.equal(r.status, 400); ok('valida largo de contraseña');
  r = await c.form('/cuenta', { actual: CLAVE, clave: 'NuevaClave#2026!', clave2: 'NuevaClave#2026!' });
  assert.equal(r.headers.get('location'), '/'); ok('contraseña cambiada');

  const html = await (await c('/')).text();
  assert(html.includes('window.MYWAY_SERVER=true') && html.includes('MyWay') && !html.includes('<?')); ok('página de la app con includes resueltos');

  const b = await c.api('bootstrap');
  assert(b.ok && b.data.usuario && b.data.usuario.email === ADMIN, JSON.stringify(b).substring(0, 300)); ok('bootstrap como admin');
  const sinCab = await (await c('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"accion":"bootstrap"}' })).json();
  assert.equal(sinCab.ok, false); ok('api exige encabezado propio (CSRF)');

  // usuario nuevo + enlace de acceso
  assert((await c.api('saveUsuario', { email: 'dev@empresa.com', nombre: 'Dev Uno', rolGlobal: 'Usuario', activo: true })).ok); ok('crear usuario');
  const en = await c.api('authEnlaceAcceso', { email: 'dev@empresa.com' });
  assert(en.ok && /\/activar\?t=[0-9a-f]{48}$/.test(en.data.url) && en.data.enviado && correos.length === 1); ok('enlace de acceso generado y enviado');
  const d = cliente(base);
  const ruta = en.data.url.replace('https://myway.test', '');
  assert.equal((await d(ruta)).status, 200);
  r = await d.form('/activar', { t: ruta.split('t=')[1], clave: 'ClaveDelDev#123', clave2: 'ClaveDelDev#123' });
  assert.equal(r.headers.get('location'), '/'); ok('usuario crea su contraseña con el enlace');
  assert.equal((await d(ruta)).status, 410); ok('enlace de un solo uso');
  const bd = await d.api('bootstrap');
  assert(bd.ok && bd.data.usuario.email === 'dev@empresa.com'); ok('usuario nuevo entra');
  assert.equal((await d.api('authEnlaceAcceso', { email: ADMIN })).ok, false); ok('no-admin no genera enlaces');

  // proyecto
  const cat = b.data.cat || {};
  const pr = await c.api('saveProyecto', { proyecto: { tipo: 'SCRUM', nombre: 'Proyecto Prueba', responsableEmail: ADMIN, fechaInicio: '2026-12-01', fechaFinPlan: '2027-02-26',
    diasHabiles: '1,2,3,4,5', usaFeriados: true, duracionSprintDias: 5, umbralAmarillo: 0.1, umbralRojo: 0.2 } });
  assert(pr.ok, JSON.stringify(pr)); ok('crear proyecto Scrum');
  const pid = pr.data.id;
  const malo = await c.api('saveProyecto', { proyecto: { tipo: 'SCRUM', nombre: '' } });
  assert.equal(malo.ok, false); ok('error de validación no guarda nada');

  // persistencia tras reinicio
  s.close(); ctx.almacen.cerrar();
  ({ ctx, s, base } = await arrancar());
  const c2 = cliente(base);
  await c2.form('/ingresar', { email: ADMIN, clave: 'NuevaClave#2026!' });
  const lp = await c2.api('listProyectos', {});
  assert(lp.ok && JSON.stringify(lp.data).includes('Proyecto Prueba'), JSON.stringify(lp).substring(0, 300)); ok('datos persisten tras reiniciar');

  // conector MCP
  await c2.api('saveAjustes', { valores: { 'conector.activo': true } });
  const ll = await c2.api('conectorCrearLlave', { nombre: 'prueba' });
  assert(ll.ok, JSON.stringify(ll));
  const url = ll.data.url || ll.data.urlConector;
  const llave = (JSON.stringify(ll.data).match(/spk_[0-9a-f]{64}/) || [])[0];
  assert(llave, JSON.stringify(ll.data)); ok('llave del conector creada');
  const mcp = (body) => fetch(base + '/mcp/' + llave, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) }).then(x => x.json());
  const ini = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal(ini.result.serverInfo.name, 'myway'); ok('MCP initialize');
  const herr = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  assert(herr.result.tools.length >= 14); ok('MCP lista ' + herr.result.tools.length + ' herramientas');
  const yo = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: herr.result.tools.find(t => /quien/i.test(t.name)).name, arguments: {} } });
  assert(JSON.stringify(yo.result).includes(ADMIN), JSON.stringify(yo)); ok('MCP quién soy');
  const lps = await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: herr.result.tools.find(t => /proyectos/i.test(t.name)).name, arguments: {} } });
  assert(JSON.stringify(lps.result).includes('Proyecto Prueba')); ok('MCP lista proyectos');

  // editar, aprobar y asignar a sprint: solo administrador o líder del proyecto
  let rpc = 10;
  const herramienta = (k, name, args) => fetch(base + '/mcp/' + k, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } }) }).then(x => x.json()).then(x => ({ error: !!x.result.isError, texto: x.result.content[0].text }));
  assert((await c2.api('saveMiembro', { proyectoId: pid, email: 'dev@empresa.com', rolProyecto: 'Equipo' })).ok);
  const dv = cliente(base); await dv.form('/ingresar', { email: 'dev@empresa.com', clave: 'ClaveDelDev#123' });
  const llaveDev = (JSON.stringify((await dv.api('conectorCrearLlave', { nombre: 'dev' })).data).match(/spk_[0-9a-f]{64}/) || [])[0];
  assert(llaveDev);
  let t = await herramienta(llaveDev, 'crear_sprint', { proyecto: pid });
  assert(t.error && /administrador o el líder/.test(t.texto), t.texto); ok('MCP: miembro no puede crear sprints');
  t = await herramienta(llave, 'crear_sprint', { proyecto: pid, objetivo: 'Primer entregable' });
  assert(!t.error && /Sprint 1 creado/.test(t.texto) && /01\/12\/2026/.test(t.texto), t.texto); ok('MCP: líder crea sprint');
  t = await herramienta(llave, 'crear_sprint', { proyecto: pid, inicio: '2026-12-03', fin: '2026-12-10' });
  assert(t.error && /se cruzan/.test(t.texto), t.texto); ok('MCP: no crea sprints con fechas cruzadas');
  t = await herramienta(llave, 'crear_sprint', { proyecto: pid, nombre: 'Sprint Navidad' });
  assert(!t.error && /Sprint Navidad creado/.test(t.texto), t.texto); ok('MCP: crea el siguiente sprint a continuación');
  assert((await c2.api('generarSprints', { proyectoId: pid })).ok);
  t = await herramienta(llaveDev, 'crear_historia', { proyecto: pid, titulo: 'Exportar reporte de ventas' });
  assert(!t.error && /borrador/.test(t.texto), t.texto); ok('MCP: miembro crea borrador');
  t = await herramienta(llaveDev, 'aprobar_historia', { proyecto: pid, historia: 'Exportar reporte' });
  assert(t.error && /administrador o el líder/.test(t.texto), t.texto); ok('MCP: miembro no puede aprobar');
  t = await herramienta(llaveDev, 'editar_historia', { proyecto: pid, historia: 'Exportar reporte', puntos: 3 });
  assert(t.error && /administrador o el líder/.test(t.texto), t.texto); ok('MCP: miembro no puede editar');
  t = await herramienta(llave, 'aprobar_historia', { proyecto: pid, historia: 'Exportar reporte' });
  assert(!t.error && /aprobada/.test(t.texto), t.texto); ok('MCP: líder aprueba historia');
  t = await herramienta(llave, 'asignar_a_sprint', { proyecto: pid, historia: 'Exportar reporte', sprint: '1' });
  assert(t.error && /no está lista/.test(t.texto), t.texto); ok('MCP: no asigna una historia sin estimar');
  t = await herramienta(llave, 'editar_historia', { proyecto: pid, historia: 'Exportar reporte', puntos: 3, criterios: 'Descarga en Excel', responsable: 'Dev Uno' });
  assert(!t.error && /Lista/.test(t.texto), t.texto); ok('MCP: líder edita historia');
  t = await herramienta(llaveDev, 'asignar_a_sprint', { proyecto: pid, historia: 'Exportar reporte', sprint: '1' });
  assert(t.error && /administrador o el líder/.test(t.texto), t.texto); ok('MCP: miembro no puede asignar a sprint');
  t = await herramienta(llave, 'asignar_a_sprint', { proyecto: pid, historia: 'Exportar reporte', sprint: 'Sprint 1' });
  assert(!t.error && /asignada a Sprint 1/.test(t.texto), t.texto); ok('MCP: líder asigna a sprint');
  t = await herramienta(llave, 'asignar_a_sprint', { proyecto: pid, historia: 'Exportar reporte', sprint: 'backlog' });
  assert(!t.error && /volvió al backlog/.test(t.texto), t.texto); ok('MCP: líder devuelve al backlog');
  assert.equal((await fetch(base + '/mcp/spk_' + '0'.repeat(64), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: herr.result.tools[0].name, arguments: {} } }) }).then(x => x.json())).result.isError, true); ok('MCP rechaza llave falsa');

  // exportar
  const x = await c2('/exportar.xlsx');
  assert.equal(x.status, 200); assert((await x.arrayBuffer()).byteLength > 5000); ok('exportar a Excel');
  assert.equal((await cliente(base)('/exportar.xlsx')).status, 302); ok('exportar exige sesión');
  const d2 = cliente(base); await d2.form('/ingresar', { email: 'dev@empresa.com', clave: 'ClaveDelDev#123' });
  assert.equal((await d2('/exportar.xlsx')).status, 403); ok('exportar solo para administradores');

  // tareas programadas
  const hechas = tareasPendientes(ctx, new Date('2026-12-02T20:00:00Z'));
  assert.deepEqual(hechas.sort(), ['acuerdos', 'avisoSM', 'limpiezaAdjuntos', 'recordatorio', 'respaldo', 'resumenDiario', 'snapshot']); ok('tareas del día: ' + hechas.join(', '));
  assert.deepEqual(tareasPendientes(ctx, new Date('2026-12-02T20:30:00Z')), []); ok('no repite tareas el mismo día');
  assert(fs.existsSync(path.join(DIR, 'respaldos', 'myway-2026-12-02.db'))); ok('respaldo diario creado');

  // restablecer contraseña del admin (una vez por valor de ADMIN_RESET)
  s.close(); ctx.almacen.cerrar();
  const { iniciar: ini2 } = require('../server');
  let cx = ini2({ datos: DIR, admin: ADMIN, claveInicial: CLAVE, url: 'https://myway.test', adminReset: 'uno' });
  const cr = cx.almacen.db.prepare('SELECT debe_cambiar FROM credenciales WHERE email = ?').get(ADMIN);
  assert.equal(cr.debe_cambiar, 1); cx.almacen.cerrar();
  cx = ini2({ datos: DIR, admin: ADMIN, claveInicial: CLAVE, url: 'https://myway.test', adminReset: 'uno' });
  cx.almacen.db.prepare('UPDATE credenciales SET debe_cambiar = 0 WHERE email = ?').run(ADMIN); cx.almacen.cerrar();
  cx = ini2({ datos: DIR, admin: ADMIN, claveInicial: CLAVE, url: 'https://myway.test', adminReset: 'uno' });
  assert.equal(cx.almacen.db.prepare('SELECT debe_cambiar FROM credenciales WHERE email = ?').get(ADMIN).debe_cambiar, 0); cx.almacen.cerrar();
  ok('ADMIN_RESET restablece una sola vez');
  ({ ctx, s, base } = await arrancar());

  // eliminar un usuario borra sus llaves del conector: la dirección deja de funcionar
  const c4 = cliente(base); await c4.form('/ingresar', { email: ADMIN, clave: CLAVE });
  assert((await c4.api('eliminarUsuario', { email: 'dev@empresa.com', forzar: true })).ok);
  const tras = await herramienta(llaveDev, 'listar_proyectos', {}).catch(() => ({ error: true, texto: '' }));
  assert(tras.error, 'la llave sigue activa: ' + JSON.stringify(tras).substring(0, 200));
  ok('al eliminar un usuario, su llave del conector deja de funcionar');

  // salir
  const c3 = cliente(base); await c3.form('/ingresar', { email: ADMIN, clave: CLAVE }); await c3('/salir');
  assert.equal((await c3.api('bootstrap')).ok, false); ok('salir cierra la sesión');

  s.close(); ctx.almacen.cerrar();
  console.log(`\nServidor: ${n} pruebas OK`);
  process.exit(0);
})().catch(e => { console.error('FALLÓ:', e); process.exit(1); });
