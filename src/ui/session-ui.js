// Лист «Сеанс: все энергии» во вкладках «МВ фотоны» и «Электроны» (с 0.63.0; раньше — подвкладка «Дозиметрии»):
// калибровка нескольких энергий одного аппарата подряд в воде (TRS-398 Rev.1). На странице сеанса выбираются аппарат,
// дата, режим и энергии вкладки по порядку; затем каждая энергия открывается на рабочем листе вкладки с пучком журнала в
// разделе 1, а полоса сеанса над листом ведёт от энергии к энергии («Записать и далее»). У фотонов и электронов — свои
// планы. Ход сеанса — по записям журнала (core/session.js); планы хранятся в этом браузере.
import { L } from '../core/i18n.js';
import { PLAN_DEFAULTS, SESSION_KINDS, MODULE_OF, machineBeams, sessionMachines, normalizePlan, planProgress, nextPending, splitPlan } from '../core/session.js';
import { futureDateError } from '../core/journal.js';
import { $, esc, richText, today, fmtSigned } from './common.js';
import { getJournal, onJournal } from './journal-store.js';
import { fmtDate, countWord } from './journal-common.js';

const KEY = 'reference-dosimetry.session';
/** Полоса сеанса над рабочим листом вкладки. */
const BARS = { photons: '#ph-sbar', electrons: '#e-sbar' };
const KIND_OF = { photons: 'photon', electrons: 'electron' };
const TAB_TEXT = { photon: () => L('МВ фотоны', 'MV photons'), electron: () => L('Электроны', 'Electrons') };
const modeText = (mode) => (mode === 'check' ? L('проверка выхода в воде', 'output check in water') : L('калибровка в воде', 'calibration in water'));
const energyWord = (n) => countWord(n, [L('энергия', 'energy'), L('энергии', 'energies'), L('энергий', 'energies')], ['energy', 'energies']);

// планы по видам пучков: { photon, electron }; plan — план вида открытой страницы (kind)
const plans = Object.fromEntries(SESSION_KINDS.map((k) => [k, { ...PLAN_DEFAULTS, kind: k }]));
let kind = 'photon';
let plan = plans[kind];
// вид пучков, с сеансом которого работали последним (для старой ссылки #session)
let lastKind = 'photon';
// рабочие листы, открытые как лист «Сеанс» (app.js): полоса сеанса — только на них
const onSheet = { photons: false, electrons: false };
// мост к вкладкам (app.js): open(kind, machineId, beamId, { date, check, session }), record(kind) → true/false, bound(kind),
// blocked(kind) — почему измерение вкладки нельзя записать ('' — можно), fail(kind) — почему не записалось, go(адрес)
let bridge = null;
let statusEl = null;
// последняя разметка полос: перерисовывать только при изменении (иначе щелчок попадает в уже заменённую кнопку)
const lastBar = {};

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!v || typeof v !== 'object') return;
    // до 0.63.0 план был один на все пучки аппарата: разделить по видам
    const by = v.v === 2 ? v : splitPlan(getJournal(), v);
    for (const k of SESSION_KINDS) if (by[k] && typeof by[k] === 'object') plans[k] = { ...PLAN_DEFAULTS, ...by[k], kind: k };
    lastKind = SESSION_KINDS.includes(v.last) ? v.last : (SESSION_KINDS.find((k) => plans[k].active) ?? 'photon');
    plan = plans[kind];
  } catch {
    /* хранилище недоступно */
  }
}
function persist() {
  plans[kind] = plan;
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 2, last: lastKind, ...plans }));
  } catch {
    /* хранилище недоступно */
  }
}
/** Перейти к плану вида k. */
function useKind(k) {
  plans[kind] = plan;
  kind = SESSION_KINDS.includes(k) ? k : 'photon';
  plan = plans[kind];
}
const status = (t) => {
  if (statusEl) statusEl.textContent = t;
};

/** Итог пучка для строки сеанса: отклонение от номинала или «записан». */
function resultChip(it) {
  if (!it.done) return it.current ? `<span class="chip">${esc(L('сейчас', 'now'))}</span>` : `<span class="chip none">${esc(L('не измерен', 'not measured'))}</span>`;
  const s = it.summary;
  const cls = s?.status === 'ok' ? 'ok' : s?.status === 'out' ? 'out' : s?.status === 'error' ? 'error' : '';
  const dev = Number.isFinite(s?.deviation) ? ` · ${fmtSigned(s.deviation, 2)} %` : '';
  return `<span class="chip ${cls}">✓ ${esc(L('записан', 'recorded'))}${esc(dev)}</span>`;
}

// ------------------------------------------------------------ страница «Сеанс»
function setupHtml(j) {
  const ms = sessionMachines(j, kind);
  if (!ms.length) {
    return `<section class="start-card session-card"><h2>${esc(L('Сеанс', 'Session'))}</h2>
      <p class="start-when">${esc(kind === 'electron'
        ? L('Для сеанса нужны аппарат и его пучки электронов в журнале отделения.', 'A session needs a machine and its electron beams in the department journal.')
        : L('Для сеанса нужны аппарат и его пучки фотонов в журнале отделения.', 'A session needs a machine and its photon beams in the department journal.'))}</p>
      <div class="start-row"><a class="start-go" href="#equipment" data-goto="equipment"><span>${esc(L('Оборудование', 'Equipment'))}</span><small>${esc(L('аппараты и пучки, камеры, электрометры', 'machines and beams, chambers, electrometers'))}</small></a></div></section>`;
  }
  const p = normalizePlan(j, plan);
  const machineId = p.machineId || ms[0].id;
  const beams = machineBeams(j, machineId, kind);
  // порядок: выбранные — как в плане, затем остальные пучки аппарата
  const chosen = p.machineId === machineId ? p.beamIds : beams.map((b) => b.id);
  const order = [...chosen, ...beams.map((b) => b.id).filter((id) => !chosen.includes(id))];
  const date = p.date || today();
  const prog = planProgress(j, { ...p, machineId, beamIds: order, date });
  const opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const rows = prog.items.map((it, i) => `<li class="session-beam">
      <label class="check"><input type="checkbox" data-sb="${esc(it.beamId)}"${chosen.includes(it.beamId) ? ' checked' : ''}> <span><b>${esc(it.name || L('пучок без названия', 'unnamed beam'))}</b> · ${esc(it.lastCal ? L(`последняя калибровка ${fmtDate(it.lastCal)}`, `last calibration ${fmtDate(it.lastCal)}`) : L('калибровок в журнале нет', 'no calibrations in the journal'))}</span></label>
      <span class="session-move"><button type="button" class="icon-btn" data-up="${i}"${i ? '' : ' disabled'} aria-label="${esc(L('Выше', 'Up'))}" title="${esc(L('Выше', 'Up'))}">↑</button><button type="button" class="icon-btn" data-down="${i}"${i < order.length - 1 ? '' : ' disabled'} aria-label="${esc(L('Ниже', 'Down'))}" title="${esc(L('Ниже', 'Down'))}">↓</button></span></li>`).join('');
  const n = chosen.filter((id) => order.includes(id)).length;
  const future = futureDateError(date, today());
  return `<section class="start-card session-card"><h2>${esc(kind === 'electron' ? L('Новый сеанс: все энергии электронов аппарата', 'New session: all electron energies of a machine') : L('Новый сеанс: все энергии фотонов аппарата', 'New session: all photon energies of a machine'))}</h2>
    <p class="start-when">${esc(L(
      'Калибровка или проверка выхода нескольких энергий одного аппарата подряд в воде, в референсных условиях TRS-398 Rev.1. Каждая энергия измеряется на рабочем листе вкладки так же, как одиночная, и записывается в журнал; после записи открывается следующая.',
      'Calibration or output check of several energies of one machine in a row in water, under TRS-398 Rev.1 reference conditions. Each energy is measured on the worksheet of the tab just like a single one and recorded to the journal; after recording, the next one opens.',
    ))}</p>
    <div class="grid">
      <div class="field span-2"><label for="ss_machine">${esc(L('Аппарат', 'Machine'))}</label><select id="ss_machine">${ms.map((m) => opt(m.id, [m.name || L('аппарат без названия', 'unnamed machine'), m.serial ? `№ ${m.serial}` : ''].filter(Boolean).join(', '), machineId)).join('')}</select></div>
      <div class="field"><label for="ss_date">${esc(L('Дата измерения', 'Measurement date'))}</label><input type="date" id="ss_date" value="${esc(date)}"></div>
    </div>
    ${future ? `<p class="jlink-st warn">${esc(future)}</p>` : ''}
    <fieldset class="plain session-mode"><legend class="label">${esc(L('Режим', 'Mode'))}</legend>
      <label class="check"><input type="radio" name="ss_mode" value="cal"${p.mode === 'check' ? '' : ' checked'}> <span>${esc(L('Калибровка: k_pol, k_s и качество пучка измеряются', 'Calibration: k_pol, k_s and beam quality are measured')).replace(/k_(pol|s)/g, 'k<sub>$1</sub>')}</span></label>
      <label class="check"><input type="radio" name="ss_mode" value="check"${p.mode === 'check' ? ' checked' : ''}> <span>${esc(L('Проверка выхода в воде: k_pol, k_s и качество пучка — из последней калибровки', 'Output check in water: k_pol, k_s and beam quality from the last calibration')).replace(/k_(pol|s)/g, 'k<sub>$1</sub>')}</span></label>
    </fieldset>
    <h3>${esc(L('Энергии сеанса', 'Session energies'))}</h3>
    <ol class="session-beams">${rows}</ol>
    <p class="start-note">${esc(L('Камера, электрометр и настройки каждого пучка подставляются из журнала, как при выборе пучка в разделе 1 рабочего листа. Сотрудники, температура, давление и показания вводятся на рабочем листе. Энергии другого вида (фотоны или электроны) того же аппарата — сеансом в своей вкладке; в журнале они попадут в ту же запись за день.', 'The chamber, electrometer and settings of each beam are filled in from the journal, as when a beam is selected in section 1 of the worksheet. Staff, temperature, pressure and readings are entered on the worksheet. Energies of the other kind (photons or electrons) of the same machine go as a session in their own tab; in the journal they are filed in the same record for the day.'))}</p>
    <div class="actions"><button type="button" class="primary" data-ss="start"${n && !future ? '' : ' disabled'}>${esc(n ? `${L('Начать сеанс', 'Start the session')}: ${n} ${energyWord(n)}` : L('Отметьте энергии', 'Select energies'))}</button></div>
  </section>`;
}

function activeHtml(j) {
  const prog = planProgress(j, plan);
  const p = prog.plan;
  const cur = prog.items[p.index];
  const rows = prog.items.map((it, i) => `<li class="session-beam${it.current ? ' current' : ''}">
      <span><b>${esc(it.name || L('пучок без названия', 'unnamed beam'))}</b>${it.done && it.protocol === 'tg51' ? ' · TG-51' : ''}</span>
      ${resultChip(it)}
      <button type="button" class="link-btn" data-open="${i}">${esc(it.done ? L('Открыть', 'Open') : L('Измерить', 'Measure'))}</button></li>`).join('');
  return `<section class="start-card session-card"><h2>${esc(L('Сеанс', 'Session'))} · ${esc(TAB_TEXT[kind]())}: ${esc(prog.machine.name || '—')} · ${esc(fmtDate(p.date))}</h2>
    <p class="start-when">${richText(L(
      `${modeText(p.mode)[0].toUpperCase()}${modeText(p.mode).slice(1)}. Записано в журнал: ${prog.done} из ${prog.total}.`,
      `${modeText(p.mode)[0].toUpperCase()}${modeText(p.mode).slice(1)}. Recorded to the journal: ${prog.done} of ${prog.total}.`,
    ))}</p>
    <ol class="session-beams">${rows}</ol>
    ${prog.finished
      ? `<p class="start-state">${esc(L('Все энергии сеанса записаны в журнал. Тренды и протокол записи — во вкладке «Журнал и тренды»; сохраните журнал в файл, если автосохранение не включено.', 'All session energies have been recorded to the journal. Trends and the record report are in the Journal and trends tab; save the journal file if autosave is off.'))}</p>
        <div class="actions"><a class="start-go" href="#history" data-goto="history"><span>${esc(L('Журнал и тренды', 'Journal and trends'))}</span></a><button type="button" class="primary" data-ss="end">${esc(L('Закрыть сеанс', 'Close the session'))}</button></div>`
      : `<div class="actions"><button type="button" class="primary" data-open="${p.index}">${esc(L(`Продолжить: ${cur.name}`, `Continue: ${cur.name}`))}</button><button type="button" data-ss="end">${esc(L('Завершить сеанс', 'End the session'))}</button></div>
        <p class="start-note">${esc(L('Завершить сеанс можно в любой момент: записанные энергии остаются в журнале.', 'The session can be ended at any time: the recorded energies stay in the journal.'))}</p>`}
  </section>`;
}

function renderPage() {
  const root = $('#session-root');
  if (!root) return;
  const j = getJournal();
  plan = normalizePlan(j, plan);
  root.innerHTML = plan.active ? activeHtml(j) : setupHtml(j);
}

// ------------------------------------------------------------ полоса сеанса на вкладках дозиметрии
function renderBars() {
  const j = getJournal();
  plans[kind] = plan;
  for (const [module, sel] of Object.entries(BARS)) {
    const el = $(sel);
    if (!el) continue;
    const plan = (plans[KIND_OF[module]] = normalizePlan(j, plans[KIND_OF[module]]));
    const prog = plan.active && onSheet[module] ? planProgress(j, plan) : null;
    if (!prog) {
      el.hidden = true;
      el.innerHTML = '';
      lastBar[module] = '';
      continue;
    }
    const cur = prog.items[plan.index];
    const here = cur.module === module;
    const b = here ? bridge?.bound(cur.kind) : null;
    const bound = !!b && b.machineId === plan.machineId && b.beamId === cur.beamId;
    const next = nextPending(j, plan);
    const nextName = next >= 0 ? prog.items[next].name : '';
    const prev = plan.index > 0 ? prog.items[plan.index - 1] : null;
    const chips = prog.items.map((it, i) => `<button type="button" class="chip ${it.done ? 'ok' : it.current ? '' : 'none'}${it.current ? ' current' : ''}" data-open="${i}" title="${esc(it.done ? L('записан в журнал', 'recorded to the journal') : L('не измерен', 'not measured'))}">${it.done ? '✓' : it.current ? '●' : '○'} ${esc(it.name)}${it.done && Number.isFinite(it.summary?.deviation) ? ` · ${esc(fmtSigned(it.summary.deviation, 2))} %` : ''}</button>`).join('');
    let actions;
    let note = '';
    if (here && bound) {
      // запись невозможна (ошибки расчёта, пример) — кнопка недоступна, причина видна в полосе (с 0.91.1; раньше щелчок
      // молча не делал ничего: сообщение уходило в блок «Журнал»)
      // дата или режим вкладки не те, что у сеанса (0.91.2): запись легла бы в другую запись журнала и в сеансе не
      // отметилась бы — сначала выбрать: перенести сеанс на дату вкладки или вернуть вкладке дату сеанса
      const w = bridge?.when?.(cur.kind);
      const off = !!w && (w.date !== plan.date || w.check !== (plan.mode === 'check'));
      const offText = off
        ? L(
          `Во вкладке ${w.date ? fmtDate(w.date) : 'нет даты'}, ${modeText(w.check ? 'check' : 'cal')}, а у сеанса — ${fmtDate(plan.date)}, ${modeText(plan.mode)}: запись легла бы в журнал не в сеанс, и энергия в сеансе не отметилась бы. Все энергии сеанса записываются в одну запись журнала за одну дату.`,
          `The tab has ${w.date ? fmtDate(w.date) : 'no date'}, ${modeText(w.check ? 'check' : 'cal')}, while the session has ${fmtDate(plan.date)}, ${modeText(plan.mode)}: the record would go to the journal outside the session, and the energy would not be marked in it. All session energies are recorded to one journal record for one date.`,
        )
        : '';
      const why = off ? offText : bridge?.blocked?.(cur.kind) ?? '';
      const fail = why ? '' : (bridge?.fail?.(cur.kind) ?? '');
      // энергия уже в журнале — дальше можно идти без перезаписи; не записана — «Пропустить» (останется невыполненной)
      const skip = next < 0 ? '' : cur.done
        ? `<button type="button" data-open="${next}" title="${esc(L('Запись этой энергии в журнале остаётся прежней', 'The journal record of this energy stays as it is'))}">${esc(L(`Далее без перезаписи: ${nextName} →`, `Next without re-recording: ${nextName} →`))}</button>`
        : `<button type="button" data-open="${next}" title="${esc(L('Пучок остаётся в сеансе невыполненным', 'The beam stays in the session as not measured'))}">${esc(L('Пропустить', 'Skip'))}</button>`;
      actions = `${prev ? `<button type="button" data-open="${plan.index - 1}">← ${esc(prev.name)}</button>` : ''}<button type="button" class="primary" data-ss="record"${why ? ` disabled title="${esc(L('Сначала исправьте ошибки расчёта', 'Fix the calculation errors first'))}"` : ''}>${esc(next >= 0 ? cur.done ? L(`Записать заново и далее: ${nextName} →`, `Record again and next: ${nextName} →`) : L(`Записать и далее: ${nextName} →`, `Record and next: ${nextName} →`) : cur.done ? L('Записать заново и завершить', 'Record again and finish') : L('Записать и завершить', 'Record and finish'))}</button>${skip}`;
      if (off) {
        const move = w.date ? `<button type="button" data-ss="move">${esc(L(`Перенести сеанс на ${fmtDate(w.date)}${w.check !== (plan.mode === 'check') ? `, ${modeText(w.check ? 'check' : 'cal')}` : ''}`, `Move the session to ${fmtDate(w.date)}${w.check !== (plan.mode === 'check') ? `, ${modeText(w.check ? 'check' : 'cal')}` : ''}`))}</button>` : '';
        note = `<p class="jlink-st warn" data-ss-why>${esc(offText)}</p><p class="actions">${move}<button type="button" data-ss="back">${esc(L(`Вернуть вкладке ${fmtDate(plan.date)}, ${modeText(plan.mode)}`, `Set the tab back to ${fmtDate(plan.date)}, ${modeText(plan.mode)}`))}</button></p>`;
      } else if (why) {
        const way = next < 0 ? '' : cur.done
          ? L(` Или «Далее без перезаписи» — в журнале останется прежняя запись ${cur.name}.`, ` Or “Next without re-recording”: the earlier record of ${cur.name} stays in the journal.`)
          : L(` Или «Пропустить» — ${cur.name} останется в сеансе невыполненной.`, ` Or “Skip”: ${cur.name} stays in the session as not measured.`);
        note = `<p class="jlink-st warn" data-ss-why>${esc(L(`Записать в журнал пока нельзя: ${why}`, `It cannot be recorded to the journal yet: ${why}`))} ${esc(L('Исправьте это на листе — кнопка записи станет доступной.', 'Fix it on the sheet and the record button becomes available.'))}${esc(way)}</p>`;
      } else if (fail) {
        note = `<p class="jlink-st warn" data-ss-why>${esc(fail)}</p>`;
      }
    } else {
      actions = `<button type="button" class="primary" data-open="${plan.index}">${esc(L(`Открыть энергию сеанса: ${cur.name}`, `Open the session energy: ${cur.name}`))}</button>`;
    }
    if (here && !bound) note = `<p class="jlink-st warn">${esc(L('В разделе 1 выбран другой пучок журнала или пучок не выбран: запись пойдёт не в сеанс.', 'Another journal beam (or none) is selected in section 1: the record will not go to the session.'))}</p>`;
    const html = `<div class="session-head"><b>${esc(L('Сеанс', 'Session'))} · ${esc(prog.machine.name || '—')} · ${esc(fmtDate(plan.date))} · ${esc(modeText(plan.mode))} · ${esc(L(`энергия ${plan.index + 1} из ${prog.total}`, `energy ${plan.index + 1} of ${prog.total}`))}</b>
      <span class="actions">${actions}<a class="link-btn" href="#${module}/session/plan" data-goto="${module}/session/plan">${esc(L('План сеанса', 'Session plan'))}</a></span></div>
      <div class="session-chips">${chips}</div>${note}`;
    el.hidden = false;
    if (html !== lastBar[module]) {
      lastBar[module] = html;
      el.innerHTML = html;
    }
  }
  plan = plans[kind];
}

function render() {
  renderPage();
  renderBars();
  // ярлык «Сеанс» на листах вкладок показывает ход сеанса
  document.dispatchEvent(new CustomEvent('sessionchange'));
}

// ------------------------------------------------------------ действия
/** Открыть энергию сеанса i на рабочем листе вкладки с датой и режимом сеанса. */
function open(i) {
  const j = getJournal();
  plan = normalizePlan(j, { ...plan, index: i });
  if (!plan.active) return render();
  lastKind = kind;
  persist();
  const prog = planProgress(j, plan);
  const it = prog.items[plan.index];
  bridge?.open(it.kind, plan.machineId, it.beamId, { date: plan.date, check: plan.mode === 'check', session: true });
  render();
}

function record() {
  const j = getJournal();
  const it = planProgress(j, plan).items[plan.index];
  if (!it) return;
  // не записано (ошибка или подтверждение неправдоподобного отклонения) — причина в полосе сеанса
  if (!bridge?.record(it.kind)) return renderBars();
  const next = nextPending(getJournal(), plan);
  if (next >= 0) open(next);
  else {
    render();
    bridge?.go(`${MODULE_OF[kind]}/session/plan`);
    status(L('Все энергии сеанса записаны в журнал.', 'All session energies have been recorded to the journal.'));
  }
}

/** Перенести сеанс на дату и режим вкладки (0.91.2): энергии сеанса отмечаются по записям журнала за новую дату. */
function moveToTab() {
  const j = getJournal();
  const it = planProgress(j, plan).items[plan.index];
  const w = it ? bridge?.when?.(it.kind) : null;
  if (!w?.date) return;
  const future = futureDateError(w.date, today());
  if (future) {
    status(future);
    return renderBars();
  }
  plan = normalizePlan(j, { ...plan, date: w.date, mode: w.check ? 'check' : 'cal' });
  persist();
  render();
}

function readSetup() {
  const root = $('#session-root');
  const machineId = $('#ss_machine', root)?.value ?? plan.machineId;
  const order = [...root.querySelectorAll('[data-sb]')].map((x) => x.dataset.sb);
  const chosen = order.filter((id) => root.querySelector(`[data-sb="${CSS.escape(id)}"]`)?.checked);
  return { machineId, order, chosen, date: $('#ss_date', root)?.value || '', mode: root.querySelector('input[name="ss_mode"]:checked')?.value === 'check' ? 'check' : 'cal' };
}

function onSetupChange(e) {
  const s = readSetup();
  // другой аппарат — все его пучки отмечены
  const beamIds = e?.target?.id === 'ss_machine' ? machineBeams(getJournal(), s.machineId, kind).map((b) => b.id) : s.chosen;
  plan = { ...PLAN_DEFAULTS, kind, machineId: s.machineId, date: s.date, mode: s.mode, beamIds };
  persist();
  renderPage();
}

/** Подключить «Сеанс». b — мост к вкладкам дозиметрии (см. bridge). */
export function initSession(b) {
  bridge = b;
  statusEl = $('#session-status');
  load();
  const root = $('#session-root');
  root?.addEventListener('change', (e) => {
    if (!plan.active) onSetupChange(e);
  });
  root?.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.up || t.dataset.down) {
      const s = readSetup();
      const i = Number(t.dataset.up ?? t.dataset.down);
      const k = t.dataset.up ? i - 1 : i + 1;
      [s.order[i], s.order[k]] = [s.order[k], s.order[i]];
      plan = { ...PLAN_DEFAULTS, kind, machineId: s.machineId, date: s.date, mode: s.mode, beamIds: s.order.filter((id) => s.chosen.includes(id)) };
      persist();
      renderPage();
      return;
    }
    if (t.dataset.ss === 'start') {
      const s = readSetup();
      const j = getJournal();
      const next = normalizePlan(j, { kind, active: true, machineId: s.machineId, date: s.date, mode: s.mode, beamIds: s.order.filter((id) => s.chosen.includes(id)), index: 0 });
      if (!next.date) {
        status(L('Укажите дату измерения: по ней пучки ложатся в одну запись журнала.', 'Enter the measurement date: the beams are filed in one journal record by it.'));
        return;
      }
      const future = futureDateError(next.date, today());
      if (future) {
        status(future);
        return;
      }
      plan = next;
      // первый невыполненный пучок (сеанс за эту дату мог быть начат раньше)
      const first = planProgress(j, plan).items.findIndex((x) => !x.done);
      open(first >= 0 ? first : 0);
      status('');
      return;
    }
    if (t.dataset.ss === 'end') {
      plan = { ...normalizePlan(getJournal(), plan), active: false, index: 0 };
      persist();
      render();
      status(L('Сеанс завершён. Записанные энергии остаются в журнале.', 'The session has ended. The recorded energies stay in the journal.'));
      return;
    }
    if (t.dataset.open !== undefined) open(Number(t.dataset.open));
  });
  for (const [module, sel] of Object.entries(BARS)) {
    $(sel)?.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      useKind(KIND_OF[module]);
      if (t.dataset.ss === 'record') record();
      else if (t.dataset.ss === 'move') moveToTab();
      else if (t.dataset.ss === 'back') {
        const it = planProgress(getJournal(), plan).items[plan.index];
        if (it) bridge?.setWhen?.(it.kind, plan.date, plan.mode === 'check');
        renderBars();
      }
      else if (t.dataset.open !== undefined) open(Number(t.dataset.open));
    });
  }
  // привязка вкладки к пучку журнала меняется в разделе 1 — полосу перерисовать
  document.addEventListener('moduleupdate', renderBars);
  document.addEventListener('change', (e) => {
    if (e.target.closest?.('[data-jb]')) requestAnimationFrame(renderBars);
  });
  onJournal(render);
  document.addEventListener('langchange', render);
  render();
}

/** Открыть страницу сеанса вида пучков k ('photon' | 'electron') и перерисовать её. */
export function renderSessionPage(k) {
  useKind(k);
  if (lastKind !== kind) {
    lastKind = kind;
    persist();
  }
  render();
}

/** Рабочий лист вкладки module открыт как лист «Сеанс» (on) или «Одна энергия»: полоса сеанса — только на листе «Сеанс». */
export function setSessionSheet(module, on) {
  if (!(module in onSheet) || onSheet[module] === !!on) return;
  onSheet[module] = !!on;
  renderBars();
}

/** Ход сеанса вида k для ярлыка: { active, done, total, finished }. */
export function sessionInfo(k) {
  const j = getJournal();
  const p = normalizePlan(j, k === kind ? plan : plans[k]);
  if (!p.active) return { active: false, done: 0, total: 0, finished: false };
  const prog = planProgress(j, p);
  return { active: true, done: prog.done, total: prog.total, finished: prog.finished };
}

/** Вид пучков, с сеансом которого работали последним (старая ссылка #session). */
export const sessionLastKind = () => lastKind;

/** Сообщение в строке состояния сеанса. */
export const sessionStatus = (t) => status(t);
