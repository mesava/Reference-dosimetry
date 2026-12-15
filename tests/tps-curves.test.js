// Система планирования, лист «Кривые из RT Dose» (0.93.0): кривая расчёта из RT Dose по геометрии RT Plan, области
// AAPM MPPG 5.b (табл. 6, разд. 8.2), δ по IAEA TRS-430, DTA, доза на МЕ для 5.1 и 8.1, запись в журнал.
// Сетки дозы и планы — синтетические (без файлов пациентов и производителей).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tpsCurve, dosePerMu, compareTpsCurve, curveRegions, profileEdges, keyRows, recordTpsCurveCheck, pairCheck, planBeams, isCurveTest, parseMonacoPlane, tpsFileCurves, saveTpsCurve, removeTpsCurve, tpsCurvesOf, unpackGy, tpsCurveKey, algorithmsInText, algorithmNameWarning, sameVersion, systemWarnings, calcConflict, twinCurve, curveBaseNotes, textHash } from '../src/core/tps-curves.js';
import { registry, addTps, setTpsBeam, addAlgorithm } from '../src/core/tps.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);

// пучок сверху вниз (HFS, гантри 0°): глубина — по +y, X — по x, Y — по z; поверхность на y = 0, изоцентр на 100 мм
const beam = { number: 1, radiation: 'PHOTON', energy: 6, gantry: 0, couch: 0, collimator: 0, iso: [0, 100, 0], ssd: 900, sad: 1000, jaws: { X: [-50, 50], Y: [-50, 50] }, mu: 100, beamDose: 1 };
const plan = { label: 'QA', uid: '1.2', patientPosition: 'HFS', fractions: 1, beams: [beam] };

// модельное поле 10×10 см: PDD — экспонента за максимумом 15 мм, профиль — сигмоида с краем 50 мм
const pddModel = (d) => (d < 15 ? 0.6 + 0.4 * (d / 15) : Math.exp(-0.005 * (d - 15)));
const profModel = (x) => 1 / (1 + Math.exp((Math.abs(x) - 50) / 2.5)) + 0.02 * Math.exp(-Math.abs(x) / 80);
function grid(dose = (x, y, z) => 1.2 * pddModel(y) * profModel(x) * profModel(z)) {
  const x = [];
  const y = [];
  const z = [];
  for (let v = -120; v <= 120; v += 2) x.push(v);
  for (let v = 0; v <= 300; v += 2) y.push(v);
  for (let v = -120; v <= 120; v += 2) z.push(v);
  const scaling = 1e-5;
  const raw = new Uint32Array(x.length * y.length * z.length);
  let i = 0;
  for (let k = 0; k < z.length; k++) for (let j = 0; j < y.length; j++) for (let c = 0; c < x.length; c++) raw[i++] = Math.round(dose(x[c], y[j], z[k]) / scaling);
  return { x, y, z, raw, rows: y.length, cols: x.length, frames: z.length, scaling, units: 'GY', summation: 'PLAN', planUid: '1.2' };
}
const G = grid();

test('кривые из RT Dose: PDD по оси и профили X/Y на глубине по геометрии плана', () => {
  const pdd = tpsCurve(G, beam, 'HFS', { axis: 'pdd' });
  assert.ok(pdd.points.length > 250);
  near(pdd.points.find((p) => p.x === 100).y, 1.2 * pddModel(100) * profModel(0) ** 2, 1e-4);
  const px = tpsCurve(G, beam, 'HFS', { axis: 'x', depthMm: 100 });
  const py = tpsCurve(G, beam, 'HFS', { axis: 'y', depthMm: 100 });
  near(px.points.find((p) => p.x === 50).y, py.points.find((p) => p.x === 50).y, 1e-4, 'поле симметрично');
  assert.ok(tpsCurve(G, { ...beam, gantry: 90 }, 'HFS', { axis: 'pdd' }).error, 'гантри ≠ 0° — ошибка, а не неверная кривая');
  assert.ok(tpsCurve(G, beam, 'HFS', { axis: 'diag' }).error);
});

test('доза на МЕ из RT Dose: 100·D/(МЕ·фракции), только один пучок', () => {
  const r = dosePerMu(G, plan, beam, 100);
  near(r.cGyPerMu, (1.2 * pddModel(100) * profModel(0) ** 2 * 100) / 100, 1e-5);
  const r5 = dosePerMu(G, { ...plan, fractions: 5 }, beam, 100);
  near(r5.cGyPerMu, r.cGyPerMu / 5, 1e-9, 'доза плана — на все фракции');
  assert.equal(dosePerMu({ ...G, summation: 'BEAM', beamNumber: 1 }, { ...plan, fractions: 5 }, beam, 100).fractions, 1, 'доза пучка — на фракцию');
  assert.ok(dosePerMu(G, { ...plan, beams: [beam, { ...beam, number: 2 }] }, beam, 100).error, 'сумма двух пучков — доза на МЕ не считается');
  assert.ok(dosePerMu(G, plan, { ...beam, mu: undefined }, 100).error);
  assert.ok(dosePerMu(G, plan, beam, 400).error, 'вне сетки — ошибка');
});

test('пара RT Plan + RT Dose: чужой план — ошибка, сумма пучков — предупреждение', () => {
  assert.equal(pairCheck(plan, G, 1).errors.length, 0);
  assert.equal(pairCheck({ ...plan, uid: '9.9' }, G, 1).errors.length, 1);
  assert.equal(pairCheck({ ...plan, beams: [beam, { ...beam, number: 2 }] }, G, 1).warnings.length, 1);
  const b = planBeams(plan)[0];
  assert.deepEqual(b.fieldCm, [10, 10]);
  assert.equal(b.ssdCm, 90);
  assert.equal(b.kind, 'photon');
});

test('области профиля: высокая доза внутри 90 %, полутень 90–20 %, хвост до 5 см за краем', () => {
  const pts = [];
  for (let x = -120; x <= 120; x += 1) pts.push({ x, y: 100 * profModel(x) / profModel(0) });
  const e = profileEdges(pts);
  near(e.left, -50, 0.3);
  near(e.right, 50, 0.3);
  assert.ok(e.in[1] < 50 && e.in[1] > 40, `90 %: ${e.in[1]}`);
  assert.ok(e.out[1] > 50 && e.out[1] < 60, `20 %: ${e.out[1]}`);
  const reg = curveRegions('5.4', pts, { axis: 'x' });
  assert.equal(reg.regionOf(0).region, 'high1');
  assert.equal(reg.regionOf(50).region, 'pen');
  assert.equal(reg.regionOf(80).region, 'tail');
  assert.equal(reg.regionOf(110).skip, 'far');
  assert.equal(curveRegions('5.4', pts, { axis: 'x', high: 'highN' }).regionOf(0).region, 'highN');
  // 5.3: только «доза в точке» — полутень и хвост не оцениваются
  assert.equal(curveRegions('5.3', pts, { axis: 'x' }).regionOf(50).skip, 'penumbra');
  assert.equal(curveRegions('5.3', pts, { axis: 'x' }).regionOf(0).region, 'local');
});

test('сравнение кривых: совпадение проходит, сдвиг 3 мм — полутень вне 2 мм, область нарастания не оценивается', () => {
  const calc = tpsCurve(G, beam, 'HFS', { axis: 'x', depthMm: 100 }).points;
  const meas = calc.map((p) => ({ x: p.x, y: p.y * 0.5 }));
  const ok = compareTpsCurve('5.4', calc, meas, { axis: 'x' });
  assert.equal(ok.status, 'pass');
  assert.ok(ok.regions.every((g) => g.maxAbs < 1e-6), 'нормировка снимает масштаб');
  const shifted = compareTpsCurve('5.4', calc, meas.map((p) => ({ x: p.x + 3, y: p.y })), { axis: 'x' });
  const pen = shifted.regions.find((g) => g.region === 'pen');
  assert.ok(pen.nOut > 0, 'сдвиг края на 3 мм > 2 мм DTA');
  near(pen.mean, 3, 0.3);
  const pdd = tpsCurve(G, beam, 'HFS', { axis: 'pdd' }).points;
  const r = compareTpsCurve('5.4', pdd, pdd.map((p) => ({ x: p.x, y: p.y * (1 + (p.x - 100) / 5000) })), { axis: 'pdd' });
  assert.ok(r.skipped.buildup > 5, 'до максимума — не оценивается (MPPG 5.b не даёт допуска)');
  assert.equal(r.norm.at, 100, 'PDD фотонов — на 10 см');
  near(r.rows.find((x) => x.x === 300).dev, (100 * -0.04) / 1.04, 0.01, 'δ локальная: (1 − 1,04)/1,04');
  assert.equal(r.status, 'out', 'глубже ~20 см δ больше 2 %');
  assert.ok(compareTpsCurve('5.1', pdd, pdd, { axis: 'pdd' }).error, '5.1 кривыми не проверяется');
  assert.ok(isCurveTest('8.2') && !isCurveTest('8.4'));
});

test('электроны 8.2: спад PDD — DTA 3 мм, остальное — 3 % от дозы нормировки; 8.3 — только 5 %', () => {
  const e = [];
  for (let d = 0; d <= 60; d += 1) e.push({ x: d, y: d < 12 ? 80 + (20 * d) / 12 : 100 / (1 + Math.exp((d - 25) / 2.5)) * (1 + Math.exp(-13 / 2.5)) });
  const r = compareTpsCurve('8.2', e.map((p) => ({ x: p.x - 1, y: p.y })), e, { axis: 'pdd', norm: { mode: 'max' } });
  const dta = r.regions.find((g) => g.region === 'edta');
  assert.ok(dta && dta.n > 3);
  near(dta.mean, 1, 0.05, 'сдвиг на 1 мм');
  assert.equal(dta.nOut, 0);
  assert.ok(r.regions.find((g) => g.region === 'enorm'));
  const r3 = compareTpsCurve('8.3', e, e, { axis: 'pdd', norm: { mode: 'max' } });
  assert.deepEqual(r3.regions.map((g) => g.region), ['enorm']);
});

test('запись проверки по кривой: итог по областям и опорные точки без кривых; кривые одного теста — отдельные записи; реестр по худшей за день', () => {
  let j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  setTpsBeam(j, s.id, 'b6', true);
  const calc = tpsCurve(G, beam, 'HFS', { axis: 'x', depthMm: 100 }).points;
  const base = { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'b6', test: '5.4', date: '2026-12-15', plan: { energy: 6, fieldCm: [10, 10], ssdCm: 90, mu: 100 }, source: { kind: 'file', text: 'scan.mcc' } };
  const a = recordTpsCurveCheck(j, { ...base, calc, meas: calc, axis: 'x', depthMm: 100 }, { today: '2026-12-15' });
  assert.ok(a.record, a.error);
  assert.equal(a.record.summary.status, 'pass');
  assert.equal(a.record.curve.axis, 'x');
  assert.ok(a.record.rows.length >= 3 && a.record.rows.length < 12, 'в журнал — опорные точки, не вся кривая');
  assert.ok(!JSON.stringify(a.record).includes('"points"'));
  const pdd = tpsCurve(G, beam, 'HFS', { axis: 'pdd' }).points;
  const b = recordTpsCurveCheck(j, { ...base, calc: pdd, meas: pdd.map((p) => ({ x: p.x, y: p.y * (1 + (p.x - 100) / 2000) })), axis: 'pdd' }, { today: '2026-12-15' });
  assert.equal(b.record.summary.status, 'out');
  assert.equal(b.replaced, false, 'PDD и профиль одного теста в один день — две записи');
  assert.equal(j.tpsChecks.length, 2);
  const cell = registry(j, s.id, s.algorithms[0].id).kinds[0].tests.find((t) => t.test.id === '5.4').cells[0];
  assert.equal(cell.status, 'out', 'день с одной кривой вне допуска — ячейка вне допуска');
  const again = recordTpsCurveCheck(j, { ...base, calc, meas: calc, axis: 'x', depthMm: 100 }, { today: '2026-12-15' });
  assert.equal(again.replaced, true, 'та же кривая в тот же день — замена');
  assert.equal(j.tpsChecks.length, 2);
  assert.ok(recordTpsCurveCheck(j, { ...base, test: '5.1', calc, meas: calc, axis: 'x' }, { today: '2026-12-15' }).error);
  // запись проходит нормализацию журнала (файл журнала) без потерь
  const n = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(n.tpsChecks.find((c) => c.curve?.axis === 'pdd').curve.nPoints, b.record.curve.nPoints);
  assert.ok(keyRows(compareTpsCurve('5.4', calc, calc, { axis: 'x' }), 'x').some((r) => /ось|axis/.test(r.label)));
});

test('кривая СП файлом: корональная плоскость Monaco .4 — профили X и Y через ось; таблица — линия не указана', () => {
  const rows = [];
  for (let v = 20; v >= -20; v -= 1) {
    const r = [];
    for (let x = -30; x <= 30; x += 1) r.push((100 * profModel(x * 2) * profModel(v * 2)).toFixed(1));
    rows.push(r.join(','));
  }
  const text = ['0001108e', 'DateTime,15 декабря 2026 г.,10:00:00 DocNum,1.0', 'PatientID,Phantom', 'PlaneDesc,C:  0.00 cm', 'DoseUnits, cGy, (100%) , -1.0 cGy, Abs', 'Upperleft,-30.0,20.0', 'DosePtsxy,61,41', 'DoseResmm,1.0', ...rows].join('\r\n');
  const pl = parseMonacoPlane(text);
  assert.equal(pl.plane, 'C');
  assert.equal(pl.units, 'cGy');
  assert.equal(pl.x[0], -30);
  assert.equal(pl.v[0], 20);
  const r = tpsFileCurves(text, 'QA.4');
  assert.deepEqual(r.curves.map((c) => c.axis), ['x', 'y']);
  near(r.curves[0].points.find((p) => p.x === 0).y, 100 * profModel(0) ** 2, 0.06);
  assert.equal(r.curves[1].points[0].x, -20, 'вдоль — по возрастанию');
  assert.match(r.note, /Глубину плоскости файл не хранит/);
  assert.ok(tpsFileCurves(text.replace('PlaneDesc,C:', 'PlaneDesc,T:'), 'QA.4').error, 'поперечная плоскость — не профили X/Y');
  assert.ok(parseMonacoPlane(text.split('\r\n').slice(0, 20).join('\r\n')).error, 'обрезанная матрица — ошибка');
  const t = tpsFileCurves('0\t50\n10\t80\n20\t100\n50\t90\n100\t70\n150\t50', 'pdd.txt');
  assert.equal(t.curves[0].axis, '', 'у таблицы линия берётся от измерения');
});

test('кривые СП у системы: отдельно от баз ускорителя, своя на версию системы, сравнение без DICOM', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  s.version = '6.1.4';
  setTpsBeam(j, s.id, 'b6', true);
  const px = tpsCurve(G, beam, 'HFS', { axis: 'x', depthMm: 100 }).points;
  const base = { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'b6', axis: 'x', depthMm: 100, points: px, plan: { energy: 6, fieldCm: [10, 10], ssdCm: 90, mu: 100 }, date: '2026-12-15' };
  const a = saveTpsCurve(j, base);
  assert.equal(a.record.key, tpsCurveKey('x', 100, [10, 10], 90));
  assert.equal(a.record.key, 'x@100@10x10@s90', 'ключ — как у баз листа «PDD и профили»');
  assert.equal(saveTpsCurve(j, base).replaced, true, 'та же версия — замена');
  s.version = '6.2';
  assert.equal(saveTpsCurve(j, base).replaced, false, 'новая версия — своя кривая, прежняя остаётся');
  assert.equal(tpsCurvesOf(j, s.id).length, 2);
  assert.equal(j.machines[0].beams[0].scanBase, undefined, 'базы ускорителя не тронуты');
  const back = unpackGy(a.record.curve);
  near(back.find((p) => p.x === 0).y, px.find((p) => p.x === 0).y, 1e-5);
  assert.equal(compareTpsCurve('5.4', back, px, { axis: 'x' }).status, 'pass');
  const n = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(n.tpsSystems[0].curves.length, 2, 'кривые переживают файл журнала');
  removeTpsCurve(j, s.id, a.record.id);
  assert.equal(tpsCurvesOf(j, s.id).length, 1);
  assert.ok(saveTpsCurve(j, { ...base, beamId: 'zz' }).error);
  assert.ok(saveTpsCurve(j, { ...base, points: px.slice(0, 3) }).error);
});

test('чей расчёт: алгоритм в названии плана, версия из DICOM против карточки', () => {
  assert.deepEqual(algorithmsInText('QA_XVMC_10x10'), ['xvmc']);
  assert.deepEqual(algorithmsInText('01_QAAbsolute6'), []);
  assert.deepEqual(algorithmsInText('PDD CC 6MV', 'file.dcm'), ['cc']);
  assert.deepEqual(algorithmsInText('Pencil beam'), ['pb']);
  assert.deepEqual(algorithmsInText('eMC 6 MeV'), ['emc'], 'eMC — не MC');
  assert.deepEqual(algorithmsInText('ACCURATE'), [], 'буквы внутри слова — не алгоритм');
  assert.equal(algorithmNameWarning({ algo: 'xvmc' }, 'QA_XVMC'), '');
  assert.match(algorithmNameWarning({ algo: 'cc' }, 'QA_XVMC'), /XVMC/);
  assert.equal(algorithmNameWarning({ algo: 'other' }, 'QA_XVMC'), '');
  assert.ok(sameVersion('6.1.4', '6.1.4.0'));
  assert.ok(sameVersion('6.1', '6.1.4.0'));
  assert.ok(!sameVersion('6.2', '6.1.4.0'));
  assert.ok(sameVersion('', '6.1.4.0'), 'версия в карточке не указана — не сверяем');
  const src = { manufacturer: 'Elekta Solutions AB', model: 'Monaco', software: '6.1.4.0' };
  assert.deepEqual(systemWarnings({ product: 'monaco', version: '6.1.4' }, src), []);
  assert.equal(systemWarnings({ product: 'monaco', version: '6.2' }, src).length, 1);
  assert.match(systemWarnings({ product: 'eclipse', version: '' }, src)[0], /Eclipse/);
  assert.deepEqual(systemWarnings({ product: 'other', version: '' }, src), []);
  assert.equal(textHash('abc'), textHash('abc'));
  assert.notEqual(textHash('abc'), textHash('abd'));
  assert.match(tpsFileCurves('pos;dose\n0;1\n1;2\n2;3\n3;4\n4;5\n5;6\n', 't.csv').calcId ?? '', /^f:[0-9a-f]{8}$/);
});

test('один расчёт — один алгоритм: тот же RT Dose или совпадающая кривая у другого алгоритма — ошибка; база по алгоритмам', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  setTpsBeam(j, s.id, 'b6', true);
  const xvmc = s.algorithms[0].id;
  const cc = addAlgorithm(j, s.id, 'cc').id;
  const px = tpsCurve(G, beam, 'HFS', { axis: 'x', depthMm: 100 }).points;
  const base = { tpsId: s.id, beamId: 'b6', axis: 'x', depthMm: 100, points: px, plan: { energy: 6, fieldCm: [10, 10], ssdCm: 90, mu: 100 }, date: '2026-12-15', calcId: '1.2.3.dose' };
  assert.ok(saveTpsCurve(j, { ...base, algId: xvmc }).record);
  assert.ok(saveTpsCurve(j, { ...base, algId: xvmc, axis: 'y' }).record, 'тот же RT Dose у того же алгоритма — можно (PDD, X, Y)');
  const e1 = saveTpsCurve(j, { ...base, algId: cc });
  assert.match(e1.error ?? '', /XVMC/, 'тот же RT Dose под другим алгоритмом');
  assert.ok(calcConflict(j, s.id, cc, '1.2.3.dose'));
  assert.equal(calcConflict(j, s.id, xvmc, '1.2.3.dose'), null);
  // выгружен заново (другой UID), но кривая та же — тоже ошибка
  const e2 = saveTpsCurve(j, { ...base, algId: cc, calcId: '1.2.3.other' });
  assert.match(e2.error ?? '', /тот же расчёт|same calculation/);
  assert.ok(twinCurve(j, s.id, { algId: cc, beamId: 'b6', key: 'x@100@10x10@s90', points: px }));
  // другой алгоритм — другая кривая: проходит
  const pcc = px.map((p) => ({ x: p.x, y: p.y * 1.003 }));
  assert.ok(saveTpsCurve(j, { ...base, algId: cc, calcId: '1.2.3.cc', points: pcc }).record);
  // запись проверки: тот же RT Dose у CC — ошибка
  const rec = { tpsId: s.id, beamId: 'b6', test: '5.4', date: '2026-12-15', plan: base.plan, axis: 'x', depthMm: 100, meas: px };
  const bx = (date) => ({ kind: 'base', text: 'база', base: { kind: 'profile', key: 'x@100@10x10@s90', date } });
  assert.match(recordTpsCurveCheck(j, { ...rec, algId: cc, calc: px, source: bx('2026-12-01'), calcSource: { kind: 'rtdose', id: '1.2.3.dose' } }).error ?? '', /XVMC/);
  const r1 = recordTpsCurveCheck(j, { ...rec, algId: xvmc, calc: px, source: bx('2026-12-01'), calcSource: { kind: 'rtdose', id: '1.2.3.dose', software: '6.1.4.0' } });
  assert.ok(r1.record, r1.error);
  assert.equal(r1.record.curve.calc.id, '1.2.3.dose');
  assert.equal(r1.record.curve.source.base.date, '2026-12-01');
  // CC сравнивали с другой версией базы — замечание
  assert.ok(recordTpsCurveCheck(j, { ...rec, algId: cc, calc: pcc, source: bx('2026-12-10'), calcSource: { kind: 'rtdose', id: '1.2.3.cc' } }).record);
  let notes = curveBaseNotes(j, s.id);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, 'warn');
  // обе — по одной базе
  recordTpsCurveCheck(j, { ...rec, algId: xvmc, date: '2026-12-16', calc: px, source: bx('2026-12-10'), calcSource: { kind: 'rtdose', id: '1.2.3.dose' } }, { today: '2026-12-16' });
  notes = curveBaseNotes(j, s.id);
  assert.equal(notes[0].level, 'ok');
  // база заменена после проверки
  j.machines[0].beams[0].scanBase = { profiles: { 'x@100@10x10@s90': { date: '2026-12-20', curve: [] } } };
  notes = curveBaseNotes(j, s.id);
  assert.equal(notes[0].level, 'warn');
  assert.match(notes[0].text, /заменена|replaced/);
  const n = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(n.tpsSystems[0].curves.find((c) => c.algId === xvmc).calcId, '1.2.3.dose');
});
