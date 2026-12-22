// Раздел «Система планирования» (0.92.0): пункт главного меню, карточка системы (алгоритмы, пучки), реестр тестов AAPM
// MPPG 5.b, тест 5.1 с дозой на МЕ из калибровки журнала, тест 5.4 с областями (высокая доза, полутень, хвост), запись в
// журнал, «не применимо», решение физика с основанием, английский интерфейс, меню на телефоне (с 0.97.2 — страница не
// шире экрана телефона на всех листах). С 0.93.0 — лист «Кривые
// из RT Dose»: синтетические RT Plan и RT Dose, PDD из файла, области MPPG 5.b, запись, доза на МЕ в тест 5.1. С 0.94.0 —
// лист «IMRT/VMAT»: камера от предписанной дозы, строки γ из отчёта, своя 3D-γ по файлам, запись плана, реестр.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, openPage } from './helpers.js';
import { rtPlan, rtDose, pddTable } from '../dicom-synth.js';

let server;
let browser;
before(async () => {
  server = await startServer();
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const JOURNAL = {
  app: 'reference-dosimetry', module: 'journal', version: 5, institution: '', department: '', staff: [{ id: 'st1', name: 'Иванов И. И.' }], chambers: [], electrometers: [],
  machines: [
    { id: 'm1', name: 'Versa HD', serial: '1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'b10', kind: 'photon', name: '10 МВ' }, { id: 'e6', kind: 'electron', name: '6 МэВ' }] },
    { id: 'm2', name: 'Терагам', serial: '2', kind: 'cobalt', beams: [{ id: 'c1', kind: 'cobalt', name: '⁶⁰Co' }] },
  ],
  sessions: [
    { id: 's1', machineId: 'm1', date: '2026-12-01', mode: 'cal', protocol: 'trs', beams: [{ beamId: 'b6', include: true, summary: { ok: true, DperMU: 0.6672, DmaxPerMU: 1.0004, at: 'dmax', ksRaw: 1.002, kpolRaw: 1 } }] },
  ],
  plateChecks: [], kvRecords: [], brachyRecords: [],
};

const seed = async (page, j = JOURNAL) => {
  await page.addInitScript((jj) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('reference-dosimetry.journal.v1', JSON.stringify({ journal: jj, base: jj, fileName: 'журнал.json', dirty: false, savedAt: '', known: 0 }));
      sessionStorage.setItem('seeded', '1');
    }
  }, j);
};
const journalOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal);
const norm = (xs) => xs.map((t) => t.replace(/\s+/g, ' ').trim());

test('система планирования: карточка, реестр, 5.1 из калибровки, 5.4 по областям, «не применимо», решение физика', async () => {
  const { page, errors } = await openPage(browser);
  await seed(page);
  await page.goto(`${server.url}/index.html#start`);
  await page.click('.modules a[data-module="tps"]');
  await page.waitForSelector('#tps-root .kv-pages');
  assert.match(await page.title(), /Система планирования — проверка модели/);
  assert.deepEqual(norm(await page.locator('#tps-root .kv-pages a').allInnerTexts()), ['Системы', 'Реестр тестов', 'Сравнение в точках', 'Кривые из RT Dose', 'IMRT/VMAT', 'Плановый контроль', 'TECDOC-1583', 'Отчёт']);

  // система Monaco: XVMC по умолчанию, добавить Collapsed Cone, отметить пучки (⁶⁰Co в списке нет)
  await page.click('button[data-tps-act="add"][data-product="monaco"]');
  await page.waitForSelector('[data-tps-card]');
  assert.equal(await page.locator('select[data-f="algo"]').first().inputValue(), 'xvmc');
  assert.equal(await page.locator('input[data-tps-beam]').count(), 3, 'только фотоны и электроны ускорителя');
  await page.fill('input[data-f="version"]', '6.1.4');
  await page.locator('input[data-f="version"]').dispatchEvent('change');
  await page.click('button[data-tps-act="alg-add"]');
  await page.waitForFunction(() => document.querySelectorAll('select[data-f="algo"]').length === 2);
  assert.equal(await page.locator('select[data-f="algo"]').nth(1).inputValue(), 'cc');
  for (const id of ['b6', 'b10', 'e6']) {
    await page.check(`input[data-tps-beam="${id}"]`);
    await page.waitForFunction((x) => document.querySelector(`input[data-tps-beam="${x}"]`)?.checked, id);
  }
  let j = await journalOf(page);
  assert.equal(j.tpsSystems.length, 1);
  assert.equal(j.tpsSystems[0].version, '6.1.4');
  assert.deepEqual(j.tpsSystems[0].beams, ['b6', 'b10', 'e6']);

  // реестр XVMC: фотоны (16 тестов × 2 пучка) и электроны (4 × 1) — 36 ячеек, все не проведены
  await page.click('button[data-tps-go]');
  await page.waitForSelector('table.tps-reg');
  assert.equal(await page.locator('table.tps-reg').count(), 2);
  assert.match(await page.locator('.tps-counts').innerText(), /всего ячеек: 39/);

  // 5.1 для 6 МВ: измерение — из калибровки 01.12.2026
  await page.click('button[data-tps-cell="5.1"][data-beam="b6"]');
  await page.waitForSelector('#tps_test');
  assert.equal(await page.locator('#tps_test').inputValue(), '5.1');
  assert.match(await page.locator('#tps-root').innerText(), /Последняя калибровка 01\.12\.2026 \(TRS-398\): z_ref 0,6672, d_max 1,0004 сГр\/МЕ/);
  await page.click('button[data-tps-act="from-cal"]');
  await page.fill('input[data-row="0"][data-f="calc"]', '0,6688');
  await page.fill('input[data-row="1"][data-f="calc"]', '1,0021');
  assert.equal(await page.locator('.tps-rows tr[data-i="0"] [data-out="dev"]').innerText(), '+0,24 %');
  assert.match(await page.locator('.tps-result').innerText(), /в допуске/);
  await page.click('button[data-tps-act="record"]');
  await page.waitForSelector('text=Проверка 5.1 записана');
  j = await journalOf(page);
  assert.equal(j.tpsChecks.length, 1);
  assert.equal(j.tpsChecks[0].summary.status, 'pass');
  assert.equal(j.tpsChecks[0].rows[0].meas, 0.6672);

  // 5.4: высокая доза вне 2 %, полутень и хвост в допуске → вне допуска; принять можно только с основанием
  await page.selectOption('#tps_test', '5.4');
  await page.waitForSelector('#tps_norm');
  assert.equal(await page.locator('input[data-row="0"][data-f="calc"]').inputValue(), '', 'точки 5.1 не переносятся в 5.4');
  await page.fill('#tps_norm', '100');
  const rows = [['ось, 10 см', 'high1', '87,0', '85,0'], ['50 %, мм', 'pen', '-16,4', '-17,1'], ['хвост', 'tail', '2,9', '2,4']];
  for (let i = 0; i < rows.length; i++) {
    await page.fill(`input[data-row="${i}"][data-f="label"]`, rows[i][0]);
    await page.selectOption(`select[data-row="${i}"][data-f="region"]`, rows[i][1]);
    await page.fill(`input[data-row="${i}"][data-f="calc"]`, rows[i][2]);
    await page.fill(`input[data-row="${i}"][data-f="meas"]`, rows[i][3]);
  }
  assert.equal(await page.locator('.tps-rows tr[data-i="0"] [data-out="dev"]').innerText(), '+2,35 %');
  assert.equal(await page.locator('.tps-rows tr[data-i="1"] [data-out="dev"]').innerText(), '+0,70 мм');
  assert.equal(await page.locator('.tps-rows tr[data-i="2"] [data-out="dev"]').innerText(), '+0,50 %', 'хвост — от дозы нормировки');
  assert.match(await page.locator('.tps-result').innerText(), /вне допуска/);
  await page.selectOption('#tps_verdict', 'accept');
  await page.click('button[data-tps-act="record"]');
  assert.match(await page.locator('#tps-status').innerText(), /опишите основание/);
  assert.equal((await journalOf(page)).tpsChecks.length, 1, 'без основания не записано');
  await page.fill('#tps_notes', 'точка в области градиента, модель принята');
  await page.click('button[data-tps-act="record"]');
  await page.waitForSelector('text=Проверка 5.4 записана');
  j = await journalOf(page);
  const c54 = j.tpsChecks.find((x) => x.test === '5.4');
  assert.equal(c54.summary.status, 'out');
  assert.equal(c54.verdict, 'accept');

  // 5.1 введённое ранее возвращается при выборе теста
  await page.selectOption('#tps_test', '5.1');
  await page.waitForSelector('button[data-tps-act="from-cal"]');
  assert.equal(await page.locator('input[data-row="0"][data-f="calc"]').inputValue(), '0,6688');

  // 5.9 не применим
  await page.selectOption('#tps_test', '5.9');
  await page.click('button[data-tps-act="na"]');
  await page.fill('#tps_na', 'динамического клина нет');
  await page.click('button[data-tps-act="na-do"]');
  await page.waitForSelector('text=Отмечен как неприменимый');

  // реестр: 5.1 и 5.4 (принято физиком) — в допуске, 5.9 — н/п
  await page.click('#tps-root .kv-pages a[data-goto="tps/registry"]');
  await page.waitForSelector('table.tps-reg');
  assert.match(await page.locator('button[data-tps-cell="5.1"][data-beam="b6"]').innerText(), /✓/);
  assert.match(await page.locator('button[data-tps-cell="5.4"][data-beam="b6"]').innerText(), /✓/);
  assert.equal(await page.locator('button[data-tps-cell="5.9"][data-beam="b6"]').innerText(), 'н/п');

  // 0.97.3: «Как выполнить» — раскрывается по названию теста, остаётся раскрытым после перерисовки, ссылка ведёт на лист
  const how = page.locator('details.tps-how-reg[data-how="r:6.2"]').first();
  assert.equal(await how.evaluate((d) => d.open), false);
  await how.locator('summary').click();
  assert.match(await how.locator('.tps-how-body').innerText(), /13 см лёгочного[\s\S]*Где ввести \(лист\): «Сравнение в точках»/);
  assert.equal(await page.locator('details.tps-how-reg').count() >= 20, true);
  await page.click('#lang_en');
  await page.waitForSelector('text=MPPG 5.b test registry');
  assert.match(await page.locator('details.tps-how-reg[data-how="r:6.2"]').first().locator('.tps-how-body').innerText(), /Where to enter \(sheet\): “Point comparison”/);
  await page.click('#lang_ru');
  await page.waitForSelector('text=Реестр тестов MPPG 5.b');
  await page.locator('details.tps-how-reg[data-how="r:6.2"]').first().locator('a[data-goto="tps/points"]').click();
  await page.waitForSelector('#tps-root .kv-pages a[data-goto="tps/points"][aria-current="page"]');
  const sheetHow = page.locator('details.tps-how[data-how^="s:"]');
  assert.match(await sheetHow.locator('summary').innerText(), /^Как выполнить тест \d\.\d$/);
  await page.click('#tps-root .kv-pages a[data-goto="tps/registry"]');
  await page.waitForSelector('table.tps-reg');

  // CC не считает электроны: в реестре одна таблица
  const cc = j.tpsSystems[0].algorithms[1].id;
  await page.selectOption('#tps_alg', cc);
  await page.waitForFunction(() => document.querySelectorAll('table.tps-reg').length === 1);

  // английский интерфейс
  await page.click('#lang_en');
  await page.waitForSelector('text=MPPG 5.b test registry');
  assert.equal(await page.locator('.modules a[data-module="tps"]').innerText(), 'Planning system');
  await page.click('#lang_ru');
  assert.deepEqual(errors, []);
});

test('система планирования: меню на телефоне и пустой журнал', async () => {
  const { page, errors } = await openPage(browser, { viewport: { width: 390, height: 844 }, mobile: true });
  await page.goto(`${server.url}/index.html#start`);
  await page.click('#menu-toggle');
  await page.click('.modules a[data-module="tps"]');
  await page.waitForSelector('#tps-root');
  assert.match(await page.locator('#tps-root').innerText(), /Нужен ускоритель с пучками фотонов или электронов/);
  assert.deepEqual(errors, []);
});

// 0.97.2: на телефоне раздел не шире экрана (раньше страница растягивалась до ~980 px — таблицы с полями ввода
// раздвигали столбец сетки .start), таблицы прокручиваются внутри карточки, ярлык открытого листа виден в ленте
test('система планирования на телефоне: страница не шире экрана на всех листах, открытый лист виден', async () => {
  const { page, errors } = await openPage(browser, { viewport: { width: 390, height: 844 }, mobile: true });
  await seed(page, { ...JOURNAL, tpsSystems: [{ id: 't1', product: 'monaco', name: '', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'xvmc', grid: '3' }, { id: 'a2', algo: 'cc', grid: '3' }], beams: ['b6', 'b10', 'e6'] }] });
  for (const sh of ['tps', 'tps/registry', 'tps/points', 'tps/curves', 'tps/plans', 'tps/routine', 'tps/tecdoc', 'tps/report']) {
    await page.goto(`${server.url}/index.html#${sh}`);
    await page.waitForSelector('#tps-root .kv-pages a[aria-current="page"]');
    await page.waitForTimeout(100);
    const m = await page.evaluate(() => {
      const nav = document.querySelector('#tps-root .kv-pages');
      const a = nav.querySelector('a[aria-current="page"]').getBoundingClientRect();
      const n = nav.getBoundingClientRect();
      return { sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth, inNav: a.left >= n.left - 1 && a.right <= n.right + 1 };
    });
    assert.ok(m.sw <= m.vw, `${sh}: страница ${m.sw} px при экране ${m.vw} px`);
    assert.ok(m.inNav, `${sh}: ярлык открытого листа за краем ленты`);
  }
  assert.deepEqual(errors, []);
});

test('кривые из RT Dose: RT Plan + RT Dose, PDD из файла, запись в журнал, доза на МЕ в тест 5.1', async () => {
  const { page, errors } = await openPage(browser);
  const j0 = { ...JOURNAL, tpsSystems: [{ id: 't1', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'xvmc', grid: '4' }], beams: ['b6', 'e6'] }] };
  j0.sessions = [{ id: 's1', machineId: 'm1', date: '2026-12-01', mode: 'cal', protocol: 'trs', beams: [{ beamId: 'b6', include: true, summary: { ok: true, DperMU: 1.002, DmaxPerMU: 1.49, at: 'zref', ksRaw: 1.002, kpolRaw: 1 } }] }];
  await seed(page, j0);
  await page.goto(`${server.url}/index.html#tps/curves`);
  await page.waitForSelector('#tps_rt');
  assert.match(await page.locator('#tps-root').innerText(), /Загрузите RT Plan и RT Dose/);
  // только тесты, проверяемые кривыми
  const tests = await page.locator('#tps_test option').evaluateAll((o) => o.map((x) => x.value));
  assert.deepEqual(tests, ['5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '7.1']);
  await page.selectOption('#tps_test', '5.4');
  await page.setInputFiles('#tps_rt', [
    { name: 'QA.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtPlan()) },
    { name: 'QA_Dose.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtDose()) },
  ]);
  await page.waitForSelector('table.tps-plan');
  const planText = await page.locator('table.tps-plan').innerText();
  assert.match(planText, /поле 10×10 см/);
  assert.match(planText, /РИП 90,0 см/);
  assert.match(await page.locator('.tps-mu').innerText(), /1,0000 сГр\/МЕ/);
  // базы у пучка нет — PDD из файла (две колонки), на 2 % выше расчёта: после нормировки на 10 см — в допуске
  await page.setInputFiles('#tps_scan', { name: 'PDD 10x10.txt', mimeType: 'text/plain', buffer: Buffer.from(pddTable(1.02)) });
  await page.waitForSelector('#tps-cchart svg');
  assert.match(await page.locator('.tps-result').innerText(), /в допуске/);
  assert.match(await page.locator('#tps-root').innerText(), /область нарастания/);
  await page.fill('#tps_staff', 'Иванов И. И.');
  await page.click('button[data-tps-act="record-curve"]');
  await page.waitForFunction(() => /по кривой записана/.test(document.getElementById('tps-status').textContent));
  const j = await journalOf(page);
  assert.equal(j.tpsChecks.length, 1);
  assert.equal(j.tpsChecks[0].curve.axis, 'pdd');
  assert.equal(j.tpsChecks[0].summary.status, 'pass');
  assert.ok(j.tpsChecks[0].rows.length < 10, 'кривые в журнал не пишутся');
  // кривые СП — у системы (не базой ускорителя): сохранить, сравнить без DICOM, увидеть в карточке системы
  await page.click('button[data-tps-act="save-tps"]');
  await page.waitForFunction(() => /Кривые СП сохранены у системы/.test(document.getElementById('tps-status').textContent));
  const js = await journalOf(page);
  assert.deepEqual(js.tpsSystems[0].curves.map((c) => c.key), ['pdd@90@10x10', 'x@100@10x10@s90', 'y@100@10x10@s90']);
  assert.equal(js.machines[0].beams[0].scanBase, undefined, 'базы ускорителя не тронуты');
  await page.selectOption('#tps_csrc', 'stored');
  await page.waitForSelector('#tps_ccurve');
  await page.waitForSelector('#tps-cchart svg');
  assert.match(await page.locator('.tps-result').innerText(), /в допуске/);
  await page.selectOption('#tps_csrc', 'rt');
  await page.waitForSelector('.tps-mu');
  // доза на МЕ → тест 5.1, измерение — из калибровки
  await page.click('button[data-tps-act="to51"]');
  await page.waitForSelector('.tps-rows');
  assert.equal(await page.locator('#tps_test').inputValue(), '5.1');
  assert.equal(await page.locator('.tps-rows input[data-row="0"][data-f="calc"]').inputValue(), '1,0000');
  assert.equal(await page.locator('.tps-rows input[data-row="0"][data-f="meas"]').inputValue(), '1,0020');
  // открыть запись по кривой из списка
  await page.click('button[data-tps-open]');
  await page.waitForSelector('.tps-shown');
  assert.match(await page.locator('.tps-shown').innerText(), /Записанная проверка 5\.4/);
  await page.click('#tps-root .kv-pages a[data-goto="tps"]');
  await page.waitForSelector('table.tps-curves');
  assert.equal(await page.locator('table.tps-curves tbody tr').count(), 3);
  assert.deepEqual(errors, []);
});

test('IMRT/VMAT: камера от предписанной дозы, γ из отчёта и своя 3D-γ, запись плана, реестр «1/2»', async () => {
  const { page, errors } = await openPage(browser);
  const j0 = { ...JOURNAL, tpsSystems: [{ id: 't1', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'xvmc', grid: '3' }], beams: ['b6'] }] };
  await seed(page, j0);
  await page.goto(`${server.url}/index.html#tps/plans`);
  await page.waitForSelector('#tps_pname');
  assert.deepEqual(await page.locator('#tps_test option').evaluateAll((o) => o.map((x) => x.value)), ['7.3', '7.4', '7.5']);
  await page.fill('#tps_pname', 'TG-119 голова-шея');
  await page.fill('#tps_rx', '2');
  await page.locator('.tps-rows input[data-row="0"][data-f="calc"]').fill('2,02');
  await page.locator('.tps-rows input[data-row="0"][data-f="meas"]').fill('1,99');
  await page.waitForFunction(() => /\+1,50 %/.test(document.querySelector('.tps-rows [data-out="dev"]')?.textContent ?? ''));
  // строка γ из отчёта: 3 %/2 мм, 94 % — вне допуска
  await page.click('button[data-tps-act="g-add"]');
  await page.fill('.tps-gamma input[data-f="pass"]', '94');
  await page.waitForFunction(() => /вне допуска/.test(document.getElementById('tps-sum').textContent));
  // своя 3D-γ: один и тот же RT Dose как расчёт и как измерение (в системе пациента) — 100 %
  await page.setInputFiles('#tps_gcalc', [{ name: 'QA.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtPlan()) }, { name: 'QA_Dose.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtDose()) }]);
  await page.waitForFunction(() => /QA_Dose\.dcm/.test(document.querySelector('#tps-root').textContent));
  await page.setInputFiles('#tps_gmeas', { name: 'meas.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtDose()) });
  await page.waitForFunction(() => /meas\.dcm/.test(document.querySelector('#tps-root').textContent));
  await page.selectOption('#tps_gframe', 'patient');
  await page.click('button[data-tps-act="g3-run"]');
  await page.waitForFunction(() => /γ посчитана/.test(document.getElementById('tps-status').textContent), null, { timeout: 30000 });
  assert.match(await page.locator('#tps-g3').innerText(), /100,0 %/);
  await page.click('button[data-tps-act="g3-add"]');
  await page.waitForSelector('.tps-gamma tr[data-gi="1"]');
  // запись: одна решающая строка 94 % — план вне допуска
  await page.click('button[data-tps-act="record-plan"]');
  await page.waitForFunction(() => /плана «TG-119 голова-шея» записана/.test(document.getElementById('tps-status').textContent));
  const j = await journalOf(page);
  const rec = j.tpsChecks.find((c) => c.test === '7.3');
  assert.equal(rec.plan.name, 'TG-119 голова-шея');
  assert.equal(rec.norm, 2);
  assert.equal(rec.summary.status, 'out');
  assert.deepEqual(rec.gamma.map((g) => [g.pass, g.source]), [[94, 'report'], [100, 'calc']]);
  await page.click('#tps-root .kv-pages a[data-goto="tps/registry"]');
  await page.waitForSelector('[data-tps-cell="7.3"]');
  assert.match(await page.locator('[data-tps-cell="7.3"]').innerText(), /1\/2/);
  // ячейка открывает запись плана на листе IMRT/VMAT
  await page.click('[data-tps-cell="7.3"]');
  await page.waitForSelector('#tps_pname');
  assert.equal(await page.locator('#tps_pname').inputValue(), 'TG-119 голова-шея');
  assert.deepEqual(errors, []);
});

test('плановый контроль: опорные кривые СП, пересчёт 1 %/1 мм, запись 9.1, срок в «Состоянии пучков»', async () => {
  const { page, errors } = await openPage(browser);
  const j0 = { ...JOURNAL, tpsSystems: [{ id: 't1', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'xvmc', grid: '4' }], beams: ['b6'] }] };
  await seed(page, j0);
  const files = (f) => [
    { name: 'QA.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtPlan()) },
    { name: 'QA_Dose.dcm', mimeType: 'application/dicom', buffer: Buffer.from(rtDose(f)) },
  ];
  // опорных кривых нет — подсказка, где их сохранить
  await page.goto(`${server.url}/index.html#tps/routine`);
  await page.waitForSelector('#tps-root .tps-test');
  assert.match(await page.locator('#tps-root').innerText(), /нет сохранённых кривых СП/);
  // опорный расчёт при вводе в работу — кривые СП у системы
  await page.goto(`${server.url}/index.html#tps/curves`);
  await page.waitForSelector('#tps_rt');
  await page.fill('#tps_date', '2026-01-15');
  await page.setInputFiles('#tps_rt', files(1));
  await page.waitForSelector('table.tps-plan');
  await page.click('button[data-tps-act="save-tps"]');
  await page.waitForFunction(() => /Кривые СП сохранены у системы/.test(document.getElementById('tps-status').textContent));
  // пересчёт на 1,5 % выше — вне 1 %/1 мм
  await page.goto(`${server.url}/index.html#tps/routine`);
  await page.waitForSelector('#tps_rrt');
  assert.match(await page.locator('#tps_rref').innerText(), /версия 6\.1\.4 от 15\.01\.2026 · кривых: 3/);
  await page.setInputFiles('#tps_rrt', files(1.015));
  await page.waitForSelector('table.tps-routine');
  assert.match(await page.locator('#tps-root .tps-result').innerText(), /вне допуска/);
  // тот же расчёт — 100 %, запись 9.1
  await page.setInputFiles('#tps_rrt', files(1));
  await page.waitForFunction(() => /в допуске/.test(document.querySelector('#tps-root .tps-result')?.textContent ?? ''));
  const rows = norm(await page.locator('table.tps-routine tbody tr').allInnerTexts());
  assert.equal(rows.length, 3);
  for (const r of rows) assert.match(r, /100,0 %/);
  await page.fill('#tps_date', '2026-12-01');
  await page.selectOption('#tps_rcs', 'same');
  await page.click('button[data-tps-act="record-routine"]');
  await page.waitForFunction(() => /Плановый контроль записан/.test(document.getElementById('tps-status').textContent));
  const j = await journalOf(page);
  const rec = j.tpsChecks.find((c) => c.test === '9.1');
  assert.equal(rec.summary.status, 'pass');
  assert.equal(rec.routine.checksum, 'same');
  assert.equal(rec.routine.curves.length, 3);
  assert.ok(!rec.routine.curves.some((c) => c.points), 'кривые в журнал не пишутся');
  // «Состояние пучков»: связь «Система планирования» со сроком через год
  await page.goto(`${server.url}/index.html#journal`);
  await page.waitForSelector('.bs-row[data-link="tps"]', { state: 'attached' });
  const tpsLink = norm(await page.locator('.bs-row[data-link="tps"]').allTextContents()).join(' | ');
  assert.match(tpsLink, /совпадает с опорным расчётом/);
  assert.match(tpsLink, /срок 01\.12\.2027/);
  assert.deepEqual(errors, []);
});

test('TECDOC-1583: случай 1 по формуле A.1, свой фантом, МЕ, сводка как A.18, реестр MPPG не меняется', async () => {
  const { page, errors } = await openPage(browser);
  const j0 = { ...JOURNAL, tpsSystems: [{ id: 't1', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'cc', grid: '3' }], beams: ['b6'] }] };
  await seed(page, j0);
  await page.goto(`${server.url}/index.html#tps/tecdoc`);
  await page.waitForSelector('#tps_test');
  assert.equal(await page.locator('#tps_test option').count(), 9);
  await page.selectOption('#tps_test', 'T1');
  await page.waitForSelector('table.tps-tecdoc');
  // точки CIRS 002LFC и критерии табл. A.3
  const pts = await page.locator('table.tps-tecdoc [data-f="pt"]').evaluateAll((i) => i.map((x) => x.value));
  assert.deepEqual(pts, ['1', '3', '5', '9', '10']);
  const tols = await page.locator('table.tps-tecdoc [data-f="tol"]').evaluateAll((i) => i.map((x) => x.value));
  assert.deepEqual(tols, ['2', '2', '2', '4', '3']);
  await page.fill('#tps_tph', 'EasyCube');
  const rows = page.locator('table.tps-tecdoc tbody tr');
  const vals = [['2,05', '2,02'], ['2,00', '2,00'], ['1,52', '1,50'], ['1,10', '1,02'], ['1,30', '1,29']];
  for (let i = 0; i < vals.length; i++) {
    await rows.nth(i).locator('[data-f="calc"]').fill(vals[i][0]);
    await rows.nth(i).locator('[data-f="meas"]').fill(vals[i][1]);
  }
  // точка 9: 0,08 Гр от 2,00 Гр опорной точки 3 — 4 %, в критерии 4 %
  assert.deepEqual(norm(await page.locator('[data-tdev]').allInnerTexts()), ['+1,50 %', '±0,00 %', '+1,00 %', '+4,00 %', '+0,50 %']);
  assert.match(await page.locator('#tps-tsum').innerText(), /в допуске/);
  await page.fill('[data-tm="0"][data-f="tps"]', '245');
  await page.fill('[data-tm="0"][data-f="manual"]', '240');
  await page.fill('#tps_tmutol', '2');
  assert.match(await page.locator('#tps-tsum').innerText(), /вне допуска/);
  await page.click('button[data-tps-act="record-tecdoc"]');
  await page.waitForFunction(() => /записано в журнал/.test(document.getElementById('tps-status').textContent));
  const j = await journalOf(page);
  const rec = j.tpsChecks.find((c) => c.test === 'T1');
  assert.equal(rec.tecdoc.phantom, 'EasyCube');
  assert.equal(rec.summary.status, 'out');
  assert.equal(rec.tecdoc.mu[0].dev, 2.08);
  assert.match(norm(await page.locator('table.tps-a18 tbody tr').allInnerTexts())[1], /EasyCube.*4,00 %.*вне допуска/);
  // реестр MPPG 5.b — без случаев TECDOC
  await page.click('#tps-root .kv-pages a[data-goto="tps/registry"]');
  await page.waitForSelector('.tps-counts');
  assert.ok(!(await page.locator('table.tps-reg').innerText()).includes('TECDOC'));
  assert.deepEqual(errors, []);
});

test('отчёт о вводе в работу: пункты прил. A у системы, реестр по алгоритмам, решение, форма не печатается', async () => {
  const { page, errors } = await openPage(browser);
  const j0 = { ...JOURNAL, institution: 'Отделение лучевой терапии', tpsSystems: [{ id: 't1', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'xvmc', grid: '3' }, { id: 'a2', algo: 'pb', grid: '3' }], beams: ['b6'] }] };
  await seed(page, j0);
  await page.goto(`${server.url}/index.html#tps/report`);
  await page.waitForSelector('.tps-report');
  await page.check('[data-rep-item="3.A"][data-f="done"]');
  await page.waitForFunction(() => /Отчёт обновлён/.test(document.getElementById('tps-status').textContent));
  await page.fill('#tps_rlim', 'Pencil Beam — не в лёгком');
  await page.locator('#tps_rlim').blur();
  await page.selectOption('#tps_rdec', 'limited');
  await page.waitForFunction(() => /с ограничениями/.test(document.querySelector('.tps-report').textContent));
  const text = await page.locator('.tps-report').innerText();
  assert.match(text, /Отделение лучевой терапии/);
  assert.match(text, /Монте-Карло XVMC: фотоны — тесты AAPM MPPG 5\.b/);
  assert.match(text, /Pencil Beam: фотоны — тесты AAPM MPPG 5\.b/);
  assert.match(text, /Пункты подготовки 1–4: выполнено 1 из 8/);
  assert.match(text, /Pencil Beam — не в лёгком/);
  const j = await journalOf(page);
  assert.equal(j.tpsSystems[0].report.items['3.A'].done, true);
  assert.equal(j.tpsSystems[0].report.decision, 'limited');
  // при печати форма скрыта, отчёт виден
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('.tps-report').isVisible(), true);
  assert.equal(await page.locator('#tps_rlim').isVisible(), false);
  await page.emulateMedia({ media: 'screen' });
  assert.deepEqual(errors, []);
});

// 0.98.0: смэтченные ускорители — второй аппарат считается по модели образца, тесты не дублируются
test('система планирования: смэтченные ускорители — пары пучков, общий столбец реестра', async () => {
  const { page, errors } = await openPage(browser);
  const j = {
    ...JOURNAL,
    machines: [
      { id: 'm1', name: 'Elekta Versa HD', serial: '151000', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 MV' }, { id: 'b10', kind: 'photon', name: '10 MV' }] },
      { id: 'm3', name: 'Elekta Versa HD', serial: '151001', kind: 'linac', beams: [{ id: 'd6', kind: 'photon', name: '6 MV' }, { id: 'd10', kind: 'photon', name: '10 MV' }, { id: 'd18', kind: 'photon', name: '18 MV' }] },
    ],
    sessions: [],
    tpsSystems: [{ id: 'tps1', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'alg1', algo: 'xvmc', grid: '3' }], beams: ['b6', 'b10', 'd6'] }],
  };
  await seed(page, j);
  await page.goto(`${server.url}/index.html#tps`);
  await page.waitForSelector('select[data-tps-match="m3"]');
  assert.deepEqual(norm(await page.locator('.tps-mach > b').allInnerTexts()), ['Elekta Versa HD (№ 151000)', 'Elekta Versa HD (№ 151001)']);
  await page.selectOption('select[data-tps-match="m3"]', 'm1');
  await page.waitForSelector('.tps-mach-matched');
  assert.deepEqual(norm(await page.locator('.tps-mach-matched .tps-twin').allInnerTexts()), ['6 MV = 6 MV', '10 MV = 10 MV', '18 MV — нет пары']);
  assert.equal(await page.locator('input[data-tps-beam="d6"]').count(), 0);
  let jj = await journalOf(page);
  assert.deepEqual(jj.tpsSystems[0].matched, { m3: 'm1' });
  assert.deepEqual(jj.tpsSystems[0].beams, ['b6', 'b10']);
  assert.match(await page.locator('.tps-card .sub-hint').first().innerText(), /Смэтченный аппарат считается по модели образца/);
  // реестр: два столбца, под названием — оба аппарата
  await page.click('#tps-root .kv-pages a[data-goto="tps/registry"]');
  await page.waitForSelector('table.tps-reg');
  assert.equal(await page.locator('table.tps-reg thead th.v').count(), 2);
  assert.match(await page.locator('table.tps-reg thead th.v').first().innerText(), /6 MV\s*№ 151000 = № 151001/);
  // снять
  await page.click('#tps-root .kv-pages a[data-goto="tps"]');
  await page.selectOption('select[data-tps-match="m3"]', '');
  await page.waitForSelector('input[data-tps-beam="d6"]');
  jj = await journalOf(page);
  assert.deepEqual(jj.tpsSystems[0].matched, {});
  assert.deepEqual(errors, []);
});

test('система планирования: выведенный пучок, уже отмеченный в системе, виден в карточке с пометкой «выведен» (0.98.1)', async () => {
  const { page, errors } = await openPage(browser);
  const j0 = structuredClone(JOURNAL);
  j0.machines[0].beams.find((b) => b.id === 'b10').active = false;
  j0.tpsSystems = [{ id: 't1', name: '', product: 'monaco', version: '6.1.4', algorithms: [{ id: 'a1', algo: 'xvmc' }], beams: ['b6', 'b10'] }];
  await seed(page, j0);
  await page.goto(`${server.url}/index.html#tps`);
  await page.waitForSelector('[data-tps-card]');
  const retired = page.locator('label.tps-retired');
  assert.equal(await retired.count(), 1);
  assert.match(norm([await retired.innerText()])[0], /10 МВ \(фотоны, выведен\)/);
  assert.equal(await retired.locator('input[data-tps-beam="b10"]').isChecked(), true);
  // снять отметку — пучок уходит из системы и из карточки
  await page.click('input[data-tps-beam="b10"]');
  await page.waitForFunction(() => !document.querySelector('label.tps-retired'));
  assert.deepEqual((await journalOf(page)).tpsSystems[0].beams, ['b6']);
  assert.deepEqual(errors, []);
  await page.close();
});
