// Раздел «Система планирования», отчёт о вводе модели в работу (с 0.97.0).
//
// Источник: AAPM MPPG 5.b (Geurts et al. 2022), разд. 9: «Through the entire commissioning process, it is imperative to
// maintain clear and thorough documentation of the tests performed, equipment used, results, and findings. This
// documentation must be compiled into a final commissioning report by the QMP»; прил. A «Dose Algorithm Commissioning
// Checklist» — пункты 1–9 с допусками (пункты 1–4 — организационные, отмечаются физиком; 5.1–8.4 — тесты реестра; 9 —
// плановый контроль); разд. 9 — ограничения модели и независимая проверка (peer review). Сводка клинических случаев —
// IAEA TECDOC-1583, прил. A, табл. A.18.
import { L } from './i18n.js';
import { tpsOf, registry, checkStatus } from './tps.js';
import { tecdocSummary } from './tps-tecdoc.js';
import { tpsBeams } from './tps.js';

/** Организационные пункты прил. A (отмечаются физиком). */
export const REPORT_ITEMS = [
  { id: '1-2', title: () => L('Медицинский физик знает алгоритмы и обучен работе с ними', 'QMP understands the algorithms and has received proper training') },
  { id: '2', title: () => L('Составлен график: измерения, моделирование и проверка алгоритмов', 'Schedule to acquire data, model and verify the dose algorithms') },
  { id: '3', title: () => L('Учтены указания производителя по набору данных', 'Manufacturer’s guidance for data acquisition consulted') },
  { id: '3.A', title: () => L('Проверены работа и калибровка измерительного оборудования', 'Operation and calibration of measurement equipment verified') },
  { id: '3.B', title: () => L('Получены данные калибровки КТ (числа КТ → плотность)', 'Appropriate CT calibration data acquired') },
  { id: '3.C', title: () => L('Выбраны детекторы и поправки для малых полей', 'Detectors and corrections for small field measurements reviewed') },
  { id: '3.D', title: () => L('Проверены исходные данные (сравнение с опубликованными, ошибки, импорт в систему)', 'Raw data reviewed (published data, errors, import into the TPS)') },
  { id: '4', title: () => L('Модель построена по инструкции производителя, сверена с опубликованными данными для той же машины и системы', 'Modelled per manufacturer’s instructions, compared with published data for the same machine/TPS') },
];
export const REPORT_DECISIONS = {
  accept: () => L('принята в клиническую работу', 'accepted for clinical use'),
  limited: () => L('принята с ограничениями (раздел «Ограничения модели»)', 'accepted with limitations (Model limitations section)'),
  reject: () => L('не принята', 'not accepted'),
};
export const REPORT_DEFAULTS = { items: {}, limits: '', peer: '', decision: '', date: '' };

/** Нормализация отчёта из файла журнала. */
export function normalizeReport(r) {
  const x = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  const items = x.items && typeof x.items === 'object' && !Array.isArray(x.items) ? x.items : {};
  return {
    items: Object.fromEntries(Object.entries(items).filter(([k]) => REPORT_ITEMS.some((i) => i.id === k)).map(([k, v]) => [k, { done: !!v?.done, note: String(v?.note ?? '') }])),
    limits: String(x.limits ?? ''),
    peer: String(x.peer ?? ''),
    decision: x.decision in REPORT_DECISIONS ? x.decision : '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(x.date ?? '')) ? x.date : '',
  };
}

/** Изменить отчёт системы: patch { items: { id: { done, note } }, limits, peer, decision, date }. */
export function setTpsReport(j, tpsId, patch) {
  const s = tpsOf(j, tpsId);
  if (!s) return null;
  const cur = normalizeReport(s.report);
  const items = { ...cur.items };
  for (const [k, v] of Object.entries(patch?.items ?? {})) items[k] = { ...(items[k] ?? { done: false, note: '' }), ...v };
  s.report = normalizeReport({ ...cur, ...patch, items });
  return s.report;
}

/**
 * Данные отчёта: система, по алгоритмам — реестр (тесты 5.1–9.1 по пучкам) и клинические случаи TECDOC-1583, счёт
 * итогов. { tps, report, algs: [{ alg, reg, tecdoc: [{ beam, last }] }], counts, ready } или null.
 */
export function tpsReport(j, tpsId) {
  const tps = tpsOf(j, tpsId);
  if (!tps) return null;
  const counts = { pass: 0, out: 0, none: 0, na: 0 };
  const algs = (tps.algorithms ?? []).map((alg) => {
    const reg = registry(j, tps.id, alg.id);
    for (const k of Object.keys(counts)) counts[k] += reg.counts[k];
    const beams = tpsBeams(j, tps).filter((b) => b.kind === 'photon');
    const tecdoc = beams.map((b) => ({ beam: b, last: tecdocSummary(j, { tpsId: tps.id, algId: alg.id, beamId: b.beam.id }) })).filter((x) => Object.keys(x.last).length);
    const tecdocOut = tecdoc.some((x) => Object.values(x.last).some((c) => checkStatus(c) === 'out'));
    return { alg, reg, tecdoc, tecdocOut };
  });
  const report = normalizeReport(tps.report);
  const itemsDone = REPORT_ITEMS.filter((i) => report.items[i.id]?.done).length;
  return { tps, report, algs, counts, itemsDone, ready: counts.out === 0 && counts.none === 0 && itemsDone === REPORT_ITEMS.length };
}
