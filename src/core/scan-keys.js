// Ключ базовой кривой PDD (с 0.87.0): у пучка своя база на каждое сочетание РИП, размера поля, аппликатора (электроны)
// и клина — как у профилей (core/scan-profile.js, profileKey). Модуль без зависимостей: им пользуется и перенос
// журналов до 0.87.0 (core/journal.js), где у пучка была одна база beam.scanBase.pdd.
// Пример: 'pdd@100@10x10', 'pdd@100@10x10@a10x10', 'pdd@90@20x20@w60'; '?' — значение не записано в файле.

const r1 = (v) => String(Math.round(v * 10) / 10);

/** Ключ по условиям кривой (core/depth-dose.js, curveConditions). */
export function pddKey(c = {}) {
  const ssd = Number(c?.ssdCm);
  const f0 = Number(c?.fieldCm?.[0]);
  const f1 = Number(c?.fieldCm?.[1]);
  // РИП — до целого сантиметра (допуск «тех же условий» ±0,5 см), поле — до 0,1 см, как у профилей
  const s = c?.ssdCm != null && Number.isFinite(ssd) ? String(Math.round(ssd)) : '?';
  const f = c?.fieldCm?.[0] != null && Number.isFinite(f0) ? `${r1(f0)}x${r1(c?.fieldCm?.[1] != null && Number.isFinite(f1) ? f1 : f0)}` : '?';
  const app = String(c?.applicator ?? '').replace(/[@#\s]+/g, '');
  const w = Number(c?.wedge);
  return `pdd@${s}@${f}${app ? `@a${app}` : ''}${c?.wedge != null && Number.isFinite(w) && w > 0 ? `@w${Math.round(w)}` : ''}`;
}

/** Разбор ключа: { ssdCm, fieldCm, applicator, wedge, nth }; null — не известно. */
export function parsePddKey(key) {
  const [k, nth = '1'] = String(key ?? '').split('#');
  const [, s = '?', f = '?', ...rest] = k.split('@');
  const fs = f === '?' ? [] : f.split('x').map(Number);
  const app = rest.find((x) => x.startsWith('a'));
  const w = rest.find((x) => /^w\d+$/.test(x));
  return {
    ssdCm: s === '?' ? null : Number(s),
    fieldCm: fs.length === 2 && fs.every(Number.isFinite) ? fs : null,
    applicator: app ? app.slice(1) : '',
    wedge: w ? Number(w.slice(1)) : 0,
    nth: Number(nth) || 1,
  };
}
