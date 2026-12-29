import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve("site");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

const QUOTE = {
  origin: "PEE", destination: "MOW", date: "2026-12-31", days: 7,
  current: {
    price: 3194, airline: "DP", flight_number: "6514",
    departure_at: "2026-12-31T19:10:00", transfers: 0,
    link: "https://www.aviasales.ru/search/PEE3112MOW1", product: "one_way",
  },
  window: [
    { date: "2026-12-29", price: 5100, transfers: 1 },
    { date: "2026-12-31", price: 3194, transfers: 0 },
    { date: "2027-01-03", price: 4300, transfers: 1 },
  ],
  history: [
    { observed_at: "2026-12-29T10:00:00Z", price: 3300, airline: "DP", flight_number: "6514" },
    { observed_at: "2026-12-29T12:00:00Z", price: 3194, airline: "DP", flight_number: "6514" },
  ],
};

// Город есть в справочнике, но цен по нему нет: воркер отвечает пустотой.
const UNSUPPORTED = {
  origin: "PEE", destination: "UEN", date: "2027-01-05", days: 7,
  current: null, window: [], history: [], requests: 2, unsupported: true,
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

let server, base, browser;

// Браузер удобной версии: штатный из Playwright, либо явно заданный через CHROME_PATH
// (в CI и на машинах, где скачан другой билд Chromium).
const LAUNCH = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};

test.before(async () => {
  ({ server, url: base } = await serve());
  browser = await chromium.launch(LAUNCH);
});

test.after(async () => {
  await browser?.close();
  server?.close();
});

async function openPage(context, body = QUOTE) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://errruption-api.a73912618.workers.dev/quote**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }));
  await page.goto(base, { waitUntil: "networkidle" });
  return { page, errors };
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
  const { page, errors } = await openPage(context);
  await page.fill('input[name="origin"]', "Пермь");
  await page.fill('input[name="destination"]', "Москва");
  await page.fill('input[name="date"]', "2026-12-31");
  let requested = "";
  page.on("request", (r) => { if (r.url().includes("/quote?")) requested = r.url(); });
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight", { timeout: 8000 });
  assert.match(requested, /origin=PEE/);
  assert.match(requested, /destination=MOW/);
  assert.match(await page.locator(".flight").innerText(), /Победа/);
  assert.match(await page.locator(".flight").innerText(), /3\s?194/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("после поиска появляется чип «Мои запросы», сброс прячет результат", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "MOW");
  await page.fill('input[name="date"]', "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  assert.match(await page.locator("#saved-list").innerText(), /PEE → MOW/);
  assert.ok(await page.locator("#chart svg").count() > 0);
  await page.click("#reset-btn");
  assert.ok(await page.locator("#result").evaluate((el) => el.classList.contains("hidden")));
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

test("точки графика — ссылки на покупку на эту дату, внизу номера дней", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "MOW");
  await page.fill('input[name="date"]', "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");
  const links = await page.$$eval("#chart a.chart-point", (els) =>
    els.map((a) => a.getAttribute("href")));
  assert.equal(links.length, 3);
  assert.ok(links.every((h) => h.startsWith("https://www.aviasales.ru/search/PEE")));
  assert.ok(links.some((h) => h.includes("/PEE2912MOW1")));
  assert.ok(links.some((h) => h.includes("/PEE3112MOW1")));
  const days = await page.$$eval("#chart text.chart-day", (els) => els.map((e) => e.textContent));
  assert.deepEqual(days, ["29", "31", "03"]);
  await context.close();
});

test("у точек подписаны цены, тултипов с диапазоном нет, сетка нарисована", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page } = await openPage(context);
  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "MOW");
  await page.fill('input[name="date"]', "2026-12-31");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight");

  // (а) подписи цен рядом с точками: по одной на дату, видны, в формате ru-RU
  const labels = page.locator("#chart text.chart-price");
  assert.equal(await labels.count(), 3);
  assert.equal(await page.locator("#chart a.chart-point").count(), 3);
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
  assert.deepEqual(texts.map(digits), ["5100", "3194", "4300"]);
  // разделитель разрядов — именно неразрывный пробел, а не обычный
  assert.match(texts[0], /5\u00a0100/);

  // (б) тултипов нет: ни <title> у svg, ни вложенных <title> в точках-ссылках
  assert.equal(await page.locator("#chart svg title").count(), 0);
  assert.equal(await page.locator("#chart a.chart-point title").count(), 0);
  assert.equal(await page.locator("#chart [role='tooltip']").count(), 0);

  // (в) сетка: горизонтальные линии и подписи оси цен
  assert.ok(await page.locator("#chart line.grid-line").count() >= 2, "должно быть минимум 2 линии сетки");
  assert.ok(await page.locator("#chart text.chart-tick").count() >= 2, "должны быть подписи оси цен");
  await context.close();
});

test("город без цен — «билетов не нашлось», а не ошибка API", async () => {
  const context = await browser.newContext({ locale: "ru-RU" });
  const { page, errors } = await openPage(context, UNSUPPORTED);
  await page.fill('input[name="origin"]', "PEE");
  await page.fill('input[name="destination"]', "UEN");
  await page.fill('input[name="date"]', "2027-01-05");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".flight", { timeout: 8000 });

  assert.match(await page.locator("#result-meta").innerText(), /Билетов по этому городу не нашлось/);
  assert.match(await page.locator(".flight").innerText(), /нет цены/);
  assert.equal(await page.locator("#chart a.chart-point").count(), 0);
  const toastHidden = await page.locator("#toast").evaluate((el) => el.classList.contains("hidden"));
  assert.ok(toastHidden, "ошибка не должна всплывать тостом");
  assert.deepEqual(errors, []);
  await context.close();
});
