// Раздел «Система планирования», лист «Отчёт» (#tps/report, с 0.97.0): отчёт о вводе модели в работу по AAPM MPPG 5.b,
// прил. A (core/tps-report.js) — форма организационных пунктов, ограничений и решения (в журнал, у системы) и сам
// отчёт для печати и подписи.
import { L } from '../core/i18n.js';
import { REGIONS, algoText, tpsText, productText, checkStatus, machineLabel } from '../core/tps.js';
import { REPORT_ITEMS, REPORT_DECISIONS, tpsReport } from '../core/tps-report.js';
import { TECDOC_CASES } from '../core/tps-tecdoc.js';
import { esc, fmt, today, versionText } from './common.js';
import { fmtDate } from './journal-common.js';
import { tpsTip } from './tps-tips.js';

const fin = Number.isFinite;
const opt = (v, t, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`;
const ST = {
  pass: () => L('в допуске', 'within tolerance'),
  out: () => L('вне допуска', 'out of tolerance'),
  none: () => L('не проведён', 'not done'),
  na: () => L('не применим', 'not applicable'),
};
const tolNum = (v) => fmt(v, Math.abs(v - Math.round(v)) < 1e-9 ? 0 : Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 ? 1 : 2);
function tolOf(t) {
  if (t.mode === 'routine') return L('1 %/1 мм к опорному расчёту', '1%/1 mm to the reference');
  const parts = Object.entries(t.regions ?? {}).map(([r, v]) => (fin(v) ? `${r === 'red' ? '±' : ''}${tolNum(v)}${REGIONS[r]?.unit === 'mm' ? ` ${L('мм', 'mm')}` : REGIONS[r]?.unit === '%' ? ' %' : ''}` : L('без числа', 'no figure')));
  return `${parts.join(' / ')}${t.gamma ? `; γ 3 %/2 ${L('мм', 'mm')} > 95 %` : ''}`;
}

/** Форма (не печатается): организационные пункты, ограничения, независимая проверка, решение. */
export function reportFormHtml(j, systems, rep) {
  const r = rep.report;
  const items = REPORT_ITEMS.map((i) => {
    const v = r.items[i.id] ?? { done: false, note: '' };
    return `<tr><td><b>${esc(i.id)}</b></td><td><label class="chk"><input type="checkbox" data-rep-item="${esc(i.id)}" data-f="done"${v.done ? ' checked' : ''}> ${esc(i.title())}</label></td><td><input type="text" data-rep-item="${esc(i.id)}" data-f="note" value="${esc(v.note)}" aria-label="${esc(L('Примечание', 'Notes'))}"></td></tr>`;
  }).join('');
  return `<section class="start-card plates-card no-print"><h2><span class="step-no">1</span> <span${tpsTip('report')}>${esc(L('Отчёт о вводе модели в работу', 'Model commissioning report'))}</span></h2>
    <div class="grid">
      <div class="field"><label for="tps_rsys">${esc(L('Система планирования', 'Planning system'))}</label><select id="tps_rsys" data-sel="tpsId">${systems.map((s) => opt(s.id, tpsText(s), rep.tps.id)).join('')}</select></div>
      <div class="field"><label for="tps_rdate">${esc(L('Дата отчёта', 'Report date'))}</label><input type="date" id="tps_rdate" data-rep="date" value="${esc(r.date || today())}"></div>
      <div class="field span-2"><label for="tps_rdec">${esc(L('Решение', 'Decision'))}</label><select id="tps_rdec" data-rep="decision">${opt('', L('— не принято —', '— not made —'), r.decision)}${Object.entries(REPORT_DECISIONS).map(([k, f]) => opt(k, f(), r.decision)).join('')}</select></div>
    </div>
    <h3 class="tps-h3">${esc(L('Подготовка (прил. A, пункты 1–4)', 'Preparation (App. A, items 1–4)'))}</h3>
    <div class="table-wrap"><table class="factors tps-rep-items"><tbody>${items}</tbody></table></div>
    <div class="grid">
      <div class="field span-2"><label for="tps_rlim">${esc(L('Ограничения модели и где её применять нельзя', 'Model limitations and where it must not be used'))}</label><textarea id="tps_rlim" data-rep="limits" rows="3">${esc(r.limits)}</textarea></div>
      <div class="field span-2"><label for="tps_rpeer">${esc(L('Независимая проверка (кто, что проверил)', 'Peer review (who, what was reviewed)'))}</label><textarea id="tps_rpeer" data-rep="peer" rows="3">${esc(r.peer)}</textarea></div>
    </div>
    <p class="sub-hint">${esc(L('Тесты 5.1–9.1 и случаи TECDOC-1583 берутся из журнала (последняя проверка каждой ячейки реестра); отметки и текст здесь сохраняются у системы в журнале.', 'Tests 5.1–9.1 and the TECDOC-1583 cases come from the journal (the last check of each registry cell); the marks and text here are stored with the system in the journal.'))}</p></section>`;
}

/** Сам отчёт (печатается). */
export function reportBodyHtml(j, rep) {
  const { tps, report: r } = rep;
  let n = 0;
  const sec = (h, body, note = '') => `<h4 class="kv-prot-h">${(n += 1)}. ${esc(h)}</h4>${body}${note ? `<p class="kv-prot-note">${esc(note)}</p>` : ''}`;
  const beamsAll = [...new Map(rep.algs.flatMap((a) => a.reg.kinds.flatMap((k) => k.beams)).map((b) => [b.beam.id, b])).values()];
  const head = `<table class="kv-prot-head"><tbody>
    <tr><th>${esc(L('Учреждение', 'Institution'))}</th><td>${esc([j.institution, j.department].filter(Boolean).join(', ') || '—')}</td></tr>
    <tr><th>${esc(L('Система планирования', 'Planning system'))}</th><td>${esc(`${tpsText(tps)} — ${productText(tps.product)}`)}</td></tr>
    <tr><th>${esc(L('В работе с', 'In use since'))}</th><td>${esc(tps.since ? fmtDate(tps.since) : '—')}</td></tr>
    <tr><th>${esc(L('Алгоритмы', 'Algorithms'))}</th><td>${esc(tps.algorithms.map((a) => `${algoText(a)}${a.version ? ` ${a.version}` : ''}${a.grid ? `, ${L('сетка', 'grid')} ${a.grid} ${L('мм', 'mm')}` : ''}`).join('; ') || '—')}</td></tr>
    <tr><th>${esc(L('Пучки', 'Beams'))}</th><td>${esc(beamsAll.map((b) => `${b.beam.name || '—'} (${[b.machine, ...(b.twins ?? []).map((t) => t.machine)].map((m) => machineLabel(j, m)).join(' = ')})`).join('; ') || '—')}</td></tr>
    <tr><th>${esc(L('Дата отчёта', 'Report date'))}</th><td>${esc(fmtDate(r.date || today()))}</td></tr></tbody></table>`;
  const items = `<table class="factors"><thead><tr><th>№</th><th>${esc(L('Задача', 'Objective'))}</th><th>${esc(L('Выполнено', 'Done'))}</th><th>${esc(L('Примечание', 'Notes'))}</th></tr></thead><tbody>${REPORT_ITEMS.map((i) => {
    const v = r.items[i.id];
    return `<tr><td>${esc(i.id)}</td><td>${esc(i.title())}</td><td>${esc(v?.done ? L('да', 'yes') : '—')}</td><td>${esc(v?.note || '')}</td></tr>`;
  }).join('')}</tbody></table>`;
  const parts = [head, sec(L('Подготовка и построение модели', 'Preparation and modelling'), items, L('AAPM MPPG 5.b, прил. A, пункты 1–4; разд. 3, 4.', 'AAPM MPPG 5.b, App. A, items 1–4; Secs 3, 4.'))];
  for (const a of rep.algs) {
    for (const k of a.reg.kinds) {
      const rows = k.tests.map((row) => `<tr><td><b>${esc(row.test.id)}</b> ${esc(row.test.title())}</td><td>${esc(tolOf(row.test))}</td>${row.cells.map((c) => `<td class="st-${c.status}">${esc(ST[c.status]?.() ?? '—')}${c.last && c.status !== 'na' ? `<br><small>${esc(fmtDate(c.last.date))}${c.plansNeed ? ` · ${c.plans}/${c.plansNeed}` : ''}${c.last.verdict ? ` · ${L('решение физика', 'physicist decision')}` : ''}</small>` : ''}${c.status === 'na' && c.reason ? `<br><small>${esc(c.reason)}</small>` : ''}</td>`).join('')}</tr>`).join('');
      parts.push(sec(L(`${algoText(a.alg)}: ${k.kind === 'electron' ? 'электроны' : 'фотоны'} — тесты AAPM MPPG 5.b`, `${algoText(a.alg)}: ${k.kind === 'electron' ? 'electrons' : 'photons'}, AAPM MPPG 5.b tests`),
        `<table class="factors tps-rep-reg"><thead><tr><th>${esc(L('Тест', 'Test'))}</th><th>${esc(L('Допуск', 'Tolerance'))}</th>${k.beams.map((b) => `<th>${esc(b.beam.name || '—')}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`,
        L('Последняя проверка каждой ячейки; несколько кривых или планов теста — по худшей. AAPM MPPG 5.b, табл. 4–10, прил. A; 9.1 — разд. 9.1.', 'The last check of each cell; several curves or plans of a test: the worst. AAPM MPPG 5.b, Tables 4–10, App. A; 9.1: Sec. 9.1.')));
    }
    if (a.tecdoc.length) {
      const ids = ['A1', ...TECDOC_CASES.map((c) => c.id)];
      const rows = ids.map((id) => `<tr><td>${esc(id === 'A1' ? L('Контур фантома', 'Phantom contour') : `${L('Случай', 'Case')} ${id}: ${TECDOC_CASES.find((c) => c.id === id).title()}`)}</td>${a.tecdoc.map((x) => {
        const c = x.last[id];
        const st = c ? checkStatus(c) : 'none';
        const m = c?.summary?.regions?.[0]?.maxAbs;
        return `<td class="st-${st}">${esc(ST[st]())}${c ? `<br><small>${esc(`${fmtDate(c.date)} · ${c.tecdoc?.phantom ?? ''}${fin(m) ? ` · ${fmt(m, id === 'A1' ? 1 : 2)} ${id === 'A1' ? L('мм', 'mm') : '%'}` : ''}`)}</small>` : ''}</td>`;
      }).join('')}</tr>`).join('');
      parts.push(sec(L(`${algoText(a.alg)}: клинические случаи IAEA TECDOC-1583`, `${algoText(a.alg)}: IAEA TECDOC-1583 clinical cases`),
        `<table class="factors"><thead><tr><th>${esc(L('Случай', 'Case'))}</th>${a.tecdoc.map((x) => `<th>${esc(x.beam.beam.name || '—')}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`,
        L('Последняя запись каждого случая; наибольшее отклонение по формуле A.1. IAEA TECDOC-1583, прил. A, табл. A.18.', 'The last record of each case; largest deviation by formula A.1. IAEA TECDOC-1583, App. A, Table A.18.')));
    }
  }
  parts.push(sec(L('Ограничения модели', 'Model limitations'), `<p>${esc(r.limits || '—')}</p>`, L('AAPM MPPG 5.b, разд. 9: знание ограничений модели определяет, для каких клинических задач система пригодна.', 'AAPM MPPG 5.b, Sec. 9: knowledge of the model limitations defines the clinical applications the TPS is appropriate for.')));
  parts.push(sec(L('Независимая проверка', 'Peer review'), `<p>${esc(r.peer || '—')}</p>`, L('AAPM MPPG 5.b, разд. 9: независимая проверка параметров модели, согласия с измерениями и результатов проверки настоятельно рекомендуется.', 'AAPM MPPG 5.b, Sec. 9: peer review of the model parameters, agreement with measurements and validation results is highly recommended.')));
  const c = rep.counts;
  const total = c.pass + c.out + c.none + c.na;
  const lines = [
    L(`Ячеек реестра: ${total}; в допуске ${c.pass}, вне допуска ${c.out}, не проведено ${c.none}, не применимо ${c.na}.`, `Registry cells: ${total}; within tolerance ${c.pass}, out of tolerance ${c.out}, not done ${c.none}, not applicable ${c.na}.`),
    L(`Пункты подготовки 1–4: выполнено ${rep.itemsDone} из ${REPORT_ITEMS.length}.`, `Preparation items 1–4: ${rep.itemsDone} of ${REPORT_ITEMS.length} done.`),
    ...(rep.algs.some((a) => a.tecdocOut) ? [L('Есть клинические случаи TECDOC-1583 вне критерия.', 'Some TECDOC-1583 clinical cases are out of criterion.')] : []),
    `${L('Модель', 'Model')}: ${r.decision ? REPORT_DECISIONS[r.decision]() : L('решение не принято', 'no decision made')}.`,
  ];
  parts.push(`<h4 class="kv-prot-h">${esc(L('Заключение', 'Conclusion'))}</h4><p>${lines.map(esc).join('<br>')}</p>`);
  const line = (role) => `<tr><th scope="row">${esc(role)}</th><td class="sig-name">&nbsp;</td><td class="sig-gap"></td><td class="sig-line">&nbsp;</td></tr>
    <tr class="sig-cap"><th></th><td>${esc(L('должность, ФИО', 'position, name'))}</td><td class="sig-gap"></td><td>${esc(L('подпись', 'signature'))}</td></tr>`;
  parts.push(`<div class="prot-end"><table class="kv-prot-sign"><tbody>${line(L('Отчёт составил', 'Prepared by'))}${line(L('Отчёт проверил', 'Checked by'))}</tbody></table><p class="kv-prot-ver">${esc(L(`Отчёт: калькулятор «Клиническая дозиметрия», ${versionText()}, https://mesava.github.io/Reference-dosimetry/`, `Report: Clinical Dosimetry calculator, ${versionText()}, https://mesava.github.io/Reference-dosimetry/`))}</p></div>`);
  return `<section class="start-card plates-card tps-report"><header><h2>${esc(L(`Отчёт о вводе в работу модели системы планирования: ${tpsText(tps)}`, `Planning system model commissioning report: ${tpsText(tps)}`))}</h2></header>
    <div class="kv-prot">${parts.join('')}</div>
    <div class="actions no-print"><button type="button" class="primary" data-tps-act="rep-pdf">${esc(L('Сохранить в PDF', 'Save as PDF'))}</button></div></section>`;
}

export { tpsReport };
