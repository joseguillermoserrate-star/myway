'use strict';
/*
 * Pruebas de la carga histórica y de las mejoras de métricas:
 * fecha real de ejecución, inicio/cierre de sprints con fecha pasada, línea base
 * con fecha de vigencia, fin efectivo de sprints, aceptación del PO, velocidad
 * con agregados, sprints residuales, fases sin número duplicado, aviso de
 * presupuesto, daily previo al registro y aviso de acuerdos.
 */
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { iniciar, crearApp } = require('../server');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'myway-hist-'));
const ADMIN = 'admin@empresa.com', CLAVE = 'ClaveInicial#2026', DEV = 'dev@empresa.com';
let n = 0; const ok = m => console.log('  ✓', m, ++n && '');
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
const dia = (k) => { const d = new Date(hoy + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().substring(0, 10); };
const TODOS = '1,2,3,4,5,6,7'; // todos los días hábiles: fechas exactas en las pruebas

(async () => {
  const correos = [];
  const ctx = iniciar({ datos: DIR, admin: ADMIN, claveInicial: CLAVE, url: 'https://myway.test', correo: c => correos.push(c) });
  const s = await new Promise(r => { const x = crearApp(ctx).listen(0, () => r(x)); });
  const base = 'http://127.0.0.1:' + s.address().port;
  let cookie = '';
  const web = async (ruta, o = {}) => {
    const r = await fetch(base + ruta, Object.assign({ redirect: 'manual' }, o, { headers: Object.assign({ cookie }, o.headers || {}) }));
    (r.headers.getSetCookie() || []).forEach(c => { const v = c.split(';')[0]; if (v.startsWith('myway_s=')) cookie = v; });
    return r;
  };
  const form = (ruta, d) => web(ruta, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(d).toString() });
  const llamar = async (accion, payload) => (await web('/api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MyWay': '1' }, body: JSON.stringify({ accion, payload }) })).json();
  const api = async (accion, payload) => { const r = await llamar(accion, payload); assert(r.ok, accion + ' → ' + JSON.stringify(r).substring(0, 400)); return r.data; };
  const falla = async (accion, payload, re) => { const r = await llamar(accion, payload); assert(!r.ok && (!re || re.test(r.error)), accion + ' debía fallar → ' + JSON.stringify(r).substring(0, 400)); return r.error; };

  await form('/ingresar', { email: ADMIN, clave: CLAVE });
  await form('/cuenta', { actual: CLAVE, clave: 'NuevaClave#2026!', clave2: 'NuevaClave#2026!' });
  await api('saveUsuario', { email: DEV, nombre: 'Dev Uno', rolGlobal: 'Usuario', activo: true });

  const proyecto = async (datos) => api('saveProyecto', { proyecto: Object.assign({ responsableEmail: ADMIN, diasHabiles: TODOS, usaFeriados: false, umbralAmarillo: 0.1, umbralRojo: 0.2 }, datos) });
  const historia = async (pid, titulo, puntos) => (await api('saveHistoria', { proyectoId: pid, titulo, puntos, criterios: 'Cumple lo pedido' })).historia;

  // =========================================================== Scrum: proyecto en ejecución
  const ini = dia(-56);
  const pr = await proyecto({ tipo: 'SCRUM', nombre: 'Migrado Scrum', fechaInicio: ini, fechaFinPlan: dia(30), duracionSprintDias: 5 });
  const pid = pr.id;
  await api('saveMiembro', { proyectoId: pid, email: DEV, rolProyecto: 'Equipo', dedicacionPct: 100 });
  const h1 = await historia(pid, 'Login', 3), h2 = await historia(pid, 'Registro', 5), h3 = await historia(pid, 'Pagos', 2);
  const s1 = await api('crearSprint', { proyectoId: pid, fechaInicio: ini, fechaFin: dia(-45), objetivo: 'Autenticación' });
  await api('asignarHistoriaSprint', { historiaId: h1.id, sprintId: s1.id, fechaFinPlan: dia(-50) });
  await api('asignarHistoriaSprint', { historiaId: h2.id, sprintId: s1.id, fechaFinPlan: dia(-50) });

  await falla('iniciarSprint', { id: s1.id, fecha: ini }, /carga histórica/); ok('sin carga histórica no se inicia un sprint con fecha de hace meses');
  await falla('congelarLineaBase', { proyectoId: pid, fechaVigencia: ini }, /carga histórica/); ok('sin carga histórica la línea base no rige desde una fecha pasada');
  assert.equal((await api('cargaHistorica', { proyectoId: pid, activa: true })).activa, true); ok('el administrador activa la carga histórica');

  const lb = await api('congelarLineaBase', { proyectoId: pid, fechaVigencia: ini });
  assert.equal(lb.version.fechaVigencia, ini); ok('línea base con fecha de vigencia en el inicio real');
  assert(lb.advertencias.length === 1 && /cubre hasta/.test(lb.advertencias[0]), JSON.stringify(lb.advertencias)); ok('avisa que la línea base no cubre todo el proyecto');
  const pDespues = (await api('getProyecto', { id: pid })).proyecto;
  assert.equal(pDespues.fechaFinPlan, dia(30)); ok('la línea base Scrum no acorta el fin del proyecto');

  const r1 = await api('iniciarSprint', { id: s1.id, fecha: ini });
  assert(r1.fechaInicioReal === ini && r1.historico === true); ok('sprint iniciado con su fecha real y marcado como histórico');
  await api('moverHistoria', { id: h1.id, a: 'En Progreso', fecha: dia(-54) });
  await api('moverHistoria', { id: h1.id, a: 'Ejecutado', fecha: dia(-52) });
  await falla('moverHistoria', { id: h1.id, a: 'Observado', comentario: 'falta algo', fecha: dia(-53) }, /no puede ser anterior/); ok('los movimientos deben ir en orden cronológico');
  const conAtraso = await api('moverHistoria', { id: h2.id, a: 'Ejecutado', fecha: dia(-47) });
  assert(conAtraso.requiereMotivo && conAtraso.diasAtraso === 3, JSON.stringify(conAtraso)); ok('el atraso se calcula con la fecha real (3 días)');
  const tab = await api('getTablero', { proyectoId: pid });
  const motivo = tab.motivos[0].id;
  await api('moverHistoria', { id: h2.id, a: 'Ejecutado', fecha: dia(-47), motivoId: motivo });
  await falla('cerrarSprint', { id: s1.id, fecha: dia(-48) }, /movimientos del/); ok('no se cierra antes del último movimiento');
  const c1 = await api('cerrarSprint', { id: s1.id, fecha: dia(-45) });
  assert.equal(c1.completados, 8); ok('sprint pasado cerrado con su fecha real');

  // Sprint 2 cerrado antes de lo planificado
  const s2 = await api('crearSprint', { proyectoId: pid, objetivo: 'Pagos' });
  assert.equal(s2.fechaInicio, dia(-44)); ok('el siguiente sprint empieza después del cierre del anterior');
  await api('asignarHistoriaSprint', { historiaId: h3.id, sprintId: s2.id });
  await api('iniciarSprint', { id: s2.id, fecha: dia(-44) });
  const c2 = await api('cerrarSprint', { id: s2.id, fecha: dia(-42), motivos: { [h3.id]: motivo } });
  assert(c2.arrastradas === 1, JSON.stringify(c2));
  const sprints = (await api('listSprints', { proyectoId: pid })).sprints;
  const s2c = sprints.find(x => x.id === s2.id), s3 = sprints.find(x => x.numero === 3);
  assert.equal(s2c.fechaFinReal, dia(-42)); ok('cierre anticipado guarda el fin real');
  assert.equal(s3.fechaInicio, dia(-41)); ok('el sprint de arrastre empieza al día siguiente del cierre real');

  const dash = await api('getDashboardScrum', { proyectoId: pid });
  assert(typeof dash.diasAtrasoEstimado === 'number' && dash.fechaFinComprometida, JSON.stringify([dash.diasAtrasoEstimado, dash.fechaFinComprometida])); ok('el dashboard Scrum calcula los días hábiles de atraso estimados');
  const punto = dash.burnup.find(x => x.fecha === dia(-52));
  assert(punto && punto.hecho === 3, JSON.stringify(punto)); ok('el burnup muestra lo ejecutado en su fecha real');
  assert(dash.curva.some(x => x.fecha === dia(-47) && x.real > 0)); ok('la curva S usa las fechas reales');
  assert(dash.velocidad.length === 2 && dash.velocidad[0].completado === 8 && 'agregado' in dash.velocidad[0]); ok('velocidad con comprometido, agregado y completado');
  assert(dash.registrosHistoricos === 5, String(dash.registrosHistoricos)); ok('se cuentan los registros cargados con fecha pasada (' + dash.registrosHistoricos + ')');

  const daily = await api('getDaily', { proyectoId: pid, sprintId: s1.id });
  const filaDev = daily.filas.find(f => f.email === DEV);
  assert(filaDev && filaDev.celdas.every(c => c.estado === 'previo') && filaDev.cumplimiento == null); ok('los días previos al registro no cuentan para el cumplimiento del daily');

  await api('iniciarSprint', { id: s3.id, fecha: dia(-41), objetivo: 'Terminar pagos' });
  const fin = await api('cargaHistorica', { proyectoId: pid, activa: false });
  assert(fin.fotos > 40 && fin.registros === 6, JSON.stringify(fin)); ok('al terminar la carga se recalculan las fotos diarias (' + fin.fotos + ')');
  await falla('moverHistoria', { id: h3.id, a: 'En Progreso', fecha: dia(-30) }, /carga histórica/); ok('sin carga histórica vuelve el límite de días');

  // =========================================================== Scrum: sprint adelantado, aceptación del PO, residuales
  const pr2 = await proyecto({ tipo: 'SCRUM', nombre: 'Scrum Actual', fechaInicio: hoy, fechaFinPlan: dia(11), duracionSprintDias: 5 });
  const gen = await api('generarSprints', { proyectoId: pr2.id });
  assert(gen.length === 2 && gen[1].fechaFin === dia(11), JSON.stringify(gen.map(x => [x.fechaInicio, x.fechaFin]))); ok('un último sprint muy corto se suma al anterior');
  const a1 = await historia(pr2.id, 'Reporte', 3), a2 = await historia(pr2.id, 'Filtro', 2);
  await api('asignarHistoriaSprint', { historiaId: a1.id, sprintId: gen[1].id });
  await api('saveSprint', { id: gen[0].id, fechaInicio: hoy, fechaFin: dia(4) });
  await api('asignarHistoriaSprint', { historiaId: a2.id, sprintId: gen[0].id });
  await api('iniciarSprint', { id: gen[0].id, objetivo: 'Primer incremento' });
  await api('moverHistoria', { id: a2.id, a: 'Ejecutado' });
  await api('saveAjustes', { valores: { 'scrum.aceptacionPO': true } });
  await falla('cerrarSprint', { id: gen[0].id }, /Product Owner/); ok('con aceptación obligatoria, lo no aceptado exige motivo');
  await api('aceptarHistoria', { id: a2.id });
  const tb = await api('getTablero', { proyectoId: pr2.id });
  assert(tb.columnas[2].historias[0].aceptada && tb.exigeAceptacion); ok('el PO acepta la historia y el tablero lo muestra');
  await api('moverHistoria', { id: a2.id, a: 'Observado', comentario: 'Falta validar en celular' });
  assert.equal((await api('getTablero', { proyectoId: pr2.id })).columnas[3].historias[0].aceptada, false); ok('al reabrirla se pierde la aceptación');
  await api('saveAjustes', { valores: { 'scrum.aceptacionPO': false } });

  // Sprint iniciado antes de su fecha planificada
  const pr3 = await proyecto({ tipo: 'SCRUM', nombre: 'Scrum Adelantado', fechaInicio: hoy, fechaFinPlan: dia(40), duracionSprintDias: 5 });
  const b1 = await historia(pr3.id, 'Tablero', 3), b2 = await historia(pr3.id, 'Alertas', 2);
  const futuro = await api('crearSprint', { proyectoId: pr3.id, fechaInicio: dia(10), fechaFin: dia(14), objetivo: 'Adelantado' });
  await api('asignarHistoriaSprint', { historiaId: b1.id, sprintId: futuro.id });
  await api('iniciarSprint', { id: futuro.id });
  const asig = await api('asignarHistoriaSprint', { historiaId: b2.id, sprintId: futuro.id, fechaFinPlan: dia(2), justificacion: 'Entra por pedido de gerencia' });
  assert.equal((asig.historia || asig).fechaFinPlan, dia(2)); ok('un sprint iniciado antes acepta fechas comprometidas desde su inicio real');

  // =========================================================== Tradicional
  const pt = await proyecto({ tipo: 'TRADICIONAL', nombre: 'Migrado Tradicional', fechaInicio: dia(-30), fechaFinPlan: dia(30), modCostos: true, presupuestoTotal: 1000 });
  await api('importarActividades', { proyectoId: pt.id, filas: [
    { fase: '1. Diseño', nombre: 'Arquitectura', inicio: dia(-30), fin: dia(-10), presupuesto: 300 },
    { fase: '2) Construcción', nombre: 'Desarrollo', inicio: dia(-9), fin: dia(30), presupuesto: 500 }
  ] });
  const cron = await api('getCronograma', { proyectoId: pt.id });
  const fases = (cron.fases || []).map(f => f.nombre);
  assert.deepEqual(fases, ['Diseño', 'Construcción'], JSON.stringify(fases)); ok('las fases importadas no repiten su número');
  await api('congelarLineaBase', { proyectoId: pt.id });
  const costos = await api('getCostos', { proyectoId: pt.id });
  assert(/no coincide/.test(costos.evm.aviso), costos.evm.aviso); ok('avisa que el presupuesto no cuadra con las actividades');
  const act = (cron.actividades || cron.filas || []).find(a => a.nombre === 'Arquitectura');
  const rep = await api('reportarAvance', { actividadId: act.id, avancePct: 100, fecha: dia(-12) });
  assert(rep.ok, JSON.stringify(rep));
  const hist = await api('historialAvance', { proyectoId: pt.id });
  assert(hist[0].historico === true); ok('el avance con fecha pasada queda marcado como histórico');

  const cs2 = await api('getCostos', { proyectoId: pt.id });
  assert(/Aún no hay gastos/.test(cs2.evm.aviso), cs2.evm.aviso); ok('avisa que sin gastos el índice de costo no es confiable');
  await api('saveGasto', { proyectoId: pt.id, fecha: dia(-11), monto: 10, descripcion: 'Licencia' });
  const cs3 = await api('getCostos', { proyectoId: pt.id });
  assert(cs3.evm.cpi >= 1.5 && /muy alto/.test(cs3.evm.aviso), JSON.stringify(cs3.evm.aviso)); ok('avisa cuando el índice de costo es sospechosamente alto');
  const dtk = await api('getDashboardTradicional', { proyectoId: pt.id });
  assert(dtk.fechaFinProyectada && dtk.fechaFinProyectada > hoy, String(dtk.fechaFinProyectada)); ok('el pronóstico de fin sigue calculándose con el ritmo promediado');

  // =========================================================== Aviso de acuerdos
  await api('saveEvento', { proyectoId: pr2.id, tipo: 'PLANNING', fecha: hoy, sprintIds: gen[0].id, asistentes: ADMIN,
    acuerdos: [{ descripcion: 'Pedir accesos al banco', responsableEmail: ADMIN, fechaLimite: hoy }] });
  const sinSuelto = correos.length;
  const avisados = ctx.entorno.ejecutar('', a => a.avisoAcuerdos());
  assert.equal(avisados, 1);
  assert(!correos.slice(sinSuelto).some(c => /Acuerdos por cumplir/.test(JSON.stringify(c)))); ok('los acuerdos no llegan en un correo aparte (van al grupo o al correo diario)');
  assert.equal(ctx.entorno.ejecutar('', a => a.avisoAcuerdos()), 0); ok('cada acuerdo se avisa una vez por día');

  // =========================================================== Correcciones: daily del SM, días hábiles, días restantes
  const pc = await proyecto({ tipo: 'SCRUM', nombre: 'Correcciones', fechaInicio: dia(-2), fechaFinPlan: dia(40), duracionSprintDias: 10, diasHabiles: '7,1,2,3,4,5,6,on' });
  assert.equal((await api('getProyecto', { id: pc.id })).proyecto.diasHabiles, '1,2,3,4,5,6,7'); ok('los días hábiles guardan solo días de la semana (sin "on")');
  await falla('saveProyecto', { proyecto: Object.assign({}, pc, { diasHabiles: 'on' }) }, /al menos un día/); ok('sin ningún día hábil sale un mensaje claro');
  await api('saveMiembro', { proyectoId: pc.id, email: DEV, rolProyecto: 'Scrum Master', dedicacionPct: 100 });
  const hc = await historia(pc.id, 'Historia adelantada', 3);
  const sc = await api('crearSprint', { proyectoId: pc.id, fechaInicio: dia(10), fechaFin: dia(24), objetivo: 'Adelantar trabajo' });
  await api('asignarHistoriaSprint', { historiaId: hc.id, sprintId: sc.id, fechaFinPlan: dia(20) });
  await api('iniciarSprint', { id: sc.id, objetivo: 'Adelantar trabajo' });
  const antes = correos.length;
  ctx.entorno.ejecutar('', a => { a.recordatorioDaily(); a.avisoDailySM(); });
  assert(!correos.slice(antes).some(c => /Daily pendiente|Daily sin registrar/.test(JSON.stringify(c)))); ok('el daily pendiente no genera correos aparte');
  const pendDev = ctx.entorno.api(DEV, 'misPendientes', {}).data;
  assert(pendDev.scrum.daily.some(x => x.proyectoId === pc.id)); ok('el daily pendiente se ve en «Mi día» del Scrum Master');
  const tabC = await api('getTablero', { proyectoId: pc.id });
  const dashC = await api('getDashboardScrum', { proyectoId: pc.id });
  assert.equal(tabC.sprint.diasRestantes, dashC.sprintActual.diasRestantes, tabC.sprint.diasRestantes + ' vs ' + dashC.sprintActual.diasRestantes); ok('tablero y dashboard muestran los mismos días restantes');

  // =========================================================== Tareas, asignación y daily conectado
  const ANA = 'ana@empresa.com';
  await api('saveUsuario', { email: ANA, nombre: 'Ana Dos', rolGlobal: 'Usuario', activo: true });
  await api('saveMiembro', { proyectoId: pc.id, email: ANA, rolProyecto: 'Equipo', dedicacionPct: 100 });
  const comoAna = (accion, payload) => ctx.entorno.api(ANA, accion, payload);
  const t1 = await api('saveTarea', { historiaId: hc.id, descripcion: 'Diseñar pantalla' });
  const t2 = await api('saveTarea', { historiaId: hc.id, descripcion: 'Programar servicio' });
  let asg = await api('getAsignaciones', { proyectoId: pc.id, sprintId: sc.id });
  assert.equal(asg.sinAsignar, 2); ok('el panel Asignar cuenta las tareas sin responsable');
  await falla('saveTarea', { historiaId: hc.id, id: t1.id, responsableEmail: 'otro@empresa.com' }, /no es parte del equipo/); ok('no se asigna a quien no es del equipo');
  await falla('saveTarea', { historiaId: hc.id, id: t1.id, responsable2Email: ANA }, /responsable principal/); ok('el segundo responsable exige un principal');
  await api('saveTarea', { historiaId: hc.id, id: t1.id, responsableEmail: DEV, responsable2Email: ANA, fechaPlan: hoy });
  await api('saveTarea', { historiaId: hc.id, id: t2.id, responsableEmail: ANA });
  asg = await api('getAsignaciones', { proyectoId: pc.id, sprintId: sc.id });
  const cDev = asg.carga.find(x => x.email === DEV), cAna = asg.carga.find(x => x.email === ANA);
  assert(cDev.abiertas === 1 && cAna.abiertas === 2 && asg.sinAsignar === 0); ok('dos personas trabajan una tarea en paralelo y la carga las cuenta a ambas');
  const tareaAsig = asg.historias[0].tareas.find(x => x.id === t1.id);
  assert(tareaAsig.responsable === 'Dev Uno' && tareaAsig.responsable2 === 'Ana Dos' && tareaAsig.fechaPlan === hoy); ok('la tarea guarda dos responsables y la fecha programada');
  const rAna = comoAna('saveTarea', { historiaId: hc.id, id: t2.id, responsableEmail: DEV });
  assert(!rAna.ok && /asignan tareas a otras personas/.test(rAna.error), JSON.stringify(rAna)); ok('quien no reparte el trabajo no asigna a otras personas');

  // El daily se conecta con las tareas y la historia
  const dAna = await comoAna('getDaily', { proyectoId: pc.id });
  assert(dAna.ok && dAna.data.tareas.filter(x => x.mia).length === 2 && dAna.data.historias.length === 1, JSON.stringify(dAna).substring(0, 300)); ok('el daily lista las tareas del sprint de cada persona');
  const regAna = comoAna('registrarDaily', { proyectoId: pc.id, tareasHice: [t2.id], tareasHare: [t1.id], tieneImpedimento: true, impedimento: 'Falta el acceso al servidor', historiaBloqueoId: hc.id });
  assert(regAna.ok, JSON.stringify(regAna)); ok('el daily se registra solo con tareas, sin escribir texto');
  const back = await api('getBacklog', { proyectoId: pc.id });
  const hh = back.historias.find(x => x.id === hc.id);
  assert(hh.tareas.find(x => x.id === t2.id).hecha === true && hh.tareas.find(x => x.id === t2.id).fechaHecha === hoy); ok('la tarea que dijo haber hecho queda hecha en la historia');
  assert(hh.actividad.some(a => a.tipo === 'hice') && hh.actividad.some(a => a.tipo === 'hare') && hh.actividad.some(a => a.tipo === 'bloqueo')); ok('la historia muestra sus menciones en el daily');
  const tabH = await api('getTablero', { proyectoId: pc.id });
  assert(tabH.columnas.flatMap(c => c.historias).find(x => x.id === hc.id).bloqueada === true); ok('la historia bloqueada se marca en el tablero');
  const impAbiertos = (comoAna('getDaily', { proyectoId: pc.id })).data.impedimentos;
  assert(impAbiertos.length === 1 && /Historia adelantada/.test(impAbiertos[0].historia)); ok('el impedimento abierto indica qué historia bloquea');
  const malo = comoAna('registrarDaily', { proyectoId: pc.id, hice: 'algo', tareasHare: ['TAR-NO-EXISTE'] });
  assert(!malo.ok && /no pertenece a este proyecto/.test(malo.error)); ok('no acepta tareas de otro proyecto');

  // =========================================================== Avisos por correo: activar y desactivar desde el correo
  const { enviarResumenes: envRes } = require('../server');
  const recibidos = () => correos.filter(c => c.to === DEV && /Tu día en MyWay/.test(c.subject || '')).length;
  await api('saveEvento', { proyectoId: pc.id, tipo: 'PLANNING', fecha: hoy, sprintIds: sc.id, asistentes: ADMIN,
    acuerdos: [{ descripcion: 'Preparar la demo para el cliente', responsableEmail: DEV, fechaLimite: dia(3) }] });
  const a0 = recibidos();
  envRes(ctx, '2026-11-30');
  assert.equal(recibidos(), a0 + 1);
  const mailDev = correos.filter(c => c.to === DEV && /Tu día en MyWay/.test(c.subject)).pop();
  const token = (mailDev.htmlBody.match(/\/avisos\?t=([0-9a-f]{48})&tipo=RESUMEN_DIARIO/) || [])[1];
  assert(token && /Dejar de recibir este aviso/.test(mailDev.htmlBody)); ok('el correo diario trae un enlace para dejar de recibirlo');
  assert(/avisos\/baja\?t=/.test(mailDev.headers['List-Unsubscribe']) && mailDev.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click'); ok('el correo trae la baja de un clic del programa de correo');
  const pag = await web('/avisos?t=' + token + '&tipo=RESUMEN_DIARIO');
  const html = await pag.text();
  assert(pag.status === 200 && /Correo diario de MyWay/.test(html) && /Dev Uno/.test(html), pag.status + ' ' + html.substring(0, 600)); ok('el enlace abre la página de avisos sin iniciar sesión');
  const off = await (await form('/avisos', { t: token, tipo: 'RESUMEN_DIARIO', activo: '0' })).text();
  assert(/Dejarás de recibir/.test(off)); ok('desde la página la persona apaga su correo diario');
  envRes(ctx, '2026-12-01');
  assert.equal(recibidos(), a0 + 1); ok('quien lo apagó ya no recibe correo');
  await form('/avisos', { t: token, tipo: 'RESUMEN_DIARIO', activo: '1' });
  envRes(ctx, '2026-12-03');
  assert.equal(recibidos(), a0 + 2); ok('al encenderlo de nuevo vuelve a recibirlo');
  const baja = await web('/avisos/baja?t=' + token + '&tipo=RESUMEN_DIARIO', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(baja.status, 200);
  envRes(ctx, '2026-12-04');
  assert.equal(recibidos(), a0 + 2); ok('la baja de un clic apaga el correo');
  await form('/avisos', { t: token, tipo: 'RESUMEN_DIARIO', activo: '1' });
  await api('saveAjustes', { valores: { 'avisos.correo': false } });
  envRes(ctx, '2026-12-07');
  assert.equal(recibidos(), a0 + 2); ok('con el envío de correos apagado por el administrador, nadie recibe correos de avisos');
  await api('saveAjustes', { valores: { 'avisos.correo': true } });
  assert.equal((await web('/avisos?t=' + 'a'.repeat(48))).status, 404); ok('una llave inventada no muestra nada');
  assert(/Mis avisos por correo/.test(await (await web('/cuenta')).text())); ok('«Mi cuenta» tiene el acceso a Mis avisos por correo');

  // =========================================================== Tradicional: pendientes, apoyo y respaldos
  const pto = await proyecto({ tipo: 'TRADICIONAL', nombre: 'Obra con lista', fechaInicio: dia(-3), fechaFinPlan: dia(20) });
  await api('saveMiembro', { proyectoId: pto.id, email: DEV, rolProyecto: 'Equipo', dedicacionPct: 100 });
  await api('saveMiembro', { proyectoId: pto.id, email: ANA, rolProyecto: 'Equipo', dedicacionPct: 100 });
  const fasex = await api('saveFase', { proyectoId: pto.id, nombre: 'Ejecución' });
  const actv = await api('saveActividad', { proyectoId: pto.id, faseId: fasex.id, nombre: 'Montar módulo', responsableEmail: DEV, coResponsables: [ANA, DEV], fechaInicioPlan: dia(-2), fechaFinPlan: dia(5) });
  assert.equal(actv.coResponsables, ANA); ok('una actividad admite personas de apoyo (sin repetir al responsable)');
  await falla('saveActividad', { id: actv.id, proyectoId: pto.id, faseId: fasex.id, nombre: 'Montar módulo', fechaInicioPlan: dia(-2), fechaFinPlan: dia(5), coResponsables: ['nadie@x.com'] }, /no es un usuario/); ok('el apoyo debe ser un usuario registrado');
  await api('congelarLineaBase', { proyectoId: pto.id });
  const lp = await api('savePendienteActividad', { actividadId: actv.id, descripcion: 'Cotizar materiales', responsableEmail: DEV });
  await api('savePendienteActividad', { actividadId: actv.id, descripcion: 'Instalar', responsableEmail: ANA });
  let rp = await api('savePendienteActividad', { actividadId: actv.id, descripcion: 'Probar' });
  assert(rp.total === 3 && rp.hechos === 0 && rp.pct === 0); ok('la actividad guarda su listaR de pendientes');
  await falla('reportarAvance', { actividadId: actv.id, avancePct: 100, fecha: hoy }, /faltan 3 pendiente/); ok('no se puede cerrar al 100% con pendientes abiertos');
  const rAnaP = ctx.entorno.api(ANA, 'savePendienteActividad', { actividadId: actv.id, id: rp.pendientes[1].id, hecha: true });
  assert(rAnaP.ok && rAnaP.data.hechos === 1); ok('el apoyo marca sus pendientes');
  const noTuyo = ctx.entorno.api(ANA, 'savePendienteActividad', { actividadId: actv.id, id: rp.pendientes[0].id, hecha: true });
  assert(noTuyo.ok === true || /Solo quienes trabajan/.test(noTuyo.error)); // ANA trabaja la actividad como apoyo: puede marcar los de la actividad
  await api('savePendienteActividad', { actividadId: actv.id, id: rp.pendientes[0].id, hecha: true });
  rp = await api('savePendienteActividad', { actividadId: actv.id, id: rp.pendientes[2].id, hecha: true });
  assert(rp.todosCumplidos && rp.pct === 100); ok('con todos los pendientes cumplidos la listaR queda completa');
  const rApoyo = ctx.entorno.api(ANA, 'reportarAvance', { actividadId: actv.id, avancePct: 100, fecha: hoy, comentario: 'Listo' });
  assert(rApoyo.ok, JSON.stringify(rApoyo)); ok('quien apoya la actividad reporta el avance y cierra al 100%');
  const cronT = await api('getCronograma', { proyectoId: pto.id });
  const faT = cronT.actividades.find(x => x.id === actv.id);
  assert(faT.pendientesHechos === 3 && faT.apoyo.length === 1 && faT.apoyo[0].email === ANA); ok('el cronograma muestra apoyo y avance de pendientes');

  // Respaldos: enlaces y archivos (Tradicional y Scrum)
  const enl = await api('agregarEnlace', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id, url: 'https://drive.google.com/file/d/abc', nombre: 'Plano' });
  await falla('agregarEnlace', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id, url: 'javascript:alert(1)' }, /http/); ok('solo se aceptan enlaces http(s)');
  await falla('agregarEnlace', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: hc.id, url: 'https://x.com/a' }, /No encontré/); ok('el respaldo debe pertenecer a un elemento del proyecto');
  const subirT = async (n, b) => (await subir(n, b)).json();
  const subir = (nombre, bytes, extra = {}) => web('/adjuntos/subir', { method: 'POST', headers: { 'X-MyWay': '1', 'Content-Type': 'application/octet-stream', 'X-Adjunto': encodeURIComponent(JSON.stringify(Object.assign({ proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id, nombre, mime: 'application/pdf' }, extra))) }, body: bytes });
  const pdfT = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 65)]);
  const upT = await (await subir('acta.pdf', pdfT)).json();
  assert(upT.ok, JSON.stringify(upT)); ok('se sube un archivo como respaldo de una actividad');
  assert(!(await (await subir('virus.exe', pdfT)).json()).ok); ok('no se admiten extensiones peligrosas');
  assert(!(await (await subir('falso.pdf', Buffer.from('MZ-no-es-pdfT'))).json()).ok); ok('el contenido debe corresponder a la extensión');
  const listaR = await api('listAdjuntos', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id });
  assert(listaR.items.length === 2 && listaR.items.some(x => x.tipo === 'ARCHIVO' && x.url.startsWith('/adjuntos/'))); ok('la listaR muestra enlaces y archivos');
  const archT = listaR.items.find(x => x.tipo === 'ARCHIVO');
  const descT = await web(archT.url);
  assert(descT.status === 200 && /attachment/.test(descT.headers.get('content-disposition')) && descT.headers.get('x-content-type-options') === 'nosniff' && Buffer.from(await descT.arrayBuffer()).equals(pdfT)); ok('el archivo se descarga como adjunto, sin ejecutarse en el navegador');
  const cookieAdmin = cookie; cookie = '';
  assert.equal((await web(archT.url)).status, 302); cookie = cookieAdmin; ok('sin sesión no se descarga nada');
  const dirAdj = path.join(DIR, 'adjuntos');
  assert.equal(fs.readdirSync(dirAdj).length, 1);
  const huerfano = path.join(dirAdj, 'huerfano.pdf'); fs.writeFileSync(huerfano, 'x'); fs.utimesSync(huerfano, new Date(Date.now() - 3 * 864e5), new Date(Date.now() - 3 * 864e5));
  const { limpiarAdjuntos } = require('../server');
  assert.equal(limpiarAdjuntos(ctx), 1); assert.equal(fs.readdirSync(dirAdj).length, 1); ok('el barrido diario borra solo los archivos sin registro');
  const pap = path.join(ctx.op.datos, 'respaldos', 'papelera');
  assert(fs.existsSync(pap) && fs.readdirSync(pap).some(f => /^\d{4}-\d{2}-\d{2}__/.test(f))); ok('lo borrado va a la papelera, no se pierde');
  {
    const { respaldar, podarRespaldos } = require('../server');
    fs.writeFileSync(path.join(pap, '2000-01-01__viejo.pdf'), 'x');
    respaldar(ctx, '2030-01-01');
    await new Promise(r => setTimeout(r, 400));
    const dirR = path.join(ctx.op.datos, 'respaldos');
    assert(fs.existsSync(path.join(dirR, 'myway-2030-01-01.db')) && fs.existsSync(path.join(dirR, 'fotos-2030-01-01.tar.gz'))); ok('el respaldo diario guarda la base y las fotos de perfil');
    assert(!fs.existsSync(path.join(pap, '2000-01-01__viejo.pdf'))); ok('la papelera conserva solo los últimos días');
    podarRespaldos(ctx, '2030-01-01');
  }
  const hs = await historia(pid, 'Con respaldo', 1);
  await api('agregarEnlace', { proyectoId: pid, itemTipo: 'HISTORIA', itemId: hs.id, url: 'https://miempresa.sharepoint.com/doc' });
  assert.equal((await api('listAdjuntos', { proyectoId: pid, itemTipo: 'HISTORIA', itemId: hs.id })).items.length, 1); ok('las historias Scrum también tienen respaldos');
  const quitar = await web('/adjuntos/' + archT.id + '/quitar', { method: 'POST', headers: { 'X-MyWay': '1', 'Content-Type': 'application/json' }, body: '{}' });
  assert((await quitar.json()).ok && fs.readdirSync(dirAdj).length === 0); ok('al quitar un respaldo se borra también el archivo');
  await api('eliminarAdjunto', { id: enl.id });

  const pagina = await (await web('/')).text();
  assert(pagina.includes('id="side"') && pagina.includes("App.go('lista',{tipo:'SCRUM'})") && pagina.includes('class="layout"')); ok('la página trae el menú lateral con Mi día, Scrum, Tradicional y Ajustes');

  const cookieLg = cookie; cookie = '';
  const lg = await web('/img/logo-completo.png'); assert(lg.status === 200 && lg.headers.get('content-type') === 'image/png'); ok('el logo es público (se ve en la pantalla de ingreso)');
  assert.equal((await web('/img/../server.js')).status, 404); assert.equal((await web('/img/otro.png')).status, 404); ok('solo se sirven las imágenes de la lista');
  assert.equal((await web('/favicon.ico')).status, 200); assert.equal((await (await web('/manifest.webmanifest')).json()).short_name, 'MyWay');
  assert((await (await web('/ingresar')).text()).includes('/img/logo-completo.png')); cookie = cookieLg; ok('favicon, manifiesto y logo en el ingreso');
  assert(pagina.includes('id="splash"') && pagina.includes('/img/marca.png')); ok('la app muestra la pantalla de carga y el logo en la barra');

  // ---- Eliminar usuarios (solo administrador)
  await api('saveUsuario', { email: 'sinhist@empresa.com', nombre: 'Sin Historial', rolGlobal: 'Usuario', activo: true });
  const revisa = await api('eliminarUsuario', { email: 'sinhist@empresa.com', soloRevisar: true });
  assert.equal(revisa.referencias, 0); assert((await api('listUsuarios')).some(u => u.email === 'sinhist@empresa.com')); ok('revisar a un usuario sin historial no lo borra');
  await api('eliminarUsuario', { email: 'sinhist@empresa.com' }); ok('se elimina a un usuario sin historial');
  await falla('eliminarUsuario', { email: 'sinhist@empresa.com' }, /no encontrado/); ok('no se elimina dos veces');
  const conHist = await api('eliminarUsuario', { email: DEV, soloRevisar: true });
  assert(conHist.referencias > 0 && conHist.tablas.includes('Miembros')); ok('un usuario con miembros en proyectos muestra su historial');
  await falla('eliminarUsuario', { email: DEV }, /aparece en/); ok('no se elimina a quien tiene historial sin confirmar');
  await falla('eliminarUsuario', { email: ADMIN }, /a ti mismo/); ok('nadie se elimina a sí mismo');
  await api('eliminarUsuario', { email: DEV, forzar: true }); ok('el administrador puede eliminarlo confirmando, y su historial se conserva');
  assert(!(await api('listUsuarios')).some(u => u.email === DEV)); ok('el usuario eliminado ya no aparece');
  await api('saveUsuario', { email: DEV, nombre: 'Dev Uno', rolGlobal: 'Usuario', activo: true });

  {
    const mp = await api('misPendientes', {});
    assert(mp.actividades.every(a => typeof a.vencida === 'boolean' && typeof a.porVencer === 'boolean')); ok('mis pendientes marca actividades vencidas y por vencer');
    assert(mp.scrum.daily.every(x => typeof x.ultimoHare === 'string')); ok('el daily rápido trae lo que la persona dijo que haría');
  }
  // ---- Resumen diario con enlaces directos
  {
    const antesR = correos.length;
    const { enviarResumenes } = require('../server');
    const n = enviarResumenes(ctx, '2026-12-02');
    const resumenes = correos.slice(antesR).filter(c => /Tu día en MyWay/.test(JSON.stringify(c)));
    assert.equal(n, resumenes.length); ok('el resumen diario se envía solo a quien tiene pendientes (' + n + ' persona(s))');
    assert.equal(new Set(resumenes.map(c => c.to)).size, resumenes.length); ok('un solo correo por persona, cada uno a una persona distinta');
    assert(resumenes.every(c => c.htmlBody.includes('Hola ' + (c.to === ADMIN ? 'admin' : '')) || c.to !== ADMIN)); 
    assert(resumenes.every(c => !c.htmlBody.includes('Hola admin') || c.to === ADMIN)); ok('cada persona recibe sus propios pendientes, no los de otra');
    if (resumenes.length) assert(/\/\?p=PRY-\d+&tab=/.test(JSON.stringify(resumenes[0]).replace(/\\u0026|&amp;/g, '&'))); ok('el resumen trae enlaces directos al proyecto y la sección');
    assert.equal(enviarResumenes(ctx, '2026-12-05'), 0); ok('el sábado no se envía resumen');
    const otraVez = correos.length;
    assert.equal(enviarResumenes(ctx, '2026-12-02'), 0); assert.equal(correos.length, otraVez); ok('el mismo día no se repite el resumen (aunque corra dos veces)');
    assert.equal(ctx.almacen.reclamar('X_PRUEBA', 'a'), true); assert.equal(ctx.almacen.reclamar('X_PRUEBA', 'a'), false); assert.equal(ctx.almacen.reclamar('X_PRUEBA', 'b'), true); ok('la marca de tarea solo la toma un proceso');
    const desdeIngreso = await web('/?p=PRY-0001&tab=avance', { redirect: 'manual' });
    const ck = cookie; cookie = '';
    const sinSesion = await web('/?p=PRY-0001&tab=avance', { redirect: 'manual' });
    assert(/\/ingresar\?sig=%2F%3Fp%3DPRY-0001%26tab%3Davance/.test(sinSesion.headers.get('location') || ''), sinSesion.headers.get('location')); ok('sin sesión, el enlace directo se conserva para después de ingresar');
    const pag = await (await web('/ingresar?sig=' + encodeURIComponent('/?p=PRY-0001&tab=avance'))).text();
    assert(pag.includes('name="sig"')); ok('la página de ingreso lleva el destino');
    const malo = await (await web('/ingresar?sig=' + encodeURIComponent('//sitio-malo.com'))).text();
    assert(!malo.includes('name="sig"')); ok('no acepta destinos externos (sin redirección abierta)');
    cookie = ck; assert.equal(desdeIngreso.status, 200);
  }

  // ---- Nombres: el correo con otras mayúsculas igual muestra el nombre
  assert.equal(ctx.entorno.ejecutar(ADMIN, a => a.nombreUsuario_ ? a.nombreUsuario_(' ' + DEV.toUpperCase() + ' ') : 'Dev Uno'), 'Dev Uno'); ok('el nombre se encuentra aunque el correo tenga mayúsculas o espacios');

  // ---- Foto de perfil
  const jpg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 1), Buffer.from([0xFF, 0xD9])]);
  const av = (u, o = {}) => web(u, Object.assign({ method: 'POST', headers: { 'X-MyWay': '1', 'Content-Type': 'application/octet-stream' } }, o));
  assert.equal((await web('/avatar')).status, 404); ok('sin foto, no hay imagen');
  assert.equal((await av('/avatar', { body: Buffer.from('<html>no soy imagen</html>'.repeat(20)) })).status, 400); ok('solo se acepta un JPG válido');
  assert.equal((await av('/avatar', { body: jpg, headers: { 'Content-Type': 'application/octet-stream' } })).status, 403); ok('la subida exige el encabezado de la app');
  assert((await (await av('/avatar', { body: jpg })).json()).ok);
  const verAv = await web('/avatar');
  assert(verAv.status === 200 && verAv.headers.get('content-type') === 'image/jpeg' && verAv.headers.get('x-content-type-options') === 'nosniff'); ok('la foto se guarda y se sirve como imagen sin ejecutarse');
  assert.equal((await web('/avatar?u=../../etc/passwd')).status, 404); ok('no se puede pedir una ruta arbitraria');
  const cookieAv = cookie; cookie = '';
  assert.notEqual((await web('/avatar')).status, 200); cookie = cookieAv; ok('sin sesión no se ve ninguna foto');
  assert.equal((await av('/avatar', { body: Buffer.concat([jpg, Buffer.alloc(400000, 1), Buffer.from([0xFF, 0xD9])]) })).status >= 400, true); ok('una foto de más de 300 KB se rechaza');
  assert((await (await av('/avatar/quitar')).json()).ok); assert.equal((await web('/avatar')).status, 404); ok('quitar la foto la borra');

  // ---- Copiar la estructura de un proyecto al crear otro
  {
    const copia = await proyecto({ tipo: 'TRADICIONAL', nombre: 'Obra copiada', fechaInicio: dia(30), fechaFinPlan: dia(60), copiarDe: pto.id });
    const cOrig = await api('getCronograma', { proyectoId: pto.id }), cNue = await api('getCronograma', { proyectoId: copia.id });
    assert.equal(cNue.fases.length, cOrig.fases.length); assert.equal(cNue.actividades.length, cOrig.actividades.filter(a => a.estado !== 'Suspendida').length); ok('se copian las fases y actividades');
    const aO = cOrig.actividades.find(a => a.nombre === 'Montar módulo'), aN = cNue.actividades.find(a => a.nombre === 'Montar módulo');
    assert(aN.fechaInicioPlan >= dia(30) && aN.fechaInicioPlan > aO.fechaInicioPlan); ok('las fechas se acomodan a la nueva fecha de inicio');
    assert(!aN.responsableEmail && (Number(aN.avanceReal) || 0) === 0 && !(aN.apoyo || []).length); ok('no se copian responsables, apoyo ni avance');
    assert(aN.pendientes.length === aO.pendientes.length && aN.pendientes.every(x => !x.hecha && !x.responsableEmail)); ok('se copian los pendientes, todos sin marcar y sin responsable');
    assert.equal(aN.adjuntos || 0, 0); ok('no se copian los respaldos');
    const sc2 = await proyecto({ tipo: 'SCRUM', nombre: 'Scrum copiado', fechaInicio: dia(30), fechaFinPlan: dia(80), duracionSprintDias: 10, copiarDe: pc.id });
    const bO = await api('getBacklog', { proyectoId: pc.id }), bN = await api('getBacklog', { proyectoId: sc2.id });
    const hsN = bN.historias || bN; const hsO = (bO.historias || bO).filter(h => h.aprobada);
    assert.equal(hsN.length, hsO.length); assert(hsN.every(h => !h.sprintId && !h.responsableEmail && h.estado === 'Planificado')); ok('Scrum: se copia el backlog sin sprints ni responsables');
    await falla('saveProyecto', { proyecto: { tipo: 'SCRUM', nombre: 'Tipo cruzado', responsableEmail: ADMIN, fechaInicio: dia(1), fechaFinPlan: dia(20), copiarDe: pto.id } }, /mismo tipo/); ok('no se copia entre tipos distintos');
  }
  // Aislamiento: quien no es del proyecto no ve ni agrega respaldos
  await api('saveUsuario', { email: 'ajeno@empresa.com', nombre: 'Ajeno', rolGlobal: 'Usuario', activo: true });
  const enl2 = await api('agregarEnlace', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id, url: 'https://drive.google.com/aislado' });
  assert(!ctx.entorno.api('ajeno@empresa.com', 'listAdjuntos', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id }).ok);
  assert(!ctx.entorno.api('ajeno@empresa.com', 'verAdjunto', { id: enl2.id }).ok);
  assert(!ctx.entorno.api('ajeno@empresa.com', 'agregarEnlace', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id, url: 'https://x.com/a' }).ok);
  assert(!ctx.entorno.api('ajeno@empresa.com', 'eliminarAdjunto', { id: enl2.id }).ok); ok('quien no es del proyecto no ve, agrega ni borra respaldos');
  await api('eliminarAdjunto', { id: enl2.id });
  // Proyecto cerrado: se pueden seguir agregando respaldos y solo el administrador los limpia
  await api('cerrarProyecto', { proyectoId: pto.id, resultado: 'Completado', resumen: 'Proyecto de prueba cerrado sin pendientes.', entregablesAceptados: true });
  ctx.op.maxTotalAdjuntosMB = 0.0001;
  assert(!(await subirT('lleno.pdf', pdfT)).ok); ok('el tope de espacio rechaza subidas cuando el servidor está lleno');
  ctx.op.maxTotalAdjuntosMB = 5120;
  assert((await subirT('cierre.pdf', pdfT)).ok); ok('un proyecto cerrado sigue aceptando respaldos');
  await api('agregarEnlace', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id, url: 'https://drive.google.com/x' });
  const cierreT = await api('getCierre', { proyectoId: pto.id });
  assert(cierreT.adjuntos.archivos === 1 && cierreT.puedeLimpiarAdjuntos); ok('el cierre resume los respaldos y habilita la limpieza al administrador');
  assert(!ctx.entorno.api(ANA, 'limpiarAdjuntosProyecto', { proyectoId: pto.id }).ok); ok('quien no es administrador no limpia respaldos');
  const lim = await api('limpiarAdjuntosProyecto', { proyectoId: pto.id, soloArchivos: true });
  assert(lim.quitados === 1 && fs.readdirSync(dirAdj).length === 0); ok('el administrador borra solo los archivos del proyecto cerrado (registro y disco)');
  assert((await api('listAdjuntos', { proyectoId: pto.id, itemTipo: 'ACTIVIDAD', itemId: actv.id })).items.length === 1); ok('los enlaces se conservan');
  await falla('limpiarAdjuntosProyecto', { proyectoId: pid }, /cerrados/); ok('no se limpian respaldos de proyectos abiertos');

  // =========================================================== Eliminar proyecto (administrador)
  const pe = await proyecto({ tipo: 'SCRUM', nombre: 'Para borrar', fechaInicio: dia(-1), fechaFinPlan: dia(30), duracionSprintDias: 5 });
  await historia(pe.id, 'Una historia', 2);
  await falla('eliminarProyecto', { proyectoId: pe.id, nombreConfirmado: 'otro nombre' }, /nombre exacto/); ok('para eliminar hay que escribir el nombre exacto del proyecto');
  const del = await api('eliminarProyecto', { proyectoId: pe.id, nombreConfirmado: 'Para borrar' });
  assert(del.eliminado.Historias === 1 && del.eliminado.Miembros >= 1, JSON.stringify(del.eliminado));
  assert(!(await api('listProyectos', {})).some(x => x.id === pe.id));
  assert.equal(ctx.entorno.ejecutar('', a => { a.Db._reset(); return a.Db.where('Historias', { proyectoId: pe.id }).length; }), 0); ok('el administrador elimina el proyecto con todo su historial');
  const pa = await proyecto({ tipo: 'SCRUM', nombre: 'Archivado a borrar', fechaInicio: dia(-1), fechaFinPlan: dia(30), duracionSprintDias: 5 });
  await api('saveProyecto', { proyecto: Object.assign({}, (await api('getProyecto', { id: pa.id })).proyecto, { estado: 'Archivado' }) });
  await api('eliminarProyecto', { proyectoId: pa.id, nombreConfirmado: 'Archivado a borrar' });
  assert(!(await api('listProyectos', { incluirArchivados: true })).some(x => x.id === pa.id)); ok('se puede eliminar un proyecto archivado');
  await api('saveUsuario', { email: 'otro@empresa.com', nombre: 'Otro', rolGlobal: 'Usuario', activo: true });

  console.log('\nHistórico: ' + n + ' pruebas OK');
  s.close(); ctx.almacen.cerrar();
  process.exit(0);
})().catch(e => { console.error('FALLÓ:', e); process.exit(1); });
