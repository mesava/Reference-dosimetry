// Лист «Глубинная доза»: всплывающие подсказки к параметрам кривой — что обозначает, как получается и откуда берётся
// (setupHoverPop: HTML в data-pop). Источники — те же, что в core/depth-dose.js и core/bd-analysis.js.
import { L } from '../core/i18n.js';
import { esc } from './common.js';
import { wetCalcText } from './wet-tips.js';

const pop = (title, body, src) => `<h4>${title}</h4>${body.map((p) => `<p>${p}</p>`).join('')}<p class="src">${src}</p>`;
const T398 = 'IAEA TRS-398 Rev.1 (2024)';
const MPPG = () => L('AAPM MPPG 8.b (Krauss et al. 2023), табл. 4', 'AAPM MPPG 8.b (Krauss et al. 2023), Table 4');
const TG142 = () => L('AAPM TG-142 (Klein et al. 2009), табл. III', 'AAPM TG-142 (Klein et al. 2009), Table III');
const TG142S = () => L('AAPM TG-142 (Klein et al. 2009), табл. II и III', 'AAPM TG-142 (Klein et al. 2009), Tables II and III');
const FOG = () => L('Fogliata et al. 2012, Med. Phys. 39 6455 (профили БВФ)', 'Fogliata et al. 2012, Med. Phys. 39 6455 (FFF profiles)');
const FOG16 = () => L('Fogliata et al. 2016, Med. Phys. 43 205 (TrueBeam и Versa HD)', 'Fogliata et al. 2016, Med. Phys. 43 205 (TrueBeam and Versa HD)');
const PON = () => 'Pönisch et al. 2006, Med. Phys. 33 1738';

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
    pop('R<sub>50</sub>', ['Глубина 50 % дозы на спаде — показатель качества пучка электронов. По кривой ионизации сначала находится I<sub>50</sub>, затем R<sub>50</sub> = 1,029·I<sub>50</sub> − 0,06 г/см² (I<sub>50</sub> ≤ 10 г/см²) или 1,059·I<sub>50</sub> − 0,37 г/см² (больше 10). <b>Показатель для допуска</b> у электронов: изменение от базовой кривой в мм; допуск 2 мм (MPPG 8.b) или 1 мм (TG-142), ежегодная проверка.', 'Глубины кривой должны относиться к <b>точке измерения</b> детектора. У плоскопараллельной камеры это внутренняя поверхность входного окна: кривую сдвигают на <b>водоэквивалентную толщину окна</b> (WET; PTW 34001 Roos — 132 мг/см² = 1,32 мм, PTW 34045 Advanced Markus — 106 мг/см² = 1,06 мм), у цилиндрической — на 0,5·r<sub>cyl</sub> к поверхности. <b>Лист берёт глубины из файла как есть и сам кривую не сдвигает</b>: учтите WET при съёмке (опорная точка камеры в программе сканера) или в программе сканера. Без сдвига абсолютный R<sub>50</sub>, а с ним z<sub>ref</sub>, смещены примерно на эту толщину; для сравнения с базой это не важно, если обе кривые сняты одинаково. Кривую ионизации со сдвигом пересчитывает «Кривая дозы электронов» (вкладка «Инструменты»).', wetCalcText()], `${T398}, разд. 4.2.5, 7.2.1, 7.2.2 (сноска 43), 7.3, ур. (37), табл. 5 и 18 (прим. a, b); ${MPPG()}, D3; ${TG142()}.`),
    pop('R<sub>50</sub>', ['Depth of 50% dose on the falling part: the electron beam quality index. From an ionization curve, I<sub>50</sub> is found first, then R<sub>50</sub> = 1.029·I<sub>50</sub> − 0.06 g/cm² (I<sub>50</sub> ≤ 10 g/cm²) or 1.059·I<sub>50</sub> − 0.37 g/cm² (above 10). <b>The tolerance index</b> for electrons: change from the baseline curve in mm; tolerance 2 mm (MPPG 8.b) or 1 mm (TG-142), annual check.', 'The curve depths must refer to the detector\'s <b>point of measurement</b>. For a plane-parallel chamber this is the inner surface of the entrance window: the curve is shifted by the <b>water-equivalent window thickness</b> (WET; PTW 34001 Roos 132 mg/cm² = 1.32 mm, PTW 34045 Advanced Markus 106 mg/cm² = 1.06 mm); for a cylindrical chamber, by 0.5·r<sub>cyl</sub> toward the surface. <b>The sheet takes the depths from the file as they are and does not shift the curve itself</b>: account for the WET when scanning (chamber reference point in the scanner software) or in the scanner software. Without the shift, the absolute R<sub>50</sub>, and z<sub>ref</sub> with it, are off by about this thickness; for the comparison with the baseline it does not matter if both curves were taken the same way. The Electron depth dose tool (Tools tab) recalculates an ionization curve with the shift.', wetCalcText()], `${T398}, Sec. 4.2.5, 7.2.1, 7.2.2 (footnote 43), 7.3, Eq. (37), Tables 5 and 18 (notes a, b); ${MPPG()}, D3; ${TG142()}.`),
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
    pop('Размер поля', ['Расстояние между точками 50 % профиля, нормированного на значение на оси (поле с выравнивающим фильтром). У пучков БВФ — между точками перегиба краёв (наибольший градиент), после перенормировки профиля так, что в них 50 % (по Pönisch 2006; у Fogliata — табличный множитель, совмещающий профиль БВФ с профилем пучка с фильтром).'], `IEC 60976:2007, разд. 9; ${PON()}; ${FOG()}.`),
    pop('Field size', ['Distance between the 50% points of the profile normalized to the axis value (flattened beam). For FFF beams, between the inflection points of the edges (largest gradient), after renormalizing the profile so that they are at 50% (per Pönisch 2006; Fogliata uses a tabulated factor matching the FFF profile to the flattened one).'], `IEC 60976:2007, Sec. 9; ${PON()}; ${FOG()}.`),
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
    pop('Симметрия', ['Наибольшее отношение D(x)/D(−x)·100 % для симметричных точек выровненной области. По TG-142 изменение от базы — не больше ±1 % (ежегодно). У пучков БВФ — то же отношение, но в «области поля»: 80 % размера поля при стороне от 10 см, 60 % — при меньшей (Fogliata 2012, разд. II.D.5, ур. 6a); допуска для БВФ нет — справочно.'], `IEC 60976:2007, разд. 9; ${TG142()}; ${FOG()}.`),
    pop('Symmetry', ['Largest ratio D(x)/D(−x)·100% for symmetric points of the flattened area. Per TG-142 the change from baseline is at most ±1% (annually). For FFF beams, the same ratio within the “field region”: 80% of the field size for sides of 10 cm and more, 60% below (Fogliata 2012, Sec. II.D.5, Eq. 6a); no tolerance for FFF, for reference.'], `IEC 60976:2007, Sec. 9; ${TG142()}; ${FOG()}.`),
  ),
  unflatness: () => L(
    pop('Неплоскостность (БВФ)', ['Отношение дозы на оси к дозе на краю «области поля» (среднее слева и справа): 80 % размера поля при стороне от 10 см, 60 % — при меньшей. Описывает «купол» профиля пучка без выравнивающего фильтра; от нормировки профиля не зависит.'], `${FOG()}, ур. 2, табл. III; ${FOG16()}.`),
    pop('Unflatness (FFF)', ['Ratio of the axis dose to the dose at the edge of the “field region” (mean of left and right): 80% of the field size for sides of 10 cm and more, 60% below. Describes the dome of a beam without a flattening filter; it does not depend on the profile normalization.'], `${FOG()}, Eq. 2, Table III; ${FOG16()}.`),
  ),
  slope: () => L(
    pop('Наклон (БВФ)', ['Наклон прямой через точки профиля на 1/3 и 2/3 полуширины поля, %/мм, слева и справа, по перенормированному профилю (точки перегиба = 50 %). У симметричного профиля одинаков по модулю с обеих сторон. Считается только при стороне поля от 10 см: в меньших полях обе точки лежат на плоской вершине.'], `${FOG()}, ур. 3, разд. II.D.3; ${FOG16()}.`),
    pop('Slope (FFF)', ['Slope of the line through the profile points at 1/3 and 2/3 of the field half-width, %/mm, left and right, on the renormalized profile (inflection points at 50%). For a symmetric profile it has the same magnitude on both sides. Computed only for field sides of 10 cm and more: in smaller fields both points lie on the flat top.'], `${FOG()}, Eq. 3, Sec. II.D.3; ${FOG16()}.`),
  ),
  peak: () => L(
    pop('Положение пика (БВФ)', ['Точка пересечения прямых наклона слева и справа, мм от оси профиля в файле: x = (I<sub>Л</sub> − I<sub>П</sub>)/(S<sub>П</sub> − S<sub>Л</sub>), где S — наклоны, I — отрезки прямых на оси дозы. Показывает, куда направлен пучок; в идеале — на оси. Справочно, допуска нет. Только при стороне поля от 10 см.'], `${FOG()}, ур. 4–5; ${FOG16()}.`),
    pop('Peak position (FFF)', ['Intersection of the left and right slope lines, mm from the profile axis in the file: x = (I<sub>L</sub> − I<sub>R</sub>)/(S<sub>R</sub> − S<sub>L</sub>), where S are the slopes and I the intercepts on the dose axis. Shows where the beam points; ideally on the axis. For reference, no tolerance. Only for field sides of 10 cm and more.'], `${FOG()}, Eqs. 4–5; ${FOG16()}.`),
  ),
  oaf: () => L(
    pop('Внеосевые отношения OAF', ['Доза в точке профиля в % к дозе на оси. Точки — как в MPPG 8.b для постоянства профиля: по две с каждой стороны — на границе центральных 80 % ширины поля (±0,4·F) и посередине между ней и осью (±0,2·F). Положения берутся по ширине поля базового профиля, чтобы каждое измерение сравнивалось в тех же точках. <b>Показатель для допуска</b>: наибольшее относительное изменение OAF от базы (OAF/OAF<sub>база</sub> − 1)·100 %; допуск 2 % (MPPG 8.b) или 1 % (TG-142).'], `${MPPG()}, D2; ${TG142S()}.`),
    pop('Off-axis ratios OAF', ['Dose at a profile point in % of the axis dose. The points follow MPPG 8.b for profile constancy: two on each side, at the edge of the central 80% of the field width (±0.4·F) and midway between it and the axis (±0.2·F). The positions are taken from the field width of the baseline profile so that every measurement is compared at the same points. <b>The tolerance index</b>: the largest relative change of OAF from the baseline (OAF/OAF<sub>base</sub> − 1)·100%; tolerance 2% (MPPG 8.b) or 1% (TG-142).'], `${MPPG()}, D2; ${TG142S()}.`),
  ),
  proftol: () => L(
    pop('Набор допусков для профилей', ['MPPG 8.b: наибольшее изменение OAF от базы — 2 %. TG-142: изменение OAF — 1 % (постоянство профиля), у пучков с выравнивающим фильтром ещё изменение неравномерности и симметрии — 1 %. Выбор общий с глубинной дозой и качеством пучка в «Журнале и трендах».'], `${MPPG()}, D2; ${TG142S()}.`),
    pop('Tolerance set for profiles', ['MPPG 8.b: largest change of OAF from baseline 2%. TG-142: change of OAF 1% (profile constancy); for flattened beams also the change of flatness and symmetry, 1%. The choice is shared with the depth dose and the beam quality in “Journal and trends”.'], `${MPPG()}, D2; ${TG142S()}.`),
  ),
  cond: () => L(
    pop('Условия кривой', ['РИП, размер поля X×Y на поверхности (РИП) или в изоцентре, аппликатор у электронов и угол клина. По ним выбирается базовая кривая тех же условий: у пучка своя база на каждое сочетание РИП, поля, аппликатора и клина, у профилей — на ось, глубину, поле, клин и РИП (с 0.88.2). Значения берутся из файла сканера; если их там нет (например, файл из двух столбцов), — введите вручную или они подставятся из имени файла вида «РИП 90, 2x2.txt». Изменение РИП и поля меняет PDD, поэтому сравнивать можно только кривые одних условий.'], `${MPPG()}; IEC 60976:2007, ${L('разд. 9', 'Sec. 9')}.`),
    pop('Curve conditions', ['SSD, field size X×Y at the surface (SSD) or at the isocentre, applicator for electrons and wedge angle. They select the baseline curve of the same conditions: the beam has its own baseline for each combination of SSD, field, applicator and wedge, profiles for each axis, depth, field, wedge and SSD (since 0.88.2). The values are taken from the scanner file; if they are missing (for example, a two-column file), enter them by hand or they are taken from a file name like “SSD 90, 2x2.txt”. SSD and field change the PDD, so only curves of the same conditions can be compared.'], `${MPPG()}; IEC 60976:2007, Sec. 9.`),
  ),
  table: () => L(
    pop('Кривая таблицей', ['Два столбца «глубина значение» (у профиля — «положение значение»), скопированные из системы планирования (например, расчётная PDD для сравнения модели с измерением), из Excel или набранные вручную. Значения — в любых единицах: кривая нормируется на максимум (профиль — на значение на оси), параметры считаются так же, как у файла сканера, — линейной интерполяцией между точками. Чем реже точки, тем грубее d<sub>max</sub>, R<sub>50</sub> и полутень: для базы лучше мелкий шаг у максимума и на спаде.'], `${MPPG()}, D4; IEC 60976:2007, ${L('разд. 9', 'Sec. 9')}.`),
    pop('Curve as a table', ['Two columns “depth value” (for a profile, “position value”) copied from the treatment planning system (for example, a calculated PDD to compare the model with a measurement), from Excel or typed by hand. Values in any units: the curve is normalized to the maximum (a profile to the axis value), and the parameters are computed as for a scanner file, by linear interpolation between points. The sparser the points, the coarser d<sub>max</sub>, R<sub>50</sub> and the penumbra: for a baseline a fine step near the maximum and on the fall-off is better.'], `${MPPG()}, D4; IEC 60976:2007, Sec. 9.`),
  ),
};

/** Атрибут подсказки по ключу (пусто, если подсказки нет). */
export function depthTip(key) {
  const f = TIPS[key];
  return f ? ` data-pop="${esc(f())}" tabindex="0"` : '';
}
