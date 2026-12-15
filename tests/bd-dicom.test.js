// «Данные пучка / Валидация TPS»: чтение DICOM RT Dose и RT Plan (PS3.5, PS3.10, PS3.3 C.8.8.3 и C.8.8.14),
// DoseGridScaling, GridFrameOffsetVector, трилинейная интерполяция, точка вне сетки, геометрия пучка.
// Файлы собираются прямо в тесте (синтетические, без данных пациентов и без файлов производителей).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDicom, readRtDose, readRtPlan, doseAt, beamGeometry, sampleCurve, fieldFromJaws, get, TS_EXPLICIT_LE } from '../src/core/bd-dicom.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);

// --- минимальный кодировщик DICOM для тестов ---
const LONG = new Set(['OB', 'OW', 'SQ', 'UN', 'UT']);
const pad = (bytes, vr) => (bytes.length % 2 ? [...bytes, vr === 'UI' || vr === 'OB' ? 0 : 0x20] : bytes);
const str = (s, vr) => pad([...Buffer.from(String(s), 'latin1')], vr);
function u16(n) { return [n & 255, (n >> 8) & 255]; }
function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
function tagBytes(tag) { const g = parseInt(tag.slice(0, 4), 16); const e = parseInt(tag.slice(4), 16); return [...u16(g), ...u16(e)]; }

/** el(tag, vr, value): value — строка, число, массив чисел (через «\»), Uint8Array или массив наборов (SQ). */
function encode(elements, explicit, undefinedSeq = false) {
  const out = [];
  for (const [tag, vr, value] of elements) {
    let body;
    if (vr === 'SQ') {
      body = [];
      for (const item of value) {
        const ib = encode(item, explicit, undefinedSeq);
        if (undefinedSeq) body.push(...tagBytes('FFFEE000'), ...u32(0xffffffff), ...ib, ...tagBytes('FFFEE00D'), ...u32(0));
        else body.push(...tagBytes('FFFEE000'), ...u32(ib.length), ...ib);
      }
      if (undefinedSeq) body.push(...tagBytes('FFFEE0DD'), ...u32(0));
    } else if (value instanceof Uint8Array) body = [...value];
    else if (vr === 'US') body = (Array.isArray(value) ? value : [value]).flatMap(u16);
    else body = str(Array.isArray(value) ? value.join('\\') : value, vr);
    const len = vr === 'SQ' && undefinedSeq ? 0xffffffff : body.length;
    out.push(...tagBytes(tag));
    if (explicit) {
      out.push(...Buffer.from(vr, 'latin1'));
      if (LONG.has(vr)) out.push(0, 0, ...u32(len));
      else out.push(...u16(len));
    } else out.push(...u32(len));
    out.push(...body);
  }
  return out;
}

function file(elements, { explicit = false, preamble = false, undefinedSeq = false } = {}) {
  const ds = encode(elements, explicit, undefinedSeq);
  if (!preamble) return new Uint8Array(ds);
  const meta = encode([['00020010', 'UI', explicit ? TS_EXPLICIT_LE : '1.2.840.10008.1.2']], true);
  const ul = [...tagBytes('00020000'), ...Buffer.from('UL'), ...u16(4), ...u32(meta.length)]; // (0002,0000) UL
  return new Uint8Array([...new Array(128).fill(0), ...Buffer.from('DICM'), ...ul, ...meta, ...ds]);
}

// линейная функция — трилинейная интерполяция воспроизводит её точно
const F = (x, y, z) => 2 * x - 3 * y + 0.5 * z + 1000;
const X0 = -4;
const Y0 = -10;
const Z = [-6, -3, 0, 5]; // неравномерный шаг кадров
const COLS = 5;
const ROWS = 4;
const DX = 2; // между столбцами
const DY = 3; // между строками
const SCALE = 0.02; // значения ≈ 1000 / 0,02 = 50 000 помещаются в 16 бит

function doseElements({ relative = true, refBeam = 7 } = {}) {
  const pix = new Uint8Array(COLS * ROWS * Z.length * 2);
  const dv = new DataView(pix.buffer);
  let i = 0;
  for (const z of Z) for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) dv.setUint16(2 * i++, Math.round(F(X0 + c * DX, Y0 + r * DY, z) / SCALE), true);
  return [
    ['00080016', 'UI', '1.2.840.10008.5.1.4.1.1.481.2'],
    ['00080060', 'CS', 'RTDOSE'],
    ['00200032', 'DS', [X0, Y0, Z[0]]],
    ['00200037', 'DS', [1, 0, 0, 0, 1, 0]],
    ['00280008', 'IS', Z.length],
    ['00280010', 'US', ROWS],
    ['00280011', 'US', COLS],
    ['00280030', 'DS', [DY, DX]],
    ['00280100', 'US', 16],
    ['00280103', 'US', 0],
    ['30040002', 'CS', 'GY'],
    ['30040004', 'CS', 'PHYSICAL'],
    ['3004000A', 'CS', 'BEAM'],
    ['3004000C', 'DS', relative ? Z.map((z) => z - Z[0]) : Z],
    ['3004000E', 'DS', SCALE],
    ['300C0002', 'SQ', [[['00081155', 'UI', '1.2.3'], ['300C0020', 'SQ', [[['300C0004', 'SQ', [[['300C0006', 'IS', refBeam]]]], ['300C0022', 'IS', 1]]]]]]],
    ['7FE00010', 'OW', pix],
  ];
}

for (const variant of [
  { name: 'Implicit VR без преамбулы (как в учебных файлах)', opts: {} },
  { name: 'Explicit VR с преамбулой и группой 0002', opts: { explicit: true, preamble: true } },
  { name: 'Implicit VR, последовательности неопределённой длины', opts: { undefinedSeq: true } },
]) {
  test(`RT Dose: ${variant.name}`, () => {
    const g = readRtDose(parseDicom(file(doseElements(), variant.opts)));
    assert.equal(g.error, undefined);
    assert.equal(g.units, 'GY');
    assert.equal(g.beamNumber, 7);
    assert.deepEqual(g.x, [-4, -2, 0, 2, 4]);
    assert.deepEqual(g.y, [-10, -7, -4, -1]);
    assert.deepEqual(g.z, Z);
    // узел: значение пикселя × DoseGridScaling
    near(doseAt(g, 0, -7, 0).value, F(0, -7, 0), 1e-9);
    // между узлами по трём осям — точно для линейной функции; неравномерный шаг z учитывается
    for (const [x, y, z] of [[1.3, -8.2, -4.4], [-3.9, -1.5, 4.9], [0, -4, 2.5]]) near(doseAt(g, x, y, z).value, F(x, y, z), 1e-9);
  });
}

test('RT Dose: абсолютная форма GridFrameOffsetVector (первый элемент ≠ 0)', () => {
  const g = readRtDose(parseDicom(file(doseElements({ relative: false }))));
  assert.deepEqual(g.z, Z);
});

test('точка вне сетки: NaN с признаком outside, а не ноль', () => {
  const g = readRtDose(parseDicom(file(doseElements())));
  for (const p of [[5, -4, 0], [0, -11, 0], [0, -4, 6]]) {
    const d = doseAt(g, ...p);
    assert.equal(d.outside, true);
    assert.ok(Number.isNaN(d.value));
  }
  const edge = doseAt(g, 4, -1, 5); // угол сетки — ещё внутри
  assert.equal(edge.outside, false);
});

test('RT Dose: ошибки — не тот файл, наклонная сетка, нет DoseGridScaling', () => {
  const notDose = doseElements().map((e) => (e[0] === '00080060' ? ['00080060', 'CS', 'RTPLAN'] : e)).filter((e) => e[0] !== '00080016');
  assert.ok(readRtDose(parseDicom(file(notDose))).error);
  const tilted = doseElements().map((e) => (e[0] === '00200037' ? ['00200037', 'DS', [1, 0, 0, 0, 0, 1]] : e));
  assert.match(readRtDose(parseDicom(file(tilted))).error, /аксиальн/);
  // DoseGridScaling — тип 1C, обязателен при наличии Pixel Data (C.8.8.3): без него доза не определена
  const noScale = doseElements().filter((e) => e[0] !== '3004000E');
  assert.match(readRtDose(parseDicom(file(noScale))).error, /DoseGridScaling/);
});

function planElements(gantry = 0) {
  const cp = [
    ['300A0114', 'DS', 10],
    ['300A011A', 'SQ', [[['300A00B8', 'CS', 'ASYMX'], ['300A011C', 'DS', [-50, 50]]], [['300A00B8', 'CS', 'ASYMY'], ['300A011C', 'DS', [-50, 50]]]]],
    ['300A011E', 'DS', gantry],
    ['300A0120', 'DS', 0],
    ['300A0122', 'DS', 0],
    ['300A012C', 'DS', [0, -100, 0]],
    ['300A0130', 'DS', 900],
  ];
  return [
    ['00080016', 'UI', '1.2.840.10008.5.1.4.1.1.481.5'],
    ['00080060', 'CS', 'RTPLAN'],
    ['300A0002', 'SH', 'TEST'],
    ['300A0070', 'SQ', [[['300A0071', 'IS', 1], ['300C0004', 'SQ', [[['300A0084', 'DS', 0.876], ['300A0086', 'DS', 100], ['300C0006', 'IS', 7]]]]]]],
    ['300A00B0', 'SQ', [[['300A00B4', 'DS', 1000], ['300A00C0', 'IS', 7], ['300A00C2', 'LO', '10x10'], ['300A00C6', 'CS', 'PHOTON'], ['300A0111', 'SQ', [cp]]]]],
    ['300A0180', 'SQ', [[['00185100', 'CS', 'HFS']]]],
  ];
}

test('RT Plan: пучок, MU, шторки, SSD, изоцентр; геометрия HFS, гантри 0°', () => {
  const plan = readRtPlan(parseDicom(file(planElements(), { undefinedSeq: true })));
  assert.equal(plan.label, 'TEST');
  assert.equal(plan.patientPosition, 'HFS');
  const b = plan.beams[0];
  assert.equal(b.number, 7);
  assert.equal(b.radiation, 'PHOTON');
  assert.equal(b.mu, 100);
  near(b.beamDose, 0.876, 1e-12);
  assert.deepEqual(fieldFromJaws(b), [10, 10]);
  const geo = beamGeometry(b, plan.patientPosition);
  assert.deepEqual(geo.surface, [0, -200, 0]); // изоцентр − (SAD − SSD) по оси пучка (+y)
  assert.deepEqual(geo.toPatient(30, -20, 100), [30, -100, -20]); // IEC X → x, Y → z, глубина → +y
});

test('геометрия: неподдерживаемые гантри, стол и положение пациента дают ошибку', () => {
  const plan = readRtPlan(parseDicom(file(planElements(90))));
  assert.match(beamGeometry(plan.beams[0], 'HFS').error, /гантри/);
  assert.match(beamGeometry({ ...plan.beams[0], gantry: 0, couch: 10 }, 'HFS').error, /стол/);
  assert.match(beamGeometry({ ...plan.beams[0], gantry: 0 }, 'FFS').error, /HFS/);
});

test('sampleCurve: PDD и профили по сетке с геометрией пучка', () => {
  // сетка, где «глубина» идёт по +y от поверхности y = −10
  const g = readRtDose(parseDicom(file(doseElements())));
  const geo = beamGeometry({ gantry: 0, couch: 0, iso: [0, 0, 0], ssd: 990, sad: 1000 }, 'HFS');
  assert.deepEqual(geo.surface, [0, -10, 0]);
  const pdd = sampleCurve(g, geo, { kind: 'pdd', positions: [0, 4.5, 9, 20] });
  near(pdd[1].y, F(0, -5.5, 0), 2 * SCALE);
  assert.equal(pdd[3].outside, true);
  const px = sampleCurve(g, geo, { kind: 'x', positions: [-3, 3], depthMm: 6 });
  near(px[0].y, F(-3, -4, 0), 2 * SCALE);
  const py = sampleCurve(g, geo, { kind: 'y', positions: [-5, 4], depthMm: 6 });
  near(py[1].y, F(0, -4, 4), 2 * SCALE);
});

test('синтаксис со сжатием отклоняется явно', () => {
  const meta = encode([['00020010', 'UI', '1.2.840.10008.1.2.4.70']], true);
  const bytes = new Uint8Array([...new Array(128).fill(0), ...Buffer.from('DICM'), ...meta]);
  assert.throws(() => parseDicom(bytes), /не поддерживается/);
  assert.equal(get({}, 'Rows'), undefined);
});
