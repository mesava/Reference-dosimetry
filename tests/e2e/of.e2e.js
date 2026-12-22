// Лист «Выходные факторы» вкладок «⁶⁰Co», «МВ фотоны» и «Электроны» (0.88.0): базовая таблица из системы планирования
// (матрица X × Y), показания по полям → Ω, сравнение с базой и допуск TG-142, запись в журнал, тренд, вне допуска;
// электроны — поправка s_w,air для ионизационной камеры; ⁶⁰Co — лист есть у вкладки.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, openPage } from './helpers.js';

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
  app: 'reference-dosimetry', module: 'journal', version: 5, institution: '', department: '', staff: [], chambers: [], electrometers: [],
  machines: [
    { id: 'm1', name: 'Линак-1', serial: '1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'e9', kind: 'electron', name: '9 МэВ' }] },
    { id: 'm2', name: 'Терагам', serial: '2', kind: 'cobalt', beams: [{ id: 'c1', kind: 'cobalt', name: '⁶⁰Co' }] },
  ],
  sessions: [], plateChecks: [], kvRecords: [], brachyRecords: [],
};

const seed = async (page) => {
  await page.addInitScript((j) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('reference-dosimetry.journal.v1', JSON.stringify({ journal: j, base: j, fileName: 'журнал.json', dirty: false, savedAt: '', known: 0 }));
      sessionStorage.setItem('seeded', '1');
    }
  }, JOURNAL);
};
const norm = (xs) => xs.map((t) => t.replace(/\s+/g, ' ').trim());
const fillRow = async (page, i, f, v) => {
  const el = page.locator(`.of-rows input[data-row="${i}"][data-f="${f}"]`);
  await el.fill(v);
};
const cell = (page, i, k) => page.locator(`.of-rows tr[data-i="${i}"] [data-out="${k}"]`).innerText();

test('выходные факторы фотонов: база из СП матрицей, измерение в допуске и вне допуска, тренд', async () => {
  const { page, errors } = await openPage(browser);
  await seed(page);
  await page.goto(`${server.url}/index.html#photons/of`);
  await page.waitForSelector('#of_beam');
  assert.deepEqual(norm(await page.locator('#module-of .beam-sheets a').allInnerTexts()), ['Одна энергия', 'Сеанс: все энергии', 'В пластинах', 'PDD и профили', 'Выходные факторы']);
  assert.equal(await page.locator('#module-of .beam-sheets a[aria-current]').innerText(), 'Выходные факторы');
  assert.match(await page.title(), /МВ фотоны — выходные факторы/);
  const root = page.locator('#of-root');
  assert.match(await root.innerText(), /Базовых таблиц у пучка ещё нет/);
  assert.match(await root.innerText(), /Таблица для условий: РИО 100 см, глубина 10 см/);

  // таблица из системы планирования — матрица: первая строка X, первый столбец Y
  await page.fill('#of_table', 'Y\\X\t5\t10\t20\n5\t0,930\t0,955\t0,972\n10\t0,948\t1,000\t1,030\n20\t0,962\t1,021\t1,060');
  await page.locator('#of_table').dispatchEvent('change');
  await page.waitForSelector('text=Прочитано полей: 9 (матрица)');
  await page.fill('#of_tps', 'Eclipse 16');
  await page.click('button[data-of="base-tps"]');
  assert.match(await page.locator('#of-status').innerText(), /Базовая таблица «РИО 100 см, глубина 10 см» поставлена: полей 9/);
  assert.match(await root.locator('.sc-bases').innerText(), /система планирования \(Eclipse 16\)/);

  // показания: 10×10 (опорное), 5×5, 20×20 — Ω в допуске
  await page.fill('#of_date', '2026-03-10');
  await fillRow(page, 0, 'm', '20,00 20,02');
  await fillRow(page, 1, 'm', '18,61');
  await fillRow(page, 2, 'm', '21,24');
  assert.equal(await cell(page, 1, 'of'), '0,930');
  assert.equal(await cell(page, 1, 'base'), '0,930');
  assert.match(await cell(page, 1, 'dev'), /^[+−±]0,\d\d % \(±1\)$/);
  assert.match(await page.locator('#of-msgs').innerText(), /В допуске все поля \(2\)/);
  await page.click('button[data-of="record"]');
  assert.match(await page.locator('#of-status').innerText(), /10\.03\.2026 записано в журнал: полей 2, вне допуска 0/);

  // второе измерение: 5×5 ниже на ~2 % — вне допуска 1 %; поле 3×10 добавлено (нет в базе)
  await page.fill('#of_date', '2026-06-10');
  await fillRow(page, 1, 'm', '18,20');
  await page.click('button[data-of="add-row"]');
  await fillRow(page, 3, 'x', '3');
  await fillRow(page, 3, 'y', '10');
  await fillRow(page, 3, 'm', '17,5');
  assert.equal(await cell(page, 3, 'eq'), '4,6');
  assert.match(await cell(page, 1, 'dev'), /^−2,\d\d % \(±1\)$/);
  assert.match(await page.locator('#of-msgs').innerText(), /Вне допуска: 1 из 2 полей/);
  assert.match(await page.locator('#of-msgs').innerText(), /Полей без значения в базе: 1/);
  assert.match(await page.locator('#of-msgs').innerText(), /Поля меньше примерно 5×5 см/);
  assert.equal(await page.locator('#of-msgs .sc-outhelp').count(), 1);
  await page.click('button[data-of="record"]');
  assert.match(await page.locator('#of-status').innerText(), /10\.06\.2026 записано в журнал: полей 2, вне допуска 1/);
  await page.waitForSelector('#of-trend svg');
  assert.match(await page.locator('#of-trend-legend').innerText(), /5×5 см[\s\S]*20×20 см/);
  const recs = await root.locator('section').nth(3).locator('table').innerText();
  assert.match(recs, /10\.06\.2026[\s\S]*−2,\d\d %[\s\S]*5×5 см/);

  // замена базы измерением — нужна причина
  await page.click('button[data-of="base-meas"]');
  await page.click('button[data-of="base-meas-do"]');
  assert.match(await page.locator('#of-status').innerText(), /Укажите причину замены/);
  await page.selectOption('#of_reason2', 'service');
  await page.click('button[data-of="base-meas-do"]');
  assert.match(await page.locator('#of-status').innerText(), /заменена \(10\.06\.2026, полей 4\)/);
  assert.match(await root.innerText(), /Прежние базовые таблицы: 1/);

  // журнал хранит измерения и базу у пучка
  const j = await page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal);
  assert.equal(j.ofChecks.length, 2);
  assert.equal(j.ofChecks[1].summary.nOut, 1);
  assert.equal(j.machines[0].beams[0].ofBase['of@sad100@d10'].source, 'meas');
  assert.equal(j.machines[0].beams[0].ofBaseHistory[0].source, 'tps');

  // 0.98.1: пучок и аппарат с измерениями выходных факторов не удаляются (раньше записи оставались без пучка)
  await page.goto(`${server.url}/index.html#equipment`);
  const delBeam = page.locator('button[data-del="beam:m1:b6"]');
  await delBeam.waitFor();
  assert.equal(await delBeam.isDisabled(), true);
  assert.match(await delBeam.getAttribute('title'), /выходные факторы/);
  assert.equal(await page.locator('button[data-del="beam:m1:e9"]').isDisabled(), false);
  const delMachine = page.locator('button[data-del="machine:m1"]');
  assert.equal(await delMachine.isDisabled(), true);
  assert.match(await delMachine.getAttribute('title'), /У аппарата есть записи в журнале: выходные факторы/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('выходные факторы электронов: камера — поправка s_w,air по R50; ⁶⁰Co — лист у вкладки', async () => {
  const { page, errors } = await openPage(browser);
  await seed(page);
  await page.goto(`${server.url}/index.html#electrons/of`);
  await page.waitForSelector('#of_r50');
  assert.match(await page.title(), /Электроны — выходные факторы/);
  await page.fill('#of_table', '10×10;1,000\n6×6;0,965\n15×15;1,010');
  await page.locator('#of_table').dispatchEvent('change');
  await page.click('button[data-of="base-tps"]');
  assert.match(await page.locator('#of-status').innerText(), /Базовая таблица «РИП 100 см, на z_max» поставлена: полей 3/);
  // без R50 — ошибка для камеры
  await fillRow(page, 0, 'z', '2,0');
  await fillRow(page, 0, 'm', '10,00');
  await fillRow(page, 1, 'z', '1,8');
  await fillRow(page, 1, 'm', '9,70');
  assert.match(await page.locator('#of-msgs').innerText(), /нужен R50 пучка/);
  await page.fill('#of_r50', '3,5');
  await page.locator('#of_r50').dispatchEvent('input');
  // s_w,air(3,5; 1,8)/s_w,air(3,5; 2,0) = 0,9949 (табл. 22, выражение Burns et al.)
  assert.equal(await cell(page, 1, 'corr'), '0,9949');
  assert.equal(await cell(page, 1, 'of'), '0,965');
  assert.match(await cell(page, 1, 'dev'), /\(±2\)$/);
  // диод — без поправки
  await page.selectOption('#of_detector', 'diode');
  await page.waitForFunction(() => document.querySelector('.of-rows tr[data-i="1"] [data-out="of"]')?.textContent === '0,970');
  assert.match(await page.locator('#of-msgs').innerText(), /Диод или алмаз/);

  await page.goto(`${server.url}/index.html#co60/of`);
  await page.waitForSelector('#of_beam');
  assert.deepEqual(norm(await page.locator('#module-of .beam-sheets a').allInnerTexts()), ['В воде', 'В пластинах', 'Выходные факторы']);
  assert.match(await page.locator('#of-root').innerText(), /Таблица для условий: РИП 80 см, глубина 5 см/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('выходные факторы: английская версия без русских строк', async () => {
  const { page, errors } = await openPage(browser, { locale: 'en-US' });
  await seed(page);
  await page.addInitScript(() => localStorage.setItem('reference-dosimetry.lang', 'en'));
  await page.goto(`${server.url}/index.html#photons/of`);
  await page.waitForSelector('#of_beam');
  await page.fill('#of_table', '10x10;1\n5x5;0,93');
  await page.locator('#of_table').dispatchEvent('change');
  await page.click('button[data-of="base-tps"]');
  const t = await page.locator('#of-root').innerText();
  const cyr = t.split('\n').filter((l) => /[А-Яа-яЁё]/.test(l) && !/Линак|МВ|МэВ|Терагам/.test(l));
  assert.deepEqual(cyr, []);
  assert.deepEqual(errors, []);
  await page.close();
});

test('малые поля фотонов по TRS-483 (0.89.0): детектор табл. 26, FWHM → S_clin и k, промежуточное поле, камера из «Оборудования», 15 МВ без таблицы', async () => {
  const { page, errors } = await openPage(browser);
  const j = JSON.parse(JSON.stringify(JOURNAL));
  j.chambers = [{ id: 'k1', form: { ch_model: 'PTW31010', ch_serial: '5521' } }];
  j.machines[0].beams.push({ id: 'b15', kind: 'photon', name: '15 МВ' });
  await page.addInitScript((jj) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('reference-dosimetry.journal.v1', JSON.stringify({ journal: jj, base: jj, fileName: 'журнал.json', dirty: false, savedAt: '', known: 0 }));
      sessionStorage.setItem('seeded', '1');
    }
  }, j);
  await page.goto(`${server.url}/index.html#photons/of`);
  await page.waitForSelector('#of_small');
  assert.equal(await page.locator('#of_small').inputValue(), '');
  // камера из «Оборудования», которая есть в табл. 26, — её поправки подставляются
  await page.selectOption('#of_detector', 'ch:k1');
  assert.equal(await page.locator('#of_small').inputValue(), 'PTW31010');
  await page.selectOption('#of_small', 'PTW60019');
  assert.match(await page.locator('.of-small-note').innerText(), /табл\. 26 \(6 МВ\).*неэкранированные диоды и микроалмаз/);
  assert.match(await page.locator('.of-rows thead').innerText(), /FWHM X[\s\S]*FWHM Y[\s\S]*Sclin, СМ\tk\tM/);

  await fillRow(page, 0, 'm', '100');
  await fillRow(page, 1, 'x', '1');
  await fillRow(page, 1, 'y', '1');
  await fillRow(page, 1, 'fa', '1,1');
  await fillRow(page, 1, 'fb', '1,05');
  await fillRow(page, 1, 'm', '60');
  await fillRow(page, 2, 'x', '0,5');
  await fillRow(page, 2, 'y', '0,5');
  await fillRow(page, 2, 'm', '30');
  assert.equal(await cell(page, 1, 's'), '1,07');
  assert.equal(await cell(page, 1, 'k'), '0,986');
  assert.equal(await cell(page, 1, 'of'), '0,592');
  assert.equal(await cell(page, 2, 's'), '0,50*');
  assert.equal(await cell(page, 2, 'k'), '0,962');
  assert.equal(await cell(page, 2, 'of'), '0,289');
  const msgs = await page.locator('#of-msgs').innerText();
  assert.match(msgs, /Малые поля по TRS-483: PTW 60019/);
  assert.match(msgs, /Полей меньше 3 см без FWHM: 1/);

  // метод промежуточного поля: опорное — 3×3, Ω камеры 0,85
  await page.click('button[data-of="add-row"]');
  await fillRow(page, 3, 'x', '3');
  await fillRow(page, 3, 'y', '3');
  await fillRow(page, 3, 'm', '90');
  await page.check('.of-rows tr[data-i="3"] input[name="of_ref"]');
  assert.match(await page.locator('#of-msgs').innerText(), /метод промежуточного поля/);
  await page.fill('#of_intof', '0,85');
  assert.equal(await cell(page, 3, 'of'), '0,850');
  // 1×1: 60/90 · 0,986/1,000 · 0,85 (у PTW 60019 k(3 см) = 1,000)
  assert.equal(await cell(page, 1, 'of'), (((60 / 90) * 0.98587 * 0.85).toFixed(3)).replace('.', ','));

  // 15 МВ — таблицы TRS-483 нет
  await page.selectOption('#of_beam', 'b15');
  assert.match(await page.locator('.of-small-note').innerText(), /15 МВ в TRS-483 таблицы нет/);
  assert.deepEqual(errors, []);
  await page.close();
});
