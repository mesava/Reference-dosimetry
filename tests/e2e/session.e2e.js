// Лист «Сеанс: все энергии» вкладки «МВ фотоны» (с 0.63.0): энергии аппарата подряд — выбор аппарата, даты и энергий,
// полоса сеанса на рабочем листе, «Записать и далее», итог сеанса по записям журнала; старая ссылка #session.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, openPage, CYR, fillPhotonReadings } from './helpers.js';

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

test('сеанс: два пучка фотонов подряд записываются в одну запись журнала', async () => {
  const { page, errors } = await openPage(browser);
  const pause = (ms = 300) => page.waitForTimeout(ms);
  // «Начало»: «Дозиметрия» — один пучок и сеанс; лишней кнопки «Измерение во вкладке дозиметрии» нет
  await page.goto(`${server.url}/index.html#start`);
  await page.waitForSelector('#start-root .start-card');
  const start = await page.locator('#start-root').innerText();
  assert.doesNotMatch(start, /Измерение во вкладке дозиметрии|Калибровка одного пучка/);
  assert.match(start, /Дозиметрия[\s\S]*МВ фотоны: сеанс[\s\S]*Электроны: сеанс/);
  // старая ссылка #session — лист «Сеанс» вкладки «МВ фотоны»; без журнала сеанс отправляет в «Оборудование»
  await page.goto(`${server.url}/index.html#session`);
  await pause();
  assert.equal(await page.evaluate(() => location.hash), '#photons/session');
  assert.match(await page.locator('#session-root').innerText(), /нужны аппарат и его пучки фотонов в журнале/);
  // подвкладки «Дозиметрии» — без «Сеанса» и «В пластинах»; они — листы вкладки, открыта вкладка «МВ фотоны»
  const norm = (xs) => xs.map((t) => t.replace(/\s+/g, ' ').trim());
  assert.deepEqual(norm(await page.locator('#module-session .subtools a').allInnerTexts()), ['⁶⁰Co', 'МВ фотоны', 'Электроны', 'kV-рентген', 'Брахитерапия']);
  assert.equal(await page.locator('#module-session .subtools a[aria-current]').innerText(), 'МВ фотоны');
  assert.deepEqual(norm(await page.locator('#module-session .beam-sheets a').allInnerTexts()), ['Одна энергия', 'Сеанс: все энергии', 'В пластинах', 'PDD и профили', 'Выходные факторы']);
  assert.equal(await page.locator('#module-session .beam-sheets a[aria-current]').innerText(), 'Сеанс: все энергии');
  assert.match(await page.title(), /МВ фотоны — сеанс/);

  // оборудование: аппарат с двумя пучками, электрометр, камера
  await page.goto(`${server.url}/index.html#equipment`);
  await page.waitForSelector('#eq_department');
  await page.click('#eq-add-machine');
  await pause();
  await page.locator('[data-card^="machine:"] input[data-bind$="|name"]').fill('Versa HD');
  for (const name of ['6 МВ', '10 МВ']) {
    await page.locator('[data-add-beam]').click();
    await pause();
    await page.locator('[data-card^="beam:"] input[data-bind$="|name"]').last().fill(name);
  }
  await page.click('#eq-add-electrometer');
  await pause();
  await page.locator('[data-card^="electrometer:"] select[data-bind$="|maker"]').selectOption('PTW');
  await pause();
  await page.click('#eq-add-chamber');
  await pause();
  const ch = page.locator('[data-card^="chamber:"]');
  await ch.locator('select[data-bind$="|maker"]').selectOption('PTW');
  await pause();
  await ch.locator('select[data-bind$="|form.ch_model"]').selectOption('PTW30013');
  await pause();
  await ch.locator('input[data-bind$="|form.ch_serial"]').fill('47364');
  await ch.locator('input[data-bind$="|form.ch_ndw"]').fill('0,05235');
  await pause();
  // показания и условия во вкладке — из примера
  await page.goto(`${server.url}/index.html#photons`);
  await page.waitForSelector('#messages li');
  await page.click('#btn-sample');
  await pause();
  assert.ok(await page.locator('#ph-sbar').isHidden(), 'без сеанса полосы нет');

  // новый сеанс: ярлык «Сеанс» рабочего листа; аппарат, дата, энергии (отмечены все), порядок — 10 МВ первым
  assert.deepEqual(norm(await page.locator('#module-photons .beam-sheets a').allInnerTexts()), ['Одна энергия', 'Сеанс: все энергии', 'В пластинах', 'PDD и профили', 'Выходные факторы']);
  await page.locator('#module-photons .beam-sheets a', { hasText: 'Сеанс' }).click();
  await pause();
  assert.equal(await page.evaluate(() => location.hash), '#photons/session');
  await page.fill('#ss_date', '2026-10-22');
  await pause();
  const setup = page.locator('#session-root');
  assert.match(await setup.innerText(), /6 МВ · калибровок в журнале нет[\s\S]*10 МВ/);
  await setup.locator('[data-down="0"]').click();
  await pause();
  assert.match(await setup.innerText(), /10 МВ[\s\S]*6 МВ/);
  assert.match(await setup.locator('[data-ss=start]').innerText(), /Начать сеанс: 2 энергии/);
  await setup.locator('[data-ss=start]').click();
  await pause(600);

  // первая энергия открыта на рабочем листе «МВ фотонов» (ярлык «Сеанс») с пучком журнала, датой и полосой сеанса
  assert.equal(await page.evaluate(() => location.hash), '#photons/session');
  assert.ok(await page.locator('#module-photons').isVisible());
  assert.equal(await page.locator('#module-photons .beam-sheets a[aria-current]').innerText(), 'Сеанс: все энергии · 0 из 2');
  assert.equal(await page.inputValue('#meta_beam'), '10 МВ');
  assert.equal(await page.inputValue('#meta_date'), '2026-10-22');
  assert.equal(await page.inputValue('#ch_serial'), '47364');
  const bar = page.locator('#ph-sbar');
  assert.ok(await bar.isVisible());
  assert.match(await bar.innerText(), /Сеанс · Versa HD · 22\.10\.2026 · калибровка в воде · энергия 1 из 2/);
  // показания примера при выборе пучка журнала очищаются — вводятся во вкладке
  assert.equal(await page.locator('#sheet .cells[data-series="rd_M1"] input').first().inputValue(), '');
  const measure = async () => {
    await fillPhotonReadings(page);
    await page.fill('#qtrs_v20', '39,16');
    await page.fill('#qtrs_v10', '67,22');
    await page.fill('#dd_zmax', '1,5');
    await page.fill('#dd_pdd', '67,5');
    await pause(500);
  };
  await measure();
  await bar.locator('[data-ss=record]').click();
  await pause(600);
  // записан, открыт следующий пучок
  assert.equal(await page.inputValue('#meta_beam'), '6 МВ');
  assert.match(await bar.innerText(), /энергия 2 из 2/);
  assert.match(await bar.innerText(), /✓ 10 МВ · [+−±]\d/);
  assert.equal(await page.locator('#module-photons .beam-sheets a[aria-current]').innerText(), 'Сеанс: все энергии · 1 из 2');
  // 0.91.1: показания, условия и качество пучка 10 МВ в ячейках 6 МВ не остаются
  const m1 = page.locator('#sheet .cells[data-series="rd_M1"] input').first();
  assert.equal(await m1.inputValue(), '');
  assert.equal(await page.inputValue('#env_T'), '');
  assert.equal(await page.inputValue('#env_P'), '');
  assert.equal(await page.inputValue('#qtrs_v20'), '');
  // пока есть ошибки расчёта, записать нельзя: кнопка недоступна, причина — в полосе сеанса
  assert.ok(await bar.locator('[data-ss=record]').isDisabled());
  assert.match(await bar.locator('[data-ss-why]').innerText(), /Записать в журнал пока нельзя: [\s\S]*Не заполнено поле[\s\S]*кнопка записи станет доступной/);
  // назад к записанной 10 МВ: во вкладку возвращено записанное измерение, дальше можно без перезаписи
  await bar.locator('button', { hasText: '← 10 МВ' }).click();
  await pause(600);
  assert.equal(await page.inputValue('#meta_beam'), '10 МВ');
  assert.equal(await m1.inputValue(), '12,346');
  assert.equal(await page.inputValue('#env_T'), '21,4');
  assert.equal(await page.inputValue('#qtrs_v20'), '39,16');
  assert.ok(await bar.locator('[data-ss=record]').isEnabled());
  assert.match(await bar.locator('[data-ss=record]').innerText(), /Записать заново и далее: 6 МВ/);
  await bar.locator('button', { hasText: 'Далее без перезаписи: 6 МВ' }).click();
  await pause(600);
  assert.equal(await page.inputValue('#meta_beam'), '6 МВ');
  assert.equal(await m1.inputValue(), '');
  // лист «Одна энергия» — тот же рабочий лист без полосы сеанса; «Сеанс» возвращает к ней
  await page.locator('#module-photons .beam-sheets a', { hasText: 'Одна энергия' }).click();
  await pause();
  assert.ok(await bar.isHidden());
  assert.equal(await page.evaluate(() => location.hash), '#photons');
  // подвкладка «МВ фотоны» возвращает к листу, с которым работали
  await page.locator('#module-photons .beam-sheets a', { hasText: 'Сеанс' }).click();
  await pause();
  assert.ok(await bar.isVisible());
  await page.locator('#module-photons .subtools a', { hasText: 'Электроны' }).click();
  await pause();
  await page.locator('#module-electrons .subtools a', { hasText: 'МВ фотоны' }).click();
  await pause();
  assert.equal(await page.evaluate(() => location.hash), '#photons/session');
  assert.ok(await bar.isVisible());
  assert.equal(await page.inputValue('#meta_beam'), '6 МВ');
  assert.match(await bar.locator('[data-ss=record]').innerText(), /Записать и завершить/);
  await measure();
  await bar.locator('[data-ss=record]').click();
  await pause(600);

  // все энергии записаны: план сеанса с итогом
  assert.equal(await page.evaluate(() => location.hash), '#photons/session/plan');
  const done = await page.locator('#session-root').innerText();
  assert.match(done, /Записано в журнал: 2 из 2/);
  assert.match(done, /Все энергии сеанса записаны в журнал/);
  assert.equal(await page.locator('#module-session .beam-sheets a[aria-current]').innerText(), 'Сеанс: все энергии · 2 из 2');
  // одна запись журнала (аппарат за день) с обоими пучками
  const journal = await page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1') || 'null')?.journal);
  if (journal) {
    const s = journal.sessions.filter((x) => x.date === '2026-10-22');
    assert.equal(s.length, 1);
    assert.equal(s[0].beams.length, 2);
  }
  await page.locator('#session-root [data-ss=end]').click();
  await pause();
  assert.match(await page.locator('#session-root').innerText(), /Новый сеанс/);
  await page.goto(`${server.url}/index.html#photons`);
  await pause();
  assert.ok(await page.locator('#ph-sbar').isHidden(), 'после завершения полосы нет');

  // у «Электронов» — свой план: энергий электронов у аппарата нет
  await page.goto(`${server.url}/index.html#electrons/session`);
  await pause();
  assert.match(await page.locator('#session-root').innerText(), /нужны аппарат и его пучки электронов/);
  assert.equal(await page.locator('#module-session .subtools a[aria-current]').innerText(), 'Электроны');

  // по-английски — без кириллицы на странице сеанса (кроме названий)
  await page.goto(`${server.url}/index.html#photons/session`);
  await page.locator('#lang_en').check();
  await pause(500);
  const lines = (await page.locator('#session-root').innerText()).split('\n').filter((l) => CYR.test(l) && !/Versa HD|МВ/.test(l));
  assert.deepEqual(lines, []);
  assert.deepEqual(errors, []);
});

test('сеанс электронов (0.91.2): другая дата во вкладке, перенос сеанса, введённое возвращается при возврате к энергии', async () => {
  const { page, errors } = await openPage(browser);
  const pause = (ms = 300) => page.waitForTimeout(ms);
  const cells = async (s, vals) => {
    const c = page.locator(`#module-electrons .cells[data-series="${s}"] input`);
    for (let i = 0; i < vals.length; i++) await c.nth(i).fill(vals[i]);
  };
  await page.goto(`${server.url}/index.html#equipment`);
  await page.waitForSelector('#eq_department');
  await page.click('#eq-add-machine');
  await pause();
  await page.locator('[data-card^="machine:"] input[data-bind$="|name"]').fill('Versa HD');
  for (const n of ['6 MeV', '8 MeV', '10 MeV']) {
    await page.locator('[data-add-ebeam]').click();
    await pause();
    await page.locator('[data-card^="beam:"] input[data-bind$="|name"]').last().fill(n);
  }
  await page.click('#eq-add-electrometer');
  await pause();
  await page.locator('[data-card^="electrometer:"] select[data-bind$="|maker"]').selectOption('PTW');
  await pause();
  await page.click('#eq-add-chamber');
  await pause();
  const ch = page.locator('[data-card^="chamber:"]').last();
  await ch.locator('select[data-bind$="|maker"]').selectOption('PTW');
  await pause();
  await ch.locator('select[data-bind$="|form.ch_model"]').selectOption('ROOS');
  await pause();
  await ch.locator('input[data-bind$="|form.ch_serial"]').fill('000222');
  await ch.locator('input[data-bind$="|form.ch_ndw"]').fill('0,08150');
  await pause();
  const measure = async () => {
    await page.fill('#e_env_T', '21,0');
    await page.fill('#e_env_P', '100,2');
    await page.selectOption('#e_r50_method', 'i50');
    await page.fill('#e_i50', '4,80');
    await page.fill('#e_V1', '200');
    await cells('e_M1', ['13,310', '13,312', '13,308']);
    await cells('e_Mopp', ['-13,330', '-13,333', '-13,328']);
    await cells('e_M2', ['13,290', '13,291', '13,288']);
    await page.fill('#e_zmax', '2,7');
    await page.fill('#e_pdd', '99,6');
    await page.fill('#e_nominal', '1,000');
    await pause(600);
  };
  await page.goto(`${server.url}/index.html#electrons/session`);
  await pause(500);
  await page.fill('#ss_date', '2024-06-19');
  await pause();
  await page.locator('#session-root [data-ss=start]').click();
  await pause(800);
  const bar = page.locator('#e-sbar');
  await measure();
  await bar.locator('[data-ss=record]').click();
  await pause(800);
  assert.equal(await page.inputValue('#e_beam'), '8 MeV');
  assert.match(await bar.innerText(), /✓ 6 MeV/);

  // 8 MeV: дату во вкладке сменили — запись ушла бы мимо сеанса: кнопка недоступна, два выхода
  await page.fill('#e_date', '2024-06-24');
  await pause(400);
  await measure();
  assert.ok(await bar.locator('[data-ss=record]').isDisabled());
  assert.match(await bar.locator('[data-ss-why]').innerText(), /Во вкладке 24\.06\.2024, калибровка в воде, а у сеанса — 19\.06\.2024/);
  // вернуть вкладке дату сеанса — показания остаются, запись снова доступна
  await bar.locator('[data-ss=back]').click();
  await pause(500);
  assert.equal(await page.inputValue('#e_date'), '2024-06-19');
  assert.equal(await page.locator('#module-electrons .cells[data-series="e_M1"] input').first().inputValue(), '13,310');
  assert.ok(await bar.locator('[data-ss=record]').isEnabled());
  // снова 24.06 и «Перенести сеанс»: сеанс за 24.06, 6 MeV за эту дату не записан
  await page.fill('#e_date', '2024-06-24');
  await pause(500);
  await bar.locator('[data-ss=move]').click();
  await pause(500);
  assert.match(await bar.innerText(), /Сеанс · Versa HD · 24\.06\.2024[\s\S]*○ 6 MeV[\s\S]*● 8 MeV/);
  assert.ok(await bar.locator('[data-ss=record]').isEnabled());
  // уход к 10 MeV без записи и возврат: введённое у 8 MeV возвращается, дата — сеанса
  await bar.locator('[data-open="2"]').first().click();
  await pause(600);
  assert.equal(await page.inputValue('#e_beam'), '10 MeV');
  assert.equal(await page.locator('#module-electrons .cells[data-series="e_M1"] input').first().inputValue(), '');
  await bar.locator('button', { hasText: '← 8 MeV' }).click();
  await pause(600);
  assert.equal(await page.inputValue('#e_beam'), '8 MeV');
  assert.equal(await page.inputValue('#e_date'), '2024-06-24');
  assert.equal(await page.locator('#module-electrons .cells[data-series="e_M1"] input').first().inputValue(), '13,310');
  assert.equal(await page.inputValue('#e_i50'), '4,80');
  await bar.locator('[data-ss=record]').click();
  await pause(800);
  assert.equal(await page.inputValue('#e_beam'), '10 MeV');
  assert.match(await bar.innerText(), /✓ 8 MeV/);
  assert.deepEqual(errors, []);
});
