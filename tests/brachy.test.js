// Брахитерапия: сверка ядра с таблицами и примерами TRS-492, DGMP-Bericht 13, руководства PTW 9193, Ubrich 2012/2014,
// Azhari 2012 и с обезличенными числами из сертификатов камеры и источников пользователя.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HALF_LIVES,
  DAYS_PER_YEAR,
  KSM_TABLE,
  KSM_SOURCES,
  UBRICH_KGES_DGMP,
  PHANTOM_CO60_LITERATURE,
  PTW_MANUAL_FACTORS,
  PHANTOM_KZP_IR,
  DOSE_SOURCES,
  UBRICH_KTOT_DW1,
  GL_TABLE,
  GL_R_IR,
  GL_R_CO,
  STABILITY_TOL,
  PHANTOM_DOSE_RATE_FACTOR,
} from '../src/core/brachy-data.js';
import {
  kDec,
  halfLifeDays,
  dateOnlyDecayError,
  parseDateTime,
  certificateToU,
  apparentActivityGBq,
  compareCertificate,
  readingToAmps,
  ksWell,
  isTwTn33004,
  kLeak,
  ksmLookup,
  wellStrength,
  crossCalibrate,
  phantomKzp,
  phantomFactor,
  phantomReading,
  phantomStrength,
  phantomOwnFactor,
  applicatorKaSteel,
  geometryLine,
  tg43Transverse,
  sweetSpot,
  wellRepeatability,
  responseAt,
  strengthAt,
  timeForStrength,
  decayDates,
  geometryLineAt,
  interpTable,
} from '../src/core/brachy.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);
const rel = (a, b, tolRel, msg) => near(a / b, 1, tolRel, msg);
const DAY = 86400000;

test('TRS-492, табл. 3: периоды полураспада; годы — по 365,242198 сут', () => {
  assert.equal(HALF_LIVES['Ir-192'].days, 73.827);
  assert.equal(HALF_LIVES['Co-60'].days, 1925.21);
  assert.equal(HALF_LIVES['I-125'].days, 59.388);
  assert.equal(HALF_LIVES['Pd-103'].days, 16.991);
  assert.equal(HALF_LIVES['Cs-131'].days, 9.689);
  near(HALF_LIVES['Cs-137'].days, 30.05 * 365.242198, 1e-9);
  near(HALF_LIVES['Sr-90'].days, 28.8 * 365.242198, 1e-9);
  assert.equal(DAYS_PER_YEAR, 365.242198);
  assert.equal(halfLifeDays('Ir-192').days, 73.827);
  assert.deepEqual(halfLifeDays('Ir-192', 73.83), { days: 73.83, own: true });
  assert.ok(halfLifeDays('Xx-1').error);
  assert.ok(halfLifeDays('Ir-192', 0).error);
});

test('TRS-492, ур. (8)–(9): k_dec = 2^((t_meas − t_ref)/t½)', () => {
  const t0 = Date.UTC(2026, 0, 1);
  assert.equal(kDec(t0, t0, 73.827), 1);
  near(kDec(t0 + 73.827 * DAY, t0, 73.827), 2, 1e-12, 'через один период');
  near(kDec(t0, t0 + 73.827 * DAY, 73.827), 0.5, 1e-12, 'на будущее время');
  // дата без времени: принято 00:00, сутки дают для ¹⁹²Ir до 0,94 %
  near(dateOnlyDecayError(73.827) * 100, 0.939, 0.001);
});

test('Сертификат ⁶⁰Co (Co0.A86): таблица распада производителя воспроизводится до 0,01 ГБк', () => {
  // кажущаяся активность 82,66 ГБк на дату сертификата; таблица — на 00:00 первого числа месяца
  const t0 = parseDateTime('2021-10-27').ms;
  const points = [
    ['01.11.2021', 82.51],
    ['01.06.2024', 58.76],
    ['01.11.2026', 42.76],
    ['01.01.2027', 41.83],
  ];
  for (const half of [1925.21, 1925.3]) {
    for (const [d, a] of points) {
      const t = parseDateTime(d).ms;
      near(82.66 / kDec(t, t0, half), a, 0.005, `${d}, t½ = ${half}`);
    }
  }
  // ОМВК 25,29 мГр/ч и Γ_δ = 306 мкГр·м²·ч⁻¹·ГБк⁻¹ → 82,66 ГБк
  const s = certificateToU({ value: 25.29, unit: 'mGy/h' });
  assert.equal(s.U, 25290);
  rel(apparentActivityGBq(s.U, 306), 82.66, 5e-4);
  rel(certificateToU({ value: 82.66, unit: 'GBq', gamma: 306, gammaUnit: 'uGy·m2/(h·GBq)' }).U, 25290, 5e-4);
});

test('Паспорт ¹⁹²Ir: керма 1,79·10⁻⁵ Гр/с на 1 м → 64,44 мГр/ч; распад к дате активности → 535,5 ГБк (паспорт: 537)', () => {
  const s = certificateToU({ value: 1.79e-5, unit: 'Gy/s' });
  near(s.U / 1000, 64.44, 1e-9);
  const tK = parseDateTime('09.10.26 11:00 GMT+3');
  const tA = parseDateTime('20.10.26 8:00 GMT+3');
  assert.ok(tK.zoneGiven && !tK.dateOnly);
  const U = s.U / kDec(tA.ms, tK.ms, 73.827);
  near(U / 1000, 58.185, 0.001);
  // Γ = 30,18 аГр·м²·с⁻¹·Бк⁻¹ = 108,648 мкГр·м²·ч⁻¹·ГБк⁻¹
  const g = certificateToU({ value: 1, unit: 'GBq', gamma: 30.18, gammaUnit: 'aGy·m2/(s·Bq)' }).U;
  near(g, 108.648, 1e-9);
  const A = apparentActivityGBq(U, g);
  near(A, 535.5, 0.1);
  assert.ok(Math.abs(A / 537 - 1) < 0.005, 'расхождение с паспортом — округление, меньше 0,5 %');
  // единицы: 1 Ки = 37 ГБк; 1 U = 1 мкГр/ч на 1 м
  near(certificateToU({ value: 1, unit: 'Ci', gamma: 108.648, gammaUnit: 'uGy·m2/(h·GBq)' }).U, 37 * 108.648, 1e-9);
  assert.equal(certificateToU({ value: 40000, unit: 'U' }).U, 40000);
  assert.ok(certificateToU({ value: 537, unit: 'GBq' }).error, 'активность без Γ');
  assert.ok(certificateToU({ value: 1, unit: 'кг' }).error);
});

test('Дата и время: форматы, часовой пояс, дата без времени', () => {
  const ref = Date.UTC(2026, 9, 20, 5, 0);
  assert.equal(parseDateTime('20.10.26 8:00 GMT+3').ms, ref);
  assert.equal(parseDateTime('20.10.2026 08:00 МСК').ms, ref);
  assert.equal(parseDateTime('2026-10-20T08:00:00+03:00').ms, ref);
  assert.equal(parseDateTime('2026-10-20 05:00 UTC').ms, ref);
  assert.equal(parseDateTime('2026-10-20 05:00Z').ms, ref);
  assert.equal(parseDateTime('2026-10-20 08:00', { defaultOffsetMin: 180 }).ms, ref);
  const noZone = parseDateTime('2026-10-20 05:00');
  assert.equal(noZone.ms, ref);
  assert.equal(noZone.zoneGiven, false);
  const d = parseDateTime('2021-10-27');
  assert.ok(d.dateOnly);
  assert.equal(d.ms, Date.UTC(2021, 9, 27, 0));
  assert.equal(parseDateTime('2021-10-27 UTC+1').ms, Date.UTC(2021, 9, 26, 23));
  assert.ok(parseDateTime('31.02.26').error);
  assert.ok(parseDateTime('20.10.26 25:00').error);
  assert.ok(parseDateTime('20.10.26 8:00 Марс').error);
  assert.ok(parseDateTime('').error);
});

test('TRS-492, табл. 8 и примеры 1–2 разд. 8.3: k_sm,sm0', () => {
  assert.equal(KSM_TABLE.length, KSM_SOURCES.length);
  for (const row of KSM_TABLE) assert.equal(row.length, KSM_SOURCES.length);
  KSM_TABLE.forEach((row, i) => assert.equal(row[i], 1));
  // пример 1: калибровка на Flexisource, измеряется VS2000 → 0,987; пример 2 — наоборот → 1,013
  const ex1 = ksmLookup('vs2000', 'flexisource');
  assert.deepEqual(ex1, { value: 0.987, u: 0.2, inTable: true });
  assert.equal(ksmLookup('flexisource', 'vs2000').value, 1.013);
  assert.equal(ksmLookup('gammamed-pdr', 'flexisource').value, 0.959);
  assert.equal(ksmLookup('gi192m11', 'mhdr-v2').value, 0.999);
  // нет данных: 1 и +2 %; HDR ↔ PDR — 5 %; камера не SI HDR 1000 Plus — таблица не применяется
  assert.deepEqual(ksmLookup('irm-tii192', 'mhdr-v2'), { value: 1, u: 2, inTable: false });
  assert.deepEqual(ksmLookup('irm-tii192', 'gammamed-pdr'), { value: 1, u: 5, inTable: false });
  assert.deepEqual(ksmLookup('vs2000', 'flexisource', { withTable: false }), { value: 1, u: 2, inTable: false });
  assert.equal(ksmLookup('x', 'x').value, 1);
});

test('TRS-492, ур. (33): k_s по двум напряжениям; линейный вариант для TW/TN33004', () => {
  const r = ksWell({ m1: 100.2, m2: 100 });
  near(r.value, 3 / (4 - 1.002), 1e-12);
  near(r.value, 1.000667, 1e-6);
  near(r.linear, 1 / (2 - 1.002), 1e-12);
  assert.equal(r.preferLinear, false);
  assert.match(r.equation, /33/);
  // n = 3 — общая формула TRS-398, ур. (16)
  const g = ksWell({ m1: 100.3, m2: 100, v1: 300, v2: 100 });
  near(g.value, (9 - 1) / (9 - 1.003), 1e-12);
  assert.match(g.equation, /16/);
  assert.equal(isTwTn33004('PTW TW33004'), true);
  assert.equal(isTwTn33004('TN 33004'), true);
  assert.equal(isTwTn33004('TM33004'), false);
  assert.equal(ksWell({ m1: 100.2, m2: 100, model: 'TW33004' }).preferLinear, true);
  assert.ok(ksWell({ m1: 300, m2: 100 }).error);
});

test('Показание, утечка (0,1 %), стабильность (±0,5 %)', () => {
  near(readingToAmps({ value: 60, unit: 'nA' }).amps, 6e-8, 1e-20);
  near(readingToAmps({ value: 600, unit: 'nC', time: 10 }).amps, 6e-8, 1e-20);
  near(readingToAmps({ value: 3.6, unit: 'C', time: 1, timeUnit: 'min' }).amps, 0.06, 1e-15);
  assert.ok(readingToAmps({ value: 600, unit: 'nC' }).error);
  assert.deepEqual(kLeak(100, 0.05), { value: 1, ratio: 0.0005, ignored: true });
  const k = kLeak(100, 0.5);
  near(k.value, 0.995, 1e-12);
  assert.equal(k.ignored, false);
  assert.equal(STABILITY_TOL, 0.5);
});

test('Колодезная камера (N в Гр·м²·ч⁻¹·А⁻¹, как в сертификате PTW): прямой и обратный расчёт', () => {
  // S_K = 40 000 U на t_ref; измерение через 10 суток при 22 °C и 99 кПа (T0 = 20 °C, P0 = 101,325 кПа)
  const N = 9.863e5;
  const kd = 2 ** (10 / 73.827);
  const kTP = ((273.15 + 22) / 293.15) * (101.325 / 99);
  const ks = 3 / (4 - 1.002);
  const amps = (40000e-6 / kd) / N / kTP / ks;
  const tRef = Date.UTC(2026, 9, 20, 5);
  // прямой расчёт (ур. (25)): средний ток серии, k_TP, k_s, приведение к t_ref (k_dec)
  const mean = (amps * 1e9 * 0.9999 + amps * 1e9 + amps * 1e9 * 1.0001) / 3;
  const ksR = ksWell({ m1: 100.2, m2: 100 });
  near(ksR.value, ks, 1e-12);
  const at = wellStrength({ N, nUnit: 'Gy·m2/(h·A)', amps: readingToAmps({ value: mean, unit: 'nA' }).amps, kTP, kS: ksR.value, kDec: kd });
  near(at.U, 40000, 1e-6);
  near(at.mGyh, 40, 1e-9);
  near(at.U / kd, 40000 / kd, 1e-6);
  const cmp = compareCertificate({ measured: at.U, certificate: 40000 * 1.02, type: 'hdr' });
  near(cmp.dev, (1 / 1.02 - 1) * 100, 1e-9);
  assert.equal(cmp.level, 'ok');
  // ур. (23): обратный расчёт — калибровочный коэффициент по источнику известной силы возвращает N
  rel((40000 * 1e-6) / (amps * kTP * ks * kd), N, 1e-12);
  // ⁶⁰Co по строке сертификата GK60M21: те же поправки, другой N
  const co = wellStrength({ N: 1.201e6, amps: 20e-9 });
  near(co.mGyh, 1.201e6 * 20e-9 * 1e3, 1e-12);
  // U/нА: 1 U/нА = 10³ Гр·м²·ч⁻¹·А⁻¹
  near(wellStrength({ N: 1, nUnit: 'U/nA', amps: 1e-9 }).U, 1, 1e-12);
  // утечка 0,5 % учитывается, нет данных k_sm для пары моделей — k_sm = 1 с добавкой к неопределённости (разд. 8.3)
  near(kLeak(50, 0.25).value, 0.995, 1e-12);
  const ksm = ksmLookup('irm-tii192', 'gi192m11');
  assert.equal(ksm.inTable, false);
  assert.equal(ksm.value, 1);
});

test('TRS-492, разд. 8.6.2: сравнение с сертификатом — HDR 3/5 %, LDR 5 % и не меньше 5 зёрен', () => {
  assert.equal(compareCertificate({ measured: 102.9, certificate: 100 }).level, 'ok');
  assert.equal(compareCertificate({ measured: 96, certificate: 100 }).level, 'warn');
  assert.equal(compareCertificate({ measured: 106, certificate: 100 }).level, 'error');
  assert.equal(compareCertificate({ measured: 104, certificate: 100, type: 'ldr', seeds: 5 }).level, 'ok');
  assert.equal(compareCertificate({ measured: 104, certificate: 100, type: 'ldr', seeds: 3 }).level, 'warn');
  assert.equal(compareCertificate({ measured: 106, certificate: 100, type: 'ldr', seeds: 5 }).level, 'warn');
  near(compareCertificate({ measured: 97, certificate: 100 }).dev, -3, 1e-12);
});

test('TRS-492, ур. (18): перекрёстная калибровка', () => {
  near(crossCalibrate({ mRef: 50, mField: 25, nRef: 1e6 }), 2e6, 1e-6);
  near(crossCalibrate({ mRef: 50, mField: 25, nRef: 1e6, kSm: 0.987 }), 1.974e6, 1e-6);
});

test('Руководство PTW 9193: множители 0,0666 (N_s), 0,00684 (N_w), 0,00760 (N_a); 4 мГр/ч → 0,974 сГр/мин', () => {
  // ур. (9): N_s в Р/дел., K̇ в мГр/ч → ×1000
  near(phantomFactor({ calib: 'Ns', kzp: PHANTOM_KZP_IR }) * 1e3, PTW_MANUAL_FACTORS.Ns, 5e-5);
  near(phantomFactor({ calib: 'Nw', kzp: PHANTOM_KZP_IR }), PTW_MANUAL_FACTORS.Nw, 5e-6);
  near(phantomFactor({ calib: 'Na', kzp: PHANTOM_KZP_IR }), PTW_MANUAL_FACTORS.Na, 5e-6);
  // ур. (15): Ḋ_w (сГр/мин) = 0,2435 · K̇ (мГр/ч) — то же, что Ḋ_w = N_w·Ṁ листа «Фантом» (1/(600·c_Nw)); 4 мГр/ч → 0,974 сГр/мин
  near(1 / (600 * phantomFactor({ calib: 'Nw', kzp: PHANTOM_KZP_IR })), PHANTOM_DOSE_RATE_FACTOR, 5e-4);
  near(PHANTOM_DOSE_RATE_FACTOR * 4, 0.974, 5e-4);
});

test('DGMP 13, ур. (13), сноска 4, табл. 2.1: k_zp по камере; k_ges совпадает с Ubrich 2012, табл. 2.2', () => {
  const m = phantomKzp('M23332');
  near(m.kzp, 1.187, 1e-12);
  for (const [ch, kges] of Object.entries(UBRICH_KGES_DGMP)) {
    const k = phantomKzp(ch);
    assert.ok(!k.error, ch);
    near(phantomFactor({ calib: 'Nw', kzp: k.kzp }), kges, 6e-7, `PTW ${ch}`);
  }
  // PTW 30013 — та же полость, что у M30001: k_V = 1,0072, k_zp = 1,1911, k_tot = 6,869·10⁻³
  const f = phantomKzp('TM30013');
  assert.equal(f.dgmp, 'M30001');
  assert.equal(f.kV, 1.0072);
  near(f.kzp, 1.1911, 5e-5);
  near(phantomFactor({ calib: 'Nw', kzp: f.kzp }), 6.869e-3, 6e-7);
  assert.ok(phantomKzp('PTW 31013').error);
  assert.deepEqual([phantomKzp('IBA FC65-G').dgmp, phantomKzp('IBA FC65-G').approx, phantomKzp('30013').approx], ['M30001', true, false]);
});

test('⁶⁰Co в фантоме: Azhari 2012 (k_zp = 1,276) → k_tot = 7,370·10⁻³; литература Ubrich 2014 ниже', () => {
  const k = phantomFactor({ calib: 'Nw', kzp: 1.276, nuclide: 'Co-60' });
  near(k, 7.37e-3, 6e-7);
  const az = PHANTOM_CO60_LITERATURE.find((x) => x.method === 'azhari').kTot;
  for (const x of PHANTOM_CO60_LITERATURE.filter((y) => y.method === 'mc')) assert.ok(az / x.kTot - 1 > 0.04, x.chamber);
  near(applicatorKaSteel('Ir-192'), 1.0165, 0);
  near(applicatorKaSteel('Co-60'), 1.0267, 0);
});

test('Фантом: показание (4 положения, транзит, k_τ = 60/τ), сила источника и свой k_tot по колодезной камере', () => {
  const rd = phantomReading({ readings: [10.02, 9.98, 10.01, 9.99], tauMin: 2, transit: 0.05, kRho: 1.01 });
  near(rd.mean, 10, 1e-12);
  near(rd.M, 9.95, 1e-12);
  near(rd.rate, 9.95 * 1.01 * 30, 1e-9);
  const kzp = phantomKzp('30013').kzp;
  const s = phantomStrength({ N: 5.4e-2, rate: rd.rate, calib: 'Nw', kzp });
  near(s.mGyh, phantomFactor({ calib: 'Nw', kzp }) * 5.4e-2 * rd.rate * 1e3, 1e-12);
  near(s.U, s.mGyh * 1e3, 1e-9);
  // k_A стального аппликатора и N в сГр/нКл
  near(phantomStrength({ N: 5.4, nUnit: 'cGy/nC', rate: rd.rate, kzp, kA: 1.0165 }).mGyh, s.mGyh * 1.0165, 1e-9);
  // свой k_tot по сличению возвращает исходные множители
  const own = phantomOwnFactor({ wellMGyh: s.mGyh, N: 5.4e-2, rate: rd.rate });
  near(own.kTot, s.factor, 1e-15);
  near(own.kzp, kzp, 1e-12);
  // ⁶⁰Co: свой k_tot подставляется вместо табличных множителей
  const co = phantomStrength({ N: 5.4e-2, rate: rd.rate, kTot: 7.1e-3, nuclide: 'Co-60' });
  near(co.mGyh, 7.1e-3 * 5.4e-2 * rd.rate * 1e3, 1e-12);
  near(phantomOwnFactor({ wellMGyh: co.mGyh, N: 5.4e-2, rate: rd.rate, nuclide: 'Co-60' }).kzp, 7.1e-3 / phantomFactor({ calib: 'Nw', kzp: 1, nuclide: 'Co-60' }), 1e-12);
});

test('TG-43: G_L линейного источника (ур. 4), пересчёт Ḋ_w,1 на 8 см; данные HEBD и Ubrich 2014, табл. 7', () => {
  // L = 0,35 см: G_L(1) = 0,98998, G_L(8) = 0,0156225 см⁻² (так же в рабочей таблице отделения)
  near(geometryLine(1, 0.35), 0.98998, 5e-6);
  near(geometryLine(8, 0.35), 0.0156225, 5e-8);
  // точечный источник и предел малой длины
  near(geometryLine(8, 0), 1 / 64, 1e-15);
  rel(geometryLine(8, 1e-6), 1 / 64, 1e-9);
  // Ḋ(8) = Ḋ_w,1 · G_L(8)/G_L(1) · g_L(8): ⁶⁰Co Co0.A86, g_L(8) = 0,884
  const t = tg43Transverse({ dw1: 1791.5, r: 8, L: 0.35, gL: 0.884 });
  rel(t.value, 24.99, 3e-4);
  // HEBD: Λ (табл. IV, LIII) и g_L(8) (табл. V, LII)
  const by = Object.fromEntries(DOSE_SOURCES.map((x) => [x.id, x]));
  assert.equal(by['mhdr-v2'].lambda, 1.109);
  assert.equal(by['vs2000'].L, 0.5);
  assert.equal(by['vs2000'].gL8, 0.982);
  assert.equal(by.co0a86.lambda, 1.092);
  assert.equal(by.gk60m21.lambda, 1.089);
  // Ubrich 2014, табл. 7: Co0.A86 и μSelectron V2
  assert.deepEqual(UBRICH_KTOT_DW1.co0a86, { '30015': 77.18, '30016': 77.02, '31010': 76.49 });
  assert.equal(UBRICH_KTOT_DW1['mhdr-v2']['30016'], 74.55);
  // Λ по Ubrich (табл. 3) для Co0.A86 ≈ (k_tot)Ḋw,1/(k_tot)K̇a,100 при одной камере: 76,49/6,99e-3 → 1,094 сГр·ч⁻¹·Ед⁻¹
  near(76.49 / 6.99e-3 / 1e4, 1.094, 0.001);
});

test('Максимум отклика колодезной камеры (TRS-492, разд. 8.2.1): вершина параболы, плато, проверки шага и запаса', () => {
  // кривая — парабола с вершиной 56,3 мм, шаг 2 мм, 40…72 мм
  const f = (x) => 100 - 0.05 * (x - 56.3) ** 2;
  const pts = [];
  for (let x = 40; x <= 72; x += 2) pts.push({ x, m: f(x) });
  const r = sweetSpot([...pts].reverse());
  assert.ok(r.ok);
  assert.equal(r.method, 'trs'); // парабола по всем точкам в ±20 мм, TRS-492, ур. 25–26
  assert.equal(r.fit.n, 17);
  near(r.top.xPeak, 56.3, 1e-9); // парабола по вершине — то же
  near(r.xPeak, 56.3, 1e-9);
  near(r.mPeak, 100, 1e-9);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.maxStep, 2);
  // 99,5 %: (x − 56,3)² = 10 → ±3,16 мм; хорда между точками даёт плато чуть уже
  near(r.plateau[99.5].from, 56.3 - Math.sqrt(10), 0.2);
  near(r.plateau[99.5].to, 56.3 + Math.sqrt(10), 0.2);
  near(r.plateau[99].to - r.plateau[99].from, 2 * Math.sqrt(20), 0.4);
  // отклик в точке: по параболе в пределах её точек; вне кривой — NaN
  near(responseAt(r, 56.3), 1, 1e-12);
  near(responseAt(r, 58.3), f(58.3) / 100, 1e-12);
  near(responseAt(r, 41), f(41) / 100, 1e-12);
  assert.ok(Number.isNaN(responseAt(r, 80)));
  // знак тока не важен
  const neg = sweetSpot(pts.map((p) => ({ x: p.x, m: -p.m })));
  near(neg.xPeak, 56.3, 1e-9);
  near(neg.mPeak, -100, 1e-9);
  near(responseAt(neg, 56.3), 1, 1e-12);
  // шаг 4 мм — больше 2,5 мм; кривая до 60 мм — запас вверх меньше 10 мм
  const coarse = sweetSpot(pts.filter((p) => p.x % 4 === 0 && p.x <= 60));
  assert.ok(coarse.warnings.includes('step'));
  assert.ok(coarse.warnings.includes('margin'));
  // максимум на краю
  assert.ok(sweetSpot(pts.filter((p) => p.x <= 56)).warnings.includes('edge'));
  // мало точек, повторы
  assert.ok(sweetSpot(pts.slice(0, 2)).error);
  assert.ok(sweetSpot([...pts.slice(0, 3), pts[0]]).error);
  // плоская вершина — парабола по более широкому участку; монотонная кривая — наибольшее показание
  const flat = sweetSpot([{ x: 0, m: 90 }, { x: 2, m: 100 }, { x: 4, m: 100 }, { x: 6, m: 100 }, { x: 8, m: 90 }]);
  assert.equal(flat.method, 'trs');
  near(flat.xPeak, 4, 1e-9);
  const lin = sweetSpot([{ x: 0, m: 98 }, { x: 2, m: 99 }, { x: 4, m: 100 }]);
  assert.equal(lin.method, 'max');
  assert.equal(lin.xPeak, 4);
  assert.ok(lin.warnings.includes('edge'));
  assert.ok(lin.warnings.includes('trs-fail'));
});

test('Максимум отклика по TRS-492, ур. 25–26: окно ±20 мм; SI IVB 1000 — первый локальный максимум от входа', () => {
  // несимметричная кривая: слева круче, справа положе; точки дальше 20 мм от максимума в параболу не входят
  const g = (x) => (x < 50 ? 100 - 0.08 * (x - 50) ** 2 : 100 - 0.02 * (x - 50) ** 2);
  const pts = [];
  for (let x = 20; x <= 80; x += 2.5) pts.push({ x, m: g(x) });
  const r = sweetSpot(pts);
  assert.equal(r.method, 'trs');
  assert.ok(r.fit.from >= 30 - 1e-9 && r.fit.to <= 70 + 1e-9);
  assert.equal(r.fit.n, 17);
  // вручную: МНК по тем же 17 точкам
  const win = pts.filter((p) => Math.abs(p.x - 50) <= 20);
  const n = win.length;
  const sx = (k) => win.reduce((a, p) => a + (p.x - 50) ** k, 0);
  const sy = (k) => win.reduce((a, p) => a + p.m * (p.x - 50) ** k, 0);
  const A = [[n, sx(1), sx(2)], [sx(1), sx(2), sx(3)], [sx(2), sx(3), sx(4)]];
  const B = [sy(0), sy(1), sy(2)];
  const det3 = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const D = det3(A);
  const c = [0, 1, 2].map((j) => det3(A.map((row, i) => row.map((v, k) => (k === j ? B[i] : v)))) / D);
  near(r.xPeak, 50 - c[1] / (2 * c[2]), 1e-9);
  assert.ok(r.xPeak > 50); // пологий правый склон сдвигает вершину вправо
  assert.ok(Math.abs(r.top.xPeak - 50) < Math.abs(r.xPeak - 50)); // парабола по вершине ближе к истинной
  // SI IVB 1000: два максимума, первый от входа (меньшие положения) — у 30 мм, глобальный — у 60 мм
  const ivb = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70].map((x) => ({ x, m: x === 30 ? 95 : x === 25 || x === 35 ? 93 : x === 60 ? 100 : x === 55 || x === 65 ? 98 : 90 }));
  const lo = sweetSpot(ivb, { method: 'ivb', entry: 'low' });
  assert.ok(lo.local);
  near(lo.xPeak, 30, 1e-9);
  near(lo.mPeak, 95, 1e-9);
  const hi = sweetSpot(ivb, { method: 'ivb', entry: 'high' });
  near(hi.xPeak, 60, 1e-9);
  // монотонная кривая — локального максимума нет
  assert.ok(sweetSpot([{ x: 0, m: 1 }, { x: 1, m: 2 }, { x: 2, m: 3 }], { method: 'ivb' }).warnings.includes('no-local'));
});

test('Повторяемость колодезной камеры (TRS-492, разд. 8.2.2): введения, показания, тренд, СКО среднего, расхождение серий', () => {
  const ok = wellRepeatability([[71.3, 71.4, 71.3, 71.4, 71.3], [71.4, 71.3, 71.4, 71.3, 71.4], [71.3, 71.4, 71.3, 71.3, 71.4]]);
  assert.ok(ok.checks.every((c) => c.pass));
  near(ok.mean, (71.34 + 71.36 + 71.34) / 3, 1e-12);
  assert.equal(ok.n, 15);
  near(ok.spread, (0.02 / ok.mean) * 100, 1e-9);
  // СКО результата — по средним серий
  const m = [71.34, 71.36, 71.34];
  const mm = m.reduce((a, b) => a + b) / 3;
  near(ok.sdMean, (Math.sqrt(m.reduce((a, x) => a + (x - mm) ** 2, 0) / 2) / mm / Math.sqrt(3)) * 100, 1e-9);
  const failed = (r) => r.checks.filter((c) => !c.pass).map((c) => c.id);
  // одно введение, четыре показания
  assert.deepEqual(failed(wellRepeatability([[71.3, 71.4, 71.3, 71.4]])), ['insertions', 'readings']);
  // монотонный рост на 0,4 % — тренд; рост на 0,08 % — нет
  const up = wellRepeatability([[100, 100.1, 100.2, 100.3, 100.4]]);
  assert.ok(failed(up).includes('trend'));
  assert.equal(up.sets[0].dir, 1);
  assert.ok(!failed(wellRepeatability([[100, 100.02, 100.04, 100.06, 100.08]])).includes('trend'));
  // СКО среднего 0,1 % и больше
  assert.ok(failed(wellRepeatability([[100, 100.5, 99.5, 100.4, 99.6]])).includes('sdMean'));
  // средние серий расходятся на 0,3 % — больше 0,2 %
  assert.ok(failed(wellRepeatability([[100, 100.01, 100, 100.01, 100], [100.3, 100.31, 100.3, 100.31, 100.3], [100.1, 100.11, 100.1, 100.11, 100.1]])).includes('sets'));
  // пусто
  assert.ok(Number.isNaN(wellRepeatability([[], []]).mean));
});

test('Распад по датам (TRS-492, ур. 8–9): сила на дату, дата порога, шаг таблицы по суткам, неделям и месяцам', () => {
  const half = HALF_LIVES['Co-60'].days;
  const t0 = Date.UTC(2021, 9, 27, 9);
  // через период полураспада — половина
  near(strengthAt(33.11, t0, t0 + half * 86400000, half), 33.11 / 2, 1e-12);
  near(timeForStrength(33.11, t0, 33.11 / 4, half), t0 + 2 * half * 86400000, 1);
  // 33,11 → 20 ГБк: T½·log₂(33,11/20) = 1400 сут
  const t20 = timeForStrength(33.11, t0, 20, half);
  near((t20 - t0) / 86400000, half * Math.log2(33.11 / 20), 1e-6);
  assert.equal(new Date(t20).toISOString().slice(0, 10), '2025-08-27');
  near(strengthAt(33.11, t0, t20, half), 20, 1e-9);
  assert.ok(Number.isNaN(timeForStrength(33.11, t0, 0, half)));
  // ¹⁹²Ir: 16 недель — 17 строк, последняя — через 112 сут
  const w = decayDates(t0, t0 + 112 * 86400000, 1, 'w');
  assert.equal(w.length, 17);
  assert.equal(w[16] - w[0], 112 * 86400000);
  // месяцы: 31 января → 28/29 февраля → 31 марта
  const m = decayDates(Date.UTC(2024, 0, 31, 8), Date.UTC(2024, 3, 30), 1, 'm');
  assert.deepEqual(m.map((t) => new Date(t).toISOString().slice(0, 13)), ['2024-01-31T08', '2024-02-29T08', '2024-03-31T08']);
  assert.equal(decayDates(t0, t0 + 1000 * 86400000, 1, 'd').length, 500);
  assert.deepEqual(decayDates(t0, t0 - 1, 1, 'd'), []);
});

test('TG-43U1: геометрическая функция в точке (ур. 4), g_L(r) HEBD (табл. V, LII) согласована с g_L(8 см) источников', () => {
  near(geometryLineAt(1, 90, 0.35), 0.98998, 5e-6);
  near(geometryLineAt(2, 0, 0.35), 1 / (4 - 0.35 ** 2 / 4), 1e-12);
  near(geometryLineAt(2, 180, 0.35), 1 / (4 - 0.35 ** 2 / 4), 1e-12);
  // в дальней зоне — закон обратных квадратов; симметрия θ ↔ 180° − θ
  near(geometryLineAt(50, 30, 0.35) * 2500, 1, 1e-4);
  near(geometryLineAt(3, 30, 0.35), geometryLineAt(3, 150, 0.35), 1e-12);
  assert.ok(Number.isNaN(geometryLineAt(0.1, 0, 0.35)));
  near(interpTable([1, 2, 3], [1, 0.9, 0.7], 2.5), 0.8, 1e-12);
  assert.ok(Number.isNaN(interpTable([1, 2], [1, 2], 3)));
  for (const s of DOSE_SOURCES.filter((x) => x.lambda)) {
    const t = GL_TABLE[s.id];
    const rs = s.nuclide === 'Co-60' ? GL_R_CO : GL_R_IR;
    assert.equal(t.length, rs.length, s.id);
    assert.equal(t[rs.indexOf(1)], 1, s.id);
    assert.equal(t[rs.indexOf(8)], s.gL8, s.id);
  }
});
