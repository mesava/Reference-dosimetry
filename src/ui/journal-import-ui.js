// «Журнал и тренды», раздел «Записи журнала»: перенос прежних записей выхода из Excel или CSV (core/journal-import.js,
// с 0.83.0). Таблица вставляется в поле или открывается файлом; под каждым заголовком — что это за столбец (дата, режим,
// пучок аппарата или «не переносить»), ниже — что ляжет в журнал и что пропущено.
import { L } from '../core/i18n.js';
import { machineOf } from '../core/journal.js';
import { parseTable, guessColumns, planImport, applyImport, importedCount, removeImported } from '../core/journal-import.js';
import { $, esc, fmtSigned, armButton } from './common.js';
import { getJournal, updateJournal } from './journal-store.js';
import { fmtDate } from './journal-common.js';

let getMachineId = () => '';
let setStatus = () => {};
let overrides = new Map(); // `${index}|${заголовок}` → { role, beamId }: выбор пользователя под заголовком столбца
let lastHeader = '';

const delText = () => {
  const n = importedCount(getJournal(), getMachineId());
  return n ? L(`Удалить перенесённые значения аппарата (${n})`, `Delete the imported values of the machine (${n})`) : L('Удалить перенесённые значения аппарата', 'Delete the imported values of the machine');
};

function current() {
  const j = getJournal();
  const machineId = getMachineId();
  const machine = machineOf(j, machineId);
  const rows = parseTable($('#hs_imp_text').value);
  const header = rows[0] ?? [];
  const headKey = header.join('\u0001');
  if (headKey !== lastHeader) {
    overrides = new Map();
    lastHeader = headKey;
  }
  let columns = rows.length ? guessColumns(header, machine) : [];
  columns = columns.map((c) => ({ ...c, ...(overrides.get(`${c.index}|${c.header}`) ?? {}) }));
  const plan = rows.length ? planImport(j, { machineId, rows, columns, valueKind: $('#hs_imp_kind').value, mode: $('#hs_imp_mode').value }) : null;
  return { j, machineId, machine, rows, columns, plan };
}

function colSelect(c, machine) {
  const val = c.role === 'beam' ? `b:${c.beamId}` : c.role;
  const opts = [
    ['skip', L('не переносить', 'skip')],
    ['date', L('дата', 'date')],
    ['mode', L('режим', 'mode')],
    ...(machine?.beams ?? []).map((b) => [`b:${b.id}`, b.name]),
  ];
  return `<select data-imp-col="${c.index}" aria-label="${esc(L(`Столбец «${c.header}»`, `Column "${c.header}"`))}">${opts.map(([v, t]) => `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
}

/** Предпросмотр: столбцы с выбором, первые строки, итог и пропуски. */
export function renderImport() {
  const box = $('#hs-imp-preview');
  if (!box) return;
  const { j, machineId, machine, rows, columns, plan } = current();
  const n = importedCount(j, machineId);
  const del = $('#hs-imp-del');
  del.disabled = !n;
  if (!del.dataset.armed) del.textContent = delText();
  $('#hs-imp-ok').disabled = !(plan?.count > 0);
  if (!rows.length) {
    box.innerHTML = n ? `<p class="sub-hint">${esc(L(`У аппарата ${n} ${n === 1 ? 'значение' : 'значений'} из таблицы.`, `The machine has ${n} imported value${n === 1 ? '' : 's'}.`))}</p>` : '';
    return;
  }
  const head = columns.map((c) => `<th>${esc(c.header || '—')}</th>`).join('');
  const pick = columns.map((c) => `<td>${colSelect(c, machine)}</td>`).join('');
  const sample = rows.slice(1, 4).map((r) => `<tr>${columns.map((c) => `<td>${esc(r[c.index] ?? '')}</td>`).join('')}</tr>`).join('');
  let summary = '';
  if (plan.errors.length) summary = `<ul class="imp-msgs">${plan.errors.map((e) => `<li class="st-out">${esc(e)}</li>`).join('')}</ul>`;
  else {
    const dates = [...new Set(plan.items.map((x) => x.date))].sort();
    const out = plan.items.filter((x) => x.status === 'out').length;
    const repl = plan.items.filter((x) => x.replaces).length;
    const span = dates.length ? L(` за ${dates.length} ${dates.length === 1 ? 'дату' : 'дат'} (${fmtDate(dates[0])} — ${fmtDate(dates.at(-1))})`, ` for ${dates.length} date${dates.length === 1 ? '' : 's'} (${fmtDate(dates[0])} — ${fmtDate(dates.at(-1))})`) : '';
    const range = plan.items.length ? (() => {
      const d = plan.items.map((x) => x.deviation);
      return L(`; отклонения от ${fmtSigned(Math.min(...d), 2)} до ${fmtSigned(Math.max(...d), 2)} %`, `; deviations from ${fmtSigned(Math.min(...d), 2)} to ${fmtSigned(Math.max(...d), 2)} %`);
    })() : '';
    summary = `<p class="imp-sum"><b>${esc(L(`Будет перенесено значений: ${plan.count}`, `Values to import: ${plan.count}`))}</b>${esc(span)}${esc(range)}${out ? ` · <span class="st-out">${esc(L(`вне допуска: ${out}`, `out of tolerance: ${out}`))}</span>` : ''}${repl ? esc(L(` · заменят прежние значения из таблицы: ${repl}`, ` · will replace earlier imported values: ${repl}`)) : ''}</p>`;
    if (plan.skipped.length) {
      const shown = plan.skipped.slice(0, 12);
      summary += `<p class="sub-hint">${esc(L(`Пропущено: ${plan.skipped.length}`, `Skipped: ${plan.skipped.length}`))}</p><ul class="imp-msgs">${shown.map((x) => `<li>${esc(L(`строка ${x.line}: ${x.text}`, `row ${x.line}: ${x.text}`))}</li>`).join('')}${plan.skipped.length > shown.length ? `<li>${esc(L(`и ещё ${plan.skipped.length - shown.length}`, `and ${plan.skipped.length - shown.length} more`))}</li>` : ''}</ul>`;
    }
  }
  box.innerHTML = `<div class="table-wrap"><table class="factors imp-cols"><thead><tr>${head}</tr></thead><tbody><tr class="imp-pick">${pick}</tr>${sample}</tbody></table></div>${summary}`;
}

async function readFile(file) {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    // CSV из Excel в русской Windows — обычно windows-1251
    return new TextDecoder('windows-1251').decode(buf);
  }
}

export function initImport({ machineId, status }) {
  getMachineId = machineId;
  setStatus = status;
  const text = $('#hs_imp_text');
  text.addEventListener('input', renderImport);
  $('#hs_imp_kind').addEventListener('change', renderImport);
  $('#hs_imp_mode').addEventListener('change', renderImport);
  $('#hs-imp-preview').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-imp-col]');
    if (!sel) return;
    const { columns } = current();
    const idx = Number(sel.dataset.impCol);
    const v = sel.value;
    const role = v.startsWith('b:') ? 'beam' : v;
    const beamId = role === 'beam' ? v.slice(2) : '';
    // дата и пучок — только в одном столбце: прежний такой столбец становится «не переносить»
    for (const c of columns) {
      if (c.index === idx) continue;
      if ((role === 'date' && c.role === 'date') || (role === 'beam' && c.role === 'beam' && c.beamId === beamId)) overrides.set(`${c.index}|${c.header}`, { role: 'skip', beamId: '' });
    }
    const c = columns.find((x) => x.index === idx);
    if (c) overrides.set(`${c.index}|${c.header}`, { role, beamId });
    renderImport();
  });
  const input = $('#hs_imp_input');
  $('#hs-imp-file').addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    text.value = await readFile(f);
    renderImport();
    setStatus(L(`Открыт файл ${f.name}: проверьте столбцы и нажмите «Перенести в журнал».`, `Opened ${f.name}: check the columns and click "Import to the journal".`));
  });
  $('#hs-imp-ok').addEventListener('click', () => {
    const { machineId: id, plan } = current();
    if (!plan || plan.errors.length || !plan.count) return;
    let res = null;
    updateJournal((jj) => {
      const p = planImport(jj, { machineId: id, rows: parseTable(text.value), columns: plan.columns, valueKind: $('#hs_imp_kind').value, mode: $('#hs_imp_mode').value });
      res = applyImport(jj, id, p);
      return res.journal;
    }, 'history');
    text.value = '';
    renderImport();
    setStatus(L(`Перенесено значений: ${res?.added ?? 0} (новых записей: ${res?.sessions ?? 0}). Сохраните журнал в файл.`, `Imported values: ${res?.added ?? 0} (new records: ${res?.sessions ?? 0}). Save the journal to the file.`));
  });
  const del = $('#hs-imp-del');
  armButton(del, delText, () => L('Удалить? Записи из вкладок останутся', 'Delete? Records from the tabs stay'), () => {
    const id = getMachineId();
    const n = importedCount(getJournal(), id);
    if (!n) return;
    updateJournal((jj) => removeImported(jj, id), 'history');
    renderImport();
    setStatus(L(`Удалено перенесённых значений: ${n}. Сохраните журнал в файл.`, `Imported values deleted: ${n}. Save the journal to the file.`));
  });
}
