// Перенос прежних записей выхода из Excel/CSV в журнал (0.83.0): разбор таблицы, дат и режимов, сопоставление столбцов
// с пучками, план переноса (пропуски), запись в журнал, контрольная карта, удаление перенесённого.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal, recordTabBeam, controlPoints, lastCalibration, PH_BEAM_KEYS, PH_CHAMBER_KEYS, PH_ELECTROMETER_KEYS } from '../src/core/journal.js';
import { SAMPLE_FORM } from '../src/core/sample.js';
import { waterCalibrations } from '../src/core/plates.js';
import { journalCsv } from '../src/core/journal-csv.js';
import { beamChart } from '../src/core/journal-spc.js';
import { parseTable, parseDateCell, parseModeCell, matchBeam, guessColumns, planImport, applyImport, importedCount, removeImported } from '../src/core/journal-import.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const machine = { id: 'm1', name: 'Линак-1', kind: 'linac', beams: [
  { id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: { dd_nominal: '1,000', dd_tol: '2' } },
  { id: 'b6f', kind: 'photon', name: '6 МВ БВФ', active: true, form: { dd_nominal: '1,000', dd_tol: '2' } },
  { id: 'b10', kind: 'photon', name: '10 МВ', active: true, form: { dd_nominal: '1,000', dd_tol: '3' } },
  { id: 'e9', kind: 'electron', name: '9 МэВ', active: true, form: { e_nominal: '1,000', e_tol: '2' } },
] };
const cobalt = { id: 'mc', name: 'Терагам', kind: 'cobalt', beams: [{ id: 'co', kind: 'cobalt', name: '⁶⁰Co', active: true, form: {} }] };
const synth = (sessions = []) => normalizeJournal({ ...newJournal(), machines: [machine, cobalt], sessions });
const TODAY = '2026-12-09';

test('Таблица: табуляция из Excel, «;» и «,» в CSV, кавычки', () => {
  assert.deepEqual(parseTable('Дата\t6 МВ\r\n01.02.2025\t0,4\n\n'), [['Дата', '6 МВ'], ['01.02.2025', '0,4']]);
  assert.deepEqual(parseTable('Дата;6 МВ\n01.02.2025;"0,4"'), [['Дата', '6 МВ'], ['01.02.2025', '0,4']]);
  assert.deepEqual(parseTable('date,"6 MV, open"\n2025-02-01,0.4'), [['date', '6 MV, open'], ['2025-02-01', '0.4']]);
  assert.deepEqual(parseTable('   '), []);
});

test('Даты: ДД.ММ.ГГГГ, Д.М.ГГ, ISO, число дней Excel; неверные — пусто', () => {
  assert.equal(parseDateCell('05.03.2025'), '2025-03-05');
  assert.equal(parseDateCell('5.3.25'), '2025-03-05');
  assert.equal(parseDateCell('05/03/2025'), '2025-03-05');
  assert.equal(parseDateCell('2025-03-05'), '2025-03-05');
  assert.equal(parseDateCell('05.03.2025 10:15'), '2025-03-05');
  assert.equal(parseDateCell('45721'), '2025-03-05'); // Excel: 45721 = 05.03.2025
  assert.equal(parseDateCell('31.02.2025'), '');
  assert.equal(parseDateCell('март'), '');
  assert.equal(parseModeCell('Калибровка'), 'cal');
  assert.equal(parseModeCell('к'), 'cal');
  assert.equal(parseModeCell('проверка'), 'check');
  assert.equal(parseModeCell('ежедневная'), 'check');
  assert.equal(parseModeCell('что-то'), '');
});

test('Столбцы: дата, режим и пучки по названию, по энергии и виду', () => {
  const m = synth().machines[0];
  assert.equal(matchBeam(m, '6 МВ')?.id, 'b6');
  assert.equal(matchBeam(m, '6MV FFF')?.id, 'b6f');
  assert.equal(matchBeam(m, '6 X')?.id, 'b6'); // без признака БВФ — пучок с фильтром
  assert.equal(matchBeam(m, '10 мв, %')?.id, 'b10');
  assert.equal(matchBeam(m, '9 MeV')?.id, 'e9');
  assert.equal(matchBeam(m, '18 МВ'), null);
  const cols = guessColumns(['№', 'Дата измерения', 'Режим', '6 МВ', '6 МВ БВФ', '9 МэВ', 'Подпись'], m);
  assert.deepEqual(cols.map((c) => c.role), ['skip', 'date', 'mode', 'beam', 'beam', 'beam', 'skip']);
  assert.deepEqual(cols.filter((c) => c.role === 'beam').map((c) => c.beamId), ['b6', 'b6f', 'e9']);
});

test('План: отклонения, допуск пучка, режим, пропуски (дата, будущее, не число, повтор, измерение вкладки)', () => {
  const tab = { id: 's0', machineId: 'm1', date: '2025-02-12', mode: 'check', protocol: 'trs', beams: [{ beamId: 'b6', source: 'tab', form: {}, summary: { ok: true, deviation: 0.3, tol: 2, status: 'ok' } }] };
  const j = synth([tab]);
  const rows = parseTable([
    'Дата\tРежим\t6 МВ\t10 МВ\t9 МэВ',
    '15.01.2025\tкалибровка\t0,4\t−2,5\t0,6%',
    '12.02.2025\t\t0,7\t3,4\t',
    '12.02.2025\t\t0,8\t\t',
    'вчера\t\t0,1\t\t',
    '01.01.2027\t\t0,1\t\t',
    '10.03.2025\tремонт\t0,1\t\t',
    '11.03.2025\t\tнет\t25\t',
  ].join('\n'));
  const p = planImport(j, { machineId: 'm1', rows, mode: 'check', today: TODAY });
  assert.deepEqual(p.errors, []);
  const got = p.items.map((x) => `${x.date} ${x.mode} ${x.beamId} ${x.deviation} ${x.status}`);
  assert.deepEqual(got, [
    '2025-01-15 cal b6 0.4 ok',
    '2025-01-15 cal b10 -2.5 ok', // допуск 10 МВ — 3 %
    '2025-01-15 cal e9 0.6 ok',
    '2025-02-12 check b10 3.4 out',
  ]);
  const why = p.skipped.map((x) => `${x.line}: ${x.text}`).join('\n');
  assert.match(why, /^3: 6 МВ: за 12\.02\.2025 в журнале уже есть измерение/m); // измерение вкладки не заменяется
  assert.match(why, /^4: 6 МВ: за 12\.02\.2025 в журнале уже есть измерение/m);
  assert.match(why, /^5: дата «вчера» не распознана/m);
  assert.match(why, /^6: дата 01\.01\.2027 позже сегодняшней/m);
  assert.match(why, /^7: режим «ремонт» не распознан/m);
  assert.match(why, /^8: 6 МВ: «нет» — не число/m);
  assert.match(why, /^8: 10 МВ: отклонение 25 % больше 20 %/m);
});

test('Доза на 100 МЕ: отклонение от номинала пучка; у ⁶⁰Co только отклонение', () => {
  const j = synth();
  const rows = parseTable('Дата\t6 МВ\n15.01.2025\t1,012\n16.01.2025\t101,2');
  const p = planImport(j, { machineId: 'm1', rows, valueKind: 'dose', today: TODAY });
  assert.equal(p.items.length, 1);
  close(p.items[0].deviation, 1.2);
  close(p.items[0].value, 1.012);
  assert.match(p.skipped[0].text, /вне разумных пределов/);
  const co = planImport(j, { machineId: 'mc', rows: parseTable('Дата\t⁶⁰Co\n15.01.2025\t150'), valueKind: 'dose', today: TODAY });
  assert.match(co.errors[0], /у ⁶⁰Co переносится только отклонение/);
  const co2 = planImport(j, { machineId: 'mc', rows: parseTable('Дата\tCo-60\n15.01.2025\t−0,8'), today: TODAY });
  assert.equal(co2.items[0].deviation, -0.8);
  const bad = planImport(j, { machineId: 'm1', rows: parseTable('Дата\t18 МВ\n15.01.2025\t0,1'), today: TODAY });
  assert.match(bad.errors[0], /Ни один столбец не сопоставлен/);
});

test('Перенос в журнал: записи «из таблицы», контрольная карта, k_pol/k_s и пластины их не берут, удаление', () => {
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
  let j = newJournal();
  j.chambers = [{ id: 'c1', form: pick(SAMPLE_FORM, PH_CHAMBER_KEYS) }];
  j.electrometers = [{ id: 'e1', form: pick(SAMPLE_FORM, PH_ELECTROMETER_KEYS) }];
  j.machines = [{ id: 'm1', name: 'Линак-1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: pick(SAMPLE_FORM, PH_BEAM_KEYS) }] }];
  j = normalizeJournal(j);
  // история: 6 проверок выхода и калибровка (дозой), затем настоящая калибровка из вкладки
  const lines = ['Дата\tРежим\t6 МВ'];
  const devs = [0.2, -0.3, 0.5, 0.1, -0.2, 0.4];
  devs.forEach((d, i) => lines.push(`${String(10 + i).padStart(2, '0')}.0${i + 1}.2025\tпроверка\t${String(d).replace('.', ',')}`));
  lines.push('20.07.2025\tкалибровка\t0,3');
  const rows = parseTable(lines.join('\n'));
  const plan = planImport(j, { machineId: 'm1', rows, today: TODAY });
  assert.equal(plan.count, 7);
  const res = applyImport(j, 'm1', plan);
  assert.equal(res.added, 7);
  assert.equal(res.sessions, 7);
  j = res.journal;
  assert.equal(importedCount(j, 'm1'), 7);
  const r = recordTabBeam(j, { machineId: 'm1', beamId: 'b6', form: { ...SAMPLE_FORM, meta_date: '2026-03-12' }, kind: 'photon', today: TODAY });
  assert.ok(!r.error, r.error);
  j = r.journal;
  // контрольная карта: перенесённые точки и настоящая — один отсчёт (камера и геометрия у перенесённых не сравниваются)
  const pts = controlPoints(j, 'm1', 'b6');
  assert.equal(pts.length, 8);
  assert.deepEqual(pts.slice(0, 7).map((p) => p.value), [...devs, 0.3]);
  assert.ok(pts.every((p) => !p.restart));
  assert.ok(Number.isFinite(beamChart(j, 'm1', 'b6').points.at(-1).cl ?? 0));
  // k_pol и k_s для проверок берутся только из настоящей калибровки; пластины привязываются только к ней
  assert.equal(lastCalibration(j, 'b6')?.date, '2026-03-12');
  assert.deepEqual(waterCalibrations(j, 'b6').map((c) => c.date), ['2026-03-12']);
  // CSV: строки перенесённых значений есть (отклонение без дозы)
  assert.equal(journalCsv(j).split('\n').filter((l) => l.includes('Линак-1')).length, 8);
  // повторный перенос той же таблицы заменяет перенесённое, а не дублирует
  const again = planImport(j, { machineId: 'm1', rows, today: TODAY });
  assert.equal(again.items.filter((x) => x.replaces).length, 7);
  j = applyImport(j, 'm1', again).journal;
  assert.equal(importedCount(j, 'm1'), 7);
  assert.equal(j.sessions.length, 8);
  // удаление: остаётся только запись вкладки
  j = removeImported(j, 'm1');
  assert.equal(importedCount(j, 'm1'), 0);
  assert.deepEqual(j.sessions.map((s) => s.date), ['2026-03-12']);
});

test('Измерение вкладки за дату перенесённого значения заменяет его, условия — из вкладки', () => {
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
  let j = newJournal();
  j.chambers = [{ id: 'c1', form: pick(SAMPLE_FORM, PH_CHAMBER_KEYS) }];
  j.electrometers = [{ id: 'e1', form: pick(SAMPLE_FORM, PH_ELECTROMETER_KEYS) }];
  j.machines = [{ id: 'm1', name: 'Линак-1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: pick(SAMPLE_FORM, PH_BEAM_KEYS) }] }];
  j = normalizeJournal(j);
  j = applyImport(j, 'm1', planImport(j, { machineId: 'm1', rows: parseTable('Дата\tРежим\t6 МВ\n12.03.2026\tк\t0,5'), today: TODAY })).journal;
  const r = recordTabBeam(j, { machineId: 'm1', beamId: 'b6', form: { ...SAMPLE_FORM, meta_date: '2026-03-12' }, kind: 'photon', today: TODAY });
  assert.ok(!r.error, r.error);
  assert.equal(r.journal.sessions.length, 1);
  assert.equal(r.journal.sessions[0].beams.length, 1);
  assert.equal(r.journal.sessions[0].beams[0].source, 'tab');
  assert.equal(r.journal.sessions[0].env.T, String(SAMPLE_FORM.env_T));
  assert.equal(importedCount(r.journal, 'm1'), 0);
});
