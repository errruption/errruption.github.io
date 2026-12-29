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
  SU: (o, d, day) => `https://www.aeroflot.ru/sb/search/?from=${o}&to=${d}&date=${day}&cabin=economy&adults=1`,
  S7: () => "https://www.s7.ru/",
  DP: () => "https://www.flypobeda.ru/",
  U6: () => "https://www.uralairlines.ru/",
  WZ: () => "https://azimuth.ru/",
  N4: () => "https://nordwindairlines.ru/",
  FV: () => "https://www.rossiya-airlines.ru/",
  "5N": () => "https://flysmartavia.com/",
  IO: () => "https://iraero.ru/",
  R3: () => "https://www.yakutia.aero/",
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

// Шаг сетки из ряда 1, 2, 2.5, 5 × 10^k, чтобы делений было 4–6 на любой масштаб.
// Дробный шаг 2.5 берём только для цен (pow >= 10), иначе подпись оси станет некруглой.
function niceStep(span, lines = 5) {
  if (!(span > 0)) return 1;
  const raw = span / lines;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  const mult = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 && pow >= 10 ? 2.5 : n <= 5 ? 5 : 10;
  return mult * pow;
}

function plainNumber(value) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(value);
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

  const origin = String(data.origin || "").toUpperCase();
  const destination = String(data.destination || "").toUpperCase();
  const history = (Array.isArray(data.history) ? data.history : [])
    .map((h) => priceOf(h))
    .filter((p) => p != null);

  // Ширина растёт с числом дат: подписи цен у точек не должны налезать.
  const STEP_X = 28, PAD_L = 54, PAD_R = 26, PAD_TOP = 44, PAD_BOTTOM = 46;
  const W = Math.max(560, PAD_L + PAD_R + Math.max(rows.length - 1, 1) * STEP_X);
  const H = 312;

  const values = rows.map((r) => r.price).concat(history);
  const dataMin = Math.min(...values), dataMax = Math.max(...values);
  const pad = (dataMax - dataMin || dataMax || 1) * 0.12;
  const lo = dataMin - pad, hi = dataMax + pad;

  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const x = (i) => (rows.length === 1 ? PAD_L + plotW / 2 : PAD_L + plotW * (i / (rows.length - 1)));
  const y = (p) => PAD_TOP + plotH * (1 - (p - lo) / (hi - lo));

  const step = niceStep(hi - lo, 5);
  const grid = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    const gy = y(v);
    grid.push(`<line x1="${PAD_L}" x2="${W - PAD_R}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}" class="grid-line"></line>`);
    grid.push(`<text x="${PAD_L - 8}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" class="chart-tick">${esc(plainNumber(v))}</text>`);
  }
  const vgrid = rows.map((r, i) => (i && i % 7 === 0
    ? `<line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${PAD_TOP}" y2="${H - PAD_BOTTOM}" class="grid-line grid-v"></line>`
    : "")).join("");

  const line = rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r.price).toFixed(1)}`).join(" ");
  const dots = rows.map((r, i) => {
    const isCurrent = r.date === data.date;
    const radius = isCurrent ? 5 : rows.length === 1 ? 4 : 3;
    const href = `https://www.aviasales.ru/search/${origin}${r.date.slice(8, 10)}${r.date.slice(5, 7)}${destination}1`;
    return `<a class="chart-point" href="${esc(href)}" target="_blank" rel="noopener"
        aria-label="Купить билет на ${esc(r.date)} за ${esc(money(r.price, currency))}${r.transfers ? ", пересадок " + r.transfers : ", прямой"}">
        <circle cx="${x(i).toFixed(1)}" cy="${y(r.price).toFixed(1)}" r="11" class="dot-hit"></circle>
        <circle cx="${x(i).toFixed(1)}" cy="${y(r.price).toFixed(1)}"
          r="${radius}" class="${isCurrent ? "dot-current" : "dot"}"></circle>
      </a>`;
  }).join("");

  // Подписи цен раскладываем по трём вертикалям — над точкой, выше и под точкой —
  // и ставим только свободную: соседние подписи не должны пересекаться. Приоритет
  // у выбранной даты, минимума и максимума: их подписываем всегда (best effort).
  // Зазор 6 = 2px воздуха + по 2px обводки-гало с каждой стороны: подписи не слипаются.
  const GLYPH_W = 6.4, LABEL_GAP = 6;
  const priceText = rows.map((r) => plainNumber(r.price));
  const labelRect = (cx, baseline, w) => {
    const tx = Math.min(Math.max(cx, w / 2 + 2), W - w / 2 - 2);
    return { tx, x0: tx - w / 2, x1: tx + w / 2, y0: baseline - 9, y1: baseline + 3 };
  };
  const collide = (a, b) =>
    a.x0 < b.x1 + LABEL_GAP && b.x0 < a.x1 + LABEL_GAP &&
    a.y0 < b.y1 + LABEL_GAP && b.y0 < a.y1 + LABEL_GAP;
  const placed = [];
  const chosen = new Map();

  const tryPlace = (i, force) => {
    const cy = y(rows[i].price);
    const w = Math.round(priceText[i].length * GLYPH_W);
    let fallback = null;
    for (const dy of [-10, -25, 17]) {
      const rect = labelRect(x(i), cy + dy, w);
      if (rect.x0 < 2 || rect.x1 > W - 2 || rect.y0 < 2 || rect.y1 > H - 2) continue;
      const hits = placed.reduce((n, p) => n + (collide(rect, p) ? 1 : 0), 0);
      if (!hits) { chosen.set(i, rect); placed.push(rect); return true; }
      if (!fallback || hits < fallback.hits) fallback = { rect, hits };
    }
    if (force && fallback) { chosen.set(i, fallback.rect); placed.push(fallback.rect); return true; }
    return false;
  };

  const minIdx = rows.reduce((best, r, i) => (r.price < rows[best].price ? i : best), 0);
  const maxIdx = rows.reduce((best, r, i) => (r.price > rows[best].price ? i : best), 0);
  const currentIdx = rows.findIndex((r) => r.date === data.date);
  for (const i of [currentIdx, minIdx, maxIdx]) if (i >= 0 && !chosen.has(i)) tryPlace(i, true);
  rows.forEach((r, i) => { if (!chosen.has(i)) tryPlace(i, false); });

  const priceLabels = rows.map((r, i) => {
    const rect = chosen.get(i);
    if (!rect) return "";
    return `<text x="${rect.tx.toFixed(1)}" y="${(rect.y1 - 3).toFixed(1)}" text-anchor="middle"
      class="chart-price${r.date === data.date ? " current" : ""}">${esc(priceText[i])}</text>`;
  }).join("");

  const dayLabels = rows.map((r, i) => `<text x="${x(i).toFixed(1)}" y="${H - 12}" text-anchor="middle"
      class="chart-day${r.date === data.date ? " current" : ""}">${esc(r.date.slice(8, 10))}</text>`).join("");

  const histMin = history.length ? Math.min(...history) : null;
  const histLine = histMin != null
    ? `<line x1="${PAD_L}" x2="${W - PAD_R}" y1="${y(histMin).toFixed(1)}" y2="${y(histMin).toFixed(1)}" class="hist-line"></line>`
    : "";

  const rangeLabel = rows.length === 1
    ? `Цена на ${rows[0].date}: ${money(rows[0].price, currency)}`
    : `Цена по датам с ${rows[0].date} по ${rows[rows.length - 1].date}: от ${money(dataMin, currency)} до ${money(dataMax, currency)}`;

  // min-width в пикселях viewBox: на узком экране график прокручивается в своём
  // масштабе, а не сжимается до нечитаемых подписей.
  return `<svg viewBox="0 0 ${W} ${H}" class="price-chart" style="min-width:${W}px" role="img" aria-label="${esc(rangeLabel)}">
    ${grid.join("")}
    ${vgrid}
    ${histLine}
    <path d="${line}" class="chart-line"></path>
    ${dots}
    ${priceLabels}
    ${dayLabels}
  </svg>`;
}

// На узком экране график прокручивается по горизонтали — показываем выбранную
// дату в центре видимой области, иначе выделение остаётся за правым краем.
function centerChartOnCurrent() {
  const box = $("#chart");
  const svg = box && box.querySelector("svg");
  const dot = box && box.querySelector(".dot-current");
  if (!box || !svg || !dot) return;
  if (box.scrollWidth <= box.clientWidth + 1) return; // нечего прокручивать
  const vb = svg.viewBox.baseVal;
  if (!vb || !vb.width) return;
  const scale = svg.getBoundingClientRect().width / vb.width;
  const cx = Number(dot.getAttribute("cx")) * scale;
  const max = box.scrollWidth - box.clientWidth;
  box.scrollLeft = Math.max(0, Math.min(cx - box.clientWidth / 2, max));
}

function chartNote(data) {
  const currency = data.currency;
  const history = (Array.isArray(data.history) ? data.history : [])
    .map((h) => priceOf(h))
    .filter((p) => p != null);
  const parts = ["Точки — цена по датам, подписана рядом; крупная — выбранный день. Нажмите на точку, чтобы открыть поиск билета на эту дату на Авиасейлс."];
  if (history.length) {
    parts.push(`Пунктир — лучшая из наших замеров: ${money(Math.min(...history), currency)}.`);
    parts.push(`Замеров: ${history.length}.`);
  } else {
    parts.push("История начнётся с этого запроса — сравнивать пока не с чем.");
  }
  return parts.join(" ");
}

// Пустой ответ — нормальный результат, а не сбой: так честнее, чем ошибка API.
function emptyNote(data) {
  const rows = Array.isArray(data.window) ? data.window : [];
  if (data.current || rows.length) return "";
  if (data.unsupported) {
    return "Билетов по этому городу не нашлось: в справочнике он есть, а цен в базе Авиасейлс нет. Попробуйте соседний аэропорт.";
  }
  return "Билетов не нашлось — в кэше поисков нет цен на этот маршрут и дату.";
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
  $("#result-meta").textContent = emptyNote(view);
  $("#current").innerHTML = offerCard(view);
  $("#chart").innerHTML = chart(view);
  centerChartOnCurrent();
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
    const key = `${origin}-${destination}-${date}`;
    if (items.some((item) => item.key === key)) return;
    items.push({ key, origin, destination, date });
  });
  return items.slice(0, 10);
}

function saveQuery({ origin, destination, date }) {
  const key = `${origin}-${destination}-${date}`;
  const items = loadSaved().filter((item) => item.key !== key);
  items.unshift({ key, origin, destination, date });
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
  requestSubmit(form);
});

$("#reset-btn").addEventListener("click", () => {
  if (activeRequest) {
    activeRequest.silent = true;
    activeRequest.controller.abort();
  }
  $("#quote-form").reset();
  placeClosers.forEach((fn) => fn());
  hideResult();
});

// --- справочник мест: [{code, name}] из places.json ---

const PLACES_URL = "places.json";
const PLACES_LIMIT = 8;

const places = { items: [], loading: null };

// «ё» → «е», регистр и лишние пробелы — чтобы «перем» находил «Пермь».
function normText(value) {
  return String(value == null ? "" : value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();
}

// «Пермь (Большое Савино)» → «Пермь»: имя города без уточнения аэропорта.
function bareName(name) {
  return name.replace(/\s*\([^()]*\)\s*$/, "").trim() || name;
}

function loadPlaces() {
  if (places.items.length) return Promise.resolve(places.items);
  if (places.loading) return places.loading;
  places.loading = fetch(PLACES_URL, { cache: "force-cache" })
    .then((res) => {
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    })
    .then((data) => {
      const raw = data && Array.isArray(data.places) ? data.places : [];
      const items = [];
      raw.forEach((entry) => {
        if (!Array.isArray(entry) || typeof entry[0] !== "string") return;
        const code = entry[0].trim().toUpperCase();
        if (!code) return;
        const name = typeof entry[1] === "string" ? entry[1].trim() : "";
        const bare = bareName(name);
        items.push({
          code,
          name: name || code,
          key: normText(bare),
          full: normText(name),
          first: normText(bare).split(" ")[0] || "",
        });
      });
      places.items = items;
      return items;
    })
    .catch(() => {
      places.loading = null; // попробуем ещё раз при следующем вводе
      return [];
    });
  return places.loading;
}

// Расстояние Левенштейна с отсечкой: как только строка дороже max — выходим.
function editDistance(a, b, max) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev = new Array(lb + 1);
  let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let best = i;
    const code = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = code === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return prev[lb];
}

// Сколько букв запроса в имени не встречается вовсе. У «перем» и «пермь»
// совпадают все пять, у «Персе» не хватает «м» — это и разводит их.
function missingChars(query, name) {
  const counts = Object.create(null);
  for (let i = 0; i < name.length; i++) counts[name[i]] = (counts[name[i]] || 0) + 1;
  let missing = 0;
  for (let i = 0; i < query.length; i++) {
    const left = counts[query[i]] || 0;
    if (left > 0) counts[query[i]] = left - 1;
    else missing++;
  }
  return missing;
}

// Насколько имя похоже на запрос при опечатке: расстояние, недостающие буквы,
// разница длин и общее начало. Иначе «Серес» и «Пер» обгоняют «Пермь».
function fuzzyRank(query, name, max) {
  if (!name) return Infinity;
  const dist = editDistance(query, name, max);
  if (dist > max) return Infinity;
  let prefix = 0;
  while (prefix < query.length && prefix < name.length && query[prefix] === name[prefix]) prefix++;
  const missing = missingChars(query, name);
  return Math.max(0, missing * 3 + dist * 2 + Math.abs(name.length - query.length) * 0.5 - prefix);
}

// Поиск по коду (с начала) и по названию (вхождение), при опечатках —
// Левенштейн до 1–2 правок: «перем» → «пермь».
function searchPlaces(query, limit = PLACES_LIMIT) {
  const raw = String(query || "").trim();
  if (!raw || !places.items.length) return [];
  const q = normText(raw);
  const codeQ = raw.toUpperCase().replace(/[^A-Z]/g, "");
  const fuzzyMax = q.length <= 4 ? 1 : 2;
  const useFuzzy = q.length >= 3;
  const found = [];
  let cheap = 0;

  for (let i = 0; i < places.items.length; i++) {
    const item = places.items[i];
    let score = -1;
    if (codeQ.length === 3 && item.code === codeQ) score = 0;
    else if (codeQ && item.code.startsWith(codeQ)) score = 1;
    else if (item.key.startsWith(q)) score = 2;
    else if (item.full.includes(q)) score = 3;
    else if (useFuzzy && cheap < 40) {
      const rank = Math.min(
        fuzzyRank(q, item.first, fuzzyMax),
        fuzzyRank(q, item.key, fuzzyMax),
      );
      if (Number.isFinite(rank)) score = 4 + rank; // чем ближе, тем выше
    }
    if (score < 0) continue;
    if (score <= 3) cheap++;
    found.push({
      code: item.code,
      name: item.name,
      score,
      len: item.key.length || item.name.length,
    });
  }

  found.sort((a, b) => a.score - b.score || a.len - b.len
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const result = [];
  const seen = new Set();
  for (let i = 0; i < found.length && result.length < limit; i++) {
    if (seen.has(found[i].code)) continue;
    seen.add(found[i].code);
    result.push(found[i]);
  }
  return result;
}

// Введённое значение → код IATA: код как есть, точное имя, единственное совпадение.
async function resolvePlace(input, label) {
  const raw = String(input.value || "").trim();
  if (!raw) return { error: `Заполните «${label}».` };
  const code = raw.toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) {
    input.value = code;
    return { code };
  }

  await loadPlaces();
  if (!places.items.length) {
    return { error: "Справочник городов не загрузился — введите код IATA (например, PEE)." };
  }

  const q = normText(raw);
  const exact = places.items.filter((item) => item.key === q || item.full === q);
  if (exact.length === 1) {
    input.value = exact[0].code;
    return { code: exact[0].code };
  }

  const single = searchPlaces(raw, 2);
  if (single.length === 1) {
    input.value = single[0].code;
    return { code: single[0].code };
  }

  const near = searchPlaces(raw, 3);
  if (near.length) {
    return {
      error: `Уточните «${label}»: ${near.map((row) => `${row.code} — ${row.name}`).join("; ")}.`,
    };
  }
  return { error: `Не нашёл «${raw}». Введите код IATA или выберите город из списка.` };
}

// --- combobox под полем: свой список вместо datalist ---

const placeClosers = [];

function initPlaceField(input) {
  const box = input.closest(".place-field");
  const list = box && box.querySelector(".ac-list");
  if (!list) return;

  let rows = [];
  let active = -1;

  // Подсветка совпадения — только когда оно видно как подстрока.
  function fillName(el, text, query) {
    const idx = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
    if (!query || idx < 0) {
      el.textContent = text;
      return;
    }
    el.append(document.createTextNode(text.slice(0, idx)));
    const mark = document.createElement("mark");
    mark.textContent = text.slice(idx, idx + query.length);
    el.append(mark, document.createTextNode(text.slice(idx + query.length)));
  }

  function close() {
    rows = [];
    active = -1;
    list.textContent = "";
    list.classList.add("hidden");
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  placeClosers.push(close);

  function paint() {
    const items = list.children;
    for (let i = 0; i < items.length; i++) {
      const on = i === active;
      items[i].classList.toggle("active", on);
      items[i].setAttribute("aria-selected", on ? "true" : "false");
      if (on) {
        input.setAttribute("aria-activedescendant", items[i].id);
        if (items[i].scrollIntoView) items[i].scrollIntoView({ block: "nearest" });
      }
    }
    if (active < 0) input.removeAttribute("aria-activedescendant");
  }

  function render(query) {
    list.textContent = "";
    if (!rows.length) {
      close();
      return;
    }
    const frag = document.createDocumentFragment();
    rows.forEach((row, i) => {
      const item = document.createElement("div");
      item.className = "ac-item" + (i === active ? " active" : "");
      item.id = `${list.id}-${i}`;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", i === active ? "true" : "false");
      const code = document.createElement("span");
      code.className = "ac-code";
      code.textContent = row.code;
      const name = document.createElement("span");
      name.className = "ac-name";
      fillName(name, row.name, query);
      item.append(code, name);
      frag.appendChild(item);
    });
    list.appendChild(frag);
    list.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
    if (active >= 0) input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
    else input.removeAttribute("aria-activedescendant");
  }

  function choose(row) {
    if (!row) return;
    input.value = row.code;
    close();
  }

  function refresh() {
    const query = input.value.trim();
    if (!query) {
      close();
      return;
    }
    loadPlaces().then(() => {
      if (document.activeElement !== input) return; // фокус уже ушёл — список не нужен
      rows = searchPlaces(query);
      active = -1;
      render(query);
    });
  }

  function pickAt(row) {
    const index = Array.prototype.indexOf.call(list.children, row);
    if (rows[index]) choose(rows[index]);
  }

  input.addEventListener("input", refresh);

  input.addEventListener("focus", () => {
    loadPlaces();
    const value = input.value.trim();
    if (value && !/^[A-Z]{3}$/.test(value.toUpperCase())) refresh();
  });

  input.addEventListener("blur", close);

  input.addEventListener("keydown", (event) => {
    const open = !list.classList.contains("hidden");
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        refresh();
        return;
      }
      if (!rows.length) return;
      active = active < rows.length - 1 ? active + 1 : 0;
      paint();
      return;
    }
    if (event.key === "ArrowUp") {
      if (!open) return;
      event.preventDefault();
      if (!rows.length) return;
      active = active > 0 ? active - 1 : rows.length - 1;
      paint();
      return;
    }
    if (event.key === "Enter") {
      // Выбран пункт стрелками — подставляем код; иначе Enter отправляет форму.
      if (open && active >= 0 && rows[active]) {
        event.preventDefault();
        choose(rows[active]);
      }
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        close();
      }
      return;
    }
    if (event.key === "Tab") close();
  });

  // mousedown без preventDefault отобрал бы фокус у input, и список закрылся
  // бы раньше клика.
  list.addEventListener("mousedown", (event) => {
    const row = event.target.closest(".ac-item");
    if (!row) return;
    event.preventDefault();
    pickAt(row);
  });

  // Запасной путь для тач-устройств и синтетических кликов без mousedown.
  list.addEventListener("click", (event) => {
    const row = event.target.closest(".ac-item");
    if (!row || !rows.length) return;
    pickAt(row);
  });
}

document.querySelectorAll('input[name="origin"], input[name="destination"]')
  .forEach(initPlaceField);

// Справочник нужен и на submit — грузим заранее, не дожидаясь фокуса.
setTimeout(() => { loadPlaces(); }, 300);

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
  const date = String(data.date || "").trim();

  // В поле мог остаться город словом — превращаем в код IATA или не пускаем.
  const from = await resolvePlace(form.elements.origin, "Откуда");
  if (from.error) {
    toast(from.error, true);
    form.elements.origin.focus();
    return;
  }
  const to = await resolvePlace(form.elements.destination, "Куда");
  if (to.error) {
    toast(to.error, true);
    form.elements.destination.focus();
    return;
  }
  const origin = from.code;
  const destination = to.code;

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

  const params = new URLSearchParams({ origin, destination, date });
  try {
    const res = await fetch(`${API_BASE}/quote?` + params, { signal: request.controller.signal });
    const result = await res.json();
    if (request.id !== requestSeq) return; // ответ устарел — молча отбрасываем
    if (!res.ok || !result || typeof result !== "object" || result.error) {
      throw new Error((result && result.error) || res.statusText || "ошибка сервера");
    }
    render(result, { origin, destination, date });
    saveQuery({ origin, destination, date });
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

