'use strict';
/** Herramientas del conector de Claude (MCP) de MyWay. */
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');
const VERSION = require('../package.json').version;

function texto(data) {
  if (data && typeof data.texto === 'string') return data.texto;
  if (data && typeof data.mensaje === 'string' && Object.keys(data).length === 1) return data.mensaje;
  return JSON.stringify(data, null, 1);
}

// ------------------------------------------------------------ herramientas
const LECTURA = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const ESCRITURA = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const ELIMINA = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
const proyecto = z.string().min(1).describe('Nombre (o parte del nombre) o código del proyecto, por ejemplo "SAI-WEB" o "PRY-0001".');
const PUNTOS = z.union([0, 1, 2, 3, 5, 8, 13, 21, 34].map(n => z.literal(n)));
const fecha = (d) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe(d || 'aaaa-mm-dd');
const historia = z.string().min(1).describe('Código (PB-06), id (HU-0001) o parte del título.');
const persona = (d) => z.string().optional().describe(d || 'Correo o nombre de una persona.');
const confirmar = z.boolean().optional().describe('Solo true después de que la persona confirmó explícitamente que está segura. La primera vez NO lo envíes: la app devuelve la pregunta de confirmación.');
const SEGURO = ' ELIMINAR: antes pregunta siempre a la persona si está segura; la app no borra nada sin confirmar: true.';

const HERRAMIENTAS = [
  ['quien_soy', 'Quién soy', 'Muestra con qué usuario de la app está conectado Claude y la fecha de hoy.', {}, LECTURA, 'quienSoy'],
  ['mis_pendientes', 'Lo que me toca hoy', 'Lo que le toca hoy a la persona: daily por registrar, historias vencidas, actividades por reportar, acuerdos, aprobaciones e incidencias.', {}, LECTURA, 'misPendientes'],
  ['listar_proyectos', 'Listar proyectos', 'Proyectos que la persona puede ver, con tipo, área, avance real contra planificado y semáforo.', {}, LECTURA, 'listarProyectos'],
  ['resumen_proyecto', 'Resumen del proyecto', 'Estado completo del proyecto en texto: diagnóstico, avance contra plan, sprint en curso, pronóstico, cambios de alcance, motivos de desfase, tablero, impedimentos, riesgos e incidencias. Úsalo para explicar cómo va un proyecto y por qué está atrasado.',
    { proyecto }, LECTURA, 'resumenProyecto'],
  ['ver_tablero', 'Ver tablero del sprint', 'Tablero Kanban del sprint en curso de un proyecto Scrum (Planificado, En Progreso, Ejecutado, Observado).', { proyecto }, LECTURA, 'verTablero'],
  ['ver_backlog', 'Ver backlog', 'Historias de usuario de un proyecto Scrum en orden de prioridad.',
    { proyecto, filtro: z.enum(['pendientes', 'sin_sprint', 'por_aprobar', 'todas']).optional().describe('Por defecto: pendientes (no ejecutadas).') }, LECTURA, 'verBacklog'],
  ['ver_historia', 'Ver historia de usuario', 'Detalle de una historia: "Como… quiero… para…", criterios de aceptación, puntos, etapa, sprint y tareas.',
    { proyecto, historia: z.string().min(1).describe('Código (PB-06), id (HU-0001) o parte del título.') }, LECTURA, 'verHistoria'],
  ['ver_daily', 'Ver daily', 'Registros del daily de un día (por defecto hoy): qué dijo cada persona, quién falta e impedimentos abiertos.',
    { proyecto, fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('aaaa-mm-dd; por defecto hoy.') }, LECTURA, 'verDaily'],
  ['ver_cronograma', 'Ver cronograma', 'Actividades de un proyecto tradicional con fechas, responsable y avance.',
    { proyecto, solo_abiertas: z.boolean().optional().describe('Por defecto true: solo actividades no terminadas.') }, LECTURA, 'verCronograma',
    q => ({ proyecto: q.proyecto, soloAbiertas: q.solo_abiertas !== false })],
  ['ver_eventos', 'Ver eventos y acuerdos', 'Últimas reviews, retrospectivas y plannings, y los acuerdos pendientes de un proyecto Scrum.', { proyecto }, LECTURA, 'verEventos'],
  ['registrar_daily', 'Registrar mi daily', 'Registra el daily de la persona conectada en un proyecto Scrum. Confirma el texto con la persona antes de registrarlo.',
    { proyecto, hice: z.string().optional().describe('Qué hizo desde el último daily.'), hare: z.string().optional().describe('Qué hará hoy.'),
      tareas_hice: z.array(z.string()).optional().describe('Tareas del sprint que terminó (texto de la tarea). Quedan marcadas como hechas.'),
      tareas_hare: z.array(z.string()).optional().describe('Tareas del sprint que trabajará hoy.'),
      historia_bloqueada: z.string().optional().describe('Historia que bloquea el impedimento, si lo hay.'),
      impedimento: z.string().optional().describe('Qué la bloquea, si algo la bloquea.'), motivo: z.string().optional().describe('Motivo del impedimento (por ejemplo "dependencia de sistemas").'),
      fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Solo para completar un daily atrasado (aaaa-mm-dd).') }, ESCRITURA, 'registrarDaily'],
  ['mover_historia', 'Mover historia de etapa', 'Mueve una historia del sprint en curso a otra etapa del tablero. Si se ejecuta con atraso, la app pide el motivo del desfase. Confirma con la persona antes de moverla.',
    { proyecto, historia: z.string().min(1), etapa: z.enum(['Planificado', 'En Progreso', 'Ejecutado', 'Observado']),
      comentario: z.string().optional().describe('Obligatorio para "Observado": qué se observó.'), motivo: z.string().optional().describe('Motivo del desfase, si la app lo pide.'),
      fecha: fecha('Fecha real (aaaa-mm-dd) si fue otro día. Hasta pocos días atrás siempre; meses atrás solo con la carga histórica activa. Por defecto hoy.') }, ESCRITURA, 'moverHistoria'],
  ['aceptar_historia', 'Aceptar historia (Product Owner)', 'El Product Owner acepta una historia ejecutada (o retira la aceptación con aceptar: false). Si Ajustes lo exige, solo las aceptadas cuentan para la velocidad y las demás pasan al siguiente sprint. Confirma antes.',
    { proyecto, historia, aceptar: z.boolean().optional().describe('Por defecto true.') }, ESCRITURA, 'aceptarHistoria'],
  ['carga_historica', 'Carga histórica del proyecto', 'Activa o desactiva la carga histórica de un proyecto que ya estaba en ejecución (solo administrador). Con ella activa se pueden registrar con fechas pasadas el inicio y cierre de sprints, la ejecución de historias, el avance de actividades y desde cuándo rige la línea base. Todo queda marcado y auditado. Al desactivarla se recalculan las fotos de avance. Confirma antes.',
    { proyecto, activar: z.boolean().optional().describe('true para activar (por defecto), false para terminar la carga.') }, ESCRITURA, 'cargaHistorica'],
  ['crear_historia', 'Crear historia de usuario', 'Crea una historia en el backlog de un proyecto Scrum (si quien la crea no es el Product Owner, queda como borrador). Muestra la historia a la persona y confirma antes de crearla.',
    { proyecto, titulo: z.string().min(3), como: z.string().optional().describe('Tipo de usuario.'), quiero: z.string().optional(), para: z.string().optional(),
      criterios: z.string().optional().describe('Criterios de aceptación, uno por línea.'), puntos: PUNTOS.optional(),
      prioridad: z.enum(['Must', 'Should', 'Could', "Won't"]).optional(), codigo: z.string().optional(), epica: z.string().optional().describe('Nombre de la épica.') }, ESCRITURA, 'crearHistoria'],
  ['editar_historia', 'Editar historia de usuario', 'Cambia los datos de una historia existente de un proyecto Scrum. Solo para el administrador o el líder del proyecto. Envía únicamente los campos que cambian. Si la historia está en un sprint en curso y cambian los puntos, es un cambio de alcance y requiere justificación. Muestra los cambios a la persona y confirma antes de guardarlos.',
    { proyecto, historia: z.string().min(1).describe('Código (PB-06), id (HU-0001) o parte del título.'), titulo: z.string().min(3).optional(),
      como: z.string().optional().describe('Tipo de usuario.'), quiero: z.string().optional(), para: z.string().optional(),
      criterios: z.string().optional().describe('Criterios de aceptación, uno por línea (reemplaza los actuales).'), puntos: PUNTOS.optional(),
      prioridad: z.enum(['Must', 'Should', 'Could', "Won't"]).optional(), codigo: z.string().optional(),
      responsable: z.string().optional().describe('Correo o nombre de un miembro del proyecto; "nadie" para quitarlo.'),
      epica: z.string().optional().describe('Nombre de la épica; "ninguna" para quitarla.'),
      justificacion: z.string().optional().describe('Obligatoria si se reestima una historia de un sprint en curso (al menos 10 caracteres).') }, ESCRITURA, 'editarHistoria'],
  ['aprobar_historia', 'Aprobar historia (borrador)', 'Aprueba una historia en borrador de un proyecto Scrum para que pase al backlog. Solo para el administrador o el líder del proyecto. Para ver los borradores usa ver_backlog con filtro "por_aprobar". Confirma con la persona antes de aprobar.',
    { proyecto, historia: z.string().min(1).describe('Código (PB-06), id (HU-0001) o parte del título.') }, ESCRITURA, 'aprobarHistoria'],
  ['crear_sprint', 'Crear sprint', 'Crea un sprint nuevo (planificado) en un proyecto Scrum, a continuación del último. Solo para el administrador o el líder del proyecto. Sin fechas, empieza el día hábil siguiente al último sprint y dura lo configurado en el proyecto. Muestra los datos a la persona y confirma antes de crearlo.',
    { proyecto, nombre: z.string().optional().describe('Por defecto "Sprint N".'), objetivo: z.string().optional().describe('Objetivo del sprint (Sprint Goal).'),
      inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Fecha de inicio (aaaa-mm-dd).'),
      fin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Fecha de fin (aaaa-mm-dd).') }, ESCRITURA, 'crearSprint'],
  ['asignar_a_sprint', 'Asignar historia a un sprint', 'Asigna una historia lista (aprobada, estimada y con criterios) a un sprint, o la devuelve al backlog con sprint "backlog". Solo para el administrador o el líder del proyecto. Si el sprint ya está en curso es un cambio de alcance y requiere justificación. Confirma con la persona antes de asignar.',
    { proyecto, historia: z.string().min(1).describe('Código (PB-06), id (HU-0001) o parte del título.'),
      sprint: z.string().min(1).describe('Número o nombre del sprint ("3", "Sprint 3"), "actual", "siguiente" o "backlog" para quitarla del sprint.'),
      fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Fecha comprometida dentro del sprint (aaaa-mm-dd). Por defecto, el fin del sprint.'),
      justificacion: z.string().optional().describe('Obligatoria si el sprint ya está en curso (al menos 10 caracteres).') }, ESCRITURA, 'asignarASprint'],
  // ---------------------------------------------------------- backlog
  ['eliminar_historia', 'Eliminar historia', 'Elimina una historia del backlog (no puede estar en un sprint ni tener historial).' + SEGURO,
    { proyecto, historia, confirmar }, ELIMINA, 'eliminarHistoria'],
  ['mover_en_backlog', 'Cambiar prioridad en el backlog', 'Mueve una historia a otra posición del backlog (1 = la más prioritaria). Confirma antes con la persona.',
    { proyecto, historia, posicion: z.number().int().min(1) }, ESCRITURA, 'moverEnBacklog'],
  ['gestionar_epica', 'Gestionar épicas', 'Crea, edita o elimina una épica de un proyecto Scrum. Para asignar una épica a una historia usa editar_historia.' + SEGURO,
    { proyecto, accion: z.enum(['crear', 'editar', 'eliminar']), epica: z.string().optional().describe('Épica existente (para editar o eliminar).'),
      nombre: z.string().optional(), descripcion: z.string().optional(), confirmar }, ELIMINA, 'gestionarEpica'],
  ['gestionar_tarea', 'Gestionar tareas de una historia', 'Crea, edita, marca como hecha, reabre o elimina una tarea de una historia. La tarea se indica por su número en ver_historia (1, 2…) o parte del texto.' + SEGURO,
    { proyecto, historia, accion: z.enum(['crear', 'editar', 'completar', 'reabrir', 'eliminar']), tarea: z.string().optional(),
      descripcion: z.string().optional(), responsable: persona('Miembro del proyecto.'),
      responsable2: persona('Segunda persona que trabaja en paralelo; vacío para quitarla.'), fecha_programada: fecha('Fecha en que se programa la tarea (aaaa-mm-dd).'), confirmar }, ELIMINA, 'gestionarTarea'],
  ['importar_trello', 'Importar tarjetas de Trello', 'Importa tarjetas (por ejemplo leídas con el conector de Trello) como historias de un proyecto Scrum, con sus sprints. Todo o nada. Muestra el resumen y confirma antes.',
    { proyecto, tarjetas: z.array(z.object({ titulo: z.string(), como: z.string().optional(), quiero: z.string().optional(), para: z.string().optional(),
        criterios: z.string().optional(), puntos: z.number().optional(), prioridad: z.string().optional(), etapa: z.enum(['Planificado', 'En Progreso', 'Ejecutado', 'Observado']).optional(),
        sprint: z.number().int().optional().describe('Número de sprint.'), responsable: z.string().optional(), epica: z.string().optional(), codigo: z.string().optional(),
        vencimiento: z.string().optional(), trello_id: z.string().optional(), tareas: z.array(z.string()).optional() })),
      sprints: z.array(z.object({ numero: z.number().int(), inicio: z.string(), fin: z.string() })).optional().describe('Fechas de los sprints que aún no existen.') }, ESCRITURA, 'importarTrello'],
  // ---------------------------------------------------------- sprints
  ['ver_sprints', 'Ver sprints', 'Lista los sprints de un proyecto Scrum con estado, fechas, puntos y objetivo.', { proyecto }, LECTURA, 'verSprints'],
  ['generar_sprints', 'Generar sprints', 'Crea todos los sprints que faltan hasta la fecha fin del proyecto (o hasta la fecha indicada). Solo administrador o líder. Confirma antes.',
    { proyecto, hasta: fecha('Crear sprints hasta esta fecha (aaaa-mm-dd).') }, ESCRITURA, 'generarSprints'],
  ['editar_sprint', 'Editar sprint', 'Cambia nombre, objetivo o fechas de un sprint (las fechas solo si aún está planificado). Solo administrador o líder. Confirma antes.',
    { proyecto, sprint: z.string().min(1).describe('Número, nombre, "actual" o "siguiente".'), nombre: z.string().optional(), objetivo: z.string().optional(), inicio: fecha(), fin: fecha() }, ESCRITURA, 'editarSprint'],
  ['capacidad_sprint', 'Capacidad del sprint', 'Registra los días disponibles de cada persona en un sprint. Solo administrador o líder. Confirma antes.',
    { proyecto, sprint: z.string().min(1), capacidad: z.array(z.object({ persona: z.string(), dias: z.number().min(0) })) }, ESCRITURA, 'capacidadSprint'],
  ['iniciar_sprint', 'Iniciar sprint', 'Inicia el sprint planificado (por defecto el siguiente). Requiere objetivo y historias estimadas. Desde ese momento, agregar o quitar historias es cambio de alcance. Solo administrador o líder. Confirma antes.',
    { proyecto, sprint: z.string().optional().describe('Por defecto "siguiente".'), objetivo: z.string().optional().describe('Sprint Goal (obligatorio si el sprint no lo tiene).'),
      fecha: fecha('Fecha real de inicio (aaaa-mm-dd), para cargar sprints pasados. Por defecto hoy.') }, ESCRITURA, 'iniciarSprint'],
  ['cerrar_sprint', 'Cerrar sprint', 'Cierra el sprint en curso. Lo no terminado pasa solo al siguiente sprint y exige motivo del desfase: si falta, la app devuelve las historias pendientes y los motivos posibles para preguntarle a la persona. Solo administrador o líder. Confirma antes.',
    { proyecto, sprint: z.string().optional().describe('Por defecto "actual".'), motivo: z.string().optional().describe('Motivo para todas las historias no terminadas.'),
      motivos: z.array(z.object({ historia: z.string(), motivo: z.string(), comentario: z.string().optional() })).optional().describe('Motivo por historia.'),
      fecha: fecha('Fecha real de cierre (aaaa-mm-dd), para cargar sprints pasados. Por defecto hoy.') }, ESCRITURA, 'cerrarSprint'],
  // ---------------------------------------------------------- daily
  ['marcar_reunion_daily', 'Marcar reunión del daily', 'Marca si la reunión del daily de un día se realizó, con una nota opcional. Confirma antes.',
    { proyecto, fecha: fecha('Por defecto hoy.'), realizada: z.boolean().optional(), nota: z.string().optional() }, ESCRITURA, 'marcarReunionDaily'],
  ['gestionar_impedimento', 'Resolver impedimento', 'Marca un impedimento abierto del daily como resuelto, o lo convierte en incidencia. Indica el impedimento por la persona o parte del texto (ver_daily los muestra). Confirma antes.',
    { proyecto, impedimento: z.string().min(1), accion: z.enum(['resolver', 'incidencia']), responsable: persona('Responsable de la incidencia.') }, ESCRITURA, 'gestionarImpedimento'],
  // ---------------------------------------------------------- eventos
  ['registrar_evento', 'Registrar evento Scrum', 'Registra una Planning, Review, Retrospectiva o Refinamiento con su acta y acuerdos (cada acuerdo con responsable). Por defecto, el sprint en curso. Confirma el texto antes.',
    { proyecto, tipo: z.enum(['Planning', 'Review', 'Retrospectiva', 'Refinamiento']), fecha: fecha('Por defecto hoy; no puede ser futura.'),
      sprints: z.array(z.string()).optional().describe('Sprints que abarca (solo la retro puede abarcar varios).'), duracion_min: z.number().optional(),
      asistentes: z.array(z.string()).optional(), bien: z.string().optional().describe('Qué salió bien (retro).'), mejorar: z.string().optional().describe('Qué mejorar (retro).'),
      acta: z.string().optional(), acuerdos: z.array(z.object({ descripcion: z.string(), responsable: z.string(), fecha_limite: z.string().optional() })).optional() }, ESCRITURA, 'registrarEvento'],
  ['actualizar_acuerdo', 'Actualizar acuerdo', 'Marca un acuerdo de un evento como Cumplido, Descartado o de nuevo Pendiente. Confirma antes.',
    { proyecto, acuerdo: z.string().min(1).describe('Parte del texto del acuerdo.'), estado: z.enum(['Pendiente', 'Cumplido', 'Descartado']) }, ESCRITURA, 'actualizarAcuerdo'],
  // ---------------------------------------------------------- tradicional
  ['gestionar_fase', 'Gestionar fases', 'Crea, renombra o elimina una fase del cronograma de un proyecto tradicional.' + SEGURO,
    { proyecto, accion: z.enum(['crear', 'renombrar', 'eliminar']), fase: z.string().optional().describe('Fase existente (código o nombre).'), nombre: z.string().optional(), confirmar }, ELIMINA, 'gestionarFase'],
  ['gestionar_actividad', 'Gestionar actividades', 'Crea, edita, suspende, reactiva o elimina una actividad del cronograma. Al editar, envía solo lo que cambia.' + SEGURO,
    { proyecto, accion: z.enum(['crear', 'editar', 'suspender', 'reactivar', 'eliminar']), actividad: z.string().optional().describe('Actividad existente (código EDT o nombre).'),
      fase: z.string().optional(), nombre: z.string().optional(), responsable: persona('Usuario registrado; "nadie" para quitarlo.'), inicio: fecha(), fin: fecha(),
      peso: z.number().optional(), hito: z.boolean().optional(), predecesoras: z.string().optional().describe('Códigos EDT separados por coma.'), presupuesto: z.number().optional(),
      co_responsables: z.array(z.string()).optional().describe('Personas de apoyo que trabajan la actividad en paralelo con el responsable (lista completa; vacía para quitarlas).'), confirmar }, ELIMINA, 'gestionarActividad'],
  ['gestionar_pendiente_actividad', 'Pendientes de una actividad', 'Lista de pendientes de una actividad tradicional: la actividad solo puede llegar al 100% cuando todos se cumplen. El pendiente se indica por número (1, 2…) o parte del texto.' + SEGURO,
    { proyecto, actividad: z.string().describe('Código EDT o nombre.'), accion: z.enum(['crear', 'editar', 'completar', 'reabrir', 'eliminar']), pendiente: z.string().optional(),
      descripcion: z.string().optional(), responsable: persona('Miembro del proyecto; vacío para quitarlo.'), confirmar }, ELIMINA, 'gestionarPendienteActividad'],
  ['agregar_respaldo', 'Agregar respaldo (enlace)', 'Adjunta un enlace (Drive, SharePoint, etc.) como respaldo de una actividad (proyecto tradicional) o de una historia (Scrum). Los archivos se suben desde la app.' + SEGURO,
    { proyecto, elemento: z.string().describe('Actividad (código EDT o nombre) o historia (código o título).'), url: z.string().describe('Enlace http(s).'), nombre: z.string().optional(), nota: z.string().optional() }, ESCRITURA, 'agregarRespaldo'],
  ['importar_actividades', 'Importar actividades', 'Carga varias actividades de una vez (por ejemplo desde una tabla de Excel). Todo o nada. Muestra la lista y confirma antes.',
    { proyecto, filas: z.array(z.object({ fase: z.string().optional(), actividad: z.string(), responsable: z.string().optional(), inicio: z.string(), fin: z.string(),
      peso: z.number().optional(), hito: z.boolean().optional(), presupuesto: z.number().optional() })) }, ESCRITURA, 'importarActividades'],
  ['ver_historial_avance', 'Ver historial de avance', 'Reportes de avance de un proyecto tradicional (o de una actividad), del más reciente al más antiguo.',
    { proyecto, actividad: z.string().optional() }, LECTURA, 'verHistorialAvance'],
  ['registrar_desfase', 'Registrar desfase', 'Registra el motivo y los días de impacto del atraso de una actividad. Confirma antes.',
    { proyecto, actividad: z.string().min(1), motivo: z.string().min(1), dias_impacto: z.number().min(0).optional(), descripcion: z.string().optional() }, ESCRITURA, 'registrarDesfase'],
  // ---------------------------------------------------------- línea base
  ['ver_linea_base', 'Ver línea base', 'Versiones de la línea base (vigente y pendientes, con quién aprueba), umbral de escalamiento, últimos cambios de alcance y desfases.', { proyecto }, LECTURA, 'verLineaBase'],
  ['solicitar_linea_base', 'Congelar o cambiar línea base', 'Congela la primera línea base o solicita una nueva versión (tipo de cambio y justificación de al menos 15 caracteres). Si supera el umbral o el rol no aprueba, queda pendiente de aprobación. Confirma antes.',
    { proyecto, tipo_cambio: z.enum(['alcance', 'tiempo', 'replanificacion']).optional().describe('No hace falta para la primera versión.'), justificacion: z.string().optional(),
      vigente_desde: fecha('Solo con carga histórica: fecha desde la que rige la versión (por ejemplo, el inicio real del proyecto).') }, ESCRITURA, 'solicitarLineaBase'],
  ['decidir_linea_base', 'Aprobar o rechazar cambio de línea base', 'Aprueba, rechaza o difiere la versión pendiente de la línea base. Rechazar o diferir exige comentario. Confirma antes.',
    { proyecto, decision: z.enum(['aprobar', 'rechazar', 'diferir']), comentario: z.string().optional(), revisar_el: fecha('Solo para diferir: fecha futura para retomar.') }, ESCRITURA, 'decidirLineaBase'],
  // ---------------------------------------------------------- control
  ['ver_riesgos', 'Ver riesgos', 'Riesgos del proyecto con nivel, respuesta, responsable y revisión.', { proyecto }, LECTURA, 'verRiesgos'],
  ['gestionar_riesgo', 'Gestionar riesgos', 'Registra o edita un riesgo, o lo marca como ocurrido (abre una incidencia). Al editar, envía solo lo que cambia. Confirma antes.',
    { proyecto, accion: z.enum(['crear', 'editar', 'materializar']), riesgo: z.string().optional().describe('Riesgo existente.'), titulo: z.string().optional(), descripcion: z.string().optional(),
      probabilidad: z.enum(['Baja', 'Media', 'Alta']).optional(), impacto: z.enum(['Baja', 'Media', 'Alta']).optional(), responsable: persona('Miembro del proyecto.'),
      respuesta: z.enum(['Mitigar', 'Evitar', 'Transferir', 'Aceptar']).optional(), plan: z.string().optional(), revisar_el: fecha(),
      estado: z.enum(['Abierto', 'En seguimiento', 'Cerrado']).optional() }, ESCRITURA, 'gestionarRiesgo'],
  ['ver_incidencias', 'Ver incidencias', 'Incidencias del proyecto (por defecto las no resueltas).', { proyecto, todas: z.boolean().optional() }, LECTURA, 'verIncidencias'],
  ['gestionar_incidencia', 'Gestionar incidencias', 'Registra o edita una incidencia (para resolverla, estado "Resuelta" con la resolución). Al editar, envía solo lo que cambia. Confirma antes.',
    { proyecto, accion: z.enum(['crear', 'editar']), incidencia: z.string().optional(), titulo: z.string().optional(), descripcion: z.string().optional(),
      motivo: z.string().optional(), item: z.string().optional().describe('Historia o actividad relacionada.'), responsable: persona('Miembro del proyecto.'),
      prioridad: z.enum(['Alta', 'Media', 'Baja']).optional(), fecha_limite: fecha(), estado: z.enum(['Abierta', 'En curso', 'Resuelta']).optional(), resolucion: z.string().optional() }, ESCRITURA, 'gestionarIncidencia'],
  ['ver_costos', 'Ver costos', 'Valor ganado (presupuesto, PV, EV, AC, CPI, SPI, EAC) y gastos del proyecto.', { proyecto }, LECTURA, 'verCostos'],
  ['registrar_gasto', 'Registrar gasto', 'Registra un gasto real del proyecto. Confirma antes.',
    { proyecto, monto: z.number().positive(), descripcion: z.string().min(2), fecha: fecha('Por defecto hoy.'), actividad: z.string().optional(), comprobante: z.string().optional() }, ESCRITURA, 'registrarGasto'],
  ['eliminar_gasto', 'Eliminar gasto', 'Elimina un gasto registrado.' + SEGURO, { proyecto, gasto: z.string().min(1).describe('Fecha, monto o descripción.'), confirmar }, ELIMINA, 'eliminarGasto'],
  ['ver_lecciones', 'Ver lecciones aprendidas', 'Lecciones aprendidas de un proyecto o de todos, con búsqueda por texto.', { proyecto: proyecto.optional(), buscar: z.string().optional() }, LECTURA, 'verLecciones'],
  ['registrar_leccion', 'Registrar lección aprendida', 'Registra una lección aprendida. Confirma el texto antes.',
    { proyecto, tipo: z.enum(['Funcionó bien', 'A mejorar']), descripcion: z.string().min(3), recomendacion: z.string().optional(), categoria: z.string().optional() }, ESCRITURA, 'registrarLeccion'],
  ['ver_cierre', 'Ver estado de cierre', 'Pendientes para cerrar el proyecto, métricas finales y cierre registrado.', { proyecto }, LECTURA, 'verCierre'],
  ['cerrar_proyecto', 'Cerrar proyecto', 'Cierra el proyecto con su resultado y resumen; queda en solo lectura. Antes pregunta siempre a la persona si está segura; la app no lo cierra sin confirmar: true.',
    { proyecto, resultado: z.enum(['Completado', 'Completado parcialmente', 'Cancelado']), resumen: z.string().min(15), entregables_aceptados: z.boolean().optional(),
      aceptado_por: z.string().optional(), confirmar }, ELIMINA, 'cerrarProyecto'],
  ['eliminar_proyecto', 'Eliminar proyecto', 'Elimina un proyecto con TODO su historial (solo administrador). No se puede deshacer; para ocultarlo basta archivarlo. Antes pregunta siempre a la persona si está segura, nombrando el proyecto; la app no borra nada sin confirmar: true.',
    { proyecto, confirmar }, ELIMINA, 'eliminarProyecto'],
  ['reabrir_proyecto', 'Reabrir proyecto', 'Reabre un proyecto cerrado (solo administrador), con el motivo. Confirma antes.', { proyecto, motivo: z.string().min(10) }, ESCRITURA, 'reabrirProyecto'],
  // ---------------------------------------------------------- proyectos y equipo
  ['ver_proyecto', 'Ver configuración del proyecto', 'Datos y configuración del proyecto y su equipo (miembros, roles, dedicación).', { proyecto }, LECTURA, 'verProyecto'],
  ['guardar_proyecto', 'Crear o editar proyecto', 'Sin "proyecto" crea uno nuevo (tipo, nombre, inicio y fin obligatorios); con "proyecto" edita ese, enviando solo lo que cambia. Muestra los datos y confirma antes.',
    { proyecto: proyecto.optional().describe('Proyecto a editar. Omitir para crear uno nuevo.'), tipo: z.enum(['Scrum', 'Tradicional']).optional(), nombre: z.string().optional(),
      descripcion: z.string().optional(), objetivo: z.string().optional(), lider: persona('Product Owner o jefe de proyecto.'), scrum_master: persona(), inicio: fecha(), fin: fecha(),
      area: z.string().optional(), estado: z.enum(['Activo', 'Pausado', 'Archivado']).optional(), dias_habiles: z.string().optional().describe('Días de la semana, 1 = lunes: "1,2,3,4,5".'),
      usa_feriados: z.boolean().optional(), duracion_sprint: z.number().int().min(1).max(30).optional(), umbral_amarillo: z.number().optional().describe('Fracción, 0.1 = 10%.'),
      umbral_rojo: z.number().optional(), mod_riesgos: z.boolean().optional(), mod_costos: z.boolean().optional(), moneda: z.string().optional(), presupuesto: z.number().optional(),
      telegram_chat_id: z.string().optional() }, ESCRITURA, 'guardarProyecto'],
  ['gestionar_miembro', 'Gestionar equipo del proyecto', 'Agrega a una persona al proyecto, le cambia el rol o la dedicación, o la quita.' + ' QUITAR: antes pregunta siempre a la persona si está segura; la app no quita sin confirmar: true.',
    { proyecto, accion: z.enum(['agregar', 'cambiar', 'quitar']), persona: z.string().min(1), rol: z.string().optional(), dedicacion: z.number().min(1).max(100).optional(), confirmar }, ELIMINA, 'gestionarMiembro'],
  // ---------------------------------------------------------- administración
  ['resumen_portafolio', 'Resumen del portafolio', 'Avance de todos los proyectos agrupados por área, con semáforo.',
    { area: z.string().optional(), estado: z.enum(['ACTIVOS', 'TODOS', 'Activo', 'Pausado', 'Cerrado']).optional() }, LECTURA, 'resumenPortafolio'],
  ['ver_usuarios', 'Ver usuarios', 'Usuarios de la app con rol global, área y ausencias.', {}, LECTURA, 'verUsuarios'],
  ['gestionar_usuario', 'Gestionar usuarios', 'Crea, edita, activa o desactiva un usuario (solo administrador). El enlace de acceso se genera desde la web. Confirma antes.',
    { accion: z.enum(['crear', 'editar', 'activar', 'desactivar']), usuario: z.string().min(1).describe('Correo (para crear) o correo/nombre.'), nombre: z.string().optional(),
      area: z.string().optional(), rol_global: z.enum(['Admin', 'Usuario']).optional(), ausente_desde: fecha(), ausente_hasta: fecha() }, ESCRITURA, 'gestionarUsuario'],
  ['ver_feriados', 'Ver feriados', 'Feriados registrados (opcionalmente de un año).', { anio: z.number().int().optional() }, LECTURA, 'verFeriados'],
  ['gestionar_feriado', 'Gestionar feriados', 'Crea, edita, activa o desactiva un feriado, o genera los feriados nacionales de Bolivia de un año (solo administrador). Confirma antes.',
    { accion: z.enum(['crear', 'editar', 'activar', 'desactivar', 'generar']), feriado: z.string().optional().describe('Feriado existente (fecha o descripción).'), fecha: fecha(),
      descripcion: z.string().optional(), alcance: z.enum(['NACIONAL', 'DEPARTAMENTAL', 'PROYECTO']).optional(), proyecto: proyecto.optional(), anio: z.number().int().optional() }, ESCRITURA, 'gestionarFeriado'],
  ['ver_motivos', 'Ver motivos de desfase', 'Catálogo de motivos de desfase.', {}, LECTURA, 'verMotivos'],
  ['gestionar_motivo', 'Gestionar motivos de desfase', 'Crea, edita, activa o desactiva un motivo de desfase (solo administrador). Confirma antes.',
    { accion: z.enum(['crear', 'editar', 'activar', 'desactivar']), motivo: z.string().optional().describe('Motivo existente.'), codigo: z.string().optional(), nombre: z.string().optional(), categoria: z.string().optional() }, ESCRITURA, 'gestionarMotivo'],
  ['ver_areas', 'Ver áreas', 'Áreas con su responsable y aprobadores de cambios.', {}, LECTURA, 'verAreas'],
  ['gestionar_area', 'Gestionar áreas', 'Crea, edita, activa o desactiva un área, o agrega/quita aprobadores de cambios (solo administrador).' + ' QUITAR APROBADOR: antes pregunta siempre a la persona si está segura; la app no lo quita sin confirmar: true.',
    { accion: z.enum(['crear', 'editar', 'activar', 'desactivar', 'agregar_aprobador', 'quitar_aprobador']), area: z.string().optional(), nombre: z.string().optional(),
      responsable: persona(), orden: z.number().optional(), persona: persona('Aprobador.'), tipo_aprobador: z.enum(['Titular', 'Suplente']).optional(), confirmar }, ELIMINA, 'gestionarArea'],
  ['ver_roles', 'Ver roles y permisos', 'Roles de proyecto con sus permisos y cuántas personas los tienen.', {}, LECTURA, 'verRoles'],
  ['gestionar_rol', 'Gestionar roles', 'Crea, edita, activa o desactiva un rol de proyecto y sus permisos (solo administrador). Confirma antes.',
    { accion: z.enum(['crear', 'editar', 'activar', 'desactivar']), rol: z.string().optional(), nombre: z.string().optional(), tipo_proyecto: z.enum(['Scrum', 'Tradicional', 'Ambos']).optional(),
      permisos: z.array(z.string()).optional().describe('Lista completa de permisos (reemplaza los actuales). Ver ver_roles.'), descripcion: z.string().optional() }, ESCRITURA, 'gestionarRol'],
  ['ver_parametros', 'Ver parámetros', 'Parámetros generales de la app (Ajustes → Parámetros), con su clave.', {}, LECTURA, 'verParametros'],
  ['cambiar_parametro', 'Cambiar parámetro', 'Cambia un parámetro general (solo administrador). Los del conector de Claude solo se cambian en la web. Confirma antes.',
    { clave: z.string().min(1), valor: z.union([z.string(), z.number(), z.boolean()]) }, ESCRITURA, 'cambiarParametro'],
  ['reportar_avance', 'Reportar avance de actividad', 'Reporta el % de avance de una actividad de un proyecto tradicional. Confirma con la persona antes de reportar.',
    { proyecto, actividad: z.string().min(1).describe('Código EDT (1.2) o parte del nombre.'), avance_pct: z.number().min(0).max(100),
      comentario: z.string().optional(), motivo: z.string().optional().describe('Motivo del desfase, si la app lo pide.'),
      fecha: fecha('Fecha del avance (aaaa-mm-dd) si corresponde a otro día; no puede ser anterior al último reporte. Por defecto hoy.') }, ESCRITURA, 'reportarAvance',
    q => ({ proyecto: q.proyecto, actividad: q.actividad, avancePct: q.avance_pct, comentario: q.comentario, motivo: q.motivo, fecha: q.fecha })]
];

const INSTRUCCIONES = 'Conector de MyWay, el sistema de seguimiento de proyectos de la empresa (Scrum y Tradicional). ' +
  'Responde en español. Para saber cómo va un proyecto usa resumen_proyecto. Antes de registrar, mover o crear algo, muestra a la persona lo que vas a hacer y pide su confirmación. ' +
  'Si la app responde que falta el motivo del desfase, pregúntaselo a la persona usando las opciones que devuelve. ' +
  'Para registrar un proyecto que ya estaba en ejecución, un administrador activa carga_historica y luego se cargan con "fecha" los sprints, movimientos y avances en orden cronológico; al terminar se desactiva. ' +
  'La gestión de historias y sprints (editar, aprobar, crear, generar, iniciar, cerrar, asignar) es solo para el administrador o el líder del proyecto (campo "lider" de listar_proyectos). ' +
  'ELIMINAR, QUITAR o CERRAR UN PROYECTO: siempre pregúntale primero a la persona si está segura, nombrando exactamente qué se va a eliminar, y envía confirmar: true solo después de que responda que sí. Nunca lo envíes por tu cuenta.';

function crearServidorMcp(llamar) {
  const s = new McpServer({ name: 'myway', version: VERSION }, { instructions: INSTRUCCIONES });
  HERRAMIENTAS.forEach(([nombre, titulo, descripcion, esquema, anotaciones, accion, adaptar]) => {
    s.registerTool(nombre, { title: titulo, description: descripcion, inputSchema: esquema, annotations: Object.assign({ title: titulo }, anotaciones) }, async (args) => {
      try {
        const data = await llamar(accion, adaptar ? adaptar(args || {}) : (args || {}));
        return { content: [{ type: 'text', text: texto(data) }] };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: e.message }] };
      }
    });
  });
  return s;
}


module.exports = { crearServidorMcp };
