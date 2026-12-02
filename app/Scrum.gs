/**
 * =====================================================================
 *  Módulo Scrum
 * =====================================================================
 *  Backlog (épicas, historias con Definition of Ready, tareas), sprints
 *  (planificación con capacidad, inicio, cambios de alcance, cierre con
 *  arrastre automático), tablero de 4 etapas, daily, eventos con actas y
 *  acuerdos, curva S, burnup, velocidad, pronóstico Monte Carlo e
 *  importación desde Trello.
 *
 *  Reglas clave:
 *   - Cualquier miembro crea borradores; el PO (permiso "Editar plan") los aprueba.
 *   - Solo historias "Listas" (aprobadas, estimadas y con criterio) entran a un sprint.
 *   - Agregar o quitar una historia de un sprint en curso queda registrado como
 *     cambio de alcance con su impacto estimado en días.
 *   - Al cerrar el sprint, lo no terminado pasa solo al siguiente sprint y se
 *     registra el motivo del desfase.
 *   - Valor ganado = puntos de la línea base que llegan a "Ejecutado"
 *     (si luego pasan a "Observado" se descuentan).
 * =====================================================================
 */

const ACCIONES_SCRUM = {
  getBacklog: apiGetBacklog_,
  saveEpica: apiSaveEpica_,
  deleteEpica: apiDeleteEpica_,
  saveHistoria: apiSaveHistoria_,
  aprobarHistoria: apiAprobarHistoria_,
  deleteHistoria: apiDeleteHistoria_,
  ordenarBacklog: apiOrdenarBacklog_,
  saveTarea: apiSaveTarea_,
  deleteTarea: apiDeleteTarea_,
  listSprints: apiListSprints_,
  generarSprints: apiGenerarSprints_,
  crearSprint: apiCrearSprint_,
  saveSprint: apiSaveSprint_,
  getSprint: apiGetSprint_,
  asignarHistoriaSprint: apiAsignarHistoriaSprint_,
  quitarHistoriaSprint: apiQuitarHistoriaSprint_,
  saveCapacidad: apiSaveCapacidad_,
  iniciarSprint: apiIniciarSprint_,
  cerrarSprint: apiCerrarSprint_,
  getTablero: apiGetTablero_,
  moverHistoria: apiMoverHistoria_,
  aceptarHistoria: apiAceptarHistoria_,
  getDaily: apiGetDaily_,
  getAsignaciones: apiGetAsignaciones_,
  registrarDaily: apiRegistrarDaily_,
  marcarReunionDaily: apiMarcarReunionDaily_,
  resolverImpedimento: apiResolverImpedimento_,
  impedimentoAIncidencia: apiImpedimentoAIncidencia_,
  listEventos: apiListEventos_,
  saveEvento: apiSaveEvento_,
  saveAcuerdo: apiSaveAcuerdo_,
  getDashboardScrum: apiGetDashboardScrum_,
  importarTrello: apiImportarTrello_
};

// ============================================================ helpers
function proyectoScrum_(id) {
  const p = Db.get('Proyectos', requerido_(id, 'proyecto'));
  if (!p) throw new Error('Proyecto no encontrado.');
  if (p.tipo !== 'SCRUM') throw new Error('Esta acción es solo para proyectos Scrum.');
  return p;
}

/** ¿El rol del miembro tiene el permiso? (sin considerar privilegios de administrador) */
function rolTiene_(m, permiso) { return Auth.permisosRol(m.rolProyecto).indexOf(permiso) >= 0; }

function esMiembro_(pid) { return Auth.isAdmin() || !!Auth.projectRole(pid); }

function sprintsProyecto_(pid) {
  return Db.where('Sprints', { proyectoId: pid }).sort(function (a, b) { return a.numero - b.numero; });
}

function sprintActivo_(pid) {
  return sprintsProyecto_(pid).filter(function (s) { return s.estado === 'Activo'; })[0] || null;
}

function historiasProyecto_(pid) {
  return Db.where('Historias', { proyectoId: pid }).sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); });
}

function puntosDe_(h) { return Number(h.puntos) || 0; }

/** Definition of Ready: Borrador → Falta estimar → Falta criterio → Lista. */
function estadoDoR_(h) {
  if (!h.aprobada) return 'Borrador';
  if (h.puntos === '' || h.puntos == null) return 'Falta estimar';
  if (!String(h.criterios || '').trim()) return 'Falta criterio';
  return 'Lista';
}

/** Historias que forman parte del alcance comprometido (asignadas a un sprint). */
function enRelease_(h) { return !!h.sprintId; }

function diasEntre_(desde, hasta, cal) {
  if (!desde || !hasta || desde === hasta) return 0;
  return hasta > desde ? Calc.contarHabiles(Calc.addDays(desde, 1), hasta, cal) : -Calc.contarHabiles(Calc.addDays(hasta, 1), desde, cal);
}

/** Velocidades (puntos completados) de los últimos sprints cerrados. */
function velocidades_(pid, n) {
  return sprintsProyecto_(pid).filter(function (s) { return s.estado === 'Cerrado'; }).slice(-(n || 6))
    .map(function (s) { return Number(s.puntosCompletados) || 0; });
}

/** Puntos por día hábil, para estimar el impacto en días de un cambio de alcance. */
function ritmoDiario_(p) {
  const v = velocidades_(p.id, 3);
  const dur = Number(p.duracionSprintDias) || 5;
  if (v.length) return v.reduce(function (s, x) { return s + x; }, 0) / v.length / dur;
  const act = sprintActivo_(p.id);
  if (act && act.puntosComprometidos > 0) return act.puntosComprometidos / dur;
  return 0;
}

function impactoDias_(p, puntos) {
  const r = ritmoDiario_(p);
  return r > 0 ? Math.ceil(puntos / r) : 0;
}

function registrarMovimiento_(tx, h, de, a, extra) {
  return tx.insert('MovimientosHistoria', Object.assign({
    historiaId: h.id, proyectoId: h.proyectoId, sprintId: h.sprintId || '', fecha: hoy_(), de: de, a: a,
    puntos: puntosDe_(h), email: Auth.email()
  }, extra || {}));
}

function nombreSprint_(s) { return s ? (s.nombre || 'Sprint ' + s.numero) : ''; }

/** Fin efectivo del sprint: el real si se cerró antes de lo planificado; si no, el planificado. */
function finSprint_(s) {
  return s && s.fechaFinReal && s.fechaFinReal < s.fechaFin ? s.fechaFinReal : (s ? s.fechaFin : '');
}

/** Sprint que se cruza con el rango [ini, fin] (usa las fechas efectivas de cada sprint). */
function sprintQueSeCruza_(pid, ini, fin, excluirId) {
  return sprintsProyecto_(pid).filter(function (x) {
    return x.id !== excluirId && !(fin < inicioSprint_(x) || ini > finSprint_(x));
  })[0] || null;
}

/**
 * Fecha real (efectiva) de un registro: hoy si no se indica. Fuera de la carga
 * histórica solo se acepta hasta "historia.diasRetroactivos" días hábiles atrás.
 */
function fechaEfectiva_(p, valor, minimo, etiqueta) {
  const hoy = hoy_();
  if (!valor || valor === hoy) return hoy;
  const f = Validar.fecha(valor, etiqueta || 'Fecha', true);
  if (f > hoy) throw new Error((etiqueta || 'La fecha') + ' no puede ser futura.');
  if (f < p.fechaInicio) throw new Error((etiqueta || 'La fecha') + ' es anterior al inicio del proyecto (' + fechaTxt_(p.fechaInicio) + ').');
  if (minimo && f < minimo) throw new Error((etiqueta || 'La fecha') + ' no puede ser anterior al ' + fechaTxt_(minimo) + '.');
  if (!p.cargaHistorica) {
    const lim = Number(ajuste_('historia.diasRetroactivos')) || 0;
    if (diasEntre_(f, hoy, calendarioProyecto_(p)) > lim) {
      throw new Error('Solo se registran fechas de hasta ' + lim + ' día(s) hábil(es) atrás. Para cargar la ejecución de meses anteriores, un administrador debe activar la carga histórica del proyecto.');
    }
  }
  return f;
}

/** Deja constancia en la auditoría de un registro cargado con fecha pasada. */
function auditarHistorico_(tx, tabla, id, fecha) {
  if (!fecha || fecha >= hoy_()) return;
  tx.append('Auditoria', { fecha: new Date(), email: Auth.email() || '(sistema)', tabla: tabla, registroId: String(id || ''), accion: 'CARGA_HISTORICA',
    campo: 'fecha', antes: 'registrado el ' + hoy_(), despues: 'con fecha ' + fecha });
}

/** ¿La velocidad exige que el Product Owner acepte la historia? */
function exigeAceptacion_() { return !!ajuste_('scrum.aceptacionPO'); }

/** Historia terminada para el cierre del sprint (ejecutada y, si se exige, aceptada por el PO). */
function terminada_(h) { return h.estado === ESTADO_HECHO && (!exigeAceptacion_() || !!h.aceptada); }

// ============================================================ BACKLOG
function apiGetBacklog_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const sprints = sprintsProyecto_(p.id);
  const sMap = {};
  sprints.forEach(function (s) { sMap[s.id] = s; });
  const epicas = Db.where('Epicas', { proyectoId: p.id }).sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); });
  const eMap = {};
  epicas.forEach(function (e) { eMap[e.id] = e; });
  const tareas = {};
  Db.where('Tareas', { proyectoId: p.id }).forEach(function (t) { (tareas[t.historiaId] = tareas[t.historiaId] || []).push(t); });
  const yo = Auth.email();
  const puedeEditar = Auth.can(p.id, 'PLAN_EDITAR');
  const actividad = actividadDaily_(p.id);
  const historias = historiasProyecto_(p.id).map(function (h) {
    const ts = (tareas[h.id] || []).map(tareaConNombres_);
    return Object.assign({}, h, {
      actividad: actividad[h.id] || [], puedeAsignar: puedeAsignar_(p.id),
      dor: estadoDoR_(h), epica: (eMap[h.epicaId] || {}).nombre || '', sprint: nombreSprint_(sMap[h.sprintId]),
      sprintEstado: (sMap[h.sprintId] || {}).estado || '', responsable: nombreUsuario_(h.responsableEmail),
      tareas: ts, tareasHechas: ts.filter(function (t) { return t.hecha; }).length,
      editable: puedeEditar || (!h.aprobada && String(h.creadoPor).toLowerCase() === yo)
    });
  });
  return {
    epicas: epicas, historias: historias,
    sprints: sprints.map(function (s) { return { id: s.id, numero: s.numero, nombre: nombreSprint_(s), estado: s.estado, fechaInicio: s.fechaInicio, fechaFin: s.fechaFin }; }),
    rolesUsuario: String(p.rolesUsuario || '').split('|').filter(function (x) { return x; }),
    puntosMax: ajuste_('historia.puntosMax'),
    permisos: { editar: puedeEditar, crear: esMiembro_(p.id) && !Auth.cerrado(p.id), planificar: Auth.can(p.id, 'SPRINT_GESTIONAR') || puedeEditar }
  };
}

function apiSaveEpica_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'PLAN_EDITAR');
  const nombre = requerido_(txt_(q.nombre, 120), 'nombre de la épica');
  const dup = Db.where('Epicas', { proyectoId: p.id }).filter(function (e) { return e.id !== q.id && String(e.nombre).toLowerCase() === nombre.toLowerCase(); })[0];
  if (dup) throw new Error('Ya existe la épica "' + nombre + '".');
  return Db.tx(function (tx) {
    if (q.id) return tx.update('Epicas', q.id, { nombre: nombre, descripcion: txt_(q.descripcion, 500) });
    const n = Db.where('Epicas', { proyectoId: p.id }).length;
    return tx.insert('Epicas', { proyectoId: p.id, nombre: nombre, descripcion: txt_(q.descripcion, 500), orden: n + 1, estado: 'Activa' });
  });
}

function apiDeleteEpica_(q) {
  const e = Db.get('Epicas', requerido_(q.id, 'épica'));
  if (!e) throw new Error('Épica no encontrada.');
  Auth.require(e.proyectoId, 'PLAN_EDITAR');
  const usadas = Db.where('Historias', { epicaId: e.id }).length;
  if (usadas) throw new Error('La épica tiene ' + usadas + ' historia(s). Cámbialas de épica antes de eliminarla.');
  return Db.tx(function (tx) { tx.remove('Epicas', e.id); return true; });
}

/** Normaliza y valida los datos de una historia. Devuelve { datos, advertencias }. */
function validarHistoria_(p, q) {
  const adv = [];
  // En una edición solo se cambian los campos enviados (no se borra lo que no llegó)
  const nuevo = !q.id;
  const datos = {};
  const largos = { titulo: 200, como: 120, quiero: 1000, para: 1000, criterios: 3000, epicaId: 20, release: 40, codigo: 30 };
  Object.keys(largos).forEach(function (k) { if (nuevo || q[k] !== undefined) datos[k] = txt_(q[k], largos[k]); });
  if (nuevo || q.prioridad !== undefined) datos.prioridad = PRIORIDAD_MOSCOW.indexOf(q.prioridad) >= 0 ? q.prioridad : 'Should';
  if (datos.titulo !== undefined && datos.titulo.length < 3) throw new Error('Escribe un título para la historia (al menos 3 caracteres).');
  if (datos.epicaId) {
    const e = Db.get('Epicas', datos.epicaId);
    if (!e || e.proyectoId !== p.id) throw new Error('La épica no pertenece a este proyecto.');
  }
  if (q.puntos !== undefined) {
    if (q.puntos === '' || q.puntos == null) datos.puntos = '';
    else {
      const n = Number(q.puntos);
      if (FIBONACCI.indexOf(n) < 0) throw new Error('Los puntos deben ser de la serie ' + FIBONACCI.join(', ') + '.');
      datos.puntos = n;
      const max = Number(ajuste_('historia.puntosMax')) || 13;
      if (n > max) adv.push('La historia tiene ' + n + ' puntos: conviene dividirla en historias de hasta ' + max + '.');
    }
  }
  if (q.responsableEmail !== undefined) {
    datos.responsableEmail = txt_(q.responsableEmail, 150).toLowerCase();
    if (datos.responsableEmail && !Db.where('Miembros', { proyectoId: p.id }).some(function (m) { return m.activo && String(m.email).toLowerCase() === datos.responsableEmail; })) {
      throw new Error('El responsable debe ser miembro del proyecto.');
    }
  }
  return { datos: datos, advertencias: adv };
}

function agregarRolUsuario_(tx, p, como) {
  if (!como) return;
  const lista = String(p.rolesUsuario || '').split('|').filter(function (x) { return x; });
  if (lista.some(function (x) { return x.toLowerCase() === como.toLowerCase(); })) return;
  lista.push(como);
  tx.update('Proyectos', p.id, { rolesUsuario: lista.join('|') });
}

function apiSaveHistoria_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  if (Auth.cerrado(p.id)) Auth.require(p.id, 'PLAN_EDITAR'); // lanza el mensaje de proyecto cerrado
  const puedeEditar = Auth.can(p.id, 'PLAN_EDITAR');
  const v = validarHistoria_(p, q);
  if (!q.id) {
    if (!esMiembro_(p.id)) throw new Error('Solo los miembros del proyecto pueden proponer historias.');
    const n = Db.where('Historias', { proyectoId: p.id }).reduce(function (m, h) { return Math.max(m, Number(h.orden) || 0); }, 0);
    return Db.tx(function (tx) {
      const h = tx.insert('Historias', Object.assign(v.datos, {
        proyectoId: p.id, orden: n + 1, estado: 'Planificado', origen: 'MANUAL', vecesArrastrada: 0,
        aprobada: puedeEditar, aprobadaPor: puedeEditar ? Auth.email() : '', creadoPor: Auth.email()
      }));
      agregarRolUsuario_(tx, p, v.datos.como);
      return { historia: h, advertencias: v.advertencias };
    });
  }
  const h = Db.get('Historias', q.id);
  if (!h || h.proyectoId !== p.id) throw new Error('Historia no encontrada.');
  Validar.vigente(h, q.actualizado, 'la historia');
  const propioBorrador = !h.aprobada && String(h.creadoPor).toLowerCase() === Auth.email();
  if (!puedeEditar && !propioBorrador) throw new Error('Solo el Product Owner (o quien la propuso, mientras sea borrador) puede editar esta historia.');
  const s = h.sprintId ? Db.get('Sprints', h.sprintId) : null;
  if (s && s.estado === 'Activo' && v.datos.puntos !== undefined && v.datos.puntos !== h.puntos) {
    if (txt_(q.justificacion).length < 10) throw new Error('La historia está en un sprint en curso: reestimarla es un cambio de alcance. Escribe la justificación.');
  }
  return Db.tx(function (tx) {
    const r = tx.update('Historias', h.id, v.datos);
    if (s && s.estado === 'Activo' && v.datos.puntos !== undefined && v.datos.puntos !== h.puntos) {
      const delta = puntosDe_(r) - puntosDe_(h);
      tx.insert('CambiosAlcance', { proyectoId: p.id, sprintId: s.id, itemTipo: 'HISTORIA', itemId: h.id, tipo: 'REESTIMA',
        unidadesDelta: delta, diasImpacto: delta > 0 ? impactoDias_(p, delta) : 0, justificacion: txt_(q.justificacion, 1000), versionId: '', email: Auth.email(), fecha: new Date() });
      Db.where('SprintHistorias', { sprintId: s.id, historiaId: h.id }).forEach(function (sh) { if (!sh.resultado) tx.update('SprintHistorias', sh.id, { puntos: puntosDe_(r) }); });
    }
    agregarRolUsuario_(tx, p, v.datos.como);
    return { historia: r, advertencias: v.advertencias };
  });
}

function apiAprobarHistoria_(q) {
  const h = Db.get('Historias', requerido_(q.id, 'historia'));
  if (!h) throw new Error('Historia no encontrada.');
  Auth.require(h.proyectoId, 'PLAN_EDITAR');
  if (h.aprobada) return h;
  return Db.tx(function (tx) { return tx.update('Historias', h.id, { aprobada: true, aprobadaPor: Auth.email() }); });
}

function apiDeleteHistoria_(q) {
  const h = Db.get('Historias', requerido_(q.id, 'historia'));
  if (!h) throw new Error('Historia no encontrada.');
  const propio = !h.aprobada && String(h.creadoPor).toLowerCase() === Auth.email();
  if (!propio) Auth.require(h.proyectoId, 'PLAN_EDITAR'); else Auth.requireView(h.proyectoId);
  if (h.sprintId) throw new Error('La historia está en un sprint: quítala del sprint antes de eliminarla.');
  if (Db.where('MovimientosHistoria', { historiaId: h.id }).length || Db.where('SprintHistorias', { historiaId: h.id }).length) {
    throw new Error('La historia ya tiene historial de trabajo y no se puede eliminar.');
  }
  if (Db.where('LineaBaseDetalle', { itemId: h.id }).length) throw new Error('La historia forma parte de una línea base y no se puede eliminar.');
  return Db.tx(function (tx) {
    Db.where('Tareas', { historiaId: h.id }).forEach(function (t) { tx.remove('Tareas', t.id); });
    Db.where('Adjuntos', { itemId: h.id }).forEach(function (x) { tx.remove('Adjuntos', x.id); });
    tx.remove('Historias', h.id);
    return true;
  });
}

function apiOrdenarBacklog_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'PLAN_EDITAR');
  const ids = (q.ids || []).map(String);
  const propias = {};
  historiasProyecto_(p.id).forEach(function (h) { propias[h.id] = h; });
  if (ids.some(function (id) { return !propias[id]; })) throw new Error('La lista contiene historias de otro proyecto.');
  return Db.tx(function (tx) {
    ids.forEach(function (id, i) { if (propias[id].orden !== i + 1) tx.update('Historias', id, { orden: i + 1 }); });
    return ids.length;
  });
}

// ------------------------------------------------------------ tareas
function puedeTrabajarHistoria_(h) {
  if (Auth.can(h.proyectoId, 'AVANCE_TODOS') || Auth.can(h.proyectoId, 'PLAN_EDITAR')) return true;
  if (!Auth.can(h.proyectoId, 'AVANCE_PROPIO')) return false;
  const r = String(h.responsableEmail || '').toLowerCase();
  return !r || r === Auth.email();
}

/** Tarea con los nombres de sus responsables (para pantallas). */
function tareaConNombres_(t) {
  return Object.assign({}, t, { responsable: t.responsableEmail ? nombreUsuario_(t.responsableEmail) : '', responsable2: t.responsable2Email ? nombreUsuario_(t.responsable2Email) : '' });
}

function idsDaily_(v) {
  const a = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
  const out = [];
  a.forEach(function (x) { const id = String(x || '').trim(); if (id && out.indexOf(id) < 0) out.push(id); });
  return out;
}

/** Qué dijo el daily de cada historia: tareas que se hicieron o se harán, y bloqueos. { historiaId: [ {fecha, usuario, tipo, tarea} ] } */
function actividadDaily_(pid) {
  const tareas = {};
  Db.where('Tareas', { proyectoId: pid }).forEach(function (t) { tareas[t.id] = t; });
  const out = {};
  const add = function (hid, x) { (out[hid] = out[hid] || []).push(x); };
  Db.where('Daily', { proyectoId: pid }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; }).forEach(function (d) {
    const usuario = nombreUsuario_(d.email);
    idsDaily_(d.tareasHice).forEach(function (id) { const t = tareas[id]; if (t) add(t.historiaId, { fecha: d.fecha, usuario: usuario, tipo: 'hice', tarea: t.descripcion }); });
    idsDaily_(d.tareasHare).forEach(function (id) { const t = tareas[id]; if (t) add(t.historiaId, { fecha: d.fecha, usuario: usuario, tipo: 'hare', tarea: t.descripcion }); });
    if (d.tieneImpedimento && d.historiaBloqueoId) add(d.historiaBloqueoId, { fecha: d.fecha, usuario: usuario, tipo: 'bloqueo', tarea: d.impedimento, resuelto: !!d.resuelto });
  });
  Object.keys(out).forEach(function (k) { out[k] = out[k].slice(0, 15); });
  return out;
}

/** Correos de las personas activas del equipo del proyecto. */
function equipoActivo_(pid) {
  return Db.where('Miembros', { proyectoId: pid }).filter(function (m) { return m.activo; })
    .map(function (m) { return String(m.email).toLowerCase(); });
}

/** Quien reparte el trabajo (Product Owner, líder, Scrum Master). */
function puedeAsignar_(pid) {
  return Auth.can(pid, 'AVANCE_TODOS') || Auth.can(pid, 'PLAN_EDITAR') || Auth.can(pid, 'SPRINT_GESTIONAR');
}

function apiSaveTarea_(q) {
  const h = Db.get('Historias', requerido_(q.historiaId, 'historia'));
  if (!h) throw new Error('Historia no encontrada.');
  Auth.requireView(h.proyectoId);
  if (Auth.cerrado(h.proyectoId)) Auth.require(h.proyectoId, 'PLAN_EDITAR');
  if (!puedeTrabajarHistoria_(h) && !puedeAsignar_(h.proyectoId)) throw new Error('Solo el responsable de la historia (o quien gestiona el avance) puede editar sus tareas.');
  const datos = { descripcion: txt_(q.descripcion, 300) };
  const hoy = hoy_();
  if (q.hecha !== undefined) {
    datos.hecha = q.hecha === true || q.hecha === 'true';
    datos.fechaHecha = datos.hecha ? hoy : '';
  }
  const equipo = equipoActivo_(h.proyectoId);
  ['responsableEmail', 'responsable2Email'].forEach(function (k) {
    if (q[k] === undefined) return;
    const e = txt_(q[k], 150).toLowerCase();
    if (e && equipo.indexOf(e) < 0) throw new Error(e + ' no es parte del equipo de este proyecto.');
    datos[k] = e;
  });
  if (datos.responsableEmail === undefined && datos.responsable2Email) {
    const t0 = q.id ? Db.get('Tareas', q.id) : null;
    if (!(t0 && t0.responsableEmail)) throw new Error('Primero elige el responsable principal y luego el segundo.');
  }
  if (datos.responsableEmail && datos.responsable2Email && datos.responsableEmail === datos.responsable2Email) datos.responsable2Email = '';
  if (q.fechaPlan !== undefined) datos.fechaPlan = Validar.fecha(q.fechaPlan, 'Fecha programada', false);
  // Asignar a otras personas lo hace quien reparte el trabajo; cada quien puede tomar una tarea para sí
  const reparte = puedeAsignar_(h.proyectoId);
  if (!reparte) {
    ['responsableEmail', 'responsable2Email'].forEach(function (k) {
      if (datos[k] && datos[k] !== Auth.email()) throw new Error('Solo el Product Owner, el Scrum Master o el líder asignan tareas a otras personas.');
    });
  }
  return Db.tx(function (tx) {
    if (q.id) {
      const t = Db.get('Tareas', q.id);
      if (!t || t.historiaId !== h.id) throw new Error('Tarea no encontrada.');
      if (!datos.descripcion) delete datos.descripcion;
      if (datos.responsableEmail === '' && t.responsable2Email && datos.responsable2Email === undefined) datos.responsable2Email = '';
      return tx.update('Tareas', t.id, datos);
    }
    if (datos.descripcion.length < 2) throw new Error('Describe la tarea.');
    return tx.insert('Tareas', Object.assign({ historiaId: h.id, proyectoId: h.proyectoId, hecha: false }, datos));
  });
}

function apiDeleteTarea_(q) {
  const t = Db.get('Tareas', requerido_(q.id, 'tarea'));
  if (!t) throw new Error('Tarea no encontrada.');
  const h = Db.get('Historias', t.historiaId);
  Auth.requireView(h.proyectoId);
  if (Auth.cerrado(h.proyectoId)) Auth.require(h.proyectoId, 'PLAN_EDITAR');
  if (!puedeTrabajarHistoria_(h) && !puedeAsignar_(h.proyectoId)) throw new Error('No tienes permiso para editar esta historia.');
  return Db.tx(function (tx) { tx.remove('Tareas', t.id); return true; });
}

// ============================================================ SPRINTS
function apiListSprints_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const hist = historiasProyecto_(p.id);
  return {
    sprints: sprintsProyecto_(p.id).map(function (s) {
      const hs = hist.filter(function (h) { return h.sprintId === s.id; });
      return Object.assign({}, s, { nombre: nombreSprint_(s), historias: hs.length,
        puntos: hs.reduce(function (a, h) { return a + puntosDe_(h); }, 0),
        hechos: hs.filter(function (h) { return h.estado === ESTADO_HECHO; }).reduce(function (a, h) { return a + puntosDe_(h); }, 0) });
    }),
    duracion: p.duracionSprintDias,
    permisos: { gestionar: Auth.can(p.id, 'SPRINT_GESTIONAR') }
  };
}

/** Crea los sprints que faltan desde el último sprint (o el inicio) hasta la fecha fin del proyecto. */
function apiGenerarSprints_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  const cal = calendarioProyecto_(p);
  const dur = Number(p.duracionSprintDias) || ajuste_('scrum.duracionSprint');
  const existentes = sprintsProyecto_(p.id);
  let numero = existentes.length ? existentes[existentes.length - 1].numero : 0;
  let inicio = existentes.length ? Calc.sumarHabiles(Calc.addDays(finSprint_(existentes[existentes.length - 1]), 1), 0, cal) : Calc.sumarHabiles(p.fechaInicio, 0, cal);
  const hasta = q.hasta ? Validar.fecha(q.hasta, 'Hasta', true) : p.fechaFinPlan;
  const nuevos = [];
  while (inicio <= hasta && nuevos.length < 60) {
    let fin = Calc.sumarHabiles(inicio, dur - 1, cal);
    if (fin > hasta) fin = hasta;
    numero++;
    nuevos.push({ proyectoId: p.id, numero: numero, nombre: 'Sprint ' + numero, objetivo: '', fechaInicio: inicio, fechaFin: fin, estado: 'Planificado',
      puntosComprometidos: '', puntosCompletados: '' });
    inicio = Calc.sumarHabiles(Calc.addDays(fin, 1), 0, cal);
  }
  if (!nuevos.length) throw new Error('Ya hay sprints planificados hasta la fecha fin del proyecto.');
  // Un último sprint muy corto (menos de la mitad de la duración) se suma al anterior
  const ultimoNuevo = nuevos[nuevos.length - 1];
  let extender = null;
  if (Calc.contarHabiles(ultimoNuevo.fechaInicio, ultimoNuevo.fechaFin, cal) < Math.ceil(dur / 2)) {
    if (nuevos.length > 1) { nuevos[nuevos.length - 2].fechaFin = ultimoNuevo.fechaFin; nuevos.pop(); }
    else if (existentes.length && existentes[existentes.length - 1].estado === 'Planificado') { extender = existentes[existentes.length - 1]; nuevos.pop(); }
  }
  if (!nuevos.length && !extender) throw new Error('Ya hay sprints planificados hasta la fecha fin del proyecto.');
  return Db.tx(function (tx) {
    if (extender) tx.update('Sprints', extender.id, { fechaFin: ultimoNuevo.fechaFin });
    const creados = nuevos.map(function (n) { return tx.insert('Sprints', n); });
    return extender && !creados.length ? [Db.get('Sprints', extender.id)] : creados;
  });
}

/**
 * Crea un sprint suelto a continuación del último (o en las fechas indicadas).
 * Por defecto empieza el día hábil siguiente al último sprint y dura lo configurado en el proyecto.
 */
function apiCrearSprint_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  const cal = calendarioProyecto_(p);
  const dur = Number(p.duracionSprintDias) || ajuste_('scrum.duracionSprint');
  const existentes = sprintsProyecto_(p.id);
  const ultimo = existentes[existentes.length - 1];
  const ini = q.fechaInicio ? Validar.fecha(q.fechaInicio, 'Inicio del sprint', true)
    : Calc.sumarHabiles(ultimo ? Calc.addDays(finSprint_(ultimo), 1) : p.fechaInicio, 0, cal);
  const fin = q.fechaFin ? Validar.fecha(q.fechaFin, 'Fin del sprint', true) : Calc.sumarHabiles(ini, dur - 1, cal);
  if (fin < ini) throw new Error('El fin del sprint no puede ser anterior a su inicio.');
  if (!Calc.contarHabiles(ini, fin, cal)) throw new Error('El sprint no tiene días hábiles.');
  const cruce = sprintQueSeCruza_(p.id, ini, fin);
  if (cruce) throw new Error('Las fechas se cruzan con ' + nombreSprint_(cruce) + ' (' + inicioSprint_(cruce) + ' a ' + finSprint_(cruce) + ').');
  if (ultimo && ini < inicioSprint_(ultimo)) throw new Error('El nuevo sprint debe ir después de ' + nombreSprint_(ultimo) + ' (termina el ' + finSprint_(ultimo) + ').');
  const numero = ultimo ? Number(ultimo.numero) + 1 : 1;
  return Db.tx(function (tx) {
    return tx.insert('Sprints', { proyectoId: p.id, numero: numero, nombre: txt_(q.nombre, 80) || 'Sprint ' + numero, objetivo: txt_(q.objetivo, 500),
      fechaInicio: ini, fechaFin: fin, estado: 'Planificado', puntosComprometidos: '', puntosCompletados: '' });
  });
}

function crearSprintSiguiente_(tx, p, previo, finPrevio) {
  const cal = calendarioProyecto_(p);
  const dur = Number(p.duracionSprintDias) || 5;
  const inicio = Calc.sumarHabiles(Calc.addDays(finPrevio || finSprint_(previo), 1), 0, cal);
  return tx.insert('Sprints', { proyectoId: p.id, numero: previo.numero + 1, nombre: 'Sprint ' + (previo.numero + 1), objetivo: '',
    fechaInicio: inicio, fechaFin: Calc.sumarHabiles(inicio, dur - 1, cal), estado: 'Planificado' });
}

function apiSaveSprint_(q) {
  const s = Db.get('Sprints', requerido_(q.id, 'sprint'));
  if (!s) throw new Error('Sprint no encontrado.');
  const p = proyectoScrum_(s.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  Validar.vigente(s, q.actualizado, 'el sprint');
  const datos = { nombre: txt_(q.nombre || s.nombre, 80), objetivo: txt_(q.objetivo, 500) };
  if (s.estado === 'Planificado') {
    const ini = Validar.fecha(q.fechaInicio || s.fechaInicio, 'Inicio del sprint', true);
    const fin = Validar.fecha(q.fechaFin || s.fechaFin, 'Fin del sprint', true);
    if (fin < ini) throw new Error('El fin del sprint no puede ser anterior a su inicio.');
    const cruce = sprintQueSeCruza_(p.id, ini, fin, s.id);
    if (cruce) throw new Error('Las fechas se cruzan con ' + nombreSprint_(cruce) + ' (' + inicioSprint_(cruce) + ' a ' + finSprint_(cruce) + ').');
    if (!Calc.contarHabiles(ini, fin, calendarioProyecto_(p))) throw new Error('El sprint no tiene días hábiles.');
    datos.fechaInicio = ini; datos.fechaFin = fin;
  } else if ((q.fechaInicio && q.fechaInicio !== s.fechaInicio) || (q.fechaFin && q.fechaFin !== s.fechaFin)) {
    throw new Error('Las fechas de un sprint iniciado no se cambian. Si hace falta más tiempo, el trabajo pendiente pasa al siguiente sprint al cerrarlo.');
  }
  return Db.tx(function (tx) {
    const r = tx.update('Sprints', s.id, datos);
    if (datos.fechaInicio) {
      Db.where('Historias', { sprintId: s.id }).forEach(function (h) {
        const fin = h.fechaFinPlan && h.fechaFinPlan >= datos.fechaInicio && h.fechaFinPlan <= datos.fechaFin ? h.fechaFinPlan : datos.fechaFin;
        tx.update('Historias', h.id, { fechaInicioPlan: datos.fechaInicio, fechaFinPlan: fin });
      });
    }
    return r;
  });
}

/** Capacidad del sprint en días-persona y alerta contra lo comprometido. */
function capacidadSprint_(p, s, hs) {
  const cal = calendarioProyecto_(p);
  const diasSprint = Calc.contarHabiles(s.fechaInicio, s.fechaFin, cal);
  const filas = {};
  Db.where('Capacidad', { sprintId: s.id }).forEach(function (c) { filas[String(c.email).toLowerCase()] = c; });
  const miembros = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) {
    return m.activo && rolTiene_(m, 'AVANCE_PROPIO'); // Developers: quienes ejecutan el trabajo
  });
  const equipo = miembros.map(function (m) {
    const e = String(m.email).toLowerCase(), c = filas[e];
    const ded = (Number(m.dedicacionPct) || 100) / 100;
    const dias = c && c.diasDisponibles !== '' && c.diasDisponibles != null ? Number(c.diasDisponibles) : diasSprint;
    return { email: e, nombre: nombreUsuario_(e), diasDisponibles: dias, dedicacion: ded, diasPersona: Calc.round(dias * ded, 2) };
  });
  const diasPersona = equipo.reduce(function (a, x) { return a + x.diasPersona; }, 0);
  const puntos = hs.reduce(function (a, h) { return a + puntosDe_(h); }, 0);
  // Productividad histórica: puntos completados por día-persona en sprints cerrados
  let ratio = null;
  const cerrados = sprintsProyecto_(p.id).filter(function (x) { return x.estado === 'Cerrado'; }).slice(-3);
  const totP = cerrados.reduce(function (a, x) { return a + (Number(x.puntosCompletados) || 0); }, 0);
  const totD = cerrados.reduce(function (a, x) {
    return a + Db.where('Capacidad', { sprintId: x.id }).reduce(function (b, c) { return b + (Number(c.diasDisponibles) || 0); }, 0);
  }, 0);
  if (totP > 0 && totD > 0) ratio = totP / totD;
  else if (cerrados.length && totP > 0) ratio = totP / (cerrados.length * Math.max(1, diasPersona));
  const sugerido = ratio ? Math.round(ratio * diasPersona) : null;
  let alerta = null;
  if (sugerido != null && puntos > sugerido * 1.1) {
    alerta = 'Se comprometen ' + puntos + ' puntos y, con la capacidad disponible, el equipo suele completar unos ' + sugerido + '. Considera sacar historias de menor prioridad.';
  }
  return { diasSprint: diasSprint, equipo: equipo, diasPersona: Calc.round(diasPersona, 1), puntos: puntos, sugerido: sugerido, alerta: alerta };
}

function apiGetSprint_(q) {
  const s = Db.get('Sprints', requerido_(q.id, 'sprint'));
  if (!s) throw new Error('Sprint no encontrado.');
  const p = proyectoScrum_(s.proyectoId);
  Auth.requireView(p.id);
  const hs = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id; });
  const listas = historiasProyecto_(p.id).filter(function (h) { return !h.sprintId && estadoDoR_(h) === 'Lista'; });
  const cambios = Db.where('CambiosAlcance', { proyectoId: p.id }).filter(function (c) { return c.sprintId === s.id; });
  const hMap = {};
  historiasProyecto_(p.id).forEach(function (h) { hMap[h.id] = h; });
  const deco = function (h) { return Object.assign({}, h, { dor: estadoDoR_(h), responsable: nombreUsuario_(h.responsableEmail) }); };
  return {
    proyecto: { id: p.id, nombre: p.nombre, duracionSprintDias: p.duracionSprintDias },
    sprint: Object.assign({}, s, { nombre: nombreSprint_(s), inicioEfectivo: inicioSprint_(s) }),
    historias: hs.map(deco), disponibles: listas.map(deco),
    capacidad: capacidadSprint_(p, s, hs),
    burndown: s.estado === 'Planificado' ? null : burndownSprint_(p, s),
    cambios: cambios.map(function (c) { return Object.assign({}, c, { historia: (hMap[c.itemId] || {}).titulo || c.itemId, usuario: nombreUsuario_(c.email) }); }),
    eventos: Db.where('EventosScrum', { proyectoId: p.id }).filter(function (e) { return String(e.sprintIds).split(',').indexOf(s.id) >= 0 && e.tipo !== 'DAILY'; }),
    hayActivo: !!sprintActivo_(p.id),
    motivos: Db.all('Motivos').filter(function (m) { return m.activo; }).map(function (m) { return { id: m.id, motivo: m.motivo }; }),
    permisos: { gestionar: Auth.can(p.id, 'SPRINT_GESTIONAR'), editarPlan: Auth.can(p.id, 'PLAN_EDITAR') },
    exigeAceptacion: exigeAceptacion_(), cargaHistorica: !!p.cargaHistorica
  };
}

function puedePlanificar_(pid) { return Auth.can(pid, 'SPRINT_GESTIONAR') || Auth.can(pid, 'PLAN_EDITAR'); }

function apiAsignarHistoriaSprint_(q) {
  const h = Db.get('Historias', requerido_(q.historiaId, 'historia'));
  const s = Db.get('Sprints', requerido_(q.sprintId, 'sprint'));
  if (!h || !s || h.proyectoId !== s.proyectoId) throw new Error('Historia o sprint no encontrados.');
  const p = proyectoScrum_(s.proyectoId);
  if (!puedePlanificar_(p.id)) Auth.require(p.id, 'SPRINT_GESTIONAR');
  if (s.estado === 'Cerrado') throw new Error('El sprint ya está cerrado.');
  if (estadoDoR_(h) !== 'Lista') throw new Error('La historia no está lista para un sprint (' + estadoDoR_(h).toLowerCase() + ').');
  const fin = q.fechaFinPlan ? Validar.fecha(q.fechaFinPlan, 'Fecha comprometida', true) : s.fechaFin;
  if (fin < inicioSprint_(s) || fin > s.fechaFin) throw new Error('La fecha comprometida debe estar dentro del sprint (' + inicioSprint_(s) + ' a ' + s.fechaFin + ').');
  if (h.sprintId === s.id) {
    return Db.tx(function (tx) { return tx.update('Historias', h.id, { fechaFinPlan: fin }); });
  }
  const anterior = h.sprintId ? Db.get('Sprints', h.sprintId) : null;
  if (anterior && anterior.estado === 'Activo') throw new Error('La historia está en el sprint en curso. Quítala primero (queda registrado como cambio de alcance).');
  const activo = s.estado === 'Activo';
  const justif = txt_(q.justificacion, 1000);
  if (activo && justif.length < 10) throw new Error('El sprint ya empezó: agregar una historia es un cambio de alcance. Escribe la justificación (al menos 10 caracteres).');
  const res = Db.tx(function (tx) {
    if (anterior) Db.where('SprintHistorias', { sprintId: anterior.id, historiaId: h.id }).forEach(function (sh) { tx.remove('SprintHistorias', sh.id); });
    const iniS = inicioSprint_(s);
    const inicio = activo ? hoy_() : iniS;
    const r = tx.update('Historias', h.id, { sprintId: s.id, fechaInicioPlan: inicio < iniS ? iniS : inicio, fechaFinPlan: fin < inicio ? s.fechaFin : fin });
    tx.insert('SprintHistorias', { sprintId: s.id, historiaId: h.id, proyectoId: p.id, puntos: puntosDe_(h), tipo: activo ? 'AGREGADA' : 'PLANIFICADA', resultado: '', fecha: hoy_() });
    let dias = 0;
    if (activo) {
      dias = impactoDias_(p, puntosDe_(h));
      tx.insert('CambiosAlcance', { proyectoId: p.id, sprintId: s.id, itemTipo: 'HISTORIA', itemId: h.id, tipo: 'AGREGA', unidadesDelta: puntosDe_(h),
        diasImpacto: dias, justificacion: justif, versionId: '', email: Auth.email(), fecha: new Date() });
    }
    return { historia: r, cambioAlcance: activo, diasImpacto: dias };
  });
  if (res.cambioAlcance) avisarChat_(p, '➕ *' + p.nombre + '*: cambio de alcance en ' + nombreSprint_(s) + ': entra "' + h.titulo + '" (' + puntosDe_(h) + ' pts, ~' + res.diasImpacto + ' día(s)).\nMotivo: ' + justif + ' — ' + nombreUsuario_(Auth.email()));
  return res;
}

function apiQuitarHistoriaSprint_(q) {
  const h = Db.get('Historias', requerido_(q.historiaId, 'historia'));
  if (!h || !h.sprintId) throw new Error('La historia no está en un sprint.');
  const s = Db.get('Sprints', h.sprintId);
  const p = proyectoScrum_(h.proyectoId);
  if (!puedePlanificar_(p.id)) Auth.require(p.id, 'SPRINT_GESTIONAR');
  if (s.estado === 'Cerrado') throw new Error('El sprint ya está cerrado.');
  if (h.estado === ESTADO_HECHO) throw new Error('La historia ya está ejecutada: no se puede quitar del sprint.');
  const activo = s.estado === 'Activo';
  const justif = txt_(q.justificacion, 1000);
  if (activo && justif.length < 10) throw new Error('El sprint ya empezó: quitar una historia es un cambio de alcance. Escribe la justificación.');
  return Db.tx(function (tx) {
    Db.where('SprintHistorias', { sprintId: s.id, historiaId: h.id }).forEach(function (sh) {
      if (activo) tx.update('SprintHistorias', sh.id, { resultado: 'QUITADA', fechaSalida: hoy_() }); else tx.remove('SprintHistorias', sh.id);
    });
    if (activo) {
      tx.insert('CambiosAlcance', { proyectoId: p.id, sprintId: s.id, itemTipo: 'HISTORIA', itemId: h.id, tipo: 'QUITA', unidadesDelta: -puntosDe_(h),
        diasImpacto: 0, justificacion: justif, versionId: '', email: Auth.email(), fecha: new Date() });
    }
    return tx.update('Historias', h.id, { sprintId: '', fechaInicioPlan: '', fechaFinPlan: '', estado: 'Planificado' });
  });
}

function apiSaveCapacidad_(q) {
  const s = Db.get('Sprints', requerido_(q.sprintId, 'sprint'));
  if (!s) throw new Error('Sprint no encontrado.');
  const p = proyectoScrum_(s.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  if (s.estado === 'Cerrado') throw new Error('El sprint ya está cerrado.');
  const max = Calc.contarHabiles(s.fechaInicio, s.fechaFin, calendarioProyecto_(p));
  const actuales = {};
  Db.where('Capacidad', { sprintId: s.id }).forEach(function (c) { actuales[String(c.email).toLowerCase()] = c; });
  const filas = (q.filas || []).map(function (f) {
    return { email: Validar.correo(f.email, 'Miembro'), dias: Validar.numero(f.diasDisponibles, 'Días disponibles', 0, max, 1, true) };
  });
  return Db.tx(function (tx) {
    filas.forEach(function (f) {
      const c = actuales[f.email];
      if (c) tx.update('Capacidad', c.id, { diasDisponibles: f.dias });
      else tx.insert('Capacidad', { sprintId: s.id, proyectoId: p.id, email: f.email, diasDisponibles: f.dias, horasDia: '' });
    });
    return filas.length;
  });
}

function apiIniciarSprint_(q) {
  const s = Db.get('Sprints', requerido_(q.id, 'sprint'));
  if (!s) throw new Error('Sprint no encontrado.');
  const p = proyectoScrum_(s.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  if (s.estado !== 'Planificado') throw new Error('El sprint ya fue iniciado.');
  const act = sprintActivo_(p.id);
  if (act) throw new Error(nombreSprint_(act) + ' sigue en curso. Ciérralo antes de iniciar otro.');
  const anteriores = sprintsProyecto_(p.id).filter(function (x) { return x.numero < s.numero && x.estado === 'Planificado'; });
  if (anteriores.length) throw new Error('Primero inicia (o elimina) ' + nombreSprint_(anteriores[0]) + '.');
  const hs = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id; });
  if (!hs.length) throw new Error('Agrega historias al sprint antes de iniciarlo.');
  const sinEstimar = hs.filter(function (h) { return h.puntos === '' || h.puntos == null; });
  if (sinEstimar.length) throw new Error('Hay ' + sinEstimar.length + ' historia(s) sin estimar en el sprint.');
  const objetivo = txt_(q.objetivo || s.objetivo, 500);
  if (objetivo.length < 5) throw new Error('Escribe el objetivo del sprint (Sprint Goal).');
  const previo = sprintsProyecto_(p.id).filter(function (x) { return x.numero < s.numero && x.estado === 'Cerrado'; }).pop();
  const hoy = fechaEfectiva_(p, q.fecha, previo ? finSprint_(previo) : '', 'La fecha de inicio');
  if (hoy > s.fechaFin) throw new Error('La fecha de inicio es posterior al fin del sprint (' + fechaTxt_(s.fechaFin) + ').');
  const r = Db.tx(function (tx) {
    const puntos = hs.reduce(function (a, h) { return a + puntosDe_(h); }, 0);
    Db.where('SprintHistorias', { sprintId: s.id }).forEach(function (sh) {
      if (sh.tipo === 'PLANIFICADA') tx.update('SprintHistorias', sh.id, { tipo: 'COMPROMETIDA', fecha: s.fechaInicio < hoy ? s.fechaInicio : hoy, puntos: puntosDe_(hs.filter(function (h) { return h.id === sh.historiaId; })[0] || {}) });
    });
    // Si arranca antes de lo planificado, las historias se comprometen desde el inicio real
    if (hoy < s.fechaInicio) hs.forEach(function (h) { if (!h.fechaInicioPlan || h.fechaInicioPlan > hoy) tx.update('Historias', h.id, { fechaInicioPlan: hoy }); });
    auditarHistorico_(tx, 'Sprints', s.id, hoy);
    return tx.update('Sprints', s.id, { estado: 'Activo', objetivo: objetivo, puntosComprometidos: puntos, fechaInicioReal: hoy, historico: hoy < hoy_() });
  });
  avisarChat_(p, '🚀 *' + p.nombre + '*: inició ' + nombreSprint_(s) + ' (' + Calc.round(r.puntosComprometidos, 1) + ' puntos, hasta el ' + fechaTxt_(s.fechaFin) + ').\n🎯 ' + objetivo);
  return r;
}

/**
 * Cierra el sprint: lo ejecutado suma a la velocidad; lo no terminado pasa
 * solo al siguiente sprint (se crea si no existe) con el motivo del desfase.
 */
function apiCerrarSprint_(q) {
  const s = Db.get('Sprints', requerido_(q.id, 'sprint'));
  if (!s) throw new Error('Sprint no encontrado.');
  const p = proyectoScrum_(s.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  if (s.estado !== 'Activo') throw new Error('Solo se cierra un sprint en curso.');
  const cal = calendarioProyecto_(p);
  const hs = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id; });
  const pendientes = hs.filter(function (h) { return !terminada_(h); });
  const motivos = q.motivos || {};
  const faltan = pendientes.filter(function (h) { return !motivos[h.id] || !Db.get('Motivos', motivos[h.id]); });
  if (faltan.length) throw new Error('Indica el motivo por el que no se terminó' + (exigeAceptacion_() ? ' (o no la aceptó el Product Owner)' : '') + ': ' + faltan.map(function (h) { return '"' + h.titulo + '"'; }).join(', ') + '.');
  const hechos = hs.filter(terminada_).reduce(function (a, h) { return a + puntosDe_(h); }, 0);
  const hoy = fechaEfectiva_(p, q.fecha, inicioSprint_(s), 'La fecha de cierre');
  const ultimoMov = Db.where('MovimientosHistoria', { proyectoId: p.id }).filter(function (m) { return m.sprintId === s.id; })
    .reduce(function (m, x) { return x.fecha > m ? x.fecha : m; }, '');
  if (ultimoMov && hoy < ultimoMov) throw new Error('El sprint tiene movimientos del ' + fechaTxt_(ultimoMov) + ': no se puede cerrar con una fecha anterior.');
  const finEf = hoy < s.fechaFin ? hoy : s.fechaFin;
  const res = Db.tx(function (tx) {
    let sig = pendientes.length ? sprintsProyecto_(p.id).filter(function (x) { return x.numero > s.numero && x.estado === 'Planificado'; })[0] : null;
    if (pendientes.length && !sig) sig = crearSprintSiguiente_(tx, p, s, finEf);
    Db.where('SprintHistorias', { sprintId: s.id }).forEach(function (sh) {
      if (sh.resultado) return;
      const h = hs.filter(function (x) { return x.id === sh.historiaId; })[0];
      if (h) tx.update('SprintHistorias', sh.id, { resultado: terminada_(h) ? 'COMPLETADA' : 'ARRASTRADA', fechaSalida: hoy });
    });
    pendientes.forEach(function (h) {
      const finAnt = h.fechaFinPlan || s.fechaFin;
      tx.update('Historias', h.id, { sprintId: sig.id, fechaInicioPlan: sig.fechaInicio, fechaFinPlan: sig.fechaFin, vecesArrastrada: (Number(h.vecesArrastrada) || 0) + 1 });
      tx.insert('SprintHistorias', { sprintId: sig.id, historiaId: h.id, proyectoId: p.id, puntos: puntosDe_(h), tipo: 'ARRASTRADA', resultado: '', fecha: hoy });
      tx.insert('Desfases', { proyectoId: p.id, itemTipo: 'HISTORIA', itemId: h.id, sprintId: s.id, motivoId: motivos[h.id],
        diasImpacto: Math.max(0, diasEntre_(finAnt, sig.fechaFin, cal)), unidadesImpacto: puntosDe_(h),
        descripcion: txt_((q.comentarios || {})[h.id] || 'No se terminó en ' + nombreSprint_(s), 500), email: Auth.email(), fecha: hoy });
    });
    const r = tx.update('Sprints', s.id, { estado: 'Cerrado', puntosCompletados: hechos, cerradoPor: Auth.email(),
      fechaCierre: hoy < hoy_() ? new Date(hoy + 'T18:00:00') : new Date(), fechaFinReal: hoy < s.fechaFin ? hoy : '', historico: !!s.historico || hoy < hoy_() });
    auditarHistorico_(tx, 'Sprints', s.id, hoy);
    snapshotScrum_(tx, Db.get('Proyectos', p.id));
    return { sprint: r, completados: hechos, arrastradas: pendientes.length, siguiente: sig ? nombreSprint_(sig) : null };
  });
  avisarChat_(p, '🏁 *' + p.nombre + '*: cerró ' + nombreSprint_(s) + ' con ' + hechos + ' de ' + (Number(s.puntosComprometidos) || 0) + ' puntos comprometidos.' +
    (res.arrastradas ? '\n↻ ' + res.arrastradas + ' historia(s) pasan a ' + res.siguiente + '.' : ''));
  return res;
}

/** Burndown del sprint: pendiente real (incluye lo agregado) e ideal. */
function burndownSprint_(p, s) {
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const dias = Calc.diasHabilesEntre(inicioSprint_(s), finSprint_(s), cal);
  const filas = Db.where('SprintHistorias', { sprintId: s.id });
  const movs = Db.where('MovimientosHistoria', { proyectoId: p.id }).filter(function (m) { return m.sprintId === s.id; });
  const comprometido = Number(s.puntosComprometidos) || filas.filter(function (f) { return f.tipo !== 'AGREGADA'; }).reduce(function (a, f) { return a + (Number(f.puntos) || 0); }, 0);
  return dias.map(function (d, i) {
    const alcance = filas.filter(function (f) { return f.fecha <= d && !(f.resultado === 'QUITADA' && f.fechaSalida && f.fechaSalida <= d); })
      .reduce(function (a, f) { return a + (Number(f.puntos) || 0); }, 0);
    const hecho = movs.filter(function (m) { return m.fecha <= d; }).reduce(function (a, m) {
      return a + (m.a === ESTADO_HECHO ? (Number(m.puntos) || 0) : 0) - (m.de === ESTADO_HECHO ? (Number(m.puntos) || 0) : 0);
    }, 0);
    return { fecha: d, ideal: Calc.round(comprometido * (dias.length > 1 ? 1 - i / (dias.length - 1) : 0), 2), pendiente: d <= hoy ? Math.max(0, alcance - hecho) : null, alcance: d <= hoy ? alcance : null };
  });
}

// ============================================================ TABLERO
function apiGetTablero_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const sprints = sprintsProyecto_(p.id);
  const s = q.sprintId ? sprints.filter(function (x) { return x.id === q.sprintId; })[0] : (sprintActivo_(p.id) || sprints.filter(function (x) { return x.estado === 'Planificado'; })[0] || sprints[sprints.length - 1]);
  if (!s) return { sprint: null, sprints: [], columnas: [] };
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const tareas = {};
  Db.where('Tareas', { proyectoId: p.id }).forEach(function (t) { (tareas[t.historiaId] = tareas[t.historiaId] || []).push(t); });
  const impedidos = {};
  const bloqueos = {};
  Db.where('Daily', { proyectoId: p.id }).forEach(function (d) {
    if (d.tieneImpedimento && !d.resuelto) {
      impedidos[String(d.email).toLowerCase()] = d.impedimento;
      if (d.historiaBloqueoId) bloqueos[d.historiaBloqueoId] = d.impedimento;
    }
  });
  const lb = {};
  if (p.lineaBaseVigente) detalleLB_(p.lineaBaseVigente).forEach(function (d) { lb[d.itemId] = d; });
  const yo = Auth.email();
  const hs = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id; }).map(function (h) {
    const ts = tareas[h.id] || [];
    const desde = String(h.fechaEstado || h.creado || '').substring(0, 10) || hoy;
    const compromiso = lb[h.id] ? lb[h.id].fechaFinPlan : h.fechaFinPlan;
    return {
      id: h.id, codigo: h.codigo, titulo: h.titulo, puntos: h.puntos, estado: h.estado, responsableEmail: h.responsableEmail,
      responsable: nombreUsuario_(h.responsableEmail), tareas: ts.length, tareasHechas: ts.filter(function (t) { return t.hecha; }).length,
      diasEnEstado: Math.max(0, diasEntre_(desde, hoy, cal)), vencida: h.estado !== ESTADO_HECHO && compromiso && compromiso < hoy,
      fechaFinPlan: compromiso, vecesArrastrada: h.vecesArrastrada, observacion: h.observacion, actualizado: h.actualizado || h.creado,
      aceptada: !!h.aceptada, fechaEjecutado: h.fechaEjecutado,
      impedimento: bloqueos[h.id] || (h.responsableEmail ? impedidos[String(h.responsableEmail).toLowerCase()] || '' : ''),
      bloqueada: !!bloqueos[h.id],
      puedeMover: puedeTrabajarHistoria_(h) && s.estado === 'Activo' && !Auth.cerrado(p.id), mia: String(h.responsableEmail).toLowerCase() === yo
    };
  });
  return {
    sprint: Object.assign({}, s, { nombre: nombreSprint_(s), inicioEfectivo: inicioSprint_(s), diasRestantes: s.estado === 'Activo' ? Math.max(0, Calc.contarHabiles(hoy >= inicioSprint_(s) ? Calc.addDays(hoy, 1) : inicioSprint_(s), s.fechaFin, cal)) : null }),
    sprints: sprints.map(function (x) { return { id: x.id, nombre: nombreSprint_(x), estado: x.estado }; }),
    columnas: ESTADOS_HISTORIA.map(function (e) {
      const cards = hs.filter(function (h) { return h.estado === e; });
      return { estado: e, historias: cards, puntos: cards.reduce(function (a, h) { return a + (Number(h.puntos) || 0); }, 0) };
    }),
    motivos: Db.all('Motivos').filter(function (m) { return m.activo; }).map(function (m) { return { id: m.id, motivo: m.motivo }; }),
    miembros: Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo; }).map(function (m) { return { email: m.email, nombre: nombreUsuario_(m.email) }; }),
    permisos: { observar: Auth.can(p.id, 'PLAN_EDITAR'), aceptar: Auth.can(p.id, 'PLAN_EDITAR') && !Auth.cerrado(p.id), todos: Auth.can(p.id, 'AVANCE_TODOS') },
    exigeAceptacion: exigeAceptacion_(),
    cargaHistorica: !!p.cargaHistorica, diasRetroactivos: Number(ajuste_('historia.diasRetroactivos')) || 0
  };
}

/**
 * Mueve una historia en el tablero.
 *  - "Observado" lo marca el Product Owner (permiso Editar plan) con un comentario.
 *  - Ejecutar después de la fecha comprometida pide el motivo del desfase.
 *  - Si tiene tareas abiertas, no pasa a Ejecutado.
 */
function apiMoverHistoria_(q) {
  const h = Db.get('Historias', requerido_(q.id, 'historia'));
  if (!h) throw new Error('Historia no encontrada.');
  const p = proyectoScrum_(h.proyectoId);
  Auth.requireView(p.id);
  if (Auth.cerrado(p.id)) Auth.require(p.id, 'AVANCE_TODOS');
  const a = q.a;
  if (ESTADOS_HISTORIA.indexOf(a) < 0) throw new Error('Etapa inválida.');
  if (a === h.estado) return h;
  Validar.vigente(h, q.actualizado, 'la historia');
  const s = h.sprintId ? Db.get('Sprints', h.sprintId) : null;
  if (!s || s.estado !== 'Activo') throw new Error('Solo se mueven historias del sprint en curso.');
  if (a === 'Observado' || h.estado === ESTADO_HECHO) {
    if (!Auth.can(p.id, 'PLAN_EDITAR') && !(h.estado === ESTADO_HECHO && a !== 'Observado' && Auth.can(p.id, 'AVANCE_TODOS'))) {
      throw new Error(a === 'Observado' ? 'Solo el Product Owner marca una historia como observada.' : 'Una historia ejecutada solo la reabre el Product Owner (marcándola como observada).');
    }
  }
  if (!puedeTrabajarHistoria_(h) && !(a === 'Observado' && Auth.can(p.id, 'PLAN_EDITAR'))) throw new Error('Solo el responsable de la historia (o quien gestiona el avance) puede moverla.');
  const comentario = txt_(q.comentario, 1000);
  if (a === 'Observado' && comentario.length < 5) throw new Error('Explica qué se observó para que el equipo pueda corregirlo.');
  if (a === ESTADO_HECHO) {
    const abiertas = Db.where('Tareas', { historiaId: h.id }).filter(function (t) { return !t.hecha; }).length;
    if (abiertas) throw new Error('La historia tiene ' + abiertas + ' tarea(s) sin terminar.');
  }
  const cal = calendarioProyecto_(p);
  const movsH = Db.where('MovimientosHistoria', { historiaId: h.id });
  const ultimoMovH = movsH.reduce(function (m, x) { return x.fecha > m ? x.fecha : m; }, '');
  const hoy = fechaEfectiva_(p, q.fecha, inicioSprint_(s) > ultimoMovH ? inicioSprint_(s) : ultimoMovH, 'La fecha del movimiento');
  const historico = hoy < hoy_();
  const lbd = p.lineaBaseVigente ? Db.where('LineaBaseDetalle', { versionId: p.lineaBaseVigente, itemId: h.id })[0] : null;
  const compromiso = lbd ? lbd.fechaFinPlan : h.fechaFinPlan;
  const atraso = a === ESTADO_HECHO && compromiso && hoy > compromiso ? diasEntre_(compromiso, hoy, cal) : 0;
  if (atraso > 0 && !(q.motivoId && Db.get('Motivos', q.motivoId))) {
    return { requiereMotivo: true, diasAtraso: atraso, mensaje: 'Se ejecuta ' + atraso + ' día(s) hábil(es) después de lo comprometido. Indica el motivo del desfase.' };
  }
  return Db.tx(function (tx) {
    const patch = { estado: a, fechaEstado: historico ? new Date(hoy + 'T12:00:00') : new Date() };
    if (a === ESTADO_HECHO) patch.fechaEjecutado = hoy;
    if (h.estado === ESTADO_HECHO) { patch.fechaEjecutado = ''; patch.aceptada = false; patch.aceptadaPor = ''; patch.fechaAceptada = ''; }
    if (a === 'Observado') patch.observacion = comentario;
    if (a === 'En Progreso' && !h.responsableEmail && Auth.can(p.id, 'AVANCE_PROPIO')) patch.responsableEmail = Auth.email();
    const mov = registrarMovimiento_(tx, h, h.estado, a, { fecha: hoy, motivoId: q.motivoId || '', comentario: comentario, historico: historico });
    auditarHistorico_(tx, 'MovimientosHistoria', mov.id, hoy);
    if (atraso > 0) {
      tx.insert('Desfases', { proyectoId: p.id, itemTipo: 'HISTORIA', itemId: h.id, sprintId: s.id, motivoId: q.motivoId, diasImpacto: atraso,
        unidadesImpacto: puntosDe_(h), descripcion: comentario || 'Ejecutada con atraso', email: Auth.email(), fecha: hoy });
    }
    const r = tx.update('Historias', h.id, patch);
    if (a === ESTADO_HECHO || h.estado === ESTADO_HECHO) snapshotScrum_(tx, p);
    return r;
  });
}

/**
 * El Product Owner acepta (o retira la aceptación de) una historia ejecutada.
 * Si Ajustes exige la aceptación, solo las aceptadas cuentan para la velocidad.
 */
function apiAceptarHistoria_(q) {
  const h = Db.get('Historias', requerido_(q.id, 'historia'));
  if (!h) throw new Error('Historia no encontrada.');
  const p = proyectoScrum_(h.proyectoId);
  Auth.require(p.id, 'PLAN_EDITAR');
  if (Auth.cerrado(p.id)) throw new Error('El proyecto está cerrado.');
  const aceptar = q.aceptar !== false && q.aceptar !== 'false';
  if (aceptar && h.estado !== ESTADO_HECHO) throw new Error('Solo se acepta una historia ejecutada. Si no cumple sus criterios, márcala como observada.');
  const s = h.sprintId ? Db.get('Sprints', h.sprintId) : null;
  if (s && s.estado === 'Cerrado') throw new Error('El sprint de la historia ya está cerrado.');
  if (!!h.aceptada === aceptar) return h;
  return Db.tx(function (tx) {
    return tx.update('Historias', h.id, aceptar ? { aceptada: true, aceptadaPor: Auth.email(), fechaAceptada: hoy_() } : { aceptada: false, aceptadaPor: '', fechaAceptada: '' });
  });
}

// ============================================================ DAILY
/** Quienes deben registrar el daily: los Developers (registran su daily y ejecutan el trabajo). */
function miembrosDaily_(p) {
  return Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo && rolTiene_(m, 'DAILY'); })
    .map(function (m) { return String(m.email).toLowerCase(); });
}

/** Inicio efectivo del sprint: el real si se inició antes de lo planificado; si no, el planificado. */
function inicioSprint_(s) {
  return s && s.fechaInicioReal && s.fechaInicioReal < s.fechaInicio ? s.fechaInicioReal : (s ? s.fechaInicio : '');
}

/** Sprint iniciado que cubre la fecha (desde su inicio efectivo). */
function sprintEnFecha_(pid, fecha) {
  const cubre = sprintsProyecto_(pid).filter(function (s) {
    return s.estado !== 'Planificado' && fecha >= inicioSprint_(s) && fecha <= finSprint_(s);
  });
  return cubre.filter(function (s) { return s.estado === 'Activo'; })[0] || cubre[0] || null;
}

function apiGetDaily_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const sprints = sprintsProyecto_(p.id).filter(function (s) { return s.estado !== 'Planificado'; });
  const s = q.sprintId ? sprints.filter(function (x) { return x.id === q.sprintId; })[0] : (sprintActivo_(p.id) || sprints[sprints.length - 1]);
  const yo = Auth.email();
  const registros = Db.where('Daily', { proyectoId: p.id });
  const reuniones = {};
  Db.where('EventosScrum', { proyectoId: p.id, tipo: 'DAILY' }).forEach(function (e) { reuniones[e.fecha] = e.realizado; });
  const tardio = Number(ajuste_('daily.diasTardio')) || 0;
  const base = {
    sprints: sprints.map(function (x) { return { id: x.id, nombre: nombreSprint_(x), estado: x.estado }; }),
    hoy: hoy, esHabil: Calc.esHabil(hoy, cal), diasTardio: tardio, permiteNoHabil: !!ajuste_('daily.diasNoHabiles'),
    motivos: Db.all('Motivos').filter(function (m) { return m.activo; }).map(function (m) { return { id: m.id, motivo: m.motivo }; }),
    permisos: { registrar: Auth.can(p.id, 'DAILY') && !Auth.cerrado(p.id) && miembrosDaily_(p).indexOf(Auth.email()) >= 0, gestionar: Auth.can(p.id, 'SPRINT_GESTIONAR') }
  };
  if (!s) return Object.assign(base, { sprint: null, filas: [], dias: [], mio: null, impedimentos: [] });
  const dias = Calc.diasHabilesEntre(inicioSprint_(s), finSprint_(s), cal);
  // Los días anteriores al registro del proyecto en MyWay (carga histórica) no cuentan para el cumplimiento
  const alta = String(p.creado || '').substring(0, 10);
  const personas = miembrosDaily_(p);
  registros.forEach(function (r) { const e = String(r.email).toLowerCase(); if (personas.indexOf(e) < 0 && r.sprintId === s.id) personas.push(e); });
  const idx = {};
  registros.forEach(function (r) { idx[String(r.email).toLowerCase() + '|' + r.fecha] = r; });
  const filas = personas.map(function (e) {
    let ok = 0, vencidos = 0;
    const celdas = dias.map(function (d) {
      const r = idx[e + '|' + d];
      if (d > hoy) return { fecha: d, estado: 'futuro' };
      if (r) { vencidos++; ok++; return { fecha: d, estado: r.tardio ? 'tarde' : 'ok', impedimento: !!r.tieneImpedimento, id: r.id }; }
      if (alta && d < alta) return { fecha: d, estado: 'previo' };
      if (Auth.ausente(e, d)) return { fecha: d, estado: 'ausente' };
      if (d < hoy) vencidos++;
      return { fecha: d, estado: d === hoy ? 'pendiente' : 'falta' };
    });
    return { email: e, nombre: nombreUsuario_(e), celdas: celdas, cumplimiento: vencidos ? Calc.round(ok / vencidos, 3) : null };
  });
  const mio = idx[yo + '|' + hoy] || null;
  const enSprint = registros.filter(function (r) { return r.sprintId === s.id; });
  // Tareas del sprint (Sprint Backlog): lo que cada persona puede marcar como hecho o planear en su daily
  const hsSprint = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id; });
  const hMap = {};
  hsSprint.forEach(function (h) { hMap[h.id] = h; });
  const tareasSprint = Db.where('Tareas', { proyectoId: p.id }).filter(function (t) { return hMap[t.historiaId]; }).map(function (t) {
    const h = hMap[t.historiaId];
    return { id: t.id, descripcion: t.descripcion, hecha: !!t.hecha, historiaId: h.id, historia: (h.codigo ? h.codigo + ' · ' : '') + h.titulo,
      responsableEmail: String(t.responsableEmail || '').toLowerCase(), responsable2Email: String(t.responsable2Email || '').toLowerCase(),
      responsable: t.responsableEmail ? nombreUsuario_(t.responsableEmail) : '', fechaPlan: t.fechaPlan || '',
      mia: String(t.responsableEmail || '').toLowerCase() === yo || String(t.responsable2Email || '').toLowerCase() === yo };
  });
  const nombreTarea = {};
  tareasSprint.forEach(function (t) { nombreTarea[t.id] = t.descripcion; });
  const lista = function (v) { return idsDaily_(v).map(function (id) { return { id: id, descripcion: nombreTarea[id] || (Db.get('Tareas', id) || {}).descripcion || '' }; }).filter(function (x) { return x.descripcion; }); };
  return Object.assign(base, {
    sprint: Object.assign({}, s, { nombre: nombreSprint_(s), inicioEfectivo: inicioSprint_(s) }), dias: dias,
    reuniones: dias.map(function (d) { return { fecha: d, realizado: reuniones[d] === undefined ? null : !!reuniones[d] }; }),
    filas: filas, mio: mio ? Object.assign({}, mio, { tareasHice: idsDaily_(mio.tareasHice), tareasHare: idsDaily_(mio.tareasHare) }) : null,
    tareas: tareasSprint,
    historias: hsSprint.map(function (h) { return { id: h.id, titulo: (h.codigo ? h.codigo + ' · ' : '') + h.titulo }; }),
    historial: enSprint.filter(function (r) { return q.fecha ? r.fecha === q.fecha : r.fecha === (dias.indexOf(hoy) >= 0 ? hoy : dias[dias.length - 1]); })
      .map(function (r) { return Object.assign({}, r, { usuario: nombreUsuario_(r.email), tareasHice: lista(r.tareasHice), tareasHare: lista(r.tareasHare),
        historiaBloqueo: r.historiaBloqueoId ? ((Db.get('Historias', r.historiaBloqueoId) || {}).titulo || '') : '' }); }),
    impedimentos: registros.filter(function (r) { return r.tieneImpedimento && !r.resuelto; }).sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; })
      .map(function (r) { return { id: r.id, fecha: r.fecha, usuario: nombreUsuario_(r.email), impedimento: r.impedimento, incidenciaId: r.incidenciaId,
        motivo: r.motivoId ? (Db.get('Motivos', r.motivoId) || {}).motivo : '', dias: diasEntre_(r.fecha, hoy, cal),
        historia: r.historiaBloqueoId ? ((Db.get('Historias', r.historiaBloqueoId) || {}).titulo || '') : '' }; }),
    cumplimiento: (function () {
      const v = filas.filter(function (f) { return f.cumplimiento != null; });
      return v.length ? Calc.round(v.reduce(function (a, f) { return a + f.cumplimiento; }, 0) / v.length, 3) : null;
    })()
  });
}

/** Panel de asignación del sprint: quién tiene qué, con la carga de cada persona. */
function apiGetAsignaciones_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const sprints = sprintsProyecto_(p.id).filter(function (s) { return s.estado !== 'Cerrado'; });
  const s = q.sprintId ? sprintsProyecto_(p.id).filter(function (x) { return x.id === q.sprintId; })[0] : (sprintActivo_(p.id) || sprints[0]);
  const equipo = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo; })
    .map(function (m) { return { email: String(m.email).toLowerCase(), nombre: nombreUsuario_(m.email), rol: m.rol }; });
  const base = {
    sprints: sprintsProyecto_(p.id).map(function (x) { return { id: x.id, nombre: nombreSprint_(x), estado: x.estado }; }),
    equipo: equipo, puedeAsignar: puedeAsignar_(p.id) && !Auth.cerrado(p.id), hoy: hoy_()
  };
  if (!s) return Object.assign(base, { sprint: null, historias: [], carga: [] });
  const tareas = {};
  Db.where('Tareas', { proyectoId: p.id }).forEach(function (t) { (tareas[t.historiaId] = tareas[t.historiaId] || []).push(tareaConNombres_(t)); });
  const historias = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id; }).map(function (h) {
    return { id: h.id, codigo: h.codigo, titulo: h.titulo, puntos: h.puntos, estado: h.estado, responsableEmail: String(h.responsableEmail || '').toLowerCase(),
      tareas: tareas[h.id] || [] };
  });
  const carga = equipo.map(function (m) {
    let abiertas = 0, hechas = 0, historiasResp = 0, puntos = 0;
    historias.forEach(function (h) {
      if (h.responsableEmail === m.email) { historiasResp++; puntos += Number(h.puntos) || 0; }
      h.tareas.forEach(function (t) {
        if (String(t.responsableEmail).toLowerCase() === m.email || String(t.responsable2Email).toLowerCase() === m.email) { if (t.hecha) hechas++; else abiertas++; }
      });
    });
    return { email: m.email, nombre: m.nombre, abiertas: abiertas, hechas: hechas, historias: historiasResp, puntos: puntos };
  });
  const sinAsignar = historias.reduce(function (a, h) { return a + h.tareas.filter(function (t) { return !t.responsableEmail && !t.hecha; }).length; }, 0);
  return Object.assign(base, { sprint: { id: s.id, nombre: nombreSprint_(s), estado: s.estado, fechaInicio: inicioSprint_(s), fechaFin: s.fechaFin },
    historias: historias, carga: carga, sinAsignar: sinAsignar });
}

function apiRegistrarDaily_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'DAILY');
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const fecha = q.fecha ? Validar.fecha(q.fecha, 'Fecha', true) : hoy;
  if (fecha > hoy) throw new Error('No se puede registrar el daily de un día futuro.');
  // Días no hábiles (fin de semana, feriado): solo si Ajustes lo permite. Aun así no son obligatorios:
  // no cuentan para el cumplimiento ni generan recordatorios.
  if (!Calc.esHabil(fecha, cal) && !ajuste_('daily.diasNoHabiles')) {
    throw new Error('Ese día no es hábil para el proyecto. El administrador puede permitir el daily en fines de semana y feriados en Ajustes → Parámetros → Daily.');
  }
  const tardio = Number(ajuste_('daily.diasTardio')) || 0;
  if (fecha < hoy && diasEntre_(fecha, hoy, cal) > tardio) {
    throw new Error(tardio ? 'Solo se puede completar el daily de hasta ' + tardio + ' día(s) hábil(es) atrás.' : 'El daily solo se registra el mismo día.');
  }
  const s = sprintEnFecha_(p.id, fecha);
  if (!s) throw new Error('No hay un sprint en curso en esa fecha.');
  const datos = {
    hice: txt_(q.hice, 1000), hare: txt_(q.hare, 1000), tieneImpedimento: q.tieneImpedimento === true || q.tieneImpedimento === 'true',
    impedimento: txt_(q.impedimento, 1000), motivoId: txt_(q.motivoId, 20)
  };
  const idsHice = idsDaily_(q.tareasHice), idsHare = idsDaily_(q.tareasHare);
  const tareasPlan = {};
  idsHice.concat(idsHare).forEach(function (id) {
    const t = Db.get('Tareas', id);
    if (!t || t.proyectoId !== p.id) throw new Error('Una de las tareas elegidas no pertenece a este proyecto.');
    tareasPlan[id] = t;
  });
  datos.tareasHice = idsHice.join(',');
  datos.tareasHare = idsHare.join(',');
  datos.historiaBloqueoId = txt_(q.historiaBloqueoId, 20);
  if (datos.historiaBloqueoId) {
    const hb = Db.get('Historias', datos.historiaBloqueoId);
    if (!hb || hb.proyectoId !== p.id) throw new Error('La historia indicada como bloqueada no pertenece a este proyecto.');
  }
  if (datos.hice.length < 3 && datos.hare.length < 3 && !idsHice.length && !idsHare.length) throw new Error('Cuenta brevemente qué hiciste o qué harás, o elige tus tareas.');
  if (datos.tieneImpedimento && datos.impedimento.length < 5) throw new Error('Describe el impedimento para que el Scrum Master pueda ayudarte.');
  if (!datos.tieneImpedimento) { datos.impedimento = ''; datos.motivoId = ''; datos.historiaBloqueoId = ''; }
  if (datos.motivoId && !Db.get('Motivos', datos.motivoId)) throw new Error('Motivo inválido.');
  const yo = Auth.email();
  const existente = Db.where('Daily', { proyectoId: p.id, fecha: fecha }).filter(function (r) { return String(r.email).toLowerCase() === yo; })[0];
  const nuevoImp = datos.tieneImpedimento && !(existente && existente.tieneImpedimento && existente.impedimento === datos.impedimento);
  const r = Db.tx(function (tx) {
    // Las tareas que la persona dice haber hecho quedan marcadas como hechas en la historia
    idsHice.forEach(function (id) {
      if (!tareasPlan[id].hecha) tx.update('Tareas', id, { hecha: true, fechaHecha: fecha });
    });
    if (existente) {
      if (!datos.tieneImpedimento) datos.resuelto = false;
      return tx.update('Daily', existente.id, datos);
    }
    return tx.insert('Daily', Object.assign(datos, { proyectoId: p.id, sprintId: s.id, fecha: fecha, email: yo, resuelto: false, tardio: fecha < hoy }));
  });
  if (nuevoImp) avisarChat_(p, '⛔ *' + p.nombre + '*: ' + nombreUsuario_(yo) + ' reportó un impedimento en el daily: ' + datos.impedimento);
  return r;
}

function apiMarcarReunionDaily_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  const fecha = q.fecha ? Validar.fecha(q.fecha, 'Fecha', true) : hoy_();
  if (fecha > hoy_()) throw new Error('No se marca una reunión futura.');
  const s = sprintEnFecha_(p.id, fecha);
  if (!s) throw new Error('No hay un sprint en curso en esa fecha.');
  const realizado = q.realizado !== false && q.realizado !== 'false';
  const e = Db.where('EventosScrum', { proyectoId: p.id, tipo: 'DAILY', fecha: fecha })[0];
  return Db.tx(function (tx) {
    if (e) return tx.update('EventosScrum', e.id, { realizado: realizado, acta: txt_(q.nota, 500) || e.acta });
    return tx.insert('EventosScrum', { proyectoId: p.id, tipo: 'DAILY', fecha: fecha, sprintIds: s.id, realizado: realizado, acta: txt_(q.nota, 500), email: Auth.email() });
  });
}

function dailyDe_(id) {
  const d = Db.get('Daily', requerido_(id, 'daily'));
  if (!d) throw new Error('Registro no encontrado.');
  return d;
}

function apiResolverImpedimento_(q) {
  const d = dailyDe_(q.id);
  const propio = String(d.email).toLowerCase() === Auth.email();
  if (!propio) Auth.require(d.proyectoId, 'SPRINT_GESTIONAR'); else Auth.require(d.proyectoId, 'DAILY');
  return Db.tx(function (tx) { return tx.update('Daily', d.id, { resuelto: true }); });
}

function apiImpedimentoAIncidencia_(q) {
  const d = dailyDe_(q.id);
  Auth.require(d.proyectoId, 'SPRINT_GESTIONAR');
  if (d.incidenciaId) throw new Error('Este impedimento ya tiene una incidencia.');
  return Db.tx(function (tx) {
    const inc = tx.insert('Incidencias', { proyectoId: d.proyectoId, titulo: txt_(d.impedimento, 200), descripcion: 'Impedimento reportado en el daily del ' + d.fecha + ' por ' + nombreUsuario_(d.email),
      motivoId: d.motivoId, responsableEmail: txt_(q.responsableEmail, 150).toLowerCase() || Auth.email(), prioridad: 'Alta', estado: 'Abierta', origen: 'DAILY', creadoPor: Auth.email() });
    tx.update('Daily', d.id, { incidenciaId: inc.id, resuelto: true });
    return inc;
  });
}

// ============================================================ EVENTOS Y ACUERDOS
function apiListEventos_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const sMap = {};
  sprintsProyecto_(p.id).forEach(function (s) { sMap[s.id] = s; });
  const acuerdos = Db.where('Acuerdos', { proyectoId: p.id });
  const hoy = hoy_();
  const yo = Auth.email();
  const gestionar = Auth.can(p.id, 'SPRINT_GESTIONAR');
  const decoA = function (a) {
    return Object.assign({}, a, { responsable: nombreUsuario_(a.responsableEmail), vencido: a.estado === 'Pendiente' && a.fechaLimite && a.fechaLimite < hoy,
      editable: gestionar || String(a.responsableEmail).toLowerCase() === yo });
  };
  return {
    eventos: Db.where('EventosScrum', { proyectoId: p.id }).filter(function (e) { return e.tipo !== 'DAILY'; })
      .sort(function (a, b) { return a.fecha > b.fecha ? -1 : a.fecha < b.fecha ? 1 : (a.creado > b.creado ? -1 : 1); })
      .map(function (e) {
        return Object.assign({}, e, { tipoNombre: TIPOS_EVENTO[e.tipo] || e.tipo,
          sprints: String(e.sprintIds || '').split(',').filter(function (x) { return sMap[x]; }).map(function (x) { return nombreSprint_(sMap[x]); }),
          acuerdos: acuerdos.filter(function (a) { return a.eventoId === e.id; }).map(decoA) });
      }),
    pendientes: acuerdos.filter(function (a) { return a.estado === 'Pendiente'; }).sort(function (a, b) { return String(a.fechaLimite || '9') < String(b.fechaLimite || '9') ? -1 : 1; }).map(decoA),
    sprints: Object.keys(sMap).map(function (k) { return sMap[k]; }).filter(function (s) { return s.estado !== 'Planificado'; })
      .sort(function (a, b) { return b.numero - a.numero; }).map(function (s) { return { id: s.id, nombre: nombreSprint_(s), estado: s.estado }; }),
    miembros: Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo; }).map(function (m) { return { email: m.email, nombre: nombreUsuario_(m.email) }; }),
    permisos: { gestionar: gestionar && !Auth.cerrado(p.id) }
  };
}

function apiSaveEvento_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  const tipo = q.tipo;
  if (!TIPOS_EVENTO[tipo] || tipo === 'DAILY') throw new Error('Tipo de evento inválido.');
  const fecha = Validar.fecha(q.fecha, 'Fecha', true);
  if (fecha > hoy_()) throw new Error('Registra el evento el día que se realiza (no en fecha futura).');
  const sprints = String(q.sprintIds || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  const validos = {};
  sprintsProyecto_(p.id).forEach(function (s) { validos[s.id] = s; });
  if (sprints.some(function (x) { return !validos[x]; })) throw new Error('Sprint inválido.');
  if (!sprints.length && tipo !== 'REFINAMIENTO') throw new Error('Indica a qué sprint corresponde el evento.');
  if (sprints.length > 1 && tipo !== 'RETRO') throw new Error('Solo la retrospectiva puede abarcar varios sprints.');
  const miembros = {};
  Db.where('Miembros', { proyectoId: p.id }).forEach(function (m) { if (m.activo) miembros[String(m.email).toLowerCase()] = true; });
  const asistentes = String(q.asistentes || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return x; });
  if (asistentes.some(function (x) { return !miembros[x]; })) throw new Error('Los asistentes deben ser miembros del proyecto.');
  const acuerdos = (q.acuerdos || []).filter(function (a) { return txt_(a.descripcion); }).map(function (a) {
    const resp = txt_(a.responsableEmail, 150).toLowerCase();
    if (!resp || !miembros[resp]) throw new Error('Cada acuerdo necesita un responsable del equipo ("' + txt_(a.descripcion, 40) + '").');
    const lim = Validar.fecha(a.fechaLimite, 'Fecha límite del acuerdo', false);
    if (lim && lim < fecha) throw new Error('La fecha límite de un acuerdo no puede ser anterior al evento.');
    return { descripcion: txt_(a.descripcion, 500), responsableEmail: resp, fechaLimite: lim };
  });
  const datos = {
    tipo: tipo, fecha: fecha, sprintIds: sprints.join(','), realizado: true, duracionMin: Validar.numero(q.duracionMin, 'Duración', 0, 600, 0),
    asistentes: asistentes.join(','), bien: txt_(q.bien, 3000), mejorar: txt_(q.mejorar, 3000), acta: txt_(q.acta, 5000)
  };
  if (tipo === 'RETRO' && datos.bien.length < 3 && datos.mejorar.length < 3) throw new Error('Anota al menos qué salió bien o qué mejorar.');
  return Db.tx(function (tx) {
    let e;
    if (q.id) {
      const actual = Db.get('EventosScrum', q.id);
      if (!actual || actual.proyectoId !== p.id) throw new Error('Evento no encontrado.');
      Validar.vigente(actual, q.actualizado, 'el evento');
      e = tx.update('EventosScrum', actual.id, datos);
    } else {
      e = tx.insert('EventosScrum', Object.assign(datos, { proyectoId: p.id, email: Auth.email() }));
    }
    tx.insertMany('Acuerdos', acuerdos.map(function (a) { return Object.assign(a, { proyectoId: p.id, eventoId: e.id, estado: 'Pendiente' }); }));
    return e;
  });
}

function apiSaveAcuerdo_(q) {
  const a = Db.get('Acuerdos', requerido_(q.id, 'acuerdo'));
  if (!a) throw new Error('Acuerdo no encontrado.');
  const propio = String(a.responsableEmail).toLowerCase() === Auth.email();
  if (!propio) Auth.require(a.proyectoId, 'SPRINT_GESTIONAR'); else Auth.requireWork(a.proyectoId);
  const estado = ESTADOS_ACUERDO.indexOf(q.estado) >= 0 ? q.estado : a.estado;
  return Db.tx(function (tx) {
    return tx.update('Acuerdos', a.id, { estado: estado, fechaCumplido: estado === 'Cumplido' ? hoy_() : '' });
  });
}

// ============================================================ CURVAS E INDICADORES
/** Curva S Scrum con el motor común: unidades = puntos de la línea base. */
function curvaScrum_(p) {
  const cal = calendarioProyecto_(p);
  const versiones = versionesLB_(p.id);
  const vigente = versiones.filter(function (v) { return v.id === p.lineaBaseVigente; })[0] || versiones[versiones.length - 1] || null;
  const mapItem = function (d) { return { id: d.itemId, unidades: d.unidades, inicio: d.fechaInicioPlan, fin: d.fechaFinPlan }; };
  let itemsVig, itemsOrig = null;
  if (vigente) {
    itemsVig = detalleLB_(vigente.id).map(mapItem);
    if (versiones.length > 1) itemsOrig = detalleLB_(versiones[0].id).map(mapItem);
  } else {
    itemsVig = historiasProyecto_(p.id).filter(function (h) { return enRelease_(h) && h.fechaFinPlan; })
      .map(function (h) { return { id: h.id, unidades: puntosDe_(h), inicio: h.fechaInicioPlan || h.fechaFinPlan, fin: h.fechaFinPlan }; });
  }
  const peso = {};
  itemsVig.forEach(function (it) { peso[it.id] = Number(it.unidades) || 0; });
  const eventos = [];
  let ultima = '';
  Db.where('MovimientosHistoria', { proyectoId: p.id }).forEach(function (m) {
    const u = peso[m.historiaId] || 0;
    if (!u) return;
    if (m.a === ESTADO_HECHO) eventos.push({ fecha: m.fecha, unidades: u });
    if (m.de === ESTADO_HECHO) eventos.push({ fecha: m.fecha, unidades: -u });
    if (m.fecha > ultima) ultima = m.fecha;
  });
  return curvaComun_(p, cal, itemsVig, itemsOrig, eventos, ultima, versiones, vigente);
}

function snapshotScrum_(tx, p) {
  const c = curvaScrum_(p);
  if (c.sinLineaBase) return null;
  const hoy = hoy_();
  const datos = { proyectoId: p.id, fecha: hoy, planAcum: Calc.round(c.planAcum, 4), realAcum: Calc.round(c.realAcum, 4), enCursoAcum: '',
    totalLB: Calc.round(c.total, 4), versionId: c.vigente.id, fechaFinProyectada: c.fechaFinProyectada || '' };
  const existente = Db.where('Snapshots', { proyectoId: p.id, fecha: hoy })[0];
  return existente ? tx.update('Snapshots', existente.id, datos) : tx.insert('Snapshots', datos);
}

/** Generador pseudoaleatorio con semilla (mismo resultado para los mismos datos). */
function rng_(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pronóstico Monte Carlo: remuestrea la velocidad de los últimos sprints
 * cerrados hasta cubrir los puntos pendientes. Devuelve fechas al 50% y 85%.
 */
function pronosticoMonteCarlo_(p, restantes, finComprometido) {
  const vel = velocidades_(p.id, 8).filter(function (v) { return v >= 0; });
  if (vel.length < 2) return { suficiente: false, sprintsCerrados: vel.length };
  if (restantes <= 0) return { suficiente: true, terminado: true };
  if (!vel.some(function (v) { return v > 0; })) return { suficiente: true, sinAvance: true };
  const cal = calendarioProyecto_(p);
  const dur = Number(p.duracionSprintDias) || 5;
  const act = sprintActivo_(p.id);
  const base = act ? act.fechaFin : Calc.sumarHabiles(hoy_(), dur - 1, cal);
  let seed = 0;
  String(p.id + '|' + restantes + '|' + vel.join(',')).split('').forEach(function (ch) { seed = (seed * 31 + ch.charCodeAt(0)) | 0; });
  const rnd = rng_(seed);
  const N = 2000, sprints = [];
  for (let i = 0; i < N; i++) {
    let acum = 0, n = 0;
    while (acum < restantes && n < 200) { acum += vel[Math.floor(rnd() * vel.length)]; n++; }
    sprints.push(n);
  }
  sprints.sort(function (a, b) { return a - b; });
  const fechaDe = function (n) { return n <= 1 ? base : Calc.sumarHabiles(Calc.addDays(base, 1), (n - 1) * dur - 1, cal); };
  const p50 = sprints[Math.floor(N * 0.5)], p85 = sprints[Math.floor(N * 0.85)];
  let prob = null;
  if (finComprometido) prob = Calc.round(sprints.filter(function (n) { return fechaDe(n) <= finComprometido; }).length / N, 3);
  return { suficiente: true, sprintsCerrados: vel.length, velocidadMedia: Calc.round(vel.reduce(function (a, b) { return a + b; }, 0) / vel.length, 1),
    sprints50: p50, sprints85: p85, fecha50: fechaDe(p50), fecha85: fechaDe(p85), probabilidadFin: prob };
}

/** Burnup del alcance: puntos comprometidos (con cambios) y puntos ejecutados por día. */
function burnup_(p, cal) {
  const hoy = hoy_();
  const hs = historiasProyecto_(p.id).filter(enRelease_);
  const entrada = {};
  Db.where('SprintHistorias', { proyectoId: p.id }).forEach(function (sh) { if (!entrada[sh.historiaId] || sh.fecha < entrada[sh.historiaId]) entrada[sh.historiaId] = sh.fecha; });
  const fechas = [p.fechaInicio, p.fechaFinPlan, hoy].concat(hs.map(function (h) { return h.fechaFinPlan; })).filter(function (x) { return x; }).sort();
  const desde = fechas[0], hasta = fechas[fechas.length - 1];
  return Calc.diasHabilesEntre(desde, hasta, cal).map(function (d) {
    let alcance = 0, hecho = 0;
    hs.forEach(function (h) {
      if ((entrada[h.id] || p.fechaInicio) <= d) alcance += puntosDe_(h);
      if (h.estado === ESTADO_HECHO && h.fechaEjecutado && h.fechaEjecutado <= d) hecho += puntosDe_(h);
    });
    return { fecha: d, alcance: d <= hoy ? alcance : null, hecho: d <= hoy ? hecho : null };
  });
}

function apiGetDashboardScrum_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.requireView(p.id);
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const c = curvaScrum_(p);
  const hs = historiasProyecto_(p.id);
  const release = hs.filter(enRelease_);
  const sprints = sprintsProyecto_(p.id);
  const act = sprintActivo_(p.id);

  // Curva S en %
  const curva = c.plan.map(function (pt, i) {
    return { fecha: pt.fecha, plan: c.total ? Calc.round(pt.acum / c.total * 100, 2) : 0,
      real: pt.fecha <= hoy ? (c.total ? Calc.round(c.real[i].acum / c.total * 100, 2) : 0) : null,
      original: c.original ? Calc.round(c.original[i].acum / c.total * 100, 2) : null };
  }).filter(function (pt, i, arr) { return Calc.esHabil(pt.fecha, c.cal) || i === 0 || i === arr.length - 1 || pt.fecha === hoy; });

  // Sprint en curso
  let sprintActual = null;
  if (act) {
    const enS = hs.filter(function (h) { return h.sprintId === act.id; });
    const agregados = Db.where('SprintHistorias', { sprintId: act.id }).filter(function (sh) { return sh.tipo === 'AGREGADA' && sh.resultado !== 'QUITADA'; })
      .reduce(function (a, sh) { return a + (Number(sh.puntos) || 0); }, 0);
    const iniAct = inicioSprint_(act);
    const totalDias = Calc.contarHabiles(iniAct, act.fechaFin, cal);
    const transcurridos = hoy < iniAct ? 0 : Calc.contarHabiles(iniAct, hoy > act.fechaFin ? act.fechaFin : hoy, cal);
    sprintActual = { id: act.id, nombre: nombreSprint_(act), objetivo: act.objetivo, fechaFin: act.fechaFin,
      puntos: enS.reduce(function (a, h) { return a + puntosDe_(h); }, 0), hechos: enS.filter(function (h) { return h.estado === ESTADO_HECHO; }).reduce(function (a, h) { return a + puntosDe_(h); }, 0),
      comprometidos: Number(act.puntosComprometidos) || 0, agregados: agregados, diasRestantes: Math.max(0, totalDias - transcurridos), tiempoPct: totalDias ? Calc.round(transcurridos / totalDias, 3) : 0 };
  }

  // Pronóstico
  const restantes = release.filter(function (h) { return h.estado !== ESTADO_HECHO; }).reduce(function (a, h) { return a + puntosDe_(h); }, 0);
  const pron = pronosticoMonteCarlo_(p, restantes, c.fechaFinLB || p.fechaFinPlan);

  // Cambios de alcance
  const cambios = Db.where('CambiosAlcance', { proyectoId: p.id });
  const neto = cambios.filter(function (x) { return x.tipo === 'AGREGA' || x.tipo === 'QUITA' || x.tipo === 'REESTIMA'; }).reduce(function (a, x) { return a + (Number(x.unidadesDelta) || 0); }, 0);

  // Motivos
  const motivos = {};
  Db.all('Motivos').forEach(function (m) { motivos[m.id] = m; });
  const agg = {};
  Db.where('Desfases', { proyectoId: p.id }).forEach(function (d) {
    const k = d.motivoId;
    agg[k] = agg[k] || { motivoId: k, motivo: (motivos[k] || {}).motivo || k, registros: 0, dias: 0, unidades: 0 };
    agg[k].registros++; agg[k].dias += Number(d.diasImpacto) || 0; agg[k].unidades += Number(d.unidadesImpacto) || 0;
  });
  const pareto = Object.keys(agg).map(function (k) { return agg[k]; }).sort(function (a, b) { return b.unidades - a.unidades || b.dias - a.dias; });

  // Daily
  let cumplimientoDaily = null, impedimentos = 0;
  if (act) {
    const d = apiGetDaily_({ proyectoId: p.id, sprintId: act.id });
    cumplimientoDaily = d.cumplimiento; impedimentos = d.impedimentos.length;
  }

  // Diagnóstico
  const pctTxt = function (x) { return Math.round(x * 100) + '%'; };
  let diag;
  if (c.sinLineaBase) {
    diag = { nivel: 'info', titulo: 'Todavía no se mide el avance', detalle: 'Asigna historias a los sprints y congela la línea base para comparar lo real contra lo planificado.' };
  } else {
    const i = c.indicadores;
    const partes = [];
    if (sprintActual) partes.push(sprintActual.nombre + ': ' + sprintActual.hechos + ' de ' + sprintActual.puntos + ' puntos hechos, ' + sprintActual.diasRestantes + ' día(s) restante(s).');
    if (i.semaforo !== 'verde' && pareto.length) partes.push('Motivo principal de desfase: ' + String(pareto[0].motivo).toLowerCase() + '.');
    if (pron.suficiente && pron.fecha85) partes.push('Con 85% de probabilidad termina antes del ' + pron.fecha85.split('-').reverse().join('/') + '.');
    if (neto > 0) partes.push('El alcance creció ' + neto + ' punto(s) por cambios.');
    diag = { nivel: i.semaforo, titulo: i.semaforo === 'verde' ? 'Va en plan: ' + pctTxt(i.realPct) + ' ejecutado frente a ' + pctTxt(i.planPct) + ' planificado.'
      : 'Va ' + Math.round((i.planPct - i.realPct) * 1000) / 10 + ' puntos porcentuales atrasado: ' + pctTxt(i.realPct) + ' ejecutado frente a ' + pctTxt(i.planPct) + ' planificado.', detalle: partes.join(' ') };
  }
  const costos = p.modCostos && !c.sinLineaBase ? evmCostos_(p) : null;
  if (costos && costos.cpi != null && costos.cpi < 0.95) diag.detalle += ' Se gasta más de lo que se avanza (índice de costo ' + costos.cpi.toFixed(2).replace('.', ',') + ').';

  return {
    diagnostico: diag, sinLineaBase: c.sinLineaBase, hoy: hoy,
    primerosPasos: {
      historias: hs.length, listas: hs.filter(function (h) { return estadoDoR_(h) === 'Lista'; }).length, borradores: hs.filter(function (h) { return !h.aprobada; }).length,
      sprints: sprints.length, enSprint: release.length, lineaBase: !c.sinLineaBase, sprintIniciado: sprints.some(function (s) { return s.estado !== 'Planificado'; })
    },
    indicadores: c.indicadores, fechaFinLB: c.fechaFinLB, fechaFinProyectada: c.fechaFinProyectada, diasAtrasoProyectado: c.diasAtrasoProyectado,
    lineaBase: c.vigente ? { version: c.vigente.version, versiones: c.versiones.length } : null,
    curva: curva, burnup: burnup_(p, cal),
    velocidad: sprints.filter(function (s) { return s.estado === 'Cerrado'; }).map(function (s) {
      const agregado = Db.where('SprintHistorias', { sprintId: s.id }).filter(function (sh) { return sh.tipo === 'AGREGADA' && sh.resultado !== 'QUITADA'; })
        .reduce(function (a, sh) { return a + (Number(sh.puntos) || 0); }, 0);
      return { sprint: nombreSprint_(s), comprometido: Number(s.puntosComprometidos) || 0, agregado: agregado, completado: Number(s.puntosCompletados) || 0 };
    }),
    cargaHistorica: !!p.cargaHistorica, registrosHistoricos: registrosHistoricos_(p.id),
    sprintActual: sprintActual, pronostico: pron, restantes: restantes,
    cambios: { n: cambios.length, neto: neto, sinVersion: cambios.filter(function (x) { return !x.versionId; }).length },
    pareto: pareto, cumplimientoDaily: cumplimientoDaily, impedimentos: impedimentos,
    riesgos: p.modRiesgos ? Db.where('Riesgos', { proyectoId: p.id }).filter(function (r) { return r.estado === 'Abierto' || r.estado === 'En seguimiento'; })
      .map(function (r) { return { titulo: r.titulo, probabilidad: r.probabilidad, impacto: r.impacto, nivel: nivelRiesgo_(r).nivel }; }) : null,
    incidenciasAbiertas: Db.where('Incidencias', { proyectoId: p.id }).filter(function (i) { return i.estado !== 'Resuelta'; }).length,
    costos: costos ? { cpi: costos.cpi, eac: costos.eac, bac: costos.bac, moneda: costos.moneda, sinPresupuesto: costos.sinPresupuesto, aviso: costos.aviso } : null
  };
}

// ============================================================ LÍNEA BASE SCRUM
/** Congela el alcance comprometido (historias en sprints) con sus puntos y fechas comprometidas. */
function congelarScrum_(q, p) {
  const pid = p.id;
  if (Db.where('LineaBaseVersiones', { proyectoId: pid }).some(function (v) { return v.estado === 'PROPUESTA'; })) {
    throw new Error('Ya hay una versión de línea base pendiente de aprobación. Apruébala o recházala antes de proponer otra.');
  }
  const cal = calendarioProyecto_(p);
  const hs = historiasProyecto_(pid).filter(enRelease_);
  if (!hs.length) throw new Error('Asigna historias a los sprints antes de congelar la línea base.');
  const sinEst = hs.filter(function (h) { return h.puntos === '' || h.puntos == null; });
  if (sinEst.length) throw new Error('Hay ' + sinEst.length + ' historia(s) sin estimar en los sprints.');
  const total = hs.reduce(function (a, h) { return a + puntosDe_(h); }, 0);
  if (total <= 0) throw new Error('Las historias comprometidas suman 0 puntos.');
  const anteriores = versionesLB_(pid);
  const vigente = anteriores.filter(function (v) { return v.id === p.lineaBaseVigente; })[0];
  const tipos = ['INICIAL', 'ALCANCE', 'TIEMPO', 'REPLANIFICACION'];
  const tipoCambio = vigente ? q.tipoCambio : 'INICIAL';
  if (vigente) {
    if (tipos.indexOf(tipoCambio) < 1) throw new Error('Indica el tipo de cambio: alcance, tiempo o replanificación.');
    if (txt_(q.justificacion).length < 15) throw new Error('Escribe una justificación de al menos 15 caracteres para la nueva versión.');
  }
  const fin = hs.reduce(function (m, h) { return h.fechaFinPlan > m ? h.fechaFinPlan : m; }, '');
  const ini = hs.reduce(function (m, h) { return !m || (h.fechaInicioPlan && h.fechaInicioPlan < m) ? h.fechaInicioPlan : m; }, '');
  const email = Auth.email();
  const vigencia = fechaVigenciaLB_(p, q.fechaVigencia);
  const advertencias = [];
  if (fin < p.fechaFinPlan) {
    const sinHist = sprintsProyecto_(pid).filter(function (s) { return s.estado === 'Planificado' && !hs.some(function (h) { return h.sprintId === s.id; }); }).length;
    const enBacklog = historiasProyecto_(pid).filter(function (h) { return !h.sprintId && estadoDoR_(h) === 'Lista'; }).length;
    advertencias.push('La línea base cubre hasta el ' + fechaTxt_(fin) + ' y el proyecto termina el ' + fechaTxt_(p.fechaFinPlan) + ': desde esa fecha la curva marcará 100% planificado.' +
      (sinHist || enBacklog ? ' Hay ' + (sinHist ? sinHist + ' sprint(s) sin historias' : '') + (sinHist && enBacklog ? ' y ' : '') + (enBacklog ? enBacklog + ' historia(s) lista(s) en el backlog' : '') +
        ': asígnalas a los sprints y versiona la línea base para cubrir todo el proyecto.' : ''));
  }
  let diasProyecto = 0, escalado = false, estado = 'APROBADA';
  if (vigente) {
    diasProyecto = diasEntre_(vigente.fechaFinPlan, fin, cal);
    escalado = esEscalado_(p, diasProyecto, Calc.contarHabiles(p.fechaInicio, vigente.fechaFinPlan, cal));
    if (escalado || !Auth.can(pid, 'CAMBIO_APROBAR')) estado = 'PROPUESTA';
  }
  return Db.tx(function (tx) {
    const version = (anteriores.length ? anteriores[anteriores.length - 1].version : 0) + 1;
    const v = tx.insert('LineaBaseVersiones', {
      proyectoId: pid, version: version, fecha: new Date(), tipoCambio: tipoCambio, justificacion: txt_(q.justificacion || 'Línea base inicial', 1000),
      solicitadoPor: email, aprobadoPor: estado === 'APROBADA' ? email : '', estado: estado, fechaFinPlan: fin, totalUnidades: total,
      diasImpacto: diasProyecto, escalado: escalado, fechaDecision: estado === 'APROBADA' ? new Date() : '', fechaVigencia: vigencia
    });
    auditarHistorico_(tx, 'LineaBaseVersiones', v.id, vigencia);
    tx.insertMany('LineaBaseDetalle', hs.map(function (h) {
      return { versionId: v.id, proyectoId: pid, itemTipo: 'HISTORIA', itemId: h.id, unidades: puntosDe_(h), fechaInicioPlan: h.fechaInicioPlan || h.fechaFinPlan, fechaFinPlan: h.fechaFinPlan, presupuesto: '' };
    }));
    let resumen = null;
    if (vigente) {
      // Los cambios ya registrados durante los sprints se asocian a esta versión (no se duplican)
      const yaRegistrados = {};
      Db.where('CambiosAlcance', { proyectoId: pid }).filter(function (x) { return !x.versionId; }).forEach(function (x) {
        yaRegistrados[x.itemId + '|' + x.tipo] = true;
        tx.update('CambiosAlcance', x.id, { versionId: v.id });
      });
      const antes = {};
      detalleLB_(vigente.id).forEach(function (d) { antes[d.itemId] = d; });
      const cambios = [];
      hs.forEach(function (h) {
        const d = antes[h.id];
        if (!d) { if (!yaRegistrados[h.id + '|AGREGA']) cambios.push({ itemId: h.id, tipo: 'AGREGA', delta: puntosDe_(h), dias: 0 }); }
        else {
          const dFin = diasEntre_(d.fechaFinPlan, h.fechaFinPlan, cal);
          if (dFin !== 0) cambios.push({ itemId: h.id, tipo: 'REPROGRAMA', delta: puntosDe_(h) - d.unidades, dias: dFin });
          else if (puntosDe_(h) !== Number(d.unidades) && !yaRegistrados[h.id + '|REESTIMA']) cambios.push({ itemId: h.id, tipo: 'REESTIMA', delta: puntosDe_(h) - d.unidades, dias: 0 });
          delete antes[h.id];
        }
      });
      Object.keys(antes).forEach(function (k) { if (!yaRegistrados[k + '|QUITA']) cambios.push({ itemId: k, tipo: 'QUITA', delta: -antes[k].unidades, dias: 0 }); });
      tx.insertMany('CambiosAlcance', cambios.map(function (c) {
        return { proyectoId: pid, sprintId: '', itemTipo: 'HISTORIA', itemId: c.itemId, tipo: c.tipo, unidadesDelta: c.delta, diasImpacto: c.dias,
          justificacion: txt_(q.justificacion, 1000), versionId: v.id, email: email, fecha: new Date() };
      }));
      resumen = { cambios: cambios.length, diasImpactoProyecto: diasProyecto, finAnterior: vigente.fechaFinPlan, finNuevo: fin };
    }
    if (estado === 'PROPUESTA') {
      return { version: v, resumen: resumen, pendiente: true, escalado: escalado, aprobadores: aprobadoresVersion_(p, v).map(function (e) { return nombreUsuario_(e); }), advertencias: advertencias };
    }
    aplicarVersion_(tx, p, v, ini);
    return { version: v, resumen: resumen, advertencias: advertencias };
  });
}

// ============================================================ IMPORTACIÓN DESDE TRELLO
/**
 * Recibe las tarjetas ya interpretadas en el navegador (desde el JSON que
 * exporta Trello) y las crea como historias. Todo o nada; las tarjetas ya
 * importadas (mismo id de Trello) se omiten.
 *  q.sprints:   [{ numero, fechaInicio, fechaFin }]
 *  q.historias: [{ trelloId, codigo, titulo, epica, prioridad, quiero, criterios, release, estado, sprintNumero, fechaFinPlan, puntos, responsableEmail, tareas:[{descripcion, hecha}] }]
 */
function apiImportarTrello_(q) {
  const p = proyectoScrum_(q.proyectoId);
  Auth.require(p.id, 'PLAN_EDITAR');
  Auth.require(p.id, 'SPRINT_GESTIONAR');
  const cal = calendarioProyecto_(p);
  const filas = q.historias || [];
  if (!filas.length) throw new Error('No hay tarjetas para importar.');
  if (filas.length > 500) throw new Error('Importa como máximo 500 tarjetas por vez.');
  const existentes = {};
  Db.where('Historias', { proyectoId: p.id }).forEach(function (h) { if (h.trelloId) existentes[h.trelloId] = true; });
  const miembros = {};
  Db.where('Miembros', { proyectoId: p.id }).forEach(function (m) { if (m.activo) miembros[String(m.email).toLowerCase()] = true; });
  const sprintsExist = {};
  sprintsProyecto_(p.id).forEach(function (s) { sprintsExist[s.numero] = s; });
  const errores = [], advertencias = [];
  const defSprints = {};
  (q.sprints || []).forEach(function (s) {
    const n = Number(s.numero);
    try {
      if (!(n >= 1 && n <= 200 && Math.floor(n) === n)) throw new Error('número de sprint inválido');
      const ini = Validar.fecha(s.fechaInicio, 'Inicio del sprint ' + n, true), fin = Validar.fecha(s.fechaFin, 'Fin del sprint ' + n, true);
      if (fin < ini) throw new Error('el fin es anterior al inicio');
      defSprints[n] = { numero: n, fechaInicio: ini, fechaFin: fin };
    } catch (e) { errores.push('Sprint ' + s.numero + ': ' + e.message); }
  });
  const nuevos = [];
  filas.forEach(function (f, i) {
    const ref = 'Tarjeta ' + (i + 1) + ' (' + txt_(f.titulo, 40) + ')';
    try {
      const trelloId = txt_(f.trelloId, 40);
      if (trelloId && existentes[trelloId]) { advertencias.push(ref + ': ya estaba importada, se omite.'); return; }
      const titulo = txt_(f.titulo, 200);
      if (titulo.length < 3) throw new Error('sin título');
      const estado = ESTADOS_HISTORIA.indexOf(f.estado) >= 0 ? f.estado : 'Planificado';
      let puntos = f.puntos === '' || f.puntos == null ? '' : Number(f.puntos);
      if (puntos !== '' && FIBONACCI.indexOf(puntos) < 0) { advertencias.push(ref + ': ' + f.puntos + ' puntos no es de la serie Fibonacci; queda sin estimar.'); puntos = ''; }
      const resp = txt_(f.responsableEmail, 150).toLowerCase();
      if (resp && !miembros[resp]) throw new Error('el responsable ' + resp + ' no es miembro del proyecto');
      const sn = f.sprintNumero ? Number(f.sprintNumero) : null;
      if (sn && !defSprints[sn] && !sprintsExist[sn]) throw new Error('el sprint ' + sn + ' no tiene fechas');
      const fechaFin = f.fechaFinPlan ? Validar.fecha(f.fechaFinPlan, 'Vencimiento', true) : '';
      if (!sn && estado !== 'Planificado') advertencias.push(ref + ': está en "' + estado + '" pero no indica sprint; queda en el backlog.');
      nuevos.push({ f: f, titulo: titulo, estado: sn ? estado : 'Planificado', puntos: puntos, resp: resp, sn: sn, fechaFin: fechaFin, trelloId: trelloId });
    } catch (e) { errores.push(ref + ': ' + e.message); }
  });
  if (errores.length) throw new Error('No se importó nada. Corrige: ' + errores.slice(0, 8).join(' | ') + (errores.length > 8 ? ' … y ' + (errores.length - 8) + ' más.' : ''));
  if (!nuevos.length) return { importadas: 0, sprints: 0, epicas: 0, advertencias: advertencias };
  const hoy = hoy_();
  return Db.tx(function (tx) {
    // Sprints
    let creados = 0;
    Object.keys(defSprints).forEach(function (k) {
      const d = defSprints[k];
      if (sprintsExist[d.numero]) return;
      if (!nuevos.some(function (n) { return n.sn === d.numero; })) return;
      sprintsExist[d.numero] = tx.insert('Sprints', { proyectoId: p.id, numero: d.numero, nombre: 'Sprint ' + d.numero, objetivo: '', fechaInicio: d.fechaInicio, fechaFin: d.fechaFin, estado: 'Planificado' });
      creados++;
    });
    // Épicas por nombre
    const epicas = {};
    Db.where('Epicas', { proyectoId: p.id }).forEach(function (e) { epicas[String(e.nombre).toLowerCase()] = e; });
    let nEpicas = 0, orden = Db.where('Historias', { proyectoId: p.id }).reduce(function (m, h) { return Math.max(m, Number(h.orden) || 0); }, 0);
    nuevos.sort(function (a, b) { return (a.sn || 999) - (b.sn || 999); });
    nuevos.forEach(function (n) {
      const f = n.f;
      let epicaId = '';
      const en = txt_(f.epica, 120);
      if (en) {
        if (!epicas[en.toLowerCase()]) { epicas[en.toLowerCase()] = tx.insert('Epicas', { proyectoId: p.id, nombre: en, orden: Object.keys(epicas).length + 1, estado: 'Activa' }); nEpicas++; }
        epicaId = epicas[en.toLowerCase()].id;
      }
      const s = n.sn ? sprintsExist[n.sn] : null;
      const fin = s ? (n.fechaFin && n.fechaFin >= s.fechaInicio && n.fechaFin <= s.fechaFin ? n.fechaFin : s.fechaFin) : '';
      const h = tx.insert('Historias', {
        proyectoId: p.id, epicaId: epicaId, titulo: n.titulo, como: txt_(f.como, 120), quiero: txt_(f.quiero, 1000), para: txt_(f.para, 1000),
        criterios: txt_(f.criterios, 3000), prioridad: PRIORIDAD_MOSCOW.indexOf(f.prioridad) >= 0 ? f.prioridad : 'Should', orden: ++orden, puntos: n.puntos,
        responsableEmail: n.resp, release: txt_(f.release, 40), estado: n.estado, sprintId: s ? s.id : '', fechaInicioPlan: s ? s.fechaInicio : '', fechaFinPlan: fin,
        fechaEjecutado: n.estado === ESTADO_HECHO ? (fin && fin < hoy ? fin : hoy) : '', origen: 'TRELLO', vecesArrastrada: 0, trelloId: n.trelloId,
        creadoPor: Auth.email(), aprobada: true, aprobadaPor: Auth.email(), codigo: txt_(f.codigo, 30), fechaEstado: new Date()
      });
      if (s) tx.insert('SprintHistorias', { sprintId: s.id, historiaId: h.id, proyectoId: p.id, puntos: puntosDe_(h), tipo: 'PLANIFICADA', resultado: '', fecha: s.fechaInicio < hoy ? s.fechaInicio : hoy });
      if (n.estado !== 'Planificado') {
        tx.insert('MovimientosHistoria', { historiaId: h.id, proyectoId: p.id, sprintId: s ? s.id : '', fecha: h.fechaEjecutado || hoy, de: 'Planificado', a: n.estado,
          puntos: puntosDe_(h), comentario: 'Importado desde Trello', email: Auth.email() });
      }
      if (f.tareas && f.tareas.length) {
        tx.insertMany('Tareas', f.tareas.slice(0, 50).map(function (t) { return { historiaId: h.id, proyectoId: p.id, descripcion: txt_(t.descripcion, 300), hecha: !!t.hecha }; }));
      }
    });
    const sinPuntos = nuevos.filter(function (n) { return n.puntos === ''; }).length;
    if (sinPuntos) advertencias.push(sinPuntos + ' historia(s) quedaron sin estimar: estímalas en el backlog antes de congelar la línea base.');
    return { importadas: nuevos.length, sprints: creados, epicas: nEpicas, advertencias: advertencias };
  });
}

// ============================================================ PENDIENTES Y RECORDATORIOS
/** Lo que le toca hoy al usuario en proyectos Scrum. */
function pendientesScrum_() {
  const yo = Auth.email();
  const hoy = hoy_();
  const out = { daily: [], acuerdos: [], borradores: [], historias: [] };
  Db.all('Proyectos').filter(function (p) { return p.tipo === 'SCRUM' && p.estado === 'Activo'; }).forEach(function (p) {
    if (!Auth.projectRole(p.id) && !Auth.isAdmin()) return;
    const act = sprintActivo_(p.id);
    const cal = calendarioProyecto_(p);
    const yoM = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo && String(m.email).toLowerCase() === yo; })[0];
    if (act && yoM && rolTiene_(yoM, 'DAILY') && Calc.esHabil(hoy, cal) && hoy >= inicioSprint_(act) && hoy <= finSprint_(act) && !Auth.ausente(yo, hoy) &&
      !Db.where('Daily', { proyectoId: p.id, fecha: hoy }).some(function (d) { return String(d.email).toLowerCase() === yo; })) {
      const previos = Db.where('Daily', { proyectoId: p.id }).filter(function (d) { return String(d.email).toLowerCase() === yo && d.fecha < hoy; })
        .sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
      out.daily.push({ proyectoId: p.id, proyecto: p.nombre, sprint: nombreSprint_(act), ultimoHare: previos.length ? String(previos[0].hare || '') : '' });
    }
    if (Auth.can(p.id, 'PLAN_EDITAR')) {
      const n = Db.where('Historias', { proyectoId: p.id }).filter(function (h) { return !h.aprobada; }).length;
      if (n) out.borradores.push({ proyectoId: p.id, proyecto: p.nombre, cantidad: n });
    }
    if (act) {
      Db.where('Historias', { sprintId: act.id }).filter(function (h) {
        return String(h.responsableEmail).toLowerCase() === yo && h.estado !== ESTADO_HECHO && h.fechaFinPlan && h.fechaFinPlan <= hoy;
      }).forEach(function (h) { out.historias.push({ id: h.id, proyectoId: p.id, proyecto: p.nombre, titulo: h.titulo, estado: h.estado, fechaFinPlan: h.fechaFinPlan, vencida: h.fechaFinPlan < hoy }); });
    }
    Db.where('Acuerdos', { proyectoId: p.id }).filter(function (a) { return a.estado === 'Pendiente' && String(a.responsableEmail).toLowerCase() === yo; })
      .forEach(function (a) { out.acuerdos.push({ id: a.id, proyectoId: p.id, proyecto: p.nombre, descripcion: a.descripcion, fechaLimite: a.fechaLimite, vencido: !!(a.fechaLimite && a.fechaLimite < hoy) }); });
  });
  return out;
}

/** Quiénes no registraron su daily hoy (por proyecto Scrum con sprint en curso). */
function faltantesDaily_() {
  const hoy = hoy_();
  const out = [];
  Db.all('Proyectos').filter(function (p) { return p.tipo === 'SCRUM' && p.estado === 'Activo'; }).forEach(function (p) {
    const act = sprintActivo_(p.id);
    if (!act || hoy < inicioSprint_(act) || hoy > act.fechaFin || !Calc.esHabil(hoy, calendarioProyecto_(p))) return;
    const hechos = {};
    Db.where('Daily', { proyectoId: p.id, fecha: hoy }).forEach(function (d) { hechos[String(d.email).toLowerCase()] = true; });
    const faltan = miembrosDaily_(p).filter(function (e) { return !hechos[e] && !Auth.ausente(e, hoy); });
    if (faltan.length) out.push({ proyecto: p, faltan: faltan });
  });
  return out;
}

function enviarCorreo_(tipo, destinatarios, asunto, cuerpo) {
  if (!destinatarios.length) return;
  // Cada persona decide si recibe este aviso; lleva su propio enlace para activarlo o desactivarlo
  const quienes = destinatarios.filter(function (e) { return avisoActivo_(e, tipo); });
  if (!quienes.length) return;
  let estado = 'ENVIADO';
  const base = urlApp_();
  quienes.forEach(function (e) {
    try {
      const o = { to: e, subject: asunto, htmlBody: cuerpo + pieAvisos_(e, tipo), name: APP.NOMBRE };
      if (base && TIPOS_AVISO[tipo]) {
        const f = filaAvisos_(e, true);
        o.headers = { 'List-Unsubscribe': '<' + base + '/avisos/baja?t=' + f.token + '&tipo=' + tipo + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
      }
      MailApp.sendEmail(o);
    } catch (err) { estado = 'ERROR: ' + String(err.message || err).substring(0, 200); }
  });
  Db.tx(function (tx) { tx.append('Notificaciones', { fecha: new Date(), tipo: tipo, destinatarios: quienes.join(','), asunto: asunto, estado: estado }); });
}

function urlApp_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

/** Trigger (hora configurable): recuerda el daily a quien no lo registró. */
function recordatorioDaily() {
  Db._reset();
  const url = urlApp_();
  faltantesDaily_().forEach(function (x) {
    // Con el resumen diario activo, el daily pendiente ya va en el resumen de la mañana: no se manda otro correo
    if (soloResumenPorCorreo_()) return;
    x.faltan.forEach(function (e) {
      enviarCorreo_('DAILY_RECORDATORIO', [e], 'Daily pendiente · ' + x.proyecto.nombre,
        '<p>Hola ' + nombreUsuario_(e) + ',</p><p>Aún no registraste tu daily de hoy en <b>' + x.proyecto.nombre + '</b>. Toma un minuto: qué hiciste, qué harás y si tienes algún impedimento.</p>' +
        (url ? '<p><a href="' + url + '">Abrir el sistema</a></p>' : ''));
    });
  });
}

/** Trigger (hora configurable): avisa al Scrum Master quién falta. */
function avisoDailySM() {
  Db._reset();
  faltantesDaily_().forEach(function (x) {
    const p = x.proyecto;
    if ((p.chatWebhook || p.telegramChatId) && avisarChat_(p, '🕒 *' + p.nombre + '*: aún no registraron su daily de hoy: ' + x.faltan.map(nombreUsuario_).join(', ') + '.')) return;
    if (soloResumenPorCorreo_()) return; // sin grupo de chat, se ve en la app (no se manda correo extra)
    const sm = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo && rolTiene_(m, 'SPRINT_GESTIONAR'); })
      .map(function (m) { return String(m.email).toLowerCase(); });
    enviarCorreo_('DAILY_AVISO_SM', sm, 'Daily sin registrar hoy · ' + p.nombre,
      '<p>Estas personas aún no registraron su daily de hoy en <b>' + p.nombre + '</b>:</p><ul>' +
      x.faltan.map(function (e) { return '<li>' + nombreUsuario_(e) + '</li>'; }).join('') + '</ul>');
  });
}

/**
 * Trigger diario (hora configurable): avisa por el chat del proyecto (Telegram)
 * los acuerdos pendientes que vencen hoy o el próximo día hábil, y los vencidos.
 * Si el proyecto no tiene chat, el aviso sale por correo a cada responsable.
 * Cada acuerdo se avisa como máximo una vez por día.
 */
function avisoAcuerdos() {
  Db._reset();
  if (ajuste_('acuerdos.recordatorio') === false) return 0;
  const hoy = hoy_();
  let avisados = 0;
  Db.all('Proyectos').filter(function (p) { return p.estado === 'Activo'; }).forEach(function (p) {
    const cal = calendarioProyecto_(p);
    const manana = Calc.sumarHabiles(Calc.addDays(hoy, 1), 0, cal);
    const lista = Db.where('Acuerdos', { proyectoId: p.id }).filter(function (a) {
      return a.estado === 'Pendiente' && a.fechaLimite && a.fechaLimite <= manana && a.avisado !== hoy;
    });
    if (!lista.length) return;
    const linea = function (a) { return '• ' + a.descripcion + ' — ' + nombreUsuario_(a.responsableEmail); };
    const grupos = [
      ['⚠️ Vencidos', lista.filter(function (a) { return a.fechaLimite < hoy; })],
      ['📌 Vencen hoy', lista.filter(function (a) { return a.fechaLimite === hoy; })],
      ['🗓 Vencen el ' + fechaTxt_(manana), lista.filter(function (a) { return a.fechaLimite > hoy; })]
    ].filter(function (g) { return g[1].length; });
    const texto = '🤝 *' + p.nombre + '*: acuerdos por cumplir\n' + grupos.map(function (g) { return g[0] + ':\n' + g[1].map(linea).join('\n'); }).join('\n');
    const enviado = (p.chatWebhook || p.telegramChatId) && avisarChat_(p, texto);
    if (!enviado) {
      const porPersona = {};
      lista.forEach(function (a) { const e = String(a.responsableEmail).toLowerCase(); (porPersona[e] = porPersona[e] || []).push(a); });
      // Con el resumen diario activo, los acuerdos ya van en el resumen de la mañana: no se manda otro correo
      Object.keys(porPersona).filter(function () { return !soloResumenPorCorreo_(); }).forEach(function (e) {
        enviarCorreo_('ACUERDOS', [e], 'Acuerdos por cumplir · ' + p.nombre, '<p>Hola ' + nombreUsuario_(e) + ',</p><p>Tienes acuerdos pendientes en <b>' + p.nombre + '</b>:</p><ul>' +
          porPersona[e].map(function (a) { return '<li>' + a.descripcion + ' (hasta el ' + fechaTxt_(a.fechaLimite) + (a.fechaLimite < hoy ? ', vencido' : '') + ')</li>'; }).join('') + '</ul>');
      });
    }
    Db.tx(function (tx) { lista.forEach(function (a) { tx.update('Acuerdos', a.id, { avisado: hoy }); }); });
    avisados += lista.length;
  });
  return avisados;
}
