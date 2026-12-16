// Отчёт о вводе модели системы планирования в работу (AAPM MPPG 5.b, разд. 9, прил. A): организационные пункты,
// реестр по алгоритмам, клинические случаи TECDOC-1583, решение; хранение у системы и нормализация.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPORT_ITEMS, setTpsReport, tpsReport, normalizeReport } from '../src/core/tps-report.js';
import { recordTecdocCheck } from '../src/core/tps-tecdoc.js';
import { addTps, setTpsBeam } from '../src/core/tps.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';

test('отчёт: пункты прил. A у системы, счёт реестра по алгоритмам, случаи TECDOC, готовность', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }, { id: 'e6', name: '6 МэВ', kind: 'electron', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  setTpsBeam(j, s.id, 'b6', true);
  setTpsBeam(j, s.id, 'e6', true);
  assert.equal(REPORT_ITEMS.length, 8);
  let rep = tpsReport(j, s.id);
  assert.equal(rep.algs.length, 1);
  assert.equal(rep.ready, false);
  const cells = rep.counts.pass + rep.counts.out + rep.counts.none + rep.counts.na;
  assert.equal(cells, 17 + 5, 'XVMC: фотоны 17 тестов (5.1–7.5, 9.1) и электроны 5 (8.1–8.4, 9.1)');
  setTpsReport(j, s.id, { items: { '3.A': { done: true } }, decision: 'limited', limits: 'PB не в лёгком' });
  setTpsReport(j, s.id, { items: { '3.A': { note: 'CC13' } }, decision: 'nonsense' });
  rep = tpsReport(j, s.id);
  assert.deepEqual(rep.report.items['3.A'], { done: true, note: 'CC13' });
  assert.equal(rep.report.decision, '', 'неизвестное решение не сохраняется');
  assert.equal(rep.report.limits, 'PB не в лёгком');
  assert.equal(rep.itemsDone, 1);
  // клинический случай TECDOC — в разделе алгоритма
  const alg = s.algorithms[0].id;
  recordTecdocCheck(j, { tpsId: s.id, algId: alg, beamId: 'b6', date: '2026-12-10', caseId: '3', phantom: 'CIRS 002LFC', ref: '3', rows: [{ pt: '3', field: 'F1', calc: '2,1', meas: '2', tol: '3' }] }, { today: '2026-12-16' });
  rep = tpsReport(j, s.id);
  assert.equal(rep.algs[0].tecdoc.length, 1);
  assert.equal(rep.algs[0].tecdocOut, true, '5 % при критерии 3 %');
  // нормализация: чужие пункты и мусор отбрасываются, журнал сохраняет отчёт
  assert.deepEqual(normalizeReport({ items: { 9: { done: true } }, date: 'x' }), { items: {}, limits: '', peer: '', decision: '', date: '' });
  const back = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(back.tpsSystems[0].report.limits, 'PB не в лёгком');
});
