// «Как выполнить» — порядок выполнения каждого теста проверки модели системы планирования: что спланировать, что и чем
// измерить, где ввести результат. Пересказ, а не перевод: AAPM MPPG 5.b (Geurts et al., JACMP 2022;23:e13641) —
// разд. 5–9, табл. 4–10; IAEA TRS-430 (2004) — разд. 9.4.3 (фотонные тесты 1, 2, 3, 6, 10); IAEA TECDOC-1583 (2008) —
// разд. 2.3, прил. A (инструкции к случаям), прил. C (другой фантом). Допуски — в core/tps-data.js (TESTS.regions).
import { L } from './i18n.js';
import { MPPG, TRS430, TECDOC } from './tps-data.js';

/** Листы раздела, на которых вводят результат. */
export const HOW_SHEETS = {
  points: { to: 'tps/points', name: () => L('Сравнение в точках', 'Point comparison') },
  curves: { to: 'tps/curves', name: () => L('Кривые из RT Dose', 'Curves from RT Dose') },
  plans: { to: 'tps/plans', name: () => 'IMRT/VMAT' },
  routine: { to: 'tps/routine', name: () => L('Плановый контроль', 'Routine QA') },
  tecdoc: { to: 'tps/tecdoc', name: () => 'TECDOC-1583' },
};

// общий шаг тестов 5.4–5.8 (MPPG 5.b, разд. 5.1, табл. 5, сноска b; табл. 6)
const depths5x = () => L(
  'Сравните три области: высокую дозу, полутень и хвост до 5 см за краем поля — на нескольких глубинах (чуть глубже d_max, 10–15 см и 25–30 см) и в точках вне оси. Тест нужен для каждого открытого поля и каждого физического клина (в разделе это отдельные пучки); несколько тестов можно закрыть одним полем (например, 5.5 и 5.6).',
  'Compare three regions: high dose, penumbra and the tail up to 5 cm outside the field, at several depths (slightly beyond d_max, 10–15 cm and 25–30 cm) and off-axis positions. Needed for each open field and each physical wedge (separate beams in this section); several tests can share one field (for example, 5.5 and 5.6).',
);
const water5x = () => L('Водный фантом со сканером: PDD и профили — камерой малого объёма (0,1–0,2 см³) или диодом; можно матрицей или плёнкой.', 'Scanning water phantom: PDD and profiles with a small-volume chamber (0.1–0.2 cm³) or a diode; an array or film can be used.');
const curvesStep = () => L(
  'Расчёт выгрузите из СП как RT Dose (и RT Plan) и сравните с файлом сканера на листе «Кривые из RT Dose» — области и допуски лист выделит сам. Отдельные точки (например, камерой) — на листе «Сравнение в точках».',
  'Export the calculation from the TPS as RT Dose (and RT Plan) and compare it with the scanner file on the “Curves from RT Dose” sheet: the sheet marks the regions and tolerances itself. Single points (for example, with a chamber) go on the “Point comparison” sheet.',
);

/**
 * id теста → { steps: () => string[], detector?: () => string, where: [ключ HOW_SHEETS], ref: () => string }.
 * Случаи TECDOC T1–T8 — общая запись 'T' (геометрия случая — в карточке случая на листе «TECDOC-1583»).
 */
export const HOWTO = {
  '5.1': {
    where: ['points'],
    steps: () => [
      L('В СП: план в геометрии калибровки — вода (или фантом с плотностью воды), то же поле (обычно 10×10 см) и тот же РИП или РИО, что в протоколе калибровки этого пучка; например, 100 МЕ.', 'In the TPS: a plan in the calibration geometry: water (or a phantom with water density), the same field (usually 10×10 cm) and the same SSD or SAD as in this beam’s calibration protocol; for example, 100 MU.'),
      L('Прочитайте дозу в точке калибровки (z_ref или d_max — как в протоколе) и разделите на МЕ: это расчёт, сГр/МЕ.', 'Read the dose at the calibration point (z_ref or d_max, as in the protocol) and divide by MU: this is the calculation, cGy/MU.'),
      L('Измерение — доза на МЕ из последней калибровки этого пучка в журнале: лист подставит её сам. Отдельно облучать не нужно, если калибровка свежая.', 'Measurement: dose per MU from the latest calibration of this beam in the journal; the sheet fills it in itself. No separate irradiation is needed if the calibration is recent.'),
      L('Повторите для каждого пучка (энергии, БВФ отдельно) и каждого алгоритма.', 'Repeat for each beam (energy; FFF separately) and each algorithm.'),
    ],
    detector: () => L('калибровка по TRS-398 (камера в воде)', 'TRS-398 calibration (chamber in water)'),
    ref: () => L(`${MPPG}, разд. 5.1, табл. 4`, `${MPPG}, Sec. 5.1, Table 4`),
  },
  '5.2': {
    where: ['points'],
    steps: () => [
      L('Тест нужен, только если у системы есть отдельный модуль моделирования пучка (например, Beam Configuration в Eclipse). Если модель строит производитель и такого модуля у вас нет, отметьте тест «Не применимо…» с причиной.', 'Needed only if the system has a separate beam-modelling module (for example, Beam Configuration in Eclipse). If the vendor builds the model and you have no such module, mark the test “Not applicable…” with the reason.'),
      L('Большое поле (больше 30×30 см): посчитайте PDD и профили в модуле моделирования и то же поле в модуле планирования — с одинаковыми сеткой и материалом фантома.', 'A large field (over 30×30 cm): calculate PDD and profiles in the modelling module and the same field in the planning module, with the same grid and phantom material.'),
      L('Введите несколько точек (на оси и вне оси, на 2–3 глубинах): «расчёт» — модуль планирования, «измерение» — модуль моделирования.', 'Enter several points (on and off axis, at 2–3 depths): “calculation” is the planning module, “measurement” is the modelling module.'),
      L('Числа допуска нет: расхождение должно объясняться статистикой (Монте-Карло), сеткой и материалом. Решение — физика, с примечанием. Достаточно одного раза на алгоритм.', 'There is no tolerance figure: the difference should be explained by statistics (Monte Carlo), grid and material. The decision is the physicist’s, with a note. Once per algorithm is enough.'),
    ],
    ref: () => L(`${MPPG}, разд. 5.1, табл. 4 (сноска a)`, `${MPPG}, Sec. 5.1, Table 4 (note a)`),
  },
  '5.3': {
    where: ['points', 'curves'],
    steps: () => [
      L('Выберите условия, отличные от опорных: другие глубины (например, 5 и 20 см), точки вне оси, другие поля (например, 5×5, 20×20, 30×10 см).', 'Choose non-reference conditions: other depths (for example, 5 and 20 cm), off-axis points, other fields (for example, 5×5, 20×20, 30×10 cm).'),
      L('Посчитайте их в модуле планирования и сравните с данными, по которым строили модель (PDD, выходные факторы, профили).', 'Calculate them in the planning module and compare with the data used to build the model (PDD, output factors, profiles).'),
      L('Допуск — локальная разница (% от измеренной дозы в той же точке). Область нарастания PDD не оценивается.', 'The tolerance is a local difference (% of the measured dose at the same point). The PDD build-up region is not evaluated.'),
      curvesStep(),
    ],
    detector: () => L('данные ввода в работу (файлы сканера, таблица выходных факторов)', 'commissioning data (scanner files, output factor table)'),
    ref: () => L(`${MPPG}, разд. 5.1, табл. 4 (сноска b)`, `${MPPG}, Sec. 5.1, Table 4 (note b)`),
  },
  '5.4': {
    where: ['curves', 'points'],
    steps: () => [
      L('Самые малые статические поля МЛК, которые будут в клинике без модуляции и не для СРХ: например, 3×3 и 5×5 см и узкие прямоугольные 5×30 и 30×5 см (TRS-430, фотонный тест 1).', 'The smallest static MLC fields that will be used clinically without modulation and not for SRS: for example, 3×3 and 5×5 cm and narrow rectangles 5×30 and 30×5 cm (TRS-430, photon test 1).'),
      L('Поля формируйте так, как в клинике (МЛК и шторки).', 'Shape the fields as in clinical use (MLC and jaws).'),
      depths5x(),
      curvesStep(),
    ],
    detector: () => L('камера 0,1–0,2 см³ или диод; для полей уже примерно 3×3 см при 6 МВ (4×4 см при 10 МВ) — как для малых полей (MPPG 5.b, табл. 3; TRS-483)', 'a 0.1–0.2 cm³ chamber or a diode; for fields narrower than about 3×3 cm at 6 MV (4×4 cm at 10 MV), use small-field dosimetry (MPPG 5.b, Table 3; TRS-483)'),
    ref: () => L(`${MPPG}, разд. 5.1, табл. 5, 6; ${TRS430}, разд. 9.4.3.4`, `${MPPG}, Sec. 5.1, Tables 5, 6; ${TRS430}, Sec. 9.4.3.4`),
  },
  '5.5': {
    where: ['curves', 'points'],
    steps: () => [
      L('Большое поле, большая часть которого закрыта лепестками (типа «мантии»): проверяются пропускание МЛК, лепестки, заходящие за ось (максимальный выход за ось), и влияние блокировки на выходной фактор. Примеры фигур — TRS-430, фотонный тест 3: 20×20 см с блоком по оси, «C»-образное поле с осью под блоком.', 'A large field mostly covered by leaves (mantle-like): MLC transmission, leaves travelling across the axis (maximum overtravel) and the effect of blocking on the output factor. Example shapes: TRS-430, photon test 3: 20×20 cm with a central block, a C-shaped field with the axis under the block.'),
      L('Абсолютная доза — камерой в открытых частях поля на 2–3 точках; профили — через открытые и закрытые участки.', 'Absolute dose with a chamber at 2–3 points in the open parts of the field; profiles across the open and blocked parts.'),
      depths5x(),
      curvesStep(),
    ],
    detector: water5x,
    ref: () => L(`${MPPG}, разд. 5.1, табл. 5, 6; ${TRS430}, разд. 9.4.3.6`, `${MPPG}, Sec. 5.1, Tables 5, 6; ${TRS430}, Sec. 9.4.3.6`),
  },
  '5.6': {
    where: ['curves', 'points'],
    steps: () => [
      L('Поле, смещённое от оси к краю наибольшего поля (там, где край задаёт первичный коллиматор): например, 10×10 см с одной шторкой на оси, затем с двумя, и поля с наибольшим выходом шторок за ось (TRS-430, фотонный тест 2).', 'A field shifted off axis towards the edge of the largest field (where the primary collimator defines the edge): for example, 10×10 cm with one jaw at the axis, then two, and fields with maximum jaw overtravel (TRS-430, photon test 2).'),
      L('Профили по диагонали наибольшего поля или с поворотом коллиматора (например, 45°) — так видны угол поля и первичный коллиматор.', 'Profiles along the diagonal of the largest field or with collimator rotation (for example, 45°): this shows the field corner and the primary collimator.'),
      depths5x(),
      curvesStep(),
    ],
    detector: water5x,
    ref: () => L(`${MPPG}, разд. 5.1, табл. 5, 6; ${TRS430}, разд. 9.4.3.5`, `${MPPG}, Sec. 5.1, Tables 5, 6; ${TRS430}, Sec. 9.4.3.5`),
  },
  '5.7': {
    where: ['curves', 'points'],
    steps: () => [
      L('Асимметричное поле при наименьшем клиническом РИП и, если лечат на увеличенном РИП, при наибольшем (TRS-430, фотонный тест 6: поле 10×10 см на обоих крайних РИП).', 'An asymmetric field at the smallest clinical SSD and, if extended-SSD treatments are used, at the largest (TRS-430, photon test 6: a 10×10 cm field at both extreme SSDs).'),
      L('Сравните PDD (закон обратных квадратов) и края поля (расходимость). Большие поля на увеличенном РИП могут выходить за пределы измеренных данных модели — проверьте и их.', 'Compare PDD (inverse square law) and field edges (divergence). Large fields at extended SSD may fall outside the measured model data: check them too.'),
      depths5x(),
      curvesStep(),
    ],
    detector: water5x,
    ref: () => L(`${MPPG}, разд. 5.1, табл. 5, 6; ${TRS430}, разд. 9.4.3.9`, `${MPPG}, Sec. 5.1, Tables 5, 6; ${TRS430}, Sec. 9.4.3.9`),
  },
  '5.8': {
    where: ['curves', 'points'],
    steps: () => [
      L('Поле 10×10 см при падении на поверхность под углом не меньше 20° (TRS-430, фотонный тест 10): поверните гантри при плоской поверхности воды.', 'A 10×10 cm field at an incidence of at least 20° (TRS-430, photon test 10): rotate the gantry over a flat water surface.'),
      L('В баке может понадобиться сдвиг вбок или больший РИП; в плитах твёрдой воды угол можно сделать больше.', 'In a tank a lateral shift or a larger SSD may be needed; solid-water slabs allow a larger angle.'),
      L('Сравните дозу вдоль оси пучка и профили поперёк неё.', 'Compare the dose along the beam axis and profiles across it.'),
      depths5x(),
      curvesStep(),
    ],
    detector: water5x,
    ref: () => L(`${MPPG}, разд. 5.1, табл. 5, 6; ${TRS430}, разд. 9.4.3.13`, `${MPPG}, Sec. 5.1, Tables 5, 6; ${TRS430}, Sec. 9.4.3.13`),
  },
  '5.9': {
    where: ['curves', 'points'],
    steps: () => [
      L('Только для динамического (виртуального) клина: поле больше 15 см для каждого угла клина, который будет в клинике.', 'Only for a dynamic (virtual) wedge: a field larger than 15 cm for each wedge angle used clinically.'),
      L('Профиль в направлении клина (например, на 10 см) и доза на оси. Удобнее всего матрицей или плёнкой: сканер не успевает за движением шторки.', 'A profile in the wedge direction (for example, at 10 cm) and the central-axis dose. An array or film is easiest: a scanner cannot follow the moving jaw.'),
      L('Тесты 5.4–5.8 для виртуального клина не нужны: он считается продолжением открытого поля.', 'Tests 5.4–5.8 are not needed for a virtual wedge: it counts as an extension of the open field.'),
      curvesStep(),
    ],
    detector: () => L('матрица (например, Octavius) или плёнка; на оси — камера', 'an array (for example, Octavius) or film; a chamber on the axis'),
    ref: () => L(`${MPPG}, разд. 5.1, табл. 5 (сноска b), 6`, `${MPPG}, Sec. 5.1, Table 5 (note b), 6`),
  },
  '6.1': {
    where: ['points'],
    steps: () => [
      L('Фантом со вставками известной плотности (воздух, лёгкое, вода, плотная кость и, по возможности, другие ткани) отсканируйте на каждом КТ, по которому считают дозу, клиническим протоколом (то же напряжение). Если дозу считают по КЛКТ или МВКТ — и на них.', 'Scan a phantom with inserts of known density (air, lung, water, dense bone and, if possible, other tissues) on every CT used for dose calculation, with the clinical protocol (same voltage). If dose is calculated on CBCT or MVCT, scan on them too.'),
      L('В СП обведите вставки и прочитайте электронную (или массовую — как в вашей таблице) плотность относительно воды.', 'In the TPS contour the inserts and read the electron (or mass, as in your table) density relative to water.'),
      L('Введите по строке на вставку: «расчёт» — плотность из СП, «измерение» — паспортная плотность фантома.', 'Enter one row per insert: “calculation” is the TPS density, “measurement” is the phantom’s certified density.'),
    ],
    detector: () => L('фантом электронной плотности с паспортом (например, CIRS 062M или CIRS 002LFC)', 'an electron density phantom with a certificate (for example, CIRS 062M or CIRS 002LFC)'),
    ref: () => L(`${MPPG}, разд. 6.1, табл. 7; ${TECDOC}, прил. A, случай 2`, `${MPPG}, Sec. 6.1, Table 7; ${TECDOC}, App. A, case 2`),
  },
  '6.2': {
    where: ['points'],
    steps: () => [
      L('Слоистый фантом: 5 см водоэквивалентного пластика, 13 см лёгочного материала (например, дерево около 0,3 г/см³; толщина — такая, чтобы поправка была больше 10 %), 10 см водоэквивалентного пластика (Carrasco et al.).', 'A slab phantom: 5 cm of water-equivalent plastic, 13 cm of lung-equivalent material (for example, wood of about 0.3 g/cm³; thick enough for a correction over 10%), 10 cm of water-equivalent plastic (Carrasco et al.).'),
      L('Отсканируйте фантом на КТ и посчитайте по КТ с учётом неоднородности поле 5×5 см (на малом поле ошибки в лёгком больше).', 'Scan the phantom on CT and calculate a 5×5 cm field on the CT with heterogeneity correction (errors in lung are larger for small fields).'),
      L('Камерой на оси измерьте дозу над лёгким и под ним, вне областей нарастания и спада у границ. Сравните отношение «под / над» с расчётом или дозу в точке под лёгким.', 'Measure the dose with a chamber on the axis above and below the lung, outside the build-up and build-down regions at the interfaces. Compare the below/above ratio with the calculation, or the dose at the point below the lung.'),
      L('Повторите для каждой энергии. Pencil Beam для лёгкого неприемлем — если тест не проходит, запишите это как ограничение модели.', 'Repeat for each energy. Pencil Beam is unacceptable for lung: if the test fails, record it as a model limitation.'),
    ],
    detector: () => L('ионизационная камера в плитах', 'an ionization chamber in slabs'),
    ref: () => L(`${MPPG}, разд. 6.1, 6.2, табл. 7`, `${MPPG}, Secs 6.1, 6.2, Table 7`),
  },
  '7.1': {
    where: ['curves', 'points'],
    steps: () => [
      L('Поле МЛК меньше 2×2 см при клиническом РИП: измерьте PDD и сравните с расчётом. Это проверка того, что СП досчитывает за пределами данных модели.', 'An MLC field smaller than 2×2 cm at a clinical SSD: measure the PDD and compare with the calculation. This checks how the TPS extrapolates beyond the model data.'),
      L('Поле статическое (без модуляции). Если модель задана производителем, запросите у него опорные данные для сравнения.', 'The field is static (no modulation). If the model is supplied by the vendor, ask them for reference data to compare with.'),
      L('Числа допуска в MPPG нет — результат служит пониманию пределов модели; решение — физика, с примечанием.', 'MPPG gives no tolerance figure: the result shows the model limits; the decision is the physicist’s, with a note.'),
    ],
    detector: () => L('диод или пластиковый сцинтиллятор (TG-155, TRS-483)', 'a diode or plastic scintillator (TG-155, TRS-483)'),
    ref: () => L(`${MPPG}, разд. 7.1, табл. 8`, `${MPPG}, Sec. 7.1, Table 8`),
  },
  '7.2': {
    where: ['points'],
    steps: () => [
      L('Малые квадратные и прямоугольные поля МЛК — до 2×2 см (лучше и меньше), со шторками в том положении, как при IMRT/VMAT (шторки открыты шире МЛК). Добавьте поля вне оси — они часты при VMAT.', 'Small square and rectangular MLC fields down to 2×2 cm (preferably smaller), with the jaws positioned as in IMRT/VMAT (jaws open wider than the MLC). Add off-axis fields: they are common in VMAT.'),
      L('Измерьте выход (доза на МЕ) на клинически значимой глубине и сравните с расчётом СП в той же точке.', 'Measure the output (dose per MU) at a clinically relevant depth and compare with the TPS calculation at the same point.'),
      L('Известное смещение: СП завышает выход поля 2×2 см в среднем на ~3 % (сильнее на 6 МВ). Допуск 2 % для полей 3×3 см и меньше.', 'A known bias: TPSs overestimate the 2×2 cm output by ~3% on average (more at 6 MV). The tolerance is 2% for fields of 3×3 cm and smaller.'),
    ],
    detector: () => L('диод, сцинтиллятор, мини- или микрокамера с поправками TRS-483 (лист «Малые поля»)', 'a diode, scintillator, mini or micro chamber with TRS-483 corrections (“Small fields” sheet)'),
    ref: () => L(`${MPPG}, разд. 7.1, 7.2 (рек. 3), табл. 8`, `${MPPG}, Secs 7.1, 7.2 (rec. 3), Table 8`),
  },
  '7.3': {
    where: ['plans'],
    steps: () => [
      L('Два плана из набора TG-119: «голова-шея» и C-образная мишень (наборы КТ и цели — на сайте AAPM). Сетка расчёта и шаг контрольных точек VMAT — клинические.', 'Two plans from the TG-119 suite: head and neck and C-shape (CT sets and goals are on the AAPM website). Clinical dose grid and VMAT control-point spacing.'),
      L('Перенесите планы на фантом, облучите и измерьте: камерой в мишени (малый градиент) и в органе риска (высокий градиент), матрицей или плёнкой — распределение.', 'Transfer the plans to a phantom, deliver and measure: a chamber in the target (low gradient) and in the organ at risk (high gradient), an array or film for the distribution.'),
      L('Сравните с результатами TG-119. γ сначала посмотрите при 2 %/2 мм (локально) — так видны исправимые ошибки; итог — 3 %/2 мм глобально, порог 10 %, больше 95 % точек.', 'Compare with the TG-119 results. Look at γ first at 2%/2 mm (local) to see correctable errors; the final result is 3%/2 mm global, 10% threshold, more than 95% of points.'),
      L('Каждую технику (IMRT, VMAT) и энергию проверяют отдельно; БВФ — отдельный пучок.', 'Each technique (IMRT, VMAT) and energy is validated separately; FFF is a separate beam.'),
    ],
    detector: () => L('камера, плёнка и/или матрица (например, Octavius 4D)', 'a chamber, film and/or array (for example, Octavius 4D)'),
    ref: () => L(`${MPPG}, разд. 7.1, 7.2 (рек. 5, 6), табл. 8, 9`, `${MPPG}, Secs 7.1, 7.2 (recs 5, 6), Tables 8, 9`),
  },
  '7.4': {
    where: ['plans'],
    steps: () => [
      L('Не меньше двух клинических случаев того типа, который будут лечить (свои КТ или примеры с сайта AAPM); клиническая сетка расчёта.', 'At least two clinical cases of the kind to be treated (your own CTs or samples from the AAPM website); clinical dose grid.'),
      L('Спланируйте, перенесите на фантом, облучите и измерьте — тем же порядком, что будет у проверки плана пациента: тест проверяет и сам этот порядок.', 'Plan, transfer to the phantom, deliver and measure, in the same way as patient-specific QA will be done: the test also checks that process.'),
      L('Камера: 2 % от предписанной дозы в мишени, 3 % в органах риска; γ 3 %/2 мм глобально, порог 10 % — больше 95 % точек. Итог γ можно ввести из отчёта своей системы или посчитать здесь по RT Dose СП и экспорту измерения.', 'Chamber: 2% of the prescribed dose in the target, 3% in organs at risk; γ 3%/2 mm global, 10% threshold, more than 95% of points. The γ result can be entered from your system’s report or calculated here from the TPS RT Dose and the measurement export.'),
    ],
    detector: () => L('камера, плёнка и/или матрица', 'a chamber, film and/or array'),
    ref: () => L(`${MPPG}, разд. 7.1, 7.2 (рек. 5, 6), табл. 8, 9; AAPM TG-218`, `${MPPG}, Secs 7.1, 7.2 (recs 5, 6), Tables 8, 9; AAPM TG-218`),
  },
  '7.5': {
    where: ['plans'],
    steps: () => [
      L('Полный путь «от КТ до облучения» на антропоморфном фантоме с дозиметрами внутри: КТ, план, облучение, оценка дозы — лучше внешней службой (например, почтовая дозиметрия IROC).', 'The full path from CT to delivery on an anthropomorphic phantom with dosimeters inside: CT, plan, delivery, dose evaluation, preferably by an external service (for example, IROC mail-in dosimetry).'),
      L('Рекомендуются два теста: голова-шея и грудная клетка с лёгким (неоднородность).', 'Two tests are recommended: head and neck, and thorax with lung (heterogeneity).'),
      L('Цель — 5 % от предписанной дозы в мишени. Если внешней проверки нет — результаты своего теста должен просмотреть независимый медицинский физик.', 'The goal is 5% of the prescribed dose in the target. Without an external review, an independent medical physicist should review the results of your own test.'),
    ],
    detector: () => L('ТЛД, плёнка или камера в фантоме — по условиям службы', 'TLD, film or a chamber in the phantom, as the service provides'),
    ref: () => L(`${MPPG}, разд. 7.1, 7.2 (рек. 7), табл. 8, 9`, `${MPPG}, Secs 7.1, 7.2 (rec. 7), Tables 8, 9`),
  },
  '8.1': {
    where: ['points'],
    steps: () => [
      L('В СП: план в геометрии калибровки электронного пучка — тот же аппликатор и РИП, что в протоколе калибровки; например, 100 МЕ.', 'In the TPS: a plan in the electron calibration geometry: the same applicator and SSD as in the calibration protocol; for example, 100 MU.'),
      L('Доза на МЕ в точке калибровки (z_ref) — расчёт; измерение — из последней калибровки этого пучка в журнале (лист подставит её сам).', 'Dose per MU at the calibration point (z_ref) is the calculation; the measurement comes from the latest calibration of this beam in the journal (the sheet fills it in).'),
      L('Для каждой энергии электронов.', 'For each electron energy.'),
    ],
    detector: () => L('калибровка по TRS-398 (плоскопараллельная камера)', 'TRS-398 calibration (plane-parallel chamber)'),
    ref: () => L(`${MPPG}, разд. 8.1, табл. 10`, `${MPPG}, Sec. 8.1, Table 10`),
  },
  '8.2': {
    where: ['curves', 'points'],
    steps: () => [
      L('Фигурная вырезка (достаточно большая, чтобы было боковое электронное равновесие) при обычном и увеличенном РИП: так проверяется и расчёт вырезки, и виртуальный (эффективный) РИП.', 'A shaped cutout (large enough for lateral electron equilibrium) at standard and extended SSD: this checks both the cutout calculation and the virtual (effective) SSD.'),
      L('PDD и профили: в области высокой дозы — 3 % от дозы нормировки на оси, по оси на спаде — 3 мм DTA; область нарастания не оценивается.', 'PDD and profiles: 3% of the central-axis normalization dose in the high-dose region, 3 mm DTA along the axis on the fall-off; the build-up region is not evaluated.'),
      L('Для всех энергий. Данные можно снять вместе с данными для модели.', 'For all energies. The data can be measured together with the modelling data.'),
      curvesStep(),
    ],
    detector: () => L('электронный диод или камера в воде; можно матрицей', 'an electron diode or chamber in water; an array can be used'),
    ref: () => L(`${MPPG}, разд. 8.1, 8.2 (рек. 2), табл. 10`, `${MPPG}, Secs 8.1, 8.2 (rec. 2), Table 10`),
  },
  '8.3': {
    where: ['curves', 'points'],
    steps: () => [
      L('Косое падение пучка (наклон гантри) с опорным аппликатором при обычном клиническом РИП, в однородной среде (вода).', 'Oblique beam incidence (gantry tilt) with the reference applicator at the nominal clinical SSD, in a homogeneous medium (water).'),
      L('Сравните PDD и/или профили: наклон оси меняет глубинную дозу и полутень. Допуск 5 % в области высокой дозы.', 'Compare PDD and/or profiles: axis tilt changes the depth dose and penumbra. Tolerance 5% in the high-dose region.'),
      L('Для всех энергий.', 'For all energies.'),
      curvesStep(),
    ],
    detector: () => L('электронный диод или камера в воде', 'an electron diode or chamber in water'),
    ref: () => L(`${MPPG}, разд. 8.1, 8.2 (рек. 3), табл. 10`, `${MPPG}, Secs 8.1, 8.2 (rec. 3), Table 10`),
  },
  '8.4': {
    where: ['points'],
    steps: () => [
      L('Неоднородный фантом (можно тот же, что в тесте 6.2) с опорным аппликатором при обычном клиническом РИП, расчёт по КТ.', 'A heterogeneous phantom (the 6.2 one will do) with the reference applicator at the nominal clinical SSD, calculated on CT.'),
      L('Сравните расчёт СП с ручным расчётом с поправкой на неоднородность или с измерением камерой — хотя бы для одной энергии на подходящей глубине.', 'Compare the TPS calculation with a heterogeneity-corrected manual calculation or a chamber measurement, at least for one energy at a suitable depth.'),
      L('Сравнение в основном качественное, но расхождение не должно превышать 7 %.', 'The comparison is mostly qualitative, but the difference should not exceed 7%.'),
    ],
    detector: () => L('камера в плитах или ручной расчёт', 'a chamber in slabs or a manual calculation'),
    ref: () => L(`${MPPG}, разд. 8.1, 8.2 (рек. 4), табл. 10`, `${MPPG}, Secs 8.1, 8.2 (rec. 4), Table 10`),
  },
  '9.1': {
    where: ['curves', 'routine'],
    steps: () => [
      L('При вводе в работу выберите опорные планы из тестов 5–8 (например, поля 10×10 и 30×30 см, клин, электроны), выгрузите их расчёт как RT Dose и сохраните кривые у системы на листе «Кривые из RT Dose» (кнопка «Сохранить кривые СП»): это опорный расчёт.', 'At commissioning pick reference plans from tests 5–8 (for example, 10×10 and 30×30 cm fields, a wedge, electrons), export their calculation as RT Dose and store the curves with the system on the “Curves from RT Dose” sheet (the “Save TPS curves” button): this is the reference calculation.'),
      L('Ежегодно и после каждого обновления СП пересчитайте те же планы без изменений и сохраните кривые так же (с новой версией в карточке системы).', 'Annually and after every TPS upgrade recalculate the same plans unchanged and store the curves the same way (with the new version on the system card).'),
      L('На листе «Плановый контроль» выберите опорный и новый расчёт: лист сравнит их (1 %/1 мм) и запишет итог. Срок следующей проверки появится в «Состоянии пучков».', 'On the “Routine QA” sheet choose the reference and new calculations: the sheet compares them (1%/1 mm) and records the result. The next due date appears in “Beam status”.'),
      L('Если производитель даёт контрольные суммы файлов модели и программы — сверьте их; изменение — повод для пересчёта.', 'If the vendor provides checksums for model and program files, compare them; a change calls for a recalculation.'),
    ],
    ref: () => L(`${MPPG}, разд. 9, 9.1 (рек. 5); ${TECDOC}, прил. D, QC Test 8, 9`, `${MPPG}, Secs 9, 9.1 (rec. 5); ${TECDOC}, App. D, QC Tests 8, 9`),
  },
  TA1: {
    where: ['tecdoc'],
    steps: () => [
      L('Отсканируйте фантом на КТ клиническим протоколом и перенесите в СП (случай 1 TECDOC — анатомический: передача данных и контуров).', 'Scan the phantom on CT with the clinical protocol and transfer it to the TPS (TECDOC case 1, anatomical: data and contour transfer).'),
      L('В СП измерьте расстояния A–E (наружные размеры, отверстие 10, лёгкое) и сравните с паспортными: допуск 2 мм.', 'Measure distances A–E in the TPS (outer dimensions, hole 10, lung) and compare with the certified values: tolerance 2 mm.'),
      L('Плотности вставок — тест 6.1 (случай 2 TECDOC).', 'Insert densities are test 6.1 (TECDOC case 2).'),
    ],
    ref: () => L(`${TECDOC}, разд. 2.3.1, прил. A, случаи 1, 2, табл. A.1`, `${TECDOC}, Sec. 2.3.1, App. A, cases 1, 2, Table A.1`),
  },
  T: {
    where: ['tecdoc'],
    steps: () => [
      L('Спланируйте случай в СП по таблице случая (поля, углы, точки) и рассчитайте МЕ (время) на 2 Гр в опорной точке. Расчёт — с клинической сеткой, для каждого алгоритма.', 'Plan the case in the TPS from the case table (fields, angles, points) and calculate the MU (time) for 2 Gy at the reference point. Clinical grid, each algorithm.'),
      L('Запишите расчётную дозу в каждой точке случая от каждого поля. Посчитайте МЕ каждого поля вручную (независимо) и сравните с СП.', 'Record the calculated dose at each case point from each field. Calculate each field’s MU by hand (independently) and compare with the TPS.'),
      L('Фантом на столе — головой к гантри, на спине; лазеры — на центр опорного отверстия. Пустые отверстия закройте вставками своей плотности.', 'Phantom on the couch head first supine towards the gantry; lasers on the centre of the reference hole. Fill empty holes with plugs of matching density.'),
      L('Камеру малого объёма во вставке — в отверстие точки. Облучите каждое поле отдельно на МЕ из СП, не меньше трёх раз, возьмите среднее (доза в воде, в том числе в лёгком и кости). Повторите для каждой точки.', 'Put a small-volume chamber in its plug into the point’s hole. Deliver each field separately with the TPS MU, at least three times, take the mean (dose to water, also in lung and bone). Repeat for each point.'),
      L('Введите расчёт и измерение по точкам и полям: отклонение считается от измеренной дозы в опорной точке того же поля (формула A.1), критерий — по таблице случая. Другой фантом — замените метки точек и критерии под его геометрию.', 'Enter calculation and measurement per point and field: the deviation is relative to the measured dose at the reference point of the same field (formula A.1), the criterion is from the case table. Another phantom: replace the point labels and criteria for its geometry.'),
    ],
    detector: () => L('камера малого объёма во вставке фантома', 'a small-volume chamber in a phantom plug'),
    ref: () => L(`${TECDOC}, разд. 2.3, прил. A (инструкции к случаям), прил. C`, `${TECDOC}, Sec. 2.3, App. A (case instructions), App. C`),
  },
};

/** Порядок выполнения теста по id (T1–T8 → общая запись случаев TECDOC) или null. */
export const howtoOf = (id) => HOWTO[id] ?? (/^T[1-8]$/.test(String(id)) ? HOWTO.T : null);
