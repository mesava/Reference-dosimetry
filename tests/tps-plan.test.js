// Проверка планов IMRT/VMAT (тесты 7.3–7.5 AAPM MPPG 5.b): камера от предписанной дозы, строки γ, своя 3D-γ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gammaRow, comparePlan, recordTpsPlanCheck, plansDone, gamma3d, gammaSetup, ratioNote } from '../src/core/tps-plan.js';
import { registry, addTps, setTpsBeam } from '../src/core/tps.js';
import { normalizeJournal, newJournal } from '../src/core/journal.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);

// сетка дозы: «мишень» — гладкий купол 2 Гр с краями-сигмоидами; f(x, y, z) → Гр
function grid(f, { x0 = -40, y0 = -40, z0 = -40, n = 41, step = 2 } = {}) {
  const ax = (o) => Array.from({ length: n }, (_, i) => o + i * step);
  const x = ax(x0);
  const y = ax(y0);
  const z = ax(z0);
  const scaling = 1e-5;
  const raw = new Uint32Array(n * n * n);
  let i = 0;
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let c = 0; c < n; c++) raw[i++] = Math.round(f(x[c], y[j], z[k]) / scaling);
  return { x, y, z, raw, rows: n, cols: n, frames: n, scaling, units: 'GY' };
}
const edge = (v) => 1 / (1 + Math.exp((Math.abs(v) - 20) / 3));
const dome = (x, y, z) => 2 * edge(x) * edge(y) * edge(z) + 0.05;

test('строка γ: решающая — 3 %/2 мм глобально с порогом 10 %, > 95 %; остальные — справочно', () => {
  assert.equal(gammaRow({ dose: 3, dta: 2, threshold: 10, pass: 95.4 }).status, 'pass');
  assert.equal(gammaRow({ dose: 3, dta: 2, threshold: 10, pass: 95 }).status, 'out', 'ровно 95 % — не больше 95 %');
  assert.equal(gammaRow({ dose: 3, dta: 2, threshold: 10, pass: 95, local: true }).status, 'info', 'локальная — не решающая');
  assert.equal(gammaRow({ dose: 2, dta: 2, threshold: 10, pass: 80 }).status, 'info');
  assert.equal(gammaRow({ dose: 3, dta: 3, threshold: 10, pass: 99 }).status, 'info', '3 %/3 мм — не критерий MPPG 5.b');
  assert.equal(gammaRow({ dose: 3, dta: 2, threshold: 10, pass: 120 }).status, 'none');
});

test('камера в плане: % от предписанной дозы, 2 % в мишени и 3 % у органов риска, среднее в мишени ≤ 2 %', () => {
  const rows = [
    { label: 'PTV 1', region: 'rxLow', calc: 2.0, meas: 1.97 },
    { label: 'PTV 2', region: 'rxLow', calc: 2.0, meas: 1.965 },
    { label: 'спинной мозг', region: 'rxHigh', calc: 0.9, meas: 0.85 },
  ];
  const r = comparePlan('7.3', { rows, rx: 2 });
  near(r.rows[0].dev, 1.5, 1e-9, '(2,0 − 1,97)/2 = 1,5 %');
  near(r.rows[2].dev, 2.5, 1e-9, 'ОАР: (0,9 − 0,85)/2 = 2,5 % ≤ 3 %');
  assert.equal(r.status, 'pass');
  // среднее в мишени 1,9 % — в допуске; сдвигаем — каждая точка ≤ 2 %, а среднее > 2 % невозможно; проверим порог точки
  const out = comparePlan('7.3', { rows: [{ region: 'rxLow', calc: 2.0, meas: 1.95 }], rx: 2 });
  assert.equal(out.status, 'out', '2,5 % от предписанной в мишени');
  assert.ok(comparePlan('7.3', { rows, rx: '' }).error, 'без предписанной дозы');
  // γ вместе с камерой: решающая строка ниже 95 % — вне допуска
  assert.equal(comparePlan('7.3', { rows, rx: 2, gamma: [{ dose: 3, dta: 2, threshold: 10, pass: 94 }] }).status, 'out');
  assert.equal(comparePlan('7.4', { gamma: [{ dose: 3, dta: 2, threshold: 10, pass: 98 }] }).status, 'pass', 'только γ');
  assert.equal(comparePlan('7.4', { gamma: [{ dose: 2, dta: 2, local: true, threshold: 10, pass: 88 }] }).status, 'notol', 'только справочная γ — решает физик');
  // 7.5 — сквозная проверка: 5 % от предписанной, γ справочно
  assert.equal(comparePlan('7.5', { rows: [{ region: 'rxLow', calc: 2, meas: 1.92 }], rx: 2 }).status, 'pass');
  assert.equal(comparePlan('7.5', { rows: [{ region: 'rxLow', calc: 2, meas: 1.92 }], rx: 2, gamma: [{ dose: 3, dta: 2, threshold: 10, pass: 80 }] }).status, 'pass', 'у 7.5 γ не решает');
});

test('запись плана: своя на каждый план, реестр — худший из последних по планам, счёт планов', () => {
  const j = normalizeJournal({ ...newJournal(), machines: [{ id: 'm1', name: 'Versa HD', kind: 'linac', beams: [{ id: 'b6', name: '6 МВ', kind: 'photon', form: {} }] }] });
  const s = addTps(j, { product: 'monaco' });
  setTpsBeam(j, s.id, 'b6', true);
  const base = { tpsId: s.id, algId: s.algorithms[0].id, beamId: 'b6', test: '7.3', rx: 2, plan: { technique: 'vmat', device: 'Octavius 4D' } };
  assert.ok(recordTpsPlanCheck(j, { ...base, date: '2026-12-10', rows: [{ region: 'rxLow', calc: 2, meas: 1.99 }] }).error, 'без названия плана');
  const a = recordTpsPlanCheck(j, { ...base, date: '2026-12-10', plan: { ...base.plan, name: 'TG-119 голова-шея' }, rows: [{ region: 'rxLow', calc: 2, meas: 1.99 }], gamma: [{ dose: 3, dta: 2, threshold: 10, pass: 98.2, source: 'report' }, { dose: 2, dta: 2, local: true, threshold: 10, pass: 91 }] }, { today: '2026-12-16' });
  assert.ok(a.record, a.error);
  assert.equal(a.record.plan.key, 'tg-119 голова-шея');
  assert.equal(a.record.gamma.length, 2);
  assert.equal(a.record.gamma[0].status, 'pass');
  assert.equal(a.record.gamma[1].status, 'info');
  assert.equal(a.record.norm, 2);
  let cell = registry(j, s.id, s.algorithms[0].id).kinds[0].tests.find((t) => t.test.id === '7.3').cells[0];
  assert.equal(cell.status, 'pass');
  assert.equal(cell.plans, 1);
  assert.equal(cell.plansNeed, 2);
  // второй план другим днём, вне допуска — ячейка вне допуска, хотя последний день — только он
  const b = recordTpsPlanCheck(j, { ...base, date: '2026-12-12', plan: { name: 'TG-119 C-образная' }, gamma: [{ dose: 3, dta: 2, threshold: 10, pass: 93 }] }, { today: '2026-12-16' });
  assert.equal(b.record.summary.status, 'out');
  cell = registry(j, s.id, s.algorithms[0].id).kinds[0].tests.find((t) => t.test.id === '7.3').cells[0];
  assert.equal(cell.status, 'out');
  assert.equal(cell.plans, 2);
  assert.equal(plansDone(j.tpsChecks, '7.3'), 2);
  // повторная проверка первого плана — его последняя запись, второй всё ещё вне
  recordTpsPlanCheck(j, { ...base, date: '2026-12-14', plan: { name: 'TG-119 C-образная' }, gamma: [{ dose: 3, dta: 2, threshold: 10, pass: 97 }] }, { today: '2026-12-16' });
  cell = registry(j, s.id, s.algorithms[0].id).kinds[0].tests.find((t) => t.test.id === '7.3').cells[0];
  assert.equal(cell.status, 'pass', 'C-образная перепроверена и прошла');
  // только справочная γ без решения — ошибка; с решением и основанием — запись
  const info = { ...base, date: '2026-12-14', plan: { name: 'ЛОР 1' }, test: '7.4', gamma: [{ dose: 2, dta: 2, local: true, threshold: 10, pass: 85 }] };
  assert.ok(recordTpsPlanCheck(j, info, { today: '2026-12-16' }).error);
  assert.ok(recordTpsPlanCheck(j, { ...info, verdict: 'accept' }, { today: '2026-12-16' }).error, 'решение без основания');
  assert.ok(recordTpsPlanCheck(j, { ...info, verdict: 'accept', notes: 'области вне 2 %/2 мм — на краю поля, разобраны' }, { today: '2026-12-16' }).record);
  const n = normalizeJournal(JSON.parse(JSON.stringify(j)));
  assert.equal(n.tpsChecks.find((c) => c.plan?.name === 'TG-119 голова-шея').gamma[0].pass, 98.2, 'γ переживает файл журнала');
});

test('3D-γ: совпадение — 100 %, сдвиг и масштаб ловятся, медиана изм./расч. показывает уровень дозы', () => {
  const calc = grid(dome);
  // измерение — на своей сетке «от изоцентра» (как VeriSoft): изоцентр плана (4, −2, 2) мм — на узлах сетки расчёта
  const iso = [4, -2, 2];
  const meas = grid((x, y, z) => dome(x + iso[0], y + iso[1], z + iso[2]), { x0: -30, y0: -30, z0: -30, n: 31 });
  const same = gamma3d(meas, calc, { iso, stepMm: 0.5 });
  assert.ok(same.n > 1000);
  near(same.passPct, 100, 1e-9, 'то же распределение');
  near(same.ratio.median, 1, 1e-3);
  assert.equal(ratioNote(same), '');
  // без изоцентра (общая система пациента) — сдвиг на изоцентр, часть точек на краях не проходит
  const off = gamma3d(meas, calc, { frame: 'patient', stepMm: 0.5 });
  assert.ok(off.passPct < 100, `сдвиг ${off.passPct}`);
  // сдвиг в данных компенсируется сдвигом расчёта
  const meas2 = grid((x, y, z) => dome(x + iso[0] + 1.5, y + iso[1], z + iso[2]), { x0: -30, y0: -30, z0: -30, n: 31 });
  const bad = gamma3d(meas2, calc, { iso, dose: 2, dta: 1, stepMm: 0.5 });
  const fixed = gamma3d(meas2, calc, { iso, shift: [1.5, 0, 0], dose: 2, dta: 1, stepMm: 0.5 });
  assert.ok(bad.passPct < fixed.passPct, `${bad.passPct} < ${fixed.passPct}`);
  near(fixed.passPct, 100, 1e-6);
  // измерение на 5 % выше расчёта: медиана 1,05 и замечание об уровне дозы
  const hot = grid((x, y, z) => 1.05 * dome(x + iso[0], y + iso[1], z + iso[2]), { x0: -30, y0: -30, z0: -30, n: 31 });
  const h = gamma3d(hot, calc, { iso, stepMm: 0.5 });
  near(h.ratio.median, 1.05, 2e-3);
  assert.ok(h.passPct < 100);
  assert.match(ratioNote(h), /выше|above/);
  assert.ok(h.levels.length >= 3 && h.levels[0].pct === 30);
  // порог: доля точек над 10 % максимума измерения; нормировка по максимуму расчёта даёт другой допуск
  const hEval = gamma3d(hot, calc, { iso, norm: 'eval', stepMm: 0.5 });
  assert.equal(hEval.n, h.n, 'порог — от максимума измерения при любой нормировке');
  assert.ok(gammaSetup(hot, calc, { frame: 'iso', iso: [] }).error, 'нет изоцентра');
  assert.ok(gammaSetup(hot, calc, { dose: 0 }).error);
});
