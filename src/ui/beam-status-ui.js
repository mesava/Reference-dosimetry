// «Журнал и тренды», раздел 2 «Состояние пучков» (с 0.90.0; core/beam-status.js): по каждому пучку аппарата — звенья
// пути от относительной дозиметрии к абсолютной с датой, результатом и сроком, отметка «нужна внеплановая калибровка»
// с причиной и источником; записи о ремонте и сервисе аппарата; методика отделения (сроки и пороги).
import { L, refText } from '../core/i18n.js';
import { machineOf } from '../core/journal.js';
import {
  machineStatus, otherKindsStatus, policyOf, setPolicy, policyFieldError, POLICY_DEFAULTS, POLICY_KEYS, POLICY_REFS,
  SERVICE_KINDS, SERVICE_NEEDS, serviceNeedsText, servicesOf, recordService, removeService,
} from '../core/beam-status.js';
import { $, esc, today, armButton } from './common.js';
import { getJournal, updateJournal } from './journal-store.js';
import { fmtDate } from './journal-common.js';

let getMachineId = () => '';
let getTolKey = () => '';
let setStatus = () => {};
let rerender = () => {};

const pop = (title, body, src) => `<h4>${title}</h4>${body.map((p) => `<p>${p}</p>`).join('')}<p class="src">${src}</p>`;
const tip = (html) => ` data-pop="${esc(html)}" tabindex="0"`;
const MPPG = 'AAPM MPPG 8.b (Krauss et al. 2023)';
const T398 = 'IAEA TRS-398 Rev.1 (2024)';

/** Звенья пути: заголовок столбца и подсказка — что это и откуда срок. */
const LINKS = [
  ['dosimeter', () => L('Дозиметр', 'Dosimeter'), () => L(
    pop('Дозиметр', ['Камера последнего измерения выхода в воде: срок свидетельства («Действует до» в «Оборудовании»; если не задан — три года от даты калибровки камеры), последняя проверка контрольным источником ⁹⁰Sr и проверки второй камерой. Новое свидетельство после калибровки пучка, ⁹⁰Sr вне допуска или сдвиг отношения второй камеры — повод для внеплановой калибровки.'], `${T398}, разд. 4.3 (камеру калибруют не реже раза в три года или при подозрении на повреждение), 4.4.2 (стабильность перед измерениями).`),
    pop('Dosimeter', ['The chamber of the last output measurement in water: certificate due date (Valid until in Equipment; if not set, three years from the chamber calibration date), the last ⁹⁰Sr check-source check and second-chamber checks. A new certificate after the beam calibration, ⁹⁰Sr out of tolerance or a second-chamber ratio shift calls for an unscheduled calibration.'], `${T398}, Sec. 4.3 (calibrate the chamber at least every three years or when damage is suspected), 4.4.2 (stability before measurements).`),
  )],
  ['quality', () => L('Качество пучка', 'Beam quality'), () => L(
    pop('Качество пучка', ['Изменение показателя качества от базы: TPR<sub>20,10</sub> (или %dd(10)<sub>x</sub>) и R<sub>50</sub> в последней калибровке (раздел «Качество пучка по калибровкам») и PDD(10) или R<sub>50</sub> в последнем измерении из файла сканера (лист «PDD и профили»). Допуск — переключателем раздела «Качество пучка»: MPPG 8.b — 1 % и 2 мм, TG-142 — 1 % и 1 мм. За допуском — внеплановая калибровка: меняются k<sub>Q</sub> и глубинные дозы.'], `${MPPG}, табл. 4, D3, D4; AAPM TG-142, табл. III.`),
    pop('Beam quality', ['Change of the beam quality index from its baseline: TPR<sub>20,10</sub> (or %dd(10)<sub>x</sub>) and R<sub>50</sub> in the last calibration (Beam quality by calibrations) and PDD(10) or R<sub>50</sub> in the last scanner measurement (PDD and profiles sheet). The tolerance follows the switch of the Beam quality section: MPPG 8.b, 1% and 2 mm; TG-142, 1% and 1 mm. Beyond it, an unscheduled calibration: k<sub>Q</sub> and depth doses change.'], `${MPPG}, Table 4, D3, D4; AAPM TG-142, Table III.`),
  )],
  ['cal', () => L('Калибровка', 'Calibration'), () => L(
    pop('Калибровка в воде', ['Последняя калибровка пучка по TRS-398 Rev.1 в референсных условиях, отклонение выхода от номинала. Если оно больше порога калибровки методики (по умолчанию 1 %) и в той же записи нет подстройки — выход надо вернуть к номиналу. Срок следующей — интервал методики (по умолчанию раз в год).'], `${MPPG}, табл. 4, D1 (ежегодно, 1 % от номинала), разд. 9.2.2.`),
    pop('Calibration in water', ['The last beam calibration per TRS-398 Rev.1 in reference conditions, output deviation from nominal. If it exceeds the calibration threshold of the policy (1% by default) and the record has no adjustment, the output must be returned to nominal. The next one is due after the policy interval (yearly by default).'], `${MPPG}, Table 4, D1 (annually, 1% of nominal), Sec. 9.2.2.`),
  )],
  ['check', () => L('Проверка выхода', 'Output check'), () => L(
    pop('Проверка выхода', ['Последнее измерение выхода пучка: проверка в воде, в пластинах или калибровка. Больше порога проверки методики (по умолчанию 2 %) — нужна внеплановая калибровка. Сигнал контрольной карты в последней точке — повод проверить дозиметр и повторить измерение. Срок следующей — интервал методики (по умолчанию раз в месяц).'], `${MPPG}, табл. 4, D1 (ежемесячно, 2 % от базы): «The QMP should establish a lower threshold at which the beam is recalibrated», разд. 9.2.2.`),
    pop('Output check', ['The last output measurement of the beam: a check in water, in plates or a calibration. Above the check threshold of the policy (2% by default), an unscheduled calibration is needed. A control-chart signal at the last point calls for checking the dosimeter and repeating the measurement. The next one is due after the policy interval (monthly by default).'], `${MPPG}, Table 4, D1 (monthly, 2% of baseline): “The QMP should establish a lower threshold at which the beam is recalibrated”, Sec. 9.2.2.`),
  )],
  ['scan', () => L('PDD и профили', 'PDD and profiles'), () => L(
    pop('PDD и профили', ['Последние измерения глубинной дозы и профилей из файлов сканера (лист «PDD и профили») относительно базовых кривых пучка: сколько в допуске. Срок следующего — интервал методики (по умолчанию раз в год).'], `${MPPG}, табл. 4, D2–D4.`),
    pop('PDD and profiles', ['The last depth-dose and profile measurements from scanner files (PDD and profiles sheet) against the beam baseline curves: how many are within tolerance. The next one is due after the policy interval (yearly by default).'], `${MPPG}, Table 4, D2–D4.`),
  )],
  ['of', () => L('Выходные факторы', 'Output factors'), () => L(
    pop('Выходные факторы', ['Последнее измерение выходных факторов (лист «Выходные факторы») относительно базовой таблицы: сколько полей в допуске (1 % от 4×4 см, 2 % для меньших). Срок следующего — интервал методики (по умолчанию раз в год).'], `${MPPG}, табл. 4, D11; AAPM TG-142, табл. II, III.`),
    pop('Output factors', ['The last output factor measurement (Output factors sheet) against the baseline table: how many fields are within tolerance (1% from 4×4 cm, 2% below). The next one is due after the policy interval (yearly by default).'], `${MPPG}, Table 4, D11; AAPM TG-142, Tables II, III.`),
  )],
  ['tps', () => L('Система планирования', 'Planning system'), () => L(
    pop('Система планирования', ['Последний плановый контроль системы планирования, в которой считается пучок: пересчёт опорных кривых (PDD и профили, сохранённые у системы при вводе в работу) и сравнение с ними — 1 %/1 мм (лист «Плановый контроль» раздела «Система планирования»). Срок следующего — интервал методики (по умолчанию раз в год); после обновления системы (новая версия в карточке) — сразу.'], 'AAPM MPPG 5.b (Geurts et al. 2022), разд. 9, 9.1 (рек. 5); IAEA TECDOC-1583, прил. D, QC Test 8.'),
    pop('Planning system', ['The last routine QA of the planning system that calculates the beam: recalculation of the reference curves (PDD and profiles stored with the system at commissioning) and comparison with them, 1%/1 mm (Routine QA sheet of the Planning system section). The next one is due after the policy interval (yearly by default); after a system upgrade (a new version in the card), at once.'], 'AAPM MPPG 5.b (Geurts et al. 2022), Sec. 9, 9.1 (rec. 5); IAEA TECDOC-1583, App. D, QC Test 8.'),
  )],
];

const STATE_MARK = { ok: '✓', out: '!', warn: '!', none: '—', na: '' };
function dueHtml(due) {
  if (!due || due.status === 'none') return '';
  if (due.status === 'overdue') {
    const n = Number.isFinite(due.days) ? -due.days : NaN;
    return `<small class="bs-due overdue">${esc(Number.isFinite(n) ? L(`срок прошёл ${fmtDate(due.dueDate)} (${n} дн.)`, `overdue since ${fmtDate(due.dueDate)} (${n} d)`) : due.recalc ? L('пересчитать сейчас', 'recalculate now') : L('нужно измерить', 'to be measured'))}</small>`;
  }
  return `<small class="bs-due ${due.status}">${esc(L(`срок ${fmtDate(due.dueDate)}`, `due ${fmtDate(due.dueDate)}`))}</small>`;
}
function valueHtml(link) {
  if (!link || link.state === 'na') return '<span class="bs-val bs-na">—</span>';
  return `<span class="bs-val bs-${link.state}"><span class="bs-mark" aria-hidden="true">${STATE_MARK[link.state] ?? ''}</span>${link.date ? `<b>${esc(fmtDate(link.date))}</b> ` : ''}<span class="bs-text">${esc(link.text || '')}</span>${dueHtml(link.due)}</span>`;
}
function verdictHtml(st) {
  if (st.recal) return `<span class="chip error">${esc(L('нужна внеплановая калибровка', 'unscheduled calibration needed'))}</span>`;
  if (st.reasons.some((r) => r.level === 'verify')) return `<span class="chip out">${esc(L('проверить', 'to check'))}</span>`;
  if (st.reasons.length) return `<span class="chip out">${esc(L('нужна проверка выхода', 'output check needed'))}</span>`;
  if (Object.values(st.links).some((l) => l?.due?.status === 'overdue')) return `<span class="chip out">${esc(L('срок измерения прошёл', 'measurement overdue'))}</span>`;
  return `<span class="chip ok">${esc(L('в порядке', 'all right'))}</span>`;
}
const LEVEL_TEXT = { recal: () => L('калибровка', 'calibration'), verify: () => L('проверить', 'check'), check: () => L('проверка выхода', 'output check') };
const CASE_TEXT = { 1: () => L('выход', 'output'), 2: () => L('ремонт', 'service'), 3: () => L('качество пучка', 'beam quality'), 4: () => L('дозиметр', 'dosimeter') };

/** Карточка пучка: итог, звенья пути (дата, результат, срок) и причины с источниками. */
function cardHtml(st) {
  const rows = LINKS.filter(([k]) => st.links[k]?.state !== 'na').map(([k, t, p]) => `<div class="bs-row" data-link="${k}"><span class="bs-lab"><span class="bs-pop"${tip(p())}>${esc(t())}</span></span>${valueHtml(st.links[k])}</div>`).join('');
  const reasons = st.reasons.length
    ? `<ul class="bs-reasons">${st.reasons.map((r) => `<li class="bs-${r.level}"><span class="chip ${r.level === 'recal' ? 'error' : 'out'}">${esc(`${CASE_TEXT[r.case]()}: ${LEVEL_TEXT[r.level]()}`)}</span> ${esc(r.text)}. <small class="src">${esc(refText(r.ref))}</small></li>`).join('')}</ul>`
    : '';
  return `<article class="bs-card${st.recal ? ' bs-recal' : ''}"><header><h3 class="bs-name">${esc(st.beam.name)}</h3>${verdictHtml(st)}</header>${rows}${reasons}</article>`;
}

/** Вид пучков словами (переключатель «Пучки» раздела 1). */
export const kindText = (k) => ({ photon: () => L('Фотоны', 'Photons'), electron: () => L('Электроны', 'Electrons'), cobalt: () => '⁶⁰Co' })[k]?.() ?? k;

/** Строки о пучках других видов, которым нужно внимание: «Фотоны: нужна внеплановая калибровка — 6 MV, 10 MV». */
export function otherKindsLines(groups, { overdue = true } = {}) {
  return groups.map((g) => {
    const parts = [];
    if (g.recal.length) parts.push(L(`нужна внеплановая калибровка — ${g.recal.join(', ')}`, `unscheduled calibration needed: ${g.recal.join(', ')}`));
    if (g.verify.length) parts.push(L(`проверить — ${g.verify.join(', ')}`, `to check: ${g.verify.join(', ')}`));
    if (overdue && g.overdue.length) parts.push(L(`срок измерения прошёл — ${g.overdue.join(', ')}`, `measurement overdue: ${g.overdue.join(', ')}`));
    return parts.length ? { kind: g.kind, recal: g.recal.length > 0, text: `${kindText(g.kind)}: ${parts.join('; ')}` } : null;
  }).filter(Boolean);
}

/**
 * Карточки пучков вида kind (с 0.91.3 — как остальные разделы, по переключателю «Пучки» раздела 1; без kind — все);
 * под ними — строка о пучках других видов аппарата, которым нужно внимание.
 */
function renderTable(j, machineId, kind) {
  const opts = { today: today(), tolKey: getTolKey() };
  const all = machineStatus(j, machineId, opts);
  const kinds = new Set(all.map((st) => st.kind));
  const list = kind && kinds.size > 1 ? all.filter((st) => st.kind === kind) : all;
  const box = $('#hs-st-table');
  let other = '';
  if (kind && kinds.size > 1) {
    const lines = otherKindsLines(otherKindsStatus(j, machineId, kind, opts));
    const shown = L(`Показаны пучки вида «${kindText(kind)}» — переключатель «Пучки» в разделе 1.`, `Showing ${kindText(kind).toLowerCase()} beams: the Beams switch in section 1.`);
    other = `<p class="sub-hint bs-other">${esc(shown)}${lines.length ? ` ${esc(L('Другие пучки аппарата:', 'Other beams of the machine:'))}</p><ul class="bs-other-list">${lines.map((x) => `<li class="${x.recal ? 'st-out' : ''}">${esc(x.text)}.</li>`).join('')}</ul>` : ` ${esc(L('У пучков других видов отметок нет.', 'Beams of other kinds have no marks.'))}</p>`}`;
  }
  box.innerHTML = list.length
    ? `<div class="bs-cards">${list.map(cardHtml).join('')}</div>${other}`
    : `<p class="sub-hint">${esc(L('У аппарата нет пучков, используемых в измерениях.', 'The machine has no beams used in measurements.'))}</p>`;
  return list;
}

// ------------------------------------------------------------ ремонт и сервис
function renderServices(j, machineId) {
  const m = machineOf(j, machineId);
  const beams = (m?.beams ?? []).filter((b) => b.active !== false);
  const picked = new Set([...document.querySelectorAll('#hs-sv-beams input:checked')].map((x) => x.value));
  const keep = $('#hs-sv-beams').dataset.machine === machineId;
  $('#hs-sv-beams').dataset.machine = machineId;
  $('#hs-sv-beams').innerHTML = beams.map((b) => `<label class="check"><input type="checkbox" value="${esc(b.id)}"${!keep || picked.has(b.id) ? ' checked' : ''}> <span>${esc(b.name)}</span></label>`).join('') || `<span class="sub-hint">${esc(L('нет пучков', 'no beams'))}</span>`;
  const list = servicesOf(j, machineId);
  const name = (id) => (m?.beams ?? []).find((b) => b.id === id)?.name ?? '—';
  $('#hs-sv-list').innerHTML = list.length
    ? `<table class="factors"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Работа', 'Work'))}</th><th>${esc(L('Пучки', 'Beams'))}</th><th>${esc(L('После', 'Then'))}</th><th>${esc(L('Сотрудник, примечания', 'Staff, notes'))}</th><th></th></tr></thead><tbody>${[...list].reverse().map((sv) => `<tr><td class="v">${esc(fmtDate(sv.date))}</td><td>${esc([SERVICE_KINDS[sv.kind]?.text() ?? '', sv.what].filter(Boolean).join(': '))}</td><td>${esc(sv.beams?.length ? sv.beams.map(name).join(', ') : L('все', 'all'))}</td><td>${esc(serviceNeedsText(sv.needs))}</td><td>${esc([sv.staff, sv.notes].filter(Boolean).join('; '))}</td><td><button type="button" class="link-btn danger" data-sv-del="${esc(sv.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`).join('')}</tbody></table>`
    : `<p class="sub-hint">${esc(L('Записей о ремонте у аппарата нет.', 'The machine has no service records.'))}</p>`;
  for (const del of $('#hs-sv-list').querySelectorAll('[data-sv-del]')) {
    armButton(del, () => L('Удалить', 'Delete'), () => L('Удалить запись?', 'Delete the record?'), () => {
      updateJournal((jj) => removeService(jj, del.dataset.svDel), 'history');
      rerender();
      setStatus(L('Запись о ремонте удалена.', 'The service record has been deleted.'));
    });
  }
  const sum = $('#hs-sv-sum');
  if (sum) sum.textContent = list.length ? L(`Ремонт и сервис аппарата (${list.length})`, `Machine service and repairs (${list.length})`) : L('Ремонт и сервис аппарата', 'Machine service and repairs');
}

function saveService() {
  const machineId = getMachineId();
  const input = {
    machineId,
    date: $('#hs_sv_date').value,
    kind: $('#hs_sv_kind').value,
    needs: $('#hs_sv_needs').value,
    beams: [...document.querySelectorAll('#hs-sv-beams input:checked')].map((x) => x.value),
    what: $('#hs_sv_what').value,
    staff: $('#hs_sv_staff').value,
    notes: '',
  };
  if (!input.beams.length) {
    setStatus(L('Отметьте пучки, которых касается ремонт.', 'Tick the beams the service concerns.'));
    return;
  }
  const res = recordService(getJournal(), input, { today: today() });
  if (res.error) {
    setStatus(res.error);
    return;
  }
  updateJournal(() => res.journal, 'history');
  $('#hs_sv_what').value = '';
  rerender();
  setStatus(L(`Ремонт ${fmtDate(res.record.date)} записан: после него — ${serviceNeedsText(res.record.needs)}.`, `Service on ${fmtDate(res.record.date)} recorded: then ${serviceNeedsText(res.record.needs)}.`));
}

// ------------------------------------------------------------ методика отделения
const POLICY_TEXT = {
  calDays: () => [L('Калибровка в воде, раз в … сут', 'Calibration in water, every … days'), L('Интервал между калибровками пучка по TRS-398 Rev.1 в референсных условиях.', 'Interval between beam calibrations per TRS-398 Rev.1 in reference conditions.')],
  checkDays: () => [L('Проверка выхода, раз в … сут', 'Output check, every … days'), L('Интервал между измерениями выхода (в воде, в пластинах или калибровкой).', 'Interval between output measurements (in water, in plates or a calibration).')],
  scanDays: () => [L('PDD и профили, раз в … сут', 'PDD and profiles, every … days'), L('Интервал между измерениями глубинной дозы и профилей в воде.', 'Interval between depth-dose and profile measurements in water.')],
  ofDays: () => [L('Выходные факторы, раз в … сут', 'Output factors, every … days'), L('Интервал между измерениями выходных факторов.', 'Interval between output factor measurements.')],
  tpsDays: () => [L('Система планирования: пересчёт опорных планов, раз в … сут', 'Planning system: recalculation of reference plans, every … days'), L('Интервал планового контроля системы планирования (лист «Плановый контроль»); после обновления системы — сразу.', 'Interval of the planning system routine QA (Routine QA sheet); after a system upgrade, at once.')],
  sourceDays: () => [L('Контрольный источник ⁹⁰Sr, раз в … сут', '⁹⁰Sr check source, every … days'), L('Интервал между проверками камеры контрольным источником. Пусто — срок не отслеживается (TRS-398 советует проверять стабильность перед измерениями).', 'Interval between check-source checks of the chamber. Empty: not tracked (TRS-398 advises checking stability before measurements).')],
  checkLimit: () => [L('Порог проверки выхода, %', 'Output check threshold, %'), L('Если последняя проверка выхода отличается от номинала больше этого порога, у пучка — «нужна внеплановая калибровка». MPPG 8.b советует порог ниже уровня действия 2 %: при нём пучок калибруют заново, не дожидаясь выхода за уровень действия.', 'If the last output check differs from nominal by more than this threshold, the beam gets “unscheduled calibration needed”. MPPG 8.b advises a threshold below the 2% action level, at which the beam is recalibrated before the action level is reached.')],
  calLimit: () => [L('Порог калибровки, %', 'Calibration threshold, %'), L('Если при калибровке выход отличается от номинала больше этого порога и не подстроен, его надо вернуть к номиналу.', 'If at calibration the output differs from nominal by more than this threshold and was not adjusted, it must be returned to nominal.')],
};
function renderPolicy(j) {
  const raw = j.policy ?? {};
  const pol = policyOf(j);
  const box = $('#hs-pol-fields');
  const focused = document.activeElement?.closest?.('#hs-pol-fields') ? document.activeElement.id : '';
  box.innerHTML = POLICY_KEYS.map((k) => {
    const [label, what] = POLICY_TEXT[k]();
    const def = POLICY_DEFAULTS[k];
    const err = policyFieldError(k, raw[k]);
    const defText = Number.isFinite(def) ? String(def).replace('.', L(',', '.')) : L('не отслеживается', 'not tracked');
    const p = pop(esc(label), [esc(what), esc(L(`По умолчанию: ${defText}.`, `Default: ${defText}.`))], esc(refText(POLICY_REFS[k])));
    return `<div class="field"><label for="hs_pol_${k}"><span class="bs-pop"${tip(p)}>${esc(label)}</span></label><input type="text" id="hs_pol_${k}" data-pol="${k}" class="num" inputmode="decimal" value="${esc(raw[k] ?? '')}" placeholder="${esc(Number.isFinite(def) ? String(def).replace('.', L(',', '.')) : '—')}">${err ? `<small class="sub-hint st-out">${esc(L(`${err}: используется ${String(pol[k]).replace('.', ',')}`, `${err}: ${pol[k]} is used`))}</small>` : ''}</div>`;
  }).join('');
  if (focused) document.getElementById(focused)?.focus();
}

/** Раздел «Состояние пучков» выбранного аппарата: карточки пучков вида kind (переключатель «Пучки» раздела 1). */
export function renderBeamStatus(j, machineId, kind) {
  if (!$('#hs-st-sec')) return [];
  const list = renderTable(j, machineId, kind);
  renderServices(j, machineId);
  renderPolicy(j);
  return list;
}

export function initBeamStatus({ machineId, tolKey, status, render }) {
  getMachineId = machineId;
  getTolKey = tolKey;
  setStatus = status;
  rerender = render;
  $('#hs_sv_kind').innerHTML = Object.entries(SERVICE_KINDS).map(([k, v]) => `<option value="${k}">${esc(v.text())}</option>`).join('');
  $('#hs_sv_needs').innerHTML = SERVICE_NEEDS.map((n) => `<option value="${n}">${esc(serviceNeedsText(n))}</option>`).join('');
  $('#hs_sv_needs').value = SERVICE_KINDS[$('#hs_sv_kind').value]?.needs ?? 'check';
  $('#hs_sv_date').value = today();
  // вид работы подставляет, что нужно после неё (MPPG 8.b, разд. 8.8); выбор можно поправить
  $('#hs_sv_kind').addEventListener('change', (e) => {
    $('#hs_sv_needs').value = SERVICE_KINDS[e.target.value]?.needs ?? 'check';
  });
  $('#hs-sv-save').addEventListener('click', saveService);
  $('#hs-pol-fields').addEventListener('change', (e) => {
    const k = e.target?.dataset?.pol;
    if (!k) return;
    updateJournal((jj) => setPolicy(jj, k, e.target.value), 'history');
    rerender();
    setStatus(L('Методика отделения сохранена в журнале.', 'The department policy has been saved in the journal.'));
  });
  document.addEventListener('langchange', () => {
    const kind = $('#hs_sv_kind').value;
    const needs = $('#hs_sv_needs').value;
    $('#hs_sv_kind').innerHTML = Object.entries(SERVICE_KINDS).map(([k, v]) => `<option value="${k}">${esc(v.text())}</option>`).join('');
    $('#hs_sv_needs').innerHTML = SERVICE_NEEDS.map((n) => `<option value="${n}">${esc(serviceNeedsText(n))}</option>`).join('');
    $('#hs_sv_kind').value = kind;
    $('#hs_sv_needs').value = needs;
  });
}
