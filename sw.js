// Сервис-воркер страницы на сервере (GitHub Pages): калькулятор открывается и без интернета, в том числе установленный
// как приложение. Файлы страницы (и шрифты из fonts/, с 0.49.1 — свои, без запросов к Google) — сначала из сети
// (всегда свежая версия), без сети — сохранённая копия. С 0.52.2 запрос к сети — с проверкой у сервера (cache: 'no-cache'):
// GitHub Pages разрешает браузеру держать файлы 10 минут (max-age=600), и без проверки после выкладки до 10 минут
// открывались старые скрипты; теперь браузер спрашивает сервер, изменился ли файл (неизменный приходит ответом 304, без загрузки). Данные (формы, журнал) сервис-воркер не трогает: они в хранилище браузера
// и в файлах пользователя. У автономного файла dist/index.html сервис-воркера нет.
const CACHE = 'reference-dosimetry-v1';
// миниатюры «Литературы» (с 0.64.0) — тоже в копию при установке: страница без сети открывается с картинками
const REFS_IMG = ['trs398-rev1', 'trs398-2000', 'andreo-2019', 'din-6809-4', 'tg61', 'ssrmp-9', 'tg51', 'tg51-addendum', 'report-374', 'report-385', 'dgmp-13', 'ptw-9193', 'tg43u1', 'ubrich-2014', 'azhari-2012', 'fogliata-2012', 'fogliata-2016', 'lloyd-2018', 'trs483'].map((n) => `./img/refs/${n}.webp`);
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './fonts/fonts.css', ...REFS_IMG];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
