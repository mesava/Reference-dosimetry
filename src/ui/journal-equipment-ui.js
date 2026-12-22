// Вкладка «Оборудование»: учреждение и подразделение, ускорители с пучками фотонов и электронов, аппараты ⁶⁰Co,
// рентгенотерапевтические аппараты (аппликаторы и режимы, с 0.41.0), электрометры, камеры. Всё хранится в журнале. У пучка здесь — только название (и признак БВФ); мерят во вкладке дозиметрии (пучок
// журнала выбирается в её разделе 1, tab-journal-ui.js), настройки пучка редактируются там же и возвращаются в журнал.
import { L } from '../core/i18n.js';
import { CHAMBERS, chamberNote, findChamber, lengthSourceText } from '../core/chambers.js';
import { ELECTROMETERS, OTHER as EL_OTHER, parseElectrometer, electrometerName } from '../core/electrometers.js';
import { NDW_UNITS, unitLabel, isBlank } from '../core/units.js';
import { FORM_DEFAULTS, normalizeForm } from '../core/photons.js';
import { E_DEFAULTS, normalizeElectrons, parseElectronBeam } from '../core/electrons.js';
import { E_CHAMBERS, findEChamber } from '../core/electron-chambers.js';
import { CO_DEFAULTS, normalizeCobalt } from '../core/cobalt.js';
import {
  uid, CHAMBER_DEFAULTS, newChamberRecord, ELECTROMETER_DEFAULTS, MACHINE_DEFAULTS, BEAM_DEFAULTS, chamberText, electrometerText, saveBeamSettings, equipmentDue, equipmentNoDue,
  chamberMissing, electrometerMissing, chamberUses, photonCapable, electronCapable, electronChamberForm, beamKind, cobaltCapable, cobaltChamberForm, myChambersToJournal, orgText, withChamberLength,
  CAL_GEO_KEYS, machineCalGeo, calGeoKey, calGeoText, syncCalGeo, chamberUse, chamberUseSet, kvChamberInModes, dueStatus, chamberDueDates, certText, STAFF_DEFAULTS,
  isRetired, activeOnly,
  beamRecords,
  machineRecords,
  dropTpsLinks,
} from '../core/journal.js';
import { certMeta, certHistory, certFilled, certIgnored, isIsoDate, archiveCert, restoreCert, removeCert } from '../core/chamber-certs.js';
import {
  newKvApplicator, newKvMachineMode, normalizeKvMachine, applicatorDiameter, applicatorText, kvMachineModeTitle, hvlUnit, kvRefCandidates, kvMachineChecks,
  KV_ONLY_CHAMBERS, findKvOnlyChamber, kvModelOfJournal, kvChamberFitsRange, journalChamberType,
} from '../core/kv-machine.js';
import { kvCertText, hasKvCert, kvModeElectrometer, KV_CERT_FORM_KEYS } from '../core/kv-journal.js';
import { KV_DEFAULTS } from '../core/kv.js';
import { KV_PHANTOMS } from '../core/kv-tables.js';
import { kvModeUsed, kvAppUsed, kvEquipUsed } from '../core/kv-records.js';
import { HALF_LIVES, WELL_CHAMBERS, WELL_OTHER } from '../core/brachy-data.js';
import { STRENGTH_UNITS, ACTIVITY_UNITS, GAMMA_UNITS, WELL_N_UNITS } from '../core/brachy.js';
import { newBrachySource, newBrachyCertRow, normalizeBrachyMachine, normalizeBrachyCert, findWellChamber, isWellModel, SOURCE_MODELS, sourceText, sourceOn } from '../core/brachy-journal.js';
import { tipAttr } from './brachy-tips.js';
import { checkSourceOf, CS_TOL_DEFAULT } from '../core/check-source.js';
import { getMyChambers } from './store.js';
import { $, esc, fmt, makeStatus, armButton, notifyUpdate, today, richText, currentProtocol, plainSymbols } from './common.js';
import { localizeDecimals } from './i18n.js';
import { getJournal, updateJournal, onJournal } from './journal-store.js';
import { setupFilePanel, dueChip, fmtDate, countWord, GEO_OWN_TEXT } from './journal-common.js';

let setStatus = () => {};
let tabBridge = { edit: () => {} };
/** Связь с вкладками дозиметрии: edit(kind, form, { title, target }) — пучок журнала во вкладке. */
export const setEquipmentBridge = (b) => (tabBridge = { ...tabBridge, ...b });

const ROOT = () => $('#module-equipment');
const val = (v) => esc(v ?? '');
const fieldId = (kind, id, path) => `eq-${kind}-${id}-${path.replace(/\./g, '-')}`;
// id записей приходит из файла журнала: в атрибут — только экранированным (иначе разметка из файла попадёт на страницу)
const bind = (kind, id, path) => `id="${val(fieldId(kind, id, path))}" data-bind="${val(`${kind}|${id}|${path}`)}"`;

/** Поле ввода. */
function input(kind, id, path, value, { num = false, type = 'text', placeholder = '', aria = '', livePh = '' } = {}) {
  return `<input type="${type}" ${bind(kind, id, path)}${num ? ' class="num" inputmode="decimal"' : ''} value="${val(value)}"${placeholder ? ` placeholder="${val(placeholder)}"` : ''}${aria ? ` aria-label="${val(aria)}"` : ''}${livePh ? ` data-live-ph="${val(livePh)}"` : ''}>`;
}
/**
 * «Примечания» карточки: многострочное поле во всю ширину карточки, высота — по тексту (с 0.63.1; раньше короткое
 * однострочное поле, длинный комментарий в нём был виден не целиком).
 */
function notesArea(kind, id, path, value) {
  return `<textarea rows="1" class="eq-notes" ${bind(kind, id, path)}>${val(value)}</textarea>`;
}
const notesField = (kind, id, value) => field(L('Примечания', 'Notes'), notesArea(kind, id, 'notes', value), { forId: fieldId(kind, id, 'notes'), cls: 'span-all' });
/** Высота полей «Примечания» по тексту; у скрытого поля (вкладка не открыта) высоты нет — подгоняется при открытии. */
function fitNotes(root = ROOT()) {
  for (const ta of root?.querySelectorAll('textarea.eq-notes') ?? []) {
    if (!ta.offsetParent) continue;
    ta.style.height = 'auto';
    const cs = getComputedStyle(ta);
    ta.style.height = `${ta.scrollHeight + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)}px`;
  }
}
/** Вкладка «Оборудование» открыта: подогнать высоту «Примечаний» (при отрисовке вкладка могла быть скрыта). */
export const equipmentShown = () => fitNotes();
function select(kind, id, path, value, options, { aria = '' } = {}) {
  return `<select ${bind(kind, id, path)}${aria ? ` aria-label="${val(aria)}"` : ''}>${options.map(([v, t]) => `<option value="${val(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(plainSymbols(t))}</option>`).join('')}</select>`;
}
function check(kind, id, path, value, label) {
  return `<label class="check"><input type="checkbox" ${bind(kind, id, path)}${value ? ' checked' : ''}> <span>${label}</span></label>`;
}
const field = (label, control, { forId = '', sub = '', cls = '', live = '' } = {}) =>
  `<div class="field ${cls}"${live ? ` data-live="${val(live)}"` : ''}><label${forId ? ` for="${val(forId)}"` : ''}>${label}</label>${control}${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;

/** Отметка «не заполнено: …» в заголовке карточки. */
/** Списанные камера или электрометр (с 0.68.0): отметка вместо сроков и «не заполнено». */
const retiredChip = (kind, x) => `<span class="chip due none">${esc(kind === 'chamber' ? L(`списана ${fmtDate(x.retired)}`, `retired ${fmtDate(x.retired)}`) : L(`списан ${fmtDate(x.retired)}`, `retired ${fmtDate(x.retired)}`))}</span>`;
/**
 * Списание (с 0.68.0): камера (электрометр) сломана и больше не используется, но записи журнала на неё ссылаются.
 * Списанная остаётся в журнале — протоколы, тренды и карты прежние, — но в новых измерениях не предлагается и о сроках
 * не напоминает. Над кнопками: пояснение и дата списания; «Вернуть в работу» снимает отметку.
 */
function retireBlock(kind, x) {
  if (!isRetired(x)) return '';
  const k = kind === 'chamber';
  return `<div class="jretired"><p>${esc(k
    ? L('Камера списана: в новых измерениях (списки вкладок, проверка второй камерой, режимы kV) она не предлагается, о сроке свидетельства не напоминает. Записи журнала, протоколы, тренды и карты с ней сохраняются.', 'The chamber is retired: it is not offered for new measurements (tab lists, second-chamber check, kV modes) and gives no certificate due reminders. Journal records, reports, trends and charts with it are kept.')
    : L('Электрометр списан: в новых измерениях он не предлагается, о сроке калибровки не напоминает. Записи журнала, протоколы, тренды и карты с ним сохраняются.', 'The electrometer is retired: it is not offered for new measurements and gives no calibration due reminders. Journal records, reports, trends and charts with it are kept.'))}</p>
    <div class="grid">${field(L('Дата списания', 'Retirement date'), input(kind, x.id, 'retired', x.retired, { type: 'date' }), { forId: fieldId(kind, x.id, 'retired') })}</div></div>`;
}
/** Кнопка «Списать» (в работе) или «Вернуть в работу» (списан). */
function retireButton(kind, x) {
  const k = kind === 'chamber';
  return isRetired(x)
    ? `<button type="button" class="link-btn" data-unretire="${esc(kind)}:${esc(x.id)}">${esc(L('Вернуть в работу', 'Return to service'))}</button>`
    : `<button type="button" class="link-btn" data-retire="${esc(kind)}:${esc(x.id)}" title="${esc(k ? L('Камера сломана или больше не используется: останется в журнале для прежних записей, но не будет предлагаться в новых измерениях', 'The chamber is broken or no longer used: it stays in the journal for earlier records but is not offered for new measurements') : L('Электрометр сломан или больше не используется: останется в журнале для прежних записей, но не будет предлагаться в новых измерениях', 'The electrometer is broken or no longer used: it stays in the journal for earlier records but is not offered for new measurements'))}">${esc(k ? L('Списать камеру', 'Retire chamber') : L('Списать электрометр', 'Retire electrometer'))}</button>`;
}
const missChip = (miss) => (miss.length ? `<span class="chip warn">${richText(L(`не заполнено: ${miss.join(', ')}`, `missing: ${miss.join(', ')}`))}</span>` : '');

// ------------------------------------------------------------ камеры
const OTHER_MAKER = 'other';
/** Производители камер: из базы фотонов, плоскопараллельных камер базы электронов и камер только для kV-рентгена. */
const chamberMakers = () => [...new Set([...CHAMBERS.map((c) => c.maker), ...E_CHAMBERS.filter((c) => c.type === 'pp').map((c) => c.maker), ...KV_ONLY_CHAMBERS.map((c) => c.maker), ...WELL_CHAMBERS.map((c) => c.maker)])];
/** Производитель камеры записи: выбранный в карточке или по модели; «Другая», своя — 'other'. */
function chamberMakerOf(c) {
  const m = c.form?.ch_model ?? '';
  if (m === 'OTHER' || m === 'CUSTOM' || m === WELL_OTHER || String(m).startsWith('MY:')) return OTHER_MAKER;
  return findChamber(m)?.maker ?? findEChamber(m)?.maker ?? findKvOnlyChamber(m)?.maker ?? findWellChamber(m)?.maker ?? c.maker ?? '';
}
/** Модели камер производителя: камеры базы фотонов, затем плоскопараллельные (для электронов и ⁶⁰Co). */
function chamberModels(maker) {
  if (maker === OTHER_MAKER) return [];
  // камеры из списка вкладки kV (табл. 32 TRS-398 Rev.1) — с пометкой: их калибруют и в рентгене
  const cyl = CHAMBERS.filter((c) => c.maker === maker).map((c) => [c.id, `${c.model}${c.note ? ` — ${plainSymbols(chamberNote(c))}` : ''}${kvModelOfJournal(c.id) ? L(' · и для kV-рентгена', ' · also for kV x-rays') : ''}`]);
  const pp = E_CHAMBERS.filter((c) => c.type === 'pp' && c.maker === maker).map((c) => [c.id, `${c.model} — ${L('плоскопараллельная, для электронов и ⁶⁰Co', 'plane-parallel, for electrons and ⁶⁰Co')}`]);
  const kv = KV_ONLY_CHAMBERS.filter((c) => c.maker === maker).map((c) => [c.id, `${c.model} — ${L('плоскопараллельная, для kV-рентгена (низкие энергии)', 'plane-parallel, for kV x-rays (low energy)')}`]);
  // колодезные камеры (с 0.75.0) — для брахитерапии
  const well = WELL_CHAMBERS.filter((c) => c.maker === maker).map((c) => [c.id, `${c.model} — ${L('колодезная, для брахитерапии', 'well-type, for brachytherapy')}`]);
  return [...cyl, ...pp, ...kv, ...well];
}
function makerOptions(makers, cur, otherText) {
  return [`<option value="">${esc(L('— производитель —', '— manufacturer —'))}</option>`, ...makers.map((m) => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`), `<option value="${OTHER_MAKER}"${cur === OTHER_MAKER ? ' selected' : ''}>${esc(otherText)}</option>`].join('');
}
function chamberModelOptions(maker, cur) {
  if (maker === OTHER_MAKER) {
    const opts = [['OTHER', L('Другая камера — для электронов и ⁶⁰Co, k_Q вручную', 'Other chamber: for electrons and ⁶⁰Co, k_Q entered manually')], [WELL_OTHER, L('Другая колодезная камера — для брахитерапии', 'Other well-type chamber: for brachytherapy')]];
    if (cur === 'CUSTOM') opts.push(['CUSTOM', L('Своя камера (из вкладки «МВ фотоны»)', 'Custom chamber (from the MV photons tab)')]);
    return opts.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(plainSymbols(t))}</option>`).join('');
  }
  const list = chamberModels(maker);
  const head = list.some(([v]) => v === cur) ? '' : `<option value="" selected>${esc(L('— модель —', '— model —'))}</option>`;
  return head + list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
}
/** Размеры полости камеры из базы — подпись под моделью. */
function chamberDims(f) {
  const ph = findChamber(f.ch_model);
  const ec = findEChamber(f.ch_model);
  const r = ph?.rCavMm ?? ec?.rCavMm ?? ec?.trsRcylMm;
  const len = ph?.lengthMm;
  const parts = [];
  if (Number.isFinite(r)) parts.push(L(`радиус полости ${fmt(r, 2)} мм`, `cavity radius ${fmt(r, 2)} mm`));
  if (Number.isFinite(len)) parts.push(L(`длина ${fmt(len, 1)} мм`, `length ${fmt(len, 1)} mm`));
  return parts.length ? L(`из базы: ${parts.join(', ')}`, `from the database: ${parts.join(', ')}`) : '';
}

/** Камера или электрометр есть в записях журнала (измерения и проверки второй камерой): такие не удаляются. */
function usedInRecords(j, key, id) {
  return (j.sessions || []).some((s) => (s.beams || []).some((b) => b[key] === id) || (s.checks || []).some((c) => c[key] === id || (key === 'chamberId' && c.summary?.workChamberId === id)))
    || (j.plateChecks || []).some((p) => p.binding?.[key] === id)
    || kvEquipUsed(j, key, id)
    || (j.brachyRecords || []).some((r) => r[key] === id || (key === 'chamberId' && r.refChamberId === id))
    || (j.sourceChecks || []).some((r) => r[key] === id);
}
const RECORDS_TITLE = () => L('Есть в записях журнала: записи ссылаются на эту запись оборудования (протокол, карты пар камер)', 'Used in journal records: they refer to this equipment entry (report, chamber pair charts)');

/** Камера выбрана в режимах аппаратов kV или есть в их записях: применение «kV-рентген» не снимается. */
const kvUsedBy = (j, id) => kvChamberInModes(j, id) || kvEquipUsed(j, 'chamberId', id);
/** Камера есть в записях брахитерапии (с 0.76.0): применение «брахитерапия» не снимается. */
const brachyUsedBy = (j, id) => (j.brachyRecords ?? []).some((r) => r.chamberId === id || r.refChamberId === id);

/** «Применение» камеры: флажки МВ фотоны и ⁶⁰Co, электроны, kV-рентген (те, для которых годится модель). */
function useField(j, c, use, uses) {
  const f = c.form || {};
  const box = (key, text, can, used) => {
    if (!can) return '';
    const lock = use[key] && used;
    return `<label class="check"><input type="checkbox" ${bind('chamber', c.id, `use.${key}`)}${use[key] ? ' checked' : ''}${lock ? ` disabled title="${esc(L('Камерой уже мерили или она выбрана в режимах: применение не снимается', 'The chamber has been used or is selected in modes: the use cannot be cleared'))}"` : ''}> <span>${esc(text)}</span></label>`;
  };
  const boxes = [
    box('photon', photonCapable(f) ? L('МВ фотоны и ⁶⁰Co', 'MV photons and ⁶⁰Co') : '⁶⁰Co', cobaltCapable(f), uses.photon || uses.cobalt),
    box('electron', L('электроны', 'electrons'), electronCapable(f), uses.electron),
    box('kv', L('kV-рентген', 'kV x-rays'), true, kvUsedBy(j, c.id)),
    box('brachy', L('брахитерапия (фантом PTW 9193)', 'brachytherapy (PTW 9193 phantom)'), cobaltCapable(f), brachyUsedBy(j, c.id)),
  ].join('');
  const sub = chamberUseSet(c)
    ? L('поля ниже — только для отмеченного; списки камер во вкладках — тоже', 'the fields below are only for what is ticked; so are the chamber lists in the tabs')
    : L('отмечено по модели и по тому, где камерой мерили; поля ниже — только для отмеченного', 'ticked from the model and from where the chamber was used; the fields below are only for what is ticked');
  return `<div class="field span-all"><span class="label">${esc(L('Применение', 'Use'))}</span><div class="jkv-apps">${boxes}</div><span class="sub">${esc(sub)}</span></div>`;
}

/** kV-сертификат камеры: значение поля или по умолчанию (как во вкладке «kV-рентген»). */
const kvv = (c, key) => (c.kv && key in c.kv ? c.kv[key] : KV_DEFAULTS[key]);
/** Новый kV-сертификат записи камеры: поля карточки по умолчанию. */
const kvCertDefaults = () => Object.fromEntries(KV_CERT_FORM_KEYS.map((key) => [key, structuredClone(KV_DEFAULTS[key])]));
const CERT_COLS = ['kv_cq_kv', 'kv_cq_hvl', 'kv_cq_mat', 'kv_cq_val'];
/** Строк в таблице качеств сертификата (не меньше одной). */
const certRows = (kv) => Math.max(1, ...CERT_COLS.map((key) => (Array.isArray(kv?.[key]) ? kv[key].length : 0)));
/** Столбцы таблицы качеств одной длины n. */
function ensureCertRows(kv, n) {
  for (const key of CERT_COLS) {
    const a = Array.isArray(kv[key]) ? [...kv[key]] : [];
    while (a.length < n) a.push('');
    kv[key] = a;
  }
}
const phantomOptions = () => [
  ['', L('— не указан —', '— not specified —')],
  ...KV_PHANTOMS.map((p) => [p.id, p.name()]),
  ['custom', L('свой материал (описан во вкладке «kV-рентген», раздел 1)', 'custom material (described in the kV x-rays tab, section 1)')],
];

/**
 * kV-сертификат в карточке камеры (с 0.50.0; до того — только во вкладке «kV-рентген»): вид коэффициента, Q_o и глубина
 * (средние энергии, цилиндрическая камера), форма записи, N, таблица качеств с металлом СПО, пересчёт по DIN 6809-4,
 * условия лаборатории, T₀ и P₀, фольга (плоскопараллельная), поправки лаборатории. Во вкладку подставляется вместе с
 * камерой режима и там только показывается.
 */
function kvCertBlock(j, c) {
  const k = 'chamber';
  const id = c.id;
  const p = (key) => `kv.${key}`;
  const fid = (key) => fieldId(k, id, p(key));
  const v = (key) => kvv(c, key);
  const pp = journalChamberType(c) === 'pp';
  const ndw = v('kv_cal') !== 'nk';
  const form = v('kv_cert_form');
  const table = ['kq', 'n', 'k'].includes(form);
  const co = ndw && !pp && v('kv_qo') === 'co60';
  const ns = ndw ? 'D,w' : 'K';
  const units = Object.entries(NDW_UNITS).map(([u, x]) => [u, unitLabel(x)]);
  const nLabel = form === 'k' ? L('N<sub>Д</sub>', 'N<sub>D</sub>') : form === 'co' ? 'N<sub>D,w</sub> (⁶⁰Co)' : `N<sub>${ns},Qo</sub>`;
  const valLabel = form === 'n' ? `N<sub>${ns}</sub>` : form === 'k' ? 'K' : co ? 'k<sub>Q,M</sub>' : 'k<sub>Q</sub>';
  const n = certRows(c.kv ?? KV_DEFAULTS);
  const cell = (key, i, label) => {
    const arr = v(key);
    return `<input type="text" class="num" inputmode="decimal" ${bind(k, id, `${p(key)}.${i}`)} value="${val(Array.isArray(arr) ? arr[i] : '')}" aria-label="${val(`${label}, ${L('качество', 'quality')} ${i + 1}`)}">`;
  };
  const mats = v('kv_cq_mat');
  const metal = (i) => select(k, id, `${p('kv_cq_mat')}.${i}`, Array.isArray(mats) ? mats[i] ?? '' : '', [['', L('как у пучка', 'as the beam')], ['Al', 'Al'], ['Cu', 'Cu']], { aria: L(`Металл СПО, качество ${i + 1}`, `HVL metal, quality ${i + 1}`) });
  const rows = Array.from({ length: n }, (_, i) => `<tr><td class="no">${i + 1}</td><td data-cap="${esc(L('кВ', 'kV'))}">${cell('kv_cq_kv', i, L('Напряжение, кВ', 'Voltage, kV'))}</td><td data-cap="${esc(L('СПО, мм', 'HVL, mm'))}">${cell('kv_cq_hvl', i, L('СПО, мм', 'HVL, mm'))}</td><td data-cap="${esc(L('Металл', 'Metal'))}">${metal(i)}</td><td data-cap="${esc(plainSymbols(valLabel.replace(/<\/?sub>/g, '')))}">${cell('kv_cq_val', i, L('Значение из сертификата', 'Certificate value'))}</td></tr>`).join('');
  const anyMetal = Array.isArray(mats) && mats.some((x) => x === 'Al' || x === 'Cu');
  const text = kvCertText(c.kv);
  const box = (key, label) => check(k, id, p(key), !!v(key), label);
  return `<h4 class="sub-h">${esc(L('kV-сертификат', 'kV certificate'))}</h4>
    <p class="sub-hint" data-live="kvcert-${val(id)}">${richText(text ? `${text}. ` : L('Пока не введён. ', 'Not entered yet. '))}${esc(L('Калибровка в рентгеновских пучках: подставляется во вкладку «kV-рентген» вместе с камерой режима и там только показывается. Сведения о свидетельстве, T₀ и P₀ — свои, отдельно от свидетельства для МВ и ⁶⁰Co.', 'Calibration in x-ray beams: it is filled in to the kV x-rays tab with the chamber of the mode and only shown there. The certificate details, T₀ and P₀ are its own, separate from the MV and ⁶⁰Co certificate.'))}</p>
    <div class="grid">
      ${certMetaFields(j, c, 'kv')}
    </div>
    <div class="grid">
      ${field(L('Калибровочный коэффициент', 'Calibration coefficient'), select(k, id, p('kv_cal'), v('kv_cal'), [['ndw', L('N_D,w — поглощённая доза в воде', 'N_D,w: absorbed dose to water')], ['nk', L('N_K — воздушная керма в свободном воздухе', 'N_K: air kerma in free air')]]), { forId: fid('kv_cal'), cls: 'span-2' })}
      ${field(L('Как записан сертификат', 'How the certificate is written'), select(k, id, p('kv_cert_form'), form, [['kq', L('N при Qo и k_Q по качествам', 'N at Qo and k_Q by quality')], ['n', L('N по качествам', 'N by quality')], ['k', L('N_Д и множитель K по качествам (поверка)', 'N_D and factor K by quality (verification)')], ['co', L('только N_D,w в ⁶⁰Co: k_Q = 1 (не по Rev.1 и DIN)', 'N_D,w in ⁶⁰Co only: k_Q = 1 (not by Rev.1 or DIN)')]]), { forId: fid('kv_cert_form'), cls: 'span-2' })}
      ${ndw && !pp ? field(L('Опорное качество Q<sub>o</sub>', 'Reference quality Q<sub>o</sub>'), select(k, id, p('kv_qo'), v('kv_qo'), [['kv', L('рентгеновское', 'x-ray')], ['co60', '⁶⁰Co']]), { forId: fid('kv_qo'), sub: L('для средних энергий', 'for medium energies') }) : ''}
      ${ndw && !pp && table ? field(L('Глубина калибровки', 'Calibration depth'), select(k, id, p('kv_cal_depth'), v('kv_cal_depth'), [['2', L('2 г/см² (TRS-398 Rev.1)', '2 g/cm² (TRS-398 Rev.1)')], ['5', L('5 см (DIN 6809-4, k_z = 1; не по TRS-398 Rev.1)', '5 cm (DIN 6809-4, k_z = 1; not by TRS-398 Rev.1)')]]), { forId: fid('kv_cal_depth'), sub: L('средние энергии: на какой глубине в воде получены коэффициенты', 'medium energies: the depth in water of the coefficients') }) : ''}
      ${['kq', 'k', 'co'].includes(form) ? `${field(nLabel, input(k, id, p('kv_n'), v('kv_n'), { num: true, placeholder: '0,04530' }), { forId: fid('kv_n') })}
        ${field(L('Единица N', 'Unit of N'), select(k, id, p('kv_n_unit'), v('kv_n_unit'), units), { forId: fid('kv_n_unit') })}` : ''}
    </div>
    ${table ? `<div class="table-wrap"><table class="factors jf-table jkv-cert-t" aria-label="${esc(L('Качества пучка из сертификата', 'Beam qualities from the certificate'))}">
      <thead><tr><th class="no">№</th><th>${esc(L('кВ', 'kV'))}</th><th>${esc(L('СПО, мм', 'HVL, mm'))}</th><th>${esc(L('Металл', 'Metal'))}</th><th>${valLabel}</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <div class="row-tools"><button type="button" class="link-btn" data-kvcert-add="${esc(id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить качество', 'Add a quality'))}</button><button type="button" class="link-btn" data-kvcert-del="${esc(id)}"${n <= 1 ? ' disabled' : ''}>${esc(L('Убрать последнее', 'Remove the last one'))}</button></div>
    <p class="sub-hint">${esc(L('Строка — качество из сертификата: напряжение (для записи), СПО с металлом, как в сертификате, и значение. «Как у пучка» — металл СПО режима (низкие энергии — Al, средние — Cu). В интерполяцию идут строки в том же металле, что СПО пучка (TRS-398 Rev.1, разд. 9.4.4).', 'Each row is a quality from the certificate: the voltage (for the record), the HVL with its metal as in the certificate, and the value. “As the beam” is the HVL metal of the mode (low energies: Al, medium: Cu). Only rows in the same metal as the beam HVL are used in the interpolation (TRS-398 Rev.1, Sec. 9.4.4).'))}</p>
    ${anyMetal || v('kv_cq_din') ? `<div class="field">${box('kv_cq_din', esc(L('Пересчитать СПО строк в другом металле по DIN 6809-4 (справочно, не по TRS-398 Rev.1)', 'Convert the HVL of rows in the other metal with DIN 6809-4 (for reference, not by TRS-398 Rev.1)')))}<span class="sub">${esc(L('как считается и насколько это точно — окно «Пересчёт СПО Al ↔ Cu» во вкладке «kV-рентген», раздел 2', 'how it is calculated and how accurate it is: the “HVL conversion Al ↔ Cu” window in the kV x-rays tab, section 2'))}</span></div>` : ''}` : ''}
    <div class="grid">
      ${ndw && table ? `${field(L('Поле в лаборатории', 'Laboratory field'), select(k, id, p('kv_lab_shape'), v('kv_lab_shape'), [['circle', L('круглое', 'circular')], ['square', L('квадратное', 'square')]]), { forId: fid('kv_lab_shape') })}
        ${field(v('kv_lab_shape') === 'square' ? L('Сторона, см', 'Side, cm') : L('Диаметр, см', 'Diameter, cm'), input(k, id, p('kv_lab_f'), v('kv_lab_f'), { num: true }), { forId: fid('kv_lab_f') })}
        ${field(L('РИП в лаборатории, см', 'Laboratory SSD, cm'), input(k, id, p('kv_lab_ssd'), v('kv_lab_ssd'), { num: true }), { forId: fid('kv_lab_ssd'), sub: L('для k<sub>g</sub>, если клинические поле и РИП другие', 'for k<sub>g</sub> if the clinical field and SSD differ') })}
        ${field(L('Фантом при калибровке', 'Phantom at calibration'), select(k, id, p('kv_lab_phantom'), v('kv_lab_phantom'), phantomOptions()), { forId: fid('kv_lab_phantom'), sub: L('низкие энергии: камера калибруется вместе с фантомом (TRS-398 Rev.1, разд. 8.2.2)', 'low energies: the chamber is calibrated together with the phantom (TRS-398 Rev.1, Sec. 8.2.2)') })}` : ''}
      ${field(L('T₀ сертификата, °C', 'Certificate T₀, °C'), input(k, id, p('kv_T0'), v('kv_T0'), { num: true }), { forId: fid('kv_T0') })}
      ${field(L('P₀ сертификата, кПа', 'Certificate P₀, kPa'), input(k, id, p('kv_P0'), v('kv_P0'), { num: true }), { forId: fid('kv_P0') })}
      ${pp ? `<div class="field span-2">${box('kv_foil', esc(L('Фольга 0,2 мм на окне камеры', '0.2 mm foil on the chamber window')))}<span class="sub">${esc(L('выше 40 кВ — та же, с которой камера калибровалась (TRS-398, разд. 8.2.1)', 'above 40 kV, the same one the chamber was calibrated with (TRS-398, Sec. 8.2.1)'))}</span></div>` : ''}
      <div class="field">${box('kv_lab_pol_applied', esc(L('Лаборатория внесла поправку на полярность', 'The laboratory applied the polarity correction')))}</div>
      ${v('kv_lab_pol_applied') ? '' : field(L('k<sub>pol</sub> в пучке лаборатории', 'k<sub>pol</sub> in the laboratory beam'), input(k, id, p('kv_lab_kpol'), v('kv_lab_kpol'), { num: true }), { forId: fid('kv_lab_kpol') })}
      <div class="field">${box('kv_lab_ks_applied', esc(L('Лаборатория внесла поправку на рекомбинацию', 'The laboratory applied the recombination correction')))}</div>
      ${v('kv_lab_ks_applied') ? '' : field(L('k<sub>s</sub> при калибровке', 'k<sub>s</sub> at calibration'), input(k, id, p('kv_lab_ks'), v('kv_lab_ks'), { num: true }), { forId: fid('kv_lab_ks') })}
    </div>
    ${certTools(j, c, 'kv')}`;
}

/**
 * Сведения о свидетельстве камеры вида kind ('mv' — для МВ фотонов, электронов и ⁶⁰Co: поля самой записи; 'kv' —
 * kV-сертификат: chamber.kvCal, с 0.53.0): лаборатория, №, дата калибровки, срок, электрометр, напряжение и полярность.
 */
function certMetaFields(j, c, kind) {
  const k = 'chamber';
  const p = kind === 'kv' ? 'kvCal.' : '';
  const m = certMeta(c, kind);
  const fid = (key) => fieldId(k, c.id, p + key);
  const elSub = kind === 'kv'
    ? L('электрометр режимов аппарата kV с этой камерой (таблица «Камеры режимов»); с другим нужен его k<sub>elec</sub>', 'the electrometer of the kV unit modes with this chamber (the “Mode chambers” table); another one needs its own k<sub>elec</sub>')
    : L('если камеру калибровали вместе с электрометром: с другим электрометром нужен его k<sub>elec</sub> — блок «Журнал» на вкладке дозиметрии об этом напомнит', 'if the chamber was calibrated together with an electrometer: another electrometer needs its own k<sub>elec</sub>; the Journal block of the dosimetry tab will remind you');
  return `${field(L('Лаборатория', 'Laboratory'), input(k, c.id, `${p}calLab`, m.calLab, { placeholder: L('ВНИИФТРИ', 'SSDL / PSDL') }), { forId: fid('calLab') })}
      ${field(L('№ свидетельства', 'Certificate No.'), input(k, c.id, `${p}calCert`, m.calCert), { forId: fid('calCert') })}
      ${field(L('Дата калибровки', 'Calibration date'), input(k, c.id, `${p}calDate`, m.calDate, { type: 'date' }), { forId: fid('calDate'), sub: L('по ней измерениям прошлых дат подставляется сертификат из истории', 'by it, measurements of earlier dates get the certificate from the history') })}
      ${field(L('Действует до', 'Valid until'), input(k, c.id, `${p}dueDate`, m.dueDate, { type: 'date' }), { forId: fid('dueDate'), sub: L('за 30 дней до срока появится напоминание', 'a reminder appears 30 days before') })}
      ${field(L('Электрометр при калибровке', 'Electrometer at calibration'), select(k, c.id, `${p}calEl`, m.calEl, [['', L('— не указан —', '— not given —')], ...activeOnly(j.electrometers, m.calEl).map((e) => [e.id, (electrometerText(e) || L('электрометр без названия', 'unnamed electrometer')) + (isRetired(e) ? L(' (списан)', ' (retired)') : '')])]), { forId: fid('calEl'), cls: 'span-2', sub: elSub })}
      ${field(L('Напряжение при калибровке, В', 'Calibration voltage, V'), input(k, c.id, `${p}calV`, m.calV, { num: true, placeholder: '400' }), { forId: fid('calV') })}
      ${field(L('Полярность при калибровке', 'Calibration polarity'), select(k, c.id, `${p}calPol`, m.calPol, [['', L('— не указана —', '— not given —')], ['+', L('положительная (+)', 'positive (+)')], ['-', L('отрицательная (−)', 'negative (−)')]]), { forId: fid('calPol') })}`;
}

/** Коэффициенты свидетельства из истории коротко (простой текст, для richText): kV — как kvCertText, МВ — N_D,w и др. */
function certDataText(kind, data) {
  if (!data) return '';
  if (kind === 'kv') return kvCertText(data);
  const u = (key) => unitLabel(Object.hasOwn(NDW_UNITS, String(data[key] ?? '')) ? NDW_UNITS[data[key]] : NDW_UNITS['Gy/nC']);
  const v = (key) => String(data[key] ?? '').trim();
  return [
    v('ch_ndw') ? `N_D,w = ${v('ch_ndw')} ${u('ch_ndw_unit')}` : '',
    v('ch_klab') && v('ch_klab').replace(',', '.') !== '1.000' ? L(`k_лаб = ${v('ch_klab')}`, `k_lab = ${v('ch_klab')}`) : '',
    v('ch_cross_ndw') ? L(`N_D,w,Qcross (фотоны) = ${v('ch_cross_ndw')} ${u('ch_cross_ndw_unit')}`, `N_D,w,Qcross (photons) = ${v('ch_cross_ndw')} ${u('ch_cross_ndw_unit')}`) : '',
    v('e_cross_ndw') ? L(`N_D,w,Qcross (электроны) = ${v('e_cross_ndw')} ${u('e_cross_ndw_unit')}`, `N_D,w,Qcross (electrons) = ${v('e_cross_ndw')} ${u('e_cross_ndw_unit')}`) : '',
    v('e_cross_kn') ? `(k_Qecal·N_D,w)pp = ${v('e_cross_kn')} ${u('e_cross_kn_unit')}` : '',
    v('ch_T0') || v('ch_P0') ? L(`T₀ = ${v('ch_T0') || '—'} °C, P₀ = ${v('ch_P0') || '—'} кПа`, `T₀ = ${v('ch_T0') || '—'} °C, P₀ = ${v('ch_P0') || '—'} kPa`) : '',
  ].filter(Boolean).join('; ');
}

/**
 * «Новый сертификат» и история свидетельств вида kind (с 0.53.0): кнопка переносит действующее свидетельство в историю;
 * у записи истории — «Сделать действующим» и «Удалить». Записи журнала хранят свои значения и не меняются.
 */
function certTools(j, c, kind) {
  const m = certMeta(c, kind);
  const hist = certHistory(c, kind);
  const ignored = new Set(certIgnored(c, kind).map((h) => h.id));
  const attr = (act, h = '') => `data-cert-act="${act}" data-cert-kind="${kind}" data-cert-ch="${val(c.id)}"${h ? ` data-cert-h="${val(h)}"` : ''}`;
  const elName = (h) => (h.meta.calEl ? electrometerText(j.electrometers.find((e) => e.id === h.meta.calEl)) : '') || h.elText;
  const rows = hist
    .slice()
    .reverse()
    .map((h) => {
      const who = [h.meta.calLab, elName(h) ? L(`электрометр ${elName(h)}`, `electrometer ${elName(h)}`) : '', !isBlank(h.meta.calV) ? L(`${h.meta.calV} В`, `${h.meta.calV} V`) : '', h.meta.calPol ? L(`полярность ${h.meta.calPol === '-' ? '−' : '+'}`, `polarity ${h.meta.calPol === '-' ? '−' : '+'}`) : ''].filter(Boolean).map(esc).join(', ');
      const why = !ignored.has(h.id) ? '' : isBlank(h.meta.calDate)
        ? L('не применяется: нет даты калибровки', 'not used: no calibration date')
        : L('не применяется: новее действующего (удалите, если введено по ошибке)', 'not used: newer than the current one (delete it if it was entered by mistake)');
      return `<tr><td data-cap="${esc(L('Свидетельство', 'Certificate'))}">${esc(isBlank(h.meta.calCert) ? '—' : `№ ${h.meta.calCert}`)}${why ? `<br><small class="warn">${esc(why)}</small>` : ''}</td>
        <td data-cap="${esc(L('Дата калибровки', 'Calibration date'))}">${esc(h.meta.calDate ? fmtDate(h.meta.calDate) : '—')}</td>
        <td data-cap="${esc(L('Срок действия', 'Valid until'))}">${esc(h.meta.dueDate ? fmtDate(h.meta.dueDate) : '—')}</td>
        <td data-cap="${esc(L('Сведения', 'Details'))}">${[who, richText(certDataText(kind, h.data))].filter(Boolean).join('<br>') || '—'}</td>
        <td class="del"><button type="button" class="link-btn" ${attr('restore', h.id)}>${esc(L('Сделать действующим', 'Make current'))}</button> <button type="button" class="link-btn danger" ${attr('del', h.id)}>${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
    })
    .join('');
  // предупреждение без даты — data-live: обновляется при вводе даты без перерисовки карточки
  const noDate = hist.length && isBlank(m.calDate)
    ? `<p class="jlink-st warn">${esc(L('Укажите дату калибровки действующего свидетельства: без неё измерениям прошлых дат сертификат из истории не подставляется.', 'Enter the calibration date of the current certificate: without it, measurements of earlier dates do not get the certificate from the history.'))}</p>`
    : '';
  return `<div class="row-tools"><button type="button" class="link-btn" ${attr('new')}>${esc(L('Новый сертификат…', 'New certificate…'))}</button></div>
    <p class="sub-hint">${esc(L('Когда камера откалибрована заново: действующее свидетельство уйдёт в историю, поля освободятся под новое (лаборатория, электрометр, условия и таблица качеств останутся как образец). Записи журнала не пересчитываются; измерениям с датой раньше нового свидетельства подставляется прежнее.', 'When the chamber is calibrated again: the current certificate goes to the history and the fields are cleared for the new one (the laboratory, electrometer, conditions and the quality table stay as a template). Journal records are not recalculated; measurements dated before the new certificate get the previous one.'))}</p>
    <div data-live="certdate-${kind}-${val(c.id)}">${noDate}</div>
    ${hist.length ? `<details class="jcert-hist"${hist.length ? ' open' : ''}><summary>${esc(L(`История сертификатов (${hist.length})`, `Certificate history (${hist.length})`))}</summary>
      <div class="table-wrap"><table class="factors jf-table" aria-label="${esc(L('История сертификатов', 'Certificate history'))}"><thead><tr><th>${esc(L('Свидетельство', 'Certificate'))}</th><th>${esc(L('Дата калибровки', 'Calibration date'))}</th><th>${esc(L('Срок действия', 'Valid until'))}</th><th>${esc(L('Сведения', 'Details'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details>` : ''}`;
}

/** Метки сроков свидетельств камеры в заголовке карточки: МВ и ⁶⁰Co (если поля есть) и kV; при обоих — с подписью. */
function chamberDueChips(c, j, mv, kv) {
  const both = mv && kv;
  const out = [];
  if (mv || !kv) out.push(dueChip(c.dueDate, both ? L('МВ и ⁶⁰Co', 'MV and ⁶⁰Co') : ''));
  if (kv) out.push(dueChip(c.kvCal?.dueDate ?? '', both ? 'kV' : ''));
  return out.join('');
}

/**
 * Ярлыки свидетельств в карточке камеры и для МВ, и для kV: «Ускорители и ⁶⁰Co» и «kV-рентген» — виден один блок, чтобы
 * сведения kV-сертификата не смешивались со свидетельством для ускорителей. Выбор запоминается на камеру; пока не
 * выбран — по открытому листу аппаратов (рентгенотерапевтический аппарат — kV, иначе ускорители).
 */
const certPane = {};
function certPaneOf(j, id) {
  if (certPane[id]) return certPane[id];
  return openSheet(j, 'machine')?.kind === 'kv' ? 'kv' : 'mv';
}
const certPaneTabs = (id, pane) =>
  `<nav class="kv-pages eq-mtabs jcert-tabs" aria-label="${val(L('Свидетельства камеры', 'Certificates of the chamber'))}">${[['mv', L('Ускорители и ⁶⁰Co', 'Linacs and ⁶⁰Co')], ['kv', L('kV-рентген', 'kV x-rays')]]
    .map(([k, t]) => `<a href="#equipment" data-cert-tab="${k}" data-cert-ch="${val(id)}"${k === pane ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</nav>`;

function chamberCard(c, j = getJournal()) {
  const f = c.form || {};
  const k = 'chamber';
  const custom = f.ch_model === 'CUSTOM';
  const other = f.ch_model === 'OTHER';
  const uses = chamberUses(j, c.id);
  // «Применение» (с 0.50.0): поля — только отмеченного; пока не отмечено — по модели и по тому, где камерой мерили
  const use = chamberUse(c, j);
  // колодезная камера (с 0.75.0): только сертификат брахитерапии
  const well = isWellModel(f.ch_model);
  const ph = use.photon && photonCapable(f);
  const el = use.electron && electronCapable(f);
  const coOnly = use.photon && !photonCapable(f) && cobaltCapable(f);
  const phCross = ph && f.ch_cal_route === 'cross';
  const elCross = el && f.e_cal_route === 'cross';
  // свидетельство для МВ и ⁶⁰Co — когда камера отмечена для фотонов, электронов или ⁶⁰Co (до выбора модели полей нет)
  // и для фантома PTW 9193 вкладки «Брахитерапия»: камеру калибруют в ⁶⁰Co (DIN 6809-2)
  const mv = !isBlank(f.ch_model) && !well && (ph || el || coOnly || uses.cobalt || use.brachy);
  // камера из списка вкладки kV: плоскопараллельная только для kV или цилиндрическая из табл. 32 (её калибруют и в рентгене)
  const kvCapable = !!kvModelOfJournal(f.ch_model);
  const forWhat = [photonCapable(f) && L('фотонов', 'photons'), electronCapable(f) && L('электронов', 'electrons'), cobaltCapable(f) && '⁶⁰Co', kvCapable && L('kV-рентгена', 'kV x-rays'), well && L('брахитерапии', 'brachytherapy')].filter(Boolean);
  const forText = forWhat.length ? L(`для ${forWhat.length > 1 ? `${forWhat.slice(0, -1).join(', ')} и ${forWhat.at(-1)}` : forWhat[0]}`, `for ${forWhat.length > 1 ? `${forWhat.slice(0, -1).join(', ')} and ${forWhat.at(-1)}` : forWhat[0]}`) : '';
  // N_D,w в ⁶⁰Co нужен, если хоть для одного вида пучков камера калибруется в ⁶⁰Co, если она выбрана у пучка ⁶⁰Co
  // (или модель ещё не выбрана)
  const needNdw = mv && ((ph && !phCross) || (el && !elCross) || coOnly || uses.cobalt || use.brachy);
  const units = Object.entries(NDW_UNITS).map(([v, u]) => [v, unitLabel(u)]);
  const maker = chamberMakerOf(c);
  const pane = certPaneOf(j, c.id);
  return `<div class="jcard" data-card="chamber:${esc(c.id)}">
    <div class="jcard-head"><b>${esc(chamberText(c) || L('Новая камера', 'New chamber'))}</b><span class="chips">${isRetired(c) ? retiredChip('chamber', c) : `${missChip(chamberMissing(c, uses, 'trs'))}${well ? dueChip(c.brachy?.dueDate ?? '', '') : chamberDueChips(c, j, mv, use.kv)}`}</span></div>
    ${retireBlock('chamber', c)}
    <div class="grid">
      ${field(L('Производитель', 'Manufacturer'), `<select ${bind(k, c.id, 'maker')}>${makerOptions(chamberMakers(), maker, L('Другая или своя камера', 'Other or custom chamber'))}</select>`, { forId: fieldId(k, c.id, 'maker') })}
      ${maker ? field(L('Модель', 'Model'), `<select ${bind(k, c.id, 'form.ch_model')}>${chamberModelOptions(maker, f.ch_model)}</select>`, { forId: fieldId(k, c.id, 'form.ch_model'), sub: [custom ? esc([f.cc_maker, f.cc_model].filter(Boolean).join(' ')) : '', esc(forText), esc(chamberDims(f))].filter(Boolean).join(' · ') }) : ''}
      ${field(L('Заводской №', 'Serial No.'), input(k, c.id, 'form.ch_serial', f.ch_serial), { forId: fieldId(k, c.id, 'form.ch_serial') })}
      ${isBlank(f.ch_model) || well ? '' : useField(j, c, use, uses)}
      ${f.ch_model === WELL_OTHER ? field(L('Название', 'Name'), input(k, c.id, 'form.e_other_name', f.e_other_name, { placeholder: 'Nucletron SDS' }), { forId: fieldId(k, c.id, 'form.e_other_name') }) : ''}
      ${ph && !custom ? field(L('Длина полости, мм', 'Cavity length, mm'), input(k, c.id, 'length', c.length, { num: true, placeholder: Number.isFinite(findChamber(f.ch_model)?.lengthMm) ? fmt(findChamber(f.ch_model).lengthMm, 1) : '' }), { forId: fieldId(k, c.id, 'length'), sub: Number.isFinite(findChamber(f.ch_model)?.lengthMm) ? L(`для k<sub>vol</sub> в пучках БВФ; пусто — из базы (${lengthSourceText(findChamber(f.ch_model))})`, `for k<sub>vol</sub> in FFF beams; blank: from the database (${lengthSourceText(findChamber(f.ch_model))})`) : L('для k<sub>vol</sub> в пучках БВФ: в базе длины нет — возьмите из паспорта камеры', 'for k<sub>vol</sub> in FFF beams: the database has no length; take it from the chamber datasheet') }) : ''}
      ${other
        ? `${field(L('Название', 'Name'), input(k, c.id, 'form.e_other_name', f.e_other_name), { forId: fieldId(k, c.id, 'form.e_other_name') })}
          ${field(L('Тип', 'Type'), select(k, c.id, 'form.e_other_type', f.e_other_type || 'pp', [['pp', L('плоскопараллельная', 'plane-parallel')], ['cyl', L('цилиндрическая', 'cylindrical')]]), { forId: fieldId(k, c.id, 'form.e_other_type') })}
          ${f.e_other_type === 'cyl' ? field(L('Радиус полости, мм', 'Cavity radius, mm'), input(k, c.id, 'form.e_other_r', f.e_other_r, { num: true }), { forId: fieldId(k, c.id, 'form.e_other_r') }) : ''}`
        : ''}
    </div>
    ${isBlank(f.ch_model) ? `<p class="sub-hint">${esc(L('Выберите модель и отметьте, для чего камера: появятся поля её сертификатов — для МВ фотонов, электронов и ⁶⁰Co и (отдельно) kV-сертификата.', 'Select the model and tick what the chamber is used for: the fields of its certificates appear, for MV photons, electrons and ⁶⁰Co and (separately) the kV certificate.'))}</p>` : ''}
    ${!isBlank(f.ch_model) && !mv && !use.kv && !well ? `<p class="sub-hint">${esc(L('Отметьте в «Применении», для чего камера: появятся поля её сертификатов.', 'Tick in “Use” what the chamber is used for: the fields of its certificates appear.'))}</p>` : ''}
    ${mv && use.kv ? certPaneTabs(c.id, pane) : ''}
    ${mv ? `<div data-cert-pane="mv"${pane === 'kv' ? ' hidden' : ''}><h4 class="sub-h">${esc(L('Свидетельство для МВ фотонов, электронов и ⁶⁰Co', 'Certificate for MV photons, electrons and ⁶⁰Co'))}</h4>
    ${use.brachy ? `<p class="sub-hint">${esc(L('Это же свидетельство (N_D,w в ⁶⁰Co, T₀, P₀) подставляется на лист «Фантом PTW 9193» вкладки «Брахитерапия» (DIN 6809-2).', 'The same certificate (N_D,w in ⁶⁰Co, T₀, P₀) is filled into the PTW 9193 phantom sheet of the Brachytherapy tab (DIN 6809-2).'))}</p>` : ''}
    <p class="sub-hint">${esc(use.kv ? L('Калибровка в пучке ⁶⁰Co или перекрёстная. К kV-рентгену не относится: у него свой kV-сертификат на ярлыке «kV-рентген», со своими T₀, P₀ и сведениями о свидетельстве.', 'Calibration in a ⁶⁰Co beam or cross-calibration. It does not apply to kV x-rays: they have their own kV certificate on the kV x-rays tab, with its own T₀, P₀ and certificate details.') : L('Калибровка в пучке ⁶⁰Co или перекрёстная.', 'Calibration in a ⁶⁰Co beam or cross-calibration.'))}</p>
    <div class="grid">
      ${ph ? field(L('Калибровка для фотонов', 'Calibration for photons'), select(k, c.id, 'form.ch_cal_route', f.ch_cal_route || 'co60', [['co60', L('N_D,w в пучке ⁶⁰Co', 'N_D,w in a ⁶⁰Co beam')], ['cross', L('перекрёстная в пучке МВ фотонов (TRS-398)', 'cross-calibration in an MV photon beam (TRS-398)')]]), { forId: fieldId(k, c.id, 'form.ch_cal_route'), cls: el ? '' : 'span-2' }) : ''}
      ${el ? field(L('Калибровка для электронов', 'Calibration for electrons'), select(k, c.id, 'form.e_cal_route', f.e_cal_route || 'co60', [['co60', L('N_D,w в пучке ⁶⁰Co', 'N_D,w in a ⁶⁰Co beam')], ['cross', L('перекрёстная в пучке электронов', 'cross-calibration in an electron beam')]]), { forId: fieldId(k, c.id, 'form.e_cal_route'), cls: ph ? '' : 'span-2' }) : ''}
      ${needNdw
        ? `${field('N<sub>D,w</sub> (⁶⁰Co)', input(k, c.id, 'form.ch_ndw', f.ch_ndw, { num: true }), { forId: fieldId(k, c.id, 'form.ch_ndw') })}
          ${field(L('Единицы', 'Units'), select(k, c.id, 'form.ch_ndw_unit', f.ch_ndw_unit || 'Gy/nC', units), { forId: fieldId(k, c.id, 'form.ch_ndw_unit') })}
          ${field(L('k<sub>лаб</sub>', 'k<sub>lab</sub>'), input(k, c.id, 'form.ch_klab', f.ch_klab ?? '1,000', { num: true }), { forId: fieldId(k, c.id, 'form.ch_klab'), sub: L('поправочный множитель из протокола поверки; обычно 1,000', 'correction multiplier from the calibration certificate; usually 1.000') })}`
        : ''}
      ${phCross
        ? `${field(L('N<sub>D,w,Qcross</sub> — фотоны', 'N<sub>D,w,Qcross</sub>: photons'), input(k, c.id, 'form.ch_cross_ndw', f.ch_cross_ndw, { num: true }), { forId: fieldId(k, c.id, 'form.ch_cross_ndw'), sub: L('TRS-398, ур. 27; из «Инструментов»', 'TRS-398, Eq. 27; from Tools') })}
          ${field(L('Единицы', 'Units'), select(k, c.id, 'form.ch_cross_ndw_unit', f.ch_cross_ndw_unit || 'Gy/nC', units), { forId: fieldId(k, c.id, 'form.ch_cross_ndw_unit') })}
          ${field(L('TPR<sub>20,10</sub> пучка калибровки', 'TPR<sub>20,10</sub> of the calibration beam'), input(k, c.id, 'form.ch_cross_tpr', f.ch_cross_tpr, { num: true }), { forId: fieldId(k, c.id, 'form.ch_cross_tpr'), sub: L('k<sub>Q,Qcross</sub> = k<sub>Q</sub>/k<sub>Qcross</sub> (ур. 30)', 'k<sub>Q,Qcross</sub> = k<sub>Q</sub>/k<sub>Qcross</sub> (Eq. 30)') })}`
        : ''}
      ${elCross
        ? `${field(L('N<sub>D,w,Qcross</sub> — электроны (TRS-398)', 'N<sub>D,w,Qcross</sub>: electrons (TRS-398)'), input(k, c.id, 'form.e_cross_ndw', f.e_cross_ndw, { num: true }), { forId: fieldId(k, c.id, 'form.e_cross_ndw'), sub: L('ур. 41; из «Инструментов»', 'Eq. 41; from Tools') })}
          ${field(L('Единицы', 'Units'), select(k, c.id, 'form.e_cross_ndw_unit', f.e_cross_ndw_unit || 'Gy/nC', units), { forId: fieldId(k, c.id, 'form.e_cross_ndw_unit') })}
          ${field(L('R<sub>50</sub> пучка калибровки, г/см²', 'R<sub>50</sub> of the calibration beam, g/cm²'), input(k, c.id, 'form.e_cross_r50', f.e_cross_r50, { num: true }), { forId: fieldId(k, c.id, 'form.e_cross_r50') })}
          ${field(L('(k<sub>Qecal</sub>·N<sub>D,w</sub>)<sub>pp</sub> — электроны (Report 385)', '(k<sub>Qecal</sub>·N<sub>D,w</sub>)<sub>pp</sub>: electrons (Report 385)'), input(k, c.id, 'form.e_cross_kn', f.e_cross_kn, { num: true }), { forId: fieldId(k, c.id, 'form.e_cross_kn'), sub: L('ур. 5; для TG-51', 'Eq. 5; for TG-51') })}
          ${field(L('Единицы', 'Units'), select(k, c.id, 'form.e_cross_kn_unit', f.e_cross_kn_unit || 'Gy/nC', units), { forId: fieldId(k, c.id, 'form.e_cross_kn_unit') })}`
        : ''}
      ${mv ? field('T₀, °C', input(k, c.id, 'form.ch_T0', f.ch_T0 ?? '20', { num: true }), { forId: fieldId(k, c.id, 'form.ch_T0') }) : ''}
      ${mv ? field(L('P₀, кПа', 'P₀, kPa'), input(k, c.id, 'form.ch_P0', f.ch_P0 ?? '101,325', { num: true }), { forId: fieldId(k, c.id, 'form.ch_P0') }) : ''}
    </div>
    <div class="grid">
      ${certMetaFields(j, c, 'mv')}
    </div>
    ${certTools(j, c, 'mv')}
    ${checkSourceBlock(c)}</div>` : ''}
    ${use.kv ? `<div data-cert-pane="kv"${mv && pane !== 'kv' ? ' hidden' : ''}>${kvCertBlock(j, c)}</div>` : ''}
    ${well ? brachyCertBlock(j, c) : ''}
    <div class="grid">
      ${notesField(k, c.id, c.notes)}
    </div>
    <div class="row-tools">${retireButton('chamber', c)}<button type="button" class="link-btn danger" data-del="chamber:${esc(c.id)}"${usedInRecords(j, 'chamberId', c.id) ? ` disabled title="${esc(RECORDS_TITLE())}"` : ''}>${esc(L('Удалить камеру', 'Delete chamber'))}</button></div>
  </div>`;
}

/** Контрольный источник ⁹⁰Sr камеры МВ (с 0.84.0, core/check-source.js): устройство, исходное значение, допуск. */
function checkSourceBlock(c) {
  const k = 'chamber';
  const cs = checkSourceOf(c);
  const fid = (key) => fieldId(k, c.id, `checkSource.${key}`);
  return `<h4 class="sub-h">${tip('cs_ref', L('Контрольный источник ⁹⁰Sr', '⁹⁰Sr check source'))}</h4>
    <p class="sub-hint">${esc(L('По желанию. Исходное значение — показание камеры в контрольном устройстве сразу после калибровки, приведённое к T₀ и P₀ свидетельства (у PTW — в свидетельстве камеры). Проверки вносятся в «Журнале и трендах», раздел «Контроль дозиметра»: показание с поправкой на T, P и распад ⁹⁰Sr сравнивается с исходным.', 'Optional. The reference value is the chamber reading in the check device right after calibration, corrected to T₀ and P₀ of the certificate (PTW gives it in the chamber certificate). Checks are entered in Journal and trends, Dosimeter check section: the reading corrected for T, P and ⁹⁰Sr decay is compared with the reference.'))}</p>
    <div class="grid">
      ${field(L('Устройство', 'Device'), input(k, c.id, 'checkSource.model', cs.model, { placeholder: 'PTW T48010' }), { forId: fid('model') })}
      ${field(L('Заводской № устройства', 'Device serial No.'), input(k, c.id, 'checkSource.serial', cs.serial), { forId: fid('serial') })}
      ${field(tip('cs_ref', L('Исходное значение, нКл', 'Reference value, nC')), input(k, c.id, 'checkSource.ref', cs.ref, { num: true }), { forId: fid('ref'), sub: L('за то же время накопления, что и при проверках', 'over the same collection time as in the checks') })}
      ${field(L('Дата исходного значения', 'Reference value date'), input(k, c.id, 'checkSource.refDate', cs.refDate, { type: 'date' }), { forId: fid('refDate'), sub: L('от неё считается распад ⁹⁰Sr (T½ 28,80 года)', '⁹⁰Sr decay is counted from it (T½ 28.80 years)') })}
      ${field(tip('cs_tol', L('Допуск, %', 'Tolerance, %')), input(k, c.id, 'checkSource.tol', cs.tol, { num: true, placeholder: String(CS_TOL_DEFAULT) }), { forId: fid('tol'), sub: L('допуск отделения; пусто — 1 %', 'department tolerance; blank: 1 %') })}
    </div>`;
}

// ------------------------------------------------------------ брахитерапия (с 0.75.0)
const nuclideOptions = () => Object.entries(HALF_LIVES).map(([k, h]) => [k, h.label]);
const unitOptions = (units) => Object.entries(units).map(([k, u]) => [k, unitLabel(u)]);
/** Часовой пояс времени сертификата источника: как на компьютере, UTC или смещение в часах (как на листах вкладки). */
const zoneOptions = () => [['', L('как на компьютере', 'as on this computer')], ['UTC', 'UTC'], ...Array.from({ length: 27 }, (_, i) => i - 12).filter((h) => h).map((h) => [`${h > 0 ? '+' : ''}${h}`, `UTC${h > 0 ? '+' : '−'}${Math.abs(h)}`]), ['+5:30', 'UTC+5:30']];
/** Модели источников для нуклида: из консенсуса HEBD и TRS-492, табл. 8; '' — своя (название вводится). */
const sourceModelOptions = (nuclide, own) => [['', own], ...SOURCE_MODELS.filter((x) => x.nuclide === nuclide).map((x) => [x.id, x.name])];
/** Подпись поля с подсказкой листов «Брахитерапии» (что обозначает величина и откуда берётся). */
const tip = (key, text) => `<span${tipAttr(key)}>${text}</span>`;
/** Источник есть в записях брахитерапии (с 0.76.0): такие не удаляются. */
const brachySourceUsed = (j, id) => (j.brachyRecords ?? []).some((r) => r.sourceId === id);

/**
 * Сертификат колодезной камеры: строки «аппарат + адаптер + нуклид» с калибровочным коэффициентом N (TRS-492, разд. 7),
 * общие T₀, P₀ и сведения о свидетельстве. На листе «Колодезная камера» строка выбирается и подставляется.
 */
function brachyCertBlock(j, c) {
  const b = c.brachy ?? normalizeBrachyCert({});
  const k = 'chamber';
  const fid = (key) => fieldId(k, c.id, `brachy.${key}`);
  const rk = 'brachyrow';
  const rows = b.rows.map((r, i) => {
    const fr = (key) => fieldId(rk, r.id, key);
    return `<div class="jbr-src jbr-row">
      <div class="jcard-head"><b>${esc(L(`Строка ${i + 1}`, `Row ${i + 1}`))}</b></div>
      <div class="grid">
        ${field(L('Аппарат и адаптер', 'Afterloader and adapter'), input(rk, r.id, 'label', r.label, { placeholder: L('Flexitron, адаптер 077.212', 'Flexitron, adapter 077.212') }), { forId: fr('label'), cls: 'span-2' })}
        ${field(L('Нуклид', 'Nuclide'), select(rk, r.id, 'nuclide', r.nuclide, nuclideOptions()), { forId: fr('nuclide') })}
        ${field(tip('kSm', L('Источник при калибровке', 'Source at calibration')), select(rk, r.id, 'sm0', r.sm0, sourceModelOptions(r.nuclide, L('— не указан —', '— not given —'))), { forId: fr('sm0'), sub: L('для k<sub>sm,sm0</sub>', 'for k<sub>sm,sm0</sub>') })}
        ${field(tip('w_N', L('Калибровочный коэффициент N', 'Calibration coefficient N')), `<div class="inline">${input(rk, r.id, 'N', r.N, { num: true })}${select(rk, r.id, 'N_unit', r.N_unit, unitOptions(WELL_N_UNITS), { aria: L('Единица', 'Unit') })}</div>`, { forId: fr('N'), cls: 'span-2' })}
        ${field(tip('w_NU', L('U(N), % (k = 2)', 'U(N), % (k = 2)')), input(rk, r.id, 'U', r.U, { num: true }), { forId: fr('U') })}
        ${field(tip('s_cert_pos', L('Опорная точка, мм', 'Reference point, mm')), input(rk, r.id, 'pos', r.pos, { num: true }), { forId: fr('pos'), sub: L('положение источника при калибровке', 'source position at calibration') })}
      </div>
      <div class="row-tools"><button type="button" class="link-btn danger" data-del="brachyrow:${esc(c.id)}:${esc(r.id)}">${esc(L('Удалить строку', 'Delete row'))}</button></div>
    </div>`;
  }).join('');
  return `<h4 class="sub-h">${esc(L('Сертификат колодезной камеры', 'Well-type chamber certificate'))}</h4>
    <p class="sub-hint">${L('Строка — сочетание аппарата, адаптера (держателя источника) и нуклида, для которого лаборатория дала калибровочный коэффициент N (IAEA TRS-492, разд. 7). Пересчёт между нуклидами не допускается. На листе «Колодезная камера» вкладки «Брахитерапия» строка выбирается и подставляется; модель источника при калибровке нужна для k<sub>sm,sm0</sub>.', 'A row is the combination of afterloader, adapter (source holder) and nuclide for which the laboratory gave the calibration coefficient N (IAEA TRS-492, Sec. 7). Conversion between nuclides is not permitted. On the Well-type chamber sheet of the Brachytherapy tab the row is selected and filled in; the source model at calibration is needed for k<sub>sm,sm0</sub>.')}</p>
    ${b.rows.length ? `<div class="jbeams">${rows}</div>` : `<p class="sub-hint">${esc(L('Строк пока нет: добавьте по строке на каждое сочетание аппарата, адаптера и нуклида из сертификата.', 'No rows yet: add a row for each afterloader, adapter and nuclide combination in the certificate.'))}</p>`}
    <div class="row-tools"><button type="button" class="link-btn" data-add-brachyrow="${esc(c.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить строку сертификата', 'Add a certificate row'))}</button></div>
    <div class="grid">
      ${field(tip('kTP', L('T₀ из сертификата, °C', 'T₀ from the certificate, °C')), input(k, c.id, 'brachy.T0', b.T0, { num: true }), { forId: fid('T0') })}
      ${field(tip('kTP', L('P₀ из сертификата, кПа', 'P₀ from the certificate, kPa')), input(k, c.id, 'brachy.P0', b.P0, { num: true }), { forId: fid('P0') })}
      ${field(L('Лаборатория', 'Laboratory'), input(k, c.id, 'brachy.lab', b.lab, { placeholder: 'PTW Dosimetry' }), { forId: fid('lab') })}
      ${field(L('№ сертификата', 'Certificate No.'), input(k, c.id, 'brachy.cert', b.cert), { forId: fid('cert') })}
      ${field(L('Дата калибровки', 'Calibration date'), input(k, c.id, 'brachy.calDate', b.calDate, { type: 'date' }), { forId: fid('calDate') })}
      ${field(L('Действует до', 'Valid until'), input(k, c.id, 'brachy.dueDate', b.dueDate, { type: 'date' }), { forId: fid('dueDate'), sub: L('за 30 дней до срока появится напоминание', 'a reminder appears 30 days before') })}
    </div>`;
}

/** Источник афтерлоадера: нуклид, модель, номер, сертификат (как в паспорте источника), установка и замена. */
function brachySourceBlock(j, m, s, cur) {
  const k = 'brachysrc';
  const fid = (key) => fieldId(k, s.id, key);
  const activity = Object.hasOwn(ACTIVITY_UNITS, s.certUnit);
  const unitOpts = [...unitOptions(STRENGTH_UNITS), ...unitOptions(ACTIVITY_UNITS)];
  const head = sourceText(s) || L('Новый источник', 'New source');
  return `<div class="jbr-src${s === cur ? ' current' : ''}">
    <div class="jcard-head"><b data-live="brsrc-${val(s.id)}">${esc(head)}</b>${s === cur ? `<span class="chip done">${esc(L('в аппарате', 'in the afterloader'))}</span>` : ''}</div>
    <div class="grid">
      ${field(L('Радионуклид', 'Radionuclide'), select(k, s.id, 'nuclide', s.nuclide, nuclideOptions()), { forId: fid('nuclide') })}
      ${field(tip('t_src', L('Модель источника', 'Source model')), select(k, s.id, 'model', s.model, sourceModelOptions(s.nuclide, L('своя (ввести название)', 'own (enter the name)'))), { forId: fid('model'), cls: 'span-2', sub: L('из консенсуса HEBD (Λ, g<sub>L</sub>(r) для дозы TG-43) и TRS-492, табл. 8 (k<sub>sm,sm0</sub>)', 'from the HEBD consensus (Λ, g<sub>L</sub>(r) for the TG-43 dose) and TRS-492, Table 8 (k<sub>sm,sm0</sub>)') })}
      ${s.model ? '' : field(L('Название модели', 'Model name'), input(k, s.id, 'modelName', s.modelName), { forId: fid('modelName') })}
      ${field(L('Заводской № источника', 'Source serial No.'), input(k, s.id, 'serial', s.serial), { forId: fid('serial') })}
      ${field(tip('cert_value', L('Значение в сертификате', 'Certificate value')), `<div class="inline">${input(k, s.id, 'certValue', s.certValue, { num: true })}${select(k, s.id, 'certUnit', s.certUnit, unitOpts, { aria: L('Единица', 'Unit') })}</div>`, { forId: fid('certValue'), cls: 'span-2', sub: L('ОМВК (мощность воздушной кермы на 1 м), S<sub>K</sub> или активность', 'RAKR (air kerma rate at 1 m), S<sub>K</sub> or activity') })}
      ${field(L('Дата сертификата', 'Certificate date'), input(k, s.id, 'certDate', s.certDate, { type: 'date' }), { forId: fid('certDate') })}
      ${field(L('Время', 'Time'), input(k, s.id, 'certTime', s.certTime, { type: 'time' }), { forId: fid('certTime'), sub: L('пусто — 00:00', 'blank: 00:00') })}
      ${field(L('Часовой пояс', 'Time zone'), select(k, s.id, 'certZone', s.certZone, zoneOptions()), { forId: fid('certZone') })}
      ${field(tip('cert_gamma', L('Γ<sub>δ</sub> из сертификата', 'Γ<sub>δ</sub> from the certificate')), `<div class="inline">${input(k, s.id, 'certGamma', s.certGamma, { num: true })}${select(k, s.id, 'certGammaUnit', s.certGammaUnit, unitOptions(GAMMA_UNITS), { aria: L('Единица', 'Unit') })}</div>`, { forId: fid('certGamma'), cls: 'span-2', sub: activity ? L('для перевода активности в ОМВК', 'to convert activity to RAKR') : L('справочно: кажущаяся активность и проверка через Γ<sub>δ</sub> на листе «Распад»', 'for reference: the apparent activity and the Γ<sub>δ</sub> check on the Decay sheet') })}
      ${field(tip('cert_U', L('U сертификата, %', 'Certificate U, %')), input(k, s.id, 'certU', s.certU, { num: true }), { forId: fid('certU') })}
      ${field(L('k для U сертификата', 'k of the certificate U'), select(k, s.id, 'certK', s.certK, [['', L('— как на листе —', '— as on the sheet —')], ['2', 'k = 2 (P ≈ 95 %)'], ['3', 'k = 3 (P ≈ 99,7 %)']]), { forId: fid('certK') })}
      ${field(tip('d_A0', L('Активность в паспорте (справочно)', 'Activity in the certificate (for reference)')), `<div class="inline">${input(k, s.id, 'certA0', s.certA0, { num: true })}${select(k, s.id, 'certA0Unit', s.certA0Unit, unitOptions(ACTIVITY_UNITS), { aria: L('Единица', 'Unit') })}</div>`, { forId: fid('certA0'), cls: 'span-2', sub: L('если дана отдельно от ОМВК, со своей датой; на лист «Распад» как A₀', 'if given separately from the RAKR, with its own date; to the Decay sheet as A₀') })}
      ${field(L('Дата активности', 'Activity date'), input(k, s.id, 'certA0Date', s.certA0Date, { type: 'date' }), { forId: fid('certA0Date') })}
      ${field(L('Время', 'Time'), input(k, s.id, 'certA0Time', s.certA0Time, { type: 'time' }), { forId: fid('certA0Time'), sub: L('пусто — 00:00', 'blank: 00:00') })}
      ${field(L('Часовой пояс', 'Time zone'), select(k, s.id, 'certA0Zone', s.certA0Zone, zoneOptions()), { forId: fid('certA0Zone') })}
      ${field(L('Установлен', 'Installed'), input(k, s.id, 'installed', s.installed, { type: 'date' }), { forId: fid('installed') })}
      ${field(L('Заменён или выведен', 'Replaced or removed'), input(k, s.id, 'removed', s.removed, { type: 'date' }), { forId: fid('removed'), sub: L('пусто — источник в аппарате; с этой даты на листы не подставляется, записи журнала остаются', 'blank: the source is in the afterloader; from this date it is not filled in on the sheets, journal records stay') })}
      ${field(L('Примечания', 'Notes'), notesArea(k, s.id, 'notes', s.notes), { forId: fid('notes'), cls: 'span-all' })}
    </div>
    <div class="row-tools"><button type="button" class="link-btn danger" data-del="brachysrc:${esc(m.id)}:${esc(s.id)}"${brachySourceUsed(j, s.id) ? ` disabled title="${esc(L('Источник есть в записях журнала', 'The source is used in journal records'))}"` : ''}>${esc(L('Удалить источник', 'Delete source'))}</button></div>
  </div>`;
}

/** Афтерлоадер (с 0.75.0): название, номер, история источников — новые сверху; текущий отмечен «в аппарате». */
function brachyMachineCard(j, m) {
  const k = 'machine';
  const cur = sourceOn(m, today());
  const mrecs = machineRecords(j, m.id);
  const hasRecords = mrecs.length > 0;
  return `<div class="jcard jbr" data-card="machine:${esc(m.id)}">
    <div class="jcard-head"><b>${esc(m.name || L('Новый афтерлоадер', 'New afterloader'))}</b><span class="chips"><span class="chip none">${esc(L('афтерлоадер', 'afterloader'))}</span></span></div>
    <div class="grid">
      ${field(L('Аппарат', 'Machine'), input(k, m.id, 'name', m.name, { placeholder: 'microSelectron Digital' }), { forId: fieldId(k, m.id, 'name') })}
      ${field(L('Заводской №', 'Serial No.'), input(k, m.id, 'serial', m.serial), { forId: fieldId(k, m.id, 'serial') })}
      ${notesField(k, m.id, m.notes)}
    </div>
    <h3 class="sub-h">${esc(L('Источники', 'Sources'))}</h3>
    <p class="sub-hint">${esc(L('Каждая замена источника — новый источник: сертификат (как в паспорте источника), даты установки и замены. При добавлении нового у прежнего ставится дата замены. На листах вкладки «Брахитерапия» по дате измерения подставляется источник, стоявший в аппарате.', 'Each source exchange is a new source: its certificate (as in the source certificate), installation and replacement dates. Adding a new one sets the replacement date of the previous one. On the sheets of the Brachytherapy tab the source that was in the afterloader on the measurement date is filled in.'))}</p>
    <div class="row-tools eq-add-row"><button type="button" class="link-btn" data-add-brachysrc="${esc(m.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить источник', 'Add a source'))}</button></div>
    <div class="jbeams">${[...m.sources].reverse().map((s) => brachySourceBlock(j, m, s, cur)).join('') || `<p class="sub-hint">${esc(L('Источников пока нет.', 'No sources yet.'))}</p>`}</div>
    <div class="row-tools">
      <button type="button" class="link-btn danger" data-del="machine:${esc(m.id)}"${hasRecords ? ` disabled title="${esc(L(`У аппарата есть записи в журнале: ${mrecs.join(', ')}`, `The machine has records in the journal: ${mrecs.join(', ')}`))}"` : ''}>${esc(L('Удалить аппарат', 'Delete machine'))}</button>
    </div>
  </div>`;
}

/** Производитель электрометра записи: выбранный в карточке или по названию модели. */
function electrometerMakerOf(e) {
  const p = parseElectrometer(e.form?.el_model);
  if (p.maker) return p.maker;
  return e.maker ?? '';
}

function electrometerCard(e) {
  const f = e.form || {};
  const k = 'electrometer';
  const maker = electrometerMakerOf(e);
  const parsed = parseElectrometer(f.el_model);
  return `<div class="jcard" data-card="electrometer:${esc(e.id)}">
    <div class="jcard-head"><b>${esc(electrometerText(e) || L('Новый электрометр', 'New electrometer'))}</b><span class="chips">${isRetired(e) ? retiredChip('electrometer', e) : `${missChip(electrometerMissing(e))}${dueChip(e.dueDate)}`}</span></div>
    ${retireBlock('electrometer', e)}
    <div class="grid">
      ${field(L('Производитель', 'Manufacturer'), `<select ${bind(k, e.id, 'maker')}>${makerOptions(ELECTROMETERS.map((g) => g.maker), maker, L('Другой', 'Other'))}</select>`, { forId: fieldId(k, e.id, 'maker') })}
      ${maker === EL_OTHER
        ? field(L('Модель', 'Model'), input(k, e.id, 'form.el_model', f.el_model, { placeholder: L('производитель и модель', 'manufacturer and model') }), { forId: fieldId(k, e.id, 'form.el_model') })
        : maker
          ? field(L('Модель', 'Model'), select(k, e.id, 'form.el_model', f.el_model, [...(parsed.maker === maker ? [] : [['', L('— модель —', '— model —')]]), ...ELECTROMETERS.find((g) => g.maker === maker).models.map((m) => [electrometerName(maker, m), m])]), { forId: fieldId(k, e.id, 'form.el_model') })
          : ''}
      ${field(L('Заводской №', 'Serial No.'), input(k, e.id, 'form.el_serial', f.el_serial), { forId: fieldId(k, e.id, 'form.el_serial') })}
      ${field('k<sub>elec</sub>', input(k, e.id, 'form.el_kelec', f.el_kelec ?? '1,000', { num: true }), { forId: fieldId(k, e.id, 'form.el_kelec'), sub: L('1,000, если камера калибровалась вместе с электрометром', '1.000 if the chamber was calibrated together with the electrometer') })}
      ${field(L('Дата калибровки', 'Calibration date'), input(k, e.id, 'calDate', e.calDate, { type: 'date' }), { forId: fieldId(k, e.id, 'calDate') })}
      ${field(L('Действует до', 'Valid until'), input(k, e.id, 'dueDate', e.dueDate, { type: 'date' }), { forId: fieldId(k, e.id, 'dueDate') })}
      ${notesField(k, e.id, e.notes)}
    </div>
    <div class="row-tools">${retireButton('electrometer', e)}<button type="button" class="link-btn danger" data-del="electrometer:${esc(e.id)}"${usedInRecords(getJournal(), 'electrometerId', e.id) ? ` disabled title="${esc(RECORDS_TITLE())}"` : ''}>${esc(L('Удалить электрометр', 'Delete electrometer'))}</button></div>
  </div>`;
}

// ------------------------------------------------------------ пучки
// В «Оборудовании» у пучка — только то, что он есть на аппарате: название (у фотонов — признак БВФ) и участие в
// измерениях. Камера, электрометр и настройки пучка (геометрия, напряжения, МЕ, номинал, пересчёт на d_max, способ k_Q…)
// — во вкладке дозиметрии, где пучок журнала выбирается в разделе 1.
const TAB_OF = { photon: () => L('«МВ фотоны»', 'MV photons'), electron: () => L('«Электроны»', 'Electrons'), cobalt: () => L('«⁶⁰Co»', '⁶⁰Co') };
const BEAM_PLACEHOLDER = { photon: () => L('6 МВ', '6 MV'), electron: () => L('12 МэВ', '12 MeV'), cobalt: () => L('⁶⁰Co, РИП 80 см', '⁶⁰Co, SSD 80 cm') };

// ------------------------------------------------------------ геометрия калибровки дозы аппарата
// Одна на все пучки фотонов (электронов) аппарата: подставляется в настройки пучков «как у аппарата» (core/journal.js:
// syncCalGeo). У пучка может быть своя — её задают во вкладке дозиметрии, как остальные настройки пучка.
const KIND_PLURAL = { photon: () => L('фотонов', 'photon'), electron: () => L('электронов', 'electron') };
/** Последняя показанная геометрия аппарата (machineId|вид) — чтобы сказать о смене один раз, по «change». */
const geoSeen = new Map();

function calGeoBlock(m, kind) {
  const k = 'machine';
  const g = machineCalGeo(m, kind);
  const p = (key) => `calGeo.${kind}.${key}`;
  const fid = (key) => fieldId(k, m.id, p(key));
  const beams = m.beams.filter((b) => beamKind(b) === kind);
  const own = beams.filter((b) => b.geoOwn).map((b) => b.name || L('без названия', 'unnamed'));
  const whom = !beams.length
    ? L('подставится в новые пучки', 'will be filled into new beams')
    : own.length
      ? L(`для пучков «как у аппарата»; своя у: ${own.join(', ')}`, `for the beams "as the machine"; own geometry: ${own.join(', ')}`)
      : L(`для всех пучков ${KIND_PLURAL[kind]()} аппарата`, `for all ${KIND_PLURAL[kind]()} beams of the machine`);
  let body;
  if (kind === 'photon') {
    const manual = g.setup_geometry === 'manual';
    body = `${field(L('Геометрия измерения дозы', 'Dose measurement geometry'), select(k, m.id, p('setup_geometry'), g.setup_geometry, [['SSD', L('РИП 100 см — поле на поверхности воды', 'SSD 100 cm: field at the water surface')], ['SAD', L('РИО 100 см — поле в плоскости камеры', 'SAD 100 cm: field at the chamber plane')], ['manual', L('Ручной ввод: РИП, поле, глубина', 'Manual: SSD, field, depth')]]), { forId: fid('setup_geometry'), cls: 'span-2', sub: esc(whom) })}
      ${manual ? `${field(L('РИП, см', 'SSD, cm'), input(k, m.id, p('setup_ssd'), g.setup_ssd, { num: true }), { forId: fid('setup_ssd') })}
      ${field(L('Размер поля, см', 'Field size, cm'), input(k, m.id, p('setup_field'), g.setup_field, { num: true }), { forId: fid('setup_field') })}
      ${field(L('Глубина камеры, см', 'Chamber depth, cm'), input(k, m.id, p('setup_depth'), g.setup_depth, { num: true }), { forId: fid('setup_depth') })}` : ''}
      <div class="field span-2">${check(k, m.id, p('dd_on'), g.dd_on, L('Пересчитать дозу на глубину максимума d<sub>max</sub>', 'Transfer the dose to the depth of maximum d<sub>max</sub>'))}</div>
      ${g.dd_on && g.setup_geometry === 'SAD' ? field(L('Пересчёт при установке по РИО', 'Transfer for the SAD set-up'), select(k, m.id, p('dd_sad'), g.dd_sad, [['tmr', L('через TMR — на d_max в изоцентре', 'via TMR: to d_max at the isocentre')], ['pdd', L('через PDD при РИП 90 см', 'via PDD at SSD 90 cm')]]), { forId: fid('dd_sad'), cls: 'span-2' }) : ''}
      ${g.dd_on ? field(L('Номинальный выход задан', 'The nominal output is given'), select(k, m.id, p('dd_nominal_at'), g.dd_nominal_at, [['dmax', L('на d_max (после пересчёта)', 'at d_max (after the transfer)')], ['zref', L('на опорной глубине — аппарат калибруют на 10 см', 'at the reference depth: the linac is calibrated at 10 cm')]]), { forId: fid('dd_nominal_at'), cls: 'span-2' }) : ''}`;
  } else {
    body = `${field(L('РИП, см', 'SSD, cm'), input(k, m.id, p('e_ssd'), g.e_ssd, { num: true }), { forId: fid('e_ssd'), sub: esc(whom) })}
      <div class="field">${check(k, m.id, p('e_dd_on'), g.e_dd_on, L('Пересчитать дозу на глубину максимума z<sub>max</sub>', 'Transfer the dose to the depth of maximum z<sub>max</sub>'))}</div>
      ${g.e_dd_on ? field(L('Номинальный выход задан', 'The nominal output is given'), select(k, m.id, p('e_nominal_at'), g.e_nominal_at, [['zmax', L('на z_max (после пересчёта)', 'at z_max (after the transfer)')], ['zref', L('на опорной глубине z_ref', 'at the reference depth z_ref')]]), { forId: fid('e_nominal_at') }) : ''}`;
  }
  return `<div class="jgeo"><h4 class="sub-h">${esc(L('Геометрия калибровки дозы', 'Dose calibration geometry'))}</h4>
    <div class="grid">${body}</div></div>`;
}

/** Поле пучка «Геометрия калибровки»: как у аппарата или своя (своя задаётся во вкладке дозиметрии). */
function beamGeoField(m, b) {
  const kind = beamKind(b);
  const opts = [
    ['', L(`как у аппарата: ${calGeoText(kind, machineCalGeo(m, kind))}`, `as the machine: ${calGeoText(kind, machineCalGeo(m, kind))}`)],
    ['own', b.geoOwn ? L(`своя: ${calGeoText(kind, b.form)}`, `own: ${calGeoText(kind, b.form)}`) : L('своя — задаётся во вкладке дозиметрии', 'own: set in the dosimetry tab')],
  ];
  return field(L('Геометрия калибровки', 'Calibration geometry'), select('beam', b.id, 'geoOwn', b.geoOwn ? 'own' : '', opts), {
    forId: fieldId('beam', b.id, 'geoOwn'),
    cls: 'span-2',
    sub: b.geoOwn ? L(`своя геометрия меняется кнопкой «Настройки пучка — во вкладке ${TAB_OF[kind]()}»`, `the own geometry is changed with the “Beam settings: in the ${TAB_OF[kind]()} tab” button`) : '',
  });
}

/** Сказать о смене геометрии аппарата: в какие пучки она подставлена и что номинал от неё зависит. */
function geoChanged(m, kind) {
  const key = `${m.id}|${kind}`;
  const now = calGeoKey(kind, machineCalGeo(m, kind));
  const was = geoSeen.get(key);
  geoSeen.set(key, now);
  if (was === undefined || was === now) return;
  const names = m.beams.filter((b) => beamKind(b) === kind && !b.geoOwn).map((b) => b.name || L('без названия', 'unnamed'));
  const text = calGeoText(kind, machineCalGeo(m, kind));
  setStatus(
    names.length
      ? L(
        `Геометрия калибровки ${KIND_PLURAL[kind]()} аппарата «${m.name || '—'}»: ${text}. Подставлена в пучки: ${names.join(', ')}. Номинальный выход зависит от геометрии и точки номинала: проверьте номиналы этих пучков во вкладке ${TAB_OF[kind]()}. В контрольной карте со следующей записи начнётся новый отсчёт.`,
        `${kind === 'photon' ? 'Photon' : 'Electron'} calibration geometry of “${m.name || '—'}”: ${text}. Filled into the beams: ${names.join(', ')}. The nominal output depends on the geometry and the nominal point: check the nominals of these beams in the ${TAB_OF[kind]()} tab. The control chart starts a new count from the next record.`,
      )
      : L(`Геометрия калибровки ${KIND_PLURAL[kind]()} аппарата «${m.name || '—'}»: ${text}.`, `${kind === 'photon' ? 'Photon' : 'Electron'} calibration geometry of “${m.name || '—'}”: ${text}.`),
  );
}

function beamCard(j, m, b) {
  const kind = beamKind(b);
  const k = 'beam';
  const id = b.id;
  const f = b.form || {};
  const recs = beamRecords(j, id);
  const used = recs.length > 0;
  const sub = {
    photon: L('как в протоколе; «FFF» или «БВФ» в названии ставит отметку сам', 'as in the report; "FFF" in the name sets the checkbox'),
    electron: L('как в протоколе; энергия — по названию', 'as in the report; the energy is taken from the name'),
    cobalt: L('как в протоколе: установка, по которой калибруют аппарат', 'as in the report: the setup used to calibrate the unit'),
  }[kind];
  return `<div class="jbeam jbeam-line${b.active === false ? ' off' : ''}" data-card="beam:${esc(id)}">
    <div class="grid">
      ${field(L('Пучок', 'Beam'), input(k, id, 'name', b.name, { placeholder: BEAM_PLACEHOLDER[kind]() }), { forId: fieldId(k, id, 'name'), sub })}
      <div class="field">${kind === 'photon' ? check(k, id, 'form.meta_fff', f.meta_fff, L('без выравнивающего фильтра (БВФ)', 'flattening-filter-free (FFF)')) : ''}${check(k, id, 'active', b.active !== false, L('используется в измерениях', 'used in measurements'))}</div>
      ${kind in CAL_GEO_KEYS ? beamGeoField(m, b) : ''}
    </div>
    <div class="row-tools">
      <button type="button" class="link-btn" data-edit-tab="${esc(m.id)}:${esc(id)}">${esc(L(`Настройки пучка — во вкладке ${TAB_OF[kind]()}`, `Beam settings: in the ${TAB_OF[kind]()} tab`))}</button>
      <button type="button" class="link-btn danger" data-del="beam:${esc(m.id)}:${esc(id)}"${used ? ` disabled title="${esc(L(`Пучок есть в записях журнала (${recs.join(', ')}): снимите «используется в измерениях», чтобы убрать его из списка пучков вкладок`, `The beam is in journal records (${recs.join(', ')}): clear "used in measurements" to remove it from the beam list of the tabs`))}"` : ''}>${esc(L('Удалить пучок', 'Delete beam'))}</button>
    </div>
  </div>`;
}

// ------------------------------------------------------------ рентгенотерапевтический аппарат
// Вместо пучков — аппликаторы (список на аппарат) и режимы: диапазон, напряжение, ток, фильтр, СПО (номинальный или
// измеренный), камера и электрометр режима, отмеченные аппликаторы и референсный из них (проверка по TRS-398 Rev.1,
// core/kv-machine.js). Подписи, зависящие от вводимых полей, помечены data-live — их обновляет updateHead без перерисовки.
const KV_SHAPES_TEXT = () => [['circle', L('круг', 'circle')], ['square', L('квадрат', 'square')], ['rect', L('прямоугольник', 'rectangle')]];
const KV_RANGES_TEXT = () => [['low', L('низкие энергии (10–100 кВ), СПО в мм Al', 'low energy (10–100 kV), HVL in mm Al')], ['medium', L('средние энергии (80–300 кВ), СПО в мм Cu', 'medium energy (80–300 kV), HVL in mm Cu')]];
const appName = (a, i) => applicatorText(a) || L(`аппликатор ${i + 1}`, `applicator ${i + 1}`);
/** Замечания по аппарату kV: строки в карточке (без номера режима — он в заголовке режима). */
const kvMsgs = (list, live) => `<ul class="jmsgs" data-live="${val(live)}">${list.map((c) => `<li class="${c.level}">${richText(c.short)}</li>`).join('')}</ul>`;

function kvAppRow(j, m, a, i) {
  const k = 'kvapp';
  const d = applicatorDiameter(a);
  const sizeCap = a.shape === 'circle' ? L('Диаметр, см', 'Diameter, cm') : a.shape === 'square' ? L('Сторона, см', 'Side, cm') : L('Стороны, см', 'Sides, cm');
  const n = L(`аппликатор ${i + 1}`, `applicator ${i + 1}`);
  return `<tr>
    <td class="no">${i + 1}</td>
    <td data-cap="${esc(L('Обозначение', 'Label'))}">${input(k, a.id, 'name', a.name, { placeholder: 'F10', aria: L(`${n}: обозначение`, `${n}: label`) })}</td>
    <td data-cap="${esc(L('Форма', 'Shape'))}">${select(k, a.id, 'shape', a.shape, KV_SHAPES_TEXT(), { aria: L(`${n}: форма`, `${n}: shape`) })}</td>
    <td data-cap="${esc(sizeCap)}"><span class="jkv-size">${input(k, a.id, 'a', a.a, { num: true, aria: `${n}: ${sizeCap}` })}${a.shape === 'rect' ? `<span aria-hidden="true">×</span>${input(k, a.id, 'b', a.b, { num: true, aria: L(`${n}: вторая сторона, см`, `${n}: second side, cm`) })}` : ''}</span></td>
    <td data-cap="${esc(L('РИП, см', 'SSD, cm'))}">${input(k, a.id, 'ssd', a.ssd, { num: true, aria: L(`${n}: РИП, см`, `${n}: SSD, cm`) })}</td>
    <td class="v" data-cap="${esc(L('Ø экв., см', 'Eq. Ø, cm'))}" data-live="kvapp-d-${val(a.id)}">${Number.isFinite(d) ? fmt(d, 1) : '—'}</td>
    <td class="del"><button type="button" class="link-btn danger" data-del="kvapp:${esc(m.id)}:${esc(a.id)}"${kvAppUsed(j, m.id, a.id) ? ` disabled title="${esc(L('Аппликатор есть в записях журнала', 'The applicator is used in journal records'))}"` : ''}>${esc(L('Удалить', 'Delete'))}</button></td>
  </tr>`;
}

/** Что даёт выбор стандартного аппликатора режима: в дозу он не входит. */
const REF_ROLE = () => L('В расчёт дозы выбор не входит: во вкладке «kV-рентген» стандартный тубус определяется по геометрии сам. Здесь он задаёт строку, которая откроется первой, и линию режима на графиках журнала; при «Сохранить аппарат в Оборудование» ставится по вкладке.', 'The choice does not enter the dose: the kV x-rays tab finds the standard applicator from the geometry itself. Here it sets the row opened first and the mode line on the journal charts; “Save the unit to Equipment” sets it from the tab.');
/** Подсказка у стандартного аппликатора: какой он по TRS-398 Rev.1. */
function kvRefHint(m, x) {
  const c = kvRefCandidates(m, x);
  const byId = new Map(m.applicators.map((a, i) => [a.id, appName(a, i)]));
  const names = c.ids.map((id) => byId.get(id)).join('; ');
  if (c.how === 'low') return L('низкие энергии: референсное поле — как при калибровке камеры (TRS-398 Rev.1, табл. 26 и 27), проверяется во вкладке «kV-рентген»', 'low energy: the reference field is as at the chamber calibration (TRS-398 Rev.1, Tables 26 and 27); checked in the kV x-rays tab');
  if (c.how === 'comparable') return L(`по TRS-398 Rev.1 (табл. 31): ${names} — поле 10 × 10 см, Ø 10 см или сопоставимое`, `by TRS-398 Rev.1 (Table 31): ${names}, a field of 10 × 10 cm, 10 cm in diameter or comparable`);
  if (c.how === 'largest') return L(`по TRS-398 Rev.1 (табл. 31): ${names} — самый большой квадратный или круглый тубус (10 × 10 см нет)`, `by TRS-398 Rev.1 (Table 31): ${names}, the largest square or circular applicator (there is no 10 × 10 cm one)`);
  return L('по TRS-398 Rev.1 (табл. 31): поле 10 × 10 см или Ø 10 см, а если все тубусы меньше — самый большой квадратный или круглый; среди отмеченных такого нет', 'by TRS-398 Rev.1 (Table 31): a field of 10 × 10 cm or 10 cm in diameter, or the largest square or circular applicator if all are smaller; none of the ticked ones is');
}

function kvModeBlock(j, m, x, i, checks) {
  const k = 'kvmode';
  const t = kvMachineModeTitle(x);
  const fid = (path) => fieldId(k, x.id, path);
  const c = kvRefCandidates(m, x);
  const ticked = m.applicators.map((a, n) => [a, n]).filter(([a]) => x.applicators.includes(a.id));
  const refOpts = [['', L('— не выбран —', '— not selected —')], ...ticked.map(([a, n]) => [a.id, `${appName(a, n)}${c.ids.includes(a.id) ? L(' — по Rev.1', ' — by Rev.1') : ''}`])];
  if (x.refApplicator && !x.applicators.includes(x.refApplicator)) {
    const n = m.applicators.findIndex((a) => a.id === x.refApplicator);
    if (n >= 0) refOpts.push([x.refApplicator, L(`${appName(m.applicators[n], n)} — не отмечен у режима`, `${appName(m.applicators[n], n)} — not ticked for the mode`)]);
  }
  // камера режима выбирается в разделе 4 (таблица «Камеры режимов»), здесь — только показывается
  const ch = j.chambers.find((y) => y.id === x.chamberId);
  const chLine = !x.chamberId ? L('не выбрана', 'not selected') : ch ? chamberText(ch) || L('камера без названия', 'unnamed chamber') : L('камеры нет в «Оборудовании»', 'the chamber is not in Equipment');
  const apps = m.applicators.length
    ? m.applicators.map((a, n) => check(k, x.id, `app:${a.id}`, x.applicators.includes(a.id), esc(appName(a, n)))).join('')
    : `<span class="sub">${esc(L('у аппарата пока нет аппликаторов — добавьте их в таблицу выше', 'the unit has no applicators yet: add them to the table above'))}</span>`;
  return `<div class="jkv-mode" data-kvmode="${val(x.id)}">
    <h4 class="sub-h" data-live="kvmode-t-${val(x.id)}">${esc(L(`Режим ${i + 1}`, `Mode ${i + 1}`))}${t ? ` — ${esc(t)}` : ''}</h4>
    <div class="grid">
      ${field(L('Напряжение, кВ', 'Voltage, kV'), input(k, x.id, 'kv', x.kv, { num: true }), { forId: fid('kv') })}
      ${field(L('Ток трубки, мА', 'Tube current, mA'), input(k, x.id, 'ma', x.ma, { num: true }), { forId: fid('ma') })}
      ${field(L('Фильтр', 'Filter'), input(k, x.id, 'filter', x.filter, { placeholder: x.range === 'low' ? L('2 мм Al', '2 mm Al') : L('0,5 мм Cu + 1 мм Al', '0.5 mm Cu + 1 mm Al') }), { forId: fid('filter') })}
      ${field(L('Диапазон', 'Range'), select(k, x.id, 'range', x.range, KV_RANGES_TEXT()), { forId: fid('range'), cls: 'span-2' })}
      ${field(L(`СПО, ${hvlUnit(x.range)}`, `HVL, ${hvlUnit(x.range)}`), input(k, x.id, 'hvl', x.hvl, { num: true }), { forId: fid('hvl'), sub: L('по нему считается k<sub>Q</sub>', 'k<sub>Q</sub> is calculated from it') })}
      ${field(L('СПО', 'HVL'), select(k, x.id, 'hvlSource', x.hvlSource, [['nominal', L('номинальный', 'nominal')], ['measured', L('измерен', 'measured')]]), { forId: fid('hvlSource'), sub: x.hvlSource === 'measured' ? '' : L('из паспорта или приёмки', 'from the datasheet or acceptance') })}
      ${x.hvlSource === 'measured' ? field(L('Дата измерения СПО', 'HVL measurement date'), input(k, x.id, 'hvlDate', x.hvlDate, { type: 'date' }), { forId: fid('hvlDate') }) : ''}
      ${field(L('Обозначение режима', 'Mode label'), input(k, x.id, 'label', x.label, { placeholder: t || L('120 кВ / 10 мА / 2 мм Al', '120 kV / 10 mA / 2 mm Al'), livePh: `kvmode-label-${x.id}` }), { forId: fid('label'), sub: L('пусто — по напряжению, току и фильтру', 'blank: from the voltage, current and filter') })}
      <div class="field span-2"><span class="label">${esc(L('Камера', 'Chamber'))}</span><span class="jkv-ch" data-live="kvmode-ch-${val(x.id)}">${esc(chLine)}</span><span class="sub">${esc(L('выбирается в таблице «Камеры режимов» ниже; электрометр — «Электрометр при калибровке» камеры', 'selected in the Chambers of the modes table below; the electrometer is the “Electrometer at calibration” of the chamber'))}</span></div>
    </div>
    <div class="field"><span class="label">${esc(L('Аппликаторы режима', 'Applicators of the mode'))}</span><div class="jkv-apps" data-live="kvmode-apps-${val(x.id)}">${apps}</div></div>
    <div class="grid">
      ${field(L('Стандартный аппликатор (необязательно)', 'Standard applicator (optional)'), select(k, x.id, 'refApplicator', x.refApplicator, refOpts), { forId: fid('refApplicator'), cls: 'span-2', live: `kvmode-ref-${x.id}`, sub: esc(`${kvRefHint(m, x)}. ${REF_ROLE()}`) })}
      ${notesField(k, x.id, x.notes)}
    </div>
    ${kvMsgs(checks.filter((ch) => ch.modeId === x.id), `kvmode-msgs-${x.id}`)}
    <div class="row-tools"><button type="button" class="link-btn danger" data-del="kvmode:${esc(m.id)}:${esc(x.id)}"${kvModeUsed(j, m.id, x.id) ? ` disabled title="${esc(L('Режим есть в записях журнала', 'The mode is used in journal records'))}"` : ''}>${esc(L('Удалить режим', 'Delete mode'))}</button></div>
  </div>`;
}

/** Отметка в заголовке карточки аппарата kV: сколько ошибок или замечаний. */
function kvChip(checks) {
  const err = checks.filter((c) => c.level === 'error').length;
  const warn = checks.filter((c) => c.level === 'warn').length;
  if (err) return `<span class="chip error">${esc(L(`ошибок: ${err}`, `errors: ${err}`))}</span>`;
  if (warn) return `<span class="chip warn">${esc(L(`замечаний: ${warn}`, `warnings: ${warn}`))}</span>`;
  return '';
}

/** Набор пластин для СПО у аппарата: сколько пластин Al и Cu; вводится на листе «СПО и k_Q» вкладки kV. */
function kvPlatesText(m) {
  const n = (mat) => (m.plates ?? []).filter((p) => p.mat === mat).length;
  const al = n('Al');
  const cu = n('Cu');
  if (!al && !cu) return L('Набора пластин для СПО у аппарата нет: его вводят на листе «СПО и k_Q» вкладки «kV-рентген» и сохраняют сюда вместе с аппаратом.', 'The unit has no HVL plate set: it is entered on the “HVL and k_Q” sheet of the kV x-rays tab and saved here together with the unit.');
  const parts = [al ? `Al — ${al}` : '', cu ? `Cu — ${cu}` : ''].filter(Boolean).join(', ');
  return L(`Набор пластин для СПО: ${parts}. Правится на листе «СПО и k_Q» вкладки «kV-рентген» и подставляется туда вместе с режимами.`, `HVL plate set: ${parts}. It is edited on the “HVL and k_Q” sheet of the kV x-rays tab and filled in there together with the modes.`);
}

function kvMachineCard(j, m) {
  const k = 'machine';
  const checks = kvMachineChecks(m, j);
  const mrecs = machineRecords(j, m.id);
  const hasSessions = mrecs.length > 0;
  return `<div class="jcard jkv" data-card="machine:${esc(m.id)}">
    <div class="jcard-head"><b>${esc(m.name || L('Новый рентгенотерапевтический аппарат', 'New x-ray therapy unit'))}</b><span class="chips">${kvChip(checks)}<span class="chip none">${esc(L('рентгенотерапевтический аппарат', 'x-ray therapy unit'))}</span></span></div>
    <div class="grid">
      ${field(L('Аппарат', 'Machine'), input(k, m.id, 'name', m.name, { placeholder: 'Xstrahl 300' }), { forId: fieldId(k, m.id, 'name') })}
      ${field(L('Заводской №', 'Serial No.'), input(k, m.id, 'serial', m.serial), { forId: fieldId(k, m.id, 'serial') })}
      ${field(L('№ рентгеновской трубки', 'X-ray tube No.'), input(k, m.id, 'tube', m.tube), { forId: fieldId(k, m.id, 'tube'), sub: L('после замены трубки СПО режимов меряют заново', 'after a tube replacement the HVLs of the modes are measured again') })}
      ${notesField(k, m.id, m.notes)}
    </div>
    <h3 class="sub-h">${esc(L('Аппликаторы', 'Applicators'))}</h3>
    ${m.applicators.length
      ? `<div class="table-wrap"><table class="factors jf-table jkv-apps-t">
      <thead><tr><th class="no">№</th><th>${esc(L('Обозначение', 'Label'))}</th><th>${esc(L('Форма', 'Shape'))}</th><th>${esc(L('Размер, см', 'Size, cm'))}</th><th>${esc(L('РИП, см', 'SSD, cm'))}</th><th class="v" title="${esc(L('Диаметр круга той же площади: по нему выбирается референсный аппликатор (TRS-398 Rev.1, табл. 31)', 'Diameter of the circle of the same area: used to choose the reference applicator (TRS-398 Rev.1, Table 31)'))}">${esc(L('Ø экв., см', 'Eq. Ø, cm'))}</th><th class="del"><span class="visually-hidden">${esc(L('Удалить', 'Delete'))}</span></th></tr></thead>
      <tbody>${m.applicators.map((a, i) => kvAppRow(j, m, a, i)).join('')}</tbody></table></div>`
      : `<p class="sub-hint">${esc(L('Аппликаторов пока нет: добавьте все тубусы аппарата, а в режимах отметьте, какие с ними используются.', 'No applicators yet: add all applicators of the unit, then tick in each mode which ones are used with it.'))}</p>`}
    ${kvMsgs(checks.filter((c) => c.appId), `kvapps-msgs-${m.id}`)}
    <div class="row-tools"><button type="button" class="link-btn" data-add-kvapp="${esc(m.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить аппликатор', 'Add an applicator'))}</button></div>
    <h3 class="sub-h">${esc(L('Режимы', 'Modes'))}</h3>
    <div class="row-tools eq-add-row"><button type="button" class="link-btn" data-add-kvmode="${esc(m.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить режим', 'Add a mode'))}</button></div>
    <nav class="kv-pages eq-mtabs eq-modetabs" data-eq-tabs="${val(`kvmode.${m.id}`)}" aria-label="${val(L('Режимы аппарата', 'Modes of the unit'))}"${m.modes.length ? '' : ' hidden'}>${tabsHtml(j, `kvmode.${m.id}`)}</nav>
    <div class="jbeams">${(() => {
      // режим — свой лист (с 0.52.1): виден открытый, остальные — по ярлыкам
      const x = openSheet(j, `kvmode.${m.id}`);
      return x ? kvModeBlock(j, m, x, m.modes.indexOf(x), checks) : `<p class="sub-hint">${esc(L('Режимов пока нет: режим — напряжение, ток, фильтр и СПО со своими аппликаторами; камера режима выбирается в таблице «Камеры режимов» ниже.', 'No modes yet: a mode is a voltage, current, filter and HVL with its own applicators; the chamber of the mode is selected in the Chambers of the modes table below.'))}</p>`;
    })()}</div>
    <div class="jkv-mch" data-kv-mch="${val(m.id)}">${kvModeChambersHtml(j, m)}</div>
    <p class="sub-hint jkv-plates">${richText(kvPlatesText(m))}</p>
    <p class="sub-hint">${esc(L('Новый режим копирует диапазон, камеру и аппликаторы последнего. Во вкладке «kV-рентген» аппарат выбирается на листе «Аппарат и режимы»: отмеченные режимы подставляются с камерой, её kV-сертификатом, электрометром и аппликаторами и там только показываются; измеренный СПО возвращается сюда кнопкой «Сохранить измеренное в Оборудование».', 'A new mode copies the range, chamber and applicators of the last one. In the kV x-rays tab the unit is selected on the Machine and modes sheet: the ticked modes are filled in with the chamber, its kV certificate, the electrometer and the applicators and are only shown there; the measured HVL comes back here with “Save the measured data to Equipment”.'))}</p>
    <div class="row-tools">
      <button type="button" class="link-btn danger" data-del="machine:${esc(m.id)}"${hasSessions ? ` disabled title="${esc(L(`У аппарата есть записи в журнале: ${mrecs.join(', ')}`, `The machine has records in the journal: ${mrecs.join(', ')}`))}"` : ''}>${esc(L('Удалить аппарат', 'Delete machine'))}</button>
    </div>
  </div>`;
}

function machineCard(j, m) {
  if (m.kind === 'kv') return kvMachineCard(j, m);
  if (m.kind === 'brachy') return brachyMachineCard(j, m);
  // тип аппарата задаётся кнопкой добавления и не меняется (с 0.52.3 выбора «Тип» в карточке нет): ускоритель —
  // пучки фотонов и электронов, аппарат ⁶⁰Co — пучки ⁶⁰Co; тип виден в заголовке карточки и на ярлыке
  const k = 'machine';
  const mrecs = machineRecords(j, m.id);
  const hasSessions = mrecs.length > 0;
  const cobalt = m.kind === 'cobalt';
  const has = (kind) => m.beams.some((b) => beamKind(b) === kind);
  // у ускорителя — пучки фотонов и электронов, у аппарата ⁶⁰Co — пучки ⁶⁰Co (установки); чужие пучки видны, если есть
  const linacPart = !cobalt || has('photon') || has('electron');
  const coPart = cobalt || has('cobalt');
  const coBeams = m.beams.filter((b) => beamKind(b) === 'cobalt');
  const coSection = coPart
    ? `<h3 class="sub-h">${esc(L('Пучки ⁶⁰Co', '⁶⁰Co beams'))}</h3>
    <div class="jbeams">${coBeams.map((b) => beamCard(j, m, b)).join('') || `<p class="sub-hint">${esc(L('Пучков пока нет: обычно один — та установка (РИП или РИК), по которой калибруют аппарат.', 'No beams yet: usually one, the setup (SSD or SCD) used to calibrate the unit.'))}</p>`}</div>
    <div class="row-tools">
      <button type="button" class="link-btn" data-add-cobeam="${esc(m.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить пучок ⁶⁰Co', 'Add a ⁶⁰Co beam'))}</button>
    </div>`
    : '';
  return `<div class="jcard" data-card="machine:${esc(m.id)}">
    <div class="jcard-head"><b>${esc(m.name || (cobalt ? L('Новый аппарат ⁶⁰Co', 'New ⁶⁰Co unit') : L('Новый ускоритель', 'New linac')))}</b><span class="chip none">${esc(cobalt ? L('аппарат ⁶⁰Co', '⁶⁰Co unit') : L('ускоритель', 'linac'))}</span></div>
    <div class="grid">
      ${field(L('Аппарат', 'Machine'), input(k, m.id, 'name', m.name, { placeholder: cobalt ? L('Тератрон', 'Theratron') : 'Elekta Versa HD' }), { forId: fieldId(k, m.id, 'name') })}
      ${field(L('Заводской №', 'Serial No.'), input(k, m.id, 'serial', m.serial), { forId: fieldId(k, m.id, 'serial') })}
      ${notesField(k, m.id, m.notes)}
    </div>
    ${cobalt ? coSection : ''}
    ${linacPart ? `<h3 class="sub-h">${esc(L('Пучки фотонов', 'Photon beams'))}</h3>
    ${calGeoBlock(m, 'photon')}
    <div class="jbeams">${m.beams.filter((b) => beamKind(b) === 'photon').map((b) => beamCard(j, m, b)).join('') || `<p class="sub-hint">${esc(L('Пучков фотонов пока нет.', 'No photon beams yet.'))}</p>`}</div>
    <div class="row-tools">
      <button type="button" class="link-btn" data-add-beam="${esc(m.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить пучок фотонов', 'Add a photon beam'))}</button>
    </div>
    <h3 class="sub-h">${esc(L('Пучки электронов', 'Electron beams'))}</h3>
    ${calGeoBlock(m, 'electron')}
    <div class="jbeams">${m.beams.filter((b) => beamKind(b) === 'electron').map((b) => beamCard(j, m, b)).join('') || `<p class="sub-hint">${esc(L('Пучков электронов пока нет.', 'No electron beams yet.'))}</p>`}</div>
    <div class="row-tools">
      <button type="button" class="link-btn" data-add-ebeam="${esc(m.id)}"><span aria-hidden="true">+</span> ${esc(L('Добавить пучок электронов', 'Add an electron beam'))}</button>
    </div>` : ''}
    ${cobalt ? '' : coSection}
    <div class="row-tools">
      <button type="button" class="link-btn danger" data-del="machine:${esc(m.id)}"${hasSessions ? ` disabled title="${esc(L(`У аппарата есть записи в журнале: ${mrecs.join(', ')}`, `The machine has records in the journal: ${mrecs.join(', ')}`))}"` : ''}>${esc(L('Удалить аппарат', 'Delete machine'))}</button>
    </div>
  </div>`;
}

// ------------------------------------------------------------ «Мои камеры» → журнал
// Свои камеры, сохранённые на вкладках «МВ фотоны» и «⁶⁰Co» («Сохранить в «Мои камеры»»), живут только в этом браузере.
// Кнопка переносит в журнал те, которых там ещё нет (по названию): журнал — файл, его видят все в отделении.
/** Кнопка «Перенести «Мои камеры» в журнал» — только если есть что переносить. */
export function renderMyChambersTool() {
  const box = $('#eq-mine');
  if (!box) return;
  const n = myChambersToJournal(getJournal(), getMyChambers()).added.length;
  box.innerHTML = n
    ? `<button type="button" class="link-btn" id="eq-import-mine">${esc(L(`Перенести «Мои камеры» в журнал (${n})`, `Copy “My chambers” to the journal (${n})`))}</button>`
    : '';
}
function importMine() {
  let added = [];
  updateJournal((j) => {
    const res = myChambersToJournal(j, getMyChambers());
    added = res.added;
    return res.journal;
  }, 'equipment');
  setStatus(
    added.length
      ? L(
          `В журнал перенесены камеры из «Моих камер»: ${added.join(', ')}. Укажите у них номер, калибровочный коэффициент и даты калибровки и сохраните журнал в файл.`,
          `Chambers copied from “My chambers” to the journal: ${added.join(', ')}. Enter their serial numbers, calibration coefficients and calibration dates and save the journal to the file.`,
        )
      : L('Все «Мои камеры» уже есть в журнале.', 'All “My chambers” are already in the journal.'),
  );
}

// ------------------------------------------------------------ листы: аппараты, электрометры, камеры
// С 0.52.0 каждый аппарат, электрометр и камера — свой лист в своём разделе (ярлыки, как листы вкладки «kV-рентген»):
// видна одна карточка, а не все подряд. Кнопки добавления — над ярлыками. Открытые листы помнятся в этом браузере.
const SHEET_KEY = 'reference-dosimetry.equipment.sheets';
const cur = (() => {
  try {
    const o = JSON.parse(localStorage.getItem(SHEET_KEY) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
})();
/** Записи раздела: аппараты, электрометры, камеры или режимы аппарата kV. */
// режимы аппарата kV (с 0.52.1) — вид «kvmode.<id аппарата>»: у каждого аппарата свой открытый режим
/** Списанные камеры и электрометры (с 0.68.0) — в конце ряда ярлыков. */
const retiredLast = (list) => [...list.filter((x) => !isRetired(x)), ...list.filter(isRetired)];
const sheetList = (j, kind) => (kind === 'machine' ? j.machines : kind === 'chamber' ? retiredLast(j.chambers) : kind === 'electrometer' ? retiredLast(j.electrometers) : kind.startsWith('kvmode.') ? j.machines.find((m) => `kvmode.${m.id}` === kind)?.modes ?? [] : []);
/** Открытая запись раздела: выбранная, иначе первая. */
function openSheet(j, kind) {
  const list = sheetList(j, kind);
  return list.find((x) => x.id === cur[kind]) ?? list[0] ?? null;
}
function setSheet(kind, id) {
  cur[kind] = id || '';
  try {
    localStorage.setItem(SHEET_KEY, JSON.stringify(cur));
  } catch {
    /* хранилище недоступно */
  }
}
/** Вид аппарата для ярлыка. */
const machineKindText = (m) => (m.kind === 'kv' ? L('рентгенотерапевтический', 'x-ray therapy') : m.kind === 'brachy' ? L('афтерлоадер', 'afterloader') : m.kind === 'cobalt' ? '⁶⁰Co' : L('ускоритель', 'linac'));
/** Отметка на ярлыке по сроку калибровки: прошёл — ошибка, подходит — внимание (как отметка срока в карточке). */
function dueState(due) {
  const st = dueStatus(due, today()).status;
  return st === 'overdue' ? 'error' : st === 'soon' ? 'warn' : '';
}
/** Ярлык записи: подпись, подпись мелко и отметка (done / warn / error / пусто — кружок). */
function sheetTab(j, kind, x) {
  if (kind.startsWith('kvmode.')) {
    const m = j.machines.find((y) => `kvmode.${y.id}` === kind);
    const i = m.modes.indexOf(x);
    const checks = kvMachineChecks(m, j).filter((c) => c.modeId === x.id);
    const st = checks.some((c) => c.level === 'error') ? 'error' : checks.some((c) => c.level === 'warn') ? 'warn' : 'done';
    const t = kvMachineModeTitle(x);
    return { name: L(`Режим ${i + 1}`, `Mode ${i + 1}`), small: t, st, title: checks.filter((c) => c.level !== 'info').map((c) => plainSymbols(c.short).replace(/<\/?(?:sub|sup|b|i)>/g, '')).join('; ') };
  }
  if (kind === 'machine') {
    let st = x.beams.length ? 'done' : '';
    let n = x.beams.length;
    let w = countWord(n, [L('пучок', 'beam'), L('пучка', 'beams'), L('пучков', 'beams')], ['beam', 'beams']);
    if (x.kind === 'kv') {
      const checks = kvMachineChecks(x, j);
      st = checks.some((c) => c.level === 'error') ? 'error' : checks.some((c) => c.level === 'warn') ? 'warn' : x.modes.length ? 'done' : '';
      n = x.modes.length;
      w = countWord(n, [L('режим', 'mode'), L('режима', 'modes'), L('режимов', 'modes')], ['mode', 'modes']);
    }
    if (x.kind === 'brachy') {
      st = sourceOn(x, today()) ? 'done' : '';
      n = x.sources.length;
      w = countWord(n, [L('источник', 'source'), L('источника', 'sources'), L('источников', 'sources')], ['source', 'sources']);
    }
    const name = x.name || (x.kind === 'kv' ? L('Новый рентгенотерапевтический аппарат', 'New x-ray therapy unit') : x.kind === 'brachy' ? L('Новый афтерлоадер', 'New afterloader') : x.kind === 'cobalt' ? L('Новый аппарат ⁶⁰Co', 'New ⁶⁰Co unit') : L('Новый ускоритель', 'New linac'));
    return { name, small: machineKindText(x), st, title: `${machineKindText(x)}; ${n} ${w}` };
  }
  const chamber = kind === 'chamber';
  if (isRetired(x)) {
    const nm = chamber ? chamberText(x) || L('Камера', 'Chamber') : electrometerText(x) || L('Электрометр', 'Electrometer');
    const r = chamber ? L('списана', 'retired') : L('списан', 'retired');
    return { name: nm, small: r, st: 'retired', title: `${r} ${fmtDate(x.retired)}` };
  }
  const miss = chamber ? chamberMissing(x, chamberUses(j, x.id), 'trs') : electrometerMissing(x);
  // у камеры сроков два (свидетельство для МВ и ⁶⁰Co и kV-сертификат, с 0.53.0): отметка — по худшему
  const dues = chamber ? chamberDueDates(x, j).map((d) => dueState(d.dueDate)) : [dueState(x.dueDate)];
  const due = dues.includes('error') ? 'error' : dues.includes('warn') ? 'warn' : '';
  const st = due || (miss.length ? 'warn' : 'done');
  // модель ещё не выбрана — «Новая камера» («Новый электрометр»), а не «—» и не «электрометр»
  const blank = chamber ? isBlank(x.form?.ch_model) && isBlank(x.form?.ch_serial) : isBlank(x.form?.el_model) && isBlank(x.form?.el_serial);
  const name = blank ? (chamber ? L('Новая камера', 'New chamber') : L('Новый электрометр', 'New electrometer')) : chamber ? chamberText(x) : electrometerText(x);
  const title = [
    due === 'error' ? L('срок калибровки прошёл', 'calibration overdue') : due === 'warn' ? L('срок калибровки подходит', 'calibration due soon') : '',
    miss.length ? plainSymbols(L(`не заполнено: ${miss.join(', ')}`, `missing: ${miss.join(', ')}`)).replace(/<\/?(?:sub|sup|b|i)>/g, '') : '',
  ].filter(Boolean).join('; ');
  return { name, small: '', st, title };
}
const TABS_BOX = { machine: '#eq-mtabs', electrometer: '#eq-etabs', chamber: '#eq-ctabs' };
/** Разметка ярлыков раздела kind. */
function tabsHtml(j, kind) {
  const open = openSheet(j, kind);
  return sheetList(j, kind).map((x) => {
    const t = sheetTab(j, kind, x);
    return `<a href="#equipment" data-eq-sheet="${val(kind)}" data-eq-id="${val(x.id)}"${x.id === open?.id ? ' aria-current="page"' : ''}${t.st ? ` data-state="${t.st}"` : ''}${t.title ? ` title="${val(t.title)}"` : ''}>${esc(t.name)}${t.small ? ` <small>${esc(t.small)}</small>` : ''}</a>`;
  }).join('');
}
/** Ряд ярлыков раздела kind на странице: у аппаратов, электрометров и камер — свой id, у режимов — в карточке аппарата. */
const tabsNav = (kind) => (TABS_BOX[kind] ? $(TABS_BOX[kind]) : ROOT().querySelector(`[data-eq-tabs="${CSS.escape(kind)}"]`));
/** Ярлыки раздела (без перерисовки карточки — по вводу названия). */
function renderTabs(kind, j = getJournal()) {
  const nav = tabsNav(kind);
  if (!nav) return;
  const list = sheetList(j, kind);
  nav.hidden = !list.length;
  const html = tabsHtml(j, kind);
  // тот же набор ярлыков — правятся на месте: ярлык, на который уже нажали (ввод названия закончился по «change»),
  // остаётся тем же элементом, и нажатие доходит
  const old = [...nav.children];
  if (old.length === list.length && old.every((a, i) => a.dataset.eqId === list[i].id)) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    old.forEach((a, i) => {
      const b = tmp.children[i];
      for (const name of ['aria-current', 'data-state', 'title']) {
        if (b.hasAttribute(name)) a.setAttribute(name, b.getAttribute(name));
        else a.removeAttribute(name);
      }
      if (a.innerHTML !== b.innerHTML) a.innerHTML = b.innerHTML;
    });
  } else nav.innerHTML = html;
  tabsResize?.observe(nav);
  centerTab(nav);
}
/** На телефоне ряд ярлыков прокручивается вбок: открытый лист — в видимой части ряда. */
function centerTab(nav) {
  const a = nav.querySelector('[aria-current="page"]');
  if (a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, a.offsetLeft - nav.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2);
}
// вкладка, открытая после отрисовки (скрытый ряд ширины не имеет), и поворот экрана: ряд — к открытому листу
const tabsResize = typeof ResizeObserver === 'function' ? new ResizeObserver((list) => list.forEach((e) => centerTab(e.target))) : null;
function renderAllTabs(j = getJournal()) {
  for (const kind of Object.keys(TABS_BOX)) renderTabs(kind, j);
  // режимы открытого аппарата kV
  const m = openSheet(j, 'machine');
  if (m?.kind === 'kv') renderTabs(`kvmode.${m.id}`, j);
}

// ------------------------------------------------------------ отрисовка
/**
 * «Камеры режимов» (раздел 4, с 0.50.0): у каждого режима рентгенотерапевтических аппаратов — своя камера; электрометр —
 * «Электрометр при калибровке» камеры (иначе последний электрометр режима во вкладке). Средним энергиям плоскопараллельная
 * камера не предлагается (TRS-398 Rev.1, разд. 9.2.1); уже выбранная остаётся с пометкой. Камеры, не отмеченные для
 * kV-рентгена, — отдельной группой: при выборе отметка ставится сама.
 */
function kvModeChambersHtml(j, machine) {
  const ms = [machine].filter((m) => m && m.kind === 'kv' && m.modes.length);
  if (!ms.length) return '';
  const chName = (ch) => chamberText(ch) || L('камера без названия', 'unnamed chamber');
  const opt = (v, t, cur) => `<option value="${val(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const row = (m, x, i) => {
    const t = kvMachineModeTitle(x);
    const cur = x.chamberId;
    const fits = j.chambers.filter((ch) => !isBlank(ch.form?.ch_model) && !isRetired(ch) && kvChamberFitsRange(ch, x.range));
    const mine = fits.filter((ch) => chamberUse(ch, j).kv);
    const other = fits.filter((ch) => !chamberUse(ch, j).kv);
    const ch = j.chambers.find((y) => y.id === cur);
    const extra = cur && !fits.includes(ch)
      ? opt(cur, ch && isRetired(ch) ? L(`${chName(ch)} — списана`, `${chName(ch)}: retired`) : ch ? L(`${chName(ch)} — не для средних энергий`, `${chName(ch)}: not for medium energies`) : L('— камеры нет в «Оборудовании» —', '— the chamber is not in Equipment —'), cur)
      : '';
    const sel = `<select ${bind('kvmode', x.id, 'chamberId')} aria-label="${val(L(`Камера: ${m.name || 'аппарат'}, режим ${i + 1}`, `Chamber: ${m.name || 'unit'}, mode ${i + 1}`))}">${opt('', L('— не выбрана —', '— not selected —'), cur)}${mine.map((c) => opt(c.id, chName(c), cur)).join('')}${other.length ? `<optgroup label="${val(L('другие камеры — будут отмечены для kV-рентгена', 'other chambers: will be ticked for kV x-rays'))}">${other.map((c) => opt(c.id, chName(c), cur)).join('')}</optgroup>` : ''}${extra}</select>`;
    const e = kvModeElectrometer(j, x);
    const elText = e.el
      ? `${esc(electrometerText(e.el) || L('электрометр без названия', 'unnamed electrometer'))}<span class="sub">${esc(e.src === 'cal' ? L('при калибровке камеры', 'at the chamber calibration') : L('последний во вкладке: у камеры не указан электрометр при калибровке', 'the last one in the tab: the chamber has no electrometer at calibration'))}</span>`
      : `—<span class="sub">${esc(ch ? L('укажите «Электрометр при калибровке» у камеры или введите электрометр во вкладке', 'enter the “Electrometer at calibration” of the chamber or the electrometer in the tab') : '')}</span>`;
    const certText = !ch ? '—' : hasKvCert(ch.kv) ? esc(L('есть', 'entered')) : `<span class="warn-t">${esc(L('нет — введите в карточке камеры', 'none: enter it in the chamber card'))}</span>`;
    const bad = ch && !kvChamberFitsRange(ch, x.range) ? `<span class="sub error-t">${esc(L('плоскопараллельная камера не для средних энергий (TRS-398 Rev.1, разд. 9.2.1)', 'a plane-parallel chamber is not for medium energies (TRS-398 Rev.1, Sec. 9.2.1)'))}</span>` : '';
    return `<tr><td data-cap="${esc(L('Режим', 'Mode'))}">${esc(L(`${i + 1}`, `${i + 1}`))}${t ? ` — ${esc(t)}` : ''}<span class="sub">${esc(x.range === 'medium' ? L('средние энергии', 'medium energy') : L('низкие энергии', 'low energy'))}</span></td><td data-cap="${esc(L('Камера', 'Chamber'))}">${sel}${bad}</td><td data-cap="${esc(L('Электрометр', 'Electrometer'))}">${elText}</td><td data-cap="${esc(L('kV-сертификат', 'kV certificate'))}">${certText}</td></tr>`;
  };
  const hid = `eq-kv-modes-h-${val(machine.id)}`;
  return `<h3 class="sub-h" id="${hid}">${esc(L('Камеры режимов', 'Chambers of the modes'))}</h3>
    <p class="sub-hint">${esc(L('Камера каждого режима аппарата. Её kV-сертификат вводится в разделе 4 «Камеры» (карточка камеры, ярлык «kV-рентген»), электрометр — «Электрометр при калибровке» камеры; во вкладке «kV-рентген» электрометр можно заменить на день измерений.', 'The chamber of each mode of the unit. Its kV certificate is entered in section 4, Chambers (the chamber card, the kV x-rays tab), the electrometer is the “Electrometer at calibration” of the chamber; in the kV x-rays tab the electrometer can be replaced for the day of measurement.'))}</p>
    <div class="table-wrap"><table class="factors jf-table jkv-mch-t" aria-labelledby="${hid}">
      <thead><tr><th>${esc(L('Режим', 'Mode'))}</th><th>${esc(L('Камера', 'Chamber'))}</th><th>${esc(L('Электрометр', 'Electrometer'))}</th><th>${esc(L('kV-сертификат', 'kV certificate'))}</th></tr></thead>
      <tbody>${ms.map((m) => m.modes.map((x, i) => row(m, x, i)).join('')).join('')}</tbody></table></div>`;
}

// ------------------------------------------------------------ сотрудники отделения (раздел 1, с 0.56.0)

/** Строки «Сотрудники»: пустой список — одна пустая строка (она в журнал не пишется, пока не введено ФИО). */
function renderStaffList(j) {
  const box = $('#eq-staff-list');
  const list = j.staff?.length ? j.staff : [{ ...STAFF_DEFAULTS }];
  box.innerHTML = list
    .map((x, i) => `<div class="staff-row"><input type="text" id="eq_staff_${i}" data-staff="${esc(x.id)}" aria-label="${esc(L(`Сотрудник ${i + 1}`, `Staff member ${i + 1}`))}" value="${esc(x.name)}" placeholder="${esc(L('Фамилия И. О.', 'Surname, initials'))}">${
      x.id ? `<button type="button" class="icon-btn staff-remove" data-staff-del="${esc(x.id)}" aria-label="${esc(L(`Убрать сотрудника ${i + 1}`, `Remove staff member ${i + 1}`))}" title="${esc(L('Убрать из списка', 'Remove from the list'))}">−</button>` : ''
    }</div>`)
    .join('');
}

function onStaffInput(e) {
  const el = e.target.closest('[data-staff]');
  if (!el) return;
  const id = el.dataset.staff;
  if (id) {
    updateJournal((j) => ({ ...j, staff: j.staff.map((x) => (x.id === id ? { ...x, name: el.value } : x)) }), 'equipment:input');
    return;
  }
  // первое ФИО в пустой строке — новый сотрудник; строка получает id и кнопку «−» без перерисовки поля
  if (!el.value.trim()) return;
  const x = { ...STAFF_DEFAULTS, id: uid('st'), name: el.value };
  el.dataset.staff = x.id;
  updateJournal((j) => ({ ...j, staff: [...(j.staff || []), x] }), 'equipment:input');
  const i = Number(el.id.replace('eq_staff_', '')) + 1;
  el.insertAdjacentHTML('afterend', `<button type="button" class="icon-btn staff-remove" data-staff-del="${esc(x.id)}" aria-label="${esc(L(`Убрать сотрудника ${i}`, `Remove staff member ${i}`))}" title="${esc(L('Убрать из списка', 'Remove from the list'))}">−</button>`);
}

function onStaffClick(e) {
  const del = e.target.closest('[data-staff-del]');
  if (!del) return;
  const id = del.dataset.staffDel;
  updateJournal((j) => ({ ...j, staff: (j.staff || []).filter((x) => x.id !== id) }), 'equipment');
}

function addStaffRow() {
  const j = getJournal();
  // пустая строка уже есть — в неё
  const empty = [...$('#eq-staff-list').querySelectorAll('[data-staff]')].find((x) => !x.value.trim());
  if (empty) return empty.focus();
  renderStaffList({ ...j, staff: [...(j.staff || []), { ...STAFF_DEFAULTS }] });
  [...$('#eq-staff-list').querySelectorAll('input')].at(-1)?.focus();
}

function render() {
  const j = getJournal();
  $('#eq_institution').value = j.institution || '';
  $('#eq_department').value = j.department || '';
  renderStaffList(j);
  const ch = openSheet(j, 'chamber');
  $('#eq-chambers').innerHTML = ch ? chamberCard(ch, j) : `<p class="sub-hint">${esc(L('Камер пока нет.', 'No chambers yet.'))}</p>`;
  const el = openSheet(j, 'electrometer');
  $('#eq-electrometers').innerHTML = el ? electrometerCard(el) : `<p class="sub-hint">${esc(L('Электрометров пока нет.', 'No electrometers yet.'))}</p>`;
  for (const m of j.machines) for (const kind of Object.keys(CAL_GEO_KEYS)) geoSeen.set(`${m.id}|${kind}`, calGeoKey(kind, machineCalGeo(m, kind)));
  const m = openSheet(j, 'machine');
  $('#eq-machines').innerHTML = m ? machineCard(j, m) : `<p class="sub-hint">${esc(L('Аппаратов пока нет: добавьте ускоритель, аппарат ⁶⁰Co или рентгенотерапевтический аппарат кнопками выше.', 'No machines yet: add a linac, a ⁶⁰Co unit or an x-ray therapy unit with the buttons above.'))}</p>`;
  // после карточки аппарата: ряд ярлыков режимов — в ней
  renderAllTabs(j);
  for (const btn of ROOT().querySelectorAll('[data-del]')) {
    if (btn.disabled) continue;
    armButton(btn, btn.textContent, () => L('Нажмите ещё раз, чтобы удалить', 'Click again to delete'), () => remove(btn.dataset.del));
  }
  // сертификаты камеры (с 0.53.0): «Новый сертификат», «Сделать действующим», «Удалить» — со вторым нажатием
  for (const btn of ROOT().querySelectorAll('[data-cert-act]')) {
    if (btn.disabled) continue;
    const act = btn.dataset.certAct;
    const armed = act === 'new'
      ? () => L('Нажмите ещё раз: действующий уйдёт в историю', 'Click again: the current one goes to the history')
      : act === 'restore'
        ? () => L('Нажмите ещё раз: этот станет действующим', 'Click again: this one becomes current')
        : () => L('Нажмите ещё раз, чтобы удалить', 'Click again to delete');
    armButton(btn, btn.textContent, armed, () => certAction(btn.dataset.certAct, btn.dataset.certKind, btn.dataset.certCh, btn.dataset.certH));
  }
  renderMyChambersTool();
  localizeDecimals(ROOT());
  fitNotes();
  renderReadout();
  notifyUpdate(ROOT());
}

/** Электрометр при калибровке свидетельства kind камеры c текстом (для истории: электрометр могут потом удалить). */
function certElText(j, c, kind) {
  const id = certMeta(c, kind).calEl;
  const e = id ? j.electrometers.find((x) => x.id === id) : null;
  // электрометр свидетельства, восстановленного из истории, которого в «Оборудовании» уже нет, — текстом
  return e ? electrometerText(e) : id ? '' : String(c.certElText?.[kind] ?? '');
}

/** Действие с сертификатом камеры: 'new' — действующий в историю, 'restore' — запись истории h действующей, 'del' — убрать h. */
function certAction(act, kind, chId, h) {
  // род: «kV-сертификат» — мужской, «Свидетельство для МВ и ⁶⁰Co» — средний
  const kv = kind === 'kv';
  const what = kv ? L('kV-сертификат', 'The kV certificate') : L('Свидетельство для МВ и ⁶⁰Co', 'The MV and ⁶⁰Co certificate');
  let done = '';
  // проверки до изменения журнала: пустое свидетельство или без даты калибровки в историю не переносится
  const c0 = getJournal().chambers.find((x) => x.id === chId);
  if (!c0) return;
  if (act === 'new' && !certFilled(c0, kind)) {
    setStatus(kv
      ? L('kV-сертификат пустой (нет ни коэффициента, ни №, ни даты) — переносить в историю нечего: введите сведения нового прямо в поля.', 'The kV certificate is empty (no coefficient, No. or date): there is nothing to move to the history; enter the new one directly in the fields.')
      : L('Свидетельство для МВ и ⁶⁰Co пустое (нет ни коэффициента, ни №, ни даты) — переносить в историю нечего: введите сведения нового прямо в поля.', 'The MV and ⁶⁰Co certificate is empty (no coefficient, No. or date): there is nothing to move to the history; enter the new one directly in the fields.'));
    return;
  }
  if (act === 'new' && !isIsoDate(certMeta(c0, kind).calDate)) {
    setStatus(kv
      ? L('Сначала укажите дату калибровки действующего kV-сертификата: без неё по истории его не найти, и измерениям прошлых дат подставлялся бы новый.', 'First enter the calibration date of the current kV certificate: without it, it cannot be found in the history, and measurements of earlier dates would get the new one.')
      : L('Сначала укажите дату калибровки действующего свидетельства для МВ и ⁶⁰Co: без неё по истории его не найти, и измерениям прошлых дат подставлялось бы новое.', 'First enter the calibration date of the current MV and ⁶⁰Co certificate: without it, it cannot be found in the history, and measurements of earlier dates would get the new one.'));
    return;
  }
  if (act === 'del' && !(c0.certHistory || []).some((x) => x?.id === h)) return;
  updateJournal((j) => {
    const i = j.chambers.findIndex((x) => x.id === chId);
    if (i < 0) return j;
    const c = j.chambers[i];
    let out = null;
    if (act === 'new') {
      const was = certText(certMeta(c, kind));
      out = archiveCert(c, kind, { id: uid('cert'), today: today(), elText: certElText(j, c, kind) });
      // электрометр прежнего текстом (см. «Сделать действующим») — у нового свой
      if (out.certElText) out.certElText = { ...out.certElText, [kind]: '' };
      done = L(`${what}${was ? ` (${was})` : ''} ${kv ? 'перенесён' : 'перенесено'} в историю камеры. Введите сведения и коэффициенты нового; обязательно — дату калибровки: по ней измерениям прошлых дат подставляется ${kv ? 'прежний' : 'прежнее'}.`, `${what}${was ? ` (${was})` : ''} has been moved to the chamber history. Enter the details and coefficients of the new one, including the calibration date: by it, measurements of earlier dates get the previous one.`);
    } else if (act === 'restore') {
      const hist = certHistory(c, kind).find((x) => x.id === h);
      const elText = certElText(j, c, kind);
      out = restoreCert(c, h, { newId: uid('cert'), today: today(), elText });
      // электрометра истории в «Оборудовании» больше нет — поле «Электрометр при калибровке» пустое
      // его название текстом остаётся (certElText) — при следующей замене оно уйдёт в историю вместе со свидетельством
      if (out && hist?.meta.calEl && !j.electrometers.some((e) => e.id === hist.meta.calEl)) {
        if (kind === 'kv') out.kvCal.calEl = '';
        else out.calEl = '';
      }
      if (out) out.certElText = { ...(out.certElText || {}), [kind]: out && hist && !j.electrometers.some((e) => e.id === hist.meta.calEl) ? hist.elText : '' };
      done = out ? L(`${what} из истории ${kv ? 'стал действующим' : 'стало действующим'}${hist ? ` (${certText(hist.meta) || '—'})` : ''}; ${kv ? 'прежний действующий' : 'прежнее действующее'} — в истории.`, `${what} from the history is now current${hist ? ` (${certText(hist.meta) || '—'})` : ''}; the previous current one is in the history.`) : '';
    } else if (act === 'del') {
      out = removeCert(c, h);
      done = L('Запись истории сертификатов удалена.', 'The certificate history entry has been deleted.');
    }
    if (!out) return j;
    j.chambers[i] = out;
    return j;
  }, 'equipment');
  if (done) setStatus(`${done} ${L('Сохраните журнал в файл.', 'Save the journal to the file.')}`);
}

/** «(из них списано 1)» для сводки. */
const offText = (list) => {
  const n = list.filter(isRetired).length;
  return n ? L(` (из них списано ${n})`, ` (${n} retired)`) : '';
};
function renderReadout() {
  const j = getJournal();
  const beams = j.machines.reduce((s, m) => s + m.beams.length, 0);
  const due = equipmentDue(j, today());
  const wMachines = countWord(j.machines.length, [L('аппарат', 'machine'), L('аппарата', 'machines'), L('аппаратов', 'machines')], ['machine', 'machines']);
  const wBeams = countWord(beams, [L('пучок', 'beam'), L('пучка', 'beams'), L('пучков', 'beams')], ['beam', 'beams']);
  const kvModes = j.machines.reduce((s, m) => s + (m.kind === 'kv' ? m.modes.length : 0), 0);
  const kvText = j.machines.some((m) => m.kind === 'kv') ? L(`; режимов рентгенотерапевтических аппаратов: ${kvModes}`, `; x-ray therapy modes: ${kvModes}`) : '';
  $('#eq-result').innerHTML = `<div class="dose-row"><div class="dose-big">${j.machines.length}<small>${esc(wMachines)} · ${beams} ${esc(wBeams)}</small></div>
    <div class="secondary">${esc(L(`камер: ${j.chambers.length}${offText(j.chambers)}; электрометров: ${j.electrometers.length}${offText(j.electrometers)}; записей в журнале: ${j.sessions.length + (j.kvRecords?.length ?? 0) + (j.brachyRecords?.length ?? 0)}`, `chambers: ${j.chambers.length}${offText(j.chambers)}; electrometers: ${j.electrometers.length}${offText(j.electrometers)}; records in the journal: ${j.sessions.length + (j.kvRecords?.length ?? 0) + (j.brachyRecords?.length ?? 0)}`) + kvText)}</div></div>`;
  const msgs = [];
  for (const d of due) {
    msgs.push(`<li class="${d.status === 'overdue' ? 'warn' : 'info'}"><span class="lvl">${esc(d.status === 'overdue' ? L('Срок калибровки прошёл', 'Calibration overdue') : L('Срок калибровки подходит', 'Calibration due soon'))}</span><span>${esc(`${d.text}: ${d.status === 'overdue' ? L(`до ${fmtDate(d.dueDate)}`, `until ${fmtDate(d.dueDate)}`) : L(`до ${fmtDate(d.dueDate)}, осталось ${d.days} дн.`, `until ${fmtDate(d.dueDate)}, ${d.days} days left`)}`)}</span></li>`);
  }
  const noDue = equipmentNoDue(j);
  if (noDue.length) msgs.push(`<li class="info"><span class="lvl">${esc(L('Срок калибровки не задан', 'No calibration due date'))}</span><span>${esc(L(`${noDue.map((x) => x.text || (x.kind === 'chamber' ? 'камера' : 'электрометр')).join('; ')}: укажите «Действует до» в «Оборудовании», иначе напоминания о сроке калибровки не будет.`, `${noDue.map((x) => x.text || x.kind).join('; ')}: enter "Valid until" in Equipment, otherwise there will be no calibration due reminder.`))}</span></li>`);
  const missItem = (who, miss) => `<li class="info"><span class="lvl">${esc(L('Не заполнено', 'Missing'))}</span><span>${esc(`${who}: `)}${richText(miss.join(', '))}</span></li>`;
  for (const c of activeOnly(j.chambers)) {
    // «не заполнено» — по TRS-398 Rev.1 (основной протокол); переключателя протокола в «Оборудовании» нет
    const miss = chamberMissing(c, chamberUses(j, c.id), 'trs');
    if (miss.length) msgs.push(missItem(chamberText(c) || L('камера', 'chamber'), miss));
  }
  for (const e of activeOnly(j.electrometers)) {
    const miss = electrometerMissing(e);
    if (miss.length) msgs.push(missItem(electrometerText(e) || L('электрометр', 'electrometer'), miss));
  }
  // рентгенотерапевтические аппараты: ошибки и замечания по аппликаторам и режимам — одной строкой на аппарат
  for (const m of j.machines.filter((x) => x.kind === 'kv')) {
    const list = kvMachineChecks(m, j).filter((c) => c.level !== 'info');
    if (!list.length) continue;
    const err = list.some((c) => c.level === 'error');
    // «режим 1 (…): камера не выбрана, СПО не введён; аппликатор 2: …»
    const groups = new Map();
    for (const c of list) {
      const who = c.text.slice(0, c.text.length - c.short.length - 2);
      groups.set(who, [...(groups.get(who) || []), c.short]);
    }
    const text = [...groups].map(([who, items]) => `${who}: ${items.join(', ')}`).join('; ');
    msgs.push(`<li class="${err ? 'error' : 'warn'}"><span class="lvl">${esc(m.name || L('Рентгенотерапевтический аппарат', 'X-ray therapy unit'))}</span><span>${richText(text)}</span></li>`);
  }
  $('#eq-messages').innerHTML = msgs.join('') || `<li class="info"><span class="lvl">${esc(L('Всё в порядке', 'All clear'))}</span><span>${esc(L('Сроки калибровки («Действует до») заданы у всех камер и электрометров, ни один не истёк и не истекает в ближайшие 30 дней. У камер и электрометров заполнено всё нужное для расчёта.', 'Calibration due dates ("Valid until") are set for all chambers and electrometers; none has expired or expires within the next 30 days. Chambers and electrometers have everything the calculation needs.'))}</span></li>`;
}

// ------------------------------------------------------------ связь с вкладкой «МВ фотоны» и сеансом
/** «Сохранить в журнал» на вкладке: настройки пучка — в журнал (камера и электрометр журнала не меняются). Возвращает текст состояния. */
export function saveBeamFromTab(target, form, title = '') {
  if (!target?.beamId) return '';
  let geoOwn = false;
  updateJournal((j) => {
    const res = saveBeamSettings(j, target.machineId, target.beamId, form, ['electron', 'cobalt'].includes(target.kind) ? target.kind : 'photon');
    geoOwn = !!res.geoOwn;
    return res.journal;
  }, 'equipment');
  return L(`Настройки пучка «${title}» сохранены в журнал (камера и электрометр журнала не менялись). Сохраните журнал в файл.`, `Beam settings "${title}" saved to the journal (the journal chamber and electrometer were not changed). Save the journal to the file.`) + (geoOwn ? ` ${GEO_OWN_TEXT()}` : '');
}

/** Открыть карточку пучка и прокрутить к ней. */
export function revealBeam(beamId) {
  if (!beamId) return;
  const m = getJournal().machines.find((x) => x.beams.some((b) => b.id === beamId));
  if (m) setSheet('machine', m.id);
  render();
  const card = ROOT().querySelector(`[data-card="beam:${CSS.escape(beamId)}"]`);
  card?.scrollIntoView({ block: 'start' });
}

// ------------------------------------------------------------ правка
/** Заголовок карточки после правки поля (без перерисовки списка — иначе пропадёт фокус). */
function updateHead(el) {
  // выбор в таблице «Камеры режимов» (в карточке аппарата kV) перерисовывает всё по «change»: здесь таблицу не трогаем —
  // иначе список заменился бы до «change»
  if (el.closest('[data-kv-mch]')) return;
  const card = el.closest('[data-card]');
  if (!card) return;
  const [kind, id] = card.dataset.card.split(':');
  const j = getJournal();
  const tmp = document.createElement('div');
  if (kind === 'chamber') {
    const c = j.chambers.find((x) => x.id === id);
    if (c) tmp.innerHTML = chamberCard(c);
  } else if (kind === 'electrometer') {
    const x = j.electrometers.find((y) => y.id === id);
    if (x) tmp.innerHTML = electrometerCard(x);
  } else if (kind === 'machine') {
    const m = j.machines.find((y) => y.id === id);
    if (m) tmp.innerHTML = machineCard(j, m);
  } else if (kind === 'beam') {
    const m = j.machines.find((y) => y.beams.some((b) => b.id === id));
    const b = m?.beams.find((y) => y.id === id);
    if (b) tmp.innerHTML = beamCard(j, m, b);
  }
  const fresh = tmp.firstElementChild;
  if (!fresh) return;
  // у пучка — вся строка заголовка: название и отметка «не заполнено»
  const sel = `:scope > ${kind === 'beam' ? 'summary' : '.jcard-head'}`;
  const a = card.querySelector(sel);
  const b = fresh.querySelector(sel);
  if (a && b) a.innerHTML = b.innerHTML;
  copyLive(card, fresh);
  // камеры, электрометры и режимы аппаратов kV связаны: таблица «Камеры режимов» (раздел 4), камера режима и замечания
  // режимов (нет kV-сертификата) обновляются по вводу
  const kvm = j.machines.filter((m) => m.kind === 'kv');
  if (!kvm.length || !(kind === 'chamber' || kind === 'electrometer' || kvm.some((m) => m.id === id))) return;
  const box = ROOT().querySelector('[data-kv-mch]');
  if (box && !box.contains(document.activeElement)) {
    box.innerHTML = kvModeChambersHtml(j, j.machines.find((m) => m.id === box.dataset.kvMch));
    localizeDecimals(box);
  }
  if (kind === 'machine') return;
  for (const m of kvm) {
    const mc = ROOT().querySelector(`[data-card="machine:${CSS.escape(m.id)}"]`);
    tmp.innerHTML = machineCard(j, m);
    if (mc && tmp.firstElementChild) copyLive(mc, tmp.firstElementChild);
  }
}

/** Подписи карточки card, зависящие от вводимых полей, — из её свежей разметки fresh. */
function copyLive(card, fresh) {
  // подписи data-live (у ⁶⁰Co — с чем сравнивается мощность дозы после замены источника; у аппарата kV — заголовки
  // режимов, камера режима, списки аппликаторов, референсный аппликатор и замечания; у камеры — kV-сертификат коротко)
  for (const live of fresh.querySelectorAll('[data-live]')) {
    const cur = card.querySelector(`[data-live="${CSS.escape(live.dataset.live)}"]`);
    if (cur) cur.innerHTML = live.innerHTML;
  }
  // подсказки в полях, зависящие от других полей (у режима kV — обозначение по напряжению, току и фильтру)
  for (const live of fresh.querySelectorAll('[data-live-ph]')) {
    const cur = card.querySelector(`[data-live-ph="${CSS.escape(live.dataset.livePh)}"]`);
    if (cur) cur.placeholder = live.placeholder;
  }
}

/** Записать значение поля в журнал. Списки и подписи полей перерисовываются после выбора в списке или флажка. */
function onInput(e) {
  const el = e.target.closest('[data-bind]');
  if (!el) return;
  // «вид|id|путь»: id из файла журнала может содержать «|» — вид до первой черты, путь после последней
  const b = el.dataset.bind;
  const [kind, id, path] = [b.slice(0, b.indexOf('|')), b.slice(b.indexOf('|') + 1, b.lastIndexOf('|')), b.slice(b.lastIndexOf('|') + 1)];
  const value = el.type === 'checkbox' ? el.checked : kind === 'beam' && path === 'geoOwn' ? el.value === 'own' : el.value;
  updateJournal((j) => {
    const list =
      kind === 'chamber' ? j.chambers
        : kind === 'electrometer' ? j.electrometers
          : kind === 'machine' ? j.machines
            : kind === 'kvapp' ? j.machines.flatMap((m) => m.applicators || [])
              : kind === 'kvmode' ? j.machines.flatMap((m) => m.modes || [])
                : kind === 'brachysrc' ? j.machines.flatMap((m) => m.sources || [])
                  : kind === 'brachyrow' ? j.chambers.flatMap((c) => c.brachy?.rows || [])
                    : j.machines.flatMap((m) => m.beams);
    const obj = list.find((x) => x.id === id);
    if (!obj) return j;
    // флажок аппликатора у режима: «app:<id аппликатора>»; снятый референсный перестаёт быть референсным
    if (kind === 'kvmode' && path.startsWith('app:')) {
      const aid = path.slice(4);
      const m = j.machines.find((x) => (x.modes || []).includes(obj));
      obj.applicators = value ? (m?.applicators || []).map((a) => a.id).filter((x) => x === aid || obj.applicators.includes(x)) : obj.applicators.filter((x) => x !== aid);
      if (!value && obj.refApplicator === aid) obj.refApplicator = '';
      return j;
    }
    // «Применение» камеры: отмеченное в карточке запоминается целиком (до того — по модели и по тому, где мерили)
    if (kind === 'chamber' && path.startsWith('use.')) {
      obj.use = { ...chamberUse(obj, j), [path.slice(4)]: !!value };
      return j;
    }
    // kV-сертификат камеры (с 0.50.0): первый ввод заводит его с полями по умолчанию; столбцы таблицы качеств — одной длины
    if (kind === 'chamber' && path.startsWith('kv.')) {
      if (!obj.kv) obj.kv = kvCertDefaults();
      const cell = /^kv\.(kv_cq_(?:kv|hvl|mat|val))\.(\d+)$/.exec(path);
      if (cell) {
        ensureCertRows(obj.kv, Math.max(certRows(obj.kv), Number(cell[2]) + 1));
        obj.kv[cell[1]][Number(cell[2])] = value;
      } else obj.kv[path.slice(3)] = value;
      return j;
    }
    // камера режима (таблица «Камеры режимов»): камера, у которой применение отмечено без kV, получает отметку kV
    if (kind === 'kvmode' && path === 'chamberId') {
      obj.chamberId = value;
      const ch = j.chambers.find((c) => c.id === value);
      if (ch && chamberUseSet(ch) && !ch.use.kv) ch.use = { ...ch.use, kv: true };
      return j;
    }
    // сертификат колодезной камеры (с 0.75.0): первый ввод заводит его
    if (kind === 'chamber' && path.startsWith('brachy.') && !obj.brachy) obj.brachy = normalizeBrachyCert({});
    // другая модель источника — своё название не нужно; другой нуклид — модель выбирается заново
    if (kind === 'brachysrc' && path === 'nuclide' && obj.nuclide !== value) obj.model = '';
    if (kind === 'brachyrow' && path === 'nuclide' && obj.nuclide !== value) obj.sm0 = '';
    // дата списания не очищается: в работу возвращает кнопка «Вернуть в работу»
    if (path === 'retired' && !value) return j;
    const parts = path.split('.');
    let o = obj;
    for (const p of parts.slice(0, -1)) o = o[p] ??= {};
    o[parts.at(-1)] = value;
    // «FFF» / «БВФ» в названии пучка фотонов ставит отметку сам; у пучка электронов по названию — энергия
    if (kind === 'beam' && path === 'name' && beamKind(obj) === 'photon' && /(^|[^\p{L}])(fff|бвф)([^\p{L}]|$)/iu.test(value)) obj.form.meta_fff = true;
    // другой производитель — модель выбирается заново (у «другого» электрометра своё название сохраняется)
    if (kind === 'chamber' && path === 'maker') {
      const cur = obj.form.ch_model ?? '';
      const keep = value === OTHER_MAKER ? cur === 'OTHER' || cur === 'CUSTOM' || cur === WELL_OTHER : findChamber(cur)?.maker === value || findEChamber(cur)?.maker === value || findKvOnlyChamber(cur)?.maker === value || findWellChamber(cur)?.maker === value;
      if (!keep) obj.form.ch_model = value === OTHER_MAKER ? 'OTHER' : '';
    }
    if (kind === 'electrometer' && path === 'maker') {
      const p = parseElectrometer(obj.form.el_model);
      if (p.maker !== value) obj.form.el_model = value === EL_OTHER || !value ? (p.maker === EL_OTHER ? obj.form.el_model : '') : electrometerName(value, ELECTROMETERS.find((g) => g.maker === value).models[0]);
    }
    if (kind === 'beam' && path === 'name' && beamKind(obj) === 'electron') {
      const e = parseElectronBeam(value).energy;
      if (Number.isFinite(e)) obj.form.e_energy = String(e).replace('.', ',');
    }
    // геометрия калибровки аппарата — в пучки «как у аппарата»; пучок, вернувшийся к «как у аппарата», получает её же
    if (kind === 'machine' && path.startsWith('calGeo.')) syncCalGeo(obj);
    if (kind === 'beam' && path === 'geoOwn') {
      const m = j.machines.find((x) => x.beams.includes(obj));
      if (m) syncCalGeo(m);
    }
    return j;
  }, 'equipment:input');
  if (kind === 'machine' && path.startsWith('calGeo.') && e.type === 'change') {
    const m = getJournal().machines.find((x) => x.id === id);
    if (m) geoChanged(m, path.split('.')[1]);
  }
  if (kind === 'beam' && path === 'name') {
    const box = document.getElementById(fieldId('beam', id, 'form.meta_fff'));
    if (box && getJournal().machines.flatMap((m) => m.beams).find((x) => x.id === id)?.form.meta_fff) box.checked = true;
  }
  // у геометрии аппарата и после ввода числа: подписи «как у аппарата» в карточках пучков
  if (e.type === 'change' && (el.tagName === 'SELECT' || el.type === 'checkbox' || (kind === 'machine' && path.startsWith('calGeo.')))) {
    render();
    document.getElementById(el.id)?.focus({ preventScroll: true });
    return;
  }
  updateHead(el);
  renderReadout();
  renderAllTabs();
}

function remove(what) {
  const [kind, a, b] = what.split(':');
  const j0 = getJournal();
  if (kind === 'chamber' || kind === 'electrometer') {
    const key = kind === 'chamber' ? 'chamberId' : 'electrometerId';
    if (usedInRecords(j0, key, a)) {
      setStatus(L(`Не удалено: ${kind === 'chamber' ? 'камера есть' : 'электрометр есть'} в записях журнала.`, `Not deleted: the ${kind} is used in journal records.`));
      return;
    }
  }
  // пучок и аппарат с записями не удаляются (кнопка у них выключена; проверка — на случай устаревшей отрисовки)
  const recs = kind === 'beam' ? beamRecords(j0, b) : kind === 'machine' ? machineRecords(j0, a) : [];
  if (recs.length) {
    setStatus(L(`Не удалено: есть записи в журнале (${recs.join(', ')}).`, `Not deleted: there are journal records (${recs.join(', ')}).`));
    return;
  }
  updateJournal((j) => {
    // прежняя привязка к пучку (журналы до 0.21.0) — только подсказка «чем мерили», при удалении снимается
    if (kind === 'chamber' || kind === 'electrometer') {
      const key = kind === 'chamber' ? 'chamberId' : 'electrometerId';
      for (const m of j.machines) for (const x of m.beams) if (x[key] === a) x[key] = '';
      // у режимов аппаратов kV камера и электрометр снимаются: режим попросит выбрать другие
      for (const m of j.machines) for (const x of m.modes || []) if (x[key] === a) x[key] = '';
    }
    // открывается соседний лист: следующий, иначе предыдущий
    if (kind === 'chamber' || kind === 'electrometer') {
      const list = sheetList(j, kind);
      const i = list.findIndex((x) => x.id === a);
      const rest = list.filter((x) => x.id !== a);
      setSheet(kind, rest[Math.min(i, rest.length - 1)]?.id ?? '');
    }
    if (kind === 'chamber') j.chambers = j.chambers.filter((x) => x.id !== a);
    else if (kind === 'electrometer') {
      j.electrometers = j.electrometers.filter((x) => x.id !== a);
      for (const c of j.chambers) {
        if (c.calEl === a) c.calEl = '';
        if (c.kvCal?.calEl === a) c.kvCal.calEl = '';
      }
    }
    else if (kind === 'machine') {
      // открывается соседний аппарат: следующий, иначе предыдущий
      const i = j.machines.findIndex((x) => x.id === a);
      dropTpsLinks(j, { beamIds: (j.machines.find((x) => x.id === a)?.beams ?? []).map((x) => x.id), machineId: a });
      j.machines = j.machines.filter((x) => x.id !== a);
      setSheet('machine', j.machines[Math.min(i, j.machines.length - 1)]?.id ?? '');
    }
    else if (kind === 'beam') {
      const m = j.machines.find((x) => x.id === a);
      if (m) m.beams = m.beams.filter((x) => x.id !== b);
      dropTpsLinks(j, { beamIds: [b] });
    } else if (kind === 'kvapp') {
      const m = j.machines.find((x) => x.id === a);
      if (m) {
        m.applicators = m.applicators.filter((x) => x.id !== b);
        for (const x of m.modes) {
          x.applicators = x.applicators.filter((y) => y !== b);
          if (x.refApplicator === b) x.refApplicator = '';
        }
      }
    } else if (kind === 'brachysrc') {
      const m = j.machines.find((x) => x.id === a);
      if (m) m.sources = m.sources.filter((x) => x.id !== b);
    } else if (kind === 'brachyrow') {
      const c = j.chambers.find((x) => x.id === a);
      if (c?.brachy) c.brachy.rows = c.brachy.rows.filter((x) => x.id !== b);
    } else if (kind === 'kvmode') {
      const m = j.machines.find((x) => x.id === a);
      if (m) {
        // открывается соседний режим: следующий, иначе предыдущий
        const i = m.modes.findIndex((x) => x.id === b);
        m.modes = m.modes.filter((x) => x.id !== b);
        setSheet(`kvmode.${m.id}`, m.modes[Math.min(i, m.modes.length - 1)]?.id ?? '');
      }
    }
    return j;
  }, 'equipment');
  setStatus(L('Удалено. Сохраните журнал, чтобы изменение попало в файл.', 'Deleted. Save the journal to write the change to the file.'));
}

/** Фокус на первом поле только что добавленной карточки камеры или электрометра. */
function focusLast(kind) {
  const cards = ROOT().querySelectorAll(`[data-card^="${kind}:"]`);
  cards[cards.length - 1]?.querySelector('select, input')?.focus();
}

function onClick(e) {
  const pt = e.target.closest('a[data-cert-tab]');
  if (pt) {
    e.preventDefault();
    const card = pt.closest('.jcard');
    certPane[pt.dataset.certCh] = pt.dataset.certTab;
    for (const a of card.querySelectorAll('a[data-cert-tab]')) {
      if (a === pt) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    for (const d of card.querySelectorAll('[data-cert-pane]')) d.hidden = d.dataset.certPane !== pt.dataset.certTab;
    return;
  }
  const tab = e.target.closest('a[data-eq-sheet][data-eq-id]');
  if (tab) {
    e.preventDefault();
    const { eqSheet: kind, eqId: id } = tab.dataset;
    if (id === openSheet(getJournal(), kind)?.id) return;
    setSheet(kind, id);
    render();
    tabsNav(kind)?.querySelector('[aria-current="page"]')?.focus({ preventScroll: true });
    return;
  }
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.retire || t.dataset.unretire) {
    const on = !!t.dataset.retire;
    const [kind, id] = (t.dataset.retire || t.dataset.unretire).split(':');
    // ярлык уходит в конец ряда (возвращается на место) — лист остаётся открытым
    setSheet(kind, id);
    updateJournal((j) => {
      const x = (kind === 'chamber' ? j.chambers : j.electrometers).find((y) => y.id === id);
      if (x) x.retired = on ? today() : '';
      return j;
    }, 'equipment');
    const k = kind === 'chamber';
    setStatus(on
      ? L(`${k ? 'Камера списана' : 'Электрометр списан'}: записи журнала с ${k ? 'ней' : 'ним'} сохранены, в новых измерениях ${k ? 'она' : 'он'} не предлагается.`, `The ${kind} is retired: journal records with it are kept; it is not offered for new measurements.`)
      : L(`${k ? 'Камера возвращена' : 'Электрометр возвращён'} в работу.`, `The ${kind} is back in service.`));
    document.querySelector(`[data-${on ? 'unretire' : 'retire'}="${CSS.escape(`${kind}:${id}`)}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.addBeam) {
    const id = uid('b');
    updateJournal((j) => {
      const m = j.machines.find((x) => x.id === t.dataset.addBeam);
      // геометрия калибровки — аппарата (syncCalGeo)
      m?.beams.push({ ...BEAM_DEFAULTS, id, name: '', chamberId: activeOnly(j.chambers).find((c) => photonCapable(c.form))?.id ?? '', electrometerId: activeOnly(j.electrometers)[0]?.id ?? '', form: { rd_V1: FORM_DEFAULTS.rd_V1, rd_V2: FORM_DEFAULTS.rd_V2, rd_polarity: '+', rd_mu: '100', dd_nominal: '1,000', dd_tol: '2', qtrs_method: 'ratio', kqtrs_mode: 'formula' } });
      if (m) syncCalGeo(m);
      return j;
    }, 'equipment');
    document.getElementById(fieldId('beam', id, 'name'))?.focus();
  } else if (t.dataset.addEbeam) {
    const id = uid('b');
    updateJournal((j) => {
      const ch = j.chambers.find((c) => electronCapable(c.form));
      const m = j.machines.find((x) => x.id === t.dataset.addEbeam);
      m?.beams.push({
        ...BEAM_DEFAULTS, id, kind: 'electron', name: '', chamberId: ch?.id ?? '', electrometerId: activeOnly(j.electrometers)[0]?.id ?? '',
        form: { e_field: '10', e_r50_method: 'i50', e_mu: '100', e_polarity: '+', e_V1: E_DEFAULTS.e_V1, e_V2: E_DEFAULTS.e_V2, e_beam_mode: 'pulsed', e_nominal: '1,000', e_tol: '2', e_kqtrs_mode: 'table', e_kq51_mode: 'fit' },
      });
      if (m) syncCalGeo(m);
      return j;
    }, 'equipment');
    document.getElementById(fieldId('beam', id, 'name'))?.focus();
  } else if (t.dataset.addCobeam) {
    const id = uid('b');
    updateJournal((j) => {
      const ch = j.chambers.find((c) => cobaltCapable(c.form));
      j.machines.find((m) => m.id === t.dataset.addCobeam)?.beams.push({
        ...BEAM_DEFAULTS, id, kind: 'cobalt', name: '', refSrc: 'last', chamberId: ch?.id ?? '', electrometerId: activeOnly(j.electrometers)[0]?.id ?? '',
        form: { co_geometry: 'SSD', co_distance: '80', co_zref: '5', co_V1: CO_DEFAULTS.co_V1, co_V2: CO_DEFAULTS.co_V2, co_polarity: '+', co_time: '1', co_time_unit: 'min', co_timer_mode: 'measured', co_nx_t: '1', co_nx_n: '5', co_kleak: '1,000', co_rec_trs: 'eq13', co_dd_on: true, co_zmax: '0,5', co_dd_sad: 'tmr', co_ref_at: 'zmax', co_tol: '2', co_act_unit: 'Ci' },
      });
      return j;
    }, 'equipment');
    document.getElementById(fieldId('beam', id, 'name'))?.focus();
  } else if (t.dataset.addKvapp) {
    // новый аппликатор — с формой и РИП последнего; в режимах, где отмечены все аппликаторы, отмечается и он
    const m0 = getJournal().machines.find((x) => x.id === t.dataset.addKvapp);
    const a = newKvApplicator(m0?.applicators.at(-1));
    updateJournal((j) => {
      const m = j.machines.find((x) => x.id === t.dataset.addKvapp);
      if (!m) return j;
      for (const x of m.modes) if (m.applicators.every((y) => x.applicators.includes(y.id))) x.applicators.push(a.id);
      m.applicators.push(a);
      return j;
    }, 'equipment');
    document.getElementById(fieldId('kvapp', a.id, 'name'))?.focus();
  } else if (t.dataset.addBrachysrc) {
    // новый источник: нуклид, модель и единица — как у прежнего, установлен сегодня; у прежнего — дата замены
    const m0 = getJournal().machines.find((x) => x.id === t.dataset.addBrachysrc);
    const last = m0?.sources.at(-1);
    const s = newBrachySource({ installed: today(), ...(last ? { nuclide: last.nuclide, model: last.model, modelName: last.modelName, certUnit: last.certUnit, certZone: last.certZone, certGamma: last.certGamma, certGammaUnit: last.certGammaUnit, certK: last.certK, certA0Unit: last.certA0Unit, certA0Zone: last.certA0Zone } : {}) });
    updateJournal((j) => {
      const m = j.machines.find((x) => x.id === t.dataset.addBrachysrc);
      if (!m) return j;
      for (const x of m.sources) if (isBlank(x.removed)) x.removed = today();
      m.sources.push(s);
      return j;
    }, 'equipment');
    document.getElementById(fieldId('brachysrc', s.id, 'serial'))?.focus();
  } else if (t.dataset.addBrachyrow) {
    // новая строка сертификата колодезной камеры: нуклид и единица — как у прежней
    const c0 = getJournal().chambers.find((x) => x.id === t.dataset.addBrachyrow);
    const last = c0?.brachy?.rows.at(-1);
    const r = newBrachyCertRow(last ? { nuclide: last.nuclide, N_unit: last.N_unit, sm0: last.sm0 } : {});
    updateJournal((j) => {
      const c = j.chambers.find((x) => x.id === t.dataset.addBrachyrow);
      if (!c) return j;
      if (!c.brachy) c.brachy = normalizeBrachyCert({});
      c.brachy.rows.push(r);
      return j;
    }, 'equipment');
    document.getElementById(fieldId('brachyrow', r.id, 'label'))?.focus();
  } else if (t.dataset.kvcertAdd || t.dataset.kvcertDel) {
    // таблица качеств kV-сертификата в карточке камеры: строка в конец или убрать последнюю
    const id = t.dataset.kvcertAdd || t.dataset.kvcertDel;
    const add = !!t.dataset.kvcertAdd;
    updateJournal((j) => {
      const c = j.chambers.find((x) => x.id === id);
      if (!c) return j;
      if (!c.kv) c.kv = kvCertDefaults();
      const n = certRows(c.kv);
      ensureCertRows(c.kv, n);
      if (add) for (const key of CERT_COLS) c.kv[key].push('');
      else if (n > 1) for (const key of CERT_COLS) c.kv[key].length = n - 1;
      return j;
    }, 'equipment');
    if (add) document.getElementById(fieldId('chamber', id, `kv.kv_cq_kv.${certRows(getJournal().chambers.find((x) => x.id === id)?.kv) - 1}`))?.focus();
  } else if (t.dataset.addKvmode) {
    // новый режим копирует диапазон, камеру, электрометр и аппликаторы последнего; первый — со всеми аппликаторами
    const m0 = getJournal().machines.find((x) => x.id === t.dataset.addKvmode);
    const last = m0?.modes.at(-1) ?? null;
    const x = newKvMachineMode(last, last ? {} : { applicators: (m0?.applicators || []).map((a) => a.id) });
    setSheet(`kvmode.${t.dataset.addKvmode}`, x.id);
    updateJournal((j) => {
      j.machines.find((y) => y.id === t.dataset.addKvmode)?.modes.push(x);
      return j;
    }, 'equipment');
    document.getElementById(fieldId('kvmode', x.id, 'kv'))?.focus();
  } else if (t.dataset.editTab) {
    const [mid, bid] = t.dataset.editTab.split(':');
    const j = getJournal();
    const m = j.machines.find((x) => x.id === mid);
    const b = m?.beams.find((x) => x.id === bid);
    if (!b) return;
    const ch = j.chambers.find((c) => c.id === b.chamberId);
    const el = j.electrometers.find((x) => x.id === b.electrometerId);
    const kind = beamKind(b);
    // протокол — текущий в шапке: открытие пучка не должно переключать его
    const form =
      kind === 'electron'
        ? normalizeElectrons({ ...E_DEFAULTS, ...b.form, ...electronChamberForm(ch?.form || {}), e_el_model: el?.form?.el_model ?? '', e_el_serial: el?.form?.el_serial ?? '', e_kelec: el?.form?.el_kelec ?? '1,000', e_beam: b.name, e_machine: m.name, e_institution: orgText(j), protocol: currentProtocol() })
        : kind === 'cobalt'
          ? normalizeCobalt({ ...CO_DEFAULTS, ...b.form, ...cobaltChamberForm(ch?.form || {}), co_el_model: el?.form?.el_model ?? '', co_el_serial: el?.form?.el_serial ?? '', co_kelec: el?.form?.el_kelec ?? '1,000', co_machine: [m.name, b.name].filter((x) => !isBlank(x)).join(' — '), co_institution: orgText(j), protocol: currentProtocol() })
          : normalizeForm(withChamberLength({ ...FORM_DEFAULTS, ...b.form, ...(ch?.form || {}), ...(el?.form || {}), meta_beam: b.name, meta_machine: m.name, meta_institution: orgText(j), protocol: currentProtocol() }, ch));
    tabBridge.edit(kind, form, { title: `${m.name || ''} — ${b.name || ''}`, target: { machineId: mid, beamId: bid, kind } });
  } else if (t.id === 'eq-add-chamber') {
    const id = uid('ch');
    setSheet('chamber', id);
    updateJournal((j) => {
      j.chambers.push(newChamberRecord({ id, form: { ch_model: '', ch_serial: '', ch_ndw: '', ch_ndw_unit: 'Gy/nC', ch_klab: '1,000', ch_T0: '20', ch_P0: '101,325' } }));
      return j;
    }, 'equipment');
    focusLast('chamber');
  } else if (t.id === 'eq-import-mine') {
    importMine();
  } else if (t.id === 'eq-add-electrometer') {
    const id = uid('el');
    setSheet('electrometer', id);
    updateJournal((j) => {
      j.electrometers.push({ ...ELECTROMETER_DEFAULTS, id, form: { el_model: '', el_serial: '', el_kelec: '1,000' } });
      return j;
    }, 'equipment');
    focusLast('electrometer');
  } else if (t.id === 'eq-add-kv') {
    const id = uid('m');
    setSheet('machine', id);
    updateJournal((j) => {
      j.machines.push(normalizeKvMachine({ ...MACHINE_DEFAULTS, id, kind: 'kv' }));
      return j;
    }, 'equipment');
    document.getElementById(fieldId('machine', id, 'name'))?.focus();
  } else if (t.id === 'eq-add-brachy') {
    const id = uid('m');
    setSheet('machine', id);
    updateJournal((j) => {
      j.machines.push(normalizeBrachyMachine({ ...MACHINE_DEFAULTS, id, kind: 'brachy' }));
      return j;
    }, 'equipment');
    document.getElementById(fieldId('machine', id, 'name'))?.focus();
  } else if (t.id === 'eq-add-machine' || t.id === 'eq-add-cobalt') {
    // новый аппарат открывается своим листом, фокус — на его названии
    const id = uid('m');
    setSheet('machine', id);
    updateJournal((j) => {
      j.machines.push({ ...MACHINE_DEFAULTS, id, kind: t.id === 'eq-add-cobalt' ? 'cobalt' : 'linac', calGeo: { photon: machineCalGeo(null, 'photon'), electron: machineCalGeo(null, 'electron') }, beams: [] });
      return j;
    }, 'equipment');
    document.getElementById(fieldId('machine', id, 'name'))?.focus();
  }
}

export function equipmentStatus(text) {
  setStatus(text);
}

export function initEquipment() {
  setStatus = makeStatus($('#eq-status'));
  for (const sel of Object.values(TABS_BOX)) if ($(sel)) tabsResize?.observe($(sel));
  setupFilePanel($('#eq-file'), (t) => setStatus(t));
  render();
  const sheet = $('#eq-sheet');
  sheet.addEventListener('input', onInput);
  sheet.addEventListener('change', onInput);
  sheet.addEventListener('click', onClick);
  // «Примечания» растут по мере ввода и при смене ширины окна (перенос строк другой)
  sheet.addEventListener('input', (e) => { if (e.target.matches?.('textarea.eq-notes')) fitNotes(e.target.parentElement); });
  window.addEventListener('resize', () => fitNotes());
  $('#eq_institution').addEventListener('input', (e) => updateJournal((j) => ({ ...j, institution: e.target.value }), 'equipment:input'));
  $('#eq_department').addEventListener('input', (e) => updateJournal((j) => ({ ...j, department: e.target.value }), 'equipment:input'));
  $('#eq-staff-list').addEventListener('input', onStaffInput);
  $('#eq-staff-list').addEventListener('click', onStaffClick);
  $('#eq-add-staff').addEventListener('click', addStaffRow);
  onJournal(({ source }) => {
    if (source === 'equipment:input') return;
    render();
  });
  document.addEventListener('langchange', render);
  // что «не заполнено» у камер и пучков, зависит от протокола
  document.addEventListener('change', (e) => {
    if (e.target.name === 'protocol') render();
  });
}
