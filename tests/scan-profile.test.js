// Профили из файла сканера (0.86.0): параметры профиля (IEC 60976, у БВФ — Fogliata 2012), внеосевые отношения OAF в
// точках MPPG 8.b D2 (±0,2·F и ±0,4·F, по ширине поля базы), одна база на пару «ось — глубина», замена базы с причиной,
// измерения с изменением OAF (допуск 2 % MPPG 8.b или 1 % TG-142 и у пучков с фильтром — неравномерность и симметрия ±1 %).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal } from '../src/core/journal.js';
import { parseMeasurement } from '../src/core/bd-import.js';
import { analyzeDepthCurve, curveConditions, depthBaseOf, depthBasesOf, setDepthBase, removeDepthBase, removeDepthCheck, depthSeries } from '../src/core/depth-dose.js';
import {
  analyzeProfile, profileCurves, profileKey, parseProfileKey, setProfileBase, removeProfileBase, recordProfileCheck, profileBaseOf, profileBasesOf,
  profileBaseHistory, baseOafXs, compareProfile, profileRecordStatus, profileSeries, OAF_FRACTIONS,
} from '../src/core/scan-profile.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b} (±${eps})`);
const TODAY = '2026-12-09';

// профиль с фильтром: полуширина hw мм, края — логистические (s мм), наклон tilt (доля на мм), «рога» horn
const profile = ({ hw = 50, s = 2.5, tilt = 0, axis = 'x', depth = 100, ssd = 100, field = 10, fff = false, shift = 0 } = {}) => {
  const pts = [];
  for (let x = -90; x <= 90; x += 0.5) {
    const u = x - shift;
    const edge = 1 / ((1 + Math.exp((u - hw) / s)) * (1 + Math.exp((-u - hw) / s)));
    const shape = fff ? 1 - 0.00012 * u * u : 1 + 0.000004 * u * u;
    pts.push({ x, y: 100 * edge * shape * (1 + tilt * x) });
  }
  return { kind: axis, points: pts, depthMm: depth, meta: { modality: 'photon', energy: 6, fff, ssdCm: ssd, fieldCm: [field, field], detector: 'PTW 31021', format: 'mcc' }, warnings: [] };
};

const journal = () => normalizeJournal({
  ...newJournal(),
  machines: [{ id: 'm1', name: 'Линак-1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'b6f', kind: 'photon', name: '6 МВ БВФ', form: { meta_fff: true } }, { id: 'co', kind: 'cobalt', name: '⁶⁰Co' }] }],
});
const inputOf = (curve, extra = {}, opts = {}) => ({ date: '2026-01-15', reason: 'commissioning', staff: 'Иванова', file: 'prof.mcc', analyzed: analyzeProfile(curve, opts), conditions: curveConditions(curve), ...extra });

test('параметры профиля: ширина по 50 %, центр, полутень, неравномерность и симметрия IEC, OAF в ±0,2·F и ±0,4·F', () => {
  const a = analyzeProfile(profile());
  assert.equal(a.key, 'x@100@10x10@s100');
  assert.equal(a.axis, 'x');
  close(a.params.fieldWidthMm, 100, 0.2);
  close(a.params.centreMm, 0, 1e-6);
  close(a.params.penumbraLeftMm, a.params.penumbraRightMm, 1e-6);
  assert.ok(a.params.penumbraLeftMm > 5 && a.params.penumbraLeftMm < 9);
  close(a.params.symmetryIec, 100, 1e-6);
  assert.ok(a.params.flatnessIec > 100 && a.params.flatnessIec < 103);
  assert.deepEqual(a.params.oaf.map(([x]) => x), OAF_FRACTIONS.map((f) => Math.round(f * a.params.fieldWidthMm * 10) / 10));
  // симметричный профиль — OAF слева и справа равны
  close(a.params.oaf[0][1], a.params.oaf[3][1], 1e-6);
  close(a.params.oaf[1][1], a.params.oaf[2][1], 1e-6);
  // точки, заданные базой, берутся как есть
  const b = analyzeProfile(profile({ hw: 52 }), { oafXs: [-40, -20, 20, 40] });
  assert.deepEqual(b.params.oaf.map(([x]) => x), [-40, -20, 20, 40]);
  // смещение поля видно по центру
  close(analyzeProfile(profile({ shift: 1.5 })).params.centreMm, 1.5, 1e-3);
  // ключи
  assert.equal(profileKey('y', 49.6, [10, 10]), 'y@50@10x10');
  assert.equal(profileKey('x', 100, [2.54]), 'x@100@2.5x2.5');
  assert.equal(profileKey('x', 100, null), 'x@100@?');
  assert.equal(profileKey('y', 100, [10, 10], 60), 'y@100@10x10@w60');
  assert.deepEqual(parseProfileKey('diag@200@28x28'), { axis: 'diag', depthMm: 200, fieldCm: [28, 28], wedge: 0, ssdCm: null, nth: 1 });
  assert.deepEqual(parseProfileKey('x@100@?'), { axis: 'x', depthMm: 100, fieldCm: null, wedge: 0, ssdCm: null, nth: 1 });
  assert.deepEqual(parseProfileKey('y@100@10x10@w60#2'), { axis: 'y', depthMm: 100, fieldCm: [10, 10], wedge: 60, ssdCm: null, nth: 2 });
  // с 0.88.2 — РИП в ключе: база своя для каждого РИП
  assert.equal(profileKey('y', 100, [10, 10], 60, 90), 'y@100@10x10@w60@s90');
  assert.deepEqual(parseProfileKey('x@100@10x10@s90#2'), { axis: 'x', depthMm: 100, fieldCm: [10, 10], wedge: 0, ssdCm: 90, nth: 2 });
});

test('БВФ: ширина по точкам перегиба, неплоскостность и наклон; признак БВФ — по файлу или по пучку журнала', () => {
  for (const a of [analyzeProfile(profile({ fff: true })), analyzeProfile(profile(), { fff: true })]) {
    assert.equal(a.params.fff, true);
    assert.ok(Number.isFinite(a.params.fieldWidthMm));
  }
  const f = analyzeProfile(profile({ fff: true }));
  assert.ok(f.params.unflatness > 1.05);
  assert.ok(f.params.slopeLeftPctPerMm > 0 && f.params.slopeRightPctPerMm < 0);
  assert.ok(Number.isNaN(f.params.flatnessIec));
});

test('база профиля: своя для каждой оси, глубины и поля, не задевает базу PDD; замена — с причиной, прежняя в истории без кривой', () => {
  let j = journal();
  const r = setProfileBase(j, 'b6', inputOf(profile()), { today: TODAY });
  assert.ok(!r.error, r.error);
  assert.equal(r.replaced, false);
  j = normalizeJournal(JSON.parse(JSON.stringify(r.journal)));
  j = setProfileBase(j, 'b6', inputOf(profile({ axis: 'y' })), { today: TODAY }).journal;
  j = setProfileBase(j, 'b6', inputOf(profile({ depth: 200 })), { today: TODAY }).journal;
  j = setProfileBase(j, 'b6', inputOf(profile({ hw: 75, field: 15 })), { today: TODAY }).journal;
  assert.deepEqual(Object.keys(profileBasesOf(j, 'b6')).sort(), ['x@100@10x10@s100', 'x@100@15x15@s100', 'x@200@10x10@s100', 'y@100@10x10@s100']);
  assert.equal(Object.keys(depthBasesOf(j, 'b6')).length, 0, 'база PDD не появилась');
  const base = profileBaseOf(j, 'b6', 'x@100@10x10@s100');
  assert.ok(base.curve.length > 100);
  assert.equal(baseOafXs(base).length, 4);
  // замена без причины — ошибка; с причиной — прежняя база в истории
  assert.ok(setProfileBase(j, 'b6', inputOf(profile({ hw: 51 }), { reason: '', date: '2026-06-01' }), { today: TODAY }).error);
  const rep = setProfileBase(j, 'b6', inputOf(profile({ hw: 51 }), { reason: 'service', date: '2026-06-01' }), { today: TODAY });
  assert.ok(rep.replaced);
  const hist = profileBaseHistory(rep.journal, 'b6', 'x@100@10x10@s100');
  assert.equal(hist.length, 1);
  assert.equal(hist[0].curve, undefined);
  assert.equal(hist[0].kind, 'profile');
  assert.equal(hist[0].replacedBy, 'service');
  assert.equal(profileBaseHistory(rep.journal, 'b6', 'y@100@10x10@s100').length, 0);
  // база PDD и база профиля уживаются
  const pdd = { kind: 'pdd', points: Array.from({ length: 301 }, (_, z) => ({ x: z, y: (1 - Math.exp(-0.5 * z)) * Math.exp(-0.005 * z) })), meta: { modality: 'photon', ssdCm: 100, fieldCm: [10, 10] }, warnings: [] };
  const withPdd = setDepthBase(rep.journal, 'b6', { date: '2026-01-15', analyzed: analyzeDepthCurve(pdd, 'photon'), conditions: curveConditions(pdd) }, { today: TODAY }).journal;
  assert.ok(depthBaseOf(withPdd, 'b6', 'pdd@100@10x10'));
  assert.equal(Object.keys(profileBasesOf(withPdd, 'b6')).length, 4);
  // не тот вид пучка, будущее
  assert.ok(setProfileBase(j, 'co', inputOf(profile()), { today: TODAY }).error);
  assert.ok(setProfileBase(j, 'b6', inputOf(profile(), { date: '2027-01-01' }), { today: TODAY }).error);
});

test('измерение: наибольшее изменение OAF к базе в тех же точках; MPPG 8.b 2 %, TG-142 1 % и неравномерность/симметрия ±1 %', () => {
  let j = setProfileBase(journal(), 'b6', inputOf(profile()), { today: TODAY }).journal;
  const xs = baseOafXs(profileBaseOf(j, 'b6', 'x@100@10x10@s100'));
  assert.ok(recordProfileCheck(journal(), 'b6', inputOf(profile()), { today: TODAY }).error, 'без базы — ошибка');
  const same = recordProfileCheck(j, 'b6', inputOf(profile(), { date: '2026-03-01' }, { oafXs: xs }), { today: TODAY });
  close(same.record.compare.oafMaxPct, 0, 1e-9);
  close(same.record.compare.gamma11Pct, 100, 1e-9);
  assert.equal(same.record.curve, undefined, 'кривая измерения не хранится');
  assert.equal(same.record.kind, 'profile');
  j = same.journal;
  // наклон 0,03 %/мм: на ±0,4·F = ±40 мм — ±1,2 %; симметрия ≈ 2,4 % — вне TG-142
  const tilt = inputOf(profile({ tilt: 0.0003 }), { date: '2026-04-01' }, { oafXs: xs });
  const r = recordProfileCheck(j, 'b6', tilt, { today: TODAY });
  const base = profileBaseOf(j, 'b6', 'x@100@10x10@s100');
  const expect = Math.max(...tilt.analyzed.params.oaf.map(([, v], i) => Math.abs((v / base.params.oaf[i][1] - 1) * 100)));
  close(Math.abs(r.record.compare.oafMaxPct), expect, 1e-9);
  close(Math.abs(r.record.compare.oafMaxPct), 1.2, 0.02);
  assert.equal(profileRecordStatus(r.record, 'mppg8b'), 'ok');
  assert.equal(profileRecordStatus(r.record, 'tg142'), 'out');
  assert.ok(r.record.compare.d_symmetry > 1);
  j = r.journal;
  const s = profileSeries(j, 'b6', 'x@100@10x10@s100');
  assert.deepEqual(s.points.map((p) => p.status), ['base', 'ok', 'ok']);
  assert.deepEqual(profileSeries(j, 'b6', 'x@100@10x10@s100', { tolKey: 'tg142' }).points.map((p) => p.status), ['base', 'ok', 'out']);
  assert.equal(s.tols.oafPct, 2);
  // измерения профиля не попадают в тренд PDD
  assert.equal(depthSeries(j, 'b6', { key: 'pdd@100@10x10' }).points.length, 0);
  // та же дата и ключ — замена; другая ось той же даты — отдельная запись (нужна своя база)
  const again = recordProfileCheck(j, 'b6', inputOf(profile(), { date: '2026-04-01' }, { oafXs: xs }), { today: TODAY });
  assert.ok(again.replaced);
  assert.equal(again.journal.scanChecks.length, 2);
  assert.ok(recordProfileCheck(j, 'b6', inputOf(profile({ axis: 'y' }), { date: '2026-04-01' }), { today: TODAY }).error);
  // удаление — общее для записей сканера
  assert.equal(removeDepthCheck(again.journal, again.record.id).scanChecks.length, 1);
});

test('БВФ: допуск TG-142 — только OAF (неравномерность не определена); другие РИП или поле — вне тренда', () => {
  let j = setProfileBase(journal(), 'b6f', inputOf(profile({ fff: true }), {}, { fff: true }), { today: TODAY }).journal;
  const xs = baseOafXs(profileBaseOf(j, 'b6f', 'x@100@10x10@s100'));
  const r = recordProfileCheck(j, 'b6f', inputOf(profile({ fff: true, tilt: 0.0001 }), { date: '2026-02-01' }, { fff: true, oafXs: xs }), { today: TODAY });
  assert.ok(Math.abs(r.record.compare.oafMaxPct) < 1);
  assert.equal(profileRecordStatus(r.record, 'tg142'), 'ok');
  j = r.journal;
  // другой РИП (с 0.88.2) — своя база: без неё измерение не записывается, с ней база РИП 100 не заменяется
  assert.ok(recordProfileCheck(j, 'b6f', inputOf(profile({ fff: true, ssd: 90 }), { date: '2026-03-01' }, { fff: true, oafXs: xs }), { today: TODAY }).error);
  const s90 = setProfileBase(j, 'b6f', inputOf(profile({ fff: true, ssd: 90 }), {}, { fff: true }), { today: TODAY });
  assert.equal(s90.replaced, false);
  assert.deepEqual(Object.keys(profileBasesOf(s90.journal, 'b6f')).sort(), ['x@100@10x10@s100', 'x@100@10x10@s90']);
  // запись с отличием условий от базы (аппликатор) — вне тренда
  const other = recordProfileCheck(j, 'b6f', { ...inputOf(profile({ fff: true }), { date: '2026-03-01' }, { fff: true, oafXs: xs }), conditions: { ...curveConditions(profile({ fff: true })), applicator: '10X10' } }, { today: TODAY });
  assert.equal(other.record.compare.sameConditions, false);
  assert.equal(profileRecordStatus(other.record), 'other');
  // сравнение без базы — null
  assert.equal(compareProfile(null, analyzeProfile(profile()), {}), null);
});

test('база БВФ до 0.86.5 (без области поля): неплоскостность, симметрия, наклон и пик пересчитываются по кривой базы', () => {
  const fresh = setProfileBase(journal(), 'b6f', inputOf(profile({ fff: true, tilt: 0.00005 }), {}, { fff: true }), { today: TODAY }).journal;
  const now = profileBaseOf(fresh, 'b6f', 'x@100@10x10@s100');
  assert.equal(now.recalculated, undefined, 'новая база не пересчитывается');
  // старая база: области поля, пика и симметрии нет, неплоскостность — другого определения
  const old = JSON.parse(JSON.stringify(fresh));
  const p = old.machines[0].beams[1].scanBase.profiles['x@100@10x10@s100'].params;
  for (const k of ['fieldRegionHalfMm', 'peakPositionMm', 'renormPct']) delete p[k];
  Object.assign(p, { symmetryIec: null, unflatness: 9.99, slopeLeftPctPerMm: null, slopeRightPctPerMm: null });
  const up = profileBaseOf(old, 'b6f', 'x@100@10x10@s100');
  assert.equal(up.recalculated, true);
  for (const k of ['unflatness', 'symmetryIec', 'slopeLeftPctPerMm', 'slopeRightPctPerMm', 'peakPositionMm', 'fieldRegionHalfMm']) close(up.params[k], now.params[k], 0.01);
  assert.deepEqual(up.params.oaf, now.params.oaf, 'OAF — как записаны');
  assert.equal(old.machines[0].beams[1].scanBase.profiles['x@100@10x10@s100'].params.unflatness, 9.99, 'журнал не меняется');
  // сравнение измерения со старой базой — по пересчитанным числам
  const r = recordProfileCheck(old, 'b6f', inputOf(profile({ fff: true, tilt: 0.00005 }), { date: '2026-02-01' }, { fff: true, oafXs: baseOafXs(up) }), { today: TODAY });
  close(r.record.compare.d_unflatness, 0, 0.01);
  close(r.record.compare.d_symmetry, 0, 0.01);
});

test('файл MCC: профили поперёк и вдоль на своих глубинах и полях; PDD в список профилей не входит', () => {
  const scan = (n, type, extra, pts) => [`BEGIN_SCAN  ${n}`, 'MEAS_DATE=02-Oct-2023 11:22:33', 'MODALITY=X', 'ENERGY=6.00', 'SSD=1000.00', `SCAN_CURVETYPE=${type}`, 'FIELD_INPLANE=100.00', 'FIELD_CROSSPLANE=100.00', ...extra, 'BEGIN_DATA', ...pts.map((p) => `\t${p.x.toFixed(2)}\t${p.y.toFixed(6)}`), 'END_DATA', `END_SCAN  ${n}`];
  const mcc = [
    'BEGIN_SCAN_DATA',
    ...scan(1, 'CROSSPLANE_PROFILE', ['SCAN_DEPTH=100.00'], profile().points),
    ...scan(2, 'INPLANE_PROFILE', ['SCAN_DEPTH=200.00'], profile().points),
    ...scan(4, 'INPLANE_PROFILE', ['SCAN_DEPTH=200.00'], profile().points),
    ...scan(3, 'PDD', [], Array.from({ length: 50 }, (_, z) => ({ x: z * 5, y: 100 - z }))),
    'END_SCAN_DATA',
  ].join('\n');
  const list = profileCurves(parseMeasurement(mcc, 'prof.mcc'), 'photon');
  assert.equal(list.length, 3);
  assert.ok(list.every((x) => !x.other));
  // повтор того же ключа в файле — с номером
  assert.deepEqual(list.map((x) => x.key), ['x@100@10x10@s100', 'y@200@10x10@s100', 'y@200@10x10@s100#2']);
  assert.equal(analyzeProfile(list[2].curve, { key: list[2].key }).key, 'y@200@10x10@s100#2');
});

test('удаление базы: профиль по ключу и PDD — без записи в историю; измерения остаются', () => {
  let j = setProfileBase(journal(), 'b6', inputOf(profile()), { today: TODAY }).journal;
  j = setProfileBase(j, 'b6', inputOf(profile({ axis: 'y' })), { today: TODAY }).journal;
  j = recordProfileCheck(j, 'b6', inputOf(profile({ hw: 50.2 }), { date: '2026-03-01' }), { today: TODAY }).journal;
  const pdd = analyzeDepthCurve(parseMeasurement('0 50\n15 100\n100 67\n200 39\n300 23', 'p.txt', { unit: 'mm', kind: 'pdd' }).curves[0], 'photon');
  j = setDepthBase(j, 'b6', { date: '2026-01-15', reason: 'commissioning', analyzed: pdd, conditions: {} }, { today: TODAY }).journal;
  const checks = j.scanChecks.length;
  const r = removeProfileBase(j, 'b6', 'x@100@10x10@s100');
  assert.ok(!r.error);
  assert.deepEqual(Object.keys(profileBasesOf(r.journal, 'b6')), ['y@100@10x10@s100']);
  assert.ok(depthBaseOf(r.journal, 'b6', 'pdd@?@?'), 'база PDD не задета');
  assert.equal(r.journal.scanChecks.length, checks);
  assert.equal((r.journal.machines[0].beams.find((b) => b.id === 'b6').scanBaseHistory ?? []).length, 0);
  assert.ok(removeProfileBase(r.journal, 'b6', 'x@100@10x10@s100').error);
  const r2 = removeDepthBase(r.journal, 'b6', 'pdd@?@?');
  assert.ok(!r2.error);
  assert.equal(depthBaseOf(r2.journal, 'b6', 'pdd@?@?'), null);
  assert.ok(profileBaseOf(r2.journal, 'b6', 'y@100@10x10@s100'), 'базы профилей не задеты');
  assert.ok(removeDepthBase(r2.journal, 'b6', 'pdd@?@?').error);
});

test('журнал до 0.88.2: ключи баз профилей, истории и измерений получают РИП базы; повторное открытие ничего не меняет', () => {
  let j = setProfileBase(journal(), 'b6', inputOf(profile({ ssd: 90 })), { today: TODAY }).journal;
  j = setProfileBase(j, 'b6', { ...inputOf(profile({ ssd: 90, hw: 50.3 })), reason: 'service', date: '2026-02-01' }, { today: TODAY }).journal;
  j = recordProfileCheck(j, 'b6', inputOf(profile({ ssd: 90 }), { date: '2026-03-01' }), { today: TODAY }).journal;
  // журнал «как до 0.88.2»: ключи без РИП
  const old = JSON.parse(JSON.stringify(j));
  const beam = old.machines[0].beams[0];
  const base = beam.scanBase.profiles['x@100@10x10@s90'];
  beam.scanBase.profiles = { 'x@100@10x10': { ...base, key: 'x@100@10x10' } };
  beam.scanBaseHistory = beam.scanBaseHistory.map((h) => ({ ...h, key: 'x@100@10x10' }));
  old.scanChecks = old.scanChecks.map((x) => ({ ...x, key: 'x@100@10x10', conditions: { ...x.conditions, ssdCm: null } }));
  const n = normalizeJournal(old);
  assert.deepEqual(Object.keys(profileBasesOf(n, 'b6')), ['x@100@10x10@s90']);
  assert.equal(profileBaseOf(n, 'b6', 'x@100@10x10@s90').key, 'x@100@10x10@s90');
  assert.equal(profileBaseHistory(n, 'b6', 'x@100@10x10@s90').length, 1);
  assert.equal(n.scanChecks[0].key, 'x@100@10x10@s90', 'измерение без РИП — под ключ своей базы');
  assert.deepEqual(normalizeJournal(n), n);
});
