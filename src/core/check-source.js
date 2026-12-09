// Проверка камеры МВ контрольным источником ⁹⁰Sr (с 0.84.0): показание камеры в контрольном устройстве (например,
// PTW T48010, T48012) с поправкой на температуру и давление и на распад ⁹⁰Sr сравнивается с исходным значением —
// показанием, полученным сразу после калибровки камеры (у PTW — в её свидетельстве).
//
// Зачем: TRS-398 Rev.1, разд. 4.4.2: «Прежде чем проводить измерения, следует проверить долгосрочную … стабильность
// дозиметрической системы. Простейшим в концептуальном отношении методом … является использование контрольного
// источника». Разброс проверок — оценка долговременной стабильности дозиметра для бюджета неопределённости.
//
// Расчёт:
//   M = M̄·k_TP·k_elec, k_TP = (273,15 + T)/(273,15 + T₀)·P₀/P (TRS-398 Rev.1, ур. 10; T₀, P₀ — из свидетельства камеры);
//   M_ожид = M_исх·2^(−Δt/T½), Δt — сутки от даты исходного значения; T½(⁹⁰Sr) = 28,80 года (IAEA TRS-492, табл. 3);
//   отклонение = (M/M_ожид − 1)·100 %; допуск — допуск отделения (по умолчанию 1 %).
// Исходное значение, его дата, контрольное устройство и допуск — в карточке камеры в «Оборудовании»
// (chamber.checkSource); проверки — j.sourceChecks: { id, chamberId, electrometerId, date, T, P, P_unit, M, staff,
// notes, saved, summary }. Итог записи хранит исходное значение, по которому посчитан: после новой калибровки камеры и
// нового исходного значения прежние проверки не пересчитываются, а ряд начинает новый отсчёт.
import { L } from './i18n.js';
import { parseNumber, isBlank, parseSeries, pressureToKPa, PRESSURE_UNITS } from './units.js';
import { HALF_LIVES } from './brachy-data.js';
import { chamberOf, electrometerOf, dayNumber, futureDateError, localToday, uid, chamberText, isRetired } from './journal.js';
import { controlChart } from './spc.js';

export const CS_NUCLIDE = 'Sr-90';
export const CS_HALF_LIFE_DAYS = HALF_LIVES[CS_NUCLIDE].days;
const TRS = 'IAEA TRS-398 Rev.1';
// ссылка для подписи под картой (на английском — через refText)
export const CS_REF = `${TRS}, разд. 4.4.2; T½ ⁹⁰Sr — IAEA TRS-492, табл. 3`;
export const CS_TOL_DEFAULT = 1;
/** С какого числа проверок отсчёта разброс переносится в бюджет неопределённости (как у проверок второй камерой). */
export const CS_MIN_POINTS = 5;

export const CHECK_SOURCE_DEFAULTS = { model: '', serial: '', ref: '', refDate: '', tol: '' };
export const checkSourceOf = (c) => ({ ...CHECK_SOURCE_DEFAULTS, ...(c?.checkSource || {}) });
/** Камера с заданным исходным значением контрольного источника. */
export const hasCheckSource = (c) => parseNumber(checkSourceOf(c).ref) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(checkSourceOf(c).refDate);

/** Камеры для проверки контрольным источником: с исходным значением или с проверками в журнале. */
export function sourceChambers(j) {
  const withChecks = new Set((j.sourceChecks ?? []).map((x) => x.chamberId));
  return j.chambers.filter((c) => withChecks.has(c.id) || (hasCheckSource(c) && !isRetired(c)));
}

export const SOURCE_CHECK_INPUT = { chamberId: '', electrometerId: '', date: '', T: '', P: '', P_unit: 'kPa', M: '', staff: '', notes: '' };

/**
 * Расчёт проверки. input — SOURCE_CHECK_INPUT. Возвращает { ok, errors, warns, n, mean, relSd, kTP, kelec, M, days,
 * decay, expected, deviation, tol, status, base: { ref, refDate, model, serial, T0, P0 } }.
 */
export function computeSourceCheck(j, input, { today = localToday() } = {}) {
  const f = { ...SOURCE_CHECK_INPUT, ...input };
  const errors = [];
  const warns = [];
  const ch = chamberOf(j, f.chamberId);
  const cs = checkSourceOf(ch);
  const ref = parseNumber(cs.ref);
  const out = { ok: false, errors, warns, n: 0, mean: NaN, relSd: NaN, kTP: NaN, kelec: NaN, M: NaN, days: NaN, decay: NaN, expected: NaN, deviation: NaN, tol: NaN, status: 'error', base: null };
  if (!ch) {
    errors.push(L('Выберите камеру.', 'Select the chamber.'));
    return out;
  }
  if (!(ref > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(cs.refDate)) errors.push(L('У камеры не задано исходное значение контрольного источника или его дата: «Оборудование» → карточка камеры → «Контрольный источник ⁹⁰Sr».', 'The chamber has no check-source reference value or its date: Equipment → chamber card → ⁹⁰Sr check source.'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.date))) errors.push(L('Укажите дату проверки.', 'Enter the check date.'));
  else {
    const fut = futureDateError(f.date, today);
    if (fut) errors.push(fut);
    else if (cs.refDate && f.date < cs.refDate) errors.push(L('Дата проверки раньше даты исходного значения.', 'The check date precedes the reference value date.'));
  }
  const s = parseSeries(f.M);
  if (s.error) errors.push(s.error);
  else if (!s.n) errors.push(L('Введите показания.', 'Enter the readings.'));
  const T = parseNumber(f.T);
  const Pin = parseNumber(f.P);
  const T0 = isBlank(ch.form?.ch_T0) ? 20 : parseNumber(ch.form.ch_T0);
  const P0 = isBlank(ch.form?.ch_P0) ? 101.325 : parseNumber(ch.form.ch_P0);
  if (!(T > 5 && T < 40)) errors.push(L('Температура воздуха у устройства, °C: число от 5 до 40.', 'Air temperature at the device, °C: a number from 5 to 40.'));
  const P = Number.isFinite(Pin) ? pressureToKPa(Pin, Object.hasOwn(PRESSURE_UNITS, f.P_unit) ? f.P_unit : 'kPa') : NaN;
  if (!(P > 60 && P < 115)) errors.push(L('Давление не распознано или вне 60–115 кПа.', 'The pressure is not recognized or outside 60–115 kPa.'));
  if (!(T0 > -50) || !(P0 > 0)) errors.push(L('T₀ или P₀ в свидетельстве камеры не распознаны.', 'T₀ or P₀ in the chamber certificate is not recognized.'));
  const el = electrometerOf(j, f.electrometerId);
  const kelec = isBlank(el?.form?.el_kelec) ? 1 : parseNumber(el.form.el_kelec);
  if (!(kelec > 0.9 && kelec < 1.1)) errors.push(L('k_elec электрометра не распознан.', 'The electrometer k_elec is not recognized.'));
  const tolRaw = parseNumber(cs.tol);
  const tol = isBlank(cs.tol) ? CS_TOL_DEFAULT : tolRaw > 0 && tolRaw <= 10 ? tolRaw : CS_TOL_DEFAULT;
  if (!isBlank(cs.tol) && !(tolRaw > 0 && tolRaw <= 10)) warns.push(L(`Допуск контрольного источника не распознан: взят ${CS_TOL_DEFAULT} %.`, `The check-source tolerance is not recognized: ${CS_TOL_DEFAULT} % is used.`));
  out.base = { ref, refDate: cs.refDate, model: cs.model, serial: cs.serial, T0, P0 };
  out.tol = tol;
  if (errors.length) return out;
  // исходное значение старше последней калибровки камеры — после калибровки его определяют заново
  if (ch.calDate && cs.refDate < ch.calDate) warns.push(L(`Исходное значение (${cs.refDate}) старше калибровки камеры (${ch.calDate}): после калибровки исходное значение определяют заново — обновите его в «Оборудовании».`, `The reference value (${cs.refDate}) is older than the chamber calibration (${ch.calDate}): it is determined anew after a calibration; update it in Equipment.`));
  if (s.n > 1 && s.relSd > 0.1) warns.push(L(`Разброс показаний ${s.relSd.toFixed(2).replace('.', ',')} % — больше 0,1 %: проверьте прогрев электрометра и установку источника.`, `Reading scatter ${s.relSd.toFixed(2)}% exceeds 0.1%: check the electrometer warm-up and the source setup.`));
  const kTP = ((273.15 + T) / (273.15 + T0)) * (P0 / P);
  const M = Math.abs(s.mean) * kTP * kelec;
  const days = dayNumber(f.date) - dayNumber(cs.refDate);
  const decay = 2 ** (-days / CS_HALF_LIFE_DAYS);
  const expected = ref * decay;
  const deviation = (M / expected - 1) * 100;
  return { ...out, ok: true, n: s.n, mean: s.mean, relSd: s.relSd, kTP, kelec, M, days, decay, expected, deviation, status: Math.abs(deviation) > tol ? 'out' : 'ok' };
}

/** Записать проверку в журнал: та же камера и дата — заменяется. Возвращает { journal, record, replaced } или { error }. */
export function recordSourceCheck(j, input, { today = localToday() } = {}) {
  const r = computeSourceCheck(j, input, { today });
  if (!r.ok) return { error: r.errors.join(' ') };
  const f = { ...SOURCE_CHECK_INPUT, ...input };
  const list = j.sourceChecks ?? [];
  const old = list.find((x) => x.chamberId === f.chamberId && x.date === f.date);
  const { errors, warns, ...summary } = r;
  const record = { id: old?.id || uid('sc'), ...f, saved: new Date().toISOString(), summary };
  const sourceChecks = [...list.filter((x) => x !== old), record].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { journal: { ...j, sourceChecks }, record, replaced: !!old };
}

export const removeSourceCheck = (j, id) => ({ ...j, sourceChecks: (j.sourceChecks ?? []).filter((x) => x.id !== id) });

const baseKey = (s) => `${s?.base?.ref}|${s?.base?.refDate}`;

/**
 * Ряд проверок камеры для контрольной карты: точки { day, date, value (отклонение, %), tol, id, M, expected, restart,
 * reason } — новый отсчёт при новом исходном значении и при смене электрометра. Возвращает { chamber, points, chart,
 * stats: { n, sd, from, to }, u }.
 */
export function sourceSeries(j, chamberId) {
  const recs = (j.sourceChecks ?? []).filter((x) => x.chamberId === chamberId && x.summary?.ok).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const points = [];
  let prev = null;
  for (const r of recs) {
    const base = baseKey(r.summary);
    const restart = prev && (base !== prev.base ? 'baseline' : r.electrometerId !== prev.el ? 'equipment' : '');
    points.push({ day: dayNumber(r.date), date: r.date, value: r.summary.deviation, tol: r.summary.tol, id: r.id, M: r.summary.M, expected: r.summary.expected, status: r.summary.status, restart: !!restart, reason: restart || undefined, newBase: !!prev && base !== prev.base });
    prev = { base, el: r.electrometerId };
  }
  const tol = points.at(-1)?.tol ?? CS_TOL_DEFAULT;
  const chart = controlChart(points, { tol });
  const seg = chart.current;
  const cur = seg ? chart.points.slice(seg.from, seg.to + 1) : [];
  const vals = cur.map((p) => p.value);
  const n = vals.length;
  const mean = n ? vals.reduce((a, b) => a + b, 0) / n : NaN;
  const sd = n > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : NaN;
  return { chamber: chamberOf(j, chamberId), points, chart, tol, stats: { n, mean, sd, from: cur[0]?.date ?? '', to: cur.at(-1)?.date ?? '' }, u: n >= CS_MIN_POINTS && Number.isFinite(sd) ? sd : NaN };
}

/** Комментарий к своему значению бюджета неопределённости (долговременная стабильность дозиметра). */
export function sourceStabilityNote(j, ser) {
  const s = ser.stats;
  const d = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
  const name = chamberText(ser.chamber) || L('камера', 'chamber');
  return L(
    `Разброс проверок ${name} контрольным источником ⁹⁰Sr: s = ${ser.u.toFixed(2).replace('.', ',')} % по ${s.n} проверкам с ${d(s.from)} по ${d(s.to)} (журнал, «Контроль дозиметра»; TRS-398 Rev.1, разд. 4.4.2). Разброс включает и повторяемость установки источника — оценка сверху.`,
    `Scatter of the ⁹⁰Sr check-source checks of ${name}: s = ${ser.u.toFixed(2)}% over ${s.n} checks from ${d(s.from)} to ${d(s.to)} (journal, Dosimeter check; TRS-398 Rev.1, Sec. 4.4.2). The scatter includes the source setup repeatability: an upper estimate.`,
  );
}

/** Замечания: последняя проверка камеры вне допуска; сигнал карты в последней проверке. */
export function sourceMessages(j) {
  const out = [];
  for (const c of sourceChambers(j)) {
    if (isRetired(c)) continue;
    const ser = sourceSeries(j, c.id);
    const p = ser.chart.points.at(-1);
    if (!p) continue;
    const name = chamberText(c);
    const dt = p.date.split('-').reverse().join('.');
    if (p.status === 'out') {
      out.push({ level: 'warn', head: L('Контрольный источник', 'Check source'), text: L(`${name}, ${dt}: показание отличается от ожидаемого на ${p.value >= 0 ? '+' : '−'}${Math.abs(p.value).toFixed(2).replace('.', ',')} % (допуск ±${String(p.tol).replace('.', ',')} %). Повторите проверку (прогрев, установка источника, термометр и барометр); если подтвердится — проверьте камеру, кабель и электрометр, при необходимости — внеплановая калибровка камеры.`, `${name}, ${p.date}: the reading differs from the expected one by ${p.value >= 0 ? '+' : '−'}${Math.abs(p.value).toFixed(2)}% (tolerance ±${p.tol}%). Repeat the check (warm-up, source setup, thermometer and barometer); if confirmed, check the chamber, cable and electrometer and, if needed, have the chamber recalibrated.`) });
    } else if (p.signals?.length) {
      out.push({ level: 'info', head: L('Контрольный источник', 'Check source'), text: L(`${name}, ${dt}: сигнал контрольной карты — отклик камеры, вероятно, изменился не случайно.`, `${name}, ${p.date}: control-chart signal; the chamber response has probably changed not by chance.`) });
    }
  }
  return out;
}
