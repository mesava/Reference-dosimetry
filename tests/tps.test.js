// Система планирования (0.92.0): тесты AAPM MPPG 5.b с допусками (табл. 4–10), отклонение δ (IAEA TRS-430, разд. 5.3.3,
// ур. 6), доверительный предел Δ = |среднее| + 1,5·SD (разд. 5.3.4, ур. 7), электронная плотность ±0,02 (TECDOC-1583),
// системы, алгоритмы, реестр, запись проверок и нормализация журнала.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TESTS, testOf, testsFor, deviation, confidenceLimit, regionTol, compareTps, checkStatus, calibrationDose, addTps, updateTps, removeTps,
  addAlgorithm, updateAlgorithm, removeAlgorithm, setTpsBeam, tpsCandidateBeams, registry, setNotApplicable, recordTpsCheck, removeTpsCheck, ALGORITHMS,
} from '../src/core/tps.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';
import { mergeJournals } from '../src/core/journal-merge.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);

test('допуски тестов — как в MPPG 5.b: 5.1 и 8.1 0,5 %, 5.3 2 %, 5.4–5.9 2 %/5 %/2 мм/3 %, 6.2 3 %, 8.2 3 %/3 мм, 8.3 5 %, 8.4 7 %', () => {
  assert.deepEqual(testOf('5.1').regions, { local: 0.5 });
  assert.deepEqual(testOf('8.1').regions, { local: 0.5 });
  assert.deepEqual(testOf('5.2').regions, { local: null }, 'табл. 4: «в пределах статистической неопределённости, сетки и материалов» — числа нет');
  assert.deepEqual(testOf('5.3').regions, { local: 2 });
  for (const id of ['5.4', '5.5', '5.6', '5.7', '5.8', '5.9']) assert.deepEqual(testOf(id).regions, { high1: 2, highN: 5, pen: 2, tail: 3 }, id);
  assert.deepEqual(testOf('6.1').regions, { red: 0.02 }, 'TECDOC-1583: ±0,02 относительно воды');
  assert.deepEqual(testOf('6.2').regions, { local: 3 });
  assert.deepEqual(testOf('8.2').regions, { enorm: 3, edta: 3 });
  assert.deepEqual(testOf('8.3').regions, { enorm: 5 });
  assert.deepEqual(testOf('8.4').regions, { local: 7 });
  assert.equal(testsFor('photon').length, 17, '5.1–7.5 и плановый контроль 9.1');
  assert.equal(testsFor('electron').length, 5, '8.1–8.4 и плановый контроль 9.1');
  // IMRT/VMAT (0.94.0): 7.1 — кривая без числа допуска, 7.2 — 2 % (разд. 7.2, рек. 3), 7.3–7.4 — камера 2 %/3 % от
  // предписанной и γ, 7.5 — сквозная 5 % (табл. 9)
  assert.deepEqual(TESTS.filter((t) => t.id.startsWith('7.')).map((t) => t.mode), ['points', 'points', 'plan', 'plan', 'plan']);
  assert.equal(regionTol('7.1', 'high1'), NaN);
  assert.equal(regionTol('7.2', 'local'), 2);
  assert.equal(regionTol('7.3', 'rxLow'), 2);
  assert.equal(regionTol('7.4', 'rxHigh'), 3);
  assert.equal(regionTol('7.5', 'rxLow'), 5);
});

test('отклонение: локальное (TRS-430, ур. 6), от дозы нормировки, DTA и абсолютное', () => {
  near(deviation('local', 1.005, 1.0), 0.5, 1e-12);
  near(deviation('high1', 98, 100), -2, 1e-12);
  // хвост: 3 % от дозы в поле, а не от местной малой дозы (MPPG 5.b, табл. 6)
  near(deviation('tail', 4, 2, 100), 2, 1e-12);
  assert.ok(Number.isNaN(deviation('tail', 4, 2)), 'без дозы нормировки — нет числа');
  near(deviation('pen', 51.5, 50), 1.5, 1e-12);
  near(deviation('red', 1.04, 1.02), 0.02, 1e-12);
  assert.ok(Number.isNaN(deviation('local', 1, 0)));
  assert.ok(Number.isNaN(deviation('local', '', 1)));
  near(deviation('local', '1,01', '1'), 1, 1e-9, 'запятая как десятичный разделитель');
});

test('Δ = |среднее| + 1,5·SD (TRS-430, ур. 7; Venselaar et al. 2001)', () => {
  const r = confidenceLimit([1, 2, 3]);
  assert.equal(r.n, 3);
  near(r.mean, 2, 1e-12);
  near(r.sd, 1, 1e-12);
  near(r.delta, 3.5, 1e-12);
  near(confidenceLimit([-1, -2, -3]).delta, 3.5, 1e-12, 'знак среднего не важен');
  assert.equal(confidenceLimit([2]).delta, 2);
  assert.equal(confidenceLimit([]).n, 0);
});

test('сравнение в точках: итог по областям, точки вне допуска, свой допуск, область без числа', () => {
  const r = compareTps('5.4', [
    { label: 'ось, 10 см', region: 'high1', calc: 101, meas: 100 },
    { label: 'ось, 20 см', region: 'high1', calc: 97.5, meas: 100 },
    { label: 'край', region: 'pen', calc: 52, meas: 50.5 },
    { label: 'хвост', region: 'tail', calc: 3, meas: 2 },
    { label: 'пусто', region: 'high1', calc: '', meas: 100 },
  ], { norm: 100 });
  assert.equal(r.n, 4);
  assert.equal(r.status, 'out');
  const h = r.regions.find((g) => g.region === 'high1');
  assert.equal(h.n, 2);
  assert.equal(h.nOut, 1);
  near(h.maxAbs, 2.5, 1e-12);
  assert.equal(r.rows[2].ok, true);
  assert.equal(r.rows[3].ok, true);
  // отделение строже источника: 1 % — точка с 1,5 % вне
  const own = compareTps('5.3', [{ calc: 101.5, meas: 100 }], { tol: { local: 1 } });
  assert.equal(own.rows[0].tol, 1);
  assert.equal(own.status, 'out');
  assert.equal(regionTol('5.3', 'local', { local: '' }), 2);
  // 5.2: числа в источнике нет
  assert.equal(compareTps('5.2', [{ calc: 1, meas: 1 }]).status, 'notol');
  assert.equal(compareTps('5.2', [{ calc: 1, meas: 1 }], { tol: { local: 1 } }).status, 'pass');
  // неизвестная область — первая область теста
  assert.equal(compareTps('5.1', [{ region: 'pen', calc: 1, meas: 1 }]).rows[0].region, 'local');
  assert.equal(compareTps('5.1', []).status, 'none');
});

test('итог проверки: решение физика важнее автоматического', () => {
  assert.equal(checkStatus({ summary: { status: 'out' }, verdict: 'accept' }), 'pass');
  assert.equal(checkStatus({ summary: { status: 'pass' }, verdict: 'reject' }), 'out');
  assert.equal(checkStatus({ summary: { status: 'pass' } }), 'pass');
  assert.equal(checkStatus({ summary: { status: 'notol' } }), 'none');
  assert.equal(checkStatus(null), 'none');
});

function journal() {
  const j = normalizeJournal({
    ...newJournal(),
    machines: [
      { id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon' }, { id: 'e6', name: '6 МэВ', kind: 'electron' }, { id: 'off', name: '18 МВ', kind: 'photon', active: false }] },
      { id: 'co', name: 'Theratron', kind: 'cobalt', beams: [{ id: 'c1', name: '⁶⁰Co', kind: 'cobalt' }] },
    ],
    sessions: [
      { id: 's1', machineId: 'm1', date: '2026-11-01', mode: 'cal', protocol: 'trs', beams: [{ beamId: 'b6', summary: { ok: true, DperMU: 0.665, DmaxPerMU: 0.998, at: 'dmax' } }] },
      { id: 's2', machineId: 'm1', date: '2026-12-01', mode: 'cal', protocol: 'trs', beams: [{ beamId: 'b6', summary: { ok: true, DperMU: 0.667, DmaxPerMU: 1.001, at: 'dmax' } }] },
      { id: 's3', machineId: 'm1', date: '2026-12-05', mode: 'check', protocol: 'trs', beams: [{ beamId: 'b6', summary: { ok: true, DperMU: 0.7, DmaxPerMU: 1.05, at: 'dmax' } }] },
    ],
  });
  return j;
}

test('доза на МЕ для 5.1/8.1 — из последней калибровки журнала (не из проверки выхода)', () => {
  const j = journal();
  const c = calibrationDose(j, 'b6');
  assert.equal(c.date, '2026-12-01');
  assert.equal(c.zref, 0.667);
  assert.equal(c.max, 1.001);
  assert.equal(calibrationDose(j, 'b6', '2026-11-15').date, '2026-11-01');
  assert.equal(calibrationDose(j, 'e6'), null);
});

test('система: алгоритмы, пучки, реестр, неприменимые тесты, запись и удаление проверок', () => {
  const j = journal();
  assert.deepEqual(tpsCandidateBeams(j).map((x) => x.beam.id), ['b6', 'e6'], 'только фотоны и электроны в работе');
  const s = addTps(j, { product: 'monaco' });
  assert.equal(s.algorithms[0].algo, 'xvmc');
  updateTps(j, s.id, { name: 'Monaco', version: '6.1.4', product: 'нет такой' });
  assert.equal(s.product, 'other');
  const cc = addAlgorithm(j, s.id, 'cc');
  updateAlgorithm(j, s.id, cc.id, { grid: '3' });
  assert.equal(cc.grid, '3');
  setTpsBeam(j, s.id, 'b6', true);
  setTpsBeam(j, s.id, 'e6', true);
  setTpsBeam(j, s.id, 'e6', true);
  assert.deepEqual(s.beams, ['b6', 'e6']);
  const xv = s.algorithms[0];
  // XVMC считает и фотоны, и электроны; CC — только фотоны
  assert.deepEqual(registry(j, s.id, xv.id).kinds.map((k) => k.kind), ['photon', 'electron']);
  assert.deepEqual(registry(j, s.id, cc.id).kinds.map((k) => k.kind), ['photon']);
  assert.equal(registry(j, s.id, cc.id).counts.none, 17);
  // ошибки ввода
  const base = { tpsId: s.id, algId: xv.id, beamId: 'b6', test: '5.1', date: '2026-12-10', rows: [{ calc: 1.003, meas: 1.001 }] };
  assert.ok(recordTpsCheck(j, { ...base, test: '8.1' }).error, 'тест электронов для фотонов');
  assert.ok(recordTpsCheck(j, { ...base, algId: cc.id, beamId: 'e6', test: '8.1' }).error, 'CC не считает электроны');
  assert.ok(recordTpsCheck(j, { ...base, date: '2099-01-01' }, { today: '2026-12-14' }).error, 'дата в будущем');
  assert.ok(recordTpsCheck(j, { ...base, rows: [] }).error);
  assert.ok(recordTpsCheck(j, { ...base, test: '7.3', rows: [] }).error, '7.3 — только через проверку плана');
  assert.ok(recordTpsCheck(j, { ...base, test: '7.3', verdict: 'accept', notes: 'x' }).error, '7.3 — только через проверку плана');
  assert.ok(recordTpsCheck(j, { ...base, test: '5.2' }).error, '5.2 без допуска и без решения');
  // запись
  const r1 = recordTpsCheck(j, { ...base, staff: 'Иванов' }, { today: '2026-12-14' });
  assert.equal(r1.record.summary.status, 'pass');
  near(r1.record.rows[0].dev, 0.1998, 1e-4);
  // тот же день — замена, а не вторая запись
  const r2 = recordTpsCheck(j, { ...base, rows: [{ calc: 1.01, meas: 1.001 }] }, { today: '2026-12-14' });
  assert.equal(r2.replaced, true);
  assert.equal(j.tpsChecks.length, 1);
  assert.equal(r2.record.summary.status, 'out');
  // вне допуска, но физик принимает — только с основанием
  assert.ok(recordTpsCheck(j, { ...base, rows: [{ calc: 1.01, meas: 1.001 }], verdict: 'accept' }, { today: '2026-12-14' }).error);
  const r3 = recordTpsCheck(j, { ...base, rows: [{ calc: 1.01, meas: 1.001 }], verdict: 'accept', notes: 'модель подстроена 11.12' }, { today: '2026-12-14' });
  assert.equal(checkStatus(r3.record), 'pass');
  const reg = registry(j, s.id, xv.id);
  const cell = reg.kinds[0].tests.find((t) => t.test.id === '5.1').cells[0];
  assert.equal(cell.status, 'pass');
  assert.equal(cell.n, 1);
  // 5.9 неприменим (нет динамического клина)
  setNotApplicable(j, s.id, xv.id, 'b6', '5.9', 'динамического клина нет');
  assert.equal(registry(j, s.id, xv.id).kinds[0].tests.find((t) => t.test.id === '5.9').cells[0].status, 'na');
  setNotApplicable(j, s.id, xv.id, 'b6', '5.9', '');
  assert.equal(registry(j, s.id, xv.id).kinds[0].tests.find((t) => t.test.id === '5.9').cells[0].status, 'none');
  // удалять систему и алгоритм с проверками нельзя
  assert.ok(removeAlgorithm(j, s.id, xv.id).error);
  assert.ok(removeTps(j, s.id).error);
  removeTpsCheck(j, r3.record.id);
  assert.ok(removeAlgorithm(j, s.id, xv.id).ok);
  assert.ok(removeTps(j, s.id).ok);
  assert.equal(j.tpsSystems.length, 0);
});

test('журнал: системы и проверки переживают сохранение и слияние', () => {
  const j = journal();
  const s = addTps(j, { product: 'eclipse' });
  assert.equal(s.algorithms[0].algo, 'aaa');
  setTpsBeam(j, s.id, 'b6', true);
  recordTpsCheck(j, { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'b6', test: '5.3', date: '2026-12-10', rows: [{ label: 'PDD 20 см', calc: 38.9, meas: 38.6 }] }, { today: '2026-12-14' });
  const back = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.deepEqual(back.tpsSystems, j.tpsSystems);
  assert.deepEqual(back.tpsChecks, j.tpsChecks);
  // старый журнал без раздела — пустые списки
  const old = normalizeJournal({ ...newJournal() });
  assert.deepEqual(old.tpsSystems, []);
  assert.deepEqual(old.tpsChecks, []);
  // мусор отбрасывается, неизвестный алгоритм — «другой»
  const bad = normalizeJournal({ ...newJournal(), tpsSystems: [null, { name: 'X', product: 'zzz', algorithms: [{ algo: 'zzz' }], beams: ['a', 5], na: { k: 1 } }], tpsChecks: ['x', { test: '5.1' }] });
  assert.equal(bad.tpsSystems.length, 1);
  assert.equal(bad.tpsSystems[0].product, 'other');
  assert.equal(bad.tpsSystems[0].algorithms[0].algo, 'other');
  assert.deepEqual(bad.tpsSystems[0].beams, ['a']);
  assert.deepEqual(bad.tpsSystems[0].na, { k: '1' });
  assert.equal(bad.tpsChecks.length, 1);
  assert.ok(bad.tpsChecks[0].id);
  // две стороны добавили по проверке — обе в итоге
  const mine = structuredClone(back);
  const theirs = structuredClone(back);
  recordTpsCheck(mine, { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'b6', test: '5.1', date: '2026-12-11', rows: [{ calc: 1, meas: 1 }] }, { today: '2026-12-14' });
  recordTpsCheck(theirs, { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'b6', test: '6.2', date: '2026-12-12', rows: [{ calc: 1, meas: 1 }] }, { today: '2026-12-14' });
  const m = mergeJournals(back, mine, theirs);
  assert.equal(m.conflicts.length, 0);
  assert.equal(m.journal.tpsChecks.length, 3);
});

test('алгоритмы: PB неприемлем в неоднородной среде (MPPG 5.b, разд. 6.2, рек. 1)', () => {
  assert.equal(ALGORITHMS.pb.hetero, false);
  assert.equal(ALGORITHMS.cc.hetero, true);
  assert.equal(ALGORITHMS.xvmc.hetero, true);
  assert.equal(testOf('6.2').hetero, true);
});
