// «Как выполнить» (core/tps-howto.js): у каждого теста реестра и TECDOC есть порядок выполнения, лист и источник.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TESTS } from '../src/core/tps-data.js';
import { HOWTO, HOW_SHEETS, howtoOf } from '../src/core/tps-howto.js';

test('у каждого теста есть «Как выполнить»: шаги, лист ввода, источник', () => {
  for (const t of TESTS) {
    const h = howtoOf(t.id);
    assert.ok(h, `нет описания для ${t.id}`);
    const steps = h.steps();
    assert.ok(Array.isArray(steps) && steps.length >= 2, `${t.id}: мало шагов`);
    for (const s of steps) assert.ok(typeof s === 'string' && s.length > 10, `${t.id}: пустой шаг`);
    assert.ok(h.where.length >= 1 && h.where.every((k) => k in HOW_SHEETS), `${t.id}: неизвестный лист`);
    assert.match(h.ref(), /MPPG 5\.b|TECDOC-1583|TRS-430/, `${t.id}: нет источника`);
  }
});

test('лист ввода соответствует виду теста', () => {
  for (const t of TESTS) {
    const w = howtoOf(t.id).where;
    if (t.mode === 'plan') assert.deepEqual(w, ['plans'], t.id);
    if (t.mode === 'routine') assert.ok(w.includes('routine'), t.id);
    if (t.set === 'tecdoc') assert.deepEqual(w, ['tecdoc'], t.id);
    if (t.mode === 'points' && !t.set) assert.ok(w.includes('points') || w.includes('curves'), t.id);
  }
  // случаи T1–T8 — общая запись, лишних записей нет
  assert.equal(howtoOf('T3'), HOWTO.T);
  assert.equal(howtoOf('T9'), null);
  assert.equal(howtoOf('9.9'), null);
  const ids = new Set(TESTS.map((t) => t.id));
  for (const k of Object.keys(HOWTO)) assert.ok(k === 'T' || ids.has(k), `лишняя запись ${k}`);
});
