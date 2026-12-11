// Профили пучка из файла сканера на листе «PDD и профили» (с 0.86.0) — так же, как глубинная доза (core/depth-dose.js):
// у пучка одна базовая кривая на каждое сочетание «ось профиля — глубина — размер поля» (beam.scanBase.profiles[ключ]):
// в одном файле сканера обычно профили нескольких полей на нескольких глубинах. Базу можно заменить
// с причиной, прежняя база остаётся в истории пучка параметрами (beam.scanBaseHistory, kind 'profile'). Измерения
// хранятся параметрами (j.scanChecks, kind 'profile'), без кривых.
//
// Параметры (core/bd-analysis.js, profileParams):
//  • с выравнивающим фильтром — IEC 60976:2007, разд. 9: размер поля между точками 50 % (профиль нормирован на ось),
//    центр поля, полутень 80–20 % слева и справа, неравномерность D_max/D_min и симметрия max D(x)/D(−x) в выровненной
//    области (полуширина — F/2 − d_m: d_m = 1 см при 5 ≤ F ≤ 10 см, 0,1·F при 10 < F ≤ 30 см, 3 см при F > 30 см);
//  • БВФ — Fogliata et al. 2012 (Med. Phys. 39 6455), Pönisch et al. 2006: размер поля между точками перегиба,
//    перенормировка так, что в них 50 %, полутень 80–20 % по перенормированному профилю, «неплоскостность»
//    D(0)/D(±0,8·F/2) и наклон между 1/3 и 2/3 полуширины (%/мм).
// Постоянство профиля и допуск (ежегодная проверка, изменение от базы):
//  • AAPM MPPG 8.b (Krauss et al. 2023), табл. 4, D2: внеосевые отношения OAF (к значению на оси) не меньше чем в
//    4 точках по каждому направлению — на границе центральных 80 % ширины поля (±0,4·F) и посередине между ней и осью
//    (±0,2·F); допуск 2 % (относительное изменение OAF). Точки берутся по ширине поля базы, чтобы каждый раз сравнивать
//    одни и те же положения;
//  • AAPM TG-142 (Klein et al. 2009), табл. III: изменение неравномерности и симметрии от базы ±1 % (в единицах самих
//    показателей); у БВФ, для которых неравномерность не определена, — постоянство OAF 1 % (табл. II, ежемесячно).
// Справочно — изменение ширины поля, центра и полутени (мм), DD и γ 1 %/1 мм с нормировкой на ось.
// Оси — как в файле (X — поперёк, Y — вдоль; у MCC — по INPLANE/CROSSPLANE): для постоянства важно одно и то же
// положение фантома; симметрия от знака оси не зависит.
import { L } from './i18n.js';
import { beamOf, beamKind, uid } from './journal.js';
import { profileParams, interp } from './bd-analysis.js';
import { compareCurves } from './bd-compare.js';
import { QUALITY_TOL_DEFAULT } from './journal-quality.js';
import { BASE_REASONS, sameConditions, packCurve, unpackCurve, cleanParams, readParams, checkInput } from './depth-dose.js';

/** Допуски на постоянство профиля: OAF, % (относительно), и изменение неравномерности и симметрии, %. */
export const PROFILE_TOLS = {
  mppg8b: { oafPct: 2, flatSymPct: NaN },
  tg142: { oafPct: 1, flatSymPct: 1 },
};
export const profileTolSet = (key) => PROFILE_TOLS[key] ?? PROFILE_TOLS[QUALITY_TOL_DEFAULT];

/** Доли ширины поля для внеосевых точек MPPG 8.b D2: ±0,4·F (граница центральных 80 %) и ±0,2·F. */
export const OAF_FRACTIONS = [-0.4, -0.2, 0.2, 0.4];

/** Ось профиля: 'x' | 'y' | 'diag'. */
export const profileAxisText = (axis) => (axis === 'x' ? L('поперёк (X)', 'crossline (X)') : axis === 'y' ? L('вдоль (Y)', 'inline (Y)') : L('диагональ', 'diagonal'));

/**
 * Ключ базы: ось, глубина, мм (округлённая), размер поля, см (до 0,1; '?' — не записан в файле) и клин, если он есть:
 * 'x@100@10x10', 'y@100@10x10@w60'.
 */
const r1 = (v) => String(Math.round(v * 10) / 10);
export const profileKey = (axis, depthMm, fieldCm, wedge = 0) => {
  const f = Number.isFinite(fieldCm?.[0]) ? `${r1(fieldCm[0])}x${r1(Number.isFinite(fieldCm[1]) ? fieldCm[1] : fieldCm[0])}` : '?';
  const w = Number.isFinite(wedge) && wedge > 0 ? `@w${Math.round(wedge)}` : '';
  return `${axis}@${Number.isFinite(depthMm) ? Math.round(depthMm) : '?'}@${f}${w}`;
};
export const parseProfileKey = (key) => {
  const [k, nth = '1'] = String(key).split('#');
  const [axis, d, f = '?', w = ''] = k.split('@');
  const fs = f === '?' ? [] : f.split('x').map(Number);
  const wedge = /^w\d+$/.test(w) ? Number(w.slice(1)) : 0;
  return { axis, depthMm: Number(d), fieldCm: fs.length === 2 && fs.every(Number.isFinite) ? fs : null, wedge, nth: Number(nth) || 1 };
};
const keyOf = (c) => profileKey(c.kind, c.depthMm, c.meta?.fieldCm, Number(c.meta?.wedge));

/** Профили из разобранного файла (bd-import), подходящие для листа: поперёк, вдоль и диагонали, в воде. */
export function profileCurves(parsed, kind) {
  // одинаковые ключи в одном файле (например, две диагонали с одной пометкой) — второй и следующие с номером: '…#2'
  const seen = new Map();
  const nth = (key) => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n > 1 ? `${key}#${n}` : key;
  };
  return (parsed?.curves ?? [])
    .map((c, i) => ({ index: i, curve: c }))
    // глубина нужна для ключа базы: у двухстолбцовых файлов её нет — они только для PDD
    .filter(({ curve: c }) => (c.kind === 'x' || c.kind === 'y' || c.kind === 'diag') && c.points?.length >= 7 && Number.isFinite(c.depthMm) && c.depthMm >= 0)
    .map((x) => ({ ...x, other: !!x.curve.meta?.modality && x.curve.meta.modality !== kind, key: nth(keyOf(x.curve)) }));
}

/** OAF (% к значению на оси) в точках x, мм; normalized — профиль, нормированный на ось (100 % на x = 0). */
export const oafAt = (normalized, xs) => xs.map((x) => ({ x, oaf: interp(normalized, x) }));

/**
 * Параметры профиля. curve — из bd-import; fff — пучок БВФ (по файлу или по пучку журнала);
 * oafXs — положения внеосевых точек (по базе); без них — ±0,2·F и ±0,4·F этого профиля; key — ключ из profileCurves.
 */
export function analyzeProfile(curve, { fff = false, oafXs = null, key = '' } = {}) {
  const isFff = !!fff || !!curve?.meta?.fff;
  const r = profileParams(curve?.points ?? [], { fff: isFff });
  if (r.error && !Number.isFinite(r.fieldWidthMm)) return { error: r.error };
  const W = r.fieldWidthMm;
  const xs = oafXs ?? OAF_FRACTIONS.map((f) => Math.round(f * W * 10) / 10);
  const params = {
    fff: isFff,
    fieldWidthMm: W,
    centreMm: r.centreMm,
    penumbraLeftMm: r.penumbraLeftMm,
    penumbraRightMm: r.penumbraRightMm,
    flatnessIec: r.flatnessIec ?? NaN,
    symmetryIec: r.symmetryIec ?? NaN,
    unflatness: r.unflatness ?? NaN,
    slopeLeftPctPerMm: r.slopeLeftPctPerMm ?? NaN,
    slopeRightPctPerMm: r.slopeRightPctPerMm ?? NaN,
    peakPositionMm: r.peakPositionMm ?? NaN,
    ...(isFff ? { fieldRegionHalfMm: r.fieldRegionHalfMm ?? NaN, renormPct: Number.isFinite(r.renormFactor) ? 100 * r.renormFactor : NaN } : {}),
    oaf: oafAt(r.normalized, xs).map((p) => [p.x, Number.isFinite(p.oaf) ? p.oaf : null]),
  };
  return { params, normalized: r.normalized, messages: r.messages ?? [], axis: curve.kind, depthMm: curve.depthMm, key: key || keyOf(curve) };
}

/**
 * База БВФ, поставленная до 0.86.5 (нет области поля fieldRegionHalfMm): неплоскостность, симметрия, наклон и пик
 * пересчитываются по сохранённой кривой базы по нынешним определениям (Fogliata 2012, 2016), чтобы в таблице и
 * в сравнении стояли числа одного определения. Ширина, центр, полутень и OAF — как записаны. В журнале не меняется.
 */
const FFF_SHAPE = ['unflatness', 'symmetryIec', 'slopeLeftPctPerMm', 'slopeRightPctPerMm', 'peakPositionMm', 'fieldRegionHalfMm', 'renormPct'];
const upgraded = new WeakMap();
export function upgradeProfileBase(base) {
  if (!base?.params?.fff || base.params.fieldRegionHalfMm !== undefined) return base;
  if (upgraded.has(base)) return upgraded.get(base);
  let out = base;
  const pts = unpackCurve(base.curve);
  if (pts.length >= 7) {
    const a = analyzeProfile({ kind: base.axis, depthMm: base.depthMm, points: pts }, { fff: true, oafXs: baseOafXs(base), key: base.key });
    if (!a.error) out = { ...base, params: { ...base.params, ...cleanParams(Object.fromEntries(FFF_SHAPE.map((k) => [k, a.params[k]]))) }, recalculated: true };
  }
  upgraded.set(base, out);
  return out;
}

/** Базы профилей пучка: { ключ: база } (старые базы БВФ — с пересчитанными параметрами формы). */
export const profileBasesOf = (j, beamId) => Object.fromEntries(Object.entries(beamOf(j, beamId)?.beam.scanBase?.profiles ?? {}).map(([k, b]) => [k, upgradeProfileBase(b)]));
export const profileBaseOf = (j, beamId, key) => profileBasesOf(j, beamId)[key] ?? null;
export const profileBaseHistory = (j, beamId, key = '') =>
  (beamOf(j, beamId)?.beam.scanBaseHistory ?? []).filter((x) => x?.kind === 'profile' && (!key || x.key === key)).slice().sort((a, b) => String(b.setAt).localeCompare(String(a.setAt)));

/** Положения внеосевых точек базы, мм. */
export const baseOafXs = (base) => (base?.params?.oaf ?? []).map(([x]) => x).filter(Number.isFinite);

/**
 * Сравнение профиля с базой (analyzed — с OAF в точках базы): наибольшее изменение OAF (%), изменения неравномерности
 * и симметрии, справочные разности, DD и γ 1 %/1 мм; статус по набору допусков.
 */
export function compareProfile(base, analyzed, conditions, { tolKey = QUALITY_TOL_DEFAULT } = {}) {
  if (!base) return null;
  const bp = readParams(base.params);
  const ap = analyzed.params;
  const tols = profileTolSet(tolKey);
  const bo = new Map((bp.oaf ?? []).map(([x, v]) => [x, v]));
  const oafDevs = (ap.oaf ?? []).map(([x, v]) => {
    const b = bo.get(x);
    return Number.isFinite(v) && Number.isFinite(b) && b > 0 ? (v / b - 1) * 100 : NaN;
  });
  const oafMaxPct = oafDevs.filter(Number.isFinite).reduce((m, v) => (!Number.isFinite(m) || Math.abs(v) > Math.abs(m) ? v : m), NaN);
  const d = (k) => (Number.isFinite(ap[k]) && Number.isFinite(bp[k]) ? ap[k] - bp[k] : NaN);
  const diffs = { fieldWidthMm: d('fieldWidthMm'), centreMm: d('centreMm'), penumbraLeftMm: d('penumbraLeftMm'), penumbraRightMm: d('penumbraRightMm'), flatness: d('flatnessIec'), symmetry: d('symmetryIec'), unflatness: d('unflatness'), peakPositionMm: d('peakPositionMm') };
  // допуск: OAF по набору; у TG-142 для пучков с фильтром — ещё неравномерность и симметрия
  const checks = [];
  if (Number.isFinite(oafMaxPct)) checks.push(Math.abs(oafMaxPct) <= tols.oafPct + 1e-9);
  if (Number.isFinite(tols.flatSymPct) && !ap.fff) {
    for (const v of [diffs.flatness, diffs.symmetry]) if (Number.isFinite(v)) checks.push(Math.abs(v) <= tols.flatSymPct + 1e-9);
  }
  const status = !checks.length ? 'none' : checks.every(Boolean) ? 'ok' : 'out';
  let dd = null;
  let gamma = null;
  const ref = unpackCurve(base.curve);
  const evl = analyzed.normalized ?? [];
  if (ref.length >= 2 && evl.length >= 2) {
    const xMin = Math.max(ref[0].x, evl[0].x);
    const xMax = Math.min(ref[ref.length - 1].x, evl[evl.length - 1].x);
    const c = compareCurves(ref, evl, { ddPct: 1, dtaMm: 1, normalization: 'global', normValue: 100, thresholdPct: 20, xMin, xMax });
    if (!c.error) {
      dd = c.dd.maxAbs;
      gamma = c.gamma.rateEvaluated;
    }
  }
  return { oafDevs, oafMaxPct, diffs, tols, status, sameConditions: sameConditions(conditions, base.conditions), ddMaxPct: dd, gamma11Pct: gamma, baseSetAt: base.setAt, baseDate: base.date };
}

/** Поставить или заменить базовый профиль пучка для его оси, глубины и поля. */
export function setProfileBase(j, beamId, input, { today = '' } = {}) {
  const err = checkInput(j, beamId, input, today);
  if (err) return { error: err };
  const key = input.analyzed.key;
  if (!input.analyzed.axis || !Number.isFinite(input.analyzed.depthMm)) return { error: L('У профиля в файле нет оси или глубины.', 'The profile in the file has no axis or depth.') };
  const found = beamOf(j, beamId);
  const old = found.beam.scanBase?.profiles?.[key] ?? null;
  if (old && !BASE_REASONS[input.reason]) return { error: L('Укажите причину замены базового профиля.', 'Give the reason for replacing the baseline profile.') };
  const setAt = new Date().toISOString();
  const base = {
    key,
    axis: input.analyzed.axis,
    depthMm: input.analyzed.depthMm,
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
    history.push({ kind: 'profile', ...rest, replacedAt: setAt, replacedBy: base.reason });
  }
  const machines = j.machines.map((m) =>
    m.id !== found.machine.id
      ? m
      : { ...m, beams: m.beams.map((b) => (b.id !== beamId ? b : { ...b, scanBase: { ...(b.scanBase || {}), profiles: { ...(b.scanBase?.profiles || {}), [key]: base } }, scanBaseHistory: history })) },
  );
  return { journal: { ...j, machines }, base, replaced: !!old };
}

/** Удалить базовый профиль пучка по ключу (ось, глубина, поле). В историю не уходит; измерения остаются. */
export function removeProfileBase(j, beamId, key) {
  const found = beamOf(j, beamId);
  if (!found?.beam.scanBase?.profiles?.[key]) return { error: L('У пучка нет такого базового профиля.', 'The beam has no such baseline profile.') };
  const machines = j.machines.map((m) =>
    m.id !== found.machine.id
      ? m
      : {
          ...m,
          beams: m.beams.map((b) => {
            if (b.id !== beamId) return b;
            const { [key]: _gone, ...profiles } = b.scanBase.profiles;
            return { ...b, scanBase: { ...b.scanBase, profiles } };
          }),
        },
  );
  return { journal: { ...j, machines } };
}

/** Записать измерение профиля (параметры и сравнение; кривая не хранится). Тот же пучок, ключ (ось, глубина, поле) и дата — замена. */
export function recordProfileCheck(j, beamId, input, { today = '', tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const err = checkInput(j, beamId, input, today);
  if (err) return { error: err };
  const found = beamOf(j, beamId);
  const key = input.analyzed.key;
  const base = upgradeProfileBase(found.beam.scanBase?.profiles?.[key] ?? null);
  if (!base) return { error: L('Для этой оси, глубины и поля у пучка ещё нет базового профиля: сначала сделайте профиль базовым.', 'The beam has no baseline profile for this axis, depth and field yet: make a profile the baseline first.') };
  const cmp = compareProfile(base, input.analyzed, input.conditions, { tolKey });
  const list = j.scanChecks ?? [];
  const old = list.find((x) => x.kind === 'profile' && x.beamId === beamId && x.key === key && x.date === input.date);
  const record = {
    id: old?.id ?? uid('pr'),
    kind: 'profile',
    key,
    axis: input.analyzed.axis,
    depthMm: input.analyzed.depthMm,
    machineId: found.machine.id,
    beamId,
    date: input.date,
    staff: String(input.staff ?? ''),
    notes: String(input.notes ?? ''),
    file: String(input.file ?? ''),
    conditions: input.conditions ?? {},
    params: cleanParams(input.analyzed.params),
    compare: cleanParams({ oafMaxPct: cmp.oafMaxPct, ddMaxPct: cmp.ddMaxPct, gamma11Pct: cmp.gamma11Pct, sameConditions: cmp.sameConditions, baseSetAt: cmp.baseSetAt, baseDate: cmp.baseDate, ...Object.fromEntries(Object.entries(cmp.diffs).map(([k, v]) => [`d_${k}`, v])) }),
    saved: new Date().toISOString(),
  };
  const scanChecks = [...list.filter((x) => x !== old), record].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { journal: { ...j, scanChecks }, record, replaced: !!old };
}

/** Статус записи по набору допусков (пересчитывается при смене набора). */
export function profileRecordStatus(r, tolKey = QUALITY_TOL_DEFAULT) {
  if (!r?.compare?.sameConditions) return 'other';
  const c = readParams(r.compare);
  const tols = profileTolSet(tolKey);
  const checks = [];
  if (Number.isFinite(c.oafMaxPct)) checks.push(Math.abs(c.oafMaxPct) <= tols.oafPct + 1e-9);
  if (Number.isFinite(tols.flatSymPct) && !r.params?.fff) for (const v of [c.d_flatness, c.d_symmetry]) if (Number.isFinite(v)) checks.push(Math.abs(v) <= tols.flatSymPct + 1e-9);
  return !checks.length ? 'other' : checks.every(Boolean) ? 'ok' : 'out';
}

/** Ряд для тренда по ключу: базы и измерения с наибольшим изменением OAF. */
export function profileSeries(j, beamId, key, { tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const found = beamOf(j, beamId);
  if (!found) return null;
  const bases = [...profileBaseHistory(j, beamId, key), ...(found.beam.scanBase?.profiles?.[key] ? [upgradeProfileBase(found.beam.scanBase.profiles[key])] : [])];
  const points = bases.map((b) => ({ date: b.date, deviation: 0, status: 'base', reason: b.reason, baseSetAt: b.setAt, flat: readParams(b.params).flatnessIec, sym: readParams(b.params).symmetryIec }));
  for (const r of j.scanChecks ?? []) {
    if (r.kind !== 'profile' || r.beamId !== beamId || r.key !== key) continue;
    const c = readParams(r.compare);
    const p = readParams(r.params);
    points.push({ date: r.date, deviation: c.oafMaxPct, status: profileRecordStatus(r, tolKey), recordId: r.id, flat: p.flatnessIec, sym: p.symmetryIec, dFlat: c.d_flatness, dSym: c.d_symmetry });
  }
  points.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.status === 'base' ? -1 : 1));
  return { kind: beamKind(found.beam), key, tols: profileTolSet(tolKey), points };
}
