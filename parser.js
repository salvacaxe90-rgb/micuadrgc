// Lector del PDF del cuadrante mensual (informe generado con JasperReports).
// Sin dependencias: extrae los content streams, los descomprime y
// reconstruye textos (posición) y rectángulos rellenos (posición + color).

export const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

// Colores tomados de la leyenda del propio PDF (RGB 0-1).
export const ESTADOS = [
  { id: 'definido',        nombre: 'Servicio definido',             grupo: 'Servicios',  rgb: [0.502, 0.502, 0.502] },
  { id: 'planificado',     nombre: 'Servicio planificado',          grupo: 'Servicios',  rgb: [0.753, 0.753, 0.753] },
  { id: 'nombrado',        nombre: 'Servicio nombrado',             grupo: 'Servicios',  rgb: [0.6, 0.2, 0.0] },
  { id: 'ejecucion',       nombre: 'Servicio en ejecución',         grupo: 'Servicios',  rgb: [1.0, 1.0, 0.0] },
  { id: 'anulado',         nombre: 'Servicio anulado/suspendido',   grupo: 'Servicios',  rgb: [1.0, 0.0, 0.0] },
  { id: 'finalizado',      nombre: 'Servicio finalizado',           grupo: 'Servicios',  rgb: [0.6, 1.0, 0.8] },
  { id: 'cumplimentado',   nombre: 'Servicio cumplimentado',        grupo: 'Servicios',  rgb: [0.0, 0.6, 0.0] },
  { id: 'pdte_calculo',    nombre: 'Cumplimentado pdte. cálculo',   grupo: 'Servicios',  rgb: [0.063, 0.533, 0.502] },
  { id: 'descanso',        nombre: 'Descanso',                      grupo: 'Descansos',  rgb: [0.8, 0.6, 1.0] },
  { id: 'permiso',         nombre: 'Permiso',                       grupo: 'Situaciones', rgb: [0.004, 1.0, 1.0] },
  { id: 'vacaciones',      nombre: 'Vacaciones',                    grupo: 'Situaciones', rgb: [0.0, 0.6, 1.0] },
  { id: 'reduccion_diaria',nombre: 'Reducción diaria de jornada',   grupo: 'Situaciones', rgb: [0.0, 0.0, 1.0] },
  { id: 'buques',          nombre: 'Buques oceánicos',              grupo: 'Situaciones', rgb: [1.0, 0.8, 0.6] },
  { id: 'comision',        nombre: 'Comisión de servicio / Sustitución del mando', grupo: 'Situaciones', rgb: [0.8, 0.8, 0.6] },
  { id: 'baja',            nombre: 'Baja o ausencia',               grupo: 'Situaciones', rgb: [0.4, 0.4, 0.2] },
  { id: 'sustitucion_mando', nombre: 'Sustitución del mando',       grupo: 'Situaciones', rgb: [0.227, 0.529, 0.678] },
  { id: 'especiales',      nombre: 'Situación especial',            grupo: 'Situaciones', rgb: [0.6, 1.0, 0.0] },
];

export const CODIGOS = {
  M: 'Mañana', T: 'Tarde', N: 'Noche',
  DS: 'Descanso semanal', DAS: 'Descanso singularizado adicional', DND: 'Descanso no deducible',
  DF: 'Descanso por día festivo', SM: 'Sustitución del mando', DSJ: 'Descanso por superación de jornada', L: 'Libre',
};

export function estadoDeColor(rgb) {
  let best = null, bd = Infinity;
  for (const e of ESTADOS) {
    const d = Math.hypot(rgb[0] - e.rgb[0], rgb[1] - e.rgb[1], rgb[2] - e.rgb[2]);
    if (d < bd) { bd = d; best = e; }
  }
  return bd < 0.12 ? best.id : 'desconocido';
}

// ---------- 1. Extraer content streams ----------
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter();
  w.write(bytes).catch(() => {}); w.close().catch(() => {});
  const chunks = []; const r = ds.readable.getReader();
  let total = 0;
  try {
    for (;;) { const { done, value } = await r.read(); if (done) break; chunks.push(value); total += value.length; }
  } catch (e) { if (!total) throw e; } // datos basura al final: nos quedamos con lo leído
  const out = new Uint8Array(total); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

async function extraerStreams(buf) {
  const bytes = new Uint8Array(buf);
  const s = latin1(bytes);
  if (!s.startsWith('%PDF')) throw new Error('El archivo no es un PDF.');
  const res = [];
  const re = /stream\r?\n/g; let m;
  while ((m = re.exec(s))) {
    if (s.slice(m.index - 3, m.index) === 'end') continue;
    const dictStart = s.lastIndexOf('<<', m.index);
    const dict = s.slice(dictStart, m.index);
    const start = m.index + m[0].length;
    let end = s.indexOf('endstream', start);
    if (end < 0) break;
    let e = end; while (e > start && (s[e - 1] === '\n' || s[e - 1] === '\r')) e--;
    re.lastIndex = end + 9;
    if (/\/Subtype\s*\/Image/.test(dict)) continue;
    let data = bytes.subarray(start, e);
    try {
      if (/\/FlateDecode/.test(dict)) data = await inflate(data);
      else if (/\/Filter/.test(dict)) continue;
    } catch { continue; }
    const txt = latin1(data);
    if (txt.includes('Tj') && /\brg\b/.test(txt)) res.push(txt);
  }
  return res;
}

// ---------- 2. Interpretar operadores ----------
const WIN = { 0x80:'€',0x91:'‘',0x92:'’',0x93:'“',0x94:'”',0x96:'–',0x97:'—' };
const decodeWin = (str) => str.replace(/[\x80-\x9f]/g, (c) => WIN[c.charCodeAt(0)] || '');

function* tokens(s) {
  const n = s.length; let i = 0;
  while (i < n) {
    const c = s[i];
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f') { i++; continue; }
    if (c === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (c === '(') {
      let depth = 1, out = ''; i++;
      while (i < n && depth) {
        let ch = s[i++];
        if (ch === '\\') {
          const nx = s[i++];
          if (nx === 'n') out += '\n'; else if (nx === 'r') out += '\r'; else if (nx === 't') out += '\t';
          else if (nx === 'b') out += '\b'; else if (nx === 'f') out += '\f';
          else if (nx >= '0' && nx <= '7') { let oc = nx; while (oc.length < 3 && s[i] >= '0' && s[i] <= '7') oc += s[i++]; out += String.fromCharCode(parseInt(oc, 8)); }
          else if (nx === '\r') { if (s[i] === '\n') i++; } else if (nx === '\n') {}
          else out += nx;
          continue;
        }
        if (ch === '(') depth++; else if (ch === ')') { depth--; if (!depth) break; }
        out += ch;
      }
      yield { t: 'str', v: decodeWin(out) }; continue;
    }
    if (c === '<' && s[i + 1] !== '<') {
      const j = s.indexOf('>', i); const hex = s.slice(i + 1, j).replace(/\s/g, ''); i = j + 1;
      let out = ''; for (let k = 0; k < hex.length; k += 2) out += String.fromCharCode(parseInt(hex.substr(k, 2).padEnd(2, '0'), 16));
      yield { t: 'str', v: decodeWin(out) }; continue;
    }
    if (c === '[' || c === ']') { yield { t: c }; i++; continue; }
    if (c === '<' || c === '>') { i += 2; yield { t: c + c }; continue; }
    if (c === '/') { let j = i + 1; while (j < n && !/[\s\/\[\]()<>%]/.test(s[j])) j++; yield { t: 'name', v: s.slice(i + 1, j) }; i = j; continue; }
    let j = i; while (j < n && !/[\s\/\[\]()<>%]/.test(s[j])) j++;
    const w = s.slice(i, j); i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) yield { t: 'num', v: parseFloat(w) };
    else yield { t: 'op', v: w };
  }
}

function interpretar(content) {
  const textos = [], rects = [];
  let stack = [], arr = null;
  let fill = [0, 0, 0]; const saved = [];
  let path = null; // {x0,y0,x1,y1}
  let tlm = [0, 0], fontSize = 10;
  const addPt = (x, y) => { if (!path) path = { x0: x, y0: y, x1: x, y1: y }; else { path.x0 = Math.min(path.x0, x); path.y0 = Math.min(path.y0, y); path.x1 = Math.max(path.x1, x); path.y1 = Math.max(path.y1, y); } };
  const pushText = (v) => { if (v.trim()) textos.push({ x: tlm[0], y: tlm[1], s: v, size: fontSize }); };
  for (const tk of tokens(content)) {
    if (tk.t === '[') { arr = []; continue; }
    if (tk.t === ']') { stack.push({ t: 'arr', v: arr }); arr = null; continue; }
    if (arr) { arr.push(tk); continue; }
    if (tk.t !== 'op') { stack.push(tk); continue; }
    const nums = stack.filter((x) => x.t === 'num').map((x) => x.v);
    switch (tk.v) {
      case 'rg': fill = nums.slice(-3); break;
      case 'g': fill = [nums.at(-1), nums.at(-1), nums.at(-1)]; break;
      case 'k': { const [c, m, y, k] = nums.slice(-4); fill = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]; break; }
      case 'q': saved.push(fill.slice()); break;
      case 'Q': fill = saved.pop() || fill; break;
      case 'm': case 'l': addPt(nums.at(-2), nums.at(-1)); break;
      case 'c': addPt(nums[4], nums[5]); addPt(nums[0], nums[1]); addPt(nums[2], nums[3]); break;
      case 'v': case 'y': addPt(nums[0], nums[1]); addPt(nums[2], nums[3]); break;
      case 're': { const [x, y, w, h] = nums.slice(-4); addPt(x, y); addPt(x + w, y + h); break; }
      case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*':
        if (path) rects.push({ ...path, rgb: fill.slice() }); path = null; break;
      case 'S': case 's': case 'n': path = null; break;
      case 'BT': tlm = [0, 0]; break;
      case 'Tm': tlm = [nums.at(-2), nums.at(-1)]; break;
      case 'Td': case 'TD': tlm = [tlm[0] + nums.at(-2), tlm[1] + nums.at(-1)]; break;
      case 'Tf': fontSize = nums.at(-1); break;
      case 'Tj': case "'": case '"': { const st = stack.filter((x) => x.t === 'str').at(-1); if (st) pushText(st.v); break; }
      case 'TJ': { const a = stack.filter((x) => x.t === 'arr').at(-1); if (a) pushText(a.v.filter((x) => x.t === 'str').map((x) => x.v).join('')); break; }
    }
    stack = [];
  }
  return { textos, rects };
}

// ---------- 3. Entender la página ----------
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const esBlanco = (rgb) => rgb.every((v) => v > 0.97);
const dentro = (t, r, tol = 1.5) => t.x >= r.x0 - tol && t.x <= r.x1 + tol && t.y >= r.y0 - tol && t.y <= r.y1 + tol;

export function parseEntrada(texto) {
  const t = texto.replace(/\s+/g, ' ').trim();
  const m = t.match(/^([A-ZÁÉÍÓÚÑ]{1,6})?\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
  if (m) return { codigo: m[1] || '', inicio: m[2].padStart(5, '0'), fin: m[3].padStart(5, '0') };
  return { codigo: t, inicio: null, fin: null };
}

function analizarPagina({ textos, rects }) {
  const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
  // Cabecera
  const per = textos.find((t) => /Periodo/i.test(t.s));
  if (!per) return null;
  const fila = textos.filter((t) => near(t.y, per.y, 4) && t.x > per.x);
  const mesTxt = fila.find((t) => MESES.includes(t.s.trim().toLowerCase()));
  const anioTxt = fila.find((t) => /^\d{4}$/.test(t.s.trim()));
  if (!mesTxt || !anioTxt) return null;
  const mes = MESES.indexOf(mesTxt.s.trim().toLowerCase());
  const anio = +anioTxt.s.trim();

  const encabezado = textos.filter((t) => /^(Lun|Mar|Mie|Mié|Jue|Vie|Sab|Sáb|Dom)$/.test(t.s.trim()));
  const yCab = encabezado.length ? Math.min(...encabezado.map((t) => t.y)) : Infinity;
  const leyenda = textos.find((t) => t.s.trim() === 'Servicios');
  const yLey = leyenda ? leyenda.y : -Infinity;

  // Celdas: rectángulos blancos ~77x70 dentro de la rejilla
  let celdas = rects.filter((r) => esBlanco(r.rgb) && r.y1 < yCab && r.y0 > yLey && (r.x1 - r.x0) > 60 && (r.x1 - r.x0) < 100 && (r.y1 - r.y0) > 45);
  const uniq = []; for (const c of celdas) if (!uniq.some((u) => near(u.x0, c.x0, 2) && near(u.y0, c.y0, 2))) uniq.push(c);
  celdas = uniq;
  if (!celdas.length) return null;
  const filasY = [...new Set(celdas.map((c) => Math.round(c.y1)))].sort((a, b) => b - a);
  const colsX = [...new Set(celdas.map((c) => Math.round(c.x0)))].sort((a, b) => a - b);
  const idxNear = (arr, v) => arr.findIndex((a) => Math.abs(a - v) <= 3);
  for (const c of celdas) {
    c.fila = idxNear(filasY, Math.round(c.y1)); c.col = idxNear(colsX, Math.round(c.x0));
    c.num = textos.filter((t) => dentro(t, c) && /^\d{1,2}$/.test(t.s.trim()) && t.y > c.y1 - 16).map((t) => +t.s.trim())[0];
  }
  // Fecha de cada celda a partir de la celda "1" de la primera o segunda fila
  const uno = celdas.filter((c) => c.num === 1).sort((a, b) => a.fila - b.fila)[0];
  if (!uno) return null;
  const base = new Date(anio, mes, 1);
  for (const c of celdas) {
    const off = (c.fila * 7 + c.col) - (uno.fila * 7 + uno.col);
    c.fecha = new Date(anio, mes, 1 + off);
  }
  // Entradas: rectángulos de color dentro de cada celda
  const entradasRects = rects.filter((r) => !esBlanco(r.rgb) && r.y1 < yCab && r.y0 > yLey && (r.x1 - r.x0) > 40 && (r.x1 - r.x0) < 90 && (r.y1 - r.y0) < 40);
  const ER = []; for (const r of entradasRects) if (!ER.some((u) => near(u.x0, r.x0, 1) && near(u.y0, r.y0, 1) && near(u.y1, r.y1, 1))) ER.push(r);
  const dias = {};
  for (const c of celdas) {
    const mias = ER.filter((r) => { const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2; return cx > c.x0 && cx < c.x1 && cy > c.y0 && cy < c.y1; })
      .sort((a, b) => b.y1 - a.y1);
    const entradas = mias.map((r) => {
      const txt = textos.filter((t) => dentro(t, r)).sort((a, b) => b.y - a.y || a.x - b.x).map((t) => t.s).join('').replace(/\s+/g, ' ').trim();
      const e = parseEntrada(txt);
      const estadoColor = estadoDeColor(r.rgb);
      // "00:00 - 00:00" en azul acero = sustitución del mando (confirmado por el usuario): situación de todo el día, sin horas.
      if (estadoColor === 'sustitucion_mando' && !e.codigo) Object.assign(e, { codigo: 'SM', inicio: null, fin: null });
      return { ...e, estado: estadoColor, texto: txt, color: r.rgb.map((v) => +v.toFixed(3)), continuacion: !txt };
    });
    dias[iso(c.fecha)] = { fecha: iso(c.fecha), propio: c.fecha.getMonth() === mes, entradas };
  }
  // Datos de la persona (fila bajo la cabecera)
  const titulo = textos.find((t) => /CALENDARIO/i.test(t.s));
  const persona = textos.filter((t) => titulo && t.y < titulo.y - 10 && t.y > per.y + 5).sort((a, b) => b.y - a.y || a.x - b.x).map((t) => t.s.trim());
  return { anio, mes, clave: `${anio}-${pad(mes + 1)}`, persona, dias };
}

export async function leerCuadrante(arrayBuffer) {
  const streams = await extraerStreams(arrayBuffer);
  const meses = [];
  for (const s of streams) {
    const r = analizarPagina(interpretar(s));
    if (r) meses.push(r);
  }
  if (!meses.length) throw new Error('Este PDF no tiene el formato de cuadrante mensual esperado.');
  return meses;
}
