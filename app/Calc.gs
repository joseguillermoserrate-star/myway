/**
 * =====================================================================
 *  Motor de cálculo (puro, sin dependencias de Apps Script)
 * =====================================================================
 *  Trabaja con fechas como texto 'aaaa-mm-dd' para evitar problemas de
 *  zona horaria. Se usa igual en Scrum (story points) y en Tradicional
 *  (peso de actividades): ambos son "unidades" que se planifican en un
 *  rango de fechas y se ganan al ejecutarse.
 *
 *  Buenas prácticas aplicadas:
 *   - Curva S planificada: cada ítem reparte sus unidades de forma
 *     lineal entre sus días hábiles planificados (no un escalón al final).
 *   - Avance real oficial = valor ganado (unidades ejecutadas).
 *   - Índice de avance (equivalente a SPI) = real / planificado.
 *   - Semáforo según umbrales de desfase configurables por proyecto.
 * =====================================================================
 */

const Calc = (function () {
  const DAY = 86400000;

  // ------------------------------------------------------------ fechas
  function toUTC(s) {
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) throw new Error('Fecha inválida: ' + s);
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  function fromUTC(t) {
    const d = new Date(t);
    return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
  }
  function addDays(s, n) { return fromUTC(toUTC(s) + n * DAY); }
  function diffDays(a, b) { return Math.round((toUTC(b) - toUTC(a)) / DAY); }
  /** Día ISO: 1 = lunes … 7 = domingo */
  function isoWeekday(s) { const w = new Date(toUTC(s)).getUTCDay(); return w === 0 ? 7 : w; }

  /**
   * Configuración de calendario.
   * @param {string|number[]} diasHabiles  "1,2,3,4,5" o [1,2,3,4,5]
   * @param {string[]} feriados            ['2026-12-25', ...]
   */
  function calendario(diasHabiles, feriados) {
    const dias = Array.isArray(diasHabiles) ? diasHabiles :
      String(diasHabiles || '1,2,3,4,5').split(',').map(function (x) { return Number(String(x).trim()); });
    const set = {};
    dias.forEach(function (d) { if (d >= 1 && d <= 7) set[d] = true; });
    const fer = {};
    (feriados || []).forEach(function (f) { if (f) fer[String(f).substring(0, 10)] = true; });
    if (!Object.keys(set).length) throw new Error('Debe haber al menos un día hábil en la semana.');
    return { dias: set, feriados: fer };
  }

  function esHabil(s, cal) { return !!cal.dias[isoWeekday(s)] && !cal.feriados[s]; }

  /** Lista de días hábiles entre inicio y fin (ambos incluidos). */
  function diasHabilesEntre(inicio, fin, cal) {
    const out = [];
    if (!inicio || !fin || toUTC(fin) < toUTC(inicio)) return out;
    for (let t = toUTC(inicio); t <= toUTC(fin); t += DAY) {
      const s = fromUTC(t);
      if (esHabil(s, cal)) out.push(s);
    }
    return out;
  }

  function contarHabiles(inicio, fin, cal) { return diasHabilesEntre(inicio, fin, cal).length; }

  /** Suma n días hábiles a una fecha (n=0 devuelve el siguiente hábil si la fecha no lo es). */
  function sumarHabiles(fecha, n, cal) {
    let s = fecha;
    let guard = 0;
    while (!esHabil(s, cal)) { s = addDays(s, 1); if (++guard > 3660) throw new Error('Calendario sin días hábiles'); }
    let restantes = Math.max(0, Math.ceil(n));
    while (restantes > 0) {
      s = addDays(s, 1);
      if (esHabil(s, cal)) restantes--;
      if (++guard > 3660 * 3) throw new Error('Rango demasiado grande');
    }
    return s;
  }

  // ------------------------------------------------------------ curvas
  /**
   * Curva planificada acumulada.
   * @param {{unidades:number, inicio:string, fin:string}[]} items
   * @param {object} cal  resultado de calendario()
   * @param {string} desde  fecha inicial del eje
   * @param {string} hasta  fecha final del eje
   * @returns {{fecha:string, dia:number, acum:number, pct:number}[]}
   */
  function curvaPlanificada(items, cal, desde, hasta) {
    const porDia = {};
    let total = 0;
    (items || []).forEach(function (it) {
      const u = Number(it.unidades) || 0;
      if (u <= 0) return;
      total += u;
      const ini = it.inicio || it.fin;
      const fin = it.fin || it.inicio;
      if (!ini || !fin) return;
      let dias = diasHabilesEntre(ini, fin, cal);
      if (!dias.length) dias = [fin]; // ítem en día no hábil: se planifica en su fecha fin
      const cuota = u / dias.length;
      dias.forEach(function (d) { porDia[d] = (porDia[d] || 0) + cuota; });
    });
    return acumular(porDia, total, desde, hasta);
  }

  /**
   * Curva real acumulada a partir de eventos de ganancia.
   * @param {{fecha:string, unidades:number}[]} eventos (pueden ser negativos, p.ej. Observado)
   * @param {number} total  total de unidades de la línea base (para %)
   */
  function curvaReal(eventos, total, desde, hasta) {
    const porDia = {};
    (eventos || []).forEach(function (e) {
      if (!e.fecha) return;
      const f = toUTC(e.fecha) < toUTC(desde) ? desde : e.fecha;
      porDia[f] = (porDia[f] || 0) + (Number(e.unidades) || 0);
    });
    return acumular(porDia, total, desde, hasta);
  }

  function acumular(porDia, total, desde, hasta) {
    const out = [];
    if (!desde || !hasta || toUTC(hasta) < toUTC(desde)) return out;
    let acum = 0;
    // lo planificado antes de "desde" se suma al primer punto
    Object.keys(porDia).forEach(function (d) { if (toUTC(d) < toUTC(desde)) acum += porDia[d]; });
    for (let t = toUTC(desde); t <= toUTC(hasta); t += DAY) {
      const s = fromUTC(t);
      const dia = porDia[s] || 0;
      acum += dia;
      out.push({ fecha: s, dia: round(dia), acum: round(acum), pct: total > 0 ? round(acum / total, 4) : 0 });
    }
    return out;
  }

  /** Valor de una curva en una fecha (último punto <= fecha). */
  function valorEn(curva, fecha) {
    let v = null;
    for (let i = 0; i < curva.length; i++) {
      if (toUTC(curva[i].fecha) <= toUTC(fecha)) v = curva[i]; else break;
    }
    return v || { fecha: fecha, acum: 0, pct: 0, dia: 0 };
  }

  // ------------------------------------------------------------ indicadores
  /**
   * @returns {{planPct, realPct, desfasePct, indice, semaforo}}
   *  desfasePct = (plan - real) / plan  (positivo = atraso)
   *  indice     = real / plan           (1 = en plan; <1 atraso; >1 adelanto)
   */
  function indicadores(planPct, realPct, umbralAmarillo, umbralRojo) {
    const ua = umbralAmarillo == null || umbralAmarillo === '' ? 0.10 : Number(umbralAmarillo);
    const ur = umbralRojo == null || umbralRojo === '' ? 0.20 : Number(umbralRojo);
    let desfase = 0, indice = 1;
    if (planPct > 0) {
      desfase = (planPct - realPct) / planPct;
      indice = realPct / planPct;
    } else if (realPct > 0) {
      desfase = 0; indice = 1;
    }
    let semaforo = 'verde';
    if (desfase > ur) semaforo = 'rojo';
    else if (desfase > ua) semaforo = 'amarillo';
    return {
      planPct: round(planPct, 4), realPct: round(realPct, 4),
      desfasePct: round(desfase, 4), indice: round(indice, 3), semaforo: semaforo
    };
  }

  /**
   * Proyección de fecha de fin con velocidad promedio.
   * @param {number} restante unidades pendientes
   * @param {number} velocidadDiaria unidades por día hábil
   */
  function proyectarFin(fechaCorte, restante, velocidadDiaria, cal) {
    if (restante <= 0) return fechaCorte;
    if (!velocidadDiaria || velocidadDiaria <= 0) return null;
    return sumarHabiles(fechaCorte, restante / velocidadDiaria, cal);
  }

  /**
   * Pesos de actividades (Tradicional). Buenas prácticas: si no hay peso
   * manual, se pondera por duración en días hábiles; los hitos pesan 0.
   * Devuelve pesos normalizados a 100.
   */
  function pesosActividades(acts, cal) {
    const brutos = acts.map(function (a) {
      if (a.esHito) return 0;
      if (a.pesoManual != null && a.pesoManual !== '' && Number(a.pesoManual) > 0) return Number(a.pesoManual);
      return Math.max(1, contarHabiles(a.fechaInicioPlan, a.fechaFinPlan, cal));
    });
    const sum = brutos.reduce(function (s, x) { return s + x; }, 0);
    return brutos.map(function (b) { return sum > 0 ? round(b * 100 / sum, 4) : 0; });
  }

  // ------------------------------------------------------------ feriados Bolivia
  /** Domingo de Pascua (algoritmo anónimo gregoriano). */
  function pascua(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    return y + '-' + ('0' + mes).slice(-2) + '-' + ('0' + dia).slice(-2);
  }

  /**
   * Feriados nacionales de Bolivia (referenciales). Los traslados por
   * decreto deben ajustarse manualmente en la hoja Feriados.
   */
  function feriadosBolivia(y) {
    const p = pascua(y);
    return [
      [y + '-01-01', 'Año Nuevo'],
      [y + '-01-22', 'Día del Estado Plurinacional'],
      [addDays(p, -48), 'Carnaval (lunes)'],
      [addDays(p, -47), 'Carnaval (martes)'],
      [addDays(p, -2), 'Viernes Santo'],
      [y + '-05-01', 'Día del Trabajo'],
      [addDays(p, 60), 'Corpus Christi'],
      [y + '-06-21', 'Año Nuevo Andino Amazónico'],
      [y + '-08-06', 'Día de la Independencia'],
      [y + '-11-02', 'Día de Todos los Difuntos'],
      [y + '-12-25', 'Navidad']
    ];
  }

  function round(x, d) { const p = Math.pow(10, d == null ? 2 : d); return Math.round(x * p) / p; }

  return {
    toUTC: toUTC, fromUTC: fromUTC, addDays: addDays, diffDays: diffDays, isoWeekday: isoWeekday,
    calendario: calendario, esHabil: esHabil, diasHabilesEntre: diasHabilesEntre,
    contarHabiles: contarHabiles, sumarHabiles: sumarHabiles,
    curvaPlanificada: curvaPlanificada, curvaReal: curvaReal, valorEn: valorEn,
    indicadores: indicadores, proyectarFin: proyectarFin, pesosActividades: pesosActividades,
    pascua: pascua, feriadosBolivia: feriadosBolivia, round: round
  };
})();

if (typeof module !== 'undefined') module.exports = Calc;
