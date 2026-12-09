// Проверка камеры МВ контрольным источником ⁹⁰Sr (0.84.0): k_TP, k_elec, распад ⁹⁰Sr (TRS-492, табл. 3), отклонение
// от ожидаемого, допуск, запись и замена, ряд с новым отсчётом при новом исходном значении, замечания.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal } from '../src/core/journal.js';
import { computeSourceCheck, recordSourceCheck, removeSourceCheck, sourceSeries, sourceChambers, sourceMessages, CS_HALF_LIFE_DAYS } from '../src/core/check-source.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const TODAY = '2026-12-09';
const journal = (cs = {}) => normalizeJournal({
  ...newJournal(),
  chambers: [{ id: 'c1', calDate: '2025-03-01', form: { ch_model: 'PTW30013', ch_serial: '0001', ch_T0: '20', ch_P0: '101,325' }, checkSource: { model: 'PTW T48010', serial: '123', ref: '20,000', refDate: '2025-03-01', tol: '', ...cs } }],
  electrometers: [{ id: 'e1', form: { el_model: 'PTW UNIDOS webline', el_serial: '1', el_kelec: '1,000' } }, { id: 'e2', form: { el_model: 'PTW UNIDOS E', el_serial: '2', el_kelec: '1,002' } }],
});

test('T½ ⁹⁰Sr — 28,80 года (TRS-492, табл. 3)', () => {
  close(CS_HALF_LIFE_DAYS / 365.242198, 28.8, 1e-9);
});

test('Расчёт: k_TP, k_elec, распад от даты исходного значения, отклонение и допуск', () => {
  const j = journal();
  const r = computeSourceCheck(j, { chamberId: 'c1', electrometerId: 'e2', date: '2026-03-01', T: '22', P: '99,5', M: '19,60 19,62 19,61' }, { today: TODAY });
  assert.ok(r.ok, r.errors.join(' '));
  const kTP = (273.15 + 22) / 293.15 * (101.325 / 99.5);
  close(r.kTP, kTP);
  close(r.kelec, 1.002);
  close(r.M, 19.61 * kTP * 1.002, 1e-9);
  assert.equal(r.days, 365);
  close(r.decay, 2 ** (-365 / CS_HALF_LIFE_DAYS));
  close(r.expected, 20 * r.decay);
  close(r.deviation, (r.M / r.expected - 1) * 100);
  assert.equal(r.tol, 1); // по умолчанию
  assert.equal(r.status, Math.abs(r.deviation) > 1 ? 'out' : 'ok');
  // давление в гПа — то же
  const h = computeSourceCheck(j, { chamberId: 'c1', electrometerId: 'e2', date: '2026-03-01', T: '22', P: '995', P_unit: 'hPa', M: '19,60 19,62 19,61' }, { today: TODAY });
  close(h.deviation, r.deviation);
});

test('Ошибки и предупреждения: нет исходного значения, дата раньше исходной, будущее, старое исходное значение', () => {
  const none = computeSourceCheck(journal({ ref: '' }), { chamberId: 'c1', date: '2026-03-01', T: '20', P: '101', M: '20' }, { today: TODAY });
  assert.match(none.errors[0], /не задано исходное значение/);
  const early = computeSourceCheck(journal(), { chamberId: 'c1', date: '2025-01-01', T: '20', P: '101', M: '20' }, { today: TODAY });
  assert.ok(early.errors.some((e) => /раньше даты исходного значения/.test(e)));
  const fut = computeSourceCheck(journal(), { chamberId: 'c1', date: '2027-01-01', T: '20', P: '101', M: '20' }, { today: TODAY });
  assert.ok(!fut.ok);
  const j = journal();
  j.chambers[0].calDate = '2026-02-01';
  const old = computeSourceCheck(j, { chamberId: 'c1', electrometerId: 'e1', date: '2026-03-01', T: '20', P: '101,325', M: '19,5' }, { today: TODAY });
  assert.ok(old.ok);
  assert.ok(old.warns.some((w) => /старше калибровки камеры/.test(w)));
});

test('Запись, замена за ту же дату, ряд и новый отсчёт при новом исходном значении, замечание вне допуска', () => {
  let j = journal();
  const add = (date, M, el = 'e1') => {
    const r = recordSourceCheck(j, { chamberId: 'c1', electrometerId: el, date, T: '20', P: '101,325', M }, { today: TODAY });
    assert.ok(!r.error, r.error);
    j = r.journal;
    return r;
  };
  for (const [d, m] of [['2025-04-01', '19,95'], ['2025-05-01', '19,90'], ['2025-06-01', '19,88'], ['2025-07-01', '19,86']]) add(d, m);
  const rep = add('2025-07-01', '19,85');
  assert.equal(rep.replaced, true);
  assert.equal(j.sourceChecks.length, 4);
  let ser = sourceSeries(j, 'c1');
  assert.equal(ser.points.length, 4);
  assert.ok(ser.points.every((p) => !p.restart));
  // новое исходное значение после калибровки — новый отсчёт
  j.chambers[0].checkSource = { ...j.chambers[0].checkSource, ref: '19,000', refDate: '2026-03-01' };
  add('2026-04-01', '18,40'); // ожидаемое ≈ 18,96 → −3 %
  ser = sourceSeries(j, 'c1');
  assert.equal(ser.points.at(-1).restart, true);
  assert.equal(ser.points.at(-1).reason, 'baseline');
  assert.equal(ser.points.at(-1).status, 'out');
  const msgs = sourceMessages(j);
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].text, /отличается от ожидаемого на −2,9\d %/);
  // смена электрометра — тоже новый отсчёт
  add('2026-05-01', '18,90', 'e2');
  assert.equal(sourceSeries(j, 'c1').points.at(-1).reason, 'equipment');
  assert.deepEqual(sourceChambers(j).map((c) => c.id), ['c1']);
  // файл журнала: проверки сохраняются
  const back = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(back.sourceChecks.length, 6);
  j = removeSourceCheck(j, j.sourceChecks[0].id);
  assert.equal(j.sourceChecks.length, 5);
});

test('Разброс для бюджета — с пяти проверок отсчёта', () => {
  let j = journal();
  // показания падают по распаду ⁹⁰Sr, разброс ±0,05 %
  const noise = [0.05, -0.03, 0.02, -0.05, 0.01, 0.04];
  noise.forEach((e, i) => {
    const date = `2025-0${i + 4}-01`;
    const days = (Date.parse(date) - Date.parse('2025-03-01')) / 864e5;
    const m = 20 * 2 ** (-days / CS_HALF_LIFE_DAYS) * (1 + e / 100);
    j = recordSourceCheck(j, { chamberId: 'c1', electrometerId: 'e1', date, T: '20', P: '101,325', M: String(m) }, { today: TODAY }).journal;
  });
  const ser = sourceSeries(j, 'c1');
  assert.equal(ser.stats.n, 6);
  close(ser.u, Math.sqrt(noise.reduce((a, x) => a + (x - noise.reduce((p, q) => p + q, 0) / 6) ** 2, 0) / 5), 2e-3);
});
