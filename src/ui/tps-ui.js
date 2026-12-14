// Раздел «Система планирования» (пункт главного меню, с 0.92.0): листы «Системы» (#tps — карточка системы планирования:
// продукт, версия, алгоритмы, пучки), «Реестр тестов» (#tps/registry — тесты AAPM MPPG 5.b по алгоритму и пучку) и
// «Сравнение в точках» (#tps/points — расчёт СП против измерения, δ и Δ по IAEA TRS-430). Расчёт — core/tps.js;
// системы и проверки — в журнале (j.tpsSystems, j.tpsChecks), черновик листа — в этом браузере.
import { L } from '../core/i18n.js';
import {
  PRODUCTS, productText, ALGORITHMS, algoText, REGIONS, testOf, testsFor, compareTps, checkStatus, calibrationDose,
  addTps, updateTps, removeTps, addAlgorithm, updateAlgorithm, removeAlgorithm, setTpsBeam, tpsCandidateBeams, tpsBeams, tpsOf, algOf, tpsText,
  registry, cellKey, setNotApplicable, recordTpsCheck, removeTpsCheck, MPPG,
} from '../core/tps.js';
import { isRetired } from '../core/journal.js';
import { parseNumber } from '../core/units.js';
import { $, esc, fmt, fmtSigned, today, armButton } from './common.js';
import { makeCombo } from './widgets.js';
import { getJournal, updateJournal, onJournal } from './journal-store.js';
import { fmtDate } from './journal-common.js';
import { tpsTip } from './tps-tips.js';

const KEY = 'reference-dosimetry.tps';
const SHEETS = ['systems', 'registry', 'points'];
const emptyRow = () => ({ label: '', region: '', calc: '', meas: '' });
const DRAFT = { tpsId: '', algId: '', beamId: '', test: '5.1', date: '', staff: '', notes: '', conditions: '', norm: '', tol: {}, rows: [emptyRow(), emptyRow(), emptyRow()], verdict: '', naReason: '', stash: {} };
let draft = structuredClone(DRAFT);
let sheet = 'systems';
let statusEl = null;

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!v || typeof v !== 'object') return;
    draft = { ...structuredClone(DRAFT), ...v, tol: { ...(v.tol || {}) } };
    draft.rows = Array.isArray(v.rows) && v.rows.length ? v.rows.map((r) => ({ ...emptyRow(), ...r })) : [emptyRow()];
  } catch {
    /* хранилище недоступно */
  }
}
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    /* хранилище недоступно */
  }
}
const status = (t) => {
  if (statusEl) statusEl.textContent = t;
};
const saved = () => L(' Сохраните журнал в файл, если автосохранение не включено.', ' Save the journal to the file if autosave is off.');

const opt = (v, t, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`;
const kindText = (k) => (k === 'electron' ? L('электроны', 'electrons') : L('фотоны', 'photons'));
const beamText = (x) => `${x.beam.name || L('пучок без названия', 'unnamed beam')} · ${x.machine.name || L('аппарат', 'machine')}`;
const fin = Number.isFinite;
const unitOf = (region) => (REGIONS[region]?.unit === 'mm' ? L('мм', 'mm') : REGIONS[region]?.unit === '%' ? '%' : '');
/** Число допуска без лишних нулей: 0,5; 2; 0,02. */
const tolNum = (v) => fmt(v, Math.abs(v - Math.round(v)) < 1e-9 ? 0 : Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 ? 1 : 2);
const tolText = (v, region) => (fin(v) ? `${tolNum(v)}${unitOf(region) ? ` ${unitOf(region)}` : ''}` : L('задаёт физик', 'set by the physicist'));
const devText = (v, region) => (fin(v) ? `${fmtSigned(v, region === 'red' ? 3 : 2)}${unitOf(region) ? ` ${unitOf(region)}` : ''}` : '—');
const STATUS_CHIP = {
  pass: () => ['ok', L('в допуске', 'within tolerance')],
  out: () => ['error', L('вне допуска', 'out of tolerance')],
  none: () => ['none', L('не проведён', 'not done')],
  na: () => ['none', L('не применим', 'not applicable')],
  notol: () => ['out', L('нет допуска', 'no tolerance')],
};
const chip = (st) => {
  const [cls, t] = (STATUS_CHIP[st] ?? STATUS_CHIP.none)();
  return `<span class="chip ${cls}">${esc(t)}</span>`;
};

/** Текущий выбор: система, алгоритм, пучок, тест (недоступные заменяются первыми подходящими). */
function current(j) {
  const systems = j.tpsSystems ?? [];
  const tps = systems.find((s) => s.id === draft.tpsId) ?? systems.find((s) => !isRetired(s)) ?? systems[0] ?? null;
  const algs = tps?.algorithms ?? [];
  const alg = algs.find((a) => a.id === draft.algId) ?? algs[0] ?? null;
  const kinds = ALGORITHMS[alg?.algo]?.kinds ?? [];
  const beams = tps ? tpsBeams(j, tps).filter((b) => kinds.includes(b.kind)) : [];
  const beam = beams.find((b) => b.beam.id === draft.beamId) ?? beams[0] ?? null;
  const tests = beam ? testsFor(beam.kind) : [];
  const test = tests.find((t) => t.id === draft.test) ?? tests[0] ?? null;
  draft.tpsId = tps?.id ?? '';
  draft.algId = alg?.id ?? '';
  draft.beamId = beam?.beam.id ?? '';
  if (test) draft.test = test.id;
  return { systems, tps, alg, beams, beam, tests, test };
}

function sheetsNav() {
  const items = [
    ['systems', 'tps', L('Системы', 'Systems')],
    ['registry', 'tps/registry', L('Реестр тестов', 'Test registry')],
    ['points', 'tps/points', L('Сравнение в точках', 'Point comparison')],
  ];
  return `<nav class="kv-pages" aria-label="${esc(L('Листы раздела', 'Section sheets'))}">${items.map(([k, to, t]) => `<a href="#${to}" data-goto="${to}" data-state="none"${k === sheet ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</nav>`;
}

function introHtml() {
  return `<p class="sub-hint sc-intro">${esc(L(
    'Проверка модели пучка системы планирования перед клиническим использованием и после обновлений: расчёт системы сравнивается с измерением в воде и в фантомах по минимальному набору тестов AAPM MPPG 5.b. Отклонение в точке и доверительный предел Δ — по IAEA TRS-430, электронная плотность — с допуском IAEA TECDOC-1583. Для каждой системы задаются алгоритмы и пучки; реестр показывает, какие тесты пройдены по каждому алгоритму и пучку.',
    'Validation of the planning system beam model before clinical use and after upgrades: the system calculation is compared with measurements in water and phantoms by the minimum test set of AAPM MPPG 5.b. The point deviation and the confidence limit Δ follow IAEA TRS-430, the electron density uses the IAEA TECDOC-1583 tolerance. Each system has its algorithms and beams; the registry shows which tests are passed for each algorithm and beam.',
  ))}</p>`;
}

function noBeamsHtml() {
  return `<section class="start-card plates-card"><h2>${esc(L('Система планирования', 'Planning system'))}</h2>
    <p class="start-when">${esc(L('Нужен ускоритель с пучками фотонов или электронов в журнале отделения: система планирования связывается с его пучками.', 'A linac with photon or electron beams must be in the department journal: the planning system is linked to its beams.'))}</p>
    <div class="start-row"><a class="start-go" href="#equipment" data-goto="equipment"><span>${esc(L('Оборудование', 'Equipment'))}</span><small>${esc(L('аппараты и пучки, камеры, электрометры', 'machines and beams, chambers, electrometers'))}</small></a></div></section>`;
}

// ------------------------------------------------------------ лист «Системы»
function systemCardHtml(j, s, n) {
  const cands = tpsCandidateBeams(j);
  const byMachine = new Map();
  for (const x of cands) {
    if (!byMachine.has(x.machine.id)) byMachine.set(x.machine.id, { machine: x.machine, list: [] });
    byMachine.get(x.machine.id).list.push(x);
  }
  const beamsHtml = [...byMachine.values()]
    .map(({ machine, list }) => `<div class="tps-mach"><b>${esc(machine.name || L('аппарат без названия', 'unnamed machine'))}</b> ${list
      .map((x) => `<label class="tps-beam"><input type="checkbox" data-tps-beam="${esc(x.beam.id)}" data-tps="${esc(s.id)}"${s.beams.includes(x.beam.id) ? ' checked' : ''}> ${esc(x.beam.name || L('пучок', 'beam'))} <small>(${esc(kindText(x.kind))})</small></label>`)
      .join('')}</div>`)
    .join('');
  const used = (algId) => (j.tpsChecks ?? []).filter((c) => c.tpsId === s.id && c.algId === algId).length;
  const algRows = s.algorithms
    .map((a) => `<tr>
      <td><select data-alg="${esc(a.id)}" data-tps="${esc(s.id)}" data-f="algo" aria-label="${esc(L('Алгоритм', 'Algorithm'))}">${Object.keys(ALGORITHMS).map((k) => opt(k, ALGORITHMS[k].name(), a.algo)).join('')}</select>${a.algo === 'other' ? ` <input type="text" class="tps-in" data-alg="${esc(a.id)}" data-tps="${esc(s.id)}" data-f="name" value="${esc(a.name)}" placeholder="${esc(L('название', 'name'))}">` : ''}</td>
      <td>${esc((ALGORITHMS[a.algo]?.kinds ?? []).map(kindText).join(', '))}${ALGORITHMS[a.algo]?.hetero === false ? ` <span class="chip out" title="${esc(L('MPPG 5.b, разд. 6.2: неприемлем в неоднородной среде', 'MPPG 5.b, Sec. 6.2: unacceptable in heterogeneous media'))}">${esc(L('не для лёгкого', 'not for lung'))}</span>` : ''}</td>
      <td><input type="text" class="tps-in num" inputmode="decimal" data-alg="${esc(a.id)}" data-tps="${esc(s.id)}" data-f="grid" value="${esc(a.grid)}" aria-label="${esc(L('Сетка, мм', 'Grid, mm'))}"></td>
      <td><input type="text" class="tps-in" data-alg="${esc(a.id)}" data-tps="${esc(s.id)}" data-f="notes" value="${esc(a.notes)}" aria-label="${esc(L('Примечание', 'Notes'))}"></td>
      <td>${used(a.id) ? `<small class="muted">${esc(L(`проверок: ${used(a.id)}`, `checks: ${used(a.id)}`))}</small>` : `<button type="button" class="link-btn" data-tps-alg-del="${esc(a.id)}" data-tps="${esc(s.id)}">${esc(L('Удалить', 'Delete'))}</button>`}</td></tr>`)
    .join('');
  const checks = (j.tpsChecks ?? []).filter((c) => c.tpsId === s.id).length;
  return `<section class="start-card plates-card tps-card${isRetired(s) ? ' retired' : ''}" data-tps-card="${esc(s.id)}"><h2><span class="step-no">${n}</span> ${esc(tpsText(s))}${isRetired(s) ? ` <span class="chip none">${esc(L('выведена из работы', 'retired'))}</span>` : ''}</h2>
    <div class="grid">
      <div class="field"><label for="tps_product_${esc(s.id)}">${esc(L('Система', 'System'))}</label><select id="tps_product_${esc(s.id)}" data-tps="${esc(s.id)}" data-f="product">${Object.keys(PRODUCTS).map((k) => opt(k, productText(k), s.product)).join('')}</select></div>
      <div class="field"><label for="tps_name_${esc(s.id)}">${esc(L('Название в отделении', 'Name in the department'))}</label><input type="text" id="tps_name_${esc(s.id)}" data-tps="${esc(s.id)}" data-f="name" value="${esc(s.name)}" placeholder="${esc(s.product !== 'other' ? PRODUCTS[s.product].name : '')}"></div>
      <div class="field"><label for="tps_version_${esc(s.id)}">${esc(L('Версия', 'Version'))}</label><input type="text" id="tps_version_${esc(s.id)}" data-tps="${esc(s.id)}" data-f="version" value="${esc(s.version)}" placeholder="6.1.4"></div>
      <div class="field"><label for="tps_since_${esc(s.id)}">${esc(L('Введена в работу', 'In clinical use since'))}</label><input type="date" id="tps_since_${esc(s.id)}" data-tps="${esc(s.id)}" data-f="since" value="${esc(s.since)}"></div>
      <div class="field span-2"><label for="tps_notes_${esc(s.id)}">${esc(L('Примечание', 'Notes'))}</label><input type="text" id="tps_notes_${esc(s.id)}" data-tps="${esc(s.id)}" data-f="notes" value="${esc(s.notes)}"></div>
      <div class="field"><label for="tps_retired_${esc(s.id)}">${esc(L('Выведена из работы', 'Retired'))}</label><input type="date" id="tps_retired_${esc(s.id)}" data-tps="${esc(s.id)}" data-f="retired" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(s.retired) ? s.retired : '')}"></div>
    </div>
    <h3 class="tps-h3"><span${tpsTip('algo')}>${esc(L('Алгоритмы расчёта дозы', 'Dose calculation algorithms'))}</span></h3>
    <div class="table-wrap"><table class="factors tps-algs"><thead><tr><th>${esc(L('Алгоритм', 'Algorithm'))}</th><th>${esc(L('Пучки', 'Beams'))}</th><th><span${tpsTip('grid')}>${esc(L('Сетка, мм', 'Grid, mm'))}</span></th><th>${esc(L('Примечание', 'Notes'))}</th><th></th></tr></thead><tbody>${algRows || `<tr><td colspan="5" class="muted">${esc(L('Алгоритмов нет — добавьте хотя бы один.', 'No algorithms: add at least one.'))}</td></tr>`}</tbody></table></div>
    <div class="actions"><button type="button" data-tps-act="alg-add" data-tps="${esc(s.id)}">${esc(L('Добавить алгоритм', 'Add an algorithm'))}</button></div>
    <h3 class="tps-h3">${esc(L('Пучки, которые считаются в этой системе', 'Beams calculated in this system'))}</h3>
    ${beamsHtml}
    <div class="actions">
      <button type="button" data-tps-go="registry" data-tps="${esc(s.id)}">${esc(L('Реестр тестов', 'Test registry'))} →</button>
      ${checks ? `<small class="muted">${esc(L(`Проверок в журнале: ${checks}. Систему с проверками не удалить — отметьте дату вывода из работы.`, `Checks in the journal: ${checks}. A system with checks cannot be deleted: set the retirement date.`))}</small>` : `<button type="button" data-tps-del="${esc(s.id)}">${esc(L('Удалить систему', 'Delete the system'))}</button>`}
    </div>
  </section>`;
}

function systemsHtml(j) {
  const systems = j.tpsSystems ?? [];
  const add = `<div class="actions tps-add">
    <button type="button" class="${systems.length ? '' : 'primary'}" data-tps-act="add" data-product="monaco">${esc(L('Добавить Monaco', 'Add Monaco'))}</button>
    <button type="button" data-tps-act="add" data-product="eclipse">${esc(L('Добавить Eclipse', 'Add Eclipse'))}</button>
    <button type="button" data-tps-act="add" data-product="other">${esc(L('Добавить другую систему', 'Add another system'))}</button></div>`;
  const cards = systems.map((s, i) => systemCardHtml(j, s, i + 1)).join('');
  const empty = systems.length ? '' : `<p class="sub-hint">${esc(L('Систем планирования ещё нет. Добавьте систему, отметьте её алгоритмы и пучки — после этого откроется реестр тестов.', 'No planning systems yet. Add a system and mark its algorithms and beams: the test registry opens after that.'))}</p>`;
  return `${introHtml()}<div class="sc-layout">${cards}${empty}${add}</div>`;
}

// ------------------------------------------------------------ лист «Реестр тестов»
function selectorHtml(c, { withBeam = false, withTest = false } = {}) {
  const tpsOpts = c.systems.map((s) => opt(s.id, `${tpsText(s)}${isRetired(s) ? ` (${L('выведена', 'retired')})` : ''}`, c.tps?.id)).join('');
  const algOpts = (c.tps?.algorithms ?? []).map((a) => opt(a.id, `${algoText(a)}${a.grid ? `, ${a.grid} ${L('мм', 'mm')}` : ''}`, c.alg?.id)).join('');
  const beamOpts = c.beams.map((b) => opt(b.beam.id, beamText(b), c.beam?.beam.id)).join('');
  const testOpts = c.tests.map((t) => opt(t.id, `${t.id} · ${t.title()}`, c.test?.id)).join('');
  return `<div class="field"><label for="tps_sel">${esc(L('Система планирования', 'Planning system'))}</label><select id="tps_sel" data-sel="tpsId">${tpsOpts}</select></div>
    <div class="field"><label for="tps_alg"><span${tpsTip('algo')}>${esc(L('Алгоритм', 'Algorithm'))}</span></label><select id="tps_alg" data-sel="algId">${algOpts}</select></div>
    ${withBeam ? `<div class="field"><label for="tps_beam">${esc(L('Пучок', 'Beam'))}</label><select id="tps_beam" data-sel="beamId">${beamOpts}</select></div>` : ''}
    ${withTest ? `<div class="field span-2"><label for="tps_test">${esc(L('Тест MPPG 5.b', 'MPPG 5.b test'))}</label><select id="tps_test" data-sel="test">${testOpts}</select></div>` : ''}`;
}

function needSystemHtml(j, c) {
  if (!c.tps) return `<section class="start-card plates-card"><p class="start-when">${esc(L('Сначала добавьте систему планирования на листе «Системы».', 'Add a planning system on the Systems sheet first.'))}</p><div class="actions"><a href="#tps" data-goto="tps">${esc(L('Системы', 'Systems'))} →</a></div></section>`;
  if (!c.alg) return `<section class="start-card plates-card"><p class="start-when">${esc(L('У системы нет алгоритмов: добавьте их на листе «Системы».', 'The system has no algorithms: add them on the Systems sheet.'))}</p><div class="actions"><a href="#tps" data-goto="tps">${esc(L('Системы', 'Systems'))} →</a></div></section>`;
  if (!c.beams.length) return `<section class="start-card plates-card"><p class="start-when">${esc(L('Отметьте на листе «Системы» пучки, которые считаются этим алгоритмом.', 'Mark on the Systems sheet the beams calculated with this algorithm.'))}</p><div class="actions"><a href="#tps" data-goto="tps">${esc(L('Системы', 'Systems'))} →</a></div></section>`;
  return '';
}

function tolSummary(t) {
  if (t.mode === 'judge') return L('оценка физика', 'physicist judgement');
  return Object.entries(t.regions).map(([r, v]) => (fin(v) ? tolText(v, r) : L('без числа', 'no figure'))).join(' / ');
}

function registryHtml(j) {
  const c = current(j);
  const need = needSystemHtml(j, c);
  const head = `<section class="start-card plates-card"><h2><span${tpsTip('registry')}>${esc(L('Реестр тестов MPPG 5.b', 'MPPG 5.b test registry'))}</span></h2><div class="grid">${selectorHtml(c)}</div>`;
  if (need) return `${introHtml()}<div class="sc-layout">${head}</section>${need}</div>`;
  const reg = registry(j, c.tps.id, c.alg.id);
  const cnt = reg.counts;
  const total = cnt.pass + cnt.out + cnt.none + cnt.na;
  const counts = `<p class="tps-counts">${chip('pass')} ${cnt.pass} &nbsp; ${chip('out')} ${cnt.out} &nbsp; ${chip('none')} ${cnt.none} &nbsp; ${chip('na')} ${cnt.na} &nbsp; <small class="muted">${esc(L(`всего ячеек: ${total}`, `cells in total: ${total}`))}</small></p>`;
  const pbWarn = ALGORITHMS[c.alg.algo]?.hetero === false ? `<p class="jlink-st warn">${esc(L('Pencil Beam неприемлем для расчёта в неоднородной среде (лёгкое): MPPG 5.b, разд. 6.2, рек. 1. Тест 6.2 для него покажет ограничение модели — укажите это в отчёте.', 'Pencil Beam is unacceptable for calculation in heterogeneous media (lung): MPPG 5.b, Sec. 6.2, rec. 1. Test 6.2 will show the model limitation: state it in the report.'))}</p>` : '';
  const tables = reg.kinds
    .map((k) => `<h3 class="tps-h3">${esc(k.kind === 'electron' ? L('Электроны', 'Electrons') : L('Фотоны', 'Photons'))}</h3>
      <div class="table-wrap"><table class="factors tps-reg"><thead><tr><th>${esc(L('Тест', 'Test'))}</th><th>${esc(L('Допуск', 'Tolerance'))}</th>${k.beams.map((b) => `<th class="v"><span class="nocase">${esc(b.beam.name || L('пучок', 'beam'))}</span></th>`).join('')}</tr></thead><tbody>${k.tests
        .map((row) => `<tr><td><b>${esc(row.test.id)}</b> ${esc(row.test.title())}${row.test.mode === 'judge' ? ` <small class="muted">(${esc(L('IMRT/VMAT — оценка физика', 'IMRT/VMAT: physicist judgement'))})</small>` : ''}</td><td class="tps-tol"><small>${esc(tolSummary(row.test))}</small></td>${row.cells
          .map((cell) => {
            const [cls, t] = (STATUS_CHIP[cell.status] ?? STATUS_CHIP.none)();
            const label = cell.status === 'na' ? L('н/п', 'n/a') : cell.last ? fmtDate(cell.last.date) : '—';
            const title = cell.status === 'na' ? `${t}: ${cell.reason}` : cell.last ? `${t}${cell.n > 1 ? L(`; проверок: ${cell.n}`, `; checks: ${cell.n}`) : ''}` : t;
            return `<td class="v"><button type="button" class="tps-cell chip ${cls}" data-tps-cell="${esc(row.test.id)}" data-beam="${esc(cell.beamId)}" title="${esc(title)}">${cell.status === 'pass' ? '✓ ' : cell.status === 'out' ? '! ' : ''}${esc(label)}</button></td>`;
          })
          .join('')}</tr>`)
        .join('')}</tbody></table></div>`)
    .join('');
  return `${introHtml()}<div class="sc-layout">${head}${counts}${pbWarn}${tables}
    <p class="sub-hint">${esc(L('Нажмите ячейку, чтобы ввести проверку или посмотреть последнюю. Тесты 5.4–5.8 нужны для каждого открытого поля и каждого физического клина (это отдельные пучки); 5.9 — только для динамического клина; 5.2 — один раз на алгоритм; 6.1 — для каждого КТ, по которому считают дозу.', 'Click a cell to enter a check or view the last one. Tests 5.4–5.8 are needed for each open field and each physical wedge (separate beams); 5.9 only for a nonphysical wedge; 5.2 once per algorithm; 6.1 for each CT used for dose calculation.'))} <small class="src">${esc(L(`${MPPG}, разд. 5.1, табл. 5 (сноска b), разд. 6.1.`, `${MPPG}, Sec. 5.1, Table 5 (note b), Sec. 6.1.`))}</small></p></section></div>`;
}

// ------------------------------------------------------------ лист «Сравнение в точках»
function regionsOf(t) {
  return Object.keys(t?.regions ?? {});
}
function calcNow(c) {
  if (!c.test || c.test.mode !== 'points') return null;
  return compareTps(c.test.id, draft.rows, { norm: draft.norm, tol: draft.tol });
}

function tolFieldsHtml(t) {
  const regs = regionsOf(t);
  const needNorm = regs.some((r) => REGIONS[r].how === 'norm');
  return `<div class="grid tps-tols">${regs
    .map((r) => `<div class="field"><label for="tps_tol_${r}"><span${tpsTip(r === 'red' ? 'red' : 'tol')}>${esc(`${L('Допуск', 'Tolerance')}: ${REGIONS[r].name()}`)}${unitOf(r) ? `, ${esc(unitOf(r))}` : ''}</span></label><input type="text" class="num" inputmode="decimal" id="tps_tol_${r}" data-tol="${r}" value="${esc(draft.tol?.[r] ?? '')}" placeholder="${esc(fin(t.regions[r]) ? tolNum(t.regions[r]) : L('задайте', 'set it'))}"></div>`)
    .join('')}${needNorm ? `<div class="field"><label for="tps_norm"><span${tpsTip('norm')}>${esc(L('Доза нормировки (на оси или максимум поля)', 'Normalization dose (on the axis or field maximum)'))}</span></label><input type="text" class="num" inputmode="decimal" id="tps_norm" data-d="norm" value="${esc(draft.norm)}"></div>` : ''}</div>`;
}

function rowsHtml(c, res) {
  const regs = regionsOf(c.test);
  const unit = c.test.unit ? ` <span class="nocase">(${esc(c.test.unit())})</span>` : '';
  return `<div class="table-wrap"><table class="factors tps-rows"><thead><tr><th>${esc(L('Точка, условие', 'Point, condition'))}</th>${regs.length > 1 ? `<th><span${tpsTip('region')}>${esc(L('Область', 'Region'))}</span></th>` : ''}<th class="v">${esc(L('Расчёт СП', 'TPS calculation'))}${unit}</th><th class="v">${esc(L('Измерение', 'Measurement'))}${unit}</th><th class="v"><span class="nocase"${tpsTip('dev')}>δ</span></th><th class="v">${esc(L('Допуск', 'Tolerance'))}</th><th></th></tr></thead><tbody>${draft.rows
    .map((r, i) => `<tr data-i="${i}">
      <td><input type="text" class="tps-in" data-row="${i}" data-f="label" value="${esc(r.label)}" aria-label="${esc(L('Точка', 'Point'))}"></td>
      ${regs.length > 1 ? `<td><select data-row="${i}" data-f="region" aria-label="${esc(L('Область', 'Region'))}">${regs.map((k) => opt(k, REGIONS[k].name(), r.region || regs[0])).join('')}</select></td>` : ''}
      <td class="v"><input type="text" class="tps-in num" inputmode="decimal" data-row="${i}" data-f="calc" value="${esc(r.calc)}" aria-label="${esc(L('Расчёт СП', 'TPS calculation'))}"></td>
      <td class="v"><input type="text" class="tps-in num" inputmode="decimal" data-row="${i}" data-f="meas" value="${esc(r.meas)}" aria-label="${esc(L('Измерение', 'Measurement'))}"></td>
      <td class="v" data-out="dev">${outCell(res?.rows[i])}</td>
      <td class="v" data-out="tol">${esc(tolText(res?.rows[i]?.tol, res?.rows[i]?.region))}</td>
      <td><button type="button" class="link-btn" data-tps-row-del="${i}" aria-label="${esc(L('Удалить точку', 'Delete the point'))}">×</button></td></tr>`)
    .join('')}</tbody></table></div>`;
}
function outCell(r) {
  if (!r || !fin(r.dev)) return '—';
  const cls = r.ok === false ? 'st-out' : r.ok ? 'st-ok' : '';
  return `<span class="${cls}">${esc(devText(r.dev, r.region))}</span>`;
}

function summaryHtml(res) {
  if (!res) return '';
  if (!res.n) return `<p class="sub-hint">${esc(L('Введите расчёт и измерение хотя бы в одной точке.', 'Enter the calculation and measurement for at least one point.'))}</p>`;
  const rows = res.regions
    .map((g) => `<tr><td>${esc(REGIONS[g.region].name())}</td><td class="v">${g.n}</td><td class="v">${esc(devText(g.mean, g.region))}</td><td class="v">${esc(g.n > 1 ? fmt(g.sd, 2) : '—')}</td><td class="v"><span class="${g.deltaOk === false ? 'st-out' : g.deltaOk ? 'st-ok' : ''}">${esc(fin(g.delta) ? `${fmt(g.delta, 2)}` : '—')}</span></td><td class="v">${esc(fmtSigned(g.maxAbs, 2))}</td><td class="v">${esc(tolText(g.tol, g.region))}</td><td class="v">${g.nOut ? `<span class="st-out">${g.nOut}</span>` : '0'}</td></tr>`)
    .join('');
  return `<div class="table-wrap"><table class="factors tps-sum"><thead><tr><th>${esc(L('Область', 'Region'))}</th><th class="v"><span class="nocase">n</span></th><th class="v">${esc(L('Среднее', 'Mean'))} <span class="nocase">δ</span></th><th class="v"><span class="nocase">SD</span></th><th class="v"><span class="nocase"${tpsTip('delta')}>Δ</span></th><th class="v">${esc(L('Наиб.', 'Max'))} <span class="nocase">|δ|</span></th><th class="v">${esc(L('Допуск', 'Tolerance'))}</th><th class="v">${esc(L('Вне допуска', 'Out'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="tps-result">${esc(L('Итог по точкам', 'Result by points'))}: ${chip(res.status)}${res.status === 'out' && res.regions.every((g) => g.deltaOk !== false) ? ` <small>${esc(L('Δ по TRS-430 в допуске — решение за физиком.', 'Δ per TRS-430 is within tolerance: the physicist decides.'))}</small>` : ''}${res.status === 'pass' && res.regions.some((g) => g.deltaOk === false) ? ` <small>${esc(L('Все точки в допуске, но Δ по TRS-430 больше допуска: велико среднее или разброс — посмотрите, нет ли систематического расхождения.', 'All points are within tolerance, but Δ per TRS-430 exceeds it: the mean or the spread is large; check for a systematic discrepancy.'))}</small>` : ''}</p>`;
}

function calHint(j, c) {
  if (c.test?.prefill !== 'cal') return '';
  const cal = calibrationDose(j, c.beam.beam.id);
  if (!cal) return `<p class="jlink-st warn">${esc(L('Калибровок этого пучка в журнале нет: введите измеренную дозу на МЕ вручную.', 'No calibrations of this beam in the journal: enter the measured dose per MU manually.'))}</p>`;
  const parts = [fin(cal.zref) ? `z_ref ${fmt(cal.zref, 4)}` : '', fin(cal.max) ? `${c.beam.kind === 'electron' ? 'z_max' : 'd_max'} ${fmt(cal.max, 4)}` : ''].filter(Boolean).join(', ');
  return `<p class="sub-hint">${esc(L(`Последняя калибровка ${fmtDate(cal.date)} (${cal.protocol === 'tg51' ? 'TG-51' : 'TRS-398'}): ${parts} сГр/МЕ.`, `Last calibration ${fmtDate(cal.date)} (${cal.protocol === 'tg51' ? 'TG-51' : 'TRS-398'}): ${parts} cGy/MU.`))} <button type="button" class="link-btn" data-tps-act="from-cal">${esc(L('Подставить в измерение', 'Fill in the measurement'))}</button></p>`;
}

function pointsHtml(j) {
  const c = current(j);
  const need = needSystemHtml(j, c);
  const sel = `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Что проверяется', 'What is checked'))}</h2><div class="grid">${selectorHtml(c, { withBeam: true, withTest: true })}</div>`;
  if (need || !c.test) return `${introHtml()}<div class="sc-layout">${sel}</section>${need}</div>`;
  const t = c.test;
  const na = c.tps.na[cellKey(c.alg.id, c.beam.beam.id, t.id)];
  const res = calcNow(c);
  const regionsLine = t.mode === 'points'
    ? Object.entries(t.regions).map(([r, v]) => `${REGIONS[r].name()} — ${tolText(v, r)}`).join('; ')
    : L('числа в MPPG 5.b для этого теста — в табл. 9 (камера 2 % / 3 % от предписанной дозы, матрица: разбор при γ 2 %/2 мм локально, итог > 95 % при 3 %/2 мм с порогом 10 %, сквозная проверка 5 %); формы ввода — в следующей версии', 'MPPG 5.b figures for this test are in Table 9 (chamber 2% / 3% of prescribed dose; array: investigate at γ 2%/2 mm local, final > 95% at 3%/2 mm with 10% threshold; end-to-end 5%); input forms come in the next version');
  const head = `${sel}
    <p class="tps-test"><b>${esc(t.id)}</b> ${esc(t.title())}. <span${tpsTip(t.prefill === 'cal' ? 'cal' : 'tol')}>${esc(L('Допуск', 'Tolerance'))}</span>: ${esc(regionsLine)}. <small class="src">${esc(t.ref())}</small></p>
    ${t.hetero && ALGORITHMS[c.alg.algo]?.hetero === false ? `<p class="jlink-st warn">${esc(L('Pencil Beam неприемлем в неоднородной среде (MPPG 5.b, разд. 6.2, рек. 1).', 'Pencil Beam is unacceptable in heterogeneous media (MPPG 5.b, Sec. 6.2, rec. 1).'))}</p>` : ''}
    ${na ? `<p class="jlink-st warn">${esc(L(`Отмечен как неприменимый: ${na}.`, `Marked as not applicable: ${na}.`))} <button type="button" class="link-btn" data-tps-act="na-off">${esc(L('Снять отметку', 'Remove the mark'))}</button></p>` : ''}
    <div class="grid">
      <div class="field"><label for="tps_date">${esc(L('Дата проверки', 'Check date'))}</label><input type="date" id="tps_date" data-d="date" value="${esc(draft.date || today())}"></div>
      <div class="field span-2"><label for="tps_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="tps_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
      <div class="field span-2"><label for="tps_cond">${esc(L('Условия (поле, РИП, глубина, фантом, детектор)', 'Conditions (field, SSD, depth, phantom, detector)'))}</label><input type="text" id="tps_cond" data-d="conditions" value="${esc(draft.conditions)}"></div>
    </div></section>`;
  const body = t.mode === 'points'
    ? `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Расчёт и измерение в точках', 'Calculation and measurement at points'))}</h2>
      ${tolFieldsHtml(t)}
      ${calHint(j, c)}
      ${rowsHtml(c, res)}
      <div class="actions"><button type="button" data-tps-act="row-add">${esc(L('Добавить точку', 'Add a point'))}</button><button type="button" data-tps-act="rows-clear">${esc(L('Очистить точки', 'Clear the points'))}</button></div>
      <p class="sub-hint">${esc(L('Можно вставить столбцы из Excel или отчёта: «расчёт; измерение» или «точка; расчёт; измерение» — в любую ячейку таблицы.', 'You can paste columns from Excel or a report, “calculation; measurement” or “point; calculation; measurement”, into any cell of the table.'))}</p>
      <div id="tps-sum">${summaryHtml(res)}</div></section>`
    : '';
  const n = t.mode === 'points' ? 3 : 2;
  const verdict = `<section class="start-card plates-card"><h2><span class="step-no">${n}</span> <span${tpsTip('verdict')}>${esc(L('Итог и запись в журнал', 'Result and journal record'))}</span></h2>
    <div class="grid">
      <div class="field span-2"><label for="tps_verdict">${esc(L('Решение физика', 'Physicist decision'))}</label><select id="tps_verdict" data-d="verdict">${t.mode === 'points' ? opt('', L('по допуску (автоматически)', 'by tolerance (automatic)'), draft.verdict) : opt('', L('— выберите —', '— choose —'), draft.verdict)}${opt('accept', L('принято', 'accepted'), draft.verdict)}${opt('reject', L('не принято', 'not accepted'), draft.verdict)}</select></div>
      <div class="field span-2"><label for="tps_notes">${esc(L('Примечание, основание решения', 'Notes, reason for the decision'))}</label><input type="text" id="tps_notes" data-d="notes" value="${esc(draft.notes)}"></div>
    </div>
    <div class="actions">
      <button type="button" class="primary" data-tps-act="record">${esc(L('Записать в журнал', 'Record to the journal'))}</button>
      ${na ? '' : `<button type="button" data-tps-act="na">${esc(L('Не применимо…', 'Not applicable…'))}</button>`}
    </div>
    <div class="tps-na" hidden><div class="grid"><div class="field span-2"><label for="tps_na"><span${tpsTip('na')}>${esc(L('Почему тест не применим', 'Why the test does not apply'))}</span></label><input type="text" id="tps_na" data-d="naReason" value="${esc(draft.naReason)}"></div></div><div class="actions"><button type="button" class="primary" data-tps-act="na-do">${esc(L('Отметить', 'Mark'))}</button></div></div>
  </section>`;
  return `${introHtml()}<div class="sc-layout">${head}${body}${verdict}${checksHtml(j, c, n + 1)}</div>`;
}

function checksHtml(j, c, n) {
  const list = (j.tpsChecks ?? []).filter((x) => x.tpsId === c.tps.id).slice().reverse();
  if (!list.length) return '';
  const shown = list.slice(0, 30);
  const beamName = (id) => tpsBeams(j, c.tps).find((b) => b.beam.id === id)?.beam.name ?? '—';
  const rows = shown
    .map((x) => {
      const st = checkStatus(x);
      const deltas = (x.summary?.regions ?? []).map((g) => (fin(g.delta) ? `Δ ${fmt(g.delta, 2)}` : '')).filter(Boolean).join(', ');
      return `<tr${x.tpsId === c.tps.id && x.algId === c.alg?.id && x.beamId === c.beam?.beam.id && x.test === c.test?.id ? ' class="current"' : ''}><td>${esc(fmtDate(x.date))}</td><td>${esc(algoText(algOf(c.tps, x.algId)))}</td><td>${esc(beamName(x.beamId))}</td><td><b>${esc(x.test)}</b></td><td class="v">${x.rows?.length || '—'}</td><td>${chip(st === 'none' ? 'none' : st)}${x.verdict ? ` <small>${esc(x.verdict === 'accept' ? L('решение физика', 'physicist decision') : L('не принято физиком', 'rejected by the physicist'))}</small>` : ''}${deltas ? ` <small class="muted">${esc(deltas)}</small>` : ''}</td><td>${esc(x.staff || '')}</td><td class="tps-acts"><button type="button" class="link-btn" data-tps-open="${esc(x.id)}">${esc(L('Открыть', 'Open'))}</button> <button type="button" class="link-btn" data-tps-check-del="${esc(x.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
    })
    .join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">${n}</span> ${esc(L('Проверки этой системы в журнале', 'Checks of this system in the journal'))}</h2>
    <div class="table-wrap"><table class="factors tps-checks"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Алгоритм', 'Algorithm'))}</th><th>${esc(L('Пучок', 'Beam'))}</th><th>${esc(L('Тест', 'Test'))}</th><th class="v">${esc(L('Точек', 'Points'))}</th><th>${esc(L('Итог', 'Result'))}</th><th>${esc(L('Сотрудники', 'Staff'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    ${list.length > shown.length ? `<p class="sub-hint">${esc(L(`Показаны последние ${shown.length} из ${list.length}.`, `The last ${shown.length} of ${list.length} are shown.`))}</p>` : ''}</section>`;
}

/** Пересчитать δ и итог без перерисовки полей ввода. */
function updateCalc() {
  if (sheet !== 'points') return;
  const j = getJournal();
  const c = current(j);
  const res = calcNow(c);
  if (!res) return;
  for (const tr of document.querySelectorAll('.tps-rows tbody tr[data-i]')) {
    const r = res.rows[Number(tr.dataset.i)];
    const dev = tr.querySelector('[data-out="dev"]');
    const tol = tr.querySelector('[data-out="tol"]');
    if (dev) dev.innerHTML = outCell(r);
    if (tol) tol.textContent = tolText(r?.tol, r?.region);
  }
  const sum = $('#tps-sum');
  if (sum) sum.innerHTML = summaryHtml(res);
}

// ------------------------------------------------------------ отрисовка
function render() {
  const root = $('#tps-root');
  if (!root) return;
  const j = getJournal();
  const body = !tpsCandidateBeams(j).length && !(j.tpsSystems ?? []).length ? noBeamsHtml() : sheet === 'registry' ? registryHtml(j) : sheet === 'points' ? pointsHtml(j) : systemsHtml(j);
  root.innerHTML = `${sheetsNav()}${body}`;
  persist();
  for (const el of root.querySelectorAll('.combo[data-list="staff"]')) makeCombo(el, { openOnFocus: true });
  for (const btn of root.querySelectorAll('[data-tps-del]')) {
    armButton(btn, btn.textContent, () => L('Точно удалить систему?', 'Really delete the system?'), () => {
      let err = '';
      updateJournal((jj) => {
        const r = removeTps(jj, btn.dataset.tpsDel);
        if (r.error) err = r.error;
        return jj;
      }, 'tps');
      status(err || L('Система планирования удалена.', 'The planning system has been deleted.') + saved());
    });
  }
  for (const btn of root.querySelectorAll('[data-tps-check-del]')) {
    armButton(btn, btn.textContent, () => L('Удалить проверку?', 'Delete the check?'), () => {
      updateJournal((jj) => {
        removeTpsCheck(jj, btn.dataset.tpsCheckDel);
        return jj;
      }, 'tps');
      status(L('Проверка удалена из журнала.', 'The check has been deleted from the journal.') + saved());
    });
  }
}

function go(to) {
  document.dispatchEvent(new CustomEvent('tpsgo', { detail: { to } }));
}

function record() {
  const j = getJournal();
  const c = current(j);
  if (!c.test) return;
  const input = { tpsId: draft.tpsId, algId: draft.algId, beamId: draft.beamId, test: draft.test, date: draft.date || today(), staff: draft.staff, notes: draft.notes, conditions: draft.conditions, rows: draft.rows, norm: draft.norm, tol: draft.tol, verdict: draft.verdict };
  // сначала — на копии: при ошибке журнал не трогается
  const dry = recordTpsCheck(structuredClone(j), input);
  if (dry.error) return status(dry.error);
  let res = null;
  updateJournal((jj) => {
    res = recordTpsCheck(jj, input);
    return jj;
  }, 'tps');
  const st = checkStatus(res.record);
  status(L(`Проверка ${res.record.test} записана (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`, `Check ${res.record.test} recorded (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`) + (res.replaced ? L(' Запись за этот день заменена.', ' The record of this day was replaced.') : '') + saved());
}

// точки, допуски и условия формы — свои у каждой ячейки (алгоритм, пучок, тест): при переключении теста введённое не
// теряется и не переносится в другой тест
const FORM_KEYS = ['rows', 'norm', 'tol', 'conditions', 'notes', 'verdict'];
const formKey = () => `${draft.algId}|${draft.beamId}|${draft.test}`;
function stash() {
  draft.stash = { ...(draft.stash || {}), [formKey()]: Object.fromEntries(FORM_KEYS.map((k) => [k, structuredClone(draft[k])])) };
}
function unstash() {
  const v = draft.stash?.[formKey()];
  draft.rows = v?.rows?.length ? v.rows.map((r) => ({ ...emptyRow(), ...r })) : [emptyRow(), emptyRow(), emptyRow()];
  draft.norm = v?.norm ?? '';
  draft.tol = { ...(v?.tol || {}) };
  draft.conditions = v?.conditions ?? '';
  draft.notes = v?.notes ?? '';
  draft.verdict = v?.verdict ?? '';
}

/** Открыть проверку из журнала в форме. */
function openCheck(id) {
  const x = (getJournal().tpsChecks ?? []).find((c) => c.id === id);
  if (!x) return;
  const t = testOf(x.test);
  stash();
  draft = {
    ...draft,
    tpsId: x.tpsId,
    algId: x.algId,
    beamId: x.beamId,
    test: x.test,
    date: x.date,
    staff: x.staff ?? '',
    notes: x.notes ?? '',
    conditions: x.conditions ?? '',
    verdict: x.verdict ?? '',
    norm: fin(x.norm) ? fmt(x.norm, 4) : '',
    tol: Object.fromEntries(Object.entries(x.tol ?? {}).map(([k, v]) => [k, String(v)])),
    rows: x.rows?.length ? x.rows.map((r) => ({ label: r.label ?? '', region: r.region ?? '', calc: fin(r.calc) ? String(r.calc).replace('.', L(',', '.')) : '', meas: fin(r.meas) ? String(r.meas).replace('.', L(',', '.')) : '' })) : t?.mode === 'points' ? [emptyRow()] : draft.rows,
  };
  persist();
  render();
  status(L(`Открыта проверка ${x.test} от ${fmtDate(x.date)}.`, `Check ${x.test} of ${fmtDate(x.date)} opened.`));
  window.scrollTo({ top: 0 });
}

/** Вставка столбцов: «расчёт; измерение» или «точка; расчёт; измерение» построчно, начиная со строки i. */
function pasteRows(text, i) {
  const lines = String(text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    const cells = line.split(/\t|;/).map((s) => s.trim());
    const nums = cells.map((s) => parseNumber(s));
    if (cells.length >= 3 && fin(nums[cells.length - 1]) && fin(nums[cells.length - 2])) out.push({ label: cells.slice(0, cells.length - 2).join(' '), calc: cells[cells.length - 2], meas: cells[cells.length - 1] });
    else if (cells.length === 2 && fin(nums[0]) && fin(nums[1])) out.push({ label: '', calc: cells[0], meas: cells[1] });
  }
  if (!out.length) return false;
  const rows = draft.rows.slice(0, i);
  for (const r of out) rows.push({ ...emptyRow(), ...r, region: draft.rows[i]?.region ?? '' });
  draft.rows = rows.concat(draft.rows.slice(i + out.length).filter((r) => r.calc || r.meas || r.label));
  persist();
  render();
  status(L(`Вставлено точек: ${out.length}.`, `Points pasted: ${out.length}.`));
  return true;
}

/** Подключить раздел «Система планирования». */
export function initTps() {
  statusEl = $('#tps-status');
  load();
  const root = $('#tps-root');
  root?.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.row != null && (t.dataset.f === 'calc' || t.dataset.f === 'meas' || t.dataset.f === 'label')) {
      const r = draft.rows[Number(t.dataset.row)];
      if (r) r[t.dataset.f] = t.value;
      persist();
      updateCalc();
      return;
    }
    if (t.dataset.tol) {
      draft.tol = { ...draft.tol, [t.dataset.tol]: t.value };
      persist();
      updateCalc();
      return;
    }
    if (t.dataset.d && t.tagName !== 'SELECT') {
      draft[t.dataset.d] = t.value;
      persist();
      if (t.dataset.d === 'norm') updateCalc();
    }
  });
  root?.addEventListener('change', (e) => {
    const t = e.target;
    // поля карточки системы и алгоритмов — в журнал
    if (t.dataset.tpsBeam) {
      updateJournal((jj) => {
        setTpsBeam(jj, t.dataset.tps, t.dataset.tpsBeam, t.checked);
        return jj;
      }, 'tps');
      return;
    }
    if (t.dataset.alg && t.dataset.tps) {
      updateJournal((jj) => {
        updateAlgorithm(jj, t.dataset.tps, t.dataset.alg, { [t.dataset.f]: t.value });
        return jj;
      }, 'tps');
      return;
    }
    if (t.dataset.tps && t.dataset.f) {
      updateJournal((jj) => {
        updateTps(jj, t.dataset.tps, { [t.dataset.f]: t.value });
        return jj;
      }, 'tps');
      return;
    }
    if (t.dataset.sel) {
      stash();
      draft[t.dataset.sel] = t.value;
      current(getJournal());
      unstash();
      persist();
      render();
      return;
    }
    if (t.dataset.row != null && t.dataset.f === 'region') {
      const r = draft.rows[Number(t.dataset.row)];
      if (r) r.region = t.value;
      persist();
      updateCalc();
      return;
    }
    if (t.dataset.d === 'verdict') {
      draft.verdict = t.value;
      persist();
    }
  });
  root?.addEventListener('paste', (e) => {
    const t = e.target;
    if (t.dataset?.row == null) return;
    const text = e.clipboardData?.getData('text') ?? '';
    if (!/[\n\t;]/.test(text.trim())) return;
    if (pasteRows(text, Number(t.dataset.row))) e.preventDefault();
  });
  root?.addEventListener('click', (e) => {
    const cell = e.target.closest('[data-tps-cell]');
    if (cell) {
      stash();
      draft.beamId = cell.dataset.beam;
      draft.test = cell.dataset.tpsCell;
      unstash();
      const j = getJournal();
      const list = (j.tpsChecks ?? []).filter((x) => x.tpsId === draft.tpsId && x.algId === draft.algId && x.beamId === draft.beamId && x.test === draft.test);
      persist();
      go('tps/points');
      if (list.length) openCheck(list[list.length - 1].id);
      return;
    }
    const gotoSys = e.target.closest('[data-tps-go]');
    if (gotoSys) {
      e.preventDefault();
      draft.tpsId = gotoSys.dataset.tps;
      draft.algId = '';
      persist();
      go('tps/registry');
      return;
    }
    const open = e.target.closest('[data-tps-open]');
    if (open) return openCheck(open.dataset.tpsOpen);
    const rowDel = e.target.closest('[data-tps-row-del]');
    if (rowDel) {
      draft.rows.splice(Number(rowDel.dataset.tpsRowDel), 1);
      if (!draft.rows.length) draft.rows.push(emptyRow());
      persist();
      render();
      return;
    }
    const algDel = e.target.closest('[data-tps-alg-del]');
    if (algDel) {
      let err = '';
      updateJournal((jj) => {
        const r = removeAlgorithm(jj, algDel.dataset.tps, algDel.dataset.tpsAlgDel);
        if (r.error) err = r.error;
        return jj;
      }, 'tps');
      if (err) status(err);
      return;
    }
    const b = e.target.closest('[data-tps-act]');
    if (!b) return;
    const a = b.dataset.tpsAct;
    if (a === 'add') {
      let s = null;
      updateJournal((jj) => {
        s = addTps(jj, { product: b.dataset.product });
        return jj;
      }, 'tps');
      draft.tpsId = s.id;
      draft.algId = '';
      persist();
      status(L('Система добавлена: проверьте алгоритмы и отметьте пучки.', 'System added: check the algorithms and mark the beams.') + saved());
      requestAnimationFrame(() => document.querySelector(`[data-tps-card="${s.id}"]`)?.scrollIntoView({ block: 'start' }));
    } else if (a === 'alg-add') {
      updateJournal((jj) => {
        const s = tpsOf(jj, b.dataset.tps);
        const has = new Set(s?.algorithms.map((x) => x.algo));
        const next = (s?.product === 'eclipse' ? ['aaa', 'axb', 'emc'] : ['xvmc', 'cc', 'pb']).find((k) => !has.has(k)) ?? 'other';
        addAlgorithm(jj, b.dataset.tps, next);
        return jj;
      }, 'tps');
    } else if (a === 'row-add') {
      draft.rows.push(emptyRow());
      persist();
      render();
      document.querySelector(`.tps-rows tr[data-i="${draft.rows.length - 1}"] input`)?.focus();
    } else if (a === 'rows-clear') {
      draft.rows = [emptyRow(), emptyRow(), emptyRow()];
      draft.norm = '';
      persist();
      render();
    } else if (a === 'from-cal') {
      const j = getJournal();
      const c = current(j);
      const cal = calibrationDose(j, c.beam.beam.id);
      if (!cal) return;
      const dec = (v) => fmt(v, 4);
      const rows = [];
      if (fin(cal.zref)) rows.push({ ...emptyRow(), label: L('опорная глубина z_ref', 'reference depth z_ref'), meas: dec(cal.zref), calc: draft.rows.find((r) => /z_ref/.test(r.label))?.calc ?? '' });
      if (fin(cal.max)) rows.push({ ...emptyRow(), label: c.beam.kind === 'electron' ? L('глубина максимума z_max', 'depth of maximum z_max') : L('глубина максимума d_max', 'depth of maximum d_max'), meas: dec(cal.max), calc: draft.rows.find((r) => /max/.test(r.label))?.calc ?? '' });
      draft.rows = rows;
      persist();
      render();
      status(L(`Измерение — из калибровки ${fmtDate(cal.date)}. Введите расчёт СП (сГр/МЕ).`, `Measurement from the calibration of ${fmtDate(cal.date)}. Enter the TPS calculation (cGy/MU).`));
    } else if (a === 'record') record();
    else if (a === 'na') {
      const box = $('.tps-na');
      if (box) {
        box.hidden = false;
        $('#tps_na')?.focus();
      }
    } else if (a === 'na-do' || a === 'na-off') {
      const reason = a === 'na-do' ? String(draft.naReason ?? '').trim() : '';
      if (a === 'na-do' && !reason) return status(L('Укажите, почему тест не применим.', 'State why the test does not apply.'));
      updateJournal((jj) => {
        setNotApplicable(jj, draft.tpsId, draft.algId, draft.beamId, draft.test, reason);
        return jj;
      }, 'tps');
      status(reason ? L(`Тест ${draft.test} отмечен как неприменимый.`, `Test ${draft.test} marked as not applicable.`) + saved() : L('Отметка «не применимо» снята.', 'The “not applicable” mark has been removed.') + saved());
    }
  });
  onJournal(({ source } = {}) => {
    if (source === 'tps' || !String(source || '').endsWith(':input')) render();
  });
  document.addEventListener('langchange', render);
  render();
}

/** Открыть лист раздела: '' | 'registry' | 'points'. */
export function renderTps(sub) {
  sheet = SHEETS.includes(sub) ? sub : 'systems';
  render();
}

/** Сообщение в строке состояния. */
export const tpsStatus = (t) => status(t);
