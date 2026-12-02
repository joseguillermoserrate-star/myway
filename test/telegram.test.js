'use strict';
/* Avisos en Telegram con un servidor de Telegram simulado (https local). */
const fs = require('fs'), os = require('os'), path = require('path'), https = require('https'), assert = require('assert');
const { execFileSync } = require('child_process');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'myway-tg-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-days', '1',
  '-keyout', path.join(DIR, 'k.pem'), '-out', path.join(DIR, 'c.pem')], { stdio: 'ignore' });
const TOKEN = '123456:ABCdef_prueba';
// El Telegram simulado corre en otro proceso: la app hace sus llamadas HTTP de forma síncrona
const SRV = `const fs=require('fs'),https=require('https');const [k,c,T,LOG]=process.argv.slice(1);let falla=false;
https.createServer({key:fs.readFileSync(k),cert:fs.readFileSync(c)},(req,res)=>{let b='';req.on('data',d=>b+=d);req.on('end',()=>{
const m=req.url.match(/^\\/bot([^/]+)\\/(\\w+)$/);res.setHeader('Content-Type','application/json');
if(req.url==='/falla-formato'){falla=true;return res.end('{}')}if(req.url==='/normal'){falla=false;return res.end('{}')}
if(!m||m[1]!==T){res.statusCode=401;return res.end('{"ok":false,"description":"Unauthorized"}')}
const q=JSON.parse(b||'{}');
if(m[2]==='getUpdates')return res.end(JSON.stringify({ok:true,result:[{update_id:1,message:{chat:{id:-1009876543210,title:'Equipo MyWay',type:'supergroup'},text:'hola'}},{update_id:2,message:{chat:{id:555,first_name:'Ana',type:'private'},text:'hola'}}]}));
if(m[2]==='sendMessage'){if(q.parse_mode&&falla){res.statusCode=400;return res.end(JSON.stringify({ok:false,description:"Bad Request: can't parse entities"}))}
if(String(q.chat_id)==='-100111'){res.statusCode=400;return res.end('{"ok":false,"description":"Bad Request: chat not found"}')}
fs.appendFileSync(LOG,JSON.stringify(q)+'\\n');return res.end('{"ok":true,"result":{}}')}
res.statusCode=404;res.end('{"ok":false}')})}).listen(0,function(){console.log(this.address().port)});`;
const LOG = path.join(DIR, 'tg.log');
fs.writeFileSync(LOG, '');
const recibidosLeer = () => fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const { spawn } = require('child_process');
const tgProc = spawn(process.execPath, ['-e', SRV, path.join(DIR, 'k.pem'), path.join(DIR, 'c.pem'), TOKEN, LOG], { stdio: ['ignore', 'pipe', 'inherit'] });
const ctl = (puerto, ruta) => execFileSync(process.execPath, ['-e', `require('https').get('https://127.0.0.1:${puerto}${ruta}',{rejectUnauthorized:false},r=>r.resume().on('end',()=>process.exit(0)))`]);

let n = 0; const ok = m => console.log('  ✓', m, ++n && '');
tgProc.stdout.once('data', async d => {
  const puerto = Number(String(d).trim());
  try {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    process.env.TELEGRAM_API = 'https://127.0.0.1:' + puerto;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // solo para el certificado de prueba
    const { iniciar } = require('../server');
    const ADMIN = 'admin@empresa.com';
    const ctx = iniciar({ datos: DIR, admin: ADMIN, claveInicial: 'ClaveInicial#2026', url: 'https://myway.test' });
    const api = (a, p) => ctx.entorno.api(ADMIN, a, p);

    assert.equal(api('bootstrap').data.catalogos.telegram, true); ok('la app sabe que el bot está configurado');
    const pr = api('saveProyecto', { proyecto: { tipo: 'TRADICIONAL', nombre: 'Proyecto TG', responsableEmail: ADMIN, fechaInicio: '2026-12-01', fechaFinPlan: '2027-02-26' } });
    assert(pr.ok, JSON.stringify(pr)); const id = pr.data.id;
    assert.equal(api('probarChat', { proyectoId: id }).ok, false); ok('sin chat configurado avisa que falta');
    const det = api('telegramDetectar', { proyectoId: id });
    assert(det.ok && det.data.chats.length === 1 && det.data.chats[0].id === '-1009876543210' && det.data.chats[0].titulo === 'Equipo MyWay', JSON.stringify(det)); ok('detecta el grupo e ignora chats privados');
    assert.equal(api('saveProyecto', { proyecto: Object.assign({}, api('getProyecto', { id }).data.proyecto, { telegramChatId: 'hola' }) }).ok, false); ok('valida el ID del chat');
    const g = api('saveProyecto', { proyecto: Object.assign({}, api('getProyecto', { id }).data.proyecto, { telegramChatId: '-1009876543210' }) });
    assert(g.ok, JSON.stringify(g)); ok('guarda el grupo en el proyecto');
    const pb = api('probarChat', { proyectoId: id });
    assert(pb.ok && pb.data.enviados[0] === 'Telegram', JSON.stringify(pb));
    const recibidos = recibidosLeer();
    assert.equal(recibidos[0].chat_id, '-1009876543210'); assert(/Proyecto TG/.test(recibidos[0].text) && recibidos[0].parse_mode === 'Markdown'); ok('mensaje de prueba llega al grupo');
    // Alerta de semáforo: una actividad sin fase (se crea "General"), línea base y foto diaria
    const act = api('saveActividad', { proyectoId: id, nombre: 'Diseño', fechaInicioPlan: '2026-12-01', fechaFinPlan: '2026-12-31' });
    assert(act.ok, JSON.stringify(act)); ok('se crea una actividad sin elegir fase');
    assert(api('getCronograma', { proyectoId: id }).data.fases.some(f => f.nombre === 'General')); ok('si no hay fases, se crea la fase General');
    assert(api('congelarLineaBase', { proyectoId: id }).ok);
    ctx.entorno.ejecutar('', a => a.snapshotDiario());
    const antesSem = recibidosLeer().length;
    const actual = ctx.almacen.getProp('SEMAFORO_' + id);
    assert(actual, 'debería registrar el color');
    assert.equal(recibidosLeer().length, antesSem); ok('la primera medición del semáforo no envía mensaje');
    ctx.almacen.setProp('SEMAFORO_' + id, actual === 'verde' ? 'rojo' : 'verde');
    assert.equal(ctx.entorno.ejecutar('', a => a.alertaSemaforos_([a.Db.get('Proyectos', id)])), 1);
    const msgSem = recibidosLeer().pop();
    assert(/Proyecto TG\*? pasó de/.test(msgSem.text) && /myway\.test\/\?p=/.test(msgSem.text), msgSem.text); ok('cuando cambia el color, avisa al grupo con el enlace al dashboard');
    assert.equal(ctx.entorno.ejecutar('', a => a.alertaSemaforos_([a.Db.get('Proyectos', id)])), 0); ok('sin cambio de color no vuelve a avisar');
    ctl(puerto, '/falla-formato');
    assert(api('probarChat', { proyectoId: id }).ok); const r2 = recibidosLeer(); const ult = r2[r2.length - 1]; assert(!ult.parse_mode && !/\*/.test(ult.text)); ok('si el formato falla, reenvía como texto simple');
    ctl(puerto, '/normal');
    api('saveProyecto', { proyecto: Object.assign({}, api('getProyecto', { id }).data.proyecto, { telegramChatId: '-100111' }) });
    const malo = api('probarChat', { proyectoId: id });
    assert(!malo.ok && /chat not found/.test(malo.error), JSON.stringify(malo)); ok('error claro si el bot no está en el grupo');
    // Evento real: iniciar un sprint publica en el grupo
    const ps = api('saveProyecto', { proyecto: { tipo: 'SCRUM', nombre: 'Scrum TG', responsableEmail: ADMIN, fechaInicio: '2026-12-01', fechaFinPlan: '2027-01-29', duracionSprintDias: 5, telegramChatId: '-1009876543210' } }).data.id;
    const h = api('saveHistoria', { proyectoId: ps, titulo: 'Historia uno', criterios: 'Funciona', puntos: 3 }).data.historia;
    const sp = api('generarSprints', { proyectoId: ps }).data[0];
    assert(api('asignarHistoriaSprint', { historiaId: h.id, sprintId: sp.id }).ok);
    const ini = api('iniciarSprint', { id: sp.id, objetivo: 'Primer incremento' });
    assert(ini.ok, JSON.stringify(ini));
    assert(recibidosLeer().some(m => /inició Sprint 1/.test(m.text) && /Scrum TG/.test(m.text))); ok('el inicio de sprint llega al grupo de Telegram');
    const notif = ctx.almacen.hojas.Notificaciones.data.slice(1).filter(r => r[1] === 'TELEGRAM');
    assert(notif.length >= 1); ok('los avisos quedan en la bitácora de notificaciones');
    ctx.almacen.cerrar();
    console.log(`\nTelegram: ${n} pruebas OK`);
    tgProc.kill(); process.exit(0);
  } catch (e) { console.error('FALLÓ:', e); tgProc.kill(); process.exit(1); }
});
