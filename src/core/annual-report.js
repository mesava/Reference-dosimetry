// Годовой отчёт по аппарату (с 0.91.0): сводка журнала за период — по каждому пучку калибровки в воде (плановые и
// внеплановые с причинами), измерения выхода (число, разброс, вне порога, самый длинный перерыв, сигналы контрольной
// карты), качество пучка, PDD и профили, выходные факторы, состояние на конец периода; дозиметры, которыми мерили
// (свидетельство на конец периода, проверки ⁹⁰Sr и второй камерой); ремонт и сервис аппарата за период.
//
// Внеплановая калибровка — калибровка пучка, перед которой у пучка была отметка «нужна внеплановая калибровка»
// (core/beam-status.js, правило 0.90.0): состояние пучка считается по журналу до дня калибровки (ремонт — включая этот
// день) с методикой отделения, действующей сейчас. Остальные калибровки — плановые.
//
// Сроки и пороги — методика отделения (j.policy; по умолчанию AAPM MPPG 8.b, табл. 4). Отчёт — для внутреннего
// контроля качества отделения: форма его в TRS-398 Rev.1 и MPPG 8.b не задана (MPPG 8.b, разд. 9.2: результаты
// проверок документируются и просматриваются физиком; AAPM TG-142, разд. II.C — ежегодный обзор программы QA).
import { L } from './i18n.js';
import { machineOf, beamKind, chamberOf, chamberText, certText, chamberOnDate, electrometerOf, electrometerText, dayNumber, localToday, orgText } from './journal.js';
import { policyOf, servicesOf, serviceHits, SERVICE_KINDS, serviceNeedsText, beamStatus, machineStatus } from './beam-status.js';
import { qualitySeries, qualityParamText, QUALITY_TOL_DEFAULT } from './journal-quality.js';
import { depthKeys, depthSeries } from './depth-dose.js';
import { profileSeries } from './scan-profile.js';
import { ofKeys, ofRecords } from './output-factors.js';
import { sourceSeries } from './check-source.js';
import { checkPairs, checkChart } from './journal-check.js';
import { beamChart } from './journal-spc.js';
import { platesPoints } from './plates.js';
import { IMPORT_SOURCE } from './journal-import.js';

const fin = Number.isFinite;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const inside = (date, from, to) => ISO.test(String(date ?? '')) && date >= from && date <= to;
const addDays = (iso, days) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Ошибка периода отчёта или ''. */
export function periodError(from, to) {
  if (!ISO.test(String(from ?? '')) || !fin(dayNumber(from))) return L('укажите начало периода', 'enter the start of the period');
  if (!ISO.test(String(to ?? '')) || !fin(dayNumber(to))) return L('укажите конец периода', 'enter the end of the period');
  if (to < from) return L('конец периода раньше начала', 'the period ends before it starts');
  return '';
}

/** Период «год»: с 1 января по 31 декабря, но не позже сегодняшнего дня. */
export function yearPeriod(year, today = localToday()) {
  const from = `${year}-01-01`;
  const end = `${year}-12-31`;
  return { from, to: end < today ? end : today };
}

/** Годы, в которые у аппарата есть записи (по убыванию), и текущий год. */
export function reportYears(j, machineId, today = localToday()) {
  const ys = new Set([today.slice(0, 4)]);
  const add = (d) => ISO.test(String(d ?? '')) && ys.add(String(d).slice(0, 4));
  const m = machineOf(j, machineId);
  const beamIds = new Set((m?.beams ?? []).map((b) => b.id));
  for (const s of j.sessions ?? []) if (s.machineId === machineId) add(s.date);
  for (const p of j.plateChecks ?? []) if (beamIds.has(p.beamId)) add(p.date);
  for (const x of [...(j.scanChecks ?? []), ...(j.ofChecks ?? [])]) if (beamIds.has(x.beamId)) add(x.date);
  for (const sv of j.services ?? []) if (sv.machineId === machineId) add(sv.date);
  return [...ys].sort().reverse();
}

/**
 * Журнал на дату: записи не позже to (ремонт — не позже serviceTo), свидетельства камер — действовавшие на to.
 * Нужен, чтобы посчитать состояние пучка на конец периода или накануне калибровки.
 */
export function journalUntil(j, to, serviceTo = to) {
  const upTo = (arr, last = to) => (arr ?? []).filter((x) => ISO.test(String(x.date ?? '')) && x.date <= last);
  return {
    ...j,
    sessions: upTo(j.sessions),
    plateChecks: upTo(j.plateChecks),
    scanChecks: upTo(j.scanChecks),
    ofChecks: upTo(j.ofChecks),
    sourceChecks: upTo(j.sourceChecks),
    services: upTo(j.services, serviceTo),
    chambers: (j.chambers ?? []).map((ch) => {
      const on = chamberOnDate(ch, to);
      // свидетельство, выданное после конца периода, на эту дату ещё не действовало
      return on === ch && ISO.test(String(ch.calDate ?? '')) && ch.calDate > to ? { ...ch, calDate: '', dueDate: '' } : on;
    }),
  };
}

/** Простая статистика ряда: n, среднее, СКО (n − 1), мин., макс. */
function stats(values) {
  const v = values.filter(fin);
  const n = v.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN, min: NaN, max: NaN };
  const mean = v.reduce((a, x) => a + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : NaN;
  return { n, mean, sd, min: Math.min(...v), max: Math.max(...v) };
}

/** Измерения выхода пучка (записи журнала и пластины) по датам: { date, mode, found (до подстройки), left, tol, imported }. */
function outputMeasurements(j, machineId, beamId) {
  const out = [];
  for (const s of j.sessions ?? []) {
    if (s.machineId !== machineId || !fin(dayNumber(s.date))) continue;
    const b = (s.beams ?? []).find((x) => x.beamId === beamId && x.include !== false && fin(x.summary?.deviation) && (x.source === IMPORT_SOURCE || x.summary.ok));
    if (!b) continue;
    const sum = b.summary;
    const adjusted = sum.source === 'recal' && fin(sum.preDeviation);
    out.push({ date: s.date, mode: s.mode === 'check' ? 'check' : 'cal', found: adjusted ? sum.preDeviation : sum.deviation, left: sum.deviation, adjusted, tol: sum.tol, imported: b.source === IMPORT_SOURCE, chamberId: b.chamberId || '', quality: sum.quality, sessionId: s.id });
  }
  for (const p of platesPoints(j, beamId)) out.push({ date: p.date, mode: 'plates', found: p.value, left: p.value, adjusted: false, tol: p.tol });
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** Перерывы между измерениями выхода в периоде (от последнего измерения до него и до конца периода), сутки. */
function gapsOf(dates, from, to) {
  const before = dates.filter((d) => d < from).at(-1);
  const inPer = dates.filter((d) => d >= from && d <= to);
  // без измерений до периода (пучок начали мерить в периоде) перерыв считается от первого измерения
  const pts = [...(before ? [before] : []), ...inPer];
  const gaps = [];
  for (let i = 1; i < pts.length; i += 1) gaps.push({ from: pts[i - 1], to: pts[i], days: dayNumber(pts[i]) - dayNumber(pts[i - 1]) });
  const lastDate = pts.at(-1);
  if (lastDate && lastDate < to) gaps.push({ from: lastDate, to, days: dayNumber(to) - dayNumber(lastDate), open: true });
  return gaps;
}

/**
 * Отчёт по аппарату за период [from, to].
 * @returns {{ machine, org, from, to, policy, beams: BeamReport[], dosimetry: { chambers, electrometers }, services, error }}
 */
export function annualReport(j, machineId, { from, to, tolKey = QUALITY_TOL_DEFAULT } = {}) {
  const error = periodError(from, to);
  const m = machineOf(j, machineId);
  if (error || !m) return { machine: m, org: orgText(j), from, to, error: error || L('аппарат не найден', 'machine not found'), beams: [], dosimetry: { chambers: [], electrometers: [] }, services: [] };
  const pol = policyOf(j);
  const atEnd = journalUntil(j, to);
  const endStatus = new Map(machineStatus(atEnd, machineId, { today: to, tolKey }).map((st) => [st.beam.id, st]));
  const beams = [];
  const usedChambers = new Map();
  const usedElectrometers = new Map();

  for (const beam of m.beams) {
    const kind = beamKind(beam);
    const all = outputMeasurements(j, machineId, beam.id);
    const meas = all.filter((x) => inside(x.date, from, to));
    const active = beam.active !== false;
    // пучок без измерений в периоде и выведенный из работы — не в отчёте
    const hasScan = (j.scanChecks ?? []).some((x) => x.beamId === beam.id && inside(x.date, from, to));
    const hasOf = (j.ofChecks ?? []).some((x) => x.beamId === beam.id && inside(x.date, from, to));
    if (!active && !meas.length && !hasScan && !hasOf) continue;

    // калибровки: плановые и внеплановые (с причинами — состояние пучка накануне)
    const cals = meas.filter((x) => x.mode === 'cal').map((c) => {
      const prev = addDays(c.date, -1);
      const st = beamStatus(journalUntil(j, prev, c.date), machineId, beam.id, { today: c.date, tolKey });
      const why = (st?.reasons ?? []).filter((r) => r.level === 'recal');
      const ch = c.chamberId ? chamberOf(j, c.chamberId) : null;
      return { date: c.date, found: c.found, left: c.left, adjusted: c.adjusted, imported: c.imported, chamber: ch ? chamberText(ch) : '', unscheduled: why.length > 0, reasons: why };
    });

    // выход: все измерения периода «как найдено» (до подстройки)
    const st = stats(meas.map((x) => x.found));
    const overOf = (x) => Math.abs(x.found) > (x.mode === 'cal' ? pol.calLimit : pol.checkLimit) + 1e-9;
    const gaps = gapsOf(all.map((x) => x.date), from, to);
    const maxGap = gaps.reduce((a, g) => (g.days > (a?.days ?? -1) ? g : a), null);
    const chart = beamChart(j, machineId, beam.id);
    const signals = chart.points.filter((p) => p.signals?.length && inside(p.date, from, to) && p.stage !== 'found').map((p) => ({ date: p.date, value: p.value, kind: p.signals.includes('3s') ? '3s' : 'cusum' }));
    const output = {
      ...st,
      nCal: meas.filter((x) => x.mode === 'cal').length,
      nWater: meas.filter((x) => x.mode === 'check').length,
      nPlates: meas.filter((x) => x.mode === 'plates').length,
      over: meas.filter(overOf).map((x) => ({ date: x.date, mode: x.mode, value: x.found })),
      maxGap,
      gapsOver: gaps.filter((g) => g.days > pol.checkDays),
      signals,
    };

    // качество пучка по калибровкам
    const quality = kind === 'cobalt' ? [] : qualitySeries(j, machineId, { tolKey }).filter((s) => s.beam.id === beam.id).flatMap((s) => {
      const t = qualityParamText(s.param);
      return s.points.filter((p) => inside(p.date, from, to)).map((p) => ({ date: p.date, name: t.name, unit: t.devUnit, digits: t.digits, value: p.value, deviation: p.deviation, status: p.status, tol: s.tol, r50: s.param === 'r50' }));
    }).sort((a, b) => String(a.date).localeCompare(String(b.date)));

    // PDD и профили из файлов сканера
    const scan = { n: 0, nOut: 0, dates: [] };
    if (kind !== 'cobalt') {
      const series = [
        ...depthKeys(j, beam.id).map((key) => depthSeries(j, beam.id, { key, tolKey })),
        ...[...new Set((j.scanChecks ?? []).filter((x) => x.kind === 'profile' && x.beamId === beam.id).map((x) => x.key))].map((key) => profileSeries(j, beam.id, key, { tolKey })),
      ];
      for (const s of series) {
        for (const p of s?.points ?? []) {
          if (p.status === 'base' || !inside(p.date, from, to)) continue;
          scan.n += 1;
          if (p.status === 'out') scan.nOut += 1;
          scan.dates.push(p.date);
        }
      }
      scan.dates = [...new Set(scan.dates)].sort();
    }

    // выходные факторы
    const ofr = ofKeys(j, beam.id).flatMap((key) => ofRecords(j, beam.id, key)).filter((r) => inside(r.date, from, to));
    const of = { n: ofr.length, fields: ofr.reduce((a, r) => a + (r.summary?.nCompared ?? 0), 0), nOut: ofr.reduce((a, r) => a + (r.summary?.nOut ?? 0), 0), dates: [...new Set(ofr.map((r) => r.date))].sort() };

    // ремонт, касавшийся пучка
    const services = servicesOf(j, machineId).filter((sv) => inside(sv.date, from, to) && serviceHits(sv, beam.id)).length;

    beams.push({ beam, kind, active, cals, output, quality, scan, of, services, end: endStatus.get(beam.id) ?? null });

    // дозиметры, которыми мерили выход пучков аппарата в периоде
    for (const s of j.sessions ?? []) {
      if (s.machineId !== machineId || !inside(s.date, from, to)) continue;
      for (const b of s.beams ?? []) {
        if (b.beamId !== beam.id || b.source === IMPORT_SOURCE) continue;
        if (b.chamberId) usedChambers.set(b.chamberId, (usedChambers.get(b.chamberId) ?? 0) + 1);
        if (b.electrometerId) usedElectrometers.set(b.electrometerId, (usedElectrometers.get(b.electrometerId) ?? 0) + 1);
      }
    }
  }

  // камеры: свидетельство на конец периода, ⁹⁰Sr и вторая камера за период
  const pairs = checkPairs(j, machineId);
  const chambers = [...usedChambers.keys()].map((id) => {
    const ch = chamberOf(j, id);
    if (!ch) return null;
    const on = (atEnd.chambers ?? []).find((x) => x.id === id) ?? ch;
    const ss = sourceSeries(j, id);
    const src = ss.chart.points.filter((p) => inside(p.date, from, to));
    const second = pairs.filter((p) => p.workChamberId === id).flatMap((p) => checkChart(j, p).chart.points.filter((x) => inside(x.date, from, to)).map((x) => ({ ...x, pair: p })));
    return {
      id,
      text: chamberText(ch),
      cert: certText(on),
      dueDate: ISO.test(String(on.dueDate ?? '')) ? on.dueDate : ISO.test(String(on.calDate ?? '')) ? addDays(on.calDate, 3 * 365) : '',
      dueAssumed: !ISO.test(String(on.dueDate ?? '')) && ISO.test(String(on.calDate ?? '')),
      uses: usedChambers.get(id),
      source: { ...stats(src.map((p) => p.value)), nOut: src.filter((p) => p.status === 'out').length, nSignals: src.filter((p) => p.signals?.length).length },
      second: { n: second.length, nSignals: second.filter((x) => x.signals?.length).length },
    };
  }).filter(Boolean);
  const electrometers = [...usedElectrometers.keys()].map((id) => {
    const el = electrometerOf(j, id);
    return el ? { id, text: electrometerText(el), dueDate: ISO.test(String(el.dueDate ?? '')) ? el.dueDate : '', uses: usedElectrometers.get(id) } : null;
  }).filter(Boolean);

  const services = servicesOf(j, machineId).filter((sv) => inside(sv.date, from, to)).map((sv) => ({
    ...sv,
    kindText: SERVICE_KINDS[sv.kind]?.text() ?? '',
    needsText: serviceNeedsText(sv.needs),
    beamNames: sv.beams?.length ? sv.beams.map((id) => m.beams.find((b) => b.id === id)?.name ?? '—') : [],
  }));

  return { machine: m, org: orgText(j), from, to, policy: pol, beams, dosimetry: { chambers, electrometers }, services, error: '' };
}

/** Итог отчёта для заключения: число калибровок (внеплановых), измерений выхода, вне порога, пучков с отметкой на конец. */
export function reportTotals(rep) {
  const t = { cals: 0, unscheduled: 0, outputs: 0, over: 0, gapsOver: 0, signals: 0, recalAtEnd: [], verifyAtEnd: [], services: rep.services?.length ?? 0 };
  for (const b of rep.beams ?? []) {
    t.cals += b.cals.length;
    t.unscheduled += b.cals.filter((c) => c.unscheduled).length;
    t.outputs += b.output.n;
    t.over += b.output.over.length;
    t.gapsOver += b.output.gapsOver.length;
    t.signals += b.output.signals.length;
    if (b.end?.recal) t.recalAtEnd.push(b.beam.name);
    else if (b.end?.verify) t.verifyAtEnd.push(b.beam.name);
  }
  return t;
}
