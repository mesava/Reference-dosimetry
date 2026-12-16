// Клинические случаи IAEA TECDOC-1583 (прил. A): критерии таблиц случаев, формула A.1 от опорной точки того же поля,
// МЕ против независимого расчёта, контур A–E, запись на фантом и отдельно от реестра MPPG 5.b.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TECDOC_CASES, tecdocCase, defaultRows, compareTecdoc, compareMu, compareContour, recordTecdocCheck, tecdocSummary, SUM } from '../src/core/tps-tecdoc.js';
import { addTps, setTpsBeam, registry, recordTpsCheck } from '../src/core/tps.js';
import { testsFor } from '../src/core/tps-data.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';

test('критерии случаев — по таблицам A.3–A.17 (не по сводке A.18)', () => {
  assert.equal(TECDOC_CASES.length, 8);
  const tol = (c, pt, f = 'F1') => tecdocCase(c).points.find((p) => p.pt === pt).tol[f];
  assert.deepEqual(tecdocCase('1').points.map((p) => [p.pt, p.tol.F1]), [['1', 2], ['3', 2], ['5', 2], ['9', 4], ['10', 3]]);
  assert.equal(tol('4', '6', 'F3'), 3, 'A.9: точка 6, 270° — 3 % (в A.18 — 4 %)');
  assert.equal(tol('4', '6', 'F4'), 4, 'A.9: точка 6, 180° — 4 %');
  assert.equal(tol('4', '10', 'F3'), 4, 'A.9: точка 10, 270° — 4 %');
  assert.equal(tol('5', '2'), 2, 'A.11: 2 % (в A.18 — 3 %)');
  assert.equal(tol('6', '7'), 4, 'A.13: 4 % (в A.18 — 5 %)');
  assert.deepEqual(TECDOC_CASES.map((c) => c.ref), ['3', '1', '3', '5', '2', '3', '5', '5']);
  // у нескольких полей — строка суммы без критерия
  const rows = defaultRows(tecdocCase('4'));
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.filter((r) => r.field === SUM).map((r) => [r.pt, r.tol]), [['5', null], ['6', null], ['10', null]]);
  assert.equal(defaultRows(tecdocCase('1')).length, 5);
});

test('формула A.1: от измеренной дозы в опорной точке того же поля; сумма — от суммы', () => {
  const rows = [
    { pt: '5', field: 'F1', calc: '1,02', meas: '1,00', tol: 2 },
    { pt: '5', field: 'F2', calc: '0,50', meas: '0,50', tol: 3 },
    { pt: '6', field: 'F1', calc: '0,52', meas: '0,50', tol: 2 },
    { pt: '6', field: 'F2', calc: '0,26', meas: '0,25', tol: 3 },
    { pt: '6', field: SUM, calc: '0,78', meas: '0,75', tol: '' },
    { pt: '5', field: SUM, calc: '1,52', meas: '1,50', tol: '' },
  ];
  const r = compareTecdoc(rows, '5');
  assert.ok(Math.abs(r.rows[0].dev - 2) < 1e-9);
  assert.ok(Math.abs(r.rows[2].dev - 2) < 1e-9, '0,02 Гр от 1,00 Гр опорной точки поля F1, а не 4 % от 0,50');
  assert.ok(Math.abs(r.rows[3].dev - 2) < 1e-9, '0,01 от 0,50 (F2)');
  assert.ok(Math.abs(r.rows[4].dev - 2) < 1e-9, 'сумма — от 1,50');
  assert.equal(r.rows[4].ok, null, 'без критерия — справочно');
  assert.equal(r.status, 'pass');
  assert.equal(r.n, 6);
  // нет измерения в опорной точке поля — ошибка строки
  const miss = compareTecdoc([{ pt: '6', field: 'F1', calc: 1, meas: 1, tol: 3 }], '5');
  assert.ok(miss.rows[0].error);
  assert.equal(miss.status, 'none');
  assert.equal(compareTecdoc([{ pt: '3', field: 'F1', calc: '1,035', meas: '1', tol: 3 }], '3').status, 'out');
  assert.equal(compareTecdoc([{ pt: '3', field: 'F1', calc: '1,02', meas: '1', tol: '' }], '3').status, 'notol');
});

test('МЕ — от независимого расчёта, допуск свой; контур — мм, 2 мм', () => {
  const m = compareMu([{ field: 'F1', tps: '102', manual: '100' }, { field: 'F2', tps: '', manual: '' }], '');
  assert.ok(Math.abs(m[0].dev - 2) < 1e-9);
  assert.equal(m[0].ok, null);
  assert.equal(compareMu([{ field: 'F1', tps: 103, manual: 100 }], 2)[0].ok, false);
  const c = compareContour([{ id: 'A', nominal: '300', measured: '301,5' }, { id: 'B', nominal: '200', measured: '197,5' }, { id: 'C', nominal: '', measured: '' }]);
  assert.equal(c.n, 2);
  assert.equal(c.nOut, 1);
  assert.equal(c.status, 'out');
  assert.equal(compareContour([{ id: 'A', nominal: 300, measured: 302.5 }], 3).status, 'pass');
});

test('запись случая: свой фантом, МЕ вне допуска отделения, отдельно от реестра MPPG 5.b', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  j.tpsSystems[0].algorithms = [{ id: 'a1', algo: 'cc' }];
  setTpsBeam(j, s.id, 'b6', true);
  const base = { tpsId: s.id, algId: 'a1', beamId: 'b6', date: '2026-12-10', today: '2026-12-16' };
  const rows = [{ pt: '3', field: 'F1', calc: '2,01', meas: '2,00', tol: '2' }, { pt: '9', field: 'F1', calc: '1,35', meas: '1,30', tol: '4' }];
  assert.ok(recordTecdocCheck(j, { ...base, caseId: '1', phantom: '', ref: '3', rows }).error, 'фантом обязателен');
  assert.ok(recordTecdocCheck(j, { ...base, caseId: '1', phantom: 'EasyCube', ref: '', rows }).error, 'опорная точка обязательна');
  const r = recordTecdocCheck(j, { ...base, caseId: '1', phantom: 'EasyCube', ref: '3', rows, mu: [{ field: 'F1', tps: '230', manual: '224' }], muTol: '2' }, { today: '2026-12-16' });
  assert.equal(r.error, undefined);
  assert.equal(r.record.test, 'T1');
  assert.equal(r.record.summary.status, 'out', 'точки в критерии, но МЕ +2,7 % при допуске 2 %');
  assert.equal(r.record.tecdoc.phantom, 'EasyCube');
  assert.equal(r.record.rows.length, 2);
  assert.ok(Math.abs(r.record.rows[1].dev - 2.5) < 1e-6, 'точка 9: 0,05 Гр от 2,00 Гр опорной');
  // другой фантом — своя запись, тот же — замена
  recordTecdocCheck(j, { ...base, caseId: '1', phantom: 'CIRS 002LFC', ref: '3', rows }, { today: '2026-12-16' });
  const again = recordTecdocCheck(j, { ...base, caseId: '1', phantom: 'easycube', ref: '3', rows }, { today: '2026-12-16' });
  assert.equal(again.replaced, true);
  assert.equal(j.tpsChecks.length, 2);
  const a1 = recordTecdocCheck(j, { ...base, caseId: 'A1', phantom: 'CIRS 002LFC', contour: [{ id: 'A', nominal: '300', measured: '301' }] }, { today: '2026-12-16' });
  assert.equal(a1.record.test, 'TA1');
  assert.equal(a1.record.summary.status, 'pass');
  const sum = tecdocSummary(j, { tpsId: s.id, algId: 'a1', beamId: 'b6' });
  assert.deepEqual(Object.keys(sum).sort(), ['1', 'A1']);
  // в реестр MPPG 5.b не входят; напрямую не записываются
  assert.ok(!testsFor('photon').some((t) => t.id.startsWith('T')));
  assert.equal(testsFor('photon', { tecdoc: true }).length, 9);
  assert.ok(!registry(j, s.id, 'a1').kinds[0].tests.some((row) => row.test.id.startsWith('T')));
  assert.ok(recordTpsCheck(j, { ...base, test: 'T2', rows }).error);
});
