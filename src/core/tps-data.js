// Раздел «Система планирования»: справочные данные (системы, алгоритмы, области сравнения, тесты AAPM MPPG 5.b) и
// нормализация записей журнала (j.tpsSystems, j.tpsChecks). Отдельно от core/tps.js, чтобы core/journal.js мог
// нормализовать журнал без циклического импорта. Источники — в заголовке core/tps.js.
import { L } from './i18n.js';

const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const MPPG = 'AAPM MPPG 5.b (Geurts et al. 2022)';
export const TRS430 = 'IAEA TRS-430 (2004)';
export const TECDOC = 'IAEA TECDOC-1583 (2008)';

/** Системы планирования. */
export const PRODUCTS = {
  monaco: { name: 'Monaco', vendor: 'Elekta' },
  eclipse: { name: 'Eclipse', vendor: 'Varian' },
  other: { name: '', vendor: '' },
};
export const productText = (p) => (p === 'other' || !PRODUCTS[p] ? L('другая', 'other') : `${PRODUCTS[p].name} (${PRODUCTS[p].vendor})`);

/**
 * Алгоритмы расчёта дозы: kinds — для каких пучков; hetero — годится ли для расчёта в неоднородной среде (MPPG 5.b,
 * разд. 6.2, рек. 1: в лёгком нужны C/S, CC, MC или GBBS; PB и алгоритмы с поправками — неприемлемы).
 */
export const ALGORITHMS = {
  xvmc: { name: () => L('Монте-Карло XVMC', 'Monte Carlo XVMC'), kinds: ['photon', 'electron'], hetero: true },
  cc: { name: () => 'Collapsed Cone', kinds: ['photon'], hetero: true },
  pb: { name: () => 'Pencil Beam', kinds: ['photon', 'electron'], hetero: false },
  aaa: { name: () => 'AAA', kinds: ['photon'], hetero: true },
  axb: { name: () => 'Acuros XB', kinds: ['photon'], hetero: true },
  emc: { name: () => 'eMC', kinds: ['electron'], hetero: true },
  other: { name: () => L('другой', 'other'), kinds: ['photon', 'electron'], hetero: true },
};
export const algoText = (a) => (a?.algo === 'other' && String(a.name ?? '').trim() ? String(a.name).trim() : ALGORITHMS[a?.algo]?.name() ?? '—');

/**
 * Области сравнения: как считается отклонение и в чём допуск.
 *  local — % от измеренной дозы в той же точке (TRS-430, ур. 6);
 *  norm  — % от дозы нормировки (на оси или максимум поля): хвост за краем поля (MPPG 5.b, табл. 6), электроны
 *          (разд. 8.2: «percentages are of the central ray normalization dose»);
 *  dta   — расстояние до совпадения, мм: разница положений одной изодозы (полутень);
 *  abs   — абсолютная разница величины (электронная плотность относительно воды).
 */
export const REGIONS = {
  high1: { how: 'local', unit: '%', name: () => L('высокая доза, изменён один параметр', 'high dose, one parameter changed') },
  highN: { how: 'local', unit: '%', name: () => L('высокая доза, изменено несколько параметров', 'high dose, several parameters changed') },
  pen: { how: 'dta', unit: 'mm', name: () => L('полутень: расстояние до совпадения', 'penumbra: distance to agreement') },
  tail: { how: 'norm', unit: '%', name: () => L('хвост до 5 см за краем поля (% от дозы в поле)', 'tail up to 5 cm outside the field (% of in-field dose)') },
  local: { how: 'local', unit: '%', name: () => L('доза в точке', 'point dose') },
  enorm: { how: 'norm', unit: '%', name: () => L('доза (% от дозы нормировки на оси)', 'dose (% of the central-axis normalization dose)') },
  edta: { how: 'dta', unit: 'mm', name: () => L('расстояние до совпадения', 'distance to agreement') },
  red: { how: 'abs', unit: '', name: () => L('электронная плотность относительно воды', 'electron density relative to water') },
  // IMRT/VMAT (с 0.94.0): камера в плане — % от предписанной дозы (MPPG 5.b, табл. 9); доза нормировки — предписанная
  rxLow: { how: 'norm', unit: '%', name: () => L('мишень, малый градиент (% от предписанной дозы)', 'target, low gradient (% of prescribed dose)') },
  rxHigh: { how: 'norm', unit: '%', name: () => L('высокий градиент, органы риска (% от предписанной дозы)', 'high gradient, organs at risk (% of prescribed dose)') },
};

const T = (id, kind, mode, title, regions, ref, extra = {}) => ({ id, kind, mode, title, regions, ref, ...extra });
/**
 * Тесты MPPG 5.b. mode: 'points' — сравнение в точках (и кривые — core/tps-curves.js); 'plan' — проверка плана IMRT/VMAT:
 * камера в точках от предписанной дозы и γ-анализ распределения (core/tps-plan.js, с 0.94.0); 'judge' — итог физика с
 * описанием (у прежних записей 7.1–7.5).
 * regions — { область: допуск по источнику } (null — источник числа не даёт, допуск задаёт физик).
 */
export const TESTS = [
  T('5.1', 'photon', 'points', () => L('Доза на МЕ в условиях калибровки', 'Dose per MU under calibration conditions'), { local: 0.5 }, () => L(`${MPPG}, табл. 4`, `${MPPG}, Table 4`), { prefill: 'cal', unit: () => L('сГр/МЕ', 'cGy/MU') }),
  T('5.2', 'photon', 'points', () => L('Модуль моделирования и модуль планирования дают одну дозу', 'Physics module and planning module give the same dose'), { local: null }, () => L(`${MPPG}, табл. 4`, `${MPPG}, Table 4`)),
  T('5.3', 'photon', 'points', () => L('Выборочная сверка с данными ввода в работу (PDD, выходные факторы, профили)', 'Spot checks against commissioning data (PDD, output factors, off-axis factors)'), { local: 2 }, () => L(`${MPPG}, табл. 4`, `${MPPG}, Table 4`)),
  T('5.4', 'photon', 'points', () => L('Малые статические поля МЛК (не СРХ)', 'Small static MLC-shaped fields (non-SRS)'), { high1: 2, highN: 5, pen: 2, tail: 3 }, () => L(`${MPPG}, табл. 5, 6`, `${MPPG}, Tables 5, 6`)),
  T('5.5', 'photon', 'points', () => L('Пропускание МЛК, перекрытие лепестков, выходной фактор', 'MLC transmission, leaf overtravel, output factor effects'), { high1: 2, highN: 5, pen: 2, tail: 3 }, () => L(`${MPPG}, табл. 5, 6`, `${MPPG}, Tables 5, 6`)),
  T('5.6', 'photon', 'points', () => L('Вне оси, включая первичный коллиматор', 'Off-axis modelling including the primary collimator'), { high1: 2, highN: 5, pen: 2, tail: 3 }, () => L(`${MPPG}, табл. 5, 6`, `${MPPG}, Tables 5, 6`)),
  T('5.7', 'photon', 'points', () => L('Расходимость поля и глубинная доза при другом РИП', 'Field divergence and depth dose with SSD'), { high1: 2, highN: 5, pen: 2, tail: 3 }, () => L(`${MPPG}, табл. 5, 6`, `${MPPG}, Tables 5, 6`)),
  T('5.8', 'photon', 'points', () => L('Косое падение на поверхность', 'Oblique surface incidence'), { high1: 2, highN: 5, pen: 2, tail: 3 }, () => L(`${MPPG}, табл. 5, 6`, `${MPPG}, Tables 5, 6`)),
  T('5.9', 'photon', 'points', () => L('Динамический (виртуальный) клин', 'Nonphysical wedge fluence modifiers'), { high1: 2, highN: 5, pen: 2, tail: 3 }, () => L(`${MPPG}, табл. 5, 6`, `${MPPG}, Tables 5, 6`)),
  T('6.1', 'photon', 'points', () => L('Электронная плотность по КТ против известной', 'TPS-reported electron density against known values'), { red: 0.02 }, () => L(`${MPPG}, табл. 7; ${TECDOC}, прил. A, случай 2`, `${MPPG}, Table 7; ${TECDOC}, App. A, case 2`)),
  T('6.2', 'photon', 'points', () => L('Доза за лёгочной неоднородностью', 'Heterogeneity correction distal to lung'), { local: 3 }, () => L(`${MPPG}, табл. 7, разд. 6.2`, `${MPPG}, Table 7, Sec. 6.2`), { hetero: true }),
  T('7.1', 'photon', 'points', () => L('PDD малого поля (< 2×2 см)', 'Small-field PDD (< 2×2 cm)'), { high1: null }, () => L(`${MPPG}, табл. 8, разд. 7.1 (числа допуска нет)`, `${MPPG}, Table 8, Sec. 7.1 (no tolerance figure)`)),
  T('7.2', 'photon', 'points', () => L('Выход малых полей МЛК', 'Output of small MLC-defined fields'), { local: 2 }, () => L(`${MPPG}, табл. 8, разд. 7.2, рек. 3`, `${MPPG}, Table 8, Sec. 7.2, rec. 3`)),
  T('7.3', 'photon', 'plan', () => L('Тесты TG-119 (голова-шея, C-образная мишень)', 'TG-119 tests (head and neck, C-shape)'), { rxLow: 2, rxHigh: 3 }, () => L(`${MPPG}, табл. 8, 9, разд. 7.2, рек. 5, 6`, `${MPPG}, Tables 8, 9, Sec. 7.2, recs 5, 6`), { plans: 2, gamma: true }),
  T('7.4', 'photon', 'plan', () => L('Клинические планы (не меньше двух)', 'Clinical tests (at least two plans)'), { rxLow: 2, rxHigh: 3 }, () => L(`${MPPG}, табл. 8, 9, разд. 7.2, рек. 5, 6`, `${MPPG}, Tables 8, 9, Sec. 7.2, recs 5, 6`), { plans: 2, gamma: true }),
  T('7.5', 'photon', 'plan', () => L('Внешняя проверка (антропоморфный фантом)', 'External review (anthropomorphic phantom)'), { rxLow: 5 }, () => L(`${MPPG}, табл. 8, 9, разд. 7.2, рек. 7`, `${MPPG}, Tables 8, 9, Sec. 7.2, rec. 7`), { plans: 2, e2e: true }),
  // плановый контроль (с 0.95.0): пересчёт опорных планов после обновления СП и ежегодно — 1 %/1 мм к опорному расчёту
  T('9.1', 'any', 'routine', () => L('Плановый контроль: пересчёт опорных планов (ежегодно и после обновления)', 'Routine QA: recalculation of reference plans (annually and after upgrades)'), {}, () => L(`${MPPG}, разд. 9, 9.1, рек. 5; ${TECDOC}, прил. D, QC Test 8, 9`, `${MPPG}, Sec. 9, 9.1, rec. 5; ${TECDOC}, App. D, QC Tests 8, 9`)),
  // клинические случаи IAEA TECDOC-1583, прил. A (с 0.96.0): лист «TECDOC-1583», в реестр MPPG 5.b не входят
  T('TA1', 'photon', 'tecdoc', () => L('TECDOC: контур фантома (расстояния A–E)', 'TECDOC: phantom contour (distances A–E)'), {}, () => L(`${TECDOC}, прил. A, случай 1 (анатомический), табл. A.1`, `${TECDOC}, App. A, case 1 (anatomical), Table A.1`), { set: 'tecdoc' }),
  ...['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => T(`T${n}`, 'photon', 'tecdoc', () => L(`TECDOC: случай ${n}`, `TECDOC: case ${n}`), {}, () => L(`${TECDOC}, прил. A, случай ${n}`, `${TECDOC}, App. A, case ${n}`), { set: 'tecdoc' })),
  T('8.1', 'electron', 'points', () => L('Доза на МЕ в условиях калибровки', 'Dose per MU under calibration conditions'), { local: 0.5 }, () => L(`${MPPG}, табл. 10`, `${MPPG}, Table 10`), { prefill: 'cal', unit: () => L('сГр/МЕ', 'cGy/MU') }),
  T('8.2', 'electron', 'points', () => L('Фигурные вырезки при обычном и увеличенном РИП', 'Custom cutouts at standard and extended SSD'), { enorm: 3, edta: 3 }, () => L(`${MPPG}, табл. 10, разд. 8.2`, `${MPPG}, Table 10, Sec. 8.2`)),
  T('8.3', 'electron', 'points', () => L('Неровная поверхность и косое падение', 'Surface irregularities and obliquity'), { enorm: 5 }, () => L(`${MPPG}, табл. 10, разд. 8.2`, `${MPPG}, Table 10, Sec. 8.2`)),
  T('8.4', 'electron', 'points', () => L('Неоднородность', 'Inhomogeneity test'), { local: 7 }, () => L(`${MPPG}, табл. 10`, `${MPPG}, Table 10`)),
];
export const testOf = (id) => TESTS.find((t) => t.id === id) ?? null;
/** Тесты MPPG 5.b вида пучка; kind 'any' — общие (плановый контроль) — в конце. Случаи TECDOC-1583 — только с tecdoc. */
export const testsFor = (kind, { tecdoc = false } = {}) => [...TESTS.filter((t) => t.kind === kind), ...TESTS.filter((t) => t.kind === 'any')].filter((t) => (t.set === 'tecdoc') === tecdoc);

export const TPS_DEFAULTS = { id: '', name: '', product: 'monaco', version: '', since: '', notes: '', retired: '', algorithms: [], beams: [], na: {}, curves: [], report: {}, matched: {} };
export const ALG_DEFAULTS = { id: '', algo: 'xvmc', name: '', version: '', grid: '', notes: '' };

/** Нормализация списка систем из файла журнала. */
export function normalizeTpsSystems(list) {
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => {
      const s = { ...TPS_DEFAULTS, ...x, id: x.id || newId('tps') };
      s.product = s.product in PRODUCTS ? s.product : 'other';
      s.algorithms = (Array.isArray(x.algorithms) ? x.algorithms : []).filter((a) => a && typeof a === 'object').map((a) => ({ ...ALG_DEFAULTS, ...a, id: a.id || newId('alg'), algo: a.algo in ALGORITHMS ? a.algo : 'other' }));
      s.beams = (Array.isArray(x.beams) ? x.beams : []).filter((id) => typeof id === 'string');
      // кривые расчёта, сохранённые у системы (с 0.93.1, core/tps-curves.js)
      s.curves = (Array.isArray(x.curves) ? x.curves : []).filter((c) => c && typeof c === 'object' && Array.isArray(c.curve) && ['pdd', 'x', 'y'].includes(c.axis)).map((c) => ({ ...c, id: c.id || newId('tcv'), version: String(c.version ?? ''), key: String(c.key ?? ''), calcId: String(c.calcId ?? ''), software: String(c.software ?? '') }));
      // отчёт о вводе в работу (с 0.97.0, core/tps-report.js): объект как есть, нормализуется при чтении
      s.report = x.report && typeof x.report === 'object' && !Array.isArray(x.report) ? x.report : {};
      // смэтченные ускорители (с 0.98.0): { id аппарата: id аппарата-образца } — одна модель пучков в СП на оба
      s.matched = x.matched && typeof x.matched === 'object' && !Array.isArray(x.matched) ? Object.fromEntries(Object.entries(x.matched).filter(([k, v]) => typeof v === 'string' && v && v !== k)) : {};
      s.na = x.na && typeof x.na === 'object' && !Array.isArray(x.na) ? Object.fromEntries(Object.entries(x.na).map(([k, v]) => [k, String(v ?? '')])) : {};
      for (const k of ['name', 'version', 'since', 'notes', 'retired']) s[k] = String(s[k] ?? '');
      return s;
    });
}

/** Нормализация проверок из файла журнала. */
export function normalizeTpsChecks(list) {
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({ ...x, id: x.id || newId('tc'), rows: (Array.isArray(x.rows) ? x.rows : []).filter((r) => r && typeof r === 'object'), tol: x.tol && typeof x.tol === 'object' ? { ...x.tol } : {}, summary: { ...(x.summary || {}) } }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.saved ?? '').localeCompare(String(b.saved ?? '')));
}

