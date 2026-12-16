// Раздел «Система планирования», проверка планов IMRT/VMAT (тесты 7.3–7.5 AAPM MPPG 5.b, с 0.94.0).
//
// Два пути к одному итогу:
//  А — итог из отчёта любой системы: камера в точках (расчёт и измерение, Гр) и строки γ-анализа (критерий, порог,
//      доля прошедших точек), как их выдаёт VeriSoft, SNC Patient, myQA, Portal Dosimetry и т. п.;
//  Б — своя 3D-γ: RT Dose системы планирования против измеренного объёма, выгруженного той же программой как RT Dose
//      (VeriSoft «O4D Calculation» и аналоги). Реконструкцию дозы по измерениям программа не повторяет.
//
// Источники (AAPM MPPG 5.b, Geurts et al., JACMP 2022;23:e13641):
//  • табл. 9: камера — 2 % от предписанной дозы в мишени с малым градиентом, 3 % — в области высокого градиента (органы
//    риска); матрица — минимальной доли нет, но области вне 2 %/2 мм разбираются; сквозная проверка — 5 %;
//  • разд. 7.2, рек. 5: среднее отклонение камеры в мишени по каждому плану — не больше 2 % (лучше < 1,5 %);
//  • рек. 6: γ — абсолютная доза, глобальная нормировка, порог 10 % (по TG-218); итог проверки перед лечением —
//    больше 95 % точек при 3 %/2 мм; 2 %/2 мм (в т. ч. локально) — чтобы увидеть области расхождения;
//  • рек. 7: сквозная проверка антропоморфного фантома — 5 %; разд. 7.1: «critical to not allow systematic differences
//    to be missed» — поэтому у своей γ показывается и медиана отношения измерение/расчёт в высокой дозе.
// γ-индекс — Low et al., Med. Phys. 25 (1998) 656; порядок анализа (опорное — измерение, поиск в расчёте, глобальная
// нормировка, порог) — TG-218 (Miften et al., Med. Phys. 45 (2018) e53).
import { L } from './i18n.js';
import { testOf } from './tps-data.js';
import { compareTps, recordTpsCheck } from './tps.js';
import { parseNumber } from './units.js';

const fin = Number.isFinite;
const num = (v) => (typeof v === 'number' ? v : parseNumber(v));
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

export const TECHNIQUES = {
  vmat: () => 'VMAT',
  dmlc: () => L('IMRT динамическая (sliding window)', 'IMRT dynamic (sliding window)'),
  sns: () => L('IMRT статическая (step-and-shoot)', 'IMRT step-and-shoot'),
  tomo: () => L('томотерапия', 'tomotherapy'),
  other: () => L('другая', 'other'),
};

/** Решающий критерий MPPG 5.b (рек. 6): 3 %/2 мм, глобально, порог 10 %, доля прошедших > 95 %. */
export const GAMMA_FINAL = { dose: 3, dta: 2, local: false, threshold: 10, min: 95 };

/** Строка γ-анализа: { dose %, dta мм, local, threshold %, pass % } → роль и итог. */
export function gammaRow(g) {
  const dose = num(g?.dose);
  const dta = num(g?.dta);
  const thr = num(g?.threshold);
  const pass = num(g?.pass);
  const ok = fin(dose) && fin(dta) && dose > 0 && dta > 0 && fin(pass) && pass >= 0 && pass <= 100;
  const final = ok && !g.local && Math.abs(dose - GAMMA_FINAL.dose) < 1e-9 && Math.abs(dta - GAMMA_FINAL.dta) < 1e-9 && fin(thr) && Math.abs(thr - GAMMA_FINAL.threshold) < 1e-9;
  return {
    ok,
    final,
    // > 95 % — строго, как в рекомендации
    status: !ok ? 'none' : final ? (pass > GAMMA_FINAL.min ? 'pass' : 'out') : 'info',
  };
}

/**
 * Итог проверки плана: rows — камера в точках (Гр), rx — предписанная доза за фракцию (Гр), tol — свои допуски,
 * gamma — строки γ. Камера — по точкам (табл. 9) и среднему в мишени (рек. 5); γ — решающая строка 3 %/2 мм (рек. 6),
 * остальные справочно. status: 'pass' | 'out' | 'notol' (чисел для решения нет) | 'none'.
 */
export function comparePlan(test, { rows = [], rx, tol = {}, gamma = [] } = {}) {
  const t = testOf(test);
  if (!t || t.mode !== 'plan') return { error: L('Это не тест проверки плана.', 'This is not a plan test.') };
  const r = num(rx);
  const pts = compareTps(test, rows, { norm: r, tol });
  const filled = (rows ?? []).some((x) => fin(num(x?.calc)) && fin(num(x?.meas)));
  if (filled && !(fin(r) && r > 0)) return { error: L('Укажите предписанную дозу за фракцию: отклонения камеры считаются от неё (MPPG 5.b, табл. 9).', 'Enter the prescribed dose per fraction: chamber deviations are relative to it (MPPG 5.b, Table 9).') };
  // рек. 5: среднее в мишени с малым градиентом — не больше допуска точки
  const low = pts.regions.find((g) => g.region === 'rxLow');
  const meanOut = !!low && fin(low.tol) && Math.abs(low.mean) > low.tol + 1e-9;
  const gam = (gamma ?? []).map((g) => ({ ...g, ...gammaRow(g) })).filter((g) => g.ok);
  const finals = gam.filter((g) => g.final);
  const parts = [];
  if (pts.n) parts.push(meanOut ? 'out' : pts.status);
  if (t.gamma) for (const g of finals) parts.push(g.status);
  const status = parts.includes('out') ? 'out' : parts.includes('notol') ? 'notol' : parts.includes('pass') ? 'pass' : gam.length || pts.n ? 'notol' : 'none';
  return { ...pts, rx: r, meanOut, gamma: gam, status, n: pts.n + gam.length };
}

/**
 * Записать проверку плана: input { tpsId, algId, beamId, test, date, staff, notes, conditions, verdict, tol, rows, rx,
 * gamma, plan: { name, technique, device } }. Своя запись на каждый план (по названию) — у 7.3 и 7.4 их не меньше двух.
 */
export function recordTpsPlanCheck(j, input, opts = {}) {
  const name = String(input.plan?.name ?? '').trim();
  if (!name) return { error: L('Укажите название плана или случая (например, «TG-119 голова-шея»).', 'Enter the plan or case name (e.g. “TG-119 head and neck”).') };
  const res = comparePlan(input.test, { rows: input.rows, rx: input.rx, tol: input.tol, gamma: input.gamma });
  if (res.error) return { error: res.error };
  if (!res.n) return { error: L('Введите хотя бы одну точку камеры или строку γ-анализа.', 'Enter at least one chamber point or one γ analysis row.') };
  const t = testOf(input.test);
  const meta = {
    key: name.toLowerCase(),
    name,
    technique: TECHNIQUES[input.plan?.technique] ? input.plan.technique : 'other',
    device: String(input.plan?.device ?? ''),
    rx: fin(res.rx) ? round(res.rx, 4) : null,
    meanOut: res.meanOut,
  };
  const gamma = res.gamma.map((g) => ({
    dose: num(g.dose),
    dta: num(g.dta),
    local: !!g.local,
    threshold: fin(num(g.threshold)) ? num(g.threshold) : null,
    pass: round(num(g.pass), 2),
    status: g.status,
    source: g.source === 'calc' ? 'calc' : 'report',
    ...(g.detail && typeof g.detail === 'object' ? { detail: g.detail } : {}),
  }));
  const summaryRes = { ...res, status: t.gamma || res.n ? res.status : 'notol' };
  return recordTpsCheck(j, { ...input, norm: res.rx, _plan: { res: summaryRes, meta, gamma } }, opts);
}

/** Сколько разных планов теста записано (для 7.3–7.5 MPPG 5.b просит не меньше двух). */
export function plansDone(list, test) {
  return new Set((list ?? []).filter((c) => c.test === test && c.plan?.key).map((c) => c.plan.key)).size;
}

// ---------------------------------------------------------------- своя 3D-γ (вариант Б)

/** Трилинейная доза сетки RT Dose в точке (мм, система пациента); NaN — вне сетки. */
function sampler(g) {
  const nx = g.x.length;
  const ny = g.y.length;
  const nz = g.z.length;
  const x0 = g.x[0];
  const y0 = g.y[0];
  const z0 = g.z[0];
  const dx = nx > 1 ? g.x[1] - g.x[0] : 1;
  const dy = ny > 1 ? g.y[1] - g.y[0] : 1;
  const uniformZ = nz < 3 || g.z.every((v, k) => k === 0 || Math.abs(v - g.z[k - 1] - (g.z[1] - g.z[0])) < 1e-3);
  const dz = nz > 1 ? g.z[1] - g.z[0] : 1;
  const raw = g.raw;
  const s = g.scaling;
  return (x, y, z) => {
    const fx = (x - x0) / dx;
    const fy = (y - y0) / dy;
    let fz;
    if (uniformZ) fz = (z - z0) / dz;
    else {
      let k = 0;
      while (k < nz - 2 && g.z[k + 1] < z) k++;
      fz = k + (z - g.z[k]) / (g.z[k + 1] - g.z[k]);
    }
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) {
      // ровно на последнем узле — допускаем
      if (Math.abs(fx - (nx - 1)) < 1e-6 || Math.abs(fy - (ny - 1)) < 1e-6 || Math.abs(fz - (nz - 1)) < 1e-6) {
        const ii = Math.min(Math.max(Math.round(fx), 0), nx - 1);
        const jj = Math.min(Math.max(Math.round(fy), 0), ny - 1);
        const kk = Math.min(Math.max(Math.round(fz), 0), nz - 1);
        if (Math.abs(fx - ii) < 1e-6 && Math.abs(fy - jj) < 1e-6 && Math.abs(fz - kk) < 1e-6) return raw[(kk * ny + jj) * nx + ii] * s;
      }
      return NaN;
    }
    const tx = fx - i;
    const ty = fy - j;
    const tz = fz - k;
    const a = (k * ny + j) * nx + i;
    const b = a + nx * ny;
    const c00 = raw[a] * (1 - tx) + raw[a + 1] * tx;
    const c10 = raw[a + nx] * (1 - tx) + raw[a + nx + 1] * tx;
    const c01 = raw[b] * (1 - tx) + raw[b + 1] * tx;
    const c11 = raw[b + nx] * (1 - tx) + raw[b + nx + 1] * tx;
    return ((c00 * (1 - ty) + c10 * ty) * (1 - tz) + (c01 * (1 - ty) + c11 * ty) * tz) * s;
  };
}

const gridMax = (g) => {
  let m = 0;
  for (const v of g.raw) if (v > m) m = v;
  return m * g.scaling;
};

const LEVELS = [30, 50, 80, 90];

/**
 * Подготовить 3D-γ: ref — измерение (RT Dose экспорта), evalDose — расчёт СП (RT Dose); опорные точки — узлы
 * измерения выше порога, поиск — в расчёте трилинейно, шаг stepMm, в сфере радиуса DTA (для решения «γ ≤ 1» дальше
 * искать не нужно). Координаты: frame 'iso' — измерение от изоцентра плана (так выгружает VeriSoft), точка расчёта =
 * точка измерения + iso + shift; 'patient' — общая система пациента, точка расчёта = точка измерения + shift.
 * Нормировка: 'ref' — максимум измерения, 'eval' — максимум расчёта, 'value' — normGy. Возвращает
 * { slices, step(k), result() } — счёт по срезам, чтобы страница не замирала.
 */
export function gammaSetup(ref, evalDose, { dose = 3, dta = 2, local = false, threshold = 10, norm = 'ref', normGy = NaN, frame = 'iso', iso = [0, 0, 0], shift = [0, 0, 0], stepMm = 0.25 } = {}) {
  if (!ref?.raw || !evalDose?.raw) return { error: L('Загрузите оба файла: расчёт и измерение.', 'Load both files: calculation and measurement.') };
  if (!(dose > 0 && dta > 0 && threshold >= 0 && threshold < 100)) return { error: L('Проверьте критерий: доза и DTA больше нуля, порог от 0 до 100 %.', 'Check the criterion: dose and DTA above zero, threshold 0–100%.') };
  const off = frame === 'iso' ? [0, 1, 2].map((a) => (num(iso?.[a]) || 0) + (num(shift?.[a]) || 0)) : [0, 1, 2].map((a) => num(shift?.[a]) || 0);
  if (frame === 'iso' && !(Array.isArray(iso) && iso.length === 3 && iso.every(fin))) return { error: L('Нет изоцентра плана: загрузите RT Plan.', 'No plan isocenter: load the RT Plan.') };
  const refMax = gridMax(ref);
  const evalMax = gridMax(evalDose);
  const nd = norm === 'eval' ? evalMax : norm === 'value' ? num(normGy) : refMax;
  if (!(nd > 0)) return { error: L('Доза нормировки не положительна.', 'The normalization dose is not positive.') };
  const ev = sampler(evalDose);
  const R = dta;
  const offs = [];
  const n = Math.ceil(R / stepMm);
  for (let a = -n; a <= n; a++)
    for (let b = -n; b <= n; b++)
      for (let c = -n; c <= n; c++) {
        const r2 = (a * a + b * b + c * c) * stepMm * stepMm;
        if (r2 <= R * R + 1e-9) offs.push([a * stepMm, b * stepMm, c * stepMm, r2 / (dta * dta)]);
      }
  offs.sort((p, q) => p[3] - q[3]);
  const thr = (threshold / 100) * refMax;
  const nx = ref.x.length;
  const ny = ref.y.length;
  const st = { n: 0, pass: 0, outside: 0, levels: LEVELS.map((p) => ({ pct: p, n: 0, pass: 0 })), ratios: [], gammaSum: 0 };
  function step(k) {
    const z = ref.z[k];
    for (let j = 0; j < ny; j++) {
      const y = ref.y[j];
      for (let i = 0; i < nx; i++) {
        const dr = ref.raw[(k * ny + j) * nx + i] * ref.scaling;
        if (dr < thr || dr <= 0) continue;
        const x = ref.x[i];
        const px = x + off[0];
        const py = y + off[1];
        const pz = z + off[2];
        const d0 = ev(px, py, pz);
        if (!fin(d0)) {
          st.outside++;
          continue;
        }
        st.n++;
        const tol2 = ((dose / 100) * (local ? dr : nd)) ** 2;
        let g2 = Infinity;
        for (const o of offs) {
          if (o[3] >= g2) break;
          const de = o[3] === 0 ? d0 : ev(px + o[0], py + o[1], pz + o[2]);
          if (!fin(de)) continue;
          const v = o[3] + (de - dr) ** 2 / tol2;
          if (v < g2) g2 = v;
          if (g2 <= 1) break;
        }
        const ok = g2 <= 1;
        if (ok) st.pass++;
        for (const lv of st.levels) {
          if (dr >= (lv.pct / 100) * refMax) {
            lv.n++;
            if (ok) lv.pass++;
          }
        }
        if (dr >= 0.5 * refMax && d0 > 0) st.ratios.push(dr / d0);
      }
    }
  }
  function result() {
    const r = st.ratios.slice().sort((a, b) => a - b);
    const q = (p) => (r.length ? r[Math.min(r.length - 1, Math.max(0, Math.round(p * (r.length - 1))))] : NaN);
    return {
      n: st.n,
      pass: st.pass,
      passPct: st.n ? (100 * st.pass) / st.n : NaN,
      outside: st.outside,
      levels: st.levels.filter((l) => l.n).map((l) => ({ pct: l.pct, n: l.n, passPct: (100 * l.pass) / l.n })),
      ratio: { median: q(0.5), p5: q(0.05), p95: q(0.95), n: r.length },
      refMax,
      evalMax,
      normGy: nd,
      criteria: { dose, dta, local, threshold, norm, frame, shift: shift.map((v) => num(v) || 0) },
    };
  }
  return { slices: ref.z.length, step, result };
}

/** 3D-γ целиком (для проверок и коротких расчётов): см. gammaSetup. */
export function gamma3d(ref, evalDose, opts = {}) {
  const s = gammaSetup(ref, evalDose, opts);
  if (s.error) return s;
  for (let k = 0; k < s.slices; k++) s.step(k);
  return s.result();
}

/**
 * Замечание по медиане отношения измерение/расчёт в области выше 50 % максимума: систематическое расхождение уровня
 * дозы, которое γ с глобальной нормировкой может скрыть (MPPG 5.b, разд. 7: систематические ошибки — самые частые
 * в фантомах IROC). Порог 2 % — допуск камеры в мишени (табл. 9). '' — расхождения нет.
 */
export function ratioNote(res) {
  const m = res?.ratio?.median;
  if (!fin(m) || Math.abs(m - 1) <= 0.02) return '';
  const pct = (100 * (m - 1)).toFixed(1).replace('.', ',');
  return L(
    `Измерение в высокой дозе систематически ${m > 1 ? 'выше' : 'ниже'} расчёта: медиана отношения ${m.toFixed(3).replace('.', ',')} (${m > 1 ? '+' : ''}${pct} %). Это уровень дозы, не геометрия: проверьте камерой в мишени (MPPG 5.b, табл. 9), калибровку детектора в день измерения и выход ускорителя.`,
    `The measurement in high dose is systematically ${m > 1 ? 'above' : 'below'} the calculation: median ratio ${m.toFixed(3)} (${m > 1 ? '+' : ''}${(100 * (m - 1)).toFixed(1)}%). This is the dose level, not geometry: check with a chamber in the target (MPPG 5.b, Table 9), the detector calibration on the measurement day and the linac output.`,
  );
}
