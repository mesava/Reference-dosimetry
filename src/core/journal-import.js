// Перенос прежних записей выхода в журнал (с 0.83.0): таблица из Excel (копировать — вставить) или CSV — по строке на
// дату, по столбцу на пучок. В ячейке — отклонение выхода от номинала в процентах (у ⁶⁰Co — от ожидаемой мощности
// дозы) или доза на 100 МЕ, Гр (МВ фотоны и электроны; отклонение считается от номинала пучка в «Оборудовании»).
//
// Зачем: контрольная карта и тренд выхода (core/spc.js, journal-spc.js) строятся по истории. У отделения она годами
// копилась в Excel; без неё карта начинается с нуля. Перенесённые значения ложатся в записи журнала как «из таблицы»:
// - у них нет показаний, поправок, камеры и качества пучка — только дата, режим (калибровка или проверка выхода),
//   отклонение (и доза, если дана) и допуск пучка; во вкладке их не открыть, k_pol и k_s из них не берутся,
//   к ним не привязываются пластины;
// - запись за ту же дату, тот же режим и протокол — одна: значение из таблицы добавляется в неё, а измерение
//   вкладки, записанное позже, заменяет значение из таблицы того же пучка; измерение, уже записанное из вкладки,
//   из таблицы не заменяется;
// - смену камеры, электрометра и геометрии перенесённые записи не отмечают: если до перехода на калькулятор менялись
//   оборудование или ускоритель, отметьте «Новый отсчёт карты» у нужной записи;
// - все перенесённые значения аппарата можно удалить одной кнопкой (записи из вкладок не трогаются).
import { L } from './i18n.js';
import { parseNumber, isBlank, parseBeamName } from './units.js';
import { FORM_DEFAULTS } from './photons.js';
import { E_DEFAULTS } from './electrons.js';
import { CO_DEFAULTS } from './cobalt.js';
import { readTolerance } from './common.js';
import { machineOf, beamKind, futureDateError, localToday, upsertSession, uid, SESSION_DEFAULTS } from './journal.js';

export const IMPORT_SOURCE = 'import';
export const isImported = (b) => b?.source === IMPORT_SOURCE;

/** Разбор вставленной таблицы: табуляция (Excel), иначе «;», иначе «,». Пустые строки пропускаются. */
export function parseTable(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').filter((x) => x.trim());
  if (!lines.length) return [];
  const first = lines[0];
  const sep = first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',';
  return lines.map((line) => splitLine(line, sep).map((c) => c.trim()));
}

function splitLine(line, sep) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') { cur = ''; q = true; }
    else if (ch === sep) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
const validIso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
};

/**
 * Дата ячейки → ГГГГ-ММ-ДД или ''. Понимает ДД.ММ.ГГГГ (и Д.М.ГГ, «/», «-»), ГГГГ-ММ-ДД и число дней Excel
 * (с 30.12.1899) — так Excel отдаёт дату, если ячейка в формате «Общий».
 */
export function parseDateCell(s) {
  const t = String(s ?? '').trim().replace(/\s*г\.?$/i, '').split(/[ T]/)[0];
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return validIso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(t);
  if (m) return validIso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  if (/^\d{5}$/.test(t)) {
    const n = Number(t);
    if (n >= 20000 && n <= 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
  }
  return '';
}

/** Режим записи из ячейки: 'cal' | 'check' | '' (не распознан). */
export function parseModeCell(s) {
  const t = String(s ?? '').trim().toLowerCase();
  if (!t) return '';
  if (/^(к|калиб|cal|абс)/.test(t)) return 'cal';
  if (/^(п|пров|check|ежедн|ежемес|еженед|qa|контр)/.test(t)) return 'check';
  return '';
}

const normName = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\u0308/g, '') // ё как е
    .replace(/х/g, 'x')
    .replace(/мэв/g, 'mev')
    .replace(/мв/g, 'mv')
    .replace(/[\s_\-.,;:()[\]«»"']+/g, '');
const isElectronName = (s) => /мэв|mev|\d\s*e\b|электр/i.test(String(s ?? ''));

/** Пучок аппарата для заголовка столбца: сначала совпадение названия, затем энергия и вид (единственный подходящий). */
export function matchBeam(machine, header) {
  const beams = machine?.beams ?? [];
  const h = normName(header);
  if (!h) return null;
  const exact = beams.find((b) => normName(b.name) === h);
  if (exact) return exact;
  if (/co|кобальт/i.test(String(header))) {
    const co = beams.filter((b) => beamKind(b) === 'cobalt');
    return co.length === 1 ? co[0] : null;
  }
  const p = parseBeamName(header);
  if (!Number.isFinite(p.energy)) return null;
  const kind = isElectronName(header) ? 'electron' : 'photon';
  const fits = beams.filter((b) => {
    if (beamKind(b) !== kind) return false;
    const q = parseBeamName(b.name);
    if (q.energy !== p.energy) return false;
    return kind === 'electron' || p.fff === null || (q.fff ?? false) === p.fff;
  });
  if (fits.length === 1) return fits[0];
  // «6» без признака: пучок со сглаживающим фильтром, если он один
  const wff = fits.filter((b) => !parseBeamName(b.name).fff);
  return p.fff === null && wff.length === 1 ? wff[0] : null;
}

/**
 * Роли столбцов по заголовку: 'date' (первый столбец с «дата»/«date», иначе первый), 'mode' («режим», «вид», «mode»),
 * 'beam' (с beamId) или 'skip'.
 */
export function guessColumns(header, machine) {
  const cols = header.map((h, index) => ({ index, header: h, role: 'skip', beamId: '' }));
  const dateCol = cols.find((c) => /дата|date/i.test(c.header)) ?? cols[0];
  if (dateCol) dateCol.role = 'date';
  const used = new Set();
  for (const c of cols) {
    if (c.role !== 'skip') continue;
    if (/^(режим|вид|тип|mode|type)(?![\p{L}\p{N}])/iu.test(c.header.trim())) {
      c.role = 'mode';
      continue;
    }
    const b = matchBeam(machine, c.header);
    if (b && !used.has(b.id)) {
      c.role = 'beam';
      c.beamId = b.id;
      used.add(b.id);
    }
  }
  return cols;
}

/** Номинал, допуск и точка номинала пучка из «Оборудования». */
function beamNorm(beam) {
  const kind = beamKind(beam);
  const f = { ...(kind === 'electron' ? E_DEFAULTS : kind === 'cobalt' ? CO_DEFAULTS : FORM_DEFAULTS), ...(beam.form || {}) };
  const noop = () => {};
  const opts = { add: noop, parseNumber, isBlank };
  if (kind === 'cobalt') return { kind, nominal: NaN, tol: readTolerance(f.co_tol, { ...opts, field: 'co_tol', expected: true }), at: f.co_dd_on && f.co_ref_at !== 'zref' ? 'zmax' : 'zref' };
  if (kind === 'electron') return { kind, nominal: parseNumber(f.e_nominal), tol: readTolerance(f.e_tol, { ...opts, field: 'e_tol' }), at: f.e_dd_on && f.e_nominal_at !== 'zref' ? 'zmax' : 'zref' };
  return { kind, nominal: parseNumber(f.dd_nominal), tol: readTolerance(f.dd_tol, { ...opts, field: 'dd_tol' }), at: f.dd_on && f.dd_nominal_at !== 'zref' ? 'dmax' : 'zref' };
}

const cellNumber = (raw) => parseNumber(String(raw ?? '').replace(/%$/, '').trim());

/**
 * План переноса: что ляжет в журнал и что пропущено. opts: machineId, rows (parseTable), columns (guessColumns, можно
 * поправить), valueKind 'dev' (отклонение, %) | 'dose' (Гр на 100 МЕ), mode — режим строк без столбца «режим»
 * ('check' | 'cal'), today. Первая строка — заголовок. Возвращает { items, skipped, errors, count }:
 * items — [{ date, mode, beamId, deviation, value, tol, status, at, line }], skipped — [{ line, text }].
 */
export function planImport(j, { machineId, rows, columns, valueKind = 'dev', mode = 'check', today = localToday() }) {
  const machine = machineOf(j, machineId);
  const errors = [];
  if (!machine || machine.kind === 'kv' || machine.kind === 'brachy') errors.push(L('Выберите аппарат с пучками МВ или ⁶⁰Co.', 'Select a machine with MV or ⁶⁰Co beams.'));
  if (!rows?.length || rows.length < 2) errors.push(L('Вставьте таблицу: первая строка — заголовки (дата и названия пучков), ниже — по строке на дату.', 'Paste a table: the first row holds the headings (date and beam names), then one row per date.'));
  const cols = columns ?? (rows?.length ? guessColumns(rows[0], machine) : []);
  const dateCol = cols.find((c) => c.role === 'date');
  const modeCol = cols.find((c) => c.role === 'mode');
  const beamCols = cols.filter((c) => c.role === 'beam' && machine?.beams.some((b) => b.id === c.beamId));
  if (!errors.length && !dateCol) errors.push(L('Укажите столбец с датой.', 'Select the date column.'));
  if (!errors.length && !beamCols.length) errors.push(L('Ни один столбец не сопоставлен с пучком аппарата: выберите пучок под заголовком столбца.', 'No column is matched to a beam of the machine: select a beam under the column heading.'));
  if (errors.length) return { items: [], skipped: [], errors, count: 0, columns: cols };
  const beamById = new Map(machine.beams.map((b) => [b.id, b]));
  const norms = new Map(beamCols.map((c) => [c.beamId, beamNorm(beamById.get(c.beamId))]));
  for (const c of beamCols) {
    const n = norms.get(c.beamId);
    const name = beamById.get(c.beamId).name;
    if (valueKind === 'dose' && n.kind === 'cobalt') errors.push(L(`${name}: у ⁶⁰Co переносится только отклонение от ожидаемой мощности дозы, %.`, `${name}: for ⁶⁰Co only the deviation from the expected dose rate, %, can be imported.`));
    else if (valueKind === 'dose' && !(n.nominal > 0)) errors.push(L(`${name}: не задан номинальный выход пучка («Оборудование» или вкладка пучка) — дозу не с чем сравнить.`, `${name}: the nominal output of the beam is not set (Equipment or the beam tab) — the dose cannot be compared.`));
  }
  if (errors.length) return { items: [], skipped: [], errors, count: 0, columns: cols };
  const items = [];
  const skipped = [];
  const seen = new Set();
  const proto = (s) => (s.protocol === 'tg51' ? 'tg51' : 'trs');
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const line = r + 1;
    const rawDate = row[dateCol.index] ?? '';
    if (beamCols.every((c) => isBlank(row[c.index])) && isBlank(rawDate)) continue;
    const date = parseDateCell(rawDate);
    if (!date) {
      skipped.push({ line, text: L(`дата «${rawDate}» не распознана`, `date "${rawDate}" not recognized`) });
      continue;
    }
    const future = futureDateError(date, today);
    if (future) {
      skipped.push({ line, text: L(`дата ${rawDate} позже сегодняшней`, `date ${rawDate} is later than today`) });
      continue;
    }
    let m = mode;
    if (modeCol && !isBlank(row[modeCol.index])) {
      m = parseModeCell(row[modeCol.index]);
      if (!m) {
        skipped.push({ line, text: L(`режим «${row[modeCol.index]}» не распознан (калибровка или проверка)`, `mode "${row[modeCol.index]}" not recognized (calibration or check)`) });
        continue;
      }
    }
    const session = j.sessions.find((s) => s.machineId === machineId && s.date === date && s.mode === m && proto(s) === 'trs');
    for (const c of beamCols) {
      const raw = row[c.index];
      if (isBlank(raw)) continue;
      const name = beamById.get(c.beamId).name;
      const v = cellNumber(raw);
      if (!Number.isFinite(v)) {
        skipped.push({ line, text: L(`${name}: «${raw}» — не число`, `${name}: "${raw}" is not a number`) });
        continue;
      }
      const key = `${date}|${m}|${c.beamId}`;
      if (seen.has(key)) {
        skipped.push({ line, text: L(`${name}: дата ${rawDate} повторяется — взята первая строка`, `${name}: date ${rawDate} repeats — the first row is taken`) });
        continue;
      }
      const old = session?.beams.find((b) => b.beamId === c.beamId);
      if (old && !isImported(old)) {
        skipped.push({ line, text: L(`${name}: за ${rawDate} в журнале уже есть измерение — оставлено оно`, `${name}: the journal already has a measurement for ${rawDate} — it is kept`) });
        continue;
      }
      const n = norms.get(c.beamId);
      let deviation = v;
      let value = NaN;
      if (valueKind === 'dose') {
        if (!(v > 0.5 && v < 2)) {
          skipped.push({ line, text: L(`${name}: доза ${raw} Гр на 100 МЕ вне разумных пределов (0,5–2)`, `${name}: dose ${raw} Gy per 100 MU is out of the reasonable range (0.5–2)`) });
          continue;
        }
        value = v;
        deviation = (v / n.nominal - 1) * 100;
      } else if (!(Math.abs(v) <= 20)) {
        skipped.push({ line, text: L(`${name}: отклонение ${raw} % больше 20 % — проверьте, не доза ли это`, `${name}: deviation ${raw} % exceeds 20 % — check whether it is a dose`) });
        continue;
      }
      seen.add(key);
      items.push({ line, date, mode: m, beamId: c.beamId, deviation, value, tol: n.tol, at: n.at, status: Math.abs(deviation) > n.tol ? 'out' : 'ok', replaces: !!old });
    }
  }
  return { items, skipped, errors, count: items.length, columns: cols };
}

/** Итог перенесённого значения — в том же виде, что beamSummary, без показаний и поправок. */
export function importedSummary(it) {
  return {
    ok: true,
    hasValue: Number.isFinite(it.value),
    value: it.value,
    at: it.at,
    DperMU: NaN,
    DmaxPerMU: NaN,
    deviation: it.deviation,
    tol: it.tol,
    status: it.status,
    source: 'main',
    preDeviation: NaN,
    ksRaw: NaN,
    kpolRaw: NaN,
    ksFixed: false,
    kQ: NaN,
    kQName: 'k_Q',
    quality: NaN,
    ndw: NaN,
    kelec: NaN,
    errors: 0,
    warns: 0,
  };
}

/** Перенести план в журнал. Возвращает { journal, added, sessions } — sessions: сколько записей создано. */
export function applyImport(j, machineId, plan) {
  let out = j;
  let created = 0;
  const groups = new Map();
  for (const it of plan.items) {
    const key = `${it.date}|${it.mode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const stamp = new Date().toISOString();
  for (const list of groups.values()) {
    const { date, mode } = list[0];
    const base = out.sessions.find((s) => s.machineId === machineId && s.date === date && s.mode === mode && s.protocol !== 'tg51');
    const entries = list.map((it) => ({ beamId: it.beamId, kind: beamKind(machineOf(out, machineId)?.beams.find((b) => b.id === it.beamId)), include: true, chamberId: '', electrometerId: '', source: IMPORT_SOURCE, summary: importedSummary(it) }));
    const ids = new Set(entries.map((e) => e.beamId));
    if (!base) created++;
    const session = base
      ? { ...base, beams: [...base.beams.filter((b) => !(ids.has(b.beamId) && isImported(b))), ...entries], saved: stamp }
      : { ...SESSION_DEFAULTS, id: uid('s'), machineId, date, mode, protocol: 'trs', staff: [''], env: { ...SESSION_DEFAULTS.env }, beams: entries, saved: stamp };
    out = upsertSession(out, session);
  }
  return { journal: out, added: plan.items.length, sessions: created };
}

/** Сколько перенесённых значений у аппарата. */
export const importedCount = (j, machineId) => j.sessions.filter((s) => s.machineId === machineId).reduce((n, s) => n + s.beams.filter(isImported).length, 0);

/** Удалить все перенесённые значения аппарата; записи, где не осталось пучков, удаляются. */
export function removeImported(j, machineId) {
  const sessions = [];
  for (const s of j.sessions) {
    if (s.machineId !== machineId || !s.beams.some(isImported)) sessions.push(s);
    else if (s.beams.some((b) => !isImported(b)) || (s.checks ?? []).length) sessions.push({ ...s, beams: s.beams.filter((b) => !isImported(b)) });
  }
  return { ...j, sessions };
}
