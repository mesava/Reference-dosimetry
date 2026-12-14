// Состояние пучков и правило внеплановой калибровки (0.90.0): методика отделения (AAPM MPPG 8.b, табл. 4, D1–D4,
// разд. 8.8, 9.2.2), сроки, четыре случая внеплановой калибровки (выход за порогом и сигнал карты, ремонт, качество
// пучка, дозиметр: новое свидетельство, ⁹⁰Sr, вторая камера — TRS-398 Rev.1, разд. 4.3, 4.4.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newJournal, normalizeJournal } from '../src/core/journal.js';
import {
  POLICY_DEFAULTS, policyOf, setPolicy, policyFieldError, dueOf, beamStatus, machineStatus, journalStatus, statusMessages, otherKindsStatus,
  recordService, removeService, SERVICE_KINDS,
} from '../src/core/beam-status.js';

const TODAY = '2026-04-01';
const machine = { id: 'm1', name: 'Линак-1', kind: 'linac', beams: [
  { id: 'b6', kind: 'photon', name: '6 МВ', active: true, form: {} },
  { id: 'b10', kind: 'photon', name: '10 МВ', active: true, form: {} },
  { id: 'e9', kind: 'electron', name: '9 МэВ', active: true, form: {} },
  { id: 'old', kind: 'photon', name: '18 МВ', active: false, form: {} },
] };
const chamber = { id: 'c1', form: { ch_model: 'PTW30013', ch_serial: '1' }, calDate: '2025-06-01', dueDate: '2027-06-01' };
const sum = (deviation, extra = {}) => ({ ok: true, deviation, tol: 2, status: Math.abs(deviation) > 2 ? 'out' : 'ok', value: 1, quality: NaN, source: 'main', preDeviation: NaN, ...extra });
const bm = (beamId, deviation, extra = {}, b = {}) => ({ beamId, chamberId: 'c1', electrometerId: 'el1', form: {}, summary: sum(deviation, extra), ...b });
const sess = (id, date, beams, extra = {}) => ({ id, machineId: 'm1', date, mode: 'cal', protocol: 'trs', staff: [''], env: {}, beams, ...extra });
const synth = (sessions, more = {}) => normalizeJournal({ ...newJournal(), chambers: [chamber], machines: [structuredClone(machine)], sessions, ...more });
const st = (j, beamId = 'b6', opts = {}) => beamStatus(j, 'm1', beamId, { today: TODAY, ...opts });

test('Методика отделения: по умолчанию MPPG 8.b табл. 4 (D1: месяц 2 %, год 1 %); своё значение, ошибки', () => {
  assert.deepEqual(policyOf(newJournal()), POLICY_DEFAULTS);
  assert.equal(POLICY_DEFAULTS.checkLimit, 2);
  assert.equal(POLICY_DEFAULTS.calLimit, 1);
  assert.equal(POLICY_DEFAULTS.checkDays, 31);
  assert.equal(POLICY_DEFAULTS.calDays, 365);
  let j = setPolicy(newJournal(), 'checkLimit', '1,5');
  j = setPolicy(j, 'calDays', '30');
  j = setPolicy(j, 'ofDays', 'абв');
  const p = policyOf(j);
  assert.equal(p.checkLimit, 1.5);
  assert.equal(p.calDays, 30);
  assert.equal(p.ofDays, 365); // не число — по умолчанию
  assert.equal(policyFieldError('ofDays', 'абв'), 'не число');
  assert.equal(policyFieldError('checkLimit', '20'), 'от 0,1 до 10');
  assert.equal(policyFieldError('checkLimit', ''), '');
  // пустое значение убирает поле
  assert.equal(setPolicy(j, 'calDays', '').policy.calDays, undefined);
  assert.equal(setPolicy(j, 'нет такого', '1'), j);
});

test('Срок следующей проверки: дата + интервал; «подходит» — четверть интервала (3–30 суток)', () => {
  assert.deepEqual(dueOf('2026-03-01', 31, '2026-03-10'), { dueDate: '2026-04-01', status: 'ok', days: 22 });
  assert.equal(dueOf('2026-03-01', 31, '2026-03-26').status, 'soon'); // 6 суток ≤ 8
  assert.equal(dueOf('2026-03-01', 31, '2026-04-02').status, 'overdue');
  assert.equal(dueOf('2025-04-01', 365, '2026-03-05').status, 'soon'); // 27 суток ≤ 30
  assert.equal(dueOf('', 365, TODAY).status, 'none');
});

test('Случай 1: проверка выхода за порогом отделения — нужна калибровка; следующая калибровка или проверка в пороге снимает', () => {
  const s1 = sess('s1', '2026-01-10', [bm('b6', 0.3)]);
  const s2 = sess('s2', '2026-03-01', [bm('b6', 2.4)], { mode: 'check' });
  let x = st(synth([s1, s2]));
  assert.equal(x.recal, true);
  assert.equal(x.reasons.length, 1);
  assert.equal(x.reasons[0].case, 1);
  assert.match(x.reasons[0].text, /проверка выхода 01\.03\.2026 \(в воде\): \+2,40 % — больше порога отделения 2 %/);
  assert.match(x.reasons[0].ref, /MPPG 8\.b.*D1/);
  assert.equal(x.links.check.state, 'out');
  assert.equal(x.links.cal.state, 'ok');
  // свой порог отделения 3 % — причины нет
  assert.equal(st(setPolicy(synth([s1, s2]), 'checkLimit', '3')).recal, false);
  // последующая проверка в пороге — причины нет
  x = st(synth([s1, s2, sess('s3', '2026-03-05', [bm('b6', 0.5)], { mode: 'check' })]));
  assert.equal(x.recal, false);
  assert.equal(x.links.check.date, '2026-03-05');
});

test('Случай 1: калибровка с выходом больше 1 % без подстройки; с подстройкой в записи — в порядке', () => {
  let x = st(synth([sess('s1', '2026-01-10', [bm('b6', 1.4)])]));
  assert.equal(x.recal, true);
  assert.match(x.reasons[0].text, /калибровка 10\.01\.2026: выход \+1,40 % от номинала — больше порога 1 % и не подстроен/);
  assert.equal(x.links.cal.state, 'out');
  x = st(synth([sess('s1', '2026-01-10', [bm('b6', 0.1, { source: 'recal', preDeviation: 1.4 })])]));
  assert.equal(x.recal, false);
  assert.equal(x.links.cal.adjusted, true);
  assert.match(x.links.cal.text, /после подстройки \(до неё \+1,40 %\)/);
});

test('Случай 1: сигнал контрольной карты в последней точке — «проверить», не «нужна калибровка»', () => {
  const vals = [0.1, -0.1, 0.2, 0, -0.2, 0.1, 0, -0.1];
  const sessions = vals.map((v, i) => sess(`s${i}`, `2025-${String(i + 2).padStart(2, '0')}-10`, [bm('b6', v)], { mode: i ? 'check' : 'cal' }));
  sessions.push(sess('sx', '2026-02-10', [bm('b6', 1.6)], { mode: 'check' })); // в пороге 2 %, но далеко за 3σ
  const x = st(synth(sessions, { chambers: [{ ...chamber, calDate: '2025-01-01' }] }));
  assert.equal(x.recal, false);
  assert.equal(x.verify, true);
  assert.equal(x.reasons[0].level, 'verify');
  assert.match(x.reasons[0].text, /сигнал контрольной карты выхода 10\.02\.2026 \(за 3σ\)/);
});

test('Проверка в пластинах — тоже измерение выхода; в один день запись в воде важнее', () => {
  const plateChecks = [{ id: 'p1', beamId: 'b6', date: '2026-03-01', summary: { deviation: -2.6, tol: 2 }, binding: { date: '2026-01-10', M0: 1 } }];
  let x = st(synth([sess('s1', '2026-01-10', [bm('b6', 0.2)])], { plateChecks }));
  assert.equal(x.links.check.mode, 'plates');
  assert.equal(x.recal, true);
  assert.match(x.reasons[0].text, /\(в пластинах\): −2,60 %/);
  x = st(synth([sess('s1', '2026-01-10', [bm('b6', 0.2)]), sess('s2', '2026-03-01', [bm('b6', 0.4)], { mode: 'check' })], { plateChecks }));
  assert.equal(x.links.check.mode, 'check');
  assert.equal(x.recal, false);
});

test('Случай 2: ремонт, влияющий на дозу (MPPG 8.b, разд. 8.8) — калибровка; другой ремонт — проверка выхода', () => {
  const base = synth([sess('s1', '2026-01-10', [bm('b6', 0.2), bm('b10', 0.1)])]);
  // замена мониторной камеры — по умолчанию «после — калибровка»
  assert.equal(SERVICE_KINDS.monitor.needs, 'cal');
  let r = recordService(base, { machineId: 'm1', date: '2026-02-01', kind: 'monitor', what: 'замена мониторной камеры', beams: ['b6'] }, { today: TODAY });
  assert.ok(r.record);
  assert.deepEqual(r.record.beams, ['b6']);
  let j = r.journal;
  let x = st(j);
  assert.equal(x.recal, true);
  assert.equal(x.reasons[0].case, 2);
  assert.match(x.reasons[0].text, /ремонт 01\.02\.2026 \(замена или ремонт мониторной камеры: замена мониторной камеры\) — после него калибровки пучка не было/);
  assert.match(x.reasons[0].ref, /8\.8/);
  assert.equal(st(j, 'b10').recal, false); // ремонт не касается 10 МВ
  // проверка выхода после ремонта не снимает «нужна калибровка»; калибровка в тот же день — снимает
  j = { ...j, sessions: [...j.sessions, sess('s2', '2026-02-01', [bm('b6', 0.3)], { mode: 'check' })] };
  assert.equal(st(j).recal, true);
  j = { ...j, sessions: [...j.sessions, sess('s3', '2026-02-01', [bm('b6', 0.2)])] };
  assert.equal(st(j).recal, false);
  // другой ремонт — нужна проверка выхода (не калибровка); после проверки — нет
  r = recordService(base, { machineId: 'm1', date: '2026-02-15', kind: 'repair' }, { today: TODAY });
  assert.equal(r.record.needs, 'check');
  assert.deepEqual(r.record.beams, []); // все пучки
  x = st(r.journal, 'b10');
  assert.equal(x.recal, false);
  assert.equal(x.reasons[0].level, 'check');
  assert.match(x.reasons[0].text, /нужна проверка выхода/);
  j = { ...r.journal, sessions: [...r.journal.sessions, sess('s4', '2026-02-16', [bm('b10', 0.4)], { mode: 'check' })] };
  assert.equal(st(j, 'b10').reasons.length, 0);
  // «ничего» — без напоминаний; удаление
  r = recordService(base, { machineId: 'm1', date: '2026-02-15', kind: 'pm', needs: 'none' }, { today: TODAY });
  assert.equal(st(r.journal).reasons.length, 0);
  assert.equal(removeService(r.journal, r.record.id).services.length, 0);
});

test('Запись о ремонте: ошибки даты и аппарата; все пучки — пустой список', () => {
  const j = synth([]);
  assert.match(recordService(j, { machineId: 'm1', date: '' }).error, /дату/);
  assert.match(recordService(j, { machineId: 'm1', date: '2026-05-01' }, { today: TODAY }).error, /в будущем/);
  assert.match(recordService(j, { machineId: 'нет', date: '2026-03-01' }, { today: TODAY }).error, /ускоритель/);
  const r = recordService(j, { machineId: 'm1', date: '2026-03-01', kind: 'energy', beams: ['b6', 'b10', 'e9', 'old', 'чужой'] }, { today: TODAY });
  assert.deepEqual(r.record.beams, []);
  assert.equal(r.record.needs, 'cal');
});

test('Случай 3: качество пучка за допуском в последней калибровке (MPPG 8.b D4, D3)', () => {
  const j = synth([
    sess('s1', '2025-06-10', [bm('b6', 0.1, { quality: 0.67 }), bm('e9', 0.2, { quality: 3.5 })]),
    sess('s2', '2026-01-12', [bm('b6', 0.2, { quality: 0.6775 }), bm('e9', 0.3, { quality: 3.71 })]),
  ]);
  const x = st(j);
  assert.equal(x.recal, true);
  assert.equal(x.reasons[0].case, 3);
  assert.match(x.reasons[0].text, /TPR20,10 изменился от базы на \+1,12 % \(допуск ±1 %\)/);
  assert.match(x.reasons[0].ref, /D4/);
  assert.equal(x.links.quality.state, 'out');
  const e = st(j, 'e9');
  assert.match(e.reasons[0].text, /R50 изменился от базы на \+2,1 мм \(допуск ±2 мм\)/);
  assert.match(e.reasons[0].ref, /D3/);
  // TG-142: R50 1 мм
  assert.equal(st(j, 'e9', { tolKey: 'tg142' }).recal, true);
});

test('Случай 4: новое свидетельство камеры после калибровки пучка (TRS-398 Rev.1, разд. 4.3)', () => {
  const j = synth([sess('s1', '2025-03-10', [bm('b6', 0.2)])]); // свидетельство камеры — 01.06.2025, позже
  const x = st(j);
  assert.equal(x.recal, true);
  assert.equal(x.reasons[0].case, 4);
  assert.match(x.reasons[0].text, /новое свидетельство камеры .*01\.06\.2025/);
  assert.match(x.reasons[0].ref, /4\.3/);
  assert.equal(st(synth([sess('s1', '2025-07-10', [bm('b6', 0.2)])])).recal, false);
});

test('Случай 4: ⁹⁰Sr вне допуска и сигнал второй камеры — «проверить камеру»; срок свидетельства', () => {
  const sourceChecks = [{ id: 'k1', chamberId: 'c1', electrometerId: 'el1', date: '2026-02-01', summary: { ok: true, deviation: 1.6, tol: 1, status: 'out', M: 1, expected: 1, base: { ref: 1, refDate: '2025-06-01' } } }];
  const j = synth([sess('s1', '2026-01-10', [bm('b6', 0.2)])], { sourceChecks });
  const x = st(j);
  assert.equal(x.recal, false);
  assert.equal(x.reasons[0].level, 'verify');
  assert.match(x.reasons[0].text, /⁹⁰Sr 01\.02\.2026: отклонение \+1,60 % \(допуск ±1 %\)/);
  assert.equal(x.links.dosimeter.state, 'out');
  assert.match(x.links.dosimeter.text, /⁹⁰Sr 01\.02\.2026: \+1,60 %/);
  // свидетельство: срок «действует до»; без него — 3 года от калибровки камеры
  assert.equal(x.links.dosimeter.due.dueDate, '2027-06-01');
  const noDue = synth([sess('s1', '2026-01-10', [bm('b6', 0.2)])], { chambers: [{ ...chamber, dueDate: '' }] });
  assert.equal(st(noDue).links.dosimeter.due.dueDate, '2028-05-31');
  const expired = synth([sess('s1', '2026-01-10', [bm('b6', 0.2)])], { chambers: [{ ...chamber, dueDate: '2026-03-01' }] });
  assert.equal(st(expired).links.dosimeter.state, 'out');
  assert.match(st(expired).links.dosimeter.text, /срок свидетельства прошёл/);
});

test('Звенья пучка: нет записей; ⁶⁰Co без качества и сканера; сроки по методике', () => {
  const j = synth([sess('s1', '2026-01-10', [bm('b6', 0.2)]), sess('s2', '2026-02-20', [bm('b6', 0.3)], { mode: 'check' })]);
  const x = st(j);
  assert.equal(x.links.cal.due.dueDate, '2027-01-10');
  assert.equal(x.links.check.due.dueDate, '2026-03-23');
  assert.equal(x.links.check.due.status, 'overdue');
  assert.equal(x.links.scan.state, 'none');
  assert.equal(x.links.of.state, 'none');
  assert.equal(x.links.quality.state, 'none');
  const y = st(j, 'b10');
  assert.equal(y.links.cal.state, 'none');
  assert.equal(y.links.dosimeter.state, 'none');
  const co = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Theratron', kind: 'cobalt', beams: [{ id: 'co', kind: 'cobalt', name: '⁶⁰Co', active: true, form: {} }] }], sessions: [sess('s1', '2026-01-10', [bm('co', 0.4)], {})] });
  const c = beamStatus(co, 'm1', 'co', { today: TODAY });
  assert.equal(c.links.quality.state, 'na');
  assert.equal(c.links.scan.state, 'na');
  assert.equal(c.links.cal.state, 'ok');
});

test('Итог для «Начала» и замечания: неиспользуемые пучки и пучки без записей не считаются', () => {
  const j = synth([
    sess('s1', '2026-01-10', [bm('b6', 1.4), bm('e9', 0.2)]),
    sess('s2', '2026-02-10', [bm('e9', 0.2), bm('old', 5)], { mode: 'check' }),
  ]);
  assert.deepEqual(machineStatus(j, 'm1', { today: TODAY }).map((x) => x.beam.id), ['b6', 'b10', 'e9']);
  const s = journalStatus(j, { today: TODAY });
  assert.deepEqual(s.recal.map((x) => x.beam.id), ['b6']);
  assert.ok(s.overdue >= 2); // проверки выхода 6 МВ и 9 МэВ просрочены (31 сутки)
  const msgs = statusMessages(j, 'm1', { today: TODAY });
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].head, 'Нужна внеплановая калибровка');
  assert.match(msgs[0].text, /^6 МВ: калибровка 10\.01\.2026/);
});

test('Замечания и «другие пучки» по виду пучков (0.91.3): переключатель «Пучки» не прячет пучки другого вида', () => {
  const j = synth([
    sess('s1', '2026-01-10', [bm('b6', 0.2), bm('e9', 0.2)]),
    sess('s2', '2026-03-20', [bm('b6', 2.6), bm('e9', 0.1)], { mode: 'check' }),
  ]);
  // фотоны: 6 МВ — нужна калибровка; электроны — нет
  assert.equal(statusMessages(j, 'm1', { today: TODAY, kinds: ['photon'] }).length, 1);
  assert.deepEqual(statusMessages(j, 'm1', { today: TODAY, kinds: ['electron'] }), []);
  // показаны электроны — у фотонов 6 МВ нужна калибровка, 10 МВ без записей не считается
  const other = otherKindsStatus(j, 'm1', 'electron', { today: TODAY });
  assert.deepEqual(other, [{ kind: 'photon', recal: ['6 МВ'], verify: [], overdue: [] }]);
  // показаны фотоны — у электронов отметок нет
  assert.deepEqual(otherKindsStatus(j, 'm1', 'photon', { today: TODAY }), []);
  // просроченная проверка выхода 9 МэВ (31 сутки) — в «других пучках» как «срок прошёл»
  assert.deepEqual(otherKindsStatus(j, 'm1', 'photon', { today: '2026-05-01' }), [{ kind: 'electron', recal: [], verify: [], overdue: ['9 МэВ'] }]);
});

test('Перенесённые из таблицы значения — тоже измерения выхода, но без камеры', () => {
  const j = synth([sess('s1', '2026-01-10', [{ beamId: 'b6', source: 'import', summary: { deviation: 2.5, tol: 2, status: 'out' } }], { mode: 'check' })]);
  const x = st(j);
  assert.equal(x.links.check.state, 'out');
  assert.equal(x.recal, true);
  assert.equal(x.links.dosimeter.state, 'none');
});

test('Журнал из файла: записи о ремонте и методика нормализуются, журнал без них читается', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [structuredClone(machine)], services: [{ machineId: 'm1', date: '2026-02-01', kind: 'monitor', needs: 'cal', beams: ['b6', 5] }, 'мусор'], policy: { checkLimit: 1.5 } });
  assert.equal(j.services.length, 1);
  assert.ok(j.services[0].id);
  assert.deepEqual(j.services[0].beams, ['b6']);
  assert.equal(j.policy.checkLimit, '1.5');
  assert.equal(policyOf(j).checkLimit, 1.5);
  const k = normalizeJournal({ ...newJournal(), policy: [1] });
  assert.equal(k.policy, undefined);
  assert.deepEqual(k.services, []);
});
