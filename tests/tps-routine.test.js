// Плановый контроль системы планирования (тест 9.1, AAPM MPPG 5.b разд. 9.1 рек. 5; TECDOC-1583 QC Test 8):
// пересчёт опорных кривых, 1 %/1 мм в абсолютной дозе на МЕ, срок в «Состоянии пучков».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRoutine, curveSets, compareSets, recordTpsRoutine, curveKeyOf } from '../src/core/tps-routine.js';
import { saveTpsCurve } from '../src/core/tps-curves.js';
import { addTps, setTpsBeam, registry } from '../src/core/tps.js';
import { beamStatus } from '../src/core/beam-status.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';

const prof = (shift = 0, k = 1) => Array.from({ length: 161 }, (_, i) => {
  const x = -80 + i;
  return { x, y: k * (1 / (1 + Math.exp((Math.abs(x - shift) - 50) / 3)) + 0.02) };
});
const pdd = (k = 1) => Array.from({ length: 300 }, (_, i) => ({ x: i, y: k * (i < 15 ? 0.6 + 0.4 * (i / 15) : Math.exp(-0.005 * (i - 15))) }));

test('1D-γ 1 %/1 мм к опорной кривой: тот же расчёт — 100 %, 0,5 мм — проходит, 2 мм и 2 % — нет', () => {
  const r = compareRoutine(prof(), prof());
  assert.equal(r.status, 'pass');
  assert.equal(r.passPct, 100);
  assert.equal(r.maxDosePct, 0);
  assert.equal(compareRoutine(prof(), prof(0.5)).status, 'pass', 'сдвиг 0,5 мм');
  assert.equal(compareRoutine(prof(), prof(2)).status, 'out', 'сдвиг 2 мм на крае поля');
  const hot = compareRoutine(pdd(), pdd(1.02));
  assert.equal(hot.status, 'out', '2 % в абсолютной дозе');
  assert.ok(Math.abs(hot.maxDosePct - 2) < 0.01);
  assert.equal(compareRoutine(pdd(), pdd(1.008)).status, 'pass', '0,8 %');
  assert.ok(compareRoutine(prof().slice(0, 3), prof()).error);
});

test('наборы опорных кривых по версии и дате, сравнение по ключу на МЕ, запись 9.1, реестр и «Состояние пучков»', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  s.version = '6.1.4';
  setTpsBeam(j, s.id, 'b6', true);
  const alg = s.algorithms[0].id;
  const plan = { energy: 6, fieldCm: [10, 10], ssdCm: 90, mu: 100, fractions: 1 };
  const base = { tpsId: s.id, algId: alg, beamId: 'b6', plan, calcId: 'u1' };
  assert.ok(saveTpsCurve(j, { ...base, axis: 'pdd', points: pdd(), date: '2026-01-10' }).record);
  assert.ok(saveTpsCurve(j, { ...base, axis: 'x', depthMm: 100, points: prof(), date: '2026-01-10' }).record);
  const sets = curveSets(j, s.id, alg, 'b6');
  assert.equal(sets.length, 1);
  assert.equal(sets[0].curves.length, 2);
  // новый расчёт: 200 МЕ — доза вдвое, на МЕ та же; профиль сдвинут на 0,3 мм
  const cur = [
    { key: curveKeyOf('pdd', null, plan), points: pdd(2), mu: 200, fractions: 1 },
    { key: curveKeyOf('x', 100, plan), points: prof(0.3, 2), mu: 200, fractions: 1 },
  ];
  const res = compareSets(sets[0].curves, cur);
  assert.equal(res.n, 2);
  assert.equal(res.status, 'pass', 'доза на МЕ та же');
  // без поправки на МЕ — расхождение вдвое
  assert.equal(compareSets(sets[0].curves, cur.map((c) => ({ ...c, mu: 100 }))).status, 'out');
  // нет общей линии — не сравнивается
  assert.equal(compareSets(sets[0].curves, [{ key: 'y@100@10x10@s90', points: prof() }]).n, 0);
  assert.ok(recordTpsRoutine(j, { tpsId: s.id, algId: alg, beamId: 'b6', date: '2026-12-01', result: compareSets(sets[0].curves, []) }).error);
  // запись
  const r = recordTpsRoutine(j, { tpsId: s.id, algId: alg, beamId: 'b6', date: '2026-12-01', ref: { version: '6.1.4', date: '2026-01-10' }, cur: { kind: 'rtdose', version: '6.1.4', software: '6.1.4.0' }, result: res, checksum: 'same' }, { today: '2026-12-16' });
  assert.ok(r.record, r.error);
  assert.equal(r.record.test, '9.1');
  assert.equal(r.record.summary.status, 'pass');
  assert.equal(r.record.routine.curves.length, 2);
  const cell = registry(j, s.id, alg).kinds[0].tests.find((t) => t.test.id === '9.1').cells[0];
  assert.equal(cell.status, 'pass');
  // «Состояние пучков»: звено «Система планирования», срок через год
  let st = beamStatus(j, 'm1', 'b6', { today: '2026-12-16' });
  assert.equal(st.links.tps.state, 'ok');
  assert.equal(st.links.tps.due.dueDate, '2027-12-01');
  // обновили систему — версия в карточке другая: пересчитать сразу
  s.version = '6.2';
  st = beamStatus(j, 'm1', 'b6', { today: '2026-12-16' });
  assert.equal(st.links.tps.state, 'warn');
  assert.equal(st.links.tps.due.status, 'overdue');
  // контрольные суммы изменились — вне допуска
  const bad = recordTpsRoutine(j, { tpsId: s.id, algId: alg, beamId: 'b6', date: '2026-12-02', ref: { version: '6.1.4', date: '2026-01-10' }, cur: { kind: 'rtdose', version: '6.2' }, result: res, checksum: 'changed' }, { today: '2026-12-16' });
  assert.equal(bad.record.summary.status, 'out');
  st = beamStatus(j, 'm1', 'b6', { today: '2026-12-16' });
  assert.equal(st.links.tps.state, 'out');
  // пучок не в системе — звена нет
  setTpsBeam(j, s.id, 'b6', false);
  assert.equal(beamStatus(j, 'm1', 'b6', { today: '2026-12-16' }).links.tps.state, 'na');
  const n = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(n.tpsChecks.find((c) => c.test === '9.1').routine.checksum, 'same');
});
