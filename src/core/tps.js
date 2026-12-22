// Раздел «Система планирования» (с 0.92.0): проверка модели пучка системы планирования (СП) — карточка СП с алгоритмами
// и пучками, реестр тестов AAPM MPPG 5.b и сравнение «расчёт СП — измерение» в точках.
//
// Источники:
//  - AAPM MPPG 5.b: Geurts M.W. et al. «AAPM Medical Physics Practice Guideline 5.b: Commissioning and QA of treatment
//    planning dose calculations — megavoltage photon and electron beams». J. Appl. Clin. Med. Phys. 2022;23:e13641.
//    Тесты и допуски: табл. 4 (5.1–5.3), табл. 5 и 6 (5.4–5.9), табл. 7 (6.1, 6.2), табл. 8 и 9 (7.1–7.5),
//    табл. 10 (8.1–8.4), прил. A (чек-лист).
//  - IAEA TRS-430 (2004) «Commissioning and quality assurance of computerized planning systems for radiation treatment of
//    cancer»: разд. 5.3.3, ур. (6) — отклонение δ = 100·(D_calc − D_meas)/D_meas; разд. 5.3.4, ур. (7) — доверительный
//    предел Δ = |среднее δ| + 1,5·SD (Venselaar et al. 2001), табл. 18 — области δ1–δ4.
//  - IAEA TECDOC-1583 (2008) «Commissioning of radiotherapy treatment planning systems: testing for typical external beam
//    treatment techniques»: прил. A, случай 2 — электронная плотность по КТ ±0,02 относительно воды.
//
// Хранение: системы — j.tpsSystems, проверки — j.tpsChecks (core/journal.js: normalizeJournal).
import { L } from './i18n.js';
import { beamOf, beamKind, uid, futureDateError, localToday, isRetired } from './journal.js';
import { parseNumber } from './units.js';
import { PRODUCTS, ALGORITHMS, REGIONS, TPS_DEFAULTS, ALG_DEFAULTS, testOf, testsFor } from './tps-data.js';

export * from './tps-data.js';

// ---------------------------------------------------------------- расчёт отклонений

const fin = Number.isFinite;
const num = (v) => (typeof v === 'number' ? v : parseNumber(v));
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/**
 * Отклонение одной точки по области: local — 100·(calc − meas)/meas (TRS-430, ур. 6); norm — 100·(calc − meas)/norm;
 * dta и abs — calc − meas. NaN — не хватает данных.
 */
export function deviation(region, calc, meas, norm = NaN) {
  const how = REGIONS[region]?.how;
  const c = num(calc);
  const m = num(meas);
  if (!fin(c) || !fin(m)) return NaN;
  if (how === 'local') return m !== 0 ? (100 * (c - m)) / m : NaN;
  if (how === 'norm') {
    const n = num(norm);
    return fin(n) && n > 0 ? (100 * (c - m)) / n : NaN;
  }
  if (how === 'dta' || how === 'abs') return c - m;
  return NaN;
}

/** Среднее, SD (n − 1) и доверительный предел Δ = |среднее| + 1,5·SD (TRS-430, разд. 5.3.4, ур. 7). */
export function confidenceLimit(devs) {
  const v = devs.filter(fin);
  const n = v.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN, delta: NaN };
  const mean = v.reduce((s, x) => s + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, mean, sd, delta: Math.abs(mean) + 1.5 * sd };
}

/** Допуск области: свой (tol[region], число) или по источнику. NaN — не задан. */
export function regionTol(test, region, tol = {}) {
  const own = num(tol?.[region]);
  if (fin(own) && own > 0) return own;
  const src = testOf(test)?.regions?.[region];
  return fin(src) ? src : NaN;
}

/**
 * Сравнение в точках: rows [{ label, region, calc, meas }], norm — доза нормировки (для областей norm), tol — свои
 * допуски { область: число }. Возвращает строки с отклонением и итог по областям: n, среднее, SD, Δ, наибольшее по
 * модулю, точек вне допуска. status: 'pass' — все точки в допуске; 'out' — есть точки вне; 'notol' — у области нет
 * допуска; 'none' — нет ни одной точки.
 */
export function compareTps(test, rows, { norm = NaN, tol = {} } = {}) {
  const t = testOf(test);
  const allowed = Object.keys(t?.regions ?? {});
  const out = (rows || []).map((r) => {
    const region = allowed.includes(r?.region) ? r.region : allowed[0];
    const dev = deviation(region, r?.calc, r?.meas, norm);
    const tl = regionTol(test, region, tol);
    return { label: String(r?.label ?? ''), region, calc: num(r?.calc), meas: num(r?.meas), dev, tol: tl, ok: fin(dev) && fin(tl) ? Math.abs(dev) <= tl + 1e-9 : null };
  });
  const regions = [];
  for (const region of allowed) {
    const rs = out.filter((r) => r.region === region && fin(r.dev));
    if (!rs.length) continue;
    const cl = confidenceLimit(rs.map((r) => r.dev));
    const tl = regionTol(test, region, tol);
    regions.push({
      region,
      ...cl,
      tol: tl,
      maxAbs: Math.max(...rs.map((r) => Math.abs(r.dev))),
      nOut: rs.filter((r) => r.ok === false).length,
      deltaOk: fin(tl) ? cl.delta <= tl + 1e-9 : null,
    });
  }
  const n = regions.reduce((s, r) => s + r.n, 0);
  const status = !n ? 'none' : regions.some((r) => !fin(r.tol)) ? 'notol' : regions.some((r) => r.nOut) ? 'out' : 'pass';
  return { rows: out, regions, n, status };
}

/** Итоговый статус проверки: решение физика (accept / reject) важнее автоматического. 'pass' | 'out' | 'none'. */
export function checkStatus(c) {
  if (!c) return 'none';
  if (c.verdict === 'accept') return 'pass';
  if (c.verdict === 'reject') return 'out';
  const s = c.summary?.status;
  return s === 'pass' ? 'pass' : s === 'out' ? 'out' : 'none';
}

/** Итог ячейки за день: несколько записей (кривые PDD и профилей одного теста) — хуже всего. */
export function dayStatus(list) {
  const st = (list ?? []).map(checkStatus);
  return st.includes('out') ? 'out' : st.includes('pass') ? 'pass' : 'none';
}

// ---------------------------------------------------------------- калибровка для 5.1 и 8.1

/**
 * Доза на МЕ по последней калибровке пучка в журнале (TRS-398 Rev.1 или TG-51) — «измерение» для тестов 5.1 и 8.1:
 * { date, zref — сГр/МЕ на опорной глубине, max — на глубине максимума (если считали), at — где задан номинал }.
 * null — калибровок нет.
 */
export function calibrationDose(j, beamId, before = '9999-12-31') {
  let best = null;
  for (const s of j.sessions ?? []) {
    if (s.mode !== 'cal' || !(String(s.date) <= before)) continue;
    const b = (s.beams ?? []).find((x) => x.beamId === beamId && x.include !== false && x.summary?.ok);
    if (b && (!best || String(s.date) >= String(best.date))) best = { date: s.date, protocol: s.protocol, sum: b.summary };
  }
  if (!best) return null;
  const zref = num(best.sum.DperMU);
  const max = num(best.sum.DmaxPerMU);
  if (!fin(zref) && !fin(max)) return null;
  return { date: best.date, protocol: best.protocol === 'tg51' ? 'tg51' : 'trs', zref, max, at: best.sum.at };
}

// ---------------------------------------------------------------- системы планирования

export const tpsOf = (j, id) => (j.tpsSystems ?? []).find((s) => s.id === id) ?? null;
export const algOf = (tps, id) => (tps?.algorithms ?? []).find((a) => a.id === id) ?? null;
export const tpsText = (s) => [String(s?.name ?? '').trim() || (s?.product in PRODUCTS && s.product !== 'other' ? PRODUCTS[s.product].name : L('система без названия', 'unnamed system')), String(s?.version ?? '').trim()].filter(Boolean).join(' ');

/** Новая система (Monaco с XVMC — как у большинства пользователей Elekta; меняется в карточке). */
export function addTps(j, { product = 'monaco', name = '' } = {}) {
  const s = { ...TPS_DEFAULTS, id: uid('tps'), product, name, algorithms: [{ ...ALG_DEFAULTS, id: uid('alg'), algo: product === 'eclipse' ? 'aaa' : 'xvmc' }], beams: [], na: {}, curves: [] };
  j.tpsSystems = [...(j.tpsSystems ?? []), s];
  return s;
}

/** Изменить поля системы (name, product, version, since, notes, retired). */
export function updateTps(j, id, patch) {
  const s = tpsOf(j, id);
  if (!s) return null;
  for (const k of ['name', 'product', 'version', 'since', 'notes', 'retired']) if (k in patch) s[k] = String(patch[k] ?? '');
  if (!(s.product in PRODUCTS)) s.product = 'other';
  return s;
}

/** Удалить систему — только без проверок (иначе — «Выведена из работы»). */
export function removeTps(j, id) {
  if ((j.tpsChecks ?? []).some((c) => c.tpsId === id)) return { error: L('У системы есть проверки в журнале: удалите их или отметьте систему выведенной из работы.', 'The system has checks in the journal: delete them or mark the system as retired.') };
  j.tpsSystems = (j.tpsSystems ?? []).filter((s) => s.id !== id);
  return { ok: true };
}

export function addAlgorithm(j, tpsId, algo = 'xvmc') {
  const s = tpsOf(j, tpsId);
  if (!s) return null;
  const a = { ...ALG_DEFAULTS, id: uid('alg'), algo: algo in ALGORITHMS ? algo : 'other' };
  s.algorithms.push(a);
  return a;
}
export function updateAlgorithm(j, tpsId, algId, patch) {
  const a = algOf(tpsOf(j, tpsId), algId);
  if (!a) return null;
  for (const k of ['algo', 'name', 'version', 'grid', 'notes']) if (k in patch) a[k] = String(patch[k] ?? '');
  if (!(a.algo in ALGORITHMS)) a.algo = 'other';
  return a;
}
export function removeAlgorithm(j, tpsId, algId) {
  if ((j.tpsChecks ?? []).some((c) => c.tpsId === tpsId && c.algId === algId)) return { error: L('Этим алгоритмом есть проверки в журнале: сначала удалите их.', 'There are checks with this algorithm in the journal: delete them first.') };
  const s = tpsOf(j, tpsId);
  if (s) s.algorithms = s.algorithms.filter((a) => a.id !== algId);
  return { ok: true };
}

/** Пучок считается в этой системе (on) или нет. */
export function setTpsBeam(j, tpsId, beamId, on) {
  const s = tpsOf(j, tpsId);
  if (!s) return;
  s.beams = s.beams.filter((id) => id !== beamId);
  if (on) s.beams.push(beamId);
}

/**
 * Пучки журнала, которые можно связать с СП: фотоны и электроны ускорителей (в работе). keep — id пучков, которые
 * показываются и выведенными из работы («используется в измерениях» снят), с отметкой retired: так в карточке системы
 * виден выведенный пучок, который в ней уже отмечен и потому остаётся в реестре и отчёте (с 0.98.1).
 */
export function tpsCandidateBeams(j, { keep = [] } = {}) {
  const out = [];
  for (const m of j.machines ?? []) {
    if (m.kind === 'kv' || m.kind === 'brachy') continue;
    for (const b of m.beams ?? []) {
      const kind = beamKind(b);
      if (kind !== 'photon' && kind !== 'electron') continue;
      if (b.active !== false) out.push({ machine: m, beam: b, kind });
      else if (keep.includes(b.id)) out.push({ machine: m, beam: b, kind, retired: true });
    }
  }
  return out;
}

/**
 * Смэтченные ускорители (с 0.98.0): аппарат B «смэтчен» с образцом A — в СП у них одна модель пучков, поэтому тесты
 * пишутся на пучки A и засчитываются для пучков B с тем же названием и видом. Хранение: tps.matched[B] = A; цепочек нет
 * (образец сам не смэтчен ни с кем). AAPM MPPG 5.b, разд. 5: «matched or “twinned” systems» — при расхождении с моделью
 * подстраивают ускоритель.
 */
const beamNameKey = (b) => String(b?.name ?? '').toLowerCase().replace(/\s+/g, '').replace(/мэв/g, 'mev').replace(/мв/g, 'mv').replace(/бвф/g, 'fff');
/** Название аппарата; одинаковые названия различаются заводским номером. */
export function machineLabel(j, m) {
  const name = String(m?.name ?? '').trim() || L('аппарат без названия', 'unnamed machine');
  const same = (j?.machines ?? []).filter((x) => (String(x.name ?? '').trim() || L('аппарат без названия', 'unnamed machine')) === name);
  return same.length > 1 && String(m?.serial ?? '').trim() ? `${name} (${L('№', 'No.')} ${String(m.serial).trim()})` : same.length > 1 ? `${name} (${same.indexOf(m) + 1})` : name;
}
/** Аппараты через « = »; одинаковые названия — коротко, заводскими номерами («№ 1 = № 2»). */
export function machinesText(j, list) {
  const names = new Set(list.map((m) => String(m?.name ?? '').trim()));
  if (list.length > 1 && names.size === 1 && list.every((m) => String(m?.serial ?? '').trim())) return list.map((m) => `${L('№', 'No.')} ${String(m.serial).trim()}`).join(' = ');
  return list.map((m) => machineLabel(j, m)).join(' = ');
}
/** Образец, с которым смэтчен аппарат (id) в системе, или ''. */
export const matchedRef = (tps, machineId) => tps?.matched?.[machineId] ?? '';
/**
 * Смэтчить аппарат machineId с образцом refId ('' — снять). Пучки аппарата снимаются с системы (их считает модель
 * образца); аппараты, смэтченные с machineId, переходят на refId (без цепочек).
 */
export function setMatched(j, tpsId, machineId, refId) {
  const s = tpsOf(j, tpsId);
  if (!s) return { error: L('Система не найдена.', 'System not found.') };
  s.matched = { ...(s.matched ?? {}) };
  const ref = String(refId ?? '');
  if (!ref) {
    delete s.matched[machineId];
    return { ok: true };
  }
  const root = s.matched[ref] || ref;
  if (root === machineId) return { error: L('Аппарат не может быть смэтчен сам с собой.', 'A machine cannot be matched with itself.') };
  if (!(j.machines ?? []).some((m) => m.id === root)) return { error: L('Аппарат-образец не найден.', 'Reference machine not found.') };
  s.matched[machineId] = root;
  for (const [k, v] of Object.entries(s.matched)) if (v === machineId) s.matched[k] = root;
  const own = new Set((j.machines ?? []).find((m) => m.id === machineId)?.beams?.map((b) => b.id) ?? []);
  s.beams = s.beams.filter((id) => !own.has(id));
  return { ok: true };
}
/**
 * Пары пучков смэтченного аппарата: [{ beam, kind, ref }] — ref ({ machine, beam }) — пучок образца с тем же названием и
 * видом, отмеченный в системе; null — пары нет (такой пучок у образца не отмечен или его нет).
 */
export function matchPairs(j, tps, machineId) {
  const refId = matchedRef(tps, machineId);
  const m = (j.machines ?? []).find((x) => x.id === machineId);
  if (!refId || !m) return [];
  const ref = (j.machines ?? []).find((x) => x.id === refId);
  return tpsCandidateBeams(j)
    .filter((x) => x.machine.id === machineId)
    .map((x) => {
      const rb = (ref?.beams ?? []).find((b) => (tps.beams ?? []).includes(b.id) && beamKind(b) === x.kind && beamNameKey(b) === beamNameKey(x.beam));
      return { beam: x.beam, kind: x.kind, ref: rb ? { machine: ref, beam: rb } : null };
    });
}
/** Пучки смэтченных аппаратов, которые считаются по модели пучка beamId образца: [{ machine, beam }]. */
export function twinsOf(j, tps, beamId) {
  const out = [];
  for (const mId of Object.keys(tps?.matched ?? {})) for (const p of matchPairs(j, tps, mId)) if (p.ref?.beam.id === beamId) out.push({ machine: (j.machines ?? []).find((x) => x.id === mId), beam: p.beam });
  return out;
}
/** Пучок модели, по которому система считает пучок beamId: сам beamId, пучок образца (смэтченный аппарат) или ''. */
export function modelBeamOf(j, tps, beamId) {
  if ((tps?.beams ?? []).includes(beamId)) return beamId;
  const f = beamOf(j, beamId);
  if (!f || !matchedRef(tps, f.machine.id)) return '';
  return matchPairs(j, tps, f.machine.id).find((p) => p.beam.id === beamId)?.ref?.beam.id ?? '';
}

/** Пучки системы с видом (пучки, которых уже нет в журнале, пропускаются); twins — пучки смэтченных аппаратов. */
export function tpsBeams(j, tps) {
  const out = [];
  for (const id of tps?.beams ?? []) {
    const f = beamOf(j, id);
    if (f) out.push({ ...f, kind: beamKind(f.beam), twins: twinsOf(j, tps, id) });
  }
  return out;
}

/** Ключ ячейки реестра. */
export const cellKey = (algId, beamId, test) => `${algId}|${beamId}|${test}`;

/** Отметить тест неприменимым (reason — причина) или снять отметку (reason пусто). */
export function setNotApplicable(j, tpsId, algId, beamId, test, reason) {
  const s = tpsOf(j, tpsId);
  if (!s) return;
  const k = cellKey(algId, beamId, test);
  const r = String(reason ?? '').trim();
  if (r) s.na[k] = r;
  else delete s.na[k];
}

/** Проверки ячейки по дате (последняя — в конце). */
export const cellChecks = (j, tpsId, algId, beamId, test) => (j.tpsChecks ?? []).filter((c) => c.tpsId === tpsId && c.algId === algId && c.beamId === beamId && c.test === test);

/**
 * Реестр тестов системы для алгоритма: строки — тесты вида пучков, которые считает алгоритм; столбцы — пучки системы.
 * Ячейка: { status: 'pass' | 'out' | 'none' | 'na', last — последняя проверка, n — всего проверок, reason — почему не
 * применим }. counts — сколько ячеек в каждом статусе.
 */
/** Последняя запись каждого плана (по plan.key; прежние записи без плана — одним «планом»). */
function lastByPlan(list) {
  const m = new Map();
  for (const c of list) m.set(c.plan?.key ?? '', c);
  return [...m.values()];
}

export function registry(j, tpsId, algId) {
  const tps = tpsOf(j, tpsId);
  const alg = algOf(tps, algId);
  if (!tps || !alg) return { kinds: [], counts: { pass: 0, out: 0, none: 0, na: 0 } };
  const counts = { pass: 0, out: 0, none: 0, na: 0 };
  const kinds = [];
  for (const kind of ALGORITHMS[alg.algo]?.kinds ?? []) {
    const beams = tpsBeams(j, tps).filter((b) => b.kind === kind);
    if (!beams.length) continue;
    const tests = testsFor(kind).map((t) => ({
      test: t,
      cells: beams.map((b) => {
        const na = tps.na[cellKey(alg.id, b.beam.id, t.id)];
        const list = cellChecks(j, tps.id, alg.id, b.beam.id, t.id);
        const last = list[list.length - 1] ?? null;
        // планы IMRT/VMAT (7.3–7.5): последняя запись каждого плана, итог — по худшему; MPPG 5.b просит не меньше двух
        const byPlan = t.mode === 'plan' ? lastByPlan(list) : null;
        const status = na ? 'na' : byPlan ? dayStatus(byPlan) : dayStatus(list.filter((c) => c.date === last?.date));
        counts[status]++;
        return { beamId: b.beam.id, status, last, n: list.length, reason: na ?? '', ...(byPlan ? { plans: byPlan.length, plansNeed: t.plans ?? 1 } : {}) };
      }),
    }));
    kinds.push({ kind, beams, tests });
  }
  return { kinds, counts };
}

// ---------------------------------------------------------------- проверки

/**
 * Записать проверку: input { tpsId, algId, beamId, test, date, staff, rows, norm, tol, verdict ('' | 'accept' |
 * 'reject'), reason, notes, conditions }. Одна запись на ячейку и дату (повторная запись в тот же день заменяет её);
 * у проверок по кривой (с 0.93.0) — на ячейку, дату и кривую (линия, поле, РИП).
 */
export function recordTpsCheck(j, input, { today = localToday() } = {}) {
  const tps = tpsOf(j, input.tpsId);
  if (!tps) return { error: L('Выберите систему планирования.', 'Select the planning system.') };
  const alg = algOf(tps, input.algId);
  if (!alg) return { error: L('Выберите алгоритм расчёта.', 'Select the calculation algorithm.') };
  const found = beamOf(j, input.beamId);
  if (!found || !tps.beams.includes(input.beamId)) return { error: L('Выберите пучок, который считается в этой системе.', 'Select a beam calculated in this system.') };
  const t = testOf(input.test);
  const kind = beamKind(found.beam);
  if (!t || (t.kind !== kind && t.kind !== 'any')) return { error: L('Этот тест не относится к виду пучка.', 'This test does not apply to the beam type.') };
  if (!ALGORITHMS[alg.algo]?.kinds.includes(kind)) return { error: L('Алгоритм не считает пучки этого вида.', 'The algorithm does not calculate beams of this type.') };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? ''))) return { error: L('Укажите дату проверки.', 'Enter the check date.') };
  const fut = futureDateError(input.date, today);
  if (fut) return { error: fut };
  const verdict = ['accept', 'reject'].includes(input.verdict) ? input.verdict : '';
  let res = null;
  // кривая из RT Dose (core/tps-curves.js, recordTpsCurveCheck): итог посчитан по всей кривой, в журнал — итог по
  // областям и опорные точки, без самих кривых
  const curve = input._curve ?? null;
  // план IMRT/VMAT (core/tps-plan.js, recordTpsPlanCheck, с 0.94.0): камера в точках и строки γ
  const plan = input._plan ?? null;
  // плановый контроль (core/tps-routine.js, recordTpsRoutine, с 0.95.0): пересчёт опорных кривых
  const routine = input._routine ?? null;
  // клинические случаи TECDOC-1583 (core/tps-tecdoc.js, recordTecdocCheck, с 0.96.0): формула A.1 и критерии прил. A
  const tecdoc = input._tecdoc ?? null;
  if (tecdoc) {
    res = tecdoc.res;
    if (!res?.n) return { error: L('Введите хотя бы одну точку.', 'Enter at least one point.') };
    if (res.status === 'notol' && !verdict) return { error: L('Ни у одной точки нет критерия: задайте критерий или примите решение (принято / не принято).', 'No point has a criterion: set one or decide (accepted / not accepted).') };
  } else if (routine) {
    res = routine.res;
    if (!res?.n) return { error: L('Нет ни одной сравнённой кривой.', 'No curve has been compared.') };
  } else if (plan) {
    res = plan.res;
    if (!res?.n) return { error: L('Введите хотя бы одну точку камеры или строку γ-анализа.', 'Enter at least one chamber point or one γ analysis row.') };
    if (res.status === 'notol' && !verdict) return { error: L('Решающего числа нет (камеры нет, а γ — не 3 %/2 мм с порогом 10 %): примите решение (принято / не принято) и опишите основание.', 'There is no deciding figure (no chamber, and γ is not 3%/2 mm with a 10% threshold): decide (accepted / not accepted) and describe the reason.') };
  } else if (curve) {
    res = curve.res;
    if (!res?.n) return { error: L('В кривой нет ни одной оценённой точки.', 'The curve has no evaluated points.') };
    if (res.status === 'notol' && !verdict) return { error: L('Источник не даёт числа допуска для этого теста: задайте свой допуск или примите решение (принято / не принято).', 'The source gives no tolerance figure for this test: set your own tolerance or decide (accepted / not accepted).') };
  } else if (t.mode === 'points') {
    res = compareTps(t.id, input.rows, { norm: input.norm, tol: input.tol });
    if (!res.n) return { error: L('Введите хотя бы одну точку: расчёт СП и измерение.', 'Enter at least one point: TPS calculation and measurement.') };
    if (res.status === 'notol' && !verdict) return { error: L('Источник не даёт числа допуска для этого теста: задайте свой допуск или примите решение (принято / не принято).', 'The source gives no tolerance figure for this test: set your own tolerance or decide (accepted / not accepted).') };
  } else if (t.mode === 'plan') return { error: L('Проверка плана записывается с листа «IMRT/VMAT»: камера в точках и γ-анализ.', 'A plan check is recorded on the IMRT/VMAT sheet: chamber points and γ analysis.') };
  else if (t.mode === 'tecdoc') return { error: L('Случай TECDOC-1583 записывается с листа «TECDOC-1583».', 'A TECDOC-1583 case is recorded on the TECDOC-1583 sheet.') };
  else if (t.mode === 'routine') return { error: L('Плановый контроль записывается с листа «Плановый контроль»: пересчёт опорных кривых.', 'Routine QA is recorded on the Routine QA sheet: recalculation of the reference curves.') };
  else if (!verdict) return { error: L('Отметьте итог: принято или не принято.', 'Mark the result: accepted or not accepted.') };
  if (verdict && !String(input.notes ?? '').trim() && ((t.mode === 'judge' && !curve && !plan && !routine && !tecdoc) || (res && res.status !== (verdict === 'accept' ? 'pass' : 'out')))) {
    return { error: L('Решение физика расходится с допуском или тест оценивается без чисел: опишите основание в примечании.', 'The physicist’s decision differs from the tolerance, or the test is judged without figures: describe the reason in the notes.') };
  }
  const list = j.tpsChecks ?? [];
  // кривые: своя запись на каждую линию, поле и РИП (у теста их обычно несколько: PDD и профили на разных глубинах)
  // планы IMRT/VMAT — своя запись на каждый план (по названию)
  // случаи TECDOC-1583 — своя запись на каждый фантом
  const ck = curve?.meta?.key ?? plan?.meta?.key ?? tecdoc?.meta?.key ?? '';
  const old = list.find((c) => c.tpsId === tps.id && c.algId === alg.id && c.beamId === input.beamId && c.test === t.id && c.date === input.date && (c.curve?.key ?? c.plan?.key ?? c.tecdoc?.key ?? '') === ck);
  const record = {
    id: old?.id ?? uid('tc'),
    tpsId: tps.id,
    algId: alg.id,
    machineId: found.machine.id,
    beamId: input.beamId,
    test: t.id,
    date: input.date,
    staff: String(input.staff ?? ''),
    notes: String(input.notes ?? ''),
    conditions: String(input.conditions ?? ''),
    verdict,
    norm: curve || tecdoc ? null : res ? round(num(input.norm)) : null,
    tol: Object.fromEntries(Object.entries(input.tol ?? {}).map(([k, v]) => [k, num(v)]).filter(([k, v]) => t.regions?.[k] !== undefined && fin(v) && v > 0)),
    rows: curve ? curve.rows : tecdoc ? tecdoc.rows : routine ? [] : res ? res.rows.filter((r) => fin(r.calc) && fin(r.meas)).map((r) => ({ label: r.label, region: r.region, calc: round(r.calc, 6), meas: round(r.meas, 6), dev: round(r.dev), tol: fin(r.tol) ? r.tol : null })) : [],
    summary: res
      ? { status: res.status, n: res.n, regions: res.regions.map((g) => ({ region: g.region, n: g.n, mean: round(g.mean), sd: round(g.sd), delta: round(g.delta), maxAbs: fin(g.maxAbs) ? round(g.maxAbs) : null, nOut: g.nOut, tol: fin(g.tol) ? g.tol : null, ...(fin(g.passPct) ? { passPct: round(g.passPct, 2) } : {}) })) }
      : { status: 'judge', n: 0, regions: [] },
    ...(curve ? { curve: curve.meta } : {}),
    ...(plan ? { plan: plan.meta, gamma: plan.gamma } : {}),
    ...(routine ? { routine: routine.meta } : {}),
    ...(tecdoc ? { tecdoc: tecdoc.meta } : {}),
    saved: new Date().toISOString(),
  };
  j.tpsChecks = [...list.filter((c) => c.id !== record.id), record].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.saved ?? '').localeCompare(String(b.saved ?? '')));
  return { record, replaced: !!old };
}

export function removeTpsCheck(j, id) {
  j.tpsChecks = (j.tpsChecks ?? []).filter((c) => c.id !== id);
}

/** Системы в работе (выведенные — только keepId). */
export const activeTps = (j, keepId = '') => (j.tpsSystems ?? []).filter((s) => !isRetired(s) || s.id === keepId);
