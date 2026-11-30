'use strict';
/* Prueba de las herramientas de gestión del conector de Claude (MCP), de punta a punta. */
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { iniciar, crearApp } = require('../server');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'myway-con-'));
const ADMIN = 'admin@empresa.com', CLAVE = 'ClaveInicial#2026';
let n = 0; const ok = m => console.log('  ✓', m, ++n && '');
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });

(async () => {
  const ctx = iniciar({ datos: DIR, admin: ADMIN, claveInicial: CLAVE, url: 'https://myway.test', correo: () => {} });
  const s = await new Promise(r => { const x = crearApp(ctx).listen(0, () => r(x)); });
  const base = 'http://127.0.0.1:' + s.address().port;
  let cookie = '';
  const web = async (ruta, o = {}) => {
    const r = await fetch(base + ruta, Object.assign({ redirect: 'manual' }, o, { headers: Object.assign({ cookie }, o.headers || {}) }));
    (r.headers.getSetCookie() || []).forEach(c => { const v = c.split(';')[0]; if (v.startsWith('myway_s=')) cookie = v; });
    return r;
  };
  const form = (ruta, d) => web(ruta, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(d).toString() });
  const api = async (accion, payload) => (await web('/api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MyWay': '1' }, body: JSON.stringify({ accion, payload }) })).json();
  await form('/ingresar', { email: ADMIN, clave: CLAVE });
  await form('/cuenta', { actual: CLAVE, clave: 'NuevaClave#2026!', clave2: 'NuevaClave#2026!' });
  await api('saveAjustes', { valores: { 'conector.activo': true } });
  const nuevaLlave = async () => (JSON.stringify((await api('conectorCrearLlave', { nombre: 't' + Date.now() })).data).match(/spk_[0-9a-f]{64}/) || [])[0];
  let llave = await nuevaLlave();
  let id = 0;
  const T = async (name, args = {}) => {
    if (id && id % 50 === 0) llave = await nuevaLlave(); // el servidor limita a 60 llamadas por minuto y llave
    const x = await fetch(base + '/mcp/' + llave, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
    if (x.error) throw new Error(name + ': ' + JSON.stringify(x.error));
    return { error: !!x.result.isError, texto: x.result.content[0].text };
  };
  const bien = async (name, args, re) => { const t = await T(name, args); assert(!t.error && (!re || re.test(t.texto)), name + ' → ' + t.texto); return t.texto; };
  const mal = async (name, args, re) => { const t = await T(name, args); assert(t.error && (!re || re.test(t.texto)), name + ' (debía fallar) → ' + t.texto); return t.texto; };

  const lista = await fetch(base + '/mcp/' + llave, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }).then(r => r.json());
  const nombres = lista.result.tools.map(t => t.name);
  assert(nombres.length >= 60 && !nombres.some(x => /llave|excel/.test(x)), nombres.join(',')); ok(nombres.length + ' herramientas, sin llaves ni Excel');
  assert(lista.result.tools.filter(t => t.annotations.destructiveHint).every(t => t.inputSchema.properties.confirmar)); ok('las que eliminan piden confirmar');

  // ---------------- administración
  await bien('gestionar_usuario', { accion: 'crear', usuario: 'ana@empresa.com', nombre: 'Ana Pérez', area: 'BI' }, /creado/); ok('crear usuario');
  await bien('gestionar_usuario', { accion: 'crear', usuario: 'luis@empresa.com', nombre: 'Luis Rojas' });
  await bien('gestionar_usuario', { accion: 'editar', usuario: 'Ana', area: 'Inteligencia de Negocios' }, /actualizado/); ok('editar usuario conserva datos');
  assert((await bien('ver_usuarios')).includes('Inteligencia de Negocios'));
  await bien('gestionar_feriado', { accion: 'generar', anio: 2027 }, /agregaron \d+/); ok('generar feriados');
  await bien('gestionar_motivo', { accion: 'crear', codigo: 'CLI', nombre: 'Demora del cliente', categoria: 'Externo' }, /creado/); ok('crear motivo');
  await bien('gestionar_area', { accion: 'crear', nombre: 'Ventas Norte', responsable: 'Ana' }, /creada/);
  await bien('gestionar_area', { accion: 'agregar_aprobador', area: 'Ventas Norte', persona: 'Luis', tipo_aprobador: 'Suplente' }, /suplente/);
  assert(/requiereConfirmacion/.test(await bien('gestionar_area', { accion: 'quitar_aprobador', area: 'Ventas Norte', persona: 'Luis' })));
  assert((await bien('ver_areas')).includes('Luis Rojas')); ok('quitar aprobador sin confirmar no hace nada');
  await bien('gestionar_area', { accion: 'quitar_aprobador', area: 'Ventas Norte', persona: 'Luis', confirmar: true }, /ya no aprueba/); ok('quitar aprobador con confirmación');
  await bien('gestionar_rol', { accion: 'crear', nombre: 'Analista', tipo_proyecto: 'Ambos', permisos: ['Ver', 'Daily', 'Avance propio'] }, /creado/); ok('crear rol');
  await bien('gestionar_rol', { accion: 'editar', rol: 'Analista', descripcion: 'Analiza datos' }, /actualizado/);
  assert(/Analista .*Avance propio/.test(await bien('ver_roles')));
  await bien('gestionar_motivo', { accion: 'editar', motivo: 'CLI', categoria: 'Cliente' }, /actualizado/);
  assert(/CLI · Demora del cliente · Cliente/.test(await bien('ver_motivos')));
  await bien('gestionar_feriado', { accion: 'crear', fecha: '2027-03-15', descripcion: 'Aniversario de la empresa' }, /registrado/);
  await bien('gestionar_feriado', { accion: 'desactivar', feriado: 'Aniversario' }, /desactivado/);
  assert(/Aniversario de la empresa .*inactivo/.test(await bien('ver_feriados', { anio: 2027 }))); ok('editar roles, motivos y feriados');
  await bien('cambiar_parametro', { clave: 'historia.puntosMax', valor: 8 }, /actualizado/);
  assert(/historia.puntosMax = 8/.test(await bien('ver_parametros')) && !/conector\./.test(await bien('ver_parametros')));
  await mal('cambiar_parametro', { clave: 'conector.activo', valor: false }, /solo se cambian desde la web/); ok('parámetros generales sí, del conector no');

  // ---------------- proyecto Scrum
  const crea = await bien('guardar_proyecto', { tipo: 'Scrum', nombre: 'CRM Demo', inicio: hoy, fin: '2027-03-31', area: 'Ventas Norte', duracion_sprint: 5 }, /creado/);
  const pid = crea.match(/PRY-\d+/)[0]; ok('crear proyecto Scrum');
  await bien('gestionar_miembro', { proyecto: pid, accion: 'agregar', persona: 'Ana', rol: 'Equipo' }, /Equipo/);
  await bien('gestionar_miembro', { proyecto: pid, accion: 'agregar', persona: 'Luis', rol: 'Analista' }, /Analista/); ok('agregar miembros');
  await bien('guardar_proyecto', { proyecto: pid, objetivo: 'Ordenar el CRM', mod_riesgos: true, mod_costos: true, presupuesto: 10000 }, /actualizado/);
  assert((await bien('ver_proyecto', { proyecto: pid })).includes('Ordenar el CRM')); ok('editar proyecto conserva lo demás');

  await bien('gestionar_epica', { proyecto: pid, accion: 'crear', nombre: 'Reportes' }, /creada/);
  await bien('crear_historia', { proyecto: pid, titulo: 'Reporte de ventas', puntos: 3, criterios: 'Se descarga', epica: 'Reportes' });
  await bien('crear_historia', { proyecto: pid, titulo: 'Filtro por fecha', puntos: 2, criterios: 'Filtra' });
  await bien('crear_historia', { proyecto: pid, titulo: 'Historia de prueba' });
  assert(/requiereConfirmacion/.test(await bien('gestionar_epica', { proyecto: pid, accion: 'eliminar', epica: 'Reportes' })));
  await mal('gestionar_epica', { proyecto: pid, accion: 'eliminar', epica: 'Reportes', confirmar: true }, /tiene 1 historia/); ok('épicas (y no borra una épica con historias)');
  await bien('mover_en_backlog', { proyecto: pid, historia: 'Filtro', posicion: 1 }, /posición 1/); ok('cambiar prioridad en backlog');
  await bien('gestionar_tarea', { proyecto: pid, historia: 'Reporte de ventas', accion: 'crear', descripcion: 'Armar consulta' });
  await bien('gestionar_tarea', { proyecto: pid, historia: 'Reporte de ventas', accion: 'crear', descripcion: 'Diseñar tabla' });
  await bien('gestionar_tarea', { proyecto: pid, historia: 'Reporte de ventas', accion: 'completar', tarea: '1' }, /hecha/);
  assert(/requiereConfirmacion/.test(await bien('gestionar_tarea', { proyecto: pid, historia: 'Reporte de ventas', accion: 'eliminar', tarea: 'Diseñar' })));
  await bien('gestionar_tarea', { proyecto: pid, historia: 'Reporte de ventas', accion: 'eliminar', tarea: 'Diseñar', confirmar: true }, /eliminada/);
  const vh = await bien('ver_historia', { proyecto: pid, historia: 'Reporte de ventas' });
  assert(vh.includes('[x] Armar consulta') && !vh.includes('Diseñar'), vh); ok('tareas: crear, completar, eliminar con confirmación');
  const pregunta = await bien('eliminar_historia', { proyecto: pid, historia: 'Historia de prueba' }, /Seguro/);
  assert(/NO se hizo ningún cambio/.test(pregunta));
  assert((await bien('ver_backlog', { proyecto: pid })).includes('Historia de prueba')); ok('eliminar sin confirmar solo pregunta');
  await bien('eliminar_historia', { proyecto: pid, historia: 'Historia de prueba', confirmar: true }, /eliminada/);
  assert(!(await bien('ver_backlog', { proyecto: pid })).includes('Historia de prueba')); ok('eliminar con confirmación');

  await bien('crear_sprint', { proyecto: pid }, /Sprint 1 creado/);
  await bien('editar_sprint', { proyecto: pid, sprint: '1', objetivo: 'Primer reporte' }, /Objetivo: Primer reporte/); ok('editar sprint');
  await bien('asignar_a_sprint', { proyecto: pid, historia: 'Reporte de ventas', sprint: '1' });
  await bien('asignar_a_sprint', { proyecto: pid, historia: 'Filtro por fecha', sprint: '1' });
  await bien('capacidad_sprint', { proyecto: pid, sprint: '1', capacidad: [{ persona: 'Ana', dias: 4 }] }, /Ana Pérez 4/); ok('capacidad del sprint');
  await bien('iniciar_sprint', { proyecto: pid }, /iniciado con 5 puntos/); ok('iniciar sprint');
  await bien('registrar_daily', { proyecto: pid, hice: 'Revisé requisitos', hare: 'Armar la consulta', impedimento: 'Falta acceso a la base' });
  await bien('marcar_reunion_daily', { proyecto: pid, nota: 'Corta' }, /realizada/);
  await bien('gestionar_impedimento', { proyecto: pid, impedimento: 'acceso', accion: 'resolver' }, /resuelto/);
  await mal('gestionar_impedimento', { proyecto: pid, impedimento: 'acceso', accion: 'resolver' }, /No encontré/); ok('daily: reunión e impedimentos');
  await bien('mover_historia', { proyecto: pid, historia: 'Reporte de ventas', etapa: 'Ejecutado' });
  const sinMotivo = await bien('cerrar_sprint', { proyecto: pid }, /requiereMotivo/);
  assert(sinMotivo.includes('Filtro por fecha') && sinMotivo.includes('Demora del cliente')); ok('cerrar sprint pide motivo de lo no terminado');
  await bien('registrar_evento', { proyecto: pid, tipo: 'Retrospectiva', bien: 'Buena coordinación', mejorar: 'Estimar mejor',
    acuerdos: [{ descripcion: 'Revisar estimaciones en la planning', responsable: 'Ana' }] }, /Retrospectiva .* 1 acuerdo/); ok('registrar retro con acuerdo');
  await bien('actualizar_acuerdo', { proyecto: pid, acuerdo: 'estimaciones', estado: 'Cumplido' }, /Cumplido/); ok('actualizar acuerdo');
  await bien('cerrar_sprint', { proyecto: pid, motivo: 'Subestimación' }, /cerrado con 3 de 5.*1 historia\(s\) pasan a Sprint 2/); ok('cerrar sprint con motivo');
  assert(/Sprint 2 · Planificado/.test(await bien('ver_sprints', { proyecto: pid }))); ok('ver sprints');
  await bien('generar_sprints', { proyecto: pid, hasta: '2027-01-29' }, /Se crearon \d+ sprint/); ok('generar sprints');
  await bien('importar_trello', { proyecto: pid, tarjetas: [{ titulo: 'Tablero de cobranza', puntos: 5, sprint: 2, etapa: 'En Progreso', epica: 'Cobranza', tareas: ['Definir KPIs'] },
    { titulo: 'Alertas por correo', criterios: 'Llega el correo' }] }, /Importadas 2 historia/);
  assert(/Tablero de cobranza/.test(await bien('ver_backlog', { proyecto: pid }))); ok('importar desde Trello');

  // ---------------- control
  await bien('gestionar_riesgo', { proyecto: pid, accion: 'crear', titulo: 'Datos incompletos', probabilidad: 'Alta', impacto: 'Media', responsable: 'Ana' }, /nivel Alto/);
  await bien('gestionar_riesgo', { proyecto: pid, accion: 'editar', riesgo: 'Datos', plan: 'Validar con Sistemas' }, /actualizado/);
  assert((await bien('ver_riesgos', { proyecto: pid })).includes('Validar con Sistemas'));
  await bien('gestionar_riesgo', { proyecto: pid, accion: 'materializar', riesgo: 'Datos' }, /incidencia/); ok('riesgos: crear, editar, materializar');
  await bien('gestionar_incidencia', { proyecto: pid, accion: 'editar', incidencia: 'Datos', estado: 'Resuelta', resolucion: 'Se completaron los datos' }, /Resuelta/);
  assert((await bien('ver_incidencias', { proyecto: pid, todas: true })).includes('Se completaron')); ok('incidencias');
  await bien('registrar_gasto', { proyecto: pid, monto: 250, descripcion: 'Licencia' }, /250/);
  assert(/requiereConfirmacion/.test(await bien('eliminar_gasto', { proyecto: pid, gasto: 'Licencia' })));
  await bien('eliminar_gasto', { proyecto: pid, gasto: 'Licencia', confirmar: true }, /eliminado/); ok('gastos con confirmación al eliminar');
  await bien('registrar_leccion', { proyecto: pid, tipo: 'A mejorar', descripcion: 'Estimar con datos históricos' });
  assert((await bien('ver_lecciones', { buscar: 'históricos' })).includes('CRM Demo')); ok('lecciones');
  assert(/sprintActivo/.test(await bien('ver_cierre', { proyecto: pid }))); ok('ver cierre');

  // ---------------- tradicional
  const ct = await bien('guardar_proyecto', { tipo: 'Tradicional', nombre: 'Migración servidores', inicio: hoy, fin: '2027-02-26', lider: 'Ana' }, /líder Ana Pérez/);
  const tid = ct.match(/PRY-\d+/)[0];
  await bien('gestionar_fase', { proyecto: tid, accion: 'crear', nombre: 'Preparación' }, /Fase 1/);
  await bien('gestionar_actividad', { proyecto: tid, accion: 'crear', fase: 'Preparación', nombre: 'Inventario', inicio: hoy, fin: '2026-12-11', responsable: 'Luis' }, /1\.1/);
  await bien('importar_actividades', { proyecto: tid, filas: [{ fase: 'Ejecución', actividad: 'Copiar datos', inicio: '2026-12-14', fin: '2026-12-31' },
    { fase: 'Ejecución', actividad: 'Puesta en marcha', inicio: '2027-01-04', fin: '2027-01-04', hito: true }] }, /2 actividad/); ok('fases, actividades e importación');
  await bien('gestionar_actividad', { proyecto: tid, accion: 'editar', actividad: 'Inventario', fin: '2026-12-15' }, /actualizada/);
  assert((await bien('ver_cronograma', { proyecto: tid })).includes('15/12/2026')); ok('editar actividad');
  assert(/requiereConfirmacion/.test(await bien('gestionar_actividad', { proyecto: tid, accion: 'eliminar', actividad: 'Puesta' })));
  await bien('gestionar_actividad', { proyecto: tid, accion: 'eliminar', actividad: 'Puesta', confirmar: true }, /eliminada/); ok('eliminar actividad con confirmación');
  await bien('solicitar_linea_base', { proyecto: tid }, /v1 .*vigente/); ok('congelar línea base');
  await bien('reportar_avance', { proyecto: tid, actividad: 'Inventario', avance_pct: 30 });
  assert((await bien('ver_historial_avance', { proyecto: tid })).includes('30%')); ok('historial de avance');
  await mal('gestionar_actividad', { proyecto: tid, accion: 'editar', actividad: 'Copiar', predecesoras: '9.9' }, /no existe la actividad 9.9/);
  await bien('gestionar_actividad', { proyecto: tid, accion: 'editar', actividad: 'Copiar', predecesoras: '1.1' }, /actualizada/);
  await mal('reportar_avance', { proyecto: tid, actividad: 'Copiar', avance_pct: 10 }, /depende de 1.1 Inventario \(va 30%\)/); ok('no avanza si la predecesora no terminó');
  await bien('reportar_avance', { proyecto: tid, actividad: 'Inventario', avance_pct: 100 });
  await bien('reportar_avance', { proyecto: tid, actividad: 'Copiar', avance_pct: 10 }, /10%/); ok('se adelanta una actividad futura cuando su predecesora terminó');
  await bien('cambiar_parametro', { clave: 'avance.respetarPredecesoras', valor: false });
  await bien('cambiar_parametro', { clave: 'avance.respetarPredecesoras', valor: true }); ok('la regla de dependencias se configura en Parámetros');
  await bien('registrar_desfase', { proyecto: tid, actividad: 'Inventario', motivo: 'DEP', dias_impacto: 2 }, /registrado/);
  await bien('gestionar_actividad', { proyecto: tid, accion: 'editar', actividad: 'Copiar', fin: '2027-01-29' });
  await bien('solicitar_linea_base', { proyecto: tid, tipo_cambio: 'tiempo', justificacion: 'Sistemas entrega los servidores tarde' }, /v2/);
  assert(/v2 · PROPUESTA/.test(await bien('ver_linea_base', { proyecto: tid }))); ok('nueva versión de línea base queda pendiente');
  await mal('decidir_linea_base', { proyecto: tid, decision: 'rechazar' }, /motivo del rechazo/);
  await bien('decidir_linea_base', { proyecto: tid, decision: 'aprobar', comentario: 'Ok' }, /aprobada y vigente/);
  assert(/v2 · APROBADA \(vigente\)/.test(await bien('ver_linea_base', { proyecto: tid }))); ok('aprobar cambio de línea base');
  await bien('resumen_portafolio', {}, /Ventas Norte/); ok('resumen del portafolio');

  // ---------------- quitar miembro y cerrar proyecto (con confirmación)
  assert(/requiereConfirmacion/.test(await bien('gestionar_miembro', { proyecto: pid, accion: 'quitar', persona: 'Luis' })));
  await bien('gestionar_miembro', { proyecto: pid, accion: 'quitar', persona: 'Luis', confirmar: true }, /ya no es miembro/); ok('quitar miembro con confirmación');
  const pc = await bien('cerrar_proyecto', { proyecto: tid, resultado: 'Cancelado', resumen: 'Se canceló por cambio de prioridades' }, /Seguro/);
  assert(/solo un administrador puede reabrirlo/.test(pc));
  await bien('cerrar_proyecto', { proyecto: tid, resultado: 'Cancelado', resumen: 'Se canceló por cambio de prioridades', confirmar: true }, /cerrado/);
  await mal('gestionar_fase', { proyecto: tid, accion: 'crear', nombre: 'Otra' }, /cerrado/);
  await bien('reabrir_proyecto', { proyecto: tid, motivo: 'Se retoma en enero' }, /reabierto/); ok('cerrar (con confirmación) y reabrir proyecto');

  s.close(); ctx.almacen.cerrar();
  console.log(`\nConector: ${n} pruebas OK`);
  process.exit(0);
})().catch(e => { console.error('FALLÓ:', e.message || e); process.exit(1); });
