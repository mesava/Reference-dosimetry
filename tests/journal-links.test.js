// Связи записей журнала с пучками и аппаратами (0.98.1): что мешает удалить пучок или аппарат, чистка ссылок систем
// планирования, выведенный пучок в карточке СП, подпись записей брахитерапии в конфликте слияния, копии журнала.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJournal, beamRecords, machineRecords, dropTpsLinks } from '../src/core/journal.js';
import { tpsCandidateBeams } from '../src/core/tps.js';
import { conflictSummary } from '../src/core/journal-merge.js';
import { journalHasData } from '../src/core/journal-backup.js';
import { setLang } from '../src/core/i18n.js';

setLang('ru');

const journal = (extra = {}) =>
  normalizeJournal({
    app: 'reference-dosimetry', module: 'journal', version: 5, institution: '', department: '', staff: [], chambers: [], electrometers: [],
    machines: [
      { id: 'm1', name: 'Линак-1', serial: '1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'b10', kind: 'photon', name: '10 МВ' }, { id: 'e9', kind: 'electron', name: '9 МэВ' }] },
      { id: 'm2', name: 'Линак-2', serial: '2', kind: 'linac', beams: [{ id: 'c6', kind: 'photon', name: '6 МВ' }] },
    ],
    sessions: [], plateChecks: [], kvRecords: [], brachyRecords: [],
    ...extra,
  });

test('пучок без записей можно удалить; записи PDD, выходных факторов и СП удаление запрещают (раньше — только калибровки и пластины)', () => {
  assert.deepEqual(beamRecords(journal(), 'b10'), []);
  assert.deepEqual(machineRecords(journal(), 'm2'), []);
  // выходные факторы: измерение или только база в пучке
  assert.deepEqual(beamRecords(journal({ ofChecks: [{ id: 'o1', machineId: 'm1', beamId: 'b10', key: 'k', date: '2026-11-10', rows: [] }] }), 'b10'), ['выходные факторы']);
  const withBase = journal();
  withBase.machines[0].beams[1].ofBase = { k: { rows: [] } };
  assert.deepEqual(beamRecords(withBase, 'b10'), ['выходные факторы']);
  // PDD и профили: измерение или база
  assert.deepEqual(beamRecords(journal({ scanChecks: [{ id: 's1', machineId: 'm1', beamId: 'b10', kind: 'pdd', key: 'k', date: '2026-11-10' }] }), 'b10'), ['PDD и профили']);
  const withScan = journal();
  withScan.machines[0].beams[1].scanBase = { pdds: { k: {} } };
  assert.deepEqual(beamRecords(withScan, 'b10'), ['PDD и профили']);
  // калибровки, пластины, проверки СП
  const j = journal({
    sessions: [{ id: 's', machineId: 'm1', date: '2026-11-01', mode: 'cal', protocol: 'trs', beams: [{ beamId: 'b6', include: true }] }],
    plateChecks: [{ id: 'p', machineId: 'm1', beamId: 'b6', date: '2026-11-02' }],
    tpsChecks: [{ id: 't', tpsId: 'x', algId: 'a', beamId: 'e9', test: '5.1', date: '2026-11-03' }],
  });
  assert.deepEqual(beamRecords(j, 'b6'), ['калибровки и проверки выхода', 'проверки в пластинах']);
  assert.deepEqual(beamRecords(j, 'e9'), ['проверки системы планирования']);
  assert.deepEqual(beamRecords(j, 'b10'), []);
  // аппарат: записи его пучков и ремонты
  assert.deepEqual(machineRecords(j, 'm1'), ['калибровки и проверки выхода', 'проверки в пластинах', 'проверки системы планирования']);
  assert.deepEqual(machineRecords(journal({ services: [{ id: 'sv', machineId: 'm2', date: '2026-11-04', kind: 'repair' }] }), 'm2'), ['ремонты и сервис']);
  assert.deepEqual(machineRecords(journal({ ofChecks: [{ id: 'o1', machineId: 'm2', beamId: 'c6', key: 'k', date: '2026-11-10', rows: [] }] }), 'm2'), ['выходные факторы']);
});

test('удалённые пучок и аппарат убираются из систем планирования: отметки пучков и «смэтчен с»', () => {
  const j = journal({ tpsSystems: [{ id: 't1', name: 'СП', product: 'monaco', beams: ['b6', 'b10', 'c6'], matched: { m2: 'm1' } }] });
  dropTpsLinks(j, { beamIds: ['b10'] });
  assert.deepEqual(j.tpsSystems[0].beams, ['b6', 'c6']);
  assert.deepEqual(j.tpsSystems[0].matched, { m2: 'm1' });
  // удалён образец: смэтченный с ним аппарат становится самостоятельным
  dropTpsLinks(j, { beamIds: ['b6', 'e9'], machineId: 'm1' });
  assert.deepEqual(j.tpsSystems[0].beams, ['c6']);
  assert.deepEqual(j.tpsSystems[0].matched, {});
});

test('выведенный из работы пучок: в карточке СП — только если уже отмечен в системе, с отметкой retired', () => {
  const j = journal();
  j.machines[0].beams[1].active = false;
  assert.deepEqual(tpsCandidateBeams(j).map((x) => x.beam.id), ['b6', 'e9', 'c6']);
  const kept = tpsCandidateBeams(j, { keep: ['b10'] });
  assert.deepEqual(kept.map((x) => x.beam.id), ['b6', 'b10', 'e9', 'c6']);
  assert.equal(kept.find((x) => x.beam.id === 'b10').retired, true);
  assert.equal(kept.find((x) => x.beam.id === 'b6').retired, undefined);
});

test('конфликт слияния по записи брахитерапии подписан словами; копия журнала делается и для новых разделов', () => {
  const theirs = journal({ brachyRecords: [{ id: 'br1', date: '2026-11-06' }] });
  assert.equal(conflictSummary([{ path: ['brachyRecords', 'id:br1', 'date'] }], theirs), 'запись брахитерапии 06.11.2026');
  const empty = { institution: '', department: '', staff: [], chambers: [], electrometers: [], machines: [], sessions: [], plateChecks: [], kvRecords: [] };
  assert.equal(journalHasData(empty), false);
  for (const k of ['brachyRecords', 'sourceChecks', 'scanChecks', 'ofChecks', 'services', 'tpsSystems', 'tpsChecks']) assert.equal(journalHasData({ ...empty, [k]: [{ id: 'x' }] }), true, k);
});
