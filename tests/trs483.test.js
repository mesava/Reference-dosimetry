// Малые поля по IAEA TRS-483 (2017), 0.89.0: поправки детекторов к выходным факторам (табл. 26 — 6 МВ, табл. 27 — 10 МВ,
// СВФ и БВФ, глубина 10 см), их неопределённость (табл. 37), эквивалентный квадрат малого поля √(A·B) (ур. (45)),
// выходной фактор Ω = M/M_оп · k (ур. (47)) и метод промежуточного поля (ур. (48), (49)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DETECTORS_483, S_GRID, k483, kRow, uK, sclin, sclinCircle, tableFor, detectorForChamber, detector483 } from '../src/core/trs483.js';
import { computeOf, recordOfCheck, setOfBase, fieldScale } from '../src/core/output-factors.js';
import { normalizeJournal } from '../src/core/journal.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);
const cond = { setup: 'sad', distCm: 100, depthCm: 10, toDmax: 'none', wedge: 0 };

test('табл. 26 и 27: 22 детектора, 13 узлов S (8 … 0,4 см), все k в пределах ±5 % (разд. 6.1.1.1)', () => {
  assert.deepEqual(S_GRID, [8, 6, 4, 3, 2.5, 2, 1.5, 1.2, 1, 0.8, 0.6, 0.5, 0.4]);
  assert.equal(DETECTORS_483.length, 22);
  for (const d of DETECTORS_483) {
    for (const t of [26, 27]) {
      const row = kRow(d, t);
      assert.equal(row.length, 13, `${d.id}, табл. ${t}`);
      // «—» только в конце строки: детектор годится от 8 см до своего наименьшего поля
      const n = row.findIndex((v) => v == null);
      if (n >= 0) assert.ok(row.slice(n).every((v) => v == null), `${d.id}, табл. ${t}`);
      for (const v of row) if (v != null) assert.ok(v >= 0.95 && v <= 1.05, `${d.id}: ${v}`);
    }
  }
});

test('табл. 26 (6 МВ): значения по узлам', () => {
  const at = (id, s) => k483(id, s, 26).k;
  assert.equal(at('SFD', 1.0), 1.018);
  assert.equal(at('SFD', 2.0), 1.032);
  assert.equal(at('PTW60017', 0.5), 0.952);
  assert.equal(at('PTW60018', 0.5), 0.952);
  assert.equal(at('PTW60008', 1.2), 0.962);
  assert.equal(at('PTW60019', 0.4), 0.955);
  assert.equal(at('PTW60003', 0.5), 1.045);
  assert.equal(at('CC13', 1.5), 1.030);
  assert.equal(at('PTW31010', 2.0), 1.008);
  assert.equal(at('PTW31016', 1.0), 1.039);
  assert.equal(at('CC01', 0.6), 1.047);
  assert.equal(at('PTW31018', 0.4), 1.033);
  assert.equal(at('EDGE', 0.8), 0.951);
  assert.equal(at('EFD3G', 0.4), 0.976);
  assert.equal(at('W1', 0.4), 1.000);
});

test('табл. 27 (10 МВ): отличия от табл. 26 и совпадающие строки', () => {
  const at = (id, s) => k483(id, s, 27).k;
  assert.equal(at('CC01', 0.6), 1.043);
  assert.equal(at('CC01', 8), 1.001);
  assert.equal(at('EFD3G', 0.4), 0.967);
  assert.equal(at('SFD', 0.5), 0.962);
  assert.equal(k483('SFD', 0.4, 27).status, 'small');
  assert.equal(at('PTW60012', 0.5), 0.951);
  assert.equal(at('PTW60017', 0.6), 0.954);
  assert.equal(k483('PTW60017', 0.5, 27).status, 'small');
  assert.equal(at('PTW60018', 1.0), 0.976);
  assert.equal(at('PTW31018', 0.4), 1.039);
  // камеры (кроме CC01), экранированные диоды, алмазы, EDGE и W1 — те же числа, что в табл. 26
  for (const id of ['A14SL', 'A16', 'CC04', 'CC13', 'PTW31002', 'PTW31010', 'PTW31014', 'PTW31016', 'PFD3G', 'PTW60008', 'PTW60016', 'PTW60003', 'PTW60019', 'EDGE', 'W1']) {
    assert.deepEqual(kRow(id, 27), kRow(id, 26), id);
  }
});

test('интерполяция по S, k(10 см) = 1, поля больше 10 см и меньше табличных (без экстраполяции)', () => {
  // между 1,0 (0,984) и 1,2 (0,989) см у PTW 60019
  near(k483('PTW60019', 1.1, 26).k, 0.9865, 1e-12);
  // между 8 см (1,008) и 10 см (1 по нормировке ур. (62)) у SFD
  near(k483('SFD', 9, 26).k, 1.004, 1e-12);
  assert.equal(k483('SFD', 10, 26).k, 1);
  assert.deepEqual([k483('SFD', 20, 26).k, k483('SFD', 20, 26).status], [1, 'large']);
  // PTW 60008 и 60016 не применяются меньше 1,2 см (разд. 6.1.1.1: «not to be used for field sizes smaller than 1 cm»)
  const q = k483('PTW60016', 1.0, 26);
  assert.equal(q.status, 'small');
  assert.equal(q.sMin, 1.2);
  assert.ok(Number.isNaN(q.k));
  assert.equal(k483('PTW60019', 1, null).status, 'nodata');
});

test('табл. 37: неопределённость k по группам детекторов', () => {
  assert.equal(uK('unshielded', 0.4), 0.9);
  assert.equal(uK('shielded', 0.6), 1.3);
  assert.ok(Number.isNaN(uK('shielded', 0.5)));
  assert.equal(uK('miniIC', 0.8), 3.4);
  assert.equal(uK('microIC', 0.5), 3.2);
  assert.equal(uK('natDiamond', 0.4), 2.9);
  assert.equal(uK('liquidIC', 8), 0.2);
  near(uK('microIC', 0.9), 1.35, 1e-12);
  assert.equal(k483('PTW60019', 2, 26).u, 0.4);
  assert.ok(Number.isNaN(uK('', 1)));
});

test('эквивалентный квадрат малого поля: √(A·B) (ур. (45)), круг 1,77·r (ур. (46))', () => {
  assert.equal(sclin(1, 1), 1);
  near(sclin(0.8, 1.25), 1, 1e-12);
  near(sclin(2, 3), Math.sqrt(6), 1e-12);
  near(sclinCircle(1), 1.7725, 1e-4);
  assert.ok(Number.isNaN(sclin(0, 1)));
});

test('таблица по энергии: 6 МВ → 26, 10 МВ → 27 (СВФ и БВФ), прочие — нет; камеры «Оборудования» → строки таблиц', () => {
  assert.equal(tableFor(6), 26);
  assert.equal(tableFor(10), 27);
  assert.equal(tableFor(15), null);
  assert.equal(tableFor(NaN), null);
  assert.equal(detectorForChamber('PTW31010').id, 'PTW31010');
  assert.equal(detectorForChamber('IC10').id, 'CC13');
  assert.equal(detectorForChamber('PTW30013'), null);
  assert.equal(detector483('PTW60019').type, 'diamond');
});

test('Ω = M/M_10×10 · k (ур. (47)): S по FWHM, иначе по установке на глубине; без экстраполяции — ошибка строки', () => {
  const rows = [
    { x: '10', y: '10', m: '100', ref: true },
    { x: '1', y: '1', m: '60', fa: '1,1', fb: '1,05' },
    { x: '2', y: '2', m: '75' },
    { x: '0,5', y: '0,5', m: '30' },
  ];
  const r = computeOf('photon', { rows, conditions: cond, small: { det: 'PTW60016', table: 26 } });
  const s1 = Math.sqrt(1.1 * 1.05);
  near(r.rows[1].s, s1, 1e-12);
  assert.equal(r.rows[1].sFrom, 'fwhm');
  assert.equal(r.rows[1].errors.length, 1, 'S ≈ 1,07 см < 1,2 см — экранированный диод не годится');
  assert.ok(Number.isNaN(r.rows[1].of));
  // 2×2: k = 0,984, Ω = 0,75 · 0,984
  near(r.rows[2].of, 0.75 * 0.984, 1e-12);
  assert.equal(r.rows[2].sFrom, 'nominal');
  assert.ok(r.messages.some((m) => m.level === 'warn' && /без FWHM/.test(m.text)));
  // тот же набор с микроалмазом: все поля
  const d = computeOf('photon', { rows, conditions: cond, small: { det: 'PTW60019', table: 26 } });
  const k1 = 0.984 + ((0.989 - 0.984) * (s1 - 1)) / 0.2;
  near(d.rows[1].of, 0.6 * k1, 1e-12);
  near(d.rows[3].of, 0.3 * 0.962, 1e-12);
  assert.equal(d.rows[0].of, 1);
  assert.ok(d.ok);
  // РИП 100, глубина 10: поле на глубине в 1,1 раза больше установки
  assert.equal(fieldScale({ setup: 'ssd', distCm: 100, depthCm: 10 }), 1.1);
  const ssd = computeOf('photon', { rows, conditions: { ...cond, setup: 'ssd' }, small: { det: 'PTW60019', table: 26 } });
  near(ssd.rows[2].s, 2.2, 1e-12);
});

test('метод промежуточного поля (ур. (48), (49)): Ω = M_det(clin)/M_det(int) · k(S_clin)/k(S_int) · Ω_IC(int)', () => {
  const rows = [{ x: '3', y: '3', m: '90', ref: true }, { x: '1', y: '1', m: '70', fa: '1', fb: '1' }];
  const no = computeOf('photon', { rows, conditions: cond, small: { det: 'PTW60017', table: 26 } });
  assert.equal(no.ok, false);
  assert.ok(no.messages.some((m) => m.level === 'error' && /промежуточного поля/.test(m.text)));
  const r = computeOf('photon', { rows, conditions: cond, small: { det: 'PTW60017', table: 26, intOf: '0,85' } });
  // k_det(1 см) = 0,986, k_det(3 см) = 1,011 (табл. 26)
  near(r.rows[1].of, (70 / 90) * (0.986 / 1.011) * 0.85, 1e-12);
  assert.equal(r.rows[0].of, 0.85);
  assert.ok(!r.messages.some((m) => /не 10×10 см: выходные факторы нормированы/.test(m.text)));
});

test('k вручную, энергия без таблицы, глубина не 10 см, отношение сторон вне 0,7–1,4', () => {
  const rows = [{ x: '10', y: '10', m: '100', ref: true }, { x: '1', y: '1', m: '60', kman: '0,97' }, { x: '0,6', y: '2', m: '50' }];
  const man = computeOf('photon', { rows, conditions: cond, small: { det: 'manual' } });
  near(man.rows[1].of, 0.6 * 0.97, 1e-12);
  assert.deepEqual(man.rows[2].errors, ['нет k']);
  assert.ok(man.messages.some((m) => /вне 0,7–1,4/.test(m.text)));
  const none = computeOf('photon', { rows, conditions: cond, small: { det: 'PTW60019', table: null } });
  assert.ok(none.messages.some((m) => m.level === 'error' && /только 6 и 10 МВ/.test(m.text)));
  assert.equal(none.ok, false);
  const shallow = computeOf('photon', { rows: rows.slice(0, 2), conditions: { ...cond, depthCm: 5 }, small: { det: 'PTW60019', table: 26 } });
  assert.ok(shallow.messages.some((m) => m.level === 'warn' && /для глубины 10 см/.test(m.text)));
  // без детектора — как раньше: предупреждение о малых полях, поправки нет
  const plain = computeOf('photon', { rows: rows.slice(0, 2), conditions: cond });
  assert.equal(plain.rows[1].of, 0.6);
  assert.ok(plain.messages.some((m) => /не применяется/.test(m.text)));
  // электроны и ⁶⁰Co — без режима малых полей
  assert.equal(computeOf('cobalt', { rows: rows.slice(0, 2), conditions: { ...cond, setup: 'ssd', distCm: 80, depthCm: 5 }, small: { det: 'PTW60019', table: 26 } }).small.on, false);
});

test('запись в журнал хранит детектор, таблицу, S_clin и k по полям', () => {
  let j = normalizeJournal({
    app: 'reference-dosimetry', module: 'journal', version: 5,
    machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }] }],
  });
  const beamId = j.machines[0].beams[0].id;
  const rows = [{ x: '10', y: '10', m: '100', ref: true }, { x: '2', y: '2', m: '75', fa: '2,05', fb: '2' }];
  const result = computeOf('photon', { rows, conditions: cond, small: { det: 'PTW60019', table: 26 } });
  const b = setOfBase(j, beamId, { key: 'of@sad100@d10', date: '2026-12-01', source: 'tps', rows: [{ key: '10x10', of: 1 }, { key: '2x2', of: 0.75 }] });
  assert.ok(!b.error, b.error);
  j = b.journal;
  const rec = recordOfCheck(j, beamId, { key: 'of@sad100@d10', date: '2026-12-10', result, conditions: cond });
  assert.ok(!rec.error, rec.error);
  assert.deepEqual(rec.record.small, { det: 'PTW60019', table: 26, intOf: null });
  const r2 = rec.record.rows.find((x) => x.key === '2x2');
  near(r2.s, Math.sqrt(2.05 * 2), 1e-6);
  assert.equal(r2.sFrom, 'fwhm');
  near(r2.k, 0.997 + (0.002 * (Math.sqrt(4.1) - 2)) / 0.5, 1e-6);
  const back = normalizeJournal(JSON.parse(JSON.stringify(rec.journal)));
  assert.equal(back.ofChecks[0].small.det, 'PTW60019');
});
