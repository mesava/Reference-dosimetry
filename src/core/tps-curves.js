// Раздел «Система планирования», лист «Кривые из RT Dose» (с 0.93.0): кривая расчёта системы планирования (DICOM
// RT Dose + RT Plan) против измеренной кривой (файл сканера или базовая кривая пучка листа «PDD и профили») по областям
// AAPM MPPG 5.b и доза на МЕ из RT Dose для тестов 5.1 и 8.1.
//
// Источники:
//  - AAPM MPPG 5.b (Geurts et al., J. Appl. Clin. Med. Phys. 2022;23:e13641):
//    табл. 6 и разд. 5.2, рек. 2–5 — фотоны: высокая доза 2 % (один параметр изменён) или 5 % (несколько) от
//    локальной дозы; полутень — 2 мм до совпадения; хвост до 5 см за краем поля — 3 % от максимальной дозы в поле;
//    разд. 5.2, абз. после рек. 6 — область нарастания (buildup) требует понимания ограничений алгоритма, допуска
//    для неё MPPG не даёт — здесь она не оценивается;
//    табл. 10 и разд. 8.2, рек. 2–3 — электроны: 3 % в области высокой дозы и малого градиента и 3 мм DTA для PDD
//    по оси (без области нарастания), проценты — от дозы нормировки на оси; при косом падении (8.3) — 5 %.
//  - IAEA TRS-430 (2004), разд. 5.3.3, ур. (6): δ = 100·(D_calc − D_meas)/D_meas; разд. 5.3.4, ур. (7):
//    Δ = |среднее δ| + 1,5·SD (Venselaar et al. 2001) — считается по области, как на листе «Сравнение в точках».
//  - Края поля и полутень: край — 50 % дозы на оси (IEC 60976), у пучков без выравнивающего фильтра — точка перегиба
//    (core/bd-analysis.js, profileParams). Область высокой дозы — внутри уровня 90 % «плеча», полутень — от 90 % до 20 %
//    (уровни 1,8 и 0,4 от дозы на краю; для пучка с фильтром — 90 % и 20 % дозы на оси): это деление TRS-430, табл. 18
//    (Venselaar et al. 2001) на области малого градиента (δ1, δ3) и большого градиента (δ2, ширина полутени δ50–90);
//    20 % — нижний уровень полутени IEC 60976.
//  - DTA — расстояние от точки измерения до ближайшего места расчётной кривой с той же дозой (Harms et al. 1998;
//    core/bd-compare.js, dtaPoint): нет пересечения в пределах 10 мм — точка не прошла.
//
// Ограничения (сообщаются, а не обходятся): только HFS, гантри 0°, стол 0° (core/bd-dicom.js, beamGeometry); только
// аксиальная сетка RT Dose; кривые сравниваются в относительной дозе после нормировки обеих в одной точке.
import { L } from './i18n.js';
import { parseDicom, readRtDose, readRtPlan, beamGeometry, sampleCurve, fieldFromJaws, doseAt } from './bd-dicom.js';
import { interp, profileParams } from './bd-analysis.js';
import { dtaPoint, normalizeCurve } from './bd-compare.js';
import { REGIONS, testOf } from './tps-data.js';
import { confidenceLimit, regionTol, recordTpsCheck } from './tps.js';

const fin = Number.isFinite;
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/** Тесты MPPG 5.b, которые проверяются кривыми. */
export const CURVE_TESTS = ['5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '8.2', '8.3'];
export const isCurveTest = (id) => CURVE_TESTS.includes(id);
/** Радиус поиска DTA, мм. */
export const DTA_SEARCH_MM = 10;
/** Хвост профиля оценивается до 5 см за краем поля (MPPG 5.b, табл. 6). */
export const TAIL_MM = 50;

// ---------------------------------------------------------------- файлы DICOM

/**
 * Разбор файла DICOM: { type: 'dose', dose } | { type: 'plan', plan } | { error }. Содержимое файла дальше не хранится:
 * в RT Dose и RT Plan есть данные пациента (имя, номер истории) — модуль их не читает.
 */
export function readDicomFile(bytes) {
  let parsed;
  try {
    parsed = parseDicom(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  } catch (e) {
    return { error: L(`Файл не читается как DICOM: ${e.message}`, `The file cannot be read as DICOM: ${e.message}`) };
  }
  const ds = parsed.ds ?? parsed;
  const dose = readRtDose(parsed);
  if (!dose.error) return { type: 'dose', dose };
  const plan = readRtPlan(ds);
  if (!plan.error) return { type: 'plan', plan };
  return { error: L('Это не RT Dose и не RT Plan.', 'This is neither RT Dose nor RT Plan.') + ` (${dose.error})` };
}

/** Сведения о сетке RT Dose для показа: шаг, размеры, максимум, единицы. */
export function doseInfo(dose) {
  let max = 0;
  for (const v of dose.raw) if (v > max) max = v;
  const step = (a) => (a.length > 1 ? Math.abs(a[1] - a[0]) : NaN);
  return { cols: dose.cols, rows: dose.rows, frames: dose.frames, dx: step(dose.x), dy: step(dose.y), dz: step(dose.z), max: max * dose.scaling, units: dose.units, summation: dose.summation, beamNumber: dose.beamNumber };
}

/** Пучки плана с видом, полем (см на расстоянии SAD), РИП (см) и ошибкой геометрии, если её не поддерживает модуль. */
export function planBeams(plan) {
  return (plan?.beams ?? []).map((b) => {
    const geom = beamGeometry(b, plan.patientPosition);
    return {
      ...b,
      kind: /ELECTRON/i.test(b.radiation) ? 'electron' : 'photon',
      fieldCm: fieldFromJaws(b),
      ssdCm: fin(b.ssd) ? b.ssd / 10 : NaN,
      geomError: geom.error ?? '',
    };
  });
}

/**
 * Согласованность пары RT Plan + RT Dose: { errors, warnings }. RT Dose другого плана — ошибка; доза суммы
 * нескольких пучков — предупреждение (кривая — от суммы, доза на МЕ не считается).
 */
export function pairCheck(plan, dose, beamNumber) {
  const errors = [];
  const warnings = [];
  if (!plan || !dose) return { errors, warnings };
  if (dose.planUid && plan.uid && dose.planUid !== plan.uid) errors.push(L('RT Dose рассчитан для другого RT Plan (ссылка на план не совпадает).', 'The RT Dose was calculated for another RT Plan (the plan reference differs).'));
  if (fin(dose.beamNumber) && fin(beamNumber) && dose.beamNumber !== beamNumber) warnings.push(L(`RT Dose — доза пучка № ${dose.beamNumber}, выбран пучок № ${beamNumber}.`, `The RT Dose is the dose of beam No. ${dose.beamNumber}; beam No. ${beamNumber} is selected.`));
  if (!fin(dose.beamNumber) && (plan.beams?.length ?? 0) > 1) warnings.push(L('RT Dose — сумма всех пучков плана; геометрия кривой берётся от выбранного пучка.', 'The RT Dose is the sum of all plan beams; the curve geometry is taken from the selected beam.'));
  if (String(dose.units).toUpperCase() !== 'GY') warnings.push(L(`Единицы RT Dose: ${dose.units || 'не указаны'} (ожидаются Гр).`, `RT Dose units: ${dose.units || 'not given'} (Gy expected).`));
  return { errors, warnings };
}

// ---------------------------------------------------------------- расчётная кривая

/**
 * Кривая расчёта СП по оси пучка (axis 'pdd') или профиль на глубине depthMm (axis 'x' — поперёк, 'y' — вдоль),
 * точки {x мм, y Гр} с шагом stepMm в пределах сетки. { points } или { error }.
 */
export function tpsCurve(dose, beam, patientPosition, { axis = 'pdd', depthMm = 100, offAxisMm = 0, stepMm = 1, maxMm = 400 } = {}) {
  const geom = beamGeometry(beam, patientPosition);
  if (geom.error) return { error: geom.error };
  if (!['pdd', 'x', 'y'].includes(axis)) return { error: L('Диагональные профили не поддерживаются.', 'Diagonal profiles are not supported.') };
  const positions = [];
  if (axis === 'pdd') for (let d = 0; d <= maxMm + 1e-9; d += stepMm) positions.push(Math.round(d * 1000) / 1000);
  else for (let p = -maxMm; p <= maxMm + 1e-9; p += stepMm) positions.push(Math.round(p * 1000) / 1000);
  const pts = sampleCurve(dose, geom, { kind: axis, positions, depthMm, offAxisMm }).filter((p) => !p.outside && fin(p.y));
  if (pts.length < 5) return { error: L('Линия кривой почти вся вне сетки RT Dose: проверьте глубину и пучок.', 'The curve line lies almost entirely outside the RT Dose grid: check the depth and the beam.') };
  return { points: pts.map(({ x, y }) => ({ x, y })) };
}

/**
 * Доза на МЕ из RT Dose на оси пучка на глубине depthMm, сГр/МЕ (тесты 5.1 и 8.1): D × 100 / (МЕ пучка × число
 * фракций). Доза плана (DoseSummationType PLAN) — на весь план, поэтому делится на число фракций из RT Plan.
 */
export function dosePerMu(dose, plan, beam, depthMm) {
  const geom = beamGeometry(beam, plan.patientPosition);
  if (geom.error) return { error: geom.error };
  if (!fin(beam.mu) || !(beam.mu > 0)) return { error: L('В RT Plan нет МЕ пучка.', 'The RT Plan has no beam MU.') };
  if (!fin(dose.beamNumber) && (plan.beams?.length ?? 0) > 1) return { error: L('Для дозы на МЕ нужен план с одним пучком или RT Dose одного пучка.', 'Dose per MU needs a single-beam plan or a single-beam RT Dose.') };
  const p = geom.toPatient(0, 0, depthMm);
  const d = doseAt(dose, p[0], p[1], p[2]);
  if (d.outside || !fin(d.value)) return { error: L('Точка вне сетки RT Dose.', 'The point is outside the RT Dose grid.') };
  const fractions = String(dose.summation).toUpperCase() === 'PLAN' && fin(plan.fractions) && plan.fractions > 1 ? plan.fractions : 1;
  return { gy: d.value, mu: beam.mu, fractions, cGyPerMu: (d.value * 100) / (beam.mu * fractions), beamDose: beam.beamDose };
}

/** Глубина максимума кривой, мм (по наибольшей точке). */
export function depthOfMax(points) {
  let best = null;
  for (const p of points ?? []) if (fin(p.y) && (!best || p.y > best.y)) best = p;
  return best ? best.x : NaN;
}

// ---------------------------------------------------------------- области сравнения

/** Края поля и границы полутени по измеренному профилю (нормированному): { left, right, in: [x90L, x90R], out: [x20L, x20R] }. */
export function profileEdges(points, { fff = false } = {}) {
  const pp = profileParams(points, { fff });
  if (pp.error || !fin(pp.leftMm) || !fin(pp.rightMm)) return { error: pp.error || L('Края поля не найдены.', 'Field edges not found.') };
  const pts = points.filter((p) => fin(p.x) && fin(p.y)).sort((a, b) => a.x - b.x);
  const edgeDose = (x) => interp(pts, x);
  // от края к центру — до уровня 1,8·D(края), наружу — до 0,4·D(края)
  const cross = (from, to, level) => {
    const step = to > from ? 0.25 : -0.25;
    let prev = edgeDose(from);
    for (let x = from + step; step > 0 ? x <= to : x >= to; x += step) {
      const v = edgeDose(x);
      if (!fin(v) || !fin(prev)) return NaN;
      if ((prev - level) * (v - level) <= 0 && v !== prev) return x - step + ((level - prev) / (v - prev)) * step;
      prev = v;
    }
    return NaN;
  };
  const c = (pp.leftMm + pp.rightMm) / 2;
  const lo = pts[0].x;
  const hi = pts[pts.length - 1].x;
  const dl = edgeDose(pp.leftMm);
  const dr = edgeDose(pp.rightMm);
  // у малых полей без фильтра 1,8·D(края) может быть выше максимума — тогда 95 % максимума в поле
  const top = Math.max(...pts.filter((p) => p.x >= pp.leftMm && p.x <= pp.rightMm).map((p) => p.y));
  const in80L = cross(pp.leftMm, c, Math.min(1.8 * dl, 0.95 * top));
  const in80R = cross(pp.rightMm, c, Math.min(1.8 * dr, 0.95 * top));
  const out20L = cross(pp.leftMm, lo, 0.4 * dl);
  const out20R = cross(pp.rightMm, hi, 0.4 * dr);
  return {
    left: pp.leftMm,
    right: pp.rightMm,
    in: [fin(in80L) ? in80L : c, fin(in80R) ? in80R : c],
    out: [fin(out20L) ? out20L : lo, fin(out20R) ? out20R : hi],
  };
}

/**
 * Область каждой измеренной точки (или причина, по которой точка не оценивается).
 * meas — нормированная измеренная кривая; axis — 'pdd' | 'x' | 'y'; high — 'high1' | 'highN' (фотоны 5.4–5.9).
 * Возвращает { regionOf(x, y), info: { dmax, edges }, error }.
 */
export function curveRegions(test, meas, { axis = 'pdd', high = 'high1', fff = false } = {}) {
  const t = testOf(test);
  const allowed = Object.keys(t?.regions ?? {});
  const has = (r) => allowed.includes(r);
  const highR = has(high) ? high : has('high1') ? 'high1' : has('local') ? 'local' : has('enorm') ? 'enorm' : allowed[0];
  const electron = t?.kind === 'electron';
  if (axis === 'pdd') {
    const dmax = depthOfMax(meas);
    return {
      info: { dmax },
      regionOf: (x, y) => {
        if (x < dmax - 1e-9) return { skip: 'buildup' };
        if (!electron) return { region: highR };
        // электроны: спад за максимумом (80 %…20 %) — DTA, остальное — % от дозы нормировки (MPPG 5.b, разд. 8.2)
        if (has('edta') && y < 80 && y >= 20) return { region: 'edta' };
        return { region: has('enorm') ? 'enorm' : highR };
      },
    };
  }
  const e = profileEdges(meas, { fff });
  if (e.error) return { error: e.error };
  return {
    info: { edges: e },
    regionOf: (x) => {
      const inField = x >= e.in[0] && x <= e.in[1];
      const pen = (x >= e.out[0] && x < e.in[0]) || (x > e.in[1] && x <= e.out[1]);
      if (inField) return { region: electron ? (has('enorm') ? 'enorm' : highR) : highR };
      if (pen) {
        if (electron) return has('edta') ? { region: 'edta' } : has('enorm') ? { region: 'enorm' } : { skip: 'penumbra' };
        return has('pen') ? { region: 'pen' } : { skip: 'penumbra' };
      }
      const far = x < e.left - TAIL_MM || x > e.right + TAIL_MM;
      if (far) return { skip: 'far' };
      if (electron) return has('enorm') ? { region: 'enorm' } : { skip: 'tail' };
      return has('tail') ? { region: 'tail' } : { skip: 'tail' };
    },
  };
}

export const SKIP_REASONS = {
  buildup: () => L('область нарастания (MPPG 5.b допуска не даёт)', 'buildup region (MPPG 5.b gives no tolerance)'),
  penumbra: () => L('полутень (у теста нет допуска для неё)', 'penumbra (the test has no tolerance for it)'),
  tail: () => L('хвост за краем поля (у теста нет допуска для него)', 'tail outside the field (the test has no tolerance for it)'),
  far: () => L('дальше 5 см за краем поля', 'more than 5 cm outside the field edge'),
  outside: () => L('вне расчётной кривой', 'outside the calculated curve'),
};

// ---------------------------------------------------------------- сравнение

/**
 * Сравнение кривой расчёта СП с измеренной по областям MPPG 5.b.
 * calc, meas — точки {x мм, y} в любых единицах (нормируются здесь); norm — { mode: 'at' | 'max', at: мм }.
 * Возвращает { rows, regions, n, status, skipped, info, normCalc, normMeas, calcN, measN } или { error }.
 * Строки: { x, region, calc, meas (% после нормировки), dev (%, или мм для DTA), tol, ok }.
 */
export function compareTpsCurve(test, calcIn, measIn, { axis = 'pdd', norm = {}, tol = {}, high = 'high1', fff = false } = {}) {
  const t = testOf(test);
  if (!t || !isCurveTest(test)) return { error: L('Этот тест не проверяется кривыми.', 'This test is not checked with curves.') };
  const mode = norm.mode === 'max' ? 'max' : 'at';
  const at = fin(norm.at) ? norm.at : axis === 'pdd' ? 100 : 0;
  const nc = normalizeCurve(calcIn, { mode, at });
  const nm = normalizeCurve(measIn, { mode, at });
  if (nc.error || nm.error) return { error: L(`Нормировка невозможна: ${mode === 'at' ? `в точке ${at} мм нет значения у одной из кривых` : 'максимум не положителен'}.`, `Normalization is impossible: ${mode === 'at' ? `one of the curves has no value at ${at} mm` : 'the maximum is not positive'}.`) };
  const calc = nc.points;
  const meas = nm.points;
  const reg = curveRegions(test, meas, { axis, high, fff });
  if (reg.error) return { error: reg.error };
  // доза нормировки для областей «% от дозы»: максимум в поле (фотоны, хвост) или доза на оси (электроны)
  const fieldMax = Math.max(...meas.filter((p) => reg.regionOf(p.x, p.y).region && !['tail', 'pen', 'edta'].includes(reg.regionOf(p.x, p.y).region)).map((p) => p.y), 0);
  const normDose = t.kind === 'electron' ? (axis === 'pdd' ? 100 : fin(interp(meas, 0)) ? interp(meas, 0) : 100) : fieldMax > 0 ? fieldMax : 100;
  const skipped = {};
  const rows = [];
  for (const p of meas) {
    const r = reg.regionOf(p.x, p.y);
    if (r.skip) {
      skipped[r.skip] = (skipped[r.skip] ?? 0) + 1;
      continue;
    }
    const c = interp(calc, p.x);
    if (!fin(c)) {
      skipped.outside = (skipped.outside ?? 0) + 1;
      continue;
    }
    const how = REGIONS[r.region]?.how;
    let dev;
    if (how === 'dta') dev = dtaPoint(p.x, p.y, calc, DTA_SEARCH_MM);
    else if (how === 'norm') dev = (100 * (c - p.y)) / normDose;
    else dev = p.y !== 0 ? (100 * (c - p.y)) / p.y : NaN;
    if (!fin(dev) && how !== 'dta') continue;
    const tl = regionTol(test, r.region, tol);
    const ok = how === 'dta' ? fin(dev) && fin(tl) && dev <= tl + 1e-9 : fin(tl) ? Math.abs(dev) <= tl + 1e-9 : null;
    rows.push({ x: p.x, region: r.region, calc: c, meas: p.y, dev: fin(dev) ? dev : Infinity, tol: tl, ok });
  }
  const regions = [];
  for (const region of Object.keys(t.regions)) {
    const rs = rows.filter((r) => r.region === region);
    if (!rs.length) continue;
    const devs = rs.map((r) => r.dev).filter(fin);
    const cl = confidenceLimit(devs);
    const tl = regionTol(test, region, tol);
    const nOut = rs.filter((r) => r.ok === false).length;
    regions.push({ region, ...cl, n: rs.length, tol: tl, maxAbs: Math.max(...rs.map((r) => Math.abs(r.dev))), nOut, passPct: (100 * (rs.length - nOut)) / rs.length, deltaOk: fin(tl) && fin(cl.delta) ? cl.delta <= tl + 1e-9 : null });
  }
  const n = rows.length;
  const status = !n ? 'none' : regions.some((r) => !fin(r.tol)) ? 'notol' : regions.some((r) => r.nOut) ? 'out' : 'pass';
  return { rows, regions, n, status, skipped, info: reg.info, calc, meas, normDose, norm: { mode, at } };
}

/**
 * Строки для записи в журнал вместо всей кривой: наибольшее отклонение каждой области и опорные точки
 * (PDD — максимум и 5, 10, 20 см; профиль — ось и края поля). Кривые в журнал не пишутся.
 */
export function keyRows(res, axis) {
  if (!res?.rows?.length) return [];
  const out = [];
  const add = (r, label) => {
    if (!r || out.some((x) => x.x === r.x && x.region === r.region)) return;
    out.push({ ...r, label });
  };
  for (const g of res.regions) {
    const rs = res.rows.filter((r) => r.region === g.region);
    const worst = rs.reduce((b, r) => (Math.abs(r.dev) > Math.abs(b.dev) ? r : b), rs[0]);
    add(worst, L(`наибольшее: ${REGIONS[g.region].name()}`, `largest: ${REGIONS[g.region].name()}`));
  }
  const nearest = (x) => res.rows.reduce((b, r) => (Math.abs(r.x - x) < Math.abs(b.x - x) ? r : b), res.rows[0]);
  const marks = axis === 'pdd'
    ? [[res.info?.dmax, L('глубина максимума', 'depth of maximum')], [50, L('5 см', '5 cm')], [100, L('10 см', '10 cm')], [200, L('20 см', '20 cm')]]
    : [[0, L('ось', 'axis')], [res.info?.edges?.left, L('левый край', 'left edge')], [res.info?.edges?.right, L('правый край', 'right edge')]];
  for (const [x, label] of marks) {
    if (!fin(x)) continue;
    const r = nearest(x);
    if (r && Math.abs(r.x - x) <= 2) add(r, label);
  }
  return out.sort((a, b) => a.x - b.x).map((r) => ({ label: `${r.label} (${round(r.x, 1)} ${L('мм', 'mm')})`, region: r.region, calc: round(r.calc, 4), meas: round(r.meas, 4), dev: fin(r.dev) ? round(r.dev) : null, tol: fin(r.tol) ? r.tol : null }));
}

/**
 * Записать проверку по кривой: input { tpsId, algId, beamId, test, date, staff, notes, conditions, verdict, tol, calc,
 * meas, axis, depthMm, norm, high, fff, source: { kind: 'file' | 'base', text }, plan: { energy, fieldCm, ssdCm, mu } }.
 * В журнал идут итог по областям, опорные точки и условия; кривые — нет.
 */
export function recordTpsCurveCheck(j, input, opts = {}) {
  const axis = ['pdd', 'x', 'y'].includes(input.axis) ? input.axis : 'pdd';
  const res = compareTpsCurve(input.test, input.calc, input.meas, { axis, norm: input.norm, tol: input.tol, high: input.high, fff: input.fff });
  if (res.error) return { error: res.error };
  const p = input.plan ?? {};
  const fieldCm = Array.isArray(p.fieldCm) ? p.fieldCm.map((v) => round(v, 2)) : null;
  const depthMm = axis === 'pdd' ? null : round(Number(input.depthMm), 1);
  const meta = {
    // одна запись в день на ячейку и кривую: линия (PDD или профиль на глубине), поле и РИП плана
    key: `${axis}@${depthMm ?? ''}@${fieldCm ? fieldCm.join('x') : ''}@${fin(p.ssdCm) ? round(p.ssdCm, 1) : ''}`,
    axis,
    depthMm,
    norm: res.norm,
    high: input.high === 'highN' ? 'highN' : 'high1',
    nPoints: res.n,
    skipped: res.skipped,
    source: { kind: input.source?.kind === 'base' ? 'base' : 'file', text: String(input.source?.text ?? '') },
    plan: { energy: fin(p.energy) ? p.energy : null, fieldCm, ssdCm: fin(p.ssdCm) ? round(p.ssdCm, 1) : null, mu: fin(p.mu) ? round(p.mu, 2) : null },
  };
  return recordTpsCheck(j, { ...input, rows: [], _curve: { res, rows: keyRows(res, axis), meta } }, opts);
}
