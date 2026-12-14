// «Журнал и тренды», раздел 2: годовой отчёт по аппарату (с 0.91.0; core/annual-report.js) — выбор периода и отчёт
// для печати и PDF: сводка по пучкам, калибровки (плановые и внеплановые с причинами), выход вне порога и перерывы,
// сигналы контрольных карт, качество пучка, PDD, профили и выходные факторы, дозиметры, ремонт, заключение, подписи.
import { L, refText } from '../core/i18n.js';
import { annualReport, reportTotals, reportYears, yearPeriod, periodError } from '../core/annual-report.js';
import { qualityTolSet } from '../core/journal-quality.js';
import { $, esc, fmt, fmtSigned, today, versionText } from './common.js';
import { getJournal } from './journal-store.js';
import { fmtDate } from './journal-common.js';

let getMachineId = () => '';
let showReport = () => {};
let setStatus = () => {};

const CUSTOM = 'custom';
const pct = (v) => (Number.isFinite(v) ? `${fmtSigned(v, 2)} %` : '—');
const dd = (iso) => (iso ? fmtDate(iso) : '—');
const cell = (v, cls = '') => `<td${cls ? ` class="${cls}"` : ''}>${v}</td>`;
const num = (v) => cell(esc(String(v)), 'v');
const modeText = (m) => ({ cal: L('калибровка', 'calibration'), check: L('проверка в воде', 'check in water'), plates: L('в пластинах', 'in plates') })[m] ?? m;
const caseText = (c) => ({ 1: L('выход', 'output'), 2: L('ремонт', 'service'), 3: L('качество пучка', 'beam quality'), 4: L('дозиметр', 'dosimeter') })[c] ?? '';
const daysText = (n) => L(`${n} сут`, `${n} d`);

/** Период отчёта по полям: { from, to, label }. */
function pickedPeriod() {
  const v = $('#hs_ar_period').value;
  if (v === CUSTOM) return { from: $('#hs_ar_from').value, to: $('#hs_ar_to').value, label: '' };
  return { ...yearPeriod(Number(v), today()), label: v };
}

/** Список периодов: годы с записями аппарата и «свой период». */
export function renderAnnualPicker(j, machineId) {
  const sel = $('#hs_ar_period');
  if (!sel) return;
  const old = sel.value;
  const years = reportYears(j, machineId, today());
  sel.innerHTML = [...years.map((y) => `<option value="${y}">${esc(y === today().slice(0, 4) ? L(`${y} год (по сегодня)`, `${y} (to date)`) : L(`${y} год`, `${y}`))}</option>`), `<option value="${CUSTOM}">${esc(L('свой период…', 'custom period…'))}</option>`].join('');
  sel.value = [...years, CUSTOM].includes(old) ? old : years[0];
  const custom = sel.value === CUSTOM;
  $('#hs-ar-from-f').hidden = !custom;
  $('#hs-ar-to-f').hidden = !custom;
}

// ---------------------------------------------------------------- отчёт
function headHtml(rep, tolKey) {
  const m = rep.machine;
  const p = rep.policy;
  const row = (th, td) => `<tr><th scope="row">${esc(th)}</th><td>${td}</td></tr>`;
  const tol = qualityTolSet(tolKey);
  return `<table class="kv-prot-head"><tbody>
    ${row(L('Учреждение', 'Institution'), esc(rep.org || '—'))}
    ${row(L('Аппарат', 'Machine'), esc([m.name, m.serial ? `${L('№', 'S/N')} ${m.serial}` : ''].filter(Boolean).join(', ') || '—'))}
    ${row(L('Период', 'Period'), esc(`${dd(rep.from)} — ${dd(rep.to)}`))}
    ${row(L('Методика отделения', 'Department policy'), esc(L(
      `калибровка раз в ${p.calDays} сут, порог ${fmt(p.calLimit, 1)} %; проверка выхода раз в ${p.checkDays} сут, порог ${fmt(p.checkLimit, 1)} %; PDD и профили раз в ${p.scanDays} сут; выходные факторы раз в ${p.ofDays} сут`,
      `calibration every ${p.calDays} d, threshold ${fmt(p.calLimit, 1)}%; output check every ${p.checkDays} d, threshold ${fmt(p.checkLimit, 1)}%; PDD and profiles every ${p.scanDays} d; output factors every ${p.ofDays} d`,
    )))}
    ${row(L('Допуск качества пучка', 'Beam quality tolerance'), esc(tolKey === 'tg142'
      ? L(`AAPM TG-142: TPR20,10 ${fmt(tol.photonPct, 0)} %, R50 ${fmt(tol.electronMm, 0)} мм`, `AAPM TG-142: TPR20,10 ${fmt(tol.photonPct, 0)}%, R50 ${fmt(tol.electronMm, 0)} mm`)
      : L(`AAPM MPPG 8.b: TPR20,10 ${fmt(tol.photonPct, 0)} %, R50 ${fmt(tol.electronMm, 0)} мм`, `AAPM MPPG 8.b: TPR20,10 ${fmt(tol.photonPct, 0)}%, R50 ${fmt(tol.electronMm, 0)} mm`)))}
    ${row(L('Отчёт сформирован', 'Report made'), esc(dd(today())))}
  </tbody></table>`;
}

function summaryTable(rep) {
  const rows = rep.beams.map((b) => {
    const o = b.output;
    const unsch = b.cals.filter((c) => c.unscheduled).length;
    const end = b.end ? (b.end.recal ? `<td class="bad">${esc(L('нужна калибровка', 'calibration needed'))}</td>` : b.end.verify ? `<td class="bad">${esc(L('проверить', 'to check'))}</td>` : `<td class="good">${esc(L('в порядке', 'all right'))}</td>`) : cell('—');
    return `<tr><td class="mode">${esc(b.beam.name)}${b.active ? '' : ` <small>${esc(L('(выведен)', '(retired)'))}</small>`}</td>
      ${num(`${b.cals.length}${unsch ? ` (${unsch})` : ''}`)}
      ${num(`${o.n}`)}
      ${cell(o.n ? `${esc(`${fmtSigned(o.mean, 2)} ± ${Number.isFinite(o.sd) ? fmt(o.sd, 2) : '—'}`)}<br><small>${esc(`${fmtSigned(o.min, 2)} … ${fmtSigned(o.max, 2)}`)}</small>` : '—', 'v')}
      ${cell(esc(String(o.over.length)), `v${o.over.length ? ' bad' : ''}`)}
      ${cell(o.maxGap ? esc(daysText(o.maxGap.days)) : '—', `v${o.gapsOver.length ? ' bad' : ''}`)}
      ${cell(esc(String(o.signals.length)), `v${o.signals.length ? ' bad' : ''}`)}
      ${end}</tr>`;
  });
  return `<div class="table-wrap"><table><thead><tr>
    <th>${esc(L('Пучок', 'Beam'))}</th><th class="v">${esc(L('Калибровки (внепл.)', 'Calibrations (unsched.)'))}</th><th class="v">${esc(L('Измерений выхода', 'Output measurements'))}</th>
    <th class="v">${esc(L('Выход, %: среднее ± СКО, мин. … макс.', 'Output, %: mean ± SD, min … max'))}</th><th class="v">${esc(L('Вне порога', 'Over threshold'))}</th>
    <th class="v">${esc(L('Макс. перерыв', 'Longest gap'))}</th><th class="v">${esc(L('Сигналы карты', 'Chart signals'))}</th><th>${esc(L('На конец периода', 'At period end'))}</th>
  </tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function calsTable(rep) {
  const rows = rep.beams.flatMap((b) => b.cals.map((c) => ({ b, c }))).sort((x, y) => String(x.c.date).localeCompare(String(y.c.date)));
  if (!rows.length) return `<p>${esc(L('Калибровок в воде за период нет.', 'No calibrations in water in the period.'))}</p>`;
  return `<div class="table-wrap"><table><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Пучок', 'Beam'))}</th><th class="v">${esc(L('Выход до подстройки', 'Output as found'))}</th><th class="v">${esc(L('После', 'As left'))}</th><th>${esc(L('Камера', 'Chamber'))}</th><th>${esc(L('Калибровка', 'Calibration'))}</th></tr></thead><tbody>
    ${rows.map(({ b, c }) => `<tr>${cell(esc(dd(c.date)))}${cell(esc(b.beam.name), 'mode')}${cell(esc(pct(c.found)), 'v')}${cell(esc(c.adjusted ? pct(c.left) : L('без подстройки', 'not adjusted')), 'v')}${cell(esc(c.imported ? L('из таблицы', 'imported') : c.chamber || '—'))}
      ${c.unscheduled ? `<td class="bad">${esc(L('внеплановая', 'unscheduled'))}${c.reasons.map((r) => `<br><small>${esc(`${caseText(r.case)}: ${r.text}`)}. ${esc(refText(r.ref))}</small>`).join('')}</td>` : cell(esc(L('плановая', 'scheduled')))}</tr>`).join('')}
  </tbody></table></div>`;
}

function eventsTable(rep) {
  const rows = [];
  for (const b of rep.beams) {
    for (const x of b.output.over) rows.push({ date: x.date, beam: b.beam.name, what: L(`${modeText(x.mode)}: ${pct(x.value)} — больше порога методики`, `${modeText(x.mode)}: ${pct(x.value)} exceeds the policy threshold`) });
    for (const s of b.output.signals) rows.push({ date: s.date, beam: b.beam.name, what: L(`сигнал контрольной карты (${s.kind === '3s' ? 'за 3σ' : 'CUSUM'}), ${pct(s.value)}`, `control-chart signal (${s.kind === '3s' ? 'beyond 3σ' : 'CUSUM'}), ${pct(s.value)}`) });
    for (const g of b.output.gapsOver) rows.push({ date: g.from, beam: b.beam.name, what: g.open ? L(`нет измерений выхода с ${dd(g.from)} до конца периода (${daysText(g.days)}) — больше срока методики`, `no output measurements from ${dd(g.from)} to the period end (${daysText(g.days)}), longer than the policy interval`) : L(`перерыв в измерениях выхода ${dd(g.from)} — ${dd(g.to)} (${daysText(g.days)}) — больше срока методики`, `gap in output measurements ${dd(g.from)} – ${dd(g.to)} (${daysText(g.days)}), longer than the policy interval`) });
  }
  if (!rows.length) return `<p>${esc(L('Измерений выхода за порогом, сигналов контрольных карт и перерывов больше срока методики не было.', 'No output measurements over the threshold, control-chart signals or gaps longer than the policy interval.'))}</p>`;
  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return `<div class="table-wrap"><table><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Пучок', 'Beam'))}</th><th>${esc(L('Что', 'What'))}</th></tr></thead><tbody>${rows.map((r) => `<tr>${cell(esc(dd(r.date)))}${cell(esc(r.beam), 'mode')}${cell(esc(r.what))}</tr>`).join('')}</tbody></table></div>`;
}

function qualityTable(rep) {
  const rows = rep.beams.flatMap((b) => b.quality.map((q) => ({ b, q })));
  if (!rows.length) return `<p>${esc(L('Качество пучка в калибровках за период не измерялось.', 'Beam quality was not measured in calibrations in the period.'))}</p>`;
  return `<div class="table-wrap"><table><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Пучок', 'Beam'))}</th><th>${esc(L('Показатель', 'Index'))}</th><th class="v">${esc(L('Значение', 'Value'))}</th><th class="v">${esc(L('Изменение от базы', 'Change from baseline'))}</th><th>${esc(L('Итог', 'Result'))}</th></tr></thead><tbody>
    ${rows.map(({ b, q }) => `<tr>${cell(esc(dd(q.date)))}${cell(esc(b.beam.name), 'mode')}${cell(esc(q.name))}${cell(esc(fmt(q.value, q.digits)), 'v')}${cell(esc(q.status === 'base' ? L('база', 'baseline') : `${fmtSigned(q.deviation, q.r50 ? 1 : 2)} ${q.unit}`), 'v')}${q.status === 'out' ? `<td class="bad">${esc(L(`вне допуска ±${fmt(q.tol, q.r50 ? 0 : 1)} ${q.unit}`, `out of ±${fmt(q.tol, q.r50 ? 0 : 1)} ${q.unit}`))}</td>` : cell(esc(q.status === 'base' ? '—' : L('в допуске', 'within tolerance')))}</tr>`).join('')}
  </tbody></table></div>`;
}

function scanTable(rep) {
  const rows = rep.beams.filter((b) => b.scan.n || b.of.n);
  if (!rows.length) return `<p>${esc(L('Измерений PDD, профилей и выходных факторов за период нет.', 'No PDD, profile or output factor measurements in the period.'))}</p>`;
  const cnt = (x, word) => (x.n ? `${x.n}${x.nOut ? L(`, вне допуска ${x.nOut}`, `, ${x.nOut} out`) : ''}${word}` : '—');
  return `<div class="table-wrap"><table><thead><tr><th>${esc(L('Пучок', 'Beam'))}</th><th>${esc(L('PDD и профили (измерений)', 'PDD and profiles (measurements)'))}</th><th>${esc(L('Даты', 'Dates'))}</th><th>${esc(L('Выходные факторы (полей)', 'Output factors (fields)'))}</th><th>${esc(L('Даты', 'Dates'))}</th></tr></thead><tbody>
    ${rows.map((b) => `<tr>${cell(esc(b.beam.name), 'mode')}${b.kind === 'cobalt' ? cell('—') : cell(esc(cnt(b.scan, '')), b.scan.nOut ? 'bad' : '')}${cell(esc(b.scan.dates.map(dd).join(', ') || '—'))}${cell(esc(b.of.n ? `${b.of.fields}${b.of.nOut ? L(`, вне допуска ${b.of.nOut}`, `, ${b.of.nOut} out`) : ''}` : '—'), b.of.nOut ? 'bad' : '')}${cell(esc(b.of.dates.map(dd).join(', ') || '—'))}</tr>`).join('')}
  </tbody></table></div>`;
}

function dosimetryTable(rep, to) {
  const { chambers, electrometers } = rep.dosimetry;
  if (!chambers.length && !electrometers.length) return `<p>${esc(L('Измерений выхода с камерой за период нет.', 'No output measurements with a chamber in the period.'))}</p>`;
  const dueCell = (d, assumed) => (d ? cell(esc(`${dd(d)}${assumed ? L(' (3 года от калибровки)', ' (3 years from calibration)') : ''}`), d < to ? 'bad' : '') : cell('—'));
  const ch = chambers.map((c) => `<tr>${cell(esc(c.text), 'mode')}${cell(esc(c.cert || '—'))}${dueCell(c.dueDate, c.dueAssumed)}${num(c.uses)}
    ${cell(esc(c.source.n ? L(`${c.source.n}: ${fmtSigned(c.source.min, 2)} … ${fmtSigned(c.source.max, 2)} %${c.source.nOut ? `, вне допуска ${c.source.nOut}` : ''}`, `${c.source.n}: ${fmtSigned(c.source.min, 2)} … ${fmtSigned(c.source.max, 2)}%${c.source.nOut ? `, ${c.source.nOut} out` : ''}`) : '—'), c.source.nOut || c.source.nSignals ? 'bad' : '')}
    ${cell(esc(c.second.n ? L(`${c.second.n}${c.second.nSignals ? `, сигналов ${c.second.nSignals}` : ''}`, `${c.second.n}${c.second.nSignals ? `, ${c.second.nSignals} signals` : ''}`) : '—'), c.second.nSignals ? 'bad' : '')}</tr>`);
  const el = electrometers.map((e) => `<tr>${cell(esc(e.text), 'mode')}${cell('—')}${dueCell(e.dueDate, false)}${num(e.uses)}${cell('—')}${cell('—')}</tr>`);
  return `<div class="table-wrap"><table><thead><tr><th>${esc(L('Средство измерений', 'Instrument'))}</th><th>${esc(L('Свидетельство на конец периода', 'Certificate at period end'))}</th><th>${esc(L('Действует до', 'Valid until'))}</th><th class="v">${esc(L('Измерений', 'Measurements'))}</th><th>${esc(L('⁹⁰Sr за период', '⁹⁰Sr in the period'))}</th><th>${esc(L('Вторая камера', 'Second chamber'))}</th></tr></thead><tbody>${[...ch, ...el].join('')}</tbody></table></div>`;
}

function servicesTable(rep) {
  if (!rep.services.length) return `<p>${esc(L('Записей о ремонте и сервисе за период нет.', 'No service records in the period.'))}</p>`;
  return `<div class="table-wrap"><table><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th>${esc(L('Работа', 'Work'))}</th><th>${esc(L('Пучки', 'Beams'))}</th><th>${esc(L('После неё', 'Afterwards'))}</th><th>${esc(L('Сотрудник', 'Staff'))}</th></tr></thead><tbody>
    ${rep.services.map((s) => `<tr>${cell(esc(dd(s.date)))}${cell(esc([s.kindText, s.what].filter(Boolean).join(': ')))}${cell(esc(s.beamNames.join(', ') || L('все', 'all')))}${cell(esc(s.needsText))}${cell(esc(s.staff || '—'))}</tr>`).join('')}
  </tbody></table></div>`;
}

function conclusion(rep) {
  const t = reportTotals(rep);
  const out = [];
  out.push(L(`Калибровок пучков в воде за период: ${t.cals}, из них внеплановых: ${t.unscheduled}. Измерений выхода: ${t.outputs}, за порогом методики: ${t.over}. Сигналов контрольных карт: ${t.signals}. Записей о ремонте: ${t.services}.`, `Beam calibrations in water in the period: ${t.cals}, unscheduled: ${t.unscheduled}. Output measurements: ${t.outputs}, over the policy threshold: ${t.over}. Control-chart signals: ${t.signals}. Service records: ${t.services}.`));
  if (t.gapsOver) out.push(L(`Перерывов в измерениях выхода больше срока методики: ${t.gapsOver}.`, `Gaps in output measurements longer than the policy interval: ${t.gapsOver}.`));
  if (t.recalAtEnd.length) out.push(L(`На конец периода нужна внеплановая калибровка: ${t.recalAtEnd.join(', ')}.`, `At the period end an unscheduled calibration is needed: ${t.recalAtEnd.join(', ')}.`));
  if (t.verifyAtEnd.length) out.push(L(`На конец периода проверить: ${t.verifyAtEnd.join(', ')}.`, `At the period end to check: ${t.verifyAtEnd.join(', ')}.`));
  if (!t.recalAtEnd.length && !t.verifyAtEnd.length && rep.beams.length) out.push(L('На конец периода отметок о внеплановой калибровке нет.', 'At the period end no beam needs an unscheduled calibration.'));
  return out;
}

const signHtml = () => {
  const line = (role) => `<tr><th scope="row">${esc(role)}</th><td class="sig-name">&nbsp;</td><td class="sig-gap"></td><td class="sig-line">&nbsp;</td></tr>
    <tr class="sig-cap"><th></th><td>${esc(L('должность, ФИО', 'position, name'))}</td><td class="sig-gap"></td><td>${esc(L('подпись', 'signature'))}</td></tr>`;
  return `<table class="kv-prot-sign"><tbody>${line(L('Отчёт составил', 'Prepared by'))}${line(L('Отчёт проверил', 'Checked by'))}</tbody></table>`;
};

/** Отчёт по аппарату: { title, html, fileTitle } или { error }. */
export function annualReportView(j, machineId, from, to, tolKey) {
  const rep = annualReport(j, machineId, { from, to, tolKey });
  if (rep.error) return { error: rep.error };
  const year = from.endsWith('-01-01') && from.slice(0, 4) === to.slice(0, 4) && (to.endsWith('-12-31') || to === today()) ? from.slice(0, 4) : '';
  const span = year || `${dd(from)} — ${dd(to)}`;
  const title = year ? L(`Годовой отчёт: ${rep.machine.name || '—'}, ${year}`, `Annual report: ${rep.machine.name || '—'}, ${year}`) : L(`Отчёт по аппарату: ${rep.machine.name || '—'}, ${span}`, `Machine report: ${rep.machine.name || '—'}, ${span}`);
  let n = 0;
  const sec = (h, body, note = '') => `<h4 class="kv-prot-h">${(n += 1)}. ${esc(h)}</h4>${body}${note ? `<p class="kv-prot-note">${esc(note)}</p>` : ''}`;
  const parts = [
    headHtml(rep, tolKey),
    sec(L('Сводка по пучкам', 'Summary by beam'), summaryTable(rep), L(
      'Выход — отклонение от номинала (у ⁶⁰Co — от ожидаемой мощности дозы) во всех измерениях периода: калибровках (до подстройки), проверках в воде и в пластинах. Вне порога — больше порога методики (у калибровки — порога калибровки). Наибольший перерыв — между измерениями выхода, считая от последнего измерения до периода и до конца периода. На конец периода — состояние пучка по журналу на эту дату (правило внеплановой калибровки, раздел «Состояние пучков»).',
      'Output is the deviation from nominal (for ⁶⁰Co, from the expected dose rate) in all output measurements of the period: calibrations (as found), checks in water and in plates. Over threshold: above the policy threshold (for a calibration, the calibration threshold). Longest gap: between output measurements, counting from the last measurement before the period and to the period end. At period end: the beam state from the journal on that date (unscheduled calibration rule, Beam status section).',
    )),
    sec(L('Калибровки в воде', 'Calibrations in water'), calsTable(rep), L(
      'Внеплановая — перед калибровкой у пучка была отметка «нужна внеплановая калибровка» (выход за порогом, ремонт, качество пучка, дозиметр); причины — по журналу накануне калибровки. AAPM MPPG 8.b (2023), табл. 4, D1, разд. 8.8, 9.2.2; IAEA TRS-398 Rev.1, разд. 4.3, 4.4.2.',
      'Unscheduled: the beam was marked “unscheduled calibration needed” before the calibration (output over threshold, service, beam quality, dosimeter); reasons from the journal on the day before. AAPM MPPG 8.b (2023), Table 4, D1, Sec. 8.8, 9.2.2; IAEA TRS-398 Rev.1, Sec. 4.3, 4.4.2.',
    )),
    sec(L('Выход за порогом, сигналы контрольных карт, перерывы', 'Output over threshold, control-chart signals, gaps'), eventsTable(rep)),
    sec(L('Качество пучка по калибровкам', 'Beam quality by calibrations'), qualityTable(rep), L('Допуск — AAPM MPPG 8.b, табл. 4, D3, D4 или AAPM TG-142, табл. III (переключатель раздела «Качество пучка по калибровкам»).', 'Tolerance: AAPM MPPG 8.b, Table 4, D3, D4 or AAPM TG-142, Table III (switch of the Beam quality by calibrations section).')),
  ];
  parts.push(sec(L('PDD, профили и выходные факторы', 'PDD, profiles and output factors'), scanTable(rep), L('Измерения листов «PDD и профили» и «Выходные факторы» относительно базы пучка; допуски — AAPM MPPG 8.b, табл. 4, D2–D4, D11.', 'Measurements of the PDD and profiles and Output factors sheets against the beam baseline; tolerances: AAPM MPPG 8.b, Table 4, D2–D4, D11.')));
  parts.push(sec(L('Дозиметрическое оборудование', 'Dosimetry equipment'), dosimetryTable(rep, to), L('Камеры и электрометры, которыми мерили выход пучков аппарата в периоде. Срок свидетельства камеры, если «Действует до» не задано, — три года от калибровки (IAEA TRS-398 Rev.1, разд. 4.3); ⁹⁰Sr — отклонение от исходного значения (разд. 4.4.2).', 'Chambers and electrometers used for output measurements of the machine in the period. The chamber certificate due date, if Valid until is not set, is three years from calibration (IAEA TRS-398 Rev.1, Sec. 4.3); ⁹⁰Sr: deviation from the reference value (Sec. 4.4.2).')));
  parts.push(sec(L('Ремонт и сервис аппарата', 'Machine service and repairs'), servicesTable(rep), L('Испытания после ремонта — AAPM MPPG 8.b, разд. 8.8.', 'Testing after maintenance: AAPM MPPG 8.b, Sec. 8.8.')));
  parts.push(`<h4 class="kv-prot-h">${esc(L('Заключение', 'Conclusion'))}</h4><p>${conclusion(rep).map(esc).join('<br>')}</p>`);
  parts.push(`<div class="prot-end">${signHtml()}<p class="kv-prot-ver">${esc(L(`Отчёт: калькулятор «Клиническая дозиметрия», ${versionText()}, https://mesava.github.io/Reference-dosimetry/`, `Report: Clinical Dosimetry calculator, ${versionText()}, https://mesava.github.io/Reference-dosimetry/`))}</p></div>`);
  const fileTitle = [L('Отчёт', 'Report'), rep.machine.name, year || `${from}_${to}`].filter(Boolean).join('_');
  return { title, html: parts.join(''), fileTitle };
}

export function initAnnualReport({ machineId, show, status }) {
  getMachineId = machineId;
  showReport = show;
  setStatus = status;
  $('#hs_ar_period').addEventListener('change', (e) => {
    const custom = e.target.value === CUSTOM;
    $('#hs-ar-from-f').hidden = !custom;
    $('#hs-ar-to-f').hidden = !custom;
    if (custom && !$('#hs_ar_from').value) {
      const t = today();
      $('#hs_ar_to').value = t;
      $('#hs_ar_from').value = `${Number(t.slice(0, 4)) - 1}${t.slice(4)}`;
    }
  });
  $('#hs-ar-make').addEventListener('click', () => {
    const p = pickedPeriod();
    const err = periodError(p.from, p.to);
    $('#hs-ar-err').textContent = err;
    $('#hs-ar-err').hidden = !err;
    if (err) return;
    showReport(`annual|${getMachineId()}|${p.from}|${p.to}`);
    setStatus(L('Отчёт сформирован ниже. «Сохранить в PDF» — для печати и подписи.', 'The report is below. Use Save as PDF to print and sign it.'));
  });
  document.addEventListener('langchange', () => renderAnnualPicker(getJournal(), getMachineId()));
}
