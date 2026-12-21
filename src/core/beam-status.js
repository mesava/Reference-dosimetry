// Состояние пучков (с 0.90.0): путь от относительной дозиметрии к абсолютной у каждого пучка аппарата — дозиметр,
// качество пучка, калибровка в воде, проверка выхода, PDD и профили, выходные факторы — с датой, результатом и сроком
// следующей проверки по методике отделения, и правило «нужна внеплановая калибровка» с причиной и источником.
//
// Методика отделения (j.policy) — сроки и пороги, общие для журнала (одинаковы на всех компьютерах). Пусто — по
// умолчанию, по AAPM MPPG 8.b (Krauss et al. 2023), табл. 4:
//   D1 «Photon and electron output constancy»: ежемесячно — 2 % от базы, ежегодно — 1 % от номинала по TG-51 (или
//      сравнимому протоколу); «The QMP should establish a lower threshold at which the beam is recalibrated» (разд. 9.2.2);
//   D2 профили, D3 R50 (2 мм), D4 PDD/TPR (1 %) — ежегодно (D3, D4 — и ежемесячно); D11 выходные факторы — ежегодно.
// Качество пучка сравнивается с допуском переключателя раздела «Качество пучка» (core/journal-quality.js).
//
// Внеплановая калибровка нужна (отметка у пучка с причиной), если после последней калибровки пучка:
//   1) выход за порогом отделения: последнее измерение выхода — проверка выхода с |отклонением| больше порога проверки
//      (по умолчанию 2 %, MPPG 8.b D1, ежемесячно) или калибровка с |отклонением| больше порога калибровки (1 %, D1,
//      ежегодно), без подстройки в той же записи; сигнал контрольной карты (3σ, CUSUM) в последней точке —
//      «проверить», при подтверждении — калибровка (MPPG 8.b, разд. 9; core/spc.js);
//   2) ремонт или сервис, влияющий на дозу (замена мониторной камеры, перестройка энергии, подстройка выхода и др.) —
//      MPPG 8.b, разд. 8.8 «Performance testing after maintenance»: запись о ремонте у аппарата (j.services) с отметкой
//      «после — калибровка»; «после — проверка выхода» даёт напоминание о проверке, а не о калибровке;
//   3) качество пучка за допуском: TPR20,10, %dd(10)x — 1 %, R50 — 2 мм (MPPG 8.b табл. 4, D3, D4) в последней
//      калибровке или в последнем измерении PDD из файла сканера;
//   4) изменилась дозиметрическая система: у камеры последней калибровки новое свидетельство (дата калибровки камеры
//      позже калибровки пучка); подозрение на повреждение камеры — последняя проверка контрольным источником ⁹⁰Sr вне
//      допуска или сигнал карты отношения второй камеры (TRS-398 Rev.1, разд. 4.3: камеру калибруют «не реже, чем раз
//      в три года, или всякий раз, когда у пользователя возникнет предположение, что камера повреждена»; разд. 4.4.2 —
//      проверка стабильности перед измерениями).
// Причина снимается калибровкой пучка, записанной в журнал позже (у ремонта — в тот же день или позже).
import { L } from './i18n.js';
import { parseNumber, isBlank } from './units.js';
import { machineOf, beamOf, beamKind, chamberOf, chamberText, dayNumber, localToday, futureDateError, uid, isRetired } from './journal.js';
import { qualitySeries, qualityParamText, QUALITY_TOL_DEFAULT } from './journal-quality.js';
import { depthKeys, depthSeries, pddKeyText } from './depth-dose.js';
import { profileSeries } from './scan-profile.js';
import { ofKeys, ofRecords } from './output-factors.js';
import { sourceSeries } from './check-source.js';
import { checkPairs, checkChart } from './journal-check.js';
import { beamChart } from './journal-spc.js';
import { platesPoints } from './plates.js';
import { IMPORT_SOURCE } from './journal-import.js';
import { PRODUCTS } from './tps-data.js';
import { modelBeamOf, machineLabel } from './tps.js';

const MPPG = 'AAPM MPPG 8.b (Krauss et al. 2023)';
const MPPG5B = 'AAPM MPPG 5.b (Geurts et al. 2022)';
const TECDOC1583 = 'IAEA TECDOC-1583';
const TRS = 'IAEA TRS-398 Rev.1';

// ---------------------------------------------------------------- методика отделения
/** Сроки (сутки) и пороги (%) по умолчанию — AAPM MPPG 8.b, табл. 4. Пустое поле методики — это значение. */
export const POLICY_DEFAULTS = {
  calDays: 365, // D1 ежегодно: калибровка в воде по TRS-398 (TG-51)
  checkDays: 31, // D1 ежемесячно: проверка выхода
  scanDays: 365, // D2–D4 ежегодно: PDD (R50) и профили в воде
  ofDays: 365, // D11 ежегодно; TG-142 — выходные факторы ежегодно
  tpsDays: 365, // плановый контроль системы планирования: ежегодно и после обновления (MPPG 5.b, разд. 9; TECDOC-1583, табл. D.1)
  sourceDays: NaN, // ⁹⁰Sr — по методике отделения (TRS-398 Rev.1, разд. 4.4.2: «прежде чем проводить измерения»); пусто — не отслеживается
  checkLimit: 2, // D1 ежемесячно: 2 % от базы
  calLimit: 1, // D1 ежегодно: 1 % от номинала
};
export const POLICY_KEYS = Object.keys(POLICY_DEFAULTS);
/** Источник значения по умолчанию (для подсказок). */
export const POLICY_REFS = {
  calDays: `${MPPG}, табл. 4, D1 (Annually); AAPM TG-142, табл. II`,
  checkDays: `${MPPG}, табл. 4, D1 (Monthly); AAPM TG-142, табл. II`,
  scanDays: `${MPPG}, табл. 4, D2–D4 (Annually)`,
  ofDays: `${MPPG}, табл. 4, D11; AAPM TG-142, табл. II (Annual)`,
  tpsDays: `${MPPG5B}, разд. 9; ${TECDOC1583}, прил. D, табл. D.1 (QC Test 8)`,
  sourceDays: `${TRS}, разд. 4.4.2`,
  checkLimit: `${MPPG}, табл. 4, D1 (Monthly: 2 %); разд. 9.2.2`,
  calLimit: `${MPPG}, табл. 4, D1 (Annually: 1 %); разд. 9.2.2`,
};
const LIMITS = { calDays: [1, 3650], checkDays: [1, 3650], scanDays: [1, 3650], ofDays: [1, 3650], tpsDays: [1, 3650], sourceDays: [1, 3650], checkLimit: [0.1, 10], calLimit: [0.1, 10] };

/** Методика отделения: числа (пусто или неверно — по умолчанию). */
export function policyOf(j) {
  const raw = j?.policy && typeof j.policy === 'object' ? j.policy : {};
  const out = {};
  for (const k of POLICY_KEYS) {
    const v = parseNumber(raw[k]);
    const [lo, hi] = LIMITS[k];
    out[k] = !isBlank(raw[k]) && Number.isFinite(v) && v >= lo && v <= hi ? v : POLICY_DEFAULTS[k];
  }
  return out;
}

/** Ошибка поля методики ('' — нет): не число или вне разумных пределов. */
export function policyFieldError(key, value) {
  if (isBlank(value)) return '';
  const v = parseNumber(value);
  const [lo, hi] = LIMITS[key] ?? [0, Infinity];
  if (!Number.isFinite(v)) return L('не число', 'not a number');
  if (v < lo || v > hi) return L(`от ${String(lo).replace('.', ',')} до ${hi}`, `from ${lo} to ${hi}`);
  return '';
}

/** Записать поле методики в журнал (строкой, как введено; пусто — по умолчанию). */
export function setPolicy(j, key, value) {
  if (!POLICY_KEYS.includes(key)) return j;
  const policy = { ...(j.policy && typeof j.policy === 'object' ? j.policy : {}), [key]: String(value ?? '').trim() };
  if (!policy[key]) delete policy[key];
  return { ...j, policy };
}

// ---------------------------------------------------------------- ремонт и сервис
/**
 * Вид работы и что нужно после неё по умолчанию: 'cal' — калибровка пучка, 'check' — проверка выхода. MPPG 8.b,
 * разд. 8.8: после замены мониторной камеры — профили и выход по TG-51; в других случаях может хватить проверки выхода.
 */
export const SERVICE_KINDS = {
  monitor: { needs: 'cal', text: () => L('замена или ремонт мониторной камеры', 'monitor chamber replaced or repaired') },
  energy: { needs: 'cal', text: () => L('перестройка или подстройка энергии', 'energy retuned or adjusted') },
  output: { needs: 'cal', text: () => L('подстройка выхода сервисом', 'output adjusted by service') },
  repair: { needs: 'check', text: () => L('другой ремонт', 'other repair') },
  pm: { needs: 'check', text: () => L('плановое техническое обслуживание', 'preventive maintenance') },
  software: { needs: 'check', text: () => L('обновление программного обеспечения', 'software update') },
  other: { needs: 'check', text: () => L('другое', 'other') },
};
export const SERVICE_NEEDS = ['cal', 'check', 'none'];
export const serviceNeedsText = (n) => (n === 'cal' ? L('калибровка пучков', 'beam calibration') : n === 'check' ? L('проверка выхода', 'output check') : L('ничего', 'nothing'));
export const SERVICE_DEFAULTS = { id: '', machineId: '', date: '', kind: 'repair', beams: [], needs: 'check', what: '', staff: '', notes: '' };
export const servicesOf = (j, machineId) => (j.services ?? []).filter((x) => x.machineId === machineId).sort((a, b) => String(a.date).localeCompare(String(b.date)));
/** Касается ли запись о ремонте пучка (пустой список пучков — все пучки аппарата). */
export const serviceHits = (sv, beamId) => !sv.beams?.length || sv.beams.includes(beamId);

/** Записать ремонт или сервис. input — поля SERVICE_DEFAULTS. Возвращает { journal, record } или { error }. */
export function recordService(j, input, { today = localToday() } = {}) {
  const m = machineOf(j, input.machineId);
  if (!m || m.kind === 'kv' || m.kind === 'brachy') return { error: L('Выберите ускоритель или аппарат ⁶⁰Co.', 'Select a linac or a ⁶⁰Co unit.') };
  const date = String(input.date ?? '').trim();
  if (!Number.isFinite(dayNumber(date))) return { error: L('Укажите дату ремонта.', 'Enter the service date.') };
  const fut = futureDateError(date, today);
  if (fut) return { error: fut };
  const kind = SERVICE_KINDS[input.kind] ? input.kind : 'other';
  const needs = SERVICE_NEEDS.includes(input.needs) ? input.needs : SERVICE_KINDS[kind].needs;
  const ids = new Set(m.beams.map((b) => b.id));
  const beams = (Array.isArray(input.beams) ? input.beams : []).filter((id) => ids.has(id));
  const old = (j.services ?? []).find((x) => x.id === input.id);
  const record = { ...SERVICE_DEFAULTS, id: old?.id ?? uid('sv'), machineId: m.id, date, kind, needs, beams: beams.length === ids.size ? [] : beams, what: String(input.what ?? '').trim(), staff: String(input.staff ?? '').trim(), notes: String(input.notes ?? '').trim(), saved: new Date().toISOString() };
  const services = [...(j.services ?? []).filter((x) => x !== old), record].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { journal: { ...j, services }, record };
}
export const removeService = (j, id) => ({ ...j, services: (j.services ?? []).filter((x) => x.id !== id) });

// ---------------------------------------------------------------- сроки
/** Окно «срок подходит»: четверть интервала, от 3 до 30 суток. */
const soonWindow = (days) => Math.min(30, Math.max(3, Math.round(days / 4)));
const addDays = (iso, days) => {
  const d = dayNumber(iso);
  if (!Number.isFinite(d) || !Number.isFinite(days)) return '';
  return new Date((d + Math.round(days)) * 86400000).toISOString().slice(0, 10);
};
/** Срок следующей проверки: { dueDate, status: 'ok'|'soon'|'overdue'|'none', days } (days — до срока, < 0 — прошёл). */
export function dueOf(lastDate, everyDays, today) {
  const dueDate = addDays(lastDate, everyDays);
  const d = dayNumber(dueDate);
  const t = dayNumber(today);
  if (!Number.isFinite(d) || !Number.isFinite(t)) return { dueDate: '', status: 'none', days: NaN };
  const days = d - t;
  return { dueDate, status: days < 0 ? 'overdue' : days <= soonWindow(everyDays) ? 'soon' : 'ok', days };
}

// ---------------------------------------------------------------- измерения пучка
const fin = Number.isFinite;
const usable = (b) => fin(b?.summary?.deviation) && (b.source === IMPORT_SOURCE || b.summary.ok);

/** Записи журнала с этим пучком по датам: { session, b, mode, date, imported }. */
function beamRecords(j, machineId, beamId) {
  const out = [];
  for (const s of j.sessions ?? []) {
    if (s.machineId !== machineId || !fin(dayNumber(s.date))) continue;
    const b = (s.beams ?? []).find((x) => x.beamId === beamId && x.include !== false && usable(x));
    if (b) out.push({ session: s, b, mode: s.mode === 'check' ? 'check' : 'cal', date: s.date, imported: b.source === IMPORT_SOURCE });
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** Последнее измерение выхода пучка: запись журнала (калибровка или проверка) или проверка в пластинах. */
function lastOutput(j, recs, beamId) {
  const plates = platesPoints(j, beamId).map((p) => ({ date: p.date, mode: 'plates', deviation: p.value, tol: p.tol, adjusted: false }));
  const fromRecs = recs.map((r) => ({ date: r.date, mode: r.mode, deviation: r.b.summary.deviation, tol: r.b.summary.tol, adjusted: r.b.summary.source === 'recal' && fin(r.b.summary.preDeviation), pre: r.b.summary.preDeviation, imported: r.imported, sessionId: r.session.id }));
  // в один день запись журнала (в воде) важнее проверки в пластинах
  const all = [...plates, ...fromRecs].sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.mode === 'plates' ? -1 : 1));
  return all.at(-1) ?? null;
}

const signed = (v, d = 2) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d).replace('.', L(',', '.'))}`;
const num = (v) => String(v).replace('.', L(',', '.'));
const dmy = (iso) => (L('ru', 'en') === 'en' ? String(iso ?? '') : String(iso ?? '').split('-').reverse().join('.'));

/**
 * Состояние пучка: звенья пути и причины внеплановой калибровки.
 * @returns {{ beam, kind, links: Record<'dosimeter'|'quality'|'cal'|'check'|'scan'|'of', Link>, reasons: Reason[], recal: boolean, verify: boolean }}
 *   Link — { state: 'ok'|'warn'|'out'|'none'|'na', date, text, due? }, Reason — { case: 1–4, level: 'recal'|'verify'|'check', date, text, ref }.
 */
export function beamStatus(j, machineId, beamId, { today = localToday(), tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const found = beamOf(j, beamId);
  if (!found) return null;
  const { beam } = found;
  const kind = beamKind(beam);
  const pol = policyOf(j);
  const recs = beamRecords(j, machineId, beamId);
  const cals = recs.filter((r) => r.mode === 'cal');
  const lastCal = cals.at(-1) ?? null;
  const calDate = lastCal?.date ?? '';
  const after = (date) => !calDate || String(date) > calDate;
  const reasons = [];
  const links = {};

  // калибровка в воде
  if (lastCal) {
    const s = lastCal.b.summary;
    const adjusted = s.source === 'recal' && fin(s.preDeviation);
    const over = Math.abs(s.deviation) > pol.calLimit + 1e-9;
    links.cal = {
      state: over && !adjusted ? 'out' : 'ok',
      date: calDate,
      value: s.deviation,
      adjusted,
      imported: lastCal.imported,
      text: adjusted
        ? L(`${signed(s.deviation)} % после подстройки (до неё ${signed(s.preDeviation)} %)`, `${signed(s.deviation)}% after adjustment (before ${signed(s.preDeviation)}%)`)
        : L(`${signed(s.deviation)} %`, `${signed(s.deviation)}%`),
      due: dueOf(calDate, pol.calDays, today),
    };
  } else links.cal = { state: 'none', date: '', text: L('калибровок в журнале нет', 'no calibrations in the journal'), due: { dueDate: '', status: 'overdue', days: NaN } };

  // проверка выхода (любое измерение выхода: калибровка, проверка, пластины) — случай 1
  const out = lastOutput(j, recs, beamId);
  if (out) {
    const limit = out.mode === 'cal' ? pol.calLimit : pol.checkLimit;
    const over = Math.abs(out.deviation) > limit + 1e-9 && !out.adjusted;
    const where = out.mode === 'plates' ? L('в пластинах', 'in plates') : out.mode === 'cal' ? L('калибровка', 'calibration') : L('в воде', 'in water');
    links.check = { state: over ? 'out' : 'ok', date: out.date, value: out.deviation, mode: out.mode, text: `${signed(out.deviation)} % (${where})`, due: dueOf(out.date, pol.checkDays, today) };
    if (over) {
      reasons.push({
        case: 1,
        level: 'recal',
        date: out.date,
        text: out.mode === 'cal'
          ? L(`калибровка ${dmy(out.date)}: выход ${signed(out.deviation)} % от номинала — больше порога ${num(limit)} % и не подстроен`, `calibration ${dmy(out.date)}: output ${signed(out.deviation)}% from nominal exceeds the ${limit}% threshold and was not adjusted`)
          : L(`проверка выхода ${dmy(out.date)} (${where}): ${signed(out.deviation)} % — больше порога отделения ${num(limit)} %`, `output check ${dmy(out.date)} (${where}): ${signed(out.deviation)}% exceeds the department threshold of ${limit}%`),
        ref: out.mode === 'cal' ? POLICY_REFS.calLimit : POLICY_REFS.checkLimit,
      });
    }
  } else links.check = { state: 'none', date: '', text: L('измерений выхода нет', 'no output measurements'), due: { dueDate: '', status: 'overdue', days: NaN } };

  // сигнал контрольной карты выхода в последней точке (если выход сам не за порогом)
  const chart = beamChart(j, machineId, beamId);
  const lastPt = chart.points.at(-1);
  if (lastPt?.signals?.length && !reasons.some((r) => r.case === 1) && (!calDate || lastPt.date > calDate) && lastPt.stage !== 'found') {
    reasons.push({
      case: 1,
      level: 'verify',
      date: lastPt.date,
      text: L(`сигнал контрольной карты выхода ${dmy(lastPt.date)} (${lastPt.signals.includes('3s') ? 'за 3σ' : 'CUSUM'}): проверьте дозиметр и повторите измерение; если сдвиг подтвердится — внеплановая калибровка`, `output control-chart signal on ${dmy(lastPt.date)} (${lastPt.signals.includes('3s') ? 'beyond 3σ' : 'CUSUM'}): check the dosimeter and repeat the measurement; if the shift is confirmed, an unscheduled calibration`),
      ref: `${MPPG}, разд. 9; Pawlicki et al., Med Phys 32 (2005) 2777`,
    });
  }

  // ремонт и сервис после последней калибровки — случай 2
  for (const sv of servicesOf(j, machineId)) {
    if (!serviceHits(sv, beamId) || sv.needs === 'none') continue;
    const what = [SERVICE_KINDS[sv.kind]?.text() ?? '', sv.what].filter(Boolean).join(': ');
    if (sv.needs === 'cal' && (!calDate || sv.date > calDate)) {
      reasons.push({ case: 2, level: 'recal', date: sv.date, text: L(`ремонт ${dmy(sv.date)} (${what}) — после него калибровки пучка не было`, `service on ${dmy(sv.date)} (${what}): the beam has not been calibrated since`), ref: `${MPPG}, разд. 8.8`, serviceId: sv.id });
    } else if (sv.needs === 'check') {
      const checked = recs.some((r) => r.date >= sv.date) || platesPoints(j, beamId).some((p) => p.date >= sv.date);
      if (!checked) reasons.push({ case: 2, level: 'check', date: sv.date, text: L(`ремонт ${dmy(sv.date)} (${what}) — после него нужна проверка выхода`, `service on ${dmy(sv.date)} (${what}): an output check is needed`), ref: `${MPPG}, разд. 8.8`, serviceId: sv.id });
    }
  }

  // качество пучка — случай 3
  if (kind === 'cobalt') links.quality = { state: 'na', date: '', text: '' };
  else {
    const qs = qualitySeries(j, machineId, { tolKey }).filter((s) => s.beam.id === beamId);
    // ряд последней калибровки с измеренным качеством
    const q = qs.map((s) => ({ s, p: s.points.at(-1) })).filter((x) => x.p).sort((a, b) => String(a.p.date).localeCompare(String(b.p.date))).at(-1);
    const depth = [];
    for (const key of depthKeys(j, beamId)) {
      const ds = depthSeries(j, beamId, { key, tolKey });
      const p = ds?.points.at(-1);
      if (p && p.status !== 'base' && p.status !== 'other') depth.push({ key, p, tol: ds.tol });
    }
    const qOut = q?.p.status === 'out';
    const dOut = depth.filter((d) => d.p.status === 'out');
    const t = q ? qualityParamText(q.s.param) : null;
    const parts = [];
    if (q) parts.push(q.p.status === 'base' ? L(`${t.name} = ${num(q.p.value.toFixed(t.digits))} (база)`, `${t.name} = ${q.p.value.toFixed(t.digits)} (baseline)`) : `${t.name} ${signed(q.p.deviation, q.s.param === 'r50' ? 1 : 2)} ${t.devUnit}`);
    const lastDepth = depth.sort((a, b) => String(a.p.date).localeCompare(String(b.p.date))).at(-1);
    if (lastDepth) parts.push(`${kind === 'electron' ? 'R50' : 'PDD(10)'} ${signed(lastDepth.p.deviation)} ${kind === 'electron' ? L('мм', 'mm') : '%'} (${L('сканер', 'scanner')})`);
    const dates = [q?.p.date, lastDepth?.p.date].filter(Boolean).sort();
    links.quality = { state: qOut || dOut.length ? 'out' : parts.length ? 'ok' : 'none', date: dates.at(-1) ?? '', text: parts.join('; ') || L('не измерялось', 'not measured') };
    if (qOut) {
      reasons.push({ case: 3, level: 'recal', date: q.p.date, text: L(`качество пучка в калибровке ${dmy(q.p.date)}: ${t.name} изменился от базы на ${signed(q.p.deviation, q.s.param === 'r50' ? 1 : 2)} ${t.devUnit} (допуск ±${num(q.s.tol)} ${t.devUnit})`, `beam quality in the calibration of ${dmy(q.p.date)}: ${t.name} changed from the baseline by ${signed(q.p.deviation, q.s.param === 'r50' ? 1 : 2)} ${t.devUnit} (tolerance ±${q.s.tol} ${t.devUnit})`), ref: `${MPPG}, табл. 4, ${kind === 'electron' ? 'D3' : 'D4'}` });
    }
    for (const d of dOut) {
      if (calDate && d.p.date < calDate) continue; // после этого измерения пучок уже калибровали
      const unit = kind === 'electron' ? L('мм', 'mm') : '%';
      reasons.push({ case: 3, level: 'recal', date: d.p.date, text: L(`глубинная доза ${dmy(d.p.date)} (${pddKeyText(d.key)}): ${kind === 'electron' ? 'R50' : 'PDD(10)'} изменилась от базовой кривой на ${signed(d.p.deviation)} ${unit} (допуск ±${num(d.tol)} ${unit})`, `depth dose ${dmy(d.p.date)} (${pddKeyText(d.key)}): ${kind === 'electron' ? 'R50' : 'PDD(10)'} changed from the baseline curve by ${signed(d.p.deviation)} ${unit} (tolerance ±${d.tol} ${unit})`), ref: `${MPPG}, табл. 4, ${kind === 'electron' ? 'D3' : 'D4'}` });
    }
  }

  // PDD и профили из файлов сканера
  if (kind === 'cobalt') links.scan = { state: 'na', date: '', text: '' };
  else {
    const last = [];
    for (const key of depthKeys(j, beamId)) {
      const p = depthSeries(j, beamId, { key, tolKey })?.points.filter((x) => x.status !== 'base').at(-1);
      if (p) last.push({ date: p.date, status: p.status });
    }
    const profKeys = new Set([...(j.scanChecks ?? []).filter((x) => x.kind === 'profile' && x.beamId === beamId).map((x) => x.key)]);
    for (const key of profKeys) {
      const p = profileSeries(j, beamId, key, { tolKey })?.points.filter((x) => x.status !== 'base').at(-1);
      if (p) last.push({ date: p.date, status: p.status });
    }
    const hasBase = !!(Object.keys(beam.scanBase?.pdds ?? {}).length || Object.keys(beam.scanBase?.profiles ?? {}).length);
    if (!last.length) links.scan = { state: 'none', date: '', text: hasBase ? L('есть базы, измерений нет', 'baselines only, no measurements') : L('нет записей', 'no records') };
    else {
      const date = last.map((x) => x.date).sort().at(-1);
      const latest = last.filter((x) => x.date === date);
      const nOut = latest.filter((x) => x.status === 'out').length;
      links.scan = { state: nOut ? 'out' : 'ok', date, text: nOut ? L(`вне допуска: ${nOut} из ${latest.length}`, `out of tolerance: ${nOut} of ${latest.length}`) : L(`в допуске: ${latest.length}`, `within tolerance: ${latest.length}`), due: dueOf(date, pol.scanDays, today) };
    }
  }

  // выходные факторы
  {
    const recsOf = ofKeys(j, beamId).flatMap((key) => ofRecords(j, beamId, key));
    if (!recsOf.length) links.of = { state: 'none', date: '', text: Object.keys(beam.ofBase ?? {}).length ? L('есть базы, измерений нет', 'baselines only, no measurements') : L('нет записей', 'no records') };
    else {
      const date = recsOf.map((r) => r.date).sort().at(-1);
      const latest = recsOf.filter((r) => r.date === date);
      const nOut = latest.reduce((a, r) => a + (r.summary?.nOut ?? 0), 0);
      const nCmp = latest.reduce((a, r) => a + (r.summary?.nCompared ?? 0), 0);
      links.of = { state: nOut ? 'out' : 'ok', date, text: nOut ? L(`вне допуска полей: ${nOut} из ${nCmp}`, `fields out of tolerance: ${nOut} of ${nCmp}`) : L(`в допуске полей: ${nCmp}`, `fields within tolerance: ${nCmp}`), due: dueOf(date, pol.ofDays, today) };
    }
  }

  // система планирования (с 0.95.0): последний плановый контроль (пересчёт опорных кривых, тест 9.1 MPPG 5.b) и срок;
  // версия системы в карточке изменилась после него — пересчитать (разд. 9: «following TPS system upgrades»)
  {
    // смэтченный аппарат (с 0.98.0): пучок считается по модели пучка образца — его проверки и засчитываются
    const model = (t) => modelBeamOf(j, t, beamId);
    const systems = (j.tpsSystems ?? []).filter((t) => !isRetired(t) && model(t));
    if (!systems.length) links.tps = { state: 'na', date: '', text: '' };
    else {
      const checks = (j.tpsChecks ?? []).filter((c) => c.test === '9.1' && c.routine && systems.some((t) => t.id === c.tpsId && c.beamId === model(t)));
      const last = checks.sort((a, b) => String(a.date).localeCompare(String(b.date))).at(-1) ?? null;
      const twin = (t) => {
        const mb = model(t);
        return mb !== beamId ? L(` (модель общая с ${machineLabel(j, beamOf(j, mb)?.machine)})`, ` (model shared with ${machineLabel(j, beamOf(j, mb)?.machine)})`) : '';
      };
      const name = (t) => `${t.name || PRODUCTS[t.product]?.name || L('СП', 'TPS')}${t.version ? ` ${t.version}` : ''}${twin(t)}`;
      const hasRef = systems.some((t) => (t.curves ?? []).some((c) => c.beamId === model(t)));
      if (!last) links.tps = { state: 'none', date: '', text: hasRef ? L(`${systems.map(name).join(', ')}: опорные кривые есть, пересчётов нет`, `${systems.map(name).join(', ')}: reference curves stored, no recalculations`) : L(`${systems.map(name).join(', ')}: опорных кривых нет`, `${systems.map(name).join(', ')}: no reference curves`) };
      else {
        const t = systems.find((x) => x.id === last.tpsId);
        const changed = t && String(t.version ?? '') !== String(last.routine.cur?.version ?? last.routine.ref?.version ?? '');
        const st = last.verdict === 'accept' ? 'pass' : last.verdict === 'reject' ? 'out' : last.summary?.status;
        links.tps = {
          state: st === 'out' ? 'out' : changed ? 'warn' : 'ok',
          date: last.date,
          text: [`${name(t ?? systems[0])}: ${st === 'out' ? L('расхождение с опорным расчётом', 'differs from the reference calculation') : L('совпадает с опорным расчётом (1 %/1 мм)', 'agrees with the reference calculation (1%/1 mm)')}`, changed ? L('версия в карточке изменилась — пересчитайте опорные планы', 'the version in the card changed: recalculate the reference plans') : ''].filter(Boolean).join('; '),
          due: changed ? { dueDate: last.date, status: 'overdue', days: NaN, recalc: true } : dueOf(last.date, pol.tpsDays, today),
        };
      }
    }
  }

  // дозиметр: камера последнего измерения выхода в воде, свидетельство, ⁹⁰Sr, вторая камера — случай 4
  {
    const lastRec = recs.filter((r) => !r.imported && r.b.chamberId).at(-1);
    const ch = lastRec ? chamberOf(j, lastRec.b.chamberId) : null;
    const parts = [];
    let state = ch ? 'ok' : 'none';
    let due = null;
    if (ch) {
      parts.push(chamberText(ch));
      // свидетельство: «действует до», иначе — три года от даты калибровки камеры (TRS-398 Rev.1, разд. 4.3)
      const certDue = /^\d{4}-\d{2}-\d{2}$/.test(String(ch.dueDate ?? '')) ? dueOf(ch.dueDate, 0, today) : dueOf(ch.calDate, 3 * 365, today);
      due = certDue.status === 'none' ? null : certDue;
      if (certDue.status === 'overdue') {
        state = 'out';
        parts.push(L('срок свидетельства прошёл', 'certificate expired'));
      }
      if (isRetired(ch)) {
        state = 'warn';
        parts.push(L('камера списана', 'chamber retired'));
      }
      // новое свидетельство после последней калибровки пучка этой камерой
      const calWith = cals.filter((r) => r.b.chamberId === ch.id).at(-1);
      if (calWith && /^\d{4}-\d{2}-\d{2}$/.test(String(ch.calDate ?? '')) && ch.calDate > calWith.date) {
        reasons.push({ case: 4, level: 'recal', date: ch.calDate, text: L(`новое свидетельство камеры ${chamberText(ch)} (калибровка ${dmy(ch.calDate)}) — после него пучок не калибровали: первая запись должна быть калибровкой`, `new certificate of ${chamberText(ch)} (calibrated ${dmy(ch.calDate)}): the beam has not been calibrated since; the first record should be a calibration`), ref: `${TRS}, разд. 4.3` });
      }
      // контрольный источник
      const ss = sourceSeries(j, ch.id);
      const sp = ss.chart.points.at(-1);
      if (sp) {
        parts.push(`⁹⁰Sr ${dmy(sp.date)}: ${signed(sp.value)} %`);
        if (sp.status === 'out' || sp.signals?.length) {
          state = 'out';
          if (after(sp.date) || sp.date === calDate) reasons.push({ case: 4, level: 'verify', date: sp.date, text: L(`контрольный источник ⁹⁰Sr ${dmy(sp.date)}: ${sp.status === 'out' ? `отклонение ${signed(sp.value)} % (допуск ±${num(sp.tol)} %)` : 'сигнал контрольной карты'} — возможно, камера повреждена: проверьте её; если подтвердится — калибровка камеры в лаборатории и затем пучка`, `⁹⁰Sr check source ${dmy(sp.date)}: ${sp.status === 'out' ? `deviation ${signed(sp.value)}% (tolerance ±${sp.tol}%)` : 'control-chart signal'}; the chamber may be damaged: check it and, if confirmed, have it calibrated and then calibrate the beam`), ref: `${TRS}, разд. 4.3, 4.4.2` });
        }
        if (fin(pol.sourceDays)) {
          const sd = dueOf(sp.date, pol.sourceDays, today);
          if (!due || sd.days < due.days) due = sd;
        }
      }
      // вторая камера: сигнал карты отношения у этого пучка
      for (const pair of checkPairs(j, machineId).filter((p) => p.beamId === beamId && p.workChamberId === ch.id)) {
        const cp = checkChart(j, pair).chart.points.at(-1);
        if (cp?.signals?.length && (after(cp.date) || cp.date === calDate)) {
          state = 'out';
          reasons.push({ case: 4, level: 'verify', date: cp.date, text: L(`проверка второй камерой ${dmy(cp.date)} (${pair.secondText}): отношение доз сместилось — изменилась одна из двух систем; проверьте камеры и электрометр`, `second-chamber check ${dmy(cp.date)} (${pair.secondText}): the dose ratio shifted; one of the two systems changed: check the chambers and electrometer`), ref: `${TRS}, разд. 4.4.2` });
        }
      }
    } else parts.push(L('нет измерений с камерой', 'no measurements with a chamber'));
    if (ch && /^\d{4}-\d{2}-\d{2}$/.test(String(ch.calDate ?? ''))) parts[0] += L(`, свидетельство от ${dmy(ch.calDate)}`, `, certificate of ${dmy(ch.calDate)}`);
    links.dosimeter = { state, date: '', text: parts.join('; '), due };
  }

  reasons.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { beam, kind, links, reasons, recal: reasons.some((r) => r.level === 'recal'), verify: reasons.some((r) => r.level !== 'recal') };
}

/** Состояние всех пучков аппарата (используемых в измерениях): [beamStatus]. */
export function machineStatus(j, machineId, opts = {}) {
  const m = machineOf(j, machineId);
  if (!m || m.kind === 'kv' || m.kind === 'brachy') return [];
  return m.beams.filter((b) => b.active !== false).map((b) => beamStatus(j, machineId, b.id, opts)).filter(Boolean);
}

/**
 * Пучки аппарата других видов, чем показанный, которым нужно внимание (с 0.91.3) — чтобы при переключателе «Пучки»
 * раздела 1 не пропустить их: [{ kind, recal: [имена], verify: [имена], overdue: [имена] }], только виды с отметками;
 * пучки без измерений выхода не считаются.
 */
export function otherKindsStatus(j, machineId, kind, opts = {}) {
  const by = new Map();
  for (const st of machineStatus(j, machineId, opts)) {
    // пучок без единого измерения выхода не считается (как в итоге для «Начала»)
    if (st.kind === kind || (st.links.cal.state === 'none' && st.links.check.state === 'none')) continue;
    const g = by.get(st.kind) ?? { kind: st.kind, recal: [], verify: [], overdue: [] };
    by.set(st.kind, g);
    if (st.recal) g.recal.push(st.beam.name);
    else if (st.reasons.length) g.verify.push(st.beam.name);
    else if (DUE_LINKS.some((k) => st.links[k]?.due?.status === 'overdue')) g.overdue.push(st.beam.name);
  }
  return [...by.values()].filter((g) => g.recal.length || g.verify.length || g.overdue.length);
}

/** Звенья, у которых есть срок. */
export const DUE_LINKS = ['dosimeter', 'cal', 'check', 'scan', 'of', 'tps'];

/**
 * Итог по журналу для «Начала»: пучки, которым нужна внеплановая калибровка, и звенья с прошедшим или подходящим
 * сроком (только у пучков с записями: пучок без единого измерения не считается). { recal: [{ machine, beam, reasons }],
 * verify, overdue, soon }.
 */
export function journalStatus(j, opts = {}) {
  const out = { recal: [], verify: [], overdue: 0, soon: 0 };
  for (const m of j.machines ?? []) {
    if (m.kind === 'kv' || m.kind === 'brachy') continue;
    for (const st of machineStatus(j, m.id, opts)) {
      if (st.links.cal.state === 'none' && st.links.check.state === 'none') continue;
      if (st.recal) out.recal.push({ machine: m, beam: st.beam, reasons: st.reasons.filter((r) => r.level === 'recal') });
      else if (st.verify) out.verify.push({ machine: m, beam: st.beam, reasons: st.reasons });
      for (const k of DUE_LINKS) {
        const s = st.links[k]?.due?.status;
        if (s === 'overdue') out.overdue++;
        else if (s === 'soon') out.soon++;
      }
    }
  }
  return out;
}

/**
 * Замечания для «Журнала и трендов»: пучки аппарата, которым нужна внеплановая калибровка или проверка. opts.kinds —
 * только пучки этих видов (с 0.91.3: вид, выбранный переключателем «Пучки» раздела 1); без него — все.
 */
export function statusMessages(j, machineId, opts = {}) {
  const msgs = [];
  for (const st of machineStatus(j, machineId, opts)) {
    if (!st.reasons.length || (opts.kinds && !opts.kinds.includes(st.kind))) continue;
    const head = st.recal ? L('Нужна внеплановая калибровка', 'Unscheduled calibration needed') : L('Состояние пучка', 'Beam status');
    msgs.push({ level: st.recal ? 'warn' : 'info', head, text: `${st.beam.name}: ${st.reasons.map((r) => r.text).join('; ')}.` });
  }
  return msgs;
}
