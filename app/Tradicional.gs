/**
 * =====================================================================
 *  Módulo TRADICIONAL — cronograma, avance físico, línea base, curva S
 * =====================================================================
 *  Buenas prácticas (PMBOK):
 *   - Estructura EDT: Fase → Actividad (los hitos pesan 0).
 *   - Peso por duración en días hábiles, salvo peso manual.
 *   - La línea base se CONGELA: el plan de la curva S sale de la versión
 *     vigente, no del cronograma editable. Cada nueva versión exige
 *     justificación y deja registrados los cambios de alcance y tiempo.
 *   - Avance real = valor ganado = peso × % de avance físico reportado.
 *   - Atraso significativo ⇒ motivo de desfase obligatorio (Pareto).
 * =====================================================================
 */

const ACCIONES_TRAD = {
  getCronograma: apiGetCronograma_,
  saveFase: apiSaveFase_,
  deleteFase: apiDeleteFase_,
  saveActividad: apiSaveActividad_,
  savePendienteActividad: apiSavePendiente_,
  deletePendienteActividad: apiDeletePendiente_,
  deleteActividad: apiDeleteActividad_,
  importarActividades: apiImportarActividades_,
  reportarAvance: apiReportarAvance_,
  historialAvance: apiHistorialAvance_,
  congelarLineaBase: apiCongelarLineaBase_,
  getLineaBase: apiGetLineaBase_,
  getDashboardTradicional: apiGetDashboardTradicional_,
  registrarDesfase: apiRegistrarDesfase_,
  decidirLineaBase: apiDecidirLineaBase_,
  misPendientes: apiMisPendientes_,
  cargaHistorica: apiCargaHistorica_,
  recalcularHistorico: apiRecalcularHistorico_
};

// ============================================================ helpers
function proyectoTrad_(id) {
  const p = Db.get('Proyectos', id);
  if (!p) throw new Error('Proyecto no encontrado.');
  if (p.tipo !== 'TRADICIONAL') throw new Error('Esta acción es solo para proyectos tradicionales.');
  return p;
}

/** "1. Diagnóstico" → "Diagnóstico": el código EDT ya numera la fase. */
function limpiarNombreFase_(nombre) {
  const t = String(nombre || '').trim();
  const limpio = t.replace(/^\d+(\.\d+)*\s*[.)\-–:]\s+/, '').trim();
  return limpio || t;
}

function fasesProyecto_(pid) {
  return Db.where('Fases', { proyectoId: pid }).sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); });
}

function actividadesProyecto_(pid) {
  const ordenFase = {};
  fasesProyecto_(pid).forEach(function (f) { ordenFase[f.id] = f.orden || 0; });
  return Db.where('Actividades', { proyectoId: pid }).sort(function (a, b) {
    return (ordenFase[a.faseId] || 0) - (ordenFase[b.faseId] || 0) || (a.orden || 0) - (b.orden || 0);
  });
}

function estadoPorAvance_(pct, estadoActual) {
  if (estadoActual === 'Suspendida') return 'Suspendida';
  if (pct >= 100) return 'Finalizada';
  if (pct > 0) return 'En curso';
  return 'No iniciada';
}

/** Versiones aprobadas de línea base, ordenadas. */
function versionesLB_(pid) {
  return Db.where('LineaBaseVersiones', { proyectoId: pid })
    .filter(function (v) { return v.estado === 'APROBADA'; })
    .sort(function (a, b) { return a.version - b.version; });
}

function detalleLB_(versionId) {
  return Db.where('LineaBaseDetalle', { versionId: versionId });
}

/** % esperado de una actividad a una fecha según su plan (lineal en días hábiles). */
function esperadoActividad_(inicio, fin, fecha, cal) {
  if (!inicio || !fin) return 0;
  if (fecha < inicio) return 0;
  if (fecha >= fin) return 1;
  const total = Calc.contarHabiles(inicio, fin, cal);
  if (!total) return fecha >= fin ? 1 : 0;
  return Calc.contarHabiles(inicio, fecha, cal) / total;
}

/** Último % reportado por actividad (mapa actividadId -> pct). */
function ultimoAvance_(pid) {
  const out = {};
  Db.where('AvanceActividades', { proyectoId: pid })
    .sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (a.creado < b.creado ? -1 : 1); })
    .forEach(function (r) { out[r.actividadId] = r.avancePct; });
  return out;
}

/** Actividades que entran al plan (no suspendidas) con peso calculado (suma 100). */
function actividadesConPeso_(p, acts, cal) {
  const vivas = acts.filter(function (a) { return a.estado !== 'Suspendida'; });
  const pesos = Calc.pesosActividades(vivas, cal);
  const map = {};
  vivas.forEach(function (a, i) { map[a.id] = pesos[i]; });
  return map;
}

// ============================================================ motor de curvas
/**
 * Calcula curva S y todos los indicadores del proyecto.
 * Si no hay línea base, devuelve el plan tentativo del cronograma actual.
 */
function curvaTradicional_(p) {
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const acts = actividadesProyecto_(p.id);
  const versiones = versionesLB_(p.id);
  const vigente = versiones.filter(function (v) { return v.id === p.lineaBaseVigente; })[0] || versiones[versiones.length - 1] || null;

  // Ítems del plan
  let itemsVig, itemsOrig = null;
  if (vigente) {
    itemsVig = detalleLB_(vigente.id).map(function (d) { return { id: d.itemId, unidades: d.unidades, inicio: d.fechaInicioPlan, fin: d.fechaFinPlan }; });
    if (versiones.length > 1) {
      itemsOrig = detalleLB_(versiones[0].id).map(function (d) { return { id: d.itemId, unidades: d.unidades, inicio: d.fechaInicioPlan, fin: d.fechaFinPlan }; });
    }
  } else {
    const pesos = actividadesConPeso_(p, acts, cal);
    itemsVig = acts.filter(function (a) { return pesos[a.id] != null; }).map(function (a) {
      return { id: a.id, unidades: pesos[a.id], inicio: a.fechaInicioPlan, fin: a.fechaFinPlan };
    });
  }
  const pesoVig = {};
  itemsVig.forEach(function (it) { pesoVig[it.id] = it.unidades; });
  const total = itemsVig.reduce(function (s, it) { return s + (Number(it.unidades) || 0); }, 0);

  // Eventos reales (valor ganado)
  const reportes = Db.where('AvanceActividades', { proyectoId: p.id })
    .sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (a.creado < b.creado ? -1 : 1); });
  const prev = {};
  const eventos = [];
  let ultimaFechaReporte = '';
  reportes.forEach(function (r) {
    const w = pesoVig[r.actividadId] || 0;
    const delta = (Number(r.avancePct) - (prev[r.actividadId] || 0)) / 100;
    prev[r.actividadId] = Number(r.avancePct);
    if (w && delta) eventos.push({ fecha: r.fecha, unidades: w * delta });
    if (r.fecha > ultimaFechaReporte) ultimaFechaReporte = r.fecha;
  });

  return curvaComun_(p, cal, itemsVig, itemsOrig, eventos, ultimaFechaReporte, versiones, vigente);
}

/**
 * Motor común (Tradicional y Scrum): con los ítems de la línea base y los
 * eventos de valor ganado arma la curva S, los indicadores y la proyección.
 */
function curvaComun_(p, cal, itemsVig, itemsOrig, eventos, ultimaFechaReporte, versiones, vigente) {
  const hoy = hoy_();
  const pesoVig = {};
  itemsVig.forEach(function (it) { pesoVig[it.id] = it.unidades; });
  const total = itemsVig.reduce(function (s, it) { return s + (Number(it.unidades) || 0); }, 0);
  // Rango del eje
  const fechas = [p.fechaInicio, p.fechaFinPlan, hoy];
  itemsVig.concat(itemsOrig || []).forEach(function (it) { if (it.inicio) fechas.push(it.inicio); if (it.fin) fechas.push(it.fin); });
  if (ultimaFechaReporte) fechas.push(ultimaFechaReporte);
  const validas = fechas.filter(function (f) { return /^\d{4}-\d{2}-\d{2}$/.test(f); }).sort();
  const desde = validas[0];
  let hasta = validas[validas.length - 1];

  const plan = Calc.curvaPlanificada(itemsVig, cal, desde, hasta);
  const real = Calc.curvaReal(eventos, total, desde, hasta);
  const orig = itemsOrig ? Calc.curvaPlanificada(itemsOrig, cal, desde, hasta) : null;

  // Indicadores al corte (hoy, acotado al rango)
  const corte = hoy > hasta ? hasta : (hoy < desde ? desde : hoy);
  const vPlan = Calc.valorEn(plan, corte), vReal = Calc.valorEn(real, corte);
  const planPct = total ? vPlan.acum / total : 0;
  const realPct = total ? vReal.acum / total : 0;
  const ind = Calc.indicadores(planPct, realPct, p.umbralAmarillo, p.umbralRojo);

  // Proyección de fin: promedio entre el ritmo reciente (últimos 10 días hábiles) y el de todo el proyecto
  let finProyectado = null;
  const restante = total - vReal.acum;
  if (total && restante <= 0.0001) {
    finProyectado = ultimaFechaReporte || corte;
  } else if (total && hoy >= p.fechaInicio) {
    const diasTrans = Math.max(1, Calc.contarHabiles(desde, corte, cal));
    const hace10 = Calc.diasHabilesEntre(desde, corte, cal).slice(-11)[0] || desde;
    const ritmoReciente = (vReal.acum - Calc.valorEn(real, hace10).acum) / Math.max(1, Calc.contarHabiles(hace10, corte, cal) - 1);
    // El ritmo de los últimos días es ruidoso (un solo día fuerte adelanta mucho el fin): se promedia con el ritmo de todo el proyecto
    const ritmoGlobal = vReal.acum / diasTrans;
    // Si ya va atrasado frente al plan, no se proyecta con un ritmo más optimista que el más lento de los dos
    // (una carga histórica o un día fuerte no debe hacer que un proyecto atrasado "termine antes")
    const atrasado = planPct - realPct > 0.0001;
    const ritmo = ritmoReciente > 0 && ritmoGlobal > 0
      ? (atrasado ? Math.min(ritmoReciente, ritmoGlobal) : (ritmoReciente + ritmoGlobal) / 2)
      : (ritmoReciente > 0 ? ritmoReciente : ritmoGlobal);
    finProyectado = Calc.proyectarFin(corte, restante, ritmo, cal);
  }
  const finLB = itemsVig.reduce(function (m, it) { return it.fin > m ? it.fin : m; }, '');

  return {
    cal: cal, desde: desde, hasta: hasta, corte: corte, total: total,
    plan: plan, real: real, original: orig,
    indicadores: ind, planAcum: vPlan.acum, realAcum: vReal.acum,
    vigente: vigente, versiones: versiones, pesos: pesoVig,
    fechaFinLB: finLB, fechaFinProyectada: finProyectado,
    diasAtrasoProyectado: finProyectado && finLB ? (finProyectado > finLB ? Calc.contarHabiles(Calc.addDays(finLB, 1), finProyectado, cal) : -Calc.contarHabiles(Calc.addDays(finProyectado, 1), finLB, cal)) : null,
    sinLineaBase: !vigente
  };
}

/** Guarda (o actualiza) el snapshot de hoy para el resumen de portafolio. */
function snapshotTradicional_(tx, p) {
  const c = curvaTradicional_(p);
  if (c.sinLineaBase) return null;
  const hoy = hoy_();
  const datos = {
    proyectoId: p.id, fecha: hoy, planAcum: Calc.round(c.planAcum, 4), realAcum: Calc.round(c.realAcum, 4),
    enCursoAcum: '', totalLB: Calc.round(c.total, 4), versionId: c.vigente.id, fechaFinProyectada: c.fechaFinProyectada || ''
  };
  const existente = Db.where('Snapshots', { proyectoId: p.id, fecha: hoy })[0];
  return existente ? tx.update('Snapshots', existente.id, datos) : tx.insert('Snapshots', datos);
}

// ============================================================ cronograma
function apiGetCronograma_(q) {
  const id = requerido_(q.proyectoId, 'proyecto');
  Auth.requireView(id);
  const p = proyectoTrad_(id);
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const fases = fasesProyecto_(id);
  const acts = actividadesProyecto_(id);
  const pesosActuales = actividadesConPeso_(p, acts, cal);
  const c = curvaTradicional_(p);
  const lbDet = {};
  if (c.vigente) detalleLB_(c.vigente.id).forEach(function (d) { lbDet[d.itemId] = d; });

  // Cambios del cronograma que aún no están en la línea base
  let cambiosPendientes = 0;
  if (c.vigente) {
    acts.forEach(function (a) {
      const d = lbDet[a.id];
      const viva = a.estado !== 'Suspendida';
      if (!d && viva) cambiosPendientes++;
      else if (d && !viva) cambiosPendientes++;
      else if (d && (d.fechaInicioPlan !== a.fechaInicioPlan || d.fechaFinPlan !== a.fechaFinPlan ||
        Math.abs((pesosActuales[a.id] || 0) - d.unidades) > 0.05)) cambiosPendientes++;
    });
    Object.keys(lbDet).forEach(function (k) { if (!acts.some(function (a) { return a.id === k; })) cambiosPendientes++; });
  }

  const nombres = {};
  Db.where('Miembros', { proyectoId: id }).forEach(function (m) { nombres[m.email] = nombreUsuario_(m.email); });

  const respetaPred = ajuste_('avance.respetarPredecesoras') !== false;
  const pendPorAct = {}, adjPorItem = {};
  Db.where('PendientesActividad', { proyectoId: id }).forEach(function (x) { (pendPorAct[x.actividadId] = pendPorAct[x.actividadId] || []).push(x); });
  Db.where('Adjuntos', { proyectoId: id }).forEach(function (x) { adjPorItem[x.itemId] = (adjPorItem[x.itemId] || 0) + 1; });
  const filas = acts.map(function (a) {
    const lb = lbDet[a.id];
    const ini = lb ? lb.fechaInicioPlan : a.fechaInicioPlan, fin = lb ? lb.fechaFinPlan : a.fechaFinPlan;
    const esperado = a.estado === 'Suspendida' ? 0 : esperadoActividad_(ini, fin, hoy, cal);
    const real = (Number(a.avanceReal) || 0) / 100;
    const pend = (pendPorAct[a.id] || []).slice().sort(function (x, y) { return (x.orden || 0) - (y.orden || 0); });
    const hechosP = pend.filter(function (x) { return x.hecha; }).length;
    return Object.assign({}, a, {
      responsable: nombres[a.responsableEmail] || nombreUsuario_(a.responsableEmail),
      apoyo: coRespDe_(a).map(function (e) { return { email: e, nombre: nombres[e] || nombreUsuario_(e) }; }),
      pendientes: pend.map(function (x) { return Object.assign({}, x, { responsable: x.responsableEmail ? nombreUsuario_(x.responsableEmail) : '' }); }),
      pendientesHechos: hechosP, pendientesPct: pend.length ? Math.round(100 * hechosP / pend.length) : 0,
      adjuntos: adjPorItem[a.id] || 0,
      diasHabiles: a.fechaInicioPlan && a.fechaFinPlan ? Calc.contarHabiles(a.fechaInicioPlan, a.fechaFinPlan, cal) : 0,
      pesoCalculado: pesosActuales[a.id] == null ? 0 : pesosActuales[a.id],
      pesoLB: lb ? lb.unidades : null,
      lbInicio: lb ? lb.fechaInicioPlan : '', lbFin: lb ? lb.fechaFinPlan : '',
      esperadoPct: Calc.round(esperado, 4),
      atrasada: a.estado !== 'Suspendida' && a.estado !== 'Finalizada' && esperado - real > 0.0001,
      vencida: a.estado !== 'Suspendida' && real < 1 && fin && hoy > fin,
      bloqueadaPor: respetaPred && a.estado !== 'Suspendida' && a.estado !== 'Finalizada' ? textoPredecesoras_(predecesorasPendientes_(a, acts)) : ''
    });
  });

  return {
    proyecto: p, hoy: hoy, fases: fases, actividades: filas,
    lineaBase: c.vigente ? { id: c.vigente.id, version: c.vigente.version, fecha: c.vigente.fecha, fechaFin: c.fechaFinLB } : null,
    cambiosPendientes: cambiosPendientes,
    indicadores: c.sinLineaBase ? null : c.indicadores,
    permisos: { gestionar: Auth.can(id, 'PLAN_EDITAR'), lineaBase: Auth.can(id, 'LB_CONGELAR'), avanceTodos: Auth.can(id, 'AVANCE_TODOS'),
      trabajar: Auth.canWork(id), email: Auth.email() },
    pendiente: (Db.where('LineaBaseVersiones', { proyectoId: id }).filter(function (v) { return v.estado === 'PROPUESTA'; })[0] || null),
    miembros: Db.where('Miembros', { proyectoId: id }).filter(function (m) { return m.activo; })
      .map(function (m) { return { email: m.email, nombre: nombres[m.email], rol: m.rolProyecto }; })
  };
}

function apiSaveFase_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.require(pid, 'PLAN_EDITAR');
  proyectoTrad_(pid);
  const nombre = limpiarNombreFase_(txt_(requerido_(q.nombre, 'Nombre de la fase'), 150));
  return Db.tx(function (tx) {
    if (q.id) {
      const f = Db.get('Fases', q.id);
      if (!f || f.proyectoId !== pid) throw new Error('Fase no encontrada.');
      return tx.update('Fases', q.id, { nombre: nombre });
    }
    const orden = fasesProyecto_(pid).reduce(function (m, f) { return Math.max(m, f.orden || 0); }, 0) + 1;
    return tx.insert('Fases', { proyectoId: pid, nombre: nombre, orden: orden, codigoEdt: String(orden) });
  });
}

function apiDeleteFase_(q) {
  const f = Db.get('Fases', requerido_(q.id, 'id'));
  if (!f) throw new Error('Fase no encontrada.');
  Auth.require(f.proyectoId, 'PLAN_EDITAR');
  if (Db.where('Actividades', { faseId: f.id }).length) throw new Error('La fase tiene actividades. Muévelas o elimínalas primero.');
  return Db.tx(function (tx) { return tx.remove('Fases', f.id); });
}

function validarActividad_(d, p, idPropio) {
  requerido_(d.nombre, 'Nombre de la actividad');
  Validar.fecha(d.fechaInicioPlan, 'Inicio planificado', true);
  Validar.fecha(d.fechaFinPlan, 'Fin planificado', true);
  if (d.pesoManual !== '' && d.pesoManual != null) Validar.numero(d.pesoManual, 'Peso', 0, 1000, 2);
  if (d.faseId) {
    const dup = Db.where('Actividades', { faseId: d.faseId }).filter(function (a) {
      return a.id !== idPropio && String(a.nombre).trim().toLowerCase() === String(d.nombre).trim().toLowerCase();
    })[0];
    if (dup) throw new Error('Ya existe la actividad "' + d.nombre + '" en esta fase (' + dup.codigoEdt + ').');
  }
  if (d.fechaFinPlan < d.fechaInicioPlan) throw new Error('"' + d.nombre + '": el fin no puede ser anterior al inicio.');
  if (!d.esHito && !Calc.contarHabiles(d.fechaInicioPlan, d.fechaFinPlan, calendarioProyecto_(p))) {
    throw new Error('"' + d.nombre + '": entre el inicio y el fin no hay ningún día hábil del proyecto.');
  }
  if (d.pesoManual !== '' && d.pesoManual != null && !(Number(d.pesoManual) >= 0)) throw new Error('El peso debe ser un número positivo.');
  if (d.responsableEmail && !Db.get('Usuarios', d.responsableEmail)) throw new Error('El responsable debe ser un usuario registrado.');
  if (d.fechaInicioPlan < p.fechaInicio) throw new Error('"' + d.nombre + '" empieza antes que el proyecto (' + p.fechaInicio + ').');
}

// ============================================================ varias personas y lista de pendientes por actividad
/** Co-responsables de la actividad (además del responsable principal). */
function coRespDe_(a) {
  return String(a.coResponsables || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return x; });
}

/** ¿Esta persona trabaja la actividad (responsable principal o apoyo)? */
function esResponsableAct_(a, email) {
  const e = String(email || '').toLowerCase();
  return !!e && (String(a.responsableEmail || '').toLowerCase() === e || coRespDe_(a).indexOf(e) >= 0);
}

function pendientesDe_(actId) {
  return Db.where('PendientesActividad', { actividadId: actId }).sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); });
}

/** Lista de pendientes con su avance (como la barra de un checklist). */
function resumenPendientes_(actId) {
  const lista = pendientesDe_(actId).map(function (x) {
    return Object.assign({}, x, { responsable: x.responsableEmail ? nombreUsuario_(x.responsableEmail) : '' });
  });
  const hechos = lista.filter(function (x) { return x.hecha; }).length;
  return { pendientes: lista, total: lista.length, hechos: hechos, pct: lista.length ? Math.round(100 * hechos / lista.length) : 0, todosCumplidos: lista.length > 0 && hechos === lista.length };
}

function pendienteYActividad_(q) {
  const a = Db.get('Actividades', requerido_(q.actividadId, 'actividad'));
  if (!a) throw new Error('Actividad no encontrada.');
  Auth.requireWork(a.proyectoId);
  if (a.estado === 'Suspendida') throw new Error('La actividad está suspendida.');
  return a;
}

function gestionaActividad_(a) {
  return Auth.can(a.proyectoId, 'PLAN_EDITAR') || Auth.can(a.proyectoId, 'AVANCE_TODOS') || esResponsableAct_(a, Auth.email());
}

function apiSavePendiente_(q) {
  const a = pendienteYActividad_(q);
  const yo = Auth.email();
  const gestor = gestionaActividad_(a);
  const ex = q.id ? Db.get('PendientesActividad', q.id) : null;
  if (q.id && (!ex || ex.actividadId !== a.id)) throw new Error('Pendiente no encontrado.');
  const datos = {};
  if (q.descripcion !== undefined) datos.descripcion = txt_(q.descripcion, 300);
  if (q.responsableEmail !== undefined) {
    const e = txt_(q.responsableEmail, 150).toLowerCase();
    if (e && equipoActivo_(a.proyectoId).indexOf(e) < 0) throw new Error(e + ' no es parte del equipo de este proyecto.');
    datos.responsableEmail = e;
  }
  if (q.hecha !== undefined) {
    datos.hecha = q.hecha === true || q.hecha === 'true';
    datos.fechaHecha = datos.hecha ? hoy_() : '';
  }
  const soloMarca = Object.keys(datos).every(function (k) { return k === 'hecha' || k === 'fechaHecha'; });
  if (!gestor && !(ex && soloMarca && String(ex.responsableEmail).toLowerCase() === yo)) {
    throw new Error('Solo quienes trabajan la actividad o gestionan el plan editan sus pendientes.');
  }
  Db.tx(function (tx) {
    if (ex) {
      if (datos.descripcion === '') delete datos.descripcion;
      tx.update('PendientesActividad', ex.id, datos);
    } else {
      if ((datos.descripcion || '').length < 2) throw new Error('Describe el pendiente.');
      const orden = pendientesDe_(a.id).reduce(function (m, x) { return Math.max(m, x.orden || 0); }, 0) + 1;
      tx.insert('PendientesActividad', Object.assign({ actividadId: a.id, proyectoId: a.proyectoId, hecha: false, orden: orden }, datos));
    }
  });
  return resumenPendientes_(a.id);
}

function apiDeletePendiente_(q) {
  const a = pendienteYActividad_(q);
  if (!gestionaActividad_(a)) throw new Error('Solo quienes trabajan la actividad o gestionan el plan quitan pendientes.');
  const x = Db.get('PendientesActividad', requerido_(q.id, 'pendiente'));
  if (!x || x.actividadId !== a.id) throw new Error('Pendiente no encontrado.');
  Db.tx(function (tx) { tx.remove('PendientesActividad', x.id); });
  return resumenPendientes_(a.id);
}

function apiSaveActividad_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.require(pid, 'PLAN_EDITAR');
  const p = proyectoTrad_(pid);
  let fase = q.faseId ? Db.get('Fases', q.faseId) : null;
  if (q.faseId && (!fase || fase.proyectoId !== pid)) throw new Error('Selecciona una fase válida.');
  if (!fase) {
    // Sin fase elegida: se usa la última del proyecto o se crea "General"
    const fs_ = fasesProyecto_(pid);
    fase = fs_.length ? fs_[fs_.length - 1] : Db.tx(function (tx) { return tx.insert('Fases', { proyectoId: pid, nombre: 'General', orden: 1, codigoEdt: '1' }); });
  }
  const datos = {
    faseId: fase.id, nombre: txt_(q.nombre, 200), responsableEmail: txt_(q.responsableEmail, 150).toLowerCase(),
    fechaInicioPlan: txt_(q.fechaInicioPlan, 10), fechaFinPlan: txt_(q.esHito ? (q.fechaFinPlan || q.fechaInicioPlan) : q.fechaFinPlan, 10),
    pesoManual: q.pesoManual === '' || q.pesoManual == null ? '' : Number(q.pesoManual),
    esHito: !!q.esHito, predecesoras: txt_(q.predecesoras, 100),
    presupuesto: Validar.numero(q.presupuesto, 'Presupuesto', 0, 1e10, 2)
  };
  if (datos.esHito) datos.fechaInicioPlan = datos.fechaFinPlan;
  if (q.coResponsables !== undefined) {
    const lista = (Array.isArray(q.coResponsables) ? q.coResponsables : String(q.coResponsables || '').split(','))
      .map(function (x) { return String(x).trim().toLowerCase(); }).filter(function (x, i, arr) { return x && x !== datos.responsableEmail && arr.indexOf(x) === i; });
    if (lista.length > 10) throw new Error('Una actividad admite hasta 10 personas de apoyo.');
    lista.forEach(function (e) { if (!Db.get('Usuarios', e)) throw new Error(e + ' no es un usuario registrado.'); });
    datos.coResponsables = lista.join(',');
  }
  validarActividad_(datos, p, q.id);
  if (datos.predecesoras) {
    const codigos = actividadesProyecto_(pid).filter(function (x) { return x.id !== q.id; }).map(function (x) { return String(x.codigoEdt); });
    const faltan = datos.predecesoras.split(/[,;\s]+/).filter(function (x) { return x && codigos.indexOf(x) < 0; });
    if (faltan.length) throw new Error('Predecesoras: no existe la actividad ' + faltan.join(', ') + ' en este proyecto (usa los códigos EDT, por ejemplo 1.2).');
  }
  return Db.tx(function (tx) {
    if (q.id) {
      const a = Db.get('Actividades', q.id);
      if (!a || a.proyectoId !== pid) throw new Error('Actividad no encontrada.');
      Validar.vigente(a, q.actualizado || q.creado, 'la actividad');
      if (a.faseId !== fase.id) {
        const n = Db.where('Actividades', { faseId: fase.id }).length + 1;
        datos.codigoEdt = fase.codigoEdt + '.' + n; datos.orden = n;
      }
      if (q.suspendida != null) datos.estado = q.suspendida ? 'Suspendida' : estadoPorAvance_(a.avanceReal || 0, '');
      return tx.update('Actividades', q.id, datos);
    }
    const n = Db.where('Actividades', { faseId: fase.id }).length + 1;
    return tx.insert('Actividades', Object.assign(datos, {
      proyectoId: pid, codigoEdt: fase.codigoEdt + '.' + n, orden: n, avanceReal: 0, estado: 'No iniciada',
      origen: Db.get('Proyectos', pid).lineaBaseVigente ? 'CAMBIO' : 'PLAN'
    }));
  });
}

function apiDeleteActividad_(q) {
  const a = Db.get('Actividades', requerido_(q.id, 'id'));
  if (!a) throw new Error('Actividad no encontrada.');
  Auth.require(a.proyectoId, 'PLAN_EDITAR');
  const enLB = Db.where('LineaBaseDetalle', { itemId: a.id }).length > 0;
  const conAvance = Db.where('AvanceActividades', { actividadId: a.id }).length > 0;
  return Db.tx(function (tx) {
    if (enLB || conAvance) {
      tx.update('Actividades', a.id, { estado: 'Suspendida' });
      return { suspendida: true, mensaje: 'La actividad ya está en la línea base o tiene avance: se marcó como Suspendida para conservar el historial.' };
    }
    Db.where('PendientesActividad', { actividadId: a.id }).forEach(function (x) { tx.remove('PendientesActividad', x.id); });
    Db.where('Adjuntos', { itemId: a.id }).forEach(function (x) { tx.remove('Adjuntos', x.id); });
    tx.remove('Actividades', a.id);
    return { eliminada: true };
  });
}

/**
 * Carga masiva desde Excel (filas pegadas). Columnas:
 *  Fase | Actividad | Responsable (correo) | Inicio | Fin | Peso (opcional) | Hito (sí/no)
 */
function apiImportarActividades_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.require(pid, 'PLAN_EDITAR');
  const p = proyectoTrad_(pid);
  const filas = q.filas || [];
  if (!filas.length) throw new Error('No hay filas para importar.');
  if (filas.length > 500) throw new Error('Máximo 500 actividades por importación.');
  const advertencias = [];
  const normFecha = function (v) {
    v = String(v || '').trim();
    let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    m = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/); // dd/mm/aaaa
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return '';
  };
  // Validación previa completa (todo o nada)
  const limpias = filas.map(function (f, i) {
    const fila = i + 1;
    const d = {
      fase: limpiarNombreFase_(txt_(f.fase, 150)) || 'General', nombre: txt_(f.nombre, 200),
      responsableEmail: txt_(f.responsable, 150).toLowerCase(),
      fechaInicioPlan: normFecha(f.inicio), fechaFinPlan: normFecha(f.fin),
      pesoManual: f.peso === '' || f.peso == null ? '' : Number(String(f.peso).replace(',', '.')),
      esHito: /^(s[ií]|x|1|true|hito)$/i.test(String(f.hito || '').trim()),
      presupuesto: numeroLocal_(f.presupuesto)
    };
    if (d.presupuesto !== '' && !(d.presupuesto >= 0)) throw new Error('Fila ' + fila + ': presupuesto inválido.');
    if (d.esHito && !d.fechaInicioPlan) d.fechaInicioPlan = d.fechaFinPlan;
    if (d.esHito && !d.fechaFinPlan) d.fechaFinPlan = d.fechaInicioPlan;
    if (!d.nombre) throw new Error('Fila ' + fila + ': falta el nombre de la actividad.');
    if (!d.fechaInicioPlan || !d.fechaFinPlan) throw new Error('Fila ' + fila + ' ("' + d.nombre + '"): fechas inválidas. Usa dd/mm/aaaa o aaaa-mm-dd.');
    if (isNaN(d.pesoManual)) throw new Error('Fila ' + fila + ': peso inválido.');
    if (d.responsableEmail && !Db.get('Usuarios', d.responsableEmail)) {
      advertencias.push('Fila ' + fila + ': ' + d.responsableEmail + ' no está registrado; la actividad queda sin responsable.');
      d.responsableEmail = '';
    }
    const f0 = fasesProyecto_(pid).filter(function (x) { return String(x.nombre).toLowerCase() === d.fase.toLowerCase(); })[0];
    try { validarActividad_(Object.assign({}, d, { faseId: f0 ? f0.id : '' }), p); } catch (e) { throw new Error('Fila ' + fila + ': ' + e.message); }
    return d;
  });
  const vistos = {};
  limpias.forEach(function (d, i) {
    const k = d.fase.toLowerCase() + '|' + d.nombre.toLowerCase();
    if (vistos[k]) throw new Error('Fila ' + (i + 1) + ': "' + d.nombre + '" está repetida en el archivo (también en la fila ' + vistos[k] + ').');
    vistos[k] = i + 1;
  });
  const lbVig = !!p.lineaBaseVigente;
  return Db.tx(function (tx) {
    const fases = {};
    fasesProyecto_(pid).forEach(function (f) { fases[String(f.nombre).toLowerCase()] = f; });
    let ordenMax = fasesProyecto_(pid).reduce(function (m, f) { return Math.max(m, f.orden || 0); }, 0);
    const contador = {};
    const nuevas = [];
    limpias.forEach(function (d) {
      let f = fases[d.fase.toLowerCase()];
      if (!f) {
        ordenMax++;
        f = tx.insert('Fases', { proyectoId: pid, nombre: d.fase, orden: ordenMax, codigoEdt: String(ordenMax) });
        fases[d.fase.toLowerCase()] = f;
      }
      if (contador[f.id] == null) contador[f.id] = Db.where('Actividades', { faseId: f.id }).length;
      const n = ++contador[f.id];
      nuevas.push({
        proyectoId: pid, faseId: f.id, codigoEdt: f.codigoEdt + '.' + n, orden: n, nombre: d.nombre,
        responsableEmail: d.responsableEmail, fechaInicioPlan: d.fechaInicioPlan, fechaFinPlan: d.fechaFinPlan,
        pesoManual: d.pesoManual, esHito: d.esHito, presupuesto: d.presupuesto, avanceReal: 0, estado: 'No iniciada', origen: lbVig ? 'CAMBIO' : 'PLAN'
      });
    });
    tx.insertMany('Actividades', nuevas);
    return { creadas: nuevas.length, advertencias: advertencias };
  });
}

/** Convierte "1.500,50", "1500,50" o "1500.50" en número ('' si viene vacío; NaN si es inválido). */
function numeroLocal_(v) {
  let t = String(v == null ? '' : v).trim().replace(/[\sBs$]/g, '');
  if (!t) return '';
  if (t.indexOf('.') >= 0 && t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
  else if (t.indexOf(',') >= 0) t = t.replace(',', '.');
  return Number(t);
}

/**
 * Predecesoras (fin a inicio) que aún no terminan. Se indican por código EDT
 * separados por coma ("1.2, 1.3"); las suspendidas no bloquean.
 */
function predecesorasPendientes_(a, acts) {
  const codigos = String(a.predecesoras || '').split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(function (x) { return x && x !== a.codigoEdt; });
  if (!codigos.length) return [];
  const lista = acts || actividadesProyecto_(a.proyectoId);
  return lista.filter(function (x) {
    return codigos.indexOf(String(x.codigoEdt)) >= 0 && x.estado !== 'Suspendida' && (Number(x.avanceReal) || 0) < 100;
  }).map(function (x) { return { codigoEdt: x.codigoEdt, nombre: x.nombre, avance: Number(x.avanceReal) || 0 }; });
}

function textoPredecesoras_(pend) {
  return pend.map(function (x) { return x.codigoEdt + ' ' + x.nombre + ' (va ' + x.avance + '%)'; }).join(', ');
}

// ============================================================ reporte de avance
function apiReportarAvance_(q) {
  const a = Db.get('Actividades', requerido_(q.actividadId, 'actividad'));
  if (!a) throw new Error('Actividad no encontrada.');
  Auth.requireWork(a.proyectoId);
  const p = proyectoTrad_(a.proyectoId);
  const email = Auth.email();
  if (!Auth.can(p.id, 'AVANCE_TODOS')) {
    if (!Auth.can(p.id, 'AVANCE_PROPIO')) throw new Error('Tu rol es de solo lectura en este proyecto.');
    if (!esResponsableAct_(a, email)) throw new Error('Solo las personas de la actividad o alguien con permiso para reportar por todos pueden reportar su avance.');
  }
  if (a.estado === 'Suspendida') throw new Error('La actividad está suspendida.');
  const pct = Validar.numero(q.avancePct, 'Avance', 0, 100, 1, true);
  const hoy = hoy_();
  const fecha = Validar.fecha(q.fecha || hoy, 'Fecha del reporte', true);
  const diasImpacto = Validar.numero(q.diasImpacto, 'Días de impacto', 0, 365, 0);
  if (fecha > hoy) throw new Error('No puedes reportar avance con fecha futura.');
  if (fecha < p.fechaInicio) throw new Error('La fecha es anterior al inicio del proyecto.');
  const anterior = Number(a.avanceReal) || 0;
  // Con lista de pendientes, la actividad solo llega al 100% cuando se cumplieron todos
  const abiertos = pendientesDe_(a.id).filter(function (x) { return !x.hecha; }).length;
  if (pct >= 100 && abiertos) throw new Error('No se puede cerrar al 100%: faltan ' + abiertos + ' pendiente(s) de la lista por cumplir.');
  // Un reporte con fecha anterior al último desordenaría la curva real
  const previos = Db.where('AvanceActividades', { actividadId: a.id });
  const ultimo = previos.reduce(function (m, r) { return !m || r.fecha > m.fecha || (r.fecha === m.fecha && r.creado > m.creado) ? r : m; }, null);
  if (ultimo && fecha < ultimo.fecha) {
    throw new Error('Ya hay un reporte del ' + ultimo.fecha + ' (' + ultimo.avancePct + '%). No se puede registrar uno con fecha anterior.');
  }
  // Doble envío (doble clic, reintento de red): mismo valor y fecha → no se duplica
  if (ultimo && ultimo.fecha === fecha && Number(ultimo.avancePct) === pct && !q.motivoId && txt_(q.comentario) === txt_(ultimo.comentario)) {
    return { ok: true, avancePct: pct, estado: a.estado, duplicado: true };
  }
  if (pct < anterior && !txt_(q.comentario)) throw new Error('Para reducir el avance (de ' + anterior + '% a ' + pct + '%) escribe un comentario que lo explique.');
  // Dependencias fin a inicio: no se avanza mientras una predecesora no termine (Ajustes → Parámetros)
  if (pct > anterior && ajuste_('avance.respetarPredecesoras') !== false) {
    const pend = predecesorasPendientes_(a);
    if (pend.length) throw new Error('No se puede avanzar "' + a.codigoEdt + ' ' + a.nombre + '": depende de ' + textoPredecesoras_(pend) + ', que aún no termina.');
  }

  // ¿Está atrasada respecto a su plan (línea base si existe)?
  const cal = calendarioProyecto_(p);
  let ini = a.fechaInicioPlan, fin = a.fechaFinPlan;
  if (p.lineaBaseVigente) {
    const d = Db.where('LineaBaseDetalle', { versionId: p.lineaBaseVigente, itemId: a.id })[0];
    if (d) { ini = d.fechaInicioPlan; fin = d.fechaFinPlan; }
  }
  const esperado = esperadoActividad_(ini, fin, fecha, cal);
  const brecha = esperado - pct / 100;
  const umbral = Number(p.umbralAmarillo) || 0.10;
  const requiereMotivo = esperado > 0 && brecha / esperado > umbral;
  if (requiereMotivo && !q.motivoId) {
    return {
      requiereMotivo: true, esperadoPct: Calc.round(esperado, 4),
      diasSugeridos: Math.max(1, Math.round(brecha * Math.max(1, Calc.contarHabiles(ini, fin, cal)))),
      mensaje: 'La actividad debería ir en ' + Math.round(esperado * 100) + '% y reportas ' + pct + '%. Indica el motivo del desfase.'
    };
  }
  if (q.motivoId && !Db.get('Motivos', q.motivoId)) throw new Error('Motivo inválido.');

  return Db.tx(function (tx) {
    const rep = tx.insert('AvanceActividades', { actividadId: a.id, proyectoId: p.id, fecha: fecha, avancePct: pct, comentario: txt_(q.comentario, 500), email: email, historico: fecha < hoy });
    auditarHistorico_(tx, 'AvanceActividades', rep.id, fecha);
    const patch = { avanceReal: pct, estado: estadoPorAvance_(pct, a.estado) };
    if (pct > 0 && !a.fechaInicioReal) patch.fechaInicioReal = fecha;
    if (pct >= 100) patch.fechaFinReal = fecha; else if (a.fechaFinReal) patch.fechaFinReal = '';
    tx.update('Actividades', a.id, patch);
    if (q.motivoId) upsertDesfase_(tx, p, a, q.motivoId, diasImpacto, brecha, txt_(q.comentario, 500), fecha);
    snapshotTradicional_(tx, Db.get('Proyectos', p.id));
    return { ok: true, avancePct: pct, estado: patch.estado };
  });
}

/** Un registro de desfase por actividad y motivo: se actualiza con el último impacto. */
function upsertDesfase_(tx, p, a, motivoId, diasImpacto, brecha, descripcion, fecha) {
  const peso = p.lineaBaseVigente ? ((Db.where('LineaBaseDetalle', { versionId: p.lineaBaseVigente, itemId: a.id })[0] || {}).unidades || 0) : 0;
  const datos = {
    proyectoId: p.id, itemTipo: 'ACTIVIDAD', itemId: a.id, sprintId: '', motivoId: motivoId,
    diasImpacto: diasImpacto === '' || diasImpacto == null ? '' : Math.max(0, Number(diasImpacto)),
    unidadesImpacto: Calc.round(Math.max(0, brecha) * peso, 4), descripcion: descripcion, email: Auth.email(), fecha: fecha || hoy_()
  };
  const ex = Db.where('Desfases', { itemId: a.id, motivoId: motivoId })[0];
  return ex ? tx.update('Desfases', ex.id, datos) : tx.insert('Desfases', datos);
}

function apiRegistrarDesfase_(q) {
  const a = Db.get('Actividades', requerido_(q.actividadId, 'actividad'));
  if (!a) throw new Error('Actividad no encontrada.');
  Auth.requireWork(a.proyectoId);
  const p = proyectoTrad_(a.proyectoId);
  if (!Db.get('Motivos', requerido_(q.motivoId, 'Motivo'))) throw new Error('Motivo inválido.');
  Validar.numero(q.diasImpacto, 'Días de impacto', 0, 365, 0);
  const cal = calendarioProyecto_(p);
  const esperado = esperadoActividad_(a.fechaInicioPlan, a.fechaFinPlan, hoy_(), cal);
  return Db.tx(function (tx) {
    return upsertDesfase_(tx, p, a, q.motivoId, q.diasImpacto, esperado - (a.avanceReal || 0) / 100, txt_(q.descripcion, 500));
  });
}

function apiHistorialAvance_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.requireView(pid);
  const acts = {};
  Db.where('Actividades', { proyectoId: pid }).forEach(function (a) { acts[a.id] = a; });
  return Db.where('AvanceActividades', { proyectoId: pid })
    .filter(function (r) { return !q.actividadId || r.actividadId === q.actividadId; })
    .sort(function (a, b) { return a.fecha > b.fecha ? -1 : a.fecha < b.fecha ? 1 : (a.creado > b.creado ? -1 : 1); })
    .slice(0, 300)
    .map(function (r) {
      const a = acts[r.actividadId] || {};
      return Object.assign({}, r, { actividad: a.nombre, codigoEdt: a.codigoEdt, usuario: nombreUsuario_(r.email) });
    });
}

// ============================================================ línea base
function apiCongelarLineaBase_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.require(pid, 'LB_CONGELAR');
  const p0 = Db.get('Proyectos', pid);
  const resLB = p0 && p0.tipo === 'SCRUM' ? congelarScrum_(q, p0) : congelarTradicional_(q, pid);
  if (resLB && resLB.pendiente) {
    avisarChat_(p0, '📝 *' + p0.nombre + '*: ' + nombreUsuario_(Auth.email()) + ' solicitó la línea base v' + resLB.version.version +
      (resLB.resumen ? ' (fecha fin ' + (resLB.resumen.diasImpactoProyecto > 0 ? '+' : '') + resLB.resumen.diasImpactoProyecto + ' días hábiles)' : '') +
      '. Aprueba: ' + resLB.aprobadores.join(' o ') + '.\nJustificación: ' + resLB.version.justificacion);
  }
  return resLB;
}

function congelarTradicional_(q, pid) {
  const p = proyectoTrad_(pid);
  if (Db.where('LineaBaseVersiones', { proyectoId: pid }).some(function (v) { return v.estado === 'PROPUESTA'; })) {
    throw new Error('Ya hay una versión de línea base pendiente de aprobación. Apruébala o recházala antes de proponer otra.');
  }
  const cal = calendarioProyecto_(p);
  const acts = actividadesProyecto_(pid).filter(function (a) { return a.estado !== 'Suspendida'; });
  if (!acts.length) throw new Error('Agrega actividades al cronograma antes de congelar la línea base.');
  const pesos = Calc.pesosActividades(acts, cal);
  if (pesos.reduce(function (s, x) { return s + x; }, 0) <= 0) throw new Error('El cronograma no tiene actividades con peso (solo hitos).');
  const anteriores = versionesLB_(pid);
  const vigente = anteriores.filter(function (v) { return v.id === p.lineaBaseVigente; })[0];
  const tipos = ['INICIAL', 'ALCANCE', 'TIEMPO', 'REPLANIFICACION'];
  const tipoCambio = vigente ? q.tipoCambio : 'INICIAL';
  if (vigente) {
    if (tipos.indexOf(tipoCambio) < 1) throw new Error('Indica el tipo de cambio: alcance, tiempo o replanificación.');
    if (txt_(q.justificacion).length < 15) throw new Error('Escribe una justificación de al menos 15 caracteres para la nueva versión.');
  }
  const fin = acts.reduce(function (m, a) { return a.fechaFinPlan > m ? a.fechaFinPlan : m; }, '');
  const ini = acts.reduce(function (m, a) { return !m || a.fechaInicioPlan < m ? a.fechaInicioPlan : m; }, '');
  const email = Auth.email();
  const vigencia = fechaVigenciaLB_(p, q.fechaVigencia);

  // ¿Cuánto mueve la fecha fin? ¿Debe escalar al responsable del área?
  let diasProyecto = 0, escalado = false, estado = 'APROBADA';
  if (vigente) {
    diasProyecto = vigente.fechaFinPlan === fin ? 0 : (fin > vigente.fechaFinPlan ?
      Calc.contarHabiles(Calc.addDays(vigente.fechaFinPlan, 1), fin, cal) : -Calc.contarHabiles(Calc.addDays(fin, 1), vigente.fechaFinPlan, cal));
    escalado = esEscalado_(p, diasProyecto, Calc.contarHabiles(p.fechaInicio, vigente.fechaFinPlan, cal));
    if (escalado || !Auth.can(pid, 'CAMBIO_APROBAR')) estado = 'PROPUESTA';
  }

  return Db.tx(function (tx) {
    const version = (anteriores.length ? anteriores[anteriores.length - 1].version : 0) + 1;
    const v = tx.insert('LineaBaseVersiones', {
      proyectoId: pid, version: version, fecha: new Date(), tipoCambio: tipoCambio,
      justificacion: txt_(q.justificacion || 'Línea base inicial', 1000), solicitadoPor: email,
      aprobadoPor: estado === 'APROBADA' ? email : '', estado: estado, fechaFinPlan: fin, totalUnidades: 100,
      diasImpacto: diasProyecto, escalado: escalado, fechaDecision: estado === 'APROBADA' ? new Date() : '', fechaVigencia: vigencia
    });
    auditarHistorico_(tx, 'LineaBaseVersiones', v.id, vigencia);
    tx.insertMany('LineaBaseDetalle', acts.map(function (a, i) {
      return { versionId: v.id, proyectoId: pid, itemTipo: 'ACTIVIDAD', itemId: a.id, unidades: pesos[i], fechaInicioPlan: a.fechaInicioPlan, fechaFinPlan: a.fechaFinPlan,
        presupuesto: a.presupuesto === '' || a.presupuesto == null ? '' : Number(a.presupuesto) };
    }));
    // Cambios de alcance/tiempo respecto a la versión anterior
    let resumen = null;
    if (vigente) {
      const antes = {};
      detalleLB_(vigente.id).forEach(function (d) { antes[d.itemId] = d; });
      const cambios = [];
      acts.forEach(function (a, i) {
        const d = antes[a.id];
        if (!d) cambios.push({ itemId: a.id, tipo: 'AGREGA', delta: pesos[i], dias: Calc.contarHabiles(a.fechaInicioPlan, a.fechaFinPlan, cal) });
        else {
          const dPeso = pesos[i] - d.unidades;
          const dFin = d.fechaFinPlan === a.fechaFinPlan ? 0 :
            (a.fechaFinPlan > d.fechaFinPlan ? Calc.contarHabiles(Calc.addDays(d.fechaFinPlan, 1), a.fechaFinPlan, cal)
              : -Calc.contarHabiles(Calc.addDays(a.fechaFinPlan, 1), d.fechaFinPlan, cal));
          if (dFin !== 0 || d.fechaInicioPlan !== a.fechaInicioPlan) cambios.push({ itemId: a.id, tipo: 'REPROGRAMA', delta: Calc.round(dPeso, 4), dias: dFin });
          else if (Math.abs(dPeso) > 0.05) cambios.push({ itemId: a.id, tipo: 'REESTIMA', delta: Calc.round(dPeso, 4), dias: 0 });
          delete antes[a.id];
        }
      });
      Object.keys(antes).forEach(function (k) { cambios.push({ itemId: k, tipo: 'QUITA', delta: -antes[k].unidades, dias: 0 }); });
      tx.insertMany('CambiosAlcance', cambios.map(function (c) {
        return { proyectoId: pid, sprintId: '', itemTipo: 'ACTIVIDAD', itemId: c.itemId, tipo: c.tipo, unidadesDelta: c.delta,
          diasImpacto: c.dias, justificacion: txt_(q.justificacion, 1000), versionId: v.id, email: email, fecha: new Date() };
      }));
      resumen = { cambios: cambios.length, diasImpactoProyecto: diasProyecto, finAnterior: vigente.fechaFinPlan, finNuevo: fin };
    }
    if (estado === 'PROPUESTA') {
      const aprob = aprobadoresVersion_(p, v);
      return { version: v, resumen: resumen, pendiente: true, escalado: escalado,
        aprobadores: aprob.map(function (e) { return nombreUsuario_(e); }) };
    }
    aplicarVersion_(tx, p, v, ini);
    return { version: v, resumen: resumen };
  });
}

/** Pone en vigencia una versión aprobada. */
function aplicarVersion_(tx, p, v, ini) {
  const inicio = ini || p.fechaInicio;
  // En Scrum la línea base cubre lo comprometido en sprints: si es menos que el proyecto, el fin del proyecto no se acorta
  const fin = p.tipo === 'SCRUM' && p.fechaFinPlan > v.fechaFinPlan ? p.fechaFinPlan : v.fechaFinPlan;
  const nuevoP = tx.update('Proyectos', p.id, { lineaBaseVigente: v.id, fechaFinPlan: fin, fechaInicio: inicio < p.fechaInicio ? inicio : p.fechaInicio });
  snapshotProyecto_(tx, nuevoP);
  return nuevoP;
}

/** Snapshot del día según el tipo de proyecto. */
function snapshotProyecto_(tx, p) {
  return p.tipo === 'SCRUM' ? snapshotScrum_(tx, p) : snapshotTradicional_(tx, p);
}

/** Aprobar o rechazar una versión pendiente (escalada o propuesta por alguien sin permiso de aprobar). */
function apiDecidirLineaBase_(q) {
  Auth.requireUser();
  const v = Db.get('LineaBaseVersiones', requerido_(q.versionId, 'versión'));
  if (!v || v.estado !== 'PROPUESTA') throw new Error('La versión no está pendiente de aprobación.');
  const p = Db.get('Proyectos', v.proyectoId);
  if (!puedeAprobarVersion_(p, v)) {
    throw new Error(v.escalado ? 'Este cambio fue escalado: lo aprueba el responsable del área (o su suplente).' : 'Tu rol no tiene permiso para aprobar cambios en este proyecto.');
  }
  const decision = q.decision || (q.aprobar === true || q.aprobar === 'true' ? 'aprobar' : 'rechazar');
  if (decision === 'diferir') {
    const hasta = Validar.fecha(q.diferidaHasta, 'Revisar el', true);
    if (hasta <= hoy_()) throw new Error('La fecha para retomar la decisión debe ser futura.');
    if (txt_(q.comentario).length < 5) throw new Error('Indica por qué se difiere la decisión.');
    return Db.tx(function (tx) {
      return tx.update('LineaBaseVersiones', v.id, { diferidaHasta: hasta, comentarioDecision: 'Diferida: ' + txt_(q.comentario, 480) });
    });
  }
  const aprobar = decision === 'aprobar';
  if (!aprobar && txt_(q.comentario).length < 5) throw new Error('Indica el motivo del rechazo.');
  return Db.tx(function (tx) {
    const r = tx.update('LineaBaseVersiones', v.id, { estado: aprobar ? 'APROBADA' : 'RECHAZADA', aprobadoPor: Auth.email(),
      fechaDecision: new Date(), comentarioDecision: txt_(q.comentario, 500) });
    if (aprobar) aplicarVersion_(tx, p, r);
    return { estado: r.estado };
  });
}

function apiGetLineaBase_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.requireView(pid);
  const p = Db.get('Proyectos', pid);
  if (!p) throw new Error('Proyecto no encontrado.');
  const acts = {};
  if (p.tipo === 'SCRUM') Db.where('Historias', { proyectoId: pid }).forEach(function (h) { acts[h.id] = { nombre: h.titulo, codigoEdt: h.codigo || '' }; });
  else Db.where('Actividades', { proyectoId: pid }).forEach(function (a) { acts[a.id] = a; });
  return {
    vigenteId: p.lineaBaseVigente,
    versiones: Db.where('LineaBaseVersiones', { proyectoId: pid }).sort(function (a, b) { return b.version - a.version; })
      .map(function (v) {
        const extra = { solicitante: nombreUsuario_(v.solicitadoPor), aprobador: nombreUsuario_(v.aprobadoPor) };
        if (v.estado === 'PROPUESTA') {
          extra.puedeAprobar = puedeAprobarVersion_(p, v);
          extra.aprobadores = aprobadoresVersion_(p, v).map(function (e) { return nombreUsuario_(e); });
        }
        return Object.assign({}, v, extra);
      }),
    escalamiento: umbralEscalamiento_(p),
    cambios: Db.where('CambiosAlcance', { proyectoId: pid }).sort(function (a, b) { return a.fecha > b.fecha ? -1 : 1; })
      .map(function (c) { const a = acts[c.itemId] || {}; return Object.assign({}, c, { actividad: a.nombre || c.itemId, codigoEdt: a.codigoEdt || '' }); }),
    desfases: Db.where('Desfases', { proyectoId: pid }).sort(function (a, b) { return a.fecha > b.fecha ? -1 : 1; })
      .map(function (d) {
        const a = acts[d.itemId] || {}, m = Db.get('Motivos', d.motivoId) || {};
        return Object.assign({}, d, { actividad: a.nombre || d.itemId, codigoEdt: a.codigoEdt || '', motivo: m.motivo || d.motivoId, usuario: nombreUsuario_(d.email) });
      }),
    permisos: { gestionar: Auth.can(pid, 'LB_CONGELAR') }
  };
}

// ============================================================ carga histórica
/**
 * Fecha desde la que rige una versión de línea base. Por defecto hoy; una fecha
 * pasada (por ejemplo, el inicio real de un proyecto que se registra ya en
 * ejecución) solo con la carga histórica activa.
 */
function fechaVigenciaLB_(p, valor) {
  const hoy = hoy_();
  if (!valor || valor === hoy) return hoy;
  const f = Validar.fecha(valor, 'Vigente desde', true);
  if (f > hoy) throw new Error('La línea base no puede regir desde una fecha futura.');
  if (!p.cargaHistorica) throw new Error('Solo con la carga histórica activa la línea base puede regir desde una fecha pasada.');
  if (f < p.fechaInicio) throw new Error('La fecha es anterior al inicio del proyecto (' + fechaTxt_(p.fechaInicio) + ').');
  return f;
}

/** Cuántos registros del proyecto se cargaron con fecha pasada. */
function registrosHistoricos_(pid) {
  const n = function (tabla) { return Db.where(tabla, { proyectoId: pid }).filter(function (r) { return r.historico; }).length; };
  return n('MovimientosHistoria') + n('AvanceActividades') + n('Sprints');
}

/**
 * Reconstruye las fotos diarias de avance (Snapshots) desde el inicio de la
 * línea base hasta hoy, con los registros que ya existen (incluidos los
 * cargados con fecha pasada). Las curvas se calculan siempre desde los
 * registros; las fotos alimentan el resumen de portafolio.
 */
function recalcularSnapshots_(tx, p) {
  const c = p.tipo === 'SCRUM' ? curvaScrum_(p) : curvaTradicional_(p);
  if (c.sinLineaBase) return 0;
  const hoy = hoy_();
  const existentes = {};
  Db.where('Snapshots', { proyectoId: p.id }).forEach(function (x) { existentes[x.fecha] = x; });
  let n = 0;
  c.plan.forEach(function (pt, i) {
    if (pt.fecha < p.fechaInicio || pt.fecha > hoy || (!Calc.esHabil(pt.fecha, c.cal) && pt.fecha !== hoy)) return;
    const datos = { proyectoId: p.id, fecha: pt.fecha, planAcum: Calc.round(pt.acum, 4), realAcum: Calc.round(c.real[i].acum, 4), enCursoAcum: '',
      totalLB: Calc.round(c.total, 4), versionId: c.vigente.id, fechaFinProyectada: pt.fecha === hoy ? (c.fechaFinProyectada || '') : '' };
    if (existentes[pt.fecha]) tx.update('Snapshots', existentes[pt.fecha].id, datos); else tx.insert('Snapshots', datos);
    n++;
  });
  return n;
}

/**
 * Activa o desactiva la carga histórica de un proyecto (solo administrador).
 * Mientras está activa se pueden registrar ejecuciones, inicios y cierres de
 * sprint, avances y la vigencia de la línea base con fechas pasadas. Todo lo
 * cargado así queda marcado y auditado. Al desactivarla se recalculan las fotos.
 */
function apiCargaHistorica_(q) {
  Auth.requireAdmin();
  const p = Db.get('Proyectos', requerido_(q.proyectoId, 'proyecto'));
  if (!p) throw new Error('Proyecto no encontrado.');
  if (p.estado === 'Cerrado') throw new Error('El proyecto está cerrado.');
  const activa = q.activa === true || q.activa === 'true';
  if (!!p.cargaHistorica === activa) return { activa: activa, sinCambios: true, registros: registrosHistoricos_(p.id) };
  return Db.tx(function (tx) {
    const r = tx.update('Proyectos', p.id, { cargaHistorica: activa });
    tx.append('Auditoria', { fecha: new Date(), email: Auth.email(), tabla: 'Proyectos', registroId: p.id, accion: activa ? 'CARGA_HISTORICA_INICIO' : 'CARGA_HISTORICA_FIN',
      campo: 'cargaHistorica', antes: String(!activa), despues: String(activa) });
    const fotos = activa ? 0 : recalcularSnapshots_(tx, r);
    return { activa: activa, registros: registrosHistoricos_(p.id), fotos: fotos };
  });
}

/** Recalcula las fotos diarias de avance del proyecto. */
function apiRecalcularHistorico_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.require(pid, 'PROY_CONFIG');
  const p = Db.get('Proyectos', pid);
  return Db.tx(function (tx) { return { fotos: recalcularSnapshots_(tx, p), registros: registrosHistoricos_(pid) }; });
}

// ============================================================ dashboard
function apiGetDashboardTradicional_(q) {
  const pid = requerido_(q.proyectoId, 'proyecto');
  Auth.requireView(pid);
  const p = proyectoTrad_(pid);
  const c = curvaTradicional_(p);
  const hoy = hoy_();
  const fases = fasesProyecto_(pid);
  const acts = actividadesProyecto_(pid);
  const lbDet = {}, lbOrig = {};
  if (c.vigente) detalleLB_(c.vigente.id).forEach(function (d) { lbDet[d.itemId] = d; });
  if (c.versiones.length > 1) detalleLB_(c.versiones[0].id).forEach(function (d) { lbOrig[d.itemId] = d; });

  // Curva S (reduce a ~1 punto por día hábil + fines de rango)
  const puntos = c.plan.map(function (pt, i) {
    return { fecha: pt.fecha, plan: c.total ? Calc.round(pt.acum / c.total * 100, 2) : 0,
      real: pt.fecha <= hoy ? (c.total ? Calc.round(c.real[i].acum / c.total * 100, 2) : 0) : null,
      original: c.original ? Calc.round(c.original[i].acum / c.total * 100, 2) : null };
  }).filter(function (pt, i, arr) { return Calc.esHabil(pt.fecha, c.cal) || i === 0 || i === arr.length - 1 || pt.fecha === hoy; });

  // Gantt + avance por fase y responsable
  const porFase = {}, porResp = {};
  const gantt = acts.map(function (a) {
    const d = lbDet[a.id];
    const w = c.pesos[a.id] || 0;
    const ini = d ? d.fechaInicioPlan : a.fechaInicioPlan, fin = d ? d.fechaFinPlan : a.fechaFinPlan;
    const esp = a.estado === 'Suspendida' ? 0 : esperadoActividad_(ini, fin, hoy, c.cal);
    const real = (Number(a.avanceReal) || 0) / 100;
    [[porFase, a.faseId], [porResp, a.responsableEmail || '(sin responsable)']].forEach(function (par) {
      const m = par[0], k = par[1];
      m[k] = m[k] || { peso: 0, plan: 0, real: 0, actividades: 0, atrasadas: 0 };
      m[k].peso += w; m[k].plan += w * esp; m[k].real += w * real; m[k].actividades++;
      if (esp - real > 0.0001 && a.estado !== 'Suspendida') m[k].atrasadas++;
    });
    return {
      id: a.id, codigoEdt: a.codigoEdt, nombre: a.nombre, faseId: a.faseId, esHito: a.esHito, estado: a.estado,
      responsable: nombreUsuario_(a.responsableEmail), peso: w,
      lbInicio: d ? d.fechaInicioPlan : '', lbFin: d ? d.fechaFinPlan : '',
      origInicio: lbOrig[a.id] ? lbOrig[a.id].fechaInicioPlan : '', origFin: lbOrig[a.id] ? lbOrig[a.id].fechaFinPlan : '',
      inicio: a.fechaInicioPlan, fin: a.fechaFinPlan, inicioReal: a.fechaInicioReal, finReal: a.fechaFinReal,
      avance: real, esperado: Calc.round(esp, 4), atrasada: esp - real > 0.0001 && a.estado !== 'Suspendida' && a.estado !== 'Finalizada'
    };
  });
  const pct = function (o) { return o.peso ? { plan: Calc.round(o.plan / o.peso, 4), real: Calc.round(o.real / o.peso, 4) } : { plan: 0, real: 0 }; };

  // Pareto de motivos
  const motivos = {};
  Db.all('Motivos').forEach(function (m) { motivos[m.id] = m; });
  const agg = {};
  Db.where('Desfases', { proyectoId: pid }).forEach(function (d) {
    const k = d.motivoId;
    agg[k] = agg[k] || { motivoId: k, codigo: (motivos[k] || {}).codigo || '', motivo: (motivos[k] || {}).motivo || k, registros: 0, dias: 0, unidades: 0 };
    agg[k].registros++; agg[k].dias += Number(d.diasImpacto) || 0; agg[k].unidades += Number(d.unidadesImpacto) || 0;
  });
  const pareto = Object.keys(agg).map(function (k) { return agg[k]; })
    .sort(function (a, b) { return b.dias - a.dias || b.registros - a.registros; });
  const totDias = pareto.reduce(function (s, x) { return s + x.dias; }, 0);
  let acum = 0;
  pareto.forEach(function (x) { acum += x.dias; x.acumPct = totDias ? Calc.round(acum / totDias, 4) : 0; });

  // Diagnóstico en una frase: ¿vamos bien?, ¿dónde está el atraso?, ¿por qué?
  const focos = gantt.filter(function (g) { return g.atrasada && g.peso > 0; })
    .map(function (g) { return { codigoEdt: g.codigoEdt, nombre: g.nombre, puntos: Calc.round(g.peso * (g.esperado - g.avance), 2), responsable: g.responsable }; })
    .sort(function (a, b) { return b.puntos - a.puntos; }).slice(0, 3);
  const diagnostico = diagnosticoTradicional_(c, fases, porFase, pareto, focos);
  const costos = p.modCostos && !c.sinLineaBase ? evmCostos_(p) : null;
  if (costos && costos.cpi != null && costos.cpi < 0.95) {
    diagnostico.detalle = (diagnostico.detalle ? diagnostico.detalle + ' ' : '') + 'Se gasta más de lo que se avanza (índice de costo ' + costos.cpi.toFixed(2).replace('.', ',') +
      '): costo estimado al terminar ' + costos.moneda + ' ' + Math.round(costos.eac).toLocaleString('es-BO') + '.';
  }
  const riesgos = p.modRiesgos ? Db.where('Riesgos', { proyectoId: pid }).filter(function (r) { return r.estado === 'Abierto' || r.estado === 'En seguimiento'; })
    .map(function (r) { return { titulo: r.titulo, probabilidad: r.probabilidad, impacto: r.impacto, nivel: nivelRiesgo_(r).nivel }; }) : null;
  const incidenciasAbiertas = Db.where('Incidencias', { proyectoId: pid }).filter(function (i) { return i.estado !== 'Resuelta'; }).length;

  return {
    diagnostico: diagnostico, focos: focos, costos: costos ? { cpi: costos.cpi, eac: costos.eac, bac: costos.bac, ac: costos.ac, moneda: costos.moneda, sinPresupuesto: costos.sinPresupuesto, aviso: costos.aviso } : null,
    riesgos: riesgos, incidenciasAbiertas: incidenciasAbiertas,
    proyecto: { id: p.id, nombre: p.nombre, fechaInicio: p.fechaInicio, fechaFinPlan: p.fechaFinPlan, umbralAmarillo: p.umbralAmarillo, umbralRojo: p.umbralRojo },
    cargaHistorica: !!p.cargaHistorica, registrosHistoricos: registrosHistoricos_(pid),
    hoy: hoy, sinLineaBase: c.sinLineaBase,
    lineaBase: c.vigente ? { version: c.vigente.version, fecha: c.vigente.fecha, versiones: c.versiones.length } : null,
    indicadores: c.indicadores, fechaFinLB: c.fechaFinLB, fechaFinProyectada: c.fechaFinProyectada,
    diasAtrasoProyectado: c.diasAtrasoProyectado,
    curva: puntos,
    gantt: gantt,
    fases: fases.map(function (f) { return Object.assign({ id: f.id, nombre: f.nombre, codigoEdt: f.codigoEdt }, porFase[f.id] || { peso: 0, actividades: 0, atrasadas: 0 }, pct(porFase[f.id] || {})); }),
    responsables: Object.keys(porResp).map(function (k) { return Object.assign({ email: k, nombre: nombreUsuario_(k) || k }, porResp[k], pct(porResp[k])); })
      .sort(function (a, b) { return b.peso - a.peso; }),
    pareto: pareto,
    conteo: {
      actividades: acts.filter(function (a) { return a.estado !== 'Suspendida'; }).length,
      finalizadas: acts.filter(function (a) { return a.estado === 'Finalizada'; }).length,
      atrasadas: gantt.filter(function (g) { return g.atrasada; }).length,
      vencidas: gantt.filter(function (g) { return g.avance < 1 && g.estado !== 'Suspendida' && (g.lbFin || g.fin) < hoy; }).length
    }
  };
}

/** Arma la frase de diagnóstico del proyecto (texto plano, sin jerga). */
function diagnosticoTradicional_(c, fases, porFase, pareto, focos) {
  const pctTxt = function (x) { return Math.round(x * 100) + '%'; };
  if (c.sinLineaBase) {
    return { nivel: 'info', titulo: 'Todavía no se mide el avance', detalle: 'Congela la línea base del cronograma para empezar a comparar lo real contra lo planificado.' };
  }
  const i = c.indicadores;
  const puntos = Math.round((i.planPct - i.realPct) * 1000) / 10;
  let fin = '';
  if (c.fechaFinProyectada && c.diasAtrasoProyectado != null) {
    fin = c.diasAtrasoProyectado > 0 ? 'Al ritmo actual terminaría ' + c.diasAtrasoProyectado + ' día(s) hábil(es) después de lo comprometido.'
      : (puntos > 0 ? 'Al ritmo actual llegaría justo a la fecha, sin margen: va detrás del plan.' : 'Al ritmo actual llega a tiempo.');
  }
  if (i.semaforo === 'verde') {
    return { nivel: 'verde', titulo: 'Va en plan: ' + pctTxt(i.realPct) + ' de avance real frente a ' + pctTxt(i.planPct) + ' planificado.', detalle: fin };
  }
  // ¿Dónde? La fase que más aporta al atraso
  let peorFase = null, totalBrecha = 0;
  fases.forEach(function (f) {
    const o = porFase[f.id]; if (!o) return;
    const brecha = Math.max(0, o.plan - o.real);
    totalBrecha += brecha;
    if (!peorFase || brecha > peorFase.brecha) peorFase = { nombre: f.nombre, brecha: brecha };
  });
  const partes = [];
  if (peorFase && totalBrecha > 0) partes.push('El ' + Math.round(peorFase.brecha / totalBrecha * 100) + '% del atraso está en la fase "' + peorFase.nombre + '".');
  if (pareto.length) partes.push('Motivo principal: ' + String(pareto[0].motivo).toLowerCase() + '.');
  if (fin) partes.push(fin);
  return {
    nivel: i.semaforo,
    titulo: 'Va ' + puntos + ' puntos atrasado: ' + pctTxt(i.realPct) + ' real frente a ' + pctTxt(i.planPct) + ' planificado.',
    detalle: partes.join(' ')
  };
}

/** Lo que le toca hoy al usuario: actividades por reportar y aprobaciones. */
function apiMisPendientes_() {
  Auth.requireUser();
  const yo = Auth.email();
  const hoy = hoy_();
  const actividades = [];
  const proyectos = {};
  Db.all('Proyectos').forEach(function (p) { if (p.tipo === 'TRADICIONAL' && p.estado === 'Activo') proyectos[p.id] = p; });
  const ultimos = {};
  Db.all('AvanceActividades').forEach(function (r) { if (!ultimos[r.actividadId] || r.fecha > ultimos[r.actividadId]) ultimos[r.actividadId] = r.fecha; });
  const lb = {};
  Db.all('Actividades').filter(function (a) {
    return proyectos[a.proyectoId] && esResponsableAct_(a, yo) && a.estado !== 'Finalizada' && a.estado !== 'Suspendida';
  }).forEach(function (a) {
    const p = proyectos[a.proyectoId];
    if (!Auth.can(p.id, 'AVANCE_PROPIO') && !Auth.can(p.id, 'AVANCE_TODOS')) return;
    if (p.lineaBaseVigente && !lb[p.id]) { lb[p.id] = {}; detalleLB_(p.lineaBaseVigente).forEach(function (d) { lb[p.id][d.itemId] = d; }); }
    const d = lb[p.id] ? lb[p.id][a.id] : null;
    const ini = d ? d.fechaInicioPlan : a.fechaInicioPlan, fin = d ? d.fechaFinPlan : a.fechaFinPlan;
    if (ini > hoy) return; // aún no empieza
    const cal = calendarioProyecto_(p);
    const esperado = esperadoActividad_(ini, fin, hoy, cal);
    const real = (Number(a.avanceReal) || 0) / 100;
    const ult = ultimos[a.id] || '';
    const diasSinReporte = ult ? Math.max(0, Calc.contarHabiles(Calc.addDays(ult, 1), hoy, cal)) : Calc.contarHabiles(ini, hoy, cal);
    // Por vencer: termina hoy o en los próximos 2 días hábiles; vencida: su fecha fin ya pasó
    const limite = Calc.sumarHabiles(Calc.addDays(hoy, 1), 1, cal);
    const vencida = !!fin && fin < hoy, porVencer = !!fin && fin >= hoy && fin <= limite;
    if (esperado - real > 0.0001 || diasSinReporte >= 3 || vencida || porVencer) {
      actividades.push({ id: a.id, nombre: a.nombre, codigoEdt: a.codigoEdt, proyectoId: p.id, proyecto: p.nombre,
        avance: Number(a.avanceReal) || 0, esperado: Calc.round(esperado, 4), atrasada: esperado - real > 0.0001,
        diasSinReporte: diasSinReporte, fin: fin, vencida: vencida, porVencer: porVencer });
    }
  });
  // Primero las vencidas, luego las por vencer, luego las más atrasadas
  actividades.sort(function (a, b) { return (b.vencida - a.vencida) || (b.porVencer - a.porVencer) || ((b.esperado * 100 - b.avance) - (a.esperado * 100 - a.avance)); });
  const nombres = {};
  Db.all('Proyectos').forEach(function (p) { nombres[p.id] = p; });
  const abierto = function (p) { return p && p.estado === 'Activo'; };
  const incidencias = Db.all('Incidencias').filter(function (i) {
    return abierto(nombres[i.proyectoId]) && i.estado !== 'Resuelta' && String(i.responsableEmail).toLowerCase() === yo;
  }).map(function (i) { return { id: i.id, proyectoId: i.proyectoId, proyecto: nombres[i.proyectoId].nombre, titulo: i.titulo, prioridad: i.prioridad, fechaLimite: i.fechaLimite, vencida: !!(i.fechaLimite && i.fechaLimite < hoy) }; });
  const riesgos = Db.all('Riesgos').filter(function (r) {
    return abierto(nombres[r.proyectoId]) && nombres[r.proyectoId].modRiesgos && (r.estado === 'Abierto' || r.estado === 'En seguimiento') &&
      String(r.responsableEmail).toLowerCase() === yo && r.fechaRevision && r.fechaRevision <= hoy;
  }).map(function (r) { return { id: r.id, proyectoId: r.proyectoId, proyecto: nombres[r.proyectoId].nombre, titulo: r.titulo, fechaRevision: r.fechaRevision }; });
  return { actividades: actividades.slice(0, 10), total: actividades.length, aprobaciones: apiMisAprobaciones_(), incidencias: incidencias, riesgos: riesgos, scrum: pendientesScrum_() };
}

// ============================================================ tareas programadas
/** Snapshot diario de todos los proyectos tradicionales activos (trigger diario). */
function snapshotDiario() {
  Db._reset();
  const activos = Db.all('Proyectos').filter(function (p) { return p.estado === 'Activo' && p.lineaBaseVigente; });
  activos.forEach(function (p) {
    try { Db.tx(function (tx) { snapshotProyecto_(tx, p); }); } catch (e) { console.error('Snapshot ' + p.id, e); }
  });
  try { alertaSemaforos_(activos); } catch (e) { console.error('Alerta de semáforo', e); }
  return activos.length;
}

/**
 * Avisa al grupo del proyecto cuando su semáforo cambia de color respecto del último aviso.
 * Un solo mensaje por cambio; sin grupo de chat no se envía nada (se ve en el dashboard).
 */
function alertaSemaforos_(proyectos) {
  if (ajuste_('avisos.semaforo') === false) return 0;
  _ultimosSnapshots = null; // recién tomados: se vuelven a leer
  const props = PropertiesService.getScriptProperties();
  const TXT = { verde: '🟢 en plan', amarillo: '🟡 en atención', rojo: '🔴 atrasado' };
  let n = 0;
  proyectos.forEach(function (p) {
    const ind = indicadoresProyecto_(p);
    if (!ind || !ind.semaforo) return;
    const clave = 'SEMAFORO_' + p.id, antes = props.getProperty(clave);
    if (antes === ind.semaforo) return;
    props.setProperty(clave, ind.semaforo);
    if (!antes) return; // primera medición: solo se registra
    if (!(p.chatWebhook || p.telegramChatId)) return;
    const pct = function (x) { return Math.round((x || 0) * 100) + '%'; };
    const texto = '*' + p.nombre + '* pasó de ' + (TXT[antes] || antes) + ' a ' + TXT[ind.semaforo] + ': ' +
      pct(ind.realPct) + ' real frente a ' + pct(ind.planPct) + ' planificado.' +
      (ind.semaforo === 'verde' ? '' : ' Revisa el dashboard para ver dónde está el atraso.') + (urlApp_() ? '\n' + urlApp_() + '/?p=' + p.id + '&tab=dashboard' : '');
    if (avisarChat_(p, texto)) n++;
  });
  return n;
}
