// Лист «Выходные факторы»: всплывающие подсказки к величинам — что обозначает, как получается и откуда берётся
// (setupHoverPop: HTML в data-pop). Источники — те же, что в core/output-factors.js.
import { L } from '../core/i18n.js';
import { esc } from './common.js';

const pop = (title, body, src) => `<h4>${title}</h4>${body.map((p) => `<p>${p}</p>`).join('')}<p class="src">${src}</p>`;
const T398 = 'IAEA TRS-398 Rev.1 (2024)';
const TG142 = () => L('AAPM TG-142 (Klein et al. 2009), табл. III', 'AAPM TG-142 (Klein et al. 2009), Table III');
const MPPG = () => L('AAPM MPPG 8.b (Krauss et al. 2023), табл. 4, D11, и табл. 8, MLC1', 'AAPM MPPG 8.b (Krauss et al. 2023), Table 4, D11, and Table 8, MLC1');

const TIPS = {
  of: () => L(
    pop('Выходной фактор Ω', ['Отношение скорректированных показаний дозиметра в поле к показаниям в опорном поле 10×10 см при тех же геометрии и глубине: Ω = M<sub>поле</sub>/M<sub>10×10</sub>·C. Поправки на температуру и давление, полярность и рекомбинацию в отношении сокращаются, если поля измерены подряд одной камерой, — поэтому вводятся показания как есть. C — пересчёт к глубине максимума (по PDD или TMR) или поправка s<sub>w,air</sub> у электронов; без пересчёта C = 1.'], `${T398}, разд. 5.6.2, 6.7.2, 7.7.2.`),
    pop('Output factor Ω', ['Ratio of the corrected dosimeter reading in a field to the reading in the 10×10 cm reference field at the same geometry and depth: Ω = M<sub>field</sub>/M<sub>10×10</sub>·C. Temperature-pressure, polarity and recombination corrections cancel in the ratio when the fields are measured in a row with one chamber, so the readings are entered as they are. C is the transfer to the depth of maximum (by PDD or TMR) or the s<sub>w,air</sub> correction for electrons; without transfer C = 1.'], `${T398}, Secs 5.6.2, 6.7.2, 7.7.2.`),
  ),
  eq: () => L(
    pop('Эквивалентный квадрат', ['Сторона квадратного поля с тем же рассеянием, что у прямоугольного A×B: s = 2AB/(A + B) (отношение площади к периметру, 4A/P). По нему выбирается допуск TG-142 (1 % от 4×4 см, 2 % для меньших) и предупреждения о малых полях. Выходные факторы прямоугольных полей при этом сравниваются с базой по самому полю A×B, а не по квадрату: у ускорителя они зависят ещё и от того, какая пара шторок дальше от мишени.'], 'Sterling, Perry, Katz 1964, Br. J. Radiol. 37 544–50.'),
    pop('Equivalent square', ['Side of the square field with the same scatter as the A×B rectangle: s = 2AB/(A + B) (area-to-perimeter ratio, 4A/P). It selects the TG-142 tolerance (1% from 4×4 cm, 2% below) and the small-field warnings. Rectangular fields are still compared with the baseline by the A×B field itself, not by the square: on a linac they also depend on which jaw pair is further from the target.'], 'Sterling, Perry, Katz 1964, Br. J. Radiol. 37 544–50.'),
  ),
  pdd: () => L(
    pop('Пересчёт к d<sub>max</sub> по PDD', ['Геометрия РИП: выходные факторы, измеренные на глубине d, приводятся к глубине максимума: Ω(d<sub>max</sub>) = M<sub>поле</sub>/M<sub>10×10</sub> · PDD(d, 10×10)/PDD(d, поле). PDD каждого поля — при том же РИП и на той же глубине, в %. Если у пучка есть базовые кривые PDD этих полей (лист «PDD и профили»), значения можно подставить из них.'], `${T398}, разд. 5.6.2, 6.7.2.`),
    pop('Transfer to d<sub>max</sub> by PDD', ['SSD geometry: output factors measured at depth d are referred to the depth of maximum: Ω(d<sub>max</sub>) = M<sub>field</sub>/M<sub>10×10</sub> · PDD(d, 10×10)/PDD(d, field). The PDD of each field is at the same SSD and depth, in %. If the beam has baseline PDD curves of these fields (“PDD and profiles” sheet), the values can be filled from them.'], `${T398}, Secs 5.6.2, 6.7.2.`),
  ),
  tmr: () => L(
    pop('Пересчёт к d<sub>max</sub> по TMR', ['Геометрия РИО (детектор в изоцентре на глубине d): Ω(d<sub>max</sub>) = M<sub>поле</sub>/M<sub>10×10</sub> · TMR(d, 10×10)/TMR(d, поле). TMR — доля (не %), для размера поля в изоцентре.'], `${T398}, разд. 5.6.2, 6.7.2; Khan, Gibbons 2014, гл. 10.`),
    pop('Transfer to d<sub>max</sub> by TMR', ['SAD geometry (detector at the isocentre at depth d): Ω(d<sub>max</sub>) = M<sub>field</sub>/M<sub>10×10</sub> · TMR(d, 10×10)/TMR(d, field). TMR is a fraction (not %), for the field size at the isocentre.'], `${T398}, Secs 5.6.2, 6.7.2; Khan, Gibbons 2014, Ch. 10.`),
  ),
  sw: () => L(
    pop('Поправка s<sub>w,air</sub> (электроны)', ['Если выходные факторы электронов измерены ионизационной камерой на разных глубинах (каждое поле — на своей z<sub>max</sub>), отношение показаний умножается на s<sub>w,air</sub>(z<sub>поля</sub>)/s<sub>w,air</sub>(z<sub>опорного</sub>). s<sub>w,air</sub> — по R<sub>50</sub> пучка и глубине (табл. 22, выражение Burns et al. 1996). У диода и алмаза поправки нет: выходной фактор — отношение показаний.'], `${T398}, разд. 7.7.2, табл. 22; Burns et al. 1996, Med. Phys. 23 489.`),
    pop('s<sub>w,air</sub> correction (electrons)', ['If electron output factors are measured with an ionization chamber at different depths (each field at its own z<sub>max</sub>), the reading ratio is multiplied by s<sub>w,air</sub>(z<sub>field</sub>)/s<sub>w,air</sub>(z<sub>reference</sub>). s<sub>w,air</sub> follows from the beam R<sub>50</sub> and the depth (Table 22, Burns et al. 1996 expression). A diode or diamond needs no correction: the output factor is the reading ratio.'], `${T398}, Sec. 7.7.2, Table 22; Burns et al. 1996, Med. Phys. 23 489.`),
  ),
  ref: () => L(
    pop('Опорное поле', ['Поле стандартных условий, на которое нормируются выходные факторы: 10×10 см у фотонов и ⁶⁰Co, у электронов — опорный аппликатор (обычно 10×10 или 15×15 см) на z<sub>ref</sub> или z<sub>max</sub>. Опорное поле лучше измерить в начале и в конце серии: так виден дрейф выхода за время измерений.'], `${T398}, разд. 5.6.2, 6.7.2, 7.7.2.`),
    pop('Reference field', ['The field of reference conditions the output factors are normalized to: 10×10 cm for photons and ⁶⁰Co; for electrons the reference applicator (usually 10×10 or 15×15 cm) at z<sub>ref</sub> or z<sub>max</sub>. Measure the reference field at the start and at the end of the series: this shows the output drift during the measurements.'], `${T398}, Secs 5.6.2, 6.7.2, 7.7.2.`),
  ),
  m: () => L(
    pop('Показание M', ['Показание электрометра (заряд или ток) в поле; несколько показаний — через пробел или «;», берётся среднее. Единицы любые, но одинаковые для всех полей: в выходной фактор входит только отношение.'], `${T398}, разд. 6.7.2.`),
    pop('Reading M', ['Electrometer reading (charge or current) in the field; several readings separated by spaces or “;” are averaged. Any unit, the same for all fields: only the ratio enters the output factor.'], `${T398}, Sec. 6.7.2.`),
  ),
  dev: () => L(
    pop('Отличие от базы и допуск', ['(Ω/Ω<sub>база</sub> − 1)·100 %. Допуск при ежегодной проверке: фотоны и ⁶⁰Co — 1 % при эквивалентном квадрате от 4 см и 2 % для меньших полей; электронные аппликаторы — 2 %. Для наименьших полей MPPG 8.b требует то же: 2 % от системы планирования. Допуск — уровень действия: выход за него — повод найти причину.'], `${TG142()}; ${MPPG()}.`),
    pop('Difference from baseline and tolerance', ['(Ω/Ω<sub>base</sub> − 1)·100%. Tolerance at the annual check: photons and ⁶⁰Co, 1% for equivalent squares from 4 cm and 2% for smaller fields; electron applicators, 2%. For the smallest fields MPPG 8.b requires the same: 2% of the planning system. The tolerance is an action limit: exceeding it is a reason to find the cause.'], `${TG142()}; ${MPPG()}.`),
  ),
  base: () => L(
    pop('Базовая таблица', ['Выходные факторы, с которыми сравниваются измерения: таблица из системы планирования (модель пучка) или измерение при вводе в работу. Своя для каждой геометрии: РИП или РИО, расстояние, глубина (или «приведены к d<sub>max</sub>») и клин. Заменяют её с причиной (перестройка, ремонт, новая модель), прежняя остаётся в истории.'], `${TG142()}; ${MPPG()}; AAPM MPPG 5.b (Geurts et al. 2022).`),
    pop('Baseline table', ['The output factors the measurements are compared with: a table from the planning system (the beam model) or the commissioning measurement. One per geometry: SSD or SAD, distance, depth (or “referred to d<sub>max</sub>”) and wedge. It is replaced with a reason (retuning, repair, a new model); the old one stays in the history.'], `${TG142()}; ${MPPG()}; AAPM MPPG 5.b (Geurts et al. 2022).`),
  ),
  paste: () => L(
    pop('Формат таблицы', ['Скопируйте таблицу из системы планирования или Excel. Фотоны и ⁶⁰Co: столбцами «X; Y; Ω», «X×Y; Ω» или «сторона; Ω», либо матрицей, как в Eclipse: первая строка — размеры X, первый столбец — Y. Электроны: «аппликатор; Ω» или «аппликатор; вырезка; Ω». Разделители — табуляция или «;», десятичный — запятая или точка; строки заголовков пропускаются.'], `${MPPG()}.`),
    pop('Table format', ['Copy the table from the planning system or Excel. Photons and ⁶⁰Co: columns “X; Y; Ω”, “X×Y; Ω” or “side; Ω”, or a matrix as in Eclipse: the first row holds the X sizes, the first column the Y sizes. Electrons: “applicator; Ω” or “applicator; cutout; Ω”. Separators: tab or “;”, decimal comma or point; header lines are skipped.'], `${MPPG()}.`),
  ),
  detector: () => L(
    pop('Детектор', ['Ионизационная камера из «Оборудования» или твердотельный детектор. В пучках БВФ показания камеры с длинной полостью занижены усреднением по объёму, и поправка зависит от поля — для выходных факторов берите короткую камеру. В поле с клином — небольшая цилиндрическая камера осью поперёк клина. Малые поля (меньше ~3×3 см) — по TRS-483 подходящим детектором.'], `${T398}, разд. 4.4.3.5, 6.7.2, 7.7.2; IAEA TRS-483 (2017).`),
    pop('Detector', ['An ionization chamber from “Equipment” or a solid-state detector. In FFF beams a chamber with a long cavity reads low because of volume averaging, and the correction depends on the field: use a short chamber for output factors. In a wedged field, a small thimble chamber with its axis across the wedge. Small fields (below ~3×3 cm) per TRS-483 with a suitable detector.'], `${T398}, Secs 4.4.3.5, 6.7.2, 7.7.2; IAEA TRS-483 (2017).`),
  ),
};

/** Атрибут подсказки по ключу (пусто, если подсказки нет). */
export function ofTip(key) {
  const f = TIPS[key];
  return f ? ` data-pop="${esc(f())}" tabindex="0"` : '';
}
