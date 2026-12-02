'use strict';
/**
 * Respaldo externo cifrado.
 *
 * Arma un .tar con la base del día, /data/adjuntos y /data/avatares, lo comprime (gzip),
 * lo cifra (AES-256-GCM, clave derivada de RESPALDO_CLAVE) y lo sube a un almacenamiento
 * compatible con S3 (Cloudflare R2, Backblaze B2, Wasabi, AWS S3...). Nada sale sin cifrar.
 *
 * Formato del archivo .mwbk:  "MWBK1" | sal (16) | iv (12) | datos cifrados | etiqueta GCM (16)
 * Para restaurar: node scripts/restaurar-respaldo.js <archivo.mwbk> <carpeta destino>   (pide la clave)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

const MAGIA = Buffer.from('MWBK1');

/** Configuración desde variables de entorno. null = no configurado. */
function configDesdeEntorno(env) {
  const e = env || process.env;
  if (!e.RESPALDO_S3_URL || !e.RESPALDO_S3_BUCKET || !e.RESPALDO_S3_ACCESS_KEY || !e.RESPALDO_S3_SECRET_KEY || !e.RESPALDO_CLAVE) return null;
  return {
    url: String(e.RESPALDO_S3_URL).replace(/\/+$/, ''),
    bucket: e.RESPALDO_S3_BUCKET,
    region: e.RESPALDO_S3_REGION || 'auto',
    accessKey: e.RESPALDO_S3_ACCESS_KEY,
    secretKey: e.RESPALDO_S3_SECRET_KEY,
    clave: e.RESPALDO_CLAVE,
    prefijo: (e.RESPALDO_S3_PREFIJO || 'myway/').replace(/^\/+/, '')
  };
}

// ------------------------------------------------------------------ tar (ustar)
function cabeceraTar(nombre, tamano, mtime) {
  const h = Buffer.alloc(512);
  const escribir = (txt, off, len) => h.write(String(txt), off, len, 'utf8');
  const octal = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  escribir(nombre.substring(0, 99), 0, 100);
  escribir(octal(0o644, 8), 100, 8);
  escribir(octal(0, 8), 108, 8);
  escribir(octal(0, 8), 116, 8);
  escribir(octal(tamano, 12), 124, 12);
  escribir(octal(Math.floor(mtime / 1000), 12), 136, 12);
  h.fill(' ', 148, 156);
  escribir('0', 156, 1);
  escribir('ustar\0', 257, 6);
  escribir('00', 263, 2);
  let suma = 0;
  for (let i = 0; i < 512; i++) suma += h[i];
  escribir(suma.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

/** Recorre una carpeta y devuelve [ruta relativa, ruta absoluta]. */
function listar(base, sub) {
  const dir = path.join(base, sub);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => !f.endsWith('.tmp')).map(f => [sub + '/' + f, path.join(dir, f)])
    .filter(([, abs]) => fs.statSync(abs).isFile());
}

async function* flujoTar(archivos) {
  for (const [nombre, abs] of archivos) {
    const st = fs.statSync(abs);
    yield cabeceraTar(nombre, st.size, st.mtimeMs);
    for await (const trozo of fs.createReadStream(abs)) yield trozo;
    const resto = st.size % 512;
    if (resto) yield Buffer.alloc(512 - resto);
  }
  yield Buffer.alloc(1024);
}

/** Respaldo local del día de las fotos de perfil, en .tar.gz (la base se copia aparte como .db). */
async function crearLocal({ datos, destino }) {
  const archivos = listar(datos, 'avatares');
  const tmp = destino + '.parcial';
  await pipeline(Readable.from(flujoTar(archivos)), zlib.createGzip(), fs.createWriteStream(tmp));
  fs.renameSync(tmp, destino);
  return { bytes: fs.statSync(destino).size, archivos: archivos.length };
}

/** Crea el archivo cifrado en `destino`. Devuelve su tamaño en bytes. */
async function crearArchivo({ datos, archivoDb, clave, destino }) {
  const archivos = [['myway.db', archivoDb]].concat(listar(datos, 'adjuntos'), listar(datos, 'avatares'));
  const sal = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const llave = crypto.scryptSync(String(clave), sal, 32);
  const cifra = crypto.createCipheriv('aes-256-gcm', llave, iv);
  const tmp = destino + '.parcial';
  const salida = fs.createWriteStream(tmp);
  salida.write(Buffer.concat([MAGIA, sal, iv]));
  await pipeline(Readable.from(flujoTar(archivos)), zlib.createGzip(), cifra, salida, { end: false }).catch(e => { salida.destroy(); throw e; });
  await new Promise((ok, mal) => salida.end(cifra.getAuthTag(), e => (e ? mal(e) : ok())));
  fs.renameSync(tmp, destino);
  return { bytes: fs.statSync(destino).size, archivos: archivos.length };
}

/** Descifra y extrae un .mwbk en `carpeta`. Devuelve la lista de archivos extraídos. */
async function restaurar(archivo, clave, carpeta) {
  if (/\.tar\.gz$/.test(archivo)) return extraer([fs.createReadStream(archivo), zlib.createGunzip()], carpeta);
  const fd = fs.openSync(archivo, 'r');
  const total = fs.fstatSync(fd).size;
  const cab = Buffer.alloc(MAGIA.length + 28), tag = Buffer.alloc(16);
  fs.readSync(fd, cab, 0, cab.length, 0);
  fs.readSync(fd, tag, 0, 16, total - 16);
  fs.closeSync(fd);
  if (!cab.subarray(0, MAGIA.length).equals(MAGIA)) throw new Error('No es un respaldo de MyWay.');
  const sal = cab.subarray(MAGIA.length, MAGIA.length + 16), iv = cab.subarray(MAGIA.length + 16);
  const descifra = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(String(clave), sal, 32), iv);
  descifra.setAuthTag(tag);
  return extraer([fs.createReadStream(archivo, { start: cab.length, end: total - 17 }), descifra, zlib.createGunzip()], carpeta);
}

/** Extrae un flujo tar en `carpeta` (rechaza rutas fuera de ella). */
async function extraer(etapas, carpeta) {
  fs.mkdirSync(carpeta, { recursive: true });
  const extraidos = [];
  let buf = Buffer.alloc(0), actual = null, falta = 0, relleno = 0;
  const lector = async function* (fuente) {
    for await (const trozo of fuente) {
      buf = Buffer.concat([buf, trozo]);
      for (;;) {
        if (actual) {
          const n = Math.min(falta, buf.length);
          if (n) { fs.writeSync(actual.fd, buf.subarray(0, n)); buf = buf.subarray(n); falta -= n; }
          if (falta > 0) break;
          fs.closeSync(actual.fd); extraidos.push(actual.nombre); actual = null;
        }
        if (relleno) { const n = Math.min(relleno, buf.length); buf = buf.subarray(n); relleno -= n; if (relleno) break; }
        if (buf.length < 512) break;
        const h = buf.subarray(0, 512); buf = buf.subarray(512);
        if (h.every(b => b === 0)) continue;
        const nombre = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
        const tamano = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
        const rel = path.normalize(nombre);
        if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Ruta no permitida en el respaldo: ' + nombre);
        const abs = path.join(carpeta, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        actual = { fd: fs.openSync(abs, 'w'), nombre: rel }; falta = tamano; relleno = (512 - (tamano % 512)) % 512;
        if (!falta) { fs.closeSync(actual.fd); extraidos.push(rel); actual = null; }
      }
    }
    yield Buffer.alloc(0);
  };
  await pipeline(...etapas, lector, async function (s) { for await (const _ of s) { /* fin */ } });
  return extraidos;
}

// ------------------------------------------------------------------ S3 (firma v4)
const hmac = (k, t) => crypto.createHmac('sha256', k).update(t).digest();
const sha256hex = t => crypto.createHash('sha256').update(t).digest('hex');
const codificar = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

function firmarPut(cfg, clave, tamano, ahora) {
  const u = new URL(cfg.url);
  const ruta = '/' + [cfg.bucket].concat(clave.split('/')).map(codificar).join('/');
  const fecha = (ahora || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = fecha.substring(0, 8);
  const headers = { host: u.host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': fecha, 'content-length': String(tamano) };
  const nombres = Object.keys(headers).sort();
  const canonica = ['PUT', (u.pathname.replace(/\/+$/, '') + ruta), '', nombres.map(n => n + ':' + headers[n] + '\n').join(''), nombres.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const alcance = dia + '/' + cfg.region + '/s3/aws4_request';
  const aFirmar = ['AWS4-HMAC-SHA256', fecha, alcance, sha256hex(canonica)].join('\n');
  const llave = hmac(hmac(hmac(hmac('AWS4' + cfg.secretKey, dia), cfg.region), 's3'), 'aws4_request');
  const firma = crypto.createHmac('sha256', llave).update(aFirmar).digest('hex');
  headers.authorization = 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKey + '/' + alcance + ', SignedHeaders=' + nombres.join(';') + ', Signature=' + firma;
  return { url: u.origin + u.pathname.replace(/\/+$/, '') + ruta, headers };
}

async function subir(cfg, archivo, clave) {
  const tamano = fs.statSync(archivo).size;
  const { url, headers } = firmarPut(cfg, clave, tamano);
  delete headers.host;
  const r = await fetch(url, { method: 'PUT', headers, body: Readable.toWeb(fs.createReadStream(archivo)), duplex: 'half' });
  if (!r.ok) throw new Error('El almacenamiento respondió ' + r.status + ': ' + (await r.text()).substring(0, 200));
  return tamano;
}

/**
 * Respaldo completo: arma, cifra, sube y borra la copia local cifrada.
 * Guarda el resultado en la propiedad RESPALDO_EXTERNO (se ve en /salud, sin secretos).
 */
async function respaldarExterno(ctx, fecha, archivoDb, cfg) {
  const conf = cfg || configDesdeEntorno();
  if (!conf) return null;
  const dir = path.join(ctx.op.datos, 'respaldos');
  const archivo = path.join(dir, `myway-${fecha}.mwbk`);
  const estado = { fecha, ok: false };
  try {
    const r = await crearArchivo({ datos: ctx.op.datos, archivoDb, clave: conf.clave, destino: archivo });
    await subir(conf, archivo, conf.prefijo + `myway-${fecha}.mwbk`);
    Object.assign(estado, { ok: true, bytes: r.bytes, archivos: r.archivos });
  } catch (e) {
    estado.error = String(e.message || e).substring(0, 300);
    console.error('Respaldo externo:', estado.error);
  } finally {
    try { fs.unlinkSync(archivo); } catch (e) { /* no quedó archivo */ }
    ctx.almacen.setProp('RESPALDO_EXTERNO', JSON.stringify(estado));
  }
  return estado;
}

module.exports = { configDesdeEntorno, crearLocal, crearArchivo, restaurar, firmarPut, subir, respaldarExterno };
