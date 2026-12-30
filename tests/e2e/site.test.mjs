import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve("site");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

// Ответ на запрос с датой: карточка + короткое окно дат + история.
const QUOTE = {
  origin: "PEE", destination: "MOW", date: "2026-12-31", month: "2026-12", days: 7, currency: "RUB",
  current: {
    price: 3194, airline: "DP", flight_number: "6514",
    departure_at: "2026-12-31T19:10:00", transfers: 0,
    link: "https://www.aviasales.ru/search/PEE3112MOW1", product: "one_way",
  },
  window: [
    { date: "2026-12-29", price: 5100, transfers: 1, prev_price: null, prev_days_ago: null },
    { date: "2026-12-31", price: 3194, transfers: 0, prev_price: 3400, prev_days_ago: 7 },
    { date: "2027-01-03", price: 4300, transfers: 1, prev_price: 4100, prev_days_ago: 7 },
  ],
  history: [
    { observed_at: "2026-12-29T10:00:00Z", price: 3300, airline: "DP", flight_number: "6514" },
    { observed_at: "2026-12-29T12:00:00Z", price: 3194, airline: "DP", flight_number: "6514" },
  ],
  requests: 2, unsupported: false,
};

// Ответ на запрос без даты: только матрица месяца, без карточки и истории.
const MONTH_ROWS = [
  8200, 9100, 7600, 11300, 11800, 6400, 5900, 7200, 6800, 5100,
  4700, 3550, 4300, 3820, 4200, 5100, 6300, 5800, 4900, 5600,
  7400, 8600, 9400, 7900, 6800, 7300, 8900, 10400, 9600, 11500,
];
const MATRIX = {
  origin: "PEE", destination: "MOW", date: null, month: "2027-01", currency: "RUB",
  current: null, history: [], requests: 1, unsupported: false,
  window: MONTH_ROWS.map((price, i) => ({
    date: `2027-01-${String(i + 1).padStart(2, "0")}`,
    price, transfers: i % 3 === 0 ? 1 : 0,
    found_at: "2027-01-28T09:00:00Z", return_date: null,
    prev_price: i === 14 ? 4700 : null,
    prev_days_ago: i === 14 ? 7 : null,
  })),
};

// Город есть в справочнике, но цен по нему нет: воркер отвечает пустотой.
const UNSUPPORTED = {
  origin: "PEE", destination: "UEN", date: "2027-01-05", month: null, days: 7,
  current: null, window: [], history: [], requests: 2, unsupported: true,
};

// Выбранная дата лежит вне окна кэша (окно — февраль 2027, дата — 31.12.2026).
const OUTSIDE = {
  ...QUOTE,
  date: "2026-12-31",
  month: "2027-02",
  window: QUOTE.window.map((row) => ({ ...row, date: row.date.replace(/^20\d{2}-\d{2}/, "2027-02") })),
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (rel === "/") rel = "/index.html";
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
        res.writeHead(404); res.end("not found"); return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

// Браузер удобной версии: штатный из Playwright либо заданный через CHROME_PATH
// (в CI и на машинах, где скачан другой билд Chromium).
const LAUNCH = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};

let server, base, browser;

test.before(async () => {
  ({ server, url: base } = await serve());
  browser = await chromium.launch(LAUNCH);
});

test.after(async () => {
  await browser?.close();
  server?.close();
});

async function openPage(context, fixtures = {}) {
  const fixturesByDate = fixtures.withDate || QUOTE;
  const fixturesByMonth = fixtures.withoutDate || MATRIX;
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://errruption-api.a73912618.workers.dev/quote**", (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const body = url.searchParams.has("date") ? fixturesByDate : fixturesByMonth;
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto(base, { waitUntil: "networkidle" });
  return { page, errors, requests };
}

async function fillRoute(page, date = "") {
  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "MOW");
  if (date) await page.fill('input[name="date"]', date);
}

test("страница грузится без ошибок", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page, errors } = await openPage(context);
  assert.equal(await page.title(), "errruption — разовая проверка цен");
  assert.deepEqual(errors, []);
  await context.close();
});

test("в поле можно ввести название города целиком", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  const field = page.locator('input[name="origin"]');
  await field.fill("Пермь");
  assert.equal(await field.inputValue(), "Пермь");
  assert.ok((await field.getAttribute("maxlength")) > 3);
  await context.close();
});

test("подсказка находит Пермь по опечатке и клик подставляет код", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  const field = page.locator('input[name="origin"]');
  await field.fill("перем");
  const item = page.locator("#origin-places .ac-item").first();
  await item.waitFor({ state: "visible", timeout: 5000 });
  assert.match(await item.innerText(), /Пермь/);
  await item.click();
  assert.equal(await field.inputValue(), "PEE");
  await context.close();
});

test("название города без выбора из списка отправляет поиск по коду", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page, errors, requests } = await openPage(context);
  await page.fill('input[name="origin"]', "Пермь");
  await page.fill('input[name="destination"]', "Москва");
  await page.fill('input[name="date"]', "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight", { timeout: 8000 });
  const last = requests[requests.length - 1];
  assert.equal(last.searchParams.get("origin"), "PEE");
  assert.equal(last.searchParams.get("destination"), "MOW");
  assert.equal(last.searchParams.get("date"), "2026-12-31");
  assert.match(await page.locator(".flight").innerText(), /Победа/);
  assert.match(await page.locator(".flight").innerText(), /3\s?194/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("после поиска появляется чип «Мои запросы», сброс прячет результат", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  assert.match(await page.locator("#saved-list").innerText(), /PEE → MOW/);
  assert.ok(await page.locator("#chart svg").count() > 0);
  await page.click("#reset-btn");
  assert.ok(await page.locator("#result").evaluate((el) => el.classList.contains("hidden")));
  assert.ok(await page.locator("#matrix").evaluate((el) => el.classList.contains("hidden")));
  await context.close();
});

test("чужие данные из localStorage не исполняются как разметка", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  await context.addInitScript(() => {
    localStorage.setItem("errruption.saved", JSON.stringify([{
      origin: '"><img src=x onerror="window.__xss=1">',
      destination: "MOW", date: "2026-12-31", days: 7,
    }]));
  });
  const { page } = await openPage(context);
  assert.equal(await page.locator("#saved-list img").count(), 0);
  assert.equal(await page.evaluate(() => window.__xss || 0), 0);
  await context.close();
});

test("цена у точки — ссылка на Авиасейлс, точка и день — не ссылки", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");

  const links = await page.$$eval("#chart a.chart-price-link", (els) =>
    els.map((a) => ({ href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel") })));
  assert.equal(links.length, 3);
  assert.ok(links.every((l) => l.href.startsWith("https://www.aviasales.ru/search/PEE")));
  assert.ok(links.every((l) => l.target === "_blank"));
  assert.ok(links.every((l) => /noopener/.test(l.rel || "")));
  assert.ok(links.some((l) => l.href.includes("/PEE2912MOW1")));
  assert.ok(links.some((l) => l.href.includes("/PEE3112MOW1")));

  // Точки-кружки больше не ссылки: у них нет href, зато есть data-date.
  assert.equal(await page.locator("#chart a.chart-point").count(), 0);
  const points = await page.$$eval("#chart .chart-point", (els) => els.map((e) => e.getAttribute("data-date")));
  assert.deepEqual(points, ["2026-12-29", "2026-12-31", "2027-01-03"]);

  const days = await page.$$eval("#chart text.chart-day", (els) => els.map((e) => e.textContent));
  assert.deepEqual(days, ["29", "31", "03"]);
  await context.close();
});

test("у точек подписаны цены, тултипов с диапазоном нет, сетка нарисована", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");

  // (а) подписи цен рядом с точками: по одной на дату, видны, в формате ru-RU
  const labels = page.locator("#chart text.chart-price");
  assert.equal(await labels.count(), 3);
  for (let i = 0; i < 3; i += 1) {
    const box = await labels.nth(i).boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, `подпись ${i} должна быть видимой`);
    const visible = await labels.nth(i).evaluate((el) => {
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.display !== "none" && parseFloat(cs.opacity || "1") > 0;
    });
    assert.ok(visible, `подпись ${i} не должна быть скрыта стилями`);
  }
  const digits = (s) => s.replace(/[\s\u00a0\u202f]/g, "");
  const texts = await labels.allTextContents();
  // текст подписи может включать стрелку изменения ▼/▲
  assert.deepEqual(texts.map((t) => digits(t).replace(/[▲▼]/g, "")), ["5100", "3194", "4300"]);
  assert.match(texts[0], /5\u00a0100/);

  // (б) тултипов нет: ни <title> у svg, ни вложенных <title> в точках
  assert.equal(await page.locator("#chart svg title").count(), 0);
  assert.equal(await page.locator("#chart .chart-point title").count(), 0);
  assert.equal(await page.locator("#chart [role='tooltip']").count(), 0);

  // (в) сетка: горизонтальные линии и подписи оси цен
  assert.ok(await page.locator("#chart line.grid-line").count() >= 2, "должно быть минимум 2 линии сетки");
  assert.ok(await page.locator("#chart text.chart-tick").count() >= 2, "должны быть подписи оси цен");
  await context.close();
});

test("матрица грузится сама по кодам, без даты и без карточки", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page, errors, requests } = await openPage(context);
  await fillRoute(page); // только коды, дату не трогаем
  await page.waitForSelector("#matrix:not(.hidden)", { timeout: 8000 });
  await page.waitForSelector("#chart svg", { timeout: 8000 });

  assert.equal(requests.length, 1, "должен уйти ровно один запрос");
  assert.equal(requests[0].searchParams.get("date"), null, "автозапрос идёт без даты");
  assert.equal(requests[0].searchParams.get("origin"), "PEE");
  assert.equal(requests[0].searchParams.get("destination"), "MOW");

  assert.match(await page.locator("#month-label").innerText(), /Цены за январь 2027 — ближайший месяц в кэше/);
  assert.equal(await page.locator("#chart .chart-point").count(), 30);
  assert.ok(await page.locator("#chart a.chart-price-link").count() >= 25, "большинство дат подписано");
  assert.ok(await page.locator("#result").evaluate((el) => el.classList.contains("hidden")),
    "без даты карточки рейса нет");
  assert.deepEqual(errors, []);
  await context.close();
});

test("клик по точке выбирает дату, шлёт запрос с датой и показывает карточку", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page, requests } = await openPage(context);
  await fillRoute(page); // авто-матрица без даты
  await page.waitForSelector("#chart svg");
  const before = requests.length;

  await page.click('#chart .chart-point[data-date="2027-01-15"]');
  await page.waitForSelector(".flight", { timeout: 8000 });

  assert.equal(await page.inputValue('input[name="date"]'), "2027-01-15");
  const last = requests[requests.length - 1];
  assert.ok(requests.length > before);
  assert.equal(last.searchParams.get("date"), "2027-01-15");
  assert.match(await page.locator("#result-title").innerText(), /Рейс PEE → MOW/);
  await context.close();
});

test("клик по числу дня тоже выбирает дату", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await fillRoute(page);
  await page.waitForSelector("#chart svg");
  await page.click('#chart text.chart-day[data-date="2027-01-01"]');
  await page.waitForSelector(".flight", { timeout: 8000 });
  assert.equal(await page.inputValue('input[name="date"]'), "2027-01-01");
  await context.close();
});

test("изменение к нашему замеру показано стрелкой ▼ или ▲", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  assert.equal(await page.locator("#chart tspan.delta").count(), 2);
  assert.equal(await page.locator("#chart tspan.delta.down").count(), 1, "31.12 дешевле замера");
  assert.equal(await page.locator("#chart tspan.delta.up").count(), 1, "03.01 дороже замера");
  assert.match(await page.locator("#chart-note").innerText(), /▼ — дешевле, ▲ — дороже/);
  await context.close();
});

test("ⓘ открывается кликом, закрывается повторно, по Esc и по клику мимо", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  const btn = page.locator('#search-panel .panel-head > .info-btn[aria-controls="info-form"]');
  const pop = page.locator("#info-form");

  await btn.click();
  assert.ok(await pop.isVisible(), "панель должна открыться");
  assert.equal(await btn.getAttribute("aria-expanded"), "true");

  await page.keyboard.press("Escape");
  assert.ok(!(await pop.isVisible()), "Esc закрывает панель");
  assert.equal(await btn.getAttribute("aria-expanded"), "false");

  await btn.click();
  assert.ok(await pop.isVisible());
  await page.mouse.click(5, 5); // клик мимо
  assert.ok(!(await pop.isVisible()), "клик мимо закрывает панель");

  await btn.click();
  assert.ok(await pop.isVisible());
  await btn.click(); // повторный клик
  assert.ok(!(await pop.isVisible()), "повторный клик закрывает панель");
  await context.close();
});

test("открытие второй ⓘ закрывает первую", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");

  await page.click('#search-panel .panel-head > .info-btn[aria-controls="info-form"]');
  assert.ok(await page.locator("#info-form").isVisible());
  await page.click("#matrix .info-btn");
  assert.ok(await page.locator("#info-matrix").isVisible());
  assert.ok(!(await page.locator("#info-form").isVisible()), "прежняя панель должна закрыться");
  assert.equal(await page.locator('.info-btn[aria-expanded="true"]').count(), 1);
  await context.close();
});

test("дата вне месяца кэша помечена", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context, { withDate: OUTSIDE });
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  assert.ok(await page.locator("#month-off").isVisible());
  assert.match(await page.locator("#month-label").innerText(), /февраль 2027/);
  await context.close();
});

test("город без цен — «билетов не нашлось», а не ошибка API", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page, errors } = await openPage(context, { withDate: UNSUPPORTED, withoutDate: UNSUPPORTED });
  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "UEN");
  await page.fill('input[name="date"]', "2027-01-05");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight", { timeout: 8000 });

  assert.match(await page.locator("#result-meta").innerText(), /Билетов по этому городу не нашлось/);
  assert.match(await page.locator(".flight").innerText(), /нет цены/);
  assert.equal(await page.locator("#chart .chart-point").count(), 0);
  const toastHidden = await page.locator("#toast").evaluate((el) => el.classList.contains("hidden"));
  assert.ok(toastHidden, "ошибка не должна всплывать тостом");
  assert.deepEqual(errors, []);
  await context.close();
});

test("валюта из ответа API не исполняется как разметка", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const payload = '<img src=x onerror="window.__pwn=1">';
  const xss = { ...QUOTE, currency: payload };
  const { page } = await openPage(context, { withDate: xss, withoutDate: xss });
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  assert.equal(await page.locator("#current img, #chart img").count(), 0);
  assert.equal(await page.evaluate(() => window.__pwn || 0), 0);
  await context.close();
});

test("пустая цена показывается прочерком, а не нулём", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const empty = { ...QUOTE, current: { ...QUOTE.current, price: "" } };
  const { page } = await openPage(context, { withDate: empty });
  await fillRoute(page, "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  const price = await page.locator(".flight .price").innerText();
  assert.doesNotMatch(price, /^0/);
  assert.match(price, /—/);
  await context.close();
});

test("смена маршрута в полёте не оставляет чужую матрицу и залипшую кнопку", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const page = await context.newPage();
  let delayed = true;
  await page.route("https://errruption-api.a73912618.workers.dev/quote**", async (route) => {
    const url = new URL(route.request().url());
    if (delayed && url.searchParams.get("origin") === "SVO") {
      await new Promise((resolve) => setTimeout(resolve, 700));
      delayed = false;
    }
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MATRIX) });
  });
  await page.goto(base, { waitUntil: "networkidle" });

  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "MOW");
  await page.fill('input[name="date"]', "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");

  await page.fill('input[name="origin"]', "SVO");
  await page.waitForTimeout(120);
  await page.fill('input[name="origin"]', "PEE");
  await page.waitForTimeout(500);

  const buttonDisabled = await page.locator('button[type="submit"]').evaluate((el) => el.disabled);
  assert.equal(buttonDisabled, false, "кнопка Проверить должна быть доступна");
  const title = await page.locator("#matrix-title").innerText();
  assert.equal(title, "PEE → MOW");
  await context.close();
});

test("окно через границу месяца не помечает дату как вышедшую за месяц", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const rows = [
    { date: "2027-01-28", price: 5000, transfers: 0, prev_price: null, prev_days_ago: null },
    { date: "2027-02-05", price: 4500, transfers: 0, prev_price: null, prev_days_ago: null },
    { date: "2027-02-10", price: 4700, transfers: 0, prev_price: null, prev_days_ago: null },
  ];
  const spanning = { ...QUOTE, date: "2027-02-05", month: "2027-01", window: rows };
  const { page } = await openPage(context, { withDate: spanning });
  await fillRoute(page, "2027-02-05");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  assert.ok(await page.locator("#month-off").evaluate((el) => el.classList.contains("hidden")),
    "дата есть в окне — пометка не должна показываться");
  assert.ok(await page.locator('#chart .dot-current').count() > 0);
  await context.close();
});
