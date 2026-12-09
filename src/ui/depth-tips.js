// Лист «Глубинная доза»: всплывающие подсказки к параметрам кривой — что обозначает, как получается и откуда берётся
// (setupHoverPop: HTML в data-pop). Источники — те же, что в core/depth-dose.js и core/bd-analysis.js.
import { L } from '../core/i18n.js';
import { esc } from './common.js';

const pop = (title, body, src) => `<h4>${title}</h4>${body.map((p) => `<p>${p}</p>`).join('')}<p class="src">${src}</p>`;
const T398 = 'IAEA TRS-398 Rev.1 (2024)';
const MPPG = () => L('AAPM MPPG 8.b (Krauss et al. 2023), табл. 4', 'AAPM MPPG 8.b (Krauss et al. 2023), Table 4');
const TG142 = () => L('AAPM TG-142 (Klein et al. 2009), табл. III', 'AAPM TG-142 (Klein et al. 2009), Table III');

const TIPS = {
  zmax: () => L(
    pop('Глубина максимума d<sub>max</sub>', ['Глубина наибольшего значения кривой (точка файла с наибольшим значением). На неё нормируется кривая: PDD(d<sub>max</sub>) = 100 %. Справочно: изменение d<sub>max</sub> чувствительно к шагу сканирования и шуму.'], 'IEC 60976:2007, разд. 9.'),
    pop('Depth of maximum d<sub>max</sub>', ['Depth of the largest value of the curve (the file point with the largest value). The curve is normalized to it: PDD(d<sub>max</sub>) = 100%. For reference: the change of d<sub>max</sub> is sensitive to the scan step and noise.'], 'IEC 60976:2007, Sec. 9.'),
  ),
  pdd10: () => L(
    pop('PDD(10)', ['Процентная глубинная доза на 10 см при РИП и поле измерения (линейная интерполяция между точками файла). <b>Показатель для допуска</b> у фотонов: изменение от базовой кривой (PDD(10)/PDD(10)<sub>база</sub> − 1)·100 %, допуск 1 % (ежегодная проверка; MPPG 8.b и TG-142 совпадают).'], `${MPPG()}, D4; ${TG142()}.`),
    pop('PDD(10)', ['Percentage depth dose at 10 cm at the measurement SSD and field (linear interpolation between file points). <b>The tolerance index</b> for photons: change from the baseline curve (PDD(10)/PDD(10)<sub>base</sub> − 1)·100%, tolerance 1% (annual check; MPPG 8.b and TG-142 agree).'], `${MPPG()}, D4; ${TG142()}.`),
  ),
  pdd20: () => L(
    pop('PDD(20)', ['Процентная глубинная доза на 20 см при РИП и поле измерения.'], 'IEC 60976:2007, разд. 9.'),
    pop('PDD(20)', ['Percentage depth dose at 20 cm at the measurement SSD and field.'], 'IEC 60976:2007, Sec. 9.'),
  ),
  ratio: () => L(
    pop('PDD<sub>20,10</sub>', ['Отношение PDD(20)/PDD(10). При РИП 100 см и поле 10×10 см из него получается TPR<sub>20,10</sub>.'], `${T398}, разд. 6.3.1, сноска 36.`),
    pop('PDD<sub>20,10</sub>', ['The ratio PDD(20)/PDD(10). At SSD 100 cm and a 10×10 cm field TPR<sub>20,10</sub> follows from it.'], `${T398}, Sec. 6.3.1, footnote 36.`),
  ),
  tpr: () => L(
    pop('TPR<sub>20,10</sub> по PDD<sub>20,10</sub>', ['TPR<sub>20,10</sub> = 1,2661·PDD<sub>20,10</sub> − 0,0595 — при РИП 100 см и поле 10×10 см. Формула выведена для пучков с выравнивающим фильтром; к пучкам БВФ её можно применять с известной долей точности. Это оценка: при калибровке TPR<sub>20,10</sub> лучше измерить прямо (вкладка «МВ фотоны», раздел качества пучка).'], `${T398}, разд. 6.3.1, сноска 36.`),
    pop('TPR<sub>20,10</sub> from PDD<sub>20,10</sub>', ['TPR<sub>20,10</sub> = 1.2661·PDD<sub>20,10</sub> − 0.0595 at SSD 100 cm and a 10×10 cm field. The relation was derived for flattened beams; it can be applied to FFF beams with limited accuracy. It is an estimate: for a calibration, TPR<sub>20,10</sub> is better measured directly (“MV photons” tab, beam quality section).'], `${T398}, Sec. 6.3.1, footnote 36.`),
  ),
  tpr10: () => L(
    pop('TPR<sub>20,10</sub> по PDD(10) — БВФ, для сравнения', ['TPR<sub>20,10</sub> = −0,7898 + 0,0329·PDD(10) − 0,000166·PDD(10)² — PDD(10) при РИП 100 см и поле 10×10 см. Показывается у пучков БВФ (по файлу или по отметке пучка в «Оборудовании») рядом со значением по PDD<sub>20,10</sub>. Наибольшее отклонение от измеренных данных ~0,6 % (при PDD(10) = 75 %); из-за электронного загрязнения — только для оценки соотношения TPR<sub>20,10</sub> и PDD(10), не для калибровки пучка.'], `${T398}, разд. 6.3.1, сноска 36.`),
    pop('TPR<sub>20,10</sub> from PDD(10): FFF, for comparison', ['TPR<sub>20,10</sub> = −0.7898 + 0.0329·PDD(10) − 0.000166·PDD(10)², with PDD(10) at SSD 100 cm and a 10×10 cm field. Shown for FFF beams (from the file or the beam flag in “Equipment”) next to the value from PDD<sub>20,10</sub>. Largest deviation from measured data ~0.6% (at PDD(10) = 75%); because of electron contamination it is only for estimating the TPR<sub>20,10</sub>–PDD(10) relation, not for beam calibration.'], `${T398}, Sec. 6.3.1, footnote 36.`),
  ),
  r90: () => L(
    pop('R<sub>90</sub>, R<sub>80</sub>', ['Глубины 90 % и 80 % дозы на спаде кривой электронов (за максимумом). По кривой ионизации — глубины 90 % и 80 % ионизации, не дозы.'], `${T398}, разд. 7.2; IEC 60976:2007, разд. 10.`),
    pop('R<sub>90</sub>, R<sub>80</sub>', ['Depths of 90% and 80% dose on the falling part of the electron curve (beyond the maximum). From an ionization curve, these are 90% and 80% of ionization, not dose.'], `${T398}, Sec. 7.2; IEC 60976:2007, Sec. 10.`),
  ),
  r50: () => L(
    pop('R<sub>50</sub>', ['Глубина 50 % дозы на спаде — показатель качества пучка электронов. По кривой ионизации сначала находится I<sub>50</sub>, затем R<sub>50</sub> = 1,029·I<sub>50</sub> − 0,06 г/см² (I<sub>50</sub> ≤ 10 г/см²) или 1,059·I<sub>50</sub> − 0,37 г/см² (больше 10). <b>Показатель для допуска</b> у электронов: изменение от базовой кривой в мм; допуск 2 мм (MPPG 8.b) или 1 мм (TG-142), ежегодная проверка.'], `${T398}, разд. 7.3.1, ур. (37); ${MPPG()}, D3; ${TG142()}.`),
    pop('R<sub>50</sub>', ['Depth of 50% dose on the falling part: the electron beam quality index. From an ionization curve, I<sub>50</sub> is found first, then R<sub>50</sub> = 1.029·I<sub>50</sub> − 0.06 g/cm² (I<sub>50</sub> ≤ 10 g/cm²) or 1.059·I<sub>50</sub> − 0.37 g/cm² (above 10). <b>The tolerance index</b> for electrons: change from the baseline curve in mm; tolerance 2 mm (MPPG 8.b) or 1 mm (TG-142), annual check.'], `${T398}, Sec. 7.3.1, Eq. (37); ${MPPG()}, D3; ${TG142()}.`),
  ),
  rp: () => L(
    pop('Практический пробег R<sub>p</sub>', ['Глубина, где касательная к спаду кривой (по участку 30–70 %) пересекает продолжение тормозного фона.'], `${T398}, разд. 7.2; IEC 60976:2007, разд. 10.`),
    pop('Practical range R<sub>p</sub>', ['Depth where the tangent to the falling part (fitted over 30–70%) meets the extrapolated bremsstrahlung background.'], `${T398}, Sec. 7.2; IEC 60976:2007, Sec. 10.`),
  ),
  zref: () => L(
    pop('Опорная глубина z<sub>ref</sub>', ['z<sub>ref</sub> = 0,6·R<sub>50</sub> − 0,1 г/см² — глубина референсной дозиметрии электронов.'], `${T398}, разд. 7.2, ур. (39).`),
    pop('Reference depth z<sub>ref</sub>', ['z<sub>ref</sub> = 0.6·R<sub>50</sub> − 0.1 g/cm²: the depth of electron reference dosimetry.'], `${T398}, Sec. 7.2, Eq. (39).`),
  ),
  dd: () => L(
    pop('Разность кривых DD и γ 1 %/1 мм', ['Справочно. Обе кривые нормированы на свой максимум. DD — наибольшая разность доз (в % максимума) между новой кривой и базовой: у фотонов — за глубиной максимума базы, у электронов — от поверхности; точки ниже 20 % максимума не оцениваются. γ — доля точек с гамма-индексом ≤ 1 при критериях 1 % (от максимума) и 1 мм.'], 'Low et al. 1998, Med. Phys. 25 656–61; AAPM TG-218 (Miften et al. 2018).'),
    pop('Curve difference DD and γ 1%/1 mm', ['For reference. Both curves are normalized to their own maximum. DD is the largest dose difference (in % of maximum) between the new and the baseline curve: for photons beyond the baseline depth of maximum, for electrons from the surface; points below 20% of maximum are not evaluated. γ is the share of points with gamma index ≤ 1 at 1% (of maximum) and 1 mm.'], 'Low et al. 1998, Med. Phys. 25 656–61; AAPM TG-218 (Miften et al. 2018).'),
  ),
  tolset: () => L(
    pop('Набор допусков', ['Допуск на изменение от базовой кривой при ежегодной проверке: PDD(10) фотонов — 1 % в обоих наборах; R<sub>50</sub> электронов — 2 мм по MPPG 8.b (новее) или 1 мм по TG-142. Выбор общий с качеством пучка по калибровкам в «Журнале и трендах».'], `${MPPG()}; ${TG142()}.`),
    pop('Tolerance set', ['Tolerance on the change from the baseline curve at the annual check: photon PDD(10), 1% in both sets; electron R<sub>50</sub>, 2 mm per MPPG 8.b (newer) or 1 mm per TG-142. The choice is shared with the beam quality from calibrations in “Journal and trends”.'], `${MPPG()}; ${TG142()}.`),
  ),
};

/** Атрибут подсказки по ключу (пусто, если подсказки нет). */
export function depthTip(key) {
  const f = TIPS[key];
  return f ? ` data-pop="${esc(f())}" tabindex="0"` : '';
}
