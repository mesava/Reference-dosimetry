// Качество пучка по калибровкам журнала (0.82.0): ряды TPR20,10, %dd(10)x и R50, база, новый отсчёт, допуски
// AAPM MPPG 8.b (табл. 4, D3–D4) и AAPM TG-142 (табл. III).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal, recordTabBeam, PH_BEAM_KEYS, PH_CHAMBER_KEYS, PH_ELECTROMETER_KEYS } from '../src/core/journal.js';
import { computePhotons } from '../src/core/photons.js';
import { SAMPLE_FORM } from '../src/core/sample.js';
import { qualitySeries, qualityMessages, qualityDeviation, qualityParam, qualityMeasured, qualityTol, QUALITY_TOLS } from '../src/core/journal-quality.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

// синтетический журнал: аппарат с пучком фотонов и пучком электронов, записи — только то, что читает qualitySeries
const machine = { id: 'm1', name: 'Линак-1', kind: 'linac', beams: [
  { id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: {} },
  { id: 'e9', kind: 'electron', name: '9 МэВ', active: true, form: {} },
] };
const beam = (beamId, quality, form = {}) => ({ beamId, form, summary: { ok: true, quality } });
const sess = (id, date, beams, extra = {}) => ({ id, machineId: 'm1', date, mode: 'cal', protocol: 'trs', staff: [''], env: {}, beams, ...extra });
const synth = (sessions) => normalizeJournal({ ...newJournal(), machines: [machine], sessions });

test('Показатель качества: TPR20,10 по TRS-398, %dd(10)x по TG-51, R50 у электронов; изменение и допуски', () => {
  assert.equal(qualityParam('photon', 'trs'), 'tpr');
  assert.equal(qualityParam('photon', 'tg51'), 'pdd10x');
  assert.equal(qualityParam('electron', 'trs'), 'r50');
  // фотоны — относительное изменение, %; электроны — мм (R50 в г/см², 1 г/см² = 10 мм воды)
  close(qualityDeviation('tpr', 0.6767, 0.67), 1);
  close(qualityDeviation('r50', 3.62, 3.5), 1.2);
  assert.ok(Number.isNaN(qualityDeviation('tpr', NaN, 0.67)));
  // MPPG 8.b табл. 4: D4 — 1 %, D3 — 2 мм; TG-142 табл. III: 1 %, 1 мм
  assert.deepEqual(QUALITY_TOLS.mppg8b, { photonPct: 1, electronMm: 2 });
  assert.deepEqual(QUALITY_TOLS.tg142, { photonPct: 1, electronMm: 1 });
  assert.equal(qualityTol('r50', 'tg142'), 1);
  assert.equal(qualityTol('tpr', 'неизвестный'), 1);
  // «значение уже известно» и «ввести вручную» — не измерение
  assert.equal(qualityMeasured('tpr', { qtrs_method: 'known' }), false);
  assert.equal(qualityMeasured('tpr', { qtrs_method: 'ratio' }), true);
  assert.equal(qualityMeasured('pdd10x', { q51_method: 'manual' }), false);
  assert.equal(qualityMeasured('r50', {}), true);
});

test('Ряды качества: база — первая калибровка, проверки выхода и неизмеренное качество не входят', () => {
  const j = synth([
    sess('s1', '2025-01-10', [beam('b6', 0.67), beam('e9', 3.5)]),
    sess('s2', '2025-02-10', [beam('b6', 0.67)], { mode: 'check' }), // проверка выхода — не берётся
    sess('s3', '2025-06-10', [beam('b6', 0.6650, { qtrs_method: 'known' }), beam('e9', 3.68)]),
    sess('s4', '2026-01-12', [beam('b6', 0.6775), beam('e9', 3.71)]),
  ]);
  const all = qualitySeries(j, 'm1');
  const ph = all.find((s) => s.beam.id === 'b6');
  const el = all.find((s) => s.beam.id === 'e9');
  assert.equal(ph.param, 'tpr');
  assert.deepEqual(ph.points.map((p) => p.date), ['2025-01-10', '2026-01-12']);
  assert.equal(ph.skipped, 1);
  assert.equal(ph.points[0].status, 'base');
  close(ph.points[1].deviation, (0.6775 / 0.67 - 1) * 100); // +1,12 % — вне допуска 1 %
  assert.equal(ph.points[1].status, 'out');
  assert.equal(ph.points[1].baseDate, '2025-01-10');
  // электроны: +1,8 мм — в допуске MPPG 8.b (2 мм), вне допуска TG-142 (1 мм); +2,1 мм — вне обоих
  assert.equal(el.param, 'r50');
  close(el.points[1].deviation, 1.8);
  assert.equal(el.points[1].status, 'ok');
  close(el.points[2].deviation, 2.1);
  assert.equal(el.points[2].status, 'out');
  const tg = qualitySeries(j, 'm1', { tolKey: 'tg142' }).find((s) => s.beam.id === 'e9');
  assert.equal(tg.points[1].status, 'out');
  // замечания — по последней калибровке пучка вне допуска
  const msgs = qualityMessages(j, 'm1');
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].text, /6 МВ: TPR20,10 изменился от базы на \+1,12 %/);
  assert.match(msgs[1].text, /9 МэВ: R50 изменился от базы на \+2,1 мм \(допуск ±2 мм\)/);
});

test('Новый отсчёт карты начинает новую базу качества; смена протокола — свой ряд', () => {
  const j = synth([
    sess('s1', '2025-01-10', [beam('b6', 0.67)]),
    sess('s2', '2025-05-10', [beam('e9', 3.5)], { spcRestart: true }), // отметка на записи без пучка фотонов
    sess('s3', '2025-09-10', [beam('b6', 0.678)]), // фотоны: новая база с этой записи
    sess('s4', '2026-01-10', [beam('b6', 0.679)]),
    sess('s5', '2026-02-10', [beam('b6', 72.1)], { protocol: 'tg51' }),
  ]);
  const ph = qualitySeries(j, 'm1').filter((s) => s.beam.id === 'b6');
  const tpr = ph.find((s) => s.param === 'tpr');
  assert.deepEqual(tpr.points.map((p) => p.status), ['base', 'base', 'ok']);
  assert.equal(tpr.points[1].restart, true);
  assert.equal(tpr.points[2].baseDate, '2025-09-10');
  close(tpr.points[2].deviation, (0.679 / 0.678 - 1) * 100);
  const pdd = ph.find((s) => s.param === 'pdd10x');
  assert.equal(pdd.points.length, 1);
  assert.equal(pdd.points[0].status, 'base');
  assert.deepEqual(qualityMessages(j, 'm1'), []);
});

test('Качество пучка из настоящей записи журнала — TPR20,10 итога вкладки «МВ фотоны»', () => {
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
  let j = newJournal();
  j.chambers = [{ id: 'c1', form: pick(SAMPLE_FORM, PH_CHAMBER_KEYS) }];
  j.electrometers = [{ id: 'e1', form: pick(SAMPLE_FORM, PH_ELECTROMETER_KEYS) }];
  j.machines = [{ id: 'm1', name: 'Линак-1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: pick(SAMPLE_FORM, PH_BEAM_KEYS) }] }];
  j = normalizeJournal(j);
  const later = { meta_date: '2026-05-20', qtrs_v20: '1,1000', qtrs_v10: '1,6400' };
  for (const over of [{ meta_date: '2026-03-12' }, later]) {
    const r = recordTabBeam(j, { machineId: 'm1', beamId: 'b6', form: { ...SAMPLE_FORM, ...over }, kind: 'photon', today: '2026-11-12' });
    assert.ok(!r.error, r.error);
    j = r.journal;
  }
  const [s] = qualitySeries(j, 'm1');
  const t1 = computePhotons({ ...SAMPLE_FORM, meta_date: '2026-03-12' }).trs.tpr;
  const t2 = computePhotons({ ...SAMPLE_FORM, ...later }).trs.tpr;
  assert.ok(Math.abs(t2 / t1 - 1) > 1e-4); // качество действительно разное
  close(s.points[0].value, t1, 1e-12);
  close(s.points[1].deviation, (t2 / t1 - 1) * 100, 1e-9);
});
