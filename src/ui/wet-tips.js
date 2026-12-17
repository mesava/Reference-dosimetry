// Водоэквивалентная толщина (WET) входного окна плоскопараллельной камеры и окна фантома: как рассчитать и как учесть
// при снятии кривой ионизации (PDD, R50) и при установке камеры на z_ref в пучках электронов. Только пояснение в
// подсказках (setupHoverPop), расчёт не меняется. Источник: IAEA TRS-398 Rev.1 (2024), разд. 4.2.5, 4.2.5.2, 7.2.1, 7.2.2
// (сноска 43), табл. 5 (толщина окон), табл. 18 и 19 (опорная точка плоскопараллельной камеры).
import { L } from '../core/i18n.js';

/** Абзац «как рассчитать WET». */
export const wetCalcText = () => L(
  '<b>Как рассчитать WET.</b> Водоэквивалентная толщина = фактическая толщина × плотность: WET [г/см²] = t [см] · ρ [г/см³]. В воде 1 г/см² = 1 см, поэтому толщина в мг/см², делённая на 100, — это миллиметры воды. Окно из нескольких слоёв — сумма по слоям. Для распространённых камер WET дан в табл. 5: PTW 34001 Roos — 132 мг/см² = 1,32 мм (геометрически 1,13 мм), PTW 34045 Advanced Markus и 23343 Markus — 106 мг/см² = 1,06 мм (с колпачком), IBA NACP — 104 мг/см² = 1,04 мм, PPC40 — 1,18 мм, PPC05 — 1,76 мм. Если известны только материал и толщина: ПММА ρ = 1,19 г/см³ (1 мм ПММА = 1,19 мм воды), полистирол — 1,06 г/см³. Для точных измерений при низких энергиях плотность материала окна лучше измерить, либо положить в воду лист того же материала и толщины и измерить сдвиг кривой ионизации.',
  '<b>How to calculate the WET.</b> Water-equivalent thickness = actual thickness × density: WET [g/cm²] = t [cm] · ρ [g/cm³]. In water 1 g/cm² = 1 cm, so the thickness in mg/cm² divided by 100 is millimetres of water. For a window of several layers, sum over the layers. Table 5 gives the WET of common chambers: PTW 34001 Roos 132 mg/cm² = 1.32 mm (geometrically 1.13 mm), PTW 34045 Advanced Markus and 23343 Markus 106 mg/cm² = 1.06 mm (with the cap), IBA NACP 104 mg/cm² = 1.04 mm, PPC40 1.18 mm, PPC05 1.76 mm. If only the material and thickness are known: PMMA ρ = 1.19 g/cm³ (1 mm PMMA = 1.19 mm water), polystyrene 1.06 g/cm³. For accurate low-energy measurements the window density is better measured, or a sheet of the same material and thickness is placed in water and the shift of the ionization curve is measured.',
);

/** Абзац «как учесть WET»: кривая ионизации (PDD, R50) и установка на z_ref. */
export const wetApplyText = () => L(
  '<b>Как учесть.</b> Точка измерения плоскопараллельной камеры — внутренняя поверхность входного окна; WET учитывают и при снятии кривой (PDD, R<sub>50</sub>), и при референсной дозиметрии электронов. <i>Кривая:</i> если ноль глубины выставлен по наружной поверхности окна, кривую сдвигают глубже на WET (в программе сканера — смещение опорной точки камеры на WET). <i>Референсная дозиметрия:</i> на z<sub>ref</sub> ставят внутреннюю поверхность окна, то есть наружная поверхность окна — на z<sub>ref</sub> − WET. Это положение камеры, а не поправочный коэффициент: в формулу дозы WET не входит. При горизонтальном пучке добавляется WET стенки фантома t<sub>win</sub>·ρ<sub>pl</sub> (ПММА 1,19 г/см³, полистирол 1,06 г/см³).',
  '<b>How to account for it.</b> The point of measurement of a plane-parallel chamber is the inner surface of the entrance window; the WET is accounted for both when taking the curve (PDD, R<sub>50</sub>) and in electron reference dosimetry. <i>Curve:</i> if the depth zero is set at the outer window surface, the curve is shifted deeper by the WET (in the scanner software, the chamber reference point offset equals the WET). <i>Reference dosimetry:</i> the inner window surface is placed at z<sub>ref</sub>, i.e. the outer window surface at z<sub>ref</sub> − WET. This is chamber positioning, not a correction factor: the WET does not enter the dose formula. In a horizontal beam the WET of the phantom wall t<sub>win</sub>·ρ<sub>pl</sub> is added (PMMA 1.19 g/cm³, polystyrene 1.06 g/cm³).',
);

/** Источник для подписи p.src. */
export const wetSrcText = () => L(
  'TRS-398 Rev.1, разд. 4.2.5, 4.2.5.2, 7.2.1, 7.2.2 (сноска 43); табл. 5 (толщина окна), табл. 18 и 19 (опорная точка камеры).',
  'TRS-398 Rev.1, Sec. 4.2.5, 4.2.5.2, 7.2.1, 7.2.2 (footnote 43); Table 5 (window thickness), Tables 18 and 19 (chamber reference point).',
);

/** Целая подсказка про WET (для «Положения камеры» на вкладке «МВ электроны»). */
export const wetPop = () => `<h4>${L('Водоэквивалентная толщина окна (WET)', 'Water-equivalent window thickness (WET)')}</h4><p>${wetCalcText()}</p><p>${wetApplyText()}</p><p class="src">${wetSrcText()}</p>`;
