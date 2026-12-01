/**
 * =====================================================================
 *  MÓDULOS OPCIONALES (PMBOK 8): riesgos, incidencias, costos (valor
 *  ganado), cierre del proyecto y lecciones aprendidas.
 * =====================================================================
 *  - Riesgos y Costos se activan por proyecto (Configuración).
 *  - Incidencias, Lecciones y Cierre están siempre disponibles, pero
 *    nunca son obligatorios.
 *  - Sirven a proyectos Tradicionales y Scrum (todo cuelga del proyecto).
 * =====================================================================
 */

const ACCIONES_CONTROL = {
  listRiesgos: apiListRiesgos_,
  saveRiesgo: apiSaveRiesgo_,
  materializarRiesgo: apiMaterializarRiesgo_,
  listIncidencias: apiListIncidencias_,
  saveIncidencia: apiSaveIncidencia_,
  getCostos: apiGetCostos_,
  saveGasto: apiSaveGasto_,
  deleteGasto: apiDeleteGasto_,
  listLecciones: apiListLecciones_,
  saveLeccion: apiSaveLeccion_,
  getCierre: apiGetCierre_,
  cerrarProyecto: apiCerrarProyecto_,
  reabrirProyecto: apiReabrirProyecto_,
  eliminarProyecto: apiEliminarProyecto_
};

// ============================================================ helpers
function proyectoDe_(id) {
  const p = Db.get('Proyectos', requerido_(id, 'proyecto'));
  if (!p) throw new Error('Proyecto no encontrado.');
  return p;
}

function esGestorPlan_(pid) { return Auth.can(pid, 'PLAN_EDITAR') || Auth.can(pid, 'PROY_CONFIG'); }

/** Quien creó el registro, su responsable o un gestor del plan puede editarlo. */
function puedeEditarRegistro_(pid, reg) {
  const e = Auth.email();
  return esGestorPlan_(pid) || String(reg.responsableEmail).toLowerCase() === e || String(reg.creadoPor).toLowerCase() === e;
}

function validarResponsable_(pid, email) {
  if (!email) return '';
  const m = Db.where('Miembros', { proyectoId: pid }).filter(function (x) { return x.activo && String(x.email).toLowerCase() === email; })[0];
  if (!m) throw new Error('El responsable debe ser miembro del proyecto.');
  return email;
}

function itemDelProyecto_(pid, itemId) {
  if (!itemId) return '';
  const a = Db.get('Actividades', itemId) || Db.get('Historias', itemId);
  if (!a || a.proyectoId !== pid) throw new Error('La actividad o historia indicada no pertenece al proyecto.');
  return itemId;
}

// ============================================================ RIESGOS
function nivelRiesgo_(r) {
  const n = (Number(r.probabilidad) || 0) * (Number(r.impacto) || 0);
  return { puntaje: n, nivel: n >= 6 ? 'Alto' : n >= 3 ? 'Medio' : 'Bajo' };
}

function apiListRiesgos_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireView(p.id);
  const hoy = hoy_();
  return {
    activo: !!p.modRiesgos,
    riesgos: Db.where('Riesgos', { proyectoId: p.id }).map(function (r) {
      const n = nivelRiesgo_(r);
      return Object.assign({}, r, n, {
        responsable: nombreUsuario_(r.responsableEmail),
        revisionVencida: !!(r.fechaRevision && r.fechaRevision < hoy && (r.estado === 'Abierto' || r.estado === 'En seguimiento')),
        editable: puedeEditarRegistro_(p.id, r) && Auth.canWork(p.id)
      });
    }).sort(function (a, b) {
      const abierto = function (x) { return x.estado === 'Cerrado' ? 1 : 0; };
      return abierto(a) - abierto(b) || b.puntaje - a.puntaje;
    }),
    puedeCrear: Auth.canWork(p.id)
  };
}

function apiSaveRiesgo_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireWork(p.id);
  if (!p.modRiesgos) throw new Error('El módulo de riesgos no está activado en este proyecto (Configuración → Opciones avanzadas).');
  const datos = {
    titulo: txt_(requerido_(q.titulo, 'Riesgo'), 200), descripcion: txt_(q.descripcion, 1000),
    probabilidad: Validar.numero(q.probabilidad, 'Probabilidad', 1, 3, 0, true),
    impacto: Validar.numero(q.impacto, 'Impacto', 1, 3, 0, true),
    responsableEmail: validarResponsable_(p.id, txt_(q.responsableEmail, 150).toLowerCase()),
    respuesta: RESPUESTAS_RIESGO.indexOf(q.respuesta) >= 0 ? q.respuesta : 'Mitigar',
    plan: txt_(q.plan, 1000), fechaRevision: Validar.fecha(q.fechaRevision, 'Próxima revisión'),
    estado: ESTADOS_RIESGO.indexOf(q.estado) >= 0 ? q.estado : 'Abierto'
  };
  if (datos.estado === 'Ocurrió' && !q.id) throw new Error('Para un riesgo que ya ocurrió, registra una incidencia.');
  return Db.tx(function (tx) {
    if (q.id) {
      const r = Db.get('Riesgos', q.id);
      if (!r || r.proyectoId !== p.id) throw new Error('Riesgo no encontrado.');
      if (!puedeEditarRegistro_(p.id, r)) throw new Error('Solo quien lo registró, su responsable o el jefe del proyecto pueden editar este riesgo.');
      Validar.vigente(r, q.actualizado || q.creado, 'el riesgo');
      return tx.update('Riesgos', r.id, datos);
    }
    return tx.insert('Riesgos', Object.assign(datos, { proyectoId: p.id, creadoPor: Auth.email() }));
  });
}

/** El riesgo ocurrió: se marca y se abre una incidencia vinculada (un clic). */
function apiMaterializarRiesgo_(q) {
  const r = Db.get('Riesgos', requerido_(q.id, 'riesgo'));
  if (!r) throw new Error('Riesgo no encontrado.');
  Auth.requireWork(r.proyectoId);
  if (r.incidenciaId) throw new Error('Este riesgo ya tiene una incidencia (' + r.incidenciaId + ').');
  return Db.tx(function (tx) {
    const inc = tx.insert('Incidencias', {
      proyectoId: r.proyectoId, titulo: r.titulo, descripcion: 'Riesgo materializado. ' + (r.plan ? 'Plan previsto: ' + r.plan : ''),
      responsableEmail: r.responsableEmail, prioridad: nivelRiesgo_(r).nivel === 'Alto' ? 'Alta' : 'Media', estado: 'Abierta',
      origen: 'RIESGO', riesgoId: r.id, creadoPor: Auth.email()
    });
    tx.update('Riesgos', r.id, { estado: 'Ocurrió', incidenciaId: inc.id });
    return inc;
  });
}

// ============================================================ INCIDENCIAS
function apiListIncidencias_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireView(p.id);
  const hoy = hoy_();
  const motivos = {};
  Db.all('Motivos').forEach(function (m) { motivos[m.id] = m.motivo; });
  const items = {};
  Db.where('Actividades', { proyectoId: p.id }).forEach(function (a) { items[a.id] = a.codigoEdt + ' ' + a.nombre; });
  return {
    incidencias: Db.where('Incidencias', { proyectoId: p.id }).map(function (i) {
      return Object.assign({}, i, {
        responsable: nombreUsuario_(i.responsableEmail), motivo: motivos[i.motivoId] || '', item: items[i.itemId] || '',
        vencida: !!(i.fechaLimite && i.fechaLimite < hoy && i.estado !== 'Resuelta'),
        editable: puedeEditarRegistro_(p.id, i) && Auth.canWork(p.id)
      });
    }).sort(function (a, b) {
      const orden = { 'Abierta': 0, 'En curso': 1, 'Resuelta': 2 }, pr = { Alta: 0, Media: 1, Baja: 2 };
      const d = (orden[a.estado] - orden[b.estado]) || (pr[a.prioridad] - pr[b.prioridad]);
      if (d) return d;
      const fa = a.fechaLimite || '9999', fb = b.fechaLimite || '9999';
      return fa < fb ? -1 : fa > fb ? 1 : 0;
    }),
    puedeCrear: Auth.canWork(p.id)
  };
}

function apiSaveIncidencia_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireWork(p.id);
  const datos = {
    titulo: txt_(requerido_(q.titulo, 'Incidencia'), 200), descripcion: txt_(q.descripcion, 1000),
    motivoId: q.motivoId ? (Db.get('Motivos', q.motivoId) ? q.motivoId : (function () { throw new Error('Motivo inválido.'); })()) : '',
    itemId: itemDelProyecto_(p.id, q.itemId),
    responsableEmail: validarResponsable_(p.id, txt_(q.responsableEmail, 150).toLowerCase()),
    prioridad: PRIORIDADES.indexOf(q.prioridad) >= 0 ? q.prioridad : 'Media',
    fechaLimite: Validar.fecha(q.fechaLimite, 'Fecha límite'),
    estado: ESTADOS_INCIDENCIA.indexOf(q.estado) >= 0 ? q.estado : 'Abierta',
    resolucion: txt_(q.resolucion, 1000)
  };
  if (datos.estado === 'Resuelta' && datos.resolucion.length < 5) throw new Error('Describe cómo se resolvió la incidencia.');
  return Db.tx(function (tx) {
    if (q.id) {
      const i = Db.get('Incidencias', q.id);
      if (!i || i.proyectoId !== p.id) throw new Error('Incidencia no encontrada.');
      if (!puedeEditarRegistro_(p.id, i)) throw new Error('Solo quien la registró, su responsable o el jefe del proyecto pueden editarla.');
      Validar.vigente(i, q.actualizado || q.creado, 'la incidencia');
      datos.fechaResuelta = datos.estado === 'Resuelta' ? (i.fechaResuelta || hoy_()) : '';
      return tx.update('Incidencias', i.id, datos);
    }
    if (datos.fechaLimite && datos.fechaLimite < hoy_()) throw new Error('La fecha límite no puede estar en el pasado.');
    datos.fechaResuelta = datos.estado === 'Resuelta' ? hoy_() : '';
    return tx.insert('Incidencias', Object.assign(datos, { proyectoId: p.id, origen: q.origen === 'DAILY' ? 'DAILY' : 'MANUAL', creadoPor: Auth.email() }));
  });
}

// ============================================================ COSTOS (valor ganado)
/** Eventos de avance de cada ítem como fracción (Tradicional: % reportado; Scrum: ejecutada = 1, observada = -1). */
function fraccionesGanadas_(p) {
  const out = [];
  if (p.tipo === 'SCRUM') {
    Db.where('MovimientosHistoria', { proyectoId: p.id }).forEach(function (m) {
      if (m.a === ESTADO_HECHO) out.push({ fecha: m.fecha, itemId: m.historiaId, fraccion: 1 });
      if (m.de === ESTADO_HECHO) out.push({ fecha: m.fecha, itemId: m.historiaId, fraccion: -1 });
    });
    return out;
  }
  const prev = {};
  Db.where('AvanceActividades', { proyectoId: p.id })
    .sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (a.creado < b.creado ? -1 : 1); })
    .forEach(function (r) {
      const delta = (Number(r.avancePct) - (prev[r.actividadId] || 0)) / 100;
      prev[r.actividadId] = Number(r.avancePct);
      if (delta) out.push({ fecha: r.fecha, itemId: r.actividadId, fraccion: delta });
    });
  return out;
}

/** Presupuesto por actividad de la línea base vigente (si no hay, reparte el presupuesto total por peso). */
function presupuestoLB_(p) {
  if (!p.lineaBaseVigente) return { porItem: {}, bac: 0, items: [], aviso: '' };
  const det = detalleLB_(p.lineaBaseVigente);
  let bac = det.reduce(function (s, d) { return s + (Number(d.presupuesto) || 0); }, 0);
  const total = Number(p.presupuestoTotal) || 0;
  const usarTotal = !bac && total > 0;
  const sumU = det.reduce(function (s, d) { return s + (Number(d.unidades) || 0); }, 0) || 1;
  const porItem = {};
  const items = det.map(function (d) {
    const monto = usarTotal ? total * (Number(d.unidades) || 0) / sumU : (Number(d.presupuesto) || 0);
    porItem[d.itemId] = monto;
    return { id: d.itemId, unidades: monto, inicio: d.fechaInicioPlan, fin: d.fechaFinPlan };
  });
  if (usarTotal) bac = total;
  // Aviso si el presupuesto del proyecto no cuadra con la suma de las actividades
  let aviso = '';
  const sumaItems = det.reduce(function (s, d) { return s + (Number(d.presupuesto) || 0); }, 0);
  if (!usarTotal && total > 0 && sumaItems > 0 && Math.abs(total - sumaItems) / total > 0.005) {
    const fmt = function (x) { return Math.round(x).toLocaleString('es-BO'); };
    aviso = 'El presupuesto del proyecto (' + (p.moneda || 'Bs') + ' ' + fmt(total) + ') no coincide con la suma del presupuesto de las actividades (' + fmt(sumaItems) +
      '). El valor ganado y el índice de costo usan la suma de las actividades.';
  }
  return { porItem: porItem, bac: bac, items: items, aviso: aviso };
}

/** Indicadores de costo al corte y series acumuladas (PV, EV, AC). */
function evmCostos_(p) {
  const cal = calendarioProyecto_(p);
  const hoy = hoy_();
  const pres = presupuestoLB_(p);
  const gastos = Db.where('Gastos', { proyectoId: p.id });
  const eventos = fraccionesGanadas_(p).map(function (e) { return { fecha: e.fecha, unidades: (pres.porItem[e.itemId] || 0) * e.fraccion }; })
    .filter(function (e) { return e.unidades; });
  const fechas = [p.fechaInicio, p.fechaFinPlan, hoy].concat(gastos.map(function (g) { return g.fecha; }))
    .concat(pres.items.map(function (i) { return i.fin; })).filter(function (x) { return x; }).sort();
  const desde = fechas[0], hasta = fechas[fechas.length - 1];
  const pv = Calc.curvaPlanificada(pres.items, cal, desde, hasta);
  const ev = Calc.curvaReal(eventos, pres.bac, desde, hasta);
  const ac = Calc.curvaReal(gastos.map(function (g) { return { fecha: g.fecha, unidades: g.monto }; }), pres.bac, desde, hasta);
  const corte = hoy > hasta ? hasta : hoy;
  const PV = Calc.valorEn(pv, corte).acum, EV = Calc.valorEn(ev, corte).acum, AC = Calc.valorEn(ac, corte).acum;
  const cpi = AC > 0 ? EV / AC : null, spi = PV > 0 ? EV / PV : null;
  const eac = cpi ? pres.bac / cpi : (pres.bac ? Math.max(pres.bac, AC) : AC);
  // Un índice de costo muy alto casi siempre significa gastos sin registrar (mano de obra, por ejemplo), no ahorro real
  let avisoCosto = '';
  if (pres.bac && EV > 0 && (AC <= 0 || (cpi && cpi >= 1.5))) {
    avisoCosto = AC <= 0 ? 'Aún no hay gastos registrados: el índice de costo y la estimación al terminar no son confiables.'
      : 'El índice de costo (' + Calc.round(cpi, 2) + ') es muy alto: revisa que estén registrados todos los gastos (incluida la mano de obra) antes de confiar en la estimación al terminar.';
  }
  return {
    moneda: p.moneda || 'Bs', bac: Calc.round(pres.bac), pv: Calc.round(PV), ev: Calc.round(EV), ac: Calc.round(AC),
    cv: Calc.round(EV - AC), sv: Calc.round(EV - PV),
    cpi: cpi == null ? null : Calc.round(cpi, 3), spi: spi == null ? null : Calc.round(spi, 3),
    eac: Calc.round(eac), etc: Calc.round(Math.max(0, eac - AC)), vac: Calc.round(pres.bac - eac),
    sinPresupuesto: !pres.bac, sinLineaBase: !p.lineaBaseVigente, aviso: [pres.aviso, avisoCosto].filter(function (x) { return x; }).join(' '),
    serie: pv.map(function (x, i) {
      return { fecha: x.fecha, pv: Calc.round(x.acum), ev: x.fecha <= hoy ? Calc.round(ev[i].acum) : null, ac: x.fecha <= hoy ? Calc.round(ac[i].acum) : null };
    }).filter(function (x, i, arr) { return Calc.esHabil(x.fecha, cal) || i === 0 || i === arr.length - 1 || x.fecha === hoy; })
  };
}

function apiGetCostos_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireView(p.id);
  const acts = {};
  Db.where('Actividades', { proyectoId: p.id }).forEach(function (a) { acts[a.id] = a; });
  return {
    activo: !!p.modCostos,
    evm: p.modCostos ? evmCostos_(p) : null,
    gastos: Db.where('Gastos', { proyectoId: p.id }).sort(function (a, b) { return a.fecha > b.fecha ? -1 : 1; })
      .map(function (g) { const a = acts[g.actividadId]; return Object.assign({}, g, { actividad: a ? a.codigoEdt + ' ' + a.nombre : '', usuario: nombreUsuario_(g.email) }); }),
    puedeEditar: Auth.can(p.id, 'PLAN_EDITAR'),
    presupuestoTotal: p.presupuestoTotal, moneda: p.moneda || 'Bs'
  };
}

function apiSaveGasto_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.require(p.id, 'PLAN_EDITAR');
  if (!p.modCostos) throw new Error('El módulo de costos no está activado en este proyecto.');
  const fecha = Validar.fecha(q.fecha || hoy_(), 'Fecha', true);
  if (fecha > hoy_()) throw new Error('No se registran gastos con fecha futura.');
  if (fecha < p.fechaInicio) throw new Error('La fecha es anterior al inicio del proyecto.');
  const datos = {
    proyectoId: p.id, actividadId: itemDelProyecto_(p.id, q.actividadId), fecha: fecha,
    monto: Validar.numero(q.monto, 'Monto', 0.01, 1e10, 2, true), descripcion: txt_(requerido_(q.descripcion, 'Descripción'), 300),
    comprobante: txt_(q.comprobante, 60), email: Auth.email()
  };
  return Db.tx(function (tx) { return tx.insert('Gastos', datos); });
}

function apiDeleteGasto_(q) {
  const g = Db.get('Gastos', requerido_(q.id, 'gasto'));
  if (!g) throw new Error('Gasto no encontrado.');
  Auth.require(g.proyectoId, 'PLAN_EDITAR');
  return Db.tx(function (tx) { return tx.remove('Gastos', g.id); });
}

// ============================================================ LECCIONES APRENDIDAS
function apiListLecciones_(q) {
  Auth.requireUser();
  const texto = txt_(q.q, 100).toLowerCase();
  const visibles = {};
  proyectosVisibles_().forEach(function (p) { visibles[p.id] = p; });
  return Db.all('Lecciones').filter(function (l) {
    if (q.proyectoId && l.proyectoId !== q.proyectoId) return false;
    if (!visibles[l.proyectoId]) return false;
    return !texto || (l.descripcion + ' ' + l.recomendacion + ' ' + l.categoria).toLowerCase().indexOf(texto) >= 0;
  }).sort(function (a, b) { return a.creado > b.creado ? -1 : 1; }).slice(0, 300)
    .map(function (l) { return Object.assign({}, l, { proyecto: visibles[l.proyectoId].nombre, usuario: nombreUsuario_(l.email) }); });
}

function apiSaveLeccion_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireView(p.id);
  if (!Auth.isAdmin() && !Auth.projectRole(p.id)) throw new Error('Solo los miembros del proyecto registran lecciones.');
  const tipo = ['Funcionó bien', 'A mejorar'].indexOf(q.tipo) >= 0 ? q.tipo : 'A mejorar';
  return Db.tx(function (tx) {
    return tx.insert('Lecciones', {
      proyectoId: p.id, tipo: tipo, descripcion: txt_(requerido_(q.descripcion, 'Lección'), 1000),
      recomendacion: txt_(q.recomendacion, 1000), categoria: txt_(q.categoria, 60), email: Auth.email()
    });
  });
}

// ============================================================ CIERRE
function metricasCierre_(p) {
  const out = { avanceFinal: null, spiFinal: null, cpiFinal: null, diasAtraso: null, costoFinal: null,
    cambiosAprobados: Db.where('LineaBaseVersiones', { proyectoId: p.id }).filter(function (v) { return v.estado === 'APROBADA' && v.version > 1; }).length };
  {
    const c = p.tipo === 'SCRUM' ? curvaScrum_(p) : curvaTradicional_(p);
    if (!c.sinLineaBase) {
      out.avanceFinal = Calc.round(c.indicadores.realPct, 4); out.spiFinal = c.indicadores.indice;
      out.diasAtraso = c.diasAtrasoProyectado;
    }
  }
  if (p.modCostos) { const e = evmCostos_(p); out.cpiFinal = e.cpi; out.costoFinal = e.ac; }
  return out;
}

function apiGetCierre_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.requireView(p.id);
  const pendientes = {
    actividades: p.tipo === 'SCRUM' ? Db.where('Historias', { proyectoId: p.id }).filter(function (h) { return h.sprintId && h.estado !== ESTADO_HECHO; }).length
      : Db.where('Actividades', { proyectoId: p.id }).filter(function (a) { return a.estado !== 'Finalizada' && a.estado !== 'Suspendida'; }).length,
    sprintActivo: p.tipo === 'SCRUM' && !!sprintActivo_(p.id),
    incidencias: Db.where('Incidencias', { proyectoId: p.id }).filter(function (i) { return i.estado !== 'Resuelta'; }).length,
    riesgos: Db.where('Riesgos', { proyectoId: p.id }).filter(function (r) { return r.estado === 'Abierto' || r.estado === 'En seguimiento'; }).length,
    cambios: Db.where('LineaBaseVersiones', { proyectoId: p.id }).filter(function (v) { return v.estado === 'PROPUESTA'; }).length
  };
  const cierre = Db.where('Cierres', { proyectoId: p.id }).sort(function (a, b) { return a.creado > b.creado ? -1 : 1; })[0] || null;
  return {
    estado: p.estado, cierre: cierre, pendientes: pendientes, metricas: metricasCierre_(p),
    lecciones: apiListLecciones_({ proyectoId: p.id }),
    puedeCerrar: Auth.can(p.id, 'PROY_CONFIG'), puedeReabrir: Auth.isAdmin(), puedeLimpiarAdjuntos: Auth.isAdmin() && p.estado === 'Cerrado', adjuntos: resumenAdjuntos_(p.id), esMiembro: Auth.isAdmin() || !!Auth.projectRole(p.id)
  };
}

function apiCerrarProyecto_(q) {
  const p = proyectoDe_(q.proyectoId);
  Auth.require(p.id, 'PROY_CONFIG');
  const resultado = RESULTADOS_CIERRE.indexOf(q.resultado) >= 0 ? q.resultado : '';
  if (!resultado) throw new Error('Indica el resultado del proyecto.');
  const resumen = txt_(q.resumen, 2000);
  if (resumen.length < 15) throw new Error('Escribe un resumen del cierre (al menos 15 caracteres).');
  const c = apiGetCierre_({ proyectoId: p.id });
  if (c.pendientes.cambios) throw new Error('Hay un cambio de línea base pendiente de aprobación. Resuélvelo antes de cerrar.');
  if (c.pendientes.sprintActivo) throw new Error('Hay un sprint en curso. Ciérralo antes de cerrar el proyecto.');
  if (resultado === 'Completado' && c.pendientes.actividades) {
    throw new Error(p.tipo === 'SCRUM' ? 'Quedan ' + c.pendientes.actividades + ' historia(s) comprometidas sin ejecutar. Termínalas, quítalas de los sprints o cierra como "Completado parcialmente".'
      : 'Quedan ' + c.pendientes.actividades + ' actividad(es) sin terminar. Termínalas, suspéndelas o cierra como "Completado parcialmente".');
  }
  const m = c.metricas;
  return Db.tx(function (tx) {
    const cierre = tx.insert('Cierres', {
      proyectoId: p.id, fecha: hoy_(), resultado: resultado, entregablesAceptados: !!q.entregablesAceptados,
      aceptadoPor: txt_(q.aceptadoPor, 150), resumen: resumen, avanceFinal: m.avanceFinal, spiFinal: m.spiFinal,
      cpiFinal: m.cpiFinal, diasAtraso: m.diasAtraso, cambiosAprobados: m.cambiosAprobados, costoFinal: m.costoFinal, email: Auth.email()
    });
    tx.update('Proyectos', p.id, { estado: 'Cerrado' });
    return cierre;
  });
}

function apiReabrirProyecto_(q) {
  Auth.requireAdmin();
  const p = proyectoDe_(q.proyectoId);
  if (p.estado !== 'Cerrado') throw new Error('El proyecto no está cerrado.');
  if (txt_(q.motivo).length < 10) throw new Error('Indica el motivo de la reapertura.');
  return Db.tx(function (tx) {
    tx.insert('Lecciones', { proyectoId: p.id, tipo: 'A mejorar', descripcion: 'Proyecto reabierto: ' + txt_(q.motivo, 500), categoria: 'Reapertura', email: Auth.email() });
    return tx.update('Proyectos', p.id, { estado: 'Activo' });
  });
}

/**
 * Elimina un proyecto con todo lo suyo (historias, sprints, actividades, línea base, daily,
 * riesgos, costos, etc.). Solo el administrador. Para evitar errores se exige escribir el nombre
 * exacto del proyecto (el conector pide además confirmar: true a la persona).
 */
function apiEliminarProyecto_(q) {
  Auth.requireAdmin();
  const p = Db.get('Proyectos', q.proyectoId);
  if (!p) throw new Error('El proyecto no existe.');
  if (String(q.nombreConfirmado || '').trim() !== String(p.nombre).trim()) {
    throw new Error('Para eliminar el proyecto escribe su nombre exacto: "' + p.nombre + '".');
  }
  const resumen = {};
  Db.tx(function (tx) {
    Object.keys(SCHEMA).forEach(function (tabla) {
      const d = SCHEMA[tabla];
      if (tabla === 'Proyectos' || !d.cols.some(function (c) { return c[0] === 'proyectoId'; })) return;
      Db.where(tabla, { proyectoId: p.id }).forEach(function (r) { tx.remove(tabla, r[d.key]); resumen[tabla] = (resumen[tabla] || 0) + 1; });
    });
    tx.remove('Proyectos', p.id);
  });
  Db._reset();
  try { _ultimosSnapshots = null; } catch (e) { /* sin caché */ }
  return { id: p.id, nombre: p.nombre, eliminado: resumen };
}
