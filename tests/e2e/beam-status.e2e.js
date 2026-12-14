// «Журнал и тренды», раздел 2 «Состояние пучков» (0.90.0): звенья пути пучков, отметка «нужна внеплановая калибровка» с
// причиной, запись о ремонте (MPPG 8.b, разд. 8.8), методика отделения в журнале, строка на «Начале», английский.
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

const iso = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
const sum = (deviation, extra = {}) => ({ ok: true, hasValue: true, deviation, tol: 2, status: Math.abs(deviation) > 2 ? 'out' : 'ok', value: 1, quality: NaN, source: 'main', preDeviation: NaN, ksRaw: 1, kpolRaw: 1, ...extra });
const bm = (beamId, deviation, extra = {}) => ({ beamId, chamberId: 'c1', electrometerId: 'el1', form: {}, summary: sum(deviation, extra) });
export const JOURNAL = {
  app: 'reference-dosimetry', module: 'journal', version: 5, institution: '', department: '', staff: [],
  chambers: [{ id: 'c1', kind: 'photon', form: { ch_model: 'PTW30013', ch_serial: '4711' }, calDate: iso(400), dueDate: iso(-330) }],
  electrometers: [{ id: 'el1', form: { el_model: 'PTW UNIDOS webline', el_serial: '1', el_kelec: '1' } }],
  machines: [{ id: 'm1', name: 'Линак-1', serial: '1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'b10', kind: 'photon', name: '10 МВ' }, { id: 'e9', kind: 'electron', name: '9 МэВ' }] }],
  sessions: [
    { id: 's1', machineId: 'm1', date: iso(120), mode: 'cal', protocol: 'trs', staff: [''], env: {}, beams: [bm('b6', 0.3, { quality: 0.67 }), bm('b10', 0.2, { quality: 0.735 }), bm('e9', 0.4, { quality: 3.5 })] },
    { id: 's2', machineId: 'm1', date: iso(10), mode: 'check', protocol: 'trs', staff: [''], env: {}, beams: [bm('b6', 2.6), bm('b10', 0.5), bm('e9', 0.1)] },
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
const card = (page, name) => page.locator('#hs-st-table .bs-card', { has: page.locator(`.bs-name:text-is("${name}")`) });
const rowText = (page, name) => card(page, name).innerText();

test('состояние пучков: карточки, причина, ремонт, методика, «Начало»', async () => {
  const { page, errors } = await openPage(browser);
  await seed(page);
  await page.goto(`${server.url}/index.html#history`);
  await page.waitForSelector('#hs-st-table .bs-card');
  // раздел 2 — сразу после аппарата
  assert.deepEqual((await page.locator('#hs-sheet > section.hs-beam:not([hidden]) .step-no').allInnerTexts()).slice(0, 3), ['2', '3', '4']);
  assert.equal(await page.locator('#hs-st-h').innerText(), 'Состояние пучков');
  assert.deepEqual(await card(page, '6 МВ').locator('.bs-lab').allInnerTexts(), ['Дозиметр', 'Качество пучка', 'Калибровка', 'Проверка выхода', 'PDD и профили', 'Выходные факторы']);
  // 6 МВ: проверка выхода +2,6 % > 2 % — нужна внеплановая калибровка
  assert.match(await rowText(page, '6 МВ'), /нужна внеплановая калибровка/);
  assert.match(await rowText(page, '10 МВ'), /в порядке/);
  assert.match(await card(page, '6 МВ').locator('.bs-reasons').innerText(), /выход: калибровка проверка выхода .*\+2,60 % — больше порога отделения 2 %/);
  assert.match(await page.locator('#hs-messages').innerText(), /Нужна внеплановая калибровка/i);
  // подсказка звена — с источником
  assert.match(await card(page, '6 МВ').locator('.bs-row[data-link="check"] .bs-pop').getAttribute('data-pop'), /MPPG 8\.b/);

  // методика: порог 3 % — причины нет; сохраняется в журнале
  await page.locator('#hs-pol summary').click();
  await page.fill('#hs_pol_checkLimit', '3');
  await page.locator('#hs_pol_checkLimit').dispatchEvent('change');
  assert.match(await rowText(page, '6 МВ'), /в порядке/);
  const pol = await page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal.policy);
  assert.equal(pol.checkLimit, '3');

  // ремонт: замена мониторной камеры, только 10 МВ — после него нужна калибровка
  await page.locator('#hs-sv summary').click();
  await page.selectOption('#hs_sv_kind', 'monitor');
  assert.equal(await page.locator('#hs_sv_needs').inputValue(), 'cal');
  await page.locator('#hs-sv-beams input[value="b6"]').uncheck();
  await page.locator('#hs-sv-beams input[value="e9"]').uncheck();
  await page.fill('#hs_sv_what', 'замена мониторной камеры');
  await page.click('#hs-sv-save');
  assert.match(await rowText(page, '10 МВ'), /нужна внеплановая калибровка/);
  assert.match(await rowText(page, '6 МВ'), /в порядке/);
  assert.match(await page.locator('#hs-sv-list').innerText(), /замена или ремонт мониторной камеры: замена мониторной камеры\s+10 МВ\s+калибровка пучков/);
  assert.match(await card(page, '10 МВ').locator('.bs-reasons').innerText(), /ремонт: калибровка/);

  // «Начало»
  await page.goto(`${server.url}/index.html#start`);
  await page.waitForSelector('.start-beams');
  assert.match(await page.locator('.start-beams').innerText(), /Нужна внеплановая калибровка: 10 МВ \(Линак-1\)/);
  assert.deepEqual(errors, []);
});

test('состояние пучков по виду пучков: переключатель «Пучки» раздела 1, другие пучки строкой (0.91.3)', async () => {
  const { page, errors } = await openPage(browser);
  await seed(page);
  await page.goto(`${server.url}/index.html#history`);
  await page.waitForSelector('#hs-st-table .bs-card');
  // фотоны: карточки только фотонов, у электронов отметок нет
  assert.deepEqual(await page.locator('#hs-st-table .bs-name').allInnerTexts(), ['6 МВ', '10 МВ']);
  assert.match(await page.locator('#hs-st-table .bs-other').innerText(), /Показаны пучки вида «Фотоны».*У пучков других видов отметок нет/);
  assert.match(await page.locator('#hs-messages').innerText(), /6 МВ: проверка выхода/);
  // электроны: карточка 9 МэВ; 6 МВ — в строке о других пучках и одной строкой в «Замечаниях»
  await page.locator('label:has(#hs_kind_electron)').click();
  await page.waitForFunction(() => document.querySelectorAll('#hs-st-table .bs-card').length === 1);
  assert.deepEqual(await page.locator('#hs-st-table .bs-name').allInnerTexts(), ['9 МэВ']);
  assert.match(await page.locator('#hs-st-table .bs-other-list').innerText(), /Фотоны: нужна внеплановая калибровка — 6 МВ/);
  const msgs = await page.locator('#hs-messages').innerText();
  assert.doesNotMatch(msgs, /6 МВ: проверка выхода/);
  assert.match(msgs, /Другие пучки аппарата\s+Фотоны: нужна внеплановая калибровка — 6 МВ\. Переключатель «Пучки» — в разделе 1\./i);
  assert.deepEqual(errors, []);
});

test('состояние пучков по-английски', async () => {
  const { page, errors } = await openPage(browser, { locale: 'en-US' });
  await seed(page);
  await page.goto(`${server.url}/index.html#history`);
  await page.waitForSelector('#hs-st-table .bs-card');
  if ((await page.locator('html').getAttribute('lang')) !== 'en') {
    await page.locator('[data-lang="en"], #lang-en, button:has-text("EN")').first().click();
  }
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  assert.equal(await page.locator('#hs-st-h').innerText(), 'Beam status');
  assert.match(await rowText(page, '6 МВ'), /unscheduled calibration needed/);
  assert.match(await card(page, '6 МВ').locator('.bs-reasons').innerText(), /exceeds the department threshold of 2%/);
  assert.match(await page.locator('#hs-sv summary').innerText(), /Machine service and repairs/);
  assert.deepEqual(errors, []);
});

test('годовой отчёт по аппарату: период, сводка, калибровки, заключение, подписи (0.91.0)', async () => {
  const { page, errors } = await openPage(browser);
  await seed(page);
  await page.goto(`${server.url}/index.html#history`);
  await page.waitForSelector('#hs-st-table .bs-card');
  await page.locator('#hs-ar summary').click();
  // по умолчанию — текущий год; свой период — поля «с» и «по»
  assert.equal(await page.locator('#hs_ar_period').inputValue(), iso(0).slice(0, 4));
  assert.equal(await page.locator('#hs-ar-from-f').isHidden(), true);
  await page.selectOption('#hs_ar_period', 'custom');
  await page.fill('#hs_ar_from', iso(0));
  await page.fill('#hs_ar_to', iso(30));
  await page.click('#hs-ar-make');
  assert.match(await page.locator('#hs-ar-err').innerText(), /конец периода раньше начала/);
  await page.fill('#hs_ar_from', iso(365));
  await page.fill('#hs_ar_to', iso(0));
  await page.click('#hs-ar-make');
  await page.waitForSelector('#hs-report .ar-prot');
  assert.match(await page.locator('#hs-report h2').innerText(), /Линак-1/);
  const rep = page.locator('#hs-report .ar-prot');
  // сводка: три пучка, у 6 МВ одно измерение за порогом и отметка на конец периода
  const row6 = rep.locator('table').nth(1).locator('tbody tr', { hasText: '6 МВ' });
  assert.match(await row6.innerText(), /нужна калибровка/);
  assert.equal(await rep.locator('table').nth(1).locator('tbody tr').count(), 3);
  assert.match(await rep.innerText(), /Калибровок пучков в воде за период: 3, из них внеплановых: 0\. Измерений выхода: 6, за порогом методики: 1\./);
  assert.match(await rep.innerText(), /На конец периода нужна внеплановая калибровка: 6 МВ\./);
  assert.match(await rep.innerText(), /Отчёт составил/);
  assert.equal(await page.locator('#hs-report [data-rep="pdf"]').count(), 1);
  await page.click('#hs-report [data-rep="close"]');
  assert.equal(await page.locator('#hs-report').isHidden(), true);
  assert.deepEqual(errors, []);
});
