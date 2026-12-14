// Годовой отчёт по аппарату (0.91.0): период, журнал на дату, калибровки плановые и внеплановые (с причинами по правилу
// 0.90.0 — состояние пучка накануне), выход за период (как найдено, вне порога, перерывы, сигналы), дозиметры, ремонт.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal } from '../src/core/journal.js';
import { annualReport, reportTotals, journalUntil, periodError, yearPeriod, reportYears } from '../src/core/annual-report.js';

const machine = { id: 'm1', name: 'Линак-1', kind: 'linac', beams: [
  { id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: {} },
  { id: 'b10', kind: 'photon', name: '10 МВ', active: true, form: {} },
  { id: 'old', kind: 'photon', name: '18 МВ', active: false, form: {} },
] };
const chamber = { id: 'c1', form: { ch_model: 'PTW30013', ch_serial: '1' }, calDate: '2025-06-01', dueDate: '2027-06-01', calCert: '77' };
const electrometer = { id: 'el1', form: { el_model: 'UNIDOS', el_serial: '5' }, dueDate: '2027-01-01' };
const sum = (deviation, extra = {}) => ({ ok: true, deviation, tol: 2, status: Math.abs(deviation) > 2 ? 'out' : 'ok', value: 1, quality: NaN, source: 'main', preDeviation: NaN, ...extra });
const bm = (beamId, deviation, extra = {}) => ({ beamId, chamberId: 'c1', electrometerId: 'el1', form: {}, summary: sum(deviation, extra) });
const sess = (id, date, beams, mode = 'cal') => ({ id, machineId: 'm1', date, mode, protocol: 'trs', staff: [''], env: {}, beams });
const synth = (sessions, more = {}) => normalizeJournal({ ...newJournal(), chambers: [chamber], electrometers: [electrometer], machines: [structuredClone(machine)], sessions, ...more });

test('Период: год до сегодняшнего дня; ошибки; годы с записями', () => {
  assert.deepEqual(yearPeriod(2025, '2026-03-01'), { from: '2025-01-01', to: '2025-12-31' });
  assert.deepEqual(yearPeriod(2026, '2026-03-01'), { from: '2026-01-01', to: '2026-03-01' });
  assert.equal(periodError('2026-01-01', '2026-12-31'), '');
  assert.match(periodError('', '2026-12-31'), /начало/);
  assert.match(periodError('2026-05-01', '2026-01-01'), /раньше/);
  const j = synth([sess('s1', '2024-05-01', [bm('b6', 0)]), sess('s2', '2025-05-01', [bm('b6', 0)])]);
  assert.deepEqual(reportYears(j, 'm1', '2026-03-01'), ['2026', '2025', '2024']);
});

test('Журнал на дату: записи не позже даты, ремонт — до своей даты, свидетельство после даты ещё не действует', () => {
  const j = synth([sess('s1', '2026-01-10', [bm('b6', 0)]), sess('s2', '2026-02-10', [bm('b6', 0)], 'check')], {
    services: [{ id: 'v1', machineId: 'm1', date: '2026-02-10', kind: 'monitor', needs: 'cal', beams: [] }],
    chambers: [{ ...chamber, calDate: '2026-03-01' }],
  });
  const u = journalUntil(j, '2026-02-09', '2026-02-10');
  assert.deepEqual(u.sessions.map((s) => s.id), ['s1']);
  assert.equal(u.services.length, 1);
  assert.equal(u.chambers[0].calDate, ''); // новое свидетельство 01.03.2026 на 09.02.2026 не действовало
  assert.equal(journalUntil(j, '2026-02-09').services.length, 0);
});

test('Калибровки: плановая и внеплановая (после проверки за порогом и после ремонта) с причинами', () => {
  const j = synth([
    sess('s0', '2025-12-01', [bm('b6', 0.2), bm('b10', 0.1)]),
    sess('s1', '2026-02-01', [bm('b6', 2.5), bm('b10', 0.4)], 'check'), // 6 МВ: +2,5 % > 2 %
    sess('s2', '2026-02-03', [bm('b6', 0.1, { source: 'recal', preDeviation: 2.4 })]), // внеплановая с подстройкой
    sess('s3', '2026-06-01', [bm('b10', 0.3)]), // плановая
    sess('s4', '2026-09-10', [bm('b10', 0.2)]), // после ремонта 10.09 — внеплановая
  ], { services: [{ id: 'v1', machineId: 'm1', date: '2026-09-10', kind: 'monitor', needs: 'cal', beams: ['b10'], what: 'мониторная камера' }] });
  const rep = annualReport(j, 'm1', { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(rep.error, '');
  const b6 = rep.beams.find((b) => b.beam.id === 'b6');
  const b10 = rep.beams.find((b) => b.beam.id === 'b10');
  assert.equal(rep.beams.some((b) => b.beam.id === 'old'), false); // выведен из работы и без измерений
  assert.equal(b6.cals.length, 1);
  assert.equal(b6.cals[0].unscheduled, true);
  assert.equal(b6.cals[0].reasons[0].case, 1);
  assert.equal(b6.cals[0].found, 2.4);
  assert.equal(b6.cals[0].adjusted, true);
  assert.deepEqual(b10.cals.map((c) => c.unscheduled), [false, true]);
  assert.equal(b10.cals[1].reasons[0].case, 2);
  // выход 6 МВ: проверка +2,5 % и калибровка «как найдено» +2,4 % (> 1 %) — обе за порогом
  assert.equal(b6.output.n, 2);
  assert.deepEqual(b6.output.over.map((x) => x.date), ['2026-02-01', '2026-02-03']);
  assert.equal(b6.output.nCal, 1);
  assert.equal(b6.output.nWater, 1);
  // на конец периода отметок нет
  assert.equal(b6.end.recal, false);
  assert.equal(b10.end.recal, false);
  const t = reportTotals(rep);
  assert.equal(t.cals, 3);
  assert.equal(t.unscheduled, 2);
  assert.equal(t.services, 1);
  assert.equal(rep.services[0].beamNames[0], '10 МВ');
});

test('Перерывы между измерениями выхода: от последнего до периода и до конца периода; срок методики', () => {
  const j = synth([
    sess('s0', '2025-12-20', [bm('b6', 0)]),
    sess('s1', '2026-01-15', [bm('b6', 0.5)], 'check'),
    sess('s2', '2026-04-15', [bm('b6', 0.6)], 'check'), // 90 суток
    sess('s3', '2026-05-10', [bm('b6', 0.4)], 'check'),
  ]);
  const b6 = annualReport(j, 'm1', { from: '2026-01-01', to: '2026-05-31' }).beams.find((b) => b.beam.id === 'b6');
  assert.equal(b6.output.maxGap.days, 90);
  assert.deepEqual(b6.output.gapsOver.map((g) => g.days), [90]); // 26, 90, 25, 21 (до конца периода)
  assert.ok(Math.abs(b6.output.mean - 0.5) < 1e-12);
  assert.ok(Math.abs(b6.output.sd - 0.1) < 1e-12);
});

test('Состояние на конец периода — по журналу на эту дату (запись после периода не снимает отметку)', () => {
  const j = synth([
    sess('s0', '2025-03-01', [bm('b6', 0)]),
    sess('s1', '2025-11-01', [bm('b6', 2.6)], 'check'),
    sess('s2', '2026-01-20', [bm('b6', 0.1)]),
  ]);
  const rep = annualReport(j, 'm1', { from: '2025-01-01', to: '2025-12-31' });
  const b6 = rep.beams.find((b) => b.beam.id === 'b6');
  assert.equal(b6.end.recal, true);
  assert.deepEqual(reportTotals(rep).recalAtEnd, ['6 МВ']);
});

test('Дозиметры: камера и электрометр периода, свидетельство и срок, ⁹⁰Sr за период', () => {
  const j = synth([sess('s1', '2026-02-01', [bm('b6', 0.1), bm('b10', 0.2)])]);
  const rep = annualReport(j, 'm1', { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(rep.dosimetry.chambers.length, 1);
  assert.equal(rep.dosimetry.chambers[0].uses, 2);
  assert.equal(rep.dosimetry.chambers[0].dueDate, '2027-06-01');
  assert.match(rep.dosimetry.chambers[0].cert, /№ 77/);
  assert.equal(rep.dosimetry.electrometers[0].dueDate, '2027-01-01');
  assert.equal(rep.dosimetry.chambers[0].source.n, 0);
  // пучок начали мерить в периоде: перерыв — от первого измерения, а не от начала периода
  const b6 = rep.beams.find((b) => b.beam.id === 'b6');
  assert.deepEqual(b6.output.gapsOver.map((g) => [g.from, g.days, !!g.open]), [['2026-02-01', 333, true]]);
});

test('Ошибки: период и аппарат', () => {
  assert.match(annualReport(synth([]), 'm1', { from: '', to: '2026-01-01' }).error, /начало/);
  assert.match(annualReport(synth([]), 'нет', { from: '2026-01-01', to: '2026-02-01' }).error, /аппарат/);
});
