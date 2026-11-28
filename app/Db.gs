/**
 * =====================================================================
 *  Capa de datos (Repositorio sobre Google Sheets)
 * =====================================================================
 *  - Toda lectura/escritura del sistema pasa por aquí. Si algún día se
 *    migra a Supabase/MySQL, solo se reemplaza este archivo.
 *  - Lecturas en bloque (getValues) + memo por ejecución + CacheService
 *    para catálogos pequeños.
 *  - Escrituras bajo LockService (sin choques entre usuarios) y con
 *    registro de auditoría campo por campo.
 * =====================================================================
 */

const Db = (function () {
  let _ss = null;
  const _memo = {};          // memo por ejecución: tabla -> array de objetos
  let _auditBuffer = [];     // filas de auditoría pendientes de escribir

  // ------------------------------------------------------------ helpers
  function ss() {
    if (_ss) return _ss;
    const id = PropertiesService.getScriptProperties().getProperty(APP.PROP_SPREADSHEET_ID);
    _ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
    if (!_ss) throw new Error('No se encontró la hoja de cálculo. Ejecuta setup() desde el editor.');
    return _ss;
  }

  function def(table) {
    const d = SCHEMA[table];
    if (!d) throw new Error('Tabla desconocida: ' + table);
    return d;
  }

  function sheet(table) {
    const sh = ss().getSheetByName(table);
    if (!sh) throw new Error('No existe la hoja "' + table + '". Ejecuta setup().');
    return sh;
  }

  function colNames(table) { return def(table).cols.map(function (c) { return c[0]; }); }

  function fmtDate(d) { return Utilities.formatDate(d, APP.TZ, 'yyyy-MM-dd'); }
  function fmtDateTime(d) { return Utilities.formatDate(d, APP.TZ, "yyyy-MM-dd'T'HH:mm:ss"); }

  /** Celda -> valor JS serializable (lo que viaja al navegador). */
  function fromCell(v, type) {
    if (v === '' || v === null || v === undefined) {
      return type === 'bool' ? false : (type === 'number' ? null : '');
    }
    switch (type) {
      case 'date':
        if (v instanceof Date) return fmtDate(v);
        return String(v).substring(0, 10);
      case 'datetime':
        if (v instanceof Date) return fmtDateTime(v);
        return String(v);
      case 'number': {
        const n = Number(v);
        return isNaN(n) ? null : n;
      }
      case 'bool':
        return v === true || v === 'TRUE' || v === 'true' || v === 1;
      default:
        return v instanceof Date ? fmtDate(v) : String(v);
    }
  }

  /** Valor JS -> celda. */
  function toCell(v, type) {
    if (v === undefined || v === null || v === '') return type === 'bool' ? false : '';
    switch (type) {
      case 'date': {
        if (v instanceof Date) return v;
        const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!m) throw new Error('Fecha inválida: ' + v + ' (formato esperado aaaa-mm-dd)');
        const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        if (dt.getMonth() !== Number(m[2]) - 1 || dt.getDate() !== Number(m[3])) throw new Error('Fecha inexistente: ' + v);
        return dt;
      }
      case 'datetime':
        return v instanceof Date ? v : new Date(v);
      case 'number': {
        const n = Number(v);
        if (isNaN(n)) throw new Error('Número inválido: ' + v);
        return n;
      }
      case 'bool':
        return v === true || v === 'true' || v === 'TRUE' || v === 1 || v === 'on';
      default: {
        const s = String(v);
        // Evita inyección de fórmulas
        return /^[=+\-@]/.test(s) ? "'" + s : s;
      }
    }
  }

  function rowToObj(row, cols) {
    const o = {};
    for (let i = 0; i < cols.length; i++) o[cols[i][0]] = fromCell(row[i], cols[i][1]);
    return o;
  }

  function objToRow(obj, cols) {
    return cols.map(function (c) { return toCell(obj[c[0]], c[1]); });
  }

  function cacheKey(table) { return 'T_' + table; }

  function invalidate(table) {
    delete _memo[table];
    if (def(table).cache) {
      try { CacheService.getScriptCache().remove(cacheKey(table)); } catch (e) { /* noop */ }
    }
  }

  function withLock(fn) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(APP.LOCK_MS)) {
      throw new Error('El sistema está ocupado guardando cambios de otro usuario. Intenta de nuevo en unos segundos.');
    }
    try {
      const r = fn();
      flushAudit();
      SpreadsheetApp.flush();
      return r;
    } finally {
      lock.releaseLock();
    }
  }

  function nextId(table) {
    const d = def(table);
    const props = PropertiesService.getScriptProperties();
    const k = 'SEQ_' + table;
    const n = Number(props.getProperty(k) || '0') + 1;
    props.setProperty(k, String(n));
    return d.prefix + '-' + ('0000' + n).slice(-Math.max(4, String(n).length));
  }

  function audit(table, id, accion, campo, antes, despues) {
    if (SIN_AUDITORIA.indexOf(table) >= 0) return;
    _auditBuffer.push([
      new Date(), Auth.email() || '(sistema)', table, String(id || ''), accion,
      campo || '', antes === undefined ? '' : String(antes).substring(0, 500),
      despues === undefined ? '' : String(despues).substring(0, 500)
    ]);
  }

  function flushAudit() {
    if (!_auditBuffer.length) return;
    const sh = sheet('Auditoria');
    sh.getRange(sh.getLastRow() + 1, 1, _auditBuffer.length, _auditBuffer[0].length)
      .setValues(_auditBuffer);
    _auditBuffer = [];
  }

  // ------------------------------------------------------------ lectura
  function all(table) {
    if (_memo[table]) return _memo[table];
    const d = def(table);
    if (d.cache) {
      try {
        const c = CacheService.getScriptCache().get(cacheKey(table));
        if (c) { _memo[table] = JSON.parse(c); return _memo[table]; }
      } catch (e) { /* noop */ }
    }
    const sh = sheet(table);
    const last = sh.getLastRow();
    const rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, d.cols.length).getValues();
    const data = [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][0] === '' && rows[i].join('') === '') continue; // fila vacía
      data.push(rowToObj(rows[i], d.cols));
    }
    _memo[table] = data;
    if (d.cache) {
      try {
        const json = JSON.stringify(data);
        if (json.length < 90000) CacheService.getScriptCache().put(cacheKey(table), json, APP.CACHE_SEG);
      } catch (e) { /* noop */ }
    }
    return data;
  }

  /** Filtra por igualdad de campos: Db.where('Miembros', {proyectoId: 'PRY-0001'}) */
  function where(table, criteria) {
    const keys = Object.keys(criteria || {});
    return all(table).filter(function (r) {
      for (let i = 0; i < keys.length; i++) if (r[keys[i]] !== criteria[keys[i]]) return false;
      return true;
    });
  }

  function get(table, id) {
    const k = def(table).key;
    const norm = k === 'email' ? String(id).toLowerCase() : id;
    const list = all(table);
    for (let i = 0; i < list.length; i++) {
      const v = k === 'email' ? String(list[i][k]).toLowerCase() : list[i][k];
      if (v === norm) return list[i];
    }
    return null;
  }

  // ------------------------------------------------------------ escritura (llamar dentro de tx)
  function _insert(table, obj) {
    const d = def(table);
    const rec = {};
    d.cols.forEach(function (c) { rec[c[0]] = obj[c[0]] === undefined ? '' : obj[c[0]]; });
    if (d.prefix && !rec.id) rec.id = nextId(table);
    if (d.key === 'email') rec.email = String(rec.email || '').trim().toLowerCase();
    if (colNames(table).indexOf('creado') >= 0 && !rec.creado) rec.creado = new Date();
    if (d.key && get(table, rec[d.key])) throw new Error('Ya existe un registro con ' + d.key + ' = ' + rec[d.key]);
    const sh = sheet(table);
    sh.getRange(sh.getLastRow() + 1, 1, 1, d.cols.length).setValues([objToRow(rec, d.cols)]);
    audit(table, d.key ? rec[d.key] : '', 'CREAR');
    invalidate(table);
    return d.key ? get(table, rec[d.key]) : rec;
  }

  function _insertMany(table, objs) {
    if (!objs.length) return [];
    const d = def(table);
    const rows = objs.map(function (obj) {
      const rec = {};
      d.cols.forEach(function (c) { rec[c[0]] = obj[c[0]] === undefined ? '' : obj[c[0]]; });
      if (d.prefix && !rec.id) rec.id = nextId(table);
      if (colNames(table).indexOf('creado') >= 0 && !rec.creado) rec.creado = new Date();
      audit(table, d.key ? rec[d.key] : '', 'CREAR');
      return objToRow(rec, d.cols);
    });
    const sh = sheet(table);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, d.cols.length).setValues(rows);
    invalidate(table);
    return rows.length;
  }

  function _update(table, id, patch) {
    const d = def(table);
    if (!d.key) throw new Error('La tabla ' + table + ' no admite actualizaciones');
    const sh = sheet(table);
    const keyIdx = colNames(table).indexOf(d.key);
    const last = sh.getLastRow();
    if (last < 2) throw new Error('Registro no encontrado: ' + id);
    const keys = sh.getRange(2, keyIdx + 1, last - 1, 1).getValues();
    const target = d.key === 'email' ? String(id).toLowerCase() : String(id);
    let rowNum = -1;
    for (let i = 0; i < keys.length; i++) {
      const v = d.key === 'email' ? String(keys[i][0]).toLowerCase() : String(keys[i][0]);
      if (v === target) { rowNum = i + 2; break; }
    }
    if (rowNum < 0) throw new Error('Registro no encontrado: ' + id);
    const range = sh.getRange(rowNum, 1, 1, d.cols.length);
    const current = rowToObj(range.getValues()[0], d.cols);
    const next = Object.assign({}, current);
    let changed = false;
    Object.keys(patch).forEach(function (k) {
      if (k === d.key || colNames(table).indexOf(k) < 0) return;
      const type = d.cols[colNames(table).indexOf(k)][1];
      const before = current[k];
      const after = fromCell(toCell(patch[k], type), type);
      if (String(before) !== String(after)) {
        next[k] = patch[k];
        changed = true;
        if (k !== 'actualizado') audit(table, id, 'MODIFICAR', k, before, after);
      }
    });
    if (!changed) return current;
    if (colNames(table).indexOf('actualizado') >= 0) next.actualizado = new Date();
    range.setValues([objToRow(next, d.cols)]);
    invalidate(table);
    return get(table, id);
  }

  function _remove(table, id) {
    const d = def(table);
    const sh = sheet(table);
    const keyIdx = colNames(table).indexOf(d.key);
    const last = sh.getLastRow();
    if (last < 2) return false;
    const keys = sh.getRange(2, keyIdx + 1, last - 1, 1).getValues();
    for (let i = keys.length - 1; i >= 0; i--) {
      if (String(keys[i][0]) === String(id)) {
        sh.deleteRow(i + 2);
        audit(table, id, 'ELIMINAR');
        invalidate(table);
        return true;
      }
    }
    return false;
  }

  function _append(table, obj) {
    const d = def(table);
    const sh = sheet(table);
    sh.getRange(sh.getLastRow() + 1, 1, 1, d.cols.length).setValues([objToRow(obj, d.cols)]);
  }

  /**
   * Transacción: ejecuta fn con el lock tomado. Dentro usa tx.insert / tx.update.
   *   Db.tx(function (tx) { tx.insert('Proyectos', {...}); });
   */
  function tx(fn) {
    return withLock(function () {
      return fn({ insert: _insert, insertMany: _insertMany, update: _update, remove: _remove, append: _append });
    });
  }

  /** Reinicia el memo por ejecución (Apps Script ya lo hace; sirve para pruebas). */
  function _reset() { Object.keys(_memo).forEach(function (k) { delete _memo[k]; }); _auditBuffer = []; }

  return {
    _reset: _reset, ss: ss, sheet: sheet, all: all, where: where, get: get, tx: tx,
    invalidate: invalidate, colNames: colNames, fmtDate: fmtDate
  };
})();
