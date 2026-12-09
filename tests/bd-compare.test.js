// Файлы сканера: DD, DTA и гамма-индекс на аналитических кривых (Low et al. 1998;
// Low, Dempsey 2003), статистика исключённых точек, нулевое число оценённых точек.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCurves, gammaPoint, dtaPoint, normalizeCurve, compareCsv, compareJson } from '../src/core/bd-compare.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);
const line = (from, to, step, f) => {
  const pts = [];
  for (let x = from; x <= to + 1e-9; x += step) pts.push({ x: +x.toFixed(9), y: f(x) });
  return pts;
};

test('одинаковые кривые: γ = 0, DD = 0, DTA = 0, всё проходит', () => {
  const ref = line(0, 100, 1, (x) => 100 - 0.5 * x);
  const r = compareCurves(ref, ref, { ddPct: 3, dtaMm: 3 });
  assert.equal(r.gamma.status, 'pass');
  assert.equal(r.gamma.rateEvaluated, 100);
  assert.equal(r.dd.rateEvaluated, 100);
  assert.equal(r.dta.rateEvaluated, 100);
  for (const row of r.rows) {
    near(row.gamma, 0, 1e-12);
    near(row.dd, 0, 1e-12);
    near(row.dta, 0, 1e-12);
  }
});

test('сдвиг наклонной прямой на 2 мм: DTA = 2 мм, DD = −2 %, γ = (2/3)/√2 (точное расстояние до прямой)', () => {
  // опорная D = x (%), оцениваемая D = x − 2; ΔD = 3 % от D_норм = 100, Δd = 3 мм
  const ref = line(20, 80, 1, (x) => x);
  const evl = line(0, 100, 1, (x) => x - 2);
  const r = compareCurves(ref, evl, { ddPct: 3, dtaMm: 3, normValue: 100 });
  for (const row of r.rows) {
    near(row.dd, -2, 1e-9);
    near(row.dta, 2, 1e-9);
    near(row.gamma, 2 / 3 / Math.SQRT2, 1e-9);
  }
  assert.equal(r.gamma.passed, r.rows.length);
});

test('γ не зависит от шага оцениваемой кривой (минимум по отрезкам, Low, Dempsey 2003)', () => {
  const fine = line(0, 100, 0.5, (x) => 2 * x);
  const coarse = line(0, 100, 10, (x) => 2 * x);
  for (const xr of [13, 37.5, 61.2]) {
    const g1 = gammaPoint(xr, 2 * xr + 1.5, fine, 2, 2);
    const g2 = gammaPoint(xr, 2 * xr + 1.5, coarse, 2, 2);
    near(g1, g2, 1e-9, `x = ${xr}`);
  }
});

test('постоянная разница 2 % на плоском участке: γ = 2/3, DD = 2 %; DTA — нет пересечения → не прошла', () => {
  const ref = line(-20, 20, 1, () => 100);
  const evl = line(-30, 30, 1, () => 102);
  const r = compareCurves(ref, evl, { ddPct: 3, dtaMm: 3 });
  for (const row of r.rows) {
    near(row.gamma, 2 / 3, 1e-9);
    near(row.dd, 2, 1e-9);
  }
  assert.equal(r.dta.evaluated, r.rows.length);
  assert.equal(r.dta.passed, 0);
  assert.equal(r.dta.failReasons.noCrossing, r.rows.length);
  // если явно исключать такие точки, оценённых не остаётся — это «нет данных», а не 100 %
  const ex = compareCurves(ref, evl, { ddPct: 3, dtaMm: 3, noCrossing: 'exclude' });
  assert.equal(ex.dta.evaluated, 0);
  assert.equal(ex.dta.status, 'no-data');
  assert.equal(ex.dta.rateEvaluated, null);
  assert.ok(ex.messages.some((m) => m.level === 'warn' && /DTA/.test(m.text)));
});

test('глобальная и локальная нормировка DD', () => {
  const ref = [{ x: 0, y: 100 }, { x: 10, y: 50 }, { x: 20, y: 50 }];
  const evl = [{ x: -5, y: 101 }, { x: 0, y: 101 }, { x: 10, y: 51 }, { x: 20, y: 51 }, { x: 25, y: 51 }];
  const g = compareCurves(ref, evl, { ddPct: 3, dtaMm: 3, normalization: 'global' });
  near(g.normValue, 100, 1e-12);
  near(g.rows[1].dd, 1, 1e-9); // 1/100
  const l = compareCurves(ref, evl, { ddPct: 1.5, dtaMm: 3, normalization: 'local' });
  near(l.rows[1].dd, 2, 1e-9); // 1/50
  assert.equal(l.rows[1].ddPass, false);
  assert.equal(l.rows[0].ddPass, true); // 1/100 = 1 %
});

test('исключения: диапазон, порог низких доз, покрытие; две доли прохождения', () => {
  const ref = line(-60, 60, 1, (x) => (Math.abs(x) <= 40 ? 100 : Math.max(0, 100 - 5 * (Math.abs(x) - 40))));
  // рассчитанная кривая короче опорной (как RT Dose у края сетки) и на +2 % выше в центре
  const evl = line(-50, 50, 1, (x) => (Math.abs(x) <= 40 ? 102 : Math.max(0, 100 - 5 * (Math.abs(x) - 40))));
  // порог 30 % → |x| ≥ 55 (D ≤ 25 %); вне кривой расчёта — 51…54 мм; вне диапазона — |x| > 58
  const r = compareCurves(ref, evl, { ddPct: 1, dtaMm: 1, thresholdPct: 30, xMin: -58, xMax: 58 });
  assert.equal(r.gamma.total, 121);
  assert.equal(r.gamma.byReason.range, 4);
  assert.equal(r.gamma.inRange, 117);
  assert.equal(r.gamma.byReason.threshold, 8);
  assert.equal(r.gamma.byReason.coverage, 8);
  assert.equal(r.gamma.evaluated, 101);
  assert.equal(r.gamma.evaluated + r.gamma.excluded, r.gamma.total);
  near(r.gamma.rateEvaluated, (100 * r.gamma.passed) / 101, 1e-9);
  near(r.gamma.rateInRange, (100 * r.gamma.passed) / 117, 1e-9);
  assert.ok(r.gamma.rateInRange < r.gamma.rateEvaluated);
  // при requireCoverage = false γ считается и вне кривой расчёта (DD — нет: интерполировать нечем)
  const r2 = compareCurves(ref, evl, { ddPct: 1, dtaMm: 1, thresholdPct: 30, xMin: -58, xMax: 58, requireCoverage: false });
  assert.equal(r2.gamma.byReason.coverage ?? 0, 0);
  assert.equal(r2.dd.byReason.coverage, 8);
});

test('ноль оценённых точек — статус «нет данных», а не «прошло»', () => {
  const ref = line(0, 10, 1, () => 5);
  const evl = line(0, 10, 1, () => 5);
  const r = compareCurves(ref, evl, { thresholdPct: 50, normValue: 100 });
  for (const k of ['dd', 'dta', 'gamma']) {
    assert.equal(r[k].evaluated, 0);
    assert.equal(r[k].status, 'no-data');
    assert.equal(r[k].rateEvaluated, null);
  }
});

test('DTA по пересечению изодозы и радиус поиска', () => {
  const evl = line(0, 100, 5, (x) => 100 - x); // D = 100 − x
  near(dtaPoint(30, 65, evl, 10), 5, 1e-9); // уровень 65 на x = 35
  assert.equal(dtaPoint(30, 50, evl, 10), Infinity); // уровень 50 на x = 50 — дальше 10 мм
});

test('нормировка кривой и экспорт CSV/JSON', () => {
  const n = normalizeCurve([{ x: 0, y: 2 }, { x: 10, y: 4 }, { x: 20, y: 3 }]);
  assert.deepEqual(n.points.map((p) => p.y), [50, 100, 75]);
  const a = normalizeCurve([{ x: 0, y: 2 }, { x: 10, y: 4 }], { mode: 'at', at: 5 });
  near(a.points[1].y, 400 / 3, 1e-9);
  const ref = line(0, 10, 1, (x) => 100 - x);
  const r = compareCurves(ref, ref);
  const csv = compareCsv(r, { dec: ',' });
  assert.match(csv.split('\n')[0], /^x_mm;ref;calc;DD_pct/);
  assert.match(csv.split('\n')[1], /^0,00;100,0000;100,0000;0,0000/);
  const j = JSON.parse(compareJson(r, { source: 'test' }));
  assert.equal(j.source, 'test');
  assert.equal(j.gamma.rateEvaluated, 100);
});

test('ошибки ввода', () => {
  assert.ok(compareCurves([{ x: 0, y: 1 }], [{ x: 0, y: 1 }]).error);
  assert.ok(compareCurves([{ x: 0, y: 1 }], [{ x: 0, y: 1 }, { x: 1, y: 1 }], { ddPct: 0 }).error);
});
