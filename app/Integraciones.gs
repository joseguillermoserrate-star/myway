/**
 * =====================================================================
 *  Integraciones: Google Chat, "Llevar a Claude" y conector de Claude
 * =====================================================================
 *  Google Chat y Telegram: cada proyecto puede tener el webhook de su
 *  espacio de Chat y/o el grupo de Telegram; los eventos importantes se
 *  publican ahí. El bot de Telegram se configura con TELEGRAM_BOT_TOKEN.
 *
 *  Llevar a Claude: arma un resumen en texto del proyecto para pegarlo en
 *  el Claude de cada persona (gratuito o de pago), sin claves ni costos.
 *
 *  Conector de Claude: cada usuario genera su llave personal; el servidor
 *  conector (Coolify) llama a doPost con esa llave y con el secreto del
 *  servidor. La identidad sale de la llave y se aplican los mismos
 *  permisos y validaciones que en la app.
 * =====================================================================
 */

const ACCIONES_INTEGRACIONES = {
  contextoClaude: apiContextoClaude_,
  probarChat: apiProbarChat_,
  telegramDetectar: apiTelegramDetectar_,
  conectorEstado: apiConectorEstado_,
  conectorCrearLlave: apiConectorCrearLlave_,
  conectorRevocarLlave: apiConectorRevocarLlave_,
  conectorGenerarSecreto: apiConectorGenerarSecreto_
};

// ============================================================ GOOGLE CHAT
function validarWebhookChat_(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (!/^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[\w-]+\/messages\?/.test(u)) {
    throw new Error('El webhook debe ser de Google Chat (empieza con https://chat.googleapis.com/v1/spaces/…). En el espacio: Apps e integraciones → Webhooks → Agregar.');
  }
  return u.substring(0, 500);
}

// ============================================================ TELEGRAM
/** Token del bot (variable TELEGRAM_BOT_TOKEN en Coolify; el servidor la guarda como propiedad). */
function telegramToken_() { return PropertiesService.getScriptProperties().getProperty('TELEGRAM_BOT_TOKEN') || ''; }
function telegramApi_() { return PropertiesService.getScriptProperties().getProperty('TELEGRAM_API') || 'https://api.telegram.org'; }

/** ID del chat: número (los grupos son negativos, p. ej. -1001234567890) o @canal. */
function validarChatTelegram_(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (!/^-?\d{3,20}$/.test(s) && !/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s)) {
    throw new Error('El chat de Telegram debe ser un número (por ejemplo -1001234567890) o un @canal. Usa el botón "Detectar grupo".');
  }
  return s;
}

function llamarTelegram_(metodo, cuerpo) {
  const token = telegramToken_();
  if (!token) throw new Error('Falta configurar el bot de Telegram: agrega la variable TELEGRAM_BOT_TOKEN en Coolify y vuelve a desplegar.');
  const r = UrlFetchApp.fetch(telegramApi_() + '/bot' + token + '/' + metodo, {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true, payload: JSON.stringify(cuerpo || {})
  });
  let j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { j = {}; }
  return { codigo: r.getResponseCode(), datos: j };
}

/** Envía el texto al chat. Si el formato (*negrita*) da error, lo reenvía como texto simple. */
function enviarTelegram_(chatId, texto) {
  let r = llamarTelegram_('sendMessage', { chat_id: chatId, text: texto, parse_mode: 'Markdown', disable_web_page_preview: true });
  if (r.codigo === 400 && /parse/i.test(String(r.datos.description || ''))) {
    r = llamarTelegram_('sendMessage', { chat_id: chatId, text: String(texto).replace(/\*/g, ''), disable_web_page_preview: true });
  }
  if (r.codigo >= 300 || !r.datos.ok) return 'ERROR ' + r.codigo + (r.datos.description ? ': ' + String(r.datos.description).substring(0, 150) : '');
  return 'ENVIADO';
}

/** Lista los grupos donde está el bot (según los mensajes recientes que recibió). */
function apiTelegramDetectar_(q) {
  const p = Db.get('Proyectos', requerido_(q.proyectoId, 'proyecto'));
  if (!p) throw new Error('Proyecto no encontrado.');
  Auth.require(p.id, 'PROY_CONFIG');
  const r = llamarTelegram_('getUpdates', { limit: 100, allowed_updates: ['message', 'my_chat_member', 'channel_post'] });
  if (r.codigo === 401) throw new Error('Telegram rechazó el token del bot. Revisa TELEGRAM_BOT_TOKEN en Coolify.');
  if (r.codigo === 409) throw new Error('El bot tiene un webhook configurado y no puede listar grupos. Escribe el ID del chat a mano.');
  if (r.codigo >= 300 || !r.datos.ok) throw new Error('No se pudo consultar Telegram (' + r.codigo + ').');
  const vistos = {};
  (r.datos.result || []).forEach(function (u) {
    const m = u.message || u.channel_post || u.my_chat_member || {};
    const c = m.chat;
    if (!c || c.type === 'private') return;
    vistos[c.id] = { id: String(c.id), titulo: c.title || c.username || String(c.id), tipo: c.type };
  });
  const chats = Object.keys(vistos).map(function (k) { return vistos[k]; });
  return { chats: chats, bot: true };
}

// ============================================================ AVISOS (Google Chat + Telegram)
function registrarAviso_(proy, tipo, texto, estado) {
  try {
    Db.tx(function (tx) { tx.append('Notificaciones', { fecha: new Date(), tipo: tipo, destinatarios: proy.id, asunto: String(texto).substring(0, 200), estado: estado }); });
  } catch (e) { /* la bitácora no debe romper la acción */ }
}

/** Publica el mensaje en el Chat y/o Telegram del proyecto. Nunca interrumpe la acción principal. */
function avisarChat_(p, texto) {
  const proy = p && p.id ? (Db.get('Proyectos', p.id) || p) : p;
  if (!proy || (!proy.chatWebhook && !proy.telegramChatId)) return false;
  let alguno = false;
  const registrar = function (tipo, estado) { if (estado === 'ENVIADO') alguno = true; registrarAviso_(proy, tipo, texto, estado); };
  if (proy.chatWebhook) {
    let estado = 'ENVIADO';
    try {
      const r = UrlFetchApp.fetch(proy.chatWebhook, {
        method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
        payload: JSON.stringify({ text: texto })
      });
      if (r.getResponseCode() >= 300) estado = 'ERROR ' + r.getResponseCode();
    } catch (e) { estado = 'ERROR: ' + String(e.message || e).substring(0, 200); }
    registrar('CHAT', estado);
  }
  if (proy.telegramChatId) {
    let estado;
    try { estado = enviarTelegram_(proy.telegramChatId, texto); } catch (e) { estado = 'ERROR: ' + String(e.message || e).substring(0, 200); }
    registrar('TELEGRAM', estado);
  }
  return alguno;
}

function apiProbarChat_(q) {
  const p = Db.get('Proyectos', requerido_(q.proyectoId, 'proyecto'));
  if (!p) throw new Error('Proyecto no encontrado.');
  Auth.require(p.id, 'PROY_CONFIG');
  if (!p.chatWebhook && !p.telegramChatId) throw new Error('Primero guarda el webhook de Google Chat o el grupo de Telegram en la configuración del proyecto.');
  const texto = '✅ *' + p.nombre + '*: el seguimiento del proyecto quedó conectado a este chat.';
  const res = [];
  if (p.telegramChatId) {
    const e = enviarTelegram_(p.telegramChatId, texto);
    registrarAviso_(p, 'TELEGRAM', texto, e);
    if (e !== 'ENVIADO') throw new Error('Telegram no aceptó el mensaje (' + e + '). Revisa que el bot siga en el grupo y que el ID sea correcto.');
    res.push('Telegram');
  }
  if (p.chatWebhook) {
    if (!avisarChat_(Object.assign({}, p, { telegramChatId: '' }), texto)) throw new Error('Google Chat rechazó el mensaje. Revisa que el webhook esté completo y siga activo.');
    res.push('Google Chat');
  }
  return { enviados: res };
}

// ============================================================ LLEVAR A CLAUDE (resumen en texto)
function pctTxt_(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }
function fechaTxt_(s) { return s ? String(s).substring(0, 10).split('-').reverse().join('/') : '—'; }

/** Resumen del proyecto en texto plano, pensado para que Claude lo analice. */
function contextoProyecto_(p) {
  const L = [];
  const r = resumenProyecto_(p);
  L.push('PROYECTO: ' + p.nombre + ' (' + (p.tipo === 'SCRUM' ? 'Scrum' : 'Tradicional') + ')' + (r.area ? ' · Área: ' + r.area : ''));
  L.push((p.tipo === 'SCRUM' ? 'Product Owner: ' : 'Jefe de proyecto: ') + r.responsable + (r.facilitador ? ' · Scrum Master: ' + r.facilitador : ''));
  L.push('Periodo: ' + fechaTxt_(p.fechaInicio) + ' a ' + fechaTxt_(p.fechaFinPlan) + ' · Estado: ' + p.estado + ' · Fecha de corte: ' + fechaTxt_(hoy_()));
  if (p.objetivo) L.push('Objetivo: ' + p.objetivo);
  const nHist = registrosHistoricos_(p.id);
  if (p.cargaHistorica) L.push('CARGA HISTÓRICA ACTIVA: se están cargando registros con fechas pasadas.');
  if (nHist) L.push('Incluye ' + nHist + ' registro(s) cargados con fecha pasada (carga histórica, auditados).');
  L.push('');
  if (p.tipo === 'SCRUM') {
    const d = apiGetDashboardScrum_({ proyectoId: p.id });
    L.push('DIAGNÓSTICO: ' + d.diagnostico.titulo + ' ' + (d.diagnostico.detalle || ''));
    if (!d.sinLineaBase) L.push('Avance ejecutado ' + pctTxt_(d.indicadores.realPct) + ' frente a ' + pctTxt_(d.indicadores.planPct) + ' planificado (semáforo ' + d.indicadores.semaforo + '). Fin comprometido: ' + fechaTxt_(d.fechaFinLB) + '.');
    const s = d.sprintActual;
    if (s) L.push('Sprint en curso: ' + s.nombre + ' (objetivo: ' + (s.objetivo || '—') + '): ' + s.hechos + ' de ' + s.puntos + ' puntos ejecutados, ' + s.diasRestantes + ' día(s) hábil(es) restante(s)' + (s.agregados ? ', ' + s.agregados + ' puntos agregados durante el sprint' : '') + '.');
    if (d.pronostico.suficiente && d.pronostico.fecha85) L.push('Pronóstico Monte Carlo: 50% de probabilidad de terminar antes del ' + fechaTxt_(d.pronostico.fecha50) + ', 85% antes del ' + fechaTxt_(d.pronostico.fecha85) + '. Puntos pendientes: ' + d.restantes + '.');
    if (d.velocidad.length) L.push('Velocidad (comprometido al inicio + agregado durante el sprint / completado): ' + d.velocidad.map(function (v) { return v.sprint + ' ' + v.comprometido + (v.agregado ? '+' + v.agregado : '') + '/' + v.completado; }).join(', ') + '.');
    if (d.costos && d.costos.aviso) L.push('Aviso de costos: ' + d.costos.aviso);
    if (d.cambios.n) L.push('Cambios de alcance: ' + d.cambios.n + ' (neto ' + (d.cambios.neto > 0 ? '+' : '') + d.cambios.neto + ' puntos), ' + d.cambios.sinVersion + ' sin versionar.');
    if (d.pareto.length) L.push('Motivos de desfase: ' + d.pareto.map(function (m) { return m.motivo + ' (' + m.unidades + ' pts, ' + m.registros + ' vez/veces)'; }).join('; ') + '.');
    if (d.cumplimientoDaily != null) L.push('Cumplimiento del daily: ' + pctTxt_(d.cumplimientoDaily) + '. Impedimentos abiertos: ' + d.impedimentos + '.');
    const t = apiGetTablero_({ proyectoId: p.id });
    if (t.sprint) {
      L.push('');
      L.push('TABLERO ' + t.sprint.nombre + ':');
      t.columnas.forEach(function (c) {
        L.push('- ' + c.estado + ': ' + (c.historias.length ? c.historias.map(function (h) {
          return (h.codigo ? h.codigo + ' ' : '') + h.titulo + ' [' + (h.puntos === '' ? '?' : h.puntos) + ' pts' + (h.responsable ? ', ' + h.responsable : '') + (h.vencida ? ', vencida' : '') +
            (c.estado === 'Ejecutado' ? (h.aceptada ? ', aceptada por el PO' : (t.exigeAceptacion ? ', falta aceptación del PO' : '')) : '') +
            (h.vecesArrastrada ? ', arrastrada ' + h.vecesArrastrada + ' vez/veces' : '') + (h.observacion && c.estado === 'Observado' ? ', observación: ' + h.observacion : '') + ']';
        }).join('; ') : 'ninguna'));
      });
    }
    const daily = apiGetDaily_({ proyectoId: p.id });
    if (daily.impedimentos.length) {
      L.push('');
      L.push('IMPEDIMENTOS ABIERTOS:');
      daily.impedimentos.forEach(function (i) { L.push('- ' + i.usuario + ' (' + fechaTxt_(i.fecha) + '): ' + i.impedimento); });
    }
    const ev = apiListEventos_({ proyectoId: p.id });
    if (ev.pendientes.length) {
      L.push('');
      L.push('ACUERDOS PENDIENTES:');
      ev.pendientes.forEach(function (a) { L.push('- ' + a.descripcion + ' (' + a.responsable + (a.fechaLimite ? ', hasta ' + fechaTxt_(a.fechaLimite) : '') + (a.vencido ? ', VENCIDO' : '') + ')'); });
    }
  } else {
    const d = apiGetDashboardTradicional_({ proyectoId: p.id });
    L.push('DIAGNÓSTICO: ' + d.diagnostico.titulo + ' ' + (d.diagnostico.detalle || ''));
    if (!d.sinLineaBase) L.push('Avance real ' + pctTxt_(d.indicadores.realPct) + ' frente a ' + pctTxt_(d.indicadores.planPct) + ' planificado. Fin comprometido ' + fechaTxt_(d.fechaFinLB) + ', fin proyectado ' + fechaTxt_(d.fechaFinProyectada) + '.');
    L.push('Actividades: ' + d.conteo.actividades + ', terminadas ' + d.conteo.finalizadas + ', atrasadas ' + d.conteo.atrasadas + ', vencidas ' + d.conteo.vencidas + '.');
    if (d.focos.length) L.push('Dónde está el atraso: ' + d.focos.map(function (f) { return f.codigoEdt + ' ' + f.nombre + ' (' + (f.responsable || 'sin responsable') + ')'; }).join('; ') + '.');
    if (d.pareto.length) L.push('Motivos de desfase: ' + d.pareto.map(function (m) { return m.motivo + ' (' + m.dias + ' días)'; }).join('; ') + '.');
    if (d.costos && !d.costos.sinPresupuesto) L.push('Costos: presupuesto ' + d.costos.moneda + ' ' + Math.round(d.costos.bac) + ', estimado al terminar ' + Math.round(d.costos.eac) + (d.costos.cpi != null ? ', índice de costo ' + d.costos.cpi : '') + '.' + (d.costos.aviso ? ' ' + d.costos.aviso : ''));
    L.push('');
    L.push('FASES:');
    d.fases.forEach(function (f) { L.push('- ' + f.codigoEdt + ' ' + f.nombre + ': real ' + pctTxt_(f.real) + ' vs plan ' + pctTxt_(f.plan) + (f.atrasadas ? ', ' + f.atrasadas + ' atrasada(s)' : '')); });
  }
  if (p.modRiesgos) {
    const rs = Db.where('Riesgos', { proyectoId: p.id }).filter(function (x) { return x.estado === 'Abierto' || x.estado === 'En seguimiento'; });
    if (rs.length) { L.push(''); L.push('RIESGOS ABIERTOS:'); rs.forEach(function (x) { L.push('- ' + x.titulo + ' (nivel ' + nivelRiesgo_(x).nivel + ', ' + x.respuesta + ')'); }); }
  }
  const inc = Db.where('Incidencias', { proyectoId: p.id }).filter(function (i) { return i.estado !== 'Resuelta'; });
  if (inc.length) { L.push(''); L.push('INCIDENCIAS ABIERTAS:'); inc.forEach(function (i) { L.push('- ' + i.titulo + ' (prioridad ' + i.prioridad + (i.fechaLimite ? ', hasta ' + fechaTxt_(i.fechaLimite) : '') + ')'); }); }
  return L.join('\n');
}

/** Texto para el botón "Llevar a Claude". tipo: estado | retro | historias */
function apiContextoClaude_(q) {
  const p = Db.get('Proyectos', requerido_(q.proyectoId, 'proyecto'));
  if (!p) throw new Error('Proyecto no encontrado.');
  Auth.requireView(p.id);
  const base = contextoProyecto_(p);
  if (q.tipo === 'retro' && p.tipo === 'SCRUM') {
    const ev = apiListEventos_({ proyectoId: p.id });
    const r = ev.eventos.filter(function (e) { return e.id === q.eventoId; })[0] || ev.eventos.filter(function (e) { return e.tipo === 'RETRO'; })[0];
    if (!r) throw new Error('No hay una retrospectiva registrada.');
    return { texto: 'Eres un Scrum Master experimentado. Con los datos de esta retrospectiva y el estado del proyecto, resume en pocas líneas los patrones que se repiten, ' +
      'qué acuerdos funcionaron y propón como máximo 3 acuerdos nuevos, concretos y medibles (con responsable sugerido). Responde en español.\n\n' +
      'RETROSPECTIVA ' + fechaTxt_(r.fecha) + ' (' + r.sprints.join(', ') + ')\nSalió bien:\n' + (r.bien || '—') + '\nA mejorar:\n' + (r.mejorar || '—') + '\nNotas: ' + (r.acta || '—') +
      '\nAcuerdos: ' + (r.acuerdos.map(function (a) { return a.descripcion + ' (' + a.responsable + ', ' + a.estado + ')'; }).join('; ') || '—') + '\n\n' + base };
  }
  if (q.tipo === 'historias') {
    return { texto: 'Eres un Product Owner experimentado. A partir del texto que pegaré abajo, redacta historias de usuario con el formato "Como [rol], quiero [acción], para [beneficio]", ' +
      'cada una con criterios de aceptación (uno por línea, verificables) y una estimación sugerida en puntos Fibonacci (1, 2, 3, 5, 8, 13). Divide las que superen 13 puntos. ' +
      'Tipos de usuario ya usados en el proyecto: ' + (String(p.rolesUsuario || '').split('|').filter(Boolean).join(', ') || 'ninguno todavía') + '. Responde en español, en una tabla.\n\n' +
      'Contexto del proyecto:\n' + base + '\n\nTEXTO (requerimiento, acta o correo):\n[pega aquí el texto]' };
  }
  return { texto: 'Analiza el estado de este proyecto como un PMO experimentado. Explica en lenguaje simple para gerencia: cómo va, dónde está el atraso y por qué, ' +
    'qué riesgos ves y 3 acciones concretas para la próxima semana. Sé breve (máximo 12 líneas) y responde en español.\n\n' + base };
}

// ============================================================ CONECTOR: llaves personales
function hashLlave_(llave) {
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(llave), Utilities.Charset.UTF_8);
  return b.map(function (x) { return ('0' + ((x + 256) % 256).toString(16)).slice(-2); }).join('');
}

function apiConectorEstado_() {
  const u = Auth.requireUser();
  const hoy = hoy_();
  const llaves = Db.where('LlavesConector', {}).filter(function (k) { return String(k.email).toLowerCase() === u.email && k.activo; })
    .map(function (k) { return { id: k.id, nombre: k.nombre, prefijo: k.prefijo, creado: k.creado, vence: k.vence, vencida: k.vence < hoy, ultimoUso: k.ultimoUso, usos: k.usos || 0 }; });
  const out = { activo: !!ajuste_('conector.activo'), url: ajuste_('conector.url') || '', llaves: llaves, admin: Auth.isAdmin() };
  if (Auth.isAdmin()) out.tieneSecreto = !!PropertiesService.getScriptProperties().getProperty('CONECTOR_SECRETO');
  return out;
}

function apiConectorCrearLlave_(q) {
  const u = Auth.requireUser();
  if (!ajuste_('conector.activo')) throw new Error('El administrador todavía no activó el conector de Claude (Ajustes → Parámetros).');
  const url = ajuste_('conector.url');
  if (!url) throw new Error('Falta configurar la dirección del servidor conector (Ajustes → Parámetros).');
  const activas = Db.where('LlavesConector', {}).filter(function (k) { return String(k.email).toLowerCase() === u.email && k.activo && k.vence >= hoy_(); });
  if (activas.length >= 3) throw new Error('Ya tienes 3 llaves activas. Revoca una antes de crear otra.');
  const llave = 'spk_' + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  const dias = Number(ajuste_('conector.diasVigencia')) || 180;
  const nombre = txt_(q.nombre, 60) || 'Mi Claude';
  return Db.tx(function (tx) {
    const k = tx.insert('LlavesConector', { email: u.email, nombre: nombre, prefijo: llave.substring(0, 12), hash: hashLlave_(llave),
      vence: Calc.addDays(hoy_(), dias), usos: 0, activo: true });
    // La llave completa se muestra UNA sola vez: solo se guarda su huella (hash)
    return { id: k.id, nombre: nombre, vence: k.vence, urlConector: url + '/mcp/' + llave };
  });
}

function apiConectorRevocarLlave_(q) {
  const u = Auth.requireUser();
  const k = Db.get('LlavesConector', requerido_(q.id, 'llave'));
  if (!k) throw new Error('Llave no encontrada.');
  if (String(k.email).toLowerCase() !== u.email && !Auth.isAdmin()) throw new Error('Solo puedes revocar tus propias llaves.');
  return Db.tx(function (tx) { tx.update('LlavesConector', k.id, { activo: false }); return true; });
}

/** Genera (o renueva) el secreto que comparte el servidor conector con esta app. Se muestra una sola vez. */
function apiConectorGenerarSecreto_() {
  Auth.requireAdmin();
  const secreto = 'srv_' + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('CONECTOR_SECRETO', secreto);
  Db.tx(function (tx) { tx.append('Auditoria', { fecha: new Date(), email: Auth.email(), tabla: 'Conector', registroId: 'SECRETO', accion: 'RENOVAR', campo: '', antes: '', despues: '' }); });
  return { secreto: secreto };
}

// ============================================================ CONECTOR: punto de entrada
/** Comparación en tiempo constante (evita adivinar el secreto por tiempos de respuesta). */
function iguales_(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/**
 * Llamado por el servidor conector (segunda implementación de la web app,
 * con acceso "Cualquier persona"). Cuerpo JSON: { secreto, llave, accion, payload }.
 */
function doPost(e) {
  let cuerpo = {};
  try { cuerpo = JSON.parse(e && e.postData ? e.postData.contents : '{}'); } catch (err) { cuerpo = {}; }
  const r = conectorEjecutar_(cuerpo);
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function conectorEjecutar_(b) {
  try {
    Auth._reset(); Db._reset(); _ultimosSnapshots = null;
    if (!ajuste_('conector.activo')) throw new Error('El conector de Claude está desactivado en la app.');
    const secreto = PropertiesService.getScriptProperties().getProperty('CONECTOR_SECRETO');
    if (!secreto || !iguales_(b.secreto, secreto)) throw new Error('Servidor conector no autorizado.');
    const llave = String(b.llave || '');
    if (!/^spk_[0-9a-f]{64}$/.test(llave)) throw new Error('Llave inválida. Genera una nueva en la app: botón "Claude".');
    const h = hashLlave_(llave);
    const k = Db.all('LlavesConector').filter(function (x) { return x.hash === h; })[0];
    if (!k || !k.activo) throw new Error('Esta llave fue revocada o no existe. Genera una nueva en la app: botón "Claude".');
    if (k.vence < hoy_()) throw new Error('Tu llave venció el ' + fechaTxt_(k.vence) + '. Genera una nueva en la app: botón "Claude".');
    Auth._comoUsuario(k.email);
    if (!Auth.user()) throw new Error('Tu usuario está inactivo en la app.');
    const fn = ACCIONES_CONECTOR[b.accion];
    if (!fn) throw new Error('Acción no disponible desde Claude: ' + b.accion);
    const data = fn(b.payload || {});
    try { Db.tx(function (tx) { tx.update('LlavesConector', k.id, { ultimoUso: new Date(), usos: (Number(k.usos) || 0) + 1 }); }); } catch (err) { /* no bloquea */ }
    return JSON.parse(JSON.stringify({ ok: true, data: data === undefined ? null : data }));
  } catch (e) {
    console.error('conector', b && b.accion, e && e.stack ? e.stack : e);
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
}

// ============================================================ CONECTOR: acciones (respuestas compactas)
function normal_(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim(); }

/** Busca un proyecto visible por id o por parte del nombre. */
function resolverProyecto_(ref, incluirArchivados) {
  const r = normal_(ref);
  if (!r) throw new Error('Indica el proyecto (nombre o código).');
  const vis = proyectosVisibles_().filter(function (p) { return incluirArchivados || p.estado !== 'Archivado'; });
  const exacto = vis.filter(function (p) { return normal_(p.id) === r || normal_(p.nombre) === r; })[0];
  if (exacto) return exacto;
  const varios = vis.filter(function (p) { return normal_(p.nombre).indexOf(r) >= 0; });
  if (varios.length === 1) return varios[0];
  if (!varios.length) throw new Error('No encontré un proyecto "' + ref + '" entre los tuyos. Tus proyectos: ' + vis.map(function (p) { return p.nombre + ' (' + p.id + ')'; }).join(', ') + '.');
  throw new Error('Hay varios proyectos que coinciden con "' + ref + '": ' + varios.map(function (p) { return p.nombre + ' (' + p.id + ')'; }).join(', ') + '. Indica cuál.');
}

function resolverHistoria_(p, ref) {
  const r = normal_(ref);
  const hs = historiasProyecto_(p.id);
  const exacta = hs.filter(function (h) { return normal_(h.id) === r || (h.codigo && normal_(h.codigo) === r) || normal_(h.titulo) === r; })[0];
  if (exacta) return exacta;
  const varias = hs.filter(function (h) { return normal_(h.titulo).indexOf(r) >= 0; });
  if (varias.length === 1) return varias[0];
  if (!varias.length) throw new Error('No encontré la historia "' + ref + '" en ' + p.nombre + '.');
  throw new Error('Varias historias coinciden con "' + ref + '": ' + varias.slice(0, 8).map(function (h) { return (h.codigo || h.id) + ' ' + h.titulo; }).join('; ') + '.');
}

function resolverActividad_(p, ref) {
  const r = normal_(ref);
  const acts = actividadesProyecto_(p.id);
  const exacta = acts.filter(function (a) { return normal_(a.id) === r || normal_(a.codigoEdt) === r || normal_(a.nombre) === r; })[0];
  if (exacta) return exacta;
  const varias = acts.filter(function (a) { return normal_(a.nombre).indexOf(r) >= 0; });
  if (varias.length === 1) return varias[0];
  if (!varias.length) throw new Error('No encontré la actividad "' + ref + '" en ' + p.nombre + '.');
  throw new Error('Varias actividades coinciden con "' + ref + '": ' + varias.slice(0, 8).map(function (a) { return a.codigoEdt + ' ' + a.nombre; }).join('; ') + '.');
}

function resolverMotivo_(ref) {
  if (!ref) return '';
  const r = normal_(ref);
  const ms = Db.all('Motivos').filter(function (m) { return m.activo; });
  const m = ms.filter(function (x) { return normal_(x.id) === r || normal_(x.codigo) === r; })[0] || ms.filter(function (x) { return normal_(x.motivo).indexOf(r) >= 0; })[0];
  if (!m) throw new Error('Motivo no reconocido. Opciones: ' + ms.map(function (x) { return x.motivo; }).join('; ') + '.');
  return m.id;
}

function listaMotivos_() { return Db.all('Motivos').filter(function (m) { return m.activo; }).map(function (m) { return m.motivo; }); }

/**
 * Editar, aprobar y asignar historias a sprints desde Claude es solo para el
 * administrador y el líder del proyecto (el responsable: Product Owner en Scrum).
 * Además se aplican los permisos normales de la app.
 */
function requiereLiderOAdmin_(p, que) {
  if (Auth.isAdmin()) return;
  if (p.responsableEmail && String(p.responsableEmail).toLowerCase() === Auth.email()) return;
  throw new Error('Solo un administrador o el líder del proyecto (' + (nombreUsuario_(p.responsableEmail) || 'sin asignar') + ') puede ' + que + ' desde Claude.');
}

function proyectoScrumConector_(ref) {
  const p = resolverProyecto_(ref);
  if (p.tipo !== 'SCRUM') throw new Error(p.nombre + ' es un proyecto tradicional: no tiene historias ni sprints.');
  return p;
}

/** Sprint por nombre, número ("3", "Sprint 3"), id, "actual" (en curso) o "siguiente" (el próximo planificado). */
function resolverSprint_(p, ref) {
  const r = normal_(ref);
  const ss = sprintsProyecto_(p.id);
  if (!ss.length) throw new Error(p.nombre + ' aún no tiene sprints.');
  const opciones = function () { return ss.filter(function (s) { return s.estado !== 'Cerrado'; }).map(function (s) { return nombreSprint_(s) + ' (' + s.estado + ')'; }).join(', '); };
  if (r === 'actual' || r === 'en curso' || r === 'activo') {
    const a = sprintActivo_(p.id);
    if (!a) throw new Error('No hay un sprint en curso. Sprints abiertos: ' + opciones() + '.');
    return a;
  }
  if (r === 'siguiente' || r === 'proximo') {
    const sig = ss.filter(function (s) { return s.estado === 'Planificado'; })[0];
    if (!sig) throw new Error('No hay un sprint planificado siguiente.');
    return sig;
  }
  const num = (r.match(/^(?:sprint\s*)?(\d+)$/) || [])[1];
  const s = ss.filter(function (x) { return normal_(x.id) === r || normal_(nombreSprint_(x)) === r || (num && Number(x.numero) === Number(num)); })[0];
  if (!s) throw new Error('No encontré el sprint "' + ref + '". Sprints abiertos: ' + opciones() + '.');
  return s;
}

/** Miembro activo por correo o parte del nombre; "" o "nadie" quita el responsable. */
function resolverMiembro_(p, ref) {
  const r = normal_(ref);
  if (!r || r === 'nadie' || r === 'ninguno') return '';
  const ms = Db.where('Miembros', { proyectoId: p.id }).filter(function (m) { return m.activo; }).map(function (m) {
    return { email: String(m.email).toLowerCase(), nombre: nombreUsuario_(m.email) || m.email };
  });
  const exacto = ms.filter(function (m) { return m.email === r || normal_(m.nombre) === r; })[0];
  if (exacto) return exacto.email;
  const varios = ms.filter(function (m) { return normal_(m.nombre).indexOf(r) >= 0 || m.email.indexOf(r) >= 0; });
  if (varios.length === 1) return varios[0].email;
  if (!varios.length) throw new Error('"' + ref + '" no es miembro de ' + p.nombre + '. Miembros: ' + ms.map(function (m) { return m.nombre; }).join(', ') + '.');
  throw new Error('Varias personas coinciden con "' + ref + '": ' + varios.map(function (m) { return m.nombre + ' (' + m.email + ')'; }).join(', ') + '.');
}

const ACCIONES_CONECTOR = {
  quienSoy: function () {
    const u = Auth.user();
    return { nombre: u.nombre, email: u.email, administrador: Auth.isAdmin(), fecha: hoy_(),
      proyectos: proyectosVisibles_().filter(function (p) { return p.estado === 'Activo'; }).length };
  },

  misPendientes: function () {
    const p = apiMisPendientes_();
    return {
      dailyPorRegistrar: p.scrum.daily.map(function (x) { return x.proyecto + ' (' + x.sprint + ')'; }),
      historiasVencidas: p.scrum.historias.map(function (h) { return h.proyecto + ': ' + h.titulo + ' (' + h.estado + ', comprometida ' + fechaTxt_(h.fechaFinPlan) + ')'; }),
      actividadesPorReportar: p.actividades.map(function (a) { return a.proyecto + ': ' + a.codigoEdt + ' ' + a.nombre + ' (va ' + a.avance + '%, debería ' + Math.round(a.esperado * 100) + '%)'; }),
      acuerdos: p.scrum.acuerdos.map(function (a) { return a.proyecto + ': ' + a.descripcion + (a.fechaLimite ? ' (hasta ' + fechaTxt_(a.fechaLimite) + (a.vencido ? ', vencido' : '') + ')' : ''); }),
      aprobaciones: p.aprobaciones.map(function (a) { return a.proyecto + ': línea base v' + a.version + ' (' + a.justificacion + ')'; }),
      incidencias: p.incidencias.map(function (i) { return i.proyecto + ': ' + i.titulo + ' (prioridad ' + i.prioridad + ')'; }),
      historiasPorAprobar: p.scrum.borradores.map(function (b) { return b.proyecto + ': ' + b.cantidad; })
    };
  },

  listarProyectos: function () {
    return apiListProyectos_({}).map(function (r) {
      return { id: r.id, nombre: r.nombre, tipo: r.tipo === 'SCRUM' ? 'Scrum' : 'Tradicional', area: r.area, estado: r.estado, miRol: r.miRol, lider: r.responsable,
        avanceReal: r.indicadores ? pctTxt_(r.indicadores.realPct) : 'sin línea base', avancePlan: r.indicadores ? pctTxt_(r.indicadores.planPct) : '',
        semaforo: r.indicadores ? r.indicadores.semaforo : '', fin: fechaTxt_(r.fechaFinPlan) };
    });
  },

  resumenProyecto: function (q) {
    const p = resolverProyecto_(q.proyecto);
    Auth.requireView(p.id);
    return { texto: contextoProyecto_(p) };
  },

  verBacklog: function (q) {
    const p = resolverProyecto_(q.proyecto);
    if (p.tipo !== 'SCRUM') throw new Error(p.nombre + ' es un proyecto tradicional: usa verCronograma.');
    const b = apiGetBacklog_({ proyectoId: p.id });
    const f = q.filtro || 'pendientes';
    return b.historias.filter(function (h) {
      if (f === 'sin_sprint') return !h.sprintId && h.estado !== ESTADO_HECHO;
      if (f === 'por_aprobar') return !h.aprobada;
      if (f === 'todas') return true;
      return h.estado !== ESTADO_HECHO;
    }).slice(0, 120).map(function (h) {
      return { codigo: h.codigo || h.id, titulo: h.titulo, puntos: h.puntos === '' ? 'sin estimar' : h.puntos, preparacion: h.dor, etapa: h.estado,
        sprint: h.sprint || 'backlog', prioridad: h.prioridad, responsable: h.responsable || '', epica: h.epica };
    });
  },

  verHistoria: function (q) {
    const p = resolverProyecto_(q.proyecto);
    Auth.requireView(p.id);
    const h = resolverHistoria_(p, q.historia);
    const b = apiGetBacklog_({ proyectoId: p.id }).historias.filter(function (x) { return x.id === h.id; })[0];
    return { codigo: h.codigo || h.id, titulo: h.titulo, como: h.como, quiero: h.quiero, para: h.para, criterios: h.criterios, puntos: h.puntos, prioridad: h.prioridad,
      etapa: h.estado, sprint: b.sprint || 'backlog', fechaComprometida: fechaTxt_(h.fechaFinPlan), responsable: b.responsable, preparacion: b.dor,
      vecesArrastrada: h.vecesArrastrada || 0, observacion: h.observacion, tareas: b.tareas.map(function (t) { return (t.hecha ? '[x] ' : '[ ] ') + t.descripcion + (t.responsableEmail ? ' — ' + nombreUsuario_(t.responsableEmail) + (t.responsable2Email ? ' + ' + nombreUsuario_(t.responsable2Email) : '') : ' — sin asignar') + (t.fechaPlan && !t.hecha ? ' (programada ' + t.fechaPlan + ')' : ''); }) };
  },

  verTablero: function (q) {
    const p = resolverProyecto_(q.proyecto);
    if (p.tipo !== 'SCRUM') throw new Error(p.nombre + ' es un proyecto tradicional: usa verCronograma.');
    const t = apiGetTablero_({ proyectoId: p.id });
    if (!t.sprint) return { mensaje: 'El proyecto aún no tiene sprints.' };
    return { sprint: t.sprint.nombre, estado: t.sprint.estado, objetivo: t.sprint.objetivo, fin: fechaTxt_(t.sprint.fechaFin), diasRestantes: t.sprint.diasRestantes,
      columnas: t.columnas.map(function (c) {
        return { etapa: c.estado, puntos: c.puntos, historias: c.historias.map(function (h) {
          return (h.codigo ? h.codigo + ' ' : '') + h.titulo + ' · ' + (h.puntos === '' ? '?' : h.puntos) + ' pts' + (h.responsable ? ' · ' + h.responsable : '') +
            (h.vencida ? ' · VENCIDA' : '') + (h.diasEnEstado && c.estado === 'En Progreso' ? ' · ' + h.diasEnEstado + ' días en la etapa' : '') + (h.impedimento && c.estado !== ESTADO_HECHO ? ' · impedimento: ' + h.impedimento : '');
        }) };
      }) };
  },

  verDaily: function (q) {
    const p = resolverProyecto_(q.proyecto);
    if (p.tipo !== 'SCRUM') throw new Error('El daily es solo para proyectos Scrum.');
    const d = apiGetDaily_({ proyectoId: p.id, fecha: q.fecha || '' });
    if (!d.sprint) return { mensaje: 'Todavía no hay un sprint iniciado.' };
    const dia = q.fecha || d.hoy;
    return { sprint: d.sprint.nombre, fecha: fechaTxt_(dia), cumplimientoSprint: pctTxt_(d.cumplimiento),
      reunionRealizada: (d.reuniones.filter(function (r) { return r.fecha === dia; })[0] || {}).realizado,
      registros: d.historial.map(function (r) { return r.usuario + ': hizo "' + r.hice + '", hará "' + r.hare + '"' + (r.tieneImpedimento ? ', impedimento: ' + r.impedimento : '') + (r.tardio ? ' (tardío)' : ''); }),
      faltan: d.filas.filter(function (f) { const c = f.celdas.filter(function (x) { return x.fecha === dia; })[0]; return c && (c.estado === 'falta' || c.estado === 'pendiente'); }).map(function (f) { return f.nombre; }),
      impedimentosAbiertos: d.impedimentos.map(function (i) { return i.usuario + ' (' + fechaTxt_(i.fecha) + '): ' + i.impedimento; }) };
  },

  verCronograma: function (q) {
    const p = resolverProyecto_(q.proyecto);
    if (p.tipo !== 'TRADICIONAL') throw new Error(p.nombre + ' es un proyecto Scrum: usa verTablero o verBacklog.');
    const c = apiGetCronograma_({ proyectoId: p.id });
    const fases = {};
    c.fases.forEach(function (f) { fases[f.id] = f.codigoEdt + ' ' + f.nombre; });
    return c.actividades.filter(function (a) { return q.soloAbiertas === false || (a.estado !== 'Finalizada' && a.estado !== 'Suspendida'); }).slice(0, 150).map(function (a) {
      return { codigo: a.codigoEdt, actividad: a.nombre, fase: fases[a.faseId], responsable: a.responsable || nombreUsuario_(a.responsableEmail), inicio: fechaTxt_(a.fechaInicioPlan),
        fin: fechaTxt_(a.fechaFinPlan), avance: (Number(a.avanceReal) || 0) + '%', estado: a.estado };
    });
  },

  verEventos: function (q) {
    const p = resolverProyecto_(q.proyecto);
    if (p.tipo !== 'SCRUM') throw new Error('Los eventos Scrum son solo para proyectos Scrum.');
    const l = apiListEventos_({ proyectoId: p.id });
    return {
      acuerdosPendientes: l.pendientes.map(function (a) { return a.descripcion + ' (' + a.responsable + (a.fechaLimite ? ', hasta ' + fechaTxt_(a.fechaLimite) : '') + (a.vencido ? ', VENCIDO' : '') + ')'; }),
      ultimosEventos: l.eventos.slice(0, 6).map(function (e) {
        return { tipo: e.tipoNombre, fecha: fechaTxt_(e.fecha), sprints: e.sprints.join(', '), salioBien: e.bien, aMejorar: e.mejorar, acta: e.acta,
          acuerdos: e.acuerdos.map(function (a) { return a.descripcion + ' (' + a.responsable + ', ' + a.estado + ')'; }) };
      })
    };
  },

  registrarDaily: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const imp = txt_(q.impedimento, 1000);
    const tareas = function (refs) {
      return (refs || []).map(function (ref) {
        const r = normal_(ref);
        const todas = Db.where('Tareas', { proyectoId: p.id });
        const hit = todas.filter(function (t) { return normal_(t.descripcion).indexOf(r) >= 0; });
        const mias = hit.filter(function (t) { return String(t.responsableEmail || '').toLowerCase() === Auth.email() || String(t.responsable2Email || '').toLowerCase() === Auth.email(); });
        const uno = mias.length === 1 ? mias : hit;
        if (uno.length !== 1) throw new Error(uno.length ? 'Varias tareas coinciden con "' + ref + '": ' + uno.slice(0, 6).map(function (t) { return t.descripcion; }).join('; ') + '.' : 'No encontré la tarea "' + ref + '".');
        return uno[0].id;
      });
    };
    apiRegistrarDaily_({ proyectoId: p.id, fecha: q.fecha || '', hice: q.hice || '', hare: q.hare || '', tieneImpedimento: !!imp, impedimento: imp, motivoId: q.motivo ? resolverMotivo_(q.motivo) : '',
      tareasHice: tareas(q.tareas_hice), tareasHare: tareas(q.tareas_hare), historiaBloqueoId: q.historia_bloqueada ? resolverHistoria_(p, q.historia_bloqueada).id : '' });
    return { mensaje: 'Daily registrado en ' + p.nombre + (imp ? ' con el impedimento: ' + imp : '') + '.' };
  },

  moverHistoria: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const h = resolverHistoria_(p, q.historia);
    const destino = ESTADOS_HISTORIA.filter(function (e) { return normal_(e) === normal_(q.etapa); })[0];
    if (!destino) throw new Error('Etapa inválida. Opciones: ' + ESTADOS_HISTORIA.join(', ') + '.');
    const r = apiMoverHistoria_({ id: h.id, a: destino, comentario: q.comentario || '', motivoId: q.motivo ? resolverMotivo_(q.motivo) : '', fecha: q.fecha || '' });
    if (r && r.requiereMotivo) return { requiereMotivo: true, mensaje: r.mensaje + ' Vuelve a pedirlo indicando el motivo.', motivosPosibles: listaMotivos_() };
    return { mensaje: '"' + h.titulo + '" pasó a ' + destino + (q.fecha && q.fecha !== hoy_() ? ' con fecha ' + fechaTxt_(q.fecha) : '') + '.' };
  },

  aceptarHistoria: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    const h = resolverHistoria_(p, q.historia);
    const aceptar = q.aceptar !== false;
    apiAceptarHistoria_({ id: h.id, aceptar: aceptar });
    return { mensaje: '"' + h.titulo + '" ' + (aceptar ? 'aceptada por el Product Owner.' : 'ya no figura como aceptada.') };
  },

  cargaHistorica: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const r = apiCargaHistorica_({ proyectoId: p.id, activa: q.activar !== false });
    if (r.activa) return { mensaje: 'Carga histórica ' + (r.sinCambios ? 'ya estaba activa' : 'activada') + ' en ' + p.nombre + '. Ahora puedes indicar "fecha" al iniciar y cerrar sprints, mover historias, reportar avance y fijar desde cuándo rige la línea base. Todo queda marcado como carga histórica.' };
    return { mensaje: 'Carga histórica ' + (r.sinCambios ? 'ya estaba desactivada' : 'desactivada') + ' en ' + p.nombre + '. ' + r.registros + ' registro(s) con fecha pasada' + (r.fotos ? '; se recalcularon ' + r.fotos + ' foto(s) diarias de avance' : '') + '.' };
  },

  crearHistoria: function (q) {
    const p = resolverProyecto_(q.proyecto);
    const r = apiSaveHistoria_({ proyectoId: p.id, titulo: q.titulo, como: q.como, quiero: q.quiero, para: q.para, criterios: q.criterios,
      puntos: q.puntos == null ? '' : q.puntos, prioridad: q.prioridad || 'Should', codigo: q.codigo || '', epicaId: q.epica ? resolverEpica_(p, q.epica) : '' });
    return { mensaje: 'Historia creada en ' + p.nombre + (r.historia.aprobada ? '.' : ' como borrador: el Product Owner debe aprobarla.'), id: r.historia.id, advertencias: r.advertencias };
  },

  editarHistoria: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'editar historias');
    const h = resolverHistoria_(p, q.historia);
    const cambios = {};
    ['titulo', 'como', 'quiero', 'para', 'criterios', 'prioridad', 'codigo', 'puntos'].forEach(function (k) { if (q[k] != null) cambios[k] = q[k]; });
    if (q.responsable != null) cambios.responsableEmail = resolverMiembro_(p, q.responsable);
    if (q.epica != null) cambios.epicaId = resolverEpica_(p, q.epica);
    if (!Object.keys(cambios).length) throw new Error('Indica qué cambiar: título, como, quiero, para, criterios, puntos, prioridad, código, épica o responsable.');
    const r = apiSaveHistoria_(Object.assign(cambios, { id: h.id, proyectoId: p.id, justificacion: q.justificacion || '' }));
    const n = r.historia;
    return { mensaje: '"' + n.titulo + '" (' + (n.codigo || n.id) + ') actualizada en ' + p.nombre + '. Preparación: ' + estadoDoR_(n) + '.', advertencias: r.advertencias };
  },

  aprobarHistoria: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'aprobar historias');
    const h = resolverHistoria_(p, q.historia);
    if (h.aprobada) return { mensaje: '"' + h.titulo + '" ya estaba aprobada (preparación: ' + estadoDoR_(h) + ').' };
    const n = apiAprobarHistoria_({ id: h.id });
    const dor = estadoDoR_(n);
    return { mensaje: '"' + n.titulo + '" aprobada. Preparación: ' + dor + '.' +
      (dor === 'Lista' ? ' Ya puede asignarse a un sprint.' : ' Para entrar a un sprint necesita ' + (dor === 'Falta estimar' ? 'puntos' : 'criterios de aceptación') + '.') };
  },

  crearSprint: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'crear sprints');
    const s = apiCrearSprint_({ proyectoId: p.id, nombre: q.nombre || '', objetivo: q.objetivo || '', fechaInicio: q.inicio || '', fechaFin: q.fin || '' });
    return { mensaje: nombreSprint_(s) + ' creado en ' + p.nombre + ': del ' + fechaTxt_(s.fechaInicio) + ' al ' + fechaTxt_(s.fechaFin) + ' (planificado).' +
      (s.objetivo ? ' Objetivo: ' + s.objetivo + '.' : '') + ' Ya puedes asignarle historias listas.' };
  },

  asignarASprint: function (q) {
    const p = proyectoScrumConector_(q.proyecto);
    requiereLiderOAdmin_(p, 'asignar historias a sprints');
    const h = resolverHistoria_(p, q.historia);
    const justif = q.justificacion || '';
    if (['backlog', 'ninguno', 'quitar', 'sin sprint'].indexOf(normal_(q.sprint)) >= 0) {
      if (!h.sprintId) return { mensaje: '"' + h.titulo + '" ya está en el backlog, sin sprint.' };
      const s0 = Db.get('Sprints', h.sprintId);
      apiQuitarHistoriaSprint_({ historiaId: h.id, justificacion: justif });
      return { mensaje: '"' + h.titulo + '" salió de ' + nombreSprint_(s0) + ' y volvió al backlog' + (s0.estado === 'Activo' ? ' (registrado como cambio de alcance).' : '.') };
    }
    const s = resolverSprint_(p, q.sprint);
    const r = apiAsignarHistoriaSprint_({ historiaId: h.id, sprintId: s.id, fechaFinPlan: q.fecha || '', justificacion: justif });
    const fin = (r.historia || r).fechaFinPlan;
    return { mensaje: '"' + h.titulo + '" asignada a ' + nombreSprint_(s) + (fin ? ', comprometida para el ' + fechaTxt_(fin) : '') + '.' +
      (r.cambioAlcance ? ' El sprint ya estaba en curso: quedó registrado como cambio de alcance (~' + r.diasImpacto + ' día(s) de impacto).' : '') };
  },

  reportarAvance: function (q) {
    const p = resolverProyecto_(q.proyecto);
    if (p.tipo !== 'TRADICIONAL') throw new Error('El reporte de avance por porcentaje es para proyectos tradicionales. En Scrum, mueve la historia de etapa.');
    const a = resolverActividad_(p, q.actividad);
    const r = apiReportarAvance_({ actividadId: a.id, avancePct: q.avancePct, comentario: q.comentario || '', motivoId: q.motivo ? resolverMotivo_(q.motivo) : '', fecha: q.fecha || '' });
    if (r && r.requiereMotivo) return { requiereMotivo: true, mensaje: (r.mensaje || 'La actividad va atrasada: indica el motivo del desfase.') + ' Vuelve a pedirlo indicando el motivo.', motivosPosibles: listaMotivos_() };
    return { mensaje: a.codigoEdt + ' ' + a.nombre + ': avance registrado en ' + q.avancePct + '%' + (q.fecha && q.fecha !== hoy_() ? ' con fecha ' + fechaTxt_(q.fecha) : '') + '.' };
  }
};
