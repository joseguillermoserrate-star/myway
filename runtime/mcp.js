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
const proyecto = z.string().min(1).describe('Nombre (o parte del nombre) o código del proyecto, por ejemplo "SAI-WEB" o "PRY-0001".');
const PUNTOS = z.union([0, 1, 2, 3, 5, 8, 13, 21, 34].map(n => z.literal(n)));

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
    { proyecto, hice: z.string().min(3).describe('Qué hizo desde el último daily.'), hare: z.string().min(3).describe('Qué hará hoy.'),
      impedimento: z.string().optional().describe('Qué la bloquea, si algo la bloquea.'), motivo: z.string().optional().describe('Motivo del impedimento (por ejemplo "dependencia de sistemas").'),
      fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Solo para completar un daily atrasado (aaaa-mm-dd).') }, ESCRITURA, 'registrarDaily'],
  ['mover_historia', 'Mover historia de etapa', 'Mueve una historia del sprint en curso a otra etapa del tablero. Si se ejecuta con atraso, la app pide el motivo del desfase. Confirma con la persona antes de moverla.',
    { proyecto, historia: z.string().min(1), etapa: z.enum(['Planificado', 'En Progreso', 'Ejecutado', 'Observado']),
      comentario: z.string().optional().describe('Obligatorio para "Observado": qué se observó.'), motivo: z.string().optional().describe('Motivo del desfase, si la app lo pide.') }, ESCRITURA, 'moverHistoria'],
  ['crear_historia', 'Crear historia de usuario', 'Crea una historia en el backlog de un proyecto Scrum (si quien la crea no es el Product Owner, queda como borrador). Muestra la historia a la persona y confirma antes de crearla.',
    { proyecto, titulo: z.string().min(3), como: z.string().optional().describe('Tipo de usuario.'), quiero: z.string().optional(), para: z.string().optional(),
      criterios: z.string().optional().describe('Criterios de aceptación, uno por línea.'), puntos: PUNTOS.optional(),
      prioridad: z.enum(['Must', 'Should', 'Could', "Won't"]).optional(), codigo: z.string().optional() }, ESCRITURA, 'crearHistoria'],
  ['editar_historia', 'Editar historia de usuario', 'Cambia los datos de una historia existente de un proyecto Scrum. Solo para el administrador o el líder del proyecto. Envía únicamente los campos que cambian. Si la historia está en un sprint en curso y cambian los puntos, es un cambio de alcance y requiere justificación. Muestra los cambios a la persona y confirma antes de guardarlos.',
    { proyecto, historia: z.string().min(1).describe('Código (PB-06), id (HU-0001) o parte del título.'), titulo: z.string().min(3).optional(),
      como: z.string().optional().describe('Tipo de usuario.'), quiero: z.string().optional(), para: z.string().optional(),
      criterios: z.string().optional().describe('Criterios de aceptación, uno por línea (reemplaza los actuales).'), puntos: PUNTOS.optional(),
      prioridad: z.enum(['Must', 'Should', 'Could', "Won't"]).optional(), codigo: z.string().optional(),
      responsable: z.string().optional().describe('Correo o nombre de un miembro del proyecto; "nadie" para quitarlo.'),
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
  ['reportar_avance', 'Reportar avance de actividad', 'Reporta el % de avance de una actividad de un proyecto tradicional. Confirma con la persona antes de reportar.',
    { proyecto, actividad: z.string().min(1).describe('Código EDT (1.2) o parte del nombre.'), avance_pct: z.number().min(0).max(100),
      comentario: z.string().optional(), motivo: z.string().optional().describe('Motivo del desfase, si la app lo pide.') }, ESCRITURA, 'reportarAvance',
    q => ({ proyecto: q.proyecto, actividad: q.actividad, avancePct: q.avance_pct, comentario: q.comentario, motivo: q.motivo })]
];

const INSTRUCCIONES = 'Conector de MyWay, el sistema de seguimiento de proyectos de la empresa (Scrum y Tradicional). ' +
  'Responde en español. Para saber cómo va un proyecto usa resumen_proyecto. Antes de registrar, mover o crear algo, muestra a la persona lo que vas a hacer y pide su confirmación. ' +
  'Si la app responde que falta el motivo del desfase, pregúntaselo a la persona usando las opciones que devuelve. ' +
  'editar_historia, aprobar_historia, crear_sprint y asignar_a_sprint son solo para el administrador o el líder del proyecto (campo "lider" de listar_proyectos).';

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
