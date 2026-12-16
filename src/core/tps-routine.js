// Раздел «Система планирования», плановый контроль (с 0.95.0): пересчёт опорных расчётов и сравнение с ними.
//
// Источники:
//  • AAPM MPPG 5.b (Geurts et al. 2022), разд. 9: программа планового контроля должна показать, что (1) система не
//    изменена ненамеренно (контрольные суммы файлов) и (2) расчёт дозы постоянен после обновлений; измерения не нужны —
//    опорные планы пересчитываются и сравниваются с расчётом при вводе в работу; ежегодно или после обновления системы;
//    разд. 9.1, рек. 1–2: опорные планы выбираются при вводе в работу, для фотонов — из табл. 5 и 8; рек. 5: «All
//    routine QA recalculations should agree with the reference dose calculation to within 1%/1 mm»; при больших
//    расхождениях может понадобиться частичный или полный повторный ввод в работу;
//  • IAEA TECDOC-1583, прил. D, QC Test 8 «External beam revalidation»: «Look for reproducibility, not accuracy: the
//    result of each test should be exactly the same as the original… When software has been upgraded… output from the
//    new version becomes the benchmark»; QC Test 9: МЕ — «exact agreement»; табл. D.1 — ежегодно; IAEA TRS-430,
//    разд. 10.2, табл. 61 (QC tests 8, 9).
// Опорный расчёт — кривые СП, сохранённые у системы (core/tps-curves.js, saveTpsCurve): PDD и профили в Гр с МЕ плана,
// поэтому сравнение идёт в абсолютной дозе на МЕ — изменение расчёта МЕ тоже видно. Критерий — 1D-γ 1 %/1 мм с
// глобальной нормировкой на максимум опорной кривой, точки выше 10 % максимума; итог — все точки γ ≤ 1.
import { L } from './i18n.js';
import { interp } from './bd-analysis.js';
import { recordTpsCheck, tpsOf } from './tps.js';
import { unpackGy, tpsCurveKey } from './tps-curves.js';

const fin = Number.isFinite;
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

export const ROUTINE_TOL = { dose: 1, dta: 1, threshold: 10 };

/** Множитель «Гр плана → Гр на 1 МЕ одной фракции». */
const perMu = (mu, fractions) => (fin(mu) && mu > 0 ? 1 / (mu * (fin(fractions) && fractions > 0 ? fractions : 1)) : 1);

/**
 * 1D-γ новой кривой к опорной: ref, cur — точки {x мм, y}; dose — % от максимума опорной, dta — мм. Опорные точки
 * выше порога, поиск в новой кривой с шагом 0,1 мм в пределах ±dta. { n, pass, passPct, maxDosePct, maxAt } или { error }.
 */
export function compareRoutine(ref, cur, { dose = ROUTINE_TOL.dose, dta = ROUTINE_TOL.dta, threshold = ROUTINE_TOL.threshold } = {}) {
  const r = (ref ?? []).filter((p) => fin(p.x) && fin(p.y));
  const c = (cur ?? []).filter((p) => fin(p.x) && fin(p.y)).sort((a, b) => a.x - b.x);
  if (r.length < 5 || c.length < 5) return { error: L('В кривой меньше пяти точек.', 'The curve has fewer than five points.') };
  const max = Math.max(...r.map((p) => p.y));
  if (!(max > 0)) return { error: L('Максимум опорной кривой не положителен.', 'The reference curve maximum is not positive.') };
  const tolD = (dose / 100) * max;
  const step = 0.1;
  let n = 0;
  let pass = 0;
  let maxDose = 0;
  let maxAt = NaN;
  for (const p of r) {
    if (p.y < (threshold / 100) * max) continue;
    const c0 = interp(c, p.x);
    if (!fin(c0)) continue;
    n++;
    const d0 = (100 * (c0 - p.y)) / max;
    if (Math.abs(d0) > Math.abs(maxDose)) {
      maxDose = d0;
      maxAt = p.x;
    }
    let g2 = ((c0 - p.y) / tolD) ** 2;
    for (let k = 1; g2 > 1 && k * step <= dta + 1e-9; k++) {
      const rr = ((k * step) / dta) ** 2;
      if (rr >= g2) break;
      for (const s of [-1, 1]) {
        const cv = interp(c, p.x + s * k * step);
        if (fin(cv)) g2 = Math.min(g2, rr + ((cv - p.y) / tolD) ** 2);
      }
    }
    if (g2 <= 1 + 1e-9) pass++;
  }
  if (!n) return { error: L('Кривые не перекрываются.', 'The curves do not overlap.') };
  return { n, pass, passPct: (100 * pass) / n, maxDosePct: maxDose, maxAt, status: pass === n ? 'pass' : 'out' };
}

/** Наборы опорных кривых алгоритма и пучка: по версии системы и дате сохранения. [{ id, version, date, curves }] — новые первыми. */
export function curveSets(j, tpsId, algId, beamId) {
  const list = (tpsOf(j, tpsId)?.curves ?? []).filter((c) => c.algId === algId && c.beamId === beamId);
  const m = new Map();
  for (const c of list) {
    const id = `${c.version}|${c.date}`;
    if (!m.has(id)) m.set(id, { id, version: c.version, date: c.date, curves: [] });
    m.get(id).curves.push(c);
  }
  return [...m.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.version).localeCompare(String(a.version)));
}

/**
 * Сравнить набор новых кривых с опорным: ref — кривые набора (как в tps.curves), cur — [{ key, points (Гр), mu, fractions }]
 * (из RT Dose или другого набора). Пары — по ключу (линия, глубина, поле, РИП). Доза — на 1 МЕ одной фракции.
 */
export function compareSets(ref, cur, opts = {}) {
  const byKey = new Map((cur ?? []).map((c) => [c.key, c]));
  const rows = [];
  for (const r of ref ?? []) {
    const c = byKey.get(r.key);
    if (!c) {
      rows.push({ key: r.key, axis: r.axis, depthMm: r.depthMm, missing: true });
      continue;
    }
    const kr = perMu(r.mu, r.fractions);
    const kc = perMu(c.mu, c.fractions);
    const res = compareRoutine(unpackGy(r.curve).map((p) => ({ x: p.x, y: p.y * kr })), (c.points ?? []).map((p) => ({ x: p.x, y: p.y * kc })), opts);
    rows.push({ key: r.key, axis: r.axis, depthMm: r.depthMm, ...res });
  }
  const done = rows.filter((x) => fin(x.n));
  const status = !done.length ? 'none' : done.every((x) => x.status === 'pass') ? 'pass' : 'out';
  return { rows, n: done.length, status };
}

/** Ключ кривой из RT Dose — тот же, что у сохранённых (tpsCurveKey): линия, глубина, поле и РИП плана. */
export const curveKeyOf = (axis, depthMm, plan) => tpsCurveKey(axis, axis === 'pdd' ? null : depthMm, Array.isArray(plan?.fieldCm) ? plan.fieldCm.map((v) => round(v, 2)) : null, fin(plan?.ssdCm) ? round(plan.ssdCm, 1) : null);

/**
 * Записать плановый контроль (тест 9.1): input { tpsId, algId, beamId, date, staff, notes, verdict, ref: { version, date },
 * cur: { kind: 'rtdose' | 'stored', version, date, software }, result (compareSets), checksum: '' | 'same' | 'changed' }.
 * Изменились контрольные суммы файлов — вне допуска (MPPG 5.b, разд. 9: система изменена ненамеренно).
 */
export function recordTpsRoutine(j, input, opts = {}) {
  const res = input.result;
  if (!res?.n) return { error: L('Нет ни одной сравнённой кривой: опорный и новый расчёт должны иметь общие линии (PDD, профили той же глубины, поле, РИП).', 'No curve compared: the reference and new calculations must share lines (PDD, profiles at the same depth, field, SSD).') };
  const checksum = ['same', 'changed'].includes(input.checksum) ? input.checksum : '';
  const status = checksum === 'changed' ? 'out' : res.status;
  const meta = {
    ref: { version: String(input.ref?.version ?? ''), date: String(input.ref?.date ?? '') },
    cur: { kind: input.cur?.kind === 'stored' ? 'stored' : 'rtdose', version: String(input.cur?.version ?? ''), date: String(input.cur?.date ?? ''), software: String(input.cur?.software ?? '') },
    tol: { ...ROUTINE_TOL },
    checksum,
    curves: res.rows.map((r) => (r.missing ? { key: r.key, missing: true } : r.error ? { key: r.key, error: r.error } : { key: r.key, n: r.n, passPct: round(r.passPct, 2), maxDosePct: round(r.maxDosePct, 3), status: r.status })),
  };
  const summary = { status, n: res.n, regions: [] };
  return recordTpsCheck(j, { ...input, test: '9.1', rows: [], _routine: { res: summary, meta } }, opts);
}

/** Последний плановый контроль пучка по всем системам и алгоритмам и версия системы в нём (для «Состояния пучков»). */
export function lastRoutine(j, beamId) {
  const list = (j.tpsChecks ?? []).filter((c) => c.test === '9.1' && c.beamId === beamId && c.routine);
  return list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.saved ?? '').localeCompare(String(b.saved ?? ''))).at(-1) ?? null;
}
