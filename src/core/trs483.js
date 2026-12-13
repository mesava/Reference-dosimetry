// Малые поля фотонов по IAEA TRS-483 (2017) — ссылка [12] TRS-398 Rev.1 (разд. 6.7.2): поправочные коэффициенты детекторов
// к выходным факторам малых полей, сформированных МЛК (или конусом), на ускорителях 6 МВ и 10 МВ со сглаживающим
// фильтром и без него (СВФ и БВФ), и эквивалентный квадрат малого поля.
//
// Выходной фактор поля f_clin относительно опорного поля 10×10 см (TRS-483, разд. 6.5.3, ур. (47), «msr» → «ref»):
//   Ω = M(f_clin)/M(f_ref) · k,  k = k^{f_clin,f_ref}_{Q_clin,Q_ref}(S_clin) — табл. 26 (6 МВ) или табл. 27 (10 МВ),
//   глубина 10 см в воде; в k уже входит усреднение по объёму детектора.
// Метод промежуточного поля (ур. (48), (49)): малые поля — малым детектором относительно промежуточного поля f_int
// (например, 4×4 см), а Ω(f_int) — ионизационной камерой (её k для f_int принимается равным 1):
//   Ω = M_det(f_clin)/M_det(f_int) · k_det(S_clin)/k_det(S_int) · Ω_IC(f_int).
// Эквивалентный квадрат малого поля (разд. 6.5.2, ур. (45)): S_clin = √(A·B), где A и B — дозиметрические ширины поля
// (FWHM профилей поперёк и вдоль) на глубине измерения; это равенство площадей, а не правило рассеяния 2AB/(A+B) для
// широких полей. Вне 0,7 < A/B < 1,4 неопределённость k больше табличной.
// Таблицы не содержат значений k вне ±5 % (разд. 6.1.1.1): детектор не применяется к таким полям, экстраполяция
// таблиц не допускается. Значения между узлами — линейная интерполяция по S; на S = 10 см k = 1 по определению
// (нормировка ур. (62)). Для полей больше 10 см поправка не применяется.
// Неопределённость k (стандартная, k = 1) — табл. 37 по группам детекторов (данные 6 МВ, табл. 26).
// Энергии, кроме 6 и 10 МВ, в TRS-483 не представлены (прил. II): для них k не подставляется.
import { L } from './i18n.js';

/** Узлы таблиц 26 и 27: эквивалентный квадрат малого поля S_clin, см. */
export const S_GRID = [8.0, 6.0, 4.0, 3.0, 2.5, 2.0, 1.5, 1.2, 1.0, 0.8, 0.6, 0.5, 0.4];

/** Группы детекторов табл. 37 (неопределённость k). */
export const U_GROUPS = ['unshielded', 'shielded', 'miniIC', 'microIC', 'natDiamond', 'liquidIC'];

// Табл. 37: относительная стандартная неопределённость k, %, по S (узлы 0,4 … 8,0 см); null — значения нет.
const U_S = [0.4, 0.5, 0.6, 0.8, 1.0, 1.2, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0, 8.0];
const U37 = {
  unshielded: [0.9, 0.8, 0.7, 0.6, 0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.4, 0.3, 0.3, 0.3, 0.3],
  shielded: [null, null, 1.3, 0.9, 0.7, 0.6, 0.6, 0.5, 0.4, 0.4, 0.4, 0.4, 0.3, 0.3, 0.2],
  miniIC: [null, null, null, 3.4, 2.5, 1.8, 1.2, 0.7, 0.5, 0.4, 0.4, 0.4, 0.4, 0.3, 0.3],
  microIC: [null, 3.2, 2.5, 1.6, 1.1, 0.8, 0.6, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.3, 0.3],
  natDiamond: [2.9, 2.2, 1.7, 1.1, 0.7, 0.6, 0.4, 0.4, 0.4, 0.4, 0.5, 0.5, 0.5, 0.4, 0.3],
  liquidIC: [2.2, 1.7, 1.4, 1.0, 0.9, 0.9, 0.8, 0.8, 0.7, 0.6, 0.6, 0.5, 0.4, 0.4, 0.2],
};

/**
 * Детекторы табл. 26 и 27: k по узлам S_GRID (от 8 см к 0,4 см; null — «—», k вне ±5 %).
 * type — вид детектора листа (chamber | diode | diamond | other), group — группа табл. 37, chamberIds — модели камер
 * из core/chambers.js, которые соответствуют строке таблицы (для подстановки по камере из «Оборудования»).
 */
export const DETECTORS_483 = [
  // ионизационные камеры (одинаковы в табл. 26 и 27, кроме CC01)
  { id: 'A14SL', name: 'Exradin A14SL micro Shonka slimline', type: 'chamber', group: 'microIC', k6: [1.000, 1.000, 1.000, 1.000, 1.000, 1.002, 1.010, 1.027, null, null, null, null, null] },
  { id: 'A16', name: 'Exradin A16 micro', type: 'chamber', group: 'microIC', k6: [1.000, 1.000, 1.000, 1.000, 1.001, 1.003, 1.008, 1.017, 1.027, 1.043, null, null, null] },
  { id: 'CC01', name: 'IBA/Wellhöfer CC01', type: 'chamber', group: 'microIC', k6: [1.002, 1.004, 1.007, 1.008, 1.008, 1.009, 1.011, 1.013, 1.018, 1.027, 1.047, null, null], k10: [1.001, 1.003, 1.004, 1.005, 1.005, 1.006, 1.007, 1.009, 1.014, 1.023, 1.043, null, null] },
  { id: 'CC04', name: 'IBA/Wellhöfer CC04', type: 'chamber', group: 'miniIC', k6: [1.000, 1.000, 1.000, 1.000, 1.000, 1.002, 1.009, 1.022, 1.041, null, null, null, null] },
  { id: 'CC13', name: 'IBA/Wellhöfer CC13/IC10/IC15', type: 'chamber', group: 'miniIC', chamberIds: ['CC13', 'IC10'], k6: [1.000, 1.000, 1.000, 1.001, 1.002, 1.009, 1.030, null, null, null, null, null, null] },
  { id: 'PTW31002', name: 'PTW 31002 Flexible', type: 'chamber', group: 'miniIC', k6: [1.000, 1.000, 1.001, 1.004, 1.009, 1.023, null, null, null, null, null, null, null] },
  { id: 'PTW31010', name: 'PTW 31010 Semiflex', type: 'chamber', group: 'miniIC', chamberIds: ['PTW31010'], k6: [1.000, 1.000, 1.000, 1.001, 1.002, 1.008, 1.025, null, null, null, null, null, null] },
  { id: 'PTW31014', name: 'PTW 31014 PinPoint', type: 'chamber', group: 'microIC', k6: [1.000, 1.000, 1.000, 1.002, 1.004, 1.009, 1.023, 1.041, null, null, null, null, null] },
  { id: 'PTW31016', name: 'PTW 31016 PinPoint 3D', type: 'chamber', group: 'microIC', chamberIds: ['PTW31016'], k6: [1.000, 1.000, 1.000, 1.001, 1.001, 1.004, 1.013, 1.025, 1.039, null, null, null, null] },
  // твердотельные детекторы реального времени
  { id: 'PFD3G', name: 'IBA PFD3G shielded diode', type: 'diode', group: 'shielded', k6: [1.000, 1.000, 0.998, 0.995, 0.992, 0.986, 0.976, 0.968, 0.961, 0.952, null, null, null] },
  { id: 'EFD3G', name: 'IBA EFD3G unshielded diode', type: 'diode', group: 'unshielded', k6: [1.005, 1.009, 1.014, 1.016, 1.016, 1.015, 1.012, 1.008, 1.004, 0.998, 0.988, 0.983, 0.976], k10: [1.003, 1.005, 1.008, 1.009, 1.009, 1.008, 1.005, 1.000, 0.996, 0.989, 0.980, 0.974, 0.967] },
  { id: 'SFD', name: 'IBA SFD unshielded diode (stereotactic)', type: 'diode', group: 'unshielded', k6: [1.008, 1.017, 1.025, 1.029, 1.031, 1.032, 1.030, 1.025, 1.018, 1.007, 0.990, 0.978, 0.963], k10: [1.005, 1.010, 1.015, 1.018, 1.018, 1.018, 1.015, 1.010, 1.003, 0.992, 0.974, 0.962, null] },
  { id: 'PTW60008', name: 'PTW 60008 shielded diode', type: 'diode', group: 'shielded', k6: [1.000, 1.000, 1.000, 0.998, 0.995, 0.990, 0.977, 0.962, null, null, null, null, null] },
  { id: 'PTW60012', name: 'PTW 60012 unshielded diode', type: 'diode', group: 'unshielded', k6: [1.005, 1.010, 1.015, 1.017, 1.017, 1.016, 1.010, 1.003, 0.996, 0.985, 0.970, 0.960, null], k10: [1.003, 1.006, 1.009, 1.010, 1.010, 1.008, 1.002, 0.994, 0.986, 0.976, 0.960, 0.951, null] },
  { id: 'PTW60016', name: 'PTW 60016 shielded diode', type: 'diode', group: 'shielded', k6: [1.000, 1.000, 0.999, 0.995, 0.991, 0.984, 0.970, 0.956, null, null, null, null, null] },
  { id: 'PTW60017', name: 'PTW 60017 unshielded diode', type: 'diode', group: 'unshielded', k6: [1.004, 1.007, 1.010, 1.011, 1.011, 1.008, 1.002, 0.994, 0.986, 0.976, 0.961, 0.952, null], k10: [1.002, 1.004, 1.006, 1.006, 1.005, 1.003, 0.996, 0.988, 0.980, 0.969, 0.954, null, null] },
  { id: 'PTW60018', name: 'PTW 60018 unshielded diode (stereotactic)', type: 'diode', group: 'unshielded', k6: [1.004, 1.007, 1.010, 1.011, 1.009, 1.006, 0.998, 0.990, 0.983, 0.973, 0.960, 0.952, null], k10: [1.002, 1.004, 1.006, 1.006, 1.004, 1.000, 0.992, 0.984, 0.976, 0.966, 0.953, null, null] },
  { id: 'PTW60003', name: 'PTW 60003 natural diamond', type: 'diamond', group: 'natDiamond', k6: [1.000, 1.000, 1.000, 1.000, 1.000, 1.000, 1.000, 1.001, 1.003, 1.009, 1.026, 1.045, null] },
  { id: 'PTW60019', name: 'PTW 60019 CVD diamond (microDiamond)', type: 'diamond', group: 'unshielded', k6: [1.000, 1.000, 1.000, 1.000, 0.999, 0.997, 0.993, 0.989, 0.984, 0.977, 0.968, 0.962, 0.955] },
  { id: 'PTW31018', name: 'PTW 31018 liquid ion chamber (microLion)', type: 'chamber', group: 'liquidIC', k6: [0.997, 0.994, 0.991, 0.989, 0.988, 0.988, 0.987, 0.987, 0.987, 0.990, 0.999, 1.011, 1.033], k10: [0.998, 0.996, 0.994, 0.994, 0.993, 0.993, 0.992, 0.992, 0.993, 0.995, 1.005, 1.017, 1.039] },
  { id: 'EDGE', name: 'Sun Nuclear EDGE Detector', type: 'diode', group: 'shielded', k6: [1.000, 1.000, 1.000, 0.999, 0.998, 0.994, 0.986, 0.976, 0.966, 0.951, null, null, null] },
  { id: 'W1', name: 'Standard Imaging W1 plastic scintillator', type: 'other', group: '', k6: S_GRID.map(() => 1.000) },
];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** Детектор по id (или null). */
export const detector483 = (id) => DETECTORS_483.find((d) => d.id === id) ?? null;

/** Строка табл. 26/27 для модели камеры из core/chambers.js (или null). */
export const detectorForChamber = (chamberId) => DETECTORS_483.find((d) => (d.chamberIds ?? []).includes(chamberId)) ?? null;

/**
 * Таблица TRS-483 по номинальной энергии фотонов, МВ: 26 (6 МВ) или 27 (10 МВ), СВФ и БВФ; иначе null.
 * Допуск ±1 МВ — на подпись пучка (например, «6X», «6 FFF», «10 МВ БВФ»).
 */
export function tableFor(energyMV) {
  const e = Number(energyMV);
  if (!fin(e)) return null;
  if (Math.abs(e - 6) <= 1) return 26;
  if (Math.abs(e - 10) <= 1) return 27;
  return null;
}

/** Значения k детектора по узлам S_GRID для таблицы 26 или 27. */
export function kRow(det, table) {
  const d = typeof det === 'string' ? detector483(det) : det;
  if (!d) return null;
  if (table === 27) return d.k10 ?? d.k6; // в табл. 27 у камер (кроме CC01) и части детекторов — те же числа, что в табл. 26
  if (table === 26) return d.k6;
  return null;
}

/** Эквивалентный квадрат малого поля S_clin = √(A·B), см (TRS-483, ур. (45)); A, B — FWHM на глубине измерения. */
export function sclin(a, b) {
  const x = Number(a);
  const y = Number(b);
  return x > 0 && y > 0 ? Math.sqrt(x * y) : NaN;
}

/** Круглое поле радиусом r по уровню 50 %: S_clin = r·√π ≈ 1,77·r (ур. (46)). */
export const sclinCircle = (r) => (Number(r) > 0 ? Number(r) * Math.sqrt(Math.PI) : NaN);

/** Узлы с 10 см (k = 1 по нормировке), по возрастанию S: [[S, k], …] без «—». */
function nodes(row) {
  const pts = S_GRID.map((s, i) => [s, row[i]]).filter(([, k]) => fin(k));
  pts.push([10, 1]);
  return pts.sort((a, b) => a[0] - b[0]);
}

/**
 * Поправка k^{f_clin,f_ref}_{Q_clin,Q_ref} детектора для поля S, см (опорное поле 10×10 см, глубина 10 см).
 * Возвращает { k, u, status, sMin }: status 'ok' — из таблицы (линейная интерполяция по S); 'large' — S > 10 см,
 * поправка не применяется (k = 1); 'small' — S меньше наименьшего табличного поля детектора (k вне ±5 % или нет данных,
 * экстраполяция не допускается); 'nodata' — нет детектора, таблицы или S.
 */
export function k483(det, s, table) {
  const row = kRow(det, table);
  const S = Number(s);
  if (!row || !fin(S) || S <= 0) return { k: NaN, u: NaN, status: 'nodata', sMin: NaN };
  const pts = nodes(row);
  const sMin = pts[0][0];
  if (S > 10 + 1e-9) return { k: 1, u: NaN, status: 'large', sMin };
  if (S < sMin - 1e-9) return { k: NaN, u: NaN, status: 'small', sMin };
  let k = pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [s0, k0] = pts[i];
    const [s1, k1] = pts[i + 1];
    if (S >= s0 - 1e-9 && S <= s1 + 1e-9) {
      k = k0 + ((k1 - k0) * (S - s0)) / (s1 - s0);
      break;
    }
  }
  const d = typeof det === 'string' ? detector483(det) : det;
  return { k, u: uK(d?.group, S), status: 'ok', sMin };
}

/** Стандартная неопределённость k, % (табл. 37; линейно между узлами, выше 8 см — как на 8 см); NaN — нет значения. */
export function uK(group, s) {
  const col = U37[group];
  const S = Number(s);
  if (!col || !fin(S)) return NaN;
  if (S >= U_S[U_S.length - 1]) return col[col.length - 1];
  for (let i = 0; i < U_S.length - 1; i++) {
    if (S >= U_S[i] - 1e-9 && S <= U_S[i + 1] + 1e-9) {
      const a = col[i];
      const b = col[i + 1];
      if (!fin(a) || !fin(b)) return S >= U_S[i + 1] - 1e-9 && fin(b) ? b : NaN;
      return a + ((b - a) * (S - U_S[i])) / (U_S[i + 1] - U_S[i]);
    }
  }
  return NaN;
}

/** Подпись таблицы: «TRS-483, табл. 26 (6 МВ)». */
export const tableText = (t) => (t === 26 ? L('TRS-483, табл. 26 (6 МВ)', 'TRS-483, Table 26 (6 MV)') : t === 27 ? L('TRS-483, табл. 27 (10 МВ)', 'TRS-483, Table 27 (10 MV)') : '');

/** Подпись группы табл. 37. */
export function groupText(g) {
  return {
    unshielded: L('неэкранированные диоды и микроалмаз PTW 60019', 'unshielded diodes and the PTW 60019 microDiamond'),
    shielded: L('экранированные диоды', 'shielded diodes'),
    miniIC: L('миникамеры', 'mini ionization chambers'),
    microIC: L('микрокамеры', 'micro ionization chambers'),
    natDiamond: L('природный алмаз PTW 60003', 'PTW 60003 natural diamond'),
    liquidIC: L('жидкостная камера PTW 31018', 'PTW 31018 liquid ion chamber'),
  }[g] ?? '';
}
