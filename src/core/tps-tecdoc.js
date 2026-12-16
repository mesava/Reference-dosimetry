// Раздел «Система планирования», клинические тесты IAEA TECDOC-1583 (с 0.96.0): восемь дозиметрических случаев и
// проверка контура — формы для любого фантома.
//
// Источник: IAEA TECDOC-1583 «Commissioning of Radiotherapy Treatment Planning Systems: Testing for Typical External
// Beam Treatment Techniques» (2008):
//  • прил. A — случаи на фантоме CIRS 002LFC: геометрия (табл. A.2, A.4, A.6, A.8, A.10, A.12, A.14, A.16), точки и
//    критерии согласия (табл. A.3, A.5, A.7, A.9, A.11, A.13, A.15, A.17), сводка (табл. A.18);
//  • формула A.1: Error [%] = 100·(Dcal − Dmeas)/Dmeas,ref, где Dmeas,ref — измеренная доза в опорной точке случая;
//    у нескольких полей — в опорной точке того же поля (для суммы — сумма в опорной точке);
//  • МЕ: «Calculate with RTPS MU/time needed to deliver 2 Gy to the reference point… Perform manual MU/time calculation
//    and compare» (п. 2 и 4 инструкций каждого случая) — числа допуска нет;
//  • прил. A, случай 1 (контур): расстояния A–E, «The deviation should be about 1-2 mm»; случай 2 (КТ → ОЭП, ±0,02) —
//    тест 6.1 MPPG 5.b на листе «Сравнение в точках»;
//  • разд. 2.3, прил. C: «the user can apply any phantom that is compliant to the requirements of IAEA TRS-430… the tests
//    conditions and selection of measurement points should be adjusted to the geometry of the selected phantom».
// Расхождения сводки A.18 с таблицами случаев (берём таблицы случаев, расхождение — в подсказке): случай 4, точки 6 и 10 —
// критерии полей 270° и 180° переставлены; случай 5, точка 2 — A.11: 2 %, A.18: 3 %; случай 6, точка 7 — A.13: 4 %,
// A.18: 5 %. Суммы полей (Σ) критерия в TECDOC не имеют — справочно или свой допуск.
import { L } from './i18n.js';
import { recordTpsCheck } from './tps.js';
import { parseNumber } from './units.js';

const fin = Number.isFinite;
const num = (v) => (typeof v === 'number' ? v : parseNumber(v));
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

export const TECDOC_PHANTOM = 'CIRS 002LFC';
/** Сумма полей. */
export const SUM = 'S';

const F = (id, size, gantry, coll, extra = '') => ({ id, size, gantry, coll, extra });
/**
 * Случаи прил. A. fields — поля (у одного поля — одна строка без метки); points — [{ pt, tol: { поле: критерий, % } }],
 * ref — опорная точка; iso — где изоцентр; trs — какие тесты TRS-430 закрывает случай.
 */
export const TECDOC_CASES = [
  {
    id: '1', title: () => L('Опорные условия по данным КТ', 'Reference conditions based on CT data'), table: 'A.2, A.3',
    setup: () => L('РИП = РИО 100 см (⁶⁰Co — 80 см), центр отверстия 5 на пересечении лазеров', 'SSD = SAD 100 cm (⁶⁰Co 80 cm), centre of hole 5 at the laser intersection'),
    fields: [F('F1', '10×10', 0, 0, '')], ref: '3',
    points: [{ pt: '1', tol: { F1: 2 } }, { pt: '3', tol: { F1: 2 } }, { pt: '5', tol: { F1: 2 } }, { pt: '9', tol: { F1: 4 } }, { pt: '10', tol: { F1: 3 } }],
    trs: () => L('фотоны 1, МЕ 1', 'photon test 1, MU test 1'),
  },
  {
    id: '2', title: () => L('Косое падение, недостаток рассеяния, тангенциальное поле', 'Oblique incidence, lack of scattering, tangential field'), table: 'A.4, A.5',
    setup: () => L('РИО, изоцентр в центре отверстия 1; клин 45° (или наибольший)', 'SAD, isocentre at the centre of hole 1; 45° wedge (or the largest)'),
    fields: [F('F1', L('15×10 справа-слева', '15×10 RL'), 90, L('0 или по клину', '0 or by wedge'), L('клин 45°', '45° wedge'))], ref: '1',
    points: [{ pt: '1', tol: { F1: 3 } }],
    trs: () => L('фотоны 7, 10, МЕ 2', 'photon tests 7, 10, MU test 2'),
  },
  {
    id: '3', title: () => L('Значительное перекрытие углов поля', 'Significant blocking of the field corners'), table: 'A.6, A.7',
    setup: () => L('РИП = РИО; поле 14×14 под коллиматором 45° сформировано блоками или МЛК в 10×10', 'SSD = SAD; 14×14 field at collimator 45° shaped to 10×10 with blocks or MLC'),
    fields: [F('F1', L('14×14 → 10×10', '14×14 → 10×10'), 0, 45, L('блоки или МЛК', 'blocks or MLC'))], ref: '3',
    points: [{ pt: '3', tol: { F1: 3 } }],
    trs: () => L('фотоны 1, 3, МЕ 4', 'photon tests 1, 3, MU test 4'),
  },
  {
    id: '4', title: () => L('Четырёхпольная «коробка»', 'Four field box'), table: 'A.8, A.9',
    setup: () => L('РИО, изоцентр в центре отверстия 5', 'SAD, isocentre at the centre of hole 5'),
    fields: [F('F1', L('15×10 спереди', '15×10 Ant'), 0, 0), F('F2', L('15×8 слева', '15×8 LL'), 90, 0), F('F3', L('15×8 справа', '15×8 RL'), 270, 0), F('F4', L('15×10 сзади', '15×10 Post'), 180, 0)], ref: '5',
    points: [{ pt: '5', tol: { F1: 2, F2: 3, F3: 3, F4: 3 } }, { pt: '6', tol: { F1: 4, F2: 3, F3: 3, F4: 4 } }, { pt: '10', tol: { F1: 3, F2: 4, F3: 4, F4: 3 } }],
    trs: () => L('клинический тест 1', 'clinical test 1'),
  },
  {
    id: '5', title: () => L('Автоматический отступ и фигурное поле (лёгкое)', 'Automatic expansion and customized blocking (lung)'), table: 'A.10, A.11',
    setup: () => L('РИО; цилиндр ⌀ 8 см, длина 8 см с центром в точке 2, отступ 1 см во все стороны, поле по нему блоком или МЛК', 'SAD; cylinder ⌀ 8 cm, 8 cm long centred at point 2, 1 cm margin in all directions, field conformed with block or MLC'),
    fields: [F('F1', L('по отступу', 'by the expansion'), 0, 45, L('блок или МЛК', 'block or MLC'))], ref: '2',
    points: [{ pt: '2', tol: { F1: 2 } }, { pt: '7', tol: { F1: 4 } }],
    trs: () => L('пучки 8, фотоны 13, МЕ 6, клинический 4', 'beam test 8, photon test 13, MU test 6, clinical test 4'),
  },
  {
    id: '6', title: () => L('Косое падение, неправильное поле, перекрыт центр поля', 'Oblique incidence, irregular field, blocked field centre'), table: 'A.12, A.13',
    setup: () => L('РИО, изоцентр в центре отверстия 5; поле 20×10, из него блоком или МЛК вырезано 6×12 — L-образное поле', 'SAD, isocentre at the centre of hole 5; 20×10 field with a 6×12 part blocked by block or MLC: L-shaped field'),
    fields: [F('F1', L('L-образное, 10×20', 'L-shaped, 10×20'), 45, 90, L('блок или МЛК', 'block or MLC'))], ref: '3',
    points: [{ pt: '3', tol: { F1: 3 } }, { pt: '7', tol: { F1: 4 } }, { pt: '10', tol: { F1: 5 } }],
    trs: () => L('МЕ 4', 'MU test 4'),
  },
  {
    id: '7', title: () => L('Три поля: два клиновых, асимметричные', 'Three fields: two wedge-paired, asymmetric collimation'), table: 'A.14, A.15',
    setup: () => L('РИО, изоцентр в центре отверстия 3; веса полей равны; клин 30° (физический или виртуальный)', 'SAD, isocentre at the centre of hole 3; equal weights; 30° wedge (physical or soft)'),
    fields: [F('F1', '10×12', 0, 0), F('F2', L('10×6 асимм.', '10×6 asym.'), 90, L('по клину', 'by wedge'), L('клин 30°', '30° wedge')), F('F3', L('10×6 асимм.', '10×6 asym.'), 270, L('по клину', 'by wedge'), L('клин 30°', '30° wedge'))], ref: '5',
    points: [{ pt: '5', tol: { F1: 2, F2: 4, F3: 4 } }],
    trs: () => L('МЕ 3, клинический 3', 'MU test 3, clinical test 3'),
  },
  {
    id: '8', title: () => L('Некомпланарные поля, поворот стола и коллиматора', 'Non-coplanar beams, couch and collimator rotation'), table: 'A.16, A.17',
    setup: () => L('РИО, изоцентр в центре отверстия 5; веса полей равны', 'SAD, isocentre at the centre of hole 5; equal weights'),
    fields: [F('F1', L('4×16 слева', '4×16 LL'), 90, 330), F('F2', L('4×16 справа', '4×16 RL'), 270, 30), F('F3', '4×4', 30, 0, L('стол 270°', 'couch 270°'))], ref: '5',
    points: [{ pt: '5', tol: { F1: 3, F2: 3, F3: 3 } }],
    trs: () => L('пучки 6, 12, клинический 6', 'beam tests 6, 12, clinical test 6'),
  },
];
export const tecdocCase = (id) => TECDOC_CASES.find((c) => c.id === String(id)) ?? null;
/** Тест реестра для случая: T1…T8; проверка контура — TA1. */
export const tecdocTestId = (caseId) => (caseId === 'A1' ? 'TA1' : `T${caseId}`);

/** Расстояния контура (прил. A, случай 1, рис. A.1) и критерий, мм. */
export const CONTOUR_DIMS = [
  { id: 'A', name: () => L('A — передне-задний размер', 'A — AP diameter') },
  { id: 'B', name: () => L('B — поперечный размер', 'B — LL diameter') },
  { id: 'C', name: () => L('C — поперечник отверстия 10', 'C — RL diameter of hole 10') },
  { id: 'D', name: () => L('D — высота лёгкого через центры отверстий 6 и 7', 'D — lung height through the centres of holes 6 and 7') },
  { id: 'E', name: () => L('E — ширина лёгкого на уровне центра отверстия 5', 'E — lung width at the level of the centre of hole 5') },
];
export const CONTOUR_TOL = 2;

/** Строки формы по умолчанию для случая: точка × поле (+ сумма у нескольких полей), критерии TECDOC. */
export function defaultRows(c) {
  const multi = c.fields.length > 1;
  const rows = [];
  for (const p of c.points) {
    for (const f of c.fields) rows.push({ pt: p.pt, field: f.id, tol: p.tol[f.id] ?? null, calc: '', meas: '' });
    if (multi) rows.push({ pt: p.pt, field: SUM, tol: null, calc: '', meas: '' });
  }
  return rows;
}

/**
 * Сравнение по формуле A.1. rows [{ pt, field, tol, calc, meas }], ref — метка опорной точки. Отклонение строки — от
 * измеренной дозы в опорной точке того же поля (Σ — от суммы в опорной точке). Возвращает строки с dev и ok и итог:
 * status 'pass' | 'out' | 'notol' (есть отклонения, но ни у одной нет критерия) | 'none'.
 */
export function compareTecdoc(rows, ref) {
  const refKey = String(ref ?? '').trim();
  const refMeas = {};
  for (const r of rows ?? []) {
    if (String(r.pt ?? '').trim() === refKey && fin(num(r.meas)) && num(r.meas) > 0) refMeas[r.field] = num(r.meas);
  }
  const out = (rows ?? []).map((r) => {
    const calc = num(r.calc);
    const meas = num(r.meas);
    const tol = num(r.tol);
    const base = refMeas[r.field];
    const has = fin(calc) && fin(meas);
    const dev = has && fin(base) ? (100 * (calc - meas)) / base : NaN;
    return {
      pt: String(r.pt ?? '').trim(),
      field: String(r.field ?? ''),
      calc,
      meas,
      tol: fin(tol) && tol > 0 ? tol : null,
      dev,
      ok: fin(dev) && fin(tol) && tol > 0 ? Math.abs(dev) <= tol + 1e-9 : null,
      error: has && !fin(base) ? L('нет измерения в опорной точке этого поля', 'no measurement at the reference point of this field') : '',
    };
  });
  const done = out.filter((r) => fin(r.dev));
  const judged = done.filter((r) => r.ok !== null);
  const n = done.length;
  const nOut = judged.filter((r) => !r.ok).length;
  const status = !n ? 'none' : !judged.length ? 'notol' : nOut ? 'out' : 'pass';
  const devs = done.map((r) => r.dev);
  const mean = n ? devs.reduce((a, b) => a + b, 0) / n : NaN;
  const sd = n > 1 ? Math.sqrt(devs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return { rows: out, n, nOut, status, mean, sd, maxAbs: n ? Math.max(...devs.map(Math.abs)) : NaN, refMeas };
}

/** МЕ системы против независимого расчёта (п. 2 и 4 инструкций), % от независимого; допуск — свой (TECDOC числа не даёт). */
export function compareMu(list, tol = NaN) {
  const t = num(tol);
  return (list ?? []).map((m) => {
    const tps = num(m.tps);
    const man = num(m.manual);
    const dev = fin(tps) && fin(man) && man > 0 ? (100 * (tps - man)) / man : NaN;
    return { field: String(m.field ?? ''), tps, manual: man, dev, ok: fin(dev) && fin(t) && t > 0 ? Math.abs(dev) <= t + 1e-9 : null };
  });
}

/** Проверка контура: [{ id, nominal, measured }] в мм, критерий CONTOUR_TOL (или свой). */
export function compareContour(list, tol = CONTOUR_TOL) {
  const t = fin(num(tol)) && num(tol) > 0 ? num(tol) : CONTOUR_TOL;
  const rows = (list ?? []).map((r) => {
    const nominal = num(r.nominal);
    const measured = num(r.measured);
    const dev = fin(nominal) && fin(measured) ? measured - nominal : NaN;
    return { id: String(r.id ?? ''), nominal, measured, dev, ok: fin(dev) ? Math.abs(dev) <= t + 1e-9 : null };
  });
  const done = rows.filter((r) => fin(r.dev));
  const nOut = done.filter((r) => !r.ok).length;
  return { rows, n: done.length, nOut, tol: t, status: !done.length ? 'none' : nOut ? 'out' : 'pass', maxAbs: done.length ? Math.max(...done.map((r) => Math.abs(r.dev))) : NaN };
}

/**
 * Запись случая в журнал (тест T1…T8 или TA1): input { tpsId, algId, beamId, date, staff, notes, verdict, caseId,
 * phantom, ref, rows, mu, muTol, contour, contourTol, method }. Своя запись на каждый фантом (ключ — название фантома).
 */
export function recordTecdocCheck(j, input, opts = {}) {
  const phantom = String(input.phantom ?? '').trim();
  if (!phantom) return { error: L('Укажите фантом (например, CIRS 002LFC).', 'Enter the phantom (e.g. CIRS 002LFC).') };
  const caseId = String(input.caseId ?? '');
  const meta = { key: phantom.toLowerCase(), phantom, caseId };
  if (caseId === 'A1') {
    const res = compareContour(input.contour, input.contourTol);
    if (!res.n) return { error: L('Введите хотя бы одно расстояние: по образцу и по контуру.', 'Enter at least one distance: master copy and contour.') };
    const rows = res.rows.filter((r) => fin(r.dev)).map((r) => ({ label: r.id, region: 'dist', calc: round(r.measured, 2), meas: round(r.nominal, 2), dev: round(r.dev, 2), tol: res.tol }));
    const summary = { status: res.status, n: res.n, regions: [{ region: 'dist', n: res.n, mean: null, sd: null, delta: null, maxAbs: round(res.maxAbs, 2), nOut: res.nOut, tol: res.tol }] };
    return recordTpsCheck(j, { ...input, test: 'TA1', _tecdoc: { res: summary, rows, meta: { ...meta, method: String(input.method ?? '') } } }, opts);
  }
  const c = tecdocCase(caseId);
  if (!c) return { error: L('Выберите случай TECDOC-1583.', 'Select a TECDOC-1583 case.') };
  const ref = String(input.ref ?? '').trim();
  if (!ref) return { error: L('Укажите опорную точку.', 'Enter the reference point.') };
  const res = compareTecdoc(input.rows, ref);
  const errRow = res.rows.find((r) => r.error);
  if (errRow) return { error: L(`Точка ${errRow.pt}: ${errRow.error}.`, `Point ${errRow.pt}: ${errRow.error}.`) };
  if (!res.n) return { error: L('Введите хотя бы одну точку: расчёт СП и измерение, включая опорную.', 'Enter at least one point: TPS calculation and measurement, including the reference point.') };
  const mu = compareMu(input.mu, input.muTol).filter((m) => fin(m.dev));
  const muOut = mu.some((m) => m.ok === false);
  const status = res.status === 'out' || muOut ? 'out' : res.status;
  const rows = res.rows.filter((r) => fin(r.dev)).map((r) => ({ label: r.field === SUM ? `${r.pt} · Σ` : c.fields.length > 1 ? `${r.pt} · ${r.field}` : r.pt, region: 'tecdoc', pt: r.pt, field: r.field, calc: round(r.calc, 6), meas: round(r.meas, 6), dev: round(r.dev), tol: r.tol }));
  const summary = { status, n: res.n, regions: [{ region: 'tecdoc', n: res.n, mean: round(res.mean), sd: round(res.sd), delta: null, maxAbs: round(res.maxAbs), nOut: res.nOut, tol: null }] };
  const muTol = num(input.muTol);
  return recordTpsCheck(j, { ...input, test: tecdocTestId(caseId), _tecdoc: { res: summary, rows, meta: { ...meta, ref, refMeas: Object.fromEntries(Object.entries(res.refMeas).map(([k, v]) => [k, round(v, 6)])), mu: mu.map((m) => ({ field: m.field, tps: round(m.tps, 2), manual: round(m.manual, 2), dev: round(m.dev, 2) })), muTol: fin(muTol) && muTol > 0 ? muTol : null } } }, opts);
}

/** Последняя запись каждого случая для алгоритма и пучка (сводка как табл. A.18). */
export function tecdocSummary(j, { tpsId, algId, beamId }) {
  const list = (j.tpsChecks ?? []).filter((c) => c.tpsId === tpsId && c.algId === algId && c.beamId === beamId && c.tecdoc);
  const last = {};
  for (const c of list) {
    const k = c.tecdoc.caseId;
    if (!last[k] || String(c.date) >= String(last[k].date)) last[k] = c;
  }
  return last;
}
