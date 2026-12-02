/**
 * =====================================================================
 *  API — Fase 1: base común (usuarios, proyectos, miembros, catálogos)
 * =====================================================================
 *  Cada acción valida permisos en el servidor. El navegador nunca decide
 *  qué puede hacer un usuario.
 * =====================================================================
 */

const ACCIONES = {
  bootstrap: apiBootstrap_,
  listProyectos: apiListProyectos_,
  getProyecto: apiGetProyecto_,
  saveProyecto: apiSaveProyecto_,
  saveMiembro: apiSaveMiembro_,
  quitarMiembro: apiQuitarMiembro_,
  listUsuarios: apiListUsuarios_,
  saveUsuario: apiSaveUsuario_,
  eliminarUsuario: apiEliminarUsuario_,
  listFeriados: apiListFeriados_,
  saveFeriado: apiSaveFeriado_,
  generarFeriados: apiGenerarFeriados_,
  listMotivos: apiListMotivos_,
  saveMotivo: apiSaveMotivo_,
  calcularDiasHabiles: apiCalcularDiasHabiles_,
  listAreas: apiListAreas_,
  saveArea: apiSaveArea_,
  resumenPortafolio: apiResumenPortafolio_
};

// ============================================================ utilidades
function hoy_() { return Utilities.formatDate(new Date(), APP.TZ, 'yyyy-MM-dd'); }

function txt_(v, max) { return String(v == null ? '' : v).trim().substring(0, max || 500); }

function requerido_(v, nombre) {
  if (v === undefined || v === null || String(v).trim() === '') throw new Error('El campo "' + nombre + '" es obligatorio.');
  return v;
}

function nombreUsuario_(email) {
  if (!email) return '';
  let u = Db.get('Usuarios', email);
  if (!u) {
    // El correo pudo guardarse con otras mayúsculas o espacios: se busca normalizado
    const e = String(email).trim().toLowerCase();
    u = Db.all('Usuarios').filter(function (x) { return String(x.email).trim().toLowerCase() === e; })[0];
  }
  return u ? (u.nombre || u.email) : String(email);
}

/** Feriados aplicables a un proyecto (si el proyecto los usa). */
function feriadosProyecto_(p) {
  if (!p || p.usaFeriados === false) return [];
  return Db.all('Feriados').filter(function (f) {
    return f.activo && (f.alcance !== 'PROYECTO' || f.proyectoId === p.id);
  }).map(function (f) { return f.fecha; });
}

function calendarioProyecto_(p) {
  return Calc.calendario(p.diasHabiles || '1,2,3,4,5', feriadosProyecto_(p));
}

function catalogos_() {
  return {
    tiposProyecto: TIPOS_PROYECTO,
    estadosProyecto: ESTADOS_PROYECTO,
    rolesProyecto: { SCRUM: rolesPorTipo_('SCRUM').map(function (r) { return r.nombre; }), TRADICIONAL: rolesPorTipo_('TRADICIONAL').map(function (r) { return r.nombre; }) },
    permisos: PERMISOS,
    rolesGlobales: ROLES_GLOBALES,
    diasSemana: DIAS_SEMANA,
    estadosHistoria: ESTADOS_HISTORIA,
    estadosSprint: ESTADOS_SPRINT,
    estadosActividad: ESTADOS_ACTIVIDAD,
    prioridad: PRIORIDAD_MOSCOW,
    fibonacci: FIBONACCI,
    tiposEvento: TIPOS_EVENTO,
    estadosAcuerdo: ESTADOS_ACUERDO,
    puntosMax: ajuste_('historia.puntosMax'),
    telegram: !!telegramToken_()
  };
}

// ============================================================ bootstrap
function apiBootstrap_() {
  const email = Auth.email();
  const u = Auth.user();
  if (!u) {
    return { registrado: false, email: email, app: { nombre: APP.NOMBRE, version: APP.VERSION } };
  }
  const visibles = proyectosVisibles_();
  return {
    registrado: true,
    app: { nombre: APP.NOMBRE, version: APP.VERSION, hoy: hoy_() },
    usuario: { email: u.email, nombre: u.nombre, rolGlobal: u.rolGlobal, area: u.area },
    esAdmin: u.rolGlobal === 'Admin',
    catalogos: catalogos_(),
    aprobacionesPendientes: apiMisAprobaciones_().length,
    defectos: { diasHabiles: ajuste_('proyecto.diasHabiles'), duracionSprint: ajuste_('scrum.duracionSprint'),
      umbralAmarillo: ajuste_('semaforo.amarillo'), umbralRojo: ajuste_('semaforo.rojo'), puntosMax: ajuste_('historia.puntosMax'),
      escalamientoDias: ajuste_('escalamiento.dias'), escalamientoPct: ajuste_('escalamiento.pct') },
    resumen: {
      SCRUM: visibles.filter(function (p) { return p.tipo === 'SCRUM' && p.estado !== 'Archivado'; }).length,
      TRADICIONAL: visibles.filter(function (p) { return p.tipo === 'TRADICIONAL' && p.estado !== 'Archivado'; }).length
    }
  };
}

// ============================================================ proyectos
function proyectosVisibles_() {
  const all = Db.all('Proyectos');
  if (Auth.isAdmin()) return all;
  const e = Auth.email();
  const mios = {};
  Db.all('Miembros').forEach(function (m) {
    if (m.activo && String(m.email).toLowerCase() === e) mios[m.proyectoId] = m.rolProyecto;
  });
  return all.filter(function (p) { return !!mios[p.id]; });
}

/** Último snapshot de avance por proyecto (lo generan las Fases 4 y 5). */
let _ultimosSnapshots = null;
function ultimoSnapshot_(proyectoId) {
  if (!_ultimosSnapshots) {
    _ultimosSnapshots = {};
    Db.all('Snapshots').forEach(function (s) {
      const u = _ultimosSnapshots[s.proyectoId];
      if (!u || s.fecha > u.fecha) _ultimosSnapshots[s.proyectoId] = s;
    });
  }
  return _ultimosSnapshots[proyectoId] || null;
}

/** Indicadores de avance (plan vs real) desde el último snapshot. null = sin línea base. */
function indicadoresProyecto_(p) {
  const s = ultimoSnapshot_(p.id);
  if (!s || !(s.totalLB > 0)) return null;
  const ind = Calc.indicadores(s.planAcum / s.totalLB, s.realAcum / s.totalLB, p.umbralAmarillo, p.umbralRojo);
  ind.fechaCorte = s.fecha;
  ind.enCursoPct = s.enCursoAcum ? Calc.round(s.enCursoAcum / s.totalLB, 4) : null;
  return ind;
}

function nombreArea_(areaId) {
  const a = areaId ? Db.get('Areas', areaId) : null;
  return a ? a.nombre : '';
}

function resumenProyecto_(p) {
  const miembros = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo; });
  let diasTotales = 0, diasTranscurridos = 0;
  try {
    const cal = calendarioProyecto_(p);
    diasTotales = Calc.contarHabiles(p.fechaInicio, p.fechaFinPlan, cal);
    const corte = hoy_() < p.fechaFinPlan ? hoy_() : p.fechaFinPlan;
    diasTranscurridos = hoy_() < p.fechaInicio ? 0 : Calc.contarHabiles(p.fechaInicio, corte, cal);
  } catch (e) { /* fechas incompletas */ }
  return {
    id: p.id, tipo: p.tipo, nombre: p.nombre, descripcion: p.descripcion, estado: p.estado,
    areaId: p.areaId || '', area: nombreArea_(p.areaId),
    responsableEmail: p.responsableEmail, responsable: nombreUsuario_(p.responsableEmail),
    facilitador: nombreUsuario_(p.facilitadorEmail),
    fechaInicio: p.fechaInicio, fechaFinPlan: p.fechaFinPlan,
    miembros: miembros.length, miRol: Auth.isAdmin() ? (Auth.projectRole(p.id) || 'Admin') : Auth.projectRole(p.id),
    diasHabilesTotales: diasTotales, diasHabilesTranscurridos: diasTranscurridos,
    tiempoPct: diasTotales ? Calc.round(diasTranscurridos / diasTotales, 4) : 0,
    vencido: p.estado === 'Activo' && hoy_() > p.fechaFinPlan,
    // null mientras el proyecto no tenga línea base congelada (Fases 4 y 5)
    indicadores: indicadoresProyecto_(p),
    fechaFinProyectada: null
  };
}

function apiListProyectos_(p) {
  Auth.requireUser();
  const tipo = p.tipo;
  const incluirArchivados = !!p.incluirArchivados;
  return proyectosVisibles_()
    .filter(function (x) { return (!tipo || x.tipo === tipo) && (incluirArchivados || x.estado !== 'Archivado'); })
    .sort(function (a, b) { return String(a.nombre).localeCompare(String(b.nombre)); })
    .map(resumenProyecto_);
}

function apiGetProyecto_(p) {
  const id = requerido_(p.id, 'id');
  Auth.requireView(id);
  const pr = Db.get('Proyectos', id);
  if (!pr) throw new Error('Proyecto no encontrado.');
  const miembros = Db.where('Miembros', { proyectoId: id })
    .filter(function (m) { return m.activo; })
    .map(function (m) { return Object.assign({}, m, { nombre: nombreUsuario_(m.email), ausente: Auth.ausente(m.email) }); });
  return {
    proyecto: pr,
    resumen: resumenProyecto_(pr),
    miembros: miembros,
    escalamiento: umbralEscalamiento_(pr),
    permisos: { gestionar: Auth.canManage(id), trabajar: Auth.canWork(id), equipo: Auth.can(id, 'PROY_EQUIPO'),
      rol: Auth.projectRole(id), admin: Auth.isAdmin(), lista: Auth.permisosEn(id) }
  };
}

/** Solo días de la semana válidos (1 a 7), sin repetidos y en orden. */
function limpiarDias_(v) {
  const set = {};
  String(v == null ? '' : v).split(',').forEach(function (x) { const n = Number(String(x).trim()); if (n >= 1 && n <= 7 && n === Math.floor(n)) set[n] = true; });
  return Object.keys(set).sort().join(',');
}

function validarProyecto_(d) {
  requerido_(d.nombre, 'Nombre');
  requerido_(d.fechaInicio, 'Fecha de inicio');
  requerido_(d.fechaFinPlan, 'Fecha fin planificada');
  if (d.fechaFinPlan < d.fechaInicio) throw new Error('La fecha fin no puede ser anterior a la fecha de inicio.');
  const dias = limpiarDias_(d.diasHabiles).split(',').filter(function (x) { return x; });
  if (!dias.length) throw new Error('Selecciona al menos un día hábil.');
  const ua = Number(d.umbralAmarillo), ur = Number(d.umbralRojo);
  if (!(ua > 0 && ur > ua && ur < 1)) throw new Error('Los umbrales deben cumplir 0 < amarillo < rojo < 100%.');
  if (d.tipo === 'SCRUM') {
    const ds = Number(d.duracionSprintDias);
    if (!(ds >= 1 && ds <= 30)) throw new Error('La duración del sprint debe estar entre 1 y 30 días hábiles.');
  }
  const cal = Calc.calendario(d.diasHabiles, []);
  if (!Calc.contarHabiles(d.fechaInicio, d.fechaFinPlan, cal)) throw new Error('El rango de fechas no tiene días hábiles.');
}

/**
 * Copia la estructura de un proyecto a otro recién creado.
 * Tradicional: fases, actividades (fechas desplazadas a la nueva fecha de inicio, a días hábiles) y sus pendientes.
 * Scrum: épicas e historias del backlog (sin sprint ni responsable).
 * Nunca copia avances, responsables, respaldos ni historial.
 */
function copiarEstructura_(tx, origen, destino) {
  const dia = 86400000;
  const desplazar = function (fecha, cal) {
    if (!fecha) return '';
    const dif = Math.round((new Date(fecha + 'T12:00:00Z') - new Date(origen.fechaInicio + 'T12:00:00Z')) / dia);
    let f = Calc.addDays(destino.fechaInicio, Math.max(0, dif)), guard = 0;
    while (!Calc.esHabil(f, cal) && guard++ < 30) f = Calc.addDays(f, 1);
    return f;
  };
  if (origen.tipo === 'SCRUM') {
    const mapaEp = {};
    Db.where('Epicas', { proyectoId: origen.id }).forEach(function (e) {
      mapaEp[e.id] = tx.insert('Epicas', { proyectoId: destino.id, nombre: e.nombre, descripcion: e.descripcion, orden: e.orden, estado: e.estado }).id;
    });
    Db.where('Historias', { proyectoId: origen.id }).filter(function (h) { return h.aprobada; })
      .sort(function (a, b) { return (Number(a.orden) || 0) - (Number(b.orden) || 0); })
      .forEach(function (h, i) {
        tx.insert('Historias', {
          proyectoId: destino.id, epicaId: mapaEp[h.epicaId] || '', titulo: h.titulo, como: h.como, quiero: h.quiero, para: h.para,
          criterios: h.criterios, prioridad: h.prioridad, orden: i + 1, puntos: h.puntos, release: h.release, codigo: h.codigo,
          estado: 'Planificado', origen: 'MANUAL', vecesArrastrada: 0, aprobada: true, aprobadaPor: Auth.email(), creadoPor: Auth.email()
        });
      });
    return;
  }
  const cal = calendarioProyecto_(destino);
  const mapaFase = {};
  Db.where('Fases', { proyectoId: origen.id }).sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); }).forEach(function (f) {
    mapaFase[f.id] = tx.insert('Fases', { proyectoId: destino.id, nombre: f.nombre, orden: f.orden, codigoEdt: f.codigoEdt }).id;
  });
  Db.where('Actividades', { proyectoId: origen.id }).filter(function (a) { return a.estado !== 'Suspendida' && mapaFase[a.faseId]; })
    .forEach(function (a) {
      const nueva = tx.insert('Actividades', {
        proyectoId: destino.id, faseId: mapaFase[a.faseId], codigoEdt: a.codigoEdt, orden: a.orden, nombre: a.nombre,
        fechaInicioPlan: desplazar(a.fechaInicioPlan, cal), fechaFinPlan: desplazar(a.fechaFinPlan, cal),
        pesoManual: a.pesoManual, esHito: a.esHito, predecesoras: a.predecesoras, presupuesto: a.presupuesto,
        avanceReal: 0, estado: 'No iniciada', origen: 'PLAN'
      });
      Db.where('PendientesActividad', { actividadId: a.id }).forEach(function (pe) {
        tx.insert('PendientesActividad', { actividadId: nueva.id, proyectoId: destino.id, descripcion: pe.descripcion, hecha: false, orden: pe.orden });
      });
    });
}

function apiSaveProyecto_(p) {
  const u = Auth.requireUser();
  const d = p.proyecto || {};
  const datos = {
    nombre: txt_(d.nombre, 150), descripcion: txt_(d.descripcion, 2000), objetivo: txt_(d.objetivo, 1000),
    responsableEmail: txt_(d.responsableEmail || u.email, 150).toLowerCase(),
    facilitadorEmail: txt_(d.facilitadorEmail, 150).toLowerCase(),
    fechaInicio: Validar.fecha(d.fechaInicio, 'Fecha de inicio', true), fechaFinPlan: Validar.fecha(d.fechaFinPlan, 'Fecha fin planificada', true),
    diasHabiles: d.diasHabiles == null ? ajuste_('proyecto.diasHabiles') : limpiarDias_(d.diasHabiles),
    usaFeriados: d.usaFeriados !== false,
    duracionSprintDias: Validar.numero(d.duracionSprintDias, 'Duración del sprint', 1, 30, 0),
    umbralAmarillo: d.umbralAmarillo == null ? ajuste_('semaforo.amarillo') : Validar.numero(d.umbralAmarillo, 'Umbral amarillo', 0.01, 0.98, 4, true),
    umbralRojo: d.umbralRojo == null ? ajuste_('semaforo.rojo') : Validar.numero(d.umbralRojo, 'Umbral rojo', 0.02, 0.99, 4, true),
    escalamientoDias: Validar.numero(d.escalamientoDias, 'Días de escalamiento', 0, 365, 0),
    escalamientoPct: Validar.numero(d.escalamientoPct, '% de escalamiento', 0, 0.99, 4),
    estado: ESTADOS_PROYECTO.indexOf(d.estado) >= 0 ? d.estado : 'Activo',
    areaId: txt_(d.areaId, 20),
    modRiesgos: d.modRiesgos === true || d.modRiesgos === 'true',
    modCostos: d.modCostos === true || d.modCostos === 'true',
    moneda: txt_(d.moneda || 'Bs', 5),
    presupuestoTotal: Validar.numero(d.presupuestoTotal, 'Presupuesto total', 0, 1e11, 2),
    chatWebhook: validarWebhookChat_(d.chatWebhook),
    telegramChatId: validarChatTelegram_(d.telegramChatId)
  };
  if (datos.estado === 'Cerrado' && (!d.id || (Db.get('Proyectos', d.id) || {}).estado !== 'Cerrado')) {
    throw new Error('Para cerrar el proyecto usa la pestaña "Cierre y lecciones": registra el resultado y conserva sus indicadores finales.');
  }
  if (datos.areaId) {
    const area = Db.get('Areas', datos.areaId);
    if (!area || !area.activo) throw new Error('El área seleccionada no existe o está inactiva.');
  }
  if (datos.responsableEmail && !Db.get('Usuarios', datos.responsableEmail)) throw new Error('El responsable debe ser un usuario registrado.');
  if (datos.facilitadorEmail && !Db.get('Usuarios', datos.facilitadorEmail)) throw new Error('El Scrum Master debe ser un usuario registrado.');

  const dupNombre = Db.all('Proyectos').filter(function (x) {
    return x.id !== d.id && x.estado !== 'Archivado' && String(x.nombre).trim().toLowerCase() === datos.nombre.toLowerCase();
  })[0];
  if (dupNombre) throw new Error('Ya existe un proyecto llamado "' + datos.nombre + '" (' + dupNombre.id + ').');

  if (!d.id) {
    // ---------- crear
    const tipo = d.tipo;
    if (!TIPOS_PROYECTO[tipo]) throw new Error('Tipo de proyecto inválido.');
    datos.tipo = tipo;
    if (tipo === 'SCRUM' && !datos.duracionSprintDias) datos.duracionSprintDias = ajuste_('scrum.duracionSprint');
    if (tipo !== 'SCRUM') { datos.duracionSprintDias = ''; datos.facilitadorEmail = ''; }
    validarProyecto_(datos);
    datos.creadoPor = u.email;
    // Copiar la estructura de otro proyecto del mismo tipo (sin avances, personas ni respaldos)
    const origen = d.copiarDe ? Db.get('Proyectos', String(d.copiarDe)) : null;
    if (d.copiarDe && (!origen || !Auth.canView(origen.id))) throw new Error('No encontramos el proyecto a copiar o no tienes acceso a él.');
    if (origen && origen.tipo !== tipo) throw new Error('Solo se puede copiar la estructura de un proyecto del mismo tipo.');
    return Db.tx(function (tx) {
      const pr = tx.insert('Proyectos', datos);
      if (origen) copiarEstructura_(tx, origen, pr);
      const rolResp = rolPrincipal_(tipo);
      tx.insert('Miembros', { proyectoId: pr.id, email: datos.responsableEmail, rolProyecto: rolResp, dedicacionPct: 100, activo: true });
      if (datos.facilitadorEmail && datos.facilitadorEmail !== datos.responsableEmail) {
        tx.insert('Miembros', { proyectoId: pr.id, email: datos.facilitadorEmail, rolProyecto: rolFacilitador_(), dedicacionPct: 100, activo: true });
      }
      if (u.email !== datos.responsableEmail && u.email !== datos.facilitadorEmail && !Auth.isAdmin()) {
        tx.insert('Miembros', { proyectoId: pr.id, email: u.email, rolProyecto: rolResp, dedicacionPct: 100, activo: true });
      }
      return pr;
    });
  }

  // ---------- actualizar
  Auth.requireManage(d.id);
  const actual = Db.get('Proyectos', d.id);
  if (!actual) throw new Error('Proyecto no encontrado.');
  datos.tipo = actual.tipo; // el tipo no cambia
  Validar.vigente(actual, d.actualizado || d.creado, 'el proyecto');
  // Con línea base, las fechas del proyecto solo cambian mediante una nueva versión (control de cambios)
  if (actual.lineaBaseVigente && (datos.fechaInicio !== actual.fechaInicio || datos.fechaFinPlan !== actual.fechaFinPlan)) {
    throw new Error('El proyecto ya tiene línea base: sus fechas solo cambian solicitando una nueva versión de la línea base.');
  }
  if (actual.tipo !== 'SCRUM') { datos.duracionSprintDias = ''; datos.facilitadorEmail = ''; }
  validarProyecto_(datos);
  return Db.tx(function (tx) {
    const pr = tx.update('Proyectos', d.id, datos);
    // Garantiza que responsable y SM sean miembros con su rol
    asegurarMiembro_(tx, pr.id, datos.responsableEmail, rolPrincipal_(actual.tipo), 'PROY_CONFIG');
    if (datos.facilitadorEmail) asegurarMiembro_(tx, pr.id, datos.facilitadorEmail, rolFacilitador_(), 'SPRINT_GESTIONAR');
    return pr;
  });
}

/** Asegura que la persona sea miembro con un rol que tenga el permiso clave (si ya lo tiene, respeta su rol). */
function asegurarMiembro_(tx, proyectoId, email, rol, permisoClave) {
  if (!email) return;
  const m = Db.where('Miembros', { proyectoId: proyectoId }).filter(function (x) {
    return String(x.email).toLowerCase() === email;
  })[0];
  if (!m) tx.insert('Miembros', { proyectoId: proyectoId, email: email, rolProyecto: rol, dedicacionPct: 100, activo: true });
  else if (!m.activo || Auth.permisosRol(m.rolProyecto).indexOf(permisoClave) < 0) tx.update('Miembros', m.id, { activo: true, rolProyecto: rol });
}

/** Verifica que, tras un cambio, el proyecto siga teniendo al menos una persona que pueda configurarlo. */
function validarQuedaGestor_(proyectoId, cambio) {
  const quedan = Db.where('Miembros', { proyectoId: proyectoId }).filter(function (m) {
    if (!m.activo || m.id === cambio.quitarId) return false;
    const rol = m.id === cambio.miembroId ? cambio.nuevoRol : m.rolProyecto;
    return Auth.permisosRol(rol).indexOf('PROY_CONFIG') >= 0;
  });
  if (cambio.nuevoEmail && Auth.permisosRol(cambio.nuevoRol).indexOf('PROY_CONFIG') >= 0) quedan.push({ email: cambio.nuevoEmail });
  if (!quedan.length) throw new Error('El proyecto debe tener al menos una persona con un rol que pueda configurarlo.');
  return quedan;
}

// ============================================================ miembros
function apiSaveMiembro_(p) {
  const proyectoId = requerido_(p.proyectoId, 'proyecto');
  Auth.require(proyectoId, 'PROY_EQUIPO');
  const pr = Db.get('Proyectos', proyectoId);
  const email = txt_(requerido_(p.email, 'Correo'), 150).toLowerCase();
  const u = Db.get('Usuarios', email);
  if (!u || !u.activo) throw new Error('El usuario ' + email + ' no está registrado o está inactivo. Regístralo primero en Administración.');
  const rol = p.rolProyecto;
  if (!rolesPorTipo_(pr.tipo).some(function (r) { return r.nombre === rol; })) throw new Error('Rol inválido para este tipo de proyecto.');
  const ded = p.dedicacionPct == null || p.dedicacionPct === '' ? 100 : Validar.numero(p.dedicacionPct, 'Dedicación', 1, 100, 0);
  return Db.tx(function (tx) {
    const existente = Db.where('Miembros', { proyectoId: proyectoId }).filter(function (x) {
      return String(x.email).toLowerCase() === email;
    })[0];
    if (existente) {
      if (existente.activo) validarQuedaGestor_(proyectoId, { miembroId: existente.id, nuevoRol: rol });
      return tx.update('Miembros', existente.id, { rolProyecto: rol, dedicacionPct: ded, activo: true });
    }
    return tx.insert('Miembros', { proyectoId: proyectoId, email: email, rolProyecto: rol, dedicacionPct: ded, activo: true });
  });
}

function apiQuitarMiembro_(p) {
  const m = Db.get('Miembros', requerido_(p.id, 'id'));
  if (!m) throw new Error('Miembro no encontrado.');
  Auth.require(m.proyectoId, 'PROY_EQUIPO');
  const pr = Db.get('Proyectos', m.proyectoId);
  const quedan = validarQuedaGestor_(m.proyectoId, { quitarId: m.id });
  return Db.tx(function (tx) {
    // Si sale el responsable visible del proyecto, lo reemplaza otra persona que pueda configurarlo
    if (String(m.email).toLowerCase() === String(pr.responsableEmail).toLowerCase()) tx.update('Proyectos', pr.id, { responsableEmail: quedan[0].email });
    return tx.update('Miembros', m.id, { activo: false });
  });
}

// ============================================================ usuarios
function apiListUsuarios_() {
  Auth.requireUser();
  const admin = Auth.isAdmin();
  return Db.all('Usuarios')
    .filter(function (u) { return admin || u.activo; })
    .map(function (u) { return { email: u.email, nombre: u.nombre, area: u.area, activo: u.activo, rolGlobal: u.rolGlobal,
      ausenteDesde: u.ausenteDesde, ausenteHasta: u.ausenteHasta, ausente: Auth.ausente(u.email) }; })
    .sort(function (a, b) { return String(a.nombre).localeCompare(String(b.nombre)); });
}

function apiSaveUsuario_(p) {
  Auth.requireAdmin();
  const email = Validar.correo(requerido_(p.email, 'Correo'), 'Correo').trim().toLowerCase();
  const datos = {
    nombre: txt_(requerido_(p.nombre, 'Nombre'), 120), area: txt_(p.area, 120),
    rolGlobal: ROLES_GLOBALES.indexOf(p.rolGlobal) >= 0 ? p.rolGlobal : 'Usuario',
    activo: p.activo !== false,
    ausenteDesde: Validar.fecha(p.ausenteDesde, 'Ausente desde'), ausenteHasta: Validar.fecha(p.ausenteHasta, 'Ausente hasta')
  };
  if (datos.ausenteHasta && !datos.ausenteDesde) throw new Error('Indica desde cuándo está ausente.');
  if (datos.ausenteDesde && datos.ausenteHasta && datos.ausenteHasta < datos.ausenteDesde) throw new Error('La fecha de regreso no puede ser anterior al inicio de la ausencia.');
  if (email === Auth.email() && (datos.rolGlobal !== 'Admin' || !datos.activo)) {
    throw new Error('No puedes quitarte a ti mismo el rol de administrador ni desactivarte.');
  }
  return Db.tx(function (tx) {
    if (Db.get('Usuarios', email)) return tx.update('Usuarios', email, datos);
    return tx.insert('Usuarios', Object.assign({ email: email }, datos));
  });
}

/** Tablas personales de un usuario: se borran con él. Lo demás es historial y lo protege. */
const TABLAS_PERSONALES_USUARIO = ['Usuarios', 'LlavesConector', 'AvisosCorreo'];

/** Cuenta en qué registros de la app aparece el correo (coincidencia exacta, sin distinguir mayúsculas). */
function referenciasUsuario_(email) {
  const esc_ = email.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[^a-z0-9._%+-])' + esc_ + '($|[^a-z0-9._%+-])');
  const tablas = [];
  let total = 0;
  Object.keys(SCHEMA).forEach(function (t) {
    if (TABLAS_PERSONALES_USUARIO.indexOf(t) >= 0) return;
    // En Auditoria, el alta o cambio de la propia cuenta (tabla Usuarios) no cuenta como historial
    const n = Db.all(t).filter(function (r) {
      if (t === 'Auditoria' && r.tabla === 'Usuarios') return false;
      return re.test(JSON.stringify(r).toLowerCase());
    }).length;
    if (n) { tablas.push(t); total += n; }
  });
  return { total: total, tablas: tablas };
}

/**
 * Elimina a un usuario. Por defecto solo si no tiene historial en la app.
 * Con forzar: true el administrador confirma borrarlo igual; sus registros se conservan
 * con su correo (aparecerá como persona eliminada).
 */
function apiEliminarUsuario_(p) {
  Auth.requireAdmin();
  const email = Validar.correo(requerido_(p.email, 'Correo'), 'Correo').toLowerCase();
  if (email === String(Auth.email()).toLowerCase()) throw new Error('No puedes eliminarte a ti mismo.');
  if (!Db.get('Usuarios', email)) throw new Error('Usuario no encontrado.');
  const refs = referenciasUsuario_(email);
  if (p.soloRevisar === true) return { email: email, referencias: refs.total, tablas: refs.tablas };
  if (refs.total && p.forzar !== true) {
    throw new Error('No se puede eliminar: aparece en ' + refs.total + ' registro(s) (' + refs.tablas.join(', ') +
      '). Desactívalo, o confirma que quieres eliminarlo de todos modos.');
  }
  return Db.tx(function (tx) {
    TABLAS_PERSONALES_USUARIO.forEach(function (t) {
      Db.all(t).filter(function (r) { return String(r.email || '').toLowerCase() === email; })
        .forEach(function (r) { tx.remove(t, r[SCHEMA[t].key]); });
    });
    return { eliminado: email, referencias: refs.total };
  });
}

// ============================================================ feriados
function apiListFeriados_(p) {
  Auth.requireUser();
  const anio = p.anio ? String(p.anio) : '';
  return Db.all('Feriados')
    .filter(function (f) { return !anio || String(f.fecha).indexOf(anio) === 0; })
    .sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
}

function apiSaveFeriado_(p) {
  Auth.requireAdmin();
  const datos = {
    fecha: Validar.fecha(p.fecha, 'Fecha', true), descripcion: txt_(requerido_(p.descripcion, 'Descripción'), 150),
    alcance: ['NACIONAL', 'DEPARTAMENTAL', 'PROYECTO'].indexOf(p.alcance) >= 0 ? p.alcance : 'NACIONAL',
    proyectoId: p.alcance === 'PROYECTO' ? txt_(p.proyectoId, 20) : '', activo: p.activo !== false
  };
  if (datos.alcance === 'PROYECTO' && !Db.get('Proyectos', datos.proyectoId)) throw new Error('Selecciona el proyecto del feriado.');
  const dupF = Db.all('Feriados').filter(function (f) { return f.id !== p.id && f.fecha === datos.fecha && f.alcance === datos.alcance && f.proyectoId === datos.proyectoId; })[0];
  if (dupF) throw new Error('Ya hay un feriado registrado el ' + datos.fecha + ' (' + dupF.descripcion + ').');
  return Db.tx(function (tx) {
    if (p.id) return tx.update('Feriados', p.id, datos);
    return tx.insert('Feriados', datos);
  });
}

function apiGenerarFeriados_(p) {
  Auth.requireAdmin();
  const anio = Number(requerido_(p.anio, 'Año'));
  if (!(anio >= 2000 && anio <= 2100)) throw new Error('Año inválido.');
  const existentes = {};
  Db.all('Feriados').forEach(function (f) { existentes[f.fecha] = true; });
  const nuevos = Calc.feriadosBolivia(anio).filter(function (f) { return !existentes[f[0]]; })
    .map(function (f) { return { fecha: f[0], descripcion: f[1], alcance: 'NACIONAL', proyectoId: '', activo: true }; });
  Db.tx(function (tx) { tx.insertMany('Feriados', nuevos); });
  return { agregados: nuevos.length };
}

// ============================================================ motivos
function apiListMotivos_(p) {
  Auth.requireUser();
  return Db.all('Motivos').filter(function (m) { return p.todos ? true : m.activo; });
}

function apiSaveMotivo_(p) {
  Auth.requireAdmin();
  const datos = {
    codigo: txt_(requerido_(p.codigo, 'Código'), 10).toUpperCase(), motivo: txt_(requerido_(p.motivo, 'Motivo'), 150),
    categoria: txt_(p.categoria, 60), activo: p.activo !== false
  };
  const dup = Db.all('Motivos').filter(function (m) { return m.codigo === datos.codigo && m.id !== p.id; })[0];
  if (dup) throw new Error('Ya existe un motivo con el código ' + datos.codigo + '.');
  return Db.tx(function (tx) {
    if (p.id) return tx.update('Motivos', p.id, datos);
    return tx.insert('Motivos', datos);
  });
}

// ============================================================ utilidades de calendario
function apiCalcularDiasHabiles_(p) {
  Auth.requireUser();
  if (!p.fechaInicio || !p.fechaFinPlan || p.fechaFinPlan < p.fechaInicio) return { dias: 0 };
  const cal = Calc.calendario(p.diasHabiles || '1,2,3,4,5',
    p.usaFeriados === false ? [] : feriadosProyecto_({ id: p.id || '', usaFeriados: true }));
  return { dias: Calc.contarHabiles(p.fechaInicio, p.fechaFinPlan, cal) };
}

// ============================================================ áreas
function apiListAreas_(p) {
  Auth.requireUser();
  return Db.all('Areas')
    .filter(function (a) { return p.todos ? true : a.activo; })
    .map(function (a) {
      return Object.assign({}, a, { responsable: nombreUsuario_(a.responsableEmail),
        aprobadores: aprobadoresArea_(a.id).map(function (x) { return { email: x.email, tipo: x.tipo, nombre: nombreUsuario_(x.email), ausente: Auth.ausente(x.email) }; }) });
    })
    .sort(function (a, b) { return (a.orden || 999) - (b.orden || 999) || String(a.nombre).localeCompare(String(b.nombre)); });
}

function apiSaveArea_(p) {
  Auth.requireAdmin();
  const datos = {
    nombre: txt_(requerido_(p.nombre, 'Nombre'), 100),
    responsableEmail: txt_(p.responsableEmail, 150).toLowerCase(),
    orden: p.orden === '' || p.orden == null ? '' : Number(p.orden),
    activo: p.activo !== false
  };
  if (datos.responsableEmail && !Db.get('Usuarios', datos.responsableEmail)) throw new Error('El responsable del área debe ser un usuario registrado.');
  const dup = Db.all('Areas').filter(function (a) {
    return String(a.nombre).toLowerCase() === datos.nombre.toLowerCase() && a.id !== p.id;
  })[0];
  if (dup) throw new Error('Ya existe un área llamada "' + datos.nombre + '".');
  if (p.id && !datos.activo) {
    const enUso = Db.where('Proyectos', { areaId: p.id }).filter(function (x) { return x.estado === 'Activo'; }).length;
    if (enUso) throw new Error('No puedes desactivar un área con ' + enUso + ' proyecto(s) activo(s). Reasígnalos primero.');
  }
  return Db.tx(function (tx) {
    if (p.id) return tx.update('Areas', p.id, datos);
    return tx.insert('Areas', datos);
  });
}

// ============================================================ resumen de proyectos por área
/**
 * Detalle de todos los proyectos visibles con su avance, agrupados por área.
 * Filtros: tipo (SCRUM|TRADICIONAL|''), areaId, estado ('ACTIVOS' por defecto | 'TODOS' | un estado).
 * Agregado por área: promedio de avance plan/real de los proyectos con línea base,
 * desfase del área y conteo por semáforo.
 */
function apiResumenPortafolio_(p) {
  Auth.requireUser();
  const filtroEstado = p.estado || 'ACTIVOS';
  const proyectos = proyectosVisibles_().filter(function (x) {
    if (p.tipo && x.tipo !== p.tipo) return false;
    if (p.areaId && (x.areaId || '_SIN') !== p.areaId) return false;
    if (filtroEstado === 'ACTIVOS') return x.estado === 'Activo' || x.estado === 'Pausado';
    if (filtroEstado === 'TODOS') return x.estado !== 'Archivado';
    return x.estado === filtroEstado;
  }).map(resumenProyecto_);

  const areas = apiListAreas_({ todos: true });
  const grupos = {};
  areas.forEach(function (a) { grupos[a.id] = { id: a.id, nombre: a.nombre, responsable: a.responsable, orden: a.orden || 999, proyectos: [] }; });
  grupos._SIN = { id: '_SIN', nombre: 'Sin área asignada', responsable: '', orden: 100000, proyectos: [] };
  proyectos.forEach(function (x) { (grupos[x.areaId] || grupos._SIN).proyectos.push(x); });

  const lista = Object.keys(grupos).map(function (k) { return grupos[k]; })
    .filter(function (g) { return g.proyectos.length; })
    .sort(function (a, b) { return a.orden - b.orden || String(a.nombre).localeCompare(String(b.nombre)); });
  lista.forEach(function (g) {
    g.proyectos.sort(function (a, b) { return ordenSemaforo_(a) - ordenSemaforo_(b) || String(a.nombre).localeCompare(String(b.nombre)); });
    g.agregado = agregarAvance_(g.proyectos);
  });
  return { hoy: hoy_(), grupos: lista, total: agregarAvance_(proyectos) };
}

function ordenSemaforo_(x) {
  const s = x.indicadores ? x.indicadores.semaforo : 'sin';
  return { rojo: 0, amarillo: 1, verde: 2, sin: 3 }[s];
}

function agregarAvance_(proys) {
  const sem = { verde: 0, amarillo: 0, rojo: 0, sin: 0 };
  let plan = 0, real = 0, conLB = 0, tiempo = 0;
  proys.forEach(function (x) {
    tiempo += x.tiempoPct || 0;
    if (x.indicadores) {
      conLB++; plan += x.indicadores.planPct; real += x.indicadores.realPct;
      sem[x.indicadores.semaforo]++;
    } else sem.sin++;
  });
  const out = {
    proyectos: proys.length, conLineaBase: conLB, semaforos: sem,
    tiempoPct: proys.length ? Calc.round(tiempo / proys.length, 4) : 0,
    planPct: null, realPct: null, desfasePct: null, semaforo: null
  };
  if (conLB) {
    const ind = Calc.indicadores(plan / conLB, real / conLB, 0.10, 0.20);
    out.planPct = ind.planPct; out.realPct = ind.realPct; out.desfasePct = ind.desfasePct;
    // El semáforo del área refleja su proyecto más crítico
    out.semaforo = sem.rojo ? 'rojo' : (sem.amarillo ? 'amarillo' : 'verde');
  }
  return out;
}
