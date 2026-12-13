// Importar el cuadrante con la cámara: foto de la pantalla del ordenador -> casillas -> OCR -> revisión -> guardar.
import { ESTADOS, CODIGOS, MESES, iso } from './parser.js';
import { CW, CH, enderezar, lineasRejilla, analizarRejilla, interpretarTodos, columnaDelDia1, homografia, aplicar } from './foto.js';

const BASE = new URL('./vendor/tesseract/', import.meta.url).href;
const MAX_LADO = 4000;
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const css = (rgb) => `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`;
const textoSobre = (rgb) => (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) > 0.55 ? '#111' : '#fff';
const colorDe = (estado) => (ESTADOS.find((e) => e.id === estado) || { rgb: [0.75, 0.75, 0.75] }).rgb;
const pad = (n) => String(n).padStart(2, '0');
const SIN_HORAS = Object.keys(CODIGOS).filter((k) => !['M', 'T', 'N'].includes(k));

// ---------- OCR (Tesseract, incluido en la app: funciona sin conexión) ----------
let ocrPromesa = null;
function cargarScript(src) {
  return new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('No se ha podido cargar el lector de texto')); document.head.appendChild(s); });
}
function ocr(progreso) {
  if (!ocrPromesa) ocrPromesa = (async () => {
    if (!window.Tesseract) await cargarScript(BASE + 'tesseract.min.js');
    const w = await window.Tesseract.createWorker('eng', 1, {
      workerPath: BASE + 'worker.min.js', corePath: BASE, langPath: BASE, gzip: true,
      workerBlobURL: false, cacheMethod: 'none', logger: (m) => progreso?.(m),
    });
    return w;
  })().catch((e) => { ocrPromesa = null; throw e; });
  return ocrPromesa;
}
function aCanvas(img) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return c;
}

// ---------- Interfaz ----------
export function abrirCamara({ mesInicial, alGuardar, toast }) {
  const capa = document.createElement('div');
  capa.className = 'cam';
  document.body.appendChild(capa);
  document.body.style.overflow = 'hidden';
  let stream = null, foto = null, esquinas = null, filas = 6, mes = { ...mesInicial }, guia = null;

  const cerrar = () => { pararCamara(); capa.remove(); document.body.style.overflow = ''; };
  const pararCamara = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };

  pasoCaptura();

  // ----- Paso 1: cámara -----
  async function pasoCaptura() {
    capa.innerHTML = `
      <div class="cam-barra"><button class="cam-x" data-a="cerrar" aria-label="Cerrar">✕</button><b>Foto de la pantalla</b></div>
      <div class="cam-visor"><video playsinline muted autoplay></video><div class="cam-guia"></div>
        <div class="cam-msg">Encuadra solo las casillas de los días (desde la fila del día 1 hasta la última fila), sin la fila Lun…Dom. Mejor con el móvil en horizontal y la pantalla con el brillo alto.</div></div>
      <div class="cam-pie">
        <button class="btn btn-linea cam-sec" data-a="galeria">Galería</button>
        <button class="cam-disparo" data-a="disparar" aria-label="Hacer foto"></button>
        <span style="width:84px"></span>
      </div>
      <input type="file" accept="image/*" hidden>`;
    const video = capa.querySelector('video');
    const input = capa.querySelector('input');
    capa.querySelector('[data-a=cerrar]').onclick = cerrar;
    capa.querySelector('[data-a=galeria]').onclick = () => input.click();
    input.onchange = async () => { const f = input.files[0]; if (f) { pararCamara(); await cargarFoto(await imagenDeFichero(f), null); } };
    capa.querySelector('[data-a=disparar]').onclick = async () => {
      if (!stream) { input.setAttribute('capture', 'environment'); input.click(); return; }
      const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      const g = rectGuia(video);
      pararCamara();
      await cargarFoto(c, g);
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
      video.srcObject = stream;
      const pista = stream.getVideoTracks()[0];
      try { const cap = pista.getCapabilities?.(); if (cap?.focusMode?.includes('continuous')) await pista.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* opcional */ }
    } catch (e) {
      console.warn(e);
      capa.querySelector('.cam-msg').innerHTML = 'No se puede usar la cámara aquí. Pulsa el botón para hacer la foto con la cámara del móvil o elige una de la galería.';
    }
  }
  // Posición de la guía (en píxeles del vídeo), para colocar las esquinas iniciales
  function rectGuia(video) {
    const g = capa.querySelector('.cam-guia').getBoundingClientRect(), v = video.getBoundingClientRect();
    const esc = Math.max(v.width / video.videoWidth, v.height / video.videoHeight); // object-fit: cover
    const ox = (v.width - video.videoWidth * esc) / 2, oy = (v.height - video.videoHeight * esc) / 2;
    const p = (x, y) => [(x - v.left - ox) / esc, (y - v.top - oy) / esc];
    return [p(g.left, g.top), p(g.right, g.top), p(g.right, g.bottom), p(g.left, g.bottom)];
  }

  async function cargarFoto(fuente, guiaPx) {
    const esc = Math.min(1, MAX_LADO / Math.max(fuente.width, fuente.height));
    const c = document.createElement('canvas'); c.width = Math.round(fuente.width * esc); c.height = Math.round(fuente.height * esc);
    c.getContext('2d').drawImage(fuente, 0, 0, c.width, c.height);
    foto = c;
    const W = c.width, H = c.height;
    esquinas = guiaPx ? guiaPx.map(([x, y]) => [Math.min(W - 1, Math.max(0, x * esc)), Math.min(H - 1, Math.max(0, y * esc))])
      : [[W * 0.1, H * 0.15], [W * 0.9, H * 0.15], [W * 0.9, H * 0.85], [W * 0.1, H * 0.85]];
    guia = esquinas.map((p) => [...p]);
    pasoEsquinas();
  }

  // ----- Paso 2: ajustar esquinas -----
  function pasoEsquinas() {
    const mesVal = `${mes.anio}-${pad(mes.mes + 1)}`;
    capa.innerHTML = `
      <div class="cam-barra"><button class="cam-x" data-a="cerrar" aria-label="Cerrar">✕</button><b>Ajusta la rejilla</b></div>
      <div class="cam-lienzo"><canvas></canvas></div>
      <div class="cam-ayuda">Arrastra los 4 círculos a las esquinas de la zona de días. Las líneas deben caer sobre las separaciones entre casillas.</div>
      <div class="cam-opciones">
        <label>Mes <input type="month" value="${mesVal}" data-a="mes"></label>
        <label>Filas <select data-a="filas">${[4, 5, 6].map((n) => `<option${n === filas ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="cam-pie">
        <button class="btn btn-linea cam-sec" data-a="repetir">Repetir foto</button>
        <button class="btn cam-ok" data-a="leer">Leer cuadrante</button>
      </div>`;
    capa.querySelector('[data-a=cerrar]').onclick = cerrar;
    capa.querySelector('[data-a=repetir]').onclick = pasoCaptura;
    capa.querySelector('[data-a=mes]').onchange = (e) => { const [a, m] = e.target.value.split('-').map(Number); if (a && m) mes = { anio: a, mes: m - 1 }; };
    capa.querySelector('[data-a=filas]').onchange = (e) => { filas = +e.target.value; dibujar(); };
    capa.querySelector('[data-a=leer]').onclick = leer;
    const cv = capa.querySelector('canvas');
    const caja = capa.querySelector('.cam-lienzo');
    const ancho = caja.clientWidth, alto = caja.clientHeight;
    const k = Math.min(ancho / foto.width, alto / foto.height);
    const dpr = window.devicePixelRatio || 1;
    cv.style.width = foto.width * k + 'px'; cv.style.height = foto.height * k + 'px';
    cv.width = foto.width * k * dpr; cv.height = foto.height * k * dpr;
    const ctx = cv.getContext('2d');
    let arrastre = -1, dedo = null;
    function dibujar() {
      ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
      ctx.drawImage(foto, 0, 0);
      const h = homografia([[0, 0], [1, 0], [1, 1], [0, 1]], esquinas);
      ctx.lineWidth = 1.5 / k; ctx.strokeStyle = 'rgba(0,200,120,.9)';
      ctx.beginPath();
      for (let c = 0; c <= 7; c++) { const a = aplicar(h, c / 7, 0), b = aplicar(h, c / 7, 1); ctx.moveTo(...a); ctx.lineTo(...b); }
      for (let f = 0; f <= filas; f++) { const a = aplicar(h, 0, f / filas), b = aplicar(h, 1, f / filas); ctx.moveTo(...a); ctx.lineTo(...b); }
      ctx.stroke();
      esquinas.forEach(([x, y], i) => {
        ctx.beginPath(); ctx.arc(x, y, 16 / k, 0, 7); ctx.fillStyle = i === arrastre ? 'rgba(255,179,0,.45)' : 'rgba(0,94,70,.35)'; ctx.fill();
        ctx.lineWidth = 2.5 / k; ctx.strokeStyle = '#fff'; ctx.stroke();
      });
      if (arrastre >= 0 && dedo) lupa(esquinas[arrastre]);
    }
    function lupa([x, y]) {
      const r = 60 / k, z = 3; // radio en px de foto
      const cx = x < foto.width / 2 ? foto.width - r * 1.2 : r * 1.2, cy = r * 1.2;
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.clip();
      ctx.drawImage(foto, x - r / z, y - r / z, 2 * r / z, 2 * r / z, cx - r, cy - r, 2 * r, 2 * r);
      ctx.restore();
      ctx.lineWidth = 2 / k; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#ff3b30'; ctx.beginPath(); ctx.moveTo(cx - 10 / k, cy); ctx.lineTo(cx + 10 / k, cy); ctx.moveTo(cx, cy - 10 / k); ctx.lineTo(cx, cy + 10 / k); ctx.stroke();
    }
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
    cv.onpointerdown = (e) => {
      const [x, y] = pos(e);
      let mejor = -1, md = Infinity;
      esquinas.forEach(([a, b], i) => { const d = Math.hypot(a - x, b - y); if (d < md) { md = d; mejor = i; } });
      if (md * k > 60) return;
      arrastre = mejor; dedo = [x - esquinas[mejor][0], y - esquinas[mejor][1]];
      cv.setPointerCapture(e.pointerId); dibujar();
    };
    cv.onpointermove = (e) => {
      if (arrastre < 0) return;
      const [x, y] = pos(e);
      esquinas[arrastre] = [Math.max(0, Math.min(foto.width - 1, x - dedo[0])), Math.max(0, Math.min(foto.height - 1, y - dedo[1]))];
      dibujar();
    };
    cv.onpointerup = cv.onpointercancel = () => { arrastre = -1; dedo = null; dibujar(); };
    cv.style.touchAction = 'none';
    dibujar();
  }

  // ----- Paso 3: leer -----
  async function leer() {
    capa.innerHTML = `<div class="cam-barra"><b>Leyendo el cuadrante…</b></div>
      <div class="cam-progreso"><div class="cam-anillo"></div><p data-t>Preparando la imagen</p><div class="cam-bar"><i></i></div></div>`;
    const txt = capa.querySelector('[data-t]'), bar = capa.querySelector('.cam-bar i');
    const avance = (t, p) => { txt.textContent = t; if (p != null) bar.style.width = Math.round(p * 100) + '%'; };
    await new Promise((r) => setTimeout(r, 30));
    try {
      const src = foto.getContext('2d').getImageData(0, 0, foto.width, foto.height);
      const r = await procesar({ src, esquinas, filas, mes, avance });
      mes = r.mes;
      pasoRevisar(r.dias, r.recta, r.aviso);
    } catch (e) {
      console.error(e);
      capa.innerHTML = `<div class="cam-barra"><button class="cam-x" data-a="cerrar">✕</button><b>Error</b></div><div class="cam-progreso"><p>${e.message || e}</p><button class="btn cam-ok" data-a="volver">Volver</button></div>`;
      capa.querySelector('[data-a=cerrar]').onclick = cerrar;
      capa.querySelector('[data-a=volver]').onclick = pasoEsquinas;
    }
  }

  // ----- Paso 4: revisar y guardar -----
  function pasoRevisar(dias, recta, aviso) {
    const lienzo = aCanvas(recta);
    const miniatura = (caja) => {
      const c = document.createElement('canvas'); c.width = CW / 2; c.height = CH / 2;
      c.getContext('2d').drawImage(lienzo, caja[0], caja[1], CW, CH, 0, 0, CW / 2, CH / 2);
      return c.toDataURL('image/jpeg', 0.8);
    };
    const opcionesCodigo = (v) => [['', '—'], ...Object.keys(CODIGOS).map((k) => [k, k]), ['SAL', 'Saliente']].map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${t}</option>`).join('');
    const opcionesEstado = (v) => ESTADOS.map((e) => `<option value="${e.id}"${e.id === v ? ' selected' : ''}>${e.nombre}</option>`).join('');
    const filaEntrada = (e, i, j) => `<div class="rv-ent" data-i="${i}" data-j="${j}" style="border-left-color:${css(e.color)}">
        <select data-k="codigo">${opcionesCodigo(e.continuacion ? 'SAL' : e.codigo)}</select>
        ${e.continuacion ? `<span class="rv-sal">de la noche anterior</span>` : SIN_HORAS.includes(e.codigo) ? `<span class="rv-sal">${CODIGOS[e.codigo]}</span>` : `<input type="time" data-k="inicio" value="${e.inicio || ''}"><input type="time" data-k="fin" value="${e.fin || ''}">`}
        <button data-k="quitar" aria-label="Quitar">✕</button>
        <select data-k="estado" class="rv-est">${opcionesEstado(e.estado)}</select>
        ${e.dudosa ? `<div class="aviso">No se ha leído bien${e.texto ? ` («${e.texto.replace(/[<>&]/g, '')}»)` : ''}. Corrígelo.</div>` : ''}
      </div>`;
    const pintar = () => {
      const scroll = capa.querySelector('.rv')?.scrollTop || 0;
      const lista = dias.map((d, i) => {
        const [fa, fm, fd] = d.fecha.split('-').map(Number); const f = new Date(fa, fm - 1, fd);
        return `<div class="rv-dia${d.propio ? '' : ' fuera'}">
          <img src="${d.mini ||= miniatura(d.caja)}" alt="">
          <div class="rv-cuerpo"><b>${DIAS[(f.getDay() + 6) % 7]} ${f.getDate()}/${f.getMonth() + 1}</b>
            ${d.entradas.map((e, j) => filaEntrada(e, i, j)).join('') || '<div class="sub">Sin asignar</div>'}
            <button class="rv-mas" data-i="${i}">+ Añadir</button>
          </div></div>`;
      }).join('');
      const dudosas = dias.reduce((n, d) => n + d.entradas.filter((e) => e.dudosa).length, 0);
      capa.innerHTML = `
        <div class="cam-barra"><button class="cam-x" data-a="cerrar" aria-label="Cerrar">✕</button><b>Revisa ${MESES[mes.mes]} ${mes.anio}</b></div>
        <div class="rv">
          ${aviso ? `<div class="aviso">${aviso}</div>` : ''}
          <div class="sub" style="margin:6px 2px 10px">Compara cada día con su recorte de la foto y corrige lo que haga falta antes de guardar.${dudosas ? ` <b>${dudosas} entradas por revisar.</b>` : ''}</div>
          ${lista}
        </div>
        <div class="cam-pie">
          <button class="btn btn-linea cam-sec" data-a="esquinas">Volver</button>
          <button class="btn cam-ok" data-a="guardar">Guardar ${MESES[mes.mes]}</button>
        </div>`;
      capa.querySelector('[data-a=cerrar]').onclick = cerrar;
      capa.querySelector('[data-a=esquinas]').onclick = pasoEsquinas;
      capa.querySelector('[data-a=guardar]').onclick = () => {
        const limpio = dias.map((d) => ({ fecha: d.fecha, propio: d.propio, entradas: d.entradas.map(({ dudosa, ...e }) => ({ ...e, color: colorDe(e.estado) })) }));
        alGuardar({ anio: mes.anio, mes: mes.mes, clave: `${mes.anio}-${pad(mes.mes + 1)}`, persona: [], dias: Object.fromEntries(limpio.map((d) => [d.fecha, d])) });
        cerrar();
      };
      capa.querySelectorAll('.rv-ent').forEach((el) => {
        const e = dias[el.dataset.i].entradas[el.dataset.j];
        el.querySelectorAll('[data-k]').forEach((ctl) => {
          const k = ctl.dataset.k;
          if (k === 'quitar') ctl.onclick = () => { dias[el.dataset.i].entradas.splice(el.dataset.j, 1); pintar(); };
          else ctl.onchange = () => {
            delete e.dudosa;
            if (k === 'codigo') {
              const sal = ctl.value === 'SAL';
              if (sal !== !!e.continuacion) { Object.assign(e, sal ? { continuacion: true, codigo: '', inicio: null, fin: null } : { continuacion: false, codigo: ctl.value }); pintar(); return; }
              e.codigo = ctl.value;
              if (SIN_HORAS.includes(e.codigo)) e.inicio = e.fin = null;
              pintar(); return;
            } else e[k] = ctl.value || null;
            if (k === 'estado') { e.color = colorDe(e.estado); el.style.borderLeftColor = css(e.color); }
          };
        });
      });
      capa.querySelectorAll('[data-i].rv-mas').forEach((b) => b.onclick = () => { dias[b.dataset.i].entradas.push({ codigo: 'M', inicio: '06:00', fin: '14:00', estado: 'planificado', color: colorDe('planificado'), continuacion: false, texto: '' }); pintar(); });
      capa.querySelector('.rv').scrollTop = scroll;
    };
    pintar();
  }
}

// Casillas -> días con entradas
function construir(celdas, mes) {
  // Colores parecidos en la misma foto = mismo estado (la foto desvía un poco los tonos)
  const todos = celdas.flatMap((c) => c.segmentos);
  for (const s of todos) {
    const votos = {};
    for (const o of todos) if (Math.hypot(o.rgb[0] - s.rgb[0], o.rgb[1] - s.rgb[1], o.rgb[2] - s.rgb[2]) < 0.07) votos[o.estado] = (votos[o.estado] || 0) + 1;
    s.estadoFinal = Object.entries(votos).sort((a, b) => b[1] - a[1])[0][0];
  }
  todos.forEach((s) => { s.estado = s.estadoFinal; });
  const conTexto = celdas.flatMap((c) => c.segmentos.filter((s) => !s.vacio));
  interpretarTodos(conTexto.map((s) => s.textos || [s.texto])).forEach((l, i) => { conTexto[i].leidas = l; });
  const primero = new Date(mes.anio, mes.mes, 1);
  const inicio = new Date(mes.anio, mes.mes, 1 - (primero.getDay() + 6) % 7);
  return celdas.map((c) => {
    const d = new Date(inicio); d.setDate(inicio.getDate() + c.fila * 7 + c.col);
    const entradas = [];
    for (const s of c.segmentos) {
      const base = { estado: s.estado, color: colorDe(s.estado) };
      if (s.vacio && s.estado === 'sustitucion_mando') { entradas.push({ ...base, codigo: 'SM', inicio: null, fin: null, texto: '', continuacion: false }); continue; }
      if (s.vacio || s.salientePrevio) entradas.push({ ...base, codigo: '', inicio: null, fin: null, texto: '', continuacion: true });
      if (s.vacio) continue;
      const leidas = s.leidas || [];
      if (!leidas.length && s.texto && !/[A-Z0-9]/i.test(s.texto)) continue; // solo rayas o puntos: borde de la barra
      if (s.estado === 'sustitucion_mando' && !leidas.some((e) => ['M', 'T', 'N'].includes(e.codigo))) { entradas.push({ ...base, codigo: 'SM', inicio: null, fin: null, texto: s.texto || '', continuacion: false }); continue; }
      if (!leidas.length) entradas.push({ ...base, codigo: s.estado === 'descanso' ? 'DS' : '', inicio: null, fin: null, texto: s.texto || '', continuacion: false, dudosa: true });
      for (const e of leidas) {
        const x = { ...base, ...e, texto: e.leido || s.texto, continuacion: false };
        if (s.estado === 'descanso' && !CODIGOS[x.codigo]) Object.assign(x, { codigo: 'DS', inicio: null, fin: null, dudosa: true });
        delete x.leido;
        if (s.estado === 'sustitucion_mando' && (!x.codigo || (x.inicio === '00:00' && x.fin === '00:00'))) Object.assign(x, { codigo: 'SM', inicio: null, fin: null });
        if (x.inicio === '00:00' && x.fin === '00:00' && !x.codigo) x.dudosa = true;
        entradas.push(x);
      }
    }
    return { fecha: iso(d), propio: d.getMonth() === mes.mes, entradas, caja: c.caja };
  });
}

// Foto (ImageData) + esquinas -> días leídos. Separado de la interfaz para poder probarlo.
export async function procesar({ src, esquinas, filas, mes, avance = () => {} }) {
  const lineas = lineasRejilla(enderezar(src, esquinas, filas, 0.2), filas, 0.2);
  const recta = enderezar(src, esquinas, filas, 0.2, lineas);
  const celdas = analizarRejilla(recta, filas);
  avance('Cargando el lector de texto (la primera vez tarda un poco)', 0.05);
  const w = await ocr();
  // Números de la primera fila: para comprobar el mes
  await w.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '8' });
  const nums = [];
  for (const c of celdas.filter((c) => c.fila === 0)) {
    if (!c.numero) { nums.push(NaN); continue; }
    const r = await w.recognize(aCanvas(c.numero));
    nums.push(parseInt(r.data.text.replace(/\D/g, ''), 10));
}
  const col1 = columnaDelDia1(nums);
  await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-', tessedit_pageseg_mode: '6' });
  const segs = celdas.flatMap((c) => c.segmentos.filter((s) => s.ocr));
  let hechos = 0;
  for (const s of segs) {
    const r = await w.recognize(aCanvas(s.ocr));
    s.texto = r.data.text.trim();
    s.textos = [s.texto];
    // Si no sale una lectura limpia, se prueba otra vez con más contraste y como una sola línea
    if (!interpretarTodos([s.texto])[0].length || interpretarTodos([s.texto])[0].some((e) => e.dudosa || e.leido)) {
      const r2 = await w.recognize(aCanvas(s.ocr2));
      await w.setParameters({ tessedit_pageseg_mode: '7' });
      const r3 = await w.recognize(aCanvas(s.ocr));
      await w.setParameters({ tessedit_pageseg_mode: '6' });
      s.textos.push(r2.data.text.trim(), r3.data.text.trim());
    }
    avance(`Leyendo casillas (${++hechos} de ${segs.length})`, 0.1 + 0.9 * hechos / segs.length);
}
  // Mes: si el día 1 no cae donde debería, se busca el mes cercano que encaja
  let aviso = '';
  mes = { ...mes };
  const dow1 = (a, m) => (new Date(a, m, 1).getDay() + 6) % 7;
  if (col1 != null && dow1(mes.anio, mes.mes) !== col1) {
    const cand = [-1, 1, -2, 2, 3].map((d) => { const x = new Date(mes.anio, mes.mes + d, 1); return { anio: x.getFullYear(), mes: x.getMonth() }; }).find((x) => dow1(x.anio, x.mes) === col1);
    if (cand) { aviso = `En la foto el día 1 cae en ${DIAS[col1]}: se ha cambiado a ${MESES[cand.mes]} ${cand.anio}. Compruébalo.`; mes = cand; }
    else aviso = `En la foto el día 1 parece caer en ${DIAS[col1]}, que no encaja con ${MESES[mes.mes]} ${mes.anio}. Revisa el mes y las esquinas.`;
}
  return { dias: construir(celdas, mes), mes, aviso, recta };
}

async function imagenDeFichero(f) {
  if ('createImageBitmap' in window) { try { return await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { /* sigue */ } }
  const url = URL.createObjectURL(f);
  try { const im = new Image(); im.src = url; await im.decode(); return im; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
