// Лист «Глубинная доза»: всплывающие подсказки к параметрам кривой — что обозначает, как получается и откуда берётся
// (setupHoverPop: HTML в data-pop). Источники — те же, что в core/depth-dose.js и core/bd-analysis.js.
import { L } from '../core/i18n.js';
import { esc } from './common.js';

const pop = (title, body, src) => `<h4>${title}</h4>${body.map((p) => `<p>${p}</p>`).join('')}<p class="src">${src}</p>`;
const T398 = 'IAEA TRS-398 Rev.1 (2024)';
const MPPG = () => L('AAPM MPPG 8.b (Krauss et al. 2023), табл. 4', 'AAPM MPPG 8.b (Krauss et al. 2023), Table 4');
const TG142 = () => L('AAPM TG-142 (Klein et al. 2009), табл. III', 'AAPM TG-142 (Klein et al. 2009), Table III');
const TG142S = () => L('AAPM TG-142 (Klein et al. 2009), табл. II и III', 'AAPM TG-142 (Klein et al. 2009), Tables II and III');
const FOG = () => L('Fogliata et al. 2012, Med. Phys. 39 6455 (профили БВФ)', 'Fogliata et al. 2012, Med. Phys. 39 6455 (FFF profiles)');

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
  diff: () => L(
    pop('Разность новой и базовой кривой', ['Справочно. Новая кривая минус базовая в каждой точке новой (база — линейная интерполяция), обе нормированы так же, как на графике выше: PDD — на максимум, профиль — на значение на оси. Показаны точки, где обе выше 20 %; пунктир — ±1 % (критерий дозы γ 1 %/1 мм). Большая разность в полутени профиля обычно — сдвиг края или другой детектор, а не изменение пучка.'], 'Low et al. 1998, Med. Phys. 25 656–61; AAPM TG-218 (Miften et al. 2018).'),
    pop('Difference between the new and the baseline curve', ['For reference. The new curve minus the baseline at each point of the new one (baseline linearly interpolated), both normalized as on the chart above: PDD to the maximum, profile to the axis value. Points where both are above 20% are shown; dashed: ±1% (the dose criterion of γ 1%/1 mm). A large difference in the profile penumbra usually means an edge shift or a different detector rather than a beam change.'], 'Low et al. 1998, Med. Phys. 25 656–61; AAPM TG-218 (Miften et al. 2018).'),
  ),
  // ------------------------------------------------------------ профили (с 0.86.0)
  width: () => L(
    pop('Размер поля', ['Расстояние между точками 50 % профиля, нормированного на значение на оси (поле с выравнивающим фильтром). У пучков БВФ — между точками перегиба краёв (наибольший градиент), после перенормировки профиля так, что в них 50 %.'], `IEC 60976:2007, разд. 9; ${FOG()}.`),
    pop('Field size', ['Distance between the 50% points of the profile normalized to the axis value (flattened beam). For FFF beams, between the inflection points of the edges (largest gradient), after renormalizing the profile so that they are at 50%.'], `IEC 60976:2007, Sec. 9; ${FOG()}.`),
  ),
  centre: () => L(
    pop('Центр поля', ['Середина между краями поля относительно оси профиля в файле (x = 0). Смещение показывает сдвиг поля (диафрагмы, МЛК) или установки фантома.'], 'IEC 60976:2007, разд. 9.'),
    pop('Field centre', ['Midpoint between the field edges relative to the profile axis in the file (x = 0). Its change shows a shift of the field (jaws, MLC) or of the phantom setup.'], 'IEC 60976:2007, Sec. 9.'),
  ),
  penumbra: () => L(
    pop('Полутень 80–20 %', ['Расстояние между точками 80 % и 20 % на каждом краю профиля (у БВФ — по перенормированному профилю, точки перегиба = 50 %). Зависит от детектора: для сравнения с базой нужен тот же детектор.'], `IEC 60976:2007, разд. 9; ${FOG()}.`),
    pop('Penumbra 80–20%', ['Distance between the 80% and 20% points on each edge of the profile (for FFF, on the renormalized profile with the inflection points at 50%). It depends on the detector: the same detector is needed to compare with the baseline.'], `IEC 60976:2007, Sec. 9; ${FOG()}.`),
  ),
  flatness: () => L(
    pop('Неравномерность', ['D<sub>max</sub>/D<sub>min</sub>·100 % в выровненной области: полуширина F/2 − d<sub>m</sub>, где d<sub>m</sub> = 1 см при поле 5–10 см, 0,1·F при 10–30 см, 3 см при поле больше 30 см. Для поля меньше 5 см и у пучков БВФ не определена. По TG-142 изменение от базы — не больше 1 % (ежегодно).'], `IEC 60976:2007, разд. 9; ${TG142()}.`),
    pop('Flatness', ['D<sub>max</sub>/D<sub>min</sub>·100% in the flattened area: half-width F/2 − d<sub>m</sub>, where d<sub>m</sub> = 1 cm for 5–10 cm fields, 0.1·F for 10–30 cm, 3 cm above 30 cm. Not defined below 5 cm and for FFF beams. Per TG-142 the change from baseline is at most 1% (annually).'], `IEC 60976:2007, Sec. 9; ${TG142()}.`),
  ),
  symmetry: () => L(
    pop('Симметрия', ['Наибольшее отношение D(x)/D(−x)·100 % для симметричных точек выровненной области. По TG-142 изменение от базы — не больше ±1 % (ежегодно).'], `IEC 60976:2007, разд. 9; ${TG142()}.`),
    pop('Symmetry', ['Largest ratio D(x)/D(−x)·100% for symmetric points of the flattened area. Per TG-142 the change from baseline is at most ±1% (annually).'], `IEC 60976:2007, Sec. 9; ${TG142()}.`),
  ),
  unflatness: () => L(
    pop('Неплоскостность (БВФ)', ['D(0)/D(±0,8·F/2) — отношение дозы на оси к средней дозе в точках на 80 % полуширины поля. Описывает «купол» профиля пучка без выравнивающего фильтра.'], `${FOG()}.`),
    pop('Unflatness (FFF)', ['D(0)/D(±0.8·F/2): the ratio of the axis dose to the mean dose at 80% of the field half-width. Describes the dome of a beam without a flattening filter.'], `${FOG()}.`),
  ),
  slope: () => L(
    pop('Наклон (БВФ)', ['Средний градиент профиля между 1/3 и 2/3 полуширины поля, %/мм, слева и справа. У симметричного профиля одинаков по модулю с обеих сторон.'], `${FOG()}.`),
    pop('Slope (FFF)', ['Mean gradient of the profile between 1/3 and 2/3 of the field half-width, %/mm, left and right. For a symmetric profile it has the same magnitude on both sides.'], `${FOG()}.`),
  ),
  oaf: () => L(
    pop('Внеосевые отношения OAF', ['Доза в точке профиля в % к дозе на оси. Точки — как в MPPG 8.b для постоянства профиля: по две с каждой стороны — на границе центральных 80 % ширины поля (±0,4·F) и посередине между ней и осью (±0,2·F). Положения берутся по ширине поля базового профиля, чтобы каждое измерение сравнивалось в тех же точках. <b>Показатель для допуска</b>: наибольшее относительное изменение OAF от базы (OAF/OAF<sub>база</sub> − 1)·100 %; допуск 2 % (MPPG 8.b) или 1 % (TG-142).'], `${MPPG()}, D2; ${TG142S()}.`),
    pop('Off-axis ratios OAF', ['Dose at a profile point in % of the axis dose. The points follow MPPG 8.b for profile constancy: two on each side, at the edge of the central 80% of the field width (±0.4·F) and midway between it and the axis (±0.2·F). The positions are taken from the field width of the baseline profile so that every measurement is compared at the same points. <b>The tolerance index</b>: the largest relative change of OAF from the baseline (OAF/OAF<sub>base</sub> − 1)·100%; tolerance 2% (MPPG 8.b) or 1% (TG-142).'], `${MPPG()}, D2; ${TG142S()}.`),
  ),
  proftol: () => L(
    pop('Набор допусков для профилей', ['MPPG 8.b: наибольшее изменение OAF от базы — 2 %. TG-142: изменение OAF — 1 % (постоянство профиля), у пучков с выравнивающим фильтром ещё изменение неравномерности и симметрии — 1 %. Выбор общий с глубинной дозой и качеством пучка в «Журнале и трендах».'], `${MPPG()}, D2; ${TG142S()}.`),
    pop('Tolerance set for profiles', ['MPPG 8.b: largest change of OAF from baseline 2%. TG-142: change of OAF 1% (profile constancy); for flattened beams also the change of flatness and symmetry, 1%. The choice is shared with the depth dose and the beam quality in “Journal and trends”.'], `${MPPG()}, D2; ${TG142S()}.`),
  ),
};

/** Атрибут подсказки по ключу (пусто, если подсказки нет). */
export function depthTip(key) {
  const f = TIPS[key];
  return f ? ` data-pop="${esc(f())}" tabindex="0"` : '';
}
