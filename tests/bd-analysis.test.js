// Файлы сканера: характеристики PDD и профилей на аналитических кривых
// (IEC 60976; Fogliata et al. 2012 для FFF; TRS-398 Rev.1: R50, I50 → R50, z_ref).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pddParams, profileParams, iecFlatHalfWidth, interp } from '../src/core/bd-analysis.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);
const grid = (from, to, step, f) => {
  const pts = [];
  for (let i = 0; from + i * step <= to + 1e-9; i++) {
    const x = +(from + i * step).toFixed(9);
    pts.push({ x, y: f(x) });
  }
  return pts;
};

test('фотонная PDD: D(z) = (1 − e^(−a·z))·e^(−b·z) — z_max, PDD10, PDD20 аналитически', () => {
  const a = 0.5;
  const b = 0.005; // 1/мм
  const D = (z) => (1 - Math.exp(-a * z)) * Math.exp(-b * z);
  const zmax = Math.log((a + b) / b) / a; // dD/dz = 0
  const pts = grid(0, 300, 1, D);
  const r = pddParams(pts, { modality: 'photon' });
  // максимум плоский и несимметричный: PDD в ±1 мм от z_max отличается меньше чем на 0,1 %
  near(r.zmaxFitCm * 10, zmax, 1);
  near(r.zmaxCm * 10, zmax, 1);
  near(r.pdd10, (100 * D(100)) / D(zmax), 0.02);
  near(r.pdd20, (100 * D(200)) / D(zmax), 0.02);
  near(r.ratio2010, D(200) / D(100), 1e-3);
  near(r.surfacePct, 0, 1e-9);
  // нормировка на вершину параболы ('fit') гасит шум одной точки у максимума
  const noisy = pts.map((p) => ({ ...p, y: p.x === 9 ? p.y * 1.01 : p.y }));
  const raw = pddParams(noisy, { modality: 'photon' });
  const fit = pddParams(noisy, { modality: 'photon', maxMode: 'fit' });
  assert.ok(Math.abs(fit.pdd10 - r.pdd10) < Math.abs(raw.pdd10 - r.pdd10));
});

// электронная кривая: подъём, плато 100 % на 10–20 мм, линейный спад до 2 % на 48 мм, далее фон 2 %
const eDose = (z) => (z < 10 ? 80 + 2 * z : z <= 20 ? 100 : z <= 48 ? 100 - 3.5 * (z - 20) : 2);

test('электроны: R90, R80, R50, Rp, D_x и z_ref по кривой дозы', () => {
  const r = pddParams(grid(0, 80, 0.5, eDose), { modality: 'electron' });
  near(r.r90Cm * 10, 20 + 10 / 3.5, 1e-9);
  near(r.r80Cm * 10, 20 + 20 / 3.5, 1e-9);
  near(r.r50Cm * 10, 20 + 50 / 3.5, 1e-9);
  near(r.rpCm * 10, 48, 1e-6);
  near(r.dxPct, 2, 1e-6);
  near(r.zrefCm, 0.6 * r.r50Cm - 0.1, 1e-12); // TRS-398, ур. 39
  assert.equal(r.i50Cm, undefined);
});

test('электроны: по кривой ионизации выдаётся I50, а R50 = 1,029·I50 − 0,06 (TRS-398, ур. 37)', () => {
  const r = pddParams(grid(0, 80, 0.5, eDose), { modality: 'electron', quantity: 'ionization' });
  const i50 = (20 + 50 / 3.5) / 10;
  near(r.i50Cm, i50, 1e-9);
  near(r.r50Cm, 1.029 * i50 - 0.06, 1e-9);
  assert.ok(r.r50Cm !== r.i50Cm);
  assert.ok(r.messages.some((m) => /I50/.test(m.text)));
});

test('выровненная область IEC 60976', () => {
  assert.ok(Number.isNaN(iecFlatHalfWidth(40)));
  near(iecFlatHalfWidth(80), 30, 1e-9); // d_m = 1 см
  near(iecFlatHalfWidth(200), 80, 1e-9); // d_m = 0,1·F
  near(iecFlatHalfWidth(400), 170, 1e-9); // d_m = 3 см
});

const trapezoid = (x) => (Math.abs(x) <= 40 ? 100 : Math.max(0, 100 - 5 * (Math.abs(x) - 40)));

test('профиль FF (трапеция): размер поля 100 мм, полутень 80–20 % = 12 мм, неравномерность 100 %', () => {
  const r = profileParams(grid(-80, 80, 0.5, trapezoid));
  near(r.fieldWidthMm, 100, 1e-9);
  near(r.centreMm, 0, 1e-9);
  near(r.penumbraLeftMm, 12, 1e-9);
  near(r.penumbraRightMm, 12, 1e-9);
  near(r.flatHalfWidthMm, 40, 1e-9);
  near(r.flatnessIec, 100, 1e-9);
  near(r.symmetryIec, 100, 1e-9);
});

test('профиль с наклоном 1 % на 40 мм: симметрия и неравномерность IEC = 101/99', () => {
  const r = profileParams(grid(-80, 80, 0.5, (x) => trapezoid(x) * (1 + x / 4000)));
  // края поля смещаются наклоном, поэтому граница выровненной области hw чуть меньше 40 мм
  near(r.flatHalfWidthMm, 40, 0.1);
  const hw = Math.floor(r.flatHalfWidthMm * 2) / 2; // крайняя точка сетки 0,5 мм внутри области
  const hi = 1 + hw / 4000;
  const lo = 1 - hw / 4000;
  near(r.symmetryIec, (100 * hi) / lo, 1e-3);
  near(r.flatnessIec, (100 * hi) / lo, 1e-3);
  near(r.symmetryPointDiff, 100 * (hi - lo), 1e-3);
  near(r.flatnessVar, (100 * (hi - lo)) / (hi + lo), 1e-3);
});

test('поле меньше 5 см: неравномерность и симметрия не считаются', () => {
  const small = (x) => (Math.abs(x) <= 10 ? 100 : Math.max(0, 100 - 5 * (Math.abs(x) - 10)));
  const r = profileParams(grid(-40, 40, 0.5, small));
  near(r.fieldWidthMm, 40, 1e-9);
  assert.equal(r.flatnessIec, undefined);
  assert.ok(r.messages.some((m) => /5 см/.test(m.text)));
});

// FFF: «конус» 100 − 0,4·|x| с краями-функциями ошибок (σ = 3 мм) на ±50 мм
function erf(x) {
  // Abramowitz, Stegun 7.1.26 (|ε| < 1,5·10⁻⁷)
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
const fff = (x) => (100 - 0.4 * Math.abs(x)) * 0.5 * (erf((50 - x) / 3) + erf((50 + x) / 3));

test('профиль FFF: размер поля между точками перегиба, перенормировка, неплоскостность', () => {
  const r = profileParams(grid(-90, 90, 0.5, fff), { fff: true });
  near(r.fieldWidthMm, 100, 0.3);
  near(r.centreMm, 0, 1e-6);
  // в точке перегиба ≈ половина «конуса» на краю: (100 − 0,4·50)/2 = 40 %
  near(r.inflectionPct, 40, 1);
  near(r.renormFactor, 50 / r.inflectionPct, 1e-12);
  // неплоскостность D(0)/D(±40 мм)
  near(r.unflatness, 100 / fff(40), 1e-3);
  // наклон — по перенормированному профилю (Fogliata 2012, ур. 3): 0,4 %/мм × множитель перенормировки
  near(r.slopeLeftPctPerMm, 0.4 * r.renormFactor, 1e-3);
  near(r.slopeRightPctPerMm, -0.4 * r.renormFactor, 1e-3);
  // область поля — 80 % размера при стороне ≥ 10 см; симметричный профиль: симметрия 100 %, пик на оси
  near(r.fieldRegionHalfMm, 0.4 * r.fieldWidthMm, 1e-9);
  near(r.symmetryIec, 100, 1e-6);
  near(r.peakPositionMm, 0, 1e-3);
  assert.ok(r.penumbraLeftMm > 0 && r.penumbraLeftMm < 10);
});

test('профиль FFF: положение пика (Fogliata 2012, ур. 4–5) и симметрия в области поля; поле < 10 см — без наклона', () => {
  // пик сдвинут на +2 мм, края на месте: прямые наклона пересекаются в x = 2 мм, симметрия > 100 %
  const shifted = (x) => (100 - 0.4 * Math.abs(x - 2)) * 0.5 * (erf((50 - x) / 3) + erf((50 + x) / 3));
  const r = profileParams(grid(-90, 90, 0.5, shifted), { fff: true });
  near(r.peakPositionMm, 2, 0.05);
  assert.ok(r.symmetryIec > 101);
  // поле 6 см: область поля — 60 %, наклона и пика нет
  const small = (x) => (100 - 0.4 * Math.abs(x)) * 0.5 * (erf((30 - x) / 3) + erf((30 + x) / 3));
  const s6 = profileParams(grid(-90, 90, 0.5, small), { fff: true });
  near(s6.fieldRegionHalfMm, 0.3 * s6.fieldWidthMm, 1e-9);
  near(s6.unflatness, 100 / small(0.3 * s6.fieldWidthMm), 2e-3);
  assert.ok(!Number.isFinite(s6.slopeLeftPctPerMm) && !Number.isFinite(s6.peakPositionMm));
  assert.ok(s6.messages.some((m) => /наклон и положение пика не считаются/.test(m.text)));
});

test('interp: линейно внутри, NaN снаружи', () => {
  const p = [{ x: 0, y: 0 }, { x: 10, y: 20 }];
  near(interp(p, 2.5), 5, 1e-12);
  assert.ok(Number.isNaN(interp(p, 11)));
});

test('ошибки ввода', () => {
  assert.ok(pddParams([{ x: 0, y: 1 }]).error);
  assert.ok(profileParams(grid(10, 50, 1, () => 1)).error); // не покрывает ось
});
