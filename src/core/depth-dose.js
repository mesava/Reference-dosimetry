// Лист «PDD и профили» во вкладках «МВ фотоны» и «Электроны» (с 0.85.0): кривая глубинной дозы из файла сканера,
// базовые кривые пучка и параметры последующих измерений с трендом.
//
// Хранение: у пучка — базовая кривая на каждое сочетание РИП, поля, аппликатора и клина (beam.scanBase.pdds[ключ],
// ключ — core/scan-keys.js, pddKey; с 0.87.0 по решению отделения 11.12.2026; до того — одна база beam.scanBase.pdd,
// переносится при открытии журнала). Базу можно заменить (перестройка энергии, ремонт или изменение ускорителя, новая
// модель в системе планирования) — прежняя остаётся в истории пучка только параметрами (beam.scanBaseHistory, с ключом).
// Последующие измерения кривых не хранят: в журнале (j.scanChecks, kind 'pdd', с ключом) — параметры, сравнение
// с базой своего ключа и условия измерения.
//
// Параметры (core/bd-analysis.js, pddParams):
//  • фотоны — глубина максимума d_max, PDD(10), PDD(20), PDD20,10 = PDD(20)/PDD(10); при РИП 100 см и поле 10×10 —
//    TPR20,10 = 1,2661·PDD20,10 − 0,0595 (TRS-398 Rev.1, разд. 6.3.1, сноска 36). Формулы сноски выведены для пучков
//    с выравнивающим фильтром; для БВФ их «можно с известной долей точности» применять ([147] там же), поэтому у БВФ
//    дополнительно, для сравнения, — TPR20,10 = −0,7898 + 0,0329·PDD(10) − 0,000166·PDD(10)² (та же сноска 36;
//    только для оценки соотношения, не для калибровки пучка);
//  • электроны — R90, R80, R50, практический пробег R_p и z_ref = 0,6·R50 − 0,1 (TRS-398 Rev.1, разд. 7.2, ур. 39);
//    по кривой ионизации R50 — из I50 (ур. 37), R90, R80 и R_p тогда относятся к ионизации.
// Показатель для допуска (изменение от базы, ежегодная проверка; те же наборы, что у качества пучка по калибровкам,
// core/journal-quality.js):
//  • фотоны — PDD(10), относительное изменение, %: допуск 1 % — AAPM MPPG 8.b (Krauss et al. 2023), табл. 4, D4, и
//    AAPM TG-142 (Klein et al. 2009), табл. III;
//  • электроны — R50, мм: допуск 2 мм — MPPG 8.b, табл. 4, D3, или 1 мм — TG-142, табл. III.
// Сравнение кривых (справочно): обе нормируются на максимум; разность доз DD — в % максимума за глубиной максимума
// базы (фотоны) или от поверхности (электроны), точки ниже 20 % максимума не оцениваются; γ 1 %/1 мм (глобальная
// нормировка; Low et al. 1998) — core/bd-compare.js.
// Сравнение — с базой того же ключа (РИП, поле, аппликатор, клин); если детектор или иные условия не совпали —
// запись помечается, и в тренд она не входит.
import { L } from './i18n.js';
import { machineOf, beamOf, beamKind, uid } from './journal.js';
import { pddParams } from './bd-analysis.js';
import { compareCurves } from './bd-compare.js';
import { qualityTolSet, QUALITY_TOL_DEFAULT } from './journal-quality.js';
import { tprFromPdd2010, tprEstimateFromPdd10 } from './trs398.js';
import { pddKey, parsePddKey } from './scan-keys.js';

export { pddKey, parsePddKey };

/** Причины, по которым ставят или заменяют базовую кривую. */
export const BASE_REASONS = {
  commissioning: () => L('ввод в работу, приёмка', 'commissioning, acceptance'),
  energy: () => L('перестройка энергии', 'energy retuning'),
  service: () => L('ремонт или изменение ускорителя', 'repair or change of the accelerator'),
  tps: () => L('новая модель пучка в системе планирования', 'new beam model in the planning system'),
  other: () => L('другое', 'other'),
};
export const baseReasonText = (k) => (BASE_REASONS[k] ?? BASE_REASONS.other)();

/** Допуск на условия: РИП, см, и стороны поля, см, — «те же». */
const SSD_TOL_CM = 0.5;
const FIELD_TOL_CM = 0.2;
// TPR20,10 по PDD20,10 — только при РИП 100 см и поле 10×10 (сноска 36)
const isRefConditions = (meta) => Math.abs(meta.ssdCm - 100) <= SSD_TOL_CM && Math.abs(meta.fieldCm?.[0] - 10) <= FIELD_TOL_CM && Math.abs(meta.fieldCm?.[1] - 10) <= FIELD_TOL_CM;

/** Показатель для допуска: 'pdd10' (фотоны) или 'r50' (электроны). */
export const depthParam = (kind) => (kind === 'electron' ? 'r50' : 'pdd10');

/** Допуск на изменение показателя: % (фотоны) или мм (электроны). */
export const depthTol = (kind, tolKey = QUALITY_TOL_DEFAULT) => (kind === 'electron' ? qualityTolSet(tolKey).electronMm : qualityTolSet(tolKey).photonPct);

/** Изменение показателя от базы: % у фотонов (PDD(10)), мм у электронов (R50). */
export function depthDeviation(kind, params, base) {
  if (kind === 'electron') {
    const a = params?.r50Cm;
    const b = base?.r50Cm;
    return Number.isFinite(a) && Number.isFinite(b) ? (a - b) * 10 : NaN;
  }
  const a = params?.pdd10;
  const b = base?.pdd10;
  return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? (a / b - 1) * 100 : NaN;
}

const numIn = (s) => {
  const v = Number(String(s ?? '').trim().replace(',', '.'));
  return String(s ?? '').trim() !== '' && Number.isFinite(v) ? v : null;
};

/**
 * РИП и размер поля из имени файла, если их нет внутри файла (с 0.88.1): «РИП 90, 2x2.txt», «SSD100_10x10.csv».
 * Возвращает { ssdCm, fieldCm } (null — не найдено); значения вне разумных пределов не берутся.
 */
export function conditionsFromName(name) {
  const s = String(name ?? '').replace(/\.[A-Za-z0-9]{1,6}$/, '');
  const sm = s.match(/(?:РИП|SSD|ИП)\s*[=:_-]?\s*(\d+(?:[.,]\d+)?)/iu);
  const ssd = sm ? numIn(sm[1]) : null;
  const fm = s.match(/(\d+(?:[.,]\d+)?)\s*[xXхХ×*]\s*(\d+(?:[.,]\d+)?)/u);
  const f = fm ? [numIn(fm[1]), numIn(fm[2])] : null;
  return {
    ssdCm: ssd != null && ssd >= 50 && ssd <= 200 ? ssd : null,
    fieldCm: f && f.every((v) => v != null && v > 0 && v <= 60) ? f : null,
  };
}

/**
 * Условия кривых, введённые вручную (с 0.88.1): manual — { [индекс кривой в parsed.curves]: { ssdCm, fieldCm: [X, Y],
 * applicator, wedge } }; null или '' — как в файле. Возвращает parsed с новыми meta (исходный не меняется);
 * ключ базы (pddKey, profileKey) считается уже по ним.
 */
export function withManualConditions(parsed, manual = {}) {
  if (!parsed?.curves) return parsed;
  return {
    ...parsed,
    curves: parsed.curves.map((c, i) => {
      const m = manual?.[i];
      if (!m) return c;
      const meta = { ...(c.meta ?? {}) };
      const fx = m.fieldCm?.[0];
      const fy = m.fieldCm?.[1];
      if (Number.isFinite(m.ssdCm)) meta.ssdCm = m.ssdCm;
      if (Number.isFinite(fx) || Number.isFinite(fy)) {
        const x = Number.isFinite(fx) ? fx : Number.isFinite(meta.fieldCm?.[0]) ? meta.fieldCm[0] : fy;
        const y = Number.isFinite(fy) ? fy : Number.isFinite(meta.fieldCm?.[1]) ? meta.fieldCm[1] : x;
        meta.fieldCm = [x, y];
      }
      if (m.applicator != null && String(m.applicator).trim() !== '') meta.applicator = String(m.applicator).replace(/\s+/g, '').replace(/[xXхХ×*]/g, 'X').toUpperCase();
      if (Number.isFinite(m.wedge)) meta.wedge = m.wedge;
      return { ...c, meta, manual: true };
    }),
  };
}

/** Кривые PDD из разобранного файла (core/bd-import.js, parseMeasurement), подходящие виду пучка. */
export function pddCurves(parsed, kind) {
  const all = (parsed?.curves ?? []).filter((c) => c.kind === 'pdd' && c.points?.length >= 5);
  // одинаковые условия в одном файле (например, два детектора) — второй и следующие с номером: '…#2'
  const seen = new Map();
  return all.map((c, i) => {
    const k = pddKey(curveConditions(c));
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return { index: i, curve: c, other: !!c.meta?.modality && c.meta.modality !== kind, key: n > 1 ? `${k}#${n}` : k };
  });
}

/** Подпись кривой для списка: энергия, поле, РИП, детектор. */
export function curveLabel(c) {
  const m = c.meta ?? {};
  const e = Number.isFinite(m.energy) ? `${m.energy} ${m.modality === 'electron' ? L('МэВ', 'MeV') : L('МВ', 'MV')}${m.fff ? ` ${L('БВФ', 'FFF')}` : ''}` : '';
  const f = Number.isFinite(m.fieldCm?.[0]) ? `${fmtN(m.fieldCm[0])}×${fmtN(m.fieldCm[1] ?? m.fieldCm[0])} ${L('см', 'cm')}` : '';
  const s = Number.isFinite(m.ssdCm) ? `${L('РИП', 'SSD')} ${fmtN(m.ssdCm)} ${L('см', 'cm')}` : '';
  const a = m.applicator ? `${L('аппликатор', 'applicator')} ${m.applicator}` : '';
  return [e, f, a, s, m.detector].filter(Boolean).join(', ') || L('кривая', 'curve');
}
const fmtN = (v) => String(+Number(v).toFixed(1)).replace('.', ',');

/** Дата из файла сканера (ISO или ДД.ММ.ГГГГ, «02-Oct-2023», «Oct 2, 2023», «2023/10/02», «09-18-2019»); '' — если не распознана. */
export function fileDateIso(s) {
  const t = String(s ?? '').trim();
  if (!t) return '';
  const ok = (y, m, d) => {
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(dt.getTime()) && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d && y >= 1990 && y <= 2100 ? iso : '';
  };
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  let m = t.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = t.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return ok(+m[3], +m[2], +m[1]);
  m = t.match(/(\d{1,2})[-\s]([A-Za-z]{3})[a-z]*[-\s,]+(\d{4})/);
  if (m && MON[m[2].toLowerCase()]) return ok(+m[3], MON[m[2].toLowerCase()], +m[1]);
  m = t.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MON[m[1].toLowerCase()]) return ok(+m[3], MON[m[1].toLowerCase()], +m[2]);
  // «10/02/2023», «09-18-2019»: только если порядок однозначен (одно из чисел больше 12)
  m = t.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    if (a > 12 && b <= 12) return ok(y, b, a);
    if (b > 12 && a <= 12) return ok(y, a, b);
  }
  return '';
}

/**
 * Параметры кривой. curve — из bd-import; kind — вид пучка; quantity — 'dose' | 'ionization' (электроны).
 * Возвращает { params, normalized, messages } или { error }.
 */
export function analyzeDepthCurve(curve, kind, { quantity = '', fff = false } = {}) {
  const meta0 = curve?.meta ?? {};
  // БВФ — по файлу или по пучку журнала (признак «без выравнивающего фильтра» в «Оборудовании»)
  const meta = { ...meta0, fff: !!meta0.fff || !!fff };
  const q = kind === 'electron' ? (quantity || meta.quantity || 'dose') : 'dose';
  const r = pddParams(curve?.points ?? [], { modality: kind === 'electron' ? 'electron' : 'photon', quantity: q });
  if (r.error) return { error: r.error };
  const messages = [...r.messages];
  const params = { zmaxCm: r.zmaxCm, surfacePct: r.surfacePct };
  if (kind === 'electron') {
    Object.assign(params, { quantity: q, r90Cm: r.r90Cm, r80Cm: r.r80Cm, r50Cm: r.r50Cm, i50Cm: r.i50Cm, rpCm: r.rpCm, zrefCm: r.zrefCm, r50Equation: r.r50Equation ?? '' });
  } else {
    Object.assign(params, { pdd10: r.pdd10, pdd20: r.pdd20, ratio2010: r.ratio2010, tpr2010: NaN, fff: meta.fff });
    if (meta.fff) params.tpr10fff = NaN;
    if (Number.isFinite(r.ratio2010) && isRefConditions(meta)) {
      params.tpr2010 = tprFromPdd2010(r.ratio2010);
      if (meta.fff && Number.isFinite(r.pdd10)) {
        params.tpr10fff = tprEstimateFromPdd10(r.pdd10);
        messages.push({
          level: 'info',
          text: L(
            `Пучок БВФ: формулы сноски 36 TRS-398 Rev.1 выведены для пучков с выравнивающим фильтром и к БВФ применимы с известной долей точности. Для сравнения: TPR20,10 по PDD(10) = ${fmt4(params.tpr10fff)}, по PDD20,10 = ${fmt4(params.tpr2010)} (разница ${fmtSigned((params.tpr2010 / params.tpr10fff - 1) * 100)} %). Оценка по PDD(10) — только для сравнения, не для калибровки.`,
            `FFF beam: the relations of footnote 36 of TRS-398 Rev.1 were derived for flattened beams and apply to FFF beams with limited accuracy. For comparison: TPR20,10 from PDD(10) = ${fmt4(params.tpr10fff)}, from PDD20,10 = ${fmt4(params.tpr2010)} (difference ${fmtSigned((params.tpr2010 / params.tpr10fff - 1) * 100)}%). The PDD(10) estimate is for comparison only, not for calibration.`,
          ),
        });
      }
    } else if (Number.isFinite(r.ratio2010)) {
      messages.push({ level: 'info', text: L('TPR20,10 по кривой считается только при РИП 100 см и поле 10×10 см (TRS-398 Rev.1, сноска 36)', 'TPR20,10 from the curve is derived only at SSD 100 cm and a 10×10 cm field (TRS-398 Rev.1, footnote 36)') });
    }
  }
  return { params, normalized: r.normalized, messages, quantity: q };
}

/** Условия измерения, которые хранятся с кривой и с измерением. */
export function curveConditions(curve, quantity = '') {
  const m = curve?.meta ?? {};
  const n = (v) => (Number.isFinite(v) ? v : null);
  return {
    ssdCm: n(m.ssdCm),
    fieldCm: [n(m.fieldCm?.[0]), n(m.fieldCm?.[1])],
    applicator: String(m.applicator ?? ''),
    // угол клина, градусы (0 — открытое поле; null — не записан в файле); с 0.86.0
    wedge: n(m.wedge),
    detector: String(m.detector ?? ''),
    energy: n(m.energy),
    fff: !!m.fff,
    quantity: quantity || String(m.quantity ?? ''),
    format: String(m.format ?? ''),
  };
}

/** Те же ли условия (РИП, поле), что у базы. Неизвестное в файле значение не считается отличием. */
export function sameConditions(a, b) {
  const near = (x, y, tol) => x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x - y) <= tol;
  return near(a?.ssdCm, b?.ssdCm, SSD_TOL_CM) && near(a?.fieldCm?.[0], b?.fieldCm?.[0], FIELD_TOL_CM) && near(a?.fieldCm?.[1], b?.fieldCm?.[1], FIELD_TOL_CM) && String(a?.applicator || '') === String(b?.applicator || '') && near(a?.wedge, b?.wedge, 0.5);
}

/** Кривая для хранения: [[x мм, % максимума]], округлённая (0,01 мм; 0,001 %). */
export const packCurve = (normalized) => (normalized ?? []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 1000) / 1000]);
export const unpackCurve = (packed) => (Array.isArray(packed) ? packed : []).map(([x, y]) => ({ x, y })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

/** Базовые кривые PDD пучка: { ключ: база }. */
export const depthBasesOf = (j, beamId) => beamOf(j, beamId)?.beam.scanBase?.pdds ?? {};
/** Базовая кривая PDD пучка по ключу (РИП, поле, аппликатор, клин) или null. */
export const depthBaseOf = (j, beamId, key) => depthBasesOf(j, beamId)[key] ?? null;
/** Прежние базы пучка (только параметры), от новых к старым; key — только этого ключа. */
export const depthBaseHistory = (j, beamId, key = '') =>
  (beamOf(j, beamId)?.beam.scanBaseHistory ?? []).filter((x) => x?.kind === 'pdd' && (!key || x.key === key)).slice().sort((a, b) => String(b.setAt).localeCompare(String(a.setAt)));
/** Условия ключа одной строкой: «РИП 100 см, поле 10×10 см[, аппликатор …][, клин 60°]». */
export function pddKeyText(key) {
  const { ssdCm, fieldCm, applicator, wedge, nth } = parsePddKey(key);
  return [
    ssdCm != null ? `${L('РИП', 'SSD')} ${fmtN(ssdCm)} ${L('см', 'cm')}` : L('РИП не указан', 'SSD not given'),
    fieldCm ? `${L('поле', 'field')} ${fmtN(fieldCm[0])}×${fmtN(fieldCm[1])} ${L('см', 'cm')}` : L('поле не указано', 'field not given'),
    applicator ? `${L('аппликатор', 'applicator')} ${applicator}` : '',
    wedge ? `${L('клин', 'wedge')} ${wedge}°` : '',
    nth > 1 ? L(`${nth}-я такая в файле`, `no. ${nth} of these in the file`) : '',
  ].filter(Boolean).join(', ');
}
/** Ключ входа: из списка файла (с номером повтора) или по условиям. */
const keyOfInput = (input) => String(input?.key || pddKey(input?.conditions));

/**
 * Сравнение кривой с базой: изменение показателя, разности остальных параметров, DD и γ 1 %/1 мм.
 * analyzed — результат analyzeDepthCurve; conditions — curveConditions.
 */
export function compareWithBase(base, analyzed, conditions, kind, { tolKey = QUALITY_TOL_DEFAULT } = {}) {
  if (!base) return null;
  const tol = depthTol(kind, tolKey);
  const dev = depthDeviation(kind, analyzed.params, base.params);
  const same = sameConditions(conditions, base.conditions);
  const rel = (k) => (Number.isFinite(analyzed.params[k]) && base.params?.[k] ? (analyzed.params[k] / base.params[k] - 1) * 100 : NaN);
  const d = (k, f = 10) => (Number.isFinite(analyzed.params[k]) && Number.isFinite(base.params?.[k]) ? (analyzed.params[k] - base.params[k]) * f : NaN);
  const diffs = kind === 'electron'
    ? { r90Mm: d('r90Cm'), r80Mm: d('r80Cm'), r50Mm: d('r50Cm'), rpMm: d('rpCm'), zmaxMm: d('zmaxCm') }
    : { zmaxMm: d('zmaxCm'), pdd10Pct: d('pdd10', 1), pdd20Pct: d('pdd20', 1), ratioRel: rel('ratio2010'), tprRel: rel('tpr2010') };
  const ref = unpackCurve(base.curve);
  const evl = analyzed.normalized ?? [];
  let dd = null;
  let gamma = null;
  if (ref.length >= 2 && evl.length >= 2) {
    const xMin = kind === 'electron' ? 0 : (base.params?.zmaxCm ?? 0) * 10;
    const xMax = Math.min(ref[ref.length - 1].x, evl[evl.length - 1].x);
    const c = compareCurves(ref, evl, { ddPct: 1, dtaMm: 1, normalization: 'global', normValue: 100, thresholdPct: 20, xMin, xMax, requireCoverage: true });
    if (!c.error) {
      dd = c.dd.maxAbs;
      gamma = c.gamma.rateEvaluated;
    }
  }
  const status = !Number.isFinite(dev) ? 'none' : Math.abs(dev) <= tol + 1e-9 ? 'ok' : 'out';
  return { deviation: dev, tol, tolKey, status, sameConditions: same, diffs, ddMaxPct: dd, gamma11Pct: gamma, baseSetAt: base.setAt, baseDate: base.date };
}

export const cleanParams = (p) => Object.fromEntries(Object.entries(p ?? {}).map(([k, v]) => [k, typeof v === 'number' && !Number.isFinite(v) ? null : v]));
// null в параметрах (из файла журнала) — NaN при расчёте
export const readParams = (p) => Object.fromEntries(Object.entries(p ?? {}).map(([k, v]) => [k, v === null ? NaN : v]));

/** Проверки до записи: пучок вида kind, дата не в будущем, кривая разобрана. */
export function checkInput(j, beamId, input, today) {
  const found = beamOf(j, beamId);
  if (!found) return L('Выберите пучок журнала.', 'Select a journal beam.');
  const kind = beamKind(found.beam);
  if (kind !== 'photon' && kind !== 'electron') return L('Кривые сканера — для пучков фотонов и электронов ускорителя.', 'Scanner curves are for accelerator photon and electron beams.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? ''))) return L('Укажите дату измерения.', 'Enter the measurement date.');
  if (today && input.date > today) return L('Дата измерения — в будущем.', 'The measurement date is in the future.');
  if (!input.analyzed?.params) return L('Сначала загрузите кривую из файла сканера.', 'Load a curve from a scanner file first.');
  return '';
}

/**
 * Поставить (или заменить) базовую кривую пучка для её ключа (РИП, поле, аппликатор, клин).
 * input — { date, reason, notes, staff, file, analyzed, conditions, key? }. Прежняя база того же ключа уходит в историю
 * пучка параметрами (без кривой). Возвращает { journal, base, replaced } или { error }.
 */
export function setDepthBase(j, beamId, input, { today = '' } = {}) {
  const err = checkInput(j, beamId, input, today);
  if (err) return { error: err };
  const found = beamOf(j, beamId);
  const key = keyOfInput(input);
  const old = found.beam.scanBase?.pdds?.[key] ?? null;
  if (old && !BASE_REASONS[input.reason]) return { error: L('Укажите причину замены базовой кривой.', 'Give the reason for replacing the baseline curve.') };
  const setAt = new Date().toISOString();
  const base = {
    key,
    setAt,
    date: input.date,
    reason: BASE_REASONS[input.reason] ? input.reason : 'commissioning',
    notes: String(input.notes ?? ''),
    staff: String(input.staff ?? ''),
    file: String(input.file ?? ''),
    conditions: input.conditions ?? {},
    params: cleanParams(input.analyzed.params),
    curve: packCurve(input.analyzed.normalized),
  };
  const history = [...(found.beam.scanBaseHistory ?? [])];
  if (old) {
    const { curve, ...rest } = old;
    history.push({ kind: 'pdd', ...rest, replacedAt: setAt, replacedBy: base.reason });
  }
  const machines = j.machines.map((m) =>
    m.id !== found.machine.id ? m : { ...m, beams: m.beams.map((b) => (b.id !== beamId ? b : { ...b, scanBase: { ...(b.scanBase || {}), pdds: { ...(b.scanBase?.pdds || {}), [key]: base } }, scanBaseHistory: history })) },
  );
  return { journal: { ...j, machines }, base, replaced: !!old };
}

/**
 * Удалить базовую кривую PDD пучка по ключу (например, ошибочно поставленную). В историю не уходит;
 * прежние базы и записанные измерения остаются. Возвращает { journal } или { error }.
 */
export function removeDepthBase(j, beamId, key) {
  const found = beamOf(j, beamId);
  if (!found?.beam.scanBase?.pdds?.[key]) return { error: L('У пучка нет такой базовой кривой.', 'The beam has no such baseline curve.') };
  const machines = j.machines.map((m) =>
    m.id !== found.machine.id
      ? m
      : {
          ...m,
          beams: m.beams.map((b) => {
            if (b.id !== beamId) return b;
            const { [key]: _gone, ...pdds } = b.scanBase.pdds;
            return { ...b, scanBase: { ...b.scanBase, pdds } };
          }),
        },
  );
  return { journal: { ...j, machines } };
}

/**
 * Записать измерение (параметры и сравнение с базой; кривая не хранится). То же пучок и дата — запись заменяется.
 * Возвращает { journal, record, replaced } или { error }.
 */
export function recordDepthCheck(j, beamId, input, { today = '', tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const err = checkInput(j, beamId, input, today);
  if (err) return { error: err };
  const found = beamOf(j, beamId);
  const kind = beamKind(found.beam);
  const key = keyOfInput(input);
  const base = found.beam.scanBase?.pdds?.[key] ?? null;
  if (!base) return { error: L('Для этих РИП, поля, аппликатора и клина у пучка ещё нет базовой кривой: сначала сделайте кривую базовой.', 'The beam has no baseline curve for this SSD, field, applicator and wedge yet: make a curve the baseline first.') };
  const cmp = compareWithBase({ ...base, params: readParams(base.params) }, input.analyzed, input.conditions, kind, { tolKey });
  const list = j.scanChecks ?? [];
  const old = list.find((x) => x.kind === 'pdd' && x.beamId === beamId && x.key === key && x.date === input.date);
  const record = {
    id: old?.id ?? uid('dd'),
    kind: 'pdd',
    key,
    machineId: found.machine.id,
    beamId,
    date: input.date,
    staff: String(input.staff ?? ''),
    notes: String(input.notes ?? ''),
    file: String(input.file ?? ''),
    conditions: input.conditions ?? {},
    params: cleanParams(input.analyzed.params),
    compare: cleanParams({ deviation: cmp.deviation, ddMaxPct: cmp.ddMaxPct, gamma11Pct: cmp.gamma11Pct, sameConditions: cmp.sameConditions, baseSetAt: cmp.baseSetAt, baseDate: cmp.baseDate, ...Object.fromEntries(Object.entries(cmp.diffs).map(([k, v]) => [`d_${k}`, v])) }),
    saved: new Date().toISOString(),
  };
  const scanChecks = [...list.filter((x) => x !== old), record].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { journal: { ...j, scanChecks }, record, replaced: !!old };
}

export const removeDepthCheck = (j, id) => ({ ...j, scanChecks: (j.scanChecks ?? []).filter((x) => x.id !== id) });

/** Ключи PDD пучка: базы, прежние базы и измерения. */
export function depthKeys(j, beamId) {
  const keys = new Set([
    ...Object.keys(depthBasesOf(j, beamId)),
    ...depthBaseHistory(j, beamId).map((h) => h.key),
    ...(j.scanChecks ?? []).filter((x) => x.kind === 'pdd' && x.beamId === beamId).map((x) => x.key),
  ].filter(Boolean));
  const order = (a, b) => {
    const pa = parsePddKey(a);
    const pb = parsePddKey(b);
    return (pa.ssdCm ?? 0) - (pb.ssdCm ?? 0) || (pa.fieldCm?.[0] ?? 0) - (pb.fieldCm?.[0] ?? 0) || (pa.fieldCm?.[1] ?? 0) - (pb.fieldCm?.[1] ?? 0) || String(pa.applicator).localeCompare(String(pb.applicator)) || pa.wedge - pb.wedge || a.localeCompare(b);
  };
  return [...keys].sort(order);
}

/**
 * Ряд пучка для тренда по ключу: базы (текущая и прежние) и измерения с изменением от своей базы.
 * @returns {{ kind, key, param, tol, points: Array<{ date, value, deviation, status: 'base'|'ok'|'out'|'other', recordId?, baseSetAt }> }}
 */
export function depthSeries(j, beamId, { key = '', tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const found = beamOf(j, beamId);
  if (!found) return null;
  const kind = beamKind(found.beam);
  const tol = depthTol(kind, tolKey);
  const pk = kind === 'electron' ? 'r50Cm' : 'pdd10';
  const cur = found.beam.scanBase?.pdds?.[key];
  const bases = [...depthBaseHistory(j, beamId, key), ...(cur ? [cur] : [])];
  const points = bases.map((b) => ({ date: b.date, value: readParams(b.params)[pk], deviation: 0, status: 'base', baseSetAt: b.setAt, reason: b.reason }));
  for (const r of j.scanChecks ?? []) {
    if (r.kind !== 'pdd' || r.beamId !== beamId || r.key !== key) continue;
    const c = readParams(r.compare);
    const dev = c.deviation;
    const status = !r.compare?.sameConditions ? 'other' : !Number.isFinite(dev) ? 'other' : Math.abs(dev) <= tol + 1e-9 ? 'ok' : 'out';
    points.push({ date: r.date, value: readParams(r.params)[pk], deviation: dev, status, recordId: r.id, baseSetAt: r.compare?.baseSetAt ?? '' });
  }
  points.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.status === 'base' ? -1 : 1));
  return { kind, key, param: depthParam(kind), tol, points };
}

/** Замечания для «Журнала и трендов»: последнее измерение вне допуска. */
export function depthMessages(j, machineId, { tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const m = machineOf(j, machineId);
  if (!m) return [];
  const out = [];
  for (const b of m.beams ?? []) for (const key of depthKeys(j, b.id)) {
    const s = depthSeries(j, b.id, { key, tolKey });
    const last = s?.points.filter((p) => p.status !== 'base' && p.status !== 'other').at(-1);
    if (last?.status === 'out') {
      const unit = s.kind === 'electron' ? L('мм', 'mm') : '%';
      out.push({ level: 'warn', head: L('Глубинная доза', 'Depth dose'), text: L(`${b.name} (${pddKeyText(key)}): изменение ${s.kind === 'electron' ? 'R50' : 'PDD(10)'} от базовой кривой ${fmtSigned(last.deviation)} ${unit} — больше допуска ±${s.tol} ${unit}`, `${b.name} (${pddKeyText(key)}): change of ${s.kind === 'electron' ? 'R50' : 'PDD(10)'} from the baseline curve ${fmtSigned(last.deviation)} ${unit} exceeds ±${s.tol} ${unit}`) });
    }
  }
  return out;
}
const fmtSigned = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}`;
const fmt4 = (v) => (Number.isFinite(v) ? v.toFixed(4).replace('.', ',') : '—');
