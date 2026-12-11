// Лист «Глубинная доза» (0.85.0): параметры кривой из файла сканера, базовая кривая пучка и её замена (прежняя база —
// параметрами), измерения с изменением от базы (PDD(10) — %, R50 — мм; допуски MPPG 8.b и TG-142), TPR20,10 по
// сноске 36 TRS-398 Rev.1 при РИП 100 см и поле 10×10 (у БВФ — ещё и оценка по PDD(10) для сравнения), условия, ряд для тренда.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal } from '../src/core/journal.js';
import { parseMeasurement, parseDelimited } from '../src/core/bd-import.js';
import {
  analyzeDepthCurve, curveConditions, pddCurves, setDepthBase, recordDepthCheck, depthSeries, depthBaseOf, depthBasesOf, depthBaseHistory,
  removeDepthCheck, sameConditions, fileDateIso, depthMessages, packCurve, unpackCurve, depthKeys, pddKey, parsePddKey, pddKeyText,
  conditionsFromName, withManualConditions,
} from '../src/core/depth-dose.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b} (±${eps})`);
const TODAY = '2026-12-09';
const K10 = 'pdd@100@10x10';
const KE = 'pdd@100@10x10@a10X10';

// фотонная PDD: D(z) = (1 − e^(−a·z))·e^(−b·z), z в мм; b меняет «жёсткость»
const photonCurve = (b = 0.005, { ssd = 100, field = 10, fff = false } = {}) => {
  const pts = [];
  for (let z = 0; z <= 300; z += 1) pts.push({ x: z, y: (1 - Math.exp(-0.5 * z)) * Math.exp(-b * z) });
  return { kind: 'pdd', points: pts, meta: { modality: 'photon', energy: 6, fff, ssdCm: ssd, fieldCm: [field, field], detector: 'PTW 31010', format: 'mcc' }, warnings: [] };
};
// электроны: плато 100 % на 10–20 мм, линейный спад со сдвигом shift мм, фон 2 %
const electronCurve = (shift = 0, quantity = 'dose') => {
  const f = (z) => (z < 10 ? 80 + 2 * z : z <= 20 + shift ? 100 : z <= 48 + shift ? 100 - 3.5 * (z - 20 - shift) : 2);
  const pts = [];
  for (let z = 0; z <= 80; z += 0.5) pts.push({ x: z, y: f(z) });
  return { kind: 'pdd', points: pts, meta: { modality: 'electron', energy: 9, ssdCm: 100, fieldCm: [10, 10], applicator: '10X10', quantity, format: 'mcc' }, warnings: [] };
};

const journal = () => normalizeJournal({
  ...newJournal(),
  machines: [{ id: 'm1', name: 'Линак-1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'b6f', kind: 'photon', name: '6 МВ БВФ', form: { fff: true } }, { id: 'e9', kind: 'electron', name: '9 МэВ' }, { id: 'co', kind: 'cobalt', name: '⁶⁰Co' }] }],
});
const inputOf = (curve, kind, extra = {}) => ({ date: '2026-01-15', reason: 'commissioning', staff: 'Иванова', file: 'pdd.mcc', analyzed: analyzeDepthCurve(curve, kind), conditions: curveConditions(curve), ...extra });

test('фотоны: d_max, PDD(10), PDD(20), PDD20,10 и TPR20,10 = 1,2661·PDD20,10 − 0,0595 (сноска 36)', () => {
  const a = analyzeDepthCurve(photonCurve(), 'photon');
  const D = (z) => (1 - Math.exp(-0.5 * z)) * Math.exp(-0.005 * z);
  const zmax = Math.log(0.505 / 0.005) / 0.5;
  const dmax = Math.max(D(Math.floor(zmax)), D(Math.ceil(zmax)));
  close(a.params.pdd10, (100 * D(100)) / dmax, 1e-9);
  close(a.params.ratio2010, D(200) / D(100), 1e-12);
  close(a.params.tpr2010, 1.2661 * (D(200) / D(100)) - 0.0595, 1e-12);
  close(a.params.zmaxCm * 10, Math.round(zmax), 1e-9);
  assert.equal(a.params.tpr10fff, undefined, 'у пучка с фильтром оценки по PDD(10) нет');
  // не РИП 100 или не 10×10 — TPR20,10 не считается, с пояснением
  for (const c of [photonCurve(0.005, { ssd: 90 }), photonCurve(0.005, { field: 5 })]) {
    const r = analyzeDepthCurve(c, 'photon');
    assert.ok(Number.isNaN(r.params.tpr2010));
    assert.ok(r.messages.some((m) => /сноска 36/.test(m.text)));
  }
  // БВФ (по файлу или по пучку журнала): обе формулы сноски 36 — по PDD20,10 и для сравнения по PDD(10)
  for (const r of [analyzeDepthCurve(photonCurve(0.005, { fff: true }), 'photon'), analyzeDepthCurve(photonCurve(), 'photon', { fff: true })]) {
    const p10 = r.params.pdd10;
    close(r.params.tpr2010, 1.2661 * r.params.ratio2010 - 0.0595, 1e-12);
    close(r.params.tpr10fff, -0.7898 + 0.0329 * p10 - 0.000166 * p10 * p10, 1e-12);
    assert.equal(r.params.fff, true);
    assert.ok(r.messages.some((m) => /БВФ[\s\S]*по PDD\(10\)/.test(m.text)));
  }
  // БВФ не при РИП 100 — ни одной оценки
  assert.ok(Number.isNaN(analyzeDepthCurve(photonCurve(0.005, { fff: true, ssd: 90 }), 'photon').params.tpr10fff));
});

test('электроны: R50 по кривой дозы, по кривой ионизации — из I50 (ур. 37); z_ref = 0,6·R50 − 0,1', () => {
  const d = analyzeDepthCurve(electronCurve(), 'electron');
  close(d.params.r50Cm, (20 + 50 / 3.5) / 10);
  close(d.params.zrefCm, 0.6 * d.params.r50Cm - 0.1);
  const i = analyzeDepthCurve(electronCurve(0, 'ionization'), 'electron');
  close(i.params.i50Cm, (20 + 50 / 3.5) / 10);
  close(i.params.r50Cm, 1.029 * i.params.i50Cm - 0.06);
  // явный выбор величины в листе важнее записи в файле
  const forced = analyzeDepthCurve(electronCurve(0, 'ionization'), 'electron', { quantity: 'dose' });
  close(forced.params.r50Cm, d.params.r50Cm);
});

test('база: первая ставится без причины замены, замена требует причины, прежняя база — в истории без кривой', () => {
  let j = journal();
  const first = setDepthBase(j, 'b6', inputOf(photonCurve(), 'photon'), { today: TODAY });
  assert.ok(!first.error, first.error);
  assert.equal(first.replaced, false);
  j = normalizeJournal(JSON.parse(JSON.stringify(first.journal)));
  const base = depthBaseOf(j, 'b6', K10);
  assert.ok(base.curve.length > 100);
  assert.equal(base.reason, 'commissioning');
  // кривая хранится нормированной на максимум
  close(Math.max(...base.curve.map((p) => p[1])), 100, 1e-9);
  const noReason = setDepthBase(j, 'b6', inputOf(photonCurve(0.0052), 'photon', { reason: '', date: '2026-06-01' }), { today: TODAY });
  assert.ok(noReason.error);
  const second = setDepthBase(j, 'b6', inputOf(photonCurve(0.0052), 'photon', { reason: 'energy', date: '2026-06-01' }), { today: TODAY });
  assert.ok(second.replaced);
  const hist = depthBaseHistory(second.journal, 'b6');
  assert.equal(hist.length, 1);
  assert.equal(hist[0].curve, undefined);
  assert.equal(hist[0].date, '2026-01-15');
  assert.equal(hist[0].replacedBy, 'energy');
  assert.equal(depthBaseOf(second.journal, 'b6', K10).date, '2026-06-01');
  // будущее и не тот вид пучка — ошибка
  assert.ok(setDepthBase(j, 'b6', inputOf(photonCurve(), 'photon', { date: '2027-01-01' }), { today: TODAY }).error);
  assert.ok(setDepthBase(j, 'co', inputOf(photonCurve(), 'photon'), { today: TODAY }).error);
});

test('измерение: изменение PDD(10) от базы в %, допуск 1 %, DD и γ 1 %/1 мм, замена записи той же даты', () => {
  let j = setDepthBase(journal(), 'b6', inputOf(photonCurve(), 'photon'), { today: TODAY }).journal;
  assert.ok(recordDepthCheck(journal(), 'b6', inputOf(photonCurve(), 'photon'), { today: TODAY }).error, 'без базы — ошибка');
  const same = recordDepthCheck(j, 'b6', inputOf(photonCurve(), 'photon', { date: '2026-03-01' }), { today: TODAY });
  close(same.record.compare.deviation, 0, 1e-9);
  close(same.record.compare.gamma11Pct, 100, 1e-9);
  close(same.record.compare.ddMaxPct, 0, 1e-3);
  j = same.journal;
  // заметно мягче: PDD(10) меньше более чем на 1 %
  const soft = inputOf(photonCurve(0.0053), 'photon', { date: '2026-04-01' });
  const r = recordDepthCheck(j, 'b6', soft, { today: TODAY });
  close(r.record.compare.deviation, (soft.analyzed.params.pdd10 / depthBaseOf(j, 'b6', K10).params.pdd10 - 1) * 100, 1e-9);
  assert.ok(r.record.compare.deviation < -1);
  assert.ok(r.record.compare.gamma11Pct < 100);
  assert.equal(r.record.curve, undefined, 'кривая измерения не хранится');
  j = r.journal;
  const s = depthSeries(j, 'b6', { key: K10 });
  assert.deepEqual(s.points.map((p) => p.status), ['base', 'ok', 'out']);
  assert.equal(s.tol, 1);
  assert.equal(depthMessages(j, 'm1').length, 1);
  // та же дата — замена
  const again = recordDepthCheck(j, 'b6', inputOf(photonCurve(), 'photon', { date: '2026-04-01' }), { today: TODAY });
  assert.ok(again.replaced);
  assert.equal(again.journal.scanChecks.length, 2);
  assert.equal(depthMessages(again.journal, 'm1').length, 0);
  // удаление
  assert.equal(removeDepthCheck(again.journal, again.record.id).scanChecks.length, 1);
});

test('электроны: изменение R50 в мм, допуск 2 мм (MPPG 8.b) или 1 мм (TG-142)', () => {
  let j = setDepthBase(journal(), 'e9', inputOf(electronCurve(), 'electron'), { today: TODAY }).journal;
  j = recordDepthCheck(j, 'e9', inputOf(electronCurve(1.5), 'electron', { date: '2026-05-01' }), { today: TODAY }).journal;
  const rec = j.scanChecks[0];
  close(rec.compare.deviation, 1.5, 1e-9);
  assert.equal(depthSeries(j, 'e9', { key: KE }).points.at(-1).status, 'ok');
  assert.equal(depthSeries(j, 'e9', { key: KE, tolKey: 'tg142' }).points.at(-1).status, 'out');
});

test('база PDD своя для каждого РИП, поля, аппликатора и клина (с 0.87.0): 10×10 и 30×30 — разные базы, измерение сравнивается с базой своих условий', () => {
  let j = setDepthBase(journal(), 'b6', inputOf(photonCurve(), 'photon'), { today: TODAY }).journal;
  j = setDepthBase(j, 'b6', inputOf(photonCurve(0.0045, { field: 30 }), 'photon'), { today: TODAY }).journal;
  j = setDepthBase(j, 'b6', inputOf(photonCurve(0.005, { ssd: 90 }), 'photon'), { today: TODAY }).journal;
  j = setDepthBase(j, 'b6', inputOf({ ...photonCurve(), meta: { ...photonCurve().meta, wedge: 60 } }, 'photon'), { today: TODAY }).journal;
  assert.deepEqual(depthKeys(j, 'b6'), ['pdd@90@10x10', K10, 'pdd@100@10x10@w60', 'pdd@100@30x30']);
  assert.equal(depthBaseHistory(j, 'b6').length, 0, 'ни одна база не заменена');
  // измерение 30×30 — с базой 30×30, в допуске; без базы своих условий — ошибка
  const r = recordDepthCheck(j, 'b6', inputOf(photonCurve(0.0045, { field: 30 }), 'photon', { date: '2026-02-01' }), { today: TODAY });
  assert.ok(!r.error, r.error);
  assert.equal(r.record.key, 'pdd@100@30x30');
  close(r.record.compare.deviation, 0, 1e-9);
  assert.equal(depthSeries(r.journal, 'b6', { key: 'pdd@100@30x30' }).points.at(-1).status, 'ok');
  assert.equal(depthSeries(r.journal, 'b6', { key: K10 }).points.length, 1, 'в ряд 10×10 не попадает');
  assert.ok(recordDepthCheck(j, 'b6', inputOf(photonCurve(0.005, { field: 20 }), 'photon', { date: '2026-02-01' }), { today: TODAY }).error);
  // та же дата, разные условия — разные записи
  const r2 = recordDepthCheck(r.journal, 'b6', inputOf(photonCurve(), 'photon', { date: '2026-02-01' }), { today: TODAY });
  assert.equal(r2.replaced, false);
  assert.equal(r2.journal.scanChecks.length, 2);
  // ключи и подписи
  assert.equal(pddKey({ ssdCm: 100.3, fieldCm: [10, 10], applicator: 'A 10', wedge: 0 }), 'pdd@100@10x10@aA10');
  assert.equal(pddKey({ ssdCm: null, fieldCm: [null, null] }), 'pdd@?@?');
  assert.deepEqual(parsePddKey('pdd@90@20x10@a15X15@w60#2'), { ssdCm: 90, fieldCm: [20, 10], applicator: '15X15', wedge: 60, nth: 2 });
  assert.equal(pddKeyText('pdd@100@10x10@w60'), 'РИП 100 см, поле 10×10 см, клин 60°');
  // условия «те же»: допуски РИП ±0,5 см и поля ±0,2 см; неизвестное — не отличие
  assert.ok(sameConditions({ ssdCm: 100, fieldCm: [10, 10] }, { ssdCm: 100.3, fieldCm: [10.1, 10] }));
  assert.ok(sameConditions({ ssdCm: null, fieldCm: [null, null] }, { ssdCm: 100, fieldCm: [10, 10] }), 'неизвестное — не отличие');
  assert.ok(!sameConditions({ ssdCm: 100, fieldCm: [10, 10], applicator: '10X10' }, { ssdCm: 100, fieldCm: [10, 10], applicator: '15X15' }));
  assert.ok(!sameConditions({ ssdCm: 100, fieldCm: [10, 10], wedge: 0 }, { ssdCm: 100, fieldCm: [10, 10], wedge: 60 }));
  assert.ok(sameConditions({ ssdCm: 100, fieldCm: [10, 10] }, { ssdCm: 100, fieldCm: [10, 10], wedge: 60 }));
});

test('журнал до 0.87.0: одна база beam.scanBase.pdd и измерения без ключа переносятся под ключ своих условий', () => {
  const base = setDepthBase(journal(), 'b6', inputOf(photonCurve(), 'photon'), { today: TODAY }).base;
  const { key, ...oldBase } = base;
  const rec = recordDepthCheck(setDepthBase(journal(), 'b6', inputOf(photonCurve(), 'photon'), { today: TODAY }).journal, 'b6', inputOf(photonCurve(), 'photon', { date: '2026-02-01' }), { today: TODAY }).record;
  const { key: _k, ...oldRec } = rec;
  const other = { ...oldRec, id: 'dd_x', date: '2026-03-01', conditions: { ...oldRec.conditions, ssdCm: 90 }, compare: { ...oldRec.compare, sameConditions: false } };
  const raw = JSON.parse(JSON.stringify({
    ...newJournal(),
    machines: [{ id: 'm1', name: 'Линак-1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ', scanBase: { pdd: oldBase, profiles: {} }, scanBaseHistory: [{ kind: 'pdd', date: '2025-01-01', conditions: { ssdCm: 100, fieldCm: [10, 10] }, params: {} }] }] }],
    scanChecks: [oldRec, other],
  }));
  const j = normalizeJournal(raw);
  assert.deepEqual(Object.keys(depthBasesOf(j, 'b6')), [K10]);
  assert.equal(depthBaseOf(j, 'b6', K10).key, K10);
  assert.equal(j.machines[0].beams[0].scanBase.pdd, undefined);
  assert.deepEqual(j.machines[0].beams[0].scanBase.profiles, {});
  assert.equal(depthBaseHistory(j, 'b6', K10).length, 1);
  assert.deepEqual(j.scanChecks.map((r) => r.key), [K10, 'pdd@90@10x10']);
  assert.deepEqual(depthSeries(j, 'b6', { key: K10 }).points.map((p) => p.status), ['base', 'base', 'ok']);
  assert.deepEqual(depthSeries(j, 'b6', { key: 'pdd@90@10x10' }).points.map((p) => p.status), ['other']);
  // повторный перенос ничего не меняет
  assert.deepEqual(normalizeJournal(JSON.parse(JSON.stringify(j))).machines, j.machines);
});

test('журнал из файла: NaN-параметры сохраняются как null и читаются обратно', () => {
  const j = setDepthBase(journal(), 'b6', inputOf(photonCurve(0.005, { ssd: 90 }), 'photon'), { today: TODAY }).journal;
  const back = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(depthBaseOf(back, 'b6', 'pdd@90@10x10').params.tpr2010, null);
  const s = depthSeries(back, 'b6', { key: 'pdd@90@10x10' });
  assert.ok(Number.isFinite(s.points[0].value));
  assert.deepEqual(unpackCurve(packCurve([{ x: 1.234567, y: 99.99999 }])), [{ x: 1.23, y: 100 }]);
});

test('файл MCC: кривые PDD вида пучка, дата измерения из файла', () => {
  const mcc = [
    'BEGIN_SCAN_DATA', 'BEGIN_SCAN  1', 'MEAS_DATE=02-Oct-2023 11:22:33', 'MODALITY=X', 'ENERGY=6.00', 'SSD=1000.00', 'SCAN_CURVETYPE=PDD',
    'FIELD_INPLANE=100.00', 'FIELD_CROSSPLANE=100.00', 'CORRECTIONS=IAEA_398', 'BEGIN_DATA',
    ...photonCurve().points.map((p) => `\t${p.x.toFixed(2)}\t${p.y.toFixed(6)}`), 'END_DATA', 'END_SCAN  1', 'END_SCAN_DATA',
  ].join('\n');
  const parsed = parseMeasurement(mcc, 'pdd.mcc');
  const list = pddCurves(parsed, 'photon');
  assert.equal(list.length, 1);
  assert.equal(list[0].other, false);
  assert.equal(list[0].key, K10);
  assert.equal(pddCurves(parsed, 'electron')[0].other, true);
  assert.equal(fileDateIso(list[0].curve.meta.date), '2023-10-02');
  const a = analyzeDepthCurve(list[0].curve, 'photon');
  assert.ok(Number.isFinite(a.params.tpr2010));
  for (const [s, iso] of [['2026-11-03', '2026-11-03'], ['03.11.2026', '2026-11-03'], ['Nov 3, 2026', '2026-11-03'], ['25/11/2026', '2026-11-25'], ['09-18-2019 11:06:46', '2019-09-18'], ['12/25/2025 08:58', '2025-12-25'], ['03/11/2026', ''], ['', '']]) assert.equal(fileDateIso(s), iso, s);
});

test('условия кривой вручную (0.88.1): РИП и поле из имени файла, ручной ввод меняет ключ базы', () => {
  assert.deepEqual(conditionsFromName('РИП 90, 2x2.txt'), { ssdCm: 90, fieldCm: [2, 2] });
  assert.deepEqual(conditionsFromName('SSD100_10х20.csv'), { ssdCm: 100, fieldCm: [10, 20] });
  assert.deepEqual(conditionsFromName('pdd 6MV 3,5×4.txt'), { ssdCm: null, fieldCm: [3.5, 4] });
  assert.deepEqual(conditionsFromName('pdd-2026-12-11.txt'), { ssdCm: null, fieldCm: null });
  // два столбца без условий: ключ «не указано», после ввода — свой ключ и база тех же условий
  const text = Array.from({ length: 31 }, (_, i) => `${i * 10}\t${((1 - Math.exp(-0.05 * i * 10)) * Math.exp(-0.005 * i * 10)).toFixed(4)}`).join('\n');
  const parsed = parseDelimited(text, { unit: 'mm', kind: 'pdd', meta: { modality: 'photon', format: 'table' } });
  assert.equal(pddCurves(parsed, 'photon')[0].key, 'pdd@?@?');
  const m = withManualConditions(parsed, { 0: { ssdCm: 90, fieldCm: [2, NaN], applicator: '', wedge: NaN } });
  assert.equal(parsed.curves[0].meta.ssdCm, undefined, 'исходный разбор не меняется');
  assert.equal(pddCurves(m, 'photon')[0].key, 'pdd@90@2x2');
  assert.deepEqual(curveConditions(m.curves[0]).fieldCm, [2, 2]);
  // у электронов — аппликатор как в файлах сканера («10X10»), клин у фотонов
  const e = withManualConditions(parsed, { 0: { ssdCm: 100, fieldCm: [10, 10], applicator: '10х10', wedge: NaN } });
  assert.equal(pddCurves(e, 'photon')[0].key, 'pdd@100@10x10@a10X10');
  const w = withManualConditions(parsed, { 0: { ssdCm: 100, fieldCm: [10, 10], applicator: '', wedge: 60 } });
  assert.equal(pddCurves(w, 'photon')[0].key, 'pdd@100@10x10@w60');
  // кривая из таблицы считается так же, как из файла
  const a = analyzeDepthCurve(m.curves[0], 'photon');
  assert.ok(!a.error && Number.isFinite(a.params.pdd10));
});
