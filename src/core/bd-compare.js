// Файлы сканера (глубинные дозы и профили, с 0.85.0): сравнение двух одномерных кривых — опорной (базовой или
// измеренной) и оцениваемой (новое измерение или расчёт): разность доз DD, расстояние до согласия DTA и гамма-индекс.
//
// Источники:
//  • Low D.A., Harms W.B., Mutic S., Purdy J.A. A technique for the quantitative evaluation of dose distributions.
//    Med. Phys. 25, 656–661 (1998): Γ(r_r, r_e) = √(|r_e − r_r|²/Δd² + (D_e(r_e) − D_r(r_r))²/ΔD²),
//    γ(r_r) = min по r_e; точка проходит при γ ≤ 1.
//  • Low D.A., Dempsey J.F. Evaluation of the gamma dose distribution comparison method. Med. Phys. 30,
//    2455–2464 (2003): дискретизация оцениваемого распределения завышает γ; здесь оцениваемая кривая считается
//    кусочно-линейной и минимум ищется ТОЧНО — как кратчайшее расстояние от точки до отрезков ломаной в
//    пространстве (x/Δd, D/ΔD); погрешности от шага сетки нет.
//  • Harms W.B. et al. Med. Phys. 25, 1830–1836 (1998) и Van Dyk J. et al., IJROBP 26, 261 (1993):
//    DTA — расстояние от опорной точки до ближайшей точки оцениваемой кривой с той же дозой.
//  • AAPM TG-218 (Miften M. et al., Med. Phys. 45, e53–e83, 2018): глобальная нормировка — ΔD = δ·D_норм
//    (обычно максимум), локальная — ΔD = δ·D_r(r); порог низких доз исключает точки ниже доли D_норм.
//
// Решения, принятые намеренно:
//  • точка без пересечения изодозы в пределах радиуса поиска DTA по умолчанию считается НЕ прошедшей
//    (причина «нет пересечения»), а не исключается — иначе исключение завышает долю прохождения;
//    поведение «исключать» можно включить явно (noCrossing: 'exclude'), оно отображается в статистике;
//  • нулевое число оценённых точек даёт статус «нет данных», а не 100 %;
//  • всегда считаются обе доли: от оценённых точек и от всех точек выбранного диапазона (rateInRange);
//    точки вне диапазона, заданного пользователем, в знаменатель второй доли не входят.
// Знак DD: оцениваемая − опорная (новое − база; расчёт − измерение).

import { L } from './i18n.js';
import { interp } from './bd-analysis.js';

export const CMP_DEFAULTS = {
  ddPct: 3, // δ, %
  dtaMm: 3, // Δd, мм
  normalization: 'global', // 'global' | 'local'
  normValue: null, // D_норм для глобальной нормировки; null — максимум опорной кривой в диапазоне
  thresholdPct: 0, // порог низких доз, % от D_норм (0 — не применять)
  xMin: -Infinity, // диапазон оценки по x, мм (глубина для PDD)
  xMax: Infinity,
  dtaSearchMm: 10, // радиус поиска пересечения для DTA
  noCrossing: 'fail', // 'fail' | 'exclude'
  requireCoverage: true, // опорная точка должна лежать в пределах оцениваемой кривой
};

export const REASONS = {
  range: () => L('вне диапазона оценки', 'outside the evaluation range'),
  threshold: () => L('ниже порога низких доз', 'below the low-dose threshold'),
  coverage: () => L('вне оцениваемой кривой', 'outside the evaluated curve'),
  nonfinite: () => L('нет значения', 'no value'),
  nonpositive: () => L('доза ≤ 0 при локальной нормировке', 'dose ≤ 0 with local normalization'),
  noCrossing: () => L('нет пересечения изодозы в радиусе поиска', 'no isodose crossing within the search radius'),
};

const clean = (pts) => (pts || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);

/** Нормировка кривой: на максимум или на значение в точке at (мм); target — значение после нормировки. */
export function normalizeCurve(points, { mode = 'max', at = 0, target = 100 } = {}) {
  const p = clean(points);
  const ref = mode === 'at' ? interp(p, at) : Math.max(...p.map((q) => q.y));
  if (!(ref > 0)) return { error: L('опорное значение для нормировки не положительно', 'the normalization value is not positive') };
  return { points: p.map((q) => ({ x: q.x, y: (q.y * target) / ref })), factor: target / ref };
}

/** Квадрат расстояния от (u, v) до отрезка (u1, v1)–(u2, v2). */
function segDist2(u, v, u1, v1, u2, v2) {
  const du = u2 - u1;
  const dv = v2 - v1;
  const len2 = du * du + dv * dv;
  let t = len2 > 0 ? ((u - u1) * du + (v - v1) * dv) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const a = u1 + t * du - u;
  const b = v1 + t * dv - v;
  return a * a + b * b;
}

/** γ для одной опорной точки по ломаной evl (точный минимум). */
export function gammaPoint(xr, dr, evl, dtaMm, dD) {
  if (evl.length === 1) return Math.sqrt(((evl[0].x - xr) / dtaMm) ** 2 + ((evl[0].y - dr) / dD) ** 2);
  let best = Infinity;
  const u = xr / dtaMm;
  const v = dr / dD;
  for (let i = 0; i < evl.length - 1; i++) {
    const a = evl[i];
    const b = evl[i + 1];
    // отсечение: отрезок дальше по x, чем уже найденный минимум
    const gapX = a.x > xr ? a.x - xr : b.x < xr ? xr - b.x : 0;
    if ((gapX / dtaMm) ** 2 >= best) continue;
    const d2 = segDist2(u, v, a.x / dtaMm, a.y / dD, b.x / dtaMm, b.y / dD);
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** DTA: ближайшее пересечение уровня dr оцениваемой ломаной; Infinity — нет в радиусе search. */
export function dtaPoint(xr, dr, evl, search) {
  let best = Infinity;
  for (let i = 0; i < evl.length - 1; i++) {
    const a = evl[i];
    const b = evl[i + 1];
    if (a.x > xr + search || b.x < xr - search) continue;
    const fa = a.y - dr;
    const fb = b.y - dr;
    let xc;
    if (fa === 0) xc = a.x;
    else if (fb === 0) xc = b.x;
    else if (fa * fb < 0) xc = a.x + (fa / (fa - fb)) * (b.x - a.x);
    else continue;
    const d = Math.abs(xc - xr);
    if (d <= search && d < best) best = d;
  }
  return best;
}

function summary(rows, key, passKey) {
  const total = rows.length;
  const byReason = {};
  let evaluated = 0;
  let passed = 0;
  let sum = 0;
  let maxAbs = 0;
  for (const r of rows) {
    const ex = r[`${key}Excluded`];
    if (ex) {
      byReason[ex] = (byReason[ex] ?? 0) + 1;
      continue;
    }
    evaluated++;
    if (r[passKey]) passed++;
    const v = r[key];
    if (Number.isFinite(v)) {
      sum += Math.abs(v);
      maxAbs = Math.max(maxAbs, Math.abs(v));
    }
  }
  const failReasons = {};
  for (const r of rows) if (!r[`${key}Excluded`] && !r[passKey] && r[`${key}Fail`]) failReasons[r[`${key}Fail`]] = (failReasons[r[`${key}Fail`]] ?? 0) + 1;
  const inRange = total - (byReason.range ?? 0);
  return {
    total,
    inRange,
    evaluated,
    excluded: total - evaluated,
    byReason,
    passed,
    failed: evaluated - passed,
    failReasons,
    rateEvaluated: evaluated ? (100 * passed) / evaluated : null,
    // доля от всех точек выбранного диапазона: исключения (порог, покрытие, «нет пересечения») её снижают
    rateInRange: inRange ? (100 * passed) / inRange : null,
    meanAbs: evaluated ? sum / evaluated : null,
    maxAbs: evaluated ? maxAbs : null,
    status: evaluated === 0 ? 'no-data' : passed === evaluated ? 'pass' : 'fail',
  };
}

/**
 * Сравнение кривых. ref — опорная (измерение), evl — оцениваемая (расчёт), обе {x мм, y} в одних единицах.
 * Возвращает построчные значения и сводки по DD, DTA и γ.
 */
export function compareCurves(refIn, evlIn, opts = {}) {
  const o = { ...CMP_DEFAULTS, ...opts };
  const messages = [];
  const ref = (refIn || []).slice().sort((a, b) => a.x - b.x);
  const evl = clean(evlIn);
  if (!(o.ddPct > 0) || !(o.dtaMm > 0)) return { error: L('критерии δ и Δd должны быть положительны', 'criteria δ and Δd must be positive') };
  if (evl.length < 2) return { error: L('в рассчитанной кривой меньше двух точек', 'the calculated curve has fewer than two points') };
  const inRange = ref.filter((p) => p.x >= o.xMin && p.x <= o.xMax && Number.isFinite(p.y));
  const normValue = o.normValue ?? (inRange.length ? Math.max(...inRange.map((p) => p.y)) : NaN);
  if (o.normalization === 'global' && !(normValue > 0)) return { error: L('D_норм для глобальной нормировки не положительна', 'D_norm for global normalization is not positive') };
  const eMin = evl[0].x;
  const eMax = evl[evl.length - 1].x;
  const rows = ref.map((p) => {
    const r = { x: p.x, ref: p.y, evl: NaN, dd: NaN, dta: NaN, gamma: NaN };
    let ex = null;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) ex = 'nonfinite';
    else if (p.x < o.xMin || p.x > o.xMax) ex = 'range';
    else if (o.thresholdPct > 0 && p.y < (o.thresholdPct / 100) * normValue) ex = 'threshold';
    else if (o.normalization === 'local' && !(p.y > 0)) ex = 'nonpositive';
    if (!ex) r.evl = interp(evl, p.x);
    const covered = !ex && Number.isFinite(r.evl);
    if (!ex && !covered && o.requireCoverage) ex = 'coverage';
    r.ddExcluded = ex ?? (covered ? null : 'coverage');
    r.gammaExcluded = ex;
    r.dtaExcluded = ex;
    if (ex) return r;
    const dD = (o.ddPct / 100) * (o.normalization === 'local' ? p.y : normValue);
    if (covered) {
      r.dd = (100 * (r.evl - p.y)) / (o.normalization === 'local' ? p.y : normValue);
      r.ddPass = Math.abs(r.dd) <= o.ddPct + 1e-12;
    }
    r.gamma = gammaPoint(p.x, p.y, evl, o.dtaMm, dD);
    r.gammaPass = r.gamma <= 1 + 1e-12;
    r.dta = dtaPoint(p.x, p.y, evl, o.dtaSearchMm);
    if (!Number.isFinite(r.dta)) {
      if (o.noCrossing === 'exclude') r.dtaExcluded = 'noCrossing';
      else {
        r.dtaPass = false;
        r.dtaFail = 'noCrossing';
      }
    } else r.dtaPass = r.dta <= o.dtaMm + 1e-12;
    return r;
  });
  if (ref.some((p) => p.x >= o.xMin && p.x <= o.xMax && (p.x < eMin || p.x > eMax))) {
    messages.push({ level: 'info', text: L('часть опорных точек лежит вне рассчитанной кривой', 'some reference points lie outside the calculated curve') });
  }
  const res = {
    options: o,
    normValue,
    rows,
    dd: summary(rows, 'dd', 'ddPass'),
    dta: summary(rows.map((r) => ({ ...r, dta: Number.isFinite(r.dta) ? r.dta : NaN })), 'dta', 'dtaPass'),
    gamma: summary(rows, 'gamma', 'gammaPass'),
    messages,
  };
  for (const [k, s] of [['dd', 'DD'], ['dta', 'DTA'], ['gamma', 'γ']]) {
    if (res[k].status === 'no-data') messages.push({ level: 'warn', text: L(`${s}: нет оценённых точек — результат не считается пройденным`, `${s}: no evaluated points — the result does not count as passed`) });
  }
  return res;
}

const f = (v, d = 4) => (Number.isFinite(v) ? v.toFixed(d) : '');

/** CSV построчных результатов (разделитель «;», десятичная точка или запятая). */
export function compareCsv(res, { dec = '.' } = {}) {
  const c = (s) => (dec === ',' ? s.replace('.', ',') : s);
  const head = ['x_mm', 'ref', 'calc', 'DD_pct', 'DD_excluded', 'DTA_mm', 'DTA_excluded', 'gamma', 'gamma_excluded'];
  const lines = [head.join(';')];
  for (const r of res.rows) {
    lines.push([c(f(r.x, 2)), c(f(r.ref)), c(f(r.evl)), c(f(r.dd)), r.ddExcluded ?? '', c(Number.isFinite(r.dta) ? f(r.dta, 3) : r.dtaFail ? 'inf' : ''), r.dtaExcluded ?? '', c(f(r.gamma)), r.gammaExcluded ?? ''].join(';'));
  }
  return lines.join('\n') + '\n';
}

/** JSON-отчёт: параметры, сводки и строки (без функций). */
export function compareJson(res, extra = {}) {
  const { rows, ...rest } = res;
  return JSON.stringify({ ...extra, ...rest, rows }, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v), 2);
}
