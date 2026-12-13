// Lectura del cuadrante a partir de una foto de la pantalla.
// 1) Se endereza la rejilla de días (4 esquinas marcadas) a un rectángulo.
// 2) En cada casilla se buscan las barras de color (una por entrada) y su color -> estado.
// 3) El texto de cada barra (código y horario) lo lee el OCR (Tesseract) y aquí se interpreta.
import { ESTADOS, CODIGOS } from './parser.js';

export const CW = 360, CH = 300; // tamaño de cada casilla una vez enderezada

// ---------- Geometría ----------
// Homografía que lleva los 4 puntos src a los 4 puntos dst.
export function homografia(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return [...h, 1];
}
export const aplicar = (h, x, y) => { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };

// Endereza la zona marcada (esquinas: sup-izq, sup-der, inf-der, inf-izq) a filas x 7 casillas.
// margen: fracción de casilla que se añade alrededor (para poder corregir esquinas algo desviadas).
// lineas (de lineasRejilla, sobre la imagen con margen): la salida es 7 x filas casillas recolocadas sobre ellas.
export function enderezar(src, esquinas, filas, margen = 0, lineas = null) {
  const mx = Math.round(CW * margen), my = Math.round(CH * margen);
  const W = 7 * CW + 2 * mx, H = filas * CH + 2 * my;
  const h0 = homografia([[0, 0], [7 * CW, 0], [7 * CW, filas * CH], [0, filas * CH]], esquinas);
  const h = homografia([[0, 0], [W, 0], [W, H], [0, H]], [[-mx, -my], [7 * CW + mx, -my], [7 * CW + mx, filas * CH + my], [-mx, filas * CH + my]].map(([x, y]) => aplicar(h0, x, y)));
  const OW = lineas ? 7 * CW : W, OH = lineas ? filas * CH : H;
  const sx = lineas && Array.from({ length: OW }, (_, x) => mapa(x + 0.5, lineas.xs, CW));
  const out = new Uint8ClampedArray(OW * OH * 4);
  const { data: s, width: sw, height: sh } = src;
  for (let y = 0; y < OH; y++) {
    const yy = lineas ? mapa(y + 0.5, lineas.ys, CH) : y + 0.5;
    for (let x = 0; x < OW; x++) {
    let [u, v] = aplicar(h, lineas ? sx[x] : x + 0.5, yy); u -= 0.5; v -= 0.5;
    const o = (y * OW + x) * 4;
    if (u < 0 || v < 0 || u >= sw - 1 || v >= sh - 1) { out[o] = out[o + 1] = out[o + 2] = 255; out[o + 3] = 255; continue; }
    const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
    const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++) out[o + c] = (s[i00 + c] * (1 - fx) + s[i10 + c] * fx) * (1 - fy) + (s[i01 + c] * (1 - fx) + s[i11 + c] * fx) * fy;
    out[o + 3] = 255;
    }
  }
  return { data: out, width: OW, height: OH };
}
const mapa = (v, lin, paso) => { const k = Math.max(0, Math.min(lin.length - 2, Math.floor(v / paso))); return lin[k] + (v - k * paso) / paso * (lin[k + 1] - lin[k]); };

// Busca las líneas de la rejilla cerca de donde deberían estar y recoloca las casillas sobre ellas.
// img viene de enderezar(..., margen). Devuelve la posición de las líneas en esa imagen.
export function lineasRejilla(img, filas, margen) {
  const { data, width: W, height: H } = img;
  const mx = Math.round(CW * margen), my = Math.round(CH * margen);
  const L = new Float32Array(W * H);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
  const d = 3;
  // Fracción de píxeles de cada columna/fila que forman una línea fina más oscura que sus vecinos
  const lineaV = (x) => { let n = 0; for (let y = 0; y < H; y += 2) { const i = y * W + x; if ((L[i - d] + L[i + d]) / 2 - L[i] > 0.02) n++; } return n / (H / 2); };
  const lineaH = (y) => { let n = 0; for (let x = 0; x < W; x += 2) { const i = y * W + x; if ((L[i - d * W] + L[i + d * W]) / 2 - L[i] > 0.02) n++; } return n / (W / 2); };
  const buscar = (esperado, max, rango, f) => {
    let mejor = esperado, mv = -1;
    for (let v = Math.max(d, esperado - rango); v <= Math.min(max - d - 1, esperado + rango); v++) {
      const s = (f(v) + f(v - 1) * 0.5 + f(v + 1) * 0.5) - Math.abs(v - esperado) / rango * 0.05; // un poco de preferencia por lo esperado
      if (s > mv) { mv = s; mejor = v; }
    }
    return mv > 0.25 ? mejor : esperado;
  };
  let xs = Array.from({ length: 8 }, (_, k) => buscar(mx + k * CW, W, Math.round(CW * margen * 0.9), lineaV));
  let ys = Array.from({ length: filas + 1 }, (_, k) => buscar(my + k * CH, H, Math.round(CH * margen * 0.9), lineaH));
  // Si alguna línea no cuadra con el paso medio, se recoloca por proporción
  const regularizar = (v) => {
    const n = v.length - 1, paso = (v[n] - v[0]) / n;
    return v.map((x, k) => (Math.abs(x - (v[0] + k * paso)) > paso * 0.12 ? Math.round(v[0] + k * paso) : x));
  };
  xs = regularizar(xs); ys = regularizar(ys);
  return { xs, ys };
}

// ---------- Color ----------
const lumi = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const percentil = (arr, p) => { const a = Float32Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
const mediana3 = (lista) => [0, 1, 2].map((c) => percentil(lista.map((p) => p[c]), 0.5));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// En foto los colores se apagan y se desplazan: se compara con la leyenda en un espacio con más peso al tono.
export function estadoMasParecido(rgb) {
  let best = ESTADOS[0], bd = Infinity;
  for (const e of ESTADOS) {
    const d = dist(rgb, e.rgb);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

// ---------- Análisis de cada casilla ----------
// Devuelve por casilla: barras de color encontradas (con imagen preparada para el OCR) y la imagen del número del día.
export function analizarRejilla(img, filas) {
  const { data, width: W } = img;
  const px = (x, y) => { const o = (y * W + x) * 4; return [data[o] / 255, data[o + 1] / 255, data[o + 2] / 255]; };
  // Blanco de referencia global (pantalla) para corregir el tono de la foto.
  const muestra = [];
  for (let y = 0; y < img.height; y += 7) for (let x = 0; x < W; x += 7) muestra.push(px(x, y));
  const blancoGlobal = [0, 1, 2].map((c) => percentil(muestra.map((p) => p[c]), 0.9));

  const celdas = [];
  for (let f = 0; f < filas; f++) for (let c = 0; c < 7; c++) celdas.push(analizarCelda(f, c));
  return celdas;

  function analizarCelda(fila, col) {
    const X0 = col * CW, Y0 = fila * CH;
    const ix = Math.round(CW * 0.05), iy = Math.round(CH * 0.025);
    const xa = X0 + ix, xb = X0 + CW - ix, ya = Y0 + iy, yb = Y0 + CH - iy;
    // Blanco local (corrige brillo desigual de la pantalla/foto)
    const loc = [];
    for (let y = ya; y < yb; y += 3) for (let x = xa; x < xb; x += 3) loc.push(px(x, y));
    let blanco = [0, 1, 2].map((c) => percentil(loc.map((p) => p[c]), 0.93));
    if (lumi(...blanco) < 0.75 * lumi(...blancoGlobal)) blanco = blancoGlobal;
    const norm = (p) => [Math.min(1, p[0] / blanco[0]), Math.min(1, p[1] / blanco[1]), Math.min(1, p[2] / blanco[2])];
    const w = xb - xa, h = yb - ya;
    const P = new Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) P[y * w + x] = norm(px(xa + x, ya + y));
    const coloreado = (p) => 1 - Math.min(p[0], p[1], p[2]) > 0.14;

    // Filas de píxeles ocupadas por una barra de color
    const ocupada = new Array(h).fill(false);
    for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (coloreado(P[y * w + x])) n++; ocupada[y] = n > 0.6 * w; }
    for (let y = 1; y < h - 2; y++) if (!ocupada[y] && ocupada[y - 1] && (ocupada[y + 1] || ocupada[y + 2])) ocupada[y] = true;
    const bandas = [];
    for (let y = 0; y < h;) {
      if (!ocupada[y]) { y++; continue; }
      let e = y; while (e < h && ocupada[e]) e++;
      if (e - y >= CH * 0.06) bandas.push([y, e]);
      y = e;
    }
    // Color de cada fila de la banda y corte donde cambia de color
    const segmentos = [];
    for (const [b0, b1] of bandas) {
      const colorFila = [];
      for (let y = b0; y < b1; y++) {
        const ps = []; for (let x = 0; x < w; x++) { const p = P[y * w + x]; if (coloreado(p)) ps.push(p); }
        colorFila.push(mediana3(ps));
      }
      let ini = b0, acum = [colorFila[0]];
      for (let y = b0 + 1; y <= b1; y++) {
        const fin = y === b1;
        const cambio = !fin && y + 1 < b1 && dist(colorFila[y - b0], mediana3(acum)) > 0.2 && dist(colorFila[y + 1 - b0], mediana3(acum)) > 0.2;
        if (fin || cambio) {
          if (y - ini >= CH * 0.05) segmentos.push({ y0: ini, y1: y, rgb: mediana3(acum) });
          ini = y; acum = [];
        }
        if (!fin) acum.push(colorFila[y - b0]);
      }
    }
    // Trama de la pantalla (moiré) que parece una barra: color claro con un tinte que no es de la leyenda
    for (let i = segmentos.length - 1; i >= 0; i--) {
      const c = segmentos[i].rgb, croma = Math.max(...c) - Math.min(...c);
      if (lumi(...c) > 0.78 && croma > 0.08 && croma < 0.2 && dist(c, estadoMasParecido(c).rgb) > 0.15) segmentos.splice(i, 1);
    }
    // Texto dentro de cada segmento
    for (const s of segmentos) {
      const fondo = lumi(...s.rgb);
      const lums = [];
      for (let y = s.y0; y < s.y1; y++) {
        const fila = []; for (let x = 0; x < w; x++) fila.push(lumi(...P[y * w + x]));
        if (fila.filter((l) => l < fondo - 0.08).length < 0.5 * w) lums.push(...fila); // sin las líneas de borde
      }
      if (!lums.length) { s.estado = estadoMasParecido(s.rgb).id; s.vacio = true; continue; }
      const oscuro = percentil(lums, 0.01);
      const contraste = fondo - oscuro;
      const umbral = fondo - Math.max(0.04, contraste * 0.5);
      const esTexto = (l) => l < umbral;
      const filasTexto = [];
      for (let y = s.y0; y < s.y1; y++) {
        let n = 0; for (let x = 0; x < w; x++) if (esTexto(lumi(...P[y * w + x]))) n++;
        filasTexto.push(n > 0.7 * w ? 0 : n); // líneas de borde de la barra: no son texto
      }
      const conTexto = filasTexto.map((n) => n >= 2);
      const total = filasTexto.reduce((a, b) => a + b, 0);
      s.estado = estadoMasParecido(s.rgb).id;
      s.vacio = contraste < 0.25 * fondo || total < 0.004 * w * (s.y1 - s.y0) || !conTexto.some(Boolean);
      if (s.vacio) continue;
      const tTop = s.y0 + conTexto.indexOf(true), tBot = s.y0 + conTexto.lastIndexOf(true) + 1;
      s.salientePrevio = tTop - s.y0 > CH * 0.085; // barra vacía encima (saliente) del mismo color
      // Columnas con texto: se corta en el primer hueco grande (a la derecha suele haber ruido de la trama)
      const cols = new Array(w).fill(0);
      for (let y = tTop; y < tBot; y++) if (filasTexto[y - s.y0]) for (let x = 0; x < w; x++) if (esTexto(lumi(...P[y * w + x]))) cols[x]++;
      let l = cols.findIndex((n) => n > 0), r = l, hueco = 0;
      for (let x = l + 1; x < w; x++) { if (cols[x] > 0) { r = x; hueco = 0; } else if (++hueco > w * 0.1) break; }
      const borde = new Set(); filasTexto.forEach((n, i) => { if (!n) borde.add(s.y0 + i); });
      const caja = [Math.max(0, l - 4), Math.max(s.y0, tTop - 3), Math.min(w, r + 5), Math.min(s.y1, tBot + 3)];
      s.ocr = recorte(P, w, ...caja, fondo, oscuro, borde);
      s.ocr2 = recorte(P, w, ...caja, fondo, oscuro, borde, true); // más contraste, por si la primera lectura sale mal
    }
    // Número del día (arriba a la derecha) para comprobar el mes
    // (va pegado al borde derecho: se toma sin el margen lateral)
    const nx0 = X0 + Math.round(CW * 0.5), nx1 = X0 + CW - Math.round(CW * 0.012), ny0 = Y0 + Math.round(CH * 0.012), ny1 = Y0 + Math.round(CH * 0.17);
    const nw = nx1 - nx0, PN = [];
    for (let y = ny0; y < ny1; y++) for (let x = nx0; x < nx1; x++) PN.push(norm(px(x, y)));
    const nhN = ny1 - ny0;
    for (let x = 0; x < nw; x++) { // líneas verticales de la rejilla: fuera
      let n = 0; for (let y = 0; y < nhN; y++) if (lumi(...PN[y * nw + x]) < 0.85) n++;
      if (n > 0.92 * nhN) for (let y = 0; y < nhN; y++) PN[y * nw + x] = [1, 1, 1];
    }
    for (let y = 0; y < nhN; y++) {
      let n = 0; for (let x = 0; x < nw; x++) if (lumi(...PN[y * nw + x]) < 0.85) n++;
      if (n > 0.6 * nw) for (let x = 0; x < nw; x++) PN[y * nw + x] = [1, 1, 1];
    }
    const oscN = percentil(PN.map((p) => lumi(...p)), 0.004);
    const numero = oscN < 0.7 ? recorte(PN, nw, 0, 0, nw, ny1 - ny0, 1, oscN) : null;
    return { fila, col, segmentos, numero, caja: [X0, Y0, CW, CH] };
  }
}

// Imagen en grises (texto negro sobre blanco) ampliada para el OCR.
function recorte(P, w, x0, y0, x1, y1, fondo, oscuro, borde = null, duro = false) {
  const esc = 2, m = 12;
  const cw = Math.round((x1 - x0) * esc) + 2 * m, ch = Math.round((y1 - y0) * esc) + 2 * m;
  const out = new Uint8ClampedArray(cw * ch * 4).fill(255);
  const rango = Math.max(0.08, fondo - oscuro);
  const L = (x, y) => (borde?.has(y) ? 1 : lumi(...P[y * w + x]));
  for (let y = 0; y < (y1 - y0) * esc; y++) for (let x = 0; x < (x1 - x0) * esc; x++) {
    // muestreo bilineal (letras más suaves para el OCR)
    const fx = Math.min(x1 - x0 - 1.001, Math.max(0, (x + 0.5) / esc - 0.5)), fy = Math.min(y1 - y0 - 1.001, Math.max(0, (y + 0.5) / esc - 0.5));
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy;
    const X = x0 + ix, Y = y0 + iy;
    const X2 = Math.min(x1 - 1, X + 1), Y2 = Math.min(y1 - 1, Y + 1);
    const lum = (L(X, Y) * (1 - ax) + L(X2, Y) * ax) * (1 - ay) + (L(X, Y2) * (1 - ax) + L(X2, Y2) * ax) * ay;
    let v = (lum - oscuro) / rango; v = duro ? (v < 0.5 ? 0 : 1) : Math.max(0, Math.min(1, (v - 0.2) / 0.5));
    const o = ((y + m) * cw + x + m) * 4;
    out[o] = out[o + 1] = out[o + 2] = v * 255;
  }
  return { data: out, width: cw, height: ch };
}

// ---------- Interpretar el texto leído ----------
const SIN_HORA = Object.keys(CODIGOS).filter((k) => !['M', 'T', 'N'].includes(k));
const aDigito = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', J: '1', Z: '2', S: '5', B: '8', G: '6', A: '4', T: '7' };

function levenshtein(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const hora = (s) => { const h = +s.slice(0, 2), m = +s.slice(2, 4); return h <= 24 && m < 60 ? `${s.slice(0, 2)}:${s.slice(2, 4)}`.replace(/^24/, '00') : null; };
const codigoPorHora = (ini) => { const h = +ini.slice(0, 2); return h >= 4 && h < 12 ? 'M' : h >= 12 && h < 20 ? 'T' : 'N'; };

const aDig = (s) => s.split('').map((ch) => aDigito[ch] || ch).join('').replace(/\D/g, '');
const minuto = (mm) => ([0, 15, 30, 45].includes(+mm) ? mm : '00'); // los turnos van por cuartos de hora
function leerHorario(resto) {
  let izq, der;
  const k = resto.indexOf('-');
  if (k >= 0) { izq = aDig(resto.slice(0, k)); der = aDig(resto.slice(k + 1)); }
  else { const d = aDig(resto); if (d.length < 6) return null; izq = d.slice(0, 4); der = d.slice(4); }
  if (izq.length < 3 || der.length < 2) return null;
  izq = izq.length >= 4 ? izq.slice(-4) : '0' + izq;
  der = der.length >= 4 ? der.slice(0, 4) : der.slice(0, 2) + '00';
  const inicio = hora(izq.slice(0, 2) + minuto(izq.slice(2))), fin = hora(der.slice(0, 2) + minuto(der.slice(2)));
  return inicio && fin ? [inicio, fin] : null;
}

// Texto de una barra -> una o varias entradas {codigo, inicio, fin}
export function interpretarTexto(texto) {
  return gruposDeTexto(texto).flatMap(interpretarGrupo);
}

export function gruposDeTexto(texto) {
  const lineas = texto.toUpperCase().split(/\n+/).map((l) => l.replace(/[^A-Z0-9:\-]/g, '')).filter(Boolean);
  // Agrupar: una entrada empieza en una línea que empieza por letra (código); la siguiente línea "00" es continuación.
  const grupos = [];
  const nDig = (g) => aDig(g.replace(/^[A-Z]+/, '')).length;
  for (const l of lineas) {
    const prev = grupos.at(-1);
    const prevIncompleto = prev && nDig(prev) > 0 && nDig(prev) < 8; // "M 07:00 - 15:" espera el "00" de la línea siguiente
    if (!prev || (!prevIncompleto && /^[A-Z]/.test(l))) grupos.push(l); else grupos[grupos.length - 1] += l;
  }
  return grupos;
}

function interpretarGrupo(g) {
  const res = [];
  {
    const m = g.match(/^([A-Z]{0,4}?)([0-9OQDILJZSBGAU:\-]*)$/) || g.match(/^([A-Z]{0,4})(.*)$/);
    let codigo = m[1] || '', resto = m[2] || '';
    const hor = leerHorario(resto);
    if (hor) {
      const [inicio, fin] = hor;
      if (inicio === '00:00' && fin === '00:00') { res.push({ codigo: '', inicio, fin }); return res; }
      // El turno lo define la hora de inicio: si la letra leída no encaja, manda la hora.
      res.push({ codigo: codigoPorHora(inicio), inicio, fin });
      return res;
    }
    // Sin horario: código de descanso/situación más parecido
    const t = (codigo + resto.replace(/[^A-Z]/g, '')).slice(0, 5);
    if (t.length < 2 && t !== 'L') return res;
    let best = t, bd = Infinity;
    for (const k of SIN_HORA) { const dd = levenshtein(t, k); if (dd < bd) { bd = dd; best = k; } }
    res.push({ codigo: bd <= Math.max(1, Math.floor(t.length / 2)) ? best : t, inicio: null, fin: null });
  }
  return res;
}

// ---------- Corrección por consenso ----------
// En una misma foto los horarios se repiten mucho: lo leído limpio varias veces sirve de plantilla
// para corregir lecturas con ruido (moiré de la pantalla, letra pequeña).
const PLANTILLAS_BASE = ['M06:00-14:00', 'M07:00-15:00', 'M08:00-15:00', 'T14:00-22:00', 'T15:00-22:00', 'N22:00-06:00', 'N22:00-07:00', '00:00-00:00', ...SIN_HORA];
const PARECIDOS = ['O0', 'Q0', 'D0', 'U0', 'C0', 'G6', 'E6', 'B8', 'S5', 'I1', 'L1', 'J1', 'Z2', 'A4', 'T7', '9' + '6', ':-', ':X', ':.'];
const parecidos = new Set(PARECIDOS.flatMap(([a, b]) => [a + b, b + a]));
function distancia(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : parecidos.has(a[i - 1] + b[j - 1]) ? 0.3 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
  }
  return d[a.length][b.length];
}
const LIMPIO = /^([MTN]\d\d:\d\d-\d\d:\d\d|00:00-00:00|DS|DAS|DND|DF|DSJ|L)$/;

// textos: texto leído de cada barra -> por barra, lista de entradas {codigo, inicio, fin, dudosa, leido}
// textos: por barra, una o varias lecturas del OCR -> por barra, lista de entradas {codigo, inicio, fin, dudosa, leido}
export function interpretarTodos(textos) {
  const lecturas = textos.map((t) => (Array.isArray(t) ? t : [t]).map((x) => gruposDeTexto(x || '')));
  const limpio = (g) => LIMPIO.test(g) && (!/^[MTN]/.test(g) || interpretarGrupo(g)[0]?.codigo === g[0]);
  // 1ª pasada: lecturas limpias
  const cuenta = {};
  for (const gs of lecturas.flat()) for (const g of gs) if (limpio(g)) cuenta[g] = (cuenta[g] || 0) + 1;
  // Una lectura limpia solo sirve de plantilla si se repite (una sola puede ser un error del OCR: 14 leído como 12)
  let plantillas = [...new Set([...Object.keys(cuenta).filter((g) => cuenta[g] >= 2), ...PLANTILLAS_BASE])];
  const masCercana = (g, peso) => {
    let mejor = null, md = Infinity;
    for (const p of plantillas) { const d = distancia(g, p) - Math.min(0.6, peso(p) * 0.1); if (d < md) { md = d; mejor = p; } }
    return [mejor, md];
  };
  // 2ª pasada: cuántas barras se parecen a cada plantilla (una vez por barra)
  const votos = {};
  for (const gs of lecturas) {
    const vistos = new Set();
    for (const g of gs.flat()) { const [p, d] = masCercana(g, (x) => cuenta[x] || 0); if (p && d <= 0.3 * p.length + 0.5) vistos.add(p); }
    vistos.forEach((p) => { votos[p] = (votos[p] || 0) + 1; });
  }
  const peso = (p) => (votos[p] || 0) + (PLANTILLAS_BASE.includes(p) ? 0.5 : 0);
  // Coste de una lectura: suma de la distancia de cada grupo a su plantilla más cercana
  const coste = (gs) => gs.length ? gs.reduce((a, g) => a + (limpio(g) ? 0 : Math.min(5, masCercana(g, peso)[1])), 0) / gs.length + (gs.length > 2 ? 2 : 0) : 9;
  return lecturas.map((alts) => {
    const gs = alts.reduce((m, x) => (coste(x) < coste(m) ? x : m), alts[0]);
    return gs.flatMap((g) => {
      const [mejor, md] = masCercana(g, peso);
      const directo = interpretarGrupo(g);
      if (limpio(g)) {
        // Leído limpio: vale, salvo que se parezca mucho a algo bastante más repetido (p. ej. T12 frente a T14)
        const rival = /^[MTN]\d/.test(g) && plantillas.find((p) => p !== g && p[0] === g[0] && (votos[p] || 0) >= 3 * (votos[g] || 1) && distancia(g, p) <= 1);
        if (!rival) return directo;
        return interpretarGrupo(rival).map((e) => ({ ...e, dudosa: true, leido: g }));
      }
      if (mejor && md <= 0.3 * mejor.length + 0.5) return interpretarGrupo(mejor).map((e) => ({ ...e, dudosa: md > 1.5, leido: g }));
      // Muy mal leído pero empieza por M/T/N: el horario más repetido de ese turno, para revisar
      const c = g.replace(/^[IL1|]+(?=[MTN])/, '')[0];
      if (['M', 'T', 'N'].includes(c) && /\d/.test(g)) {
        const dg = aDig(g.slice(1));
        let p = null, pd = Infinity;
        for (const x of plantillas) {
          if (!/^[MTN]\d/.test(x)) continue;
          const dd = distancia(dg, x.replace(/\D/g, '')) + (x[0] === c ? 0 : 1.5) - Math.min(0.6, peso(x) * 0.1);
          if (dd < pd) { pd = dd; p = x; }
        }
        if (p) return interpretarGrupo(p).map((e) => ({ ...e, dudosa: true, leido: g }));
      }
      return directo.map((e) => ({ ...e, dudosa: true, leido: g }));
    });
  });
}

// Columna (0=lunes) en la que está el día 1 según los números leídos en la primera fila.
export function columnaDelDia1(numerosFila0) {
  const votos = new Array(7).fill(0);
  numerosFila0.forEach((n, c) => {
    if (!Number.isFinite(n)) return;
    if (n >= 1 && n <= 7) { const k = c - (n - 1); if (k >= 0) votos[k] += 2; }
    else if (n >= 24 && n <= 31) for (let k = c + 1; k < 7; k++) votos[k] += 0.5;
  });
  const max = Math.max(...votos);
  return max >= 2 ? votos.indexOf(max) : null;
}
