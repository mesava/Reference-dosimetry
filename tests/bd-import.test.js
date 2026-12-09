// Файлы сканера: импорт измерений — Oncentra/TMS (см → мм, тип кривой по координатам),
// CSV/TSV (разделители, десятичная запятая), PTW MCC, Sun Nuclear SNCTXT и XML, IBA ASC, перевод осей в IEC,
// таблица выходных факторов. Все тексты — обезличенные синтетические примеры: структура повторяет реальные
// файлы сканеров, значения и названия выдуманы.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOncentra, parseDelimited, parseMcc, parseSnctxt, parseSncxml, parseAsc, applyAxisMapping, AXIS_MAPPINGS, parseMeasurement, parseQuality, parseOutputTable } from '../src/core/bd-import.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b} (±${tol})`);

const header = (start, end, extra = '') => [
  '!!SITE\tТест',
  '!!DVC\tУскоритель',
  '!!QUALITY\t10 MV  (FF)',
  '!!WEDID\tOPEN',
  '!!SSD\t90',
  '!!FLDSIZE\t10,10',
  `!!XYZSTART\t${start}`,
  `!!XYZEND\t${end}`,
  '!!DETECTOR\tДиод',
  extra,
  '!!',
  '!!cm    Dose    X   Y   Z',
].filter(Boolean).join('\r\n');

test('Oncentra: PDD — глубина в мм, метаданные, тип по XYZSTART/XYZEND', () => {
  const text = `${header('0.00, 0.00, 0.00', '0.00, 0.00, 0.30')}\r\n0.00\t40.0\t0\t0\t0.00\r\n0.10\t60.5\t0\t0\t0.10\r\n0.20\t100.0\t0\t0\t0.20\r\n0.30\t98.0\t0\t0\t0.30\r\n`;
  const { curves } = parseOncentra(text, 'pdd.D');
  const c = curves[0];
  assert.equal(c.kind, 'pdd');
  assert.deepEqual(c.points.map((p) => p.x), [0, 1, 2, 3]);
  near(c.points[1].y, 60.5, 1e-12);
  assert.equal(c.meta.modality, 'photon');
  assert.equal(c.meta.energy, 10);
  assert.equal(c.meta.fff, false);
  assert.equal(c.meta.ssdCm, 90);
  assert.deepEqual(c.meta.fieldCm, [10, 10]);
  assert.equal(c.meta.detector, 'Диод');
});

test('Oncentra: поперечный и продольный профили, глубина профиля', () => {
  const px = `${header('-1.00, 0.00, 10.00', '1.00, 0.00, 10.00')}\n-1.00\t50\t-1.00\t0\t10\n0.00\t100\t0.00\t0\t10\n1.00\t50\t1.00\t0\t10\n`;
  const cx = parseOncentra(px).curves[0];
  assert.equal(cx.kind, 'x');
  assert.equal(cx.depthMm, 100);
  assert.deepEqual(cx.points.map((p) => p.x), [-10, 0, 10]);
  const py = `${header('0.00, -1.00, 5.00', '0.00, 1.00, 5.00', '!!MEDIUM\tWater')}\n-1.00\t50\t0\t-1\t5\n1.00\t50\t0\t1\t5\n0.00\t100\t0\t0\t5\n`;
  const cy = parseOncentra(py).curves[0];
  assert.equal(cy.kind, 'y');
  assert.equal(cy.depthMm, 50);
  assert.deepEqual(cy.points.map((p) => p.x), [-10, 0, 10]); // отсортировано
  assert.equal(cy.meta.medium, 'Water');
});

test('подписи качества пучка', () => {
  assert.deepEqual(parseQuality('12 MeV  (Scattering Foil)'), { energy: 12, modality: 'electron', fff: false });
  assert.deepEqual(parseQuality('6 MV FFF'), { energy: 6, modality: 'photon', fff: true });
  assert.deepEqual(parseQuality('X10'), { energy: 10, modality: 'photon', fff: false });
  assert.equal(parseQuality('').modality, '');
});

test('CSV/TSV: заголовок, десятичная запятая, см → мм, повтор положения усредняется', () => {
  const tsv = 'depth\tdose\n0,5\t50\n1,0\t100\n1,0\t98\n2,0\t90\n';
  const c = parseDelimited(tsv, { unit: 'cm', kind: 'pdd' }).curves[0];
  assert.deepEqual(c.points.map((p) => p.x), [5, 10, 20]);
  near(c.points[1].y, 99, 1e-12);
  assert.equal(c.warnings.length, 1);
  const csv = 'x,y\n-10,50\n0,100\n10,50\n';
  assert.deepEqual(parseDelimited(csv, { kind: 'x' }).curves[0].points.map((p) => p.y), [50, 100, 50]);
  const semi = '-10;50,5\n0;100\n';
  near(parseDelimited(semi).curves[0].points[0].y, 50.5, 1e-12);
  assert.ok(parseDelimited('только текст').error);
});

const MCC = `BEGIN_SCAN_DATA
\tFORMAT=CC-Export V1.9
\tBEGIN_SCAN  1
\t\tLINAC=Test
\t\tMODALITY=X
\t\tINPLANE_AXIS_DIR=GUN_TARGET
\t\tCROSSPLANE_AXIS_DIR=LEFT_RIGHT
\t\tENERGY=6.00
\t\tSSD=1000.00
\t\tWEDGE_ANGLE=0.00
\t\tFIELD_INPLANE=100.00
\t\tFIELD_CROSSPLANE=100.00
\t\tGANTRY=0.00
\t\tDETECTOR_NAME=Камера
\t\tFILTER=FF
\t\tSCAN_CURVETYPE=CROSSPLANE_PROFILE
\t\tSCAN_DEPTH=100.00
\t\tSCAN_DIAGONAL=NOT_DIAGONAL
\t\tMEAS_MEDIUM=WATER
\t\tBEGIN_DATA
\t\t\t-10.00\t\t500.00E-03\t\t700.00E-03
\t\t\t0.00\t\t1.0000E+00\t\t701.00E-03
\t\t\t10.00\t\t500.00E-03\t\t702.00E-03
\t\tEND_DATA
\tEND_SCAN  1
\tBEGIN_SCAN  2
\t\tMODALITY=X
\t\tENERGY=6.00
\t\tFILTER=FFF
\t\tSCAN_CURVETYPE=PDD
\t\tBEGIN_DATA
\t\t\t0.00\t\t40.0\t\t3.0
\t\t\t15.00\t\t100.0\t\t3.0
\t\t\t100.00\t\t67.0\t\t3.0
\t\tEND_DATA
\tEND_SCAN  2
\tBEGIN_SCAN  3
\t\tMODALITY=X
\t\tSCAN_CURVETYPE=INPLANE_PROFILE
\t\tSCAN_DIAGONAL=FIRST_DIAGONAL
\t\tSCAN_DEPTH=50.00
\t\tBEGIN_DATA
\t\t\t-10.00\t\t50.0
\t\t\t10.00\t\t50.0
\t\tEND_DATA
\tEND_SCAN  3
END_SCAN_DATA
`;

test('PTW MCC: блоки, тип кривой, глубина, поле, оси, третий столбец (опорный канал) не мешает', () => {
  const r = parseMcc(MCC, 'synthetic.mcc');
  assert.equal(r.curves.length, 3);
  const [p, d, g] = r.curves;
  assert.equal(p.kind, 'x');
  assert.equal(p.depthMm, 100);
  assert.deepEqual(p.points.map((q) => q.y), [0.5, 1, 0.5]);
  assert.deepEqual(p.meta.fieldCm, [10, 10]);
  near(p.meta.ssdCm, 100, 1e-12);
  assert.equal(p.meta.modality, 'photon');
  assert.equal(p.meta.fff, false);
  assert.equal(p.meta.gantry, 0);
  assert.equal(p.meta.medium, 'WATER');
  assert.deepEqual(p.meta.axisDir, { inplane: 'GUN_TARGET', crossplane: 'LEFT_RIGHT', depth: '' });
  assert.equal(p.warnings.length, 0);
  assert.equal(d.kind, 'pdd');
  assert.equal(d.meta.fff, true);
  assert.deepEqual(d.points.map((q) => q.x), [0, 15, 100]);
  assert.equal(g.kind, 'diag');
  assert.equal(g.meta.diagonal, 'first');
  assert.equal(g.meta.scanCurveType, 'INPLANE_PROFILE'); // у диагоналей BEAMSCAN тип скана — INPLANE или CROSSPLANE
  assert.equal(g.warnings.length, 0);
  assert.ok(parseMcc('BEGIN_SCAN 1\nEND_SCAN 1').error); // блок без данных
});

// MCC электронов и клина: ключи как в реальных файлах BEAMSCAN, значения выдуманы.
const mccScan = (n, keys, rows) => [`\tBEGIN_SCAN  ${n}`, ...keys.map((k) => `\t\t${k}`), '\t\tBEGIN_DATA', ...rows.map((r) => `\t\t\t${r.join('\t\t')}`), '\t\tEND_DATA', `\tEND_SCAN  ${n}`];
const EPDD = [[0, 80], [5, 95], [12, 100], [20, 85], [24, 50], [30, 5], [40, 2]];
const MCC_E = ['BEGIN_SCAN_DATA', '\tFORMAT=CC-Export V1.9',
  ...mccScan(1, ['MODALITY=EL', 'ENERGY=6.00', 'WEDGE=6X6', 'FIELD_INPLANE=60.00', 'FIELD_CROSSPLANE=60.00', 'DETECTOR=PLANE_PARALLEL_CHAMBER', 'SCAN_CURVETYPE=PDD', 'CORRECTIONS=IAEA_398;INTERPOLATED_CORR;'], EPDD),
  ...mccScan(2, ['MODALITY=EL', 'ENERGY=6.00', 'WEDGE=10X10', 'DETECTOR=PLANE_PARALLEL_CHAMBER', 'SCAN_CURVETYPE=PDD'], EPDD),
  ...mccScan(3, ['MODALITY=EL', 'ENERGY=6.00', 'WEDGE_ANGLE=0.00', 'SCAN_CURVETYPE=INPLANE_PROFILE', 'SCAN_DEPTH=-300.00', 'CORRECTIONS=CAX_CORR;SYMMETRY_CORR;SMOOTHED_CORR;'], [[-10, 50], [0, 100], [10, 50]]),
  ...mccScan(4, ['MODALITY=X', 'ENERGY=10.00', 'WEDGE=W60', 'WEDGE_ANGLE=60.00', 'SCAN_CURVETYPE=INPLANE_PROFILE', 'SCAN_DEPTH=100.00', 'CORRECTIONS=SMOOTHED_CORR;'], [[-10, 150], [0, 100], [5, 80], [5, 82], [10, 60]]),
  'END_SCAN_DATA', ''].join('\n');

test('PTW MCC: аппликатор электронов в WEDGE, пересчёт в дозу (IAEA_398), симметризация, профиль в воздухе, клин', () => {
  const [e1, e2, air, w] = parseMcc(MCC_E, 'synthetic-e.mcc').curves;
  assert.equal(e1.meta.modality, 'electron');
  assert.equal(e1.meta.applicator, '6X6');
  assert.equal(e1.meta.wedge, 0);
  assert.equal(e1.meta.quantity, 'dose');
  assert.deepEqual(e1.meta.corrections, ['IAEA_398', 'INTERPOLATED_CORR']);
  assert.equal(e1.warnings.length, 0);
  // камера без пересчёта в дозу — кривая ионизации (R50 не подменяется I50, а пересчитывается из него)
  assert.equal(e2.meta.applicator, '10X10');
  assert.equal(e2.meta.quantity, 'ionization');
  assert.ok(e2.warnings.some((t) => /ионизац/.test(t)));
  assert.equal(air.depthMm, -300);
  assert.equal(air.meta.symmetrized, true);
  assert.ok(air.warnings.some((t) => /воздухе/.test(t)));
  assert.ok(air.warnings.some((t) => /симметризован/.test(t)));
  assert.equal(w.meta.wedge, 60);
  assert.equal(w.meta.wedgeName, 'W60');
  assert.equal(w.meta.applicator, '');
  assert.equal(w.meta.symmetrized, false);
  near(w.points.find((q) => q.x === 5).y, 81, 1e-12);
  assert.equal(w.warnings.length, 1); // одно сообщение о повторе положения
});

// Sun Nuclear: структура как у «Tab-Delimited Scan Output» (File Version 4.0), значения выдуманы.
const SNC = [
  'Tab-Delimited Scan Output',
  'FILE HEADER',
  'File Name\ttest.snctxt\t',
  'File Scan Count\t2\t',
  'BEGIN SCAN',
  'Summary Beam Type\tPhoton\t',
  'Rate Type\tFFF\t',
  'Summary Energy (MV/MeV)\t6\t',
  'Summary FieldSize X (cm)\t10\t',
  'Summary FieldSize Y (cm)\t10\t',
  'Summary Wedge Angle (degrees)\t0.00\t',
  'Summary Scan Type\tDepth Scan\t',
  '',
  'BEGIN DOSE TABLE\t\t',
  'Action\tNormalize\t',
  '\tX (cm)\tY (cm)\tZ (cm)\tRelative Dose (%)',
  '\t0\t0\t10\t63',
  '\t0\t0\t1.5\t100',
  '\t0\t0\t0\t60',
  'END DOSE TABLE',
  'SCAN HEADER',
  'FACILITY INFORMATION',
  'Delivery System Manufacturer\tТест\t',
  'Field Detector Model #\tДетектор\t',
  'DELIVERY SYSTEM',
  'Gantry Angle (degrees)\t0\t',
  'MEASUREMENT DETAILS',
  'Scan Medium\tWater\t',
  'Source to Surface Distance (cm)\t100.00\t',
  'Offset Axis\t\u0000\t',
  'BEGIN RAW DATA\t\t',
  '\tX (cm)\tY (cm)\tZ (cm)\tDelta Time (s)',
  '\t0\t0\t10\t0.1',
  'END RAW DATA',
  'END SCAN\t\t',
  'BEGIN SCAN',
  'Summary Beam Type\tElectron\t',
  'Summary Energy (MV/MeV)\t9\t',
  'Summary Scan Type\tCrossline\t',
  'BEGIN DOSE TABLE\t\t',
  '\tX (cm)\tY (cm)\tZ (cm)\tRelative Dose (%)',
  '\t-1\t0\t2\t50',
  '\t0\t0\t2\t100',
  '\t1\t0\t2\t50',
  'END DOSE TABLE',
  'Source to Surface Distance (cm)\t100.00\t',
  'END SCAN',
].join('\r\n');

test('Sun Nuclear SNCTXT: таблица доз, см → мм, тип по Summary Scan Type, FFF, РИП; сырые данные пропускаются', () => {
  const r = parseSnctxt(SNC, 'test.snctxt');
  assert.equal(r.curves.length, 2);
  const [d, p] = r.curves;
  assert.equal(d.kind, 'pdd');
  assert.deepEqual(d.points.map((q) => q.x), [0, 15, 100]);
  assert.deepEqual(d.points.map((q) => q.y), [60, 100, 63]);
  assert.equal(d.meta.format, 'snctxt');
  assert.equal(d.meta.modality, 'photon');
  assert.equal(d.meta.energy, 6);
  assert.equal(d.meta.fff, true);
  assert.equal(d.meta.ssdCm, 100);
  assert.deepEqual(d.meta.fieldCm, [10, 10]);
  assert.equal(d.meta.gantry, 0);
  assert.equal(d.meta.detector, 'Детектор');
  assert.equal(p.kind, 'x');
  assert.equal(p.depthMm, 20);
  assert.deepEqual(p.points.map((q) => q.x), [-10, 0, 10]);
  assert.equal(p.meta.modality, 'electron');
  assert.ok(p.warnings.some((w) => /не проверены/.test(w)));
  assert.ok(parseSnctxt('Tab-Delimited Scan Output\nBEGIN SCAN\nEND SCAN').error);
});

// IBA OmniPro-Accept ASCII: структура как у «RFA300 ASCII Measurement Dump (BDS format)», значения выдуманы.
const ascBlock = (scn, sts, eds, rows, extra = '') => [
  '#', '# RFA300 ASCII Measurement Dump ( BDS format )', '#',
  '%VNR 1.0', '%MOD \tRAT', '%TYP \tSCN ', `%SCN \t${scn} `, '%FLD \tION ', '%FSZ \t100\t100', '%BMT \tPHO\t    6.0',
  '%SSD \t900', '%WEG \t0', '%GPO \t0', '%CPO \t0', extra,
  `%STS \t${sts.join('\t')} # Start Scan values in mm ( X , Y , Z )`,
  `%EDS \t${eds.join('\t')} # End Scan values in mm ( X , Y , Z )`,
  '#', '#\t  X      Y      Z     Dose', '#',
  ...rows.map((r) => `= \t${r.join('\t')}`),
  ':EOM  # End of Measurement',
].filter(Boolean).join('\r\n');

const ASC = [
  ':MSR \t4\t # No. of measurement in file',
  ':SYS BDS 0 # Beam Data Scanner System',
  ascBlock('DPT', [0, 0, 300], [0, 0, 0], [[0, 0, 300, 20], [0, 0, 15, 100], [0, 0, 0, 50]]),
  ascBlock('PRO', [60, 0, 100], [-60, 0, 100], [[60, 0, 100, 5], [0, 0, 100, 100], [-60, 0, 100, 5]]),
  ascBlock('PRO', [0, -60, 100], [0, 60, 100], [[0, -60, 100, 5], [0, 0, 100, 100], [0, 60, 100, 5]]),
  ascBlock('DIA', [-30, 30, 50], [30, -30, 50], [[-30, 30, 50, 5], [0, 0, 50, 100], [30, -30, 50, 5]]),
  ':EOF # End of File',
].join('\r\n');

test('IBA ASC: измерения :MSR/:EOM, тип по %SCN и %STS/%EDS, мм, поле и РИП, диагональ', () => {
  const r = parseAsc(ASC, 'test.asc');
  assert.equal(r.curves.length, 4);
  const [d, x, y, g] = r.curves;
  assert.equal(d.kind, 'pdd');
  assert.deepEqual(d.points.map((q) => q.x), [0, 15, 300]);
  assert.equal(d.meta.modality, 'photon');
  assert.equal(d.meta.energy, 6);
  assert.equal(d.meta.ssdCm, 90);
  assert.deepEqual(d.meta.fieldCm, [10, 10]);
  assert.equal(d.meta.wedge, 0);
  assert.equal(d.meta.gantry, 0);
  assert.equal(x.kind, 'x');
  assert.equal(x.depthMm, 100);
  assert.deepEqual(x.points.map((q) => q.x), [-60, 0, 60]);
  assert.equal(y.kind, 'y');
  assert.equal(g.kind, 'diag');
  assert.equal(g.meta.diagonal, 'second');
  near(g.points[0].x, -Math.hypot(30, 30), 1e-9);
  assert.equal(d.warnings.length, 0);
  // число измерений не совпадает с :MSR — предупреждение
  assert.ok(parseAsc(ASC.replace(':MSR \t4', ':MSR \t5')).curves[0].warnings.some((w) => /:MSR/.test(w)));
  assert.ok(parseAsc(':MSR 1\n:EOF').error);
});

test('перевод осей файла в IEC 61217: 8 вариантов, знак и перестановка осей, PDD без изменений', () => {
  assert.equal(Object.keys(AXIS_MAPPINGS).length, 8);
  const prof = { kind: 'x', points: [{ x: -10, y: 40 }, { x: 0, y: 100 }, { x: 10, y: 60 }], offAxisMm: 5, meta: {}, warnings: [] };
  const a = applyAxisMapping(prof, 'IEC +X, IEC -Y');
  assert.equal(a.kind, 'x');
  assert.deepEqual(a.points.map((p) => p.y), [40, 100, 60]);
  assert.equal(a.offAxisMm, -5);
  const b = applyAxisMapping(prof, 'IEC -X, IEC +Y');
  assert.equal(b.kind, 'x');
  assert.deepEqual(b.points.map((p) => [p.x, p.y]), [[-10, 60], [0, 100], [10, 40]]);
  const c = applyAxisMapping(prof, 'IEC -Y, IEC +X');
  assert.equal(c.kind, 'y');
  assert.deepEqual(c.points.map((p) => p.y), [60, 100, 40]);
  assert.equal(c.offAxisMm, 5);
  const pdd = { kind: 'pdd', points: [{ x: 0, y: 1 }], meta: {}, warnings: [] };
  assert.equal(applyAxisMapping(pdd, 'IEC -Y, IEC -X'), pdd);
  assert.ok(applyAxisMapping({ ...prof, kind: 'diag' }, 'IEC -X, IEC +Y').warnings.length === 1);
});

// Sun Nuclear XML (snc_fileexport 3.00): структура как в реальном экспорте SNC Dosimetry, значения и названия выдуманы.
const sncP = (name, value) => `<p name="${name}" exporttype="Value" value="${value}" />`;
const sncPoint = (x, y, z) => `<p name="Point" exporttype="Container"><DataPoint exporttype="Container">${sncP('X', x)}${sncP('Y', y)}${sncP('Z', z)}${sncP('Depth', z)}</DataPoint></p>`;
const sncLayer = (n, type, rows) => `<ScanLayer exporttype="Container">${sncP('LayerNumber', n)}${sncP('Type', type)}${sncP('Details', type)}
  <p name="Readings" exporttype="Collection"><ScanReadingCollection exporttype="Collection">
  ${rows.map(([x, y, z, v]) => `<ScanReading exporttype="Container">${sncPoint(x, y, z)}${sncP('RelativeDose', v)}</ScanReading>`).join('\n  ')}
  </ScanReadingCollection></p></ScanLayer>`;
const sncScan = ({ type, dir, angle = 0, layers, ssd = 90, field = 10, from = [5, 0, 10] }) => `<scan><entityinfo /><Scan exporttype="Container">
  ${sncP('MeasurementDate', '2020-01-02T03:04:05Z')}${sncP('EffectivePointOfMeasurement', '0')}
  <p name="Layers" exporttype="Collection"><ScanLayerCollection exporttype="Collection">${layers.join('')}</ScanLayerCollection></p>
  ${sncP('EnergyForDisplay', '6 MV  (FFF)')}${sncP('Type', type)}
  <p name="FieldSize" exporttype="Container"><Field exporttype="Container">${sncP('X', field)}${sncP('Y', field)}${sncP('EnergySource', 'Photon')}</Field></p>
  <p name="Detectors" exporttype="Collection"><ScanDetectorCollection exporttype="Collection">
    <ScanDetector exporttype="Container">${sncP('Type', 'Reference')}<p name="Detector" exporttype="Container"><Detector exporttype="Container">${sncP('Model', 'REF')}</Detector></p></ScanDetector>
    <ScanDetector exporttype="Container">${sncP('Type', 'Field')}<p name="Detector" exporttype="Container"><Detector exporttype="Container">${sncP('Manufacturer', 'Тест')}${sncP('Model', 'K1')}</Detector></p></ScanDetector>
  </ScanDetectorCollection></p>
  ${sncP('SourceSurfaceDistance', ssd.toFixed(2))}
  <p name="Collimation" exporttype="Container"><ScanCollimation exporttype="Container">${sncP('Angle', '0.00')}</ScanCollimation></p>
  <p name="Points" exporttype="Container"><ScanDataPoint exporttype="Container"><p name="From" exporttype="Container"><DataPoint exporttype="Container">${sncP('X', from[0])}${sncP('Y', from[1])}${sncP('Z', from[2])}${sncP('Depth', from[2])}</DataPoint></p></ScanDataPoint></p>
  <p name="Energy" exporttype="Container"><Energy exporttype="Container">${sncP('Source', 'Photon')}${sncP('Amount', '6')}${sncP('DoseRate', 'FlatteningFilterFree')}</Energy></p>
  ${sncP('Location', 'Water')}${sncP('Direction', dir)}${sncP('OffAxisScanAmountX', '0.00')}${sncP('OffAxisScanAmountY', '0.00')}${sncP('IsUsingApplicator', 'false')}
  <p name="Wedge" exporttype="Container"><ScanWedge exporttype="Container">${sncP('Type', 'Open')}${sncP('Angle', '0.00')}</ScanWedge></p>
  ${sncP('Angle', angle)}
</Scan></scan>`;
const SNCXML = `﻿<?xml version="1.0" encoding="utf-8"?>
<snc_fileexport version="3.00" date="01/02/2020 03:04:05">
  <notes>синтетический пример</notes>
  <entityinfo><device><RadiationDevice exporttype="Container">${sncP('Name', 'Ускоритель &amp; Co')}${sncP('Manufacturer', 'Тест')}${sncP('Model', 'Т-1')}
    <p name="Fields" exporttype="Collection"><FieldCollection exporttype="Collection"><Field exporttype="Container">${sncP('X', '2')}</Field></FieldCollection></p>
  </RadiationDevice></device></entityinfo>
  <scans count="3">
  ${sncScan({ type: 'Profile', dir: 'Crossline', layers: [
    sncLayer(1, 'Initial', [[1, 0, 10.01, 25], [0, 0, 10.01, 50], [-1, 0, 10.01, 25]]),
    sncLayer(3, 'Normalize', [[1, 0, 10.01, 50], [0.5, 0, 10.01, 90], [0.5, 0, 10.01, 92], [0, 0, 10.01, 100], [-1, 0, 10.01, 50]]),
    sncLayer(2, 'HalcyonCoordinateAdjustment', [[1, 0, 10, 26], [0, 0, 10, 51], [-1, 0, 10, 26]]),
  ] })}
  ${sncScan({ type: 'PercentDepthDose', dir: 'PercentDepthDose', from: [0, 0, 0], layers: [
    sncLayer(1, 'Initial', [[0, 0, 25, 1], [0, 0, 1.4, 2], [0, 0, 0, 1]]),
    sncLayer(2, 'Normalize', [[0, 0, 25, 30], [0, 0, 10, 62], [0, 0, 1.4, 100], [0, 0, 0, 60]]),
  ] })}
  ${sncScan({ type: 'Profile', dir: 'Diagonal', angle: 45, field: 28, from: [14, 14, 10], layers: [
    sncLayer(1, 'Initial', [[3, 4, 10, 40], [0, 0, 10, 56], [-3, -4, 10, 41]]),
  ] })}
  </scans>
</snc_fileexport>
`;

test('Sun Nuclear XML (.sncxml): последний слой обработки, см → мм, тип по Direction, FFF, детектор, диагональ', () => {
  const r = parseSncxml(SNCXML, 'synthetic.sncxml');
  assert.equal(r.curves.length, 3);
  const [x, d, g] = r.curves;
  assert.equal(x.kind, 'x');
  assert.deepEqual(x.points.map((q) => q.x), [-10, 0, 5, 10]); // слой 3 (Normalize), а не первый по порядку в файле
  assert.deepEqual(x.points.map((q) => q.y), [50, 100, 91, 50]);
  assert.equal(x.depthMm, 100); // номинальная глубина скана (From)
  assert.equal(x.meta.format, 'sncxml');
  assert.equal(x.meta.modality, 'photon');
  assert.equal(x.meta.energy, 6);
  assert.equal(x.meta.fff, true);
  assert.equal(x.meta.ssdCm, 90);
  assert.deepEqual(x.meta.fieldCm, [10, 10]);
  assert.equal(x.meta.wedge, 0);
  assert.equal(x.meta.detector, 'Тест K1'); // детектор поля, а не опорный
  assert.equal(x.meta.device, 'Тест Т-1');
  assert.equal(x.meta.layer, 'Normalize: Normalize');
  assert.equal(x.warnings.length, 1); // повтор положения 5 мм
  assert.equal(d.kind, 'pdd');
  assert.deepEqual(d.points.map((q) => q.x), [0, 14, 100, 250]);
  assert.ok(Number.isNaN(d.depthMm));
  assert.equal(d.warnings.length, 0);
  assert.equal(g.kind, 'diag');
  assert.equal(g.meta.diagonal, 'first');
  assert.equal(g.meta.scanAngle, 45);
  assert.deepEqual(g.points.map((q) => q.x), [-50, 0, 50]); // расстояние от оси со знаком X
  assert.ok(g.warnings.some((t) => /исходное измерение/.test(t)));
  assert.ok(parseSncxml('<snc_fileexport version="3.00"><scans count="0"></scans></snc_fileexport>').error);
  assert.ok(parseSncxml('<other/>').error);
});

test('parseMeasurement выбирает формат по содержимому', () => {
  assert.equal(parseMeasurement(MCC).curves[0].meta.format, 'mcc');
  assert.equal(parseMeasurement(`${header('0,0,0', '0,0,1')}\n0\t1\n1\t2\n`).curves[0].meta.format, 'oncentra');
  assert.equal(parseMeasurement(SNC).curves[0].meta.format, 'snctxt');
  assert.equal(parseMeasurement(ASC).curves[0].meta.format, 'asc');
  assert.equal(parseMeasurement(SNCXML).curves[0].meta.format, 'sncxml');
  assert.equal(parseMeasurement('0 1\n1 2\n').curves[0].meta.format, 'csv');
});

test('таблица выходных факторов и доз на MU', () => {
  const t = 'Particle\tEnergy\tWedge\tGantry\tSSD\tFieldSize\tDepth\tOF\tDose per MU\n'
    + 'Photon\t10\t0\t0\t90\t10x10\t10.00\t1\t0.8\n'
    + 'Photon\t10\t0\t0\t90\t5x5\t10.00\t0.92\t\n'
    + 'Electron\t6\t0\t0\t100\t6x6\t1.3\t0.88\t\n';
  const rows = parseOutputTable(t);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].fieldCm, [10, 10]);
  near(rows[0].dosePerMu, 0.8, 1e-12);
  assert.ok(Number.isNaN(rows[1].dosePerMu));
  assert.equal(rows[2].modality, 'electron');
});
