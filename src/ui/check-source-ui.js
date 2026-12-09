// «Журнал и тренды», «Контроль дозиметра»: проверка камеры МВ контрольным источником ⁹⁰Sr (core/check-source.js,
// с 0.84.0) — ввод проверки, итог, запись в журнал, контрольная карта ряда, таблица, перенос разброса в бюджет.
import { L, refText } from '../core/i18n.js';
import { chamberText, electrometerText, activeOnly, electrometerOf } from '../core/journal.js';
import { computeSourceCheck, recordSourceCheck, removeSourceCheck, sourceChambers, sourceSeries, sourceStabilityNote, checkSourceOf, hasCheckSource, CS_REF, CS_MIN_POINTS } from '../core/check-source.js';
import { $, esc, fmt, fmtSigned, armButton, today } from './common.js';
import { getJournal, updateJournal } from './journal-store.js';
import { fmtDate } from './journal-common.js';
import { drawChart, legendHtml, segmentLine, trendLine, signalsHtml, pointRules } from './journal-spc-ui.js';

let chamberId = '';
let setStatus = () => {};
let toBudget = () => {};
let last = null; // ряд выбранной камеры

const FIELDS = ['date', 'T', 'P', 'P_unit', 'M', 'staff'];
const input = () => ({ chamberId, electrometerId: $('#hs_cs_el').value, ...Object.fromEntries(FIELDS.map((k) => [k, $(`#hs_cs_${k}`).value])) });

/** Электрометр по умолчанию: тот, что был в последней проверке камеры, иначе первый действующий. */
function defaultElectrometer(j) {
  const recs = (j.sourceChecks ?? []).filter((x) => x.chamberId === chamberId);
  const lastEl = recs.at(-1)?.electrometerId;
  return lastEl && electrometerOf(j, lastEl) ? lastEl : activeOnly(j.electrometers)[0]?.id ?? '';
}

function renderResult() {
  const j = getJournal();
  const box = $('#hs-cs-result');
  const f = input();
  const blank = !String(f.M).trim() && !String(f.T).trim() && !String(f.P).trim();
  if (!chamberId || blank) {
    box.innerHTML = '';
    $('#hs-cs-save').disabled = true;
    return;
  }
  const r = computeSourceCheck(j, f, { today: today() });
  $('#hs-cs-save').disabled = !r.ok;
  if (!r.ok) {
    box.innerHTML = `<ul class="imp-msgs">${r.errors.map((e) => `<li class="st-out">${esc(e)}</li>`).join('')}</ul>`;
    return;
  }
  box.innerHTML = `<p class="imp-sum"><b>${esc(L(`Отклонение ${fmtSigned(r.deviation, 2)} %`, `Deviation ${fmtSigned(r.deviation, 2)}%`))}</b> <span class="chip ${r.status === 'out' ? 'warn' : 'good'}">${esc(r.status === 'out' ? L(`вне допуска ±${fmt(r.tol, r.tol % 1 ? 1 : 0)} %`, `out of tolerance ±${fmt(r.tol, r.tol % 1 ? 1 : 0)}%`) : L(`в допуске ±${fmt(r.tol, r.tol % 1 ? 1 : 0)} %`, `within tolerance ±${fmt(r.tol, r.tol % 1 ? 1 : 0)}%`))}</span></p>
    <p class="sub-hint">${esc(L(
      `M = ${fmt(r.mean, 4)} · k_TP ${fmt(r.kTP, 4)} · k_elec ${fmt(r.kelec, 4)} = ${fmt(r.M, 4)} нКл; ожидаемое ${fmt(r.base.ref, 4)} · ${fmt(r.decay, 5)} (распад за ${r.days} сут) = ${fmt(r.expected, 4)} нКл${r.n > 1 ? `; разброс показаний ${fmt(r.relSd, 3)} %` : ''}.`,
      `M = ${fmt(r.mean, 4)} · k_TP ${fmt(r.kTP, 4)} · k_elec ${fmt(r.kelec, 4)} = ${fmt(r.M, 4)} nC; expected ${fmt(r.base.ref, 4)} · ${fmt(r.decay, 5)} (decay over ${r.days} d) = ${fmt(r.expected, 4)} nC${r.n > 1 ? `; reading scatter ${fmt(r.relSd, 3)}%` : ''}.`,
    ))}</p>${r.warns.length ? `<ul class="imp-msgs">${r.warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
}

function renderSeries(j) {
  const ser = sourceSeries(j, chamberId);
  last = ser;
  const has = ser.points.length > 0;
  for (const id of ['#hs-cs-chart', '#hs-cs-legend', '#hs-cs-summary']) $(id).hidden = !has;
  $('#hs-cs-table').closest('details').hidden = !has;
  $('#hs-cs-unc').closest('.actions').hidden = !has;
  if (!has) return;
  const { chart } = ser;
  drawChart($('#hs-cs-chart'), chart, {
    tol: ser.tol,
    label: L(`Контрольный источник: ${chamberText(ser.chamber)}`, `Check source: ${chamberText(ser.chamber)}`),
    yLabel: L('Отклонение от ожидаемого, %', 'Deviation from expected, %'),
    check: () => false,
    pointTitle: (p) => `${fmtDate(p.date)}: ${fmtSigned(p.value, 2)} %${Number.isFinite(p.z) ? `, ${fmtSigned(p.z, 1)}σ` : ''}${pointRules(p)}`,
  });
  $('#hs-cs-legend').innerHTML = legendHtml([
    [{ cls: 't1' }, L('проверка', 'check')],
    [{ cls: 'sig', shape: 'square' }, L('сигнал карты', 'chart signal')],
    [{ line: true, cls: 'cl' }, L('центральная линия', 'centre line')],
    [{ line: true, cls: 'lim2' }, '±2σ'],
    [{ line: true, cls: 'lim3', dashed: true }, '±3σ'],
    [{ line: true, cls: 'aux', dashed: true }, L('допуск', 'tolerance')],
  ]);
  const st = ser.stats;
  const lines = [segmentLine(chart), trendLine(chart, ser.tol)].filter(Boolean);
  lines.push(Number.isFinite(ser.u)
    ? esc(L(`Разброс проверок текущего отсчёта: s = ${fmt(ser.u, 2)} % по ${st.n} проверкам (с ${fmtDate(st.from)} по ${fmtDate(st.to)}) — оценка сверху долговременной стабильности дозиметра; её можно перенести в бюджет неопределённости.`, `Scatter of the checks in the current count: s = ${fmt(ser.u, 2)}% over ${st.n} checks (from ${fmtDate(st.from)} to ${fmtDate(st.to)}): an upper estimate of the long-term stability of the dosimeter; it can be transferred to the uncertainty budget.`))
    : esc(L(`Разброс оценивается с ${CS_MIN_POINTS} проверок текущего отсчёта (сейчас ${st.n}).`, `The scatter is estimated from ${CS_MIN_POINTS} checks of the current count (now ${st.n}).`)));
  $('#hs-cs-summary').innerHTML = `${lines.map((x) => `<p>${x}</p>`).join('')}${signalsHtml(chart, () => '', L('Сигналов нет: отклик камеры меняется в пределах обычного разброса.', 'No signals: the chamber response varies within its usual scatter.'))}<p class="sub-hint">${esc(refText(CS_REF))}</p>`;
  const recs = (j.sourceChecks ?? []).filter((x) => x.chamberId === chamberId).slice().reverse();
  $('#hs-cs-table').innerHTML = `<table class="factors"><thead><tr><th>${esc(L('Дата', 'Date'))}</th><th class="v">${esc(L('M, нКл', 'M, nC'))}</th><th class="v">${esc(L('Ожидаемое, нКл', 'Expected, nC'))}</th><th class="v">${esc(L('Отклонение', 'Deviation'))}</th><th>${esc(L('Электрометр', 'Electrometer'))}</th><th>${esc(L('Сотрудник', 'Staff'))}</th><th></th></tr></thead><tbody>${recs
    .map((r) => {
      const s = r.summary || {};
      return `<tr><td>${esc(fmtDate(r.date))}</td><td class="v">${esc(fmt(s.M, 4))}</td><td class="v">${esc(fmt(s.expected, 4))}</td><td class="v${s.status === 'out' ? ' st-out' : ''}">${esc(`${fmtSigned(s.deviation, 2)} %`)}</td><td>${esc(electrometerText(electrometerOf(j, r.electrometerId)) || '—')}</td><td>${esc(r.staff || '')}</td><td><button type="button" class="link-btn danger" data-cs-del="${esc(r.id)}">${esc(L('Удалить', 'Delete'))}</button></td></tr>`;
    })
    .join('')}</tbody></table>`;
  for (const btn of $('#hs-cs-table').querySelectorAll('[data-cs-del]')) {
    armButton(btn, btn.textContent, () => L('Удалить?', 'Delete?'), () => {
      updateJournal((jj) => removeSourceCheck(jj, btn.dataset.csDel), 'history');
      setStatus(L('Проверка удалена из журнала. Сохраните журнал в файл.', 'The check has been deleted from the journal. Save the journal to the file.'));
    });
  }
  const unc = $('#hs-cs-unc');
  unc.disabled = !Number.isFinite(ser.u);
  unc.title = Number.isFinite(ser.u) ? '' : L(`Нужно не меньше ${CS_MIN_POINTS} проверок в текущем отсчёте.`, `At least ${CS_MIN_POINTS} checks in the current count are needed.`);
}

/** Блок «Контрольный источник ⁹⁰Sr» раздела «Контроль дозиметра». */
export function renderSourceChecks() {
  const j = getJournal();
  const box = $('#hs-src-box');
  if (!box) return;
  const list = sourceChambers(j);
  if (!list.some((c) => c.id === chamberId)) chamberId = list[0]?.id ?? '';
  let none = box.querySelector('.hs-none');
  if (!none) {
    none = document.createElement('p');
    none.className = 'chart-empty hs-none';
    none.setAttribute('data-i18n-skip', '');
    box.querySelector('h3').after(none);
  }
  none.textContent = L('Камер с контрольным источником пока нет: в «Оборудовании», в карточке камеры, задайте исходное значение контрольного источника ⁹⁰Sr и его дату.', 'No chambers with a check source yet: in Equipment, in the chamber card, set the ⁹⁰Sr check-source reference value and its date.');
  none.hidden = !!list.length;
  for (const el of box.querySelectorAll(':scope > :not(h3):not(.hs-none)')) el.hidden = !list.length;
  if (!list.length) return;
  $('#hs_cs_chamber').innerHTML = list.map((c) => `<option value="${esc(c.id)}"${c.id === chamberId ? ' selected' : ''}>${esc(`${chamberText(c)}${checkSourceOf(c).model ? ` — ${checkSourceOf(c).model}` : ''}${hasCheckSource(c) ? '' : L(' (нет исходного значения)', ' (no reference value)')}`)}</option>`).join('');
  const els = activeOnly(j.electrometers, $('#hs_cs_el').value);
  const elCur = els.some((e) => e.id === $('#hs_cs_el').value) ? $('#hs_cs_el').value : defaultElectrometer(j);
  $('#hs_cs_el').innerHTML = els.map((e) => `<option value="${esc(e.id)}"${e.id === elCur ? ' selected' : ''}>${esc(electrometerText(e) || L('электрометр', 'electrometer'))}</option>`).join('');
  const d = $('#hs_cs_date');
  if (!d.value) d.value = today();
  d.max = today();
  renderResult();
  renderSeries(j);
}

/** Замечание для бюджета неопределённости: разброс ряда выбранной камеры. */
export function initSourceChecks({ status, budget }) {
  setStatus = status;
  toBudget = budget;
  $('#hs_cs_chamber').addEventListener('change', (e) => {
    chamberId = e.target.value;
    $('#hs_cs_el').value = '';
    renderSourceChecks();
  });
  for (const id of ['#hs_cs_el', ...FIELDS.map((k) => `#hs_cs_${k}`)]) {
    $(id).addEventListener('input', renderResult);
    $(id).addEventListener('change', renderResult);
  }
  $('#hs-cs-save').addEventListener('click', () => {
    let res = null;
    updateJournal((j) => {
      res = recordSourceCheck(j, input(), { today: today() });
      return res.journal ?? j;
    }, 'history');
    if (res?.error) {
      setStatus(res.error);
      return;
    }
    $('#hs_cs_M').value = '';
    renderSourceChecks();
    setStatus(res.replaced
      ? L('Проверка за эту дату заменена. Сохраните журнал в файл.', 'The check for this date has been replaced. Save the journal to the file.')
      : L('Проверка контрольным источником записана в журнал. Сохраните журнал в файл.', 'The check-source check has been recorded to the journal. Save the journal to the file.'));
  });
  $('#hs-cs-unc').addEventListener('click', () => {
    if (!last || !Number.isFinite(last.u)) return;
    toBudget(last.u, sourceStabilityNote(getJournal(), last));
  });
}
