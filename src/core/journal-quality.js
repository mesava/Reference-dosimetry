// Качество пучка по калибровкам журнала (с 0.82.0): показатель качества, измеренный при каждой калибровке пучка
// МВ фотонов или электронов, и его изменение от базы — первой калибровки отсчёта.
//
// Показатель качества — тот, что записан в итоге пучка (beamSummary в journal.js): TPR20,10 (TRS-398 Rev.1,
// разд. 6.3.1), %dd(10)x (TG-51, разд. VIII.B, если запись по TG-51) или R50 электронов (TRS-398 Rev.1, разд. 7.3.1).
// Берутся только калибровки и только измеренные значения: в проверке выхода качество подставляется из калибровки,
// а способ «значение уже известно» (TPR20,10) и «ввести вручную» (%dd(10)x) — не измерение.
//
// Изменение от базы и допуск:
// - фотоны — относительное изменение, %: (Q/Q_база − 1)·100; допуск 1 % — AAPM MPPG 8.b (Krauss et al. 2023), табл. 4,
//   D4 («1 % of PDD/TPR at reference depth», ежегодно), и AAPM TG-142 (Klein et al. 2009), табл. III («1 % from
//   baseline», ежегодно);
// - электроны — изменение R50, мм: (R50 − R50,база)·10 (R50 в г/см², в воде 1 г/см² = 1 см); допуск 2 мм — MPPG 8.b,
//   табл. 4, D3 (ежегодно), или 1 мм — TG-142, табл. III (ежегодно).
// База — первая калибровка отсчёта с измеренным качеством. Отсчёт начинается заново с записи с отметкой «Новый отсчёт
// карты» (session.spcRestart: ремонт, перестройка энергии) — так же, как у контрольной карты выхода — и при смене
// показателя (запись по другому протоколу).
import { L } from './i18n.js';
import { machineOf, beamKind, dayNumber } from './journal.js';
import { ru, dec } from './units.js';

/** Наборы допусков на изменение качества пучка от базы (ежегодная проверка). */
export const QUALITY_TOLS = {
  mppg8b: { photonPct: 1, electronMm: 2 },
  tg142: { photonPct: 1, electronMm: 1 },
};
export const QUALITY_TOL_DEFAULT = 'mppg8b';
export const qualityTolSet = (key) => QUALITY_TOLS[key] ?? QUALITY_TOLS[QUALITY_TOL_DEFAULT];

/** Показатель качества записи пучка: 'tpr' | 'pdd10x' | 'r50'. */
export function qualityParam(kind, protocol) {
  if (kind === 'electron') return 'r50';
  return protocol === 'tg51' ? 'pdd10x' : 'tpr';
}

/** Обозначение и единица показателя (для подписей). */
export function qualityParamText(param) {
  if (param === 'r50') return { name: 'R50', unit: L('г/см²', 'g/cm²'), digits: 3, devUnit: L('мм', 'mm') };
  if (param === 'pdd10x') return { name: '%dd(10)x', unit: '%', digits: 2, devUnit: '%' };
  return { name: 'TPR20,10', unit: '', digits: 4, devUnit: '%' };
}

/** Измерено ли качество в этой записи пучка (а не подставлено или введено вручную). */
export function qualityMeasured(param, form) {
  const f = form || {};
  if (param === 'tpr') return f.qtrs_method !== 'known';
  if (param === 'pdd10x') return f.q51_method !== 'manual';
  return true;
}

/** Изменение показателя от базы: % у фотонов, мм у электронов. */
export function qualityDeviation(param, value, base) {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base === 0) return NaN;
  return param === 'r50' ? (value - base) * 10 : (value / base - 1) * 100;
}

/** Допуск на изменение показателя (те же единицы, что qualityDeviation). */
export const qualityTol = (param, tolKey) => (param === 'r50' ? qualityTolSet(tolKey).electronMm : qualityTolSet(tolKey).photonPct);

/**
 * Ряды качества пучков аппарата: по ряду на пучок фотонов или электронов и показатель.
 * @returns {Array<{ beam, kind, param, tol, points: Array<{ date, day, sessionId, value, base, baseDate, deviation,
 *   status: 'base'|'ok'|'out', restart: boolean }>, skipped: number }>}
 *   skipped — калибровки пучка с этим показателем, где качество не измерялось (в ряд не входят).
 */
export function qualitySeries(j, machineId, { tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const m = machineOf(j, machineId);
  if (!m) return [];
  const sessions = j.sessions
    .filter((s) => s.machineId === machineId && s.mode === 'cal' && Number.isFinite(dayNumber(s.date)))
    .slice()
    .sort((a, b) => dayNumber(a.date) - dayNumber(b.date));
  const out = [];
  for (const beam of m.beams) {
    const kind = beamKind(beam);
    if (kind !== 'photon' && kind !== 'electron') continue;
    const byParam = new Map();
    const get = (param) => {
      if (!byParam.has(param)) byParam.set(param, { beam, kind, param, tol: qualityTol(param, tolKey), points: [], skipped: 0, base: null });
      return byParam.get(param);
    };
    let restartPending = false;
    for (const s of sessions) {
      if (s.spcRestart) restartPending = true;
      const b = s.beams.find((x) => x.beamId === beam.id && x.include !== false && x.summary?.ok && Number.isFinite(x.summary.quality));
      if (!b) continue;
      const param = qualityParam(kind, s.protocol);
      const ser = get(param);
      if (!qualityMeasured(param, b.form)) {
        ser.skipped += 1;
        continue;
      }
      const value = b.summary.quality;
      if (restartPending) {
        // новый отсчёт — у всех показателей пучка
        for (const x of byParam.values()) x.base = null;
        restartPending = false;
      }
      const restart = !ser.base && ser.points.length > 0;
      if (!ser.base) {
        ser.base = { value, date: s.date };
        ser.points.push({ date: s.date, day: dayNumber(s.date), sessionId: s.id, value, base: value, baseDate: s.date, deviation: 0, status: 'base', restart });
        continue;
      }
      const deviation = qualityDeviation(param, value, ser.base.value);
      ser.points.push({
        date: s.date,
        day: dayNumber(s.date),
        sessionId: s.id,
        value,
        base: ser.base.value,
        baseDate: ser.base.date,
        deviation,
        status: Math.abs(deviation) > ser.tol + 1e-9 ? 'out' : 'ok',
        restart: false,
      });
    }
    for (const x of byParam.values()) {
      delete x.base;
      if (x.points.length || x.skipped) out.push(x);
    }
  }
  return out;
}

/** Замечания по качеству пучка: последняя калибровка пучка с изменением качества сверх допуска. */
export function qualityMessages(j, machineId, { tolKey = QUALITY_TOL_DEFAULT, kinds = ['photon', 'electron'] } = {}) {
  const msgs = [];
  for (const s of qualitySeries(j, machineId, { tolKey })) {
    if (!kinds.includes(s.kind)) continue;
    const p = s.points.at(-1);
    if (!p || p.status !== 'out') continue;
    const t = qualityParamText(s.param);
    const dev = `${p.deviation > 0 ? '+' : '−'}${ru(Math.abs(p.deviation), s.param === 'r50' ? 1 : 2)}`;
    msgs.push({
      level: 'warn',
      head: L('Качество пучка', 'Beam quality'),
      text: L(
        `${s.beam.name}: ${t.name} изменился от базы на ${dev} ${t.devUnit} (допуск ±${dec(s.tol)} ${t.devUnit}). Проверьте энергию пучка; при подтверждении — внеплановая калибровка и сравнение с данными системы планирования.`,
        `${s.beam.name}: ${t.name} changed from the baseline by ${dev} ${t.devUnit} (tolerance ±${s.tol} ${t.devUnit}). Check the beam energy; if confirmed, an unscheduled calibration and a comparison with the treatment planning system data.`,
      ),
    });
  }
  return msgs;
}
