// Файлы сканера (с 0.85.0): импорт измеренных кривых (PDD и профилей) в общую модель.
//
// Модель кривой (все длины — в мм, доза — в исходных единицах файла, обычно %):
//   { kind: 'pdd' | 'x' | 'y' | 'other', points: [{ x, y }], depthMm (для профиля), offAxisMm,
//     meta: { modality: 'photon' | 'electron' | '', energy, fff, ssdCm, fieldCm: [X, Y], wedge, detector,
//             medium, device, quality, date, source, format }, warnings: [] }
// Ось x точки — глубина для PDD и положение поперёк/вдоль для профиля.
//
// Форматы:
//  • Oncentra / Nucletron TMS (строки «!!КЛЮЧ значение», затем столбцы «положение доза X Y Z», см).
//    Формат описан по самим файлам (заголовок — читаемый текст); сведения о формате из программ производителей
//    не использовались. Тип кривой определяется по XYZSTART/XYZEND: меняется Z — PDD,
//    X — поперечный профиль (crossline), Y — продольный (inline).
//  • CSV/TSV/текст: два столбца «положение значение» (мм или см — указывается при импорте), разделитель
//    запятая, точка с запятой, табуляция или пробел; десятичная запятая допускается, если разделитель не запятая.
//  • PTW MCC (BEAMSCAN/MEPHYSTO, «CC-Export»): блоки BEGIN_SCAN … BEGIN_DATA … END_DATA … END_SCAN с ключами
//    КЛЮЧ=значение, данные в мм (столбцы: положение, показание, опорный канал). Проверено на реальных файлах
//    BEAMSCAN (CC-Export V1.9: фотоны и электроны, PDD, профили, диагонали, клин). У электронов в WEDGE записан
//    аппликатор («6X6»); CORRECTIONS=IAEA_398 — пересчёт ионизации в дозу, SYMMETRY_CORR — симметризация.
//  • Sun Nuclear SNCTXT («Tab-Delimited Scan Output», SNC Dosimetry): на каждый скан BEGIN SCAN … END SCAN,
//    сводка «Summary …», таблица BEGIN DOSE TABLE … END DOSE TABLE (X, Y, Z в см и относительная доза, %),
//    затем разделы SCAN HEADER (аппарат, гантри, РИП, детектор). Берётся таблица доз (обработанная кривая).
//    Формат описан по реальному файлу пользователя (File Version 4.0).
//  • Sun Nuclear XML (.sncxml, snc_fileexport 3.00): контейнеры <p name="…" value="…">, на скан — тип, направление,
//    поле, РИП, энергия, детекторы и слои обработки (Initial, затем нормировка и т. п.); берётся последний слой,
//    точки X, Y, Z, Depth в см и RelativeDose (%). Формат описан по реальным файлам пользователя.
//  • IBA OmniPro-Accept / RFA300 ASCII (.asc, «BDS format»): «:MSR n», на каждое измерение строки %КЛЮЧ
//    (%SCN DPT/PRO/DIA, %BMT PHO 6.0, %FSZ, %SSD, %WEG, %GPO, %STS/%EDS — начало и конец скана, мм), точки
//    «= X Y Z доза» (мм), «:EOM», «:EOF». Формат описан по реальному файлу пользователя.
//  Оси в файлах TMS, SNCTXT, .sncxml и ASC зависят от установки фантома: положения остаются как в файле, а перевод в
//  систему IEC 61217 делает applyAxisMapping (8 вариантов «+X, +Y в файле означают …»). В MCC направления осей
//  записаны в самом файле (INPLANE_AXIS_DIR, CROSSPLANE_AXIS_DIR) и сохраняются в meta.axisDir.

import { parseNumber } from './units.js';
import { L } from './i18n.js';

const num = (s) => {
  const v = parseNumber(String(s ?? '').trim());
  return Number.isFinite(v) ? v : NaN;
};

/** Энергия и тип излучения из подписи качества: «10 MV (FF)», «12 MeV (Scattering Foil)», «6X FFF», «E9». */
export function parseQuality(text) {
  const s = String(text || '');
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(MV|MeV|X|E|МВ|МэВ)\b/i) || s.match(/\b([XE])\s*(\d+(?:[.,]\d+)?)/i);
  let energy = NaN;
  let modality = '';
  if (m) {
    const [a, b] = /^[XE]$/i.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    energy = num(a);
    modality = /^(MeV|E|МэВ)$/i.test(b) ? 'electron' : 'photon';
  }
  const fff = /\bFFF\b|unflat|без выравн/i.test(s);
  return { energy, modality, fff: modality === 'photon' ? fff : false };
}

function sortAndCheck(points, warnings) {
  points.sort((p, q) => p.x - q.x);
  const out = [];
  const dup = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-9) {
      if (!last.n || last.n === 1) dup.push(last.x);
      last.y = (last.y * (last.n ?? 1) + p.y) / ((last.n ?? 1) + 1);
      last.n = (last.n ?? 1) + 1;
      continue;
    }
    out.push({ ...p });
  }
  for (const p of out) delete p.n;
  if (dup.length === 1) warnings.push(L(`повторяется положение ${+dup[0].toFixed(3)} мм — оставлено среднее`, `position ${+dup[0].toFixed(3)} mm is repeated — averaged`));
  else if (dup.length > 1) {
    const list = dup.slice(0, 3).map((x) => +x.toFixed(3)).join('; ') + (dup.length > 3 ? '; …' : '');
    warnings.push(L(`повторяются положения (${dup.length}: ${list} мм) — оставлены средние`, `${dup.length} positions are repeated (${list} mm) — averaged`));
  }
  return out;
}

function kindFromStartEnd(start, end) {
  if (start.length !== 3 || end.length !== 3) return 'other';
  const d = start.map((v, i) => Math.abs(end[i] - v));
  const moving = d.map((v) => v > 1e-6);
  if (moving[2] && !moving[0] && !moving[1]) return 'pdd';
  if (moving[0] && !moving[1] && !moving[2]) return 'x';
  if (moving[1] && !moving[0] && !moving[2]) return 'y';
  return 'other';
}

/** Oncentra / Nucletron TMS (см). */
export function parseOncentra(text, source = '') {
  const meta = { format: 'oncentra', source };
  const head = {};
  const raw = [];
  const warnings = [];
  for (const lineRaw of String(text || '').split(/\r?\n/)) {
    const line = lineRaw.trim();
    if (!line) continue;
    if (line.startsWith('!!')) {
      const m = line.replace(/^!+/, '').match(/^(\S+)\s*(.*)$/);
      if (m && m[2] !== '') head[m[1].toUpperCase()] = m[2].trim();
      continue;
    }
    const parts = line.split(/[\s;]+/).filter(Boolean).map(num);
    if (parts.length < 2 || parts.some((v) => !Number.isFinite(v))) {
      warnings.push(L(`пропущена строка «${line.slice(0, 40)}»`, `skipped line "${line.slice(0, 40)}"`));
      continue;
    }
    raw.push(parts);
  }
  if (!raw.length) return { error: L('в файле нет точек кривой', 'the file contains no curve points') };
  const triple = (s) => String(s ?? '').replace(/[[\]]/g, '').split(/[,;\s]+/).filter(Boolean).map(num);
  const start = triple(head.XYZSTART);
  const end = triple(head.XYZEND);
  let kind = kindFromStartEnd(start, end);
  if (kind === 'other' && raw[0].length >= 5) {
    // по самим столбцам X, Y, Z
    const span = (i) => Math.max(...raw.map((r) => r[i])) - Math.min(...raw.map((r) => r[i]));
    kind = kindFromStartEnd([0, 0, 0], [span(2), span(3), span(4)]);
  }
  const q = parseQuality(head.QUALITY);
  const fs = triple(head.FLDSIZE);
  Object.assign(meta, {
    device: head.DVC ?? '',
    quality: head.QUALITY ?? '',
    modality: q.modality,
    energy: q.energy,
    fff: q.fff,
    wedge: head.WEDID ?? '',
    ssdCm: num(head.SSD),
    fieldCm: fs.length >= 2 ? [fs[0], fs[1]] : [NaN, NaN],
    detector: head.DETECTOR ?? '',
    medium: head.MEDIUM ?? '',
    date: head.DATE ?? '',
  });
  // столбец 1 — положение (см), 2 — доза; для профиля положение совпадает с X или Y
  const points = sortAndCheck(raw.map((r) => ({ x: r[0] * 10, y: r[1] })), warnings);
  const curve = { kind, points, meta, warnings, depthMm: NaN, offAxisMm: 0 };
  if (kind === 'x' || kind === 'y') {
    curve.depthMm = (raw[0].length >= 5 ? raw[0][4] : start[2]) * 10;
    curve.offAxisMm = (kind === 'x' ? start[1] : start[0]) * 10 || 0;
  }
  if (kind === 'other') warnings.push(L('не удалось определить тип кривой по координатам', 'could not tell the curve type from its coordinates'));
  return { curves: [curve] };
}

/**
 * CSV/TSV/текст: два столбца. unit — 'mm' или 'cm' для положения. kind и meta задаёт пользователь.
 */
export function parseDelimited(text, { unit = 'mm', kind = 'other', depthMm = NaN, meta = {}, source = '' } = {}) {
  const lines = String(text || '').split(/\r?\n/);
  const sample = lines.find((l) => /\d/.test(l)) ?? '';
  const delim = sample.includes('\t') ? '\t' : sample.includes(';') ? ';' : /\d,\d+\s*,/.test(sample) || /^\s*-?\d+(\.\d+)?,\s*-?\d/.test(sample) ? ',' : null;
  const k = unit === 'cm' ? 10 : 1;
  const raw = [];
  const warnings = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const parts = (delim ? line.split(delim) : line.split(/\s+/)).map((s) => s.trim()).filter((s) => s !== '');
    const x = num(parts[0]);
    const y = num(parts[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (raw.length === 0) continue; // заголовок
      warnings.push(L(`строка ${i + 1}: пропущена`, `line ${i + 1}: skipped`));
      continue;
    }
    raw.push({ x: x * k, y });
  }
  if (raw.length < 2) return { error: L('нужны хотя бы две строки «положение значение»', 'at least two "position value" lines are required') };
  const points = sortAndCheck(raw, warnings);
  return { curves: [{ kind, points, meta: { format: 'csv', source, ...meta }, warnings, depthMm, offAxisMm: 0 }] };
}

const MCC_KIND = { PDD: 'pdd', CROSSPLANE_PROFILE: 'x', INPLANE_PROFILE: 'y' };

/** PTW MCC (мм). */
export function parseMcc(text, source = '') {
  const curves = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  let scan = null;
  let inData = false;
  const global = {};
  for (const line of lines) {
    if (!line) continue;
    if (/^BEGIN_SCAN(\s|_|$)/.test(line) && !/^BEGIN_SCAN_DATA/.test(line)) {
      scan = { head: { ...global }, rows: [] };
      continue;
    }
    if (/^END_SCAN(\s|$)/.test(line) && !/^END_SCAN_DATA/.test(line)) {
      if (scan && scan.rows.length) curves.push(scan);
      scan = null;
      continue;
    }
    if (line === 'BEGIN_DATA') { inData = true; continue; }
    if (line === 'END_DATA') { inData = false; continue; }
    if (inData && scan) {
      const parts = line.split(/\s+/).map(num);
      if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) scan.rows.push(parts);
      continue;
    }
    const m = line.match(/^([A-Z_0-9]+)\s*=\s*(.*)$/);
    if (m) (scan ? scan.head : global)[m[1]] = m[2].trim();
  }
  if (!curves.length) return { error: L('в файле MCC нет блоков BEGIN_SCAN … END_SCAN с данными', 'the MCC file has no BEGIN_SCAN … END_SCAN blocks with data') };
  return {
    curves: curves.map((s) => {
      const h = s.head;
      const warnings = [];
      const diagonal = /FIRST/i.test(h.SCAN_DIAGONAL ?? '') ? 'first' : /SECOND/i.test(h.SCAN_DIAGONAL ?? '') ? 'second' : '';
      let kind = MCC_KIND[h.SCAN_CURVETYPE] ?? 'other';
      if (diagonal) kind = 'diag';
      const modality = /^E/i.test(h.MODALITY ?? '') ? 'electron' : /^X/i.test(h.MODALITY ?? '') ? 'photon' : /^CO/i.test(h.MODALITY ?? '') ? 'cobalt' : '';
      if (kind === 'other') warnings.push(L(`тип скана «${h.SCAN_CURVETYPE ?? ''}» не поддерживается`, `scan type "${h.SCAN_CURVETYPE ?? ''}" is not supported`));
      // CORRECTIONS — обработка в программе сканера: IAEA_398 (пересчёт ионизации в дозу по TRS-398), SYMMETRY_CORR
      // (симметризация), CAX_CORR (центрирование), SMOOTHED_CORR (сглаживание) и т. п.
      const corrections = String(h.CORRECTIONS ?? '').split(/[;,]/).map((c) => c.trim()).filter(Boolean);
      const doseConverted = corrections.some((c) => /IAEA|TRS|TG_?51|AAPM|DIN|DOSE/i.test(c));
      const symmetrized = corrections.some((c) => /SYMM/i.test(c));
      if (symmetrized && kind !== 'pdd') warnings.push(L('профиль симметризован в программе сканера (SYMMETRY_CORR): симметрия по нему не оценивается', 'the profile was symmetrized in the scanner software (SYMMETRY_CORR): its symmetry cannot be assessed'));
      // В файлах электронов BEAMSCAN аппликатор записан в ключ WEDGE («6X6», «10X10»); у фотонов там название клина («W60»).
      const wedgeKey = String(h.WEDGE ?? '').trim();
      const applicator = /^\d+(?:[.,]\d+)?\s*[XxХх×]\s*\d+(?:[.,]\d+)?$/.test(wedgeKey) ? wedgeKey.replace(/\s+/g, '').toUpperCase() : '';
      const wedgeAngle = num(h.WEDGE_ANGLE);
      const wedge = Number.isFinite(wedgeAngle) ? wedgeAngle : applicator ? 0 : /^W?\d+$/i.test(wedgeKey) ? num(wedgeKey.replace(/^W/i, '')) : (h.WEDGE_ANGLE ?? '');
      // величина: у электронов ионизационная камера без пересчёта в дозу даёт кривую ионизации (R50 — только из I50)
      let quantity = '';
      if (kind === 'pdd') {
        if (doseConverted) quantity = 'dose';
        else if (modality === 'electron' && /CHAMBER/i.test(h.DETECTOR ?? '')) {
          quantity = 'ionization';
          warnings.push(L('кривая электронов измерена камерой без пересчёта в дозу (нет IAEA_398 в CORRECTIONS): это кривая ионизации, R50 получается из I50', 'the electron curve was measured with a chamber and not converted to dose (no IAEA_398 in CORRECTIONS): it is an ionization curve, R50 comes from I50'));
        } else if (modality === 'electron') {
          warnings.push(L('в файле не сказано, доза это или ионизация: уточните перед расчётом R50', 'the file does not say whether this is dose or ionization: check before computing R50'));
        }
      }
      const depthMm = kind === 'pdd' ? NaN : num(h.SCAN_DEPTH);
      if (depthMm < 0) warnings.push(L(`глубина скана ${depthMm} мм: детектор над поверхностью воды (профиль в воздухе)`, `scan depth ${depthMm} mm: the detector is above the water surface (in-air profile)`));
      const points = sortAndCheck(s.rows.map((r) => ({ x: r[0], y: r[1] })), warnings);
      return {
        kind,
        points,
        depthMm,
        offAxisMm: kind === 'x' ? num(h.SCAN_OFFAXIS_INPLANE) || 0 : kind === 'y' ? num(h.SCAN_OFFAXIS_CROSSPLANE) || 0 : 0,
        meta: {
          format: 'mcc',
          source,
          modality,
          energy: num(h.ENERGY),
          fff: /^FFF$|FFF|UNFLAT/i.test(h.FILTER ?? '') || /FFF/i.test(h.COMMENT ?? ''),
          ssdCm: num(h.SSD) / 10,
          fieldCm: [num(h.FIELD_CROSSPLANE) / 10, num(h.FIELD_INPLANE) / 10],
          wedge,
          wedgeName: applicator ? '' : wedgeKey,
          applicator,
          gantry: num(h.GANTRY),
          collimator: num(h.COLL_ANGLE),
          diagonal,
          scanCurveType: h.SCAN_CURVETYPE ?? '',
          scanAngle: num(h.SCAN_ANGLE),
          axisDir: { inplane: h.INPLANE_AXIS_DIR ?? '', crossplane: h.CROSSPLANE_AXIS_DIR ?? '', depth: h.DEPTH_AXIS_DIR ?? '' },
          detector: [h.DETECTOR_NAME || h.DETECTOR].filter(Boolean).join(' '),
          medium: h.MEAS_MEDIUM ?? h.MEDIUM ?? '',
          unit: h.MEAS_UNIT ?? '',
          epomShiftMm: num(h.EPOM_DEPTH_SHIFT),
          corrections,
          symmetrized,
          quantity,
          date: h.MEAS_DATE ?? '',
          device: h.LINAC ?? '',
          quality: [h.MODALITY, h.ENERGY, h.FILTER].filter(Boolean).join(' '),
        },
        warnings,
      };
    }),
  };
}

// ---------- Sun Nuclear SNCTXT ----------

const SNC_KIND = (type) => {
  const t = String(type || '').toLowerCase();
  if (/depth|pdd/.test(t)) return 'pdd';
  if (/diag/.test(t)) return 'diag';
  if (/cross/.test(t)) return 'x';
  if (/inline|in-line|in line/.test(t)) return 'y';
  return '';
};

/** Sun Nuclear SNC Dosimetry (.snctxt): таблица доз каждого скана, координаты в см. */
export function parseSnctxt(text, source = '') {
  const lines = String(text || '').replace(/\0/g, '').split(/\r?\n/);
  const scans = [];
  let scan = null;
  let mode = '';
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const t = line.trim();
    if (/^BEGIN SCAN\b/.test(t)) { scan = { head: {}, rows: [], cols: null }; mode = ''; continue; }
    if (!scan) continue;
    if (/^END SCAN\b/.test(t)) { scans.push(scan); scan = null; continue; }
    if (/^BEGIN DOSE TABLE/.test(t)) { mode = 'dose'; continue; }
    if (/^END DOSE TABLE/.test(t)) { mode = ''; continue; }
    if (/^BEGIN RAW DATA/.test(t)) { mode = 'raw'; continue; }
    if (/^END RAW DATA/.test(t)) { mode = ''; continue; }
    if (mode === 'raw') continue;
    const cells = line.split('\t').map((c) => c.trim());
    if (mode === 'dose') {
      if (!cells[0] && cells.slice(1).some((c) => /\(cm\)|dose/i.test(c))) { scan.cols = cells.slice(1); continue; }
      const v = cells.slice(1).map(num);
      if (!cells[0] && v.length >= 4 && v.slice(0, 4).every(Number.isFinite)) scan.rows.push(v);
      continue;
    }
    if (cells[0] && cells.length >= 2 && !(cells[0] in scan.head)) scan.head[cells[0]] = cells[1] ?? '';
  }
  const withData = scans.filter((s) => s.rows.length);
  if (!withData.length) return { error: L('в файле SNCTXT нет таблиц доз (BEGIN DOSE TABLE … END DOSE TABLE)', 'the SNCTXT file has no dose tables (BEGIN DOSE TABLE … END DOSE TABLE)') };
  return {
    curves: withData.map((s) => {
      const h = s.head;
      const warnings = [];
      const span = (i) => Math.max(...s.rows.map((r) => r[i])) - Math.min(...s.rows.map((r) => r[i]));
      const moving = [0, 1, 2].map((i) => span(i) > 1e-6);
      let kind = SNC_KIND(h['Summary Scan Type'] ?? h['Scan Type']);
      if (!kind) kind = moving[2] && !moving[0] && !moving[1] ? 'pdd' : moving[0] && !moving[1] ? 'x' : moving[1] && !moving[0] ? 'y' : moving[0] && moving[1] ? 'diag' : 'other';
      let diagonal = '';
      let pts;
      if (kind === 'pdd') pts = s.rows.map((r) => ({ x: r[2] * 10, y: r[3] }));
      else if (kind === 'x') pts = s.rows.map((r) => ({ x: r[0] * 10, y: r[3] }));
      else if (kind === 'y') pts = s.rows.map((r) => ({ x: r[1] * 10, y: r[3] }));
      else if (kind === 'diag') {
        const same = s.rows.filter((r) => Math.abs(r[0]) > 1e-6 && Math.abs(r[1]) > 1e-6);
        diagonal = same.length && same.every((r) => Math.sign(r[0]) === Math.sign(r[1])) ? 'first' : 'second';
        pts = s.rows.map((r) => ({ x: Math.sign(r[0] || r[1]) * Math.hypot(r[0], r[1]) * 10, y: r[3] }));
        warnings.push(L('положение на диагонали — расстояние от оси со знаком координаты X файла', 'the diagonal position is the distance from the axis signed by the file X'));
      } else {
        pts = [];
        warnings.push(L('не удалось определить тип скана', 'could not tell the scan type'));
      }
      const points = sortAndCheck(pts, warnings);
      const beam = h['Summary Beam Type'] || h['Beam Type'] || '';
      const modality = /photon/i.test(beam) ? 'photon' : /electron/i.test(beam) ? 'electron' : /cobalt|co-?60/i.test(beam) ? 'cobalt' : '';
      if (modality === 'electron') warnings.push(L('кривые электронов из SNCTXT на реальном файле не проверены', 'electron curves from SNCTXT are not verified on a real file'));
      if (kind === 'x' || kind === 'y' || kind === 'diag') warnings.push(L('профили SNCTXT на реальном файле не проверены (был только PDD)', 'SNCTXT profiles are not verified on a real file (only a PDD was available)'));
      const z0 = s.rows[0][2] * 10;
      return {
        kind,
        points,
        depthMm: kind === 'pdd' ? NaN : z0,
        offAxisMm: kind === 'x' ? s.rows[0][1] * 10 : kind === 'y' ? s.rows[0][0] * 10 : 0,
        meta: {
          format: 'snctxt',
          source,
          modality,
          energy: num(h['Summary Energy (MV/MeV)'] ?? h['Energy (MV / MeV)']),
          fff: /FFF/i.test(h['Rate Type'] ?? ''),
          ssdCm: num(h['Source to Surface Distance (cm)']),
          fieldCm: [num(h['Summary FieldSize X (cm)'] ?? h['Field Size X (cm)']), num(h['Summary FieldSize Y (cm)'] ?? h['Field Size Y (cm)'])],
          wedge: num(h['Summary Wedge Angle (degrees)'] ?? h['Wedge Angle (degrees)']),
          gantry: num(h['Gantry Angle (degrees)']),
          collimator: num(h['Collimator Angle (degrees)']),
          diagonal,
          detector: h['Field Detector Model #'] ?? '',
          medium: h['Scan Medium'] ?? '',
          unit: '%',
          date: h['Scan Date'] ?? '',
          device: [h['Delivery System Manufacturer'], h['Delivery System Model #']].filter(Boolean).join(' '),
          quality: [beam, h['Summary Energy (MV/MeV)'], h['Rate Type']].filter(Boolean).join(' '),
          actions: Object.keys(h).includes('Action') ? h.Action : '',
        },
        warnings,
      };
    }),
  };
}

// ---------- Sun Nuclear SNC Dosimetry XML (.sncxml) ----------

const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const xmlUnescape = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : XML_ENT[e.toLowerCase()]);

/** Дерево элементов XML (только теги и атрибуты — текст внутри элементов в .sncxml не нужен). */
function xmlTree(text) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const src = String(text || '').replace(/<!--[\s\S]*?-->/g, '');
  const re = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(src))) {
    const [, close, tag, rawAttrs, selfClose] = m;
    if (close) {
      // закрывающий тег: снимаем стек до совпадающего элемента (терпимо к ошибкам вложенности)
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; }
      continue;
    }
    const attrs = {};
    let a;
    attrRe.lastIndex = 0;
    while ((a = attrRe.exec(rawAttrs))) attrs[a[1]] = xmlUnescape(a[2] ?? a[3] ?? '');
    const node = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root;
}

const xmlFind = (node, tag) => {
  if (!node) return null;
  if (node.tag === tag) return node;
  for (const c of node.children) { const r = xmlFind(c, tag); if (r) return r; }
  return null;
};
/** Свойство контейнера SNC: <p name="…" value="…"/> или <p name="…"><Контейнер>…</Контейнер></p>. */
const sncP = (node, name) => node?.children.find((c) => c.tag === 'p' && c.attrs.name === name) ?? null;
const sncV = (node, name) => sncP(node, name)?.attrs.value ?? '';
const sncC = (node, name) => sncP(node, name)?.children[0] ?? null;
const sncList = (node, name) => sncC(node, name)?.children ?? [];

/** Sun Nuclear SNC Dosimetry, экспорт XML (snc_fileexport): координаты в см, доза относительная (%). */
export function parseSncxml(text, source = '') {
  const root = xmlTree(String(text || '').replace(/^﻿/, ''));
  const exp = xmlFind(root, 'snc_fileexport');
  if (!exp) return { error: L('это не экспорт Sun Nuclear (нет элемента snc_fileexport)', 'this is not a Sun Nuclear export (no snc_fileexport element)') };
  const devNode = xmlFind(xmlFind(exp, 'device'), 'RadiationDevice');
  const device = [sncV(devNode, 'Manufacturer'), sncV(devNode, 'Model')].filter(Boolean).join(' ') || sncV(devNode, 'Name');
  const scansNode = exp.children.find((c) => c.tag === 'scans');
  const scanNodes = (scansNode?.children ?? []).filter((c) => c.tag === 'scan').map((s) => s.children.find((c) => c.tag === 'Scan')).filter(Boolean);
  const curves = [];
  for (const scan of scanNodes) {
    const warnings = [];
    // слои: Initial (измерение), затем обработка (нормировка, поправки). Берётся последний слой с данными.
    const layers = sncList(scan, 'Layers')
      .map((l) => ({
        n: num(sncV(l, 'LayerNumber')),
        type: sncV(l, 'Type'),
        details: sncV(l, 'Details'),
        rows: sncList(l, 'Readings').map((r) => {
          const p = sncC(r, 'Point');
          return { X: num(sncV(p, 'X')), Y: num(sncV(p, 'Y')), Z: num(sncV(p, 'Z')), D: num(sncV(p, 'Depth')), v: num(sncV(r, 'RelativeDose')) };
        }).filter((r) => Number.isFinite(r.v) && Number.isFinite(r.X) && Number.isFinite(r.Y)),
      }))
      .filter((l) => l.rows.length);
    if (!layers.length) continue;
    layers.sort((a, b) => (a.n || 0) - (b.n || 0));
    const layer = layers[layers.length - 1];
    const rows = layer.rows;
    const depthOf = (r) => (Number.isFinite(r.D) ? r.D : r.Z);
    const type = sncV(scan, 'Type');
    const dir = sncV(scan, 'Direction');
    let kind = /depth/i.test(type) || /depth/i.test(dir) ? 'pdd'
      : /diag/i.test(dir) ? 'diag' : /cross/i.test(dir) ? 'x' : /in-?line/i.test(dir) ? 'y' : '';
    if (!kind) {
      const span = (f) => Math.max(...rows.map(f)) - Math.min(...rows.map(f));
      const mv = [span((r) => r.X), span((r) => r.Y), span(depthOf)].map((v) => v > 1e-3);
      kind = mv[2] && !mv[0] && !mv[1] ? 'pdd' : mv[0] && mv[1] ? 'diag' : mv[0] ? 'x' : mv[1] ? 'y' : 'other';
      if (kind !== 'other') warnings.push(L(`тип скана определён по движению детектора («${type} ${dir}» не распознан)`, `scan type taken from the detector motion ("${type} ${dir}" not recognised)`));
    }
    let diagonal = '';
    let pts;
    if (kind === 'pdd') pts = rows.map((r) => ({ x: depthOf(r) * 10, y: r.v }));
    else if (kind === 'x') pts = rows.map((r) => ({ x: r.X * 10, y: r.v }));
    else if (kind === 'y') pts = rows.map((r) => ({ x: r.Y * 10, y: r.v }));
    else if (kind === 'diag') {
      const off = rows.filter((r) => Math.abs(r.X) > 1e-3 && Math.abs(r.Y) > 1e-3);
      diagonal = off.length && off.every((r) => Math.sign(r.X) === Math.sign(r.Y)) ? 'first' : 'second';
      pts = rows.map((r) => ({ x: Math.sign(r.X || r.Y) * Math.hypot(r.X, r.Y) * 10, y: r.v }));
    } else {
      pts = [];
      warnings.push(L(`тип скана «${type}» не поддерживается`, `scan type "${type}" is not supported`));
    }
    const points = sortAndCheck(pts, warnings);
    if (layer.type === 'Initial') warnings.push(L('в файле только исходное измерение (без нормировки в SNC Dosimetry)', 'the file has only the initial measurement (not normalized in SNC Dosimetry)'));
    const energy = sncC(scan, 'Energy');
    const src = sncV(energy, 'Source');
    const modality = /photon/i.test(src) ? 'photon' : /electron/i.test(src) ? 'electron' : /cobalt|co-?60/i.test(src) ? 'cobalt' : '';
    const field = sncC(scan, 'FieldSize');
    const wedge = sncC(scan, 'Wedge');
    const wedgeOpen = !wedge || /^open$/i.test(sncV(wedge, 'Type'));
    const fieldDet = sncList(scan, 'Detectors').find((d) => /field/i.test(sncV(d, 'Type')));
    const det = sncC(fieldDet, 'Detector');
    const from = sncC(sncC(scan, 'Points'), 'From');
    const nominalDepth = num(sncV(from, 'Depth'));
    const location = sncV(scan, 'Location');
    if (location && !/water/i.test(location)) warnings.push(L(`среда измерения: ${location}`, `measurement medium: ${location}`));
    if (modality === 'electron') warnings.push(L('кривые электронов из .sncxml на реальном файле не проверены', 'electron curves from .sncxml are not verified on a real file'));
    curves.push({
      kind,
      points,
      depthMm: kind === 'pdd' ? NaN : Number.isFinite(nominalDepth) ? nominalDepth * 10 : depthOf(rows[0]) * 10,
      offAxisMm: kind === 'x' ? num(sncV(scan, 'OffAxisScanAmountY')) * 10 || 0 : kind === 'y' ? num(sncV(scan, 'OffAxisScanAmountX')) * 10 || 0 : 0,
      meta: {
        format: 'sncxml',
        source,
        modality,
        energy: num(sncV(energy, 'Amount')),
        fff: /FlatteningFilterFree|FFF/i.test(sncV(energy, 'DoseRate')),
        ssdCm: num(sncV(scan, 'SourceSurfaceDistance')),
        fieldCm: [num(sncV(field, 'X')), num(sncV(field, 'Y'))],
        wedge: wedgeOpen ? 0 : num(sncV(wedge, 'Angle')),
        applicator: /true/i.test(sncV(scan, 'IsUsingApplicator')) ? 'yes' : '',
        gantry: NaN,
        collimator: num(sncV(sncC(scan, 'Collimation'), 'Angle')),
        diagonal,
        scanAngle: num(sncV(scan, 'Angle')),
        detector: [sncV(det, 'Manufacturer'), sncV(det, 'Model')].filter(Boolean).join(' ') || sncV(det, 'Name'),
        medium: location,
        unit: '%',
        epomShiftMm: num(sncV(scan, 'EffectivePointOfMeasurement')) * 10,
        date: sncV(scan, 'MeasurementDate'),
        device,
        quality: sncV(scan, 'EnergyForDisplay'),
        layer: [layer.type, layer.details].filter(Boolean).join(': '),
      },
      warnings,
    });
  }
  if (!curves.length) return { error: L('в файле .sncxml нет сканов с данными', 'the .sncxml file has no scans with data') };
  return { curves };
}

// ---------- IBA OmniPro-Accept / RFA300 ASCII ----------

const ASC_MODALITY = { PHO: 'photon', ELE: 'electron', COB: 'cobalt' };

/** IBA OmniPro-Accept / RFA300 ASCII (.asc), координаты и размеры в мм. */
export function parseAsc(text, source = '') {
  const lines = String(text || '').split(/\r?\n/);
  const meas = [];
  let cur = null;
  let declared = NaN;
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    if (/^:MSR\b/.test(line)) { declared = num(line.split(/\s+/)[1]); continue; }
    if (/^:EOM\b/.test(line)) { if (cur) meas.push(cur); cur = null; continue; }
    if (/^:EOF\b/.test(line) || /^:SYS\b/.test(line)) continue;
    if (line.startsWith('%')) {
      if (!cur) cur = { head: {}, rows: [] };
      const m = line.match(/^%(\w+)\s*(.*)$/);
      if (m) cur.head[m[1].toUpperCase()] = m[2].trim().split(/\s+/);
      continue;
    }
    if (line.startsWith('=')) {
      if (!cur) cur = { head: {}, rows: [] };
      const v = line.slice(1).trim().split(/\s+/).map(num);
      if (v.length >= 4 && v.slice(0, 4).every(Number.isFinite)) cur.rows.push(v);
    }
  }
  if (cur && cur.rows.length) meas.push(cur);
  const withData = meas.filter((m) => m.rows.length);
  if (!withData.length) return { error: L('в файле ASC нет измерений (строки «= X Y Z доза»)', 'the ASC file has no measurements ("= X Y Z dose" lines)') };
  const fileWarn = Number.isFinite(declared) && declared !== withData.length
    ? [L(`в заголовке :MSR указано ${declared} измерений, прочитано ${withData.length}`, `:MSR declares ${declared} measurements, ${withData.length} were read`)] : [];
  return {
    curves: withData.map((m) => {
      const h = m.head;
      const warnings = [...fileWarn];
      const g = (k, i = 0) => (h[k] ? num(h[k][i]) : NaN);
      const scn = (h.SCN?.[0] ?? '').toUpperCase();
      const sts = [g('STS', 0), g('STS', 1), g('STS', 2)];
      const eds = [g('EDS', 0), g('EDS', 1), g('EDS', 2)];
      const span = (i) => Math.max(...m.rows.map((r) => r[i])) - Math.min(...m.rows.map((r) => r[i]));
      let kind;
      if (scn === 'DPT') kind = 'pdd';
      else if (scn === 'DIA') kind = 'diag';
      else if (scn === 'PRO') {
        const dx = Number.isFinite(sts[0]) ? Math.abs(eds[0] - sts[0]) : span(0);
        const dy = Number.isFinite(sts[1]) ? Math.abs(eds[1] - sts[1]) : span(1);
        kind = dx > 1e-6 && dy < 1e-6 ? 'x' : dy > 1e-6 && dx < 1e-6 ? 'y' : 'other';
      } else kind = 'other';
      let diagonal = '';
      let pts;
      if (kind === 'pdd') pts = m.rows.map((r) => ({ x: r[2], y: r[3] }));
      else if (kind === 'x') pts = m.rows.map((r) => ({ x: r[0], y: r[3] }));
      else if (kind === 'y') pts = m.rows.map((r) => ({ x: r[1], y: r[3] }));
      else if (kind === 'diag') {
        diagonal = Math.sign(eds[0] - sts[0]) === Math.sign(eds[1] - sts[1]) ? 'first' : 'second';
        pts = m.rows.map((r) => ({ x: Math.sign(r[0] || r[1]) * Math.hypot(r[0], r[1]), y: r[3] }));
        warnings.push(L('положение на диагонали — расстояние от оси со знаком координаты X файла', 'the diagonal position is the distance from the axis signed by the file X'));
      } else {
        pts = [];
        warnings.push(L(`тип скана «${scn}» не поддерживается`, `scan type "${scn}" is not supported`));
      }
      const points = sortAndCheck(pts, warnings);
      const bmt = h.BMT ?? [];
      const modality = ASC_MODALITY[(bmt[0] ?? '').toUpperCase()] ?? '';
      if (modality === 'electron') warnings.push(L('кривые электронов из ASC на реальном файле не проверены', 'electron curves from ASC are not verified on a real file'));
      return {
        kind,
        points,
        depthMm: kind === 'pdd' ? NaN : m.rows[0][2],
        offAxisMm: kind === 'x' ? m.rows[0][1] : kind === 'y' ? m.rows[0][0] : 0,
        meta: {
          format: 'asc',
          source,
          modality,
          energy: num(bmt[1]),
          fff: false,
          ssdCm: g('SSD') / 10,
          fieldCm: [g('FSZ', 0) / 10, g('FSZ', 1) / 10],
          wedge: g('WEG'),
          gantry: g('GPO'),
          collimator: g('CPO'),
          diagonal,
          detector: (h.FLD ?? []).join(' '),
          medium: '',
          unit: (h.MOD ?? []).join(' '),
          date: [(h.DAT ?? [])[0], (h.TIM ?? [])[0]].filter(Boolean).join(' '),
          device: '',
          quality: bmt.join(' '),
        },
        warnings,
      };
    }),
  };
}

// ---------- Перевод осей файла в IEC 61217 ----------

/** 8 вариантов «+X, +Y в файле означают …» (как в списке выбора сканера). Ключ — подпись. */
export const AXIS_MAPPINGS = {
  'IEC +X, IEC +Y': { x: '+X', y: '+Y' },
  'IEC +X, IEC -Y': { x: '+X', y: '-Y' },
  'IEC -X, IEC +Y': { x: '-X', y: '+Y' },
  'IEC -X, IEC -Y': { x: '-X', y: '-Y' },
  'IEC +Y, IEC +X': { x: '+Y', y: '+X' },
  'IEC +Y, IEC -X': { x: '+Y', y: '-X' },
  'IEC -Y, IEC +X': { x: '-Y', y: '+X' },
  'IEC -Y, IEC -X': { x: '-Y', y: '-X' },
};

/**
 * Перевод профиля из осей файла в IEC 61217. mapping — ключ AXIS_MAPPINGS или объект { x, y }.
 * PDD не меняется; профиль вдоль оси файла X/Y становится профилем вдоль соответствующей оси IEC, знак
 * положения меняется при «−». Диагонали не преобразуются (предупреждение).
 */
export function applyAxisMapping(curve, mapping) {
  const map = typeof mapping === 'string' ? AXIS_MAPPINGS[mapping] : mapping;
  if (!map || curve.kind === 'pdd' || curve.kind === 'other') return curve;
  if (curve.kind === 'diag') {
    return { ...curve, warnings: [...curve.warnings, L('перевод осей для диагонали не выполняется', 'axis mapping is not applied to diagonals')] };
  }
  const target = curve.kind === 'x' ? map.x : map.y; // ось IEC, в которую переходит ось скана
  const other = curve.kind === 'x' ? map.y : map.x; // ось IEC второй оси файла (для смещения от оси)
  const sign = target.startsWith('-') ? -1 : 1;
  const signOther = other.startsWith('-') ? -1 : 1;
  const kind = target.endsWith('X') ? 'x' : 'y';
  const points = curve.points.map((p) => ({ ...p, x: sign * p.x + 0 })).sort((a, b) => a.x - b.x);
  return { ...curve, kind, points, offAxisMm: signOther * curve.offAxisMm + 0, meta: { ...curve.meta, axisMapping: `${map.x}, ${map.y}` } };
}

/** Выбор формата по содержимому. */
export function parseMeasurement(text, source = '', opts = {}) {
  const s = String(text || '');
  const head = s.slice(0, 2000);
  if (/^\s*!!/m.test(head.slice(0, 400))) return parseOncentra(s, source);
  if (/<snc_fileexport\b/.test(head)) return parseSncxml(s, source);
  if (/Tab-Delimited Scan Output|^\s*BEGIN SCAN\b/m.test(head) && /BEGIN DOSE TABLE|Summary Scan Type/.test(s)) return parseSnctxt(s, source);
  if (/^\s*:MSR\b/m.test(head) || (/^\s*%SCN\b/m.test(head) && /^\s*=\s/m.test(s))) return parseAsc(s, source);
  if (/BEGIN_SCAN/.test(s) && /BEGIN_DATA/.test(s)) return parseMcc(s, source);
  return parseDelimited(s, { ...opts, source });
}

/** Таблица выходных факторов / доз на MU (строки с типом излучения, энергией, клином, углом гантри, РИП, полем, глубиной): строки с табуляцией после заголовка. */
export function parseOutputTable(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const c = line.split('\t').map((s) => s.trim());
    if (c.length < 8 || !/^(photon|electron)/i.test(c[0])) continue;
    const fs = c[5].split(/[x×]/i).map(num);
    rows.push({
      modality: /^e/i.test(c[0]) ? 'electron' : 'photon',
      energy: num(c[1]),
      wedge: num(c[2]),
      gantry: num(c[3]),
      ssdCm: num(c[4]),
      fieldCm: [fs[0], fs[1] ?? fs[0]],
      depthCm: num(c[6]),
      outputFactor: num(c[7]),
      dosePerMu: c[8] ? num(c[8]) : NaN,
    });
  }
  return rows;
}
