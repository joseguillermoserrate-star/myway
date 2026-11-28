/**
 * =====================================================================
 *  AJUSTES — parámetros, roles y permisos, aprobadores por área
 * =====================================================================
 */

const ACCIONES_AJUSTES = {
  getAjustes: apiGetAjustes_,
  saveAjustes: apiSaveAjustes_,
  listRoles: apiListRoles_,
  saveRol: apiSaveRol_,
  listAreaAprobadores: apiListAreaAprobadores_,
  saveAreaAprobador: apiSaveAreaAprobador_,
  quitarAreaAprobador: apiQuitarAreaAprobador_,
  misAprobaciones: apiMisAprobaciones_
};

// ============================================================ parámetros
/** Valor de un parámetro (con su valor por defecto si no se configuró). */
function ajuste_(clave) {
  const def = AJUSTES_DEF.filter(function (a) { return a.clave === clave; })[0];
  if (!def) throw new Error('Parámetro desconocido: ' + clave);
  const reg = Db.get('Ajustes', clave);
  if (!reg || reg.valor === '') return def.defecto;
  if (def.tipo === 'number' || def.tipo === 'pct' || def.tipo === 'hora') return Number(reg.valor);
  if (def.tipo === 'bool') return reg.valor === 'true';
  return reg.valor;
}

function apiGetAjustes_() {
  Auth.requireUser();
  return {
    parametros: AJUSTES_DEF.map(function (a) { return Object.assign({}, a, { valor: ajuste_(a.clave) }); }),
    permisos: PERMISOS
  };
}

function apiSaveAjustes_(q) {
  Auth.requireAdmin();
  const valores = q.valores || {};
  const filas = [];
  AJUSTES_DEF.forEach(function (a) {
    if (!(a.clave in valores)) return;
    let v = valores[a.clave];
    if (a.tipo === 'number' || a.tipo === 'pct' || a.tipo === 'hora') {
      v = Number(v);
      if (isNaN(v)) throw new Error('"' + a.nombre + '" debe ser un número.');
      if (a.min != null && v < a.min) throw new Error('"' + a.nombre + '" debe ser al menos ' + a.min + '.');
      if (a.tipo === 'pct' && !(v >= 0 && v < 1)) throw new Error('"' + a.nombre + '" debe estar entre 0% y 99%.');
      if (a.tipo === 'hora' && !(v >= 0 && v <= 23)) throw new Error('"' + a.nombre + '" debe ser una hora entre 0 y 23.');
    } else if (a.tipo === 'bool') {
      v = v === true || v === 'true';
    } else if (a.tipo === 'texto') {
      v = String(v == null ? '' : v).trim().substring(0, 200);
      if (a.clave === 'seguridad.dominios' && v && !v.split(',').every(function (d) { return /^@?[a-z0-9.-]+\.[a-z]{2,}$/i.test(d.trim()); })) {
        throw new Error('Escribe los dominios separados por coma, por ejemplo: empresa.com, empresa.bo');
      }
      if (a.clave === 'conector.url' && v) {
        v = v.replace(/\/+$/, '');
        if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[\w\-\/]*)?$/i.test(v)) throw new Error('La dirección del conector debe empezar con https:// (por ejemplo https://mcp.tuempresa.com).');
      }
    } else if (a.tipo === 'dias') {
      v = String(v || '').split(',').filter(function (d) { return /^[1-7]$/.test(d); }).join(',');
      if (!v) throw new Error('Selecciona al menos un día hábil por defecto.');
    }
    filas.push({ clave: a.clave, valor: String(v) });
  });
  const am = ajuste_('semaforo.amarillo'), ro = ajuste_('semaforo.rojo');
  const nAm = filas.filter(function (f) { return f.clave === 'semaforo.amarillo'; })[0];
  const nRo = filas.filter(function (f) { return f.clave === 'semaforo.rojo'; })[0];
  if (Number(nAm ? nAm.valor : am) >= Number(nRo ? nRo.valor : ro)) throw new Error('El umbral amarillo debe ser menor que el rojo.');
  return Db.tx(function (tx) {
    filas.forEach(function (f) {
      const datos = { valor: f.valor, actualizadoPor: Auth.email(), actualizado: new Date() };
      if (Db.get('Ajustes', f.clave)) tx.update('Ajustes', f.clave, datos);
      else tx.insert('Ajustes', Object.assign({ clave: f.clave }, datos));
    });
    return { guardados: filas.length };
  });
}

// ============================================================ roles y permisos
function rolesPorTipo_(tipo) {
  return Db.all('Roles').filter(function (r) { return r.activo && (r.tipoProyecto === 'AMBOS' || r.tipoProyecto === tipo); })
    .sort(function (a, b) { return (a.orden || 99) - (b.orden || 99); });
}

/** Rol que recibe quien crea/lidera el proyecto: el primero que puede configurar y editar el plan. */
function rolPrincipal_(tipo) {
  const r = rolesPorTipo_(tipo).filter(function (x) {
    const p = String(x.permisos).split(',');
    return p.indexOf('PROY_CONFIG') >= 0 && p.indexOf('PLAN_EDITAR') >= 0;
  })[0];
  if (!r) throw new Error('No hay un rol activo con permisos de configurar y editar el plan para proyectos ' + tipo + '. Revisa Ajustes → Roles.');
  return r.nombre;
}

function rolFacilitador_() {
  const r = rolesPorTipo_('SCRUM').filter(function (x) { return x.nombre === 'Scrum Master'; })[0];
  return r ? r.nombre : rolPrincipal_('SCRUM');
}

function apiListRoles_() {
  Auth.requireUser();
  const uso = {};
  Db.all('Miembros').forEach(function (m) { if (m.activo) uso[m.rolProyecto] = (uso[m.rolProyecto] || 0) + 1; });
  return Db.all('Roles').slice().sort(function (a, b) { return (a.orden || 99) - (b.orden || 99); })
    .map(function (r) { return Object.assign({}, r, { enUso: uso[r.nombre] || 0 }); });
}

function apiSaveRol_(q) {
  Auth.requireAdmin();
  const nombre = txt_(requerido_(q.nombre, 'Nombre del rol'), 60);
  const tipo = ['SCRUM', 'TRADICIONAL', 'AMBOS'].indexOf(q.tipoProyecto) >= 0 ? q.tipoProyecto : 'AMBOS';
  const validos = PERMISOS.map(function (p) { return p.id; });
  const permisos = (Array.isArray(q.permisos) ? q.permisos : String(q.permisos || '').split(','))
    .filter(function (p) { return validos.indexOf(p) >= 0; });
  if (permisos.indexOf('VER') < 0) permisos.unshift('VER'); // todo rol puede ver
  const dup = Db.all('Roles').filter(function (r) { return r.nombre.toLowerCase() === nombre.toLowerCase() && r.id !== q.id; })[0];
  if (dup) throw new Error('Ya existe un rol llamado "' + nombre + '".');
  const datos = { nombre: nombre, tipoProyecto: tipo, permisos: permisos.join(','), descripcion: txt_(q.descripcion, 200),
    orden: q.orden === '' || q.orden == null ? '' : Number(q.orden), activo: q.activo !== false };
  return Db.tx(function (tx) {
    if (!q.id) return tx.insert('Roles', Object.assign(datos, { esSistema: false }));
    const actual = Db.get('Roles', q.id);
    if (!actual) throw new Error('Rol no encontrado.');
    const enUso = Db.all('Miembros').filter(function (m) { return m.activo && m.rolProyecto === actual.nombre; });
    if (!datos.activo && enUso.length) throw new Error('El rol tiene ' + enUso.length + ' persona(s) asignada(s). Cámbiales el rol antes de desactivarlo.');
    // Ningún proyecto puede quedarse sin alguien que lo configure
    if (enUso.length && String(actual.permisos).indexOf('PROY_CONFIG') >= 0 && permisos.indexOf('PROY_CONFIG') < 0) {
      const afectados = {};
      enUso.forEach(function (m) { afectados[m.proyectoId] = true; });
      Object.keys(afectados).forEach(function (pid) {
        const otros = Db.where('Miembros', { proyectoId: pid }).filter(function (m) {
          return m.activo && m.rolProyecto !== actual.nombre && Auth.permisosRol(m.rolProyecto).indexOf('PROY_CONFIG') >= 0;
        });
        if (!otros.length) throw new Error('Si quitas "Configurar el proyecto" a este rol, el proyecto ' + pid + ' quedaría sin nadie que lo configure.');
      });
    }
    const r = tx.update('Roles', q.id, datos);
    if (actual.nombre !== nombre) enUso.forEach(function (m) { tx.update('Miembros', m.id, { rolProyecto: nombre }); });
    return r;
  });
}

// ============================================================ aprobadores por área
function aprobadoresArea_(areaId) {
  if (!areaId) return [];
  const area = Db.get('Areas', areaId);
  const lista = Db.where('AreaAprobadores', { areaId: areaId }).filter(function (a) { return a.activo; })
    .sort(function (a, b) { return a.tipo === 'Titular' ? -1 : b.tipo === 'Titular' ? 1 : 0; })
    .map(function (a) { return { email: a.email, tipo: a.tipo }; });
  if (area && area.responsableEmail && !lista.some(function (a) { return a.email === area.responsableEmail; })) {
    lista.unshift({ email: area.responsableEmail, tipo: 'Titular' });
  }
  return lista;
}

function apiListAreaAprobadores_(q) {
  Auth.requireUser();
  return aprobadoresArea_(requerido_(q.areaId, 'área')).map(function (a) {
    const reg = Db.where('AreaAprobadores', { areaId: q.areaId, email: a.email })[0];
    return Object.assign(a, { id: reg ? reg.id : '', nombre: nombreUsuario_(a.email), ausente: Auth.ausente(a.email) });
  });
}

function apiSaveAreaAprobador_(q) {
  Auth.requireAdmin();
  const areaId = requerido_(q.areaId, 'área');
  if (!Db.get('Areas', areaId)) throw new Error('Área no encontrada.');
  const email = txt_(requerido_(q.email, 'Usuario'), 150).toLowerCase();
  if (!Db.get('Usuarios', email)) throw new Error('El aprobador debe ser un usuario registrado.');
  const tipo = q.tipo === 'Titular' ? 'Titular' : 'Suplente';
  return Db.tx(function (tx) {
    const ex = Db.where('AreaAprobadores', { areaId: areaId }).filter(function (a) { return a.email === email; })[0];
    if (tipo === 'Titular') tx.update('Areas', areaId, { responsableEmail: email });
    if (ex) return tx.update('AreaAprobadores', ex.id, { tipo: tipo, activo: true });
    return tx.insert('AreaAprobadores', { areaId: areaId, email: email, tipo: tipo, activo: true });
  });
}

function apiQuitarAreaAprobador_(q) {
  Auth.requireAdmin();
  const areaId = requerido_(q.areaId, 'área');
  const email = txt_(requerido_(q.email, 'Usuario'), 150).toLowerCase();
  return Db.tx(function (tx) {
    const area = Db.get('Areas', areaId);
    if (area && area.responsableEmail === email) tx.update('Areas', areaId, { responsableEmail: '' });
    Db.where('AreaAprobadores', { areaId: areaId }).filter(function (a) { return a.email === email; })
      .forEach(function (a) { tx.update('AreaAprobadores', a.id, { activo: false }); });
    return true;
  });
}

// ============================================================ escalamiento de cambios
/** Umbral de escalamiento del proyecto (su valor propio o el general). */
function umbralEscalamiento_(p) {
  return {
    dias: p.escalamientoDias === null || p.escalamientoDias === '' || p.escalamientoDias == null ? ajuste_('escalamiento.dias') : Number(p.escalamientoDias),
    pct: p.escalamientoPct === null || p.escalamientoPct === '' || p.escalamientoPct == null ? ajuste_('escalamiento.pct') : Number(p.escalamientoPct)
  };
}

/** ¿Un cambio que mueve la fecha fin "diasImpacto" días hábiles debe escalar? */
function esEscalado_(p, diasImpacto, duracionHabiles) {
  const u = umbralEscalamiento_(p);
  const d = Math.abs(Number(diasImpacto) || 0);
  if (!d) return false;
  return d > u.dias || (duracionHabiles > 0 && d / duracionHabiles > u.pct);
}

/**
 * Quiénes pueden aprobar una versión pendiente. Se excluye a los ausentes
 * (si todos están ausentes, se mantienen para no bloquear) y, si así se
 * configuró, a quien la solicitó.
 */
function aprobadoresVersion_(p, v) {
  let lista;
  if (v.escalado) {
    lista = aprobadoresArea_(p.areaId).map(function (a) { return a.email; });
    if (!lista.length) lista = Db.all('Usuarios').filter(function (u) { return u.activo && u.rolGlobal === 'Admin'; }).map(function (u) { return u.email; });
  } else {
    lista = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) {
      return m.activo && Auth.permisosRol(m.rolProyecto).indexOf('CAMBIO_APROBAR') >= 0;
    }).map(function (m) { return m.email; });
  }
  if (v.escalado && !ajuste_('escalamiento.solicitanteAprueba')) {
    const sinSolicitante = lista.filter(function (e) { return e !== v.solicitadoPor; });
    if (sinSolicitante.length) lista = sinSolicitante;
  }
  const presentes = lista.filter(function (e) { return !Auth.ausente(e); });
  return presentes.length ? presentes : lista;
}

function puedeAprobarVersion_(p, v) {
  if (Auth.isAdmin()) return true;
  return aprobadoresVersion_(p, v).indexOf(Auth.email()) >= 0;
}

/** Aprobaciones pendientes para el usuario actual (pantalla de inicio). */
function apiMisAprobaciones_() {
  Auth.requireUser();
  const out = [];
  const hoy = hoy_();
  Db.all('LineaBaseVersiones').filter(function (v) { return v.estado === 'PROPUESTA' && !(v.diferidaHasta && v.diferidaHasta > hoy); }).forEach(function (v) {
    const p = Db.get('Proyectos', v.proyectoId);
    if (p && puedeAprobarVersion_(p, v)) {
      out.push({ versionId: v.id, proyectoId: p.id, proyecto: p.nombre, tipo: p.tipo, version: v.version, tipoCambio: v.tipoCambio,
        diasImpacto: v.diasImpacto, escalado: v.escalado, solicitante: nombreUsuario_(v.solicitadoPor), fecha: v.fecha, justificacion: v.justificacion });
    }
  });
  return out;
}
