// Синтетические DICOM RT Plan и RT Dose для тестов (Implicit VR Little Endian, без преамбулы): водный фантом, пучок
// сверху (HFS, гантри 0°), поле 10×10 см, РИП 90 см, 100 МЕ. Без данных пациентов и файлов производителей.
const pad = (b, vr) => (b.length % 2 ? [...b, vr === 'UI' ? 0 : 0x20] : b);
const str = (s, vr) => pad([...Buffer.from(String(s), 'latin1')], vr);
const u16 = (n) => [n & 255, (n >> 8) & 255];
const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const tagBytes = (t) => [...u16(parseInt(t.slice(0, 4), 16)), ...u16(parseInt(t.slice(4), 16))];

function encode(elements) {
  const out = [];
  for (const [tag, vr, value] of elements) {
    let body;
    if (vr === 'SQ') {
      body = [];
      for (const item of value) {
        const ib = encode(item);
        body.push(...tagBytes('FFFEE000'), ...u32(ib.length));
        for (const b of ib) body.push(b);
      }
    } else if (value instanceof Uint8Array) body = value;
    else if (vr === 'US') body = u16(value);
    else body = str(Array.isArray(value) ? value.join('\\') : value, vr);
    out.push(...tagBytes(tag), ...u32(body.length));
    for (let i = 0; i < body.length; i++) out.push(body[i]);
  }
  return out;
}

/** Модель поля 10×10 см: PDD с максимумом на 15 мм, профиль — сигмоида с краем 50 мм на глубине 100 мм. */
export const pddModel = (d) => (d < 15 ? 0.6 + 0.4 * (d / 15) : Math.exp(-0.005 * (d - 15)));
export const profModel = (x) => 1 / (1 + Math.exp((Math.abs(x) - 50) / 2.5)) + 0.02 * Math.exp(-Math.abs(x) / 80);
// изоцентр на глубине 10 см: поверхность на y = 0, изоцентр (0, 100, 0); доза в изоцентре 1 Гр на 100 МЕ
const D0 = 1 / (pddModel(100) * profModel(0) ** 2);
export const doseModel = (x, y, z) => D0 * pddModel(y) * profModel(x) * profModel(z);

/** Синтетический RT Dose; factor — масштаб дозы (пересчёт «другой версией» для планового контроля). */
export function rtDose(factor = 1) {
  const xs = [];
  const ys = [];
  const zs = [];
  for (let v = -100; v <= 100; v += 4) xs.push(v);
  for (let v = 0; v <= 240; v += 4) ys.push(v);
  for (let v = -100; v <= 100; v += 4) zs.push(v);
  const scale = 1e-5;
  const pix = new Uint8Array(xs.length * ys.length * zs.length * 4);
  const dv = new DataView(pix.buffer);
  let i = 0;
  for (const z of zs) for (const y of ys) for (const x of xs) dv.setUint32(4 * i++, Math.round((factor * doseModel(x, y, z)) / scale), true);
  return new Uint8Array(encode([
    ['00080016', 'UI', '1.2.840.10008.5.1.4.1.1.481.2'],
    ['00080060', 'CS', 'RTDOSE'],
    ['00200032', 'DS', [xs[0], ys[0], zs[0]]],
    ['00200037', 'DS', [1, 0, 0, 0, 1, 0]],
    ['00280008', 'IS', zs.length],
    ['00280010', 'US', ys.length],
    ['00280011', 'US', xs.length],
    ['00280030', 'DS', [4, 4]],
    ['00280100', 'US', 32],
    ['00280103', 'US', 0],
    ['30040002', 'CS', 'GY'],
    ['30040004', 'CS', 'PHYSICAL'],
    ['3004000A', 'CS', 'PLAN'],
    ['3004000C', 'DS', zs.map((z) => z - zs[0])],
    ['3004000E', 'DS', scale],
    ['300C0002', 'SQ', [[['00081155', 'UI', '1.2.826.0.1.3680043.2.1']]]],
    ['7FE00010', 'OW', pix],
  ]));
}

export function rtPlan() {
  return new Uint8Array(encode([
    ['00080016', 'UI', '1.2.840.10008.5.1.4.1.1.481.5'],
    ['00080018', 'UI', '1.2.826.0.1.3680043.2.1'],
    ['00080060', 'CS', 'RTPLAN'],
    ['300A0002', 'SH', 'QA 10x10'],
    ['300A0070', 'SQ', [[['300A0071', 'IS', 1], ['300A0078', 'IS', 1], ['300C0004', 'SQ', [[['300C0006', 'IS', 1], ['300A0084', 'DS', 1], ['300A0086', 'DS', 100]]]]]]],
    ['300A00B0', 'SQ', [[
      ['300A00B4', 'DS', 1000], ['300A00C0', 'IS', 1], ['300A00C2', 'LO', '10x10'], ['300A00C6', 'CS', 'PHOTON'], ['300A00D0', 'IS', 0],
      ['300A0111', 'SQ', [[['300A0114', 'DS', 6], ['300A011A', 'SQ', [[['300A00B8', 'CS', 'ASYMX'], ['300A011C', 'DS', [-50, 50]]], [['300A00B8', 'CS', 'ASYMY'], ['300A011C', 'DS', [-50, 50]]]]], ['300A011E', 'DS', 0], ['300A0120', 'DS', 0], ['300A0122', 'DS', 0], ['300A012C', 'DS', [0, 100, 0]], ['300A0130', 'DS', 900]]]],
    ]]],
    ['300A0180', 'SQ', [[['00185100', 'CS', 'HFS']]]],
  ]));
}

/** Измеренная PDD (две колонки «глубина, мм; %») — та же модель, масштаб factor. */
export function pddTable(factor = 1) {
  const lines = [];
  for (let d = 0; d <= 230; d += 2) lines.push(`${d}\t${(100 * pddModel(d) * factor).toFixed(3)}`);
  return lines.join('\n');
}
