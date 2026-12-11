// Ключ базовой кривой PDD (с 0.87.0): у пучка своя база на каждое сочетание РИП, размера поля, аппликатора (электроны)
// и клина — как у профилей (core/scan-profile.js, profileKey). Модуль без зависимостей: им пользуется и перенос
// журналов до 0.87.0 (core/journal.js), где у пучка была одна база beam.scanBase.pdd.
// Здесь же ключ базы профиля (profileKey, с 0.88.2 — с РИП).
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

/**
 * Ключ базы профиля: ось, глубина, мм (округлённая), размер поля, см (до 0,1; '?' — не записан в файле), клин, если он есть,
 * и РИП, см (до целого; с 0.88.2 — база своя для каждого РИП, как у PDD): 'x@100@10x10@s100', 'y@100@10x10@w60@s90'.
 * Ключи до 0.88.2 — без РИП ('x@100@10x10'): переносятся при открытии журнала (core/journal.js).
 */
export const profileKey = (axis, depthMm, fieldCm, wedge = 0, ssdCm = null) => {
  const f = Number.isFinite(fieldCm?.[0]) ? `${r1(fieldCm[0])}x${r1(Number.isFinite(fieldCm[1]) ? fieldCm[1] : fieldCm[0])}` : '?';
  const w = Number.isFinite(wedge) && wedge > 0 ? `@w${Math.round(wedge)}` : '';
  const s = ssdCm != null && Number.isFinite(Number(ssdCm)) && Number(ssdCm) > 0 ? `@s${Math.round(Number(ssdCm))}` : '';
  return `${axis}@${Number.isFinite(depthMm) ? Math.round(depthMm) : '?'}@${f}${w}${s}`;
};
export const parseProfileKey = (key) => {
  const [k, nth = '1'] = String(key).split('#');
  const [axis, d, f = '?', ...rest] = k.split('@');
  const fs = f === '?' ? [] : f.split('x').map(Number);
  const w = rest.find((x) => /^w\d+$/.test(x));
  const s = rest.find((x) => /^s\d+$/.test(x));
  return { axis, depthMm: Number(d), fieldCm: fs.length === 2 && fs.every(Number.isFinite) ? fs : null, wedge: w ? Number(w.slice(1)) : 0, ssdCm: s ? Number(s.slice(1)) : null, nth: Number(nth) || 1 };
};
/** Ключ профиля до 0.88.2 (без РИП) с РИП ssdCm; ключ с РИП или без известного РИП не меняется. */
export function profileKeyWithSsd(key, ssdCm) {
  const p = parseProfileKey(key);
  if (p.ssdCm != null || !(Number.isFinite(Number(ssdCm)) && Number(ssdCm) > 0) || ssdCm == null) return key;
  return `${profileKey(p.axis, p.depthMm, p.fieldCm, p.wedge, ssdCm)}${p.nth > 1 ? `#${p.nth}` : ''}`;
}
