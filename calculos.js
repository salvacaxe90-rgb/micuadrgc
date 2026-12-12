// calculos.js — Cálculo de horas, DAS y avisos de descanso para el cuadrante
// (régimen general, jornada 37,5 h/sem en cómputo mensual).
// Base normativa: OG 11/2014 (arts. 3, 12, 13, 14, 15, 16, 21, 24, 25),
// Criterios de aplicación OG 11/2014 (rev. 30-oct-2015) y OG 12/2014 anexo IV (CREX).
// Primera versión: las suposiciones están marcadas con [SUP].
//
// API principal:
//   calcularMes(dias, anio, mes, config) -> resumen del mes de devengo
//   acumularDAS(resumenes, saldoInicial)  -> saldo de DAS a lo largo de varios meses
//   semanasDelMes(anio, mes)               -> semanas (lunes) del mes de devengo
//
// Entrada `dias`: [{fecha:'YYYY-MM-DD', entradas:[{codigo, inicio:'HH:MM', fin:'HH:MM',
//   estado, continuacion}]}]. Pueden venir días de varios meses: solo se usan los que caen
//   en las semanas del mes pedido (y el día anterior/posterior para descansos).

export const JORNADA_SEMANAL = 37.5;   // art. 24
export const HORAS_DIA_DEDUCIBLE = 7.5; // art. 3.f

const MIN_DIA = 1440;
const CODIGOS_SERVICIO = new Set(['M', 'T', 'N']);
const CODIGOS_DESCANSO_NO_DEDUCIBLE = new Set(['DS', 'DND', 'L', 'LIBRE']);
// Descansos deducibles (cuentan 7,5 h neutras): DAS, DF (festivo), DSJ/DC (compensatorio
// por superación de jornada), y sus variantes "retribuido".
const CODIGOS_DESCANSO_DEDUCIBLE = new Set(['DAS', 'DF', 'DC', 'DSJ', 'DFR', 'DASR']);
const ESTADOS_DEDUCIBLES = new Set(['vacaciones', 'permiso', 'baja']);
const ESTADOS_NO_CUENTAN = new Set(['anulado']);

// Los festivos los pasa la app (config.festivos), según los ajustes de cada usuario.

// ---------- utilidades de fecha (todo en días desde época, sin zonas horarias) ----------
export function diaNum(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}
export function fechaStr(n) {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}
function diaSemana(n) { return (new Date(n * 86400000).getUTCDay() + 6) % 7; } // 0=lun … 6=dom
function hm(s) { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0); }

// Semanas del mes de devengo: semanas naturales lun–dom que contienen un jueves del mes
// (OG 12/2014 art. 17.2 y anexo IV). Devuelve los lunes (número de día).
export function semanasDelMes(anio, mes) {
  const lunes = [];
  const ini = diaNum(`${anio}-${String(mes).padStart(2, '0')}-01`);
  for (let n = ini; ; n++) {
    const f = fechaStr(n);
    if (Number(f.slice(5, 7)) !== mes) break;
    if (diaSemana(n) === 3) lunes.push(n - 3);
  }
  return lunes;
}

// ---------- clasificación de minutos (art. 12) ----------
function esEspecialSignificacion(minAbs) {
  const n = Math.floor(minAbs / MIN_DIA), min = minAbs - n * MIN_DIA;
  const f = fechaStr(n), md = f.slice(5);
  // 24/12 14:00 – 26/12 06:00 y 31/12 14:00 – 02/01 06:00
  if (md === '12-24' || md === '12-31') return min >= 14 * 60;
  if (md === '12-25' || md === '01-01') return true;
  if (md === '12-26' || md === '01-02') return min < 6 * 60;
  return false;
}
function esFestivaMin(minAbs, festivos) {
  const n = Math.floor(minAbs / MIN_DIA), min = minAbs - n * MIN_DIA;
  const ds = diaSemana(n);
  if (festivos.has(n)) return true;               // 24 h del festivo
  if (ds === 5) return min >= 15 * 60;            // sábado desde las 15:00
  if (ds === 6) return true;                      // domingo
  if (ds === 0) return min < 6 * 60;              // lunes hasta las 06:00
  return false;
}
function esNocturnaFranja(minAbs) {                // 22:00–06:00
  const min = minAbs % MIN_DIA;
  return min >= 22 * 60 || min < 6 * 60;
}
function enFranjaArt13(minAbs) {                   // 22:00–08:00 (servicio nocturno, art. 13)
  const min = minAbs % MIN_DIA;
  return min >= 22 * 60 || min < 8 * 60;
}

// Clasifica un servicio [ini, fin) en minutos absolutos.
export function clasificarServicio(ini, fin, festivos) {
  let total = 0, es = 0, fes = 0, noc = 0, art13 = 0;
  for (let t = ini; t < fin; t++) if (enFranjaArt13(t)) art13++;
  const nocturno = art13 >= 180; // art. 13.1: ≥3 h entre 22 y 08
  for (let t = ini; t < fin; t++) {
    total++;
    if (esEspecialSignificacion(t)) es++;
    else if (esFestivaMin(t, festivos)) fes++;
    else if (esNocturnaFranja(t) || nocturno) noc++; // art. 12.1.d: también las horas de un servicio nocturno
  }
  const h = (m) => m / 60;
  return {
    horas: h(total), especialSignificacion: h(es), festivas: h(fes), nocturnas: h(noc),
    ordinarias: h(total - es - fes - noc),
    servicioNocturnoArt13: nocturno,
    // art. 25.1: a efectos de DAS
    cuentaFestivoDAS: es + fes >= 180,
    cuentaNocturnoDAS: noc >= 180,
  };
}

// ---------- normalización de entradas ----------
function tipoEntrada(e) {
  const cod = (e.codigo || '').trim().toUpperCase();
  if (e.continuacion) return 'ignorar';
  // Sustitución del mando: situación superpuesta al servicio del día. No suma jornada;
  // cuenta para el ICRES (OG 12/2014 anexo: HSA/HSB). Antes venía como '' 00:00-00:00.
  if (cod === 'SM' || e.estado === 'sustitucion_mando' || (!cod && e.inicio === '00:00' && e.fin === '00:00')) return 'sustitucion';
  if (ESTADOS_NO_CUENTAN.has(e.estado)) return 'anulado';
  if (CODIGOS_DESCANSO_DEDUCIBLE.has(cod)) return 'deducible';
  if (CODIGOS_DESCANSO_NO_DEDUCIBLE.has(cod)) return 'descanso';
  if (ESTADOS_DEDUCIBLES.has(e.estado)) return e.estado; // vacaciones/permiso/baja
  if (e.inicio && e.fin) {
    return 'servicio';
  }
  if (e.estado === 'comision') return 'deducible'; // [SUP] comisión sin horario = deducible (art. 18.1.d/e)
  return 'desconocido';
}

// ---------- cálculo del mes ----------
export function calcularMes(dias, anio, mes, config = {}) {
  const festivos = new Set((config.festivos || []).map(diaNum));
  const jornada = config.jornadaSemanal ?? JORNADA_SEMANAL;
  const lunes = semanasDelMes(anio, mes);
  const desde = lunes[0], hasta = lunes[lunes.length - 1] + 6;
  const avisos = [];
  const porDia = new Map();
  for (const d of dias) porDia.set(diaNum(d.fecha), d.entradas || []);

  // 1) Servicios con su intervalo absoluto (la N se ancla al día en que empieza)
  const servicios = [];
  const deduciblesPorDia = new Map(); // n -> motivo
  const descansoPorDia = new Set();
  const diasSustitucion = new Set();
  for (const [n, entradas] of porDia) {
    for (const e of entradas) {
      const tipo = tipoEntrada(e);
      if (tipo === 'servicio') {
        const ini = n * MIN_DIA + hm(e.inicio);
        let fin = n * MIN_DIA + hm(e.fin);
        if (fin <= ini) fin += MIN_DIA; // cruza medianoche
        servicios.push({ dia: n, codigo: e.codigo, ini, fin, ...clasificarServicio(ini, fin, festivos) });
      } else if (tipo === 'deducible' || ESTADOS_DEDUCIBLES.has(tipo)) {
        deduciblesPorDia.set(n, (e.codigo || tipo));
      } else if (tipo === 'sustitucion') {
        if (n >= desde && n <= hasta) diasSustitucion.add(n);
      } else if (tipo === 'descanso') {
        descansoPorDia.add(n);
      } else if (tipo === 'desconocido' && n >= desde && n <= hasta) {
        avisos.push({ tipo: 'entrada_desconocida', fecha: fechaStr(n), texto: `Entrada sin código (${e.inicio || ''}-${e.fin || ''}); no se cuenta como horas.` });
      }
    }
  }
  servicios.sort((a, b) => a.ini - b.ini);

  // 2) Horas por semana (servicio imputado al día en que empieza) [SUP]
  const semanas = lunes.map((l) => {
    const sv = servicios.filter((s) => s.dia >= l && s.dia <= l + 6);
    let diasDeducibles = 0;
    for (let n = l; n <= l + 6; n++) {
      const motivo = deduciblesPorDia.get(n);
      if (!motivo) continue;
      // Criterio 4: sábados y domingos dentro de vacaciones equivalen a descanso semanal (no deducibles);
      // los festivos dentro de vacaciones sí son deducibles.
      if (motivo === 'vacaciones' && diaSemana(n) >= 5 && !festivos.has(n)) continue;
      diasDeducibles++;
    }
    const sum = (k) => sv.reduce((a, s) => a + s[k], 0);
    // Anexo IV OG 12/2014: 5 o más días deducibles en una semana = semana deducible completa.
    const deduccionDias = Math.min(diasDeducibles, 5);
    return {
      lunes: fechaStr(l), domingo: fechaStr(l + 6),
      horas: sum('horas'), nocturnas: sum('nocturnas'), festivas: sum('festivas'),
      especialSignificacion: sum('especialSignificacion'), ordinarias: sum('ordinarias'),
      diasDeducibles, objetivo: jornada - deduccionDias * (jornada / 5),
      objetivo40: 40 - deduccionDias * 8,
    };
  });

  const svMes = servicios.filter((s) => s.dia >= desde && s.dia <= hasta);
  const tot = (k) => semanas.reduce((a, s) => a + s[k], 0);
  const HPS = tot('horas');
  const objetivo = tot('objetivo');
  const HE = HPS - objetivo;                       // horas de exceso sobre 37,5
  const HE40 = HPS - tot('objetivo40');            // exceso sobre 40 (art. 21)
  const crex = HE40 > 0 ? HE - HE40 : Math.max(HE, 0);
  const compensatorios = HE40 > 0 ? Math.floor(HE40 / 7.5) : 0; // art. 21.a
  const restoAlMesSiguiente = HE40 > 0 ? HE40 - compensatorios * 7.5 : 0;

  // ICRES (OG 12/2014): HES + HSF·0,5 + HSN·0,25 + horas de sustitución·factor.
  // [SUP] Sustitución = 24 h por día; Puesto ordinario → HSA (3/24). Puesto auxiliar → HSB (1,75/24).
  const horasSustitucion = diasSustitucion.size * 24;
  const factorSust = (config.tipoPuesto === 'auxiliar' ? 1.75 : 3) / 24;
  const icres = tot('especialSignificacion') + tot('festivas') * 0.5 + tot('nocturnas') * 0.25 + horasSustitucion * factorSust;

  // 3) DAS (art. 25)
  const serviciosFestivo = svMes.filter((s) => s.cuentaFestivoDAS);
  const serviciosNocturnos = svMes.filter((s) => s.cuentaNocturnoDAS);
  const dasDisfrutados = [...deduciblesPorDia].filter(([n, m]) => n >= desde && n <= hasta && String(m).toUpperCase().startsWith('DAS')).length;

  // 4) Festivos que generan DF (art. 16) [SUP: todo festivo de la lista que cae en un día del mes natural,
  //    salvo baja; máx. 14/año lo controla quien acumule]
  const festivosMes = [...festivos].filter((n) => fechaStr(n).startsWith(`${anio}-${String(mes).padStart(2, '0')}`))
    .filter((n) => deduciblesPorDia.get(n) !== 'baja').map(fechaStr).sort();

  // 5) Avisos de descanso
  avisos.push(...avisosDescanso(servicios, desde, hasta, lunes, porDia, deduciblesPorDia, descansoPorDia));
  if (dasDisfrutados > 2) avisos.push({ tipo: 'das_maximo', texto: `Se disfrutan ${dasDisfrutados} DAS en el mes; el máximo es 2 (art. 25.3).` });

  return {
    periodo: { anio, mes, desde: fechaStr(desde), hasta: fechaStr(hasta), semanas: lunes.length },
    horas: {
      trabajadas: HPS, objetivo, diferencia: HE,
      nocturnas: tot('nocturnas'), festivas: tot('festivas'),
      especialSignificacion: tot('especialSignificacion'), ordinarias: tot('ordinarias'),
      excesoSobre40: Math.max(HE40, 0),
      crexHoras: Math.round(crex),            // horas retribuibles (redondeo general, anexo IV)
      descansosCompensatorios: compensatorios, // días por exceso >40 h (art. 21.a)
      excesoQuePasaAlMesSiguiente: restoAlMesSiguiente,
    },
    sustitucionMando: { dias: [...diasSustitucion].sort().map(fechaStr), horas: horasSustitucion },
    icres: Math.round(icres * 100) / 100, // ≤10 → ERG1, >10 → ERG2
    das: {
      serviciosFestivo: serviciosFestivo.length,
      serviciosNocturnos: serviciosNocturnos.length,
      fechasFestivo: serviciosFestivo.map((s) => fechaStr(s.dia)),
      fechasNocturno: serviciosNocturnos.map((s) => fechaStr(s.dia)),
      disfrutadosEnElMes: dasDisfrutados,
    },
    festivosConDerechoDF: festivosMes,
    semanas,
    servicios: svMes.map((s) => ({
      fecha: fechaStr(s.dia), codigo: s.codigo, horas: s.horas, nocturnas: s.nocturnas,
      festivas: s.festivas, especialSignificacion: s.especialSignificacion,
      nocturnoArt13: s.servicioNocturnoArt13, festivoDAS: s.cuentaFestivoDAS, nocturnoDAS: s.cuentaNocturnoDAS,
    })),
    avisos,
  };
}

// ---------- avisos de descanso (arts. 14 y 15) ----------
function avisosDescanso(servicios, desde, hasta, lunes, porDia, deducibles, descansos) {
  const avisos = [];
  // Descanso diario: 11 h general; 8 h excepcional (compensar); 12 h tras servicio nocturno.
  for (let i = 1; i < servicios.length; i++) {
    const a = servicios[i - 1], b = servicios[i];
    if (b.dia < desde || b.dia > hasta) continue;
    const gap = (b.ini - a.fin) / 60;
    const minimo = a.servicioNocturnoArt13 ? 12 : 11;
    if (gap >= minimo) continue;
    const ref = `${a.codigo} ${fechaStr(a.dia)} → ${b.codigo} ${fechaStr(b.dia)}`;
    if (gap < 8 || a.servicioNocturnoArt13) {
      avisos.push({ tipo: 'descanso_diario_incumplido', fecha: fechaStr(b.dia), horas: gap,
        texto: `Solo ${gap} h de descanso entre ${ref} (mínimo ${minimo} h${a.servicioNocturnoArt13 ? ' tras nocturno' : ', 8 h excepcional'}).` });
    } else {
      avisos.push({ tipo: 'descanso_diario_reducido', fecha: fechaStr(b.dia), horas: gap,
        texto: `Descanso reducido de ${gap} h entre ${ref}: válido solo por necesidades del servicio; las ${11 - gap} h que faltan deben compensarse (art. 14.1.b).` });
    }
  }
  // Descanso semanal: 48 h ininterrumpidas coincidentes con 2 días naturales en cada semana lun–dom.
  const ocupado = (n) => servicios.some((s) => s.ini < (n + 1) * MIN_DIA && s.fin > n * MIN_DIA);
  for (const l of lunes) {
    let ok = false;
    for (let n = l; n < l + 6 && !ok; n++) if (!ocupado(n) && !ocupado(n + 1)) ok = true;
    const todoDeducible = [...Array(7)].every((_, k) => deducibles.has(l + k));
    if (!ok && !todoDeducible) {
      avisos.push({ tipo: 'descanso_semanal', fecha: fechaStr(l),
        texto: `La semana del ${fechaStr(l)} no tiene 2 días naturales seguidos libres de servicio (48 h, art. 15.1). Puede ser legal si se acumularon dos descansos semanales (máx. una vez al mes, art. 15.2).` });
    }
  }
  // Fin de semana: al menos 1 de cada 3 descansos semanales en sábado+domingo (art. 15.3). Informativo.
  const bloques = [];
  for (let n = desde; n <= hasta; n++) {
    const libre = (porDia.get(n) || []).some((e) => ['DS'].includes((e.codigo || '').toUpperCase()));
    if (libre && !(bloques.length && bloques[bloques.length - 1].fin === n - 1)) bloques.push({ ini: n, fin: n });
    else if (libre) bloques[bloques.length - 1].fin = n;
  }
  const finde = bloques.map((b) => { for (let n = b.ini; n < b.fin; n++) if (diaSemana(n) === 5) return true; return false; });
  for (let i = 2; i < finde.length; i++) {
    if (!finde[i] && !finde[i - 1] && !finde[i - 2]) {
      avisos.push({ tipo: 'fin_de_semana', fecha: fechaStr(bloques[i].ini),
        texto: 'Tres descansos semanales seguidos sin coincidir con un fin de semana completo (art. 15.3; salvo verano o renuncia).' });
    }
  }
  return avisos;
}

// ---------- saldo de DAS entre meses (art. 25) ----------
// resumenes: salidas de calcularMes en orden cronológico.
// saldoInicial: {restoFestivos, restoNocturnos, pendientes} arrastrado de meses no cargados.
export function acumularDAS(resumenes, saldoInicial = {}) {
  let restoF = saldoInicial.restoFestivos || 0;
  let restoN = saldoInicial.restoNocturnos || 0;
  let pendientes = saldoInicial.pendientes || 0;
  let ultimoF = null, ultimoN = null;
  const meses = [];
  for (const r of resumenes) {
    const clave = r.periodo.anio * 12 + r.periodo.mes;
    // Caducidad (art. 25.4): servicios acumulados sin completar el DAS en 12 meses desde el mes siguiente al último.
    if (ultimoF !== null && clave - ultimoF > 12) restoF = 0;
    if (ultimoN !== null && clave - ultimoN > 12) restoN = 0;
    if (r.das.serviciosFestivo) ultimoF = clave;
    if (r.das.serviciosNocturnos) ultimoN = clave;
    // Se disfrutan los generados en meses anteriores. [SUP] Sin saldo inicial no se baja de 0.
    pendientes = Math.max(0, pendientes - r.das.disfrutadosEnElMes);
    const f = restoF + r.das.serviciosFestivo, n = restoN + r.das.serviciosNocturnos;
    const generados = Math.floor(f / 3) + Math.floor(n / 6);
    restoF = f % 3; restoN = n % 6;
    pendientes += generados;
    meses.push({
      anio: r.periodo.anio, mes: r.periodo.mes,
      dasGenerados: generados, dasDisfrutados: r.das.disfrutadosEnElMes,
      dasPendientes: pendientes,
      aPlanificarMesSiguiente: Math.min(Math.max(pendientes, 0), 2), // máx. 2/mes (art. 25.3)
      festivosParaSiguienteDAS: 3 - restoF, nocturnosParaSiguienteDAS: 6 - restoN,
    });
  }
  return { meses, saldo: { restoFestivos: restoF, restoNocturnos: restoN, pendientes } };
}

// ---------- trabajador nocturno (art. 13.3) ----------
export function trabajadorNocturno(resumenesAnio, mayor50 = false) {
  const total = resumenesAnio.reduce((a, r) => a + r.servicios.filter((s) => s.nocturnoArt13).length, 0);
  const umbral = mayor50 ? 45 : 58;
  return { serviciosNocturnos: total, umbral, esTrabajadorNocturno: total >= umbral };
}
