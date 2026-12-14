import { leerCuadrante, ESTADOS, CODIGOS, MESES, iso } from './parser.js';
import { abrirCamara } from './camara.js';
import { calcularMes, acumularDAS, trabajadorNocturno } from './calculos.js';

// Festivos nacionales comunes (sin los autonómicos ni locales, que cada usuario añade en Ajustes).
const FESTIVOS_NACIONALES = ['2026-01-01', '2026-01-06', '2026-04-03', '2026-05-01', '2026-08-15', '2026-10-12', '2026-12-08', '2026-12-25',
  '2027-01-01', '2027-01-06', '2027-03-26', '2027-05-01', '2027-10-12', '2027-11-01', '2027-12-06', '2027-12-08', '2027-12-25'];
const CONFIG_DEF = { jornada: 37.5, tipoPuesto: 'ordinario', mayor50: false, dasInicial: { restoFestivos: 0, restoNocturnos: 0, pendientes: 0 }, festivos: null };
const cfg = () => ({ ...CONFIG_DEF, ...(datos.config || {}) });
const festivos = () => cfg().festivos || FESTIVOS_NACIONALES;
const opcionesCalculo = () => { const c = cfg(); return { festivos: festivos(), jornadaSemanal: c.jornada, tipoPuesto: c.tipoPuesto }; };

const CLAVE = 'cuadrante.v1';
const DIAS_SEM = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const NOMBRE_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const app = document.getElementById('app');

// ---------- Estado ----------
let datos = migrar(cargar());
const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
let vista = ultimoMesConDatos() || { anio: hoy.getFullYear(), mes: hoy.getMonth() };
let seleccion = iso(hoy);
let pestana = 'hoy';

function cargar() {
  try { return JSON.parse(localStorage.getItem(CLAVE) || 'null') || { dias: {}, meses: {}, persona: [] }; }
  catch { return { dias: {}, meses: {}, persona: [] }; }
}
function migrar(d) {
  if (d.festivos) { d.config = { ...(d.config || {}), festivos: d.festivos }; delete d.festivos; }
  for (const v of Object.values(d.dias || {})) for (const e of v.entradas || []) {
    if (!e.codigo && e.inicio === '00:00' && e.fin === '00:00' && e.color && Math.abs(e.color[0] - 0.227) < 0.05) Object.assign(e, { codigo: 'SM', inicio: null, fin: null, estado: 'sustitucion_mando' });
  }
  return d;
}
function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(datos)); } catch { toast('No se ha podido guardar en este navegador'); } }
function ultimoMesConDatos() {
  const k = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
  if (datos.meses[k]) return { anio: hoy.getFullYear(), mes: hoy.getMonth() };
  const ks = Object.keys(datos.meses).sort();
  if (!ks.length) return null;
  const [a, m] = ks.at(-1).split('-').map(Number);
  return { anio: a, mes: m - 1 };
}

// ---------- Importar ----------
document.getElementById('subir').onclick = () => document.getElementById('fichero').click();
document.getElementById('fichero').onchange = async (ev) => {
  const files = [...ev.target.files]; ev.target.value = '';
  await importarFicheros(files);
};

// Foto de la pantalla del ordenador
document.getElementById('camara').onclick = () => {
  const d = new Date(hoy); if (d.getDate() >= 20) d.setMonth(d.getMonth() + 1, 1); // a final de mes suele llegar el cuadrante del siguiente
  abrirCamara({ mesInicial: { anio: d.getFullYear(), mes: d.getMonth() }, toast, alGuardar: (m) => {
    importarMes(m); datos.meses[m.clave].origen = 'foto'; guardar();
    vista = { anio: m.anio, mes: m.mes }; toast(`Cargado desde foto: ${MESES[m.mes]} ${m.anio}`); pestana = 'mes'; render();
  } });
};

// PDFs compartidos desde otra app de Android (ver sw.js)
async function recogerCompartidos() {
  const n = +new URLSearchParams(location.search).get('compartido');
  if (!n || !('caches' in self)) return;
  const c = await caches.open('cuadrante-compartido');
  const files = [];
  for (let i = 0; i < n; i++) { const r = await c.match(`./compartido/${i}`); if (r) files.push(new File([await r.blob()], `compartido-${i}.pdf`)); await c.delete(`./compartido/${i}`); }
  history.replaceState(null, '', location.pathname);
  if (files.length) await importarFicheros(files);
}

async function importarFicheros(files) {
  let ok = [];
  for (const f of files) {
    try {
      const meses = await leerCuadrante(await f.arrayBuffer());
      for (const m of meses) { importarMes(m); ok.push(`${MESES[m.mes]} ${m.anio}`); }
    } catch (e) { toast(`${f.name}: ${e.message}`); console.error(e); }
  }
  if (ok.length) {
    guardar();
    const ult = ok.at(-1).split(' ');
    vista = { anio: +ult[1], mes: MESES.indexOf(ult[0]) };
    toast(`Cargado: ${ok.join(', ')}`);
    pestana = 'mes'; render();
  }
}

function importarMes(m) {
  for (const d of Object.values(m.dias)) {
    const previo = datos.dias[d.fecha];
    // Un día de relleno (de otro mes) no pisa los datos del PDF de su propio mes.
    if (!d.propio && previo && previo.propio) continue;
    datos.dias[d.fecha] = { propio: d.propio, origen: m.clave, entradas: d.entradas };
  }
  datos.meses[m.clave] = { importado: new Date().toISOString() };
  if (m.persona?.length) datos.persona = m.persona;
}

// ---------- Utilidades ----------
const estadoInfo = (id) => ESTADOS.find((e) => e.id === id);
const css = (rgb) => `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`;
const textoSobre = (rgb) => (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) > 0.55 ? '#111' : '#fff';
const minutos = (h) => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
function duracion(e) {
  if (!e.inicio || !e.fin) return 0;
  let d = minutos(e.fin) - minutos(e.inicio); if (d <= 0) d += 24 * 60;
  if (e.inicio === '00:00' && e.fin === '00:00') return 0; // sin identificar
  return d / 60;
}
const fmtH = (h) => (Number.isInteger(h) ? h : h.toFixed(1).replace('.', ',')) + ' h';
const fecha = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const sumar = (s, n) => { const d = fecha(s); d.setDate(d.getDate() + n); return iso(d); };
const esDescanso = (e) => e.estado === 'descanso' || /^D/.test(e.codigo || '');
const esServicio = (e) => !e.continuacion && ['M', 'T', 'N'].includes(e.codigo);

function etiqueta(e) {
  if (e.continuacion) return 'Saliente';
  if (!e.codigo && e.inicio === '00:00' && e.fin === '00:00') return '¿?';
  return e.codigo || '¿?';
}
function nombre(e) {
  if (e.continuacion) return 'Saliente de noche';
  if (e.codigo === 'SM') return 'Sustitución del mando';
  if (!e.codigo && e.inicio === '00:00' && e.fin === '00:00') return 'Sin identificar (00:00 - 00:00)';
  return CODIGOS[e.codigo] ? `${e.codigo} · ${CODIGOS[e.codigo]}` : (e.codigo || 'Entrada');
}
const ordenar = (ents) => [...ents].sort((a, b) => (b.continuacion - a.continuacion) || ((a.inicio || '') < (b.inicio || '') ? -1 : 1));

function entradasDe(f) { return ordenar(datos.dias[f]?.entradas || []); }

function htmlPill(e) {
  const h = e.inicio && !(e.inicio === '00:00' && e.fin === '00:00') ? `${e.inicio}–${e.fin}` : '';
  return `<div class="pill" style="background:${css(e.color)};color:${textoSobre(e.color)}">${nombre(e)}${h ? ` <span class="h">${h}</span>` : ''}</div>`;
}

// ---------- Render ----------
function render() {
  document.getElementById('persona').textContent = datos.persona?.slice(1, 4).join(' ') || '';
  document.querySelectorAll('#navInf button').forEach((b) => b.classList.toggle('on', b.dataset.tab === pestana));
  if (!Object.keys(datos.meses).length && pestana !== 'ajustes') {
    app.innerHTML = `<div class="card vacio">
      <svg viewBox="0 0 24 24"><path d="M5 22q-.825 0-1.412-.587T3 20V6q0-.825.588-1.412T5 4h1V2h2v2h8V2h2v2h1q.825 0 1.413.588T21 6v14q0 .825-.587 1.413T19 22H5Zm0-2h14V10H5v10Z"/></svg>
      <h2>Sube tu cuadrante</h2>
      <p>Elige el PDF de tu cuadrante mensual o haz una foto al cuadrante en la pantalla del ordenador. Se guarda solo en este móvil y funciona sin conexión.</p>
      <p>Después, en <b>Ajustes</b>, pon tu jornada y los festivos de tu comunidad y localidad.</p>
      <div class="acciones">
        <button class="btn btn-lleno" onclick="document.getElementById('fichero').click()">Subir PDF</button>
        <button class="btn btn-linea" onclick="document.getElementById('camara').click()">Foto de la pantalla</button>
      </div>
    </div>`;
    return;
  }
  const t = (x) => `<div class="titulo-sec">${x}</div>`;
  if (pestana === 'hoy') app.innerHTML = tarjetaHoy() + t('Detalle') + tarjetaDetalle(iso(hoy));
  else if (pestana === 'mes') app.innerHTML = tarjetaMes() + tarjetaDetalle(seleccion);
  else if (pestana === 'resumen') app.innerHTML = tarjetaResumen() + tarjetaLeyenda();
  else app.innerHTML = tarjetaAjustes();
  enlazar();
}

function tarjetaHoy() {
  const col = (k, f) => {
    const ents = entradasDe(f);
    const d = fecha(f);
    const cuerpo = datos.dias[f] ? (ents.length ? ents.map(htmlPill).join('') : '<div class="sub">Sin asignar</div>') : '<div class="sub">Sin datos de este mes</div>';
    return `<div><div class="k">${k}</div><div class="d">${NOMBRE_DIA[d.getDay()]} ${d.getDate()}</div><div class="grande">${cuerpo}</div></div>`;
  };
  return `<div class="card hoy">${col('Hoy', iso(hoy))}${col('Mañana', sumar(iso(hoy), 1))}</div>`;
}

function tarjetaMes() {
  const { anio, mes } = vista;
  const primero = new Date(anio, mes, 1);
  const off = (primero.getDay() + 6) % 7;
  const inicio = new Date(anio, mes, 1 - off);
  const ultimo = new Date(anio, mes + 1, 0);
  const celdas = Math.ceil((off + ultimo.getDate()) / 7) * 7;
  let h = DIAS_SEM.map((d) => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < celdas; i++) {
    const d = new Date(inicio); d.setDate(inicio.getDate() + i);
    const f = iso(d);
    const cls = ['dia', d.getMonth() !== mes && 'fuera', f === iso(hoy) && 'hoyd', f === seleccion && 'sel', d.getDay() % 6 === 0 && 'finde'].filter(Boolean).join(' ');
    const chips = entradasDe(f).map((e) => e.continuacion
      ? `<div class="chip cont" style="background:${css(e.color)}" title="Saliente"></div>`
      : `<div class="chip" style="background:${css(e.color)};color:${textoSobre(e.color)}">${etiqueta(e)}</div>`).join('');
    h += `<div class="${cls}" data-f="${f}"><div class="n">${d.getDate()}</div>${chips}</div>`;
  }
  return `<div class="card">
    <div class="nav"><button id="ant" aria-label="Mes anterior">‹</button><h2>${MESES[mes]} ${anio}</h2><button id="sig" aria-label="Mes siguiente">›</button></div>
    <div class="grid">${h}</div>
  </div>`;
}

function tarjetaDetalle(dia = seleccion) {
  const d = fecha(dia);
  const reg = datos.dias[dia];
  let cuerpo;
  if (!reg) cuerpo = '<div class="sub">No hay datos de este día. Sube el PDF de ese mes.</div>';
  else if (!reg.entradas.length) cuerpo = '<div class="sub">Sin asignar.</div>';
  else cuerpo = entradasDe(dia).map((e) => {
    const est = estadoInfo(e.estado);
    let lineas = [];
    if (e.continuacion) lineas.push('Continúa la noche del día anterior (hasta las 06:00).');
    else if (e.inicio && duracion(e)) lineas.push(`${e.inicio} – ${e.fin} · ${fmtH(duracion(e))}${minutos(e.fin) <= minutos(e.inicio) ? ' · termina al día siguiente' : ''}`);
    lineas.push(est ? est.nombre : 'Color sin leyenda');
    if (e.codigo === 'SM') lineas = ['Todo el día. No suma horas: cuenta el servicio que tengas ese día.'];
    const aviso = (!e.codigo && e.inicio === '00:00') ? '<div class="aviso">Entrada sin código y con un color que no aparece en la leyenda. Pendiente de confirmar qué significa.</div>' : '';
    return `<div class="ent"><div class="barra" style="background:${css(e.color)}"></div><div><b>${nombre(e)}</b>${lineas.map((l) => `<div class="sub">${l}</div>`).join('')}${aviso}</div></div>`;
  }).join('');
  const extra = reg && !reg.propio ? '<div class="sub" style="margin-top:6px">Dato tomado del PDF de otro mes (día de relleno).</div>' : '';
  return `<div class="card det"><h3>${NOMBRE_DIA[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}</h3>${cuerpo}${extra}</div>`;
}

function tarjetaResumen() {
  const { anio, mes } = vista;
  const pref = `${anio}-${String(mes + 1).padStart(2, '0')}-`;
  const dias = Object.entries(datos.dias).filter(([f]) => f.startsWith(pref)).map(([, v]) => v);
  if (!dias.length) return '';
  const c = { M: 0, T: 0, N: 0 }, desc = {}; let horas = 0, anulados = 0, sinId = 0, sm = 0;
  for (const d of dias) for (const e of d.entradas) {
    if (e.continuacion) continue;
    if (e.estado === 'anulado') { anulados++; continue; }
    if (esServicio(e)) { c[e.codigo]++; horas += duracion(e); }
    else if (esDescanso(e)) desc[e.codigo] = (desc[e.codigo] || 0) + 1;
    else if (e.codigo === 'SM') sm++;
    else if (!e.codigo) sinId++;
  }
  const descTxt = Object.entries(desc).map(([k, v]) => `${v} ${k}`).join(' · ') || '—';
  return `<div class="card">
    <details open><summary>Resumen de ${MESES[mes]}</summary>
    <div class="res" style="margin-top:10px">
      <div><b>${c.M}</b><span>Mañanas</span></div>
      <div><b>${c.T}</b><span>Tardes</span></div>
      <div><b>${c.N}</b><span>Noches</span></div>
    </div>
    <div class="sub" style="margin-top:10px">Descansos: ${descTxt}</div>
    ${sm ? `<div class="sub">Días en sustitución del mando: ${sm}</div>` : ''}
    ${sinId ? `<div class="sub">Entradas sin identificar: ${sinId}</div>` : ''}
    ${anulados ? `<div class="sub">Servicios anulados (no cuentan): ${anulados}</div>` : ''}
    ${bloqueCalculo(anio, mes, horas)}
    </details>
  </div>`;
}

function bloqueCalculo(anio, mes, horasSimples) {
  let r;
  try { r = calcularMes(Object.entries(datos.dias).map(([fecha, v]) => ({ fecha, entradas: v.entradas })), anio, mes + 1, opcionesCalculo()); }
  catch (e) { console.error(e); return `<div class="sub">Horas de servicio (M/T/N): <b>${fmtH(horasSimples)}</b></div>`; }
  const h = r.horas, f = (s) => { const d = fecha(s); return `${d.getDate()}/${d.getMonth() + 1}`; };
  const dif = h.diferencia;
  const avisos = r.avisos.filter((a) => a.tipo !== 'entrada_desconocida');
  return `<div class="res" style="margin-top:10px">
      <div><b>${fmtH(h.trabajadas)}</b><span>Trabajadas</span></div>
      <div><b>${fmtH(h.objetivo)}</b><span>Objetivo</span></div>
      <div><b style="color:${dif > 0 ? '#c0392b' : 'inherit'}">${dif > 0 ? '+' : ''}${fmtH(dif)}</b><span>Diferencia</span></div>
      <div><b>${fmtH(h.nocturnas)}</b><span>Nocturnas</span></div>
      <div><b>${fmtH(h.festivas)}</b><span>Festivas</span></div>
      <div><b>${fmtH(h.especialSignificacion)}</b><span>Esp. signif.</span></div>
    </div>
    <div class="sub" style="margin-top:8px">Mes de cómputo: ${f(r.periodo.desde)} a ${f(r.periodo.hasta)} (${r.periodo.semanas} semanas)</div>
    ${h.crexHoras ? `<div class="sub">CREX: ${fmtH(h.crexHoras)}</div>` : ''}
    ${h.descansosCompensatorios ? `<div class="sub">Descansos compensatorios: ${h.descansosCompensatorios}</div>` : ''}
    <div class="sub">Para DAS: ${r.das.serviciosFestivo} servicios en festivo, ${r.das.serviciosNocturnos} nocturnos</div>
    ${bloqueDAS(anio, mes)}
    ${avisos.length ? `<details style="margin-top:8px"><summary>Avisos (${avisos.length})</summary>${avisos.map((a) => `<div class="aviso">${a.fecha ? f(a.fecha) + ": " : ""}${a.texto}</div>`).join('')}</details>` : ''}
    <div class="pie">Cálculo orientativo según OG 11/2014. Jornada ${String(cfg().jornada).replace('.', ',')} h/semana · ${festivos().filter((x) => x.startsWith(String(anio))).length} festivos de ${anio} (cámbialos en Ajustes).</div>`;
}

function bloqueDAS(anio, mes) {
  // Saldo inicial configurable en Ajustes, acumulando todos los meses cargados en orden.
  try {
    const dias = Object.entries(datos.dias).map(([fecha, v]) => ({ fecha, entradas: v.entradas }));
    const claves = Object.keys(datos.meses).sort();
    const rs = claves.map((k) => { const [a, m] = k.split('-').map(Number); return calcularMes(dias, a, m, opcionesCalculo()); });
    const acc = acumularDAS(rs, cfg().dasInicial);
    const m = acc.meses.find((x) => x.anio === anio && x.mes === mes + 1);
    if (!m) return '';
    return `<div class="sub"><b>DAS generados: ${m.dasGenerados}</b> · pendientes: ${m.dasPendientes} · a planificar el mes siguiente: ${m.aPlanificarMesSiguiente}</div>
      <div class="sub">Para el próximo DAS faltan ${m.festivosParaSiguienteDAS} servicios en festivo o ${m.nocturnosParaSiguienteDAS} nocturnos.</div>
      ${(() => { const tn = trabajadorNocturno(rs.filter((r) => r.periodo.anio === anio), cfg().mayor50); return `<div class="sub">Servicios nocturnos en ${anio}: ${tn.serviciosNocturnos} de ${tn.umbral} para ser trabajador nocturno</div>`; })()}`;
  } catch (e) { console.error(e); return ''; }
}

function tarjetaLeyenda() {
  const items = ESTADOS.map((e) => `<div><i style="background:${css(e.rgb)}"></i>${e.nombre}</div>`).join('')
;
  const cod = Object.entries(CODIGOS).map(([k, v]) => `<div><b>${k}</b> ${v}</div>`).join('');
  return `<div class="card"><details><summary>Leyenda de colores y códigos</summary>
    <div class="ley">${items}</div><div class="ley">${cod}</div></details></div>`;
}

function tarjetaAjustes() {
  const c = cfg();
  const meses = Object.keys(datos.meses).sort().map((k) => { const [a, m] = k.split('-'); return `${MESES[+m - 1]} ${a}`; }).join(', ') || '—';
  const campo = 'width:100%;margin:4px 0 10px;font:inherit;font-size:16px;border-radius:4px;border:1px solid var(--contorno);background:var(--fondo);color:var(--texto);padding:12px';
  return `<div class="card"><div id="ajustes"><div style="font-size:16px;font-weight:500">Ajustes</div>
    <div style="margin-top:10px" class="meses">
    <label for="cJornada">Jornada semanal (horas)</label>
    <input id="cJornada" type="number" step="0.5" min="1" max="60" value="${c.jornada}" style="${campo}">
    <label for="cPuesto">Tipo de puesto (para la sustitución del mando)</label>
    <select id="cPuesto" style="${campo}"><option value="ordinario"${c.tipoPuesto === 'ordinario' ? ' selected' : ''}>Ordinario</option><option value="auxiliar"${c.tipoPuesto === 'auxiliar' ? ' selected' : ''}>Auxiliar</option></select>
    <label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input id="cMayor50" type="checkbox"${c.mayor50 ? ' checked' : ''}> Tengo 50 años o más</label>
    <div>Saldo inicial de DAS (antes del primer mes cargado)</div>
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px">
      <label>Pendientes<input id="cDasP" type="number" min="0" value="${c.dasInicial.pendientes}" style="${campo}"></label>
      <label>Serv. festivo<input id="cDasF" type="number" min="0" max="2" value="${c.dasInicial.restoFestivos}" style="${campo}"></label>
      <label>Serv. nocturnos<input id="cDasN" type="number" min="0" max="5" value="${c.dasInicial.restoNocturnos}" style="${campo}"></label>
    </div>
    <label for="fest">Festivos (uno por línea, AAAA-MM-DD). Vienen los nacionales: añade los de tu comunidad y tu localidad.</label>
    <textarea id="fest" rows="6" style="${campo}">${festivos().join('\n')}</textarea>
    <button class="btn btn-lleno" id="guardarCfg">Guardar ajustes</button>
    <button class="btn btn-linea" id="festNac">Volver a festivos nacionales</button>
    <p>Meses cargados: ${meses}</p>
    <button class="btn btn-linea" id="borrar">Borrar todos los datos</button>
    </div></div></div>
    <div class="pie">Los datos solo se guardan en este dispositivo.</div>`;
}

function enlazar() {
  const ant = document.getElementById('ant'), sig = document.getElementById('sig');
  if (ant) ant.onclick = () => { vista = mover(-1); render(); };
  if (sig) sig.onclick = () => { vista = mover(1); render(); };
  app.querySelectorAll('.dia').forEach((el) => el.onclick = () => {
    seleccion = el.dataset.f;
    const d = fecha(seleccion);
    if (d.getMonth() !== vista.mes) vista = { anio: d.getFullYear(), mes: d.getMonth() };
    render();
    document.querySelector('.det')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  const gc = document.getElementById('guardarCfg');
  if (gc) gc.onclick = () => {
    const v = (id) => document.getElementById(id);
    const num = (id, d) => { const n = parseFloat(v(id).value.replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : d; };
    const l = [...new Set(v('fest').value.split(/[\s,;]+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
    datos.config = { jornada: num('cJornada', 37.5) || 37.5, tipoPuesto: v('cPuesto').value, mayor50: v('cMayor50').checked,
      dasInicial: { pendientes: num('cDasP', 0), restoFestivos: num('cDasF', 0), restoNocturnos: num('cDasN', 0) }, festivos: l };
    guardar(); toast('Ajustes guardados'); render();
  };
  const fn = document.getElementById('festNac');
  if (fn) fn.onclick = () => { document.getElementById('fest').value = FESTIVOS_NACIONALES.join('\n'); };
  const b = document.getElementById('borrar');
  if (b) b.onclick = () => { if (b.dataset.ok) { delete b.dataset.ok; datos = { dias: {}, meses: {}, persona: [], config: datos.config }; guardar(); render(); } else { b.dataset.ok = 1; b.textContent = 'Pulsa otra vez para borrar'; } };
  // Deslizar para cambiar de mes
  const g = app.querySelector('.grid'); let x0 = null;
  if (g) g.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  if (g) g.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 60) { vista = mover(dx < 0 ? 1 : -1); render(); } });
}
// Navegación inferior y barra superior con sombra al desplazar
document.querySelectorAll('#navInf button').forEach((b) => b.onclick = () => {
  pestana = b.dataset.tab;
  if (pestana === 'mes' && !datos.dias[seleccion]) seleccion = iso(hoy);
  render(); window.scrollTo({ top: 0 });
});
addEventListener('scroll', () => document.getElementById('barra').classList.toggle('elev', scrollY > 4), { passive: true });
function mover(n) { const d = new Date(vista.anio, vista.mes + n, 1); return { anio: d.getFullYear(), mes: d.getMonth() }; }

let tt;
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  clearTimeout(tt); tt = setTimeout(() => t.remove(), 3500);
}

// Puente con la app Android (APK): PDFs compartidos desde otras apps.
window.importarPdfBase64 = (b64) => {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return importarFicheros([new File([bytes], 'cuadrante.pdf', { type: 'application/pdf' })]);
};
window.avisoNativo = (m) => toast(m);

render();
recogerCompartidos().catch(console.error);

// Sin conexión: service worker (solo si la página se sirve por https o localhost)
if ('serviceWorker' in navigator && location.protocol !== 'file:' && location.hostname !== 'appassets.androidplatform.net') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
