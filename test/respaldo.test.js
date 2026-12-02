'use strict';
/* Respaldo externo cifrado con un almacenamiento S3 simulado. */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert'), crypto = require('crypto');
const RE = require('../runtime/respaldoExterno');
let n = 0; const ok = m => console.log('  ✓', m, ++n && '');

(async () => {
  try {
    const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'myway-bk-'));
    fs.mkdirSync(path.join(datos, 'adjuntos')); fs.mkdirSync(path.join(datos, 'avatares')); fs.mkdirSync(path.join(datos, 'respaldos'));
    const db = path.join(datos, 'respaldos', 'myway-2026-12-02.db');
    fs.writeFileSync(db, crypto.randomBytes(70000));
    fs.writeFileSync(path.join(datos, 'adjuntos', 'a1b2c3.pdf'), '%PDF-1.4 acta de cierre');
    fs.writeFileSync(path.join(datos, 'adjuntos', 'vacio.txt'), '');
    fs.writeFileSync(path.join(datos, 'avatares', 'ab12.jpg'), crypto.randomBytes(513));

    // S3 simulado: guarda lo que recibe por PUT
    const recibido = {};
    const srv = http.createServer((req, res) => {
      const trozos = []; req.on('data', d => trozos.push(d));
      req.on('end', () => { recibido.metodo = req.method; recibido.url = req.url; recibido.headers = req.headers; recibido.cuerpo = Buffer.concat(trozos); res.end(''); });
    }).listen(0);
    await new Promise(r => srv.once('listening', r));
    const cfg = RE.configDesdeEntorno({ RESPALDO_S3_URL: 'http://127.0.0.1:' + srv.address().port, RESPALDO_S3_BUCKET: 'mi-bucket',
      RESPALDO_S3_ACCESS_KEY: 'AKIAPRUEBA', RESPALDO_S3_SECRET_KEY: 'secreto', RESPALDO_CLAVE: 'una clave larga de prueba' });
    assert(cfg && cfg.region === 'auto' && cfg.prefijo === 'myway/'); ok('lee la configuración de las variables de entorno');
    assert.equal(RE.configDesdeEntorno({ RESPALDO_S3_URL: 'x' }), null); ok('sin todas las variables, el respaldo externo queda apagado');

    const props = {};
    const ctx = { op: { datos }, almacen: { setProp: (k, v) => { props[k] = v; } } };
    const est = await RE.respaldarExterno(ctx, '2026-12-02', db, cfg);
    assert(est.ok && est.archivos === 4, JSON.stringify(est)); ok('arma, cifra y sube el respaldo (base, adjuntos y fotos)');
    assert.equal(recibido.metodo, 'PUT'); assert.equal(recibido.url, '/mi-bucket/myway/myway-2026-12-02.mwbk');
    assert(/^AWS4-HMAC-SHA256 Credential=AKIAPRUEBA\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=content-length;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(recibido.headers.authorization)); ok('la subida va firmada (S3 v4)');
    assert(!recibido.cuerpo.includes(Buffer.from('acta de cierre')) && recibido.cuerpo.subarray(0, 5).toString() === 'MWBK1'); ok('lo que sale del servidor va cifrado');
    assert(!fs.existsSync(path.join(datos, 'respaldos', 'myway-2026-12-02.mwbk'))); ok('no deja la copia cifrada en el servidor');
    assert(JSON.parse(props.RESPALDO_EXTERNO).ok); ok('registra el resultado');

    const bajado = path.join(datos, 'bajado.mwbk'); fs.writeFileSync(bajado, recibido.cuerpo);
    const dest = path.join(datos, 'restaurado');
    const lista = await RE.restaurar(bajado, 'una clave larga de prueba', dest);
    assert.equal(lista.length, 4);
    assert(fs.readFileSync(path.join(dest, 'myway.db')).equals(fs.readFileSync(db)));
    assert.equal(fs.readFileSync(path.join(dest, 'adjuntos', 'a1b2c3.pdf'), 'utf8'), '%PDF-1.4 acta de cierre');
    assert(fs.readFileSync(path.join(dest, 'avatares', 'ab12.jpg')).equals(fs.readFileSync(path.join(datos, 'avatares', 'ab12.jpg')))); ok('se restaura completo y sin cambios');
    await assert.rejects(RE.restaurar(bajado, 'otra clave', path.join(datos, 'x'))); ok('con otra clave no se puede abrir');

    srv.close();
    const malo = Object.assign({}, cfg, { url: 'http://127.0.0.1:1' });
    const e2 = await RE.respaldarExterno(ctx, '2026-12-03', db, malo);
    assert(!e2.ok && e2.error && !JSON.stringify(props).includes('secreto')); ok('si el almacenamiento falla, lo registra sin exponer secretos');
    console.log('Respaldo externo: ' + n + ' pruebas OK');
  } catch (e) { console.error('FALLÓ:', e); process.exit(1); }
})();
