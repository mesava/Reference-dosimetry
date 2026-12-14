// Раздел «Система планирования»: всплывающие подсказки к величинам — что обозначает, как получается и откуда берётся
// (setupHoverPop: HTML в data-pop). Источники — те же, что в core/tps.js.
import { L } from '../core/i18n.js';
import { esc } from './common.js';
import { MPPG, TRS430, TECDOC } from '../core/tps.js';

const pop = (title, body, src) => `<h4>${title}</h4>${body.map((p) => `<p>${p}</p>`).join('')}<p class="src">${src}</p>`;

const TIPS = {
  dev: () => L(
    pop('Отклонение δ', ['Разница расчёта системы планирования и измерения в точке. Для дозы — в процентах от измеренной дозы в той же точке: δ = 100·(D<sub>расч</sub> − D<sub>изм</sub>)/D<sub>изм</sub> (локальная разница). Для хвоста за краем поля и для электронов — в процентах от дозы нормировки (на оси или в максимуме поля): там местная доза мала, и локальная разница непомерно велика. Для полутени — расстояние до совпадения, мм: разница положений одной изодозы (например, 50 %) по расчёту и по измерению.'], `${TRS430}, разд. 5.3.3, ур. (6), табл. 18 (сноска b); ${MPPG}, табл. 6, разд. 8.2.`),
    pop('Deviation δ', ['The difference between the planning system calculation and the measurement at a point. For dose, in per cent of the measured dose at the same point: δ = 100·(D<sub>calc</sub> − D<sub>meas</sub>)/D<sub>meas</sub> (local difference). For the tail outside the field and for electrons, in per cent of the normalization dose (on the axis or at the field maximum): the local dose there is small and the local difference is disproportionately large. For the penumbra, the distance to agreement, mm: the difference of the positions of the same isodose (e.g. 50%) in the calculation and the measurement.'], `${TRS430}, Sec. 5.3.3, Eq. (6), Table 18 (note b); ${MPPG}, Table 6, Sec. 8.2.`),
  ),
  delta: () => L(
    pop('Доверительный предел Δ', ['Δ = |среднее δ| + 1,5·SD по всем точкам одной области (SD — стандартное отклонение с n − 1). Δ сравнивают с тем же допуском, что и отдельные точки: при многих точках (вдоль оси, по профилю) отдельные выбросы допустимы, если в целом согласие хорошее. Δ велик, если велико среднее (систематическое расхождение модели) или разброс. Множитель 1,5 выбран Venselaar et al. по опыту (P ≈ 0,065). Здесь Δ — справочно: итог считается по точкам, как в MPPG 5.b; если точки вне допуска, а Δ в допуске, решение принимает физик.'], `${TRS430}, разд. 5.3.4, ур. (7); Venselaar J., Welleweerd H., Mijnheer B. Radiother. Oncol. 2001;60:191–201.`),
    pop('Confidence limit Δ', ['Δ = |mean δ| + 1.5·SD over all points of one region (SD with n − 1). Δ is compared with the same tolerance as single points: with many points (along the axis, across a profile) single outliers are acceptable if the overall agreement is good. Δ is large when the mean (a systematic model discrepancy) or the spread is large. The factor 1.5 was chosen by Venselaar et al. from experience (P ≈ 0.065). Here Δ is for reference: the result is judged by points, as in MPPG 5.b; if points are out of tolerance but Δ is within it, the physicist decides.'], `${TRS430}, Sec. 5.3.4, Eq. (7); Venselaar J., Welleweerd H., Mijnheer B. Radiother. Oncol. 2001;60:191–201.`),
  ),
  tol: () => L(
    pop('Допуск', ['По умолчанию — число из MPPG 5.b для этого теста и области. Отделение может задать свой, более строгий допуск (или допуск там, где MPPG числа не даёт, как в тесте 5.2) — он записывается с проверкой. MPPG 5.b подчёркивает: большинство проверок должны согласовываться заметно лучше допуска; если многие результаты у его границы — модель стоит улучшать.'], `${MPPG}, табл. 4–10, разд. 5.2.`),
    pop('Tolerance', ['By default, the MPPG 5.b figure for this test and region. The department may set its own stricter tolerance (or a tolerance where MPPG gives no figure, as in test 5.2): it is recorded with the check. MPPG 5.b stresses that most validation results should agree noticeably better than the tolerance; if many results are near it, the model should be improved.'], `${MPPG}, Tables 4–10, Sec. 5.2.`),
  ),
  norm: () => L(
    pop('Доза нормировки', ['Доза, от которой считается отклонение в процентах для хвоста за краем поля (MPPG 5.b: «3 % от максимальной дозы поля») и для электронов («проценты — от дозы нормировки на центральном луче»). Вводится в тех же единицах, что расчёт и измерение: измеренная доза на оси (или в максимуме) того же поля.'], `${MPPG}, табл. 6, разд. 8.2; ${TRS430}, табл. 17, 18.`),
    pop('Normalization dose', ['The dose relative to which the deviation in per cent is computed for the tail outside the field (MPPG 5.b: “3% of max field dose”) and for electrons (“percentages are of the central ray normalization dose”). Entered in the same units as the calculation and the measurement: the measured dose on the axis (or at the maximum) of the same field.'], `${MPPG}, Table 6, Sec. 8.2; ${TRS430}, Tables 17, 18.`),
  ),
  cal: () => L(
    pop('Доза на МЕ в условиях калибровки', ['Тест 5.1 (фотоны) и 8.1 (электроны): поле, равное полю калибровки (обычно 10×10 см, РИП или РИО 100 см), рассчитывается в системе планирования; доза на МЕ в опорной точке должна совпасть с измеренной в пределах 0,5 %. Измерение — последняя калибровка пучка в журнале: доза на МЕ на опорной глубине z<sub>ref</sub> и на глубине максимума, если номинал задан там. Расчёт: доза плана в точке (Гр) × 100 / число МЕ = сГр/МЕ.'], `${MPPG}, табл. 4 (5.1), табл. 10 (8.1), разд. 5.1.`),
    pop('Dose per MU under calibration conditions', ['Test 5.1 (photons) and 8.1 (electrons): a field equal to the calibration field (usually 10×10 cm, SSD or SAD 100 cm) is calculated in the planning system; the dose per MU at the reference point must match the measured one within 0.5%. The measurement is the last beam calibration in the journal: dose per MU at the reference depth z<sub>ref</sub> and at the depth of maximum if the nominal is set there. Calculation: plan dose at the point (Gy) × 100 / MU = cGy/MU.'], `${MPPG}, Table 4 (5.1), Table 10 (8.1), Sec. 5.1.`),
  ),
  region: () => L(
    pop('Область', ['Где лежит точка — от этого зависит допуск. Высокая доза, изменён один параметр относительно условий калибровки (поле, глубина, РИП, положение вне оси) — 2 %; несколько параметров сразу (например, вне оси с клином) — 5 %. Полутень — расстояние до совпадения 2 мм. Хвост до 5 см за краем поля — 3 % от дозы в поле. В области накопления дозы допуски MPPG не применяются.'], `${MPPG}, табл. 6, разд. 5.2.`),
    pop('Region', ['Where the point lies: the tolerance depends on it. High dose with one parameter changed from the calibration conditions (field, depth, SSD, off-axis position), 2%; several parameters at once (e.g. off-axis with a wedge), 5%. Penumbra: distance to agreement 2 mm. Tail up to 5 cm outside the field edge: 3% of the in-field dose. MPPG tolerances do not apply in the build-up region.'], `${MPPG}, Table 6, Sec. 5.2.`),
  ),
  verdict: () => L(
    pop('Итог и решение физика', ['Автоматический итог: «в допуске», если все точки в допуске, иначе «вне допуска». Физик может принять результат вне допуска (или отклонить в допуске) с основанием в примечании: MPPG 5.b допускает клинически обоснованные расхождения, если они поняты и задокументированы, а ограничения модели доведены до клинической команды. Тесты 7.1–7.5 в этой версии оцениваются физиком с описанием; формы ввода IMRT/VMAT — в следующей.'], `${MPPG}, разд. 5.2 (рек. 6), 7.2, 10.`),
    pop('Result and physicist decision', ['Automatic result: “within tolerance” if all points are within it, otherwise “out of tolerance”. The physicist may accept a result out of tolerance (or reject one within it) with the reason in the notes: MPPG 5.b allows clinically justified discrepancies if they are understood and documented, and model limitations are communicated to the clinical team. Tests 7.1–7.5 are judged by the physicist with a description in this version; IMRT/VMAT input forms come in the next one.'], `${MPPG}, Sec. 5.2 (rec. 6), 7.2, 10.`),
  ),
  na: () => L(
    pop('Не применимо', ['Тест, который к этой системе или пучку не относится: например, 5.9 без динамического (виртуального) клина, 8.x без электронов. Причина записывается в карточку системы; в реестре ячейка — «н/п» и не считается непроведённой.'], `${MPPG}, разд. 5.1, прил. A.`),
    pop('Not applicable', ['A test that does not apply to this system or beam: e.g. 5.9 without a nonphysical (virtual) wedge, 8.x without electrons. The reason is stored in the system card; in the registry the cell shows “n/a” and is not counted as not done.'], `${MPPG}, Sec. 5.1, App. A.`),
  ),
  algo: () => L(
    pop('Алгоритм расчёта дозы', ['Каждый алгоритм проверяется отдельно: реестр тестов ведётся по алгоритму и пучку. Для расчёта в неоднородной среде (лёгкое) нужен алгоритм уровня свёртки/суперпозиции, Collapsed Cone, Монте-Карло или решения уравнения переноса (Acuros XB); Pencil Beam и алгоритмы с поправками на неоднородность для этого неприемлемы (MPPG 5.b, разд. 6.2, рек. 1). Monaco: XVMC (фотоны и электроны), Collapsed Cone и Pencil Beam (фотоны). Eclipse: AAA и Acuros XB (фотоны), eMC (электроны).'], `${MPPG}, разд. 6, 6.2; ${TRS430}, разд. 4.`),
    pop('Dose calculation algorithm', ['Each algorithm is validated separately: the test registry is kept per algorithm and beam. For calculation in heterogeneous media (lung) an algorithm of the convolution/superposition, Collapsed Cone, Monte Carlo or transport-equation (Acuros XB) class is required; Pencil Beam and correction-based algorithms are unacceptable for it (MPPG 5.b, Sec. 6.2, rec. 1). Monaco: XVMC (photons and electrons), Collapsed Cone and Pencil Beam (photons). Eclipse: AAA and Acuros XB (photons), eMC (electrons).'], `${MPPG}, Secs 6, 6.2; ${TRS430}, Sec. 4.`),
  ),
  grid: () => L(
    pop('Сетка расчёта', ['Шаг сетки дозы, мм, с которым считались проверки (для Монте-Карло — ещё и статистическая неопределённость в настройках плана). Проверки нужно считать с той же сеткой, что и клинические планы: от сетки зависят полутень и доза в малых полях.'], `${MPPG}, разд. 5.1 (тест 5.2), 7.1.`),
    pop('Calculation grid', ['Dose grid spacing, mm, used for the validation calculations (for Monte Carlo, also the statistical uncertainty in the plan settings). Validation should use the same grid as clinical plans: the penumbra and small-field doses depend on it.'], `${MPPG}, Sec. 5.1 (test 5.2), 7.1.`),
  ),
  red: () => L(
    pop('Электронная плотность относительно воды', ['Тест 6.1: в системе планирования на КТ фантома с вставками известной плотности (воздух, лёгкое, вода, кость) прочитать электронную плотность каждой вставки и сравнить с паспортной. MPPG 5.b числа допуска не даёт; TECDOC-1583 — ±0,02 (около ±20 HU). Проверяется для каждого КТ, по которому считают дозу (в том числе КЛКТ, если по нему считают).'], `${MPPG}, табл. 7, разд. 6.1; ${TECDOC}, прил. A, случай 2.`),
    pop('Electron density relative to water', ['Test 6.1: on the CT of a phantom with inserts of known density (air, lung, water, bone), read the electron density of each insert in the planning system and compare it with the nominal value. MPPG 5.b gives no tolerance figure; TECDOC-1583 gives ±0.02 (about ±20 HU). Checked for every CT used for dose calculation (including CBCT if dose is calculated on it).'], `${MPPG}, Table 7, Sec. 6.1; ${TECDOC}, App. A, case 2.`),
  ),
  registry: () => L(
    pop('Реестр тестов', ['Минимальный набор проверок модели по MPPG 5.b для каждого настроенного пучка (энергия, БВФ, физический клин — отдельные пучки) и каждого алгоритма: 5.1–5.3 — без новых измерений, 5.4–5.9 — простые поля в воде, 6.1–6.2 — неоднородности, 7.1–7.5 — IMRT/VMAT, 8.1–8.4 — электроны. В ячейке — итог последней проверки и её дата. Нажмите ячейку, чтобы ввести или посмотреть проверку.'], `${MPPG}, разд. 5–8, прил. A.`),
    pop('Test registry', ['The minimum set of model checks per MPPG 5.b for each configured beam (energy, FFF and physical wedge are separate beams) and each algorithm: 5.1–5.3 need no new measurements, 5.4–5.9 simple fields in water, 6.1–6.2 heterogeneities, 7.1–7.5 IMRT/VMAT, 8.1–8.4 electrons. A cell shows the result of the last check and its date. Click a cell to enter or view the check.'], `${MPPG}, Secs 5–8, App. A.`),
  ),
};

/** Атрибут подсказки по ключу (пусто, если подсказки нет). */
export function tpsTip(key) {
  const f = TIPS[key];
  return f ? ` data-pop="${esc(f())}" tabindex="0"` : '';
}
