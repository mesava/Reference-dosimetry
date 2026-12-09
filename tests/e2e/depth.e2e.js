// Лист «Глубинная доза» вкладок «МВ фотоны» и «Электроны» (0.85.0): загрузка файла сканера (синтетический PTW MCC),
// выбор кривой, «Сделать базовой», сравнение и запись измерения, замена базы с причиной, тренд и удаление записи.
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
  machines: [{ id: 'm1', name: 'Линак-1', serial: '1', kind: 'linac', beams: [{ id: 'b6', kind: 'photon', name: '6 МВ' }, { id: 'e9', kind: 'electron', name: '9 МэВ' }] }],
  sessions: [], plateChecks: [], kvRecords: [], brachyRecords: [],
};

/** PTW MCC с кривыми PDD: [{ b — ослабление, 1/мм; field, ssd, date }] (фотоны) или электроны со сдвигом спада. */
function mcc(scans, modality = 'X') {
  const lines = ['BEGIN_SCAN_DATA'];
  scans.forEach((s, i) => {
    const pts = [];
    if (modality === 'X') for (let z = 0; z <= 300; z += 2) pts.push([z, 100 * (1 - Math.exp(-0.5 * z)) * Math.exp(-s.b * z)]);
    else for (let z = 0; z <= 80; z += 0.5) pts.push([z, z < 10 ? 80 + 2 * z : z <= 20 + s.shift ? 100 : z <= 48 + s.shift ? 100 - 3.5 * (z - 20 - s.shift) : 2]);
    lines.push(`BEGIN_SCAN  ${i + 1}`, `MEAS_DATE=${s.date}`, `MODALITY=${modality}`, `ENERGY=${modality === 'X' ? '6.00' : '9.00'}`, `SSD=${s.ssd * 10}.00`, 'SCAN_CURVETYPE=PDD',
      `FIELD_INPLANE=${s.field * 10}.00`, `FIELD_CROSSPLANE=${s.field * 10}.00`, 'CORRECTIONS=IAEA_398', 'DETECTOR_NAME=PTW 31010', 'BEGIN_DATA',
      ...pts.map(([x, y]) => `\t${x.toFixed(2)}\t${y.toFixed(4)}`), 'END_DATA', `END_SCAN  ${i + 1}`);
  });
  lines.push('END_SCAN_DATA');
  return { name: 'scan.mcc', mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) };
}

test('глубинная доза: база, измерение в допуске и вне допуска, другие условия, замена базы', async () => {
  const { page, errors } = await openPage(browser);
  await page.addInitScript((j) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('reference-dosimetry.journal.v1', JSON.stringify({ journal: j, base: j, fileName: 'журнал.json', dirty: false, savedAt: '', known: 0 }));
      sessionStorage.setItem('seeded', '1');
    }
  }, JOURNAL);
  await page.goto(`${server.url}/index.html#photons/depth`);
  await page.waitForSelector('#sc_beam');
  const norm = (xs) => xs.map((t) => t.replace(/\s+/g, ' ').trim());
  assert.deepEqual(norm(await page.locator('#module-depth .beam-sheets a').allInnerTexts()), ['Одна энергия', 'Сеанс: все энергии', 'В пластинах', 'Глубинная доза']);
  assert.equal(await page.locator('#module-depth .beam-sheets a[aria-current]').innerText(), 'Глубинная доза');
  assert.match(await page.title(), /МВ фотоны — глубинная доза/);
  const root = page.locator('#depth-root');
  assert.match(await root.innerText(), /Базовой кривой у пучка ещё нет/);

  // файл с двумя кривыми: по умолчанию первая, дата — из файла
  await page.setInputFiles('#sc_file', mcc([{ b: 0.005, field: 5, ssd: 100, date: '10-Jan-2026 10:00:00' }, { b: 0.005, field: 10, ssd: 100, date: '10-Jan-2026 10:20:00' }]));
  await page.waitForSelector('#sc_curve');
  assert.equal(await page.locator('#sc_curve option').count(), 2);
  await page.selectOption('#sc_curve', '1');
  assert.equal(await page.inputValue('#sc_date'), '2026-01-10');
  assert.match(await page.locator('#sc-result').innerText(), /TPR20,10/);
  await page.click('button[data-dd="base"]');
  await page.waitForSelector('.sc-base-line');
  assert.match(await page.locator('.sc-base-line').innerText(), /10\.01\.2026[\s\S]*ввод в работу[\s\S]*РИП 100,0 см, поле 10,0×10,0 см/);

  // измерение в допуске
  await page.setInputFiles('#sc_file', mcc([{ b: 0.00502, field: 10, ssd: 100, date: '10-Mar-2026' }]));
  await page.waitForSelector('#sc-result .plates-dose');
  assert.match(await page.locator('#sc-result .plates-dose').innerText(), /Изменение PDD\(10\)[\s\S]*−0,\d\d %[\s\S]*в допуске/);
  await page.click('button[data-dd="record"]');
  assert.match(await page.locator('#depth-status').innerText(), /10\.03\.2026 записано в журнал/);

  // вне допуска
  await page.setInputFiles('#sc_file', mcc([{ b: 0.0053, field: 10, ssd: 100, date: '10-Apr-2026' }]));
  await page.waitForSelector('#sc-result .plates-dose');
  assert.match(await page.locator('#sc-result .plates-dose').innerText(), /вне допуска · допуск ±1 %/);
  await page.click('button[data-dd="record"]');

  // другое поле: пометка, в тренд не входит
  await page.setInputFiles('#sc_file', mcc([{ b: 0.005, field: 5, ssd: 100, date: '10-May-2026' }]));
  await page.waitForSelector('#sc-result .plates-dose');
  assert.match(await page.locator('#sc-result').innerText(), /условия не как у базы[\s\S]*в тренд измерение не войдёт/);
  await page.click('button[data-dd="record"]');
  const table = await root.locator('table').last().innerText();
  assert.match(table, /10\.05\.2026[\s\S]*другие — в тренд не входит[\s\S]*10\.04\.2026[\s\S]*10\.03\.2026[\s\S]*как у базы/);
  assert.equal(await page.locator('#sc-trend svg').count(), 1);
  assert.match(await page.locator('#sc-trend-legend').innerText(), /Не входят в тренд: 1/);

  // TG-142 — тот же допуск у фотонов; выбор запоминается
  await page.selectOption('#sc_tol', 'tg142');
  assert.equal(await page.evaluate(() => localStorage.getItem('reference-dosimetry.qualityTol')), 'tg142');

  // замена базы: без причины — ошибка, с причиной — прежняя база в истории
  await page.setInputFiles('#sc_file', mcc([{ b: 0.0053, field: 10, ssd: 100, date: '01-Jun-2026' }]));
  await page.waitForSelector('button[data-dd="replace"]');
  await page.click('button[data-dd="replace"]');
  await page.click('button[data-dd="base"]');
  assert.match(await page.locator('#depth-status').innerText(), /Укажите причину замены/);
  await page.selectOption('#sc_reason', 'energy');
  await page.click('button[data-dd="base"]');
  assert.match(await page.locator('#depth-status').innerText(), /Базовая кривая пучка заменена/);
  assert.match(await page.locator('.sc-base-line').innerText(), /01\.06\.2026[\s\S]*перестройка энергии/);
  assert.match(await page.locator('.sc-hist summary').innerText(), /Прежние базовые кривые: 1/);

  // журнал: база у пучка, измерения — параметрами без кривых
  const j = await page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal);
  const beam = j.machines[0].beams.find((b) => b.id === 'b6');
  assert.ok(beam.scanBase.pdd.curve.length > 100);
  assert.equal(beam.scanBaseHistory.length, 1);
  assert.equal(beam.scanBaseHistory[0].curve, undefined);
  assert.equal(j.scanChecks.length, 3);
  assert.ok(j.scanChecks.every((r) => !r.curve && Number.isFinite(r.params.pdd10)));

  // удаление записи — двумя нажатиями
  const del = root.locator('[data-dd-del]').first();
  await del.click();
  await del.click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal.scanChecks.length === 2);

  // электроны: R50 в мм, лист своей вкладки
  await page.goto(`${server.url}/index.html#electrons/depth`);
  await page.waitForSelector('#sc_beam');
  assert.equal(await page.locator('#module-depth .subtools a[aria-current]').innerText(), 'Электроны');
  await page.setInputFiles('#sc_file', mcc([{ shift: 0, field: 10, ssd: 100, date: '10-Jan-2026' }], 'E'));
  await page.waitForSelector('#sc_quantity');
  await page.click('button[data-dd="base"]');
  await page.setInputFiles('#sc_file', mcc([{ shift: 1.5, field: 10, ssd: 100, date: '10-Feb-2026' }], 'E'));
  await page.waitForSelector('#sc-result .plates-dose');
  assert.match(await page.locator('#sc-result .plates-dose').innerText(), /Изменение R50[\s\S]*\+1,5 мм[\s\S]*вне допуска · допуск ±1 мм \(TG-142\)/);
  assert.deepEqual(errors, []);
});
