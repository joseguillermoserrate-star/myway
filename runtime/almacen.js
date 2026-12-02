'use strict';
/**
 * Almacén persistente de MyWay sobre SQLite (módulo node:sqlite, sin dependencias).
 *
 * La lógica de negocio (archivos .gs) trabaja con "hojas" en memoria, igual que en
 * Google Sheets. Este módulo las carga desde SQLite al iniciar y, al terminar cada
 * operación, guarda solo las filas que cambiaron (o descarta los cambios si la
 * operación falló). Todo en una transacción: o se guarda todo o nada.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function codificar(v) {
  if (v instanceof Date) return { $d: v.toISOString() };
  return v === undefined ? '' : v;
}
function decodificar(v) {
  if (v && typeof v === 'object' && v.$d) return new Date(v.$d);
  return v;
}

class Almacen {
  constructor(archivo) {
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    this.archivo = archivo;
    this.db = new DatabaseSync(archivo);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS hojas (nombre TEXT NOT NULL, fila INTEGER NOT NULL, datos TEXT NOT NULL, PRIMARY KEY (nombre, fila));
      CREATE TABLE IF NOT EXISTS hojas_lista (nombre TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS propiedades (clave TEXT PRIMARY KEY, valor TEXT);
      CREATE TABLE IF NOT EXISTS credenciales (email TEXT PRIMARY KEY, hash TEXT NOT NULL, sal TEXT NOT NULL, debe_cambiar INTEGER NOT NULL DEFAULT 0, actualizado TEXT);
      CREATE TABLE IF NOT EXISTS sesiones (id_hash TEXT PRIMARY KEY, email TEXT NOT NULL, creada TEXT NOT NULL, vence TEXT NOT NULL, ip TEXT);
      CREATE TABLE IF NOT EXISTS enlaces (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, vence TEXT NOT NULL, usado INTEGER NOT NULL DEFAULT 0, creado_por TEXT);
    `);
    this.hojas = {};   // nombre -> Hoja
    this.borradas = new Set();
    this._cargar();
  }

  _cargar() {
    const nombres = this.db.prepare('SELECT nombre FROM hojas_lista').all().map(r => r.nombre);
    nombres.forEach(n => { this.hojas[n] = new Hoja(n, this); });
    const filas = this.db.prepare('SELECT nombre, fila, datos FROM hojas ORDER BY nombre, fila').all();
    filas.forEach(r => {
      const h = this.hojas[r.nombre];
      if (h) h.data[r.fila] = JSON.parse(r.datos).map(decodificar);
    });
    Object.values(this.hojas).forEach(h => { for (let i = 0; i < h.data.length; i++) if (!h.data[i]) h.data[i] = []; h.limpiar(); });
  }

  /** Recarga desde el disco las hojas con cambios sin guardar (deshacer). */
  descartar() {
    const sucias = Object.values(this.hojas).filter(h => h.sucia());
    const nuevas = sucias.filter(h => h.nueva).map(h => h.nombre);
    nuevas.forEach(n => delete this.hojas[n]);
    this.borradas.forEach(n => { if (!this.hojas[n]) this.hojas[n] = new Hoja(n, this); });
    const recargar = new Set(sucias.filter(h => !h.nueva).map(h => h.nombre).concat([...this.borradas]));
    this.borradas.clear();
    if (!recargar.size) return;
    const st = this.db.prepare('SELECT fila, datos FROM hojas WHERE nombre = ? ORDER BY fila');
    recargar.forEach(n => {
      const h = this.hojas[n];
      h.data = [];
      st.all(n).forEach(r => { h.data[r.fila] = JSON.parse(r.datos).map(decodificar); });
      for (let i = 0; i < h.data.length; i++) if (!h.data[i]) h.data[i] = [];
      h.limpiar();
    });
  }

  /** Guarda en una transacción todos los cambios pendientes. */
  guardar() {
    const sucias = Object.values(this.hojas).filter(h => h.sucia());
    if (!sucias.length && !this.borradas.size) return 0;
    const upsert = this.db.prepare('INSERT INTO hojas (nombre, fila, datos) VALUES (?, ?, ?) ON CONFLICT(nombre, fila) DO UPDATE SET datos = excluded.datos');
    const borrarDesde = this.db.prepare('DELETE FROM hojas WHERE nombre = ? AND fila >= ?');
    const borrarTodo = this.db.prepare('DELETE FROM hojas WHERE nombre = ?');
    const alta = this.db.prepare('INSERT OR IGNORE INTO hojas_lista (nombre) VALUES (?)');
    const baja = this.db.prepare('DELETE FROM hojas_lista WHERE nombre = ?');
    let n = 0;
    this.db.exec('BEGIN');
    try {
      this.borradas.forEach(nom => { borrarTodo.run(nom); baja.run(nom); });
      sucias.forEach(h => {
        if (h.nueva) alta.run(h.nombre);
        const filas = h.reconstruir ? h.data.map((_, i) => i) : [...h.filasSucias];
        if (h.reconstruir) borrarTodo.run(h.nombre);
        filas.forEach(i => { if (i < h.data.length) { upsert.run(h.nombre, i, JSON.stringify((h.data[i] || []).map(codificar))); n++; } });
        if (!h.reconstruir) borrarDesde.run(h.nombre, h.data.length);
      });
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    sucias.forEach(h => h.limpiar());
    this.borradas.clear();
    return n;
  }

  // ---------------------------------------------------------- propiedades
  getProp(k) { const r = this.db.prepare('SELECT valor FROM propiedades WHERE clave = ?').get(k); return r ? r.valor : null; }
  setProp(k, v) { this.db.prepare('INSERT INTO propiedades (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').run(k, String(v)); }
  /**
   * Toma la marca clave=valor solo si nadie la tomó antes con ese valor. Es atómico en SQLite,
   * así que aunque corran dos procesos a la vez (por ejemplo durante un redespliegue) solo uno gana.
   */
  reclamar(k, v) {
    const r = this.db.prepare('INSERT INTO propiedades (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor WHERE propiedades.valor IS NOT excluded.valor').run(k, String(v));
    return Number(r.changes) > 0;
  }
  delProp(k) { this.db.prepare('DELETE FROM propiedades WHERE clave = ?').run(k); }

  /** Copia de seguridad consistente del archivo de base de datos. */
  respaldar(destino) {
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    if (fs.existsSync(destino)) fs.unlinkSync(destino);
    this.db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
    return destino;
  }

  cerrar() { this.db.close(); }
}

/** Emulación de una hoja de Google Sheets (lo que usa Db.gs). */
class Hoja {
  constructor(nombre, almacen, nueva) {
    this.nombre = nombre; this.almacen = almacen; this.data = [];
    this.nueva = !!nueva; this.reconstruir = !!nueva; this.filasSucias = new Set();
  }
  sucia() { return this.nueva || this.reconstruir || this.filasSucias.size > 0; }
  limpiar() { this.nueva = false; this.reconstruir = false; this.filasSucias.clear(); }
  getName() { return this.nombre; }
  getLastRow() { let n = this.data.length; while (n > 0 && (!this.data[n - 1] || this.data[n - 1].every(v => v === '' || v === undefined || v === null))) n--; return n; }
  getLastColumn() { return Math.max(0, ...this.data.map(r => (r || []).length)); }
  getMaxRows() { return Math.max(1000, this.data.length); }
  getRange(r, c, nr = 1, nc = 1) { return new Rango(this, r, c, nr, nc); }
  deleteRow(r) { this.data.splice(r - 1, 1); this.reconstruir = true; }
  setFrozenRows() {} setColumnWidth() {} autoResizeColumns() {} hideColumns() {} setTabColor() {}
  protect() {
    const p = { setDescription() { return p; }, setWarningOnly() { return p; }, addEditor() { return p; },
      removeEditors() { return p; }, getEditors() { return []; }, canDomainEdit() { return false; }, setDomainEdit() { return p; } };
    return p;
  }
}

class Rango {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const fila = this.sh.data[this.r - 1 + i] || [];
      const row = [];
      for (let j = 0; j < this.nc; j++) { const v = fila[this.c - 1 + j]; row.push(v === undefined || v === null ? '' : v); }
      out.push(row);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    if (vals.length !== this.nr || (vals[0] || []).length !== this.nc) throw new Error(`setValues: ${vals.length}x${(vals[0] || []).length} vs ${this.nr}x${this.nc}`);
    vals.forEach((row, i) => {
      const ri = this.r - 1 + i;
      while (this.sh.data.length <= ri) this.sh.data.push([]);
      const fila = this.sh.data[ri];
      row.forEach((v, j) => {
        // Igual que Sheets: el apóstrofo inicial solo marca "texto" y no se guarda
        if (typeof v === 'string' && v.startsWith("'")) v = v.substring(1);
        fila[this.c - 1 + j] = v;
      });
      this.sh.filasSucias.add(ri);
    });
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
  setNumberFormat() { return this; } setHorizontalAlignment() { return this; } setWrap() { return this; }
}

/** El "libro" de cálculo completo. */
function libro(almacen) {
  return {
    getId: () => 'MYWAY',
    getUrl: () => '',
    getSheetByName: n => almacen.hojas[n] || null,
    insertSheet: n => { almacen.borradas.delete(n); return (almacen.hojas[n] = new Hoja(n, almacen, true)); },
    getSheets: () => Object.values(almacen.hojas),
    deleteSheet: sh => { delete almacen.hojas[sh.nombre]; almacen.borradas.add(sh.nombre); },
    setSpreadsheetTimeZone() {}, setActiveSheet() {}, moveActiveSheet() {}, toast() {}
  };
}

module.exports = { Almacen, libro };
