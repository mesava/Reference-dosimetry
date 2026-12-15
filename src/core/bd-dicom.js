// Чтение DICOM RT Plan и RT Dose, геометрия пучка и трилинейная интерполяция дозы. С 0.93.0 — в разделе «Система
// планирования» (core/tps-curves.js): кривые расчёта СП для сравнения с измерением и доза на МЕ для тестов 5.1 и 8.1.
//
// Код написан с нуля по открытому стандарту DICOM (NEMA PS3, 2024):
//  • PS3.10, разд. 7.1 — файл: 128 байт преамбулы, «DICM», группа 0002 в Explicit VR Little Endian;
//    встречаются и файлы без преамбулы и без группы 0002 (набор данных сразу с начала файла) — их тоже читаем;
//  • PS3.5, разд. 7.1.2–7.1.3 — элементы с явным и неявным VR, разд. 7.5 — последовательности и элементы
//    (FFFE,E000 / E00D / E0DD), неопределённая длина 0xFFFFFFFF;
//  • PS3.6 — словарь тегов (только те, что нужны ниже);
//  • PS3.3, C.8.8.3 (RT Dose): доза = значение пикселя × DoseGridScaling (3004,000E), единицы — DoseUnits (GY/RELATIVE);
//    положение кадров — GridFrameOffsetVector (3004,000C): если первый элемент равен 0, смещения считаются от
//    ImagePositionPatient (относительная форма), иначе это абсолютные координаты z (C.8.8.3.2);
//  • PS3.3, C.7.6.2.1.1 — ImagePositionPatient — центр первого пикселя, ImageOrientationPatient — направляющие косинусы
//    строки и столбца; PixelSpacing = [между строками, между столбцами];
//  • PS3.3, C.8.8.14 (RT Beams) — пучки, контрольные точки, IsocenterPosition, SSD, шторки, аппликатор;
//    C.8.8.13 — Fraction Group: BeamMeterset (MU) и BeamDose;
//  • PS3.3, C.7.6.30 / разд. C.8.8.25.6 — система координат пациента (LPS: +x влево, +y кзади, +z к голове)
//    и связь с системой IEC 61217 при положении HFS.
//
// Ограничения MVP (сообщаются явно, а не обходятся молча):
//  • только Little Endian без сжатия (1.2.840.10008.1.2 и 1.2.840.10008.1.2.1);
//  • только аксиальная сетка дозы (ImageOrientationPatient = 1,0,0,0,1,0);
//  • пересчёт координат измерений — только HFS, угол стола 0°, угол гантри 0° (пучок сверху вниз).
// За пределами сетки доза НЕ подставляется нулём: возвращается NaN с признаком «вне сетки» (в отличие от
// внутренней процедуры MCU, которая, по описанию в ТЗ, отдаёт 0 — это маскирует ошибку геометрии).

import { L } from './i18n.js';

// --- словарь тегов (PS3.6): тег → [VR, имя] — только нужные модулю ---
const DICT = {
  '00020010': ['UI', 'TransferSyntaxUID'],
  '00080016': ['UI', 'SOPClassUID'],
  '00080018': ['UI', 'SOPInstanceUID'],
  '00080060': ['CS', 'Modality'],
  '00080070': ['LO', 'Manufacturer'],
  '00081090': ['LO', 'ManufacturerModelName'],
  '00081150': ['UI', 'ReferencedSOPClassUID'],
  '00081155': ['UI', 'ReferencedSOPInstanceUID'],
  '00181020': ['LO', 'SoftwareVersions'],
  '00185100': ['CS', 'PatientPosition'],
  '00200032': ['DS', 'ImagePositionPatient'],
  '00200037': ['DS', 'ImageOrientationPatient'],
  '00280002': ['US', 'SamplesPerPixel'],
  '00280008': ['IS', 'NumberOfFrames'],
  '00280010': ['US', 'Rows'],
  '00280011': ['US', 'Columns'],
  '00280030': ['DS', 'PixelSpacing'],
  '00280100': ['US', 'BitsAllocated'],
  '00280101': ['US', 'BitsStored'],
  '00280103': ['US', 'PixelRepresentation'],
  '30040002': ['CS', 'DoseUnits'],
  '30040004': ['CS', 'DoseType'],
  '3004000A': ['CS', 'DoseSummationType'],
  '3004000C': ['DS', 'GridFrameOffsetVector'],
  '3004000E': ['DS', 'DoseGridScaling'],
  '300A0002': ['SH', 'RTPlanLabel'],
  '300A0003': ['LO', 'RTPlanName'],
  '300A0070': ['SQ', 'FractionGroupSequence'],
  '300A0071': ['IS', 'FractionGroupNumber'],
  '300A0078': ['IS', 'NumberOfFractionsPlanned'],
  '300A0084': ['DS', 'BeamDose'],
  '300A0086': ['DS', 'BeamMeterset'],
  '300A00B0': ['SQ', 'BeamSequence'],
  '300A00B3': ['CS', 'PrimaryDosimeterUnit'],
  '300A00B4': ['DS', 'SourceAxisDistance'],
  '300A00B6': ['SQ', 'BeamLimitingDeviceSequence'],
  '300A00B8': ['CS', 'RTBeamLimitingDeviceType'],
  '300A00C0': ['IS', 'BeamNumber'],
  '300A00C2': ['LO', 'BeamName'],
  '300A00C4': ['CS', 'BeamType'],
  '300A00C6': ['CS', 'RadiationType'],
  '300A00CE': ['CS', 'TreatmentDeliveryType'],
  '300A00D0': ['IS', 'NumberOfWedges'],
  '300A00D1': ['SQ', 'WedgeSequence'],
  '300A00D5': ['IS', 'WedgeAngle'],
  '300A0107': ['SQ', 'ApplicatorSequence'],
  '300A0108': ['SH', 'ApplicatorID'],
  '300A0111': ['SQ', 'ControlPointSequence'],
  '300A0114': ['DS', 'NominalBeamEnergy'],
  '300A011A': ['SQ', 'BeamLimitingDevicePositionSequence'],
  '300A011C': ['DS', 'LeafJawPositions'],
  '300A011E': ['DS', 'GantryAngle'],
  '300A0120': ['DS', 'BeamLimitingDeviceAngle'],
  '300A0122': ['DS', 'PatientSupportAngle'],
  '300A012C': ['DS', 'IsocenterPosition'],
  '300A0130': ['DS', 'SourceToSurfaceDistance'],
  '300A0180': ['SQ', 'PatientSetupSequence'],
  '300C0002': ['SQ', 'ReferencedRTPlanSequence'],
  '300C0004': ['SQ', 'ReferencedBeamSequence'],
  '300C0006': ['IS', 'ReferencedBeamNumber'],
  '300C0020': ['SQ', 'ReferencedFractionGroupSequence'],
  '300C0022': ['IS', 'ReferencedFractionGroupNumber'],
  '30020050': ['SQ', 'PrimaryFluenceModeSequence'],
  '30020051': ['CS', 'FluenceMode'],
  '30020052': ['SH', 'FluenceModeID'],
  '7FE00010': ['OW', 'PixelData'],
};
const NAME_TO_TAG = Object.fromEntries(Object.entries(DICT).map(([t, [, n]]) => [n, t]));

const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
const ALL_VR = new Set(['AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FL', 'FD', 'IS', 'LO', 'LT', 'PN', 'SH', 'SL', 'SS', 'ST', 'TM', 'UI', 'UL', 'US', ...LONG_VR]);
const UNDEF = 0xffffffff;

export const TS_IMPLICIT_LE = '1.2.840.10008.1.2';
export const TS_EXPLICIT_LE = '1.2.840.10008.1.2.1';
export const SOP_RTDOSE = '1.2.840.10008.5.1.4.1.1.481.2';
export const SOP_RTPLAN = '1.2.840.10008.5.1.4.1.1.481.5';

class DicomError extends Error {}

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

function looksExplicit(view, pos) {
  if (pos + 6 > view.byteLength) return false;
  const vr = String.fromCharCode(view.getUint8(pos + 4), view.getUint8(pos + 5));
  return ALL_VR.has(vr);
}

/**
 * Разбор байтов DICOM в простой набор: { TagHex: { vr, bytes|items } }.
 * Значения не декодируются заранее: это делает get().
 */
export function parseDicom(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = 0;
  let preamble = false;
  if (u8.byteLength >= 132 && String.fromCharCode(u8[128], u8[129], u8[130], u8[131]) === 'DICM') {
    pos = 132;
    preamble = true;
  }
  const meta = {};
  // группа 0002 — всегда Explicit VR LE (PS3.10, 7.1)
  while (pos + 8 <= u8.byteLength && view.getUint16(pos, true) === 0x0002) {
    pos = readElement(view, u8, pos, true, meta);
  }
  let ts = meta['00020010'] ? decodeString(meta['00020010'].bytes) : null;
  if (!ts) ts = looksExplicit(view, pos) ? TS_EXPLICIT_LE : TS_IMPLICIT_LE;
  if (ts !== TS_IMPLICIT_LE && ts !== TS_EXPLICIT_LE) {
    throw new DicomError(L(`синтаксис передачи ${ts} не поддерживается (нужен Little Endian без сжатия)`, `transfer syntax ${ts} is not supported (uncompressed Little Endian required)`));
  }
  const explicit = ts === TS_EXPLICIT_LE;
  const ds = {};
  while (pos + 8 <= u8.byteLength) pos = readElement(view, u8, pos, explicit, ds);
  return { ds, meta, transferSyntax: ts, preamble };
}

function readHeader(view, pos, explicit) {
  const group = view.getUint16(pos, true);
  const elem = view.getUint16(pos + 2, true);
  const tag = hex4(group) + hex4(elem);
  if (group === 0xfffe) return { tag, vr: null, len: view.getUint32(pos + 4, true), next: pos + 8 };
  if (explicit) {
    const vr = String.fromCharCode(view.getUint8(pos + 4), view.getUint8(pos + 5));
    if (!ALL_VR.has(vr)) throw new DicomError(L(`неизвестный VR «${vr}» у тега ${tag}`, `unknown VR "${vr}" for tag ${tag}`));
    if (LONG_VR.has(vr)) return { tag, vr, len: view.getUint32(pos + 8, true), next: pos + 12 };
    return { tag, vr, len: view.getUint16(pos + 6, true), next: pos + 8 };
  }
  const len = view.getUint32(pos + 4, true);
  const known = DICT[tag]?.[0];
  return { tag, vr: len === UNDEF ? 'SQ' : known ?? 'UN', len, next: pos + 8 };
}

function readElement(view, u8, pos, explicit, out) {
  const h = readHeader(view, pos, explicit);
  // в Explicit VR элемент UN неопределённой длины кодируется как SQ в Implicit VR (PS3.5, 6.2.2)
  if (h.vr === 'SQ' || (h.vr === 'UN' && h.len === UNDEF)) {
    const { items, end } = readSequence(view, u8, h.next, h.len, h.vr === 'UN' ? false : explicit);
    out[h.tag] = { vr: 'SQ', items };
    return end;
  }
  if (h.len === UNDEF) {
    throw new DicomError(L(`тег ${h.tag}: неопределённая длина (сжатые пиксели) не поддерживается`, `tag ${h.tag}: undefined length (compressed pixels) is not supported`));
  }
  if (h.next + h.len > u8.byteLength) throw new DicomError(L(`тег ${h.tag}: файл обрывается`, `tag ${h.tag}: file is truncated`));
  out[h.tag] = { vr: h.vr, bytes: u8.subarray(h.next, h.next + h.len) };
  return h.next + h.len;
}

function readSequence(view, u8, start, len, explicit) {
  const items = [];
  let pos = start;
  const limit = len === UNDEF ? u8.byteLength : start + len;
  while (pos + 8 <= limit) {
    const h = readHeader(view, pos, explicit);
    if (h.tag === 'FFFEE0DD') return { items, end: h.next }; // конец последовательности
    if (h.tag !== 'FFFEE000') throw new DicomError(L(`ожидался элемент последовательности, найден ${h.tag}`, `sequence item expected, found ${h.tag}`));
    const item = {};
    let p = h.next;
    if (h.len === UNDEF) {
      for (;;) {
        if (p + 8 > u8.byteLength) throw new DicomError(L('последовательность обрывается', 'sequence is truncated'));
        if (view.getUint16(p, true) === 0xfffe && view.getUint16(p + 2, true) === 0xe00d) {
          p += 8;
          break;
        }
        p = readElement(view, u8, p, explicit, item);
      }
    } else {
      const end = h.next + h.len;
      while (p < end) p = readElement(view, u8, p, explicit, item);
      p = end;
    }
    items.push(item);
    pos = p;
  }
  return { items, end: len === UNDEF ? pos : limit };
}

function decodeString(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s.replace(/[\0 ]+$/, '').replace(/^ +/, '');
}

/** Значение элемента: строки, числа (DS/IS/US/…), массивы через «\». Для SQ — массив наборов. */
export function get(ds, name) {
  const tag = NAME_TO_TAG[name] ?? name;
  const el = ds?.[tag];
  if (!el) return undefined;
  if (el.vr === 'SQ') return el.items;
  const vr = el.vr === 'UN' ? DICT[tag]?.[0] ?? 'UN' : el.vr;
  const b = el.bytes;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const many = (size, fn) => {
    const r = [];
    for (let i = 0; i + size <= b.length; i += size) r.push(fn(i));
    return r.length === 1 ? r[0] : r;
  };
  switch (vr) {
    case 'US': return many(2, (i) => dv.getUint16(i, true));
    case 'SS': return many(2, (i) => dv.getInt16(i, true));
    case 'UL': return many(4, (i) => dv.getUint32(i, true));
    case 'SL': return many(4, (i) => dv.getInt32(i, true));
    case 'FL': return many(4, (i) => dv.getFloat32(i, true));
    case 'FD': return many(8, (i) => dv.getFloat64(i, true));
    case 'DS':
    case 'IS': {
      const parts = decodeString(b).split('\\').map((s) => Number(s.trim()));
      return parts.length === 1 ? parts[0] : parts;
    }
    case 'OB':
    case 'OW':
    case 'UN':
      return b;
    default: {
      const s = decodeString(b);
      return s.includes('\\') ? s.split('\\') : s;
    }
  }
}

const arr = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const str = (v) => (v === undefined ? '' : Array.isArray(v) ? v.join('\\') : String(v)).trim();

/**
 * Кто рассчитал файл (PS3.3, C.7.5.1 General Equipment): производитель, программа и её версия. Алгоритм расчёта
 * в RT Plan и RT Dose стандартом не предусмотрен — его указывает физик (с 0.93.1).
 */
function producer(ds) {
  return { manufacturer: str(get(ds, 'Manufacturer')), model: str(get(ds, 'ManufacturerModelName')), software: str(get(ds, 'SoftwareVersions')) };
}

// ---------------------------------------------------------------------------------------------------------------
// RT Dose

/**
 * Сетка дозы из RT Dose. Координаты — мм в системе пациента (LPS), доза — в единицах DoseUnits (обычно Гр).
 * Возвращает { error } при неподдерживаемом содержимом.
 */
export function readRtDose(parsed) {
  const ds = parsed.ds ?? parsed;
  const sop = get(ds, 'SOPClassUID');
  const modality = get(ds, 'Modality');
  if (modality !== 'RTDOSE' && sop !== SOP_RTDOSE) return { error: L('файл не является RT Dose', 'the file is not an RT Dose') };
  const rows = get(ds, 'Rows');
  const cols = get(ds, 'Columns');
  const frames = Number(get(ds, 'NumberOfFrames') ?? 1);
  const spacing = arr(get(ds, 'PixelSpacing'));
  const ipp = arr(get(ds, 'ImagePositionPatient'));
  const iop = arr(get(ds, 'ImageOrientationPatient'));
  const offsets = arr(get(ds, 'GridFrameOffsetVector'));
  const scaling = Number(get(ds, 'DoseGridScaling')); // тип 1C: обязателен при Pixel Data (C.8.8.3)
  const bits = get(ds, 'BitsAllocated');
  const signed = get(ds, 'PixelRepresentation') === 1;
  const pix = get(ds, 'PixelData');
  if (!(rows > 0 && cols > 0 && frames > 0) || spacing.length !== 2 || ipp.length !== 3) return { error: L('в RT Dose нет размеров или положения сетки', 'RT Dose lacks grid size or position') };
  const axial = iop.length === 6 && [1, 0, 0, 0, 1, 0].every((v, i) => Math.abs(iop[i] - v) < 1e-6);
  if (!axial) return { error: L('поддерживается только аксиальная сетка дозы (ImageOrientationPatient = 1\\0\\0\\0\\1\\0)', 'only an axial dose grid is supported (ImageOrientationPatient = 1\\0\\0\\0\\1\\0)') };
  if (frames > 1 && offsets.length !== frames) return { error: L('длина GridFrameOffsetVector не совпадает с числом кадров', 'GridFrameOffsetVector length differs from the number of frames') };
  if (!(scaling > 0)) return { error: L('DoseGridScaling отсутствует или не положителен', 'DoseGridScaling is missing or not positive') };
  if (bits !== 16 && bits !== 32) return { error: L(`BitsAllocated = ${bits} не поддерживается`, `BitsAllocated = ${bits} is not supported`) };
  const n = rows * cols * frames;
  if (!pix || pix.length < n * (bits / 8)) return { error: L('пиксельных данных меньше, чем требует сетка', 'pixel data shorter than the grid requires') };
  // значения храним как есть (без копии в float): доза = raw × DoseGridScaling считается при чтении, в double
  const aligned = pix.byteOffset % (bits / 8) === 0 ? pix : pix.slice();
  const Raw = bits === 16 ? (signed ? Int16Array : Uint16Array) : signed ? Int32Array : Uint32Array;
  const raw = new Raw(aligned.buffer, aligned.byteOffset, n);
  const x = Array.from({ length: cols }, (_, i) => ipp[0] + i * spacing[1]);
  const y = Array.from({ length: rows }, (_, j) => ipp[1] + j * spacing[0]);
  // C.8.8.3.2: относительная форма — первый элемент 0; иначе — абсолютные z
  const zOff = frames === 1 ? [0] : offsets;
  const relative = zOff[0] === 0;
  const z = zOff.map((o) => (relative ? ipp[2] + o : o));
  for (let k = 1; k < z.length; k++) if (!(z[k] > z[k - 1])) return { error: L('кадры дозы должны идти по возрастанию z', 'dose frames must be in increasing z') };
  const refPlan = get(ds, 'ReferencedRTPlanSequence')?.[0];
  const refBeam = get(get(get(refPlan, 'ReferencedFractionGroupSequence')?.[0], 'ReferencedBeamSequence')?.[0], 'ReferencedBeamNumber');
  return {
    x, y, z, raw, rows, cols, frames,
    units: get(ds, 'DoseUnits') ?? '',
    doseType: get(ds, 'DoseType') ?? '',
    summation: get(ds, 'DoseSummationType') ?? '',
    scaling,
    planUid: refPlan ? get(refPlan, 'ReferencedSOPInstanceUID') : undefined,
    beamNumber: refBeam === undefined ? undefined : Number(refBeam),
    // идентификатор расчёта: один RT Dose — один алгоритм (проверка в core/tps-curves.js, с 0.93.1)
    uid: str(get(ds, 'SOPInstanceUID')),
    ...producer(ds),
  };
}

/** Индекс i и доля t такие, что a[i] ≤ v ≤ a[i+1] (a по возрастанию); null — вне [a0, aN]. */
function bracket(a, v, eps = 1e-9) {
  const n = a.length;
  if (n === 1) return Math.abs(v - a[0]) <= eps ? { i: 0, t: 0, single: true } : null;
  if (v < a[0] - eps || v > a[n - 1] + eps) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= v) lo = mid;
    else hi = mid;
  }
  const t = Math.min(1, Math.max(0, (v - a[lo]) / (a[hi] - a[lo])));
  return { i: lo, t };
}

/**
 * Доза в точке (x, y, z), мм LPS: трилинейная интерполяция по восьми соседним узлам.
 * Вне сетки — { value: NaN, outside: true }.
 */
export function doseAt(grid, x, y, z) {
  const bx = bracket(grid.x, x);
  const by = bracket(grid.y, y);
  const bz = bracket(grid.z, z);
  if (!bx || !by || !bz) return { value: NaN, outside: true };
  const { rows, cols, raw, scaling } = grid;
  const at = (k, j, i) => raw[(k * rows + j) * cols + i];
  const i1 = bx.single ? bx.i : bx.i + 1;
  const j1 = by.single ? by.i : by.i + 1;
  const k1 = bz.single ? bz.i : bz.i + 1;
  const { t: tx } = bx;
  const { t: ty } = by;
  const { t: tz } = bz;
  const c00 = at(bz.i, by.i, bx.i) * (1 - tx) + at(bz.i, by.i, i1) * tx;
  const c10 = at(bz.i, j1, bx.i) * (1 - tx) + at(bz.i, j1, i1) * tx;
  const c01 = at(k1, by.i, bx.i) * (1 - tx) + at(k1, by.i, i1) * tx;
  const c11 = at(k1, j1, bx.i) * (1 - tx) + at(k1, j1, i1) * tx;
  const c0 = c00 * (1 - ty) + c10 * ty;
  const c1 = c01 * (1 - ty) + c11 * ty;
  return { value: (c0 * (1 - tz) + c1 * tz) * scaling, outside: false };
}

// ---------------------------------------------------------------------------------------------------------------
// RT Plan

/** Пучки плана: номер, имя, тип излучения, энергия, углы, изоцентр, SSD, SAD, шторки (мм), аппликатор, MU. */
export function readRtPlan(parsed) {
  const ds = parsed.ds ?? parsed;
  const modality = get(ds, 'Modality');
  if (modality !== 'RTPLAN' && get(ds, 'SOPClassUID') !== SOP_RTPLAN) return { error: L('файл не является RT Plan', 'the file is not an RT Plan') };
  const setup = get(ds, 'PatientSetupSequence')?.[0];
  const patientPosition = setup ? get(setup, 'PatientPosition') : undefined;
  const fg = get(ds, 'FractionGroupSequence')?.[0];
  const meters = new Map();
  for (const rb of get(fg, 'ReferencedBeamSequence') ?? []) {
    meters.set(Number(get(rb, 'ReferencedBeamNumber')), { mu: get(rb, 'BeamMeterset'), beamDose: get(rb, 'BeamDose') });
  }
  const beams = (get(ds, 'BeamSequence') ?? []).map((b) => {
    const cp = get(b, 'ControlPointSequence')?.[0];
    const jaws = {};
    for (const d of get(cp, 'BeamLimitingDevicePositionSequence') ?? []) {
      const type = get(d, 'RTBeamLimitingDeviceType');
      const pos = arr(get(d, 'LeafJawPositions'));
      if (/^(ASYM)?[XY]$/.test(type)) jaws[type.replace('ASYM', '')] = pos;
    }
    const fluence = get(get(b, 'PrimaryFluenceModeSequence')?.[0], 'FluenceModeID');
    const number = Number(get(b, 'BeamNumber'));
    const m = meters.get(number) ?? {};
    return {
      number,
      name: get(b, 'BeamName') ?? '',
      radiation: get(b, 'RadiationType') ?? '',
      energy: get(cp, 'NominalBeamEnergy'),
      fff: fluence === 'FFF' || fluence === 'SRS',
      gantry: get(cp, 'GantryAngle') ?? 0,
      collimator: get(cp, 'BeamLimitingDeviceAngle') ?? 0,
      couch: get(cp, 'PatientSupportAngle') ?? 0,
      iso: arr(get(cp, 'IsocenterPosition')),
      ssd: get(cp, 'SourceToSurfaceDistance'),
      sad: get(b, 'SourceAxisDistance') ?? 1000,
      jaws,
      applicator: get(get(b, 'ApplicatorSequence')?.[0], 'ApplicatorID'),
      wedges: Number(get(b, 'NumberOfWedges') ?? 0),
      mu: m.mu === undefined || m.mu === '' ? undefined : Number(m.mu),
      beamDose: m.beamDose === undefined || m.beamDose === '' ? undefined : Number(m.beamDose),
    };
  });
  const nf = Number(get(fg, 'NumberOfFractionsPlanned'));
  return { label: get(ds, 'RTPlanLabel') ?? '', name: str(get(ds, 'RTPlanName')), uid: get(ds, 'SOPInstanceUID'), ...producer(ds), patientPosition, fractions: Number.isFinite(nf) && nf > 0 ? nf : undefined, beams };
}

/** Размер поля по шторкам на расстоянии SAD (см): [X, Y]; null — шторки не заданы. */
export function fieldFromJaws(beam) {
  const x = beam.jaws.X?.length === 2 ? (beam.jaws.X[1] - beam.jaws.X[0]) / 10 : null;
  const y = beam.jaws.Y?.length === 2 ? (beam.jaws.Y[1] - beam.jaws.Y[0]) / 10 : null;
  return x === null && y === null ? null : [x ?? y, y ?? x];
}

/**
 * Геометрия пучка для пересчёта точек измерения (IEC 61217: X — поперёк, Y — вдоль, глубина — от поверхности по оси)
 * в координаты пациента LPS.
 *
 * Для HFS, стола 0° и гантри θ направление «источник → изоцентр» в IEC fixed равно (−sinθ, 0, −cosθ), а
 * IEC (X, Y, Z) → LPS (x, y, z) = (X, −Z, Y) (PS3.3, C.8.8.25.6.1, рис. C.8.8.25-3). Точка входа оси в фантом —
 * на расстоянии SSD от источника: P_surf = iso − (SAD − SSD)·n. MVP поддерживает только θ = 0°.
 */
export function beamGeometry(beam, patientPosition) {
  if (patientPosition && patientPosition !== 'HFS') return { error: L(`положение пациента ${patientPosition}: поддерживается только HFS`, `patient position ${patientPosition}: only HFS is supported`) };
  const g = ((Number(beam.gantry) % 360) + 360) % 360;
  if (Math.abs(g) > 1e-6 && Math.abs(g - 360) > 1e-6) return { error: L(`угол гантри ${beam.gantry}°: поддерживается только 0°`, `gantry angle ${beam.gantry}°: only 0° is supported`) };
  if (Math.abs(Number(beam.couch) || 0) > 1e-6) return { error: L(`угол стола ${beam.couch}°: поддерживается только 0°`, `couch angle ${beam.couch}°: only 0° is supported`) };
  if (beam.iso.length !== 3) return { error: L('в плане нет положения изоцентра', 'the plan has no isocentre position') };
  if (!(beam.ssd > 0) || !(beam.sad > 0)) return { error: L('в плане нет SSD или SAD', 'the plan has no SSD or SAD') };
  const n = [0, 1, 0]; // гантри 0°, HFS: пучок идёт кзади (+y)
  const back = beam.sad - beam.ssd;
  const surface = beam.iso.map((c, i) => c - back * n[i]);
  return {
    surface,
    direction: n,
    ssd: beam.ssd,
    sad: beam.sad,
    /** IEC X, Y (мм от оси), глубина d (мм) → LPS. */
    toPatient: (X, Y, d) => [surface[0] + X, surface[1] + d, surface[2] + Y],
  };
}

/**
 * Расчётная кривая вдоль линии измерения: точки измерения pos (мм) пересчитываются в LPS и в них берётся доза.
 * kind: 'pdd' — pos = глубина; 'x' / 'y' — профиль на глубине depthMm. offAxis — смещение второй координаты.
 */
export function sampleCurve(grid, geom, { kind, positions, depthMm = 0, offAxisMm = 0 }) {
  return positions.map((p) => {
    const pt = kind === 'pdd' ? geom.toPatient(offAxisMm, 0, p) : kind === 'x' ? geom.toPatient(p, offAxisMm, depthMm) : geom.toPatient(offAxisMm, p, depthMm);
    const d = doseAt(grid, pt[0], pt[1], pt[2]);
    return { x: p, y: d.value, outside: d.outside };
  });
}
