// Смэтченные ускорители (0.98.0): второй аппарат считается по модели образца — тесты пишутся на пучки образца и
// засчитываются для пар с тем же названием и видом (AAPM MPPG 5.b, разд. 5: «matched or “twinned” systems»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTps, setTpsBeam, setMatched, matchedRef, matchPairs, twinsOf, modelBeamOf, machineLabel, machinesText, tpsBeams, registry } from '../src/core/tps.js';
import { recordTpsRoutine } from '../src/core/tps-routine.js';
import { beamStatus } from '../src/core/beam-status.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';

const linac = (id, serial, beams) => ({ id, name: 'Elekta Versa HD', serial, kind: 'linac', beams: beams.map(([bid, name, kind]) => ({ id: bid, name, kind, form: {} })) });
const journal = () => normalizeJournal({
  ...newJournal(),
  machines: [
    linac('m1', '151000', [['a6', '6 MV', 'photon'], ['a10', '10 MV', 'photon'], ['ae6', '6 MeV', 'electron']]),
    linac('m2', '151001', [['b6', '6 МВ', 'photon'], ['b10', '10 MV', 'photon'], ['be6', '6 MeV', 'electron'], ['b15', '15 MV', 'photon']]),
  ],
});

test('одинаковые названия аппаратов различаются заводским номером', () => {
  const j = journal();
  assert.equal(machineLabel(j, j.machines[0]), 'Elekta Versa HD (№ 151000)');
  assert.equal(machineLabel(j, j.machines[1]), 'Elekta Versa HD (№ 151001)');
  assert.equal(machinesText(j, j.machines), '№ 151000 = № 151001', 'одно название — коротко, номерами');
  assert.equal(machinesText(j, [j.machines[0], { name: 'Synergy', serial: '7' }]), 'Elekta Versa HD (№ 151000) = Synergy');
});

test('смэтченный аппарат: пучки снимаются с системы, пары по названию и виду, реестр — общий столбец', () => {
  const j = journal();
  const s = addTps(j, { product: 'monaco' });
  for (const id of ['a6', 'a10', 'ae6', 'b6']) setTpsBeam(j, s.id, id, true);
  assert.ok(setMatched(j, s.id, 'm2', 'm1').ok);
  assert.equal(matchedRef(s, 'm2'), 'm1');
  assert.deepEqual(s.beams, ['a6', 'a10', 'ae6'], 'отмеченный ранее b6 снят: его считает модель образца');
  const pairs = matchPairs(j, s, 'm2');
  assert.deepEqual(pairs.map((p) => [p.beam.id, p.ref?.beam.id ?? null]), [['b6', 'a6'], ['b10', 'a10'], ['be6', 'ae6'], ['b15', null]], '«6 МВ» = «6 MV»; 15 MV у образца нет');
  assert.deepEqual(twinsOf(j, s, 'a6').map((t) => t.beam.id), ['b6']);
  assert.equal(modelBeamOf(j, s, 'b10'), 'a10');
  assert.equal(modelBeamOf(j, s, 'b15'), '');
  assert.equal(modelBeamOf(j, s, 'a6'), 'a6');
  assert.equal(tpsBeams(j, s).length, 3, 'столбцов столько же, сколько у образца');
  const reg = registry(j, s.id, s.algorithms[0].id);
  assert.deepEqual(reg.kinds.map((k) => k.beams.map((b) => b.twins.map((t) => t.beam.id))), [[['b6'], ['b10']], [['be6']]]);
  // самим с собой и цепочкой нельзя: образец смэтчить со смэтченным — ошибка, а третий аппарат уходит на образец
  assert.ok(setMatched(j, s.id, 'm1', 'm2').error);
  assert.ok(setMatched(j, s.id, 'm2', 'nope').error);
  // снять — пучки второго аппарата снова отмечаются по одному
  assert.ok(setMatched(j, s.id, 'm2', '').ok);
  assert.equal(modelBeamOf(j, s, 'b6'), '');
  assert.equal(twinsOf(j, s, 'a6').length, 0);
});

test('«Состояние пучков» второго аппарата берёт плановый контроль с пучка образца; перенос через файл журнала', () => {
  const j = journal();
  const s = addTps(j, { product: 'monaco' });
  s.version = '6.1.4';
  setTpsBeam(j, s.id, 'a6', true);
  assert.equal(beamStatus(j, 'm2', 'b6', { today: '2026-12-21' }).links.tps.state, 'na');
  setMatched(j, s.id, 'm2', 'm1');
  const res = { status: 'pass', n: 1, rows: [{ key: 'pdd@100@10x10', n: 280, passPct: 100, maxDosePct: 0.1, status: 'pass' }] };
  const r = recordTpsRoutine(j, { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'a6', date: '2026-12-01', ref: { version: '6.1.4', date: '2026-01-10' }, cur: { kind: 'rtdose', version: '6.1.4' }, result: res, checksum: 'same' }, { today: '2026-12-21' });
  assert.ok(r.record, r.error);
  const st = beamStatus(j, 'm2', 'b6', { today: '2026-12-21' }).links.tps;
  assert.equal(st.state, 'ok');
  assert.equal(st.date, '2026-12-01');
  assert.match(st.text, /модель общая с Elekta Versa HD \(№ 151000\)/);
  assert.equal(beamStatus(j, 'm2', 'b15', { today: '2026-12-21' }).links.tps.state, 'na', 'у пучка без пары — нет');
  const n = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.deepEqual(n.tpsSystems[0].matched, { m2: 'm1' });
  assert.deepEqual(normalizeJournal({ ...newJournal(), tpsSystems: [{ id: 't', matched: { m1: 'm1', m2: 5, m3: 'm1' } }] }).tpsSystems[0].matched, { m3: 'm1' });
});
