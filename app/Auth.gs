/**
 * =====================================================================
 *  Autenticación y autorización por permisos
 * =====================================================================
 *  La web app se publica "Ejecutar como: Yo" y "Acceso: cualquier
 *  usuario del dominio". Session.getActiveUser() entrega el correo
 *  corporativo y NADIE necesita permiso sobre la hoja.
 *
 *  Cada miembro de un proyecto tiene un ROL; cada rol tiene un conjunto
 *  de PERMISOS editable en Ajustes → Roles y permisos. Varias personas
 *  pueden tener el mismo rol (titular y suplentes).
 * =====================================================================
 */

const Auth = (function () {
  let _email = null;

  function email() {
    if (_email !== null) return _email;
    let e = '';
    try { e = Session.getActiveUser().getEmail() || ''; } catch (err) { e = ''; }
    _email = String(e).trim().toLowerCase();
    return _email;
  }

  function user() {
    const e = email();
    if (!e) return null;
    const u = Db.get('Usuarios', e);
    return u && u.activo ? u : null;
  }

  function isAdmin() {
    const u = user();
    return !!(u && u.rolGlobal === 'Admin');
  }

  /** Permisos de un rol por nombre. */
  function permisosRol(nombreRol) {
    const r = Db.all('Roles').filter(function (x) { return x.nombre === nombreRol && x.activo; })[0];
    return r ? String(r.permisos || '').split(',').filter(function (p) { return p; }) : [];
  }

  function membresia(proyectoId, mail) {
    const e = String(mail || email()).toLowerCase();
    return Db.where('Miembros', { proyectoId: proyectoId }).filter(function (x) {
      return x.activo && String(x.email).toLowerCase() === e;
    })[0] || null;
  }

  /** Rol del usuario actual en el proyecto ('' si no es miembro). */
  function projectRole(proyectoId) {
    const m = membresia(proyectoId);
    return m ? m.rolProyecto : '';
  }

  /** Un proyecto cerrado o archivado queda en solo lectura (un administrador puede reabrirlo). */
  function cerrado(proyectoId) {
    const p = Db.get('Proyectos', proyectoId);
    return !!(p && (p.estado === 'Cerrado' || p.estado === 'Archivado'));
  }

  /** ¿El usuario (actual o indicado) tiene el permiso en el proyecto? */
  function can(proyectoId, permiso, mail) {
    if (permiso !== 'VER' && cerrado(proyectoId)) return false;
    if (!mail && isAdmin()) return true;
    if (mail) {
      const u = Db.get('Usuarios', mail);
      if (u && u.activo && u.rolGlobal === 'Admin') return true;
    }
    const m = membresia(proyectoId, mail);
    return !!(m && permisosRol(m.rolProyecto).indexOf(permiso) >= 0);
  }

  function requireUser() {
    const u = user();
    if (!u) {
      throw new Error('Tu cuenta (' + (email() || 'desconocida') +
        ') no está registrada o está inactiva. Pide acceso al administrador.');
    }
    return u;
  }

  function requireAdmin() {
    requireUser();
    if (!isAdmin()) throw new Error('Esta acción es solo para administradores.');
  }

  const TEXTO_PERMISO = {
    VER: 'No tienes acceso a este proyecto.',
    PROY_CONFIG: 'Tu rol no tiene permiso para configurar el proyecto.',
    PROY_EQUIPO: 'Tu rol no tiene permiso para gestionar el equipo.',
    PLAN_EDITAR: 'Tu rol no tiene permiso para editar el plan.',
    LB_CONGELAR: 'Tu rol no tiene permiso para congelar la línea base o solicitar cambios.',
    CAMBIO_APROBAR: 'Tu rol no tiene permiso para aprobar cambios.',
    SPRINT_GESTIONAR: 'Tu rol no tiene permiso para gestionar sprints.',
    AVANCE_TODOS: 'Tu rol no tiene permiso para reportar avance de otros.',
    AVANCE_PROPIO: 'Tu rol es de solo lectura en este proyecto.',
    DAILY: 'Tu rol no registra daily en este proyecto.'
  };

  function require(proyectoId, permiso) {
    requireUser();
    if (permiso !== 'VER' && cerrado(proyectoId)) throw new Error('El proyecto está cerrado: solo se puede consultar. Un administrador puede reabrirlo.');
    if (!can(proyectoId, permiso)) throw new Error(TEXTO_PERMISO[permiso] || 'No tienes permiso para esta acción.');
  }

  /** ¿Está ausente hoy (vacaciones, licencia)? */
  function ausente(mail, fecha) {
    const u = Db.get('Usuarios', mail);
    if (!u || !u.ausenteDesde) return false;
    const f = fecha || Utilities.formatDate(new Date(), APP.TZ, 'yyyy-MM-dd');
    return f >= u.ausenteDesde && (!u.ausenteHasta || f <= u.ausenteHasta);
  }

  // ----- compatibilidad con la Fase 1/2
  function canView(pid) { return can(pid, 'VER'); }
  function canManage(pid) { return can(pid, 'PROY_CONFIG'); }
  function canWork(pid) { return can(pid, 'AVANCE_PROPIO') || can(pid, 'AVANCE_TODOS') || can(pid, 'DAILY'); }
  function requireView(pid) { require(pid, 'VER'); }
  function requireManage(pid) { require(pid, 'PROY_CONFIG'); }
  function requireWork(pid) {
    requireUser();
    if (cerrado(pid)) throw new Error('El proyecto está cerrado: solo se puede consultar. Un administrador puede reabrirlo.');
    if (!canWork(pid)) throw new Error(TEXTO_PERMISO.AVANCE_PROPIO);
  }

  /** Lista de permisos del usuario actual en el proyecto (para la interfaz). */
  function permisosEn(proyectoId) {
    if (cerrado(proyectoId)) return ['VER'];
    if (isAdmin()) return PERMISOS.map(function (p) { return p.id; });
    const m = membresia(proyectoId);
    return m ? permisosRol(m.rolProyecto) : [];
  }

  function _reset() { _email = null; }
  /** Solo para el conector: fija la identidad ya validada con una llave personal. */
  function _comoUsuario(mail) { _email = String(mail || '').trim().toLowerCase(); }

  return {
    _reset: _reset, _comoUsuario: _comoUsuario, email: email, user: user, isAdmin: isAdmin, projectRole: projectRole,
    can: can, require: require, cerrado: cerrado, permisosRol: permisosRol, permisosEn: permisosEn, ausente: ausente,
    canView: canView, canManage: canManage, canWork: canWork,
    requireUser: requireUser, requireAdmin: requireAdmin,
    requireView: requireView, requireManage: requireManage, requireWork: requireWork
  };
})();
