// Лист «Выходные факторы» во вкладках «⁶⁰Co», «МВ фотоны» и «Электроны» (с 0.88.0): расчёт выходных факторов по
// показаниям, базовая таблица пучка (из системы планирования или измерение при вводе в работу), сравнение с ней и тренд.
//
// Определение (TRS-398 Rev.1, разд. 5.6.2, 6.7.2): выходной фактор — отношение скорректированных показаний дозиметра при
// нестандартных условиях (поле) к показаниям при стандартных (опорное поле 10×10 см); измеряют обычно на опорной глубине
// или на глубине максимума и приводят к глубине максимума по PDD (геометрия РИП) или TMR (геометрия РИО). Поправки на
// температуру и давление, полярность и рекомбинацию в отношении сокращаются, если измерения сделаны подряд одной
// камерой — поэтому вводятся показания как есть.
//   Ω(поле) = M(поле)/M(опорное) · C,  C = 1 — без пересчёта; C = PDD(d, опорное)/PDD(d, поле) — к d_max при РИП;
//   C = TMR(d, опорное)/TMR(d, поле) — к d_max при РИО (на оси, расстояние источник — точка то же).
// Электроны (разд. 7.7.2): выходной фактор — отношение доз на z_max при нестандартном поле (аппликатор, вырезка) к дозе
// на z_ref (или z_max) опорного поля. Диод или алмаз — отношение показаний; ионизационная камера — отношение показаний,
// умноженное на s_w,air(z_поля)/s_w,air(z_опорного) по табл. 22 (выражение Burns et al. 1996, core/edepth.js).
// Эквивалентный квадрат прямоугольного поля A×B — 2AB/(A+B) (Sterling, Perry, Katz 1964, Br. J. Radiol. 37 544): по нему
// выбирается допуск TG-142 и предупреждения о малых полях.
// Допуск на отличие от базы (ежегодная проверка): AAPM TG-142 (Klein et al. 2009), табл. III — фотоны 1 % при поле от
// 4×4 см, 2 % при меньшем; электронные аппликаторы — 2 %. AAPM MPPG 8.b (Krauss et al. 2023), табл. 4, D11 и табл. 8,
// MLC1: для наименьших полей — 2 % от системы планирования (совпадает с TG-142 для полей меньше 4×4 см).
// Малые поля (меньше ~3×3 см; MPPG 8.b, D11) — по IAEA TRS-483 (ссылка [12] Rev.1), с 0.89.0 (core/trs483.js): у фотонов
// 6 и 10 МВ можно выбрать детектор табл. 26/27 (или ввести k вручную) — тогда Ω = M/M_оп · C · k(S_clin)/k(S_оп),
// S_clin = √(A·B) по FWHM на глубине измерения (ур. (45)), а при опорном поле не 10×10 см — метод промежуточного поля
// (ур. (48), (49)): Ω умножается на Ω промежуточного поля, измеренный ионизационной камерой. Без выбора детектора
// поправки не применяются, выходной фактор малого поля — с предупреждением.
//
// Хранение: у пучка — базовая таблица на каждую геометрию (beam.ofBase[ключ]; ключ — геометрия РИП/РИО, расстояние,
// глубина, к которой отнесены факторы, клин); замена — с причиной, прежняя остаётся в beam.ofBaseHistory. Измерения —
// в журнале (j.ofChecks): выходные факторы полей, их показания и отличие от базы.
import { L } from './i18n.js';
import { beamOf, beamKind, uid } from './journal.js';
import { parseNumber, isBlank, parseSeries } from './units.js';
import { swAirBurns, SW_Y_RANGE, SW_R50_RANGE } from './edepth.js';
import { BASE_REASONS } from './depth-dose.js';
import { k483, sclin, detector483, tableText } from './trs483.js';

export { BASE_REASONS };

const r1 = (v) => String(Math.round(v * 10) / 10);
const fmtN = (v, d = 1) => String(+Number(v).toFixed(d)).replace('.', ',');
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** Виды пучков листа. */
export const OF_KINDS = ['cobalt', 'photon', 'electron'];

/** Детекторы: ионизационная камера (цилиндрическая или плоскопараллельная) или твердотельный детектор. */
export const DETECTOR_TYPES = ['chamber', 'diode', 'diamond', 'other'];
export const isChamberDetector = (t) => t === 'chamber';

// ---------------------------------------------------------------- геометрия и ключи
/** Эквивалентный квадрат прямоугольного поля A×B, см: 2AB/(A+B) (Sterling et al. 1964). */
export function equivSquare(a, b) {
  const x = Number(a);
  const y = Number(b);
  return x > 0 && y > 0 ? (2 * x * y) / (x + y) : NaN;
}

/** Условия измерения по умолчанию (вид пучка). */
export function defaultConditions(kind) {
  if (kind === 'electron') return { setup: 'ssd', distCm: 100, depthCm: null, toDmax: 'none', wedge: 0 };
  return { setup: kind === 'cobalt' ? 'ssd' : 'sad', distCm: kind === 'cobalt' ? 80 : 100, depthCm: kind === 'cobalt' ? 5 : 10, toDmax: 'none', wedge: 0 };
}

/**
 * Ключ таблицы выходных факторов пучка: геометрия, расстояние, глубина, к которой отнесены факторы, клин.
 * Фотоны и ⁶⁰Co: 'of@sad100@d10', 'of@ssd100@dmax', 'of@sad100@d10@w60'; электроны (факторы на z_max): 'of@ssd100'.
 */
export function ofKey(c = {}, kind = 'photon') {
  const setup = c.setup === 'ssd' ? 'ssd' : 'sad';
  const dist = Number(c.distCm);
  const d = fin(dist) && dist > 0 ? String(Math.round(dist)) : '?';
  if (kind === 'electron') return `of@ssd${d}`;
  const depth = Number(c.depthCm);
  const at = c.toDmax === 'pdd' || c.toDmax === 'tmr' ? 'dmax' : fin(depth) && depth >= 0 ? `d${r1(depth)}` : 'd?';
  const w = Number(c.wedge);
  return `of@${setup}${d}@${at}${fin(w) && w > 0 ? `@w${Math.round(w)}` : ''}`;
}

/** Разбор ключа: { setup, distCm, atDmax, depthCm, wedge, electron }. */
export function parseOfKey(key) {
  const [, g = '', at = '', ...rest] = String(key ?? '').split('@');
  const m = /^(ssd|sad)(\d+|\?)$/.exec(g);
  const w = rest.find((x) => /^w\d+$/.test(x));
  const dm = /^d([\d.]+)$/.exec(at);
  return {
    setup: m?.[1] ?? 'ssd',
    distCm: m && m[2] !== '?' ? Number(m[2]) : null,
    electron: !at,
    atDmax: at === 'dmax',
    depthCm: dm ? Number(dm[1]) : null,
    wedge: w ? Number(w.slice(1)) : 0,
  };
}

/** Ключ одной строкой: «РИО 100 см, глубина 10 см» / «РИП 100 см, к d_max, клин 60°» / «РИП 100 см». */
export function ofKeyText(key) {
  const k = parseOfKey(key);
  const geo = k.setup === 'sad' ? L('РИО', 'SAD') : L('РИП', 'SSD');
  return [
    `${geo} ${k.distCm != null ? fmtN(k.distCm) : '?'} ${L('см', 'cm')}`,
    k.electron ? L('на z_max', 'at z_max') : k.atDmax ? L('приведены к d_max', 'referred to d_max') : k.depthCm != null ? L(`глубина ${fmtN(k.depthCm)} см`, `depth ${fmtN(k.depthCm)} cm`) : '',
    k.wedge ? L(`клин ${k.wedge}°`, `wedge ${k.wedge}°`) : '',
  ].filter(Boolean).join(', ');
}

const normLabel = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').replace(/[×*хХ]/g, 'x').replace(/[@#;]+/g, '').replace(/,/g, '.');

/** Ключ строки (поля): фотоны и ⁶⁰Co — '10x10', '5x20'; электроны — 'a10x10' или 'a10x10@c4 круг'. */
export function rowKey(row, kind) {
  if (kind === 'electron') {
    const a = normLabel(row?.applicator);
    const c = normLabel(row?.cutout);
    return a ? `a${a}${c ? `@c${c}` : ''}` : '';
  }
  const x = Number(row?.x);
  const y = Number(row?.y);
  return x > 0 && y > 0 ? `${r1(x)}x${r1(y)}` : '';
}

/** Подпись строки: «10×10 см», «аппликатор 10×10, вырезка 4 круг». */
export function rowText(key) {
  const k = String(key ?? '');
  if (k.startsWith('a')) {
    const [a, c] = k.slice(1).split('@c');
    return [`${L('аппликатор', 'applicator')} ${a.replace(/x/g, '×')}`, c ? `${L('вырезка', 'cutout')} ${c.replace(/x/g, '×')}` : ''].filter(Boolean).join(', ');
  }
  const [x, y] = k.split('x');
  return x && y ? `${fmtN(x)}×${fmtN(y)} ${L('см', 'cm')}` : k;
}

/** Порядок строк: по эквивалентному квадрату (фотоны) или по подписи (электроны). */
export function rowOrder(a, b) {
  const pa = String(a).split('x').map(Number);
  const pb = String(b).split('x').map(Number);
  if (!String(a).startsWith('a') && pa.length === 2 && pb.length === 2) return equivSquare(...pa) - equivSquare(...pb) || pa[0] - pb[0] || a.localeCompare(b);
  return String(a).localeCompare(String(b), 'ru', { numeric: true });
}

// ---------------------------------------------------------------- допуски
/**
 * Допуск на отличие выходного фактора от базы, %: фотоны и ⁶⁰Co — 1 % при эквивалентном квадрате от 4 см, 2 % при
 * меньшем; электроны — 2 % (AAPM TG-142, табл. III, ежегодно).
 */
export function ofTol(kind, eq) {
  if (kind === 'electron') return 2;
  return fin(eq) && eq < 4 - 1e-9 ? 2 : 1;
}

// ---------------------------------------------------------------- разбор текста
const NUM = /^[+\-−]?(\d+([.,]\d*)?|[.,]\d+)([eE][+\-−]?\d+)?$/;
const num = (s) => {
  const t = String(s ?? '').trim().replace('−', '-');
  return NUM.test(t) ? parseNumber(t) : NaN;
};
/** Поле в одной ячейке: «10x10», «10×10», «5*20»; одно число — квадрат. */
function fieldCell(s) {
  const t = String(s ?? '').trim();
  const m = /^(\d+(?:[.,]\d+)?)\s*[x×хХ*]\s*(\d+(?:[.,]\d+)?)\s*(?:см|cm)?$/i.exec(t);
  if (m) return [parseNumber(m[1]), parseNumber(m[2])];
  const n = num(t.replace(/\s*(см|cm)$/i, ''));
  return n > 0 ? [n, n] : null;
}
/** Ячейки строки: табуляция или «;»; иначе — пробелы (и запятая, если десятичный разделитель — точка). */
function cells(line) {
  if (/[\t;]/.test(line)) return line.split(/[\t;]/).map((x) => x.trim());
  const sp = line.trim().split(/\s+/);
  if (sp.length === 1 && /,/.test(line) && !/\d,\d+$/.test(line.trim())) return line.split(',').map((x) => x.trim());
  if (/\d\.\d/.test(line) && /,\s/.test(line)) return line.split(/,\s*|\s+/).filter(Boolean);
  return sp;
}

/** Среднее показаний ячейки (несколько через пробел или «;», core/units.js parseSeries); NaN — если не прочитать. */
export function meanOf(text) {
  const r = parseSeries(text);
  return r.error || !r.n ? NaN : r.mean;
}

/**
 * Таблица выходных факторов из текста (системы планирования или своя): столбцами или матрицей.
 * Фотоны и ⁶⁰Co: «X; Y; Ω», «XxY; Ω», «сторона; Ω» или матрица (первая строка — X, первый столбец — Y).
 * Электроны: «аппликатор; Ω» или «аппликатор; вырезка; Ω».
 * Строки без чисел (заголовки) пропускаются. Возвращает { rows: [{ key, x, y, applicator, cutout, of }], format, skipped }.
 */
export function parseOfTable(text, kind) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = [];
  let skipped = 0;
  const push = (r) => {
    const key = rowKey(r, kind);
    if (!key || !(r.of > 0)) {
      skipped++;
      return;
    }
    const i = rows.findIndex((x) => x.key === key);
    if (i >= 0) rows.splice(i, 1);
    rows.push({ key, ...r });
  };
  if (kind === 'electron') {
    for (const line of lines) {
      const c = cells(line).filter((x, i, a) => x !== '' || (i > 0 && i < a.length - 1));
      const of = num(c[c.length - 1]);
      if (c.length < 2 || !fin(of)) {
        skipped++;
        continue;
      }
      push({ applicator: c[0], cutout: c.length >= 3 ? c[1] : '', of });
    }
    return { rows, format: 'columns', skipped };
  }
  // матрица: первая строка — только числа (X), дальше Y и значения
  const table = lines.map(cells);
  const head = table[0] ?? [];
  const headNums = head.map(num);
  const lead = headNums.length > 2 && !fin(headNums[0]) ? 1 : 0;
  const xs = headNums.slice(lead);
  const isMatrix = xs.length >= 2 && xs.every((x) => x > 0) && table.slice(1).some((r) => r.length === xs.length + 1 && r.map(num).every(fin));
  if (isMatrix) {
    for (const r of table.slice(1)) {
      const v = r.map(num);
      if (r.length !== xs.length + 1 || !fin(v[0])) {
        skipped++;
        continue;
      }
      xs.forEach((x, i) => {
        if (fin(v[i + 1])) push({ x, y: v[0], of: v[i + 1] });
      });
    }
    return { rows, format: 'matrix', skipped };
  }
  for (const c of table) {
    const f = fieldCell(c[0]);
    if (c.length >= 3 && num(c[0]) > 0 && num(c[1]) > 0 && fin(num(c[2]))) push({ x: num(c[0]), y: num(c[1]), of: num(c[2]) });
    else if (c.length >= 2 && f && fin(num(c[1]))) push({ x: f[0], y: f[1], of: num(c[1]) });
    else skipped++;
  }
  return { rows, format: 'columns', skipped };
}

/**
 * Показания из текста (файл или вставка): фотоны и ⁶⁰Co — «X; Y; M[; PDD или TMR]» или «XxY; M[; …]»;
 * электроны — «аппликатор; вырезка; z; M» или «аппликатор; z; M». Строки без чисел пропускаются.
 * Возвращает { rows: [строка формы], skipped }.
 */
export function parseReadings(text, kind) {
  const out = [];
  let skipped = 0;
  for (const line of String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const c = cells(line);
    if (kind === 'electron') {
      const n = c.length;
      if (n >= 3 && fin(num(c[n - 1])) && fin(num(c[n - 2]))) {
        out.push({ applicator: c[0], cutout: n >= 4 ? c[1] : '', z: c[n - 2], m: c[n - 1], ref: false });
      } else skipped++;
      continue;
    }
    const f = fieldCell(c[0]);
    if (c.length >= 3 && num(c[0]) > 0 && num(c[1]) > 0 && fin(num(c[2]))) out.push({ x: c[0], y: c[1], m: c[2], conv: c[3] ?? '', ref: false });
    else if (c.length >= 2 && f && fin(num(c[1]))) out.push({ x: String(f[0]), y: String(f[1]), m: c[1], conv: c[2] ?? '', ref: false });
    else skipped++;
  }
  return { rows: out, skipped };
}

// ---------------------------------------------------------------- расчёт
/** Опорная строка: отмеченная или поле 10×10 (электроны — аппликатор 10×10, иначе первая). */
export function refIndex(rows, kind) {
  const marked = rows.findIndex((r) => r.ref);
  if (marked >= 0) return marked;
  if (kind === 'electron') {
    const i = rows.findIndex((r) => /^10\s*[x×хХ*]\s*10$/.test(String(r.applicator ?? '').trim()) && isBlank(r.cutout));
    return i >= 0 ? i : rows.length ? 0 : -1;
  }
  return rows.findIndex((r) => Math.abs(Number(parseNumber(r.x)) - 10) < 0.05 && Math.abs(Number(parseNumber(r.y)) - 10) < 0.05);
}

/**
 * Режим малых полей TRS-483 (только фотоны): small — { det: id из core/trs483.js | 'manual' | '', table: 26 | 27 | null,
 * intOf: Ω промежуточного поля по камере }. Возвращает { on, manual, det, table, intOf }.
 */
export function smallSetup(kind, small) {
  const id = String(small?.det ?? '');
  if (kind !== 'photon' || !id) return { on: false, manual: false, det: null, table: null, intOf: NaN };
  const manual = id === 'manual';
  const det = manual ? null : detector483(id);
  if (!manual && !det) return { on: false, manual: false, det: null, table: null, intOf: NaN };
  const table = small?.table === 26 || small?.table === 27 ? small.table : null;
  return { on: true, manual, det, table, intOf: parseNumber(small?.intOf) };
}

/**
 * Расстояние от источника до точки измерения в долях 100 см — во столько раз поле на глубине больше установленного
 * (размер поля коллиматора задан на 100 см): РИП — (РИП + d)/100, РИО — РИО/100.
 */
export function fieldScale(c = {}) {
  const dist = Number(c.distCm);
  const d = Number(c.depthCm);
  if (!(dist > 0)) return 1;
  return c.setup === 'ssd' ? (dist + (d >= 0 ? d : 0)) / 100 : dist / 100;
}

/**
 * Выходные факторы по показаниям.
 * input — { rows: [{ x, y, m, conv, applicator, cutout, z, ref, fa, fb, kman }] (строки формы — текст), conditions,
 * detectorType, r50, fff, small }. fa, fb — FWHM поля на глубине измерения (поперёк и вдоль), kman — k вручную.
 * Возвращает { rows: [{ key, label, eq, m, conv, ratio, corr, s, sFrom, k, u, kStatus, of, tol, isRef, errors }], ref,
 * messages, ok, small }.
 */
export function computeOf(kind, input = {}) {
  const c = { ...defaultConditions(kind), ...(input.conditions || {}) };
  const msgs = [];
  const add = (level, text) => msgs.push({ level, text });
  const src = (input.rows ?? []).filter((r) => !isBlank(r.m) || !isBlank(r.x) || !isBlank(r.applicator));
  const conv = kind !== 'electron' && (c.toDmax === 'pdd' || c.toDmax === 'tmr') ? c.toDmax : '';
  const chamber = isChamberDetector(input.detectorType);
  const r50 = parseNumber(input.r50);
  const ri = refIndex(src, kind);
  const sm = smallSetup(kind, input.small);
  const scale = fieldScale(c);
  const rows = src.map((r, i) => {
    const errors = [];
    const x = parseNumber(r.x);
    const y = parseNumber(r.y);
    const key = rowKey(kind === 'electron' ? r : { x, y }, kind);
    if (!key) errors.push(kind === 'electron' ? L('нет аппликатора', 'no applicator') : L('нет размера поля', 'no field size'));
    // строка без показания (например, поля из базы, которые сегодня не мерили) — пустая, не ошибка
    const empty = isBlank(r.m);
    const m = meanOf(r.m);
    if (!empty && !(m > 0)) errors.push(L('показание не прочитано', 'reading not understood'));
    if (empty && i === ri) errors.push(L('нет показания', 'no reading'));
    let cv = NaN;
    if (conv && !empty) {
      cv = parseNumber(r.conv);
      if (!(cv > 0)) errors.push(conv === 'pdd' ? L('нет PDD', 'no PDD') : L('нет TMR', 'no TMR'));
      else if (conv === 'pdd' && cv > 100.5) errors.push(L('PDD больше 100 %', 'PDD above 100%'));
      else if (conv === 'tmr' && cv > 1.2) errors.push(L('TMR больше 1,2 — введите долю, не %', 'TMR above 1.2: enter a fraction, not %'));
    }
    const z = parseNumber(r.z);
    if (kind === 'electron' && chamber && !empty && !(z > 0)) errors.push(L('нет глубины z', 'no depth z'));
    const eq = kind === 'electron' ? NaN : equivSquare(x, y);
    // эквивалентный квадрат малого поля (TRS-483, ур. (45)): по FWHM, иначе по установке, спроецированной на глубину
    let s = NaN;
    let sFrom = '';
    let aspect = NaN;
    if (sm.on) {
      const fa = parseNumber(r.fa);
      const fb = parseNumber(r.fb);
      if (!isBlank(r.fa) || !isBlank(r.fb)) {
        if (fa > 0 && fb > 0) {
          s = sclin(fa, fb);
          sFrom = 'fwhm';
          aspect = fa / fb;
        } else if (!empty || i === ri) errors.push(L('FWHM: нужны оба размера', 'FWHM: both sizes needed'));
      } else if (x > 0 && y > 0) {
        s = sclin(x, y) * scale;
        sFrom = 'nominal';
        aspect = x / y;
      }
    }
    const kman = parseNumber(r.kman);
    return { key, empty, label: key ? rowText(key) : '—', x, y, eq, m, conv: cv, z, applicator: String(r.applicator ?? ''), cutout: String(r.cutout ?? ''), isRef: i === ri, errors, ratio: NaN, corr: NaN, s, sFrom, aspect, kman, k: NaN, u: NaN, kStatus: '', kRatio: NaN, of: NaN, tol: ofTol(kind, eq) };
  });
  // повторяющиеся поля
  const seen = new Map();
  for (const r of rows) {
    if (!r.key) continue;
    if (seen.has(r.key)) r.errors.push(L('поле уже есть в таблице', 'field already in the table'));
    else seen.set(r.key, r);
  }
  const ref = ri >= 0 ? rows[ri] : null;
  if (!rows.length || rows.every((r) => r.empty)) return { rows, ref: rows[ri] ?? null, messages: msgs, ok: false, conditions: c };
  if (!ref) {
    add('error', L(kind === 'electron' ? 'Отметьте опорный аппликатор (стандартные условия).' : 'Нет опорного поля 10×10 см: добавьте его или отметьте опорное поле.', kind === 'electron' ? 'Mark the reference applicator (reference conditions).' : 'No 10×10 cm reference field: add it or mark the reference field.'));
    return { rows, ref: null, messages: msgs, ok: false, conditions: c };
  }
  const isTen = (r) => Math.abs(r.x - 10) < 0.05 && Math.abs(r.y - 10) < 0.05;
  const inter = sm.on && !isTen(ref);
  if (sm.on) {
    // поправки детектора k(S_clin) (TRS-483, табл. 26, 27 или вручную)
    if (!sm.manual && !sm.table) add('error', L('Для этой энергии в TRS-483 нет таблицы поправок (только 6 и 10 МВ, табл. 26 и 27): выберите «k вручную» и введите поправки по измерению или расчёту Монте-Карло.', 'TRS-483 has no correction table for this energy (only 6 and 10 MV, Tables 26 and 27): choose “k entered manually” and enter corrections from a measurement or a Monte Carlo calculation.'));
    for (const r of rows) {
      if (r.empty && !r.isRef) continue;
      if (sm.manual) {
        if (r.kman > 0) {
          r.k = r.kman;
          r.kStatus = 'manual';
        } else if (isTen(r)) {
          r.k = 1;
          r.kStatus = 'ok';
        } else r.errors.push(L('нет k', 'no k'));
        continue;
      }
      if (!sm.table) {
        r.errors.push(L('нет k', 'no k'));
        continue;
      }
      const q = k483(sm.det, r.s, sm.table);
      r.kStatus = q.status;
      r.u = q.u;
      if (q.status === 'ok' || q.status === 'large') r.k = q.k;
      else if (q.status === 'small') r.errors.push(L(`детектор не годится для S = ${fmtN(r.s, 2)} см: в TRS-483 его k есть от ${fmtN(q.sMin, 1)} см`, `the detector is not suitable for S = ${fmtN(r.s, 2)} cm: TRS-483 gives its k from ${fmtN(q.sMin, 1)} cm`));
      else if (!r.errors.length) r.errors.push(L('нет размера поля', 'no field size'));
    }
    if (inter && !(sm.intOf > 0)) {
      add('error', L(`Опорное поле — ${ref.label}, не 10×10 см: это метод промежуточного поля. Введите выходной фактор этого поля, измеренный ионизационной камерой относительно 10×10 см (TRS-483, разд. 6.5.3, ур. (48)).`, `The reference field is ${ref.label}, not 10×10 cm: this is the intermediate field method. Enter the output factor of this field measured with an ionization chamber relative to 10×10 cm (TRS-483, Sec. 6.5.3, Eq. (48)).`));
      return { rows, ref, messages: msgs, ok: false, conditions: c, small: sm };
    }
  }
  if (kind !== 'electron' && !isTen(ref) && !inter) {
    add('warn', L('Опорное поле — не 10×10 см: выходные факторы нормированы на другое поле. Стандартное поле TRS-398 Rev.1 — 10×10 см (разд. 5.6.2, 6.7.2).', 'The reference field is not 10×10 cm: the output factors are normalized to another field. The TRS-398 Rev.1 reference field is 10×10 cm (Secs 5.6.2, 6.7.2).'));
  }
  // s_w,air для ионизационной камеры в электронах (табл. 22)
  let swRef = NaN;
  if (kind === 'electron' && chamber) {
    if (!(r50 >= SW_R50_RANGE[0] && r50 <= SW_R50_RANGE[1])) {
      add('error', L(`Для ионизационной камеры нужен R50 пучка ${SW_R50_RANGE[0]}–${SW_R50_RANGE[1]} г/см²: по нему отношение показаний поправляется на изменение s_w,air с глубиной (TRS-398 Rev.1, разд. 7.7.2, табл. 22).`, `An ionization chamber needs the beam R50 within ${SW_R50_RANGE[0]}–${SW_R50_RANGE[1]} g/cm²: it is used to correct the reading ratio for the change of s_w,air with depth (TRS-398 Rev.1, Sec. 7.7.2, Table 22).`));
    } else if (ref.z > 0) swRef = swAirBurns(r50, ref.z);
  }
  for (const r of rows) {
    if (r.empty || r.errors.length || ref.errors.length) continue;
    r.ratio = r.m / ref.m;
    r.corr = 1;
    if (conv) r.corr = ref.conv / r.conv;
    if (kind === 'electron' && chamber) {
      if (!fin(swRef)) continue;
      const y = r.z / r50;
      if (y < SW_Y_RANGE[0] || y > SW_Y_RANGE[1]) r.errors.push(L(`z/R50 = ${fmtN(y, 2)} вне табл. 22`, `z/R50 = ${fmtN(y, 2)} outside Table 22`));
      else r.corr = swAirBurns(r50, r.z) / swRef;
      if (r.errors.length) continue;
    }
    if (sm.on) {
      if (!fin(r.k) || !fin(ref.k)) continue;
      r.kRatio = r.k / ref.k;
      r.of = r.ratio * r.corr * r.kRatio * (inter ? sm.intOf : 1);
      continue;
    }
    r.of = r.ratio * r.corr;
  }
  if (ref.errors.length) add('error', L(`Опорное поле: ${ref.errors.join(', ')}.`, `Reference field: ${ref.errors.join(', ')}.`));
  const bad = rows.filter((r) => r.errors.length && !r.isRef).length;
  if (bad) add('warn', L(`Строк с ошибкой: ${bad} — их выходной фактор не считается.`, `Rows with an error: ${bad}; their output factor is not calculated.`));
  // предупреждения по TRS-398 Rev.1 и MPPG 8.b
  const eqs = rows.filter((r) => !r.empty).map((r) => r.eq).filter(fin);
  if (sm.on) smallMessages(add, rows, ref, sm, c, inter);
  else if (kind !== 'electron' && eqs.some((e) => e < 3 - 1e-9)) {
    add('warn', L('Есть поля меньше 3×3 см (эквивалентный квадрат): это малые поля. Их выходные факторы измеряют по IAEA TRS-483 подходящим детектором с поправкой k для детектора и поля; здесь эта поправка не применяется (AAPM MPPG 8.b, D11; TRS-398 Rev.1, разд. 6.7.2, ссылка [12]).', 'Some fields are below 3×3 cm (equivalent square): these are small fields. Their output factors are measured per IAEA TRS-483 with a suitable detector and the detector- and field-specific correction k, which is not applied here (AAPM MPPG 8.b, D11; TRS-398 Rev.1, Sec. 6.7.2, ref. [12]).'));
  }
  if (kind !== 'electron' && eqs.some((e) => e < 5 - 1e-9)) {
    add('info', L('Поля меньше примерно 5×5 см: перед измерением особенно важно совместить центральную ось пучка и коллиматора с опорной точкой детектора (TRS-398 Rev.1, разд. 6.7.2).', 'Fields below about 5×5 cm: aligning the beam and collimator central axis with the detector reference point is especially important (TRS-398 Rev.1, Sec. 6.7.2).'));
  }
  if (input.fff && chamber && !sm.on) {
    add('warn', L(`Пучок БВФ: показания ионизационной камеры занижены из-за усреднения по объёму, и поправка k_vol зависит от размера поля и глубины. Для выходных факторов БВФ избегайте камер с длинной полостью${fin(input.lengthMm) ? ` (у выбранной — ${fmtN(input.lengthMm)} мм)` : ''} и плоскопараллельных с большим собирающим электродом (TRS-398 Rev.1, разд. 6.7.2, 4.4.3.5).`, `FFF beam: ionization chamber readings are low because of volume averaging, and k_vol depends on the field size and depth. For FFF output factors avoid chambers with a long cavity${fin(input.lengthMm) ? ` (the selected one: ${fmtN(input.lengthMm, 1)} mm)` : ''} and plane-parallel chambers with a large collecting electrode (TRS-398 Rev.1, Secs 6.7.2, 4.4.3.5).`));
  }
  if (kind !== 'electron' && Number(c.wedge) > 0) {
    add('info', L('Клин: детектор должен быть как можно короче в направлении клина — небольшая цилиндрическая камера осью поперёк клина; оси пучка, коллиматора и клина должны совпадать (TRS-398 Rev.1, разд. 5.6.2, 6.7.2).', 'Wedge: the detector should be as short as possible along the wedge direction, a small thimble chamber with its axis across the wedge; the beam, collimator and wedge axes must coincide (TRS-398 Rev.1, Secs 5.6.2, 6.7.2).'));
  }
  if (kind === 'electron') {
    if (chamber) add('info', L('Ионизационная камера: отношение показаний умножено на s_w,air(z поля)/s_w,air(z опорного) по табл. 22 TRS-398 Rev.1 (разд. 7.7.2). Изменение возмущающих поправок с глубиной не учитывается (разд. 7.7.1); у плоскопараллельной камеры эталонного класса оно мало.', 'Ionization chamber: the reading ratio is multiplied by s_w,air(z of the field)/s_w,air(z of the reference) from Table 22 of TRS-398 Rev.1 (Sec. 7.7.2). The change of perturbation factors with depth is not included (Sec. 7.7.1); for a reference-class plane-parallel chamber it is small.'));
    else add('info', L('Диод или алмаз: выходной фактор — отношение показаний (TRS-398 Rev.1, разд. 7.7.2). Твердотельный детектор нужно регулярно сверять с ионизационной камерой (разд. 7.7.1).', 'Diode or diamond: the output factor is the ratio of readings (TRS-398 Rev.1, Sec. 7.7.2). A solid-state detector should be checked regularly against an ionization chamber (Sec. 7.7.1).'));
    add('info', L('Измеряйте каждое поле на его глубине максимума z_max: при малых полях и высоких энергиях она меньше, чем у опорного поля (TRS-398 Rev.1, разд. 7.7.2).', 'Measure each field at its own depth of maximum z_max: for small fields and high energies it is shallower than for the reference field (TRS-398 Rev.1, Sec. 7.7.2).'));
  }
  const ok = rows.some((r) => fin(r.of) && !r.isRef);
  return { rows, ref, messages: msgs, ok, conditions: c, small: sm };
}

/** Замечания режима малых полей TRS-483. */
function smallMessages(add, rows, ref, sm, c, inter) {
  const name = sm.manual ? L('k введены вручную', 'k entered manually') : `${sm.det.name}, ${tableText(sm.table)}`;
  add('info', L(
    `Малые поля по TRS-483: ${name}. Ω = M/M_оп · k(S_clin)${inter ? `/k(S_оп) · Ω_камеры(${ref.label}) — метод промежуточного поля (ур. (48), (49))` : ' (ур. (47))'}; S_clin = √(A·B) по FWHM на глубине измерения (ур. (45)).`,
    `Small fields per TRS-483: ${name}. Ω = M/M_ref · k(S_clin)${inter ? `/k(S_ref) · Ω_chamber(${ref.label}), the intermediate field method (Eqs (48), (49))` : ' (Eq. (47))'}; S_clin = √(A·B) from the FWHM at the measurement depth (Eq. (45)).`,
  ));
  const used = rows.filter((r) => !r.empty || r.isRef);
  const depth = Number(c.depthCm);
  if (!sm.manual && fin(depth) && Math.abs(depth - 10) > 0.05) {
    add('warn', L(`Таблицы 26 и 27 TRS-483 — для глубины 10 см, а измерено на ${fmtN(depth)} см. На меньшей глубине поправки ближе к 1 (прил. II: линейный член ×0,85 на 5 см, ×0,35 на z_max); табличные k здесь — с дополнительной неопределённостью.`, `TRS-483 Tables 26 and 27 are for a depth of 10 cm, while the measurement is at ${fmtN(depth)} cm. At shallower depths the corrections are closer to 1 (App. II: linear term ×0.85 at 5 cm, ×0.35 at z_max); the tabulated k carry an extra uncertainty here.`));
  }
  const nominal = used.filter((r) => r.sFrom === 'nominal' && fin(r.s) && r.s < 3 - 1e-9);
  if (nominal.length) {
    add('warn', L(`Полей меньше 3 см без FWHM: ${nominal.length}. Для них S_clin взят по установке коллиматора, спроецированной на глубину; у малых полей МЛК дозиметрическая ширина (FWHM профиля на глубине измерения) заметно отличается от установки — введите FWHM поперёк и вдоль (TRS-483, разд. 6.5.2).`, `Fields below 3 cm without FWHM: ${nominal.length}. Their S_clin uses the collimator setting projected to the depth; for small MLC fields the dosimetric width (profile FWHM at the measurement depth) differs noticeably from the setting: enter the FWHM across and along (TRS-483, Sec. 6.5.2).`));
  }
  const odd = used.filter((r) => fin(r.aspect) && (r.aspect <= 0.7 || r.aspect >= 1.4));
  if (odd.length) {
    add('warn', L(`Поля с отношением сторон вне 0,7–1,4: ${odd.map((r) => r.label).join(', ')}. Для них √(A·B) хуже представляет поле, и неопределённость k больше, чем в табл. 37 (TRS-483, разд. 6.5.2).`, `Fields with an aspect ratio outside 0.7–1.4: ${odd.map((r) => r.label).join(', ')}. √(A·B) represents them less well, and the k uncertainty is larger than in Table 37 (TRS-483, Sec. 6.5.2).`));
  }
  const big = used.filter((r) => r.kStatus === 'large' && !r.isRef && fin(r.s) && r.s > 10 + 1e-9);
  if (big.length && sm.det && sm.det.type !== 'chamber') {
    add('info', L('Поля больше 10 см: поправки TRS-483 для них нет (k = 1), а показания твердотельного детектора в больших полях завышены. Большие поля измеряйте ионизационной камерой.', 'Fields above 10 cm: TRS-483 gives no correction (k = 1), and a solid-state detector over-responds in large fields. Measure large fields with an ionization chamber.'));
  }
  add('info', L('Измеряйте опорное поле до и после малых полей (дрейф выхода), подходите к размеру поля МЛК с одной стороны или усредняйте подход сверху и снизу (гистерезис), центрируйте детектор по профилям (TRS-483, разд. 6.2, 6.5.4).', 'Measure the reference field before and after the small fields (output drift), approach the MLC field size from one side or average the approaches from above and below (hysteresis), centre the detector by the profiles (TRS-483, Secs 6.2, 6.5.4).'));
}

// ---------------------------------------------------------------- база и сравнение
/** Базовые таблицы пучка: { ключ: база }. */
export const ofBasesOf = (j, beamId) => beamOf(j, beamId)?.beam.ofBase ?? {};
export const ofBaseOf = (j, beamId, key) => ofBasesOf(j, beamId)[key] ?? null;
/** Прежние базы пучка, от новых к старым; key — только этого ключа. */
export const ofBaseHistory = (j, beamId, key = '') =>
  (beamOf(j, beamId)?.beam.ofBaseHistory ?? []).filter((x) => !key || x.key === key).slice().sort((a, b) => String(b.setAt).localeCompare(String(a.setAt)));

/**
 * Сравнение выходных факторов с базой: по каждому полю (по ключу строки) — Ω базы, отличие (Ω/Ω_база − 1)·100 % и
 * допуск. Возвращает { rows: [{ key, of, base, dev, tol, status }], maxAbs, nOut, nCompared }.
 */
export function compareOf(rows, base, kind) {
  const map = new Map((base?.rows ?? []).map((r) => [r.key, r]));
  const out = (rows ?? []).filter((r) => r.key).map((r) => {
    const b = map.get(r.key);
    const bv = Number(b?.of);
    const dev = fin(r.of) && bv > 0 ? (r.of / bv - 1) * 100 : NaN;
    const tol = ofTol(kind, kind === 'electron' ? NaN : equivSquare(r.x ?? parseFloat(r.key), r.y ?? parseFloat(String(r.key).split('x')[1])));
    const status = r.isRef ? 'ref' : !fin(dev) ? 'none' : Math.abs(dev) <= tol + 1e-9 ? 'ok' : 'out';
    return { key: r.key, of: r.of, base: bv > 0 ? bv : NaN, dev, tol, status };
  });
  const cmp = out.filter((r) => r.status === 'ok' || r.status === 'out');
  const maxAbs = cmp.length ? cmp.reduce((m, r) => (Math.abs(r.dev) > Math.abs(m) ? r.dev : m), 0) : NaN;
  return { rows: out, maxAbs, nOut: cmp.filter((r) => r.status === 'out').length, nCompared: cmp.length };
}

const cleanNum = (v) => (fin(v) ? Math.round(v * 1e6) / 1e6 : null);

/** Проверки до записи. */
function checkBeam(j, beamId, input, today) {
  const found = beamOf(j, beamId);
  if (!found) return L('Выберите пучок журнала.', 'Select a journal beam.');
  if (!OF_KINDS.includes(beamKind(found.beam))) return L('Выходные факторы — для пучков ⁶⁰Co, фотонов и электронов.', 'Output factors are for ⁶⁰Co, photon and electron beams.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? ''))) return L('Укажите дату измерения.', 'Enter the measurement date.');
  if (today && input.date > today) return L('Дата измерения — в будущем.', 'The measurement date is in the future.');
  return '';
}

/**
 * Поставить (или заменить) базовую таблицу выходных факторов пучка для ключа.
 * input — { key, date, reason, source: 'tps' | 'meas', tps, notes, staff, conditions, rows: [{ key, x, y, applicator, cutout, of }] }.
 * Прежняя база того же ключа уходит в историю пучка. Возвращает { journal, base, replaced } или { error }.
 */
export function setOfBase(j, beamId, input, { today = '' } = {}) {
  const err = checkBeam(j, beamId, input, today);
  if (err) return { error: err };
  const rows = (input.rows ?? []).filter((r) => r.key && Number(r.of) > 0);
  if (!rows.length) return { error: L('В таблице нет ни одного выходного фактора.', 'The table has no output factors.') };
  const found = beamOf(j, beamId);
  const key = String(input.key || '');
  if (!key) return { error: L('Не заданы условия таблицы.', 'The table conditions are not set.') };
  const old = found.beam.ofBase?.[key] ?? null;
  if (old && !BASE_REASONS[input.reason]) return { error: L('Укажите причину замены базовой таблицы.', 'Give the reason for replacing the baseline table.') };
  const setAt = new Date().toISOString();
  const base = {
    key,
    setAt,
    date: input.date,
    reason: BASE_REASONS[input.reason] ? input.reason : 'commissioning',
    source: input.source === 'tps' ? 'tps' : 'meas',
    tps: String(input.tps ?? ''),
    notes: String(input.notes ?? ''),
    staff: String(input.staff ?? ''),
    detector: String(input.detector ?? ''),
    conditions: input.conditions ?? {},
    rows: rows.map((r) => ({ key: r.key, of: cleanNum(Number(r.of)) })).sort((a, b) => rowOrder(a.key, b.key)),
  };
  const history = [...(found.beam.ofBaseHistory ?? [])];
  if (old) history.push({ ...old, replacedAt: setAt, replacedBy: base.reason });
  const machines = j.machines.map((m) =>
    m.id !== found.machine.id ? m : { ...m, beams: m.beams.map((b) => (b.id !== beamId ? b : { ...b, ofBase: { ...(b.ofBase || {}), [key]: base }, ofBaseHistory: history })) },
  );
  return { journal: { ...j, machines }, base, replaced: !!old };
}

/** Удалить базовую таблицу (ошибочную): в историю не уходит. Возвращает { journal } или { error }. */
export function removeOfBase(j, beamId, key) {
  const found = beamOf(j, beamId);
  if (!found?.beam.ofBase?.[key]) return { error: L('У пучка нет такой базовой таблицы.', 'The beam has no such baseline table.') };
  const machines = j.machines.map((m) =>
    m.id !== found.machine.id
      ? m
      : {
          ...m,
          beams: m.beams.map((b) => {
            if (b.id !== beamId) return b;
            const { [key]: _gone, ...rest } = b.ofBase;
            return { ...b, ofBase: rest };
          }),
        },
  );
  return { journal: { ...j, machines } };
}

/**
 * Записать измерение (выходные факторы полей и отличие от базы своего ключа). Тот же пучок, ключ и дата — запись
 * заменяется. input — { key, date, staff, notes, detector, detectorType, r50, conditions, result (computeOf) }.
 * Возвращает { journal, record, replaced } или { error }.
 */
export function recordOfCheck(j, beamId, input, { today = '' } = {}) {
  const err = checkBeam(j, beamId, input, today);
  if (err) return { error: err };
  const res = input.result;
  if (!res?.ok) return { error: L('Сначала введите показания: опорное поле и хотя бы одно другое.', 'Enter the readings first: the reference field and at least one other.') };
  const found = beamOf(j, beamId);
  const kind = beamKind(found.beam);
  const key = String(input.key || '');
  const base = found.beam.ofBase?.[key] ?? null;
  if (!base) return { error: L('Для этих условий у пучка ещё нет базовой таблицы: вставьте таблицу из системы планирования или сделайте это измерение базой.', 'The beam has no baseline table for these conditions yet: paste the table from the planning system or make this measurement the baseline.') };
  const cmp = compareOf(res.rows, base, kind);
  const byKey = new Map(cmp.rows.map((r) => [r.key, r]));
  const list = j.ofChecks ?? [];
  const old = list.find((x) => x.beamId === beamId && x.key === key && x.date === input.date);
  const record = {
    id: old?.id ?? uid('of'),
    key,
    machineId: found.machine.id,
    beamId,
    date: input.date,
    staff: String(input.staff ?? ''),
    notes: String(input.notes ?? ''),
    detector: String(input.detector ?? ''),
    detectorType: String(input.detectorType ?? ''),
    ...(res.small?.on ? { small: { det: res.small.manual ? 'manual' : res.small.det.id, table: res.small.table, intOf: res.ref && !(Math.abs(res.ref.x - 10) < 0.05 && Math.abs(res.ref.y - 10) < 0.05) ? cleanNum(res.small.intOf) : null } } : {}),
    r50: kind === 'electron' ? cleanNum(parseNumber(input.r50)) : null,
    conditions: input.conditions ?? {},
    rows: res.rows.filter((r) => r.key && fin(r.of)).map((r) => {
      const c = byKey.get(r.key);
      return {
        key: r.key,
        ref: r.isRef,
        m: cleanNum(r.m),
        conv: cleanNum(r.conv),
        z: kind === 'electron' ? cleanNum(r.z) : null,
        corr: cleanNum(r.corr),
        ...(fin(r.k) ? { s: cleanNum(r.s), sFrom: r.sFrom, k: cleanNum(r.k) } : {}),
        of: cleanNum(r.of),
        base: cleanNum(c?.base),
        dev: cleanNum(c?.dev),
        tol: c?.tol ?? ofTol(kind, r.eq),
      };
    }),
    summary: { maxAbs: cleanNum(cmp.maxAbs), nOut: cmp.nOut, nCompared: cmp.nCompared, baseSetAt: base.setAt, baseDate: base.date },
    saved: new Date().toISOString(),
  };
  const ofChecks = [...list.filter((x) => x !== old), record].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { journal: { ...j, ofChecks }, record, replaced: !!old };
}

export const removeOfCheck = (j, id) => ({ ...j, ofChecks: (j.ofChecks ?? []).filter((x) => x.id !== id) });

/** Ключи пучка: базы, прежние базы и измерения. */
export function ofKeys(j, beamId) {
  const keys = new Set([
    ...Object.keys(ofBasesOf(j, beamId)),
    ...ofBaseHistory(j, beamId).map((h) => h.key),
    ...(j.ofChecks ?? []).filter((x) => x.beamId === beamId).map((x) => x.key),
  ].filter(Boolean));
  return [...keys].sort();
}

/** Записи пучка по ключу, от старых к новым. */
export const ofRecords = (j, beamId, key) => (j.ofChecks ?? []).filter((x) => x.beamId === beamId && x.key === key);

/**
 * Ряды для тренда по ключу: по полю — отличие от базы по датам; базы (текущая и прежние) — точки с нулём.
 * @returns {{ fields: string[], series: Array<{ field, tol, points: Array<{ date, dev, of, status, baseSetAt }> }> }}
 */
export function ofSeries(j, beamId, key) {
  const found = beamOf(j, beamId);
  if (!found) return null;
  const kind = beamKind(found.beam);
  const cur = found.beam.ofBase?.[key];
  const bases = [...ofBaseHistory(j, beamId, key), ...(cur ? [cur] : [])];
  const recs = ofRecords(j, beamId, key);
  const fields = new Set();
  for (const r of recs) for (const x of r.rows ?? []) if (!x.ref) fields.add(x.key);
  const series = [...fields].sort(rowOrder).map((field) => {
    const pts = [];
    for (const b of bases) if ((b.rows ?? []).some((x) => x.key === field)) pts.push({ date: b.date, dev: 0, of: (b.rows.find((x) => x.key === field) || {}).of, status: 'base', baseSetAt: b.setAt, reason: b.reason, source: b.source });
    for (const r of recs) {
      const x = (r.rows ?? []).find((y) => y.key === field);
      if (!x) continue;
      const dev = x.dev == null ? NaN : Number(x.dev);
      const tol = x.tol ?? ofTol(kind, NaN);
      pts.push({ date: r.date, dev, of: x.of, status: !fin(dev) ? 'other' : Math.abs(dev) <= tol + 1e-9 ? 'ok' : 'out', recordId: r.id, baseSetAt: r.summary?.baseSetAt ?? '' });
    }
    pts.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.status === 'base' ? -1 : 1));
    const tol = (recs.flatMap((r) => r.rows ?? []).find((y) => y.key === field) || {}).tol ?? ofTol(kind, NaN);
    return { field, tol, points: pts };
  });
  return { kind, key, fields: series.map((s) => s.field), series };
}

/** Строки формы из базы (поля базы без показаний) — чтобы измерить те же поля. */
export function formRowsFromBase(base, kind) {
  return (base?.rows ?? []).map((r) => {
    if (kind === 'electron') {
      const [a, c = ''] = r.key.slice(1).split('@c');
      return { applicator: a.replace(/x/g, '×'), cutout: c, z: '', m: '', ref: false };
    }
    const [x, y] = r.key.split('x');
    return { x: x.replace('.', ','), y: y.replace('.', ','), m: '', conv: '', ref: false };
  });
}
