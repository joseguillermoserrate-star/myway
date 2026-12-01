/**
 * =====================================================================
 *  Conector de Claude: acciones de gestión completa
 * =====================================================================
 *  Amplía ACCIONES_CONECTOR (Integraciones.gs) con todo lo que la app hace
 *  desde la web, salvo las llaves del conector y la descarga a Excel.
 *
 *  - Cada acción usa las funciones api*_ de la app, así que aplican los
 *    mismos permisos y reglas de negocio que en la web.
 *  - La gestión de sprints (generar, editar, capacidad, iniciar, cerrar) es
 *    solo para el administrador o el líder del proyecto.
 *  - Toda eliminación (y quitar personas o cerrar un proyecto) exige
 *    confirmar: true. Sin eso, la acción no hace nada y responde con la
 *    pregunta de confirmación que Claude debe hacerle a la persona.
 * =====================================================================
 */

// ============================================================ utilidades
/** Busca un registro por id, texto exacto o parte del texto. */
function buscar_(lista, ref, texto, que) {
  const r = normal_(ref);
  if (!r) throw new Error('Indica ' + que + '.');
  const exacto = lista.filter(function (x) { return normal_(x.id) === r || normal_(texto(x)) === r; })[0];
  if (exacto) return exacto;
  const varios = lista.filter(function (x) { return normal_(texto(x)).indexOf(r) >= 0; });
  if (varios.length === 1) return varios[0];
  if (!varios.length) {
    throw new Error('No encontré ' + que + ' "' + ref + '".' + (lista.length ? ' Opciones: ' + lista.slice(0, 15).map(texto).join('; ') + (lista.length > 15 ? '…' : '') + '.' : ' No hay ninguno registrado.'));
  }
  throw new Error('Varias coincidencias para "' + ref + '": ' + varios.slice(0, 8).map(texto).join('; ') + '. Indica cuál.');
}

/** Si no viene confirmar: true, devuelve la pregunta en vez de ejecutar. */
function pedirConfirmacion_(q, que, nota) {
  if (q.confirmar === true || q.confirmar === 'true') return null;
  return {
    requiereConfirmacion: true,
    mensaje: '¿Seguro que quieres ' + que + '? ' + (nota || 'Esta acción no se puede deshacer.') +
      ' NO se hizo ningún cambio. Pregúntale a la persona si está segura y, solo si responde que sí, vuelve a llamar con confirmar: true.'
  };
}

function proyectoTradConector_(ref) {
  const p = resolverProyecto_(ref);
  if (p.tipo !== 'TRADICIONAL') throw new Error(p.nombre + ' es un proyecto Scrum: no tiene fases ni actividades.');
  return p;
}

/** Usuario registrado por correo o nombre. */
function resolverUsuario_(ref) {
  const lista = Db.all('Usuarios').map(function (u) { return { id: String(u.email).toLowerCase(), nombre: u.nombre, activo: u.activo }; });
  const r = normal_(ref);
  const porCorreo = lista.filter(function (u) { return u.id === r; })[0];
  if (porCorreo) return porCorreo.id;
  return buscar_(lista.filter(function (u) { return u.activo; }), ref, function (u) { return u.nombre + ' (' + u.id + ')'; }, 'el usuario').id;
}

function resolverEpica_(p, ref) {
  const r = normal_(ref);
  if (!r || r === 'ninguna' || r === 'sin epica') return '';
  return buscar_(Db.where('Epicas', { proyectoId: p.id }), ref, function (e) { return e.nombre; }, 'la épica').id;
}

function resolverFase_(p, ref) {
  return buscar_(fasesProyecto_(p.id), ref, function (f) { return f.codigoEdt + ' ' + f.nombre; }, 'la fase');
}

function resolverArea_(ref) {
  const r = normal_(ref);
  if (!r || r === 'ninguna' || r === 'sin area') return '';
  return buscar_(Db.all('Areas'), ref, function (a) { return a.nombre; }, 'el área').id;
}

function resolverRolProyecto_(tipo, ref) {
  return buscar_(rolesPorTipo_(tipo).map(function (r) { return { id: r.id, nombre: r.nombre }; }), ref, function (r) { return r.nombre; }, 'el rol').nombre;
}

/** Historia (Scrum) o actividad (tradicional) del proyecto. */
function resolverItem_(p, ref) {
  if (!ref) return '';
  return p.tipo === 'SCRUM' ? resolverHistoria_(p, ref).id : resolverActividad_(p, ref).id;
}

function fechaOVacio_(v) { return v == null ? undefined : String(v); }

/** Combina el registro actual con los campos que llegaron (los ausentes se conservan). */
function combinar_(actual, cambios) {
  const out = Object.assign({}, actual);
  Object.keys(cambios).forEach(function (k) { if (cambios[k] !== undefined) out[k] = cambios[k]; });
  return out;
}

const NIVEL_1_3 = { baja: 1, bajo: 1, media: 2, medio: 2, alta: 3, alto: 3, '1': 1, '2': 2, '3': 3 };
function nivel13_(v) {
  if (v == null || v === '') return undefined;
  const n = NIVEL_1_3[normal_(v)];
  if (!n) throw new Error('Usa Baja, Media o Alta (o 1, 2, 3).');
  return n;
}

function siNo_(v) { return v == null ? undefined : (v === true || v === 'true' || /^(s[ií]|x|1)$/i.test(String(v))); }

// ============================================================ acciones
Object.assign(ACCIONES_CONECTOR, {

  // ---------------------------------------------------------- backlog
  eliminarHistoria: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const h = resolverHistoria_(p, q.historia);
    const c = pedirConfirmacion_(q, 'eliminar la historia "' + h.titulo + '" (' + (h.codigo || h.id) + ') de ' + p.nombre);
    if (c) return c;
    apiDeleteHistoria_({ id: h.id });
    return { mensaje: 'Historia "' + h.titulo + '" eliminada.' };
  },

  moverEnBacklog: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const h = resolverHistoria_(p, q.historia);
    const ids = historiasProyecto_(p.id).map(function (x) { return x.id; }).filter(function (id) { return id !== h.id; });
    const pos = Math.max(1, Math.min(ids.length + 1, Math.round(Number(q.posicion) || 1)));
    ids.splice(pos - 1, 0, h.id);
    apiOrdenarBacklog_({ proyectoId: p.id, ids: ids });
    return { mensaje: '"' + h.titulo + '" quedó en la posición ' + pos + ' del backlog.' };
  },

  gestionarEpica: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    if (q.accion === 'crear') {
      const e = apiSaveEpica_({ proyectoId: p.id, nombre: q.nombre, descripcion: q.descripcion || '' });
      return { mensaje: 'Épica "' + e.nombre + '" creada en ' + p.nombre + '.' };
    }
    const e = buscar_(Db.where('Epicas', { proyectoId: p.id }), q.epica, function (x) { return x.nombre; }, 'la épica');
    if (q.accion === 'eliminar') {
      const c = pedirConfirmacion_(q, 'eliminar la épica "' + e.nombre + '"');
      if (c) return c;
      apiDeleteEpica_({ id: e.id });
      return { mensaje: 'Épica "' + e.nombre + '" eliminada.' };
    }
    const r = apiSaveEpica_({ id: e.id, proyectoId: p.id, nombre: q.nombre || e.nombre, descripcion: q.descripcion != null ? q.descripcion : e.descripcion });
    return { mensaje: 'Épica "' + r.nombre + '" actualizada.' };
  },

  gestionarTarea: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const h = resolverHistoria_(p, q.historia);
    const resp = q.responsable != null ? resolverMiembro_(p, q.responsable) : undefined;
    const resp2 = q.responsable2 != null ? (q.responsable2 === '' ? '' : resolverMiembro_(p, q.responsable2)) : undefined;
    const prog = q.fecha_programada != null ? q.fecha_programada : undefined;
    if (q.accion === 'crear') {
      apiSaveTarea_({ historiaId: h.id, descripcion: q.descripcion, responsableEmail: resp, responsable2Email: resp2, fechaPlan: prog });
      return { mensaje: 'Tarea agregada a "' + h.titulo + '".' };
    }
    const tareas = Db.where('Tareas', { historiaId: h.id }).sort(function (a, b) { return a.creado < b.creado ? -1 : 1; });
    const ref = String(q.tarea || '').trim();
    const t = /^\d+$/.test(ref) && tareas[Number(ref) - 1] ? tareas[Number(ref) - 1] : buscar_(tareas, ref, function (x) { return x.descripcion; }, 'la tarea');
    if (q.accion === 'eliminar') {
      const c = pedirConfirmacion_(q, 'eliminar la tarea "' + t.descripcion + '" de "' + h.titulo + '"');
      if (c) return c;
      apiDeleteTarea_({ id: t.id });
      return { mensaje: 'Tarea "' + t.descripcion + '" eliminada.' };
    }
    const datos = { id: t.id, historiaId: h.id, descripcion: q.descripcion || '', responsableEmail: resp, responsable2Email: resp2, fechaPlan: prog };
    if (q.accion === 'completar') datos.hecha = true;
    if (q.accion === 'reabrir') datos.hecha = false;
    apiSaveTarea_(datos);
    return { mensaje: 'Tarea "' + (q.descripcion || t.descripcion) + '" ' + (q.accion === 'completar' ? 'marcada como hecha.' : q.accion === 'reabrir' ? 'reabierta.' : 'actualizada.') };
  },

  importarTrello: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const historias = (q.tarjetas || []).map(function (t) {
      return { titulo: t.titulo, como: t.como, quiero: t.quiero, para: t.para, criterios: t.criterios, puntos: t.puntos, prioridad: t.prioridad,
        estado: t.etapa, sprintNumero: t.sprint, responsableEmail: t.responsable ? resolverMiembro_(p, t.responsable) : '', epica: t.epica,
        codigo: t.codigo, fechaFinPlan: t.vencimiento, trelloId: t.trello_id, tareas: (t.tareas || []).map(function (d) { return { descripcion: d }; }) };
    });
    const sprints = (q.sprints || []).map(function (s) { return { numero: s.numero, fechaInicio: s.inicio, fechaFin: s.fin }; });
    const r = apiImportarTrello_({ proyectoId: p.id, historias: historias, sprints: sprints });
    return { mensaje: 'Importadas ' + r.importadas + ' historia(s)' + (r.sprints ? ', ' + r.sprints + ' sprint(s)' : '') + (r.epicas ? ', ' + r.epicas + ' épica(s)' : '') + ' en ' + p.nombre + '.',
      advertencias: r.advertencias };
  },

  // ---------------------------------------------------------- sprints
  verSprints: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const l = apiListSprints_({ proyectoId: p.id });
    return { duracionDias: l.duracion, sprints: l.sprints.map(function (s) {
      return nombreSprint_(s) + ' · ' + s.estado + ' · ' + fechaTxt_(inicioSprint_(s)) + ' a ' + fechaTxt_(s.fechaFin) + (inicioSprint_(s) !== s.fechaInicio ? ' (iniciado antes del ' + fechaTxt_(s.fechaInicio) + ' planificado)' : '') + ' · ' + s.historias + ' historia(s), ' + s.puntos + ' pts' +
        (s.estado !== 'Planificado' ? ', ' + s.hechos + ' ejecutados' : '') + (s.objetivo ? ' · Objetivo: ' + s.objetivo : '');
    }) };
  },

  generarSprints: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'generar sprints');
    const r = apiGenerarSprints_({ proyectoId: p.id, hasta: q.hasta || '' });
    return { mensaje: 'Se crearon ' + r.length + ' sprint(s) en ' + p.nombre + ': ' + nombreSprint_(r[0]) + ' (' + fechaTxt_(r[0].fechaInicio) + ') a ' +
      nombreSprint_(r[r.length - 1]) + ' (' + fechaTxt_(r[r.length - 1].fechaFin) + ').' };
  },

  editarSprint: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'editar sprints');
    const s = resolverSprint_(p, q.sprint);
    const r = apiSaveSprint_({ id: s.id, nombre: q.nombre || s.nombre, objetivo: q.objetivo != null ? q.objetivo : s.objetivo,
      fechaInicio: q.inicio || s.fechaInicio, fechaFin: q.fin || s.fechaFin });
    return { mensaje: nombreSprint_(r) + ' actualizado: del ' + fechaTxt_(r.fechaInicio) + ' al ' + fechaTxt_(r.fechaFin) + (r.objetivo ? '. Objetivo: ' + r.objetivo : '') + '.' };
  },

  capacidadSprint: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'cargar la capacidad del sprint');
    const s = resolverSprint_(p, q.sprint);
    const filas = (q.capacidad || []).map(function (c) { return { email: resolverMiembro_(p, c.persona), diasDisponibles: c.dias }; });
    if (!filas.length) throw new Error('Indica los días disponibles de cada persona.');
    apiSaveCapacidad_({ sprintId: s.id, filas: filas });
    return { mensaje: 'Capacidad de ' + nombreSprint_(s) + ' guardada: ' + filas.map(function (f) { return nombreUsuario_(f.email) + ' ' + f.diasDisponibles + ' día(s)'; }).join(', ') + '.' };
  },

  iniciarSprint: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'iniciar sprints');
    const s = resolverSprint_(p, q.sprint || 'siguiente');
    const r = apiIniciarSprint_({ id: s.id, objetivo: q.objetivo || '', fecha: q.fecha || '' });
    return { mensaje: nombreSprint_(s) + ' iniciado' + (r.fechaInicioReal !== hoy_() ? ' el ' + fechaTxt_(r.fechaInicioReal) : '') + ' con ' + r.puntosComprometidos + ' puntos comprometidos, hasta el ' + fechaTxt_(s.fechaFin) + '. Objetivo: ' + r.objetivo + '.' };
  },

  cerrarSprint: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'cerrar sprints');
    const s = resolverSprint_(p, q.sprint || 'actual');
    if (s.estado !== 'Activo') throw new Error(nombreSprint_(s) + ' no está en curso (' + s.estado + ').');
    const pend = historiasProyecto_(p.id).filter(function (h) { return h.sprintId === s.id && !terminada_(h); });
    const motivos = {}, comentarios = {};
    (q.motivos || []).forEach(function (m) {
      const h = resolverHistoria_(p, m.historia);
      motivos[h.id] = resolverMotivo_(m.motivo);
      if (m.comentario) comentarios[h.id] = m.comentario;
    });
    if (q.motivo) {
      const general = resolverMotivo_(q.motivo);
      pend.forEach(function (h) { if (!motivos[h.id]) motivos[h.id] = general; });
    }
    const faltan = pend.filter(function (h) { return !motivos[h.id]; });
    if (faltan.length) {
      return { requiereMotivo: true,
        mensaje: 'Quedan ' + faltan.length + ' historia(s) sin terminar en ' + nombreSprint_(s) + '; al cerrar pasan al siguiente sprint. Pregúntale a la persona el motivo del desfase (uno para todas o uno por historia) y vuelve a pedirlo. No se cerró el sprint.',
        historiasPendientes: faltan.map(function (h) { return (h.codigo || h.id) + ' ' + h.titulo + ' (' + h.estado + ')'; }), motivosPosibles: listaMotivos_() };
    }
    const r = apiCerrarSprint_({ id: s.id, motivos: motivos, comentarios: comentarios, fecha: q.fecha || '' });
    return { mensaje: nombreSprint_(s) + ' cerrado' + (q.fecha && q.fecha !== hoy_() ? ' el ' + fechaTxt_(q.fecha) : '') + ' con ' + r.completados + ' de ' + (Number(s.puntosComprometidos) || 0) + ' puntos comprometidos.' +
      (r.arrastradas ? ' ' + r.arrastradas + ' historia(s) pasan a ' + r.siguiente + '.' : '') };
  },

  // ---------------------------------------------------------- daily
  marcarReunionDaily: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    apiMarcarReunionDaily_({ proyectoId: p.id, fecha: q.fecha || '', realizado: q.realizada !== false, nota: q.nota || '' });
    return { mensaje: 'Reunión del daily del ' + fechaTxt_(q.fecha || hoy_()) + ' marcada como ' + (q.realizada === false ? 'no realizada' : 'realizada') + '.' };
  },

  gestionarImpedimento: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const abiertos = Db.where('Daily', { proyectoId: p.id }).filter(function (d) { return d.tieneImpedimento && !d.resuelto; });
    const d = buscar_(abiertos, q.impedimento, function (x) { return nombreUsuario_(x.email) + ' (' + fechaTxt_(x.fecha) + '): ' + x.impedimento; }, 'el impedimento abierto');
    if (q.accion === 'incidencia') {
      const inc = apiImpedimentoAIncidencia_({ id: d.id, responsableEmail: q.responsable ? resolverMiembro_(p, q.responsable) : '' });
      return { mensaje: 'Impedimento convertido en la incidencia ' + inc.id + ' (prioridad Alta) y marcado como resuelto en el daily.' };
    }
    apiResolverImpedimento_({ id: d.id });
    return { mensaje: 'Impedimento de ' + nombreUsuario_(d.email) + ' marcado como resuelto.' };
  },

  // ---------------------------------------------------------- eventos
  registrarEvento: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const tipos = { planning: 'PLANNING', review: 'REVIEW', retrospectiva: 'RETRO', retro: 'RETRO', refinamiento: 'REFINAMIENTO' };
    const tipo = tipos[normal_(q.tipo)];
    if (!tipo) throw new Error('Tipo de evento: Planning, Review, Retrospectiva o Refinamiento.');
    let sprints = (q.sprints || []).map(function (x) { return resolverSprint_(p, String(x)).id; });
    if (!sprints.length && tipo !== 'REFINAMIENTO') {
      const ss = sprintsProyecto_(p.id).filter(function (s) { return s.estado !== 'Planificado'; });
      const def = sprintActivo_(p.id) || ss[ss.length - 1] || (tipo === 'PLANNING' ? sprintsProyecto_(p.id).filter(function (s) { return s.estado === 'Planificado'; })[0] : null);
      if (!def) throw new Error('Indica a qué sprint corresponde el evento.');
      sprints = [def.id];
    }
    const acuerdos = (q.acuerdos || []).map(function (a) {
      return { descripcion: a.descripcion, responsableEmail: resolverMiembro_(p, a.responsable), fechaLimite: a.fecha_limite || '' };
    });
    const e = apiSaveEvento_({ proyectoId: p.id, tipo: tipo, fecha: q.fecha || hoy_(), sprintIds: sprints.join(','), duracionMin: q.duracion_min,
      asistentes: (q.asistentes || []).map(function (a) { return resolverMiembro_(p, a); }).filter(function (x) { return x; }).join(','),
      bien: q.bien || '', mejorar: q.mejorar || '', acta: q.acta || '', acuerdos: acuerdos });
    return { mensaje: TIPOS_EVENTO[tipo] + ' del ' + fechaTxt_(e.fecha) + ' registrada en ' + p.nombre + (acuerdos.length ? ' con ' + acuerdos.length + ' acuerdo(s)' : '') + '.' };
  },

  actualizarAcuerdo: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const lista = Db.where('Acuerdos', { proyectoId: p.id });
    const a = buscar_(lista, q.acuerdo,
      function (x) { return x.descripcion + ' (' + nombreUsuario_(x.responsableEmail) + ', ' + x.estado + ')'; }, 'el acuerdo');
    apiSaveAcuerdo_({ id: a.id, estado: q.estado });
    return { mensaje: 'Acuerdo "' + a.descripcion + '" marcado como ' + q.estado + '.' };
  },

  // ---------------------------------------------------------- tradicional
  gestionarFase: function (q) {
    const p = proyectoTradConector_(q.proyecto);
    if (q.accion === 'crear') {
      const f = apiSaveFase_({ proyectoId: p.id, nombre: q.nombre });
      return { mensaje: 'Fase ' + f.codigoEdt + ' "' + f.nombre + '" creada en ' + p.nombre + '.' };
    }
    const f = resolverFase_(p, q.fase);
    if (q.accion === 'eliminar') {
      const c = pedirConfirmacion_(q, 'eliminar la fase ' + f.codigoEdt + ' "' + f.nombre + '"');
      if (c) return c;
      apiDeleteFase_({ id: f.id });
      return { mensaje: 'Fase "' + f.nombre + '" eliminada.' };
    }
    apiSaveFase_({ id: f.id, proyectoId: p.id, nombre: q.nombre });
    return { mensaje: 'Fase ' + f.codigoEdt + ' renombrada a "' + q.nombre + '".' };
  },

  gestionarActividad: function (q) {
    const p = proyectoTradConector_(q.proyecto);
    const cambios = {
      nombre: q.nombre, fechaInicioPlan: fechaOVacio_(q.inicio), fechaFinPlan: fechaOVacio_(q.fin),
      pesoManual: q.peso === undefined ? undefined : q.peso, esHito: siNo_(q.hito), predecesoras: q.predecesoras,
      presupuesto: q.presupuesto, responsableEmail: q.responsable != null ? (normal_(q.responsable) === 'nadie' ? '' : resolverUsuario_(q.responsable)) : undefined
    };
    if (q.co_responsables != null) cambios.coResponsables = (q.co_responsables || []).map(function (x) { return resolverMiembro_(p, x); }).filter(function (x) { return x; });
    if (q.fase) cambios.faseId = resolverFase_(p, q.fase).id;
    if (q.accion === 'crear') {
      if (!cambios.faseId) throw new Error('Indica la fase de la actividad.');
      const a = apiSaveActividad_(combinar_({ proyectoId: p.id, responsableEmail: '', pesoManual: '', esHito: false, predecesoras: '', presupuesto: '' }, cambios));
      return { mensaje: 'Actividad ' + a.codigoEdt + ' "' + a.nombre + '" creada (' + fechaTxt_(a.fechaInicioPlan) + ' a ' + fechaTxt_(a.fechaFinPlan) + ').' };
    }
    const a = resolverActividad_(p, q.actividad);
    if (q.accion === 'eliminar') {
      const c = pedirConfirmacion_(q, 'eliminar la actividad ' + a.codigoEdt + ' "' + a.nombre + '"', 'Si ya tiene avance o está en la línea base, quedará Suspendida en vez de borrarse.');
      if (c) return c;
      const r = apiDeleteActividad_({ id: a.id });
      return { mensaje: r.suspendida ? r.mensaje : 'Actividad "' + a.nombre + '" eliminada.' };
    }
    const base = { id: a.id, proyectoId: p.id, faseId: a.faseId, nombre: a.nombre, responsableEmail: a.responsableEmail, fechaInicioPlan: a.fechaInicioPlan,
      fechaFinPlan: a.fechaFinPlan, pesoManual: a.pesoManual, esHito: a.esHito, predecesoras: a.predecesoras, presupuesto: a.presupuesto, coResponsables: a.coResponsables };
    const datos = combinar_(base, cambios);
    if (q.accion === 'suspender') datos.suspendida = true;
    if (q.accion === 'reactivar') datos.suspendida = false;
    const r = apiSaveActividad_(datos);
    return { mensaje: 'Actividad ' + r.codigoEdt + ' "' + r.nombre + '" ' + (q.accion === 'suspender' ? 'suspendida.' : q.accion === 'reactivar' ? 'reactivada.' : 'actualizada.') };
  },

  gestionarPendienteActividad: function (q) {
    const p = proyectoTradConector_(q.proyecto);
    const a = resolverActividad_(p, q.actividad);
    const resp = q.responsable != null ? (q.responsable === '' ? '' : resolverMiembro_(p, q.responsable)) : undefined;
    if (q.accion === 'crear') {
      const r = apiSavePendiente_({ actividadId: a.id, descripcion: q.descripcion, responsableEmail: resp });
      return { mensaje: 'Pendiente agregado a ' + a.codigoEdt + ' (' + r.hechos + ' de ' + r.total + ' cumplidos).' };
    }
    const lista = pendientesDe_(a.id);
    const ref = String(q.pendiente || '').trim();
    const x = /^\d+$/.test(ref) && lista[Number(ref) - 1] ? lista[Number(ref) - 1] : buscar_(lista, ref, function (y) { return y.descripcion; }, 'el pendiente');
    if (q.accion === 'eliminar') {
      const c = pedirConfirmacion_(q, 'quitar el pendiente "' + x.descripcion + '" de ' + a.codigoEdt);
      if (c) return c;
      apiDeletePendiente_({ actividadId: a.id, id: x.id });
      return { mensaje: 'Pendiente "' + x.descripcion + '" eliminado.' };
    }
    const datos = { actividadId: a.id, id: x.id, responsableEmail: resp };
    if (q.descripcion) datos.descripcion = q.descripcion;
    if (q.accion === 'completar') datos.hecha = true;
    if (q.accion === 'reabrir') datos.hecha = false;
    const r = apiSavePendiente_(datos);
    return { mensaje: 'Pendiente "' + x.descripcion + '": ' + r.hechos + ' de ' + r.total + ' cumplidos' + (r.todosCumplidos ? ' — ya se puede reportar el 100%.' : '.') };
  },

  agregarRespaldo: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const esAct = p.tipo === 'TRADICIONAL';
    const item = esAct ? resolverActividad_(p, q.elemento) : resolverHistoria_(p, q.elemento);
    apiAgregarEnlace_({ proyectoId: p.id, itemTipo: esAct ? 'ACTIVIDAD' : 'HISTORIA', itemId: item.id, url: q.url, nombre: q.nombre, nota: q.nota });
    return { mensaje: 'Respaldo agregado a "' + (item.nombre || item.titulo) + '".' };
  },

  importarActividades: function (q) {
    const p = proyectoTradConector_(q.proyecto);
    const filas = (q.filas || []).map(function (f) {
      return { fase: f.fase, nombre: f.actividad, responsable: f.responsable ? resolverUsuario_(f.responsable) : '', inicio: f.inicio, fin: f.fin,
        peso: f.peso, hito: f.hito ? 'si' : '', presupuesto: f.presupuesto };
    });
    const r = apiImportarActividades_({ proyectoId: p.id, filas: filas });
    return { mensaje: 'Se crearon ' + r.creadas + ' actividad(es) en ' + p.nombre + '.', advertencias: r.advertencias };
  },

  verHistorialAvance: function (q) {
    const p = proyectoTradConector_(q.proyecto);
    const a = q.actividad ? resolverActividad_(p, q.actividad) : null;
    return apiHistorialAvance_({ proyectoId: p.id, actividadId: a ? a.id : '' }).slice(0, 60).map(function (r) {
      return fechaTxt_(r.fecha) + ' · ' + r.codigoEdt + ' ' + r.actividad + ': ' + r.avancePct + '% (' + r.usuario + ')' + (r.comentario ? ' — ' + r.comentario : '');
    });
  },

  registrarDesfase: function (q) {
    const p = proyectoTradConector_(q.proyecto);
    const a = resolverActividad_(p, q.actividad);
    apiRegistrarDesfase_({ actividadId: a.id, motivoId: resolverMotivo_(q.motivo), diasImpacto: q.dias_impacto || 0, descripcion: q.descripcion || '' });
    return { mensaje: 'Desfase registrado en ' + a.codigoEdt + ' ' + a.nombre + '.' };
  },

  // ---------------------------------------------------------- línea base
  verLineaBase: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const l = apiGetLineaBase_({ proyectoId: p.id });
    return {
      versiones: l.versiones.map(function (v) {
        return 'v' + v.version + ' · ' + v.estado + (v.id === l.vigenteId ? ' (vigente)' : '') + ' · ' + (v.tipoCambio || '') + ' · fin ' + fechaTxt_(v.fechaFinPlan) +
          ' · pidió ' + v.solicitante + (v.aprobador ? ', decidió ' + v.aprobador : '') + (v.justificacion ? ' · ' + v.justificacion : '') +
          (v.estado === 'PROPUESTA' ? ' · aprueba: ' + (v.aprobadores || []).join(' o ') + (v.escalado ? ' (escalado)' : '') : '');
      }),
      umbralEscalamiento: l.escalamiento.dias + ' días hábiles o ' + Math.round(l.escalamiento.pct * 100) + '% de la duración',
      ultimosCambios: l.cambios.slice(0, 10).map(function (c) { return fechaTxt_(c.fecha) + ' ' + c.tipo + ' ' + (c.codigoEdt ? c.codigoEdt + ' ' : '') + c.actividad + (c.justificacion ? ': ' + c.justificacion : ''); }),
      ultimosDesfases: l.desfases.slice(0, 10).map(function (d) { return fechaTxt_(d.fecha) + ' ' + (d.codigoEdt ? d.codigoEdt + ' ' : '') + d.actividad + ': ' + d.motivo + (d.diasImpacto ? ' (' + d.diasImpacto + ' días)' : ''); })
    };
  },

  solicitarLineaBase: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const tipos = { alcance: 'ALCANCE', tiempo: 'TIEMPO', replanificacion: 'REPLANIFICACION' };
    const r = apiCongelarLineaBase_({ proyectoId: p.id, tipoCambio: tipos[normal_(q.tipo_cambio)] || '', justificacion: q.justificacion || '', fechaVigencia: q.vigente_desde || '' });
    const v = r.version;
    const adv = (r.advertencias || []).length ? ' Atención: ' + r.advertencias.join(' ') : '';
    if (r.pendiente) return { mensaje: 'Se solicitó la línea base v' + v.version + ' de ' + p.nombre + '. Queda pendiente de aprobación' + (r.escalado ? ' (escalada al área)' : '') + ' por: ' + r.aprobadores.join(' o ') + '.' + adv };
    return { mensaje: 'Línea base v' + v.version + ' de ' + p.nombre + ' congelada y vigente' + (v.fechaVigencia && v.fechaVigencia !== hoy_() ? ' desde el ' + fechaTxt_(v.fechaVigencia) : '') + ' (fin ' + fechaTxt_(v.fechaFinPlan) + ').' + adv };
  },

  decidirLineaBase: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const v = Db.where('LineaBaseVersiones', { proyectoId: p.id }).filter(function (x) { return x.estado === 'PROPUESTA'; })[0];
    if (!v) throw new Error(p.nombre + ' no tiene un cambio de línea base pendiente.');
    const decision = { aprobar: 'aprobar', rechazar: 'rechazar', diferir: 'diferir' }[normal_(q.decision)];
    if (!decision) throw new Error('Decisión: aprobar, rechazar o diferir.');
    apiDecidirLineaBase_({ versionId: v.id, decision: decision, comentario: q.comentario || '', diferidaHasta: q.revisar_el || '' });
    return { mensaje: 'Línea base v' + v.version + ' de ' + p.nombre + ': ' + (decision === 'aprobar' ? 'aprobada y vigente.' : decision === 'rechazar' ? 'rechazada.' : 'decisión diferida hasta el ' + fechaTxt_(q.revisar_el) + '.') };
  },

  // ---------------------------------------------------------- riesgos e incidencias
  verRiesgos: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const l = apiListRiesgos_({ proyectoId: p.id });
    if (!l.activo) return { mensaje: 'El módulo de riesgos no está activado en ' + p.nombre + '. Se activa editando el proyecto (mod_riesgos).' };
    return l.riesgos.map(function (r) {
      return r.titulo + ' · ' + r.estado + ' · nivel ' + r.nivel + ' (P' + r.probabilidad + '×I' + r.impacto + ') · ' + r.respuesta + (r.responsable ? ' · ' + r.responsable : '') +
        (r.fechaRevision ? ' · revisar ' + fechaTxt_(r.fechaRevision) + (r.revisionVencida ? ' (VENCIDA)' : '') : '') + (r.plan ? ' · plan: ' + r.plan : '');
    });
  },

  gestionarRiesgo: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const cambios = { titulo: q.titulo, descripcion: q.descripcion, probabilidad: nivel13_(q.probabilidad), impacto: nivel13_(q.impacto),
      responsableEmail: q.responsable != null ? resolverMiembro_(p, q.responsable) : undefined, respuesta: q.respuesta, plan: q.plan,
      fechaRevision: fechaOVacio_(q.revisar_el), estado: q.estado };
    if (q.accion === 'crear') {
      const r = apiSaveRiesgo_(combinar_({ proyectoId: p.id }, cambios));
      return { mensaje: 'Riesgo "' + r.titulo + '" registrado (nivel ' + nivelRiesgo_(r).nivel + ').' };
    }
    const r = buscar_(Db.where('Riesgos', { proyectoId: p.id }), q.riesgo, function (x) { return x.titulo; }, 'el riesgo');
    if (q.accion === 'materializar') {
      const inc = apiMaterializarRiesgo_({ id: r.id });
      return { mensaje: 'Riesgo "' + r.titulo + '" marcado como ocurrido; se abrió la incidencia ' + inc.id + '.' };
    }
    const n = apiSaveRiesgo_(combinar_(r, Object.assign(cambios, { id: r.id, proyectoId: p.id, actualizado: r.actualizado || r.creado })));
    return { mensaje: 'Riesgo "' + n.titulo + '" actualizado (' + n.estado + ', nivel ' + nivelRiesgo_(n).nivel + ').' };
  },

  verIncidencias: function (q) {
    const p = resolverProyecto_(q.proyecto);
    return apiListIncidencias_({ proyectoId: p.id }).incidencias.filter(function (i) { return q.todas || i.estado !== 'Resuelta'; }).map(function (i) {
      return i.id + ' ' + i.titulo + ' · ' + i.estado + ' · prioridad ' + i.prioridad + (i.responsable ? ' · ' + i.responsable : '') +
        (i.fechaLimite ? ' · hasta ' + fechaTxt_(i.fechaLimite) + (i.vencida ? ' (VENCIDA)' : '') : '') + (i.motivo ? ' · motivo: ' + i.motivo : '') + (i.resolucion ? ' · resolución: ' + i.resolucion : '');
    });
  },

  gestionarIncidencia: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const cambios = { titulo: q.titulo, descripcion: q.descripcion, motivoId: q.motivo != null ? resolverMotivo_(q.motivo) : undefined,
      itemId: q.item != null ? resolverItem_(p, q.item) : undefined, responsableEmail: q.responsable != null ? resolverMiembro_(p, q.responsable) : undefined,
      prioridad: q.prioridad, fechaLimite: fechaOVacio_(q.fecha_limite), estado: q.estado, resolucion: q.resolucion };
    if (q.accion === 'crear') {
      const i = apiSaveIncidencia_(combinar_({ proyectoId: p.id }, cambios));
      return { mensaje: 'Incidencia ' + i.id + ' "' + i.titulo + '" registrada (prioridad ' + i.prioridad + ').' };
    }
    const i = buscar_(Db.where('Incidencias', { proyectoId: p.id }), q.incidencia, function (x) { return x.titulo; }, 'la incidencia');
    const n = apiSaveIncidencia_(combinar_(i, Object.assign(cambios, { id: i.id, proyectoId: p.id, actualizado: i.actualizado || i.creado })));
    return { mensaje: 'Incidencia "' + n.titulo + '" actualizada (' + n.estado + ').' };
  },

  // ---------------------------------------------------------- costos
  verCostos: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const c = apiGetCostos_({ proyectoId: p.id });
    if (!c.activo) return { mensaje: 'El módulo de costos no está activado en ' + p.nombre + '. Se activa editando el proyecto (mod_costos).' };
    const e = c.evm || {};
    return {
      moneda: c.moneda, presupuesto: e.bac, valorPlanificado: e.pv, valorGanado: e.ev, costoReal: e.ac, cpi: e.cpi, spi: e.spi,
      estimadoAlTerminar: e.eac, variacionAlTerminar: e.vac, aviso: e.aviso || undefined,
      gastos: c.gastos.slice(0, 30).map(function (g) { return fechaTxt_(g.fecha) + ' · ' + g.monto + ' ' + c.moneda + ' · ' + g.descripcion + (g.actividad ? ' · ' + g.actividad : '') + (g.comprobante ? ' · comp. ' + g.comprobante : ''); })
    };
  },

  registrarGasto: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const g = apiSaveGasto_({ proyectoId: p.id, monto: q.monto, descripcion: q.descripcion, fecha: q.fecha || '', comprobante: q.comprobante || '',
      actividadId: q.actividad ? resolverItem_(p, q.actividad) : '' });
    return { mensaje: 'Gasto de ' + g.monto + ' ' + (p.moneda || 'Bs') + ' registrado el ' + fechaTxt_(g.fecha) + ' (' + g.descripcion + ').' };
  },

  eliminarGasto: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const g = buscar_(Db.where('Gastos', { proyectoId: p.id }), q.gasto, function (x) { return fechaTxt_(x.fecha) + ' ' + x.monto + ' ' + x.descripcion; }, 'el gasto');
    const c = pedirConfirmacion_(q, 'eliminar el gasto de ' + g.monto + ' ' + (p.moneda || 'Bs') + ' del ' + fechaTxt_(g.fecha) + ' (' + g.descripcion + ')');
    if (c) return c;
    apiDeleteGasto_({ id: g.id });
    return { mensaje: 'Gasto eliminado.' };
  },

  // ---------------------------------------------------------- lecciones y cierre
  verLecciones: function (q) {
    const p = q.proyecto ? resolverProyecto_(q.proyecto) : null;
    return apiListLecciones_({ proyectoId: p ? p.id : '', q: q.buscar || '' }).slice(0, 60).map(function (l) {
      return l.proyecto + ' · ' + l.tipo + (l.categoria ? ' · ' + l.categoria : '') + ': ' + l.descripcion + (l.recomendacion ? ' → ' + l.recomendacion : '') + ' (' + l.usuario + ')';
    });
  },

  registrarLeccion: function (q) {
    const p = resolverProyecto_(q.proyecto);
    apiSaveLeccion_({ proyectoId: p.id, tipo: q.tipo, descripcion: q.descripcion, recomendacion: q.recomendacion || '', categoria: q.categoria || '' });
    return { mensaje: 'Lección registrada en ' + p.nombre + '.' };
  },

  verCierre: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const c = apiGetCierre_({ proyectoId: p.id });
    const m = c.metricas;
    return { estado: c.estado, pendientes: c.pendientes,
      metricas: { avanceFinal: m.avanceFinal == null ? null : pctTxt_(m.avanceFinal), spi: m.spiFinal, cpi: m.cpiFinal, diasAtraso: m.diasAtraso, cambiosAprobados: m.cambiosAprobados, costoFinal: m.costoFinal },
      cierre: c.cierre ? { fecha: fechaTxt_(c.cierre.fecha), resultado: c.cierre.resultado, resumen: c.cierre.resumen } : null,
      lecciones: c.lecciones.length };
  },

  cerrarProyecto: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const conf = pedirConfirmacion_(q, 'cerrar el proyecto ' + p.nombre + ' como "' + q.resultado + '"', 'El proyecto queda en solo lectura y solo un administrador puede reabrirlo.');
    if (conf) return conf;
    apiCerrarProyecto_({ proyectoId: p.id, resultado: q.resultado, resumen: q.resumen, entregablesAceptados: !!q.entregables_aceptados, aceptadoPor: q.aceptado_por || '' });
    return { mensaje: p.nombre + ' cerrado como "' + q.resultado + '". Quedó en solo lectura.' };
  },

  eliminarProyecto: function (q) {
    const p = resolverProyecto_(q.proyecto, true); // también encuentra los archivados
    const conf = pedirConfirmacion_(q, 'ELIMINAR por completo el proyecto ' + p.nombre + ' (' + p.id + ') con todo su historial', 'Se borran historias, sprints, actividades, línea base, daily, riesgos y costos; no se puede deshacer. Si solo quieres sacarlo de la vista, archívalo.');
    if (conf) return conf;
    const r = apiEliminarProyecto_({ proyectoId: p.id, nombreConfirmado: p.nombre });
    return { mensaje: p.nombre + ' (' + p.id + ') eliminado con todo su historial.', registrosEliminados: r.eliminado };
  },

  reabrirProyecto: function (q) {
    const p = resolverProyecto_(q.proyecto);
    apiReabrirProyecto_({ proyectoId: p.id, motivo: q.motivo });
    return { mensaje: p.nombre + ' reabierto (Activo). El motivo quedó como lección aprendida.' };
  },

  // ---------------------------------------------------------- proyectos y equipo
  verProyecto: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const d = apiGetProyecto_({ id: p.id });
    const x = d.proyecto;
    return { id: x.id, nombre: x.nombre, tipo: x.tipo === 'SCRUM' ? 'Scrum' : 'Tradicional', estado: x.estado, area: d.resumen.area, lider: d.resumen.responsable,
      scrumMaster: d.resumen.facilitador || '', descripcion: x.descripcion, objetivo: x.objetivo, inicio: fechaTxt_(x.fechaInicio), fin: fechaTxt_(x.fechaFinPlan),
      diasHabiles: x.diasHabiles, usaFeriados: x.usaFeriados, duracionSprint: x.duracionSprintDias, umbralAmarillo: pctTxt_(x.umbralAmarillo), umbralRojo: pctTxt_(x.umbralRojo),
      moduloRiesgos: !!x.modRiesgos, moduloCostos: !!x.modCostos, moneda: x.moneda, presupuesto: x.presupuestoTotal, tieneLineaBase: !!x.lineaBaseVigente,
      miembros: d.miembros.map(function (m) { return m.nombre + ' (' + m.email + ') · ' + m.rolProyecto + ' · ' + m.dedicacionPct + '%' + (m.ausente ? ' · ausente' : ''); }) };
  },

  guardarProyecto: function (q) {
    const cambios = {
      nombre: q.nombre, descripcion: q.descripcion, objetivo: q.objetivo,
      responsableEmail: q.lider != null ? resolverUsuario_(q.lider) : undefined,
      facilitadorEmail: q.scrum_master != null ? (normal_(q.scrum_master) === 'nadie' ? '' : resolverUsuario_(q.scrum_master)) : undefined,
      fechaInicio: fechaOVacio_(q.inicio), fechaFinPlan: fechaOVacio_(q.fin), areaId: q.area != null ? resolverArea_(q.area) : undefined,
      estado: q.estado, diasHabiles: q.dias_habiles, usaFeriados: q.usa_feriados, duracionSprintDias: q.duracion_sprint,
      umbralAmarillo: q.umbral_amarillo, umbralRojo: q.umbral_rojo, modRiesgos: q.mod_riesgos, modCostos: q.mod_costos,
      moneda: q.moneda, presupuestoTotal: q.presupuesto, telegramChatId: q.telegram_chat_id
    };
    if (!q.proyecto) {
      const tipo = { scrum: 'SCRUM', tradicional: 'TRADICIONAL' }[normal_(q.tipo)];
      if (!tipo) throw new Error('Indica el tipo de proyecto: Scrum o Tradicional.');
      const pr = apiSaveProyecto_({ proyecto: combinar_({ tipo: tipo }, cambios) });
      return { mensaje: 'Proyecto ' + pr.nombre + ' (' + pr.id + ') creado: ' + fechaTxt_(pr.fechaInicio) + ' a ' + fechaTxt_(pr.fechaFinPlan) + ', líder ' + nombreUsuario_(pr.responsableEmail) + '.' };
    }
    const p = resolverProyecto_(q.proyecto);
    const pr = apiSaveProyecto_({ proyecto: combinar_(Object.assign({}, p, { actualizado: p.actualizado || p.creado }), cambios) });
    return { mensaje: 'Proyecto ' + pr.nombre + ' actualizado.' };
  },

  gestionarMiembro: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const email = resolverUsuario_(q.persona);
    if (q.accion === 'quitar') {
      const m = Db.where('Miembros', { proyectoId: p.id }).filter(function (x) { return x.activo && String(x.email).toLowerCase() === email; })[0];
      if (!m) throw new Error(nombreUsuario_(email) + ' no es miembro activo de ' + p.nombre + '.');
      const c = pedirConfirmacion_(q, 'quitar a ' + nombreUsuario_(email) + ' (' + m.rolProyecto + ') del proyecto ' + p.nombre, 'Su historial se conserva y se puede volver a agregar.');
      if (c) return c;
      apiQuitarMiembro_({ id: m.id });
      return { mensaje: nombreUsuario_(email) + ' ya no es miembro de ' + p.nombre + '.' };
    }
    const actual = Db.where('Miembros', { proyectoId: p.id }).filter(function (x) { return String(x.email).toLowerCase() === email; })[0];
    const rol = q.rol ? resolverRolProyecto_(p.tipo, q.rol) : (actual && actual.activo ? actual.rolProyecto : '');
    if (!rol) throw new Error('Indica el rol en el proyecto. Opciones: ' + rolesPorTipo_(p.tipo).map(function (r) { return r.nombre; }).join(', ') + '.');
    apiSaveMiembro_({ proyectoId: p.id, email: email, rolProyecto: rol, dedicacionPct: q.dedicacion != null ? q.dedicacion : (actual ? actual.dedicacionPct : 100) });
    return { mensaje: nombreUsuario_(email) + ' es ' + rol + ' en ' + p.nombre + '.' };
  },

  // ---------------------------------------------------------- administración
  verUsuarios: function () {
    return apiListUsuarios_().map(function (u) {
      return u.nombre + ' (' + u.email + ') · ' + u.rolGlobal + (u.area ? ' · ' + u.area : '') + (u.activo ? '' : ' · INACTIVO') +
        (u.ausenteDesde ? ' · ausente ' + fechaTxt_(u.ausenteDesde) + (u.ausenteHasta ? ' a ' + fechaTxt_(u.ausenteHasta) : '') : '');
    });
  },

  gestionarUsuario: function (q) {
    Auth.requireAdmin();
    const cambios = { nombre: q.nombre, area: q.area, rolGlobal: q.rol_global, ausenteDesde: fechaOVacio_(q.ausente_desde), ausenteHasta: fechaOVacio_(q.ausente_hasta) };
    if (q.accion === 'crear') {
      if (Db.get('Usuarios', String(q.usuario || '').toLowerCase())) throw new Error('Ya existe un usuario con ese correo.');
      const u = apiSaveUsuario_(combinar_({ email: q.usuario, activo: true }, cambios));
      return { mensaje: 'Usuario ' + u.nombre + ' (' + u.email + ') creado. Para que entre, genérale el enlace de acceso desde la web (Ajustes → Usuarios).' };
    }
    const u = Db.get('Usuarios', resolverUsuario_(q.usuario));
    const datos = combinar_(u, cambios);
    if (q.accion === 'desactivar') datos.activo = false;
    if (q.accion === 'activar') datos.activo = true;
    const n = apiSaveUsuario_(datos);
    return { mensaje: 'Usuario ' + n.nombre + ' ' + (q.accion === 'desactivar' ? 'desactivado.' : q.accion === 'activar' ? 'activado.' : 'actualizado.') };
  },

  verFeriados: function (q) {
    return apiListFeriados_({ anio: q.anio || '' }).map(function (f) {
      return fechaTxt_(f.fecha) + ' · ' + f.descripcion + ' · ' + f.alcance + (f.proyectoId ? ' (' + f.proyectoId + ')' : '') + (f.activo ? '' : ' · inactivo');
    });
  },

  gestionarFeriado: function (q) {
    if (q.accion === 'generar') {
      const r = apiGenerarFeriados_({ anio: q.anio });
      return { mensaje: 'Se agregaron ' + r.agregados + ' feriado(s) nacionales de Bolivia de ' + q.anio + '.' };
    }
    const proyectoId = q.proyecto ? resolverProyecto_(q.proyecto).id : undefined;
    const cambios = { fecha: fechaOVacio_(q.fecha), descripcion: q.descripcion, alcance: q.alcance, proyectoId: proyectoId };
    if (q.accion === 'crear') {
      const f = apiSaveFeriado_(combinar_({ alcance: 'NACIONAL', proyectoId: '', activo: true }, cambios));
      return { mensaje: 'Feriado ' + fechaTxt_(f.fecha) + ' (' + f.descripcion + ') registrado.' };
    }
    const f = buscar_(Db.all('Feriados'), q.feriado, function (x) { return x.fecha + ' ' + x.descripcion; }, 'el feriado');
    const datos = combinar_(f, cambios);
    if (q.accion === 'desactivar') datos.activo = false;
    if (q.accion === 'activar') datos.activo = true;
    apiSaveFeriado_(datos);
    return { mensaje: 'Feriado ' + fechaTxt_(datos.fecha) + ' ' + (q.accion === 'desactivar' ? 'desactivado.' : q.accion === 'activar' ? 'activado.' : 'actualizado.') };
  },

  verMotivos: function () {
    return apiListMotivos_({ todos: true }).map(function (m) { return m.codigo + ' · ' + m.motivo + (m.categoria ? ' · ' + m.categoria : '') + (m.activo ? '' : ' · inactivo'); });
  },

  gestionarMotivo: function (q) {
    const cambios = { codigo: q.codigo, motivo: q.nombre, categoria: q.categoria };
    if (q.accion === 'crear') {
      const m = apiSaveMotivo_(combinar_({ activo: true }, cambios));
      return { mensaje: 'Motivo ' + m.codigo + ' "' + m.motivo + '" creado.' };
    }
    const m = buscar_(Db.all('Motivos'), q.motivo, function (x) { return x.codigo + ' ' + x.motivo; }, 'el motivo');
    const datos = combinar_(m, cambios);
    if (q.accion === 'desactivar') datos.activo = false;
    if (q.accion === 'activar') datos.activo = true;
    apiSaveMotivo_(datos);
    return { mensaje: 'Motivo ' + datos.codigo + ' ' + (q.accion === 'desactivar' ? 'desactivado.' : q.accion === 'activar' ? 'activado.' : 'actualizado.') };
  },

  verAreas: function () {
    return apiListAreas_({ todos: true }).map(function (a) {
      return a.nombre + (a.responsable ? ' · responsable ' + a.responsable : '') + (a.activo ? '' : ' · inactiva') +
        (a.aprobadores.length ? ' · aprobadores: ' + a.aprobadores.map(function (x) { return x.nombre + ' (' + x.tipo + ')'; }).join(', ') : '');
    });
  },

  gestionarArea: function (q) {
    const cambios = { nombre: q.nombre, responsableEmail: q.responsable != null ? resolverUsuario_(q.responsable) : undefined, orden: q.orden };
    if (q.accion === 'crear') {
      const a = apiSaveArea_(combinar_({ activo: true }, cambios));
      return { mensaje: 'Área "' + a.nombre + '" creada.' };
    }
    const a = Db.get('Areas', resolverArea_(q.area));
    if (q.accion === 'agregar_aprobador' || q.accion === 'quitar_aprobador') {
      const email = resolverUsuario_(q.persona);
      if (q.accion === 'quitar_aprobador') {
        const c = pedirConfirmacion_(q, 'quitar a ' + nombreUsuario_(email) + ' como aprobador del área ' + a.nombre, 'Se puede volver a agregar.');
        if (c) return c;
        apiQuitarAreaAprobador_({ areaId: a.id, email: email });
        return { mensaje: nombreUsuario_(email) + ' ya no aprueba cambios del área ' + a.nombre + '.' };
      }
      apiSaveAreaAprobador_({ areaId: a.id, email: email, tipo: q.tipo_aprobador === 'Titular' ? 'Titular' : 'Suplente' });
      return { mensaje: nombreUsuario_(email) + ' es aprobador ' + (q.tipo_aprobador === 'Titular' ? 'titular' : 'suplente') + ' del área ' + a.nombre + '.' };
    }
    const datos = combinar_(a, cambios);
    if (q.accion === 'desactivar') datos.activo = false;
    if (q.accion === 'activar') datos.activo = true;
    apiSaveArea_(datos);
    return { mensaje: 'Área "' + datos.nombre + '" ' + (q.accion === 'desactivar' ? 'desactivada.' : q.accion === 'activar' ? 'activada.' : 'actualizada.') };
  },

  verRoles: function () {
    const nombres = {};
    PERMISOS.forEach(function (p) { nombres[p.id] = p.corto; });
    return apiListRoles_().map(function (r) {
      return r.nombre + ' · ' + r.tipoProyecto + (r.activo ? '' : ' · inactivo') + ' · ' + r.enUso + ' persona(s) · permisos: ' +
        String(r.permisos).split(',').filter(function (x) { return x; }).map(function (x) { return nombres[x] || x; }).join(', ');
    });
  },

  gestionarRol: function (q) {
    let permisos;
    if (q.permisos) {
      permisos = q.permisos.map(function (ref) {
        const r = normal_(ref);
        const p = PERMISOS.filter(function (x) { return normal_(x.id) === r || normal_(x.corto) === r || normal_(x.nombre) === r; })[0];
        if (!p) throw new Error('Permiso "' + ref + '" no reconocido. Opciones: ' + PERMISOS.map(function (x) { return x.corto; }).join(', ') + '.');
        return p.id;
      });
    }
    const tipo = q.tipo_proyecto ? { scrum: 'SCRUM', tradicional: 'TRADICIONAL', ambos: 'AMBOS' }[normal_(q.tipo_proyecto)] : undefined;
    const cambios = { nombre: q.nombre, tipoProyecto: tipo, permisos: permisos, descripcion: q.descripcion };
    if (q.accion === 'crear') {
      const r = apiSaveRol_(combinar_({ activo: true, permisos: ['VER'] }, cambios));
      return { mensaje: 'Rol "' + r.nombre + '" creado.' };
    }
    const r = buscar_(Db.all('Roles'), q.rol, function (x) { return x.nombre; }, 'el rol');
    const datos = combinar_(r, cambios);
    if (q.accion === 'desactivar') datos.activo = false;
    if (q.accion === 'activar') datos.activo = true;
    apiSaveRol_(datos);
    return { mensaje: 'Rol "' + datos.nombre + '" ' + (q.accion === 'desactivar' ? 'desactivado.' : q.accion === 'activar' ? 'activado.' : 'actualizado.') };
  },

  verParametros: function () {
    return apiGetAjustes_().parametros.filter(function (a) { return a.clave.indexOf('conector.') !== 0; }).map(function (a) {
      return a.clave + ' = ' + (a.tipo === 'pct' ? pctTxt_(a.valor) : a.valor) + ' · ' + a.grupo + ': ' + a.nombre;
    });
  },

  cambiarParametro: function (q) {
    const clave = String(q.clave || '');
    if (clave.indexOf('conector.') === 0) throw new Error('Los parámetros del conector de Claude solo se cambian desde la web.');
    const def = AJUSTES_DEF.filter(function (a) { return a.clave === clave; })[0];
    if (!def) throw new Error('Parámetro no reconocido. Usa ver_parametros para ver las claves.');
    const valores = {};
    valores[clave] = q.valor;
    apiSaveAjustes_({ valores: valores });
    return { mensaje: 'Parámetro "' + def.nombre + '" actualizado a ' + q.valor + '.' };
  },

  resumenPortafolio: function (q) {
    const area = q.area ? resolverArea_(q.area) : '';
    const r = apiResumenPortafolio_({ areaId: area, estado: q.estado || 'ACTIVOS' });
    const fmt = function (g) { return g.proyectos + ' proyecto(s)' + (g.planPct != null ? ', plan ' + pctTxt_(g.planPct) + ' / real ' + pctTxt_(g.realPct) + ', semáforo ' + g.semaforo : ', sin línea base'); };
    return { total: fmt(r.total), areas: r.grupos.map(function (g) {
      return { area: g.nombre, resumen: fmt(g.agregado), proyectos: g.proyectos.map(function (x) {
        return x.nombre + ' (' + x.id + ') · ' + x.estado + ' · ' + (x.indicadores ? 'plan ' + pctTxt_(x.indicadores.planPct) + ' / real ' + pctTxt_(x.indicadores.realPct) + ' · ' + x.indicadores.semaforo : 'sin línea base') + ' · líder ' + x.responsable;
      }) };
    }) };
  }
});
