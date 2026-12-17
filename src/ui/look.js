// Оформление (с 0.65.0): цвет вида пучка и меню разделов на узком экране; с 0.97.2 — открытый лист в ленте ярлыков виден.
// Цвет задаёт атрибут data-beam у <html> (ставит app.js по открытой вкладке); цвета (токены --c-*) и пиктограммы
// пучков (маски SVG) — в styles.css.

/** Вкладки «Дозиметрии», у которых есть свой цвет и пиктограмма. */
export const BEAM_LOOK = ['co60', 'photons', 'electrons', 'kv', 'brachy'];

/** Цвет открытой вкладки: owner — вкладка пучков или пусто. */
export function setBeamLook(owner) {
  const root = document.documentElement;
  if (BEAM_LOOK.includes(owner)) root.dataset.beam = owner;
  else delete root.dataset.beam;
}

/** Ярлыки вкладок «Дозиметрии» — цветные, с пиктограммой (рисует CSS по data-module; текст ярлыков не трогается,
 *  чтобы не мешать переводу статического текста). */
function markBeamTabs() {
  for (const nav of document.querySelectorAll('nav.subtools')) {
    if (nav.querySelector(BEAM_LOOK.map((m) => `a[data-module="${m}"]`).join(','))) nav.classList.add('beam-tabs');
  }
}

/** Меню разделов на узком экране: кнопка открывает список вкладок, язык и тему. */
function initMenu() {
  const bar = document.querySelector('.topbar');
  const btn = document.getElementById('menu-toggle');
  const menu = document.getElementById('topbar-menu');
  if (!bar || !btn || !menu) return;
  const set = (open, focusBtn = false) => {
    bar.dataset.menu = open ? 'open' : '';
    btn.setAttribute('aria-expanded', String(open));
    if (!open && focusBtn) btn.focus();
  };
  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  // переход по вкладке закрывает меню; язык и тема — нет (их меняют, глядя на результат)
  menu.addEventListener('click', (e) => {
    if (e.target.closest('.modules a')) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') set(false, true);
  });
  document.addEventListener('click', (e) => {
    if (btn.getAttribute('aria-expanded') === 'true' && !bar.contains(e.target)) set(false);
  });
  // экран стал широким — меню не нужно
  window.matchMedia?.('(min-width: 760px)').addEventListener?.('change', (q) => {
    if (q.matches) set(false);
  });
}

/** Ярлыки листов на узком экране прокручиваются вбок (styles.css, .kv-pages): открытый лист должен быть виден —
 *  иначе после перехода подсвеченный ярлык остаётся за краем экрана. Ленты ярлыков модули перерисовывают сами,
 *  поэтому смотрим на изменения DOM и после каждого прокручиваем ленту к ярлыку с aria-current. */
function keepActiveSheetVisible() {
  let queued = false;
  const run = () => {
    queued = false;
    for (const nav of document.querySelectorAll('nav.kv-pages, nav.subtools')) {
      if (nav.scrollWidth <= nav.clientWidth + 1) continue;
      const a = nav.querySelector('a[aria-current="page"]');
      if (!a || !a.offsetParent) continue;
      const left = a.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft;
      if (left >= nav.scrollLeft && left + a.offsetWidth <= nav.scrollLeft + nav.clientWidth) continue;
      nav.scrollLeft = Math.max(0, left - (nav.clientWidth - a.offsetWidth) / 2);
    }
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  };
  new MutationObserver(queue).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current', 'hidden'] });
  window.addEventListener('resize', queue);
  queue();
}

export function initLook() {
  markBeamTabs();
  initMenu();
  keepActiveSheetVisible();
}
