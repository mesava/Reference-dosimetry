// Лист «Глубинная доза» во вкладках «МВ фотоны» и «Электроны» (с 0.85.0): кривая глубинной дозы из файла сканера
// (PTW MCC, Sun Nuclear SNCTXT и .sncxml, IBA ASC, Oncentra, два столбца CSV/TXT), одна базовая кривая на пучок и
// параметры последующих измерений с трендом. Расчёт — core/depth-dose.js; разбор файлов — core/bd-import.js.
// Базовая кривая хранится у пучка журнала, измерения — в журнале (j.scanChecks) параметрами; загруженный файл —
// только в памяти страницы; черновик полей (свой у каждого вида пучков) — в этом браузере.
import { L } from '../core/i18n.js';
import { parseMeasurement } from '../core/bd-import.js';
import {
  BASE_REASONS, baseReasonText, pddCurves, curveLabel, fileDateIso, analyzeDepthCurve, curveConditions, compareWithBase,
  depthBaseOf, depthBaseHistory, setDepthBase, recordDepthCheck, removeDepthCheck, depthSeries, unpackCurve, readParams,
} from '../core/depth-dose.js';
import { QUALITY_TOLS, QUALITY_TOL_DEFAULT } from '../core/journal-quality.js';
import { $, esc, fmt, fmtSigned, richText, today, armButton } from './common.js';
import { makeCombo } from './widgets.js';
import { getJournal, updateJournal, onJournal } from './journal-store.js';
import { fmtDate, monthLabel, monthTicks, dayToIso } from './journal-common.js';
import { scatterChart, legendSwatch } from './chart.js';
import { sessionMachines, machineBeams } from '../core/session.js';
import { depthTip } from './depth-tips.js';

const KEY = 'reference-dosimetry.depth';
const QTOL_KEY = 'reference-dosimetry.qualityTol';
const KINDS = ['photon', 'electron'];
const DRAFT_DEFAULTS = { machineId: '', beamId: '', staff: '', notes: '', reason: '', quantity: '' };
const drafts = Object.fromEntries(KINDS.map((k) => [k, { ...DRAFT_DEFAULTS }]));
let kind = 'photon';
let draft = drafts[kind];
let lastKind = 'photon';
let statusEl = null;
// загруженный файл: { name, parsed, list, index, date } — только в памяти страницы
let loaded = null;
let measDate = '';
let replacing = false;

const tolKey = () => {
  try {
    const v = localStorage.getItem(QTOL_KEY);
    return QUALITY_TOLS[v] ? v : QUALITY_TOL_DEFAULT;
  } catch {
    return QUALITY_TOL_DEFAULT;
  }
};

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!v || typeof v !== 'object') return;
    for (const k of KINDS) if (v[k] && typeof v[k] === 'object') drafts[k] = { ...DRAFT_DEFAULTS, ...v[k] };
    if (KINDS.includes(v.last)) lastKind = v.last;
    draft = drafts[kind];
  } catch {
    /* хранилище недоступно */
  }
}
function persist() {
  drafts[kind] = draft;
  try {
    localStorage.setItem(KEY, JSON.stringify({ last: lastKind, ...drafts }));
  } catch {
    /* хранилище недоступно */
  }
}
const status = (t) => {
  if (statusEl) statusEl.textContent = t;
};

function current(j) {
  const ms = sessionMachines(j, kind);
  const m = ms.find((x) => x.id === draft.machineId) ?? ms[0] ?? null;
  const beams = m ? machineBeams(j, m.id, kind) : [];
  const beam = beams.find((b) => b.id === draft.beamId) ?? beams[0] ?? null;
  draft.machineId = m?.id ?? '';
  draft.beamId = beam?.id ?? '';
  return { ms, m, beams, beam };
}

const opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
const sub = (s) => richText(s);
const cm = (v, d = 2) => (Number.isFinite(v) ? `${fmt(v, d)} ${L('см', 'cm')}` : '—');
const pct = (v, d = 2) => (Number.isFinite(v) ? `${fmt(v, d)} %` : '—');
const mm = (v) => (Number.isFinite(v) ? `${fmtSigned(Math.round(v * 10) / 10 + 0, 1)} ${L('мм', 'mm')}` : '—');
const isElectron = () => kind === 'electron';

/** Условия кривой одной строкой. */
function conditionsText(c) {
  if (!c) return '—';
  const f = c.fieldCm?.[0] != null ? `${fmt(c.fieldCm[0], 1)}×${fmt(c.fieldCm[1] ?? c.fieldCm[0], 1)} ${L('см', 'cm')}` : '';
  return [
    c.ssdCm != null ? `${L('РИП', 'SSD')} ${fmt(c.ssdCm, 1)} ${L('см', 'cm')}` : '',
    f ? `${L('поле', 'field')} ${f}` : '',
    c.applicator ? `${L('аппликатор', 'applicator')} ${c.applicator}` : '',
    c.detector,
    isElectron() && c.quantity ? (c.quantity === 'ionization' ? L('кривая ионизации', 'ionization curve') : L('кривая дозы', 'dose curve')) : '',
  ].filter(Boolean).join(', ') || '—';
}

/** Строки параметров: [подсказка, название, ключ, формат значения, ключ разности, формат разности]. */
function paramRows() {
  if (isElectron()) {
    return [
      ['r90', 'R<sub>90</sub>', 'r90Cm', (v) => cm(v), 'r90Mm', mm],
      ['r90', 'R<sub>80</sub>', 'r80Cm', (v) => cm(v), 'r80Mm', mm],
      ['r50', 'R<sub>50</sub>', 'r50Cm', (v) => cm(v, 3), 'r50Mm', mm],
      ['rp', 'R<sub>p</sub>', 'rpCm', (v) => cm(v), 'rpMm', mm],
      ['zref', 'z<sub>ref</sub>', 'zrefCm', (v) => cm(v, 3), '', null],
      ['zmax', 'd<sub>max</sub>', 'zmaxCm', (v) => cm(v), 'zmaxMm', mm],
    ];
  }
  return [
    ['zmax', 'd<sub>max</sub>', 'zmaxCm', (v) => cm(v), 'zmaxMm', mm],
    ['pdd10', 'PDD(10)', 'pdd10', (v) => pct(v), 'pdd10Pct', (v) => (Number.isFinite(v) ? `${fmtSigned(v, 2)} ${L('п. п.', 'pp')}` : '—')],
    ['pdd20', 'PDD(20)', 'pdd20', (v) => pct(v), 'pdd20Pct', (v) => (Number.isFinite(v) ? `${fmtSigned(v, 2)} ${L('п. п.', 'pp')}` : '—')],
    ['ratio', 'PDD<sub>20,10</sub>', 'ratio2010', (v) => (Number.isFinite(v) ? fmt(v, 4) : '—'), 'ratioRel', (v) => (Number.isFinite(v) ? `${fmtSigned(v, 2)} %` : '—')],
    ['tpr', 'TPR<sub>20,10</sub>', 'tpr2010', (v) => (Number.isFinite(v) ? fmt(v, 4) : '—'), 'tprRel', (v) => (Number.isFinite(v) ? `${fmtSigned(v, 2)} %` : '—')],
    ['tpr10', `TPR<sub>20,10</sub> ${esc(L('по PDD(10), БВФ', 'from PDD(10), FFF'))}`, 'tpr10fff', (v) => (Number.isFinite(v) ? fmt(v, 4) : '—'), '', null],
  ];
}

function paramsTable(base, analyzed, cmp) {
  const rows = paramRows();
  const bp = base ? readParams(base.params) : null;
  const ap = analyzed?.params ?? null;
  const head = `<tr><th>${esc(L('Параметр', 'Parameter'))}</th>${bp ? `<th class="v">${esc(L('База', 'Baseline'))}<br><small>${esc(fmtDate(base.date))}</small></th>` : ''}${ap ? `<th class="v">${esc(L('Новая кривая', 'New curve'))}</th>` : ''}${bp && ap ? `<th class="v">${esc(L('Разность', 'Difference'))}</th>` : ''}</tr>`;
  const body = rows
    .filter(([, , key]) => (bp && Number.isFinite(bp[key])) || (ap && Number.isFinite(ap[key])))
    .map(([tip, name, key, f, dk, df]) => `<tr><td><span${depthTip(tip)}>${name}</span></td>${bp ? `<td class="v">${esc(f(bp[key]))}</td>` : ''}${ap ? `<td class="v">${esc(f(ap[key]))}</td>` : ''}${bp && ap ? `<td class="v">${dk && df ? esc(df(cmp?.diffs?.[dk])) : ''}</td>` : ''}</tr>`)
    .join('');
  return `<div class="table-wrap"><table class="factors sc-params"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

// ------------------------------------------------------------ разметка
function introHtml() {
  return `<p class="sub-hint sc-intro">${esc(L(
    'Кривая глубинной дозы из файла сканера. У пучка хранится одна базовая кривая (её можно заменить: перестройка энергии, ремонт или изменение ускорителя, новая модель пучка в системе планирования); последующие измерения хранятся параметрами — d_max, PDD(10), PDD20,10 у фотонов, R50 у электронов — с изменением от базы и трендом. Файл обрабатывается в браузере и никуда не передаётся.',
    'A depth-dose curve from a scanner file. The beam keeps one baseline curve (it can be replaced: energy retuning, repair or change of the accelerator, a new beam model in the planning system); later measurements are kept as parameters (d_max, PDD(10), PDD20,10 for photons, R50 for electrons) with the change from the baseline and a trend. The file is processed in the browser and is not sent anywhere.',
  )).replace(/d_max/g, 'd<sub>max</sub>').replace(/PDD20,10/g, 'PDD<sub>20,10</sub>').replace(/R50/g, 'R<sub>50</sub>')}</p>`;
}

function beamCardHtml(c) {
  const machineOpts = c.ms.map((m) => opt(m.id, [m.name || L('аппарат без названия', 'unnamed machine'), m.serial ? `№ ${m.serial}` : ''].filter(Boolean).join(', '), c.m.id)).join('');
  const beamOpts = c.beams.map((b) => opt(b.id, b.name || L('пучок без названия', 'unnamed beam'), c.beam.id)).join('');
  return `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Аппарат и энергия', 'Machine and energy'))}</h2>
    <div class="grid">
      <div class="field"><label for="sc_machine">${esc(L('Аппарат', 'Machine'))}</label><select id="sc_machine">${machineOpts}</select></div>
      <div class="field"><label for="sc_beam">${esc(L('Энергия', 'Energy'))}</label><select id="sc_beam">${beamOpts}</select></div>
    </div></section>`;
}

function baseCardHtml(j, c) {
  const base = depthBaseOf(j, c.beam.id);
  const hist = depthBaseHistory(j, c.beam.id);
  const histHtml = hist.length
    ? `<details class="sc-hist"><summary>${esc(L(`Прежние базовые кривые: ${hist.length}`, `Previous baseline curves: ${hist.length}`))}</summary><div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Измерена', 'Measured'))}</th><th>${esc(L('Причина', 'Reason'))}</th><th>${esc(L('Заменена', 'Replaced'))}</th><th class="v">${esc(isElectron() ? 'R50' : 'PDD(10)')}</th><th>${esc(L('Условия', 'Conditions'))}</th></tr></thead><tbody>${hist
        .map((h) => {
          const p = readParams(h.params);
          return `<tr><td>${esc(fmtDate(h.date))}</td><td>${esc(baseReasonText(h.reason))}</td><td>${esc(fmtDate(String(h.replacedAt ?? '').slice(0, 10)))} · ${esc(baseReasonText(h.replacedBy))}</td><td class="v">${esc(isElectron() ? cm(p.r50Cm, 3) : pct(p.pdd10))}</td><td>${esc(conditionsText(h.conditions))}</td></tr>`;
        })
        .join('')}</tbody></table></div><p class="sub-hint">${esc(L('Прежние базы хранятся только параметрами, без кривых.', 'Previous baselines are kept as parameters only, without curves.'))}</p></details>`
    : '';
  if (!base) {
    return `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Базовая кривая', 'Baseline curve'))}</h2>
      <p class="start-note">${esc(L('Базовой кривой у пучка ещё нет: загрузите файл ниже и нажмите «Сделать базовой». Обычно это кривая приёмки или ввода в работу, по которой настроена модель пучка в системе планирования.', 'The beam has no baseline curve yet: load a file below and press “Make it the baseline”. Usually this is the acceptance or commissioning curve the beam model in the planning system is based on.'))}</p>${histHtml}</section>`;
  }
  return `<section class="start-card plates-card"><h2><span class="step-no">2</span> ${esc(L('Базовая кривая', 'Baseline curve'))}</h2>
    <p class="sc-base-line"><b>${esc(fmtDate(base.date))}</b> · ${esc(baseReasonText(base.reason))} · ${esc(conditionsText(base.conditions))}${base.file ? ` · ${esc(L('файл', 'file'))} «${esc(base.file)}»` : ''}${base.staff ? ` · ${esc(base.staff)}` : ''}</p>
    ${base.notes ? `<p class="sub-hint">${esc(base.notes)}</p>` : ''}
    ${loaded ? '' : paramsTable(base, null, null)}
    ${histHtml}</section>`;
}

function fileCardHtml(j, c) {
  const base = depthBaseOf(j, c.beam.id);
  const list = loaded?.list ?? [];
  const pick = list.length > 1
    ? `<div class="field span-2"><label for="sc_curve">${esc(L('Кривая из файла', 'Curve from the file'))}</label><select id="sc_curve">${list.map((x, i) => opt(String(i), `${i + 1}. ${curveLabel(x.curve)}${x.other ? ` — ${L('другой вид излучения', 'other radiation type')}` : ''}`, String(loaded.index))).join('')}</select></div>`
    : '';
  const cur = list[loaded?.index ?? 0]?.curve;
  const qSel = isElectron() && cur
    ? `<div class="field"><label for="sc_quantity">${esc(L('Величина кривой', 'Curve quantity'))}</label><select id="sc_quantity">${opt('dose', L('доза', 'dose'), draft.quantity || cur.meta?.quantity || 'dose')}${opt('ionization', L('ионизация (камера без пересчёта)', 'ionization (chamber, not converted)'), draft.quantity || cur.meta?.quantity || 'dose')}</select></div>`
    : '';
  const fileLine = loaded
    ? `<p class="sub-hint">${esc(L('Файл', 'File'))} «${esc(loaded.name)}»: ${esc(L(`кривых PDD — ${list.length}`, `PDD curves: ${list.length}`))}${loaded.date ? `; ${esc(L('дата в файле', 'date in the file'))} ${esc(fmtDate(loaded.date))}` : ''}.</p>`
    : '';
  const fields = loaded && list.length
    ? `<div class="grid">${pick}${qSel}
        <div class="field"><label for="sc_date">${esc(L('Дата измерения', 'Measurement date'))}</label><input type="date" id="sc_date" value="${esc(measDate || loaded.date || today())}"></div>
        <div class="field span-2"><label for="sc_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="sc_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
        <div class="field span-2"><label for="sc_notes">${esc(L('Примечание', 'Notes'))}</label><input type="text" id="sc_notes" data-d="notes" value="${esc(draft.notes)}"></div>
      </div>
      <div id="sc-result" aria-live="polite"></div>
      <div class="chart-box" id="sc-chart"></div>
      <div class="chart-legend" id="sc-chart-legend"></div>
      ${actionsHtml(base)}`
    : '';
  return `<section class="start-card plates-card"><h2><span class="step-no">3</span> ${esc(L('Новое измерение', 'New measurement'))}</h2>
    <div class="actions sc-file"><button type="button"${loaded ? '' : ' class="primary"'} data-dd="file">${esc(loaded ? L('Другой файл…', 'Another file…') : L('Загрузить файл сканера…', 'Load a scanner file…'))}</button><input type="file" id="sc_file" accept=".mcc,.txt,.snctxt,.sncxml,.xml,.asc,.csv,.tsv,.dat" hidden>${loaded ? `<button type="button" data-dd="clear">${esc(L('Убрать файл', 'Remove the file'))}</button>` : ''}</div>
    <p class="sub-hint">${esc(L('Форматы: PTW MCC (BEAMSCAN, MEPHYSTO), Sun Nuclear SNCTXT и XML (.sncxml), IBA ASCII (.asc), Oncentra, два столбца «глубина значение» (CSV или TXT, глубина в мм). Из файла берутся кривые PDD; при нескольких — выберите нужную.', 'Formats: PTW MCC (BEAMSCAN, MEPHYSTO), Sun Nuclear SNCTXT and XML (.sncxml), IBA ASCII (.asc), Oncentra, two columns “depth value” (CSV or TXT, depth in mm). PDD curves are taken from the file; if there are several, pick one.'))}</p>
    ${fileLine}${fields}</section>`;
}

function actionsHtml(base) {
  const reasonSel = (cur) => `<select id="sc_reason" aria-label="${esc(L('Причина', 'Reason'))}">${opt('', L('— причина замены —', '— reason for replacing —'), cur)}${Object.keys(BASE_REASONS).filter((k) => k !== 'commissioning').map((k) => opt(k, baseReasonText(k), cur)).join('')}</select>`;
  if (!base) {
    return `<div class="actions"><button type="button" class="primary" data-dd="base">${esc(L('Сделать базовой', 'Make it the baseline'))}</button></div>
      <p class="start-note">${esc(L('Базовая кривая хранится в журнале целиком (нормированной на максимум); с ней сравниваются все следующие измерения.', 'The baseline curve is kept in the journal in full (normalized to the maximum); all later measurements are compared with it.'))}</p>`;
  }
  if (replacing) {
    return `<div class="sc-replace"><p>${esc(L('Эта кривая станет базовой; прежняя база останется в истории пучка параметрами, без кривой. Измерения, уже записанные с прежней базой, не пересчитываются.', 'This curve becomes the baseline; the previous baseline stays in the beam history as parameters, without the curve. Measurements already recorded against the previous baseline are not recalculated.'))}</p>
      <div class="actions">${reasonSel(draft.reason)}<button type="button" class="primary" data-dd="base">${esc(L('Заменить базовую', 'Replace the baseline'))}</button><button type="button" data-dd="cancel">${esc(L('Отмена', 'Cancel'))}</button></div></div>`;
  }
  return `<div class="actions"><button type="button" class="primary" data-dd="record">${esc(L('Записать в журнал', 'Record to journal'))}</button><button type="button" data-dd="replace">${esc(L('Заменить базовую этой кривой…', 'Replace the baseline with this curve…'))}</button></div>
    <p class="start-note">${esc(L('В журнал записываются параметры и сравнение с базой, кривая не хранится. Та же дата того же пучка заменяется.', 'The parameters and the comparison with the baseline are recorded; the curve is not kept. The same date of the same beam is replaced.'))}</p>`;
}

function historyCardHtml(j, c) {
  const tk = tolKey();
  const recs = (j.scanChecks ?? []).filter((x) => x.kind === 'pdd' && x.beamId === c.beam.id).slice().reverse();
  const tolSel = `<div class="field sc-tol"><label for="sc_tol"><span${depthTip('tolset')}>${esc(L('Допуски', 'Tolerances'))}</span></label><select id="sc_tol">${opt('mppg8b', 'AAPM MPPG 8.b', tk)}${opt('tg142', 'AAPM TG-142', tk)}</select></div>`;
  const s = depthSeries(j, c.beam.id, { tolKey: tk });
  const unit = isElectron() ? L('мм', 'mm') : '%';
  const table = recs.length
    ? `<div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th class="v">${sub(isElectron() ? 'R_50' : 'PDD(10)')}</th><th class="v">${esc(L('От базы', 'From baseline'))}</th><th class="v"><span${depthTip('dd')}>DD, %</span></th><th class="v"><span class="nocase"${depthTip('dd')}>γ 1 %/1 ${esc(L('мм', 'mm'))}</span></th><th>${esc(L('Условия', 'Conditions'))}</th><th>${esc(L('Сотрудники', 'Staff'))}</th><th></th></tr></thead><tbody>${recs
        .map((r) => {
          const p = readParams(r.params);
          const cmp = readParams(r.compare);
          const st = s.points.find((x) => x.recordId === r.id)?.status;
          return `<tr class="${st === 'out' ? 'st-out' : ''}"><td>${esc(fmtDate(r.date))}</td><td class="v">${esc(isElectron() ? cm(p.r50Cm, 3) : pct(p.pdd10))}</td><td class="v">${Number.isFinite(cmp.deviation) ? `${esc(fmtSigned(cmp.deviation, isElectron() ? 1 : 2))} ${esc(unit)}` : '—'}</td><td class="v">${esc(Number.isFinite(cmp.ddMaxPct) ? fmt(cmp.ddMaxPct, 2) : '—')}</td><td class="v">${esc(Number.isFinite(cmp.gamma11Pct) ? `${fmt(cmp.gamma11Pct, 1)} %` : '—')}</td><td>${r.compare?.sameConditions ? esc(L('как у базы', 'as baseline')) : `<span class="jlink-st warn">${esc(L('другие — в тренд не входит', 'different: not in the trend'))}</span>`}</td><td>${esc(r.staff || '')}</td><td><button type="button" class="link-btn danger" data-dd-del="${esc(r.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
        })
        .join('')}</tbody></table></div>`
    : `<p class="sub-hint">${esc(L('Измерений этого пучка пока нет.', 'No measurements of this beam yet.'))}</p>`;
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> ${esc(L('Тренд и измерения пучка', 'Trend and measurements of the beam'))}</h2>
    <div class="grid">${tolSel}</div>
    <div class="chart-box" id="sc-trend"></div>
    <div class="chart-legend" id="sc-trend-legend"></div>
    ${table}</section>`;
}

function emptyHtml() {
  return `<section class="start-card plates-card"><h2>${esc(L('Глубинная доза', 'Depth dose'))}</h2>
    <p class="start-when">${esc(isElectron() ? L('Нужны аппарат и его пучки электронов в журнале отделения.', 'A machine and its electron beams are needed in the department journal.') : L('Нужны аппарат и его пучки фотонов в журнале отделения.', 'A machine and its photon beams are needed in the department journal.'))}</p>
    <div class="start-row"><a class="start-go" href="#equipment" data-goto="equipment"><span>${esc(L('Оборудование', 'Equipment'))}</span><small>${esc(L('аппараты и пучки, камеры, электрометры', 'machines and beams, chambers, electrometers'))}</small></a></div></section>`;
}

// ------------------------------------------------------------ расчёт текущей кривой
function analyzedNow() {
  if (!loaded?.list?.length) return null;
  const item = loaded.list[loaded.index] ?? loaded.list[0];
  const quantity = isElectron() ? draft.quantity || item.curve.meta?.quantity || 'dose' : '';
  // БВФ — по файлу или по признаку пучка журнала
  const beam = current(getJournal()).beam;
  const a = analyzeDepthCurve(item.curve, kind, { quantity, fff: !isElectron() && !!beam?.form?.meta_fff });
  if (a.error) return { error: a.error, item };
  return { ...a, item, conditions: { ...curveConditions(item.curve, a.quantity), fff: !!a.params.fff } };
}

function renderResult(j, c) {
  const out = $('#sc-result');
  if (!out) return;
  const a = analyzedNow();
  const base = depthBaseOf(j, c.beam.id);
  if (!a || a.error) {
    out.innerHTML = a?.error ? `<p class="jlink-st warn">${esc(a.error)}</p>` : '';
    $('#sc-chart').innerHTML = '';
    $('#sc-chart-legend').innerHTML = '';
    return;
  }
  const baseR = base ? { ...base, params: readParams(base.params) } : null;
  const cmp = baseR ? compareWithBase(baseR, a, a.conditions, kind, { tolKey: tolKey() }) : null;
  const unit = isElectron() ? L('мм', 'mm') : '%';
  const head = cmp && Number.isFinite(cmp.deviation)
    ? `<div class="plates-dose"><span>${sub(isElectron() ? L('Изменение R_50 от базовой кривой', 'Change of R_50 from the baseline curve') : L('Изменение PDD(10) от базовой кривой', 'Change of PDD(10) from the baseline curve'))}</span>
        <b>${esc(fmtSigned(cmp.deviation, isElectron() ? 1 : 2))} ${esc(unit)}</b>
        <span class="chip ${cmp.sameConditions ? (cmp.status === 'out' ? 'out' : 'ok') : 'warn'}">${esc(cmp.sameConditions ? (cmp.status === 'out' ? L('вне допуска', 'out of tolerance') : L('в допуске', 'within tolerance')) : L('условия не как у базы', 'conditions differ from the baseline'))} · ${esc(L('допуск', 'tolerance'))} ±${esc(fmt(cmp.tol, cmp.tol % 1 ? 1 : 0))} ${esc(unit)} (${esc(tolKey() === 'tg142' ? 'TG-142' : 'MPPG 8.b')})</span></div>
      <p class="sub-hint">${Number.isFinite(cmp.ddMaxPct) ? `<span${depthTip('dd')}>${esc(L(`Справочно: наибольшая разность кривых DD = ${fmt(cmp.ddMaxPct, 2)} % максимума; γ 1 %/1 мм — ${fmt(cmp.gamma11Pct, 1)} % точек`, `For reference: largest curve difference DD = ${fmt(cmp.ddMaxPct, 2)}% of maximum; γ 1%/1 mm: ${fmt(cmp.gamma11Pct, 1)}% of points`))}</span>.` : ''}</p>`
    : '';
  const cond = `<p class="sub-hint">${esc(L('Условия кривой', 'Curve conditions'))}: ${esc(conditionsText(a.conditions))}${base ? `; ${esc(L('у базы', 'baseline'))}: ${esc(conditionsText(base.conditions))}` : ''}.</p>`;
  const warns = [
    ...(a.item.curve.warnings ?? []).map((t) => ({ level: 'info', text: t })),
    ...a.messages,
    ...(a.item.other ? [{ level: 'warn', text: isElectron() ? L('В файле эта кривая записана как фотоны, а пучок — электроны.', 'The file records this curve as photons, but the beam is electrons.') : L('В файле эта кривая записана как электроны, а пучок — фотоны.', 'The file records this curve as electrons, but the beam is photons.') }] : []),
    ...(cmp && !cmp.sameConditions ? [{ level: 'warn', text: L('РИП, поле или аппликатор не совпадают с базовой кривой: сравнение справочное, в тренд измерение не войдёт.', 'SSD, field or applicator differ from the baseline curve: the comparison is for reference only, the measurement will not enter the trend.') }] : []),
  ];
  out.innerHTML = `${head}${cond}${paramsTable(base, a, cmp)}${warns.map((w) => `<p class="jlink-st ${w.level === 'warn' ? 'warn' : 'none'}">${esc(w.text)}</p>`).join('')}`;
  drawCurves(base, a);
}

function drawCurves(base, a) {
  const box = $('#sc-chart');
  if (!box) return;
  const ref = base ? unpackCurve(base.curve) : [];
  const toCm = (pts) => pts.map((p) => ({ x: p.x / 10, y: p.y }));
  scatterChart(box, {
    label: L('Кривая глубинной дозы: база и новая', 'Depth-dose curve: baseline and new'),
    xLabel: L('Глубина, см', 'Depth, cm'),
    yLabel: L('Доза, % максимума', 'Dose, % of maximum'),
    fmt,
    yInclude: [0, 100],
    aspect: 0.5,
    series: [
      ...(ref.length ? [{ cls: 's1', line: true, dashed: true, points: toCm(ref) }] : []),
      { cls: 's2', line: true, points: toCm(a.normalized) },
    ],
    crosshair: (x) => {
      const near = (pts) => pts.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), pts[0]);
      const pn = near(toCm(a.normalized));
      const rows = [{ cls: 's2', y: pn.y, text: `${L('новая', 'new')}: ${fmt(pn.y, 2)} %` }];
      if (ref.length) {
        const pr = near(toCm(ref));
        rows.unshift({ cls: 's1', y: pr.y, text: `${L('база', 'baseline')}: ${fmt(pr.y, 2)} %` });
      }
      return { x: pn.x, head: `${fmt(pn.x, 2)} ${L('см', 'cm')}`, rows };
    },
  });
  $('#sc-chart-legend').innerHTML =
    (ref.length ? `<span class="item">${legendSwatch({ line: true, dashed: true, cls: 's1' })}<span>${esc(L('базовая кривая', 'baseline curve'))} (${esc(fmtDate(base.date))})</span></span>` : '') +
    `<span class="item">${legendSwatch({ line: true, cls: 's2' })}<span>${esc(L('новая кривая', 'new curve'))}</span></span>`;
}

function drawTrend(j, c) {
  const box = $('#sc-trend');
  if (!box) return;
  const s = depthSeries(j, c.beam.id, { tolKey: tolKey() });
  const legend = $('#sc-trend-legend');
  const pts = (s?.points ?? []).filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date));
  if (!pts.some((p) => p.status !== 'base')) {
    box.innerHTML = `<p class="chart-empty">${esc(L('Тренд появится после первого измерения, записанного после базовой кривой.', 'The trend appears after the first measurement recorded after the baseline curve.'))}</p>`;
    legend.innerHTML = '';
    return;
  }
  const day = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);
  const el = isElectron();
  const unit = el ? L('мм', 'mm') : '%';
  const tol = s.tol;
  const days = pts.map((p) => day(p.date));
  const x0 = Math.min(...days);
  const x1 = Math.max(...days);
  const inTrend = pts.filter((p) => p.status !== 'other');
  const yr = Math.max(tol * 1.5, ...inTrend.map((p) => Math.abs(p.deviation)).filter(Number.isFinite));
  const title = (p) => `${fmtDate(p.date)}: ${el ? `R50 = ${fmt(p.value, 3)} ${L('см', 'cm')}` : `PDD(10) = ${fmt(p.value, 2)} %`}; ${p.status === 'base' ? `${L('базовая кривая', 'baseline curve')} (${baseReasonText(p.reason)})` : `${L('от базы', 'from baseline')} ${fmtSigned(p.deviation, el ? 1 : 2)} ${unit}`}`;
  // отрезки ряда — от базы до следующей базы
  const segs = [];
  for (const p of inTrend) {
    if (p.status === 'base' || !segs.length) segs.push([]);
    segs[segs.length - 1].push({ x: day(p.date), y: p.deviation });
  }
  scatterChart(box, {
    label: el ? L('Изменение R50 от базовой кривой по датам', 'R50 change from the baseline curve by date') : L('Изменение PDD(10) от базовой кривой по датам', 'PDD(10) change from the baseline curve by date'),
    xLabel: L('Дата измерения', 'Measurement date'),
    yLabel: el ? L('Изменение R50 от базы, мм', 'R50 change from baseline, mm') : L('Изменение PDD(10) от базы, %', 'PDD(10) change from baseline, %'),
    fmt,
    xFmt: monthLabel,
    xTicks: monthTicks,
    xInclude: x0 === x1 ? [x0 - 15, x1 + 15] : [],
    yInclude: [-yr, yr],
    aspect: 0.42,
    series: [
      ...segs.map((pts2) => ({ cls: 't1', line: true, points: pts2 })),
      { cls: 't1', shape: 'circle', points: inTrend.filter((p) => p.status === 'ok').map((p) => ({ x: day(p.date), y: p.deviation, title: title(p) })) },
      { cls: 'sig', shape: 'circle', points: inTrend.filter((p) => p.status === 'out').map((p) => ({ x: day(p.date), y: p.deviation, title: title(p) })) },
      { cls: 't1', shape: 'square', points: inTrend.filter((p) => p.status === 'base').map((p) => ({ x: day(p.date), y: 0, hollow: true, title: title(p) })) },
    ],
    lines: [
      { cls: 'aux', a: tol, b: 0, x0: x0 - 400, x1: x1 + 400, dashed: true },
      { cls: 'aux', a: -tol, b: 0, x0: x0 - 400, x1: x1 + 400, dashed: true },
    ],
    notes: [{ x: x0, y: tol, text: `+${fmt(tol, tol % 1 ? 1 : 0)} ${unit}`, anchor: 'start' }, { x: x0, y: -tol, text: `−${fmt(tol, tol % 1 ? 1 : 0)} ${unit}`, anchor: 'start', below: true }],
    crosshair: (x) => {
      const p = inTrend.reduce((b, q) => (Math.abs(day(q.date) - x) < Math.abs(day(b.date) - x) ? q : b), inTrend[0]);
      return { x: day(p.date), head: fmtDate(dayToIso(day(p.date))), rows: [{ cls: p.status === 'out' ? 'sig' : 't1', y: p.status === 'base' ? 0 : p.deviation, text: title(p).split(': ').slice(1).join(': ') }] };
    },
  });
  const other = pts.filter((p) => p.status === 'other').length;
  legend.innerHTML =
    `<span class="item">${legendSwatch({ line: true, cls: 't1' })}<span>${esc(L('изменение от базы', 'change from baseline'))}</span></span>` +
    `<span class="item">${legendSwatch({ shape: 'square', cls: 't1', hollow: true })}<span>${esc(L('базовая кривая (новый отсчёт)', 'baseline curve (new count)'))}</span></span>` +
    `<span class="item">${legendSwatch({ shape: 'circle', cls: 'sig' })}<span>${esc(L('вне допуска', 'out of tolerance'))}</span></span>` +
    `<span class="item">${legendSwatch({ line: true, dashed: true, cls: 'aux' })}<span>${esc(L('допуск', 'tolerance'))}</span></span>` +
    (other ? `<p class="sub-hint">${esc(L(`Не входят в тренд: ${other} — при других РИП, поле или аппликаторе, чем у базы.`, `Not in the trend: ${other}, measured at a different SSD, field or applicator than the baseline.`))}</p>` : '');
}

// ------------------------------------------------------------ отрисовка
function render() {
  const root = $('#depth-root');
  if (!root) return;
  const j = getJournal();
  const c = current(j);
  if (!c.beam) {
    root.innerHTML = emptyHtml();
    return;
  }
  root.innerHTML = `${introHtml()}${beamCardHtml(c)}${baseCardHtml(j, c)}${fileCardHtml(j, c)}${historyCardHtml(j, c)}`;
  for (const el of root.querySelectorAll('.combo[data-list="staff"]')) makeCombo(el, { openOnFocus: true });
  renderResult(j, c);
  drawTrend(j, c);
  for (const btn of root.querySelectorAll('[data-dd-del]')) {
    armButton(btn, btn.textContent, () => L('Удалить измерение?', 'Delete the measurement?'), () => {
      updateJournal((jj) => removeDepthCheck(jj, btn.dataset.ddDel), 'depth');
      status(L('Измерение удалено из журнала. Сохраните журнал в файл.', 'The measurement has been deleted from the journal. Save the journal to the file.'));
    });
  }
}

function readFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let text = String(reader.result ?? '');
    const parsed = parseMeasurement(text, file.name, { unit: 'mm', kind: 'pdd' });
    if (parsed.error) {
      status(parsed.error);
      return;
    }
    const list = pddCurves(parsed, kind);
    if (!list.length) {
      status(L(`В файле «${file.name}» нет кривых глубинной дозы (PDD).`, `The file “${file.name}” has no depth-dose (PDD) curves.`));
      return;
    }
    // по умолчанию — первая кривая вида пучка
    const first = Math.max(0, list.findIndex((x) => !x.other));
    loaded = { name: file.name, parsed, list, index: first, date: fileDateIso(list[first].curve.meta?.date) };
    text = '';
    measDate = '';
    replacing = false;
    draft.quantity = '';
    persist();
    render();
    status(L(`Файл «${file.name}» загружен.`, `The file “${file.name}” has been loaded.`));
  };
  reader.onerror = () => status(L('Не удалось прочитать файл.', 'Could not read the file.'));
  reader.readAsText(file);
}

function inputNow() {
  const a = analyzedNow();
  if (!a || a.error) return null;
  return { date: measDate || $('#sc_date')?.value || '', reason: draft.reason, staff: draft.staff, notes: draft.notes, file: loaded?.name ?? '', analyzed: a, conditions: a.conditions };
}

function makeBase() {
  const j = getJournal();
  const c = current(j);
  const input = inputNow();
  if (!input) return status(L('Сначала загрузите кривую из файла сканера.', 'Load a curve from a scanner file first.'));
  const res = setDepthBase(j, c.beam.id, input, { today: today() });
  if (res.error) return status(res.error);
  updateJournal(() => res.journal, 'depth');
  loaded = null;
  replacing = false;
  draft.reason = '';
  draft.notes = '';
  persist();
  render();
  status(res.replaced
    ? L(`Базовая кривая пучка заменена (${fmtDate(res.base.date)}). Сохраните журнал в файл, если автосохранение не включено.`, `The beam baseline curve has been replaced (${fmtDate(res.base.date)}). Save the journal file if autosave is off.`)
    : L(`Кривая ${fmtDate(res.base.date)} стала базовой. Сохраните журнал в файл, если автосохранение не включено.`, `The curve of ${fmtDate(res.base.date)} is now the baseline. Save the journal file if autosave is off.`));
}

function record() {
  const j = getJournal();
  const c = current(j);
  const input = inputNow();
  if (!input) return status(L('Сначала загрузите кривую из файла сканера.', 'Load a curve from a scanner file first.'));
  const res = recordDepthCheck(j, c.beam.id, input, { today: today(), tolKey: tolKey() });
  if (res.error) return status(res.error);
  updateJournal(() => res.journal, 'depth');
  loaded = null;
  draft.notes = '';
  persist();
  render();
  status(res.replaced
    ? L(`Измерение ${fmtDate(res.record.date)} в журнале заменено.`, `The measurement of ${fmtDate(res.record.date)} has been replaced in the journal.`)
    : L(`Измерение ${fmtDate(res.record.date)} записано в журнал.`, `The measurement of ${fmtDate(res.record.date)} has been recorded to the journal.`));
}

/** Подключить лист «Глубинная доза». */
export function initDepth() {
  statusEl = $('#depth-status');
  load();
  const root = $('#depth-root');
  root?.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.d) {
      draft[t.dataset.d] = t.value;
      persist();
    }
    if (t.id === 'sc_date') measDate = t.value;
  });
  root?.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'sc_machine' || t.id === 'sc_beam') {
      if (t.id === 'sc_machine') {
        draft.machineId = t.value;
        draft.beamId = '';
      } else draft.beamId = t.value;
      replacing = false;
      persist();
      render();
      status('');
    } else if (t.id === 'sc_file') readFile(t.files?.[0]);
    else if (t.id === 'sc_curve') {
      loaded.index = Number(t.value) || 0;
      loaded.date = fileDateIso(loaded.list[loaded.index]?.curve.meta?.date);
      measDate = '';
      draft.quantity = '';
      render();
    } else if (t.id === 'sc_quantity') {
      draft.quantity = t.value;
      persist();
      render();
    } else if (t.id === 'sc_reason') {
      draft.reason = t.value;
      persist();
    } else if (t.id === 'sc_tol') {
      try {
        localStorage.setItem(QTOL_KEY, QUALITY_TOLS[t.value] ? t.value : QUALITY_TOL_DEFAULT);
      } catch {
        /* хранилище недоступно */
      }
      render();
    } else if (t.id === 'sc_date') measDate = t.value;
  });
  root?.addEventListener('click', (e) => {
    const t = e.target.closest('button[data-dd]');
    if (!t) return;
    const a = t.dataset.dd;
    if (a === 'file') $('#sc_file')?.click();
    else if (a === 'base') makeBase();
    else if (a === 'record') record();
    else if (a === 'replace' || a === 'cancel') {
      replacing = a === 'replace';
      render();
    } else if (a === 'clear') {
      loaded = null;
      replacing = false;
      render();
      status('');
    }
  });
  onJournal(({ source } = {}) => {
    if (source === 'depth' || !String(source || '').endsWith(':input')) render();
  });
  document.addEventListener('langchange', render);
  render();
}

/** Открыть лист вида пучков k ('photon' | 'electron'). */
export function renderDepthPage(k) {
  drafts[kind] = draft;
  const next = KINDS.includes(k) ? k : 'photon';
  if (next !== kind) {
    loaded = null;
    replacing = false;
  }
  kind = next;
  draft = drafts[kind];
  if (lastKind !== kind) {
    lastKind = kind;
    persist();
  }
  render();
}

/** Сообщение в строке состояния. */
export const depthStatus = (t) => status(t);
