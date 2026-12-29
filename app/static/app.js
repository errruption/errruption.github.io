const $ = (sel) => document.querySelector(sel);
const API_BASE = "https://errruption-api.a73912618.workers.dev";
const SAVED_KEY = "errruption.saved";
const REQUEST_TIMEOUT_MS = 15000;

const AIRLINES = {
  SU: "Аэрофлот", S7: "S7 Airlines", DP: "Победа", U6: "Уральские авиалинии",
  WZ: "Азимут", N4: "Nordwind", FV: "Россия", "5N": "Smartavia", IO: "ИрАэро",
  R3: "Якутия", UT: "ЮТэйр", KC: "Air Astana", TK: "Turkish Airlines",
  EK: "Emirates", QR: "Qatar Airways", FZ: "flydubai", G9: "Air Arabia",
  UL: "SriLankan", CX: "Cathay Pacific", SQ: "Singapore Airlines", EY: "Etihad",
  HY: "Uzbekistan Airways", J2: "Azerbaijan Airlines", B2: "Belavia",
};

// Сайты авиакомпаний: где известен формат поиска — сразу с маршрутом и датой.
const AIRLINE_SITES = {
  SU: (o, d, day) => `https://www.aeroflot.ru/ru-ru/booking?from=${o}&to=${d}&date=${day}`,
  S7: (o, d, day) => `https://www.s7.ru/ru/flights/?from=${o}&to=${d}&date=${day}`,
  DP: () => "https://www.pobeda.aero/",
  U6: () => "https://www.uralairlines.ru/",
  WZ: () => "https://azimuth.aero/",
  N4: () => "https://nordwindairlines.ru/",
  FV: () => "https://www.rossiya-airlines.com/",
  "5N": () => "https://flysmartavia.com/",
  IO: () => "https://www.iraero.ru/",
  R3: () => "https://yakutia.aero/",
  UT: () => "https://www.utair.ru/",
  B2: () => "https://belavia.by/",
  KC: () => "https://airastana.com/",
  TK: () => "https://www.turkishairlines.com/",
  EK: () => "https://www.emirates.com/",
  QR: () => "https://www.qatarairways.com/",
  FZ: () => "https://www.flydubai.com/",
  UL: () => "https://www.srilankan.com/",
  HY: () => "https://www.uzairways.com/",
};

function airlineName(code) { return AIRLINES[String(code || "").toUpperCase()] || code || "—"; }

function airlineUrl(code, origin, destination, date) {
  const site = AIRLINE_SITES[String(code || "").toUpperCase()];
  if (typeof site !== "function") return null;
  try {
    return site(
      encodeURIComponent(String(origin || "")),
      encodeURIComponent(String(destination || "")),
      encodeURIComponent(String(date || "")),
    );
  } catch {
    return null;
  }
}

// Экранирование для вставки в HTML: значения из ответа API не доверяем.
function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Ссылки пускаем только по https — никаких javascript:/data: из ответа API.
function safeHttpsUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function priceOf(row) {
  const raw = row && typeof row === "object" ? row.price : null;
  const value = typeof raw === "string" ? Number(raw) : raw;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function money(value, currency = "rub") {
  if (!Number.isFinite(value)) return "—";
  const code = String(currency || "rub").toUpperCase();
  try {
    return new Intl.NumberFormat("ru-RU", {
      style: "currency", currency: code, maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(value)} ${code}`;
  }
}

function toast(message, isError = false) {
  const el = $("#toast");
  el.textContent = message;
  el.className = "toast" + (isError ? " err" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 5000);
}

function clock(iso) {
  const m = String(iso || "").match(/T(\d{2}:\d{2})/);
  return m ? m[1] : "";
}

function humanDate(iso) {
  const d = new Date(String(iso || "").slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function transfersLabel(n) {
  const count = Number(n);
  if (!Number.isFinite(count) || count <= 0) return "прямой";
  const tail = count === 1 ? "ка" : count < 5 ? "ки" : "ок";
  return `${count} пересад${tail}`;
}

function offerCard(data) {
  const currency = data.currency;
  const origin = esc(data.origin);
  const destination = esc(data.destination);
  const offer = data.current && typeof data.current === "object" ? data.current : null;

  if (!offer) {
    return `<article class="flight"><div class="flight-info">
      <div class="flight-route"><div class="flight-time bad">нет цены</div>
      <div class="flight-path">${origin} → ${destination}</div></div>
      </div><div class="flight-buy"><div class="price bad">—</div>
      <div class="price-note">в кэше нет предложения</div></div></article>`;
  }

  const code = String(offer.airline || "").toUpperCase();
  const time = clock(offer.departure_at);
  const buyLink = safeHttpsUrl(offer.link);
  const siteLink = safeHttpsUrl(airlineUrl(code, data.origin, data.destination, data.date));
  const price = priceOf(offer);

  return `<article class="flight">
    <div class="flight-info">
      <div class="airline">
        <span class="airline-code">${esc(code || "—")}</span>
        <div>
          <div class="airline-name">${esc(airlineName(code))}</div>
          <div class="flight-no">${esc(offer.flight_number || "")}</div>
        </div>
      </div>
      <div class="flight-route">
        <div class="flight-time">${time ? esc(time) + " · " : ""}${esc(humanDate(data.date))}</div>
        <div class="flight-path">${origin} → ${destination}</div>
      </div>
      <div class="flight-tags">
        <span class="tag ${Number(offer.transfers) > 0 ? "" : "direct"}">${esc(transfersLabel(offer.transfers))}</span>
      </div>
    </div>
    <div class="flight-buy">
      <div class="price">${money(price, currency)}</div>
      <div class="price-note">${offer.product === "round_trip" ? "туда-обратно" : "в одну сторону"}</div>
      <div class="card-actions">
        ${buyLink ? `<a class="btn primary" href="${esc(buyLink)}" target="_blank" rel="noopener noreferrer">Купить на Авиасейлс</a>` : ""}
        ${siteLink ? `<a class="btn" href="${esc(siteLink)}" target="_blank" rel="noopener noreferrer"
           title="Цена на сайте перевозчика пересчитается">На сайте ${esc(airlineName(code))}</a>` : ""}
      </div>
    </div>
  </article>`;
}

function chart(data) {
  const currency = data.currency;
  const rows = [];
  (Array.isArray(data.window) ? data.window : []).forEach((row) => {
    const price = priceOf(row);
    if (price == null || typeof row.date !== "string" || !row.date) return;
    rows.push({ date: row.date, price, transfers: Number(row.transfers) || 0 });
  });
  if (!rows.length) return `<p class="muted">Нет цен по датам — график не построить.</p>`;

  const history = (Array.isArray(data.history) ? data.history : [])
    .map((h) => priceOf(h))
    .filter((p) => p != null);

  const W = 640, H = 230, PAD_X = 34, PAD_TOP = 26, PAD_BOTTOM = 46;
  const values = rows.map((r) => r.price).concat(history);
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const single = rows.length === 1;
  const x = (i) => (single ? W / 2 : PAD_X + (W - 2 * PAD_X) * (i / (rows.length - 1)));
  const y = (p) => (H - PAD_BOTTOM) - ((H - PAD_TOP - PAD_BOTTOM) * ((p - min) / span));

  const line = rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r.price).toFixed(1)}`).join(" ");
  const dots = rows.map((r, i) => {
    const isCurrent = r.date === data.date;
    const radius = isCurrent ? 5 : single ? 4 : 3;
    return `<circle cx="${x(i).toFixed(1)}" cy="${y(r.price).toFixed(1)}"
      r="${radius}" class="${isCurrent ? "dot-current" : "dot"}">
      <title>${esc(r.date)}: ${esc(money(r.price, currency))}${r.transfers ? ", пересадок " + r.transfers : ", прямой"}</title>
    </circle>`;
  }).join("");

  const histMin = history.length ? Math.min(...history) : null;
  const histLine = histMin != null
    ? `<line x1="${PAD_X}" x2="${W - PAD_X}" y1="${y(histMin).toFixed(1)}" y2="${y(histMin).toFixed(1)}" class="hist-line">
         <title>лучшая наша цена: ${esc(money(histMin, currency))}</title></line>`
    : "";

  const rangeLabel = single
    ? `Цена на ${rows[0].date}: ${money(rows[0].price, currency)}`
    : `Цена по датам с ${rows[0].date} по ${rows[rows.length - 1].date}: от ${money(min, currency)} до ${money(max, currency)}`;
  const dateLabels = single
    ? `<text x="${W / 2}" y="${H - 8}" text-anchor="middle" class="chart-label">${esc(rows[0].date)}</text>`
    : `<text x="${PAD_X}" y="${H - 8}" class="chart-label">${esc(rows[0].date)}</text>
       <text x="${W - PAD_X}" y="${H - 8}" text-anchor="end" class="chart-label chart-label-end">${esc(rows[rows.length - 1].date)}</text>`;

  return `<svg viewBox="0 0 ${W} ${H}" class="price-chart" role="img" aria-label="${esc(rangeLabel)}">
    <title>${esc(rangeLabel)}</title>
    <text x="${PAD_X}" y="16" class="chart-label">${esc(money(max, currency))}</text>
    <text x="${W - PAD_X}" y="16" text-anchor="end" class="chart-label">${esc(money(min, currency))}</text>
    ${histLine}
    <path d="${line}" class="chart-line"></path>
    ${dots}
    ${dateLabels}
  </svg>`;
}

function chartNote(data) {
  const currency = data.currency;
  const history = (Array.isArray(data.history) ? data.history : [])
    .map((h) => priceOf(h))
    .filter((p) => p != null);
  const parts = ["Точки — цена по датам, крупная — выбранный день."];
  if (history.length) {
    parts.push(`Пунктир — лучшая из наших замеров: ${money(Math.min(...history), currency)}.`);
    parts.push(`Замеров: ${history.length}.`);
  } else {
    parts.push("История начнётся с этого запроса — сравнивать пока не с чем.");
  }
  return parts.join(" ");
}

function render(result, ctx) {
  const view = Object.assign({}, result, {
    origin: String(result.origin || ctx.origin || "").toUpperCase(),
    destination: String(result.destination || ctx.destination || "").toUpperCase(),
    date: String(result.date || ctx.date || ""),
    currency: String(result.currency || "rub"),
  });

  $("#empty").classList.add("hidden");
  $("#result").classList.remove("hidden");
  $("#result-title").textContent = `${view.origin} → ${view.destination}, ${view.date}`;
  $("#result-meta").textContent = "";
  $("#current").innerHTML = offerCard(view);
  $("#chart").innerHTML = chart(view);
  $("#chart-note").textContent = chartNote(view);
  $("#disclaimer").textContent = typeof result.disclaimer === "string" ? result.disclaimer : "";
}

function hideResult() {
  $("#result").classList.add("hidden");
  $("#empty").classList.remove("hidden");
  $("#result-title").textContent = "Результат";
  $("#result-meta").textContent = "";
  $("#current").textContent = "";
  $("#chart").textContent = "";
  $("#chart-note").textContent = "";
  $("#disclaimer").textContent = "";
}

// --- сохранённые запросы ---

function loadSaved() {
  let parsed;
  try {
    parsed = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items = [];
  parsed.forEach((entry) => {
    if (!entry || typeof entry !== "object") return;
    const origin = typeof entry.origin === "string" ? entry.origin.trim().toUpperCase() : "";
    const destination = typeof entry.destination === "string" ? entry.destination.trim().toUpperCase() : "";
    const date = typeof entry.date === "string" ? entry.date.trim() : "";
    if (!origin || !destination || !date) return;
    const days = typeof entry.days === "string" && entry.days.trim() ? entry.days.trim() : "";
    const key = `${origin}-${destination}-${date}`;
    if (items.some((item) => item.key === key)) return;
    items.push({ key, origin, destination, date, days });
  });
  return items.slice(0, 10);
}

function saveQuery({ origin, destination, date, days }) {
  const key = `${origin}-${destination}-${date}`;
  const items = loadSaved().filter((item) => item.key !== key);
  items.unshift({ key, origin, destination, date, days });
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(items.slice(0, 10)));
  } catch { /* приватный режим или переполнение — просто не сохраняем */ }
  renderSaved();
}

function renderSaved() {
  const items = loadSaved();
  const box = $("#saved");
  const list = $("#saved-list");
  list.textContent = "";
  if (!items.length) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const frag = document.createDocumentFragment();
  items.forEach((item) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.key = item.key;
    chip.dataset.origin = item.origin;
    chip.dataset.destination = item.destination;
    chip.dataset.date = item.date;
    if (item.days) chip.dataset.days = item.days;
    chip.textContent = `${item.origin} → ${item.destination} · ${item.date}`;
    frag.appendChild(chip);
  });
  list.appendChild(frag);
}

$("#saved-list").addEventListener("click", (event) => {
  const chip = event.target.closest(".chip");
  if (!chip) return;
  if (activeRequest) {
    toast("Запрос уже выполняется — подождите пару секунд.");
    return;
  }
  const form = $("#quote-form");
  form.elements.origin.value = chip.dataset.origin || "";
  form.elements.destination.value = chip.dataset.destination || "";
  form.elements.date.value = chip.dataset.date || "";
  if (chip.dataset.days) form.elements.days.value = chip.dataset.days;
  requestSubmit(form);
});

$("#reset-btn").addEventListener("click", () => {
  if (activeRequest) {
    activeRequest.silent = true;
    activeRequest.controller.abort();
  }
  $("#quote-form").reset();
  hideResult();
});

// --- справочник и поиск ---

let placesLoaded = false;
let placesLoading = false;

async function loadPlaces() {
  if (placesLoaded || placesLoading) return;
  placesLoading = true;
  try {
    const res = await fetch("places.json", { cache: "force-cache" });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const places = data && Array.isArray(data.places) ? data.places : [];
    const frag = document.createDocumentFragment();
    places.forEach((entry) => {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") return;
      const code = entry[0].trim().toUpperCase();
      if (!code) return;
      const name = typeof entry[1] === "string" ? entry[1].trim() : "";
      const opt = document.createElement("option");
      opt.value = code;
      opt.label = name ? `${code} — ${name}` : code;
      frag.appendChild(opt);
    });
    $("#places").appendChild(frag);
    placesLoaded = true;
  } catch {
    placesLoaded = false; // попробуем ещё раз при следующем фокусе
  } finally {
    placesLoading = false;
  }
}

document.querySelectorAll('input[name="origin"], input[name="destination"]')
  .forEach((el) => el.addEventListener("focus", () => { if (!placesLoaded) loadPlaces(); }));

// --- запрос с таймаутом и отменой устаревших ---

let requestSeq = 0;
let activeRequest = null;

// AbortSignal.timeout(15s), а если его нет — setTimeout + AbortController.
// Возвращает контроллер, который можно отменить ещё и вручную.
function timedRequest() {
  const controller = new AbortController();
  const state = { controller, timedOut: false, timer: null };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    signal.addEventListener("abort", () => {
      state.timedOut = true;
      controller.abort();
    }, { once: true });
  } else {
    state.timer = setTimeout(() => {
      state.timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  }
  return state;
}

function requestSubmit(form) {
  if (typeof form.requestSubmit === "function") {
    form.requestSubmit();
    return;
  }
  // Safari < 16: requestSubmit нет
  form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
}

$("#quote-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector("button[type=submit]");
  const data = Object.fromEntries(new FormData(form).entries());
  const origin = String(data.origin || "").trim().toUpperCase();
  const destination = String(data.destination || "").trim().toUpperCase();
  const date = String(data.date || "").trim();
  const days = String(data.days || "7").trim() || "7";

  if (!origin || !destination || !date) {
    toast("Заполните маршрут и дату.", true);
    return;
  }

  if (activeRequest) activeRequest.controller.abort(); // старый запрос больше не нужен
  const request = timedRequest();
  request.id = ++requestSeq;
  request.silent = false;
  request.button = button;
  activeRequest = request;
  button.disabled = true;

  const params = new URLSearchParams({ origin, destination, date, days });
  try {
    const res = await fetch(`${API_BASE}/quote?` + params, { signal: request.controller.signal });
    const result = await res.json();
    if (request.id !== requestSeq) return; // ответ устарел — молча отбрасываем
    if (!res.ok || !result || typeof result !== "object" || result.error) {
      throw new Error((result && result.error) || res.statusText || "ошибка сервера");
    }
    render(result, { origin, destination, date, days });
    saveQuery({ origin, destination, date, days });
  } catch (err) {
    if (request.id !== requestSeq || request.silent) return;
    if (err && err.name === "AbortError") {
      toast(request.timedOut ? "Сервер не ответил за 15 секунд — попробуйте ещё раз." : "Запрос отменён.", true);
      return;
    }
    toast("Не получилось: " + ((err && err.message) || err), true);
  } finally {
    clearTimeout(request.timer);
    if (activeRequest === request) activeRequest = null;
    if (request.id === requestSeq) button.disabled = false; // только актуальный запрос снимает блокировку
  }
});

renderSaved();

