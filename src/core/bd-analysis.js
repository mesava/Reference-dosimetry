// Файлы сканера (с 0.85.0): характеристики глубинных доз и профилей.
//
// Источники:
//  • IEC 60976:2007 «Medical electrical equipment — Medical electron accelerators — Functional performance
//    characteristics», разд. 9 (фотоны) и 10 (электроны): размер поля — расстояние между точками 50 % профиля,
//    нормированного на ось; полутень — расстояние между 80 % и 20 %; «выровненная область» — внутри поля на d_m от
//    края: d_m = 1 см (5 ≤ F ≤ 10 см), 0,1·F (10 < F ≤ 30 см), 3 см (F > 30 см); неравномерность — D_max/D_min в
//    выровненной области (%); симметрия — наибольшее отношение D(x)/D(−x) в ней (%).
//  • Пучки без выравнивающего фильтра (FFF): Fogliata A. et al., Med. Phys. 39, 6455 (2012); Pönisch F. et al.,
//    Med. Phys. 33, 1738 (2006); IAEA TRS-483 (2017), разд. 2.2.3: размер поля — между точками перегиба
//    (наибольшего градиента); профиль перенормируется так, чтобы в точке перегиба было 50 %, полутень 80–20 % —
//    по перенормированному профилю (перенормировка по точке перегиба — Pönisch 2006; у Fogliata 2012/2016 —
//    табличный множитель, совмещающий БВФ с профилем пучка с фильтром).
//    Fogliata 2012, разд. II.D: «область поля» — 80 % размера поля при стороне ≥ 10 см, 60 % при < 10 см (табл. III);
//    неплоскостность (ур. 2) — D(0)/D на краю области поля (среднее слева и справа); наклон (ур. 3) — между точками
//    1/3 и 2/3 полуширины, по перенормированному профилю, %/мм, только при стороне ≥ 10 см (разд. II.D.3; Fogliata
//    2016, разд. 3.A); положение пика (ур. 4, 5) — точка пересечения прямых наклона слева и справа, мм; симметрия
//    (разд. II.D.5, ур. 6a) — как у пучков с фильтром, наибольшее D(x)/D(−x), но в области поля.
//  • Электроны: TRS-398 Rev.1, разд. 7.2 и 7.7 — R50 — глубина 50 % дозы на спаде (по кривой ДОЗЫ). По кривой
//    ИОНИЗАЦИИ получается R50,ion (I50), а R50 = 1,029·I50 − 0,06 (I50 ≤ 10 г/см²) или 1,059·I50 − 0,37
//    (TRS-398, ур. 37); I50 никогда не выдаётся за R50. z_ref = 0,6·R50 − 0,1 (TRS-398, ур. 39).
//    Практический пробег Rp — как в инструменте «Кривая дозы электронов» (edepth.js): касательная по участку спада
//    30–70 % до пересечения с линией тормозного фона.
//  • Фотоны: PDD(10), PDD(20), PDD20/PDD10 — при SSD и поле измерения (TRS-398 Rev.1, разд. 6.2: качество пучка
//    задаётся TPR20,10 или %dd(10)x при SSD 100 см и поле 10×10; при других условиях — только справочно).
// Глубины и положения на входе — мм; результаты для PDD — в см, для профиля — в мм (как принято в протоколах).

import { L } from './i18n.js';
import { r50FromI50, zrefFromR50 } from './electrons.js';

/** Линейная интерполяция по упорядоченным точкам {x, y}; NaN вне диапазона. */
export function interp(points, x) {
  const n = points.length;
  if (!n || !(x >= points[0].x - 1e-9 && x <= points[n - 1].x + 1e-9)) return NaN;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x <= x) lo = mid;
    else hi = mid;
  }
  const p = points[lo];
  const q = points[hi];
  if (q.x === p.x) return p.y;
  return p.y + ((x - p.x) / (q.x - p.x)) * (q.y - p.y);
}

/** Первое пересечение уровня level при движении по индексам от i0 с шагом step (±1); линейная интерполяция. */
function crossFrom(points, level, i0, step) {
  for (let i = i0 + step; i >= 0 && i < points.length; i += step) {
    const a = points[i - step];
    const b = points[i];
    if ((a.y - level) * (b.y - level) <= 0 && a.y !== b.y) return a.x + ((level - a.y) / (b.y - a.y)) * (b.x - a.x);
    if (a.y === level) return a.x;
  }
  return NaN;
}

function lsq(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  return sxx > 0 ? { a: my - (sxy / sxx) * mx, b: sxy / sxx } : null;
}

/** Вершина параболы МНК по точкам: { x, y } или null. */
function parabolaVertex(xs, ys) {
  const n = xs.length;
  if (n < 3) return null;
  const x0 = xs.reduce((s, v) => s + v, 0) / n; // центрирование для устойчивости
  const u = xs.map((x) => x - x0);
  const S = (p) => u.reduce((s, x) => s + x ** p, 0);
  const T = (p) => u.reduce((s, x, i) => s + x ** p * ys[i], 0);
  const A = [[n, S(1), S(2)], [S(1), S(2), S(3)], [S(2), S(3), S(4)]];
  const B = [T(0), T(1), T(2)];
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d0 = det(A);
  if (Math.abs(d0) < 1e-12) return null;
  const col = (c) => A.map((row, i) => row.map((v, j) => (j === c ? B[i] : v)));
  const c0 = det(col(0)) / d0;
  const c1 = det(col(1)) / d0;
  const c2 = det(col(2)) / d0;
  if (!(c2 < 0)) return null;
  const uv = -c1 / (2 * c2);
  const v = uv + x0;
  return v >= xs[0] && v <= xs[n - 1] ? { x: v, y: c0 + c1 * uv + c2 * uv * uv } : null;
}

/**
 * Параметры глубинной дозы. points — {x: глубина, мм; y}. opts: { modality: 'photon'|'electron',
 * quantity: 'dose'|'ionization', maxMode: 'raw'|'fit' }. Возвращает значения в см и %, а также messages.
 */
export function pddParams(points, { modality = 'photon', quantity = 'dose', maxMode = 'raw' } = {}) {
  const messages = [];
  const add = (level, text) => messages.push({ level, text });
  if (!points || points.length < 5) return { error: L('в кривой меньше пяти точек', 'the curve has fewer than five points'), messages };
  let iMax = 0;
  for (let i = 1; i < points.length; i++) if (points[i].y > points[iMax].y) iMax = i;
  if (!(points[iMax].y > 0)) return { error: L('максимум кривой не положителен', 'the curve maximum is not positive'), messages };
  // z_max и (при maxMode = 'fit') значение максимума — по параболе МНК через точки в ±3 мм от наибольшей
  // (не меньше двух соседей с каждой стороны). Нормировка на вершину параболы уменьшает влияние шума одной
  // точки (статистический шум Монте-Карло в RT Dose), но на гладкой несимметричной кривой завышает максимум
  // на десятые доли процента, поэтому по умолчанию нормировка — на наибольшую точку ('raw').
  const lo = Math.max(0, iMax - 2);
  const hi = Math.min(points.length - 1, iMax + 2);
  const near = points.filter((p, i) => (i >= lo && i <= hi) || Math.abs(p.x - points[iMax].x) <= 3);
  const vertex = parabolaVertex(near.map((p) => p.x), near.map((p) => p.y));
  const max = maxMode === 'fit' && vertex && vertex.y >= points[iMax].y * 0.98 ? vertex.y : points[iMax].y;
  const norm = points.map((p) => ({ x: p.x, y: (100 * p.y) / max }));
  const out = {
    modality,
    quantity,
    maxValue: max,
    maxRaw: points[iMax].y,
    zmaxCm: norm[iMax].x / 10,
    zmaxFitCm: vertex ? vertex.x / 10 : NaN,
    surfacePct: interp(norm, 0),
    normalized: norm,
    messages,
  };
  if (norm[0].x > 0.5) add('info', L('кривая начинается глубже поверхности: доза на поверхности не определена', 'the curve starts below the surface: surface dose is not determined'));
  if (modality === 'photon') {
    out.pdd10 = interp(norm, 100);
    out.pdd20 = interp(norm, 200);
    out.ratio2010 = out.pdd20 / out.pdd10;
    if (!Number.isFinite(out.pdd10)) add('warn', L('кривая не доходит до 10 см', 'the curve does not reach 10 cm'));
    if (!Number.isFinite(out.pdd20)) add('warn', L('кривая не доходит до 20 см', 'the curve does not reach 20 cm'));
    return out;
  }
  // электроны
  const cut = (level) => crossFrom(norm, level, iMax, +1) / 10;
  out.r90Cm = cut(90);
  out.r80Cm = cut(80);
  const r50raw = cut(50);
  out.r20Cm = cut(20);
  if (quantity === 'ionization') {
    out.i50Cm = r50raw;
    const conv = Number.isFinite(r50raw) ? r50FromI50(r50raw) : null;
    out.r50Cm = conv ? conv.value : NaN;
    out.r50Equation = conv ? conv.equation : '';
    add('info', L('кривая ионизации: R90, R80 и Rp относятся к ионизации, а не к дозе; R50 пересчитан из I50 (TRS-398, ур. 37)', 'ionization curve: R90, R80 and Rp refer to ionization, not dose; R50 converted from I50 (TRS-398, Eq. 37)'));
  } else {
    out.r50Cm = r50raw;
  }
  if (Number.isFinite(out.r50Cm)) out.zrefCm = zrefFromR50(out.r50Cm);
  // Rp: касательная по участку 30–70 % на спаде, тормозной фон — прямая по точкам глубже точки пересечения
  const fall = norm.filter((p, i) => i > iMax && p.y <= 70 && p.y >= 30);
  const tan = fall.length >= 2 ? lsq(fall.map((p) => p.x), fall.map((p) => p.y)) : null;
  if (tan && tan.b < 0) {
    const z0 = -tan.a / tan.b;
    const tail = norm.filter((p, i) => i > iMax && p.x >= z0 + 2);
    const bg = tail.length >= 2 ? lsq(tail.map((p) => p.x), tail.map((p) => p.y)) ?? { a: tail[0].y, b: 0 } : tail.length === 1 ? { a: tail[0].y, b: 0 } : { a: 0, b: 0 };
    const rp = (bg.a - tan.a) / (tan.b - bg.b);
    out.rpCm = rp / 10;
    out.dxPct = bg.a + bg.b * rp;
    if (!tail.length) add('info', L('кривая кончается раньше тормозного фона: Rp — по пересечению касательной с нулём', 'the curve ends before the bremsstrahlung background: Rp is where the tangent crosses zero'));
  }
  if (!Number.isFinite(out.r50Cm)) add('warn', L('кривая не опускается до 50 %: R50 не определён', 'the curve does not fall to 50 %: R50 is not determined'));
  return out;
}

/** Выровненная область IEC 60976 (полуширина, мм) по размеру поля F (мм); NaN — для F < 5 см не определена. */
export function iecFlatHalfWidth(fwhmMm) {
  const F = fwhmMm / 10;
  if (!(F >= 5)) return NaN;
  const dm = F <= 10 ? 1 : F <= 30 ? 0.1 * F : 3;
  return ((F - 2 * dm) / 2) * 10;
}

function maxGradient(points, from, to) {
  // наибольший |dD/dx| на участке индексов [from, to]: центральные разности, уточнение параболой по 3 точкам
  let best = -1;
  let bi = -1;
  const g = [];
  for (let i = Math.max(1, from); i <= Math.min(points.length - 2, to); i++) {
    const v = Math.abs((points[i + 1].y - points[i - 1].y) / (points[i + 1].x - points[i - 1].x));
    g[i] = v;
    if (v > best) { best = v; bi = i; }
  }
  if (bi < 0) return NaN;
  const a = g[bi - 1];
  const c = g[bi + 1];
  if (a === undefined || c === undefined) return points[bi].x;
  const den = a - 2 * best + c;
  const shift = den < 0 ? (0.5 * (a - c)) / den : 0;
  const h = (points[bi + 1].x - points[bi - 1].x) / 2;
  return points[bi].x + Math.max(-1, Math.min(1, shift)) * h;
}

/**
 * Параметры профиля. points — {x: мм, y}. opts: { fff: boolean }.
 * Нормировка — на значение на оси (x = 0); центр поля — середина между краями.
 */
export function profileParams(points, { fff = false } = {}) {
  const messages = [];
  const add = (level, text) => messages.push({ level, text });
  if (!points || points.length < 7) return { error: L('в профиле меньше семи точек', 'the profile has fewer than seven points'), messages };
  const cax = interp(points, 0);
  if (!(cax > 0)) return { error: L('профиль не покрывает ось или значение на оси не положительно', 'the profile does not cover the axis or the axis value is not positive'), messages };
  const norm = points.map((p) => ({ x: p.x, y: (100 * p.y) / cax }));
  let i0 = 0;
  for (let i = 1; i < norm.length; i++) if (Math.abs(norm[i].x) < Math.abs(norm[i0].x)) i0 = i;
  const out = { fff, caxValue: cax, normalized: norm, messages };
  let left;
  let right;
  let scale = 1; // множитель перенормировки (FFF: точка перегиба → 50 %)
  if (fff) {
    // точки перегиба: наибольший градиент слева и справа от оси (по участку, где профиль выше 10 %)
    let lo = i0;
    while (lo > 0 && norm[lo].y > 10) lo--;
    let hi = i0;
    while (hi < norm.length - 1 && norm[hi].y > 10) hi++;
    left = maxGradient(norm, lo, i0);
    right = maxGradient(norm, i0, hi);
    const dl = interp(norm, left);
    const dr = interp(norm, right);
    const dInfl = (dl + dr) / 2;
    scale = 50 / dInfl;
    out.inflectionPct = dInfl;
    out.renormFactor = scale;
  } else {
    left = crossFrom(norm, 50, i0, -1);
    right = crossFrom(norm, 50, i0, +1);
  }
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    add('warn', L('у профиля не найдены оба края поля', 'both field edges were not found in the profile'));
    return { ...out, error: L('края поля не найдены', 'field edges not found') };
  }
  out.leftMm = left;
  out.rightMm = right;
  out.fieldWidthMm = right - left;
  out.centreMm = (left + right) / 2;
  const scaled = norm.map((p) => ({ x: p.x, y: p.y * scale }));
  const l80 = crossFrom(scaled, 80, i0, -1);
  const l20 = crossFrom(scaled, 20, i0, -1);
  const r80 = crossFrom(scaled, 80, i0, +1);
  const r20 = crossFrom(scaled, 20, i0, +1);
  out.penumbraLeftMm = l80 - l20;
  out.penumbraRightMm = r20 - r80;
  if (fff) {
    const half = out.fieldWidthMm / 2;
    // область поля (Fogliata 2012, табл. III): 80 % размера поля при стороне ≥ 10 см, 60 % — при меньшей
    const big = out.fieldWidthMm >= 95; // сторона поля ≥ 10 см (с запасом на ширину по точкам перегиба)
    const region = (big ? 0.8 : 0.6) * half;
    out.fieldRegionHalfMm = region;
    const xl = out.centreMm - region;
    const xr = out.centreMm + region;
    out.unflatness = 100 / ((interp(norm, xl) + interp(norm, xr)) / 2);
    out.symmetryIec = symmetryIn(norm, region).sym;
    // наклон и положение пика — по перенормированному профилю, только при стороне поля ≥ 10 см
    if (big) {
      const ln = (a, b) => {
        const ya = interp(scaled, a);
        const yb = interp(scaled, b);
        const k = (yb - ya) / (b - a);
        return { k, i: ya - k * a };
      };
      const lft = ln(out.centreMm - (2 / 3) * half, out.centreMm - (1 / 3) * half);
      const rgt = ln(out.centreMm + (1 / 3) * half, out.centreMm + (2 / 3) * half);
      out.slopeLeftPctPerMm = lft.k;
      out.slopeRightPctPerMm = rgt.k;
      out.peakPositionMm = Math.abs(rgt.k - lft.k) > 1e-9 ? (lft.i - rgt.i) / (rgt.k - lft.k) : NaN;
    } else {
      add('info', L('поле БВФ меньше 10 см: наклон и положение пика не считаются (Fogliata 2012, разд. II.D.3)', 'FFF field smaller than 10 cm: slope and peak position are not computed (Fogliata 2012, sect. II.D.3)'));
    }
    return out;
  }
  const hw = iecFlatHalfWidth(out.fieldWidthMm);
  if (!Number.isFinite(hw)) {
    add('info', L('поле меньше 5 см: выровненная область IEC 60976 не определена — неравномерность и симметрия не считаются', 'field smaller than 5 cm: the IEC 60976 flattened area is not defined — flatness and symmetry are not computed'));
    return out;
  }
  out.flatHalfWidthMm = hw;
  const inside = norm.filter((p) => Math.abs(p.x) <= hw + 1e-9);
  const dmax = Math.max(...inside.map((p) => p.y));
  const dmin = Math.min(...inside.map((p) => p.y));
  out.flatnessIec = (100 * dmax) / dmin;
  out.flatnessVar = (100 * (dmax - dmin)) / (dmax + dmin);
  const { sym, pd } = symmetryIn(norm, hw);
  out.symmetryIec = sym;
  out.symmetryPointDiff = pd;
  return out;
}

/** Симметрия: наибольшее D(x)/D(−x), % (и наибольшая разность точек), по точкам |x| ≤ hw относительно оси файла. */
function symmetryIn(norm, hw) {
  let sym = 100;
  let pd = 0;
  for (const p of norm) {
    if (p.x <= 0 || p.x > hw + 1e-9) continue;
    const m = interp(norm, -p.x);
    if (!Number.isFinite(m) || !(m > 0) || !(p.y > 0)) continue;
    sym = Math.max(sym, (100 * Math.max(p.y, m)) / Math.min(p.y, m));
    pd = Math.max(pd, Math.abs(p.y - m));
  }
  return { sym, pd };
}
