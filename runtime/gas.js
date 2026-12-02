'use strict';
/**
 * Entorno de ejecución de MyWay: corre los mismos archivos .gs de la app
 * (la lógica de negocio ya probada) con equivalentes de los servicios de
 * Apps Script respaldados por SQLite, correo SMTP y HTTP.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { libro } = require('./almacen');

const ORDEN = ['Config.gs', 'Calc.gs', 'Db.gs', 'Auth.gs', 'Validar.gs', 'Api.gs', 'Ajustes.gs', 'Tradicional.gs', 'Control.gs', 'Scrum.gs', 'Avisos.gs', 'Adjuntos.gs', 'Integraciones.gs', 'Conector.gs', 'Setup.gs', 'Code.gs'];

/**
 * opciones: { dirApp, almacen, adminEmail, urlPublica, correo: fn(o) | null, ahora: fn() | null }
 */
function crearEntorno(op) {
  let usuarioActual = '';
  const cache = new Map();
  const ss = libro(op.almacen);

  const servicios = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss, getActive: () => ss, openById: () => ss, flush() {},
      getUi: () => { throw new Error('Interfaz de hoja no disponible en el servidor.'); }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => op.almacen.getProp(k),
        setProperty: (k, v) => { op.almacen.setProp(k, v); },
        deleteProperty: k => { op.almacen.delProp(k); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => { const e = cache.get(k); if (!e) return null; if (e.vence < Date.now()) { cache.delete(k); return null; } return e.v; },
        put: (k, v, seg) => { cache.set(k, { v, vence: Date.now() + (seg || 600) * 1000 }); },
        remove: k => { cache.delete(k); }
      })
    },
    // Node procesa una operación a la vez: no hay escrituras simultáneas que bloquear
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    Session: {
      getActiveUser: () => ({ getEmail: () => usuarioActual }),
      getEffectiveUser: () => ({ getEmail: () => op.adminEmail || '' })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' }, Charset: { UTF_8: 'utf8' },
      computeDigest(alg, s) { return Array.from(crypto.createHash(alg || 'sha256').update(String(s), 'utf8').digest()).map(b => b > 127 ? b - 256 : b); },
      getUuid() { return crypto.randomUUID(); },
      sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(ms, 5000)); },
      formatDate(d, tz, fmt) {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day)
          .replace("'T'", 'T').replace('HH', p.hour === '24' ? '00' : p.hour).replace('mm', p.minute).replace('ss', p.second);
      }
    },
    UrlFetchApp: {
      /** Llamada HTTP síncrona (como en Apps Script), en un proceso aparte con tiempo límite. */
      fetch(url, o) {
        o = o || {};
        if (!/^https:\/\//.test(url)) throw new Error('Solo se permiten direcciones https.');
        const script = `const i=JSON.parse(require('fs').readFileSync(0,'utf8'));fetch(i.url,{method:i.method,headers:i.headers,body:i.body,signal:AbortSignal.timeout(15000)})
          .then(async r=>process.stdout.write(JSON.stringify({c:r.status,t:(await r.text()).slice(0,100000)})))
          .catch(e=>process.stdout.write(JSON.stringify({c:599,t:String(e.message)})))`;
        const headers = Object.assign({}, o.headers || {});
        if (o.contentType) headers['Content-Type'] = o.contentType;
        let r = { c: 599, t: 'sin respuesta' };
        try {
          r = JSON.parse(execFileSync(process.execPath, ['-e', script], {
            input: JSON.stringify({ url, method: (o.method || 'get').toUpperCase(), headers, body: o.payload }), timeout: 20000, maxBuffer: 2e6
          }).toString() || '{}');
        } catch (e) { r = { c: 599, t: String(e.message).slice(0, 200) }; }
        if (r.c >= 400 && !o.muteHttpExceptions) throw new Error('Error HTTP ' + r.c);
        return { getResponseCode: () => r.c, getContentText: () => r.t };
      }
    },
    MailApp: {
      sendEmail(o) {
        if (!op.correo) { console.log('[correo sin SMTP configurado]', o.to, '·', o.subject); return; }
        op.correo(o); // envío asíncrono; los errores se registran en el servidor
      }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput(s) { return { _s: s, setMimeType() { return this; }, getContent() { return this._s; } }; } },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' },
      createHtmlOutput(h) { return { _h: h, setTitle() { return this; }, getContent() { return this._h; } }; },
      createHtmlOutputFromFile(n) { const h = fs.readFileSync(path.join(op.dirApp, n + '.html'), 'utf8'); return { getContent: () => h }; },
      createTemplateFromFile() { return { evaluate() { return { setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode() { return this; } }; } }; }
    },
    // Las tareas programadas las ejecuta el propio servidor (ver programador en server.js)
    ScriptApp: {
      getProjectTriggers: () => [], deleteTrigger() {},
      newTrigger: () => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, nearMinute: () => b, inTimezone: () => b, create: () => b }; return b; },
      getService: () => ({ getUrl: () => op.urlPublica || '' })
    }
  };
  if (op.ahora) {
    const Real = Date;
    class FechaControlada extends Real { constructor(...a) { if (a.length) super(...a); else super(op.ahora()); } static now() { return op.ahora(); } }
    servicios.Date = FechaControlada;
  }

  const ctx = vm.createContext(servicios);
  const todos = fs.readdirSync(op.dirApp).filter(f => f.endsWith('.gs'));
  const archivos = ORDEN.filter(f => todos.includes(f)).concat(todos.filter(f => !ORDEN.includes(f)));
  const codigo = archivos.map(f => fs.readFileSync(path.join(op.dirApp, f), 'utf8')).join('\n;\n') +
    '\n;globalThis.__app = { api, setup, Db, Auth, APP, SCHEMA, ajuste_, snapshotDiario, recordatorioDaily, avisoDailySM, avisoAcuerdos, conectorEjecutar_, avisosPorToken, avisosCambiar, enlaceAvisos_, archivosAdjuntosVigentes, usuariosResumen_, resumenDiarioDe_, nombreUsuario_, alertaSemaforos_ };';
  vm.runInContext(codigo, ctx, { filename: 'myway.gs' });
  const app = ctx.__app;

  /**
   * Ejecuta fn con la identidad indicada. Si termina bien, guarda los cambios;
   * si falla (o la acción responde ok:false), los descarta.
   */
  function ejecutar(email, fn) {
    usuarioActual = String(email || '').toLowerCase();
    try {
      const r = fn(app);
      if (r && r.ok === false) op.almacen.descartar(); else op.almacen.guardar();
      return r;
    } catch (e) {
      op.almacen.descartar();
      throw e;
    } finally {
      usuarioActual = '';
    }
  }

  return {
    app,
    ejecutar,
    api: (email, accion, payload) => ejecutar(email, a => a.api(accion, payload)),
    /** Datos del usuario de la app (o null si no existe o está inactivo). */
    usuario: email => ejecutar(email, a => { a.Auth._reset(); a.Db._reset(); const u = a.Auth.user(); return u ? JSON.parse(JSON.stringify(u)) : null; }),
    esAdmin: email => ejecutar(email, a => { a.Auth._reset(); a.Db._reset(); return !!a.Auth.isAdmin(); }),
    inicializado: () => !!op.almacen.hojas.Usuarios
  };
}

module.exports = { crearEntorno };
