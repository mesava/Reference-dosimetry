// Выходные факторы (0.88.0): эквивалентный квадрат (Sterling et al. 1964), Ω = M/M_10×10 с пересчётом к d_max по PDD и
// TMR (TRS-398 Rev.1, разд. 5.6.2, 6.7.2), поправка s_w,air для камеры в электронах (разд. 7.7.2, табл. 22), допуски
// TG-142 (табл. III), разбор таблиц системы планирования, база с заменой и история, запись измерений и тренд.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  equivSquare, ofKey, ofKeyText, parseOfKey, rowKey, rowText, ofTol, parseOfTable, parseReadings, computeOf, compareOf, meanOf,
  setOfBase, removeOfBase, recordOfCheck, removeOfCheck, ofSeries, ofKeys, formRowsFromBase, defaultConditions,
} from '../src/core/output-factors.js';
import { normalizeJournal } from '../src/core/journal.js';

const T22 = JSON.parse(readFileSync(new URL('./data/trs398_table22.json', import.meta.url), 'utf8'));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);

test('эквивалентный квадрат 2AB/(A+B) = 4·площадь/периметр (Sterling et al. 1964)', () => {
  assert.equal(equivSquare(10, 10), 10);
  assert.equal(equivSquare(5, 20), 8);
  near(equivSquare(4, 40), (4 * 160) / 88, 1e-12);
  assert.ok(Number.isNaN(equivSquare(0, 10)));
});

test('допуск TG-142 (табл. III, ежегодно): фотоны 1 % от 4×4 см, 2 % меньше; электронные аппликаторы 2 %', () => {
  assert.equal(ofTol('photon', 4), 1);
  assert.equal(ofTol('photon', 3.99), 2);
  assert.equal(ofTol('cobalt', 10), 1);
  assert.equal(ofTol('electron', NaN), 2);
});

test('ключи: геометрия, расстояние, глубина или d_max, клин; строки — поле или аппликатор с вырезкой', () => {
  assert.equal(ofKey({ setup: 'sad', distCm: 100, depthCm: 10, toDmax: 'none' }), 'of@sad100@d10');
  assert.equal(ofKey({ setup: 'ssd', distCm: 100, depthCm: 10, toDmax: 'pdd', wedge: 60 }), 'of@ssd100@dmax@w60');
  assert.equal(ofKey({ setup: 'ssd', distCm: 100 }, 'electron'), 'of@ssd100');
  assert.deepEqual(parseOfKey('of@sad100@d5'), { setup: 'sad', distCm: 100, electron: false, atDmax: false, depthCm: 5, wedge: 0 });
  assert.equal(ofKeyText('of@ssd100@dmax@w60'), 'РИП 100 см, приведены к d_max, клин 60°');
  assert.equal(rowKey({ x: 5, y: 20 }, 'photon'), '5x20');
  assert.equal(rowKey({ applicator: '10×10', cutout: 'круг 4' }, 'electron'), 'a10x10@cкруг 4');
  assert.equal(rowText('a10x10@cкруг 4'), 'аппликатор 10×10, вырезка круг 4');
  assert.equal(rowText('5x20'), '5×20 см');
  assert.equal(defaultConditions('cobalt').distCm, 80);
});

test('таблица системы планирования: матрица X × Y (как в Eclipse), столбцы, электроны', () => {
  const m = parseOfTable('Y\\X\t5\t10\n5\t0,930\t0,955\n10\t0,948\t1,000', 'photon');
  assert.equal(m.format, 'matrix');
  assert.deepEqual(m.rows.map((r) => [r.key, r.of]), [['5x5', 0.93], ['10x5', 0.955], ['5x10', 0.948], ['10x10', 1]]);
  const c = parseOfTable('Поле;Ω\n10x10;1,000\n5×5;0,950\n3;0,88\n4;20;0,93', 'photon');
  assert.deepEqual(c.rows.map((r) => r.key), ['10x10', '5x5', '3x3', '4x20']);
  assert.equal(c.skipped, 1);
  const p = parseOfTable('10x10\t1.000\n5x5\t0.950', 'photon');
  assert.equal(p.rows[1].of, 0.95);
  const e = parseOfTable('6x6;0,98\n10x10;1\n10x10;круг 4;0,92', 'electron');
  assert.deepEqual(e.rows.map((r) => r.key), ['a6x6', 'a10x10', 'a10x10@cкруг 4']);
  const rd = parseReadings('10;10;20,01\n5x5;18,6;80,1', 'photon');
  assert.deepEqual(rd.rows.map((r) => [r.x, r.y, r.m, r.conv]), [['10', '10', '20,01', ''], ['5', '5', '18,6', '80,1']]);
  const re = parseReadings('10x10;;2,1;10\n6x6;1,9;9,6', 'electron');
  assert.deepEqual(re.rows.map((r) => [r.applicator, r.cutout, r.z, r.m]), [['10x10', '', '2,1', '10'], ['6x6', '', '1,9', '9,6']]);
  near(meanOf('13.17, 13.19'), 13.18, 1e-12);
});

test('Ω = M/M_10×10; к d_max по PDD и TMR (TRS-398 Rev.1, разд. 6.7.2); строки без показания не ошибка', () => {
  const rows = [{ x: '10', y: '10', m: '20,00 20,02', conv: '66,8' }, { x: '5', y: '5', m: '18,61', conv: '62,9' }, { x: '20', y: '20', m: '', conv: '' }];
  const a = computeOf('photon', { rows, conditions: { setup: 'sad', distCm: 100, depthCm: 10, toDmax: 'none' }, detectorType: 'chamber' });
  near(a.rows[1].of, 18.61 / 20.01, 1e-12);
  assert.equal(a.rows[0].isRef, true);
  assert.equal(a.rows[2].empty, true);
  assert.deepEqual(a.rows[2].errors, []);
  assert.ok(a.ok);
  const b = computeOf('photon', { rows, conditions: { setup: 'ssd', distCm: 100, depthCm: 10, toDmax: 'pdd' }, detectorType: 'chamber' });
  near(b.rows[1].of, (18.61 / 20.01) * (66.8 / 62.9), 1e-12);
  const t = computeOf('photon', { rows: [{ x: '10', y: '10', m: '1', conv: '0,78' }, { x: '5', y: '5', m: '0,93', conv: '0,75' }], conditions: { setup: 'sad', toDmax: 'tmr' } });
  near(t.rows[1].of, 0.93 * (0.78 / 0.75), 1e-12);
  const bad = computeOf('photon', { rows: [{ x: '10', y: '10', m: '1', conv: '78' }, { x: '5', y: '5', m: '0,93', conv: '0,75' }], conditions: { setup: 'sad', toDmax: 'tmr' } });
  assert.match(bad.messages.find((m) => m.level === 'error').text, /TMR больше 1,2/);
  const noRef = computeOf('photon', { rows: [{ x: '5', y: '5', m: '1' }] });
  assert.equal(noRef.ok, false);
  assert.match(noRef.messages[0].text, /Нет опорного поля 10×10 см/);
});

test('предупреждения: малые поля (MPPG 8.b, D11; TRS-483), центрирование до 5×5 см, БВФ с камерой, клин', () => {
  const r = computeOf('photon', { rows: [{ x: '10', y: '10', m: '1' }, { x: '2', y: '2', m: '0,8' }], conditions: { wedge: 60 }, detectorType: 'chamber', fff: true, lengthMm: 23 });
  const t = r.messages.map((m) => m.text).join('\n');
  assert.match(t, /меньше 3×3 см[\s\S]*TRS-483/);
  assert.match(t, /меньше примерно 5×5 см/);
  assert.match(t, /Пучок БВФ[\s\S]*23 мм/);
  assert.match(t, /Клин: детектор/);
  assert.equal(r.rows[1].tol, 2);
});

test('электроны, камера: поправка s_w,air(z)/s_w,air(z_опорн.) воспроизводит отношения табл. 22 TRS-398 Rev.1', () => {
  // по каждому R50 таблицы: опорная точка — z/R50 = 0,5, поле — 0,3 и 0,7
  const j0 = T22.zr50.indexOf(0.5);
  for (const [j, r50] of T22.r50.entries()) {
    for (const y of [0.3, 0.7]) {
      const i = T22.zr50.indexOf(y);
      const res = computeOf('electron', { rows: [{ applicator: '10x10', z: String(0.5 * r50), m: '10', ref: true }, { applicator: '6x6', z: String(y * r50), m: '10' }], detectorType: 'chamber', r50: String(r50) });
      near(res.rows[1].corr, T22.sw[i][j] / T22.sw[j0][j], 0.0012, `R50 = ${r50}, z/R50 = ${y}`);
    }
  }
  // диод — без поправки; без R50 у камеры — ошибка
  const d = computeOf('electron', { rows: [{ applicator: '10x10', z: '2', m: '10' }, { applicator: '6x6', z: '1,5', m: '9,7' }], detectorType: 'diode' });
  near(d.rows[1].of, 0.97, 1e-12);
  const e = computeOf('electron', { rows: [{ applicator: '10x10', z: '2', m: '10' }, { applicator: '6x6', z: '1,5', m: '9,7' }], detectorType: 'chamber', r50: '' });
  assert.match(e.messages[0].text, /нужен R50/);
});

const J0 = () => normalizeJournal({
  app: 'reference-dosimetry', module: 'journal', version: 5,
  machines: [{ id: 'm1', name: 'Линак', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }] }],
});

test('база из системы планирования, измерение с отличием и допуском, замена базы с причиной, тренд по полям', () => {
  let j = J0();
  const key = 'of@sad100@d10';
  const tps = parseOfTable('10x10;1\n5x5;0,930\n3x3;0,870', 'photon');
  let r = setOfBase(j, 'b6', { key, date: '2025-12-01', source: 'tps', tps: 'Eclipse', rows: tps.rows }, { today: '2026-12-11' });
  assert.equal(r.replaced, false);
  j = r.journal;
  assert.deepEqual(ofKeys(j, 'b6'), [key]);
  const res1 = computeOf('photon', { rows: [{ x: '10', y: '10', m: '20' }, { x: '5', y: '5', m: '18,6' }, { x: '3', y: '3', m: '17' }] });
  const cmp = compareOf(res1.rows, j.machines[0].beams[0].ofBase[key], 'photon');
  near(cmp.rows.find((x) => x.key === '3x3').dev, (0.85 / 0.87 - 1) * 100, 1e-9);
  assert.equal(cmp.rows.find((x) => x.key === '3x3').status, 'out'); // −2,3 % при допуске 2 %
  assert.equal(cmp.rows.find((x) => x.key === '5x5').status, 'ok');
  assert.equal(cmp.nOut, 1);
  r = recordOfCheck(j, 'b6', { key, date: '2026-03-10', result: res1, detector: 'PTW 31010' }, { today: '2026-12-11' });
  j = r.journal;
  assert.equal(j.ofChecks[0].summary.nOut, 1);
  assert.equal(j.ofChecks[0].rows.find((x) => x.key === '3x3').tol, 2);
  // та же дата — запись заменяется
  r = recordOfCheck(j, 'b6', { key, date: '2026-03-10', result: res1 }, { today: '2026-12-11' });
  assert.equal(r.replaced, true);
  j = r.journal;
  assert.equal(j.ofChecks.length, 1);
  // будущая дата — ошибка; нет базы — ошибка
  assert.match(recordOfCheck(j, 'b6', { key, date: '2027-01-01', result: res1 }, { today: '2026-12-11' }).error, /в будущем/);
  assert.match(recordOfCheck(j, 'b6', { key: 'of@ssd100@d10', date: '2026-03-10', result: res1 }, { today: '2026-12-11' }).error, /нет базовой таблицы/);
  // замена базы — нужна причина; прежняя — в истории
  assert.match(setOfBase(j, 'b6', { key, date: '2026-04-01', rows: tps.rows }).error, /причину/);
  r = setOfBase(j, 'b6', { key, date: '2026-04-01', reason: 'tps', source: 'tps', rows: tps.rows });
  j = r.journal;
  assert.equal(r.replaced, true);
  assert.equal(j.machines[0].beams[0].ofBaseHistory.length, 1);
  const s = ofSeries(j, 'b6', key);
  assert.deepEqual(s.fields, ['3x3', '5x5']);
  assert.deepEqual(s.series[0].points.map((p) => [p.date, p.status]), [['2025-12-01', 'base'], ['2026-03-10', 'out'], ['2026-04-01', 'base']]);
  assert.equal(formRowsFromBase(j.machines[0].beams[0].ofBase[key], 'photon').length, 3);
  // журнал из файла: измерения и база сохраняются
  const j2 = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(j2.ofChecks.length, 1);
  assert.ok(j2.machines[0].beams[0].ofBase[key]);
  j = removeOfCheck(j, j.ofChecks[0].id);
  assert.equal(j.ofChecks.length, 0);
  j = removeOfBase(j, 'b6', key).journal;
  assert.deepEqual(Object.keys(j.machines[0].beams[0].ofBase), []);
});
