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
import { parseMeasurement } from './bd-import.js';
import { parseDicom, readRtDose, readRtPlan, beamGeometry, sampleCurve, fieldFromJaws, doseAt } from './bd-dicom.js';
import { interp, profileParams } from './bd-analysis.js';
import { dtaPoint, normalizeCurve } from './bd-compare.js';
import { REGIONS, testOf, PRODUCTS, ALGORITHMS, algoText } from './tps-data.js';
import { confidenceLimit, regionTol, recordTpsCheck, tpsOf, algOf } from './tps.js';
import { beamOf, uid } from './journal.js';
import { pddKey, profileKey } from './scan-keys.js';

const fin = Number.isFinite;
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/** Тесты MPPG 5.b, которые проверяются кривыми. */
export const CURVE_TESTS = ['5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '7.1', '8.2', '8.3'];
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

// ---------------------------------------------------------------- чей это расчёт (с 0.93.1)
// Алгоритм расчёта в RT Plan и RT Dose не записывается (в PS3.3 для него нет атрибута; Monaco 6.1.4 пишет только
// производителя, «Monaco» и версию). Его выбирает физик, а программа ловит путаницу: один расчёт (RT Dose по
// SOPInstanceUID или файл кривой по содержимому) не может принадлежать двум алгоритмам, кривая, совпавшая с кривой
// другого алгоритма, — тот же расчёт; название плана с XVMC, CC, PB… и версия программы из файла сверяются с карточкой.

/** Отпечаток текста (FNV-1a, 32 бита) — для узнавания того же файла кривой. */
export function textHash(t) {
  let h = 0x811c9dc5;
  const s = String(t ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const word = (w) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`, 'i');
const ALG_WORDS = [
  ['xvmc', [/xvmc/i, /monte/i, word('mc')]],
  ['cc', [/collaps/i, word('cc')]],
  ['pb', [/pencil/i, word('pb')]],
  ['aaa', [word('aaa')]],
  ['axb', [/acuros/i, word('axb')]],
  ['emc', [word('emc')]],
];

/** Алгоритмы, названные в тексте (имя плана, файла): ['xvmc', …]. */
export function algorithmsInText(...texts) {
  const t = texts.filter(Boolean).join(' ');
  return ALG_WORDS.filter(([, re]) => re.some((r) => r.test(t))).map(([id]) => id);
}

/** Предупреждение, если в названии плана или файла указан другой алгоритм, чем выбран. '' — расхождения нет. */
export function algorithmNameWarning(alg, ...texts) {
  if (!alg || alg.algo === 'other') return '';
  const found = algorithmsInText(...texts);
  if (!found.length || found.includes(alg.algo)) return '';
  const names = found.map((a) => ALGORITHMS[a].name()).join(', ');
  return L(`В названии плана или файла указан ${names}, а выбран алгоритм ${algoText(alg)}. Проверьте, каким алгоритмом рассчитан файл.`, `The plan or file name mentions ${names}, but the selected algorithm is ${algoText(alg)}. Check which algorithm calculated the file.`);
}

const verParts = (v) => String(v ?? '').split(/[^0-9]+/).filter(Boolean).map(Number);
const trimZeros = (a) => {
  const r = a.slice();
  while (r.length > 1 && r[r.length - 1] === 0) r.pop();
  return r;
};
/** Версии совпадают, если одна — начало другой без хвостовых нулей: «6.1.4» = «6.1.4.0», «6.1» ⊂ «6.1.4.0». */
export function sameVersion(card, file) {
  const a = trimZeros(verParts(card));
  const b = trimZeros(verParts(file));
  if (!a.length || !b.length) return true;
  const n = Math.min(a.length, b.length);
  return a.slice(0, n).every((v, i) => v === b[i]);
}

/**
 * Сверка программы из DICOM (производитель, программа, версия — C.7.5.1) с карточкой системы: список предупреждений.
 * SoftwareVersions может быть многозначным (через «\») — достаточно совпадения одного значения.
 */
export function systemWarnings(tps, src) {
  const out = [];
  if (!tps || !src) return out;
  const prod = PRODUCTS[tps.product];
  const who = [src.manufacturer, src.model].filter(Boolean).join(' ');
  if (prod?.name && who && !who.toLowerCase().includes(prod.name.toLowerCase())) out.push(L(`Файл рассчитан в «${who}», а в карточке системы — ${prod.name}.`, `The file was calculated in “${who}”, but the system card says ${prod.name}.`));
  const vers = String(src.software ?? '').split('\\').map((v) => v.trim()).filter(Boolean);
  if (String(tps.version ?? '').trim() && vers.length && !vers.some((v) => sameVersion(tps.version, v))) out.push(L(`Версия программы в файле — ${vers.join(', ')}, в карточке системы — ${tps.version}. Если систему обновили, кривые новой версии сравнивают с прежними (MPPG 5.b, разд. 9.1, п. 5): обновите версию в карточке.`, `The software version in the file is ${vers.join(', ')}, the system card says ${tps.version}. If the system was upgraded, the new version's curves are compared with the previous ones (MPPG 5.b, Sec. 9.1, item 5): update the version in the card.`));
  return out;
}

const dmy = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? String(d).split('-').reverse().join('.') : String(d ?? ''));

/**
 * Тот же расчёт уже у другого алгоритма этой системы (сохранённая кривая или запись проверки)? { error, algId } или null.
 * calcId — SOPInstanceUID RT Dose или «f:отпечаток» файла кривой.
 */
export function calcConflict(j, tpsId, algId, calcId) {
  if (!calcId) return null;
  const tps = tpsOf(j, tpsId);
  const curve = (tps?.curves ?? []).find((c) => c.calcId === calcId && c.algId !== algId);
  const check = curve ? null : (j.tpsChecks ?? []).find((c) => c.tpsId === tpsId && c.curve?.calc?.id === calcId && c.algId !== algId);
  const hit = curve ?? check;
  if (!hit) return null;
  const a = algoText(algOf(tps, hit.algId));
  return {
    algId: hit.algId,
    error: curve
      ? L(`Этот расчёт уже сохранён у алгоритма ${a} (${dmy(hit.date)}). Один расчёт сделан одним алгоритмом: проверьте выбор алгоритма; если ошибочна прежняя кривая, удалите её в карточке системы.`, `This calculation is already stored for the ${a} algorithm (${dmy(hit.date)}). One calculation is made by one algorithm: check the selected algorithm; if the earlier curve is wrong, delete it in the system card.`)
      : L(`Этот расчёт уже записан в проверке ${hit.test} алгоритма ${a} (${dmy(hit.date)}). Один расчёт сделан одним алгоритмом: проверьте выбор алгоритма; если ошибочна прежняя запись, удалите её.`, `This calculation is already recorded in check ${hit.test} of the ${a} algorithm (${dmy(hit.date)}). One calculation is made by one algorithm: check the selected algorithm; if the earlier record is wrong, delete it.`),
  };
}

/**
 * Кривая другого алгоритма того же пучка и линии, совпадающая с этой до 0,001 % (после упаковки) — тот же расчёт,
 * выгруженный заново: разные алгоритмы так не совпадают. { error, algId } или null.
 */
export function twinCurve(j, tpsId, { algId, beamId, key, points }) {
  const tps = tpsOf(j, tpsId);
  const a = packGy(points ?? []);
  if (a.length < 5) return null;
  const max = Math.max(...a.map((p) => Math.abs(p[1])));
  const hit = (tps?.curves ?? []).find((c) => c.algId !== algId && c.beamId === beamId && c.key === key && c.curve?.length === a.length && c.curve.every((p, i) => p[0] === a[i][0] && Math.abs(p[1] - a[i][1]) <= 1e-5 * max));
  if (!hit) return null;
  const name = algoText(algOf(tps, hit.algId));
  return { algId: hit.algId, error: L(`Кривая совпадает с сохранённой кривой алгоритма ${name} (${dmy(hit.date)}) — это тот же расчёт: разные алгоритмы так не совпадают. Проверьте выбор алгоритма.`, `The curve coincides with the stored curve of the ${name} algorithm (${dmy(hit.date)}): it is the same calculation, different algorithms do not coincide like this. Check the selected algorithm.`) };
}

/**
 * Базы измерений, с которыми сравнивались алгоритмы системы (по последней записи проверки по кривой на алгоритм,
 * пучок и базу): замечания, если алгоритмы одного пучка сравнивались с разными версиями базы или база с тех пор
 * заменена. Измерения пучка одни на все алгоритмы — так видно, что каждый проверен по одной и той же базе.
 */
export function curveBaseNotes(j, tpsId) {
  const tps = tpsOf(j, tpsId);
  if (!tps) return [];
  const last = new Map(); // beamId|baseKey|algId → запись
  for (const c of j.tpsChecks ?? []) {
    const b = c.curve?.source?.base;
    if (c.tpsId !== tpsId || !b?.key) continue;
    const k = `${c.beamId}|${b.key}|${c.algId}`;
    const was = last.get(k);
    if (!was || String(c.date) > String(was.date)) last.set(k, c);
  }
  const groups = new Map();
  for (const c of last.values()) {
    const k = `${c.beamId}|${c.curve.source.base.key}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const out = [];
  for (const list of groups.values()) {
    const { key, kind } = list[0].curve.source.base;
    const beamId = list[0].beamId;
    const sb = beamOf(j, beamId)?.beam.scanBase;
    const now = (kind === 'pdd' ? sb?.pdds : sb?.profiles)?.[key]?.date ?? null;
    const dates = [...new Set(list.map((c) => c.curve.source.base.date))];
    const algs = list.map((c) => `${algoText(algOf(tps, c.algId))} — ${dmy(c.curve.source.base.date)}`).join('; ');
    const stale = now ? list.filter((c) => c.curve.source.base.date !== now) : [];
    if (dates.length > 1) out.push({ beamId, key, kind, level: 'warn', text: L(`алгоритмы сравнивались с разными версиями базы (${algs}). Измерения пучка одни на все алгоритмы: повторите проверку на текущей базе.`, `the algorithms were compared with different versions of the baseline (${algs}). The beam measurements are common to all algorithms: repeat the check against the current baseline.`) });
    else if (stale.length) out.push({ beamId, key, kind, level: 'warn', text: L(`база заменена ${dmy(now)}, после проверки (${algs}): повторите проверку на новой базе.`, `the baseline was replaced on ${dmy(now)}, after the check (${algs}): repeat the check against the new baseline.`) });
    else out.push({ beamId, key, kind, level: 'ok', text: L(`все алгоритмы — по одной базе от ${dmy(dates[0])} (${list.map((c) => algoText(algOf(tps, c.algId))).join(', ')}).`, `all algorithms against one baseline of ${dmy(dates[0])} (${list.map((c) => algoText(algOf(tps, c.algId))).join(', ')}).`) });
  }
  return out;
}

// ---------------------------------------------------------------- кривая СП файлом (с 0.93.1)

/**
 * Плоскость дозы Monaco для проверки плана («.4», ASCII): строки «ключ,значения» (PlaneDesc — «C:», «S:» или «T:» и
 * положение; DoseUnits; Upperleft — x и вертикаль верхнего левого узла, мм; DosePtsxy — столбцов и строк; DoseResmm —
 * шаг, мм), затем матрица дозы по строкам сверху вниз через запятую. Формат описан по самим файлам: ключи названы
 * в заголовке. { plane, desc, units, x[], v[], dose(i, j) } или { error }.
 */
export function parseMonacoPlane(text) {
  const lines = String(text ?? '').split(/\r\n|\r|\n/);
  const head = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^\s*([A-Za-z][A-Za-z ()_,]*?)\s*,(.*)$/);
    if (m && !/^[\d.\s,-]+$/.test(lines[i])) head[m[1].trim()] = m[2].trim();
    else if (/^\s*-?\d/.test(lines[i]) && lines[i].includes(',') && head.DosePtsxy) break;
  }
  const pts = String(head.DosePtsxy ?? '').split(',').map(Number);
  const ul = String(head.Upperleft ?? '').split(',').map(Number);
  const res = Number(head.DoseResmm);
  if (!(pts[0] > 1 && pts[1] > 1) || ul.length < 2 || !ul.every(fin) || !(res > 0)) return { error: L('Это не плоскость дозы Monaco (.4): нет DosePtsxy, Upperleft или DoseResmm.', 'This is not a Monaco dose plane (.4): DosePtsxy, Upperleft or DoseResmm is missing.') };
  const [cols, rows] = pts;
  const data = new Float64Array(cols * rows);
  let r = 0;
  for (; i < lines.length && r < rows; i++) {
    if (!lines[i].trim()) continue;
    const v = lines[i].split(',').filter((t) => t.trim() !== '').map(Number);
    if (v.length < cols) return { error: L(`Строка ${r + 1} матрицы короче ${cols} значений.`, `Matrix row ${r + 1} is shorter than ${cols} values.`) };
    for (let c = 0; c < cols; c++) data[r * cols + c] = v[c];
    r++;
  }
  if (r < rows) return { error: L(`В матрице ${r} строк вместо ${rows}.`, `The matrix has ${r} rows instead of ${rows}.`) };
  const desc = String(head.PlaneDesc ?? '');
  const plane = /^\s*([CST])\s*:/i.exec(desc)?.[1]?.toUpperCase() ?? '';
  const x = Array.from({ length: cols }, (_, c) => ul[0] + c * res);
  const v = Array.from({ length: rows }, (_, j) => ul[1] - j * res);
  return { plane, desc, units: String(head.DoseUnits ?? '').split(',')[0].trim(), x, v, cols, rows, res, dose: (c, j) => data[j * cols + c] };
}

/** Профили корональной плоскости через (0, 0): поперёк (X) — строка, вдоль (Y) — столбец. */
export function planeProfiles(pl) {
  if (pl.plane !== 'C') return { error: L('Из плоскости Monaco берутся профили только корональной плоскости (PlaneDesc «C:»): у неё по горизонтали X, по вертикали Y.', 'Only coronal Monaco planes (PlaneDesc “C:”) give profiles here: X horizontally, Y vertically.') };
  const near0 = (a) => a.reduce((b, t, k) => (Math.abs(t) < Math.abs(a[b]) ? k : b), 0);
  const c0 = near0(pl.x);
  const j0 = near0(pl.v);
  const px = pl.x.map((x, c) => ({ x, y: pl.dose(c, j0) }));
  const py = pl.v.map((v, j) => ({ x: v, y: pl.dose(c0, j) })).sort((a, b) => a.x - b.x);
  return { curves: [{ axis: 'x', points: px }, { axis: 'y', points: py }], offAxis: [pl.x[c0], pl.v[j0]] };
}

/**
 * Кривые расчёта СП из файла: плоскость Monaco «.4» (корональная — профили X и Y через ось) или кривые в формате
 * сканера и таблицы «положение; доза» (core/bd-import.js). axis 'pdd' | 'x' | 'y' | '' (таблица — линия не указана).
 * { curves: [{ id, axis, depthMm, points, label }], note } или { error }.
 */
export function tpsFileCurves(text, name = '') {
  const t = String(text ?? '');
  const r = fileCurves(t, name);
  // отпечаток содержимого: один файл расчёта — один алгоритм (calcConflict)
  return r.error ? r : { ...r, calcId: `f:${textHash(t)}` };
}

function fileCurves(t, name) {
  if (/^\s*DosePtsxy\s*,/m.test(t.slice(0, 3000)) && /^\s*Upperleft\s*,/m.test(t.slice(0, 3000))) {
    const pl = parseMonacoPlane(t);
    if (pl.error) return pl;
    const pp = planeProfiles(pl);
    if (pp.error) return pp;
    const off = pp.offAxis.some((v) => Math.abs(v) > 0.51) ? L(` (ближайшие к оси узлы: X ${pp.offAxis[0]}, Y ${pp.offAxis[1]} мм)`, ` (nodes nearest to the axis: X ${pp.offAxis[0]}, Y ${pp.offAxis[1]} mm)`) : '';
    return {
      curves: pp.curves.map((c) => ({ id: `c:${c.axis}`, axis: c.axis, depthMm: null, points: c.points, label: L(`Monaco ${pl.desc}: профиль ${c.axis === 'x' ? 'поперёк (X)' : 'вдоль (Y)'}`, `Monaco ${pl.desc}: ${c.axis === 'x' ? 'crossline (X)' : 'inline (Y)'} profile`) })),
      note: L(`Плоскость ${pl.cols}×${pl.rows}, шаг ${pl.res} мм, ${pl.units}${off}. Глубину плоскости файл не хранит: проверьте, что она та же, что у измеренного профиля.`, `Plane ${pl.cols}×${pl.rows}, step ${pl.res} mm, ${pl.units}${off}. The file does not store the plane depth: check that it equals the depth of the measured profile.`),
    };
  }
  const parsed = parseMeasurement(t, name, { unit: 'mm', kind: 'pdd' });
  if (parsed.error) return { error: parsed.error };
  const curves = (parsed.curves ?? [])
    .filter((c) => ['pdd', 'x', 'y'].includes(c.kind) && c.points?.length >= 5)
    .map((c, k) => ({ id: `c:${k}`, axis: c.meta?.format === 'csv' ? '' : c.kind, depthMm: fin(c.depthMm) ? c.depthMm : null, points: c.points, label: c.meta?.format === 'csv' ? L(`таблица «${name}»`, `table “${name}”`) : `${c.kind === 'pdd' ? 'PDD' : c.kind === 'x' ? L('профиль поперёк (X)', 'crossline (X) profile') : L('профиль вдоль (Y)', 'inline (Y) profile')}${fin(c.depthMm) && c.kind !== 'pdd' ? `, ${L('глубина', 'depth')} ${round(c.depthMm / 10, 1)} ${L('см', 'cm')}` : ''}` }));
  if (!curves.length) return { error: L(`В файле «${name}» нет кривых.`, `The file “${name}” has no curves.`) };
  return { curves, note: '' };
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
  // один расчёт — один алгоритм (с 0.93.1)
  const calcId = String(input.calcSource?.id ?? '');
  const conflict = calcConflict(j, input.tpsId, input.algId, calcId) ?? twinCurve(j, input.tpsId, { algId: input.algId, beamId: input.beamId, key: tpsCurveKey(axis, depthMm, fieldCm, fin(p.ssdCm) ? round(p.ssdCm, 1) : null), points: input.calc });
  if (conflict) return { error: conflict.error };
  const base = input.source?.kind === 'base' && input.source?.base?.key ? { kind: input.source.base.kind === 'pdd' ? 'pdd' : 'profile', key: String(input.source.base.key), date: String(input.source.base.date ?? '') } : null;
  const meta = {
    // одна запись в день на ячейку и кривую: линия (PDD или профиль на глубине), поле и РИП плана
    key: `${axis}@${depthMm ?? ''}@${fieldCm ? fieldCm.join('x') : ''}@${fin(p.ssdCm) ? round(p.ssdCm, 1) : ''}${input.calcSource?.kind === 'file' ? `@f${String(input.source?.text ?? '')}` : ''}`,
    axis,
    depthMm,
    norm: res.norm,
    high: input.high === 'highN' ? 'highN' : 'high1',
    nPoints: res.n,
    skipped: res.skipped,
    // база пучка — с ключом и датой: по ним видно, что все алгоритмы сравнивались с одной базой (curveBaseNotes)
    source: { kind: input.source?.kind === 'base' ? 'base' : 'file', text: String(input.source?.text ?? ''), ...(base ? { base } : {}) },
    // откуда расчёт СП: RT Dose или файл кривой; id — SOPInstanceUID RT Dose или отпечаток файла (с 0.93.1)
    calc: { kind: input.calcSource?.kind === 'file' ? 'file' : 'rtdose', text: String(input.calcSource?.text ?? ''), ...(calcId ? { id: calcId } : {}), ...(input.calcSource?.software ? { software: String(input.calcSource.software) } : {}) },
    plan: { energy: fin(p.energy) ? p.energy : null, fieldCm, ssdCm: fin(p.ssdCm) ? round(p.ssdCm, 1) : null, mu: fin(p.mu) ? round(p.mu, 2) : null },
  };
  return recordTpsCheck(j, { ...input, rows: [], _curve: { res, rows: keyRows(res, axis), meta } }, opts);
}

// ---------------------------------------------------------------- кривые СП, сохранённые у системы (с 0.93.1)
// Кривые расчёта хранятся у системы планирования (tps.curves), отдельно от баз ускорителя листа «PDD и профили»:
// база ускорителя — эталон его постоянства, кривая СП — расчёт модели; после обновления СП новую версию сравнивают
// с кривыми прежней (MPPG 5.b, разд. 9.1, п. 5). Своя кривая на алгоритм, пучок, линию (PDD или профиль на глубине,
// поле, РИП) и версию системы; та же версия — замена.

/** Ключ кривой СП: как у баз листа «PDD и профили» (core/scan-keys.js). */
export const tpsCurveKey = (axis, depthMm, fieldCm, ssdCm) => (axis === 'pdd' ? pddKey({ ssdCm, fieldCm }) : profileKey(axis, depthMm, fieldCm, 0, ssdCm));

const packGy = (points) => points.filter((p) => fin(p.x) && fin(p.y)).map((p) => [Math.round(p.x * 10) / 10, Number(p.y.toPrecision(6))]);
export const unpackGy = (packed) => (Array.isArray(packed) ? packed : []).map(([x, y]) => ({ x, y })).filter((p) => fin(p.x) && fin(p.y));

/**
 * Сохранить кривую расчёта у системы: input { tpsId, algId, beamId, axis, depthMm, points (Гр), plan: { energy,
 * fieldCm, ssdCm, mu, fractions }, calcId, software, date, staff, notes }. { record, replaced } или { error }:
 * расчёт, уже сохранённый у другого алгоритма (calcConflict, twinCurve), — ошибка.
 */
export function saveTpsCurve(j, input) {
  const tps = tpsOf(j, input.tpsId);
  if (!tps) return { error: L('Выберите систему планирования.', 'Select the planning system.') };
  if (!algOf(tps, input.algId)) return { error: L('Выберите алгоритм расчёта.', 'Select the calculation algorithm.') };
  if (!beamOf(j, input.beamId) || !tps.beams.includes(input.beamId)) return { error: L('Выберите пучок, который считается в этой системе.', 'Select a beam calculated in this system.') };
  const axis = input.axis;
  if (!['pdd', 'x', 'y'].includes(axis)) return { error: L('Неизвестная линия кривой.', 'Unknown curve line.') };
  const pts = (input.points ?? []).filter((p) => fin(p.x) && fin(p.y));
  if (pts.length < 5) return { error: L('В кривой меньше пяти точек.', 'The curve has fewer than five points.') };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? ''))) return { error: L('Укажите дату расчёта.', 'Enter the calculation date.') };
  const p = input.plan ?? {};
  const fieldCm = Array.isArray(p.fieldCm) && p.fieldCm.every(fin) ? p.fieldCm.map((v) => round(v, 2)) : null;
  const ssdCm = fin(p.ssdCm) ? round(p.ssdCm, 1) : null;
  const depthMm = axis === 'pdd' ? null : round(Number(input.depthMm), 1);
  const key = tpsCurveKey(axis, depthMm, fieldCm, ssdCm);
  const version = String(tps.version ?? '');
  const calcId = String(input.calcId ?? '');
  const conflict = calcConflict(j, input.tpsId, input.algId, calcId) ?? twinCurve(j, input.tpsId, { algId: input.algId, beamId: input.beamId, key, points: pts });
  if (conflict) return { error: conflict.error };
  const list = tps.curves ?? [];
  const old = list.find((c) => c.algId === input.algId && c.beamId === input.beamId && c.key === key && c.version === version);
  const record = {
    id: old?.id ?? uid('tcv'),
    algId: input.algId,
    beamId: input.beamId,
    key,
    axis,
    depthMm,
    fieldCm,
    ssdCm,
    energy: fin(p.energy) ? p.energy : null,
    mu: fin(p.mu) ? round(p.mu, 3) : null,
    fractions: fin(p.fractions) ? p.fractions : 1,
    version,
    // идентификатор расчёта (SOPInstanceUID RT Dose) и версия программы из файла (с 0.93.1)
    calcId,
    software: String(input.software ?? ''),
    date: input.date,
    staff: String(input.staff ?? ''),
    notes: String(input.notes ?? ''),
    saved: new Date().toISOString(),
    curve: packGy(pts),
  };
  tps.curves = [...list.filter((c) => c.id !== record.id), record];
  return { record, replaced: !!old };
}

export function removeTpsCurve(j, tpsId, id) {
  const tps = tpsOf(j, tpsId);
  if (tps) tps.curves = (tps.curves ?? []).filter((c) => c.id !== id);
}

/** Кривые СП системы для алгоритма и пучка (новые — первыми). */
export const tpsCurvesOf = (j, tpsId, algId, beamId) =>
  (tpsOf(j, tpsId)?.curves ?? []).filter((c) => (!algId || c.algId === algId) && (!beamId || c.beamId === beamId)).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.saved).localeCompare(String(a.saved)));
