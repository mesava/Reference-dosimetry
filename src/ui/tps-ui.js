// Раздел «Система планирования» (пункт главного меню, с 0.92.0): листы «Системы» (#tps — карточка системы планирования:
// продукт, версия, алгоритмы, пучки), «Реестр тестов» (#tps/registry — тесты AAPM MPPG 5.b по алгоритму и пучку) и
// «Сравнение в точках» (#tps/points — расчёт СП против измерения, δ и Δ по IAEA TRS-430), «Кривые из RT Dose»
// (#tps/curves, с 0.93.0 — кривая расчёта из DICOM RT Dose против файла сканера или базы пучка по областям MPPG 5.b,
// доза на МЕ для 5.1 и 8.1). Расчёт — core/tps.js и core/tps-curves.js;
// системы и проверки — в журнале (j.tpsSystems, j.tpsChecks), черновик листа — в этом браузере.
import { L } from '../core/i18n.js';
import {
  PRODUCTS, productText, ALGORITHMS, algoText, REGIONS, testOf, testsFor, compareTps, checkStatus, calibrationDose,
  addTps, updateTps, removeTps, addAlgorithm, updateAlgorithm, removeAlgorithm, setTpsBeam, setMatched, matchedRef, matchPairs, machineLabel, machinesText, tpsCandidateBeams, tpsBeams, tpsOf, algOf, tpsText,
  registry, cellKey, setNotApplicable, recordTpsCheck, removeTpsCheck, MPPG,
} from '../core/tps.js';
import { CURVE_TESTS, isCurveTest, tpsFileCurves, saveTpsCurve, removeTpsCurve, tpsCurvesOf, unpackGy, readDicomFile, doseInfo, planBeams, pairCheck, tpsCurve, dosePerMu, depthOfMax, compareTpsCurve, recordTpsCurveCheck, SKIP_REASONS, TAIL_MM, algorithmNameWarning, systemWarnings, calcConflict, curveBaseNotes } from '../core/tps-curves.js';
import { parseMeasurement } from '../core/bd-import.js';
import { curveSets, compareSets, recordTpsRoutine, curveKeyOf } from '../core/tps-routine.js';
import { reportFormHtml, reportBodyHtml, tpsReport } from './tps-report-ui.js';
import { setTpsReport } from '../core/tps-report.js';
import { TECDOC_CASES, TECDOC_PHANTOM, SUM, CONTOUR_DIMS, CONTOUR_TOL, tecdocCase, defaultRows, compareTecdoc, compareMu, compareContour, recordTecdocCheck, tecdocSummary } from '../core/tps-tecdoc.js';
import { TECHNIQUES, gammaRow, comparePlan, recordTpsPlanCheck, plansDone, gammaSetup, ratioNote } from '../core/tps-plan.js';
import { pddCurves, curveLabel, depthBasesOf, pddKeyText, parsePddKey, unpackCurve } from '../core/depth-dose.js';
import { profileCurves, profileBasesOf, parseProfileKey, profileAxisText } from '../core/scan-profile.js';
import { scatterChart, legendSwatch } from './chart.js';
import { isRetired } from '../core/journal.js';
import { parseNumber } from '../core/units.js';
import { $, esc, fmt, fmtSigned, today, armButton, printToPdf } from './common.js';
import { makeCombo } from './widgets.js';
import { getJournal, updateJournal, onJournal } from './journal-store.js';
import { fmtDate } from './journal-common.js';
import { tpsTip } from './tps-tips.js';
import { howtoOf, HOW_SHEETS } from '../core/tps-howto.js';

const KEY = 'reference-dosimetry.tps';
const SHEETS = ['systems', 'registry', 'points', 'curves', 'plans', 'routine', 'tecdoc', 'report'];
const emptyRow = () => ({ label: '', region: '', calc: '', meas: '' });
const DRAFT = { tpsId: '', algId: '', beamId: '', test: '5.1', date: '', staff: '', notes: '', conditions: '', norm: '', tol: {}, rows: [emptyRow(), emptyRow(), emptyRow()], verdict: '', naReason: '', stash: {}, cMeas: '', cNormMode: '', cNormAt: '', cHigh: 'high1', cMuDepth: '', cCalcSrc: 'rt', cCalc: '', cSaveDepth: '', pName: '', pTech: 'vmat', pDevice: '', gamma: [], gDose: '3', gDta: '2', gLocal: '', gThr: '10', gNorm: 'ref', gFrame: 'iso', gShift: ['', '', ''], rRef: '', rSrc: 'rt', rCur: '', rChecksum: '', tPhantom: 'CIRS 002LFC', tForms: {} };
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
const beamText = (x) => `${x.beam.name || L('пучок без названия', 'unnamed beam')} · ${machinesText(getJournal(), [x.machine, ...(x.twins ?? []).map((t) => t.machine)])}`;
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
function current(j, { curves = false, plans = false, points = false, routine = false, tecdoc = false } = {}) {
  const systems = j.tpsSystems ?? [];
  const tps = systems.find((s) => s.id === draft.tpsId) ?? systems.find((s) => !isRetired(s)) ?? systems[0] ?? null;
  const algs = tps?.algorithms ?? [];
  const alg = algs.find((a) => a.id === draft.algId) ?? algs[0] ?? null;
  const kinds = ALGORITHMS[alg?.algo]?.kinds ?? [];
  const beams = tps ? tpsBeams(j, tps).filter((b) => kinds.includes(b.kind)) : [];
  const beam = beams.find((b) => b.beam.id === draft.beamId) ?? beams[0] ?? null;
  // листы показывают свои тесты: кривые, планы IMRT/VMAT (7.3–7.5) или остальные — в точках
  const tests = !beam ? [] : tecdoc ? testsFor(beam.kind, { tecdoc: true }) : testsFor(beam.kind).filter((t) => (curves ? isCurveTest(t.id) : plans ? t.mode === 'plan' : routine ? t.mode === 'routine' : points ? t.mode !== 'plan' && t.mode !== 'routine' : true));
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
    ['curves', 'tps/curves', L('Кривые из RT Dose', 'Curves from RT Dose')],
    ['plans', 'tps/plans', 'IMRT/VMAT'],
    ['routine', 'tps/routine', L('Плановый контроль', 'Routine QA')],
    ['tecdoc', 'tps/tecdoc', 'TECDOC-1583'],
    ['report', 'tps/report', L('Отчёт', 'Report')],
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
  // выведенный из работы пучок, уже отмеченный в системе, виден с пометкой «выведен» (с 0.98.1): его тесты остаются в реестре
  const cands = tpsCandidateBeams(j, { keep: s.beams });
  const byMachine = new Map();
  for (const x of cands) {
    if (!byMachine.has(x.machine.id)) byMachine.set(x.machine.id, { machine: x.machine, list: [] });
    byMachine.get(x.machine.id).list.push(x);
  }
  // смэтченные ускорители (с 0.98.0): у второго аппарата вместо галочек — пары пучков с образцом
  const machines = [...byMachine.values()];
  const matchSel = (machine) => {
    if (machines.length < 2) return '';
    const refs = machines.filter((x) => x.machine.id !== machine.id && !matchedRef(s, x.machine.id));
    const cur = matchedRef(s, machine.id);
    const hasDeps = Object.values(s.matched ?? {}).includes(machine.id);
    if (!refs.length || (hasDeps && !cur)) return hasDeps ? `<small class="muted tps-match-note">${esc(L('образец для смэтченных аппаратов', 'reference for matched machines'))}</small>` : '';
    return `<label class="tps-match"><span${tpsTip('matched')}>${esc(L('Смэтчен с (одна модель в СП)', 'Matched with (one TPS model)'))}</span> <select data-tps-match="${esc(machine.id)}" data-tps="${esc(s.id)}">${opt('', L('— нет —', '— none —'), cur)}${refs.map((x) => opt(x.machine.id, machineLabel(j, x.machine), cur)).join('')}</select></label>`;
  };
  const beamsHtml = machines
    .map(({ machine, list }) => {
      const head = `<b>${esc(machineLabel(j, machine))}</b>${matchSel(machine)}`;
      if (matchedRef(s, machine.id)) {
        const pairs = matchPairs(j, s, machine.id);
        return `<div class="tps-mach tps-mach-matched">${head}${pairs
          .map((p) => (p.ref ? `<span class="tps-beam tps-twin">${esc(p.beam.name || L('пучок', 'beam'))} <small>= ${esc(p.ref.beam.name)}</small></span>` : `<span class="tps-beam tps-twin st-out" title="${esc(L('У образца нет отмеченного пучка с тем же названием и видом: отметьте его у образца или переименуйте пучок в «Оборудовании».', 'The reference machine has no marked beam with the same name and type: mark it there or rename the beam in Equipment.'))}">${esc(p.beam.name || L('пучок', 'beam'))} <small>— ${esc(L('нет пары', 'no pair'))}</small></span>`))
          .join('')}</div>`;
      }
      return `<div class="tps-mach">${head} ${list
        .map((x) => `<label class="tps-beam${x.retired ? ' tps-retired' : ''}"${x.retired ? ` title="${esc(L('Пучок выведен из работы (в «Оборудовании» снято «используется в измерениях»). Его тесты остаются в реестре и отчёте; снимите отметку, если система его больше не считает.', 'The beam is out of use (“used in measurements” is cleared in Equipment). Its tests stay in the registry and the report; clear the checkbox if the system no longer calculates it.'))}"` : ''}><input type="checkbox" data-tps-beam="${esc(x.beam.id)}" data-tps="${esc(s.id)}"${s.beams.includes(x.beam.id) ? ' checked' : ''}> ${esc(x.beam.name || L('пучок', 'beam'))} <small>(${esc(kindText(x.kind))}${x.retired ? `, ${esc(L('выведен', 'out of use'))}` : ''})</small></label>`)
        .join('')}</div>`;
    })
    .join('');
  const matchedHint = Object.keys(s.matched ?? {}).length
    ? `<p class="sub-hint">${esc(L('Смэтченный аппарат считается по модели образца: тесты пишутся на пучки образца и засчитываются для пар с тем же названием (в реестре и «Состоянии пучков» — общим столбцом). Что ускорители действительно совпадают, подтверждают измерения на них самих: PDD, профили и выходные факторы второго против первого, одинаковая калибровка. При расхождении подстраивают ускоритель, а не модель.', 'A matched machine is calculated with the reference machine’s model: tests are recorded on the reference beams and count for the pairs with the same name (a shared column in the registry and Beam status). That the linacs really match is confirmed by measurements on them: PDD, profiles and output factors of the second against the first, the same calibration. If they differ, the linac is tuned, not the model.'))} <small class="src">${esc(L('AAPM MPPG 5.b, разд. 5', 'AAPM MPPG 5.b, Sec. 5'))}</small></p>`
    : '';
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
  const curves = tpsCurvesOf(j, s.id);
  const bName = (id) => tpsBeams(j, s).find((b) => b.beam.id === id)?.beam.name ?? '—';
  const curvesHtml = curves.length
    ? `<h3 class="tps-h3"><span${tpsTip('tpscurve')}>${esc(L('Кривые СП, сохранённые у системы', 'TPS curves stored with the system'))}</span></h3>
    <div class="table-wrap"><table class="factors tps-curves"><thead><tr><th>${esc(L('Алгоритм', 'Algorithm'))}</th><th>${esc(L('Пучок', 'Beam'))}</th><th>${esc(L('Кривая', 'Curve'))}</th><th>${esc(L('Версия', 'Version'))}</th><th>${esc(L('Дата', 'Date'))}</th><th></th></tr></thead><tbody>${curves
      .map((r) => `<tr><td>${esc(algoText(algOf(s, r.algId)))}</td><td>${esc(bName(r.beamId))}</td><td>${esc(tpsKeyText(r))}</td><td>${esc(r.version || '—')}</td><td>${esc(fmtDate(r.date))}</td><td><button type="button" class="link-btn" data-tps-curve-del="${esc(r.id)}" data-tps="${esc(s.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`)
      .join('')}</tbody></table></div>`
    : '';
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
    ${matchedHint}
    ${curvesHtml}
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
  if (t.mode === 'routine') return L('1 %/1 мм к опорному расчёту', '1%/1 mm to the reference calculation');
  if (t.mode === 'plan') return `${Object.entries(t.regions).map(([r, v]) => tolText(v, r)).join(' / ')}${t.gamma ? ` · γ 3 %/2 ${L('мм', 'mm')} > 95 %` : ''}`;
  return Object.entries(t.regions).map(([r, v]) => (fin(v) ? tolText(v, r) : L('без числа', 'no figure'))).join(' / ');
}

/**
 * «Как выполнить» (core/tps-howto.js): что спланировать и измерить, чем, где ввести. summary — содержимое <summary>
 * (в реестре это название теста, на листе — «Как выполнить тест …»).
 */
const howOpen = new Set(); // раскрытые блоки «Как выполнить» (между перерисовками листа): 'r:5.1' — реестр, 's:5.1' — лист
function howHtml(t, summary = null) {
  const h = howtoOf(t?.id);
  if (!h) return '';
  const key = `${summary ? 'r' : 's'}:${t.id}`;
  const where = h.where.map((k) => `<a href="#${HOW_SHEETS[k].to}" data-goto="${HOW_SHEETS[k].to}">${esc(L(`«${HOW_SHEETS[k].name()}»`, `“${HOW_SHEETS[k].name()}”`))}</a>`).join(', ');
  const sum = summary ?? esc(t.set === 'tecdoc' ? L('Как выполнить (TECDOC-1583)', 'How to perform (TECDOC-1583)') : L(`Как выполнить тест ${t.id}`, `How to perform test ${t.id}`));
  return `<details class="tps-how${summary ? ' tps-how-reg' : ''}" data-how="${esc(key)}"${howOpen.has(key) ? ' open' : ''}><summary>${sum}</summary><div class="tps-how-body"><ol>${h.steps().map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
    ${h.detector ? `<p><b>${esc(L('Чем измерять', 'Detector'))}:</b> ${esc(h.detector())}.</p>` : ''}
    <p><b>${esc(L(h.where.length > 1 ? 'Где ввести (листы)' : 'Где ввести (лист)', h.where.length > 1 ? 'Where to enter (sheets)' : 'Where to enter (sheet)'))}:</b> ${where}.</p>
    <p><small class="src">${esc(h.ref())}</small></p></div></details>`;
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
      <div class="table-wrap"><table class="factors tps-reg"><thead><tr><th>${esc(L('Тест', 'Test'))}</th><th>${esc(L('Допуск', 'Tolerance'))}</th>${k.beams.map((b) => `<th class="v"><span class="nocase">${esc(b.beam.name || L('пучок', 'beam'))}</span>${b.twins?.length ? `<small class="tps-twins" title="${esc(L(`смэтченные аппараты, одна модель: ${[b.machine, ...b.twins.map((t) => t.machine)].map((m) => machineLabel(j, m)).join(' = ')}`, `matched machines, one model: ${[b.machine, ...b.twins.map((t) => t.machine)].map((m) => machineLabel(j, m)).join(' = ')}`))}">${esc(machinesText(j, [b.machine, ...b.twins.map((t) => t.machine)]))}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${k.tests
        .map((row) => `<tr><td>${howHtml(row.test, `<b>${esc(row.test.id)}</b> ${esc(row.test.title())}${row.test.mode === 'plan' ? ` <small class="muted">(${esc(L('лист «IMRT/VMAT»', 'IMRT/VMAT sheet'))})</small>` : ''}`) || `<b>${esc(row.test.id)}</b> ${esc(row.test.title())}`}</td><td class="tps-tol"><small>${esc(tolSummary(row.test))}</small></td>${row.cells
          .map((cell) => {
            const [cls, t] = (STATUS_CHIP[cell.status] ?? STATUS_CHIP.none)();
            const label = cell.status === 'na' ? L('н/п', 'n/a') : cell.last ? `${fmtDate(cell.last.date)}${cell.plansNeed ? ` · ${cell.plans}/${cell.plansNeed}` : ''}` : '—';
            const title = cell.status === 'na' ? `${t}: ${cell.reason}` : cell.last ? `${t}${cell.n > 1 ? L(`; проверок: ${cell.n}`, `; checks: ${cell.n}`) : ''}` : t;
            return `<td class="v"><button type="button" class="tps-cell chip ${cls}" data-tps-cell="${esc(row.test.id)}" data-beam="${esc(cell.beamId)}" title="${esc(title)}">${cell.status === 'pass' ? '✓ ' : cell.status === 'out' ? '! ' : ''}${esc(label)}</button></td>`;
          })
          .join('')}</tr>`)
        .join('')}</tbody></table></div>`)
    .join('');
  return `${introHtml()}<div class="sc-layout">${head}${counts}${pbWarn}${tables}${baseNotesHtml(j, c)}
    <p class="sub-hint">${esc(L('Нажмите название теста, чтобы раскрыть, как его выполнить; нажмите ячейку, чтобы ввести проверку или посмотреть последнюю. Тесты 5.4–5.8 нужны для каждого открытого поля и каждого физического клина (это отдельные пучки); 5.9 — только для динамического клина; 5.2 — один раз на алгоритм; 6.1 — для каждого КТ, по которому считают дозу.', 'Click a test name to see how to perform it; click a cell to enter a check or view the last one. Tests 5.4–5.8 are needed for each open field and each physical wedge (separate beams); 5.9 only for a nonphysical wedge; 5.2 once per algorithm; 6.1 for each CT used for dose calculation.'))} <small class="src">${esc(L(`${MPPG}, разд. 5.1, табл. 5 (сноска b), разд. 6.1.`, `${MPPG}, Sec. 5.1, Table 5 (note b), Sec. 6.1.`))}</small></p></section></div>`;
}

/** Одна ли база измерений у всех алгоритмов: по последним проверкам по кривой (curveBaseNotes). */
function baseNotesHtml(j, c) {
  const notes = curveBaseNotes(j, c.tps.id);
  if (!notes.length) return '';
  const li = notes.map((n) => `<li class="${n.level === 'warn' ? 'st-out' : ''}">${esc(`${tpsBeams(j, c.tps).find((b) => b.beam.id === n.beamId)?.beam.name ?? '—'}, ${n.kind === 'pdd' ? `PDD ${pddKeyText(n.key)}` : profKeyText(n.key)}: ${n.text}`)}</li>`).join('');
  return `<h3 class="tps-h3"><span${tpsTip('basecheck')}>${esc(L('База измерений по алгоритмам', 'Measurement baseline by algorithm'))}</span></h3><ul class="tps-base-notes">${li}</ul>`;
}

// ------------------------------------------------------------ лист «Сравнение в точках»
function regionsOf(t) {
  return Object.keys(t?.regions ?? {});
}
function calcNow(c) {
  if (!c.test || c.test.mode !== 'points') return null;
  return compareTps(c.test.id, draft.rows, { norm: draft.norm, tol: draft.tol });
}

function tolFieldsHtml(t, { noNorm = false } = {}) {
  const regs = regionsOf(t);
  const needNorm = !noNorm && regs.some((r) => REGIONS[r].how === 'norm');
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
  const c = current(j, { points: true });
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
    ${howHtml(t)}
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
      return `<tr${x.tpsId === c.tps.id && x.algId === c.alg?.id && x.beamId === c.beam?.beam.id && x.test === c.test?.id ? ' class="current"' : ''}><td>${esc(fmtDate(x.date))}</td><td>${esc(algoText(algOf(c.tps, x.algId)))}</td><td>${esc(beamName(x.beamId))}</td><td><b>${esc(x.test)}</b></td><td class="v">${x.curve ? x.curve.nPoints : x.rows?.length || '—'}</td><td>${chip(st === 'none' ? 'none' : st)}${x.verdict ? ` <small>${esc(x.verdict === 'accept' ? L('решение физика', 'physicist decision') : L('не принято физиком', 'rejected by the physicist'))}</small>` : ''}${deltas ? ` <small class="muted">${esc(deltas)}</small>` : ''}</td><td>${esc(x.staff || '')}</td><td class="tps-acts"><button type="button" class="link-btn" data-tps-open="${esc(x.id)}">${esc(L('Открыть', 'Open'))}</button> <button type="button" class="link-btn" data-tps-check-del="${esc(x.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
    })
    .join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">${n}</span> ${esc(L('Проверки этой системы в журнале', 'Checks of this system in the journal'))}</h2>
    <div class="table-wrap"><table class="factors tps-checks"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Алгоритм', 'Algorithm'))}</th><th>${esc(L('Пучок', 'Beam'))}</th><th>${esc(L('Тест', 'Test'))}</th><th class="v">${esc(L('Точек', 'Points'))}</th><th>${esc(L('Итог', 'Result'))}</th><th>${esc(L('Сотрудники', 'Staff'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    ${list.length > shown.length ? `<p class="sub-hint">${esc(L(`Показаны последние ${shown.length} из ${list.length}.`, `The last ${shown.length} of ${list.length} are shown.`))}</p>` : ''}</section>`;
}

// ------------------------------------------------------------ лист «Кривые из RT Dose» (с 0.93.0)
// RT Plan и RT Dose, файл сканера — только в памяти страницы: в журнал идут итог по областям, опорные точки и условия
let rt = { plan: null, dose: null, planFile: '', doseFile: '', beamNo: null };
let scan = null;
// кривая СП файлом (с 0.93.1): { name, curves, note } — плоскость Monaco .4, файл сканера или таблица
let tpsFile = null;
let shownCheck = '';

const cm1 = (mm) => fmt(mm / 10, Math.abs(mm / 10 - Math.round(mm / 10)) < 1e-9 ? 0 : 1);
const fieldText = (f) => (Array.isArray(f) && fin(f[0]) ? `${fmt(f[0], f[0] % 1 ? 1 : 0)}×${fmt(f[1] ?? f[0], (f[1] ?? f[0]) % 1 ? 1 : 0)} ${L('см', 'cm')}` : '—');
const axisName = (a) => (a === 'pdd' ? L('PDD по оси', 'PDD on the axis') : `${L('профиль', 'profile')} ${profileAxisText(a)}`);
const profKeyText = (key) => {
  const { axis, depthMm, fieldCm, wedge, ssdCm } = parseProfileKey(key);
  return [profileAxisText(axis), `${L('глубина', 'depth')} ${fin(depthMm) ? `${cm1(depthMm)} ${L('см', 'cm')}` : '?'}`, fieldCm ? `${L('поле', 'field')} ${fieldText(fieldCm)}` : '', wedge ? `${L('клин', 'wedge')} ${wedge}°` : '', ssdCm != null ? `${L('РИП', 'SSD')} ${fmt(ssdCm, 0)} ${L('см', 'cm')}` : ''].filter(Boolean).join(', ');
};

function rtBeam() {
  const beams = planBeams(rt.plan);
  return beams.find((b) => b.number === rt.beamNo) ?? beams[0] ?? null;
}

/** Измеренные кривые для сравнения: базы пучка листа «PDD и профили» и кривые загруженного файла сканера. */
function measList(j, c) {
  const out = [];
  const beamId = c.beam?.beam.id;
  if (beamId) {
    for (const [key, b] of Object.entries(depthBasesOf(j, beamId))) {
      const k = parsePddKey(key);
      out.push({ id: `b:${key}`, src: 'base', axis: 'pdd', depthMm: null, points: unpackCurve(b.curve), ssdCm: k.ssdCm, fieldCm: k.fieldCm, base: { kind: 'pdd', key, date: b.date }, label: `${L('база', 'baseline')} PDD: ${pddKeyText(key)} (${fmtDate(b.date)})` });
    }
    for (const [key, b] of Object.entries(profileBasesOf(j, beamId))) {
      const k = parseProfileKey(key);
      if (k.axis !== 'x' && k.axis !== 'y') continue;
      out.push({ id: `b:${key}`, src: 'base', axis: k.axis, depthMm: k.depthMm, points: unpackCurve(b.curve), ssdCm: k.ssdCm, fieldCm: k.fieldCm, base: { kind: 'profile', key, date: b.date }, label: `${L('база', 'baseline')}: ${profKeyText(key)} (${fmtDate(b.date)})` });
    }
  }
  for (const x of scan?.list ?? []) out.push(x);
  return out;
}

/** Кривая, совпадающая с планом по РИП и полю (±0,5 см), — по умолчанию. */
function pickMeas(list, beam) {
  const cur = list.find((x) => x.id === draft.cMeas);
  if (cur) return cur;
  const near = (a, b) => fin(a) && fin(b) && Math.abs(a - b) <= 0.5;
  const match = (x) => beam && near(x.ssdCm, beam.ssdCm) && near(x.fieldCm?.[0], beam.fieldCm?.[0]) && near(x.fieldCm?.[1], beam.fieldCm?.[1]);
  const best = list.find((x) => x.src === 'file' && match(x)) ?? list.find((x) => match(x)) ?? list.find((x) => x.src === 'file') ?? list[0] ?? null;
  draft.cMeas = best?.id ?? '';
  return best;
}

function normOf(m, c) {
  const electron = c.beam?.kind === 'electron';
  const mode = draft.cNormMode || (m.axis === 'pdd' && electron ? 'max' : 'at');
  const at = parseNumber(draft.cNormAt);
  return { mode, at: fin(at) ? at * 10 : m.axis === 'pdd' ? 100 : 0 };
}

const fileMode = () => draft.cCalcSrc === 'file' || draft.cCalcSrc === 'stored';
/** Подпись ключа кривой СП (как у баз листа «PDD и профили»). */
const tpsKeyText = (r) => (r.axis === 'pdd' ? `PDD: ${pddKeyText(r.key)}` : profKeyText(r.key));
/** Кривые СП для сравнения: из файла или сохранённые у системы для выбранного алгоритма и пучка. */
function calcCurves(j, c) {
  if (draft.cCalcSrc === 'stored') {
    return tpsCurvesOf(j, c.tps?.id, c.alg?.id, c.beam?.beam.id).map((r) => ({ id: `s:${r.id}`, axis: r.axis, depthMm: r.depthMm, points: unpackGy(r.curve), label: `${tpsKeyText(r)} · ${r.version ? `${L('версия', 'version')} ${r.version}` : L('версия не указана', 'version not given')} · ${fmtDate(r.date)}`, stored: r }));
  }
  return tpsFile?.curves ?? [];
}
/** Кривая СП для измеренной кривой m: выбранная или первая с той же линией. */
function fileCurve(list, m) {
  return list.find((x) => x.id === draft.cCalc) ?? list.find((x) => x.axis === m?.axis) ?? list.find((x) => !x.axis) ?? list[0] ?? null;
}
const lineText = (a) => (a === 'pdd' ? 'PDD' : a === 'x' ? L('поперёк (X)', 'crossline (X)') : L('вдоль (Y)', 'inline (Y)'));

function curvesNow(j, c) {
  if (fileMode()) {
    const list = calcCurves(j, c);
    if (!list.length || !c.test) return null;
    const m = pickMeas(measList(j, c), null);
    if (!m) return null;
    const cc = fileCurve(list, m);
    if (!cc) return null;
    if (cc.axis && cc.axis !== 'pdd' && fin(cc.depthMm) && fin(m.depthMm) && Math.abs(cc.depthMm - m.depthMm) > 1) return { m, cc, error: L(`Кривая СП — на глубине ${cm1(cc.depthMm)} см, измерение — на ${cm1(m.depthMm)} см.`, `The TPS curve is at ${cm1(cc.depthMm)} cm depth, the measurement at ${cm1(m.depthMm)} cm.`) };
    if (cc.axis && cc.axis !== m.axis) return { m, cc, error: L(`Кривая СП — ${lineText(cc.axis)}, измерение — ${lineText(m.axis)}: выберите кривые одной линии.`, `The TPS curve is ${lineText(cc.axis)}, the measurement is ${lineText(m.axis)}: choose curves of the same line.`) };
    const fff = c.beam?.kind === 'photon' && !!c.beam.beam.form?.meta_fff;
    const res = compareTpsCurve(c.test.id, cc.points, m.points, { axis: m.axis, norm: normOf(m, c), tol: draft.tol, high: draft.cHigh, fff });
    return { m, cc, beam: null, fff, res };
  }
  const beam = rtBeam();
  if (!rt.plan || !rt.dose || !beam || !c.test) return null;
  const list = measList(j, c);
  const m = pickMeas(list, beam);
  if (!m) return null;
  const calc = tpsCurve(rt.dose, beam, rt.plan.patientPosition, { axis: m.axis, depthMm: m.depthMm ?? 100 });
  if (calc.error) return { m, error: calc.error };
  const fff = c.beam?.kind === 'photon' && (!!c.beam.beam.form?.meta_fff || !!beam.fff);
  const res = compareTpsCurve(c.test.id, calc.points, m.points, { axis: m.axis, norm: normOf(m, c), tol: draft.tol, high: draft.cHigh, fff });
  return { m, beam, fff, res };
}

function srcSelectHtml() {
  return `<div class="field span-2"><label for="tps_csrc">${esc(L('Откуда расчёт', 'Calculation source'))}</label><select id="tps_csrc" data-c="cCalcSrc">${opt('rt', L('RT Plan и RT Dose (DICOM)', 'RT Plan and RT Dose (DICOM)'), draft.cCalcSrc)}${opt('stored', L('кривая СП, сохранённая у системы', 'TPS curve stored with the system'), draft.cCalcSrc)}${opt('file', L('кривая СП файлом: плоскость Monaco .4, таблица, формат сканера', 'TPS curve file: Monaco .4 plane, table, scanner format'), draft.cCalcSrc)}</select></div>`;
}

/** Сохранить расчёт у системы: PDD по оси и профили X и Y на глубине. */
function saveHtml(j, c, beam) {
  const m = pickMeas(measList(j, c), beam);
  const depth = parseNumber(draft.cSaveDepth);
  const d = fin(depth) ? depth : m && m.axis !== 'pdd' && fin(m.depthMm) ? m.depthMm / 10 : 10;
  const n = tpsCurvesOf(j, c.tps?.id, c.alg?.id, c.beam?.beam.id).length;
  return `<h3 class="tps-h3"><span${tpsTip('tpscurve')}>${esc(L('Кривые СП — в систему планирования', 'TPS curves to the planning system'))}</span></h3>
    <div class="grid"><div class="field"><label for="tps_sd">${esc(L('Глубина профилей, см', 'Profile depth, cm'))}</label><input type="text" class="num" inputmode="decimal" id="tps_sd" data-c="cSaveDepth" value="${esc(draft.cSaveDepth || fmt(d, 1))}"></div></div>
    <div class="actions"><button type="button" data-tps-act="save-tps" data-depth="${esc(String(d))}">${esc(L('Сохранить кривые СП: PDD и профили X, Y', 'Save TPS curves: PDD and X, Y profiles'))}</button>${n ? ` <small class="muted">${esc(L(`у этого алгоритма и пучка сохранено: ${n}`, `stored for this algorithm and beam: ${n}`))}</small>` : ''}</div>
    <p class="sub-hint">${esc(L('Кривые хранятся у системы, алгоритма и пучка отдельно от баз ускорителя листа «PDD и профили»; своя на каждую версию системы — после обновления новую версию можно сравнить с прежней.', 'The curves are stored with the system, algorithm and beam, separately from the linac baselines of the “PDD and profiles” sheet; one per system version, so a new version can be compared with the previous one after an upgrade.'))}</p>`;
}

function tpsFileCardHtml(j, c) {
  const stored = draft.cCalcSrc === 'stored';
  const src = srcSelectHtml();
  const list = calcCurves(j, c);
  const cur = fileCurve(list, pickMeas(measList(j, c), null))?.id;
  const sel = list.length ? `<div class="field span-2"><label for="tps_ccurve">${esc(L('Кривая СП', 'TPS curve'))}</label><select id="tps_ccurve" data-c="cCalc">${list.map((x) => opt(x.id, x.label, cur)).join('')}</select></div>` : '';
  return `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Расчёт системы планирования', 'Planning system calculation'))}</h2>
    <div class="grid">${src}${stored ? '' : `<div class="field span-2"><label for="tps_cfile">${esc(L('Файл кривой СП', 'TPS curve file'))}</label><input type="file" id="tps_cfile" data-tps-file="tpsfile"></div>`}${sel}</div>
    ${stored && !list.length ? `<p class="sub-hint">${esc(L('У этого алгоритма и пучка сохранённых кривых СП нет: загрузите RT Plan и RT Dose и нажмите «Сохранить кривые СП».', 'This algorithm and beam have no stored TPS curves: load RT Plan and RT Dose and press “Save TPS curves”.'))}</p>` : ''}
    ${!stored && tpsFile ? `<p class="tps-files"><small>${esc(L(`Файл: ${tpsFile.name}, кривых: ${list.length}.`, `File: ${tpsFile.name}, curves: ${list.length}.`))} ${esc(tpsFile.note || '')}</small></p>${whoseHtml(j, c, { calcId: tpsFile.calcId, names: [tpsFile.name] })}` : ''}
    <p class="sub-hint">${esc(L('Кривая СП сравнивается с выбранной ниже измеренной кривой по той же линии; у таблицы «положение; доза» линия не указана — она берётся от измерения. Дозу на МЕ для 5.1 и 8.1 даёт только RT Dose.', 'The TPS curve is compared with the measured curve selected below along the same line; a “position; dose” table has no line, so the measurement line is used. Dose per MU for 5.1 and 8.1 comes only from RT Dose.'))}</p></section>`;
}

/** Название плана и программа из DICOM — рядом с выбором алгоритма (алгоритм в файле не записан). */
function planRowsHtml() {
  const p = rt.plan;
  const src = rt.dose?.model || rt.dose?.software ? rt.dose : p;
  const name = [p?.label, p?.name && p.name !== p.label ? p.name : ''].filter(Boolean).join(' · ');
  const who = [src?.manufacturer, src?.model, src?.software].filter(Boolean).join(' ');
  return `${name ? `<tr><th>${esc(L('План', 'Plan'))}</th><td>${esc(name)}</td></tr>` : ''}${who ? `<tr><th>${esc(L('Программа', 'Software'))}</th><td>${esc(who)} <small class="muted">${esc(L('— алгоритм расчёта в DICOM не записывается: его выбираете вы в шаге 1', '— the calculation algorithm is not stored in DICOM: you select it in step 1'))}</small></td></tr>` : ''}`;
}

/**
 * Чей это расчёт: ошибка, если тот же RT Dose или файл уже у другого алгоритма системы; предупреждения — алгоритм
 * в названии плана или файла и программа и версия из DICOM против карточки системы.
 */
function whoseHtml(j, c, { calcId, names = [], src = null }) {
  if (!c.tps || !c.alg) return '';
  const conflict = calcConflict(j, c.tps.id, c.alg.id, calcId);
  const warns = [algorithmNameWarning(c.alg, ...names), ...systemWarnings(c.tps, src)].filter(Boolean);
  return `${conflict ? `<p class="jlink-st error tps-whose">${esc(conflict.error)}</p>` : ''}${warns.map((t) => `<p class="jlink-st warn tps-whose">${esc(t)}</p>`).join('')}`;
}

function rtCardHtml(j, c) {
  if (fileMode()) return tpsFileCardHtml(j, c);
  const beam = rtBeam();
  const beams = planBeams(rt.plan);
  const files = `${srcSelectHtml()}<div class="field span-2"><label for="tps_rt">${esc(L('Файлы RT Plan и RT Dose (.dcm)', 'RT Plan and RT Dose files (.dcm)'))}</label><input type="file" id="tps_rt" data-tps-file="rt" accept=".dcm,application/dicom" multiple></div>`;
  const loaded = [rt.planFile ? `RT Plan: ${rt.planFile}` : L('RT Plan не загружен', 'RT Plan not loaded'), rt.doseFile ? `RT Dose: ${rt.doseFile}` : L('RT Dose не загружен', 'RT Dose not loaded')].join(' · ');
  let info = '';
  if (rt.plan && beam) {
    const pc = pairCheck(rt.plan, rt.dose, beam.number);
    const kindWarn = c.beam && beam.kind !== c.beam.kind ? L(`Пучок плана — ${beam.kind === 'electron' ? 'электроны' : 'фотоны'}, а выбран пучок журнала другого вида.`, `The plan beam is ${beam.kind === 'electron' ? 'electrons' : 'photons'}, but a journal beam of another type is selected.`) : '';
    const di = rt.dose ? doseInfo(rt.dose) : null;
    info = `${beams.length > 1 ? `<div class="grid"><div class="field span-2"><label for="tps_rtbeam">${esc(L('Пучок плана', 'Plan beam'))}</label><select id="tps_rtbeam" data-c="beamNo">${beams.map((b) => opt(b.number, `№ ${b.number} ${b.name}`, beam.number)).join('')}</select></div></div>` : ''}
      <table class="factors tps-plan"><tbody>
        <tr><th>${esc(L('Пучок', 'Beam'))}</th><td>${esc(`${fmt(beam.energy, 0)} ${beam.kind === 'electron' ? L('МэВ', 'MeV') : L('МВ', 'MV')}${beam.fff ? ` ${L('БВФ', 'FFF')}` : ''}`)}, ${esc(L('поле', 'field'))} ${esc(fieldText(beam.fieldCm))}${beam.applicator ? `, ${esc(L('аппликатор', 'applicator'))} ${esc(beam.applicator)}` : ''}, ${esc(L('РИП', 'SSD'))} ${esc(fin(beam.ssdCm) ? `${fmt(beam.ssdCm, 1)} ${L('см', 'cm')}` : '—')}, ${esc(fin(beam.mu) ? `${fmt(beam.mu, 1)} ${L('МЕ', 'MU')}` : '')}${rt.plan.fractions > 1 ? esc(L(`, фракций ${rt.plan.fractions}`, `, ${rt.plan.fractions} fractions`)) : ''}</td></tr>
        ${planRowsHtml()}
        ${di ? `<tr><th>RT Dose</th><td>${esc(L(`сетка ${fmt(di.dx, 1)} × ${fmt(di.dy, 1)} × ${fmt(di.dz, 1)} мм, ${di.cols}×${di.rows}×${di.frames}, максимум ${fmt(di.max, 3)} ${di.units === 'GY' ? 'Гр' : di.units}`, `grid ${fmt(di.dx, 1)} × ${fmt(di.dy, 1)} × ${fmt(di.dz, 1)} mm, ${di.cols}×${di.rows}×${di.frames}, maximum ${fmt(di.max, 3)} ${di.units === 'GY' ? 'Gy' : di.units}`))}</td></tr>` : ''}
      </tbody></table>
      ${[beam.geomError, ...pc.errors].filter(Boolean).map((t) => `<p class="jlink-st error">${esc(t)}</p>`).join('')}
      ${[...pc.warnings, kindWarn].filter(Boolean).map((t) => `<p class="jlink-st warn">${esc(t)}</p>`).join('')}
      ${whoseHtml(j, c, { calcId: rt.dose?.uid, names: [rt.plan.label, rt.plan.name, rt.planFile, rt.doseFile], src: rt.dose ?? rt.plan })}`;
  }
  const mu = rt.plan && rt.dose && beam && !beam.geomError ? muHtml(j, c, beam) + saveHtml(j, c, beam) : '';
  return `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Расчёт системы планирования', 'Planning system calculation'))}</h2>
    <p class="sub-hint">${esc(L('Рассчитайте в системе поле на водном фантоме (гантри 0°, стол 0°, положение HFS) и выгрузите RT Plan и RT Dose. Файлы читаются только в этой вкладке браузера и никуда не отправляются; данные пациента из них не читаются.', 'Calculate the field on a water phantom in the system (gantry 0°, couch 0°, HFS position) and export RT Plan and RT Dose. The files are read only in this browser tab and are not sent anywhere; no patient data are read from them.'))}</p>
    <div class="grid">${files}</div><p class="tps-files"><small>${esc(loaded)}</small></p>${info}${mu}</section>`;
}

/** Доза на МЕ из RT Dose — для тестов 5.1 и 8.1 листа «Сравнение в точках». */
function muHtml(j, c, beam) {
  const electron = beam.kind === 'electron';
  let depth = parseNumber(draft.cMuDepth);
  if (!fin(depth)) {
    const pdd = electron ? tpsCurve(rt.dose, beam, rt.plan.patientPosition, { axis: 'pdd' }) : null;
    depth = electron ? (fin(depthOfMax(pdd?.points)) ? depthOfMax(pdd.points) / 10 : 2) : 10;
  }
  const r = dosePerMu(rt.dose, rt.plan, beam, depth * 10);
  const test = electron ? '8.1' : '5.1';
  const val = r.error ? `<span class="st-out">${esc(r.error)}</span>` : `<b>${esc(fmt(r.cGyPerMu, 4))}</b> ${esc(L('сГр/МЕ', 'cGy/MU'))} <small class="muted">(${esc(L(`D = ${fmt(r.gy, 4)} Гр, ${fmt(r.mu, 1)} МЕ${r.fractions > 1 ? `, фракций ${r.fractions}` : ''}`, `D = ${fmt(r.gy, 4)} Gy, ${fmt(r.mu, 1)} MU${r.fractions > 1 ? `, ${r.fractions} fractions` : ''}`))})</small>`;
  return `<h3 class="tps-h3"><span${tpsTip('rtmu')}>${esc(L(`Доза на МЕ на оси — для теста ${test}`, `Dose per MU on the axis — for test ${test}`))}</span></h3>
    <div class="grid"><div class="field"><label for="tps_mud">${esc(L('Глубина, см', 'Depth, cm'))}</label><input type="text" class="num" inputmode="decimal" id="tps_mud" data-c="cMuDepth" value="${esc(draft.cMuDepth || fmt(depth, 1))}"></div>
    <div class="field span-2"><span class="tps-mu">${val}</span></div></div>
    ${r.error ? '' : `<div class="actions"><button type="button" data-tps-act="to51" data-test="${test}" data-v="${esc(String(r.cGyPerMu))}" data-depth="${esc(String(depth))}">${esc(L(`Перенести в тест ${test}`, `Transfer to test ${test}`))} →</button></div>`}
    <p class="sub-hint">${esc(L('План должен быть в условиях калибровки пучка (РИП или РИО, поле, глубина), МЕ — как в плане. Доза плана делится на число фракций.', 'The plan must be in the beam calibration conditions (SSD or SAD, field, depth), MU as in the plan. The plan dose is divided by the number of fractions.'))}</p>`;
}

function measCardHtml(j, c) {
  const list = measList(j, c);
  const m = pickMeas(list, rtBeam());
  const sel = list.length
    ? `<div class="field span-2"><label for="tps_meas">${esc(L('Измеренная кривая', 'Measured curve'))}</label><select id="tps_meas" data-c="cMeas">${list.map((x) => opt(x.id, x.label, m?.id)).join('')}</select></div>`
    : `<p class="sub-hint">${esc(L('Базовых кривых у этого пучка нет: загрузите файл сканера или поставьте базу на листе «PDD и профили» вкладки пучка.', 'This beam has no baseline curves: load a scanner file or set a baseline on the “PDD and profiles” sheet of the beam tab.'))}</p>`;
  const beam = rtBeam();
  const diff = m && beam && ((fin(m.ssdCm) && fin(beam.ssdCm) && Math.abs(m.ssdCm - beam.ssdCm) > 0.5) || (fin(m.fieldCm?.[0]) && Array.isArray(beam.fieldCm) && fin(beam.fieldCm[0]) && (Math.abs(m.fieldCm[0] - beam.fieldCm[0]) > 0.5 || Math.abs(m.fieldCm[1] - beam.fieldCm[1]) > 0.5)));
  return `<section class="start-card plates-card"><h2><span class="step-no">3</span> ${esc(L('Измерение', 'Measurement'))}</h2>
    <div class="grid">${sel}<div class="field span-2"><label for="tps_scan">${esc(L('Или файл сканера (MCC, SNCTXT, .sncxml, ASC, таблица)', 'Or a scanner file (MCC, SNCTXT, .sncxml, ASC, table)'))}</label><input type="file" id="tps_scan" data-tps-file="scan"></div></div>
    ${scan ? `<p class="tps-files"><small>${esc(L(`Файл сканера: ${scan.name}, кривых: ${scan.list.length}`, `Scanner file: ${scan.name}, curves: ${scan.list.length}`))}</small></p>` : ''}
    ${m ? `<p class="sub-hint">${esc(L(`Сравнивается: ${axisName(m.axis)}${m.axis !== 'pdd' ? ` на глубине ${cm1(m.depthMm)} см` : ''}. ${fileMode() ? 'Расчёт — кривая СП той же линии.' : 'Расчёт берётся по той же линии из RT Dose.'}`, `Compared: ${axisName(m.axis)}${m.axis !== 'pdd' ? ` at ${cm1(m.depthMm)} cm depth` : ''}. ${fileMode() ? 'The calculation is the TPS curve of the same line.' : 'The calculation is taken along the same line from the RT Dose.'}`))}</p>` : ''}
    ${diff ? `<p class="jlink-st warn">${esc(L('РИП или поле измеренной кривой не совпадают с планом.', 'The SSD or field of the measured curve differ from the plan.'))}</p>` : ''}</section>`;
}

function curveSummaryHtml(res) {
  const rows = res.regions
    .map((g) => `<tr><td>${esc(REGIONS[g.region].name())}</td><td class="v">${g.n}</td><td class="v">${esc(fin(g.mean) ? devText(g.mean, g.region) : '—')}</td><td class="v">${esc(g.n > 1 && fin(g.sd) ? fmt(g.sd, 2) : '—')}</td><td class="v"><span class="${g.deltaOk === false ? 'st-out' : g.deltaOk ? 'st-ok' : ''}">${esc(fin(g.delta) ? fmt(g.delta, 2) : '—')}</span></td><td class="v">${esc(fin(g.maxAbs) ? fmt(g.maxAbs, 2) : '∞')}</td><td class="v">${esc(tolText(g.tol, g.region))}</td><td class="v">${g.nOut ? `<span class="st-out">${g.nOut}</span>` : '0'}</td><td class="v">${esc(fin(g.passPct) ? `${fmt(g.passPct, 1)} %` : '—')}</td></tr>`)
    .join('');
  const skipped = Object.entries(res.skipped ?? {}).map(([k, n]) => `${SKIP_REASONS[k]?.() ?? k} — ${n}`).join('; ');
  return `<div class="table-wrap"><table class="factors tps-sum"><thead><tr><th>${esc(L('Область', 'Region'))}</th><th class="v"><span class="nocase">n</span></th><th class="v">${esc(L('Среднее', 'Mean'))} <span class="nocase">δ</span></th><th class="v"><span class="nocase">SD</span></th><th class="v"><span class="nocase"${tpsTip('delta')}>Δ</span></th><th class="v">${esc(L('Наиб.', 'Max'))} <span class="nocase">|δ|</span></th><th class="v">${esc(L('Допуск', 'Tolerance'))}</th><th class="v">${esc(L('Вне допуска', 'Out'))}</th><th class="v">${esc(L('Прошло', 'Passed'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="tps-result">${esc(L('Итог по кривой', 'Curve result'))}: ${chip(res.status)}${res.status === 'out' && res.regions.every((g) => g.deltaOk !== false) ? ` <small>${esc(L('Δ по TRS-430 в допуске — решение за физиком.', 'Δ per TRS-430 is within tolerance: the physicist decides.'))}</small>` : ''}</p>
    ${skipped ? `<p class="sub-hint">${esc(L('Не оценивались', 'Not evaluated'))}: ${esc(skipped)}.</p>` : ''}`;
}

function cmpCardHtml(j, c, now) {
  const t = c.test;
  const photonHigh = t.regions.high1 !== undefined && t.regions.highN !== undefined;
  const m = now?.m;
  const norm = m ? normOf(m, c) : null;
  const opts = m
    ? `<div class="grid">
      <div class="field"><label for="tps_nm"><span${tpsTip('cnorm')}>${esc(L('Нормировка обеих кривых', 'Normalization of both curves'))}</span></label><select id="tps_nm" data-c="cNormMode">${opt('at', m.axis === 'pdd' ? L('на глубине', 'at depth') : L('в точке', 'at a point'), norm.mode)}${opt('max', L('на максимум', 'to maximum'), norm.mode)}</select></div>
      ${norm.mode === 'at' ? `<div class="field"><label for="tps_na">${esc(m.axis === 'pdd' ? L('Глубина нормировки, см', 'Normalization depth, cm') : L('Расстояние от оси, см', 'Distance from the axis, cm'))}</label><input type="text" class="num" inputmode="decimal" id="tps_na" data-c="cNormAt" value="${esc(draft.cNormAt || fmt(norm.at / 10, 1))}"></div>` : ''}
      ${photonHigh ? `<div class="field span-2"><label for="tps_hi">${esc(L('Условия поля относительно опорных', 'Field conditions relative to reference'))}</label><select id="tps_hi" data-c="cHigh">${opt('high1', L('изменён один параметр — 2 %', 'one parameter changed — 2%'), draft.cHigh)}${opt('highN', L('изменено несколько (например, вне оси с клином) — 5 %', 'several changed (e.g. off-axis with a wedge) — 5%'), draft.cHigh)}</select></div>` : ''}
    </div>`
    : '';
  let body = '';
  if (fileMode() ? !calcCurves(j, c).length : !rt.plan || !rt.dose) body = `<p class="sub-hint">${esc(draft.cCalcSrc === 'stored' ? L('Выберите кривую СП, сохранённую у системы.', 'Select a TPS curve stored with the system.') : fileMode() ? L('Загрузите файл кривой СП.', 'Load the TPS curve file.') : L('Загрузите RT Plan и RT Dose.', 'Load the RT Plan and RT Dose.'))}</p>`;
  else if (!m) body = `<p class="sub-hint">${esc(L('Выберите измеренную кривую.', 'Select a measured curve.'))}</p>`;
  else if (now.error || now.res?.error) body = `<p class="jlink-st error">${esc(now.error || now.res.error)}</p>`;
  else body = `<div class="tps-charts"><div class="chart-box" id="tps-cchart"></div><div class="chart-legend" id="tps-cchart-legend"></div><div class="chart-box" id="tps-cdiff"></div></div>${curveSummaryHtml(now.res)}`;
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> ${esc(L('Сравнение по областям', 'Comparison by regions'))}</h2>
    ${opts}${tolFieldsHtml(t, { noNorm: true })}${body}
    <p class="sub-hint">${esc(L('Области — по MPPG 5.b, табл. 6 и разд. 8.2: высокая доза (внутри 90 % «плеча» профиля, PDD за максимумом) — от локальной дозы; полутень (90–20 %) — расстояние до совпадения; хвост до 5 см за краем поля — от максимальной дозы в поле. Область нарастания PDD не оценивается: MPPG 5.b допуска для неё не даёт.', 'Regions follow MPPG 5.b, Table 6 and Sec. 8.2: high dose (inside the 90% profile shoulder, PDD beyond the maximum) relative to the local dose; penumbra (90–20%) as distance to agreement; tail up to 5 cm outside the field relative to the maximum field dose. The PDD buildup region is not evaluated: MPPG 5.b gives no tolerance for it.'))} <small class="src">${esc(t.ref())}; IAEA TRS-430, ${esc(L('табл. 18', 'Table 18'))}</small></p></section>`;
}

function shownCheckHtml(j, c) {
  const x = (j.tpsChecks ?? []).find((k) => k.id === shownCheck && k.curve);
  if (!x) return '';
  const g = x.curve;
  const src = `${g.source?.kind === 'base' ? L('база пучка', 'beam baseline') : L('файл сканера', 'scanner file')}${g.source?.text ? `: ${g.source.text}` : ''}`;
  const plan = g.plan ? [fin(g.plan.energy) ? `${fmt(g.plan.energy, 0)} ${testOf(x.test)?.kind === 'electron' ? L('МэВ', 'MeV') : L('МВ', 'MV')}` : '', g.plan.fieldCm ? fieldText(g.plan.fieldCm) : '', fin(g.plan.ssdCm) ? `${L('РИП', 'SSD')} ${fmt(g.plan.ssdCm, 1)}` : '', fin(g.plan.mu) ? `${fmt(g.plan.mu, 0)} ${L('МЕ', 'MU')}` : ''].filter(Boolean).join(', ') : '';
  const rows = (x.rows ?? []).map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(REGIONS[r.region]?.name() ?? '')}</td><td class="v">${esc(fin(r.calc) ? fmt(r.calc, 2) : '—')}</td><td class="v">${esc(fin(r.meas) ? fmt(r.meas, 2) : '—')}</td><td class="v">${esc(fin(r.dev) ? devText(r.dev, r.region) : '∞')}</td></tr>`).join('');
  return `<section class="start-card plates-card tps-shown"><h2>${esc(L(`Записанная проверка ${x.test} от ${fmtDate(x.date)}`, `Recorded check ${x.test} of ${fmtDate(x.date)}`))} ${chip(checkStatus(x))}</h2>
    <p class="sub-hint">${esc(`${axisName(g.axis)}${g.axis !== 'pdd' && fin(g.depthMm) ? `, ${L('глубина', 'depth')} ${cm1(g.depthMm)} ${L('см', 'cm')}` : ''}; ${L('расчёт', 'calculation')} — ${g.calc?.kind === 'file' ? g.calc.text : 'RT Dose'}; ${L('измерение', 'measurement')} — ${src}${plan ? `; ${L('план', 'plan')}: ${plan}` : ''}; ${L('оценено точек', 'points evaluated')}: ${g.nPoints}`)}</p>
    ${curveSummaryHtml({ regions: (x.summary?.regions ?? []).map((r) => ({ ...r, deltaOk: fin(r.tol) && fin(r.delta) ? r.delta <= r.tol + 1e-9 : null })), status: x.summary?.status ?? 'none', skipped: g.skipped })}
    ${rows ? `<div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Точка', 'Point'))}</th><th>${esc(L('Область', 'Region'))}</th><th class="v">${esc(L('Расчёт, %', 'Calculation, %'))}</th><th class="v">${esc(L('Измерение, %', 'Measurement, %'))}</th><th class="v"><span class="nocase">δ</span></th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    ${x.notes ? `<p>${esc(x.notes)}</p>` : ''}
    <div class="actions"><button type="button" data-tps-act="shown-close">${esc(L('Закрыть', 'Close'))}</button></div></section>`;
}

function curvesHtml(j) {
  const c = current(j, { curves: true });
  const need = needSystemHtml(j, c);
  const sel = `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Что проверяется', 'What is checked'))}</h2><div class="grid">${selectorHtml(c, { withBeam: true, withTest: true })}</div>`;
  if (need || !c.test) return `${introHtml()}<div class="sc-layout">${sel}</section>${need}</div>`;
  const t = c.test;
  const head = `${sel}
    <p class="tps-test"><b>${esc(t.id)}</b> ${esc(t.title())}. ${esc(L('Допуск', 'Tolerance'))}: ${esc(Object.entries(t.regions).map(([r, v]) => `${REGIONS[r].name()} — ${tolText(v, r)}`).join('; '))}. <small class="src">${esc(t.ref())}</small></p>
    ${howHtml(t)}
    <div class="grid">
      <div class="field"><label for="tps_date">${esc(L('Дата проверки', 'Check date'))}</label><input type="date" id="tps_date" data-d="date" value="${esc(draft.date || today())}"></div>
      <div class="field span-2"><label for="tps_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="tps_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
      <div class="field span-2"><label for="tps_cond">${esc(L('Условия (поле, РИП, фантом, детектор)', 'Conditions (field, SSD, phantom, detector)'))}</label><input type="text" id="tps_cond" data-d="conditions" value="${esc(draft.conditions)}"></div>
    </div></section>`;
  const now = curvesNow(j, c);
  const verdict = `<section class="start-card plates-card"><h2><span class="step-no">5</span> <span${tpsTip('verdict')}>${esc(L('Итог и запись в журнал', 'Result and journal record'))}</span></h2>
    <div class="grid">
      <div class="field span-2"><label for="tps_verdict">${esc(L('Решение физика', 'Physicist decision'))}</label><select id="tps_verdict" data-d="verdict">${opt('', L('по допуску (автоматически)', 'by tolerance (automatic)'), draft.verdict)}${opt('accept', L('принято', 'accepted'), draft.verdict)}${opt('reject', L('не принято', 'not accepted'), draft.verdict)}</select></div>
      <div class="field span-2"><label for="tps_notes">${esc(L('Примечание, основание решения', 'Notes, reason for the decision'))}</label><input type="text" id="tps_notes" data-d="notes" value="${esc(draft.notes)}"></div>
    </div>
    <div class="actions"><button type="button" class="primary" data-tps-act="record-curve"${now?.res && !now.res.error ? '' : ' disabled'}>${esc(L('Записать в журнал', 'Record to the journal'))}</button></div>
    <p class="sub-hint">${esc(L('В журнал записываются итог по областям, опорные точки и условия; сами кривые и файлы — нет.', 'The journal stores the result by regions, key points and conditions; the curves and files themselves are not stored.'))}</p></section>`;
  return `${introHtml()}<div class="sc-layout">${shownCheckHtml(j, c)}${head}${rtCardHtml(j, c)}${measCardHtml(j, c)}${cmpCardHtml(j, c, now)}${verdict}${checksHtml(j, c, 6)}</div>`;
}

function drawCurves() {
  if (sheet !== 'curves') return;
  const box = $('#tps-cchart');
  if (!box) return;
  const j = getJournal();
  const c = current(j, { curves: true });
  const now = curvesNow(j, c);
  const res = now?.res;
  if (!res || res.error) return;
  const pdd = now.m.axis === 'pdd';
  const toCm = (pts) => pts.map((p) => ({ x: p.x / 10, y: p.y }));
  const lim = pdd ? null : res.info?.edges ? [res.info.edges.left - TAIL_MM - 10, res.info.edges.right + TAIL_MM + 10] : null;
  const crop = (pts) => (lim ? pts.filter((p) => p.x >= lim[0] && p.x <= lim[1]) : pts);
  const calc = toCm(crop(res.calc));
  const meas = toCm(crop(res.meas));
  const near = (pts, x) => pts.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), pts[0]);
  const vl = pdd
    ? [{ x: res.info.dmax / 10, label: 'd_max' }]
    : [{ x: res.info.edges.left / 10, label: L('край', 'edge') }, { x: res.info.edges.right / 10, label: L('край', 'edge') }];
  scatterChart(box, {
    label: L('Расчёт СП и измерение', 'TPS calculation and measurement'),
    xLabel: pdd ? L('Глубина, см', 'Depth, cm') : L('Расстояние от оси, см', 'Distance from the axis, cm'),
    yLabel: L('Доза, % нормировки', 'Dose, % of normalization'),
    fmt,
    yInclude: [0, 100],
    aspect: 0.6,
    maxHeight: 400,
    vlines: vl,
    series: [{ cls: 's1', line: true, dashed: true, points: meas }, { cls: 's2', line: true, points: calc }],
    crosshair: (x) => {
      const pm = near(meas, x);
      const pc = near(calc, x);
      return { x: pm.x, head: `${fmt(pm.x, 2)} ${L('см', 'cm')}`, rows: [{ cls: 's1', y: pm.y, text: `${L('измерение', 'measurement')}: ${fmt(pm.y, 2)} %` }, { cls: 's2', y: pc.y, text: `${L('расчёт', 'calculation')}: ${fmt(pc.y, 2)} %` }] };
    },
  });
  $('#tps-cchart-legend').innerHTML = `<span class="item">${legendSwatch({ line: true, dashed: true, cls: 's1' })}<span>${esc(L('измерение', 'measurement'))}</span></span><span class="item">${legendSwatch({ line: true, cls: 's2' })}<span>${esc(L('расчёт СП', 'TPS calculation'))}</span></span>`;
  // отклонение по точкам в областях «% дозы»: локально или от дозы нормировки
  const dev = res.rows.filter((r) => REGIONS[r.region]?.how !== 'dta' && fin(r.dev)).map((r) => ({ x: r.x / 10, y: Math.max(-10, Math.min(10, r.dev)) }));
  const diffBox = $('#tps-cdiff');
  if (dev.length < 2) {
    diffBox.innerHTML = '';
    return;
  }
  const big = Math.max(...dev.map((p) => Math.abs(p.y)));
  const tl = Math.max(...res.regions.filter((g) => REGIONS[g.region]?.how !== 'dta' && fin(g.tol)).map((g) => g.tol), 0);
  const ylim = Math.max(big <= 2 ? 2 : big <= 5 ? 5 : 10, tl);
  const x0 = Math.min(...dev.map((p) => p.x));
  const x1 = Math.max(...dev.map((p) => p.x));
  scatterChart(diffBox, {
    label: L('Отклонение расчёта от измерения', 'Deviation of the calculation from the measurement'),
    xLabel: pdd ? L('Глубина, см', 'Depth, cm') : L('Расстояние от оси, см', 'Distance from the axis, cm'),
    yLabel: L('δ, %', 'δ, %'),
    fmt,
    yInclude: [-ylim, ylim],
    aspect: 0.36,
    minHeight: 180,
    series: [{ cls: 's2', points: dev }],
    lines: tl > 0 ? [{ cls: 'aux', a: tl, b: 0, x0, x1, dashed: true }, { cls: 'aux', a: -tl, b: 0, x0, x1, dashed: true }] : [],
    crosshair: (x) => {
      const p = near(dev, x);
      return { x: p.x, head: `${fmt(p.x, 2)} ${L('см', 'cm')}`, rows: [{ cls: 's2', y: p.y, text: `δ ${fmtSigned(p.y, 2)} %` }] };
    },
  });
}

function readRtFiles(files) {
  const list = [...(files ?? [])];
  if (!list.length) return;
  let left = list.length;
  const msgs = [];
  for (const f of list) {
    const reader = new FileReader();
    reader.onload = () => {
      const r = readDicomFile(new Uint8Array(reader.result));
      if (r.error) msgs.push(`${f.name}: ${r.error}`);
      else if (r.type === 'plan') {
        rt.plan = r.plan;
        rt.planFile = f.name;
        rt.beamNo = null;
      } else {
        rt.dose = r.dose;
        rt.doseFile = f.name;
      }
      if (--left === 0) {
        draft.cMuDepth = '';
        render();
        status(msgs.length ? msgs.join(' ') : L('Файлы прочитаны.', 'The files have been read.'));
      }
    };
    reader.onerror = () => {
      msgs.push(L(`${f.name}: не удалось прочитать.`, `${f.name}: could not be read.`));
      if (--left === 0) render();
    };
    reader.readAsArrayBuffer(f);
  }
}

function readScanFile(file, kind) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseMeasurement(String(reader.result ?? ''), file.name, { unit: 'mm', kind: 'pdd' });
    if (parsed.error) return status(parsed.error);
    const list = [
      ...pddCurves(parsed, kind).map((x) => ({ id: `f:${x.index}`, src: 'file', axis: 'pdd', depthMm: null, points: x.curve.points, ssdCm: x.curve.meta?.ssdCm, fieldCm: x.curve.meta?.fieldCm, label: `${L('файл', 'file')}: PDD, ${curveLabel(x.curve)}` })),
      ...profileCurves(parsed, kind).filter((x) => x.curve.kind === 'x' || x.curve.kind === 'y').map((x) => ({ id: `f:${x.index}`, src: 'file', axis: x.curve.kind, depthMm: x.curve.depthMm, points: x.curve.points, ssdCm: x.curve.meta?.ssdCm, fieldCm: x.curve.meta?.fieldCm, label: `${L('файл', 'file')}: ${profKeyText(x.key)}` })),
    ];
    if (!list.length) return status(L(`В файле «${file.name}» нет PDD и профилей поперёк или вдоль.`, `The file “${file.name}” has no PDD and no crossline or inline profiles.`));
    scan = { name: file.name, list };
    draft.cMeas = '';
    render();
    status(L(`Файл сканера «${file.name}»: кривых — ${list.length}.`, `Scanner file “${file.name}”: ${list.length} curves.`));
  };
  reader.onerror = () => status(L('Не удалось прочитать файл.', 'Could not read the file.'));
  reader.readAsText(file);
}

function readTpsCurveFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const r = tpsFileCurves(String(reader.result ?? ''), file.name);
    if (r.error) return status(r.error);
    tpsFile = { name: file.name, curves: r.curves, note: r.note, calcId: r.calcId };
    draft.cCalc = '';
    render();
    status(L(`Файл кривой СП «${file.name}»: кривых — ${r.curves.length}.`, `TPS curve file “${file.name}”: ${r.curves.length} curves.`));
  };
  reader.onerror = () => status(L('Не удалось прочитать файл.', 'Could not read the file.'));
  // плоскость Monaco — в однобайтовой кодировке (дата по-русски); числа и ключи — латиница
  reader.readAsText(file, 'windows-1251');
}

function saveTpsCurves(depthCm) {
  const j = getJournal();
  const c = current(j, { curves: true });
  const beam = rtBeam();
  if (!c.tps || !c.alg || !c.beam || !beam || !rt.dose) return;
  if (!(depthCm > 0)) return status(L('Укажите глубину профилей.', 'Enter the profile depth.'));
  const lines = [['pdd', null], ['x', depthCm * 10], ['y', depthCm * 10]];
  const inputs = [];
  for (const [axis, depthMm] of lines) {
    const cv = tpsCurve(rt.dose, beam, rt.plan.patientPosition, { axis, depthMm: depthMm ?? 100 });
    if (cv.error) return status(cv.error);
    inputs.push({ tpsId: c.tps.id, algId: c.alg.id, beamId: c.beam.beam.id, axis, depthMm, points: cv.points, plan: { energy: beam.energy, fieldCm: beam.fieldCm, ssdCm: beam.ssdCm, mu: beam.mu, fractions: rt.plan.fractions }, calcId: rt.dose.uid ?? '', software: rt.dose.software || rt.plan.software || '', date: draft.date || today(), staff: draft.staff });
  }
  const dry = structuredClone(j);
  for (const inp of inputs) {
    const r = saveTpsCurve(dry, inp);
    if (r.error) return status(r.error);
  }
  let replaced = 0;
  updateJournal((jj) => {
    for (const inp of inputs) if (saveTpsCurve(jj, inp).replaced) replaced++;
    return jj;
  }, 'tps');
  status(L(`Кривые СП сохранены у системы: PDD и профили на ${fmt(depthCm, 1)} см${replaced ? `; заменено прежних той же версии — ${replaced}` : ''}.`, `TPS curves stored with the system: PDD and profiles at ${fmt(depthCm, 1)} cm${replaced ? `; replaced earlier ones of the same version: ${replaced}` : ''}.`) + saved());
}

function recordCurve() {
  const j = getJournal();
  const c = current(j, { curves: true });
  const now = curvesNow(j, c);
  if (!now?.res || now.res.error) return status(now?.res?.error || now?.error || L('Нет сравнения для записи.', 'Nothing to record.'));
  const m = now.m;
  const calc = now.cc ? { points: now.cc.points } : tpsCurve(rt.dose, now.beam, rt.plan.patientPosition, { axis: m.axis, depthMm: m.depthMm ?? 100 });
  const input = {
    tpsId: draft.tpsId, algId: draft.algId, beamId: draft.beamId, test: draft.test, date: draft.date || today(), staff: draft.staff, notes: draft.notes, conditions: draft.conditions, verdict: draft.verdict, tol: draft.tol,
    calc: calc.points, meas: m.points, axis: m.axis, depthMm: m.depthMm, norm: normOf(m, c), high: draft.cHigh, fff: now.fff,
    source: { kind: m.src, text: m.src === 'file' ? `${scan?.name ?? ''}, ${m.label.replace(/^[^:]+:\s*/, '')}` : m.label.replace(/^[^:]+:\s*/, ''), base: m.base ?? null },
    plan: now.beam ? { energy: now.beam.energy, fieldCm: now.beam.fieldCm, ssdCm: now.beam.ssdCm, mu: now.beam.mu } : {},
    calcSource: now.cc
      ? { kind: 'file', text: now.cc.stored ? `${L('кривая СП системы', 'stored TPS curve')}: ${now.cc.label}` : `${tpsFile.name}, ${now.cc.label}`, id: now.cc.stored ? now.cc.stored.calcId : tpsFile?.calcId, software: now.cc.stored?.software ?? '' }
      : { kind: 'rtdose', text: '', id: rt.dose?.uid ?? '', software: rt.dose?.software || rt.plan?.software || '' },
  };
  const dry = recordTpsCurveCheck(structuredClone(j), input);
  if (dry.error) return status(dry.error);
  let res = null;
  updateJournal((jj) => {
    res = recordTpsCurveCheck(jj, input);
    return jj;
  }, 'tps');
  const st = checkStatus(res.record);
  status(L(`Проверка ${res.record.test} по кривой записана (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`, `Curve check ${res.record.test} recorded (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`) + (res.replaced ? L(' Запись за этот день заменена.', ' The record of this day was replaced.') : '') + saved());
}

/** Пересчитать δ и итог без перерисовки полей ввода. */
function updateCalc() {
  if (sheet !== 'points' && sheet !== 'plans') return;
  const j = getJournal();
  const c = current(j, { points: sheet === 'points', plans: sheet === 'plans' });
  const res = sheet === 'plans' ? planNow(c) : calcNow(c);
  if (!res) return;
  for (const tr of document.querySelectorAll('.tps-rows tbody tr[data-i]')) {
    const r = res.rows[Number(tr.dataset.i)];
    const dev = tr.querySelector('[data-out="dev"]');
    const tol = tr.querySelector('[data-out="tol"]');
    if (dev) dev.innerHTML = outCell(r);
    if (tol) tol.textContent = tolText(r?.tol, r?.region);
  }
  const sum = $('#tps-sum');
  if (sum) sum.innerHTML = sheet === 'plans' ? planSummaryHtml(res, c.test) : summaryHtml(res);
}

// ------------------------------------------------------------ лист «IMRT/VMAT» (тесты 7.3–7.5, с 0.94.0)
// Камера в точках (от предписанной дозы) и строки γ — вручную из отчёта любой системы (вариант А) или своя 3D-γ:
// RT Dose системы против измеренного объёма, выгруженного как RT Dose (вариант Б). Файлы — только в памяти страницы,
// в журнал идут итоги.
let g3 = { calc: null, calcFile: '', plan: null, planFile: '', meas: null, measFile: '', running: false, done: 0, total: 0, result: null };

const gammaRows = () => (Array.isArray(draft.gamma) ? draft.gamma : []);
const toBool = (v) => v === true || v === 'true' || v === '1';
function planNow(c) {
  if (!c.test || c.test.mode !== 'plan') return null;
  const gamma = gammaRows().map((g) => ({ ...g, dose: parseNumber(g.dose), dta: parseNumber(g.dta), threshold: parseNumber(g.threshold), pass: parseNumber(g.pass), local: toBool(g.local) }));
  return comparePlan(c.test.id, { rows: draft.rows, rx: draft.norm, tol: draft.tol, gamma });
}

/** Обновить итог строк γ и плана без перерисовки полей ввода. */
function updateGammaCells() {
  const j = getJournal();
  const c = current(j, { plans: true });
  for (const [i, g] of gammaRows().entries()) {
    const cell = document.querySelector(`[data-gst="${i}"]`);
    if (!cell) continue;
    const [cls, t] = (GAMMA_ST[gammaRow({ ...g, dose: parseNumber(g.dose), dta: parseNumber(g.dta), threshold: parseNumber(g.threshold), pass: parseNumber(g.pass), local: toBool(g.local) }).status] ?? GAMMA_ST.none)();
    cell.innerHTML = `<span class="${cls}">${esc(t)}</span>`;
  }
  const sum = $('#tps-sum');
  if (sum) sum.innerHTML = planSummaryHtml(planNow(c), c.test);
}

const GAMMA_ST = { pass: () => ['st-ok', L('> 95 %', '> 95%')], out: () => ['st-out', L('≤ 95 %', '≤ 95%')], info: () => ['', L('справочно', 'for reference')], none: () => ['', '—'] };
function gammaTableHtml(c, res) {
  const rows = gammaRows();
  const st = res?.error ? [] : rows.map((g) => gammaRow({ ...g, dose: parseNumber(g.dose), dta: parseNumber(g.dta), threshold: parseNumber(g.threshold), pass: parseNumber(g.pass), local: toBool(g.local) }));
  const body = rows
    .map((g, i) => {
      const [cls, t] = (GAMMA_ST[st[i]?.status] ?? GAMMA_ST.none)();
      const src = g.source === 'calc' ? L('своя 3D-γ', 'own 3D γ') : L('отчёт', 'report');
      return `<tr data-gi="${i}">
        <td class="v"><input type="text" class="tps-in num" inputmode="decimal" data-g="${i}" data-f="dose" value="${esc(g.dose ?? '')}" aria-label="${esc(L('Доза, %', 'Dose, %'))}"></td>
        <td class="v"><input type="text" class="tps-in num" inputmode="decimal" data-g="${i}" data-f="dta" value="${esc(g.dta ?? '')}" aria-label="DTA"></td>
        <td><select data-g="${i}" data-f="local" aria-label="${esc(L('Нормировка', 'Normalization'))}">${opt('', L('глобальная', 'global'), toBool(g.local) ? 'true' : '')}${opt('true', L('локальная', 'local'), toBool(g.local) ? 'true' : '')}</select></td>
        <td class="v"><input type="text" class="tps-in num" inputmode="decimal" data-g="${i}" data-f="threshold" value="${esc(g.threshold ?? '')}" aria-label="${esc(L('Порог, %', 'Threshold, %'))}"></td>
        <td class="v"><input type="text" class="tps-in num" inputmode="decimal" data-g="${i}" data-f="pass" value="${esc(g.pass ?? '')}" aria-label="${esc(L('Прошло, %', 'Passed, %'))}"></td>
        <td><small>${esc(src)}</small></td>
        <td class="v" data-gst="${i}"><span class="${cls}">${esc(t)}</span></td>
        <td><button type="button" class="link-btn" data-tps-g-del="${i}" aria-label="${esc(L('Удалить строку', 'Delete the row'))}">×</button></td></tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="factors tps-gamma"><thead><tr><th class="v">${esc(L('Доза, %', 'Dose, %'))}</th><th class="v"><span class="nocase">DTA</span>, ${esc(L('мм', 'mm'))}</th><th>${esc(L('Нормировка', 'Normalization'))}</th><th class="v">${esc(L('Порог, %', 'Threshold, %'))}</th><th class="v"><span${tpsTip('gamma')}>${esc(L('Прошло', 'Passed'))} <span class="nocase">γ ≤ 1</span>, %</span></th><th>${esc(L('Откуда', 'Source'))}</th><th class="v">${esc(L('Итог', 'Result'))}</th><th></th></tr></thead><tbody>${body || `<tr><td colspan="8" class="muted">${esc(L('Строк нет: добавьте строку и перенесите итог γ из отчёта.', 'No rows: add a row and copy the γ result from the report.'))}</td></tr>`}</tbody></table></div>`;
}

function planSummaryHtml(res, t) {
  if (!res) return '';
  if (res.error) return `<p class="jlink-st error">${esc(res.error)}</p>`;
  const pts = res.rows.some((r) => fin(r.dev)) ? summaryHtml({ ...res, status: res.meanOut ? 'out' : res.regions.some((g) => !fin(g.tol)) ? 'notol' : res.regions.some((g) => g.nOut) ? 'out' : 'pass', n: res.regions.reduce((a, g) => a + g.n, 0) }) : '';
  const mean = res.meanOut ? `<p class="jlink-st error">${esc(L('Среднее отклонение камеры в мишени больше допуска точки (MPPG 5.b, разд. 7.2, рек. 5: не больше 2 %, лучше < 1,5 %).', 'The mean chamber deviation in the target exceeds the point tolerance (MPPG 5.b, Sec. 7.2, rec. 5: at most 2%, preferably < 1.5%).'))}</p>` : '';
  const finals = res.gamma.filter((g) => g.final);
  const gline = t?.gamma
    ? finals.length
      ? L(`γ 3 %/2 мм (глобально, порог 10 %): ${finals.map((g) => `${fmt(g.pass, 1)} %`).join(', ')} — нужно больше 95 %.`, `γ 3%/2 mm (global, 10% threshold): ${finals.map((g) => `${fmt(g.pass, 1)}%`).join(', ')}; more than 95% is required.`)
      : L('Решающей строки γ (3 %/2 мм, глобально, порог 10 %) нет — итог по камере или решение физика.', 'No deciding γ row (3%/2 mm, global, 10% threshold): the result is by the chamber or the physicist’s decision.')
    : L('У сквозной проверки решает доза в мишени (5 % от предписанной); γ — справочно.', 'For the end-to-end test the target dose decides (5% of prescribed); γ is for reference.');
  return `${pts}${mean}<p class="sub-hint">${esc(gline)}</p><p class="tps-result">${esc(L('Итог плана', 'Plan result'))}: ${chip(res.status)}</p>`;
}

function g3ResultHtml() {
  const r = g3.result;
  if (g3.running) return `<p class="tps-result">${esc(L(`Считается γ: срез ${g3.done} из ${g3.total}…`, `Calculating γ: slice ${g3.done} of ${g3.total}…`))}</p>`;
  if (!r) return '';
  if (r.error) return `<p class="jlink-st error">${esc(r.error)}</p>`;
  const cr = r.criteria;
  const lv = r.levels.map((l) => `<tr><td>${esc(L(`≥ ${l.pct} % максимума`, `≥ ${l.pct}% of maximum`))}</td><td class="v">${l.n}</td><td class="v">${esc(fmt(l.passPct, 1))} %</td></tr>`).join('');
  const note = ratioNote(r);
  return `<p class="tps-result">γ ${esc(`${fmt(cr.dose, 1)} %/${fmt(cr.dta, 1)} ${L('мм', 'mm')}, ${cr.local ? L('локально', 'local') : L('глобально', 'global')}, ${L('порог', 'threshold')} ${fmt(cr.threshold, 0)} %`)}: <b>${esc(fmt(r.passPct, 1))} %</b> <small class="muted">${esc(L(`(${r.pass} из ${r.n} точек${r.outside ? `; вне сетки расчёта — ${r.outside}` : ''})`, `(${r.pass} of ${r.n} points${r.outside ? `; outside the calculation grid: ${r.outside}` : ''})`))}</small></p>
    <p class="sub-hint">${esc(L(`Максимум измерения ${fmt(r.refMax, 3)} Гр, расчёта ${fmt(r.evalMax, 3)} Гр; доза нормировки ${fmt(r.normGy, 3)} Гр. Измерение/расчёт выше 50 % максимума: медиана ${fmt(r.ratio.median, 3)} (5–95 %: ${fmt(r.ratio.p5, 3)}–${fmt(r.ratio.p95, 3)}).`, `Measurement maximum ${fmt(r.refMax, 3)} Gy, calculation ${fmt(r.evalMax, 3)} Gy; normalization dose ${fmt(r.normGy, 3)} Gy. Measurement/calculation above 50% of maximum: median ${fmt(r.ratio.median, 3)} (5–95%: ${fmt(r.ratio.p5, 3)}–${fmt(r.ratio.p95, 3)}).`))}</p>
    ${lv ? `<div class="table-wrap"><table class="factors tps-glevels"><thead><tr><th>${esc(L('Уровень дозы измерения', 'Measured dose level'))}</th><th class="v"><span class="nocase">n</span></th><th class="v">${esc(L('Прошло', 'Passed'))}</th></tr></thead><tbody>${lv}</tbody></table></div>` : ''}
    ${note ? `<p class="jlink-st warn">${esc(note)}</p>` : ''}
    <div class="actions"><button type="button" data-tps-act="g3-add">${esc(L('Добавить в таблицу γ', 'Add to the γ table'))}</button></div>`;
}

function g3CardHtml() {
  const iso = g3.plan?.beams?.[0]?.iso;
  const loaded = [g3.calcFile ? `${L('расчёт', 'calculation')}: ${g3.calcFile}` : L('расчёт не загружен', 'calculation not loaded'), g3.planFile ? `RT Plan: ${g3.planFile}` : '', g3.measFile ? `${L('измерение', 'measurement')}: ${g3.measFile}` : L('измерение не загружено', 'measurement not loaded')].filter(Boolean).join(' · ');
  const isoTxt = Array.isArray(iso) && iso.length === 3 ? L(`Изоцентр плана: ${iso.map((v) => fmt(v, 1)).join('; ')} мм.`, `Plan isocenter: ${iso.map((v) => fmt(v, 1)).join('; ')} mm.`) : '';
  const shift = (a, lab) => `<div class="field"><label for="tps_gs${a}">${esc(lab)}</label><input type="text" class="num" inputmode="decimal" id="tps_gs${a}" data-gs="${a}" value="${esc(draft.gShift?.[a] ?? '')}" placeholder="0"></div>`;
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> <span${tpsTip('gamma3d')}>${esc(L('Своя 3D-γ по файлам', 'Own 3D γ from files'))}</span></h2>
    <p class="sub-hint">${esc(L('Расчёт — RT Dose системы планирования (с RT Plan — для изоцентра); измерение — объём, выгруженный программой матрицы как RT Dose (VeriSoft: экспорт «O4D Calculation»). Опорные точки — узлы измерения выше порога, поиск — в расчёте. Файлы читаются только в этой вкладке; данные пациента из них не читаются и в журнал не идут.', 'Calculation: the planning system RT Dose (with RT Plan for the isocenter); measurement: the volume exported by the array software as RT Dose (VeriSoft: the “O4D Calculation” export). Reference points are the measurement nodes above the threshold; the search is in the calculation. The files are read only in this tab; no patient data are read from them or written to the journal.'))}</p>
    <div class="grid">
      <div class="field span-2"><label for="tps_gcalc">${esc(L('Расчёт: RT Dose и RT Plan (.dcm)', 'Calculation: RT Dose and RT Plan (.dcm)'))}</label><input type="file" id="tps_gcalc" data-tps-file="g-calc" accept=".dcm,application/dicom" multiple></div>
      <div class="field span-2"><label for="tps_gmeas">${esc(L('Измерение: RT Dose экспорта (.dcm)', 'Measurement: exported RT Dose (.dcm)'))}</label><input type="file" id="tps_gmeas" data-tps-file="g-meas" accept=".dcm,application/dicom"></div>
    </div>
    <p class="tps-files"><small>${esc(loaded)} ${esc(isoTxt)}</small></p>
    <div class="grid">
      <div class="field span-2"><label for="tps_gframe">${esc(L('Координаты измерения', 'Measurement coordinates'))}</label><select id="tps_gframe" data-c="gFrame">${opt('iso', L('от изоцентра плана (VeriSoft)', 'from the plan isocenter (VeriSoft)'), draft.gFrame)}${opt('patient', L('в системе пациента, как у расчёта', 'in the patient system, as the calculation'), draft.gFrame)}</select></div>
      ${shift(0, L('Сдвиг X (LR), мм', 'Shift X (LR), mm'))}${shift(1, L('Сдвиг Y (TG), мм', 'Shift Y (TG), mm'))}${shift(2, L('Сдвиг Z (SD), мм', 'Shift Z (SD), mm'))}
    </div>
    <div class="grid">
      <div class="field"><label for="tps_gd">${esc(L('Доза, %', 'Dose, %'))}</label><input type="text" class="num" inputmode="decimal" id="tps_gd" data-c="gDose" value="${esc(draft.gDose)}"></div>
      <div class="field"><label for="tps_gt">${esc(L('DTA, мм', 'DTA, mm'))}</label><input type="text" class="num" inputmode="decimal" id="tps_gt" data-c="gDta" value="${esc(draft.gDta)}"></div>
      <div class="field"><label for="tps_gl">${esc(L('Нормировка', 'Normalization'))}</label><select id="tps_gl" data-c="gLocal">${opt('', L('глобальная', 'global'), draft.gLocal)}${opt('true', L('локальная', 'local'), draft.gLocal)}</select></div>
      <div class="field"><label for="tps_gth">${esc(L('Порог, % максимума измерения', 'Threshold, % of measured maximum'))}</label><input type="text" class="num" inputmode="decimal" id="tps_gth" data-c="gThr" value="${esc(draft.gThr)}"></div>
      <div class="field span-2"><label for="tps_gn">${esc(L('Глобальная доза — от максимума', 'Global dose: of the maximum of'))}</label><select id="tps_gn" data-c="gNorm">${opt('ref', L('измерения', 'the measurement'), draft.gNorm)}${opt('eval', L('расчёта', 'the calculation'), draft.gNorm)}</select></div>
    </div>
    <div class="actions"><button type="button" class="primary" data-tps-act="g3-run"${g3.calc && g3.meas && !g3.running ? '' : ' disabled'}>${esc(L('Посчитать γ', 'Calculate γ'))}</button></div>
    <div id="tps-g3">${g3ResultHtml()}</div></section>`;
}

function plansHtml(j) {
  const c = current(j, { plans: true });
  const need = needSystemHtml(j, c);
  const sel = `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Что проверяется', 'What is checked'))}</h2><div class="grid">${selectorHtml(c, { withBeam: true, withTest: true })}</div>`;
  if (need || !c.test) return `${introHtml()}<div class="sc-layout">${sel}</section>${need}${!need && !c.test ? `<section class="start-card plates-card"><p class="start-when">${esc(L('Тесты IMRT/VMAT — только для пучков фотонов.', 'IMRT/VMAT tests apply to photon beams only.'))}</p></section>` : ''}</div>`;
  const t = c.test;
  const na = c.tps.na[cellKey(c.alg.id, c.beam.beam.id, t.id)];
  const res = planNow(c);
  const done = plansDone((j.tpsChecks ?? []).filter((x) => x.tpsId === c.tps.id && x.algId === c.alg.id && x.beamId === c.beam.beam.id), t.id);
  const names = t.id === '7.3' ? [L('TG-119 голова-шея', 'TG-119 head and neck'), L('TG-119 C-образная мишень', 'TG-119 C-shape')] : [];
  const head = `${sel}
    <p class="tps-test"><b>${esc(t.id)}</b> ${esc(t.title())}. <span${tpsTip('plan')}>${esc(L('Допуск', 'Tolerance'))}</span>: ${esc(Object.entries(t.regions).map(([r, v]) => `${REGIONS[r].name()} — ${tolText(v, r)}`).join('; '))}${t.gamma ? esc(L('; γ 3 %/2 мм, глобально, порог 10 % — больше 95 % точек', '; γ 3%/2 mm, global, 10% threshold: more than 95% of points')) : ''}. <small class="src">${esc(t.ref())}</small></p>
    ${howHtml(t)}
    <p class="sub-hint">${esc(L(`Записано планов: ${done} из ${t.plans ?? 1} (MPPG 5.b просит не меньше двух). Каждая техника (VMAT, IMRT) и энергия проверяется отдельно.`, `Plans recorded: ${done} of ${t.plans ?? 1} (MPPG 5.b asks for at least two). Each technique (VMAT, IMRT) and energy is validated separately.`))}</p>
    ${na ? `<p class="jlink-st warn">${esc(L(`Отмечен как неприменимый: ${na}.`, `Marked as not applicable: ${na}.`))} <button type="button" class="link-btn" data-tps-act="na-off">${esc(L('Снять отметку', 'Remove the mark'))}</button></p>` : ''}
    <div class="grid">
      <div class="field span-2"><label for="tps_pname">${esc(L('План или случай', 'Plan or case'))}</label><input type="text" id="tps_pname" data-d="pName" value="${esc(draft.pName)}" list="tps_pnames">${names.length ? `<datalist id="tps_pnames">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>` : ''}</div>
      <div class="field"><label for="tps_ptech">${esc(L('Техника', 'Technique'))}</label><select id="tps_ptech" data-d="pTech">${Object.entries(TECHNIQUES).map(([k, f]) => opt(k, f(), draft.pTech)).join('')}</select></div>
      <div class="field"><label for="tps_date">${esc(L('Дата проверки', 'Check date'))}</label><input type="date" id="tps_date" data-d="date" value="${esc(draft.date || today())}"></div>
      <div class="field span-2"><label for="tps_pdev">${esc(L('Детекторы и фантом', 'Detectors and phantom'))}</label><input type="text" id="tps_pdev" data-d="pDevice" value="${esc(draft.pDevice)}" placeholder="${esc(L('например, Octavius 4D 1500, VeriSoft; камера 0,125 см³', 'e.g. Octavius 4D 1500, VeriSoft; 0.125 cm³ chamber'))}"></div>
      <div class="field span-2"><label for="tps_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="tps_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
    </div></section>`;
  const chamber = `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Камера в точках', 'Chamber at points'))}</h2>
    <div class="grid"><div class="field"><label for="tps_rx"><span${tpsTip('rx')}>${esc(L('Предписанная доза за фракцию, Гр', 'Prescribed dose per fraction, Gy'))}</span></label><input type="text" class="num" inputmode="decimal" id="tps_rx" data-d="norm" value="${esc(draft.norm)}"></div></div>
    ${tolFieldsHtml(t, { noNorm: true })}
    ${rowsHtml(c, res?.error ? null : res)}
    <div class="actions"><button type="button" data-tps-act="row-add">${esc(L('Добавить точку', 'Add a point'))}</button><button type="button" data-tps-act="rows-clear">${esc(L('Очистить точки', 'Clear the points'))}</button></div>
    <p class="sub-hint">${esc(L('Доза — в Гр за фракцию. Отклонение — в % от предписанной дозы: (расчёт − измерение)/предписанная (MPPG 5.b, табл. 9). Точки в мишени с малым градиентом и в области органов риска отмечаются отдельно.', 'Dose in Gy per fraction. The deviation is in % of the prescribed dose: (calculation − measurement)/prescribed (MPPG 5.b, Table 9). Points in the low-gradient target and in the organ-at-risk region are marked separately.'))}</p></section>`;
  const gam = `<section class="start-card plates-card"><h2><span class="step-no">3</span> ${esc(L('γ-анализ распределения — из отчёта', 'Distribution γ analysis — from the report'))}</h2>
    ${gammaTableHtml(c, res)}
    <div class="actions"><button type="button" data-tps-act="g-add">${esc(L('Добавить строку γ', 'Add a γ row'))}</button></div>
    <p class="sub-hint">${esc(L('Перенесите итог из отчёта программы матрицы (VeriSoft, SNC Patient, myQA, Portal Dosimetry и др.): критерий, нормировку, порог и долю точек с γ ≤ 1. Решающая строка — 3 %/2 мм, глобально, порог 10 % (нужно больше 95 %); 2 %/2 мм, в том числе локально, — чтобы найти области расхождения (MPPG 5.b, разд. 7.2, рек. 6).', 'Copy the result from the array software report (VeriSoft, SNC Patient, myQA, Portal Dosimetry, etc.): criterion, normalization, threshold and the share of points with γ ≤ 1. The deciding row is 3%/2 mm, global, 10% threshold (more than 95% required); 2%/2 mm, including local, is for finding areas of disagreement (MPPG 5.b, Sec. 7.2, rec. 6).'))}</p></section>`;
  const verdict = `<section class="start-card plates-card"><h2><span class="step-no">5</span> <span${tpsTip('verdict')}>${esc(L('Итог и запись в журнал', 'Result and journal record'))}</span></h2>
    <div id="tps-sum">${planSummaryHtml(res, t)}</div>
    <div class="grid">
      <div class="field span-2"><label for="tps_verdict">${esc(L('Решение физика', 'Physicist decision'))}</label><select id="tps_verdict" data-d="verdict">${opt('', L('по допуску (автоматически)', 'by tolerance (automatic)'), draft.verdict)}${opt('accept', L('принято', 'accepted'), draft.verdict)}${opt('reject', L('не принято', 'not accepted'), draft.verdict)}</select></div>
      <div class="field span-2"><label for="tps_notes">${esc(L('Примечание, основание решения', 'Notes, reason for the decision'))}</label><input type="text" id="tps_notes" data-d="notes" value="${esc(draft.notes)}"></div>
    </div>
    <div class="actions">
      <button type="button" class="primary" data-tps-act="record-plan">${esc(L('Записать в журнал', 'Record to the journal'))}</button>
      ${na ? '' : `<button type="button" data-tps-act="na">${esc(L('Не применимо…', 'Not applicable…'))}</button>`}
    </div>
    <div class="tps-na" hidden><div class="grid"><div class="field span-2"><label for="tps_na"><span${tpsTip('na')}>${esc(L('Почему тест не применим', 'Why the test does not apply'))}</span></label><input type="text" id="tps_na" data-d="naReason" value="${esc(draft.naReason)}"></div></div><div class="actions"><button type="button" class="primary" data-tps-act="na-do">${esc(L('Отметить', 'Mark'))}</button></div></div>
  </section>`;
  return `${introHtml()}<div class="sc-layout">${head}${chamber}${gam}${g3CardHtml()}${verdict}${checksHtml(j, c, 6)}</div>`;
}

function readGammaFiles(files, which) {
  const list = [...(files ?? [])];
  if (!list.length) return;
  Promise.all(list.map((f) => f.arrayBuffer().then((b) => ({ name: f.name, r: readDicomFile(new Uint8Array(b)) }))))
    .then((all) => {
      const errs = [];
      for (const { name, r } of all) {
        if (r.error) errs.push(`${name}: ${r.error}`);
        else if (r.type === 'plan' && which === 'g-calc') Object.assign(g3, { plan: r.plan, planFile: name });
        else if (r.type === 'dose' && which === 'g-calc') Object.assign(g3, { calc: r.dose, calcFile: name });
        else if (r.type === 'dose' && which === 'g-meas') Object.assign(g3, { meas: r.dose, measFile: name });
        else errs.push(`${name}: ${L('здесь нужен другой файл', 'another file is needed here')}`);
      }
      g3.result = null;
      render();
      status(errs.length ? errs.join(' ') : L('Файлы прочитаны.', 'The files have been read.'));
    })
    .catch((e) => status(L(`Не удалось прочитать файл: ${e.message}`, `Could not read the file: ${e.message}`)));
}

function runGamma3d() {
  if (!g3.calc || !g3.meas || g3.running) return;
  const iso = g3.plan?.beams?.[0]?.iso;
  const setup = gammaSetup(g3.meas, g3.calc, {
    dose: parseNumber(draft.gDose),
    dta: parseNumber(draft.gDta),
    local: toBool(draft.gLocal),
    threshold: parseNumber(draft.gThr),
    norm: draft.gNorm === 'eval' ? 'eval' : 'ref',
    frame: draft.gFrame === 'patient' ? 'patient' : 'iso',
    iso: Array.isArray(iso) ? iso : [],
    shift: [0, 1, 2].map((a) => parseNumber(draft.gShift?.[a] ?? '') || 0),
  });
  if (setup.error) {
    g3.result = { error: setup.error };
    return render();
  }
  Object.assign(g3, { running: true, done: 0, total: setup.slices, result: null });
  render();
  const tick = () => {
    const t0 = performance.now();
    while (g3.done < g3.total && performance.now() - t0 < 40) setup.step(g3.done++);
    const box = $('#tps-g3');
    if (g3.done < g3.total) {
      if (box) box.innerHTML = g3ResultHtml();
      setTimeout(tick, 0);
      return;
    }
    g3.running = false;
    g3.result = setup.result();
    if (box) box.innerHTML = g3ResultHtml();
    status(L(`γ посчитана: ${fmt(g3.result.passPct, 1)} %.`, `γ calculated: ${fmt(g3.result.passPct, 1)}%.`));
  };
  setTimeout(tick, 0);
}

function recordPlan() {
  const j = getJournal();
  const c = current(j, { plans: true });
  if (!c.test) return;
  const gamma = gammaRows().map((g) => ({ ...g, dose: parseNumber(g.dose), dta: parseNumber(g.dta), threshold: parseNumber(g.threshold), pass: parseNumber(g.pass), local: toBool(g.local) }));
  const input = { tpsId: draft.tpsId, algId: draft.algId, beamId: draft.beamId, test: draft.test, date: draft.date || today(), staff: draft.staff, notes: draft.notes, conditions: draft.conditions, verdict: draft.verdict, tol: draft.tol, rows: draft.rows, rx: draft.norm, gamma, plan: { name: draft.pName, technique: draft.pTech, device: draft.pDevice } };
  const dry = recordTpsPlanCheck(structuredClone(j), input);
  if (dry.error) return status(dry.error);
  let res = null;
  updateJournal((jj) => {
    res = recordTpsPlanCheck(jj, input);
    return jj;
  }, 'tps');
  const st = checkStatus(res.record);
  status(L(`Проверка ${res.record.test} плана «${res.record.plan.name}» записана (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`, `Check ${res.record.test} of the plan “${res.record.plan.name}” recorded (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`) + (res.replaced ? L(' Запись этого плана за этот день заменена.', ' The record of this plan for this day was replaced.') : '') + saved());
}

// ------------------------------------------------------------ лист «Плановый контроль» (тест 9.1, с 0.95.0)
// Опорный расчёт — кривые СП, сохранённые у системы; новый — RT Dose того же плана или другой сохранённый набор.
let rr = { plan: null, dose: null, planFile: '', doseFile: '' };

/** Новый расчёт для набора опорных кривых: из RT Dose (по их линиям) или другой набор. { cur, beam, error } */
function routineCur(j, c, ref) {
  if (draft.rSrc === 'stored') {
    const set = curveSets(j, c.tps.id, c.alg.id, c.beam.beam.id).find((x) => x.id === draft.rCur);
    if (!set) return { cur: null };
    return { cur: set.curves.map((x) => ({ key: x.key, points: unpackGy(x.curve), mu: x.mu, fractions: x.fractions })), set };
  }
  if (!rr.plan || !rr.dose) return { cur: null };
  const beam = planBeams(rr.plan)[0];
  if (!beam) return { cur: null, error: L('В RT Plan нет пучков.', 'The RT Plan has no beams.') };
  if (beam.geomError) return { cur: null, error: beam.geomError };
  const cur = [];
  for (const r of ref?.curves ?? []) {
    const cv = tpsCurve(rr.dose, beam, rr.plan.patientPosition, { axis: r.axis, depthMm: r.depthMm ?? 100 });
    if (cv.error) continue;
    cur.push({ key: curveKeyOf(r.axis, r.depthMm, { fieldCm: beam.fieldCm, ssdCm: beam.ssdCm }), axis: r.axis, depthMm: r.depthMm, points: cv.points, mu: beam.mu, fractions: rr.plan.fractions });
  }
  return { cur, beam };
}

function routineShownHtml(j, c) {
  const x = (j.tpsChecks ?? []).find((k) => k.id === shownCheck && k.routine);
  if (!x) return '';
  const g = x.routine;
  const rows = (g.curves ?? []).map((r) => `<tr><td>${esc(r.key)}</td><td class="v">${esc(fin(r.n) ? String(r.n) : '—')}</td><td class="v">${esc(fin(r.passPct) ? `${fmt(r.passPct, 1)} %` : r.missing ? L('нет в новом', 'not in new') : r.error ?? '—')}</td><td class="v">${esc(fin(r.maxDosePct) ? `${fmtSigned(Math.round(r.maxDosePct * 100) / 100 || 0, 2)} %` : '—')}</td></tr>`).join('');
  return `<section class="start-card plates-card tps-shown"><h2>${esc(L(`Записанный плановый контроль от ${fmtDate(x.date)}`, `Recorded routine QA of ${fmtDate(x.date)}`))} ${chip(checkStatus(x))}</h2>
    <p class="sub-hint">${esc(L(`Опорный расчёт: версия ${g.ref?.version || '—'} от ${fmtDate(g.ref?.date)}; новый: ${g.cur?.kind === 'stored' ? `сохранённый, версия ${g.cur?.version || '—'} от ${fmtDate(g.cur?.date)}` : `RT Dose${g.cur?.software ? `, программа ${g.cur.software}` : ''}`}; контрольные суммы: ${g.checksum === 'same' ? 'совпадают' : g.checksum === 'changed' ? 'изменились' : 'не проверялись'}.`, `Reference: version ${g.ref?.version || '—'} of ${fmtDate(g.ref?.date)}; new: ${g.cur?.kind === 'stored' ? `stored, version ${g.cur?.version || '—'} of ${fmtDate(g.cur?.date)}` : `RT Dose${g.cur?.software ? `, software ${g.cur.software}` : ''}`}; checksums: ${g.checksum === 'same' ? 'unchanged' : g.checksum === 'changed' ? 'changed' : 'not checked'}.`))}</p>
    ${rows ? `<div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Кривая', 'Curve'))}</th><th class="v"><span class="nocase">n</span></th><th class="v"><span class="nocase">γ ≤ 1</span></th><th class="v">${esc(L('Наиб. ΔD', 'Max ΔD'))}</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    ${x.notes ? `<p>${esc(x.notes)}</p>` : ''}
    <div class="actions"><button type="button" data-tps-act="shown-close">${esc(L('Закрыть', 'Close'))}</button></div></section>`;
}

function routineHtml(j) {
  const c = current(j, { routine: true });
  const need = needSystemHtml(j, c);
  const sel = `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Что проверяется', 'What is checked'))}</h2><div class="grid">${selectorHtml(c, { withBeam: true })}</div>`;
  if (need || !c.test) return `${introHtml()}<div class="sc-layout">${sel}</section>${need}</div>`;
  const t = c.test;
  const sets = curveSets(j, c.tps.id, c.alg.id, c.beam.beam.id);
  const ref = sets.find((x) => x.id === draft.rRef) ?? sets.find((x) => x.id !== draft.rCur) ?? sets[0] ?? null;
  if (ref) draft.rRef = ref.id;
  const setText = (x) => L(`версия ${x.version || '—'} от ${fmtDate(x.date)} · кривых: ${x.curves.length}`, `version ${x.version || '—'} of ${fmtDate(x.date)} · curves: ${x.curves.length}`);
  const head = `${sel}
    <p class="tps-test"><b>${esc(t.id)}</b> ${esc(t.title())}. <span${tpsTip('routine')}>${esc(L('Допуск', 'Tolerance'))}</span>: ${esc(L('1 %/1 мм к опорному расчёту (доза — на МЕ, % от максимума опорной кривой)', '1%/1 mm to the reference calculation (dose per MU, % of the reference curve maximum)'))}. <small class="src">${esc(t.ref())}</small></p>
    ${howHtml(t)}
    <div class="grid">
      <div class="field"><label for="tps_date">${esc(L('Дата проверки', 'Check date'))}</label><input type="date" id="tps_date" data-d="date" value="${esc(draft.date || today())}"></div>
      <div class="field span-2"><label for="tps_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="tps_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
    </div></section>`;
  const refCard = `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Опорный расчёт', 'Reference calculation'))}</h2>
    ${sets.length
      ? `<div class="grid"><div class="field span-2"><label for="tps_rref">${esc(L('Кривые СП, сохранённые у системы', 'TPS curves stored with the system'))}</label><select id="tps_rref" data-c="rRef">${sets.map((x) => opt(x.id, setText(x), ref?.id)).join('')}</select></div></div>
        <p class="sub-hint">${esc(ref.curves.map((x) => tpsKeyText(x)).join('; '))}</p>`
      : `<p class="start-when">${esc(L('У этого алгоритма и пучка нет сохранённых кривых СП. При вводе в работу сохраните расчёт опорного плана на листе «Кривые из RT Dose» (кнопка «Сохранить кривые СП»): он и станет опорным.', 'This algorithm and beam have no stored TPS curves. At commissioning, save the reference plan calculation on the Curves from RT Dose sheet (the Save TPS curves button): it becomes the reference.'))}</p><div class="actions"><a href="#tps/curves" data-goto="tps/curves">${esc(L('Кривые из RT Dose', 'Curves from RT Dose'))} →</a></div>`}</section>`;
  if (!ref) return `${introHtml()}<div class="sc-layout">${head}${refCard}${routineShownHtml(j, c)}${checksHtml(j, c, 3)}</div>`;
  const others = sets.filter((x) => x.id !== ref.id);
  const { cur, beam, error } = routineCur(j, c, ref);
  const res = cur ? compareSets(ref.curves, cur) : null;
  const src = rr.dose?.model || rr.dose?.software ? rr.dose : rr.plan;
  const warns = draft.rSrc === 'rt' && rr.dose ? [...systemWarnings(c.tps, src), ...(cur && !res?.n ? [L('Поле или РИП плана не совпадают с опорными кривыми: пересчитайте тот же опорный план.', 'The plan field or SSD differ from the reference curves: recalculate the same reference plan.')] : [])] : [];
  const curCard = `<section class="start-card plates-card"><h2><span class="step-no">3</span> ${esc(L('Новый расчёт', 'New calculation'))}</h2>
    <div class="grid"><div class="field span-2"><label for="tps_rsrc">${esc(L('Откуда', 'Source'))}</label><select id="tps_rsrc" data-c="rSrc">${opt('rt', L('пересчёт опорного плана: RT Plan и RT Dose', 'recalculated reference plan: RT Plan and RT Dose'), draft.rSrc)}${others.length ? opt('stored', L('другой сохранённый набор кривых', 'another stored curve set'), draft.rSrc) : ''}</select></div>
    ${draft.rSrc === 'stored' && others.length ? `<div class="field span-2"><label for="tps_rcur">${esc(L('Набор', 'Set'))}</label><select id="tps_rcur" data-c="rCur">${opt('', L('— выберите —', '— choose —'), draft.rCur)}${others.map((x) => opt(x.id, setText(x), draft.rCur)).join('')}</select></div>` : `<div class="field span-2"><label for="tps_rrt">${esc(L('Файлы RT Plan и RT Dose (.dcm)', 'RT Plan and RT Dose files (.dcm)'))}</label><input type="file" id="tps_rrt" data-tps-file="r-rt" accept=".dcm,application/dicom" multiple></div>`}</div>
    ${draft.rSrc === 'rt' ? `<p class="tps-files"><small>${esc([rr.planFile ? `RT Plan: ${rr.planFile}` : L('RT Plan не загружен', 'RT Plan not loaded'), rr.doseFile ? `RT Dose: ${rr.doseFile}` : L('RT Dose не загружен', 'RT Dose not loaded'), beam ? `${fmt(beam.energy, 0)} ${beam.kind === 'electron' ? L('МэВ', 'MeV') : L('МВ', 'MV')}, ${fieldText(beam.fieldCm)}, ${L('РИП', 'SSD')} ${fmt(beam.ssdCm, 1)} ${L('см', 'cm')}, ${fmt(beam.mu, 1)} ${L('МЕ', 'MU')}` : '', src?.software ? `${L('программа', 'software')} ${src.software}` : ''].filter(Boolean).join(' · '))}</small></p>` : ''}
    ${error ? `<p class="jlink-st error">${esc(error)}</p>` : ''}${warns.map((w) => `<p class="jlink-st warn">${esc(w)}</p>`).join('')}
    <p class="sub-hint">${esc(L('Пересчитайте в системе тот же опорный план (тот же фантом, поле, РИП, МЕ — или другие МЕ: сравнение идёт в дозе на МЕ) и выгрузите RT Plan и RT Dose. Лучше пройти весь путь заново, включая передачу изображений (TECDOC-1583, QC Test 8).', 'Recalculate the same reference plan in the system (the same phantom, field, SSD, MU, or other MU: the comparison is in dose per MU) and export RT Plan and RT Dose. Preferably repeat the whole path, including the image transfer (TECDOC-1583, QC Test 8).'))}</p></section>`;
  const rows = (res?.rows ?? []).map((r) => {
    const label = tpsKeyText({ axis: r.axis, key: r.key });
    if (r.missing) return `<tr><td>${esc(label)}</td><td class="v" colspan="3">${esc(L('нет в новом расчёте', 'not in the new calculation'))}</td><td></td></tr>`;
    if (r.error) return `<tr><td>${esc(label)}</td><td class="v" colspan="3">${esc(r.error)}</td><td></td></tr>`;
    return `<tr><td>${esc(label)}</td><td class="v">${r.n}</td><td class="v">${esc(fmt(r.passPct, 1))} %</td><td class="v">${esc(fmtSigned(Math.round(r.maxDosePct * 100) / 100 || 0, 2))} %</td><td>${chip(r.status)}</td></tr>`;
  }).join('');
  const resCard = res ? `<section class="start-card plates-card"><h2><span class="step-no">4</span> ${esc(L('Сравнение с опорным', 'Comparison with the reference'))}</h2>
    ${rows ? `<div class="table-wrap"><table class="factors tps-routine"><thead><tr><th>${esc(L('Кривая', 'Curve'))}</th><th class="v"><span class="nocase">n</span></th><th class="v">${esc(L('Прошло', 'Passed'))} <span class="nocase">γ ≤ 1</span></th><th class="v">${esc(L('Наиб. ΔD (на МЕ)', 'Max ΔD (per MU)'))}</th><th>${esc(L('Итог', 'Result'))}</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    <p class="tps-result">${esc(L('Итог', 'Result'))}: ${chip(res.status)}${res.status === 'out' ? ` <small>${esc(L('Больше 1 %/1 мм — найдите причину; может понадобиться частичный или полный повторный ввод в работу (MPPG 5.b, разд. 9.1, рек. 5). Если систему обновили намеренно, новый расчёт после проверки моделей становится опорным (TECDOC-1583, QC Test 8).', 'Beyond 1%/1 mm: find the cause; partial or full recommissioning may be needed (MPPG 5.b, Sec. 9.1, rec. 5). If the system was upgraded on purpose, after the model validation the new calculation becomes the reference (TECDOC-1583, QC Test 8).'))}</small>` : ''}</p>
    ${draft.rSrc === 'rt' && cur?.length ? `<div class="actions"><button type="button" data-tps-act="r-save">${esc(L('Сохранить новый расчёт как кривые СП (новая опорная)', 'Save the new calculation as TPS curves (new reference)'))}</button></div>` : ''}</section>` : '';
  const verdict = `<section class="start-card plates-card"><h2><span class="step-no">5</span> <span${tpsTip('verdict')}>${esc(L('Итог и запись в журнал', 'Result and journal record'))}</span></h2>
    <div class="grid">
      <div class="field span-2"><label for="tps_rcs"><span${tpsTip('checksum')}>${esc(L('Контрольные суммы файлов системы', 'System file checksums'))}</span></label><select id="tps_rcs" data-c="rChecksum">${opt('', L('не проверялись', 'not checked'), draft.rChecksum)}${opt('same', L('совпадают с прежними', 'unchanged'), draft.rChecksum)}${opt('changed', L('изменились', 'changed'), draft.rChecksum)}</select></div>
      <div class="field span-2"><label for="tps_verdict">${esc(L('Решение физика', 'Physicist decision'))}</label><select id="tps_verdict" data-d="verdict">${opt('', L('по допуску (автоматически)', 'by tolerance (automatic)'), draft.verdict)}${opt('accept', L('принято', 'accepted'), draft.verdict)}${opt('reject', L('не принято', 'not accepted'), draft.verdict)}</select></div>
      <div class="field span-2"><label for="tps_notes">${esc(L('Примечание, основание решения', 'Notes, reason for the decision'))}</label><input type="text" id="tps_notes" data-d="notes" value="${esc(draft.notes)}"></div>
    </div>
    <div class="actions"><button type="button" class="primary" data-tps-act="record-routine"${res?.n ? '' : ' disabled'}>${esc(L('Записать в журнал', 'Record to the journal'))}</button></div></section>`;
  return `${introHtml()}<div class="sc-layout">${head}${routineShownHtml(j, c)}${refCard}${curCard}${resCard}${verdict}${checksHtml(j, c, 6)}</div>`;
}

function readRoutineFiles(files) {
  const list = [...(files ?? [])];
  if (!list.length) return;
  Promise.all(list.map((f) => f.arrayBuffer().then((b) => ({ name: f.name, r: readDicomFile(new Uint8Array(b)) }))))
    .then((all) => {
      const errs = [];
      for (const { name, r } of all) {
        if (r.error) errs.push(`${name}: ${r.error}`);
        else if (r.type === 'plan') Object.assign(rr, { plan: r.plan, planFile: name });
        else Object.assign(rr, { dose: r.dose, doseFile: name });
      }
      render();
      status(errs.length ? errs.join(' ') : L('Файлы прочитаны.', 'The files have been read.'));
    })
    .catch((e) => status(L(`Не удалось прочитать файл: ${e.message}`, `Could not read the file: ${e.message}`)));
}

function routineInput(j, c) {
  const sets = curveSets(j, c.tps.id, c.alg.id, c.beam.beam.id);
  const ref = sets.find((x) => x.id === draft.rRef);
  if (!ref) return { error: L('Выберите опорный расчёт.', 'Select the reference calculation.') };
  const { cur, set, error } = routineCur(j, c, ref);
  if (error) return { error };
  if (!cur) return { error: L('Загрузите новый расчёт.', 'Load the new calculation.') };
  const src = rr.dose?.model || rr.dose?.software ? rr.dose : rr.plan;
  return {
    ref,
    cur,
    input: {
      tpsId: c.tps.id, algId: c.alg.id, beamId: c.beam.beam.id, date: draft.date || today(), staff: draft.staff, notes: draft.notes, verdict: draft.verdict, checksum: draft.rChecksum,
      ref: { version: ref.version, date: ref.date },
      cur: set ? { kind: 'stored', version: set.version, date: set.date } : { kind: 'rtdose', version: c.tps.version ?? '', software: src?.software ?? '' },
      result: compareSets(ref.curves, cur),
    },
  };
}

function recordRoutine() {
  const j = getJournal();
  const c = current(j, { routine: true });
  if (!c.test) return;
  const r = routineInput(j, c);
  if (r.error) return status(r.error);
  const dry = recordTpsRoutine(structuredClone(j), r.input);
  if (dry.error) return status(dry.error);
  let res = null;
  updateJournal((jj) => {
    res = recordTpsRoutine(jj, r.input);
    return jj;
  }, 'tps');
  const st = checkStatus(res.record);
  status(L(`Плановый контроль записан (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`, `Routine QA recorded (${fmtDate(res.record.date)}): ${STATUS_CHIP[st]()[1]}.`) + (res.replaced ? L(' Запись за этот день заменена.', ' The record of this day was replaced.') : '') + saved());
}

/** Новый расчёт из RT Dose — кривыми СП у системы (с версией из карточки): после обновления он становится опорным. */
function saveRoutineAsRef() {
  const j = getJournal();
  const c = current(j, { routine: true });
  const r = routineInput(j, c);
  if (r.error || r.input.cur.kind !== 'rtdose') return status(r.error || '');
  const beam = planBeams(rr.plan)[0];
  const inputs = r.cur.map((x) => ({ tpsId: c.tps.id, algId: c.alg.id, beamId: c.beam.beam.id, axis: x.axis, depthMm: x.depthMm, points: x.points, plan: { energy: beam.energy, fieldCm: beam.fieldCm, ssdCm: beam.ssdCm, mu: beam.mu, fractions: rr.plan.fractions }, calcId: rr.dose.uid ?? '', software: r.input.cur.software, date: draft.date || today(), staff: draft.staff }));
  const dry = structuredClone(j);
  for (const inp of inputs) {
    const x = saveTpsCurve(dry, inp);
    if (x.error) return status(x.error);
  }
  updateJournal((jj) => {
    for (const inp of inputs) saveTpsCurve(jj, inp);
    return jj;
  }, 'tps');
  status(L(`Новый расчёт сохранён кривыми СП (версия ${c.tps.version || '—'}): его можно выбрать опорным.`, `The new calculation is stored as TPS curves (version ${c.tps.version || '—'}): it can be selected as the reference.`) + saved());
}

// ------------------------------------------------------------ лист «TECDOC-1583» (клинические случаи, с 0.96.0)
// Формы прил. A для любого фантома: точки и критерии по умолчанию — CIRS 002LFC, метки, опорная точка и критерии
// меняются под свой фантом (TECDOC-1583, прил. C). Форма своя у алгоритма, пучка и случая (draft.tForms).
const caseOfTest = (id) => (id === 'TA1' ? 'A1' : String(id ?? '').replace(/^T/, ''));
const fieldName = (c, f) => (f === SUM ? L('Σ сумма', 'Σ sum') : c && c.fields.length > 1 ? `${f}: ${c.fields.find((x) => x.id === f)?.gantry ?? ''}°` : '');
const tKey = () => `${draft.algId}|${draft.beamId}|${draft.test}`;
function tForm(caseId) {
  const k = tKey();
  draft.tForms = draft.tForms && typeof draft.tForms === 'object' ? draft.tForms : {};
  let f = draft.tForms[k];
  if (!f) {
    const c = tecdocCase(caseId);
    f = caseId === 'A1'
      ? { contour: CONTOUR_DIMS.map((d) => ({ id: d.id, nominal: '', measured: '' })), contourTol: String(CONTOUR_TOL), method: '' }
      : { ref: c?.ref ?? '', rows: c ? defaultRows(c).map((r) => ({ ...r, tol: r.tol == null ? '' : String(r.tol) })) : [], mu: (c?.fields ?? []).map((x) => ({ field: x.id, tps: '', manual: '' })), muTol: '' };
    draft.tForms[k] = f;
  }
  return f;
}

function tecdocNow(caseId) {
  const f = tForm(caseId);
  if (caseId === 'A1') return { contour: compareContour(f.contour, f.contourTol) };
  return { res: compareTecdoc(f.rows, f.ref), mu: compareMu(f.mu, f.muTol) };
}

const devCell = (v, ok, unit = '%') => `${fin(v) ? `${fmtSigned(v, 2)} ${unit}` : '—'}${ok === false ? ' <span class="chip error">!</span>' : ''}`;

function tecdocSumHtml(caseId, now) {
  if (caseId === 'A1') {
    const r = now.contour;
    if (!r.n) return `<p class="tps-result">${esc(L('Итог', 'Result'))}: ${chip('none')}</p>`;
    return `<p class="tps-result">${esc(L('Итог', 'Result'))}: ${chip(r.status)} <small>${esc(L(`расстояний: ${r.n}, наибольшее расхождение ${fmt(r.maxAbs, 1)} мм (критерий ${tolNum(r.tol)} мм)`, `distances: ${r.n}, largest difference ${fmt(r.maxAbs, 1)} mm (criterion ${tolNum(r.tol)} mm)`))}</small></p>`;
  }
  const r = now.res;
  const muOut = now.mu.some((m) => m.ok === false);
  const st = !r.n ? 'none' : r.status === 'out' || muOut ? 'out' : r.status;
  const errs = r.rows.filter((x) => x.error).length;
  return `<p class="tps-result">${esc(L('Итог', 'Result'))}: ${chip(st)}${r.n ? ` <small>${esc(L(`точек: ${r.n}, вне критерия: ${r.nOut}${muOut ? ', МЕ вне допуска' : ''}; среднее ${fmtSigned(r.mean, 2)} %, наибольшее по модулю ${fmt(r.maxAbs, 2)} %`, `points: ${r.n}, out of criterion: ${r.nOut}${muOut ? ', MU out of tolerance' : ''}; mean ${fmtSigned(r.mean, 2)}%, largest magnitude ${fmt(r.maxAbs, 2)}%`))}</small>` : ''}</p>${errs ? `<p class="jlink-st warn">${esc(L('Нет измерения в опорной точке для части полей: отклонение по формуле A.1 считается от него.', 'No measurement at the reference point for some fields: the A.1 deviation is relative to it.'))}</p>` : ''}`;
}

/** Обновить отклонения и итог без перерисовки (фокус остаётся в поле). */
function updateTecdocCells() {
  const caseId = caseOfTest(draft.test);
  const now = tecdocNow(caseId);
  if (caseId === 'A1') {
    now.contour.rows.forEach((r, i) => {
      const td = document.querySelector(`[data-tcdev="${i}"]`);
      if (td) td.innerHTML = devCell(r.dev, r.ok, L('мм', 'mm'));
    });
  } else {
    now.res.rows.forEach((r, i) => {
      const td = document.querySelector(`[data-tdev="${i}"]`);
      if (td) td.innerHTML = r.error ? `<small class="muted">${esc(L('нет опорной', 'no reference'))}</small>` : devCell(r.dev, r.ok);
    });
    now.mu.forEach((m, i) => {
      const td = document.querySelector(`[data-tmdev="${i}"]`);
      if (td) td.innerHTML = devCell(m.dev, m.ok);
    });
  }
  const sum = document.getElementById('tps-tsum');
  if (sum) sum.innerHTML = tecdocSumHtml(caseId, now);
}

function tecdocCaseCard(c) {
  const fieldsRows = c.fields.map((f) => `<tr><td>${esc(c.fields.length > 1 ? f.id : '—')}</td><td>${esc(f.size)}</td><td class="v">${esc(String(f.gantry))}°</td><td class="v">${esc(typeof f.coll === 'number' ? `${f.coll}°` : f.coll)}</td><td>${esc(f.extra || '—')}</td></tr>`).join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L(`Случай ${c.id}: ${c.title()}`, `Case ${c.id}: ${c.title()}`))}</h2>
    <p>${esc(c.setup())}. ${esc(L(`Опорная точка — ${c.ref}; план — на 2 Гр в опорной точке; МЕ системы сравниваются с независимым расчётом.`, `Reference point ${c.ref}; plan for 2 Gy at the reference point; the system MU are compared with an independent calculation.`))}</p>
    <div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Поле', 'Field'))}</th><th>${esc(L('Размер, см', 'Size, cm'))}</th><th class="v">${esc(L('Гантри', 'Gantry'))}</th><th class="v">${esc(L('Коллиматор', 'Collimator'))}</th><th>${esc(L('Модификаторы', 'Modifiers'))}</th></tr></thead><tbody>${fieldsRows}</tbody></table></div>
    <p class="sub-hint">${esc(L(`Точки — центры отверстий CIRS 002LFC (рис. A.3). Тесты TRS-430: ${c.trs()}. Другой фантом — замените метки точек и критерии под его геометрию (прил. C).`, `Points are the hole centres of CIRS 002LFC (Fig. A.3). TRS-430 tests: ${c.trs()}. Another phantom: replace the point labels and criteria for its geometry (App. C).`))} <small class="src">${esc(L(`IAEA TECDOC-1583, прил. A, табл. ${c.table}`, `IAEA TECDOC-1583, App. A, Tables ${c.table}`))}</small></p></section>`;
}

function tecdocPointsCard(c, f, now) {
  const fieldOpts = (cur) => [...c.fields.map((x) => x.id), ...(c.fields.length > 1 ? [SUM] : [])].map((id) => opt(id, c.fields.length > 1 ? fieldName(c, id) : L('поле', 'field'), cur)).join('');
  const rows = f.rows.map((r, i) => {
    const x = now.res.rows[i];
    const isRef = String(r.pt).trim() && String(r.pt).trim() === String(f.ref).trim();
    return `<tr${isRef ? ' class="current"' : ''}>
      <td><input type="text" class="num tps-tpt" data-tr="${i}" data-f="pt" value="${esc(r.pt)}" aria-label="${esc(L('Точка', 'Point'))}">${isRef ? ` <small class="muted">${esc(L('опорная', 'reference'))}</small>` : ''}</td>
      ${c.fields.length > 1 ? `<td><select data-tr="${i}" data-f="field" aria-label="${esc(L('Поле', 'Field'))}">${fieldOpts(r.field)}</select></td>` : ''}
      <td><input type="text" class="num" inputmode="decimal" data-tr="${i}" data-f="calc" value="${esc(r.calc)}" aria-label="${esc(L('Расчёт, Гр', 'Calculated, Gy'))}"></td>
      <td><input type="text" class="num" inputmode="decimal" data-tr="${i}" data-f="meas" value="${esc(r.meas)}" aria-label="${esc(L('Измерение, Гр', 'Measured, Gy'))}"></td>
      <td class="v" data-tdev="${i}">${x?.error ? `<small class="muted">${esc(L('нет опорной', 'no reference'))}</small>` : devCell(x?.dev, x?.ok)}</td>
      <td><input type="text" class="num" inputmode="decimal" data-tr="${i}" data-f="tol" value="${esc(r.tol)}" placeholder="—" aria-label="${esc(L('Критерий, %', 'Criterion, %'))}"></td>
      <td><button type="button" class="link-btn" data-tps-act="t-row-del" data-i="${i}" aria-label="${esc(L('Удалить точку', 'Delete the point'))}">×</button></td></tr>`;
  }).join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">3</span> <span${tpsTip('tecdoc')}>${esc(L('Доза в точках', 'Dose at points'))}</span></h2>
    <div class="grid"><div class="field"><label for="tps_tref">${esc(L('Опорная точка', 'Reference point'))}</label><input type="text" id="tps_tref" data-t="ref" value="${esc(f.ref)}"></div></div>
    <div class="table-wrap"><table class="factors tps-tecdoc"><thead><tr><th>${esc(L('Точка', 'Point'))}</th>${c.fields.length > 1 ? `<th>${esc(L('Поле', 'Field'))}</th>` : ''}<th>${esc(L('Расчёт, Гр', 'Calculated, Gy'))}</th><th>${esc(L('Измерение, Гр', 'Measured, Gy'))}</th><th class="v">${esc(L('Отклонение', 'Deviation'))}</th><th>${esc(L('Критерий, %', 'Criterion, %'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="actions"><button type="button" data-tps-act="t-row-add">${esc(L('Добавить точку', 'Add a point'))}</button><button type="button" data-tps-act="t-reset">${esc(L('Точки и критерии TECDOC (CIRS 002LFC)', 'TECDOC points and criteria (CIRS 002LFC)'))}</button></div>
    <p class="sub-hint">${esc(L('Отклонение по формуле A.1: 100·(расчёт − измерение)/измерение в опорной точке; у нескольких полей — в опорной точке того же поля, у суммы — сумма в опорной точке. Каждое облучение повторить не меньше трёх раз и взять среднее. Критерий — из таблиц случая; у суммы полей TECDOC критерия не даёт (справочно или свой).', 'Deviation by formula A.1: 100·(calculation − measurement)/measurement at the reference point; with several fields, at the reference point of the same field; for the sum, the sum at the reference point. Repeat each irradiation at least three times and average. The criterion is from the case tables; TECDOC gives none for the field sum (for information, or your own).'))}</p></section>`;
}

function tecdocMuCard(c, f, now) {
  const rows = f.mu.map((m, i) => `<tr><td>${esc(c.fields.length > 1 ? fieldName(c, m.field) : L('поле', 'field'))}</td>
    <td><input type="text" class="num" inputmode="decimal" data-tm="${i}" data-f="tps" value="${esc(m.tps)}" aria-label="${esc(L('МЕ системы', 'TPS MU'))}"></td>
    <td><input type="text" class="num" inputmode="decimal" data-tm="${i}" data-f="manual" value="${esc(m.manual)}" aria-label="${esc(L('МЕ независимого расчёта', 'Independent MU'))}"></td>
    <td class="v" data-tmdev="${i}">${devCell(now.mu[i]?.dev, now.mu[i]?.ok)}</td></tr>`).join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> <span${tpsTip('tecdocMu')}>${esc(L('МЕ: система против независимого расчёта', 'MU: system against independent calculation'))}</span></h2>
    <div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Поле', 'Field'))}</th><th>${esc(L('МЕ системы', 'TPS MU'))}</th><th>${esc(L('МЕ независимого расчёта', 'Independent MU'))}</th><th class="v">${esc(L('Отклонение', 'Deviation'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="grid"><div class="field"><label for="tps_tmutol">${esc(L('Допуск отделения, %', 'Department tolerance, %'))}</label><input type="text" class="num" inputmode="decimal" id="tps_tmutol" data-t="muTol" value="${esc(f.muTol)}" placeholder="${esc(L('справочно', 'for information'))}"></div></div></section>`;
}

function tecdocContourCard(f, now) {
  const rows = f.contour.map((r, i) => `<tr><td>${esc(CONTOUR_DIMS.find((d) => d.id === r.id)?.name() ?? r.id)}</td>
    <td><input type="text" class="num" inputmode="decimal" data-tc="${i}" data-f="nominal" value="${esc(r.nominal)}" aria-label="${esc(L('По образцу, мм', 'Master copy, mm'))}"></td>
    <td><input type="text" class="num" inputmode="decimal" data-tc="${i}" data-f="measured" value="${esc(r.measured)}" aria-label="${esc(L('По контуру, мм', 'Contour, mm'))}"></td>
    <td class="v" data-tcdev="${i}">${devCell(now.contour.rows[i]?.dev, now.contour.rows[i]?.ok, L('мм', 'mm'))}</td></tr>`).join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">2</span> <span${tpsTip('contour')}>${esc(L('Контур фантома: расстояния A–E', 'Phantom contour: distances A–E'))}</span></h2>
    <p>${esc(L('Сравните размеры по эталонному чертежу (master copy) с контуром, построенным в системе по КТ (окно и уровень — как в работе; вручную и автоматически, если можно) или оцифрованным. Другой фантом — свои размеры.', 'Compare the dimensions of the master copy with the contour built in the system from CT (window and level as in clinical use; manually and automatically, if possible) or digitized. Another phantom: its own dimensions.'))}</p>
    <div class="grid"><div class="field span-2"><label for="tps_tmethod">${esc(L('Как построен контур', 'How the contour was made'))}</label><input type="text" id="tps_tmethod" data-t="method" value="${esc(f.method)}" placeholder="${esc(L('например, КТ, автоконтур, окно −400…+400', 'e.g. CT, auto-contour, window −400…+400'))}"></div>
      <div class="field"><label for="tps_tctol">${esc(L('Критерий, мм', 'Criterion, mm'))}</label><input type="text" class="num" inputmode="decimal" id="tps_tctol" data-t="contourTol" value="${esc(f.contourTol)}"></div></div>
    <div class="table-wrap"><table class="factors tps-contour"><thead><tr><th>${esc(L('Расстояние', 'Distance'))}</th><th>${esc(L('По образцу, мм', 'Master copy, mm'))}</th><th>${esc(L('По контуру, мм', 'Contour, mm'))}</th><th class="v">${esc(L('Разница', 'Difference'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="sub-hint">${esc(L('Электронная плотность по КТ (анатомический случай 2, ±0,02, около ±20 HU) — тест 6.1 на листе «Сравнение в точках».', 'Electron density from CT (anatomical case 2, ±0.02, about ±20 HU) is test 6.1 on the Point comparison sheet.'))} <a href="#tps/points" data-goto="tps/points">${esc(L('Сравнение в точках', 'Point comparison'))} →</a></p></section>`;
}

function tecdocSummaryCard(j, c, n) {
  const last = tecdocSummary(j, { tpsId: c.tps.id, algId: c.alg.id, beamId: c.beam.beam.id });
  const ids = ['A1', ...TECDOC_CASES.map((x) => x.id)];
  const rows = ids.map((id) => {
    const x = last[id];
    const title = id === 'A1' ? L('Контур фантома (анатомический случай 1)', 'Phantom contour (anatomical case 1)') : `${L('Случай', 'Case')} ${id}: ${tecdocCase(id).title()}`;
    const maxAbs = x?.summary?.regions?.[0]?.maxAbs;
    return `<tr${x?.test === draft.test ? ' class="current"' : ''}><td>${esc(title)}</td><td>${esc(x ? fmtDate(x.date) : '—')}</td><td>${esc(x?.tecdoc?.phantom ?? '')}</td><td class="v">${esc(fin(maxAbs) ? `${fmt(maxAbs, id === 'A1' ? 1 : 2)} ${id === 'A1' ? L('мм', 'mm') : '%'}` : '—')}</td><td>${chip(x ? checkStatus(x) : 'none')}</td><td>${x ? `<button type="button" class="link-btn" data-tps-open="${esc(x.id)}">${esc(L('Открыть', 'Open'))}</button>` : ''}</td></tr>`;
  }).join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">${n}</span> ${esc(L('Сводка по случаям (как табл. A.18)', 'Summary by case (as Table A.18)'))}</h2>
    <p class="sub-hint">${esc(L('Последняя запись каждого случая для выбранных алгоритма и пучка.', 'The last record of each case for the selected algorithm and beam.'))}</p>
    <div class="table-wrap"><table class="factors tps-a18"><thead><tr><th>${esc(L('Случай', 'Case'))}</th><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Фантом', 'Phantom'))}</th><th class="v">${esc(L('Наиб. отклонение', 'Largest deviation'))}</th><th>${esc(L('Итог', 'Result'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function tecdocHtml(j) {
  const c = current(j, { tecdoc: true });
  const need = needSystemHtml(j, c);
  const caseOpts = c.tests.map((t) => {
    const id = caseOfTest(t.id);
    return opt(t.id, id === 'A1' ? L('Анатомический 1: контур фантома', 'Anatomical 1: phantom contour') : `${L('Случай', 'Case')} ${id}: ${tecdocCase(id).title()}`, c.test?.id);
  }).join('');
  const sel = `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Что проверяется', 'What is checked'))}</h2><div class="grid">${selectorHtml(c, { withBeam: true })}
    ${c.test ? `<div class="field span-2"><label for="tps_test"><span${tpsTip('tecdoc')}>${esc(L('Случай TECDOC-1583', 'TECDOC-1583 case'))}</span></label><select id="tps_test" data-sel="test">${caseOpts}</select></div>` : ''}</div>`;
  if (need || !c.test) return `${introHtml()}<div class="sc-layout">${sel}</section>${need}${!need && !c.test ? `<section class="start-card plates-card"><p class="start-when">${esc(L('Клинические случаи TECDOC-1583 — для пучков фотонов.', 'TECDOC-1583 clinical cases apply to photon beams.'))}</p></section>` : ''}</div>`;
  const caseId = caseOfTest(c.test.id);
  const tc = tecdocCase(caseId);
  const f = tForm(caseId);
  const now = tecdocNow(caseId);
  const head = `${sel}
    <div class="grid">
      <div class="field span-2"><label for="tps_tph">${esc(L('Фантом', 'Phantom'))}</label><input type="text" id="tps_tph" data-d="tPhantom" value="${esc(draft.tPhantom ?? TECDOC_PHANTOM)}" list="tps_tphs"><datalist id="tps_tphs"><option value="${esc(TECDOC_PHANTOM)}"></datalist></div>
      <div class="field"><label for="tps_date">${esc(L('Дата проверки', 'Check date'))}</label><input type="date" id="tps_date" data-d="date" value="${esc(draft.date || today())}"></div>
      <div class="field span-2"><label for="tps_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="tps_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
    </div>
    <p class="sub-hint">${esc(L('Клиническая проверка системы по IAEA TECDOC-1583: путь от КТ фантома до дозы в его точках — как у пациента. Расчёт в той сетке, что в работе; каждый алгоритм — отдельно. Дополняет тесты MPPG 5.b и в реестр не входит.', 'Clinical commissioning per IAEA TECDOC-1583: from the phantom CT to the dose at its points, as for a patient. Calculate with the clinical grid; each algorithm separately. Complements the MPPG 5.b tests and is not part of the registry.'))}</p>${howHtml(c.test)}</section>`;
  const body = caseId === 'A1' ? tecdocContourCard(f, now) : `${tecdocCaseCard(tc)}${tecdocPointsCard(tc, f, now)}${tecdocMuCard(tc, f, now)}`;
  const verdict = `<section class="start-card plates-card"><h2><span class="step-no">${caseId === 'A1' ? 3 : 5}</span> <span${tpsTip('verdict')}>${esc(L('Итог и запись в журнал', 'Result and journal record'))}</span></h2>
    <div id="tps-tsum">${tecdocSumHtml(caseId, now)}</div>
    <div class="grid">
      <div class="field span-2"><label for="tps_verdict">${esc(L('Решение физика', 'Physicist decision'))}</label><select id="tps_verdict" data-d="verdict">${opt('', L('по критериям (автоматически)', 'by criteria (automatic)'), draft.verdict)}${opt('accept', L('принято', 'accepted'), draft.verdict)}${opt('reject', L('не принято', 'not accepted'), draft.verdict)}</select></div>
      <div class="field span-2"><label for="tps_notes">${esc(L('Примечание, основание решения', 'Notes, reason for the decision'))}</label><input type="text" id="tps_notes" data-d="notes" value="${esc(draft.notes)}"></div>
    </div>
    <div class="actions"><button type="button" class="primary" data-tps-act="record-tecdoc">${esc(L('Записать в журнал', 'Record to the journal'))}</button></div></section>`;
  const n = caseId === 'A1' ? 4 : 6;
  return `${introHtml()}<div class="sc-layout">${head}${body}${verdict}${tecdocSummaryCard(j, c, n)}${checksHtml(j, c, n + 1)}</div>`;
}

function recordTecdoc() {
  const j = getJournal();
  const c = current(j, { tecdoc: true });
  if (!c.test) return;
  const caseId = caseOfTest(c.test.id);
  const f = tForm(caseId);
  const input = { tpsId: draft.tpsId, algId: draft.algId, beamId: draft.beamId, date: draft.date || today(), staff: draft.staff, notes: draft.notes, verdict: draft.verdict, caseId, phantom: draft.tPhantom ?? TECDOC_PHANTOM, ...f };
  const dry = recordTecdocCheck(structuredClone(j), input);
  if (dry.error) return status(dry.error);
  let res = null;
  updateJournal((jj) => {
    res = recordTecdocCheck(jj, input);
    return jj;
  }, 'tps');
  const st = checkStatus(res.record);
  const name = caseId === 'A1' ? L('проверка контура', 'contour check') : L(`случай ${caseId}`, `case ${caseId}`);
  status(L(`TECDOC-1583, ${name}: записано в журнал (${fmtDate(res.record.date)}), ${STATUS_CHIP[st]()[1]}.`, `TECDOC-1583, ${name}: recorded (${fmtDate(res.record.date)}), ${STATUS_CHIP[st]()[1]}.`) + (res.replaced ? L(' Запись этого фантома за этот день заменена.', ' The record of this phantom for this day was replaced.') : '') + saved());
}

/** Открыть запись случая в форме. */
function openTecdoc(x) {
  const caseId = x.tecdoc.caseId;
  draft = { ...draft, tpsId: x.tpsId, algId: x.algId, beamId: x.beamId, test: x.test, date: x.date, staff: x.staff ?? '', notes: x.notes ?? '', verdict: x.verdict ?? '', tPhantom: x.tecdoc.phantom ?? TECDOC_PHANTOM };
  draft.tForms = { ...(draft.tForms ?? {}) };
  const s = (v, d) => (fin(v) ? fmt(v, d) : '');
  if (caseId === 'A1') {
    draft.tForms[tKey()] = {
      contour: CONTOUR_DIMS.map((d) => {
        const r = (x.rows ?? []).find((k) => k.label === d.id);
        return { id: d.id, nominal: s(r?.meas, 1), measured: s(r?.calc, 1) };
      }),
      contourTol: String(x.rows?.[0]?.tol ?? CONTOUR_TOL),
      method: x.tecdoc.method ?? '',
    };
  } else {
    const c = tecdocCase(caseId);
    draft.tForms[tKey()] = {
      ref: x.tecdoc.ref ?? c?.ref ?? '',
      rows: (x.rows ?? []).map((r) => ({ pt: r.pt ?? r.label ?? '', field: r.field ?? 'F1', tol: fin(r.tol) ? String(r.tol).replace('.', ',') : '', calc: s(r.calc, 3), meas: s(r.meas, 3) })),
      mu: (c?.fields ?? []).map((fl) => {
        const m = (x.tecdoc.mu ?? []).find((k) => k.field === fl.id);
        return { field: fl.id, tps: s(m?.tps, 1), manual: s(m?.manual, 1) };
      }),
      muTol: fin(x.tecdoc.muTol) ? String(x.tecdoc.muTol).replace('.', ',') : '',
    };
  }
  persist();
  if (sheet === 'tecdoc') render();
  else go('tps/tecdoc');
  status(L(`Открыта запись TECDOC-1583 от ${fmtDate(x.date)}.`, `TECDOC-1583 record of ${fmtDate(x.date)} opened.`));
  window.scrollTo({ top: 0 });
}

// ------------------------------------------------------------ лист «Отчёт» (с 0.97.0)
function reportHtml(j) {
  const c = current(j);
  if (!c.tps) return `<div class="sc-layout">${needSystemHtml(j, c)}</div>`;
  const rep = tpsReport(j, c.tps.id);
  return `<div class="sc-layout">${reportFormHtml(j, c.systems, rep)}${reportBodyHtml(j, rep)}</div>`;
}

function saveReport(patch) {
  updateJournal((jj) => {
    setTpsReport(jj, draft.tpsId, patch);
    return jj;
  }, 'tps');
  status(L('Отчёт обновлён.', 'The report has been updated.') + saved());
}

// ------------------------------------------------------------ отрисовка
function render() {
  const root = $('#tps-root');
  if (!root) return;
  const j = getJournal();
  const body = !tpsCandidateBeams(j).length && !(j.tpsSystems ?? []).length ? noBeamsHtml() : sheet === 'registry' ? registryHtml(j) : sheet === 'points' ? pointsHtml(j) : sheet === 'curves' ? curvesHtml(j) : sheet === 'plans' ? plansHtml(j) : sheet === 'routine' ? routineHtml(j) : sheet === 'tecdoc' ? tecdocHtml(j) : sheet === 'report' ? reportHtml(j) : systemsHtml(j);
  root.innerHTML = `${sheetsNav()}${body}`;
  drawCurves();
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
  for (const btn of root.querySelectorAll('[data-tps-curve-del]')) {
    armButton(btn, btn.textContent, () => L('Удалить кривую СП?', 'Delete the TPS curve?'), () => {
      updateJournal((jj) => {
        removeTpsCurve(jj, btn.dataset.tps, btn.dataset.tpsCurveDel);
        return jj;
      }, 'tps');
      status(L('Кривая СП удалена.', 'The TPS curve has been deleted.') + saved());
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
  const c = current(j, { points: true });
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
const FORM_KEYS = ['rows', 'norm', 'tol', 'conditions', 'notes', 'verdict', 'pName', 'pTech', 'pDevice', 'gamma'];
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
  draft.pName = v?.pName ?? '';
  draft.pTech = v?.pTech ?? 'vmat';
  draft.pDevice = v?.pDevice ?? '';
  draft.gamma = Array.isArray(v?.gamma) ? v.gamma : [];
}

/** Открыть проверку из журнала в форме. */
function openCheck(id) {
  const x = (getJournal().tpsChecks ?? []).find((c) => c.id === id);
  if (!x) return;
  const t = testOf(x.test);
  stash();
  // проверка по кривой — на листе «Кривые из RT Dose»: итог и опорные точки (кривые в журнале не хранятся)
  if (x.curve) {
    draft = { ...draft, tpsId: x.tpsId, algId: x.algId, beamId: x.beamId, test: x.test, date: x.date, staff: x.staff ?? '', notes: x.notes ?? '', conditions: x.conditions ?? '', verdict: x.verdict ?? '' };
    shownCheck = x.id;
    persist();
    if (sheet === 'curves') render();
    else go('tps/curves');
    status(L(`Открыта проверка ${x.test} по кривой от ${fmtDate(x.date)}.`, `Curve check ${x.test} of ${fmtDate(x.date)} opened.`));
    window.scrollTo({ top: 0 });
    return;
  }
  // случай TECDOC-1583 — на листе «TECDOC-1583»: точки, МЕ или контур
  if (x.tecdoc) return openTecdoc(x);
  // плановый контроль — на листе «Плановый контроль»: итог по кривым
  if (x.routine) {
    draft = { ...draft, tpsId: x.tpsId, algId: x.algId, beamId: x.beamId, test: x.test };
    shownCheck = x.id;
    persist();
    if (sheet === 'routine') render();
    else go('tps/routine');
    window.scrollTo({ top: 0 });
    return;
  }
  // проверка плана IMRT/VMAT — на листе «IMRT/VMAT»: камера, строки γ, план
  if (x.plan) {
    draft = {
      ...draft,
      tpsId: x.tpsId, algId: x.algId, beamId: x.beamId, test: x.test, date: x.date, staff: x.staff ?? '', notes: x.notes ?? '', conditions: x.conditions ?? '', verdict: x.verdict ?? '',
      norm: fin(x.norm) ? fmt(x.norm, 3) : '',
      tol: Object.fromEntries(Object.entries(x.tol ?? {}).map(([k, v]) => [k, String(v)])),
      rows: x.rows?.length ? x.rows.map((r) => ({ label: r.label ?? '', region: r.region ?? '', calc: fin(r.calc) ? fmt(r.calc, 4) : '', meas: fin(r.meas) ? fmt(r.meas, 4) : '' })) : [emptyRow()],
      pName: x.plan.name ?? '', pTech: x.plan.technique ?? 'vmat', pDevice: x.plan.device ?? '',
      gamma: (x.gamma ?? []).map((g) => ({ dose: fmt(g.dose, 1), dta: fmt(g.dta, 1), local: !!g.local, threshold: fin(g.threshold) ? fmt(g.threshold, 0) : '', pass: fmt(g.pass, 1), source: g.source, detail: g.detail })),
    };
    persist();
    if (sheet === 'plans') render();
    else go('tps/plans');
    status(L(`Открыта проверка ${x.test} плана «${x.plan.name}» от ${fmtDate(x.date)}.`, `Check ${x.test} of the plan “${x.plan.name}” of ${fmtDate(x.date)} opened.`));
    window.scrollTo({ top: 0 });
    return;
  }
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
  // «Как выполнить»: помнить раскрытые блоки между перерисовками (toggle не всплывает — ловим на погружении)
  root?.addEventListener('toggle', (e) => {
    const k = e.target?.dataset?.how;
    if (k) (e.target.open ? howOpen.add(k) : howOpen.delete(k));
  }, true);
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
    // форма случая TECDOC-1583: точки, МЕ, контур, опорная точка и допуски
    if (t.dataset.tr != null || t.dataset.tm != null || t.dataset.tc != null || t.dataset.t) {
      const f = tForm(caseOfTest(draft.test));
      if (t.dataset.tr != null) {
        const r = f.rows[Number(t.dataset.tr)];
        if (r) r[t.dataset.f] = t.value;
      } else if (t.dataset.tm != null) {
        const m = f.mu[Number(t.dataset.tm)];
        if (m) m[t.dataset.f] = t.value;
      } else if (t.dataset.tc != null) {
        const r = f.contour[Number(t.dataset.tc)];
        if (r) r[t.dataset.f] = t.value;
      } else f[t.dataset.t] = t.value;
      persist();
      if (t.tagName === 'SELECT') render();
      else updateTecdocCells();
      return;
    }
    // строки γ и сдвиг своей γ (лист «IMRT/VMAT»)
    if (t.dataset.g != null && t.tagName !== 'SELECT') {
      const g = gammaRows()[Number(t.dataset.g)];
      if (g) {
        g[t.dataset.f] = t.value;
        if (g.source === 'calc') g.source = 'report';
      }
      persist();
      updateGammaCells();
      return;
    }
    if (t.dataset.gs != null) {
      const sh = Array.isArray(draft.gShift) ? draft.gShift.slice() : ['', '', ''];
      sh[Number(t.dataset.gs)] = t.value;
      draft.gShift = sh;
      persist();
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
    if (t.dataset.tpsMatch) {
      let res = null;
      updateJournal((jj) => {
        res = setMatched(jj, t.dataset.tps, t.dataset.tpsMatch, t.value);
        return jj;
      }, 'tps');
      if (res?.error) status(res.error);
      return;
    }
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
    // отчёт (лист «Отчёт»): пункты прил. A, ограничения, независимая проверка, решение — у системы в журнале
    if (t.dataset.repItem) {
      saveReport({ items: { [t.dataset.repItem]: { [t.dataset.f]: t.type === 'checkbox' ? t.checked : t.value } } });
      return;
    }
    if (t.dataset.rep) {
      saveReport({ [t.dataset.rep]: t.value });
      return;
    }
    if (t.dataset.tpsFile === 'rt') {
      readRtFiles(t.files);
      return;
    }
    if (t.dataset.tpsFile === 'r-rt') {
      readRoutineFiles(t.files);
      return;
    }
    if (t.dataset.tpsFile === 'g-calc' || t.dataset.tpsFile === 'g-meas') {
      readGammaFiles(t.files, t.dataset.tpsFile);
      return;
    }
    if (t.dataset.g != null && t.dataset.f === 'local') {
      const g = gammaRows()[Number(t.dataset.g)];
      if (g) g.local = t.value === 'true';
      persist();
      updateGammaCells();
      return;
    }
    if (t.dataset.tpsFile === 'tpsfile') {
      readTpsCurveFile(t.files?.[0]);
      return;
    }
    if (t.dataset.tpsFile === 'scan') {
      readScanFile(t.files?.[0], current(getJournal(), { curves: true }).beam?.kind ?? 'photon');
      return;
    }
    if (t.dataset.c) {
      if (t.dataset.c === 'beamNo') rt.beamNo = Number(t.value);
      else draft[t.dataset.c] = t.value;
      if (t.dataset.c === 'cMeas' || t.dataset.c === 'cNormMode') draft.cNormAt = '';
      persist();
      render();
      return;
    }
    if (t.dataset.sel) {
      stash();
      draft[t.dataset.sel] = t.value;
      current(getJournal(), { curves: sheet === 'curves', plans: sheet === 'plans', points: sheet === 'points', routine: sheet === 'routine', tecdoc: sheet === 'tecdoc' });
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
    if (t.dataset.d === 'verdict' || (t.dataset.d && t.tagName === 'SELECT')) {
      draft[t.dataset.d] = t.value;
      persist();
    }
    if (t.dataset.tol && sheet === 'curves') render();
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
      const last = list[list.length - 1];
      if (last?.curve || last?.plan) return openCheck(last.id);
      if (testOf(draft.test)?.mode === 'plan') return go('tps/plans');
      if (testOf(draft.test)?.mode === 'routine') {
        if (last) shownCheck = last.id;
        persist();
        return go('tps/routine');
      }
      go('tps/points');
      if (last) openCheck(last.id);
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
    const gDel = e.target.closest('[data-tps-g-del]');
    if (gDel) {
      draft.gamma = gammaRows().filter((_, i) => i !== Number(gDel.dataset.tpsGDel));
      persist();
      render();
      return;
    }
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
    } else if (a === 'save-tps') {
      saveTpsCurves(Number(b.dataset.depth));
    } else if (a === 'record-curve') {
      recordCurve();
    } else if (a === 'shown-close') {
      shownCheck = '';
      render();
    } else if (a === 'to51') {
      const j = getJournal();
      stash();
      draft.test = b.dataset.test;
      unstash();
      const c = current(j);
      const cal = c.beam ? calibrationDose(j, c.beam.beam.id) : null;
      const electron = c.beam?.kind === 'electron';
      const meas = cal ? (electron ? cal.max : cal.zref) : NaN;
      const depth = Number(b.dataset.depth);
      const label = L(`RT Dose, глубина ${fmt(depth, 1)} см`, `RT Dose, depth ${fmt(depth, 1)} cm`);
      const keep = draft.rows.filter((r) => (r.calc || r.meas || r.label) && !/^RT Dose/.test(r.label));
      draft.rows = [{ ...emptyRow(), label, calc: fmt(Number(b.dataset.v), 4), meas: fin(meas) ? fmt(meas, 4) : '' }, ...keep];
      persist();
      go('tps/points');
      status(fin(meas)
        ? L(`Доза на МЕ из RT Dose перенесена в тест ${draft.test}; измерение — из калибровки ${fmtDate(cal.date)} (${electron ? 'на глубине максимума' : 'на опорной глубине'}). Проверьте, что глубина та же.`, `Dose per MU from RT Dose transferred to test ${draft.test}; the measurement is from the calibration of ${fmtDate(cal.date)} (${electron ? 'at the depth of maximum' : 'at the reference depth'}). Check that the depth is the same.`)
        : L(`Доза на МЕ из RT Dose перенесена в тест ${draft.test}. Введите измеренную дозу на МЕ.`, `Dose per MU from RT Dose transferred to test ${draft.test}. Enter the measured dose per MU.`));
    } else if (a === 'row-add') {
      draft.rows.push(emptyRow());
      persist();
      render();
      document.querySelector(`.tps-rows tr[data-i="${draft.rows.length - 1}"] input`)?.focus();
    } else if (a === 'rows-clear') {
      draft.rows = [emptyRow(), emptyRow(), emptyRow()];
      if (sheet !== 'plans') draft.norm = '';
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
    else if (a === 'record-plan') recordPlan();
    else if (a === 'record-routine') recordRoutine();
    else if (a === 'r-save') saveRoutineAsRef();
    else if (a === 'record-tecdoc') recordTecdoc();
    else if (a === 'rep-pdf') printToPdf([L('Отчёт СП', 'TPS report'), tpsText(tpsOf(getJournal(), draft.tpsId) ?? {}), today()].join('_'), status);
    else if (a === 't-row-add' || a === 't-row-del' || a === 't-reset') {
      const caseId = caseOfTest(draft.test);
      const f = tForm(caseId);
      const c = tecdocCase(caseId);
      if (a === 't-row-add') f.rows.push({ pt: '', field: c?.fields[0]?.id ?? 'F1', tol: '', calc: '', meas: '' });
      else if (a === 't-row-del') f.rows.splice(Number(b.dataset.i), 1);
      else if (c) {
        // точки и критерии — по TECDOC (CIRS 002LFC); введённые дозы сохраняются там, где точка и поле совпали
        const old = f.rows;
        f.ref = c.ref;
        f.rows = defaultRows(c).map((r) => {
          const o = old.find((k) => String(k.pt).trim() === r.pt && k.field === r.field);
          return { ...r, tol: r.tol == null ? '' : String(r.tol), calc: o?.calc ?? '', meas: o?.meas ?? '' };
        });
      }
      persist();
      render();
    }
    else if (a === 'g-add') {
      draft.gamma = [...gammaRows(), gammaRows().length ? { dose: '2', dta: '2', local: true, threshold: '10', pass: '', source: 'report' } : { dose: '3', dta: '2', local: false, threshold: '10', pass: '', source: 'report' }];
      persist();
      render();
      document.querySelector(`.tps-gamma tr[data-gi="${draft.gamma.length - 1}"] [data-f="pass"]`)?.focus();
    } else if (a === 'g3-run') runGamma3d();
    else if (a === 'g3-add') {
      const r = g3.result;
      if (!r || r.error) return;
      const cr = r.criteria;
      const row = { dose: fmt(cr.dose, 1), dta: fmt(cr.dta, 1), local: !!cr.local, threshold: fmt(cr.threshold, 0), pass: fmt(r.passPct, 1), source: 'calc', detail: { n: r.n, levels: r.levels.map((l) => ({ pct: l.pct, passPct: Math.round(l.passPct * 10) / 10 })), ratio: Math.round(r.ratio.median * 1000) / 1000, shift: cr.shift, norm: cr.norm, frame: cr.frame } };
      // прежняя своя γ с тем же критерием заменяется; строки из отчёта остаются рядом для сравнения
      const same = (g) => g.source === 'calc' && parseNumber(g.dose) === cr.dose && parseNumber(g.dta) === cr.dta && toBool(g.local) === !!cr.local && parseNumber(g.threshold) === cr.threshold;
      draft.gamma = [...gammaRows().filter((g) => !same(g)), row];
      persist();
      render();
      status(L('Итог своей γ добавлен в таблицу γ.', 'The own γ result has been added to the γ table.'));
    }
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

/** Открыть лист раздела: '' | 'registry' | 'points' | 'curves' | 'plans'. */
export function renderTps(sub) {
  sheet = SHEETS.includes(sub) ? sub : 'systems';
  render();
}

/** Сообщение в строке состояния. */
export const tpsStatus = (t) => status(t);
