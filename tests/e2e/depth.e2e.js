// Лист «PDD и профили» (до 0.86.0 — «Глубинная доза») вкладок «МВ фотоны» и «Электроны» (0.85.0): загрузка файла сканера (синтетический PTW MCC),
// выбор кривой, «Сделать базовой», сравнение и запись измерения, замена базы с причиной, тренд и удаление записи;
// профили (0.86.0): переключатель «PDD | Профили», база на ось, глубину и поле, OAF и допуски, автопереключение по файлу.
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

/** PTW MCC с профилями: [{ axis 'X'|'Y', depth мм, field см, tilt — наклон, доля на мм; date }]. */
function mccProfiles(scans) {
  const lines = ['BEGIN_SCAN_DATA'];
  scans.forEach((s, i) => {
    const hw = s.field * 5;
    const pts = [];
    for (let x = -s.field * 9; x <= s.field * 9; x += 1) pts.push([x, (100 * (1 + 0.000004 * x * x) * (1 + (s.tilt ?? 0) * x)) / ((1 + Math.exp((x - hw) / 2.5)) * (1 + Math.exp((-x - hw) / 2.5)))]);
    lines.push(`BEGIN_SCAN  ${i + 1}`, `MEAS_DATE=${s.date}`, 'MODALITY=X', 'ENERGY=6.00', 'SSD=1000.00', `SCAN_CURVETYPE=${s.axis === 'Y' ? 'INPLANE' : 'CROSSPLANE'}_PROFILE`,
      `SCAN_DEPTH=${s.depth}.00`, `FIELD_INPLANE=${s.field * 10}.00`, `FIELD_CROSSPLANE=${s.field * 10}.00`, 'DETECTOR_NAME=PTW 31021', 'BEGIN_DATA',
      ...pts.map(([x, y]) => `\t${x.toFixed(2)}\t${y.toFixed(4)}`), 'END_DATA', `END_SCAN  ${i + 1}`);
  });
  lines.push('END_SCAN_DATA');
  return { name: 'profiles.mcc', mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) };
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
  assert.deepEqual(norm(await page.locator('#module-depth .beam-sheets a').allInnerTexts()), ['Одна энергия', 'Сеанс: все энергии', 'В пластинах', 'PDD и профили', 'Выходные факторы']);
  assert.equal(await page.locator('#module-depth .beam-sheets a[aria-current]').innerText(), 'PDD и профили');
  assert.match(await page.title(), /МВ фотоны — PDD и профили/);
  const root = page.locator('#depth-root');
  assert.match(await root.innerText(), /Базовых кривых у пучка ещё нет/);

  // файл с двумя кривыми (5×5 и 10×10): база своя у каждого поля; после «Сделать базовой» файл остаётся — следующая без базы
  await page.setInputFiles('#sc_file', mcc([{ b: 0.005, field: 5, ssd: 100, date: '10-Jan-2026 10:00:00' }, { b: 0.005, field: 10, ssd: 100, date: '10-Jan-2026 10:20:00' }]));
  await page.waitForSelector('#sc_curve');
  assert.equal(await page.locator('#sc_curve option').count(), 2);
  assert.match(await page.locator('#sc_curve option').nth(1).innerText(), /РИП 100 см, поле 10×10 см — .* · базы нет/);
  assert.match(await root.innerText(), /Сделать базовыми все кривые файла без базы \(2\)/);
  await page.selectOption('#sc_curve', '1');
  assert.equal(await page.inputValue('#sc_date'), '2026-01-10');
  assert.match(await page.locator('#sc-result').innerText(), /TPR20,10/);
  await page.click('button[data-dd="base"]');
  await page.waitForSelector('.sc-bases');
  assert.match(await page.locator('#depth-status').innerText(), /Кривая «РИП 100 см, поле 10×10 см» 10\.01\.2026 стала базовой\. Следующая кривая файла без базы — «РИП 100 см, поле 5×5 см»/);
  assert.equal(await page.inputValue('#sc_curve'), '0');
  await page.click('button[data-dd="base"]');
  await page.waitForFunction(() => document.querySelectorAll('.sc-bases tbody tr').length === 2);
  const bases = await root.locator('.sc-bases').innerText();
  assert.match(bases, /РИП 100 см, поле 5×5 см[\s\S]*10\.01\.2026 · ввод в работу[\s\S]*РИП 100 см, поле 10×10 см[\s\S]*10\.01\.2026 · ввод в работу/);
  assert.match(await root.innerText(), /кривые 10×10 и 30×30 или РИП 90 и 100 — разные базы/);

  // измерение в допуске (10×10 — с базой 10×10)
  await page.setInputFiles('#sc_file', mcc([{ b: 0.00502, field: 10, ssd: 100, date: '10-Mar-2026' }]));
  await page.waitForSelector('#sc-side-head .plates-dose');
  assert.match(await page.locator('#sc-side-head .plates-dose').innerText(), /Изменение PDD\(10\)[\s\S]*−0,\d\d %[\s\S]*в допуске/);
  await page.click('button[data-dd="record"]');
  assert.match(await page.locator('#depth-status').innerText(), /10\.03\.2026 записано в журнал/);

  // вне допуска
  await page.setInputFiles('#sc_file', mcc([{ b: 0.0053, field: 10, ssd: 100, date: '10-Apr-2026' }]));
  await page.waitForSelector('#sc-side-head .plates-dose');
  assert.match(await page.locator('#sc-side-head .plates-dose').innerText(), /вне допуска · допуск ±1 %/);
  assert.match(await page.locator('#sc-result details.sc-outhelp[open]').innerText(), /Измерение вне допуска: что делать[\s\S]*Проверьте само измерение[\s\S]*Базу не заменяйте/);
  await page.click('button[data-dd="record"]');

  // поле 5×5 — со своей базой, в ряд 10×10 не попадает; поле 20×20 — базы нет
  await page.setInputFiles('#sc_file', mcc([{ b: 0.005, field: 5, ssd: 100, date: '10-May-2026' }]));
  await page.waitForSelector('#sc-side-head .plates-dose');
  assert.match(await page.locator('#sc-side-head').innerText(), /в допуске/);
  await page.click('button[data-dd="record"]');
  assert.equal(await page.inputValue('#sc_key'), 'pdd@100@5x5');
  assert.match(await root.locator('table').last().innerText(), /10\.05\.2026/);
  await page.selectOption('#sc_key', 'pdd@100@10x10');
  const table = await root.locator('table').last().innerText();
  assert.match(table, /10\.04\.2026[\s\S]*10\.03\.2026[\s\S]*как у базы/);
  assert.doesNotMatch(table, /10\.05\.2026/);
  assert.equal(await page.locator('#sc-trend svg').count(), 1);
  assert.equal(await root.locator('details.sc-outhelp[open]').count(), 1, 'последнее 10×10 вне допуска — подсказка раскрыта');
  await page.setInputFiles('#sc_file', mcc([{ b: 0.005, field: 20, ssd: 100, date: '10-May-2026' }]));
  await page.waitForSelector('#sc-result .sc-params');
  assert.match(await page.locator('#sc-result').innerText(), /Для «РИП 100 см, поле 20×20 см» базовой кривой у пучка ещё нет/);
  assert.equal(await page.locator('button[data-dd="record"]').count(), 0);
  await page.click('button[data-dd="clear"]');

  // TG-142 — тот же допуск у фотонов; выбор запоминается
  await page.selectOption('#sc_tol', 'tg142');
  assert.equal(await page.evaluate(() => localStorage.getItem('reference-dosimetry.qualityTol')), 'tg142');

  // замена базы 10×10: без причины — ошибка, с причиной — прежняя база в истории; база 5×5 не задета
  await page.setInputFiles('#sc_file', mcc([{ b: 0.0053, field: 10, ssd: 100, date: '01-Jun-2026' }]));
  await page.waitForSelector('button[data-dd="replace"]');
  await page.click('button[data-dd="replace"]');
  await page.click('button[data-dd="base"]');
  assert.match(await page.locator('#depth-status').innerText(), /Укажите причину замены/);
  await page.selectOption('#sc_reason', 'energy');
  await page.click('button[data-dd="base"]');
  assert.match(await page.locator('#depth-status').innerText(), /Базовая кривая «РИП 100 см, поле 10×10 см» заменена/);
  assert.match(await root.locator('.sc-bases').innerText(), /поле 5×5 см[\s\S]*10\.01\.2026[\s\S]*поле 10×10 см[\s\S]*01\.06\.2026 · перестройка энергии/);
  assert.match(await page.locator('.sc-hist summary').innerText(), /Прежние базовые кривые: 1/);

  // журнал: базы у пучка по ключам, измерения — параметрами без кривых, с ключом
  const j = await page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal);
  const beam = j.machines[0].beams.find((b) => b.id === 'b6');
  assert.deepEqual(Object.keys(beam.scanBase.pdds).sort(), ['pdd@100@10x10', 'pdd@100@5x5']);
  assert.ok(beam.scanBase.pdds['pdd@100@10x10'].curve.length > 100);
  assert.equal(beam.scanBase.pdd, undefined);
  assert.equal(beam.scanBaseHistory.length, 1);
  assert.equal(beam.scanBaseHistory[0].key, 'pdd@100@10x10');
  assert.equal(beam.scanBaseHistory[0].curve, undefined);
  assert.equal(j.scanChecks.length, 3);
  assert.ok(j.scanChecks.every((r) => !r.curve && Number.isFinite(r.params.pdd10) && r.key));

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
  await page.waitForSelector('#sc-side-head .plates-dose');
  assert.match(await page.locator('#sc-side-head .plates-dose').innerText(), /Изменение R50[\s\S]*\+1,5 мм[\s\S]*вне допуска · допуск ±1 мм \(TG-142\)/);
  // подсказка к R50 (0.97.1): WET окна плоскопараллельной камеры, лист кривую не сдвигает
  const r50Pop = await page.locator('#depth-root [data-pop*="Лист берёт глубины из файла как есть"]').first().getAttribute('data-pop');
  assert.match(r50Pop, /PTW 34001 Roos — 132 мг\/см² = 1,32 мм[\s\S]*Как рассчитать WET[\s\S]*табл\. 5 и 18/);
  assert.deepEqual(errors, []);
});

test('профили: переключатель, база на ось, глубину и поле, OAF в допуске MPPG 8.b и вне TG-142, тренд', async () => {
  const { page, errors } = await openPage(browser);
  await page.addInitScript((j) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('reference-dosimetry.journal.v1', JSON.stringify({ journal: j, base: j, fileName: 'журнал.json', dirty: false, savedAt: '', known: 0 }));
      localStorage.setItem('reference-dosimetry.qualityTol', 'mppg8b');
      sessionStorage.setItem('seeded', '1');
    }
  }, JOURNAL);
  await page.goto(`${server.url}/index.html#photons/depth`);
  await page.waitForSelector('#sc_beam');
  const root = page.locator('#depth-root');
  // файл только с профилями в режиме PDD — лист переключается на «Профили»
  await page.setInputFiles('#sc_file', mccProfiles([{ axis: 'X', depth: 100, field: 10, date: '10-Jan-2026' }, { axis: 'Y', depth: 100, field: 10, date: '10-Jan-2026' }, { axis: 'X', depth: 100, field: 20, date: '10-Jan-2026' }]));
  await page.waitForSelector('#sc_curve');
  assert.ok(await page.isChecked('#sc_mode_profile'));
  assert.match(await page.locator('#depth-status').innerText(), /только профили/);
  const opts = await page.locator('#sc_curve option').allInnerTexts();
  assert.equal(opts.length, 3);
  assert.match(opts[0], /поперёк \(X\), глубина 10 см, поле 10×10 см/);
  assert.match(await root.locator('.sc-params').innerText(), /Размер поля[\s\S]*10,0\d см[\s\S]*Симметрия/);
  assert.equal(await root.locator('.sc-oaf tbody tr').count(), 4);
  // справа — новый профиль на графике
  assert.equal(await root.locator('#sc-chart svg').count(), 1);
  assert.match(await root.locator('.sc-batch').innerText(), /Сделать базовыми все профили файла без базы \(3\)/);
  await page.click('button[data-dd="base"]');
  await page.waitForSelector('.sc-bases');
  // файл остаётся: следующий профиль без базы (CR и IN в одном файле)
  assert.equal(await page.locator('#sc_curve').inputValue(), '1');
  assert.match(await page.locator('#depth-status').innerText(), /Следующий профиль файла без базы/);
  // остальные два — одной кнопкой
  await page.click('button[data-dd="base-all"]');
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal.machines[0].beams[0].scanBase.profiles).length === 3);
  assert.equal(await root.locator('.sc-bases tbody tr').count(), 3);
  // удаление базы — вторым нажатием, без записи в историю
  const del = root.locator('button[data-dd-base-del]:not([data-dd-base-del="x@100@10x10@s100"])').first();
  await del.click();
  assert.match(await del.innerText(), /Точно удалить базу\?/);
  await del.click();
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal.machines[0].beams[0].scanBase.profiles).length === 2);
  assert.match(await page.locator('#depth-status').innerText(), /Базовый профиль «.+» удалён/);
  assert.equal(await root.locator('.sc-bases tbody tr').count(), 2);
  assert.equal(await root.locator('.sc-hist').count(), 0);
  // без файла справа — отмеченные базы, каждая своим цветом; галочки в разделе 2
  await page.click('button[data-dd="clear"]', { timeout: 2000 }).catch(() => {});
  const checked = await root.locator('[data-sc-show]:checked').count();
  assert.ok(checked >= 1);
  assert.equal(await root.locator('#sc-chart-legend .item').count(), checked);
  assert.match(await root.locator('.sc-bases thead').innerText(), /Полутень\s*80–20 %/i);
  assert.match(await root.locator('.sc-bases tbody tr').first().innerText(), /\d,\d \/ \d,\d/);
  await root.locator('[data-sc-show]:not(:checked)').first().click().catch(() => {});
  await root.locator('[data-sc-show]:checked').first().click();
  await page.waitForFunction(() => document.querySelectorAll('#sc-chart-legend .item').length === document.querySelectorAll('[data-sc-show]:checked').length);
  // без файла справа — база выбранного в тренде профиля
  assert.equal(await root.locator('#sc-chart svg').count(), 1);

  // измерение с наклоном: OAF ≈ 1,2 % — в допуске MPPG 8.b (2 %), вне TG-142 (1 %)
  await page.setInputFiles('#sc_file', mccProfiles([{ axis: 'X', depth: 100, field: 10, tilt: 0.0003, date: '10-Mar-2026' }]));
  await page.waitForSelector('#sc-side-head .plates-dose');
  assert.match(await root.locator('#sc-side-head .plates-dose').innerText(), /Наибольшее изменение OAF[\s\S]*1,2\d %[\s\S]*в допуске · допуск OAF ±2 % \(MPPG 8\.b\)/);
  await page.click('button[data-dd="record"]');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal.scanChecks.length === 1);
  const j = await page.evaluate(() => JSON.parse(localStorage.getItem('reference-dosimetry.journal.v1')).journal);
  assert.equal(j.scanChecks[0].kind, 'profile');
  assert.equal(j.scanChecks[0].key, 'x@100@10x10@s100');
  assert.equal(j.scanChecks[0].curve, undefined);
  assert.equal(await root.locator('#sc_key').inputValue(), 'x@100@10x10@s100');
  assert.equal(await root.locator('#sc-trend svg').count(), 1);
  assert.equal(await root.locator('tr.st-out').count(), 0);
  assert.equal(await root.locator('details.sc-outhelp[open]').count(), 0, 'последнее измерение в допуске — подсказка свёрнута');
  assert.equal(await root.locator('#sc-diff-wrap').isHidden(), true, 'без файла разности нет');
  await page.selectOption('#sc_tol', 'tg142');
  assert.equal(await root.locator('tr.st-out').count(), 1);
  assert.equal(await root.locator('details.sc-outhelp[open]').count(), 1, 'последнее вне допуска — подсказка раскрыта');
  // режим PDD — своё содержимое, измерение профиля в его тренд не попадает
  await page.check('#sc_mode_pdd');
  assert.match(await root.innerText(), /Базовой кривой у пучка ещё нет/);
  assert.deepEqual(errors, []);
});

test('условия вручную и кривая таблицей (0.88.1): РИП и поле из имени файла, ввод таблицей из СП, профиль таблицей', async () => {
  const { page, errors } = await openPage(browser);
  await page.addInitScript((j) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('reference-dosimetry.journal.v1', JSON.stringify({ journal: j, base: j, fileName: 'журнал.json', dirty: false, savedAt: '', known: 0 }));
      sessionStorage.setItem('seeded', '1');
    }
  }, JOURNAL);
  await page.goto(`${server.url}/index.html#photons/depth`);
  await page.waitForSelector('#sc_beam');
  const root = page.locator('#depth-root');
  const pdd = (b) => Array.from({ length: 151 }, (_, i) => `${(i * 2).toFixed(1)}\t${(100 * (1 - Math.exp(-i)) * Math.exp(-b * i * 2)).toFixed(3)}`).join('\n');

  // два столбца без условий: РИП и поле — из имени файла, их можно поправить
  await page.setInputFiles('#sc_file', { name: 'РИП 90, 2x2.txt', mimeType: 'text/plain', buffer: Buffer.from(pdd(0.005)) });
  await page.waitForSelector('#sc_c_ssd');
  assert.equal(await page.inputValue('#sc_c_ssd'), '90');
  assert.equal(await page.inputValue('#sc_c_fx'), '2');
  assert.equal(await page.inputValue('#sc_c_fy'), '2');
  assert.match(await root.innerText(), /кривых PDD — 1 \(РИП 90 см, поле 2×2 см\)[\s\S]*взяты из его имени «РИП 90, 2x2\.txt» — проверьте/);
  await page.fill('#sc_c_fx', '3');
  await page.fill('#sc_c_fy', '3');
  await page.press('#sc_c_fy', 'Tab');
  await page.waitForFunction(() => /поле 3×3 см/.test(document.querySelector('#depth-root').innerText));
  await page.click('button[data-dd="base"]');
  await page.waitForSelector('.sc-bases');
  assert.match(await page.locator('.sc-bases').innerText(), /РИП 90 см, поле 3×3 см/);

  // файл без условий и без подсказки в имени — предупреждение, ввод вручную
  await page.setInputFiles('#sc_file', { name: 'pdd.txt', mimeType: 'text/plain', buffer: Buffer.from(pdd(0.005)) });
  await page.waitForSelector('#sc_c_ssd');
  assert.equal(await page.inputValue('#sc_c_ssd'), '');
  assert.match(await root.innerText(), /В файле не записаны РИП и размер поля — введите их/);
  await page.click('button[data-dd="clear"]');

  // таблица из СП: «глубина; значение» в см с запятой, условия — вручную
  await page.click('.sc-paste summary');
  const cm = Array.from({ length: 31 }, (_, i) => `${i};${(100 * (1 - Math.exp(-5 * i)) * Math.exp(-0.05 * i)).toFixed(2).replace('.', ',')}`).join('\n');
  await page.fill('#sc_table', cm);
  await page.selectOption('#sc_tunit', 'cm');
  await page.fill('#sc_tsrc', 'Eclipse');
  await page.click('button[data-dd="paste"]');
  await page.waitForSelector('#sc_c_ssd');
  assert.match(await page.locator('#depth-status').innerText(), /Таблица принята: точек — 31/);
  assert.match(await root.innerText(), /Таблица \(Eclipse\): кривых PDD — 1[\s\S]*Укажите РИП и размер поля/);
  await page.fill('#sc_c_ssd', '100');
  await page.fill('#sc_c_fx', '10');
  await page.press('#sc_c_fx', 'Tab');
  await page.waitForFunction(() => /кривых PDD — 1 \(РИП 100 см, поле 10×10 см\)/.test(document.querySelector('#depth-root').innerText));
  assert.match(await page.locator('#sc-result').innerText(), /PDD\(10\)[\s\S]*64,\d\d %/);
  await page.click('button[data-dd="base"]');
  await page.waitForFunction(() => document.querySelectorAll('.sc-bases tbody tr').length === 2);
  assert.match(await page.locator('.sc-bases').innerText(), /РИП 100 см, поле 10×10 см/);
  // 0.91.1: принятая таблица в поле не остаётся — оно пустое для следующей кривой, «Откуда» сохраняется
  if (!(await page.locator('.sc-paste[open]').count())) await page.click('.sc-paste summary');
  assert.equal(await page.inputValue('#sc_table'), '');
  assert.equal(await page.inputValue('#sc_tsrc'), 'Eclipse');

  // профиль таблицей: ось и глубина — в форме, поле — в условиях
  await page.click('input[name="sc_mode"][value="profile"]');
  await page.waitForSelector('#sc_taxis');
  if (!(await page.locator('.sc-paste[open]').count())) await page.click('.sc-paste summary');
  const prof = Array.from({ length: 121 }, (_, i) => { const x = i - 60; return `${x}\t${(100 / ((1 + Math.exp((x - 50) / 2.5)) * (1 + Math.exp((-x - 50) / 2.5)))).toFixed(3)}`; }).join('\n');
  await page.fill('#sc_table', prof);
  await page.selectOption('#sc_tunit', 'mm');
  await page.selectOption('#sc_taxis', 'y');
  await page.fill('#sc_tdepth', '10');
  await page.click('button[data-dd="paste"]');
  await page.waitForSelector('#sc_c_fx');
  await page.fill('#sc_c_fx', '10');
  await page.press('#sc_c_fx', 'Tab');
  await page.waitForFunction(() => /профилей — 1 \(вдоль \(Y\), глубина 10 см, поле 10×10 см\)/.test(document.querySelector('#depth-root').innerText));
  assert.match(await page.locator('#sc-result').innerText(), /Размер поля\s+10,00 см/);
  assert.deepEqual(errors, []);
});
