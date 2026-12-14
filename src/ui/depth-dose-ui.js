// Лист «PDD и профили» во вкладках «МВ фотоны» и «Электроны» (с 0.85.0, профили — с 0.86.0): кривая глубинной дозы
// или профиль из файла сканера (PTW MCC, Sun Nuclear SNCTXT и .sncxml, IBA ASC, Oncentra; два столбца CSV/TXT — только
// PDD), базовые кривые пучка (PDD — на каждое сочетание РИП, поля, аппликатора и клина, с 0.87.0; профили — на ось,
// глубину, поле и клин) и параметры последующих измерений с трендом. Расчёт — core/depth-dose.js и core/scan-profile.js; разбор файлов — core/bd-import.js.
// Базовая кривая хранится у пучка журнала, измерения — в журнале (j.scanChecks) параметрами; загруженный файл —
// только в памяти страницы; черновик полей (свой у каждого вида пучков) — в этом браузере.
import { L } from '../core/i18n.js';
import { parseMeasurement, parseDelimited } from '../core/bd-import.js';
import { interp } from '../core/bd-analysis.js';
import {
  BASE_REASONS, baseReasonText, pddCurves, curveLabel, fileDateIso, analyzeDepthCurve, curveConditions, compareWithBase,
  depthBaseOf, depthBasesOf, depthBaseHistory, depthKeys, pddKeyText, parsePddKey, setDepthBase, removeDepthBase, recordDepthCheck, removeDepthCheck,
  depthSeries, unpackCurve, readParams, conditionsFromName, withManualConditions,
} from '../core/depth-dose.js';
import {
  profileCurves, profileAxisText, parseProfileKey, analyzeProfile, profileBasesOf, profileBaseOf, profileBaseHistory, baseOafXs,
  compareProfile, setProfileBase, removeProfileBase, recordProfileCheck, profileSeries, profileTolSet, profileRecordStatus,
} from '../core/scan-profile.js';
import { QUALITY_TOLS, QUALITY_TOL_DEFAULT } from '../core/journal-quality.js';
import { $, esc, fmt, fmtSigned, richText, today, armButton } from './common.js';
import { makeCombo } from './widgets.js';
import { parseNumber } from '../core/units.js';
import { getJournal, updateJournal, onJournal } from './journal-store.js';
import { fmtDate, monthLabel, monthTicks, dayToIso } from './journal-common.js';
import { scatterChart, legendSwatch } from './chart.js';
import { sessionMachines, machineBeams } from '../core/session.js';
import { depthTip } from './depth-tips.js';

const KEY = 'reference-dosimetry.depth';
const QTOL_KEY = 'reference-dosimetry.qualityTol';
const KINDS = ['photon', 'electron'];
const DRAFT_DEFAULTS = { machineId: '', beamId: '', staff: '', notes: '', reason: '', quantity: '', mode: 'pdd', profKey: '', showKeys: null, pddKey: '', pddShow: null, tableText: '', tableUnit: 'mm', tableAxis: 'x', tableDepth: '10', tableSrc: '' };
const drafts = Object.fromEntries(KINDS.map((k) => [k, { ...DRAFT_DEFAULTS }]));
let kind = 'photon';
let draft = drafts[kind];
let lastKind = 'photon';
let statusEl = null;
// загруженный файл: { name, parsed, list, index, date, manual, raw, fromName, pasted } — только в памяти страницы; list — кривые
// вида листа (PDD или профили) с условиями, введёнными вручную (manual — по индексу кривой файла, raw — как набрано в полях)
let loaded = null;
let measDate = '';
let replacing = false;
// блок «Ввести кривую таблицей» раскрыт пользователем: после принятой таблицы и записи кривой он снова раскрыт пустым
let pasteOpen = false;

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
const isProfile = () => draft.mode === 'profile';
const mmAbs = (v, d = 1) => (Number.isFinite(v) ? `${fmt(v, d)} ${L('мм', 'mm')}` : '—');
const dpct = (v, d = 2) => (Number.isFinite(v) ? `${fmtSigned(Math.round(v * 10 ** d) / 10 ** d + 0, d)} %` : '—');
/** Ось, глубина, поле и РИП профиля одной строкой: «поперёк (X), глубина 10 см, поле 10×10 см, РИП 100 см». */
const keyText = (key) => {
  const { axis, depthMm, fieldCm, wedge, ssdCm, nth } = parseProfileKey(key);
  const n = (v) => fmt(v, v % 1 ? 1 : 0);
  return [
    profileAxisText(axis),
    `${L('глубина', 'depth')} ${Number.isFinite(depthMm) ? `${n(depthMm / 10)} ${L('см', 'cm')}` : '?'}`,
    fieldCm ? `${L('поле', 'field')} ${n(fieldCm[0])}×${n(fieldCm[1])} ${L('см', 'cm')}` : L('поле не указано', 'field not given'),
    wedge ? `${L('клин', 'wedge')} ${wedge}°` : '',
    ssdCm != null ? `${L('РИП', 'SSD')} ${n(ssdCm)} ${L('см', 'cm')}` : '',
    nth > 1 ? L(`${nth}-й такой в файле`, `no. ${nth} of these in the file`) : '',
  ].filter(Boolean).join(', ');
};
const tolText = (tk) => {
  const t = profileTolSet(tk);
  return tk === 'tg142' ? L(`OAF ±${fmt(t.oafPct, 0)} %, неравномерность и симметрия ±${fmt(t.flatSymPct, 0)} % (TG-142)`, `OAF ±${fmt(t.oafPct, 0)}%, flatness and symmetry ±${fmt(t.flatSymPct, 0)}% (TG-142)`) : L(`OAF ±${fmt(t.oafPct, 0)} % (MPPG 8.b)`, `OAF ±${fmt(t.oafPct, 0)}% (MPPG 8.b)`);
};
/** Список кривых файла для вида листа. */
const listFor = (parsed) => (isProfile() ? profileCurves(parsed, kind) : pddCurves(parsed, kind));
/** Список кривых загруженного файла заново — с условиями, введёнными вручную; выбранная кривая остаётся выбранной. */
function rebuildList() {
  if (!loaded) return;
  const cur = loaded.list?.[loaded.index]?.index;
  loaded.list = listFor(withManualConditions(loaded.parsed, loaded.manual));
  const i = loaded.list.findIndex((x) => x.index === cur);
  loaded.index = i >= 0 ? i : Math.max(0, loaded.list.findIndex((x) => !x.other));
}
/** Условия, набранные в полях (строки), — для withManualConditions. */
const manualOf = (raw = {}) => ({
  ssdCm: parseNumber(raw.ssd ?? ''),
  fieldCm: [parseNumber(raw.fx ?? ''), parseNumber(raw.fy ?? '')],
  applicator: raw.app ?? '',
  wedge: parseNumber(raw.wedge ?? ''),
});
/** Условие кривой так, как оно записано в файле, — строкой для поля ('' — нет в файле). */
function fileCond(curve, f) {
  const m = curve?.meta ?? {};
  if (f === 'app') return String(m.applicator ?? '');
  const v = f === 'ssd' ? m.ssdCm : f === 'fx' ? m.fieldCm?.[0] : f === 'fy' ? (Number.isFinite(m.fieldCm?.[1]) ? m.fieldCm[1] : m.fieldCm?.[0]) : m.wedge;
  return Number.isFinite(v) ? fmt(v, v % 1 ? 1 : 0) : '';
}
const has = (v) => v != null && String(v).trim() !== '';
/** Таблица, вставленная из Excel или СП: два числа в строке через табуляцию, «;» или пробелы (десятичная запятая допускается). */
function normalizeTable(text) {
  return String(text ?? '').split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return '';
    const parts = /[\t;]/.test(t) ? t.split(/\s*[\t;]\s*/) : t.split(/\s+/);
    return parts.map((x) => x.replace(/,$/, '')).filter(Boolean).join('\t');
  }).join('\n');
}

/** Ключ кривой одной строкой: у профиля — ось, глубина, поле, клин, РИП; у PDD — РИП, поле, аппликатор, клин. */
const kText = (key) => (isProfile() ? keyText(key) : pddKeyText(key));
/** База пучка по ключу кривой — для вида листа. */
const baseFor = (j, beamId, key) => (isProfile() ? profileBaseOf(j, beamId, key) : depthBaseOf(j, beamId, key));
/** Выбранный ключ (тренд, график без файла) — свой у PDD и у профилей. */
const setSelKey = (key) => {
  if (isProfile()) draft.profKey = key;
  else draft.pddKey = key;
};

/** Условия кривой одной строкой. */
function conditionsText(c, { noField = false, noKey = false } = {}) {
  if (!c) return '—';
  // noKey — без РИП, поля, аппликатора и клина: они уже в ключе базы PDD
  const f = !noField && !noKey && c.fieldCm?.[0] != null ? `${fmt(c.fieldCm[0], 1)}×${fmt(c.fieldCm[1] ?? c.fieldCm[0], 1)} ${L('см', 'cm')}` : '';
  return [
    c.ssdCm != null && !noKey ? `${L('РИП', 'SSD')} ${fmt(c.ssdCm, 1)} ${L('см', 'cm')}` : '',
    f ? `${L('поле', 'field')} ${f}` : '',
    c.applicator && !noKey ? `${L('аппликатор', 'applicator')} ${c.applicator}` : '',
    c.wedge > 0 && !noKey ? `${L('клин', 'wedge')} ${fmt(c.wedge, 0)}°` : '',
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

/** Строки параметров профиля (у БВФ — неплоскостность и наклон вместо неравномерности и симметрии IEC). */
function profileRows() {
  const slope = (v) => (Number.isFinite(v) ? `${fmt(v, 3)} %/${L('мм', 'mm')}` : '—');
  return [
    ['width', esc(L('Размер поля', 'Field size')), 'fieldWidthMm', (v) => cm(v / 10, 2), 'fieldWidthMm', mm],
    ['centre', esc(L('Центр поля', 'Field centre')), 'centreMm', mm, 'centreMm', mm],
    ['penumbra', esc(L('Полутень слева', 'Left penumbra')), 'penumbraLeftMm', (v) => mmAbs(v), 'penumbraLeftMm', mm],
    ['penumbra', esc(L('Полутень справа', 'Right penumbra')), 'penumbraRightMm', (v) => mmAbs(v), 'penumbraRightMm', mm],
    ['flatness', esc(L('Неравномерность', 'Flatness')), 'flatnessIec', (v) => pct(v), 'flatness', dpct],
    ['symmetry', esc(L('Симметрия', 'Symmetry')), 'symmetryIec', (v) => pct(v), 'symmetry', dpct],
    ['unflatness', esc(L('Неплоскостность', 'Unflatness')), 'unflatness', (v) => (Number.isFinite(v) ? fmt(v, 3) : '—'), 'unflatness', (v) => (Number.isFinite(v) ? fmtSigned(Math.round(v * 1000) / 1000 + 0, 3) : '—')],
    ['slope', esc(L('Наклон слева', 'Left slope')), 'slopeLeftPctPerMm', slope, '', null],
    ['slope', esc(L('Наклон справа', 'Right slope')), 'slopeRightPctPerMm', slope, '', null],
    ['peak', esc(L('Положение пика', 'Peak position')), 'peakPositionMm', mm, 'peakPositionMm', mm],
  ];
}

/** Внеосевые отношения в точках MPPG 8.b: база, новый профиль и изменение (вне допуска — выделено). */
function oafTable(base, analyzed, cmp) {
  const ap = analyzed?.params?.oaf ?? [];
  if (!ap.length) return '';
  const bo = new Map((base?.params?.oaf ?? []).map(([x, v]) => [x, v]));
  const tol = cmp?.tols?.oafPct ?? NaN;
  const rows = ap
    .map(([x, v], i) => {
      const dv = cmp?.oafDevs?.[i];
      const out = Number.isFinite(dv) && Number.isFinite(tol) && Math.abs(dv) > tol + 1e-9;
      return `<tr class="${out ? 'st-out' : ''}"><td class="v">${esc(fmtSigned(x / 10, 2))} ${esc(L('см', 'cm'))}</td>${base ? `<td class="v">${esc(pct(bo.get(x)))}</td>` : ''}<td class="v">${esc(pct(v))}</td>${base ? `<td class="v">${esc(dpct(dv))}</td>` : ''}</tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="factors sc-oaf"><thead><tr><th class="v"><span${depthTip('oaf')}>${esc(L('Точка OAF', 'OAF point'))}</span></th>${base ? `<th class="v">${esc(L('База', 'Baseline'))}</th>` : ''}<th class="v">${esc(L('Новый профиль', 'New profile'))}</th>${base ? `<th class="v">${esc(L('Изменение', 'Change'))}</th>` : ''}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function paramsTable(base, analyzed, cmp, rows = paramRows(), newHead = L('Новая кривая', 'New curve')) {
  const bp = base ? readParams(base.params) : null;
  const ap = analyzed?.params ?? null;
  const head = `<tr><th>${esc(L('Параметр', 'Parameter'))}</th>${bp ? `<th class="v">${esc(L('База', 'Baseline'))}<br><small>${esc(fmtDate(base.date))}</small></th>` : ''}${ap ? `<th class="v">${esc(newHead)}</th>` : ''}${bp && ap ? `<th class="v">${esc(L('Разность', 'Difference'))}</th>` : ''}</tr>`;
  const body = rows
    .filter(([, , key]) => (bp && Number.isFinite(bp[key])) || (ap && Number.isFinite(ap[key])))
    .map(([tip, name, key, f, dk, df]) => `<tr><td><span${depthTip(tip)}>${name}</span></td>${bp ? `<td class="v">${esc(f(bp[key]))}</td>` : ''}${ap ? `<td class="v">${esc(f(ap[key]))}</td>` : ''}${bp && ap ? `<td class="v">${dk && df ? esc(df(cmp?.diffs?.[dk])) : ''}</td>` : ''}</tr>`)
    .join('');
  return `<div class="table-wrap"><table class="factors sc-params"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

// ------------------------------------------------------------ разметка
function introHtml() {
  if (isProfile()) {
    return `<p class="sub-hint sc-intro">${esc(L(
      'Профиль пучка из файла сканера. У пучка хранится один базовый профиль на каждое сочетание оси, глубины и размера поля (его можно заменить так же, как базовую PDD); последующие измерения хранятся параметрами — размер поля, центр, полутень, неравномерность и симметрия (у БВФ — неплоскостность и наклон), внеосевые отношения OAF в точках MPPG 8.b — с изменением от базы и трендом. Файл обрабатывается в браузере и никуда не передаётся.',
      'A beam profile from a scanner file. The beam keeps one baseline profile for each combination of axis, depth and field size (it can be replaced the same way as the baseline PDD); later measurements are kept as parameters (field size, centre, penumbra, flatness and symmetry, or unflatness and slope for FFF, off-axis ratios OAF at the MPPG 8.b points) with the change from the baseline and a trend. The file is processed in the browser and is not sent anywhere.',
    ))}</p>`;
  }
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
      <div class="field sc-mode"><span class="label" id="sc-mode-label">${esc(L('Кривые', 'Curves'))}</span>
        <div class="segmented" role="radiogroup" aria-labelledby="sc-mode-label">
          <label><input type="radio" name="sc_mode" id="sc_mode_pdd" value="pdd"${isProfile() ? '' : ' checked'}><span>PDD</span></label>
          <label><input type="radio" name="sc_mode" id="sc_mode_profile" value="profile"${isProfile() ? ' checked' : ''}><span>${esc(L('Профили', 'Profiles'))}</span></label>
        </div></div>
    </div></section>`;
}

function profileBaseCardHtml(j, c) {
  const bases = Object.values(profileBasesOf(j, c.beam.id)).sort((a, b) => String(a.axis).localeCompare(String(b.axis)) || a.depthMm - b.depthMm);
  const hist = profileBaseHistory(j, c.beam.id);
  // у БВФ — неплоскостность и наклон (Fogliata 2012), у пучков с фильтром — неравномерность и симметрия (IEC 60976)
  const anyFff = bases.some((b) => readParams(b.params).fff);
  const num = (v, d) => (Number.isFinite(v) ? fmt(v, d) : '—');
  // шапка: название и строкой ниже — единицы; в ячейках — только числа
  const th = (tip, name, unit) => `<th class="v"><span${depthTip(tip)}>${esc(name)}</span><span class="sc-th-sub">${esc(unit || '\u00a0')}</span></th>`;
  const col1 = (p) => (p.fff ? num(p.unflatness, 3) : num(p.flatnessIec, 2));
  const col2 = (p) => num(p.symmetryIec, 2);
  const fffCols = (p) => (anyFff ? `<td class="v">${esc(Number.isFinite(p.slopeLeftPctPerMm) ? `${num(p.slopeLeftPctPerMm, 2)} / ${num(p.slopeRightPctPerMm, 2)}` : '—')}</td><td class="v">${esc(Number.isFinite(p.peakPositionMm) ? fmtSigned(Math.round(p.peakPositionMm * 10) / 10 + 0, 1) : '—')}</td>` : '');
  const histHtml = hist.length
    ? `<details class="sc-hist"><summary>${esc(L(`Прежние базовые профили: ${hist.length}`, `Previous baseline profiles: ${hist.length}`))}</summary><div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Ось, глубина и поле', 'Axis, depth and field'))}</th><th>${esc(L('Измерен', 'Measured'))}</th><th>${esc(L('Причина', 'Reason'))}</th><th>${esc(L('Заменён', 'Replaced'))}</th><th class="v">${esc(L('Размер поля', 'Field size'))}</th></tr></thead><tbody>${hist
        .map((h) => `<tr><td>${esc(keyText(h.key))}</td><td>${esc(fmtDate(h.date))}</td><td>${esc(baseReasonText(h.reason))}</td><td>${esc(fmtDate(String(h.replacedAt ?? '').slice(0, 10)))} · ${esc(baseReasonText(h.replacedBy))}</td><td class="v">${esc(cm(readParams(h.params).fieldWidthMm / 10, 2))}</td></tr>`)
        .join('')}</tbody></table></div><p class="sub-hint">${esc(L('Прежние базы хранятся только параметрами, без кривых.', 'Previous baselines are kept as parameters only, without curves.'))}</p></details>`
    : '';
  const title = `<h2><span class="step-no">2</span> ${esc(L('Базовые профили', 'Baseline profiles'))}</h2>`;
  const shown = shownProfileKeys(j, c);
  if (!bases.length) {
    return `<section class="start-card plates-card">${title}
      <p class="start-note">${esc(L('Базовых профилей у пучка ещё нет: загрузите файл ниже, выберите профиль и нажмите «Сделать базовым». База своя для каждой оси (поперёк, вдоль, диагональ), глубины и размера поля; обычно это профили приёмки или ввода в работу.', 'The beam has no baseline profiles yet: load a file below, pick a profile and press “Make it the baseline”. Each axis (crossline, inline, diagonal), depth and field size has its own baseline; usually these are the acceptance or commissioning profiles.'))}</p>${histHtml}</section>`;
  }
  return `<section class="start-card plates-card">${title}
    <div class="table-wrap"><table class="factors sc-bases"><thead><tr><th class="sc-show-h"><span title="${esc(L('Показать на графике', 'Show on the chart'))}">${esc(L('График', 'Chart'))}</span><span class="sc-th-sub">\u00a0</span></th><th>${esc(L('Профиль', 'Profile'))}<span class="sc-th-sub">\u00a0</span></th>${th('width', L('Поле', 'Field'), L('см', 'cm'))}${th('penumbra', L('Полутень', 'Penumbra'), L('80–20 %, Л / П, мм', '80–20 %, L / R, mm'))}${anyFff
      ? `${th('unflatness', L('Неплоскост\u00adность', 'Unflat\u00adness'), '')}${th('symmetry', L('Симметрия', 'Symmetry'), '%')}${th('slope', L('Наклон', 'Slope'), L('Л / П, %/мм', 'L / R, %/mm'))}${th('peak', L('Пик', 'Peak'), L('мм', 'mm'))}`
      : `${th('flatness', L('Неравномерность', 'Flatness'), '%')}${th('symmetry', L('Симметрия', 'Symmetry'), '%')}`}</tr></thead><tbody>${bases
      .map((b) => {
        const p = readParams(b.params);
        const on = shown.includes(b.key);
        const meta = `${fmtDate(b.date)} · ${baseReasonText(b.reason)} · ${conditionsText(b.conditions, { noField: true })}${b.file ? ` · «${b.file}»` : ''}`;
        return `<tr${on ? ' class="sc-shown"' : ''}><td class="sc-show"><input type="checkbox" data-sc-show="${esc(b.key)}" aria-label="${esc(L(`Показать на графике: ${keyText(b.key)}`, `Show on the chart: ${keyText(b.key)}`))}"${on ? ' checked' : ''}></td><td><b class="sc-key">${esc(keyText(b.key))}</b><span class="sc-meta">${esc(meta)}</span><button type="button" class="link-btn danger sc-base-del" data-dd-base-del="${esc(b.key)}">${esc(L('Удалить базу', 'Delete the baseline'))}</button></td><td class="v">${esc(num(p.fieldWidthMm / 10, 2))}</td><td class="v">${esc(`${num(p.penumbraLeftMm, 1)} / ${num(p.penumbraRightMm, 1)}`)}</td><td class="v">${esc(col1(p))}</td><td class="v">${esc(col2(p))}</td>${fffCols(p)}</tr>`;
      })
      .join('')}</tbody></table></div>
    <p class="sub-hint sc-base-hint">${esc(L('База своя для каждой оси, глубины, размера поля, клина и РИП: профили 10×10 и 30×30 или РИП 90 и 100 — разные базы, новая база одних условий не заменяет базу других. ', 'Each axis, depth, field size, wedge and SSD has its own baseline: 10×10 and 30×30 profiles, or SSD 90 and 100, are separate baselines, and a new baseline for one set of conditions does not replace another. '))}${bases.some((b) => b.recalculated) ? esc(L('У баз БВФ, поставленных до версии 0.86.5, неплоскостность, симметрия, наклон и пик пересчитаны по сохранённой кривой базы — по нынешним определениям (Fogliata 2012, 2016). ', 'For FFF baselines set before version 0.86.5, unflatness, symmetry, slope and peak are recalculated from the stored baseline curve with the current definitions (Fogliata 2012, 2016). ')) : ''}${esc(L('Галочки «График» — какие базовые профили показать справа, пока файл не загружен (сначала — поперёк и вдоль на глубине и поле, выбранных в разделе 4). ', 'The “Chart” ticks choose which baseline profiles are drawn on the right while no file is loaded (by default, crossline and inline at the depth and field chosen in section 4). '))}${esc(L('Заменить базовый профиль: загрузите файл, выберите в нём этот профиль — под сравнением будет кнопка «Заменить базовый этим профилем…» (с причиной; прежняя база останется в истории параметрами). «Удалить базу» — если база поставлена по ошибке: она убирается без следа в истории, записанные измерения остаются в журнале.', 'To replace a baseline profile, load a file and pick that profile in it: below the comparison there is “Replace the baseline with this profile…” (with a reason; the old baseline stays in the history as parameters). “Delete the baseline” is for a baseline set by mistake: it is removed without a history entry, recorded measurements stay in the journal.'))}</p>
    ${histHtml}</section>`;
}

function baseCardHtml(j, c) {
  if (isProfile()) return profileBaseCardHtml(j, c);
  const bases = depthKeys(j, c.beam.id).map((k) => depthBaseOf(j, c.beam.id, k)).filter(Boolean);
  const hist = depthBaseHistory(j, c.beam.id);
  const histHtml = hist.length
    ? `<details class="sc-hist"><summary>${esc(L(`Прежние базовые кривые: ${hist.length}`, `Previous baseline curves: ${hist.length}`))}</summary><div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Измерена', 'Measured'))}</th><th>${esc(L('Причина', 'Reason'))}</th><th>${esc(L('Заменена', 'Replaced'))}</th><th class="v">${esc(isElectron() ? 'R50' : 'PDD(10)')}</th><th>${esc(L('Условия', 'Conditions'))}</th></tr></thead><tbody>${hist
        .map((h) => {
          const p = readParams(h.params);
          return `<tr><td>${esc(fmtDate(h.date))}</td><td>${esc(baseReasonText(h.reason))}</td><td>${esc(fmtDate(String(h.replacedAt ?? '').slice(0, 10)))} · ${esc(baseReasonText(h.replacedBy))}</td><td class="v">${esc(isElectron() ? cm(p.r50Cm, 3) : pct(p.pdd10))}</td><td>${esc(conditionsText(h.conditions))}</td></tr>`;
        })
        .join('')}</tbody></table></div><p class="sub-hint">${esc(L('Прежние базы хранятся только параметрами, без кривых.', 'Previous baselines are kept as parameters only, without curves.'))}</p></details>`
    : '';
  const title = `<h2><span class="step-no">2</span> ${esc(L('Базовые кривые', 'Baseline curves'))}</h2>`;
  if (!bases.length) {
    return `<section class="start-card plates-card">${title}
      <p class="start-note">${esc(L('Базовых кривых у пучка ещё нет: загрузите файл ниже и нажмите «Сделать базовой». База своя для каждого сочетания РИП, поля, аппликатора и клина; обычно это кривые приёмки или ввода в работу, по которым настроена модель пучка в системе планирования.', 'The beam has no baseline curves yet: load a file below and press “Make it the baseline”. Each combination of SSD, field, applicator and wedge has its own baseline; usually these are the acceptance or commissioning curves the beam model in the planning system is based on.'))}</p>${histHtml}</section>`;
  }
  const el = isElectron();
  const num = (v, d) => (Number.isFinite(v) ? fmt(v, d) : '—');
  // названия — HTML с индексами; без перевода в заглавные (d_max, z_ref)
  const th = (tip, name, unit) => `<th class="v"><span class="nocase"${depthTip(tip)}>${name}</span><span class="sc-th-sub">${esc(unit || '\u00a0')}</span></th>`;
  const cols = el
    ? [['r50', 'R<sub>50</sub>', L('см', 'cm'), 'r50Cm', 3], ['r90', 'R<sub>80</sub>', L('см', 'cm'), 'r80Cm', 2], ['rp', 'R<sub>p</sub>', L('см', 'cm'), 'rpCm', 2], ['zref', 'z<sub>ref</sub>', L('см', 'cm'), 'zrefCm', 3]]
    : [['zmax', 'd<sub>max</sub>', L('см', 'cm'), 'zmaxCm', 2], ['pdd10', 'PDD(10)', '%', 'pdd10', 2], ['ratio', 'PDD<sub>20,10</sub>', '', 'ratio2010', 4], ['tpr', 'TPR<sub>20,10</sub>', '', 'tpr2010', 4]];
  const shown = shownPddKeys(j, c);
  return `<section class="start-card plates-card">${title}
    <div class="table-wrap"><table class="factors sc-bases"><thead><tr><th class="sc-show-h"><span title="${esc(L('Показать на графике', 'Show on the chart'))}">${esc(L('График', 'Chart'))}</span><span class="sc-th-sub">\u00a0</span></th><th>${esc(L('Кривая', 'Curve'))}<span class="sc-th-sub">\u00a0</span></th>${cols.map(([tip, name, unit]) => th(tip, name, unit)).join('')}</tr></thead><tbody>${bases
      .map((b) => {
        const p = readParams(b.params);
        const on = shown.includes(b.key);
        const meta = [fmtDate(b.date), baseReasonText(b.reason), conditionsText(b.conditions, { noKey: true }), b.file ? `«${b.file}»` : '', b.staff].filter((x) => x && x !== '—').join(' · ');
        return `<tr${on ? ' class="sc-shown"' : ''}><td class="sc-show"><input type="checkbox" data-sc-show="${esc(b.key)}" aria-label="${esc(L(`Показать на графике: ${pddKeyText(b.key)}`, `Show on the chart: ${pddKeyText(b.key)}`))}"${on ? ' checked' : ''}></td><td><b class="sc-key">${esc(pddKeyText(b.key))}</b><span class="sc-meta">${esc(meta)}</span>${b.notes ? `<span class="sc-meta">${esc(b.notes)}</span>` : ''}<button type="button" class="link-btn danger sc-base-del" data-dd-base-del="${esc(b.key)}">${esc(L('Удалить базу', 'Delete the baseline'))}</button></td>${cols.map(([, , , k, d]) => `<td class="v">${esc(num(p[k], d))}</td>`).join('')}</tr>`;
      })
      .join('')}</tbody></table></div>
    <p class="sub-hint sc-base-hint">${esc(L('База своя для каждого сочетания РИП, поля, аппликатора и клина: кривые 10×10 и 30×30 или РИП 90 и 100 — разные базы, новая база одних условий не заменяет базу других. Галочки «График» — какие базовые кривые показать справа, пока файл не загружен. ', 'Each combination of SSD, field, applicator and wedge has its own baseline: 10×10 and 30×30 curves, or SSD 90 and 100, are separate baselines, and a new baseline for one set of conditions does not replace another. The “Chart” ticks choose which baseline curves are drawn on the right while no file is loaded. '))}${esc(L('Заменить базовую кривую: загрузите файл и выберите в нём кривую тех же условий — под сравнением будет кнопка «Заменить базовую этой кривой…» (с причиной; прежняя база останется в истории параметрами). «Удалить базу» — если база поставлена по ошибке: она убирается без следа в истории, записанные измерения остаются в журнале.', 'To replace a baseline curve, load a file and pick a curve with the same conditions: below the comparison there is “Replace the baseline with this curve…” (with a reason; the old baseline stays in the history as parameters). “Delete the baseline” is for a baseline set by mistake: it is removed without a history entry, recorded measurements stay in the journal.'))}</p>
    ${histHtml}</section>`;
}

function fileCardHtml(j, c) {
  const prof = isProfile();
  const list = loaded?.list ?? [];
  const curItem = list[loaded?.index ?? 0];
  const base = curItem ? baseFor(j, c.beam.id, curItem.key) : null;
  // поле (у PDD ещё РИП и аппликатор) — в ключе: в описании кривой их не повторять
  const itemText = (x) => `${kText(x.key)} — ${curveLabel({ ...x.curve, meta: { ...x.curve.meta, fieldCm: null, ...(prof ? {} : { ssdCm: null, applicator: '' }) } })} · ${baseFor(j, c.beam.id, x.key) ? L('база есть', 'has a baseline') : L('базы нет', 'no baseline')}`;
  const pick = list.length > 1
    ? `<div class="field span-2"><label for="sc_curve">${esc(prof ? L('Профиль из файла', 'Profile from the file') : L('Кривая из файла', 'Curve from the file'))}</label><select id="sc_curve">${list.map((x, i) => opt(String(i), `${i + 1}. ${itemText(x)}${x.other ? ` — ${L('другой вид излучения', 'other radiation type')}` : ''}`, String(loaded.index))).join('')}</select></div>`
    : '';
  const cur = curItem?.curve;
  const qSel = !prof && isElectron() && cur
    ? `<div class="field"><label for="sc_quantity">${esc(L('Величина кривой', 'Curve quantity'))}</label><select id="sc_quantity">${opt('dose', L('доза', 'dose'), draft.quantity || cur.meta?.quantity || 'dose')}${opt('ionization', L('ионизация (камера без пересчёта)', 'ionization (chamber, not converted)'), draft.quantity || cur.meta?.quantity || 'dose')}</select></div>`
    : '';
  const one = list.length === 1 ? ` (${kText(list[0].key)})` : '';
  const fileLine = loaded
    ? list.length
      ? `<p class="sub-hint">${loaded.pasted ? `${esc(L('Таблица', 'Table'))}${loaded.src ? ` (${esc(loaded.src)})` : ''}` : `${esc(L('Файл', 'File'))} «${esc(loaded.name)}»`}: ${esc(prof ? L(`профилей — ${list.length}`, `profiles: ${list.length}`) : L(`кривых PDD — ${list.length}`, `PDD curves: ${list.length}`))}${esc(one)}${loaded.date ? `; ${esc(L('дата в файле', 'date in the file'))} ${esc(fmtDate(loaded.date))}` : ''}.</p>`
      : `<p class="jlink-st warn">${esc(loaded.pasted ? L('В таблице нет кривой этого вида.', 'The table has no curve of this type.') : prof ? L(`В файле «${loaded.name}» нет профилей с осью и глубиной.`, `The file “${loaded.name}” has no profiles with an axis and depth.`) : L(`В файле «${loaded.name}» нет кривых глубинной дозы (PDD).`, `The file “${loaded.name}” has no depth-dose (PDD) curves.`))}</p>`
    : '';
  const fields = loaded && list.length
    ? `<div class="grid">${pick}${qSel}</div>${condHtml(curItem)}<div class="grid">
        <div class="field"><label for="sc_date">${esc(L('Дата измерения', 'Measurement date'))}</label><input type="date" id="sc_date" value="${esc(measDate || loaded.date || today())}"></div>
        <div class="field span-2"><label for="sc_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="sc_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
        <div class="field span-2"><label for="sc_notes">${esc(L('Примечание', 'Notes'))}</label><input type="text" id="sc_notes" data-d="notes" value="${esc(draft.notes)}"></div>
      </div>
      <div id="sc-result" aria-live="polite"></div>
      ${actionsHtml(base)}${batchHtml(j, c)}`
    : '';
  return `<section class="start-card plates-card"><h2><span class="step-no">3</span> ${esc(L('Новое измерение', 'New measurement'))}</h2>
    <div class="actions sc-file"><button type="button"${loaded ? '' : ' class="primary"'} data-dd="file">${esc(loaded ? L('Другой файл…', 'Another file…') : L('Загрузить файл сканера…', 'Load a scanner file…'))}</button><input type="file" id="sc_file" accept=".mcc,.txt,.snctxt,.sncxml,.xml,.asc,.csv,.tsv,.dat" hidden>${loaded ? `<button type="button" data-dd="clear">${esc(loaded.pasted ? L('Убрать таблицу', 'Remove the table') : L('Убрать файл', 'Remove the file'))}</button>` : ''}</div>
    <p class="sub-hint">${esc(prof
      ? L('Форматы: PTW MCC (BEAMSCAN, MEPHYSTO), Sun Nuclear SNCTXT и XML (.sncxml), IBA ASCII (.asc), Oncentra — в них записаны ось и глубина профиля. Из файла берутся профили поперёк, вдоль и по диагонали; при нескольких — выберите нужный. Положение фантома и детектор — как у базы: оси берутся как в файле.', 'Formats: PTW MCC (BEAMSCAN, MEPHYSTO), Sun Nuclear SNCTXT and XML (.sncxml), IBA ASCII (.asc), Oncentra: they record the profile axis and depth. Crossline, inline and diagonal profiles are taken from the file; if there are several, pick one. Phantom setup and detector as for the baseline: the axes are taken as in the file.')
      : L('Форматы: PTW MCC (BEAMSCAN, MEPHYSTO), Sun Nuclear SNCTXT и XML (.sncxml), IBA ASCII (.asc), Oncentra, два столбца «глубина значение» (CSV или TXT, глубина в мм). Из файла берутся кривые PDD; при нескольких — выберите нужную.', 'Formats: PTW MCC (BEAMSCAN, MEPHYSTO), Sun Nuclear SNCTXT and XML (.sncxml), IBA ASCII (.asc), Oncentra, two columns “depth value” (CSV or TXT, depth in mm). PDD curves are taken from the file; if there are several, pick one.'))}</p>
    ${pasteHtml()}${fileLine}${fields}</section>`;
}

/** Условия кривой: из файла, а если их там нет — вручную (с 0.88.1); по ним выбирается база тех же условий. */
function condHtml(item) {
  if (!item || !loaded) return '';
  const orig = loaded.parsed.curves[item.index];
  const raw = loaded.raw[item.index] ?? {};
  const val = (f) => (has(raw[f]) ? raw[f] : fileCond(orig, f));
  const ph = esc(L('нет в файле', 'not in the file'));
  const inp = (f, label, tip = '') => `<div class="field"><label for="sc_c_${f}"${tip}>${esc(label)}</label><input type="text"${f === 'app' ? '' : ' inputmode="decimal"'} id="sc_c_${f}" data-cond="${f}" value="${esc(val(f))}" placeholder="${loaded.pasted ? '' : ph}"></div>`;
  const missing = [
    !has(val('ssd')) && !isProfile() ? L('РИП', 'SSD') : '',
    !has(val('fx')) ? L('размер поля', 'field size') : '',
  ].filter(Boolean);
  const named = loaded.fromName?.[item.index];
  const hint = missing.length
    ? `<p class="jlink-st warn">${esc(loaded.pasted
      ? L(`Укажите ${missing.join(' и ')}: по ним кривая сравнивается с базой тех же условий.`, `Enter the ${missing.join(' and ')}: the curve is compared with the baseline of the same conditions by them.`)
      : L(`В файле не записаны ${missing.join(' и ')} — введите их: по ним кривая сравнивается с базой тех же условий.`, `The file does not record the ${missing.join(' and ')}: enter them, the curve is compared with the baseline of the same conditions by them.`))}</p>`
    : '';
  const nameHint = named ? `<p class="sub-hint">${esc(L(`РИП и поле, которых нет в файле, взяты из его имени «${loaded.name}» — проверьте.`, `The SSD and field missing in the file are taken from its name “${loaded.name}”: check them.`))}</p>` : '';
  return `<div class="sc-cond"><p class="sc-cond-h"${depthTip('cond')}>${esc(L('Условия кривой', 'Curve conditions'))}</p><div class="grid">
      ${inp('ssd', L('РИП, см', 'SSD, cm'))}${inp('fx', L('Поле X, см', 'Field X, cm'))}${inp('fy', L('Поле Y, см', 'Field Y, cm'))}
      ${isElectron() ? inp('app', L('Аппликатор', 'Applicator')) : inp('wedge', L('Клин, °', 'Wedge, °'))}</div>${hint}${nameHint}</div>`;
}

/** Ввод кривой таблицей — из системы планирования, Excel или вручную (с 0.88.1), как на листе «Выходные факторы». */
function pasteHtml() {
  const prof = isProfile();
  const unitSel = `<select id="sc_tunit" data-d="tableUnit">${opt('mm', L('мм', 'mm'), draft.tableUnit)}${opt('cm', L('см', 'cm'), draft.tableUnit)}</select>`;
  const profFields = prof
    ? `<div class="field"><label for="sc_taxis">${esc(L('Ось профиля', 'Profile axis'))}</label><select id="sc_taxis" data-d="tableAxis">${opt('x', profileAxisText('x'), draft.tableAxis)}${opt('y', profileAxisText('y'), draft.tableAxis)}</select></div>
      <div class="field"><label for="sc_tdepth">${esc(L('Глубина профиля, см', 'Profile depth, cm'))}</label><input type="text" inputmode="decimal" id="sc_tdepth" data-d="tableDepth" value="${esc(draft.tableDepth)}"></div>`
    : '';
  return `<details class="sc-paste"${!loaded && (pasteOpen || has(draft.tableText)) ? ' open' : ''}><summary>${esc(L('Ввести кривую таблицей (из системы планирования, Excel или вручную)', 'Enter a curve as a table (from the TPS, Excel or by hand)'))}</summary>
    <div class="grid">
      <div class="field span-2"><label for="sc_table"${depthTip('table')}>${esc(prof ? L('Таблица: положение; значение', 'Table: position; value') : L('Таблица: глубина; значение', 'Table: depth; value'))}</label><textarea id="sc_table" data-d="tableText" rows="6" spellcheck="false" placeholder="${esc(prof ? '-60\t3,1\n-50\t48,2\n-45\t96,5\n…' : '0\t48,5\n5\t89,1\n10\t98,9\n15\t100\n…')}">${esc(draft.tableText)}</textarea></div>
      <div class="field"><label for="sc_tsrc">${esc(L('Откуда', 'Source'))}</label><input type="text" id="sc_tsrc" data-d="tableSrc" value="${esc(draft.tableSrc)}" placeholder="${esc(L('Eclipse, Monaco, сканер…', 'Eclipse, Monaco, scanner…'))}"></div>
      <div class="field"><label for="sc_tunit">${esc(prof ? L('Положение в', 'Position in') : L('Глубина в', 'Depth in'))}</label>${unitSel}</div>
      ${profFields}
    </div>
    <p class="sub-hint">${esc(prof
      ? L('В строке — положение и значение через табуляцию, «;» или пробел (можно скопировать два столбца из Excel или системы планирования), не меньше 7 точек. Значения — в любых единицах: профиль нормируется на ось. Размер поля, РИП и клин — в полях «Условия кривой» после «Принять таблицу».', 'Each line: position and value separated by a tab, “;” or a space (two columns can be copied from Excel or the TPS), at least 7 points. Values in any units: the profile is normalized to the axis. Field size, SSD and wedge go in “Curve conditions” after “Accept the table”.')
      : L('В строке — глубина и значение через табуляцию, «;» или пробел (можно скопировать два столбца из Excel или системы планирования), не меньше 5 точек. Значения — в любых единицах: кривая нормируется на максимум. РИП, поле и клин — в полях «Условия кривой» после «Принять таблицу».', 'Each line: depth and value separated by a tab, “;” or a space (two columns can be copied from Excel or the TPS), at least 5 points. Values in any units: the curve is normalized to the maximum. SSD, field and wedge go in “Curve conditions” after “Accept the table”.'))}</p>
    <div class="actions"><button type="button" data-dd="paste">${esc(L('Принять таблицу', 'Accept the table'))}</button></div></details>`;
}

/** Кривые файла (своего вида излучения и вида листа): без базы и с базой у пучка. */
function fileItems(j, c) {
  const items = (loaded?.list ?? []).filter((x) => !x.other);
  return {
    noBase: items.filter((x) => !baseFor(j, c.beam.id, x.key)),
    withBase: items.filter((x) => baseFor(j, c.beam.id, x.key)),
  };
}

/** Кнопки «для всех кривых файла»: в одном файле обычно профили поперёк и вдоль или PDD нескольких полей. */
function batchHtml(j, c) {
  const { noBase, withBase } = fileItems(j, c);
  const prof = isProfile();
  const btns = [
    noBase.length >= 2 ? `<button type="button" data-dd="base-all">${esc(prof ? L(`Сделать базовыми все профили файла без базы (${noBase.length})`, `Make all profiles of the file without a baseline the baseline (${noBase.length})`) : L(`Сделать базовыми все кривые файла без базы (${noBase.length})`, `Make all curves of the file without a baseline the baseline (${noBase.length})`))}</button>` : '',
    withBase.length >= 2 && !replacing ? `<button type="button" data-dd="record-all">${esc(prof ? L(`Записать в журнал все профили файла с базой (${withBase.length})`, `Record all profiles of the file with a baseline (${withBase.length})`) : L(`Записать в журнал все кривые файла с базой (${withBase.length})`, `Record all curves of the file with a baseline (${withBase.length})`))}</button>` : '',
  ].filter(Boolean);
  return btns.length ? `<div class="actions sc-batch">${btns.join('')}</div>` : '';
}

function actionsHtml(base) {
  const prof = isProfile();
  const reasonSel = (cur) => `<select id="sc_reason" aria-label="${esc(L('Причина', 'Reason'))}">${opt('', L('— причина замены —', '— reason for replacing —'), cur)}${Object.keys(BASE_REASONS).filter((k) => k !== 'commissioning').map((k) => opt(k, baseReasonText(k), cur)).join('')}</select>`;
  if (!base) {
    return `<div class="actions"><button type="button" class="primary" data-dd="base">${esc(prof ? L('Сделать базовым', 'Make it the baseline') : L('Сделать базовой', 'Make it the baseline'))}</button></div>
      <p class="start-note">${esc(prof
        ? L('Базовый профиль хранится в журнале целиком (нормированным на значение на оси); с ним сравниваются следующие измерения этой оси, глубины, поля, клина и РИП.', 'The baseline profile is kept in the journal in full (normalized to the axis value); later measurements of this axis, depth, field, wedge and SSD are compared with it.')
        : L('Базовая кривая хранится в журнале целиком (нормированной на максимум); с ней сравниваются следующие измерения тех же РИП, поля, аппликатора и клина.', 'The baseline curve is kept in the journal in full (normalized to the maximum); later measurements at the same SSD, field, applicator and wedge are compared with it.'))}</p>`;
  }
  if (replacing) {
    return `<div class="sc-replace"><p>${esc(prof
      ? L('Этот профиль станет базовым для своих оси, глубины, поля, клина и РИП; прежний останется в истории пучка параметрами, без кривой. Измерения, уже записанные с прежней базой, не пересчитываются.', 'This profile becomes the baseline for its axis, depth, field, wedge and SSD; the previous one stays in the beam history as parameters, without the curve. Measurements already recorded against the previous baseline are not recalculated.')
      : L('Эта кривая станет базовой для своих РИП, поля, аппликатора и клина; прежняя база останется в истории пучка параметрами, без кривой. Измерения, уже записанные с прежней базой, не пересчитываются.', 'This curve becomes the baseline for its SSD, field, applicator and wedge; the previous baseline stays in the beam history as parameters, without the curve. Measurements already recorded against the previous baseline are not recalculated.'))}</p>
      <div class="actions">${reasonSel(draft.reason)}<button type="button" class="primary" data-dd="base">${esc(prof ? L('Заменить базовый', 'Replace the baseline') : L('Заменить базовую', 'Replace the baseline'))}</button><button type="button" data-dd="cancel">${esc(L('Отмена', 'Cancel'))}</button></div></div>`;
  }
  return `<div class="actions"><button type="button" class="primary" data-dd="record">${esc(L('Записать в журнал', 'Record to journal'))}</button><button type="button" data-dd="replace">${esc(prof ? L('Заменить базовый этим профилем…', 'Replace the baseline with this profile…') : L('Заменить базовую этой кривой…', 'Replace the baseline with this curve…'))}</button></div>
    <p class="start-note">${esc(prof
      ? L('В журнал записываются параметры и сравнение с базой, профиль не хранится. Та же дата того же пучка и тех же условий (ось, глубина, поле, клин, РИП) заменяется.', 'The parameters and the comparison with the baseline are recorded; the profile is not kept. The same date of the same beam and conditions (axis, depth, field, wedge, SSD) is replaced.')
      : L('В журнал записываются параметры и сравнение с базой, кривая не хранится. Та же дата того же пучка и тех же условий (РИП, поле, аппликатор, клин) заменяется.', 'The parameters and the comparison with the baseline are recorded; the curve is not kept. The same date of the same beam and conditions (SSD, field, applicator, wedge) is replaced.'))}</p>`;
}

/** Ключи профилей пучка (базы, прежние базы, измерения) и выбранный для тренда. */
function profileKeys(j, c) {
  const keys = new Set([
    ...Object.keys(profileBasesOf(j, c.beam.id)),
    ...profileBaseHistory(j, c.beam.id).map((h) => h.key),
    ...(j.scanChecks ?? []).filter((x) => x.kind === 'profile' && x.beamId === c.beam.id).map((x) => x.key),
  ].filter(Boolean));
  const list = [...keys].sort((a, b) => {
    const pa = parseProfileKey(a);
    const pb = parseProfileKey(b);
    return String(pa.axis).localeCompare(String(pb.axis)) || pa.depthMm - pb.depthMm || (pa.ssdCm ?? 0) - (pb.ssdCm ?? 0);
  });
  return { list, key: list.includes(draft.profKey) ? draft.profKey : list[0] ?? '' };
}

/** Ключи PDD пучка (базы, прежние базы, измерения) и выбранный для тренда. */
function pddKeysSel(j, c) {
  const list = depthKeys(j, c.beam.id);
  if (list.includes(draft.pddKey)) return { list, key: draft.pddKey };
  // по умолчанию — опорные условия: РИП 100 см и поле 10×10, затем любое 10×10, затем первое
  const is10 = (k) => { const p = parsePddKey(k); return p.fieldCm?.[0] === 10 && p.fieldCm?.[1] === 10 && !p.wedge; };
  const key = list.find((k) => is10(k) && parsePddKey(k).ssdCm === 100) ?? list.find(is10) ?? list[0] ?? '';
  return { list, key };
}

/** Базовые кривые PDD на графике без файла: отмеченные галочками или, по умолчанию, выбранная в тренде. */
function shownPddKeys(j, c) {
  const bases = Object.keys(depthBasesOf(j, c.beam.id));
  const order = depthKeys(j, c.beam.id);
  if (Array.isArray(draft.pddShow)) return order.filter((k) => draft.pddShow.includes(k) && bases.includes(k));
  const key = pddKeysSel(j, c).key;
  const ref = bases.includes(key) ? key : order.find((k) => bases.includes(k));
  return ref ? [ref] : [];
}

/** Базовые профили на графике без файла: отмеченные галочками или, по умолчанию, все оси на глубине и поле выбранного профиля. */
function shownProfileKeys(j, c) {
  const bases = Object.keys(profileBasesOf(j, c.beam.id));
  const order = (a, b) => { const pa = parseProfileKey(a); const pb = parseProfileKey(b); return String(pa.axis).localeCompare(String(pb.axis)) || pa.depthMm - pb.depthMm || (pa.fieldCm?.[0] ?? 0) - (pb.fieldCm?.[0] ?? 0) || (pa.ssdCm ?? 0) - (pb.ssdCm ?? 0); };
  if (Array.isArray(draft.showKeys)) return draft.showKeys.filter((k) => bases.includes(k)).sort(order);
  const key = profileKeys(j, c).key;
  const group = (k) => { const p = parseProfileKey(k); return `${p.depthMm}@${(p.fieldCm ?? []).join('x')}@${p.wedge || 0}@${p.ssdCm ?? ''}`; };
  const ref = bases.includes(key) ? key : bases.slice().sort(order)[0];
  return ref ? bases.filter((k) => group(k) === group(ref)).sort(order) : [];
}

/**
 * Что делать, если измерение вне допуска (AAPM MPPG 8.b, разд. 8–10; TG-142): числа допуска листа — уровни действия;
 * порядок: проверить измерение → повторить → сверить с другими проверками → инженер и подстройка → связанные проверки
 * и модель СП → базу менять только при намеренном изменении пучка → записать и сообщить.
 */
function outHelpHtml(open = false) {
  const prof = isProfile();
  const steps = [
    L(`Проверьте само измерение: РИП и глубину, уровень и выравнивание бака, ${prof ? 'центрирование детектора и ось профиля (не перепутаны ли поперёк и вдоль)' : 'положение эффективной точки детектора (сдвиг по глубине)'}, поле и клин, детектор и опорную камеру, нормировку и сглаживание в программе сканера. Условия должны быть те же, что у базы.`,
      `Check the measurement itself: SSD and depth, tank level and alignment, ${prof ? 'detector centring and the profile axis (crossline and inline not swapped)' : 'the effective point of the detector (depth shift)'}, field and wedge, detector and reference chamber, normalization and smoothing in the scanner software. The conditions must be those of the baseline.`),
    L('Повторите измерение. Если отклонение не повторилось — запишите повторное и в примечании укажите, что было не так.', 'Repeat the measurement. If the deviation does not recur, record the repeat and note what was wrong.'),
    L('Сверьте с другими проверками того же параметра: ежедневным прибором, матрицей, выходом и качеством пучка (TPR₂₀,₁₀ или R₅₀) в «Журнале и трендах». Изменение энергии сказывается сразу на PDD, профилях и выходе; при сомнении — от ежедневного прибора к матрице и к баку.', 'Compare with other checks of the same parameter: the daily device, the array, the output and the beam quality (TPR₂₀,₁₀ or R₅₀) in “Journal and trends”. An energy change shows in PDD, profiles and output together; when in doubt, escalate from the daily device to the array and to the water tank.'),
    L('Если отклонение подтвердилось — медицинский физик решает, можно ли продолжать лечение полностью или только для части методик, и вместе с инженером ищет причину и подстраивает пучок. После подстройки повторите связанные проверки (выход, PDD, профили) и сверьте их с моделью пучка в системе планирования: подстройка может нарушить согласие с моделью.', 'If the deviation is confirmed, the medical physicist decides whether treatment can continue fully or only for some techniques, and finds the cause and adjusts the beam with the engineer. After the adjustment repeat the related checks (output, PDD, profiles) and compare them with the beam model in the treatment planning system: an adjustment can break the agreement with the model.'),
    L(`Базу не заменяйте, чтобы «догнать» дрейф. Новая база — только после намеренного изменения пучка (перестройка энергии, ремонт, замена узлов) и сверки с моделью системы планирования; тогда — «${prof ? 'Заменить базовый этим профилем…' : 'Заменить базовую этой кривой…'}» с причиной.`, `Do not replace the baseline to “catch up” with a drift. A new baseline is set only after an intentional beam change (energy retuning, repair, part replacement) and a check against the planning system model; then use “Replace the baseline with this ${prof ? 'profile' : 'curve'}…” with a reason.`),
    L('Запишите, что нашли и что сделали (примечание к измерению), и сообщите всем, кого это касается.', 'Record what was found and what was done (a note to the measurement) and tell everyone concerned.'),
  ];
  return `<details class="sc-outhelp"${open ? ' open' : ''}><summary>${esc(L('Измерение вне допуска: что делать', 'Measurement out of tolerance: what to do'))}</summary>
    <p>${esc(L('Числа допуска на этом листе (MPPG 8.b, табл. 4, или TG-142) — уровни действия: за ними качество лечения может пострадать. Выход за допуск — повод найти причину, а не готовый вывод о неисправности ускорителя.', 'The tolerance values on this sheet (MPPG 8.b Table 4 or TG-142) are action limits: beyond them treatment quality may suffer. Exceeding one is a reason to find the cause, not a ready verdict that the linac is faulty.'))}</p>
    <ol>${steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    <p class="src">${esc(L('AAPM MPPG 8.b (Krauss et al. 2023), разд. 8–10; AAPM TG-142 (Klein et al. 2009).', 'AAPM MPPG 8.b (Krauss et al. 2023), Sections 8–10; AAPM TG-142 (Klein et al. 2009).'))}</p></details>`;
}

function profileHistoryHtml(j, c) {
  const tk = tolKey();
  const { list, key } = profileKeys(j, c);
  const tolSel = `<div class="field sc-tol"><label for="sc_tol"><span${depthTip('proftol')}>${esc(L('Допуски', 'Tolerances'))}</span></label><select id="sc_tol">${opt('mppg8b', 'AAPM MPPG 8.b', tk)}${opt('tg142', 'AAPM TG-142', tk)}</select></div>`;
  const keySel = list.length ? `<div class="field span-2"><label for="sc_key">${esc(L('Ось, глубина и поле', 'Axis, depth and field'))}</label><select id="sc_key">${list.map((k) => opt(k, keyText(k), key)).join('')}</select></div>` : '';
  const s = key ? profileSeries(j, c.beam.id, key, { tolKey: tk }) : null;
  const recs = (j.scanChecks ?? []).filter((x) => x.kind === 'profile' && x.beamId === c.beam.id && x.key === key).slice().reverse();
  const table = recs.length
    ? `<div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th class="v"><span${depthTip('width')}>${esc(L('Размер поля', 'Field size'))}</span></th><th class="v"><span${depthTip('penumbra')}>${esc(L('Полутень Л / П, мм', 'Penumbra L / R, mm'))}</span></th><th class="v"><span${depthTip('flatness')}>${esc(L('Неравном.', 'Flatness'))}</span></th><th class="v"><span${depthTip('symmetry')}>${esc(L('Симметрия', 'Symmetry'))}</span></th><th class="v"><span${depthTip('oaf')}>${esc(L('OAF от базы', 'OAF from baseline'))}</span></th><th class="v"><span${depthTip('dd')}>DD, %</span></th><th class="v"><span class="nocase"${depthTip('dd')}>γ 1 %/1 ${esc(L('мм', 'mm'))}</span></th><th>${esc(L('Условия', 'Conditions'))}</th><th>${esc(L('Сотрудники', 'Staff'))}</th><th></th></tr></thead><tbody>${recs
        .map((r) => {
          const p = readParams(r.params);
          const cmp = readParams(r.compare);
          const st = s?.points.find((x) => x.recordId === r.id)?.status;
          const flat = p.fff ? `${L('БВФ', 'FFF')} ${fmt(p.unflatness, 3)}` : pct(p.flatnessIec);
          return `<tr class="${st === 'out' ? 'st-out' : ''}"><td>${esc(fmtDate(r.date))}</td><td class="v">${esc(cm(p.fieldWidthMm / 10, 2))}</td><td class="v">${esc(`${Number.isFinite(p.penumbraLeftMm) ? fmt(p.penumbraLeftMm, 1) : '—'} / ${Number.isFinite(p.penumbraRightMm) ? fmt(p.penumbraRightMm, 1) : '—'}`)}</td><td class="v">${esc(flat)}</td><td class="v">${esc(pct(p.symmetryIec))}</td><td class="v">${esc(dpct(cmp.oafMaxPct))}</td><td class="v">${esc(Number.isFinite(cmp.ddMaxPct) ? fmt(cmp.ddMaxPct, 2) : '—')}</td><td class="v">${esc(Number.isFinite(cmp.gamma11Pct) ? `${fmt(cmp.gamma11Pct, 1)} %` : '—')}</td><td>${r.compare?.sameConditions ? esc(L('как у базы', 'as baseline')) : `<span class="jlink-st warn">${esc(L('другие — в тренд не входит', 'different: not in the trend'))}</span>`}</td><td>${esc(r.staff || '')}</td><td><button type="button" class="link-btn danger" data-dd-del="${esc(r.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
        })
        .join('')}</tbody></table></div>`
    : `<p class="sub-hint">${esc(key ? L('Измерений этого профиля пока нет.', 'No measurements of this profile yet.') : L('Профилей этого пучка пока нет.', 'No profiles of this beam yet.'))}</p>`;
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> ${esc(L('Тренд и измерения профиля', 'Trend and measurements of the profile'))}</h2>
    <div class="grid">${keySel}${tolSel}</div>
    <div class="chart-box" id="sc-trend"></div>
    <div class="chart-legend" id="sc-trend-legend"></div>
    ${table}${outHelpHtml(s?.points.filter((p) => p.status === 'ok' || p.status === 'out').at(-1)?.status === 'out')}</section>`;
}

function historyCardHtml(j, c) {
  if (isProfile()) return profileHistoryHtml(j, c);
  const tk = tolKey();
  const { list, key } = pddKeysSel(j, c);
  const keySel = list.length ? `<div class="field span-2"><label for="sc_key">${esc(L('РИП, поле, аппликатор и клин', 'SSD, field, applicator and wedge'))}</label><select id="sc_key">${list.map((k) => opt(k, pddKeyText(k), key)).join('')}</select></div>` : '';
  const recs = (j.scanChecks ?? []).filter((x) => x.kind === 'pdd' && x.beamId === c.beam.id && x.key === key).slice().reverse();
  const tolSel = `<div class="field sc-tol"><label for="sc_tol"><span${depthTip('tolset')}>${esc(L('Допуски', 'Tolerances'))}</span></label><select id="sc_tol">${opt('mppg8b', 'AAPM MPPG 8.b', tk)}${opt('tg142', 'AAPM TG-142', tk)}</select></div>`;
  const s = key ? depthSeries(j, c.beam.id, { key, tolKey: tk }) : null;
  const unit = isElectron() ? L('мм', 'mm') : '%';
  const table = recs.length
    ? `<div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th class="v">${sub(isElectron() ? 'R_50' : 'PDD(10)')}</th><th class="v">${esc(L('От базы', 'From baseline'))}</th><th class="v"><span${depthTip('dd')}>DD, %</span></th><th class="v"><span class="nocase"${depthTip('dd')}>γ 1 %/1 ${esc(L('мм', 'mm'))}</span></th><th>${esc(L('Условия', 'Conditions'))}</th><th>${esc(L('Сотрудники', 'Staff'))}</th><th></th></tr></thead><tbody>${recs
        .map((r) => {
          const p = readParams(r.params);
          const cmp = readParams(r.compare);
          const st = s?.points.find((x) => x.recordId === r.id)?.status;
          return `<tr class="${st === 'out' ? 'st-out' : ''}"><td>${esc(fmtDate(r.date))}</td><td class="v">${esc(isElectron() ? cm(p.r50Cm, 3) : pct(p.pdd10))}</td><td class="v">${Number.isFinite(cmp.deviation) ? `${esc(fmtSigned(cmp.deviation, isElectron() ? 1 : 2))} ${esc(unit)}` : '—'}</td><td class="v">${esc(Number.isFinite(cmp.ddMaxPct) ? fmt(cmp.ddMaxPct, 2) : '—')}</td><td class="v">${esc(Number.isFinite(cmp.gamma11Pct) ? `${fmt(cmp.gamma11Pct, 1)} %` : '—')}</td><td>${r.compare?.sameConditions ? esc(L('как у базы', 'as baseline')) : `<span class="jlink-st warn">${esc(L('другие — в тренд не входит', 'different: not in the trend'))}</span>`}</td><td>${esc(r.staff || '')}</td><td><button type="button" class="link-btn danger" data-dd-del="${esc(r.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
        })
        .join('')}</tbody></table></div>`
    : `<p class="sub-hint">${esc(key ? L('Измерений с этими условиями пока нет.', 'No measurements with these conditions yet.') : L('Измерений этого пучка пока нет.', 'No measurements of this beam yet.'))}</p>`;
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> ${esc(L('Тренд и измерения пучка', 'Trend and measurements of the beam'))}</h2>
    <div class="grid">${keySel}${tolSel}</div>
    <div class="chart-box" id="sc-trend"></div>
    <div class="chart-legend" id="sc-trend-legend"></div>
    ${table}${outHelpHtml(s?.points.filter((p) => p.status === 'ok' || p.status === 'out').at(-1)?.status === 'out')}</section>`;
}

function emptyHtml() {
  return `<section class="start-card plates-card"><h2>${esc(L('PDD и профили', 'PDD and profiles'))}</h2>
    <p class="start-when">${esc(isElectron() ? L('Нужны аппарат и его пучки электронов в журнале отделения.', 'A machine and its electron beams are needed in the department journal.') : L('Нужны аппарат и его пучки фотонов в журнале отделения.', 'A machine and its photon beams are needed in the department journal.'))}</p>
    <div class="start-row"><a class="start-go" href="#equipment" data-goto="equipment"><span>${esc(L('Оборудование', 'Equipment'))}</span><small>${esc(L('аппараты и пучки, камеры, электрометры', 'machines and beams, chambers, electrometers'))}</small></a></div></section>`;
}

// ------------------------------------------------------------ расчёт текущей кривой
function analyzedNow() {
  if (!loaded?.list?.length) return null;
  return analyzeItem(loaded.list[loaded.index] ?? loaded.list[0]);
}

/** Расчёт кривой файла item (профиль — с точками OAF по базе того же ключа). */
function analyzeItem(item) {
  if (isProfile()) {
    // точки OAF — по базе той же оси и глубины, чтобы сравнивать в тех же положениях
    const j = getJournal();
    const beam = current(j).beam;
    const base = beam ? profileBaseOf(j, beam.id, item.key) : null;
    const a = analyzeProfile(item.curve, { fff: !isElectron() && !!beam?.form?.meta_fff, oafXs: base ? baseOafXs(base) : null, key: item.key });
    if (a.error) return { error: a.error, item };
    return { ...a, item, conditions: { ...curveConditions(item.curve), fff: !!a.params.fff } };
  }
  const quantity = isElectron() ? draft.quantity || item.curve.meta?.quantity || 'dose' : '';
  // БВФ — по файлу или по признаку пучка журнала
  const beam = current(getJournal()).beam;
  const a = analyzeDepthCurve(item.curve, kind, { quantity, fff: !isElectron() && !!beam?.form?.meta_fff });
  if (a.error) return { error: a.error, item };
  return { ...a, key: item.key, item, conditions: { ...curveConditions(item.curve, a.quantity), fff: !!a.params.fff } };
}

function renderProfileResult(j, c, out, a) {
  const base = profileBaseOf(j, c.beam.id, a.key);
  const tk = tolKey();
  const cmp = base ? compareProfile(base, a, a.conditions, { tolKey: tk }) : null;
  const head = cmp && Number.isFinite(cmp.oafMaxPct)
    ? `<div class="plates-dose"><span${depthTip('oaf')}>${esc(L('Наибольшее изменение OAF от базового профиля', 'Largest OAF change from the baseline profile'))}</span>
        <b>${esc(dpct(cmp.oafMaxPct))}</b>
        <span class="chip ${cmp.sameConditions ? (cmp.status === 'out' ? 'out' : 'ok') : 'warn'}">${esc(cmp.sameConditions ? (cmp.status === 'out' ? L('вне допуска', 'out of tolerance') : L('в допуске', 'within tolerance')) : L('условия не как у базы', 'conditions differ from the baseline'))} · ${esc(L('допуск', 'tolerance'))} ${esc(tolText(tk))}</span></div>
      <p class="sub-hint">${Number.isFinite(cmp.ddMaxPct) ? `<span${depthTip('dd')}>${esc(L(`Справочно: наибольшая разность профилей DD = ${fmt(cmp.ddMaxPct, 2)} % значения на оси; γ 1 %/1 мм — ${fmt(cmp.gamma11Pct, 1)} % точек`, `For reference: largest profile difference DD = ${fmt(cmp.ddMaxPct, 2)}% of the axis value; γ 1%/1 mm: ${fmt(cmp.gamma11Pct, 1)}% of points`))}</span>.` : ''}</p>`
    : '';
  const note = base ? '' : `<p class="start-note">${esc(L(`Для «${keyText(a.key)}» базового профиля у пучка ещё нет: этот профиль можно сделать базовым.`, `The beam has no baseline profile for “${keyText(a.key)}” yet: this profile can be made the baseline.`))}</p>`;
  const extra = conditionsText(a.conditions, { noField: true });
  const cond = `<p class="sub-hint">${esc(L('Условия профиля', 'Profile conditions'))}: ${esc(keyText(a.key))}${extra !== '—' ? `, ${esc(extra)}` : ''}${base ? `; ${esc(L('у базы', 'baseline'))}: ${esc(conditionsText(base.conditions, { noField: true }))}` : ''}.</p>`;
  const warns = [
    ...(a.item.curve.warnings ?? []).map((t) => ({ level: 'info', text: t })),
    ...a.messages,
    ...(a.item.other ? [{ level: 'warn', text: isElectron() ? L('В файле этот профиль записан как фотоны, а пучок — электроны.', 'The file records this profile as photons, but the beam is electrons.') : L('В файле этот профиль записан как электроны, а пучок — фотоны.', 'The file records this profile as electrons, but the beam is photons.') }] : []),
    ...(cmp && !cmp.sameConditions ? [{ level: 'warn', text: L('РИП, поле, аппликатор или клин не совпадают с базовым профилем: сравнение справочное, в тренд измерение не войдёт.', 'SSD, field, applicator or wedge differ from the baseline profile: the comparison is for reference only, the measurement will not enter the trend.') }] : []),
    ...(base && a.params.fff !== !!base.params?.fff ? [{ level: 'warn', text: L('Признак БВФ у профиля и у базы разный — параметры формы не сравнимы.', 'The FFF flag of the profile and of the baseline differ: the shape parameters are not comparable.') }] : []),
  ];
  const bR = base ? { ...base, params: readParams(base.params) } : null;
  out.innerHTML = `${note}${cond}${paramsTable(base, a, cmp, profileRows(), L('Новый профиль', 'New profile'))}${oafTable(bR, a, cmp)}${cmp?.sameConditions && cmp.status === 'out' ? outHelpHtml(true) : ''}${warns.map((w) => `<p class="jlink-st ${w.level === 'warn' ? 'warn' : 'none'}">${esc(w.text)}</p>`).join('')}`;
  drawSide(base, a, head, keyText(a.key));
}

function renderResult(j, c) {
  const out = $('#sc-result');
  const a = out ? analyzedNow() : null;
  if (a && !a.error && isProfile()) return renderProfileResult(j, c, out, a);
  if (!a || a.error) {
    if (out) out.innerHTML = a?.error ? `<p class="jlink-st warn">${esc(a.error)}</p>` : '';
    // без файла справа — отмеченные базы (по умолчанию у профилей — оси на глубине и поле тренда, у PDD — условия тренда)
    if (isProfile()) drawBases(j, c);
    else drawPddBases(j, c);
    return;
  }
  const base = depthBaseOf(j, c.beam.id, a.key);
  const baseR = base ? { ...base, params: readParams(base.params) } : null;
  const cmp = baseR ? compareWithBase(baseR, a, a.conditions, kind, { tolKey: tolKey() }) : null;
  const unit = isElectron() ? L('мм', 'mm') : '%';
  const head = cmp && Number.isFinite(cmp.deviation)
    ? `<div class="plates-dose"><span>${sub(isElectron() ? L('Изменение R_50 от базовой кривой', 'Change of R_50 from the baseline curve') : L('Изменение PDD(10) от базовой кривой', 'Change of PDD(10) from the baseline curve'))}</span>
        <b>${esc(fmtSigned(cmp.deviation, isElectron() ? 1 : 2))} ${esc(unit)}</b>
        <span class="chip ${cmp.sameConditions ? (cmp.status === 'out' ? 'out' : 'ok') : 'warn'}">${esc(cmp.sameConditions ? (cmp.status === 'out' ? L('вне допуска', 'out of tolerance') : L('в допуске', 'within tolerance')) : L('условия не как у базы', 'conditions differ from the baseline'))} · ${esc(L('допуск', 'tolerance'))} ±${esc(fmt(cmp.tol, cmp.tol % 1 ? 1 : 0))} ${esc(unit)} (${esc(tolKey() === 'tg142' ? 'TG-142' : 'MPPG 8.b')})</span></div>
      <p class="sub-hint">${Number.isFinite(cmp.ddMaxPct) ? `<span${depthTip('dd')}>${esc(L(`Справочно: наибольшая разность кривых DD = ${fmt(cmp.ddMaxPct, 2)} % максимума; γ 1 %/1 мм — ${fmt(cmp.gamma11Pct, 1)} % точек`, `For reference: largest curve difference DD = ${fmt(cmp.ddMaxPct, 2)}% of maximum; γ 1%/1 mm: ${fmt(cmp.gamma11Pct, 1)}% of points`))}</span>.` : ''}</p>`
    : '';
  const note = base ? '' : `<p class="start-note">${esc(L(`Для «${pddKeyText(a.key)}» базовой кривой у пучка ещё нет: эту кривую можно сделать базовой.`, `The beam has no baseline curve for “${pddKeyText(a.key)}” yet: this curve can be made the baseline.`))}</p>`;
  const cond = `<p class="sub-hint">${esc(L('Условия кривой', 'Curve conditions'))}: ${esc(conditionsText(a.conditions))}${base ? `; ${esc(L('у базы', 'baseline'))}: ${esc(conditionsText(base.conditions))}` : ''}.</p>`;
  const warns = [
    ...(a.item.curve.warnings ?? []).map((t) => ({ level: 'info', text: t })),
    ...a.messages,
    ...(a.item.other ? [{ level: 'warn', text: isElectron() ? L('В файле эта кривая записана как фотоны, а пучок — электроны.', 'The file records this curve as photons, but the beam is electrons.') : L('В файле эта кривая записана как электроны, а пучок — фотоны.', 'The file records this curve as electrons, but the beam is photons.') }] : []),
    ...(cmp && !cmp.sameConditions ? [{ level: 'warn', text: L('РИП, поле, аппликатор или клин не совпадают с базовой кривой: сравнение справочное, в тренд измерение не войдёт.', 'SSD, field, applicator or wedge differ from the baseline curve: the comparison is for reference only, the measurement will not enter the trend.') }] : []),
  ];
  out.innerHTML = `${note}${cond}${paramsTable(base, a, cmp)}${cmp?.sameConditions && cmp.status === 'out' ? outHelpHtml(true) : ''}${warns.map((w) => `<p class="jlink-st ${w.level === 'warn' ? 'warn' : 'none'}">${esc(w.text)}</p>`).join('')}`;
  drawSide(base, a, head, `${c.beam.name || ''}${a.conditions ? `, ${conditionsText(a.conditions)}` : ''}`);
}

/** Без файла (PDD): отмеченные базовые кривые на одном графике, каждая своим цветом. */
function drawPddBases(j, c) {
  const box = $('#sc-chart');
  if (!box) return;
  const list = shownPddKeys(j, c).map((k, i) => ({ key: k, base: depthBaseOf(j, c.beam.id, k), cls: `t${(i % 6) + 1}` })).filter((x) => x.base);
  if (!list.length) {
    const any = Object.keys(depthBasesOf(j, c.beam.id)).length > 0;
    drawSide(null, null, '', c.beam.name || '');
    if (any) box.innerHTML = `<p class="chart-empty">${esc(L('Отметьте в разделе 2 галочкой «График» базовые кривые, которые показать здесь.', 'Tick “Chart” in section 2 for the baseline curves to show here.'))}</p>`;
    return;
  }
  const pts = (b) => unpackCurve(b.curve).map((p) => ({ x: p.x / 10, y: p.y }));
  const near = (ps, x) => ps.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), ps[0]);
  const series = list.map((x) => ({ cls: x.cls, line: true, points: pts(x.base) })).filter((x) => x.points.length);
  $('#sc-side-sub').textContent = `${c.beam.name || ''}: ${list.length > 1 ? L('базовые кривые', 'baseline curves') : `${L('базовая кривая', 'baseline curve')}, ${pddKeyText(list[0].key)}`}`;
  $('#sc-side-head').innerHTML = '';
  $('#sc-diff-wrap').hidden = true;
  scatterChart(box, {
    label: L('Базовые кривые глубинной дозы пучка', 'Baseline depth-dose curves of the beam'),
    xLabel: L('Глубина, см', 'Depth, cm'),
    yLabel: L('Доза, % максимума', 'Dose, % of maximum'),
    fmt,
    yInclude: [0, 100],
    aspect: 0.78,
    maxHeight: 420,
    series,
    crosshair: (x) => {
      const rows = list.map((it, i) => { const s2 = series[i]; if (!s2) return null; const p = near(s2.points, x); return { cls: it.cls, y: p.y, text: `${pddKeyText(it.key)}: ${fmt(p.y, 2)} %` }; }).filter(Boolean);
      return { x, head: `${fmt(x, 2)} ${L('см', 'cm')}`, rows };
    },
  });
  $('#sc-chart-legend').innerHTML = list.map((it) => `<span class="item">${legendSwatch({ line: true, cls: it.cls })}<span>${esc(pddKeyText(it.key))} (${esc(fmtDate(it.base.date))})</span></span>`).join('')
    + `<p class="sub-hint">${esc(L('Загрузите файл сканера — новая кривая ляжет поверх базовой тех же условий, ниже появится их разность.', 'Load a scanner file: the new curve is drawn over the baseline with the same conditions, with their difference below.'))}</p>`;
}

/** Правая колонка: заголовок сравнения, база пунктиром и новая кривая поверх, ниже — их разность. */
/** Без файла: отмеченные базовые профили на одном графике, каждый своим цветом. */
function drawBases(j, c) {
  const box = $('#sc-chart');
  if (!box) return;
  const keys = shownProfileKeys(j, c);
  const hasBases = Object.keys(profileBasesOf(j, c.beam.id)).length > 0;
  if (!keys.length) {
    drawSide(null, null, '', '');
    if (hasBases) box.innerHTML = `<p class="chart-empty">${esc(L('Отметьте в разделе 2 базовые профили — они появятся на графике.', 'Tick baseline profiles in section 2 to draw them on the chart.'))}</p>`;
    return;
  }
  const list = keys.map((k, i) => ({ key: k, base: profileBaseOf(j, c.beam.id, k), cls: `t${(i % 6) + 1}` })).filter((x) => x.base);
  const pts = (b) => unpackCurve(b.curve).map((p) => ({ x: p.x / 10, y: p.y }));
  const near = (arr, x) => arr.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), arr[0]);
  const series = list.map((x) => ({ cls: x.cls, line: true, points: pts(x.base) })).filter((x) => x.points.length);
  // общая глубина и поле — в подзаголовок, в легенде тогда только ось
  const parsed = list.map((x) => parseProfileKey(x.key));
  const same = parsed.every((p) => p.depthMm === parsed[0].depthMm && String(p.fieldCm) === String(parsed[0].fieldCm) && (p.wedge || 0) === (parsed[0].wedge || 0) && p.ssdCm === parsed[0].ssdCm);
  const axisOnly = (k) => { const t = keyText(k); const i = t.indexOf(','); return i > 0 ? t.slice(0, i) : t; };
  const rest = (k) => { const t = keyText(k); const i = t.indexOf(','); return i > 0 ? t.slice(i + 2) : ''; };
  $('#sc-side-sub').textContent = same ? `${L('Базовые профили', 'Baseline profiles')}: ${rest(list[0].key)}` : L('Базовые профили', 'Baseline profiles');
  $('#sc-side-head').innerHTML = '';
  $('#sc-diff-wrap').hidden = true;
  scatterChart(box, {
    label: L('Базовые профили пучка', 'Baseline profiles of the beam'),
    xLabel: L('Расстояние от оси, см', 'Distance from the axis, cm'),
    yLabel: L('Доза, % значения на оси', 'Dose, % of the axis value'),
    fmt,
    yInclude: [0, 100],
    aspect: 0.78,
    maxHeight: 420,
    series,
    crosshair: (x) => {
      const rows = list.map((it, i) => { const s = series[i]; if (!s) return null; const p = near(s.points, x); return { cls: it.cls, y: p.y, text: `${same ? axisOnly(it.key) : keyText(it.key)}: ${fmt(p.y, 2)} %` }; }).filter(Boolean);
      return { x, head: `${fmt(x, 2)} ${L('см', 'cm')}`, rows };
    },
  });
  $('#sc-chart-legend').innerHTML = list.map((it) => `<span class="item">${legendSwatch({ line: true, cls: it.cls })}<span>${esc(same ? axisOnly(it.key) : keyText(it.key))} (${esc(fmtDate(it.base.date))})</span></span>`).join('')
    + `<p class="sub-hint">${esc(L('Загрузите файл сканера — новый профиль ляжет поверх своего базового, ниже появится их разность.', 'Load a scanner file: the new profile is drawn over its baseline, with their difference below.'))}</p>`;
}

function drawSide(base, a, head, subText) {
  const box = $('#sc-chart');
  if (!box) return;
  const prof = isProfile();
  const ref = base ? unpackCurve(base.curve) : [];
  const evl = a?.normalized ?? [];
  $('#sc-side-sub').textContent = subText || '';
  $('#sc-side-head').innerHTML = head || '';
  const legend = $('#sc-chart-legend');
  const diffWrap = $('#sc-diff-wrap');
  if (!ref.length && !evl.length) {
    box.innerHTML = `<p class="chart-empty">${esc(prof
      ? L('Базового профиля здесь ещё нет. Загрузите файл сканера — профиль появится на графике; после «Сделать базовым» следующие измерения ложатся поверх него.', 'There is no baseline profile here yet. Load a scanner file: the profile appears on the chart; after “Make it the baseline”, later measurements are drawn over it.')
      : L('Базовой кривой у пучка ещё нет. Загрузите файл сканера — кривая появится на графике; после «Сделать базовой» следующие измерения ложатся поверх неё.', 'The beam has no baseline curve yet. Load a scanner file: the curve appears on the chart; after “Make it the baseline”, later measurements are drawn over it.'))}</p>`;
    legend.innerHTML = '';
    diffWrap.hidden = true;
    return;
  }
  const toCm = (pts) => pts.map((p) => ({ x: p.x / 10, y: p.y }));
  const near = (pts, x) => pts.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), pts[0]);
  const baseName = prof ? L('базовый профиль', 'baseline profile') : L('базовая кривая', 'baseline curve');
  const newName = prof ? L('новый профиль', 'new profile') : L('новая кривая', 'new curve');
  scatterChart(box, {
    label: prof ? L('Профиль: база и новый', 'Profile: baseline and new') : L('Кривая глубинной дозы: база и новая', 'Depth-dose curve: baseline and new'),
    xLabel: prof ? L('Расстояние от оси, см', 'Distance from the axis, cm') : L('Глубина, см', 'Depth, cm'),
    yLabel: prof ? L('Доза, % значения на оси', 'Dose, % of the axis value') : L('Доза, % максимума', 'Dose, % of maximum'),
    fmt,
    yInclude: [0, 100],
    aspect: 0.78,
    maxHeight: 420,
    series: [
      ...(ref.length ? [{ cls: 's1', line: true, dashed: true, points: toCm(ref) }] : []),
      ...(evl.length ? [{ cls: 's2', line: true, points: toCm(evl) }] : []),
    ],
    crosshair: (x) => {
      const rows = [];
      if (ref.length) {
        const pr = near(toCm(ref), x);
        rows.push({ cls: 's1', y: pr.y, text: `${L('база', 'baseline')}: ${fmt(pr.y, 2)} %` });
      }
      if (evl.length) {
        const pn = near(toCm(evl), x);
        rows.push({ cls: 's2', y: pn.y, text: `${prof ? L('новый', 'new') : L('новая', 'new')}: ${fmt(pn.y, 2)} %` });
      }
      const px = (evl.length ? near(toCm(evl), x) : near(toCm(ref), x)).x;
      return { x: px, head: `${fmt(px, 2)} ${L('см', 'cm')}`, rows };
    },
  });
  legend.innerHTML =
    (ref.length ? `<span class="item">${legendSwatch({ line: true, dashed: true, cls: 's1' })}<span>${esc(baseName)} (${esc(fmtDate(base.date))})</span></span>` : '') +
    (evl.length ? `<span class="item">${legendSwatch({ line: true, cls: 's2' })}<span>${esc(newName)}</span></span>` : '') +
    (!evl.length ? `<p class="sub-hint">${esc(L('Загрузите файл сканера — новая кривая ляжет поверх базовой.', 'Load a scanner file: the new curve is drawn over the baseline.'))}</p>` : '');
  // разность новой и базовой там, где обе выше 20 % (как у DD)
  const diff = [];
  if (ref.length >= 2 && evl.length >= 2) {
    for (const p of evl) {
      if (p.x < ref[0].x || p.x > ref[ref.length - 1].x) continue;
      const b = interp(ref, p.x);
      if (Number.isFinite(b) && b >= 20 && p.y >= 20) diff.push({ x: p.x / 10, y: p.y - b });
    }
  }
  diffWrap.hidden = diff.length < 2;
  if (diff.length < 2) return;
  // шкала ±2, ±5 или ±10 %: больше 10 % (край поля) обрезается
  const big = Math.max(...diff.map((p) => Math.abs(p.y)));
  const lim = big <= 2 ? 2 : big <= 5 ? 5 : 10;
  const x0 = diff[0].x;
  const x1 = diff[diff.length - 1].x;
  scatterChart($('#sc-diff'), {
    label: L('Разность новой и базовой кривой', 'Difference between the new and the baseline curve'),
    xLabel: prof ? L('Расстояние от оси, см', 'Distance from the axis, cm') : L('Глубина, см', 'Depth, cm'),
    yLabel: prof ? L('Разность, % значения на оси', 'Difference, % of the axis value') : L('Разность, % максимума', 'Difference, % of maximum'),
    fmt,
    yInclude: [-lim, lim],
    aspect: 0.42,
    minHeight: 190,
    series: [{ cls: 's2', line: true, points: diff.map((p) => ({ ...p, y: Math.max(-10, Math.min(10, p.y)) })) }],
    lines: [
      { cls: 'aux', a: 1, b: 0, x0, x1, dashed: true },
      { cls: 'aux', a: -1, b: 0, x0, x1, dashed: true },
    ],
    notes: [{ x: x0, y: 1, text: '+1 %', anchor: 'start' }, { x: x0, y: -1, text: '−1 %', anchor: 'start', below: true }],
    crosshair: (x) => {
      const p = near(diff, x);
      return { x: p.x, head: `${fmt(p.x, 2)} ${L('см', 'cm')}`, rows: [{ cls: 's2', y: Math.max(-10, Math.min(10, p.y)), text: `${fmtSigned(p.y, 2)} %` }] };
    },
  });
}

function drawTrend(j, c) {
  const box = $('#sc-trend');
  if (!box) return;
  const prof = isProfile();
  const pkey = prof ? profileKeys(j, c).key : '';
  const dkey = prof ? '' : pddKeysSel(j, c).key;
  const s = prof ? (pkey ? profileSeries(j, c.beam.id, pkey, { tolKey: tolKey() }) : null) : dkey ? depthSeries(j, c.beam.id, { key: dkey, tolKey: tolKey() }) : null;
  const legend = $('#sc-trend-legend');
  const pts = (s?.points ?? []).filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date));
  if (!pts.some((p) => p.status !== 'base')) {
    box.innerHTML = `<p class="chart-empty">${esc(prof ? L('Тренд появится после первого измерения, записанного после базового профиля.', 'The trend appears after the first measurement recorded after the baseline profile.') : L('Тренд появится после первого измерения, записанного после базовой кривой.', 'The trend appears after the first measurement recorded after the baseline curve.'))}</p>`;
    legend.innerHTML = '';
    return;
  }
  const day = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);
  const el = isElectron() && !prof;
  const unit = el ? L('мм', 'mm') : '%';
  const tol = prof ? s.tols.oafPct : s.tol;
  const days = pts.map((p) => day(p.date));
  const x0 = Math.min(...days);
  const x1 = Math.max(...days);
  const inTrend = pts.filter((p) => p.status !== 'other');
  const yr = Math.max(tol * 1.5, ...inTrend.map((p) => Math.abs(p.deviation)).filter(Number.isFinite));
  const title = (p) => prof
    ? `${fmtDate(p.date)}: ${p.status === 'base' ? `${L('базовый профиль', 'baseline profile')} (${baseReasonText(p.reason)})` : `${L('OAF от базы', 'OAF from baseline')} ${dpct(p.deviation)}`}`
    : `${fmtDate(p.date)}: ${el ? `R50 = ${fmt(p.value, 3)} ${L('см', 'cm')}` : `PDD(10) = ${fmt(p.value, 2)} %`}; ${p.status === 'base' ? `${L('базовая кривая', 'baseline curve')} (${baseReasonText(p.reason)})` : `${L('от базы', 'from baseline')} ${fmtSigned(p.deviation, el ? 1 : 2)} ${unit}`}`;
  // отрезки ряда — от базы до следующей базы
  const segs = [];
  for (const p of inTrend) {
    if (p.status === 'base' || !segs.length) segs.push([]);
    segs[segs.length - 1].push({ x: day(p.date), y: p.deviation });
  }
  scatterChart(box, {
    label: prof ? L('Наибольшее изменение OAF от базового профиля по датам', 'Largest OAF change from the baseline profile by date') : el ? L('Изменение R50 от базовой кривой по датам', 'R50 change from the baseline curve by date') : L('Изменение PDD(10) от базовой кривой по датам', 'PDD(10) change from the baseline curve by date'),
    xLabel: L('Дата измерения', 'Measurement date'),
    yLabel: prof ? L('Изменение OAF от базы, %', 'OAF change from baseline, %') : el ? L('Изменение R50 от базы, мм', 'R50 change from baseline, mm') : L('Изменение PDD(10) от базы, %', 'PDD(10) change from baseline, %'),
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
    `<span class="item">${legendSwatch({ shape: 'square', cls: 't1', hollow: true })}<span>${esc(prof ? L('базовый профиль (новый отсчёт)', 'baseline profile (new count)') : L('базовая кривая (новый отсчёт)', 'baseline curve (new count)'))}</span></span>` +
    `<span class="item">${legendSwatch({ shape: 'circle', cls: 'sig' })}<span>${esc(L('вне допуска', 'out of tolerance'))}</span></span>` +
    `<span class="item">${legendSwatch({ line: true, dashed: true, cls: 'aux' })}<span>${esc(L('допуск', 'tolerance'))}</span></span>` +
    (other ? `<p class="sub-hint">${esc(L(`Не входят в тренд: ${other} — при других РИП, поле, аппликаторе или клине, чем у базы${prof ? ', или без сравнимых точек' : ''}.`, `Not in the trend: ${other}, measured at a different SSD, field, applicator or wedge than the baseline${prof ? ', or without comparable points' : ''}.`))}</p>` : '');
}

/** Правая колонка: показатель сравнения, кривые (база пунктиром, новая поверх) и их разность. */
function sideHtml() {
  return `<aside class="start-card plates-card sc-side" aria-label="${esc(L('Сравнение с базой', 'Comparison with the baseline'))}">
    <h2>${esc(L('Сравнение с базой', 'Comparison with the baseline'))}</h2>
    <p class="sub-hint" id="sc-side-sub"></p>
    <div id="sc-side-head"></div>
    <div class="chart-box" id="sc-chart"></div>
    <div class="chart-legend" id="sc-chart-legend"></div>
    <div id="sc-diff-wrap" hidden><h3 class="sc-diff-h"><span${depthTip('diff')}>${esc(L('Разность: новая − база', 'Difference: new − baseline'))}</span></h3>
    <div class="chart-box" id="sc-diff"></div></div>
  </aside>`;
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
  root.innerHTML = `${introHtml()}<div class="sc-layout">${beamCardHtml(c)}${baseCardHtml(j, c)}${fileCardHtml(j, c)}${sideHtml()}${historyCardHtml(j, c)}</div>`;
  for (const el of root.querySelectorAll('.combo[data-list="staff"]')) makeCombo(el, { openOnFocus: true });
  renderResult(j, c);
  drawTrend(j, c);
  for (const btn of root.querySelectorAll('[data-dd-base-del]')) {
    const key = btn.dataset.ddBaseDel;
    const prof = isProfile();
    armButton(btn, btn.textContent, () => L('Точно удалить базу?', 'Really delete the baseline?'), () => {
      let err = '';
      updateJournal((jj) => {
        const res = prof ? removeProfileBase(jj, c.beam.id, key) : removeDepthBase(jj, c.beam.id, key);
        if (res.error) { err = res.error; return jj; }
        return res.journal;
      }, 'depth');
      status(err || (prof
        ? L(`Базовый профиль «${keyText(key)}» удалён. Сохраните журнал в файл, если автосохранение не включено.`, `Baseline profile “${keyText(key)}” deleted. Save the journal to the file if autosave is off.`)
        : L(`Базовая кривая «${pddKeyText(key)}» удалена. Сохраните журнал в файл, если автосохранение не включено.`, `Baseline curve “${pddKeyText(key)}” deleted. Save the journal to the file if autosave is off.`)));
    });
  }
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
    // два столбца без заголовка — только PDD: в них нет оси и глубины профиля
    const parsed = parseMeasurement(text, file.name, { unit: 'mm', kind: 'pdd' });
    text = '';
    if (parsed.error) {
      status(parsed.error);
      return;
    }
    useParsed(parsed, file.name);
  };
  reader.onerror = () => status(L('Не удалось прочитать файл.', 'Could not read the file.'));
  reader.readAsText(file);
}

/** Разобранный файл или таблица — в лист: список кривых, РИП и поле из имени файла, если их нет в самом файле. */
function useParsed(parsed, name, { pasted = false, src = '' } = {}) {
  const pdd = pddCurves(parsed, kind);
  const prof = profileCurves(parsed, kind);
  if (!pdd.length && !prof.length) {
    status(pasted
      ? isProfile() ? L('В таблице меньше 7 точек «положение значение».', 'The table has fewer than 7 “position value” points.') : L('В таблице меньше 5 точек «глубина значение».', 'The table has fewer than 5 “depth value” points.')
      : L(`В файле «${name}» нет ни кривых глубинной дозы (PDD), ни профилей.`, `The file “${name}” has neither depth-dose (PDD) curves nor profiles.`));
    return;
  }
  // в файле только кривые другого вида — переключить лист на них
  let switched = false;
  if (isProfile() ? !prof.length : !pdd.length) {
    draft.mode = isProfile() ? 'pdd' : 'profile';
    switched = true;
  }
  // РИП и поле из имени файла («РИП 90, 2x2.txt») — только если их нет в файле; поле — только у файла с одной кривой
  const manual = {};
  const raw = {};
  const fromName = {};
  const nc = pasted ? { ssdCm: null, fieldCm: null } : conditionsFromName(name);
  const used = [...pdd, ...prof];
  const n1 = (v) => fmt(v, v % 1 ? 1 : 0);
  for (const x of used) {
    const m = x.curve.meta ?? {};
    const r = {};
    if (nc.ssdCm != null && !Number.isFinite(m.ssdCm)) r.ssd = n1(nc.ssdCm);
    if (nc.fieldCm && !Number.isFinite(m.fieldCm?.[0]) && used.length === 1) {
      r.fx = n1(nc.fieldCm[0]);
      r.fy = n1(nc.fieldCm[1]);
    }
    if (Object.keys(r).length) {
      raw[x.index] = r;
      manual[x.index] = manualOf(r);
      fromName[x.index] = true;
    }
  }
  loaded = { name, parsed, manual, raw, fromName, pasted, src, list: [], index: 0, date: '' };
  loaded.list = listFor(withManualConditions(parsed, manual));
  // по умолчанию — первая кривая вида пучка
  const list = loaded.list;
  const first = Math.max(0, list.findIndex((x) => !x.other));
  loaded.index = first;
  loaded.date = fileDateIso(list[first].curve.meta?.date);
  setSelKey(list[first].key);
  measDate = '';
  replacing = false;
  draft.quantity = '';
  // принятая таблица уже в кривой: поле очищается для следующей (откуда, ось и глубина остаются)
  if (pasted) draft.tableText = '';
  persist();
  render();
  if (pasted) {
    status(L(`Таблица принята: точек — ${list[first].curve.points.length}. Проверьте условия кривой (РИП, поле).`, `The table has been accepted: ${list[first].curve.points.length} points. Check the curve conditions (SSD, field).`));
    return;
  }
  status(switched
    ? isProfile()
      ? L(`Файл «${name}» загружен: в нём только профили — лист переключён на «Профили».`, `The file “${name}” has been loaded: it has only profiles, so the sheet has switched to “Profiles”.`)
      : L(`Файл «${name}» загружен: в нём только PDD — лист переключён на «PDD».`, `The file “${name}” has been loaded: it has only PDD curves, so the sheet has switched to “PDD”.`)
    : L(`Файл «${name}» загружен.`, `The file “${name}” has been loaded.`));
}

/** «Принять таблицу»: кривая из вставленных двух столбцов. */
function acceptTable() {
  const prof = isProfile();
  const text = normalizeTable(draft.tableText);
  if (!text.trim()) return status(prof ? L('Вставьте таблицу «положение; значение».', 'Paste a “position; value” table.') : L('Вставьте таблицу «глубина; значение».', 'Paste a “depth; value” table.'));
  const depthCm = parseNumber(draft.tableDepth);
  if (prof && !(Number.isFinite(depthCm) && depthCm >= 0)) return status(L('Укажите глубину профиля, см.', 'Enter the profile depth, cm.'));
  const src = String(draft.tableSrc ?? '').trim();
  const parsed = parseDelimited(text, {
    unit: draft.tableUnit === 'cm' ? 'cm' : 'mm',
    kind: prof ? (draft.tableAxis === 'y' ? 'y' : 'x') : 'pdd',
    depthMm: prof ? depthCm * 10 : NaN,
    meta: { modality: kind, format: 'table' },
    source: 'table',
  });
  if (parsed.error) return status(parsed.error);
  useParsed(parsed, src ? L(`таблица (${src})`, `table (${src})`) : L('таблица', 'table'), { pasted: true, src });
}

function inputNow() {
  const a = analyzedNow();
  if (!a || a.error) return null;
  return { date: measDate || $('#sc_date')?.value || '', reason: draft.reason, staff: draft.staff, notes: draft.notes, file: loaded?.name ?? '', analyzed: a, conditions: a.conditions, key: a.key };
}

function makeBase() {
  // новая база — снова показываем по умолчанию
  draft.showKeys = null;
  draft.pddShow = null;
  const j = getJournal();
  const c = current(j);
  const input = inputNow();
  if (!input) return status(L('Сначала загрузите кривую из файла сканера.', 'Load a curve from a scanner file first.'));
  const prof = isProfile();
  const res = (prof ? setProfileBase : setDepthBase)(j, c.beam.id, input, { today: today() });
  if (res.error) return status(res.error);
  setSelKey(res.base.key);
  updateJournal(() => res.journal, 'depth');
  // файл остаётся — следующая кривая файла без базы (CR и IN в одном файле, PDD нескольких полей)
  const nextNoBase = fileItems(res.journal, c).noBase[0] ?? null;
  if (nextNoBase) loaded.index = loaded.list.indexOf(nextNoBase);
  else loaded = null;
  replacing = false;
  draft.reason = '';
  draft.notes = '';
  persist();
  render();
  if (prof) {
    return status(res.replaced
      ? L(`Базовый профиль «${keyText(res.base.key)}» заменён (${fmtDate(res.base.date)}). Сохраните журнал в файл, если автосохранение не включено.`, `The baseline profile “${keyText(res.base.key)}” has been replaced (${fmtDate(res.base.date)}). Save the journal file if autosave is off.`)
      : L(`Профиль «${keyText(res.base.key)}» ${fmtDate(res.base.date)} стал базовым.${nextNoBase ? ` Следующий профиль файла без базы — «${keyText(nextNoBase.key)}».` : ''} Сохраните журнал в файл, если автосохранение не включено.`, `The profile “${keyText(res.base.key)}” of ${fmtDate(res.base.date)} is now the baseline.${nextNoBase ? ` Next profile of the file without a baseline: “${keyText(nextNoBase.key)}”.` : ''} Save the journal file if autosave is off.`));
  }
  status(res.replaced
    ? L(`Базовая кривая «${pddKeyText(res.base.key)}» заменена (${fmtDate(res.base.date)}). Сохраните журнал в файл, если автосохранение не включено.`, `The baseline curve “${pddKeyText(res.base.key)}” has been replaced (${fmtDate(res.base.date)}). Save the journal file if autosave is off.`)
    : L(`Кривая «${pddKeyText(res.base.key)}» ${fmtDate(res.base.date)} стала базовой.${nextNoBase ? ` Следующая кривая файла без базы — «${pddKeyText(nextNoBase.key)}».` : ''} Сохраните журнал в файл, если автосохранение не включено.`, `The curve “${pddKeyText(res.base.key)}” of ${fmtDate(res.base.date)} is now the baseline.${nextNoBase ? ` Next curve of the file without a baseline: “${pddKeyText(nextNoBase.key)}”.` : ''} Save the journal file if autosave is off.`));
}

/** Все кривые файла без базы — базовыми, одной датой. */
function makeBaseAll() {
  draft.showKeys = null;
  draft.pddShow = null;
  const prof = isProfile();
  let j = getJournal();
  const c = current(j);
  const date = measDate || $('#sc_date')?.value || '';
  const done = [];
  for (const item of fileItems(j, c).noBase) {
    const a = analyzeItem(item);
    if (!a || a.error) continue;
    const res = (prof ? setProfileBase : setDepthBase)(j, c.beam.id, { date, reason: 'commissioning', staff: draft.staff, notes: draft.notes, file: loaded?.name ?? '', analyzed: a, conditions: a.conditions, key: a.key }, { today: today() });
    if (res.error) return status(res.error);
    j = res.journal;
    done.push(res.base.key);
  }
  if (!done.length) return status(prof ? L('В файле нет профилей без базы.', 'The file has no profiles without a baseline.') : L('В файле нет кривых без базы.', 'The file has no curves without a baseline.'));
  updateJournal(() => j, 'depth');
  // у PDD — опорные условия по умолчанию (РИП 100, 10×10), а не первая кривая файла
  if (prof) setSelKey(done[0]);
  else draft.pddKey = '';
  loaded = null;
  draft.notes = '';
  persist();
  render();
  status(prof
    ? L(`Базовыми стали профили (${done.length}): ${done.map(keyText).join('; ')}. Сохраните журнал в файл, если автосохранение не включено.`, `Baseline profiles set (${done.length}): ${done.map(keyText).join('; ')}. Save the journal file if autosave is off.`)
    : L(`Базовыми стали кривые (${done.length}): ${done.map(pddKeyText).join('; ')}. Сохраните журнал в файл, если автосохранение не включено.`, `Baseline curves set (${done.length}): ${done.map(pddKeyText).join('; ')}. Save the journal file if autosave is off.`));
}

/** Все кривые файла с базой — в журнал, одной датой. */
function recordAll() {
  const prof = isProfile();
  let j = getJournal();
  const c = current(j);
  const date = measDate || $('#sc_date')?.value || '';
  const done = [];
  let out = 0;
  for (const item of fileItems(j, c).withBase) {
    const a = analyzeItem(item);
    if (!a || a.error) continue;
    const res = (prof ? recordProfileCheck : recordDepthCheck)(j, c.beam.id, { date, staff: draft.staff, notes: draft.notes, file: loaded?.name ?? '', analyzed: a, conditions: a.conditions, key: a.key }, { today: today(), tolKey: tolKey() });
    if (res.error) return status(res.error);
    j = res.journal;
    done.push(res.record.key);
    if (prof ? profileRecordStatus(res.record, tolKey()) === 'out' : depthSeries(j, c.beam.id, { key: res.record.key, tolKey: tolKey() })?.points.find((p) => p.recordId === res.record.id)?.status === 'out') out++;
  }
  if (!done.length) return status(prof ? L('В файле нет профилей с базой.', 'The file has no profiles with a baseline.') : L('В файле нет кривых с базой.', 'The file has no curves with a baseline.'));
  updateJournal(() => j, 'depth');
  // у PDD — опорные условия по умолчанию (РИП 100, 10×10), а не первая кривая файла
  if (prof) setSelKey(done[0]);
  else draft.pddKey = '';
  loaded = null;
  draft.notes = '';
  persist();
  render();
  status(prof
    ? L(`Записано в журнал профилей: ${done.length} (${fmtDate(date)})${out ? `; вне допуска — ${out}` : ''}.`, `Profiles recorded: ${done.length} (${fmtDate(date)})${out ? `; out of tolerance: ${out}` : ''}.`)
    : L(`Записано в журнал кривых PDD: ${done.length} (${fmtDate(date)})${out ? `; вне допуска — ${out}` : ''}.`, `PDD curves recorded: ${done.length} (${fmtDate(date)})${out ? `; out of tolerance: ${out}` : ''}.`));
}

function record() {
  const j = getJournal();
  const c = current(j);
  const input = inputNow();
  if (!input) return status(L('Сначала загрузите кривую из файла сканера.', 'Load a curve from a scanner file first.'));
  const res = (isProfile() ? recordProfileCheck : recordDepthCheck)(j, c.beam.id, input, { today: today(), tolKey: tolKey() });
  if (res.error) return status(res.error);
  setSelKey(res.record.key);
  updateJournal(() => res.journal, 'depth');
  // файл остаётся — следующая кривая файла с базой, ещё не записанная этой датой
  const rk = isProfile() ? 'profile' : 'pdd';
  const next = fileItems(res.journal, c).withBase.find((x) => !(res.journal.scanChecks ?? []).some((r) => r.kind === rk && r.beamId === c.beam.id && r.key === x.key && r.date === input.date)) ?? null;
  if (next) loaded.index = loaded.list.indexOf(next);
  else {
    loaded = null;
    draft.notes = '';
  }
  persist();
  render();
  status(res.replaced
    ? L(`Измерение ${fmtDate(res.record.date)} в журнале заменено.`, `The measurement of ${fmtDate(res.record.date)} has been replaced in the journal.`)
    : L(`Измерение ${fmtDate(res.record.date)} записано в журнал.`, `The measurement of ${fmtDate(res.record.date)} has been recorded to the journal.`));
}

/** Подключить лист «PDD и профили». */
export function initDepth() {
  statusEl = $('#depth-status');
  load();
  const root = $('#depth-root');
  // toggle не всплывает — ловится на погружении
  root?.addEventListener('toggle', (e) => {
    if (e.target.matches?.('.sc-paste') && !loaded) pasteOpen = e.target.open;
  }, true);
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
    } else if (t.id === 'sc_file') {
      readFile(t.files?.[0]);
      t.value = '';
    } else if (t.name === 'sc_mode') {
      draft.mode = t.value === 'profile' ? 'profile' : 'pdd';
      replacing = false;
      // загруженный файл остаётся: список — кривые нового вида
      if (loaded) {
        loaded.list = listFor(withManualConditions(loaded.parsed, loaded.manual));
        loaded.index = Math.max(0, loaded.list.findIndex((x) => !x.other));
        loaded.date = fileDateIso(loaded.list[loaded.index]?.curve.meta?.date);
        if (loaded.list.length) setSelKey(loaded.list[loaded.index].key);
      }
      persist();
      render();
      status('');
    } else if (t.dataset?.scShow) {
      const keys = [...root.querySelectorAll('[data-sc-show]')].filter((x) => x.checked).map((x) => x.dataset.scShow);
      if (isProfile()) draft.showKeys = keys;
      else draft.pddShow = keys;
      persist();
      render();
    } else if (t.id === 'sc_key') {
      setSelKey(t.value);
      if (isProfile()) draft.showKeys = null;
      else draft.pddShow = null;
      persist();
      render();
    } else if (t.id === 'sc_curve') {
      loaded.index = Number(t.value) || 0;
      loaded.date = fileDateIso(loaded.list[loaded.index]?.curve.meta?.date);
      setSelKey(loaded.list[loaded.index]?.key ?? (isProfile() ? draft.profKey : draft.pddKey));
      measDate = '';
      draft.quantity = '';
      persist();
      render();
    } else if (t.dataset?.cond && loaded) {
      // условие кривой вручную — новый ключ базы; фокус — на поле, куда перешёл пользователь
      // (все поля условий сразу: пока шла перерисовка, могли набрать и в соседнем поле)
      setTimeout(() => {
        const item = loaded?.list[loaded.index];
        if (!item) return;
        const raw = { ...(loaded.raw[item.index] ?? {}) };
        for (const el of root.querySelectorAll('[data-cond]')) raw[el.dataset.cond] = el.value.trim();
        loaded.raw[item.index] = raw;
        loaded.manual[item.index] = manualOf(raw);
        rebuildList();
        if (loaded.list.length) setSelKey(loaded.list[loaded.index].key);
        replacing = false;
        persist();
        // фокус и выделение — как были (после Tab текст следующего поля выделен: набор его заменяет)
        const act = document.activeElement;
        const id = act?.id;
        const sel = act && typeof act.selectionStart === 'number' ? [act.selectionStart, act.selectionEnd] : null;
        render();
        const el = id ? document.getElementById(id) : null;
        el?.focus();
        if (el && sel && typeof el.setSelectionRange === 'function') el.setSelectionRange(...sel);
      }, 0);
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
    else if (a === 'paste') acceptTable();
    else if (a === 'base') makeBase();
    else if (a === 'record') record();
    else if (a === 'base-all') makeBaseAll();
    else if (a === 'record-all') recordAll();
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
