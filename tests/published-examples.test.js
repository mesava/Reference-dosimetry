// Опубликованные заполненные примеры чужих авторов: те же входные данные — через ядро калькулятора, сравнение по шагам.
// Протоколы и учебные материалы не связаны с калькулятором; числа взяты из опубликованных файлов (ссылки — у каждого теста
// и в docs/validation.md, раздел «Опубликованные примеры»). Названия учреждений и заводские номера не переносятся.
//
// Расхождения, которые ожидаемы и не являются ошибками калькулятора:
// — примеры по TG-51 1999 и TRS-398 первого издания (2000) берут k_Q из старых таблиц; калькулятор по умолчанию считает
//   k_Q по аддендуму TG-51 (2014) и TRS-398 Rev.1 — поэтому доза сравнивается дважды: с k_Q примера (вручную) и со своим;
// — в примерах множители округлены до 3–4 знаков, калькулятор их не округляет.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePhotons, FORM_DEFAULTS } from '../src/core/photons.js';
import { computeCobalt, CO_DEFAULTS } from '../src/core/cobalt.js';
import { computeElectrons, E_DEFAULTS } from '../src/core/electrons.js';
import { computeCrossCal, CC_DEFAULTS } from '../src/core/crosscal.js';
import { computeBrachyTg43 } from '../src/core/brachy-sheets.js';
import { HEBD_ALONG_AWAY } from './hebd-along-away-data.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);
const rel = (a, b) => a / b - 1;
const errorsOf = (r) => r.messages.filter((m) => m.level === 'error');

// ——— IROC Houston (RPC), TG-51 Worksheet A, ответы к семинару (июль 2000): 23 МВ, NE2571, Clinac 2300
// https://irochouston.mdanderson.org/rpc/Research_TG51/TG-51/TG51WorkshopPacket.pdf
// Показания — в делениях по 10⁻⁸ Кл (P_elec = 0,998·10⁻⁸ Кл/дел., N_D,w = 4,533·10⁷ Гр/Кл): здесь в нКл ×10,
// N_D,w = 0,04533 Гр/нКл, P_elec = 0,998. Полярность калибровки — отрицательная: M₁ = −4,073, обратная +4,061.
const IROC = {
  ...FORM_DEFAULTS,
  protocol: 'tg51',
  ch_model: 'NE2571',
  ch_ndw: '0,04533',
  ch_T0: '22',
  ch_P0: '101,33',
  el_kelec: '0,998',
  env_T: '20,7',
  env_P: '750,1',
  env_P_unit: 'mmHg',
  rd_mu: '200',
  rd_polarity: '-',
  rd_V1: '300',
  rd_V2: '150',
  rd_M1: ['-40,73'],
  rd_Mopp: ['40,61'],
  rd_M2: ['-40,526'],
  q51_method: 'foil50',
  q51_pdd10pb: '80,62',
  setup_geometry: 'SAD',
  dd_sad: 'tmr',
  dd_zmax: '3',
  dd_tmr: '0,901',
};

test('IROC Houston, TG-51 Worksheet A (23 МВ, NE2571): P_TP, P_pol, P_ion, %dd(10)x, M и доза — как в ответах', () => {
  const r = computePhotons(IROC);
  assert.deepEqual(errorsOf(r), []);
  const t = r.tg51;
  near(t.PTP, 1.009, 5e-4, 'P_TP (лист: 1,009)');
  near(t.Ppol, 0.9985, 5e-5, 'P_pol (лист: 0,9985)');
  near(t.Pion, 1.005, 5e-4, 'P_ion по ур. (12) (лист: 1,005)');
  near(t.pdd10x, 81.54, 5e-3, '%dd(10)x по ур. (13), фольга на 50 см (лист: 81,54)');
  // M = P_ion·P_TP·P_elec·P_pol·M_raw = 4,116·10⁻⁸ Кл (в нКл ×10 — 41,16)
  near(t.M / 10, 4.116, 1e-3, 'полностью исправленное показание M, 10⁻⁸ Кл');
  // %dd(10)x без фольги (временный вариант, ур. 15): 1,267·80,26 − 20,0 = 81,69
  near(computePhotons({ ...IROC, q51_method: 'interim', q51_pdd10: '80,26' }).tg51.pdd10x, 81.69, 5e-3, '%dd(10)x по ур. (15)');

  // с k_Q примера — табл. I TG-51 1999, NE2571: 0,972 (81,0) … 0,951 (93,0) → 0,971 при 81,54
  const m = computePhotons({ ...IROC, kq51_manual_on: true, kq51_manual: '0,971', kq51_src: 'TG-51 (1999), табл. I' });
  near(m.tg51.D, 1.8116, 4e-4, 'D_w на 10 см за 200 МЕ, Гр (лист: 1,8116)');
  near(m.tg51.DperMUGy * 100, 0.9058, 2e-4, 'D_w/МЕ на 10 см, сГр (лист: 0,9058)');
  near(m.tg51.DmaxPerMU, 1.005, 5e-4, 'D_w/МЕ на d_max по TMR(10) = 0,901, сГр (лист: 1,005)');
  // табл. I TG-51 1999 при 81,54 — линейно между 81,0 и 93,0
  near(0.972 + ((81.5415 - 81) / 12) * (0.951 - 0.972), 0.971, 5e-4, 'k_Q примера по табл. I TG-51 1999');

  // калькулятор: k_Q по аддендуму 2014 (табл. I) — на 0,4 % меньше значения TG-51 1999 для NE2571 при %dd(10)x ≈ 81,5
  near(t.kQ, 0.9671, 1e-4, 'k_Q по аддендуму TG-51');
  near(rel(t.D, m.tg51.D) * 100, -0.40, 0.02, 'доза с k_Q аддендума относительно примера, %');
});

// ——— ICTP, школа по медицинской физике (G. Hartmann), «Dosimetry Exercise» по TRS-398 (первое издание): PTW 30013,
// N_D,w = 5,233·10⁷ Гр/Кл, 400/100 В, T = 20,6 °C, P = 98,18 кПа, полярность не исправляется (k_pol = 1).
// 2017, 6 МВ: https://indico.ictp.it/event/8651/session/0/contribution/19/material/slides/0.pdf
// 2015, 15 МВ: https://indico.ictp.it/event/a14234/session/0/contribution/5/material/slides/0.pdf
const ICTP = {
  ...FORM_DEFAULTS,
  protocol: 'trs',
  ch_model: 'PTW30013',
  ch_ndw: '0,05233',
  env_T: '20,6',
  env_P: '98,18',
  rd_V1: '400',
  rd_V2: '100',
  dd_on: false,
};

test('ICTP 2017, TRS-398, 6 МВ (PTW 30013): k_TP, k_s, TPR20,10 по PDD20,10 и доза на 100 МЕ', () => {
  const form = { ...ICTP, rd_mu: '100', rd_M1: ['14,627'], rd_Mopp: ['14,627'], rd_M2: ['14,441'], qtrs_method: 'pdd2010', qtrs_v20: '4,189', qtrs_v10: '7,238' };
  const r = computePhotons(form);
  assert.deepEqual(errorsOf(r), []);
  near(r.trs.kTP, 1.034, 5e-4, 'k_TP (пример: 1,034)');
  near(r.trs.ks, 1.004, 5e-4, 'k_s по ур. (13), табл. 10, n = 4 (пример: 1,004)');
  near(r.trs.pdd2010, 0.579, 5e-4, 'PDD20,10 (пример: 0,579)');
  near(r.trs.tpr, 0.673, 5e-4, 'TPR20,10 = 1,2661·PDD20,10 − 0,0595 (пример: 0,673)');
  near(r.trs.M, 15.187, 3e-3, 'M_Q, нКл (пример: 15,187)');
  // с k_Q примера (TRS-398 2000, табл. 14: 0,994 при 0,65, 0,990 при 0,68 → 0,991)
  const m = computePhotons({ ...form, kqtrs_mode: 'manual', kqtrs_manual: '0,991', kqtrs_src: 'TRS-398 (2000), табл. 14' });
  near(m.trs.D, 0.788, 5e-4, 'D_w, Гр на 100 МЕ (пример: 0,788)');
  // Rev.1: k_Q PTW 30013 при TPR20,10 = 0,673 — 0,9887 по ур. (34), на 0,24 % меньше первого издания
  near(r.trs.kQ, 0.9887, 1e-4, 'k_Q по Rev.1');
  near(rel(r.trs.D, m.trs.D) * 100, -0.24, 0.02, 'доза по Rev.1 относительно примера, %');
});

test('ICTP 2015, TRS-398, 15 МВ (PTW 30013): k_TP, k_s и доза; TPR20,10 в примере не следует из его же показаний', () => {
  const form = { ...ICTP, rd_mu: '50', rd_M1: ['7,674'], rd_Mopp: ['7,674'], rd_M2: ['7,587'], qtrs_method: 'known', qtrs_tpr: '0,767' };
  const r = computePhotons(form);
  assert.deepEqual(errorsOf(r), []);
  near(r.trs.kTP, 1.034, 5e-4, 'k_TP');
  near(r.trs.ks, 1.004, 5e-4, 'k_s (пример: 1,004)');
  near(r.trs.M, 7.967, 2e-3, 'M_Q за 50 МЕ, нКл (пример: 7,967)');
  // с k_Q примера (табл. 14: 0,975 при 0,76, 0,968 при 0,78 → 0,973): 0,8112 Гр на 100 МЕ; в примере 0,812 — округление
  const m = computePhotons({ ...form, kqtrs_mode: 'manual', kqtrs_manual: '0,973', kqtrs_src: 'TRS-398 (2000), табл. 14' });
  near(m.trs.D * 2, 0.812, 1.2e-3, 'D_w, Гр на 100 МЕ (пример: 0,812)');
  near(m.trs.D * 2, 0.8112, 1e-4, 'D_w по множителям примера без округления');
  // Rev.1: k_Q = 0,9678, на 0,54 % меньше первого издания при TPR20,10 = 0,767
  near(r.trs.kQ, 0.9678, 1e-4, 'k_Q по Rev.1');
  near(rel(r.trs.D, m.trs.D) * 100, -0.54, 0.02, 'доза по Rev.1 относительно примера, %');
  // в примере M20/M10 = 5,002/7,745 = 0,646, а записано 0,652 и TPR20,10 = 0,767; по самим показаниям TPR20,10 = 0,758
  const own = computePhotons({ ...form, qtrs_method: 'pdd2010', qtrs_v20: '5,002', qtrs_v10: '7,745' });
  near(own.trs.pdd2010, 0.6458, 1e-4, 'PDD20,10 по показаниям примера');
  near(own.trs.tpr, 0.7582, 1e-4, 'TPR20,10 по показаниям примера');
});

// ——— NISER (Бхубанешвар, Индия), лабораторные руководства курса медицинской физики: заполненные рабочие листы
// TRS-398 (первое издание) — 6.9 (фотоны), 5.8 (⁶⁰Co), 7.10 (электроны) и перекрёстная калибровка в ⁶⁰Co.
// https://www.niser.ac.in/cmrp/storage/labManuals/ (файлы «Determination of output …» и «Cross-Calibration …»)

test('NISER, лист 6.9 TRS-398, 6 МВ (Farmer, k_Q 0,9912): k_TP, k_pol, k_s, M_Q, доза на z_ref и d_max', () => {
  const form = {
    ...FORM_DEFAULTS,
    protocol: 'trs',
    ch_model: 'PTW30013', // в листе «Farmer 0,6 см³»; k_Q 0,9912 при TPR 0,67 — строка PTW 30001/30013 табл. 14 (2000)
    ch_ndw: '0,05372',
    ch_P0: '101,32',
    env_T: '23,8',
    env_P: '101,65',
    rd_mu: '100',
    rd_V1: '400',
    rd_V2: '200',
    rd_M1: ['12,46', '12,47', '12,46'],
    rd_Mopp: ['-12,48', '-12,48', '-12,47'],
    rd_M2: ['12,44', '12,44', '12,43'],
    qtrs_method: 'known',
    qtrs_tpr: '0,67',
    dd_zmax: '1,5',
    dd_pdd: '67,61',
    kqtrs_mode: 'manual',
    kqtrs_manual: '0,9912',
    kqtrs_src: 'TRS-398 (2000), табл. 14',
  };
  const r = computePhotons(form);
  assert.deepEqual(errorsOf(r), []);
  near(r.trs.kTP, 1.0097, 5e-5, 'k_TP (лист: 1,0097)');
  near(r.trs.kpol, 1.0005, 5e-5, 'k_pol (лист: 1,0005)');
  near(r.trs.ks, 1.002, 5e-4, 'k_s по табл. 9 (10 в Rev.1), n = 2 (лист: 1,002)');
  near(r.trs.M, 12.614, 3e-3, 'M_Q за 100 МЕ, нКл (лист: 12,614)');
  near(r.trs.DperMU, 0.672, 5e-4, 'D_w(z_ref), сГр/МЕ (лист: 0,672)');
  near(r.trs.DmaxPerMU, 0.9934, 4e-4, 'D_w(z_max), сГр/МЕ (лист: 0,9934)');
  // Rev.1: k_Q PTW 30013 при 0,67 — 0,9892 (на 0,21 % меньше)
  const own = computePhotons({ ...form, kqtrs_mode: 'formula' });
  near(own.trs.kQ, 0.9892, 1e-4, 'k_Q по Rev.1');
  near(rel(own.trs.D, r.trs.D) * 100, -0.21, 0.02, 'доза по Rev.1 относительно листа, %');
});

test('NISER, лист 5.8 TRS-398, ⁶⁰Co (РИП 80 см, z_ref 10 г/см²): ошибка таймера, k_TP, k_pol, k_s и мощность дозы', () => {
  const form = {
    ...CO_DEFAULTS,
    protocol: 'trs',
    co_geometry: 'SSD',
    co_distance: '80',
    co_zref: '10',
    co_ch_model: 'NE2571',
    co_ndw: '0,04194',
    co_P0: '101,32',
    // в листе давление 1010,5 «кПа» при P₀ = 101,32 кПа: на деле гПа — k_TP = 1,021 получается только так
    co_env_T: '25,5',
    co_env_P: '1010,5',
    co_env_P_unit: 'hPa',
    co_time: '1',
    co_timer_mode: 'nexp',
    co_nx_t: '1',
    co_nx_n: '2',
    co_nx_M1: ['15,71'],
    co_nx_Mn: ['15,956'],
    co_V1: '300',
    co_V2: '150',
    co_M1: ['15,71'],
    co_Mopp: ['-15,97'],
    co_M2: ['15,37'],
    co_rec_trs: 'eq16', // как в листе первого издания: (n² − 1)/(n² − M₁/M₂)
    co_zmax: '0,5',
    co_pdd: '57,74',
  };
  const r = computeCobalt(form);
  assert.deepEqual(errorsOf(r), []);
  near(r.timer.tau, 0.016, 5e-4, 'τ по n облучениям, мин (лист: 0,016)');
  near(r.trs.kTP, 1.021, 5e-4, 'k_TP (лист: 1,021)');
  near(r.trs.kpol, 1.008, 5e-4, 'k_pol (лист: 1,008)');
  near(r.trs.ks, 1.007, 5e-4, 'k_s (лист: 1,007)');
  // лист: M = 16,025 нКл/мин и 0,672 Гр/мин — с округлёнными множителями; без округления на 0,13 % больше
  near(r.trs.rateGy, 0.672, 1.2e-3, 'Ḋ_w(z_ref), Гр/мин (лист: 0,672)');
  near(r.trs.rateGy / 0.04194, 16.025, 0.025, 'M, нКл/мин (лист: 16,025)');
  near(r.trs.rateMaxGy, 1.164, 2e-3, 'Ḋ_w(z_max), Гр/мин (лист: 1,164)');
  near(rel(r.trs.rateGy, (15.71 / 1.0159) * 1.021 * 1.008 * 1.007 * 0.04194) * 100, 0.12, 0.03, 'вклад округления множителей листа, %');
  // по Rev.1 начальная рекомбинация в ⁶⁰Co — ур. (13) с табл. 10 (разд. 4.4.3.4 b): при M₁/M₂ = 1,022 k_s = 1,022 —
  // такое отношение для ⁶⁰Co нереально велико (обычно k_s ≈ 1,001), поэтому разница формул здесь 1,5 %
  const rev1 = computeCobalt({ ...form, co_rec_trs: 'eq13' });
  near(rev1.trs.ks, 1.0224, 1e-4, 'k_s по ур. (13) Rev.1');
});

test('NISER, лист 7.10 TRS-398, электроны 4 МэВ (Markus, k_Q 0,921 по табл. 18 первого издания): в листе M_Q не равно произведению его же множителей', () => {
  const form = {
    ...E_DEFAULTS,
    protocol: 'trs',
    e_energy: '4',
    // в листе R50 = 23,98 «г/см²» и z_ref = 13,4 — это миллиметры: R50 = 2,398 г/см², z_ref = 1,34 г/см²
    e_r50_method: 'r50',
    e_r50: '2,398',
    e_ch_model: 'MARKUS',
    e_cal_route: 'co60',
    e_ndw: '0,5558',
    e_P0: '101,32',
    e_env_T: '23,8',
    e_env_P: '1015,4',
    e_env_P_unit: 'hPa',
    e_mu: '100',
    e_V1: '300',
    e_V2: '150',
    e_beam_mode: 'pulsed',
    e_M1: ['1,928', '1,927', '1,927'],
    e_Mopp: ['-1,933', '-1,933', '-1,932'],
    e_M2: ['1,926', '1,925', '1,924'],
    e_zmax: '1',
    e_pdd: '99,6',
    e_kqtrs_mode: 'trs2004',
  };
  const r = computeElectrons(form);
  assert.deepEqual(errorsOf(r), []);
  near(r.quality.zref, 1.339, 5e-4, 'z_ref = 0,6·R50 − 0,1, г/см²');
  near(r.trs.kTP, 1.0108, 5e-5, 'k_TP (лист: 1,0108)');
  near(r.trs.kpol, 1.0014, 5e-5, 'k_pol (лист: 1,0014)');
  near(r.trs.ks, 1.0012, 5e-5, 'k_s (лист: 1,0012)');
  near(r.trs.kQ, 0.921, 5e-4, 'k_Q Markus по табл. 18 (2000), R50 = 2,398 (лист: 0,921)');
  // лист: M_Q = 1,9486 нКл, но 1,9273·1,0108·1,0014·1,0012 = 1,9532 — описка листа на −0,23 %, отсюда и доза
  near(r.trs.M, 1.9273 * 1.0108 * 1.0014 * 1.0012, 3e-4, 'M_Q — произведение множителей листа');
  near(rel(1.9486, r.trs.M) * 100, -0.23, 0.02, 'описка в M_Q листа, %');
  near(r.trs.DperMU, 0.99747 * (r.trs.M / 1.9486), 3e-4, 'D_w(z_ref), сГр/МЕ: лист 0,99747 с исправленным M_Q');
  near(r.trs.DmaxPerMU, 1.0038, 1e-4, 'D_w(z_max), сГр/МЕ (лист: 1,0015 — с той же опиской)');
  // в Rev.1 k_Q для Markus при калибровке в ⁶⁰Co нет; по Report 385 — 0,937, на 1,8 % больше табл. 18 (подробно — electrons.test.js)
  const r385 = computeElectrons({ ...form, e_kqtrs_mode: 'r385' });
  near(r385.trs.kQ, 0.9374, 1e-4, 'k_Q Markus по Report 385');
});

test('NISER, перекрёстная калибровка рабочей камеры в ⁶⁰Co замещением: N_D,w рабочей 0,2856 Гр/нКл против 0,286 примера (описки в его средних)', () => {
  const form = {
    ...CC_DEFAULTS,
    protocol: 'trs',
    cc_beam_type: 'co60',
    cc_method: 'sub',
    cc_co_zref: '5',
    cc_time: '1',
    cc_rec_co: 'eq13', // в примере k_s обеих камер — по табл. 9 (импульсные коэффициенты), как в Rev.1, ур. (13)
    cc_ref_model: 'NE2571',
    cc_ref_ndw: '0,04194',
    cc_P0: '101,32',
    cc_fld_model: 'OTHER',
    cc_fld_other_name: 'рабочая камера',
    cc_fld_other_type: 'cyl',
    cc_fld_other_r: '3',
    // для первого измерения опорной камерой T и P в примере не даны: k_TP = 1,0097 — как при 23,8 °C и 101,65 кПа
    cc_T: '23,8',
    cc_P: '101,65',
    cc_T2: '23,6',
    cc_P2: '101,7',
    cc_ref_V1: '300',
    cc_ref_V2: '150',
    cc_ref_M1: ['15,71', '15,71', '15,72'],
    cc_ref_Mopp: ['-15,97', '-15,98', '-15,97'],
    cc_ref_M2: ['15,37', '15,38', '15,37'],
    cc_fld_V1: '300',
    cc_fld_V2: '150',
    cc_fld_M1: ['2,34', '2,34', '2,35'],
    cc_fld_Mopp: ['-2,36', '-2,37', '-2,37'],
    cc_fld_M2: ['2,32', '2,31', '2,32'],
  };
  const r = computeCrossCal(form);
  assert.deepEqual(errorsOf(r), []);
  near(r.trs.ref.kTP, 1.0097, 5e-5, 'k_TP опорной (пример: 1,0097)');
  near(r.trs.fld.kTP, 1.0085, 5e-5, 'k_TP рабочей (пример: 1,0085)');
  near(r.trs.ref.ks, 1.0224, 1e-4, 'k_s опорной (пример: 1,0224)');
  // рабочая: средние примера 2,346 (V₁) и 2,326 (V₂) не следуют из его же показаний — (2,34 + 2,34 + 2,35)/3 = 2,343,
  // (2,32 + 2,31 + 2,32)/3 = 2,317; по показаниям M₁/M₂ = 1,0115 и k_s = 1,0114, в примере — 1,0084 (по своим средним)
  near(r.trs.fld.ks, 1.0114, 1e-4, 'k_s рабочей по показаниям примера');
  near(2.337 - 3.636 * (2.346 / 2.326) + 2.299 * (2.346 / 2.326) ** 2, 1.0084, 1e-4, 'k_s рабочей по средним примера');
  near(r.trs.fld.kpol, 1.005, 1e-4, 'k_pol рабочей по показаниям (пример: 1,0043 — по среднему 2,346)');
  // пример: N = 16,343·0,04194/2,396 = 0,286 (опорная — среднее двух измерений, до и после рабочей; здесь — первое);
  // по его же показаниям — 0,2856: на 0,15 % меньше, почти целиком из-за описок в средних рабочей камеры
  near(r.trs.N, 0.2856, 1e-4, 'N_D,w рабочей камеры, Гр/нКл');
  near(rel(r.trs.N, 0.286) * 100, -0.15, 0.03, 'относительно примера, %');
});

// ——— HEBD (Perez-Calatayud et al. 2012, AAPM/ESTRO), таблицы «вдоль-поперёк»: мощность дозы на единицу S_K в 2D-сетке
// (z вдоль оси, y поперёк, ±7 см), рассчитанная авторами по консенсусным данным TG-43. Лист «Доза TG-43» считает те же
// точки по формализму линейного источника: G_L(r,θ)/G_L(1, 90°), g_L(r) линейно, F(r,θ) билинейно по таблицам HEBD.
test('HEBD, таблицы «вдоль-поперёк» для 12 моделей HDR ¹⁹²Ir и ⁶⁰Co: лист «Доза TG-43» в пределах 0,5 % во всех точках', () => {
  const summary = [];
  for (const [id, t] of Object.entries(HEBD_ALONG_AWAY)) {
    const ds = [];
    for (const [z, ...vals] of t.rows) {
      t.y.forEach((y, k) => {
        const v = vals[k];
        const r = Math.hypot(y, z);
        // у самой капсулы и внутри неё (r < 0,75 см; на оси — r < 1 см) формализм TG-43 не применяется
        if (v === null || r < 0.75 || (y === 0 && r < 1)) return;
        const th = (Math.atan2(y, z) * 180) / Math.PI;
        const out = computeBrachyTg43({ nuclide: t.nuclide, t_src: id, t_basis: 'manual', t_SK: '1', t_th: String(th), t_r: [String(r)] }, { now: 0 });
        const c = out.rows[0].value;
        ds.push({ y, z, d: rel(c, v) * 100 });
      });
    }
    const worst = ds.reduce((a, b) => (Math.abs(b.d) > Math.abs(a.d) ? b : a));
    const meanAbs = ds.reduce((s, x) => s + Math.abs(x.d), 0) / ds.length;
    summary.push({ id, n: ds.length, meanAbs, worst });
    assert.ok(Math.abs(worst.d) <= 0.5, `${id} (табл. ${t.table}): ${worst.d.toFixed(2)} % в точке y = ${worst.y}, z = ${worst.z}`);
    assert.ok(meanAbs <= 0.15, `${id}: среднее |Δ| = ${meanAbs.toFixed(3)} %`);
    // на поперечной оси (z = 0, F = 1) — только Λ, G_L и g_L: не больше 0,4 %
    assert.ok(ds.filter((x) => x.z === 0).every((x) => Math.abs(x.d) <= 0.4), `${id}: поперечная ось`);
  }
  assert.equal(summary.length, 12);
  assert.equal(summary.reduce((s, x) => s + x.n, 0), 12 * 219);
  // Λ: в точке (y = 1, z = 0) таблица даёт ровно Λ модели
  near(computeBrachyTg43({ nuclide: 'Co-60', t_src: 'co0a86', t_basis: 'manual', t_SK: '1', t_r: ['1'] }, { now: 0 }).rows[0].value, 1.092, 1e-9, 'Λ Co0.A86');
});
