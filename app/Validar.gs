/**
 * =====================================================================
 *  Validación estricta de datos de entrada (última línea de defensa)
 * =====================================================================
 *  El navegador también valida, pero TODO dato se vuelve a validar aquí:
 *  ningún valor mal formado llega a la hoja.
 * =====================================================================
 */

const Validar = (function () {
  /** Fecha real en formato aaaa-mm-dd (rechaza 2026-02-30, 2026-13-01, etc.). */
  function fecha(v, nombre, requerida) {
    const s = String(v == null ? '' : v).trim();
    if (!s) {
      if (requerida) throw new Error('El campo "' + nombre + '" es obligatorio.');
      return '';
    }
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) throw new Error('"' + nombre + '" no es una fecha válida (' + s + ').');
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
      throw new Error('"' + nombre + '" no es una fecha real (' + s + ').');
    }
    if (y < 2000 || y > 2100) throw new Error('"' + nombre + '" está fuera del rango permitido (2000–2100).');
    return s;
  }

  /** Número dentro de un rango, con decimales máximos. '' si es opcional y viene vacío. */
  function numero(v, nombre, min, max, decimales, requerido) {
    if (v === '' || v == null) {
      if (requerido) throw new Error('El campo "' + nombre + '" es obligatorio.');
      return '';
    }
    const n = Number(String(v).replace(',', '.'));
    if (!isFinite(n)) throw new Error('"' + nombre + '" debe ser un número.');
    if (min != null && n < min) throw new Error('"' + nombre + '" no puede ser menor que ' + min + '.');
    if (max != null && n > max) throw new Error('"' + nombre + '" no puede ser mayor que ' + max + '.');
    const p = Math.pow(10, decimales || 0);
    if (Math.round(n * p) / p !== n) throw new Error('"' + nombre + '" admite como máximo ' + (decimales || 0) + ' decimal(es).');
    return n;
  }

  /** Correo con formato válido y, si está configurado, del dominio de la empresa. */
  function correo(v, nombre) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new Error('"' + nombre + '" no es un correo válido.');
    const dominios = String(ajuste_('seguridad.dominios') || '').toLowerCase().split(',')
      .map(function (x) { return x.trim().replace(/^@/, ''); }).filter(function (x) { return x; });
    if (dominios.length && dominios.indexOf(s.split('@')[1]) < 0) {
      throw new Error('Solo se permiten correos de: ' + dominios.map(function (x) { return '@' + x; }).join(', ') + '.');
    }
    return s;
  }

  /**
   * Control de edición simultánea: si el navegador envía la marca "actualizado"
   * con la que cargó el registro y otra persona lo modificó después, se rechaza.
   */
  function vigente(registro, actualizadoCliente, que) {
    if (!actualizadoCliente || !registro) return;
    const actual = registro.actualizado || registro.creado;
    if (actual && String(actual) !== String(actualizadoCliente)) {
      throw new Error('Alguien más guardó cambios en ' + (que || 'este registro') + ' hace un momento. Recarga la pantalla para verlos y vuelve a intentarlo.');
    }
  }

  return { fecha: fecha, numero: numero, correo: correo, vigente: vigente };
})();
