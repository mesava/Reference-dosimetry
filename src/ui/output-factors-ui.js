// Лист «Выходные факторы» во вкладках «⁶⁰Co», «МВ фотоны» и «Электроны» (с 0.88.0): показания по полям → выходные
// факторы (с пересчётом к d_max по PDD или TMR, у электронов — с поправкой s_w,air для камеры), базовая таблица пучка
// (из системы планирования или измерение при вводе в работу), отличие от неё с допуском TG-142 и тренд по полям.
// Расчёт — core/output-factors.js. База — у пучка журнала (beam.ofBase), измерения — в журнале (j.ofChecks);
// черновик листа (свой у каждого вида пучков) — в этом браузере.
// С 0.89.0 у фотонов — малые поля по IAEA TRS-483 (core/trs483.js): детектор табл. 26/27 или k вручную, FWHM полей,
// S_clin и k в таблице показаний, метод промежуточного поля.
import { L } from '../core/i18n.js';
import {
  BASE_REASONS, ofKey, ofKeyText, rowText, rowKey, defaultConditions, parseOfTable, parseReadings, computeOf, compareOf,
  ofBasesOf, ofBaseOf, ofBaseHistory, setOfBase, removeOfBase, recordOfCheck, removeOfCheck, ofKeys, ofRecords, ofSeries, formRowsFromBase, equivSquare,
} from '../core/output-factors.js';
import { baseReasonText, unpackCurve } from '../core/depth-dose.js';
import { pddKey } from '../core/scan-keys.js';
import { interp } from '../core/bd-analysis.js';
import { lastCalibration, chamberText, isRetired } from '../core/journal.js';
import { findChamber } from '../core/chambers.js';
import { parseNumber, parseBeamName } from '../core/units.js';
import { $, esc, fmt, fmtSigned, richText, today, armButton } from './common.js';
import { makeCombo } from './widgets.js';
import { getJournal, updateJournal, onJournal } from './journal-store.js';
import { fmtDate, monthLabel, monthTicks, dayToIso } from './journal-common.js';
import { scatterChart, legendSwatch } from './chart.js';
import { sessionMachines, machineBeams } from '../core/session.js';
import { ofTip } from './of-tips.js';
import { DETECTORS_483, detector483, detectorForChamber, tableFor, tableText, groupText } from '../core/trs483.js';

const KEY = 'reference-dosimetry.of';
const KINDS = ['cobalt', 'photon', 'electron'];
const emptyRow = (kind) => (kind === 'electron' ? { applicator: '', cutout: '', z: '', m: '', ref: false } : { x: '', y: '', m: '', conv: '', fa: '', fb: '', kman: '', ref: false });
const starterRows = (kind) =>
  kind === 'electron'
    ? [{ ...emptyRow(kind), applicator: '10×10', ref: true }, { ...emptyRow(kind), applicator: '6×6' }, { ...emptyRow(kind), applicator: '15×15' }]
    : ['10', '5', '20'].map((s, i) => ({ ...emptyRow(kind), x: s, y: s, ref: i === 0 }));
const draftDefaults = (kind) => ({ machineId: '', beamId: '', cond: defaultConditions(kind), detector: '', small: '', intOf: '', r50: '', rows: starterRows(kind), staff: '', notes: '', reason: '', tps: '', tableText: '', keySel: '', field: '', date: '', mdate: '' });
const drafts = Object.fromEntries(KINDS.map((k) => [k, draftDefaults(k)]));
let kind = 'photon';
let draft = drafts[kind];
let lastKind = 'photon';
let statusEl = null;
let replacing = false;

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!v || typeof v !== 'object') return;
    for (const k of KINDS) {
      if (!v[k] || typeof v[k] !== 'object') continue;
      const d = { ...draftDefaults(k), ...v[k] };
      d.cond = { ...defaultConditions(k), ...(v[k].cond || {}) };
      d.rows = Array.isArray(v[k].rows) && v[k].rows.length ? v[k].rows.map((r) => ({ ...emptyRow(k), ...r })) : starterRows(k);
      drafts[k] = d;
    }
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

const isEl = () => kind === 'electron';
const opt = (v, t, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`;
const num3 = (v) => (Number.isFinite(v) ? fmt(v, 3) : '—');
const dpct = (v) => (Number.isFinite(v) ? `${fmtSigned(Math.round(v * 100) / 100 + 0, 2)} %` : '—');
const keyNow = () => ofKey(draft.cond, kind);
const isFff = (beam) => kind === 'photon' && !!(beam?.form?.meta_fff || /fff|бвф/i.test(String(beam?.name ?? '')));

/** Детектор черновика: { type, name, lengthMm }. */
function detectorOf(j) {
  const d = String(draft.detector || '');
  if (d.startsWith('ch:')) {
    const ch = j.chambers.find((c) => c.id === d.slice(3));
    if (ch) {
      const model = findChamber(ch.form?.ch_model);
      const len = model?.lengthMm ?? parseNumber(ch.length);
      return { type: 'chamber', name: chamberText(ch), lengthMm: Number.isFinite(len) ? len : NaN };
    }
  }
  if (d === 'diode') return { type: 'diode', name: L('диод', 'diode'), lengthMm: NaN };
  if (d === 'diamond') return { type: 'diamond', name: L('алмазный детектор', 'diamond detector'), lengthMm: NaN };
  if (d === 'other') return { type: 'other', name: L('другой твердотельный детектор', 'other solid-state detector'), lengthMm: NaN };
  return { type: 'chamber', name: L('ионизационная камера', 'ionization chamber'), lengthMm: NaN };
}

/** Номинальная энергия пучка фотонов, МВ (из формы пучка или подписи). */
function beamEnergy(beam) {
  const e = parseNumber(beam?.form?.meta_energy);
  return Number.isFinite(e) ? e : parseBeamName(beam?.name).energy;
}
/** Малые поля TRS-483 (только фотоны): { det, table, intOf } для computeOf; det '' — не применять. */
function smallOf(c) {
  if (kind !== 'photon' || !draft.small) return null;
  return { det: draft.small, table: tableFor(beamEnergy(c.beam)), intOf: draft.intOf };
}
const smallOn = () => kind === 'photon' && !!draft.small && (draft.small === 'manual' || !!detector483(draft.small));

/** Расчёт по черновику. */
function calcNow(j, c) {
  const det = detectorOf(j);
  const d483 = smallOn() && draft.small !== 'manual' ? detector483(draft.small) : null;
  return computeOf(kind, { rows: draft.rows, conditions: draft.cond, detectorType: d483?.type ?? det.type, r50: draft.r50, fff: isFff(c.beam), lengthMm: det.lengthMm, small: smallOf(c) });
}

// ------------------------------------------------------------ разметка
function introHtml() {
  return `<p class="sub-hint sc-intro">${esc(L(
    'Выходные факторы полей по показаниям детектора: отношение к опорному полю 10×10 см (у электронов — к опорному аппликатору), при необходимости с пересчётом к глубине максимума; у фотонов 6 и 10 МВ малые поля — с поправками детектора по TRS-483. У пучка хранится базовая таблица — из системы планирования или измерение при вводе в работу; последующие измерения сравниваются с ней с допуском TG-142 и складываются в тренд по полям.',
    'Field output factors from detector readings: the ratio to the 10×10 cm reference field (for electrons, to the reference applicator), referred to the depth of maximum if needed; for 6 and 10 MV photons, small fields with the TRS-483 detector corrections. The beam keeps a baseline table, from the planning system or the commissioning measurement; later measurements are compared with it with the TG-142 tolerance and build a trend per field.',
  ))}</p>`;
}

function condCardHtml(j, c) {
  const machineOpts = c.ms.map((m) => opt(m.id, [m.name || L('аппарат без названия', 'unnamed machine'), m.serial ? `№ ${m.serial}` : ''].filter(Boolean).join(', '), c.m.id)).join('');
  const beamOpts = c.beams.map((b) => opt(b.id, b.name || L('пучок без названия', 'unnamed beam'), c.beam.id)).join('');
  const cd = draft.cond;
  const chambers = j.chambers.filter((x) => !isRetired(x) || `ch:${x.id}` === draft.detector);
  const detOpts = [
    opt('', L('ионизационная камера (не из списка)', 'ionization chamber (not listed)'), draft.detector),
    ...chambers.map((x) => opt(`ch:${x.id}`, chamberText(x), draft.detector)),
    opt('diode', L('диод', 'diode'), draft.detector),
    opt('diamond', L('алмазный детектор', 'diamond detector'), draft.detector),
    opt('other', L('другой твердотельный', 'other solid-state'), draft.detector),
  ].join('');
  const photonGeo = isEl()
    ? `<div class="field"><label for="of_dist">${esc(L('РИП, см', 'SSD, cm'))}</label><input type="text" inputmode="decimal" id="of_dist" data-c="distCm" value="${esc(cd.distCm ?? '')}"></div>
       <div class="field"><label for="of_r50"><span class="nocase">R<sub>50</sub></span>, ${esc(L('г/см²', 'g/cm²'))}</label><input type="text" inputmode="decimal" id="of_r50" value="${esc(draft.r50)}"></div>`
    : `<div class="field"><label for="of_setup">${esc(L('Геометрия', 'Geometry'))}</label><select id="of_setup" data-c="setup">${opt('sad', L('РИО (изоцентр)', 'SAD (isocentre)'), cd.setup)}${opt('ssd', L('РИП', 'SSD'), cd.setup)}</select></div>
       <div class="field"><label for="of_dist">${esc(cd.setup === 'ssd' ? L('РИП, см', 'SSD, cm') : L('РИО, см', 'SAD, cm'))}</label><input type="text" inputmode="decimal" id="of_dist" data-c="distCm" value="${esc(cd.distCm ?? '')}"></div>
       <div class="field"><label for="of_depth">${esc(L('Глубина измерения, см', 'Measurement depth, cm'))}</label><input type="text" inputmode="decimal" id="of_depth" data-c="depthCm" value="${esc(cd.depthCm ?? '')}"></div>
       <div class="field"><label for="of_todmax"><span${ofTip(cd.toDmax === 'tmr' ? 'tmr' : 'pdd')}>${esc(L('Пересчёт к d_max', 'Transfer to d_max')).replace('d_max', 'd<sub>max</sub>')}</span></label><select id="of_todmax" data-c="toDmax">${opt('none', L('нет', 'none'), cd.toDmax)}${opt('pdd', L('по PDD (РИП)', 'by PDD (SSD)'), cd.toDmax)}${opt('tmr', L('по TMR (РИО)', 'by TMR (SAD)'), cd.toDmax)}</select></div>
       ${kind === 'photon' ? `<div class="field"><label for="of_wedge">${esc(L('Клин, °', 'Wedge, °'))}</label><input type="text" inputmode="numeric" id="of_wedge" data-c="wedge" value="${esc(cd.wedge || '')}" placeholder="${esc(L('нет', 'none'))}"></div>` : ''}`;
  return `<section class="start-card plates-card"><h2><span class="step-no">1</span> ${esc(L('Аппарат и условия', 'Machine and conditions'))}</h2>
    <div class="grid">
      <div class="field"><label for="of_machine">${esc(L('Аппарат', 'Machine'))}</label><select id="of_machine">${machineOpts}</select></div>
      <div class="field"><label for="of_beam">${esc(L('Энергия', 'Energy'))}</label><select id="of_beam">${beamOpts}</select></div>
      ${photonGeo}
      <div class="field span-2"><label for="of_detector"><span${ofTip('detector')}>${esc(L('Детектор', 'Detector'))}</span></label><select id="of_detector">${detOpts}</select></div>
      ${kind === 'photon' ? smallFieldsHtml(c) : ''}
    </div>
    <p class="sub-hint">${esc(L('Таблица для условий', 'Table for the conditions'))}: <b>${esc(ofKeyText(keyNow()))}</b>${isFff(c.beam) ? ` · ${esc(L('пучок БВФ', 'FFF beam'))}` : ''}. ${esc(L('Базовая таблица и тренд — свои для каждой геометрии, расстояния, глубины и клина.', 'Each geometry, distance, depth and wedge has its own baseline table and trend.'))}</p>
  </section>`;
}

/** Выбор детектора TRS-483 и Ω промежуточного поля (фотоны). */
function smallFieldsHtml(c) {
  const e = beamEnergy(c.beam);
  const t = tableFor(e);
  const grp = (label, list) => `<optgroup label="${esc(label)}">${list.map((d) => opt(d.id, d.name, draft.small)).join('')}</optgroup>`;
  const opts = [
    opt('', L('не применять', 'not applied'), draft.small),
    grp(L('Ионизационные камеры', 'Ionization chambers'), DETECTORS_483.filter((d) => d.type === 'chamber' && d.group !== 'liquidIC')),
    grp(L('Твердотельные и прочие детекторы', 'Solid-state and other detectors'), DETECTORS_483.filter((d) => d.type !== 'chamber' || d.group === 'liquidIC')),
    opt('manual', L('k вручную (измерение, Монте-Карло)', 'k entered manually (measurement, Monte Carlo)'), draft.small),
  ].join('');
  const d = detector483(draft.small);
  const note = !draft.small
    ? L('Поправки k не применяются; поля меньше 3×3 см — с предупреждением.', 'No k corrections; fields below 3×3 cm get a warning.')
    : draft.small === 'manual'
      ? L('k каждого поля — в столбце «k» таблицы показаний (относительно 10×10 см).', 'The k of each field goes to the “k” column of the readings table (relative to 10×10 cm).')
      : t
        ? `${tableText(t)}${d?.group ? `; ${L('неопределённость k по табл. 37', 'k uncertainty per Table 37')}: ${groupText(d.group)}` : ''}.`
        : L(`Для ${Number.isFinite(e) ? `${fmt(e, 0)} МВ` : 'этой энергии'} в TRS-483 таблицы нет (только 6 и 10 МВ) — выберите «k вручную».`, `TRS-483 has no table for ${Number.isFinite(e) ? `${fmt(e, 0)} MV` : 'this energy'} (only 6 and 10 MV): choose “k entered manually”.`);
  return `<div class="field span-2"><label for="of_small"><span${ofTip('k483')}>${esc(L('Малые поля: поправки TRS-483', 'Small fields: TRS-483 corrections'))}</span></label><select id="of_small">${opts}</select><small class="of-small-note">${esc(note)}</small></div>
    ${draft.small ? `<div class="field"><label for="of_intof"><span${ofTip('inter')}>${esc(L('Ω промежуточного поля (камера)', 'Ω of the intermediate field (chamber)'))}</span></label><input type="text" inputmode="decimal" id="of_intof" value="${esc(draft.intOf)}" placeholder="${esc(L('если опорное не 10×10', 'if the reference is not 10×10'))}"></div>` : ''}`;
}

function baseTableHtml(base) {
  const rows = base.rows ?? [];
  const eq = (k) => (k.startsWith('a') ? NaN : equivSquare(...k.split('x').map(Number)));
  return `<div class="table-wrap"><table class="factors of-base-rows"><thead><tr><th>${esc(L('Поле', 'Field'))}</th>${isEl() ? '' : `<th class="v"><span${ofTip('eq')}>${esc(L('Экв. квадрат, см', 'Eq. square, cm'))}</span></th>`}<th class="v"><span${ofTip('of')}>Ω</span></th></tr></thead><tbody>${rows
    .map((r) => `<tr><td>${esc(rowText(r.key))}</td>${isEl() ? '' : `<td class="v">${esc(Number.isFinite(eq(r.key)) ? fmt(eq(r.key), 1) : '—')}</td>`}<td class="v">${esc(num3(Number(r.of)))}</td></tr>`)
    .join('')}</tbody></table></div>`;
}

function baseCardHtml(j, c) {
  const key = keyNow();
  const bases = Object.values(ofBasesOf(j, c.beam.id)).sort((a, b) => a.key.localeCompare(b.key));
  const cur = ofBaseOf(j, c.beam.id, key);
  const hist = ofBaseHistory(j, c.beam.id);
  const list = bases.length
    ? `<div class="table-wrap"><table class="factors sc-bases"><thead><tr><th>${esc(L('Условия', 'Conditions'))}</th><th class="v">${esc(L('Полей', 'Fields'))}</th><th>${esc(L('Откуда', 'Source'))}</th></tr></thead><tbody>${bases
        .map((b) => {
          const meta = [fmtDate(b.date), baseReasonText(b.reason), b.staff].filter(Boolean).join(' · ');
          return `<tr${b.key === key ? ' class="sc-shown"' : ''}><td><b class="sc-key">${esc(ofKeyText(b.key))}</b><span class="sc-meta">${esc(meta)}</span>${b.notes ? `<span class="sc-meta">${esc(b.notes)}</span>` : ''}<button type="button" class="link-btn danger sc-base-del" data-of-base-del="${esc(b.key)}">${esc(L('Удалить базу', 'Delete the baseline'))}</button></td><td class="v">${esc(String(b.rows?.length ?? 0))}</td><td>${esc(b.source === 'tps' ? `${L('система планирования', 'planning system')}${b.tps ? ` (${b.tps})` : ''}` : L('измерение', 'measurement'))}${b.detector ? `<span class="sc-meta">${esc(b.detector)}</span>` : ''}</td></tr>`;
        })
        .join('')}</tbody></table></div>`
    : `<p class="start-note">${esc(L('Базовых таблиц у пучка ещё нет. Вставьте таблицу выходных факторов из системы планирования ниже или введите показания в разделе 3 и нажмите «Сделать базой».', 'The beam has no baseline tables yet. Paste the output factor table from the planning system below, or enter the readings in section 3 and press “Make it the baseline”.'))}</p>`;
  const histHtml = hist.length
    ? `<details class="sc-hist"><summary>${esc(L(`Прежние базовые таблицы: ${hist.length}`, `Previous baseline tables: ${hist.length}`))}</summary><div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Условия', 'Conditions'))}</th><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Заменена', 'Replaced'))}</th><th class="v">${esc(L('Полей', 'Fields'))}</th></tr></thead><tbody>${hist
        .map((h) => `<tr><td>${esc(ofKeyText(h.key))}</td><td>${esc(fmtDate(h.date))} · ${esc(baseReasonText(h.reason))}</td><td>${esc(fmtDate(String(h.replacedAt ?? '').slice(0, 10)))} · ${esc(baseReasonText(h.replacedBy))}</td><td class="v">${esc(String(h.rows?.length ?? 0))}</td></tr>`)
        .join('')}</tbody></table></div></details>`
    : '';
  const parsed = draft.tableText.trim() ? parseOfTable(draft.tableText, kind) : null;
  const reasonSel = cur
    ? `<div class="field span-2"><label for="of_reason">${esc(L('Причина замены', 'Reason for replacement'))}</label><select id="of_reason">${opt('', L('— выберите —', '— choose —'), draft.reason)}${Object.keys(BASE_REASONS).filter((k) => k !== 'commissioning').map((k) => opt(k, baseReasonText(k), draft.reason)).join('')}</select></div>`
    : '';
  const pasteOpen = !cur || replacing || !!draft.tableText.trim();
  const paste = `<details class="of-paste"${pasteOpen ? ' open' : ''}><summary>${esc(cur ? L('Заменить базу таблицей из системы планирования…', 'Replace the baseline with a table from the planning system…') : L('Вставить таблицу из системы планирования', 'Paste a table from the planning system'))}</summary>
      <div class="grid">
        <div class="field span-2"><label for="of_table"><span${ofTip('paste')}>${esc(isEl() ? L('Таблица: аппликатор; [вырезка;] Ω', 'Table: applicator; [cutout;] Ω') : L('Таблица: X; Y; Ω — или матрица X × Y', 'Table: X; Y; Ω, or an X × Y matrix'))}</span></label><textarea id="of_table" rows="6" spellcheck="false">${esc(draft.tableText)}</textarea></div>
        <div class="field"><label for="of_tps">${esc(L('Система планирования', 'Planning system'))}</label><input type="text" id="of_tps" data-d="tps" value="${esc(draft.tps)}" placeholder="Eclipse, Monaco…"></div>
        <div class="field"><label for="of_base_date">${esc(L('Дата таблицы', 'Table date'))}</label><input type="date" id="of_base_date" data-d="date" value="${esc(draft.date || today())}"></div>
        ${reasonSel}
      </div>
      ${parsed ? `<p class="sub-hint">${esc(parsed.rows.length ? L(`Прочитано полей: ${parsed.rows.length}${parsed.format === 'matrix' ? ' (матрица)' : ''}${parsed.skipped ? `; пропущено строк или ячеек: ${parsed.skipped}` : ''}.`, `Fields read: ${parsed.rows.length}${parsed.format === 'matrix' ? ' (matrix)' : ''}${parsed.skipped ? `; lines or cells skipped: ${parsed.skipped}` : ''}.`) : L('В тексте не найдено ни одного выходного фактора.', 'No output factors found in the text.'))}</p>` : ''}
      <div class="actions"><button type="button" class="primary" data-of="base-tps"${parsed?.rows.length ? '' : ' disabled'}>${esc(cur ? L('Заменить базовую таблицу', 'Replace the baseline table') : L('Сделать базовой', 'Make it the baseline'))}</button></div>
    </details>`;
  return `<section class="start-card plates-card"><h2><span class="step-no">2</span> <span${ofTip('base')}>${esc(L('Базовые таблицы', 'Baseline tables'))}</span></h2>
    ${list}
    ${cur ? `<details class="of-cur"><summary>${esc(L(`Базовая таблица для «${ofKeyText(key)}»: полей ${cur.rows.length}`, `Baseline table for “${ofKeyText(key)}”: fields ${cur.rows.length}`))}</summary>${baseTableHtml(cur)}</details>` : `<p class="sub-hint">${esc(L(`Для «${ofKeyText(key)}» базы нет.`, `No baseline for “${ofKeyText(key)}”.`))}</p>`}
    ${paste}${histHtml}</section>`;
}

function rowsTableHtml(j, c, res, base) {
  const conv = !isEl() && (draft.cond.toDmax === 'pdd' || draft.cond.toDmax === 'tmr') ? draft.cond.toDmax : '';
  const sm = smallOn();
  const manual = sm && draft.small === 'manual';
  const smallHead = sm ? `<th><span${ofTip('fwhm')}>FWHM X, ${esc(L('см', 'cm'))}</span></th><th><span${ofTip('fwhm')}>FWHM Y, ${esc(L('см', 'cm'))}</span></th><th class="v"><span${ofTip('sclin')}><span class="nocase">S<sub>clin</sub></span>, ${esc(L('см', 'cm'))}</span></th><th class="v"><span${ofTip('kq')} class="nocase">k</span></th>` : '';
  const cmp = compareOf(res.rows, base, kind);
  const cmpBy = new Map(cmp.rows.map((r) => [r.key, r]));
  const head = isEl()
    ? `<th><span${ofTip('ref')}>${esc(L('Опорн.', 'Ref.'))}</span></th><th>${esc(L('Аппликатор', 'Applicator'))}</th><th>${esc(L('Вырезка', 'Cutout'))}</th><th><span class="nocase">z</span>, ${esc(L('см', 'cm'))}</th>`
    : `<th><span${ofTip('ref')}>${esc(L('Опорн.', 'Ref.'))}</span></th><th>X, ${esc(L('см', 'cm'))}</th><th>Y, ${esc(L('см', 'cm'))}</th><th class="v"><span${ofTip('eq')}>${esc(L('Экв. кв.', 'Eq. sq.'))}</span></th>${conv ? `<th><span${ofTip(conv)}>${conv === 'pdd' ? 'PDD(d), %' : 'TMR(d)'}</span></th>` : ''}${smallHead}`;
  const corrHead = isEl() ? `<th class="v"><span${ofTip('sw')}>${esc(L('Попр. s_w,air', 's_w,air corr.')).replace('s_w,air', 's<sub>w,air</sub>')}</span></th>` : '';
  const body = draft.rows
    .map((r, i) => {
      const x = res.rows[i];
      const cm = x?.key ? cmpBy.get(x.key) : null;
      const inp = (f, w = '') => `<input type="text" class="of-in${w}" data-row="${i}" data-f="${f}" value="${esc(r[f] ?? '')}" aria-label="${esc(f)}">`;
      const cells = isEl()
        ? `${inp('applicator')}</td><td>${inp('cutout')}</td><td>${inp('z', ' n')}`
        : `${inp('x', ' n')}</td><td>${inp('y', ' n')}</td><td class="v" data-out="eq">${esc(Number.isFinite(x?.eq) ? fmt(x.eq, 1) : '—')}${conv ? `</td><td>${inp('conv', ' n')}` : ''}${sm ? `</td><td>${inp('fa', ' n')}</td><td>${inp('fb', ' n')}</td><td class="v" data-out="s">—</td><td class="v"${manual ? '' : ' data-out="k"'}>${manual ? inp('kman', ' n') : '—'}` : ''}`;
      return `<tr data-i="${i}"><td class="of-ref"><input type="radio" name="of_ref" value="${i}"${x?.isRef ? ' checked' : ''} aria-label="${esc(L('опорное поле', 'reference field'))}"></td><td>${cells}</td><td>${inp('m', ' m')}</td>${isEl() ? `<td class="v" data-out="corr">—</td>` : ''}<td class="v" data-out="of">—</td><td class="v" data-out="base">${esc(num3(cm?.base))}</td><td class="v" data-out="dev">—</td><td><button type="button" class="link-btn danger" data-of-del-row="${i}" aria-label="${esc(L('Убрать строку', 'Remove the row'))}">×</button></td></tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="factors of-rows${sm ? ' of-small' : ''}"><thead><tr>${head}<th><span${ofTip('m')}>M</span></th>${corrHead}<th class="v"><span${ofTip('of')}>Ω</span></th><th class="v">${esc(L('Ω базы', 'Ω base'))}</th><th class="v"><span${ofTip('dev')}>${esc(L('Отличие', 'Difference'))}</span></th><th></th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function measCardHtml(j, c) {
  const res = calcNow(j, c);
  const base = ofBaseOf(j, c.beam.id, keyNow());
  const canPdd = !isEl() && draft.cond.toDmax === 'pdd' && Object.keys(c.beam.scanBase?.pdds ?? {}).length > 0;
  return `<section class="start-card plates-card"><h2><span class="step-no">3</span> ${esc(L('Показания и выходные факторы', 'Readings and output factors'))}</h2>
    <div class="grid">
      <div class="field"><label for="of_date">${esc(L('Дата измерения', 'Measurement date'))}</label><input type="date" id="of_date" value="${esc(draft.mdate || today())}"></div>
      <div class="field span-2"><label for="of_staff">${esc(L('Сотрудники', 'Staff'))}</label><div class="combo" data-list="staff"><input type="text" id="of_staff" data-d="staff" value="${esc(draft.staff)}"></div></div>
      <div class="field span-2"><label for="of_notes">${esc(L('Примечание', 'Notes'))}</label><input type="text" id="of_notes" data-d="notes" value="${esc(draft.notes)}"></div>
    </div>
    ${rowsTableHtml(j, c, res, base)}
    <div class="actions of-row-actions">
      <button type="button" data-of="add-row">${esc(L('Добавить поле', 'Add a field'))}</button>
      ${base ? `<button type="button" data-of="from-base">${esc(L('Поля как в базе', 'Fields as in the baseline'))}</button>` : ''}
      ${canPdd ? `<button type="button" data-of="pdd-fill">${esc(L('PDD из базовых кривых', 'PDD from baseline curves'))}</button>` : ''}
      <button type="button" data-of="file">${esc(L('Загрузить показания…', 'Load readings…'))}</button><input type="file" id="of_file" accept=".csv,.txt,.tsv" hidden>
      <button type="button" data-of="clear-rows">${esc(L('Очистить', 'Clear'))}</button>
    </div>
    <p class="sub-hint">${esc(isEl()
      ? L('Каждый аппликатор (с вырезкой) — на своей глубине максимума z; опорный — на z_ref или z_max. Показания — несколько через пробел, берётся среднее. Файл показаний: CSV или TXT, строки «аппликатор; вырезка; z; M».', 'Each applicator (with cutout) at its own depth of maximum z; the reference one at z_ref or z_max. Readings: several separated by spaces are averaged. Readings file: CSV or TXT, lines “applicator; cutout; z; M”.')
      : L('Опорное поле 10×10 см отмечено кружком. Показания — несколько через пробел, берётся среднее. Файл показаний: CSV или TXT, строки «X; Y; M» (с пересчётом — ещё PDD или TMR).', 'The 10×10 cm reference field is marked with the circle. Readings: several separated by spaces are averaged. Readings file: CSV or TXT, lines “X; Y; M” (with transfer, also PDD or TMR).'))}</p>
    <div id="of-msgs" aria-live="polite"></div>
    <div class="actions">
      <button type="button" class="primary" data-of="record">${esc(L('Записать в журнал', 'Record to the journal'))}</button>
      <button type="button" data-of="base-meas">${esc(base ? L('Заменить базу этим измерением…', 'Replace the baseline with this measurement…') : L('Сделать базой', 'Make it the baseline'))}</button>
    </div>
    ${base && replacing ? `<div class="sc-replace"><p>${esc(L('Замена базовой таблицы этим измерением. Прежняя останется в истории пучка. Укажите причину:', 'Replacing the baseline table with this measurement. The old one stays in the beam history. Give the reason:'))}</p><div class="grid"><div class="field span-2"><select id="of_reason2">${opt('', L('— выберите —', '— choose —'), draft.reason)}${Object.keys(BASE_REASONS).filter((k) => k !== 'commissioning').map((k) => opt(k, baseReasonText(k), draft.reason)).join('')}</select></div></div><div class="actions"><button type="button" class="primary" data-of="base-meas-do">${esc(L('Заменить базу', 'Replace the baseline'))}</button><button type="button" data-of="cancel">${esc(L('Отмена', 'Cancel'))}</button></div></div>` : ''}
  </section>`;
}

/** Обновить рассчитанные ячейки и замечания без перерисовки полей ввода. */
function updateCalc(j, c) {
  const res = calcNow(j, c);
  const base = ofBaseOf(j, c.beam.id, keyNow());
  const cmp = compareOf(res.rows, base, kind);
  const by = new Map(cmp.rows.map((r) => [r.key, r]));
  const tbody = $('.of-rows tbody');
  if (!tbody) return;
  for (const tr of tbody.querySelectorAll('tr[data-i]')) {
    const i = Number(tr.dataset.i);
    const x = res.rows[i];
    const cm = x?.key ? by.get(x.key) : null;
    const set = (k, t, cls = '') => {
      const td = tr.querySelector(`[data-out="${k}"]`);
      if (td) {
        td.textContent = t;
        td.className = `v ${cls}`.trim();
      }
    };
    const err = x?.errors?.length ? x.errors.join(', ') : '';
    set('eq', Number.isFinite(x?.eq) ? fmt(x.eq, 1) : '—');
    const starred = x?.sFrom === 'nominal' && x.s < 3;
    set('s', Number.isFinite(x?.s) ? `${fmt(x.s, 2)}${starred ? '*' : ''}` : '—');
    set('k', Number.isFinite(x?.k) ? fmt(x.k, 3) : '—');
    const kc = tr.querySelector('[data-out="k"]');
    if (kc) kc.title = Number.isFinite(x?.u) ? L(`u(k) = ${fmt(x.u, 1)} % (TRS-483, табл. 37)`, `u(k) = ${fmt(x.u, 1)}% (TRS-483, Table 37)`) : x?.kStatus === 'large' ? L('поле больше 10 см: поправка не применяется', 'field above 10 cm: no correction') : '';
    const sc = tr.querySelector('[data-out="s"]');
    if (sc) sc.title = starred ? L('* по установке коллиматора на глубине измерения; точнее — по FWHM', '* from the collimator setting at the measurement depth; the FWHM is more accurate') : '';
    set('corr', Number.isFinite(x?.corr) ? fmt(x.corr, 4) : '—');
    set('of', x?.isRef && Number.isFinite(x?.of) ? num3(x.of) : err && !x.isRef ? err : num3(x?.of), err && !x?.isRef ? 'st-out small' : '');
    set('base', num3(cm?.base));
    set('dev', x?.isRef ? L('опорное', 'reference') : cm && Number.isFinite(cm.dev) ? `${dpct(cm.dev)} (±${cm.tol})` : '—', cm?.status === 'out' ? 'st-out' : '');
    tr.classList.toggle('st-out-row', cm?.status === 'out');
    const radio = tr.querySelector('input[name="of_ref"]');
    if (radio) radio.checked = !!x?.isRef;
  }
  const msgs = [...res.messages];
  if (base && cmp.nCompared) {
    msgs.unshift({
      level: cmp.nOut ? 'warn' : 'ok',
      text: cmp.nOut
        ? L(`Вне допуска: ${cmp.nOut} из ${cmp.nCompared} полей; наибольшее отличие от базы ${dpct(cmp.maxAbs)}.`, `Out of tolerance: ${cmp.nOut} of ${cmp.nCompared} field(s); largest difference from the baseline ${dpct(cmp.maxAbs)}.`)
        : L(`В допуске все поля (${cmp.nCompared}); наибольшее отличие от базы ${dpct(cmp.maxAbs)}.`, `All fields within tolerance (${cmp.nCompared}); largest difference from the baseline ${dpct(cmp.maxAbs)}.`),
    });
  }
  const missing = base ? res.rows.filter((r) => r.key && Number.isFinite(r.of) && !r.isRef && !by.get(r.key)?.base).length : 0;
  if (missing) msgs.push({ level: 'info', text: L(`Полей без значения в базе: ${missing} — они записываются без сравнения.`, `Fields without a baseline value: ${missing}; they are recorded without comparison.`) });
  const box = $('#of-msgs');
  if (box) box.innerHTML = msgs.map((m) => `<p class="jlink-st ${m.level === 'error' || m.level === 'warn' ? 'warn' : m.level === 'ok' ? 'ok' : 'none'}">${richText(m.text)}</p>`).join('') + (cmp.nOut ? outHelpHtml() : '');
  drawSide(j, c, res, base, cmp);
}

function outHelpHtml() {
  const steps = [
    L('Проверьте само измерение: размер поля и клин, геометрию и глубину, центрирование детектора, опорное поле (повторите его в конце серии — виден дрейф выхода), тот же ли детектор, что у базы.', 'Check the measurement itself: field size and wedge, geometry and depth, detector centring, the reference field (repeat it at the end of the series to see the output drift), whether the detector is the same as for the baseline.'),
    L('Повторите измерение. Если отличие не повторилось — запишите повторное и в примечании укажите, что было не так.', 'Repeat the measurement. If the difference does not recur, record the repeat and note what was wrong.'),
    L('Сверьте с другими проверками: положение шторок и МЛК (размер поля), качество пучка, PDD и профили. Отличие только малых полей обычно — шторки или детектор.', 'Compare with other checks: jaw and MLC positions (field size), beam quality, PDD and profiles. A difference in the small fields only is usually the jaws or the detector.'),
    L('Если отличие подтвердилось — медицинский физик решает, как продолжать лечение, и вместе с инженером ищет причину. Базу не заменяйте, чтобы «догнать» отличие: новая база — только после намеренного изменения пучка или новой модели в системе планирования.', 'If the difference is confirmed, the medical physicist decides how treatment continues and finds the cause with the engineer. Do not replace the baseline to “catch up” with the difference: a new baseline only after an intentional beam change or a new model in the planning system.'),
  ];
  return `<details class="sc-outhelp"><summary>${esc(L('Отличие вне допуска: что делать', 'Difference out of tolerance: what to do'))}</summary><ol>${steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol><p class="src">${esc(L('AAPM MPPG 8.b (Krauss et al. 2023), разд. 8–10; AAPM TG-142 (Klein et al. 2009).', 'AAPM MPPG 8.b (Krauss et al. 2023), Sections 8–10; AAPM TG-142 (Klein et al. 2009).'))}</p></details>`;
}

function sideHtml() {
  return `<aside class="start-card plates-card sc-side" aria-label="${esc(L('Сравнение с базой', 'Comparison with the baseline'))}">
    <h2>${esc(L('Сравнение с базой', 'Comparison with the baseline'))}</h2>
    <p class="sub-hint" id="of-side-sub"></p>
    <div class="chart-box" id="of-chart"></div>
    <div class="chart-legend" id="of-chart-legend"></div>
  </aside>`;
}

/** Справа: Ω по эквивалентному квадрату (фотоны, ⁶⁰Co) или по номеру поля (электроны) — база и измерение. */
function drawSide(j, c, res, base, cmp) {
  const box = $('#of-chart');
  if (!box) return;
  const sub = $('#of-side-sub');
  if (sub) sub.textContent = `${c.beam.name || ''}, ${ofKeyText(keyNow())}`;
  const meas = res.rows.filter((r) => r.key && Number.isFinite(r.of));
  const baseRows = base?.rows ?? [];
  const legend = $('#of-chart-legend');
  if (!meas.length && !baseRows.length) {
    box.innerHTML = `<p class="chart-empty">${esc(L('График появится, когда будут показания или базовая таблица.', 'The chart appears once there are readings or a baseline table.'))}</p>`;
    if (legend) legend.innerHTML = '';
    return;
  }
  const byDev = new Map(cmp.rows.map((r) => [r.key, r]));
  let xOf;
  let xFmt;
  let xLabel;
  if (isEl()) {
    const keys = [...new Set([...baseRows.map((r) => r.key), ...meas.map((r) => r.key)])];
    xOf = (k) => keys.indexOf(k) + 1;
    // подпись деления: аппликатор и вырезка коротко — «10×10 / круг 4 см»
    xFmt = (v) => (Number.isInteger(v) && keys[v - 1] ? keys[v - 1].slice(1).replace('@c', ' / ').replace(/x/g, '×') : '');
    xLabel = L('Аппликатор', 'Applicator');
  } else {
    xOf = (k) => equivSquare(...k.split('x').map(Number));
    xFmt = (v) => fmt(v, v < 10 ? 1 : 0);
    xLabel = L('Эквивалентный квадрат, см', 'Equivalent square, cm');
  }
  const bpts = baseRows.map((r) => ({ x: xOf(r.key), y: Number(r.of), title: `${rowText(r.key)}: Ω ${L('базы', 'baseline')} ${num3(Number(r.of))}` })).filter((p) => Number.isFinite(p.x)).sort((a, b) => a.x - b.x);
  const mOk = meas.filter((r) => byDev.get(r.key)?.status !== 'out');
  const mOut = meas.filter((r) => byDev.get(r.key)?.status === 'out');
  const mp = (r) => ({ x: xOf(r.key), y: r.of, title: `${rowText(r.key)}: Ω ${num3(r.of)}${Number.isFinite(byDev.get(r.key)?.dev) ? `, ${L('от базы', 'from baseline')} ${dpct(byDev.get(r.key).dev)}` : ''}` });
  scatterChart(box, {
    label: L('Выходные факторы: база и измерение', 'Output factors: baseline and measurement'),
    xLabel,
    yLabel: L('Выходной фактор Ω', 'Output factor Ω'),
    fmt,
    xFmt,
    xTicks: isEl() ? (a, b) => { const t = []; for (let i = Math.ceil(a); i <= b; i++) t.push(i); return t; } : undefined,
    xInclude: isEl() ? [0.5, Math.max(1, ...bpts.map((p) => p.x), ...meas.map((r) => xOf(r.key))) + 0.5] : [],
    aspect: 0.62,
    series: [
      ...(bpts.length > 1 && !isEl() ? [{ cls: 't2', line: true, dashed: true, points: bpts }] : []),
      { cls: 't2', shape: 'square', points: bpts.map((p) => ({ ...p, hollow: true })) },
      { cls: 't1', shape: 'circle', points: mOk.map(mp) },
      { cls: 'sig', shape: 'circle', points: mOut.map(mp) },
    ],
  });
  if (legend) {
    legend.innerHTML =
      `<span class="item">${legendSwatch({ shape: 'square', cls: 't2', hollow: true })}<span>${esc(L('базовая таблица', 'baseline table'))}</span></span>` +
      `<span class="item">${legendSwatch({ shape: 'circle', cls: 't1' })}<span>${esc(L('измерение', 'measurement'))}</span></span>` +
      `<span class="item">${legendSwatch({ shape: 'circle', cls: 'sig' })}<span>${esc(L('вне допуска', 'out of tolerance'))}</span></span>`;
  }
}

function trendCardHtml(j, c) {
  const keys = ofKeys(j, c.beam.id);
  const key = keys.includes(draft.keySel) ? draft.keySel : keys.includes(keyNow()) ? keyNow() : keys[0] ?? '';
  const keySel = keys.length > 1 ? `<div class="field span-2"><label for="of_key">${esc(L('Условия', 'Conditions'))}</label><select id="of_key">${keys.map((k) => opt(k, ofKeyText(k), key)).join('')}</select></div>` : '';
  const s = key ? ofSeries(j, c.beam.id, key) : null;
  const fieldSel = s?.fields.length ? `<div class="field span-2"><label for="of_field">${esc(L('Поля на графике', 'Fields on the chart'))}</label><select id="of_field">${opt('', L(s.fields.length > 8 ? 'первые 8 полей' : 'все поля', s.fields.length > 8 ? 'first 8 fields' : 'all fields'), draft.field)}${s.fields.map((f) => opt(f, rowText(f), draft.field)).join('')}</select></div>` : '';
  const recs = key ? ofRecords(j, c.beam.id, key).slice().reverse() : [];
  const table = recs.length
    ? `<div class="table-wrap"><table class="factors"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th class="v">${esc(L('Полей', 'Fields'))}</th><th class="v"><span${ofTip('dev')}>${esc(L('Наибольшее отличие', 'Largest difference'))}</span></th><th>${esc(L('Вне допуска', 'Out of tolerance'))}</th><th>${esc(L('Детектор', 'Detector'))}</th><th>${esc(L('Сотрудники', 'Staff'))}</th><th></th></tr></thead><tbody>${recs
        .map((r) => `<tr class="${r.summary?.nOut ? 'st-out' : ''}"><td>${esc(fmtDate(r.date))}</td><td class="v">${esc(String((r.rows ?? []).filter((x) => !x.ref).length))}</td><td class="v">${esc(dpct(r.summary?.maxAbs == null ? NaN : Number(r.summary.maxAbs)))}</td><td>${esc(r.summary?.nOut ? (r.rows ?? []).filter((x) => x.dev != null && Math.abs(x.dev) > (x.tol ?? 1) + 1e-9).map((x) => rowText(x.key)).join(', ') : L('нет', 'none'))}</td><td>${esc(r.detector || '')}</td><td>${esc(r.staff || '')}</td><td><button type="button" class="link-btn danger" data-of-del="${esc(r.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`)
        .join('')}</tbody></table></div>`
    : `<p class="sub-hint">${esc(L('Измерений с этими условиями пока нет.', 'No measurements with these conditions yet.'))}</p>`;
  return `<section class="start-card plates-card"><h2><span class="step-no">4</span> ${esc(L('Тренд и измерения пучка', 'Trend and measurements of the beam'))}</h2>
    <div class="grid">${keySel}${fieldSel}</div>
    <div class="chart-box" id="of-trend" data-key="${esc(key)}"></div>
    <div class="chart-legend" id="of-trend-legend"></div>
    ${table}
    <p class="sub-hint">${esc(L('TG-142 требует ежегодно проверять выходные факторы хотя бы двух полей у каждой энергии фотонов и одного аппликатора у каждой энергии электронов.', 'TG-142 requires an annual spot check of output factors for at least two field sizes of each photon energy and one applicator of each electron energy.'))}</p></section>`;
}

function drawTrend(j, c) {
  const box = $('#of-trend');
  if (!box) return;
  const key = box.dataset.key;
  const s = key ? ofSeries(j, c.beam.id, key) : null;
  const legend = $('#of-trend-legend');
  const day = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);
  const shown = (s?.series ?? []).filter((x) => (draft.field ? x.field === draft.field : true)).slice(0, 8);
  const has = shown.some((x) => x.points.some((p) => p.status !== 'base' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)));
  if (!has) {
    box.innerHTML = `<p class="chart-empty">${esc(L('Тренд появится после первого измерения, записанного при базовой таблице.', 'The trend appears after the first measurement recorded against the baseline table.'))}</p>`;
    if (legend) legend.innerHTML = '';
    return;
  }
  const all = shown.flatMap((x) => x.points).filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date));
  const days = all.map((p) => day(p.date));
  const x0 = Math.min(...days);
  const x1 = Math.max(...days);
  const tols = [...new Set(shown.map((x) => x.tol))].sort();
  const yr = Math.max(Math.max(...tols) * 1.5, ...all.map((p) => Math.abs(p.dev)).filter(Number.isFinite));
  const series = [];
  shown.forEach((x, i) => {
    const cls = `t${i + 1}`;
    const pts = x.points.filter((p) => p.status !== 'other' && /^\d{4}-\d{2}-\d{2}$/.test(p.date));
    const segs = [];
    for (const p of pts) {
      if (p.status === 'base' || !segs.length) segs.push([]);
      segs[segs.length - 1].push({ x: day(p.date), y: p.dev });
    }
    const title = (p) => `${rowText(x.field)}, ${fmtDate(p.date)}: ${p.status === 'base' ? `${L('база', 'baseline')} Ω = ${num3(Number(p.of))}` : `Ω = ${num3(Number(p.of))}, ${L('от базы', 'from baseline')} ${dpct(p.dev)}`}`;
    for (const sg of segs) series.push({ cls, line: true, points: sg });
    series.push({ cls, shape: 'circle', points: pts.filter((p) => p.status === 'ok').map((p) => ({ x: day(p.date), y: p.dev, title: title(p) })) });
    series.push({ cls: 'sig', shape: 'circle', points: pts.filter((p) => p.status === 'out').map((p) => ({ x: day(p.date), y: p.dev, title: title(p) })) });
    series.push({ cls, shape: 'square', points: pts.filter((p) => p.status === 'base').map((p) => ({ x: day(p.date), y: 0, hollow: true, title: title(p) })) });
  });
  const lines = tols.flatMap((t) => [{ cls: 'aux', a: t, b: 0, x0: x0 - 400, x1: x1 + 400, dashed: true }, { cls: 'aux', a: -t, b: 0, x0: x0 - 400, x1: x1 + 400, dashed: true }]);
  scatterChart(box, {
    label: L('Отличие выходных факторов от базовой таблицы по датам', 'Difference of the output factors from the baseline table by date'),
    xLabel: L('Дата измерения', 'Measurement date'),
    yLabel: L('Отличие от базы, %', 'Difference from baseline, %'),
    fmt,
    xFmt: monthLabel,
    xTicks: monthTicks,
    xInclude: x0 === x1 ? [x0 - 15, x1 + 15] : [],
    yInclude: [-yr, yr],
    aspect: 0.42,
    series,
    lines,
    notes: tols.flatMap((t) => [{ x: x0, y: t, text: `+${t} %`, anchor: 'start' }, { x: x0, y: -t, text: `−${t} %`, anchor: 'start', below: true }]),
    crosshair: (x) => {
      const near = all.reduce((b, q) => (Math.abs(day(q.date) - x) < Math.abs(day(b.date) - x) ? q : b), all[0]);
      const d = day(near.date);
      const rows = shown.map((sr, i) => ({ sr, i, p: sr.points.find((p) => day(p.date) === d && p.status !== 'other') })).filter((r) => r.p);
      return { x: d, head: fmtDate(dayToIso(d)), rows: rows.map(({ sr, i, p }) => ({ cls: p.status === 'out' ? 'sig' : `t${i + 1}`, y: p.dev, text: `${rowText(sr.field)}: ${p.status === 'base' ? L('база', 'baseline') : dpct(p.dev)}` })) };
    },
  });
  if (legend) {
    legend.innerHTML = shown.map((x, i) => `<span class="item">${legendSwatch({ line: true, cls: `t${i + 1}` })}<span>${esc(rowText(x.field))}</span></span>`).join('') +
      `<span class="item">${legendSwatch({ shape: 'square', cls: 't1', hollow: true })}<span>${esc(L('базовая таблица (новый отсчёт)', 'baseline table (new count)'))}</span></span>` +
      `<span class="item">${legendSwatch({ shape: 'circle', cls: 'sig' })}<span>${esc(L('вне допуска', 'out of tolerance'))}</span></span>` +
      `<span class="item">${legendSwatch({ line: true, dashed: true, cls: 'aux' })}<span>${esc(L('допуск TG-142', 'TG-142 tolerance'))}</span></span>`;
  }
}

function emptyHtml() {
  const what = { cobalt: L('аппарат ⁶⁰Co и его пучок', 'a ⁶⁰Co unit and its beam'), electron: L('аппарат и его пучки электронов', 'a machine and its electron beams') }[kind] ?? L('аппарат и его пучки фотонов', 'a machine and its photon beams');
  return `<section class="start-card plates-card"><h2>${esc(L('Выходные факторы', 'Output factors'))}</h2>
    <p class="start-when">${esc(L(`Нужен ${what} в журнале отделения.`, `${what[0].toUpperCase()}${what.slice(1)} must be in the department journal.`))}</p>
    <div class="start-row"><a class="start-go" href="#equipment" data-goto="equipment"><span>${esc(L('Оборудование', 'Equipment'))}</span><small>${esc(L('аппараты и пучки, камеры, электрометры', 'machines and beams, chambers, electrometers'))}</small></a></div></section>`;
}

// ------------------------------------------------------------ отрисовка
function render() {
  const root = $('#of-root');
  if (!root) return;
  const j = getJournal();
  const c = current(j);
  if (!c.beam) {
    root.innerHTML = emptyHtml();
    return;
  }
  if (isEl() && !draft.r50) {
    const q = lastCalibration(j, c.beam.id)?.quality ?? {};
    if (q.e_r50) draft.r50 = String(q.e_r50);
  }
  root.innerHTML = `${introHtml()}<div class="sc-layout">${condCardHtml(j, c)}${baseCardHtml(j, c)}${measCardHtml(j, c)}${sideHtml()}${trendCardHtml(j, c)}</div>`;
  for (const el of root.querySelectorAll('.combo[data-list="staff"]')) makeCombo(el, { openOnFocus: true });
  updateCalc(j, c);
  drawTrend(j, c);
  for (const btn of root.querySelectorAll('[data-of-base-del]')) {
    const key = btn.dataset.ofBaseDel;
    armButton(btn, btn.textContent, () => L('Точно удалить базу?', 'Really delete the baseline?'), () => {
      let err = '';
      updateJournal((jj) => {
        const res = removeOfBase(jj, c.beam.id, key);
        if (res.error) {
          err = res.error;
          return jj;
        }
        return res.journal;
      }, 'of');
      status(err || L(`Базовая таблица «${ofKeyText(key)}» удалена. Сохраните журнал в файл, если автосохранение не включено.`, `Baseline table “${ofKeyText(key)}” deleted. Save the journal to the file if autosave is off.`));
    });
  }
  for (const btn of root.querySelectorAll('[data-of-del]')) {
    armButton(btn, btn.textContent, () => L('Удалить измерение?', 'Delete the measurement?'), () => {
      updateJournal((jj) => removeOfCheck(jj, btn.dataset.ofDel), 'of');
      status(L('Измерение удалено из журнала. Сохраните журнал в файл.', 'The measurement has been deleted from the journal. Save the journal to the file.'));
    });
  }
}

function measInput(j, c) {
  const det = detectorOf(j);
  const d483 = smallOn() && draft.small !== 'manual' ? detector483(draft.small) : null;
  // камера из «Оборудования» — её подпись (с номером), если поправки выбраны для неё самой; иначе — детектор TRS-483
  const ch = String(draft.detector).startsWith('ch:') ? j.chambers.find((x) => x.id === draft.detector.slice(3)) : null;
  const same = ch && detectorForChamber(findChamber(ch.form?.ch_model)?.id)?.id === d483?.id;
  const name = d483 && !same ? d483.name : det.name;
  return { key: keyNow(), date: draft.mdate || $('#of_date')?.value || today(), staff: draft.staff, notes: draft.notes, detector: name, detectorType: d483?.type ?? det.type, r50: draft.r50, conditions: { ...draft.cond }, result: calcNow(j, c) };
}

function record() {
  const j = getJournal();
  const c = current(j);
  const input = measInput(j, c);
  const res = recordOfCheck(j, c.beam.id, input, { today: today() });
  if (res.error) return status(res.error);
  draft.keySel = res.record.key;
  persist();
  updateJournal(() => res.journal, 'of');
  render();
  const s = res.record.summary;
  status(L(
    `Измерение ${fmtDate(res.record.date)} ${res.replaced ? 'заменило запись той же даты' : 'записано в журнал'}: полей ${s.nCompared}, вне допуска ${s.nOut}. Сохраните журнал в файл, если автосохранение не включено.`,
    `The measurement of ${fmtDate(res.record.date)} ${res.replaced ? 'replaced the record of the same date' : 'has been recorded to the journal'}: fields ${s.nCompared}, out of tolerance ${s.nOut}. Save the journal to the file if autosave is off.`,
  ));
}

function makeBase(source) {
  const j = getJournal();
  const c = current(j);
  const key = keyNow();
  let input;
  if (source === 'tps') {
    const parsed = parseOfTable(draft.tableText, kind);
    input = { key, date: draft.date || today(), reason: draft.reason, source: 'tps', tps: draft.tps, staff: draft.staff, notes: '', conditions: { ...draft.cond }, rows: parsed.rows };
  } else {
    const m = measInput(j, c);
    if (!m.result.ok) return status(L('Сначала введите показания: опорное поле и хотя бы одно другое.', 'Enter the readings first: the reference field and at least one other.'));
    input = { key, date: m.date, reason: draft.reason, source: 'meas', staff: m.staff, notes: m.notes, detector: m.detector, conditions: m.conditions, rows: m.result.rows.filter((r) => Number.isFinite(r.of)).map((r) => ({ key: r.key, of: r.of })) };
  }
  const res = setOfBase(j, c.beam.id, input, { today: today() });
  if (res.error) return status(res.error);
  if (source === 'tps') draft.tableText = '';
  draft.reason = '';
  draft.keySel = key;
  replacing = false;
  persist();
  updateJournal(() => res.journal, 'of');
  render();
  status(res.replaced
    ? L(`Базовая таблица «${ofKeyText(key)}» заменена (${fmtDate(res.base.date)}, полей ${res.base.rows.length}). Сохраните журнал в файл, если автосохранение не включено.`, `Baseline table “${ofKeyText(key)}” replaced (${fmtDate(res.base.date)}, fields ${res.base.rows.length}). Save the journal to the file if autosave is off.`)
    : L(`Базовая таблица «${ofKeyText(key)}» поставлена: полей ${res.base.rows.length}. Сохраните журнал в файл, если автосохранение не включено.`, `Baseline table “${ofKeyText(key)}” set: fields ${res.base.rows.length}. Save the journal to the file if autosave is off.`));
}

/** PDD(d) полей из базовых кривых листа «PDD и профили» (тот же РИП, поле и клин). */
function fillPdd() {
  const j = getJournal();
  const c = current(j);
  const pdds = c.beam.scanBase?.pdds ?? {};
  const d = parseNumber(draft.cond.depthCm);
  let n = 0;
  for (const r of draft.rows) {
    const x = parseNumber(r.x);
    const y = parseNumber(r.y);
    if (!(x > 0 && y > 0) || !(d >= 0)) continue;
    const b = pdds[pddKey({ ssdCm: parseNumber(draft.cond.distCm), fieldCm: [x, y], wedge: parseNumber(draft.cond.wedge) || 0 })];
    const v = b ? interp(unpackCurve(b.curve), d * 10) : NaN;
    if (Number.isFinite(v)) {
      r.conv = fmt(v, 2);
      n++;
    }
  }
  persist();
  render();
  status(n ? L(`PDD на ${fmt(d, 1)} см подставлено из базовых кривых для полей: ${n}.`, `PDD at ${fmt(d, 1)} cm filled from baseline curves, fields: ${n}.`) : L('Нет базовых кривых PDD с этими РИП, полями и клином (лист «PDD и профили»).', 'No baseline PDD curves with this SSD, these fields and wedge (“PDD and profiles” sheet).'));
}

function readFile(file) {
  if (!file) return;
  const rd = new FileReader();
  rd.onload = () => {
    const p = parseReadings(String(rd.result ?? ''), kind);
    if (!p.rows.length) return status(L(`В файле «${file.name}» не найдено строк с показаниями.`, `No reading lines found in “${file.name}”.`));
    draft.rows = p.rows;
    persist();
    render();
    status(L(`Из файла «${file.name}» прочитано строк: ${p.rows.length}${p.skipped ? `, пропущено: ${p.skipped}` : ''}.`, `Read ${p.rows.length} lines from “${file.name}”${p.skipped ? `, skipped ${p.skipped}` : ''}.`));
  };
  rd.readAsText(file);
}

/** Подключить лист «Выходные факторы». */
export function initOf() {
  statusEl = $('#of-status');
  load();
  const root = $('#of-root');
  root?.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.row != null) {
      const r = draft.rows[Number(t.dataset.row)];
      if (r) r[t.dataset.f] = t.value;
      persist();
      const j = getJournal();
      updateCalc(j, current(j));
      return;
    }
    if (t.dataset.d) draft[t.dataset.d] = t.value;
    if (t.id === 'of_table') {
      draft.tableText = t.value;
      persist();
      return;
    }
    if (t.id === 'of_date') draft.mdate = t.value;
    if (t.id === 'of_intof') {
      draft.intOf = t.value;
      persist();
      const j = getJournal();
      updateCalc(j, current(j));
      return;
    }
    if (t.id === 'of_r50') {
      draft.r50 = t.value;
      persist();
      const j = getJournal();
      updateCalc(j, current(j));
      return;
    }
    persist();
  });
  root?.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'of_machine' || t.id === 'of_beam') {
      if (t.id === 'of_machine') {
        draft.machineId = t.value;
        draft.beamId = '';
      } else draft.beamId = t.value;
      draft.keySel = '';
      draft.field = '';
      if (isEl()) draft.r50 = '';
      replacing = false;
      persist();
      render();
      status('');
    } else if (t.dataset.c) {
      const k = t.dataset.c;
      draft.cond[k] = k === 'setup' || k === 'toDmax' ? t.value : t.value.trim() === '' ? (k === 'wedge' ? 0 : '') : parseNumber(t.value);
      if (k === 'setup' && t.value === 'ssd' && draft.cond.toDmax === 'tmr') draft.cond.toDmax = 'pdd';
      if (k === 'setup' && t.value === 'sad' && draft.cond.toDmax === 'pdd') draft.cond.toDmax = 'tmr';
      draft.keySel = '';
      persist();
      render();
    } else if (t.id === 'of_detector') {
      draft.detector = t.value;
      // камера из «Оборудования», которая есть в табл. 26/27 TRS-483, — подставить её поправки, если они ещё не выбраны
      if (kind === 'photon' && !draft.small && t.value.startsWith('ch:')) {
        const ch = getJournal().chambers.find((x) => x.id === t.value.slice(3));
        const d = detectorForChamber(findChamber(ch?.form?.ch_model)?.id);
        if (d) draft.small = d.id;
      }
      persist();
      render();
    } else if (t.id === 'of_small') {
      draft.small = t.value;
      // твердотельный детектор TRS-483 — тот же вид в поле «Детектор», если там не камера из «Оборудования»
      const d = detector483(t.value);
      if (d && d.type !== 'chamber' && !String(draft.detector).startsWith('ch:')) draft.detector = d.type;
      persist();
      render();
    } else if (t.name === 'of_ref') {
      draft.rows.forEach((r, i) => { r.ref = i === Number(t.value); });
      persist();
      const j = getJournal();
      updateCalc(j, current(j));
    } else if (t.id === 'of_table') {
      draft.tableText = t.value;
      persist();
      render();
    } else if (t.id === 'of_reason' || t.id === 'of_reason2') {
      draft.reason = t.value;
      persist();
    } else if (t.id === 'of_key') {
      draft.keySel = t.value;
      draft.field = '';
      persist();
      render();
    } else if (t.id === 'of_field') {
      draft.field = t.value;
      persist();
      const j = getJournal();
      drawTrend(j, current(j));
    } else if (t.id === 'of_file') {
      readFile(t.files?.[0]);
      t.value = '';
    }
  });
  root?.addEventListener('click', (e) => {
    const del = e.target.closest('button[data-of-del-row]');
    if (del) {
      draft.rows.splice(Number(del.dataset.ofDelRow), 1);
      if (!draft.rows.length) draft.rows.push(emptyRow(kind));
      persist();
      render();
      return;
    }
    const t = e.target.closest('button[data-of]');
    if (!t) return;
    const a = t.dataset.of;
    const j = getJournal();
    const c = current(j);
    if (a === 'add-row') {
      draft.rows.push(emptyRow(kind));
      persist();
      render();
      $(`.of-rows tr[data-i="${draft.rows.length - 1}"] input.of-in`)?.focus();
    } else if (a === 'from-base') {
      const base = ofBaseOf(j, c.beam.id, keyNow());
      const old = new Map(draft.rows.map((r) => [rowKey(isEl() ? r : { x: parseNumber(r.x), y: parseNumber(r.y) }, kind), r]));
      draft.rows = formRowsFromBase(base, kind).map((r) => {
        const k = rowKey(isEl() ? r : { x: parseNumber(r.x), y: parseNumber(r.y) }, kind);
        return old.get(k) ? { ...r, ...old.get(k) } : r;
      });
      persist();
      render();
    } else if (a === 'pdd-fill') fillPdd();
    else if (a === 'file') $('#of_file')?.click();
    else if (a === 'clear-rows') {
      draft.rows = starterRows(kind);
      persist();
      render();
    } else if (a === 'record') record();
    else if (a === 'base-tps') makeBase('tps');
    else if (a === 'base-meas') {
      if (ofBaseOf(j, c.beam.id, keyNow())) {
        replacing = true;
        render();
      } else makeBase('meas');
    } else if (a === 'base-meas-do') makeBase('meas');
    else if (a === 'cancel') {
      replacing = false;
      render();
    }
  });
  onJournal(({ source } = {}) => {
    if (source === 'of' || !String(source || '').endsWith(':input')) render();
  });
  document.addEventListener('langchange', render);
  render();
}

/** Открыть лист вида пучков k ('cobalt' | 'photon' | 'electron'). */
export function renderOfPage(k) {
  drafts[kind] = draft;
  const next = KINDS.includes(k) ? k : 'photon';
  if (next !== kind) replacing = false;
  kind = next;
  draft = drafts[kind];
  if (lastKind !== kind) {
    lastKind = kind;
    persist();
  }
  render();
}

/** Сообщение в строке состояния. */
export const ofStatus = (t) => status(t);
