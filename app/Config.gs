/**
 * =====================================================================
 *  SEGUIMIENTO DE PROYECTOS (Scrum + Tradicional) — Configuración
 * =====================================================================
 *  Todas las constantes y el esquema de datos viven aquí. Si necesitas
 *  agregar una columna, agrégala AL FINAL de la lista "cols" de la tabla
 *  y vuelve a ejecutar setup(): las hojas existentes se completan sin
 *  perder datos.
 * =====================================================================
 */

const APP = {
  NOMBRE: 'MyWay',
  VERSION: '3.16.1',
  TZ: 'America/La_Paz',
  PROP_SPREADSHEET_ID: 'SPREADSHEET_ID',
  CACHE_SEG: 300, // 5 min para catálogos
  LOCK_MS: 20000
};

const TIPOS_PROYECTO = {
  SCRUM: 'SCRUM',
  TRADICIONAL: 'TRADICIONAL'
};

/** Flujo de 4 etapas definido por el usuario. */
const ESTADOS_HISTORIA = ['Planificado', 'En Progreso', 'Ejecutado', 'Observado'];
const ESTADO_HECHO = 'Ejecutado';

const ESTADOS_PROYECTO = ['Activo', 'Pausado', 'Cerrado', 'Archivado'];
const ESTADOS_SPRINT = ['Planificado', 'Activo', 'Cerrado'];
const ESTADOS_ACTIVIDAD = ['No iniciada', 'En curso', 'Finalizada', 'Suspendida'];
const ESTADOS_RIESGO = ['Abierto', 'En seguimiento', 'Ocurrió', 'Cerrado'];
const RESPUESTAS_RIESGO = ['Mitigar', 'Evitar', 'Transferir', 'Aceptar'];
const ESTADOS_INCIDENCIA = ['Abierta', 'En curso', 'Resuelta'];
const PRIORIDADES = ['Alta', 'Media', 'Baja'];
const RESULTADOS_CIERRE = ['Completado', 'Completado parcialmente', 'Cancelado'];
const PRIORIDAD_MOSCOW = ['Must', 'Should', 'Could', "Won't"];
const FIBONACCI = [0, 1, 2, 3, 5, 8, 13, 21, 34];
const TIPOS_EVENTO = { PLANNING: 'Planning', REVIEW: 'Review', RETRO: 'Retrospectiva', REFINAMIENTO: 'Refinamiento', DAILY: 'Daily' };
const ESTADOS_ACUERDO = ['Pendiente', 'Cumplido', 'Descartado'];

const ROLES_GLOBALES = ['Admin', 'Usuario'];

/**
 * Permisos asignables a los roles de proyecto (Ajustes → Roles y permisos).
 */
const PERMISOS = [
  { id: 'VER', corto: 'Ver', nombre: 'Ver el proyecto y sus dashboards' },
  { id: 'PROY_CONFIG', corto: 'Configurar', nombre: 'Configurar el proyecto (datos, fechas, umbrales)' },
  { id: 'PROY_EQUIPO', corto: 'Equipo y roles', nombre: 'Gestionar el equipo y cambiar roles' },
  { id: 'PLAN_EDITAR', corto: 'Editar plan', nombre: 'Editar el plan (cronograma / backlog)' },
  { id: 'LB_CONGELAR', corto: 'Línea base / solicitar cambio', nombre: 'Congelar línea base y solicitar cambios' },
  { id: 'CAMBIO_APROBAR', corto: 'Aprobar cambios', nombre: 'Aprobar cambios (bajo el umbral de escalamiento)' },
  { id: 'SPRINT_GESTIONAR', corto: 'Gestionar sprints', nombre: 'Planificar y cerrar sprints, registrar eventos' },
  { id: 'AVANCE_TODOS', corto: 'Avance de todos', nombre: 'Reportar avance / mover tarjetas de cualquiera' },
  { id: 'AVANCE_PROPIO', corto: 'Avance propio', nombre: 'Reportar avance / mover sus propias tareas' },
  { id: 'DAILY', corto: 'Daily', nombre: 'Registrar su daily' }
];

/** Roles iniciales (editables). tipoProyecto: SCRUM | TRADICIONAL | AMBOS */
const ROLES_INICIALES = [
  ['Product Owner', 'SCRUM', 'VER,PROY_CONFIG,PROY_EQUIPO,PLAN_EDITAR,LB_CONGELAR,CAMBIO_APROBAR,SPRINT_GESTIONAR,AVANCE_TODOS,DAILY', 'Responsable del producto y del backlog'],
  ['Scrum Master', 'SCRUM', 'VER,PROY_CONFIG,PROY_EQUIPO,LB_CONGELAR,SPRINT_GESTIONAR,AVANCE_TODOS,DAILY', 'Facilita el proceso y los eventos'],
  ['Jefe de Proyecto', 'TRADICIONAL', 'VER,PROY_CONFIG,PROY_EQUIPO,PLAN_EDITAR,LB_CONGELAR,CAMBIO_APROBAR,AVANCE_TODOS', 'Responsable del cronograma y la línea base'],
  ['Equipo', 'AMBOS', 'VER,AVANCE_PROPIO,DAILY', 'Ejecuta el trabajo y reporta su avance'],
  ['Stakeholder', 'AMBOS', 'VER', 'Solo lectura']
];

/** Parámetros generales (Ajustes → Parámetros). */
const AJUSTES_DEF = [
  { clave: 'avance.respetarPredecesoras', grupo: 'Avance', tipo: 'bool', defecto: true, nombre: 'No permitir avanzar una actividad mientras sus predecesoras no terminen (se puede adelantar si no tiene dependencias)' },
  { clave: 'escalamiento.dias', grupo: 'Gestión de cambios', tipo: 'number', defecto: 5, nombre: 'Escalar si la fecha fin se mueve más de (días hábiles)', min: 0 },
  { clave: 'escalamiento.pct', grupo: 'Gestión de cambios', tipo: 'pct', defecto: 0.10, nombre: 'o si se mueve más del (% de la duración del proyecto)', min: 0 },
  { clave: 'escalamiento.solicitanteAprueba', grupo: 'Gestión de cambios', tipo: 'bool', defecto: false, nombre: 'Permitir que quien solicita un cambio escalado también lo apruebe' },
  { clave: 'semaforo.amarillo', grupo: 'Valores por defecto de proyectos', tipo: 'pct', defecto: 0.10, nombre: 'Umbral amarillo de desfase' },
  { clave: 'semaforo.rojo', grupo: 'Valores por defecto de proyectos', tipo: 'pct', defecto: 0.20, nombre: 'Umbral rojo de desfase' },
  { clave: 'proyecto.diasHabiles', grupo: 'Valores por defecto de proyectos', tipo: 'dias', defecto: '1,2,3,4,5', nombre: 'Días hábiles' },
  { clave: 'scrum.duracionSprint', grupo: 'Valores por defecto de proyectos', tipo: 'number', defecto: 5, nombre: 'Duración del sprint (días hábiles)', min: 1 },
  { clave: 'daily.horaAvisoSM', grupo: 'Daily', tipo: 'hora', defecto: 15, nombre: 'Aviso al grupo del proyecto con quiénes no registraron su daily (hora)' },
  { clave: 'daily.diasTardio', grupo: 'Daily', tipo: 'number', defecto: 1, nombre: 'Días hábiles permitidos para registro tardío', min: 0 },
  { clave: 'daily.diasNoHabiles', grupo: 'Daily', tipo: 'bool', defecto: false, nombre: 'Permitir registrar el daily en fines de semana y feriados (opcional: no cuenta para el cumplimiento)' },
  { clave: 'historia.puntosMax', grupo: 'Historias de usuario', tipo: 'number', defecto: 13, nombre: 'Sugerir dividir historias mayores a (puntos)', min: 1 },
  { clave: 'historia.diasRetroactivos', grupo: 'Historias de usuario', tipo: 'number', defecto: 2, nombre: 'Días hábiles hacia atrás para registrar la fecha real en que se ejecutó una historia (fuera de la carga histórica)', min: 0 },
  { clave: 'scrum.aceptacionPO', grupo: 'Historias de usuario', tipo: 'bool', defecto: false, nombre: 'La velocidad solo cuenta las historias ejecutadas que el Product Owner aceptó (las no aceptadas pasan al siguiente sprint)' },
  { clave: 'acuerdos.recordatorio', grupo: 'Acuerdos', tipo: 'bool', defecto: true, nombre: 'Avisar por el grupo del proyecto (Telegram o Google Chat) los acuerdos que vencen hoy o mañana y los vencidos' },
  { clave: 'acuerdos.horaAviso', grupo: 'Acuerdos', tipo: 'hora', defecto: 9, nombre: 'Hora del aviso de acuerdos' },
  { clave: 'avisos.correo', grupo: 'Avisos', tipo: 'bool', defecto: true, nombre: 'Enviar avisos por correo. Encendido: cada persona recibe como máximo un correo al día con sus pendientes. Apagado: no se envía ningún correo de avisos; todo se ve en la app y en el grupo de Telegram del proyecto' },
  { clave: 'avisos.semaforo', grupo: 'Avisos', tipo: 'bool', defecto: true, nombre: 'Avisar al grupo de Telegram o Google Chat del proyecto cuando su semáforo cambia de color (un mensaje, solo cuando cambia)' },
  { clave: 'avisos.horaResumen', grupo: 'Avisos', tipo: 'hora', defecto: 8, nombre: 'Hora del correo diario (de lunes a viernes)' },
  { clave: 'seguridad.dominios', grupo: 'Seguridad', tipo: 'texto', defecto: '', nombre: 'Dominios de correo permitidos para usuarios (separados por coma; vacío = cualquiera)' },
  { clave: 'conector.activo', grupo: 'Conector de Claude', tipo: 'bool', defecto: false, nombre: 'Permitir que cada usuario conecte su Claude a sus proyectos' },
  { clave: 'conector.url', grupo: 'Conector de Claude', tipo: 'texto', defecto: '', nombre: 'Dirección del servidor conector (Coolify), por ejemplo https://mcp.tuempresa.com' },
  { clave: 'conector.diasVigencia', grupo: 'Conector de Claude', tipo: 'number', defecto: 180, nombre: 'Días de vigencia de cada llave personal', min: 1 },
  { clave: 'notif.reporteSemanal', grupo: 'Notificaciones', tipo: 'bool', defecto: true, nombre: 'Enviar reporte ejecutivo semanal a responsables de área' }
];

/** Días ISO: 1 = lunes … 7 = domingo. */
const DIAS_SEMANA = [
  { n: 1, nombre: 'Lunes' }, { n: 2, nombre: 'Martes' }, { n: 3, nombre: 'Miércoles' },
  { n: 4, nombre: 'Jueves' }, { n: 5, nombre: 'Viernes' }, { n: 6, nombre: 'Sábado' },
  { n: 7, nombre: 'Domingo' }
];

/** Áreas iniciales (editables en Administración → Áreas). */
const AREAS_INICIALES = ['Inteligencia de Negocios', 'Sistemas', 'Comercial'];

const MOTIVOS_INICIALES = [
  ['DEP', 'Dependencia de Sistemas o de terceros', 'Externo'],
  ['REQ', 'Cambio de requerimiento', 'Alcance'],
  ['EST', 'Subestimación del esfuerzo', 'Planificación'],
  ['TEC', 'Impedimento técnico', 'Técnico'],
  ['REC', 'Ausencia o falta de recursos', 'Recursos'],
  ['DAT', 'Problemas de datos o infraestructura', 'Técnico'],
  ['URG', 'Urgencia externa priorizada', 'Prioridad'],
  ['VAL', 'Espera de validación del usuario', 'Externo']
];

/**
 * Esquema de tablas.
 *  type: string | number | bool | date (yyyy-MM-dd) | datetime (ISO)
 *  prefix: prefijo del ID autogenerado (null = la tabla usa "key" natural)
 */
const SCHEMA = {
  // ---------------------------------------------------------- Configuración
  Usuarios: {
    key: 'email', prefix: null, cache: true,
    cols: [
      ['email', 'string'], ['nombre', 'string'], ['rolGlobal', 'string'],
      ['area', 'string'], ['activo', 'bool'], ['creado', 'datetime'],
      ['ausenteDesde', 'date'], ['ausenteHasta', 'date']
    ]
  },
  Proyectos: {
    key: 'id', prefix: 'PRY',
    cols: [
      ['id', 'string'], ['tipo', 'string'], ['nombre', 'string'], ['descripcion', 'string'],
      ['objetivo', 'string'], ['responsableEmail', 'string'], ['facilitadorEmail', 'string'],
      ['fechaInicio', 'date'], ['fechaFinPlan', 'date'], ['diasHabiles', 'string'],
      ['usaFeriados', 'bool'], ['duracionSprintDias', 'number'],
      ['umbralAmarillo', 'number'], ['umbralRojo', 'number'], ['estado', 'string'],
      ['lineaBaseVigente', 'string'], ['creadoPor', 'string'], ['creado', 'datetime'],
      ['actualizado', 'datetime'], ['areaId', 'string'],
      ['escalamientoDias', 'number'], ['escalamientoPct', 'number'],
      ['modRiesgos', 'bool'], ['modCostos', 'bool'], ['moneda', 'string'], ['presupuestoTotal', 'number'],
      ['rolesUsuario', 'string'], ['chatWebhook', 'string'], ['telegramChatId', 'string'],
      ['cargaHistorica', 'bool']
    ]
  },
  Areas: {
    key: 'id', prefix: 'ARE', cache: true,
    cols: [
      ['id', 'string'], ['nombre', 'string'], ['responsableEmail', 'string'],
      ['orden', 'number'], ['activo', 'bool']
    ]
  },
  Miembros: {
    key: 'id', prefix: 'MIE',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['email', 'string'],
      ['rolProyecto', 'string'], ['dedicacionPct', 'number'], ['activo', 'bool'],
      ['creado', 'datetime']
    ]
  },
  AreaAprobadores: {
    key: 'id', prefix: 'AAP', cache: true,
    cols: [
      ['id', 'string'], ['areaId', 'string'], ['email', 'string'], ['tipo', 'string'],
      ['activo', 'bool'], ['creado', 'datetime']
    ]
  },
  Roles: {
    key: 'id', prefix: 'ROL', cache: true,
    cols: [
      ['id', 'string'], ['nombre', 'string'], ['tipoProyecto', 'string'], ['permisos', 'string'],
      ['descripcion', 'string'], ['esSistema', 'bool'], ['orden', 'number'], ['activo', 'bool']
    ]
  },
  Ajustes: {
    key: 'clave', prefix: null, cache: true,
    cols: [
      ['clave', 'string'], ['valor', 'string'], ['actualizadoPor', 'string'], ['actualizado', 'datetime']
    ]
  },
  Feriados: {
    key: 'id', prefix: 'FER', cache: true,
    cols: [
      ['id', 'string'], ['fecha', 'date'], ['descripcion', 'string'],
      ['alcance', 'string'], ['proyectoId', 'string'], ['activo', 'bool']
    ]
  },
  Motivos: {
    key: 'id', prefix: 'MOT', cache: true,
    cols: [
      ['id', 'string'], ['codigo', 'string'], ['motivo', 'string'],
      ['categoria', 'string'], ['activo', 'bool']
    ]
  },

  // ---------------------------------------------------------- Scrum
  Epicas: {
    key: 'id', prefix: 'EPI',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['nombre', 'string'],
      ['descripcion', 'string'], ['orden', 'number'], ['estado', 'string'],
      ['creado', 'datetime']
    ]
  },
  Historias: {
    key: 'id', prefix: 'HU',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['epicaId', 'string'], ['titulo', 'string'],
      ['como', 'string'], ['quiero', 'string'], ['para', 'string'], ['criterios', 'string'],
      ['prioridad', 'string'], ['orden', 'number'], ['puntos', 'number'],
      ['responsableEmail', 'string'], ['release', 'string'], ['estado', 'string'],
      ['sprintId', 'string'], ['fechaInicioPlan', 'date'], ['fechaFinPlan', 'date'],
      ['fechaEjecutado', 'date'], ['origen', 'string'], ['vecesArrastrada', 'number'],
      ['trelloId', 'string'], ['creadoPor', 'string'], ['creado', 'datetime'],
      ['actualizado', 'datetime'], ['aprobada', 'bool'], ['aprobadaPor', 'string'], ['codigo', 'string'],
      ['observacion', 'string'], ['fechaEstado', 'datetime'],
      ['aceptada', 'bool'], ['aceptadaPor', 'string'], ['fechaAceptada', 'date']
    ]
  },
  Tareas: {
    key: 'id', prefix: 'TAR',
    cols: [
      ['id', 'string'], ['historiaId', 'string'], ['proyectoId', 'string'],
      ['descripcion', 'string'], ['responsableEmail', 'string'], ['horasEstimadas', 'number'],
      ['horasRestantes', 'number'], ['hecha', 'bool'], ['creado', 'datetime'],
      ['actualizado', 'datetime'], ['responsable2Email', 'string'], ['fechaPlan', 'date'], ['fechaHecha', 'date']
    ]
  },
  Sprints: {
    key: 'id', prefix: 'SPR',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['numero', 'number'], ['nombre', 'string'],
      ['objetivo', 'string'], ['fechaInicio', 'date'], ['fechaFin', 'date'],
      ['estado', 'string'], ['puntosComprometidos', 'number'], ['puntosCompletados', 'number'],
      ['retrospectiva', 'string'], ['cerradoPor', 'string'], ['fechaCierre', 'datetime'],
      ['creado', 'datetime'], ['actualizado', 'datetime'], ['fechaInicioReal', 'date'],
      ['fechaFinReal', 'date'], ['historico', 'bool']
    ]
  },
  SprintHistorias: {
    key: 'id', prefix: 'SH',
    cols: [
      ['id', 'string'], ['sprintId', 'string'], ['historiaId', 'string'],
      ['proyectoId', 'string'], ['puntos', 'number'], ['tipo', 'string'],
      ['resultado', 'string'], ['fecha', 'date'], ['fechaSalida', 'date']
    ]
  },
  Capacidad: {
    key: 'id', prefix: 'CAP',
    cols: [
      ['id', 'string'], ['sprintId', 'string'], ['proyectoId', 'string'], ['email', 'string'],
      ['diasDisponibles', 'number'], ['horasDia', 'number']
    ]
  },
  Daily: {
    key: 'id', prefix: 'DLY',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['sprintId', 'string'], ['fecha', 'date'],
      ['email', 'string'], ['hice', 'string'], ['hare', 'string'],
      ['tieneImpedimento', 'bool'], ['impedimento', 'string'], ['motivoId', 'string'],
      ['resuelto', 'bool'], ['creado', 'datetime'], ['tardio', 'bool'], ['incidenciaId', 'string'],
      ['actualizado', 'datetime'], ['tareasHice', 'string'], ['tareasHare', 'string'], ['historiaBloqueoId', 'string']
    ]
  },
  MovimientosHistoria: {
    key: 'id', prefix: 'MOV',
    cols: [
      ['id', 'string'], ['historiaId', 'string'], ['proyectoId', 'string'], ['sprintId', 'string'],
      ['fecha', 'date'], ['de', 'string'], ['a', 'string'], ['puntos', 'number'], ['motivoId', 'string'],
      ['comentario', 'string'], ['email', 'string'], ['creado', 'datetime'],
      ['historico', 'bool']
    ]
  },
  EventosScrum: {
    key: 'id', prefix: 'EVT',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['tipo', 'string'], ['fecha', 'date'], ['sprintIds', 'string'],
      ['realizado', 'bool'], ['duracionMin', 'number'], ['asistentes', 'string'], ['bien', 'string'],
      ['mejorar', 'string'], ['acta', 'string'], ['email', 'string'], ['creado', 'datetime'], ['actualizado', 'datetime']
    ]
  },
  Acuerdos: {
    key: 'id', prefix: 'ACU',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['eventoId', 'string'], ['descripcion', 'string'],
      ['responsableEmail', 'string'], ['fechaLimite', 'date'], ['estado', 'string'], ['fechaCumplido', 'date'],
      ['creado', 'datetime'], ['actualizado', 'datetime'], ['avisado', 'date']
    ]
  },

  // ---------------------------------------------------------- Tradicional
  Fases: {
    key: 'id', prefix: 'FAS',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['codigoEdt', 'string'],
      ['nombre', 'string'], ['orden', 'number']
    ]
  },
  Actividades: {
    key: 'id', prefix: 'ACT',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['faseId', 'string'], ['codigoEdt', 'string'],
      ['nombre', 'string'], ['responsableEmail', 'string'], ['fechaInicioPlan', 'date'],
      ['fechaFinPlan', 'date'], ['pesoManual', 'number'], ['esHito', 'bool'],
      ['predecesoras', 'string'], ['avanceReal', 'number'], ['fechaInicioReal', 'date'],
      ['fechaFinReal', 'date'], ['estado', 'string'], ['origen', 'string'],
      ['orden', 'number'], ['creado', 'datetime'], ['actualizado', 'datetime'],
      ['presupuesto', 'number'], ['coResponsables', 'string']
    ]
  },
  PendientesActividad: {
    key: 'id', prefix: 'PEN',
    cols: [
      ['id', 'string'], ['actividadId', 'string'], ['proyectoId', 'string'], ['descripcion', 'string'],
      ['responsableEmail', 'string'], ['hecha', 'bool'], ['fechaHecha', 'date'], ['orden', 'number'],
      ['creado', 'datetime'], ['actualizado', 'datetime']
    ]
  },
  Adjuntos: {
    key: 'id', prefix: 'ADJ',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['itemTipo', 'string'], ['itemId', 'string'],
      ['tipo', 'string'], ['nombre', 'string'], ['url', 'string'], ['archivo', 'string'],
      ['mime', 'string'], ['tamano', 'number'], ['nota', 'string'], ['email', 'string'], ['creado', 'datetime']
    ]
  },
  AvanceActividades: {
    key: 'id', prefix: 'AVA',
    cols: [
      ['id', 'string'], ['actividadId', 'string'], ['proyectoId', 'string'], ['fecha', 'date'],
      ['avancePct', 'number'], ['comentario', 'string'], ['email', 'string'],
      ['creado', 'datetime'], ['historico', 'bool']
    ]
  },

  // ---------------------------------------------------------- Común: línea base y desfases
  LineaBaseVersiones: {
    key: 'id', prefix: 'LBV',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['version', 'number'], ['fecha', 'datetime'],
      ['tipoCambio', 'string'], ['justificacion', 'string'], ['solicitadoPor', 'string'],
      ['aprobadoPor', 'string'], ['estado', 'string'], ['fechaFinPlan', 'date'],
      ['totalUnidades', 'number'], ['diasImpacto', 'number'], ['escalado', 'bool'],
      ['fechaDecision', 'datetime'], ['comentarioDecision', 'string'], ['diferidaHasta', 'date'],
      ['fechaVigencia', 'date']
    ]
  },
  LineaBaseDetalle: {
    key: 'id', prefix: 'LBD',
    cols: [
      ['id', 'string'], ['versionId', 'string'], ['proyectoId', 'string'],
      ['itemTipo', 'string'], ['itemId', 'string'], ['unidades', 'number'],
      ['fechaInicioPlan', 'date'], ['fechaFinPlan', 'date'], ['presupuesto', 'number']
    ]
  },
  Desfases: {
    key: 'id', prefix: 'DES',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['itemTipo', 'string'], ['itemId', 'string'],
      ['sprintId', 'string'], ['motivoId', 'string'], ['diasImpacto', 'number'],
      ['unidadesImpacto', 'number'], ['descripcion', 'string'], ['email', 'string'],
      ['fecha', 'date']
    ]
  },
  CambiosAlcance: {
    key: 'id', prefix: 'CAM',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['sprintId', 'string'], ['itemTipo', 'string'],
      ['itemId', 'string'], ['tipo', 'string'], ['unidadesDelta', 'number'],
      ['diasImpacto', 'number'], ['justificacion', 'string'], ['versionId', 'string'],
      ['email', 'string'], ['fecha', 'datetime']
    ]
  },
  Snapshots: {
    key: 'id', prefix: 'SNP',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['fecha', 'date'], ['planAcum', 'number'],
      ['realAcum', 'number'], ['enCursoAcum', 'number'], ['totalLB', 'number'],
      ['versionId', 'string'], ['fechaFinProyectada', 'date']
    ]
  },

  // ---------------------------------------------------------- Módulos opcionales (PMBOK)
  Riesgos: {
    key: 'id', prefix: 'RSG',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['titulo', 'string'], ['descripcion', 'string'],
      ['probabilidad', 'number'], ['impacto', 'number'], ['responsableEmail', 'string'],
      ['respuesta', 'string'], ['plan', 'string'], ['fechaRevision', 'date'], ['estado', 'string'],
      ['incidenciaId', 'string'], ['creadoPor', 'string'], ['creado', 'datetime'], ['actualizado', 'datetime']
    ]
  },
  Incidencias: {
    key: 'id', prefix: 'INC',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['titulo', 'string'], ['descripcion', 'string'],
      ['motivoId', 'string'], ['itemId', 'string'], ['responsableEmail', 'string'], ['prioridad', 'string'],
      ['fechaLimite', 'date'], ['estado', 'string'], ['resolucion', 'string'], ['origen', 'string'],
      ['riesgoId', 'string'], ['fechaResuelta', 'date'], ['creadoPor', 'string'], ['creado', 'datetime'],
      ['actualizado', 'datetime']
    ]
  },
  Gastos: {
    key: 'id', prefix: 'GAS',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['actividadId', 'string'], ['fecha', 'date'],
      ['monto', 'number'], ['descripcion', 'string'], ['comprobante', 'string'], ['email', 'string'],
      ['creado', 'datetime']
    ]
  },
  Lecciones: {
    key: 'id', prefix: 'LEC',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['tipo', 'string'], ['descripcion', 'string'],
      ['recomendacion', 'string'], ['categoria', 'string'], ['email', 'string'], ['creado', 'datetime']
    ]
  },
  Cierres: {
    key: 'id', prefix: 'CIE',
    cols: [
      ['id', 'string'], ['proyectoId', 'string'], ['fecha', 'date'], ['resultado', 'string'],
      ['entregablesAceptados', 'bool'], ['aceptadoPor', 'string'], ['resumen', 'string'],
      ['avanceFinal', 'number'], ['spiFinal', 'number'], ['cpiFinal', 'number'], ['diasAtraso', 'number'],
      ['cambiosAprobados', 'number'], ['costoFinal', 'number'], ['email', 'string'], ['creado', 'datetime']
    ]
  },

  // ---------------------------------------------------------- Integraciones
  LlavesConector: {
    key: 'id', prefix: 'LLV',
    cols: [
      ['id', 'string'], ['email', 'string'], ['nombre', 'string'], ['prefijo', 'string'], ['hash', 'string'],
      ['creado', 'datetime'], ['vence', 'date'], ['ultimoUso', 'datetime'], ['usos', 'number'], ['activo', 'bool']
    ]
  },

  // ---------------------------------------------------------- Control
  Auditoria: {
    key: null, prefix: null, appendOnly: true,
    cols: [
      ['fecha', 'datetime'], ['email', 'string'], ['tabla', 'string'], ['registroId', 'string'],
      ['accion', 'string'], ['campo', 'string'], ['antes', 'string'], ['despues', 'string']
    ]
  },
  AvisosCorreo: {
    key: 'email', prefix: null,
    cols: [['email', 'string'], ['token', 'string'], ['silenciados', 'string'], ['actualizado', 'datetime']]
  },
  Notificaciones: {
    key: null, prefix: null, appendOnly: true,
    cols: [
      ['fecha', 'datetime'], ['tipo', 'string'], ['destinatarios', 'string'],
      ['asunto', 'string'], ['estado', 'string']
    ]
  }
};

/** Tablas que NO se auditan (alto volumen o ya son bitácoras). */
const SIN_AUDITORIA = ['Auditoria', 'Notificaciones', 'Snapshots', 'MovimientosHistoria'];
