const API_BASE = "https://api.exchangerate.host";
const COUNTRY_API = "https://restcountries.com/v3.1/all?fields=name,cca2,currencies";

const els = {
  amount: null,
  fromCountry: null,
  toCountry: null,
  fromFilter: null,
  toFilter: null,
  swap: null,
  resultMain: null,
  rateInfo: null,
  chart: null,
};

const cache = {
  get(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
};

function debounce(fn, delay = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), delay);
  };
}

async function getJSON(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

async function loadCountries() {
  const key = "countries_v1";
  const ttlMs = 7 * 24 * 60 * 60 * 1000; // 7 ngày
  const cached = cache.get(key);
  if (cached && (Date.now() - cached.ts) < ttlMs) return cached.data;

  const json = await getJSON(COUNTRY_API);
  const countries = json
    .map((c) => {
      const name = c?.name?.common || c?.name?.official || "Unknown";
      const code = (c?.cca2 || "").toUpperCase();
      const currencies = c?.currencies || {};
      const currencyCode = Object.keys(currencies)[0] || null; // chọn mã đầu tiên nếu có
      const currencyName = currencyCode ? currencies[currencyCode]?.name || currencyCode : null;
      return { name, code, currencyCode, currencyName };
    })
    .filter((c) => !!c.code && !!c.name && !!c.currencyCode);

  // sắp xếp theo tên quốc gia
  countries.sort((a, b) => a.name.localeCompare(b.name));
  cache.set(key, { ts: Date.now(), data: countries });
  return countries;
}

function populateCountrySelect(select, countries, preselectCode) {
  select.innerHTML = countries
    .map((c) => {
      const selected = c.code === preselectCode ? "selected" : "";
      const label = `${c.name} · ${c.currencyCode}`;
      return `<option value="${c.code}" data-currency="${c.currencyCode}" data-name="${c.name}" ${selected}>${label}</option>`;
    })
    .join("");
}

function filterCountries(select, countries, query, currentCode) {
  const q = (query || "").trim().toLowerCase();
  const filtered = !q
    ? countries
    : countries.filter((c) => c.name.toLowerCase().includes(q) || c.currencyCode.toLowerCase().includes(q));
  populateCountrySelect(select, filtered, filtered.find((c) => c.code === currentCode)?.code);
}

async function fetchLatestRate(base, target) {
  base = (base || "").trim().toUpperCase();
  target = (target || "").trim().toUpperCase();
  if (base === target) return { rate: 1, date: new Date().toISOString().slice(0,10) };
  const key = `rate_v1_${base}_${target}`;
  const ttlMs = 6 * 60 * 60 * 1000; // 6 giờ
  const cached = cache.get(key);
  if (cached && (Date.now() - cached.ts) < ttlMs) return cached.data;

  const url = `${API_BASE}/latest?base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(target)}`;
  const data = await getJSON(url);
  let rate = data && data.rates ? data.rates[target] : undefined;
  const date = data.date;
  // Fallback provider nếu không có tỷ giá từ exchangerate.host
  if (typeof rate !== "number") {
    try {
      const alt = await getJSON(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`);
      rate = alt && alt.rates ? alt.rates[target] : undefined;
    } catch (_) {}
  }

  if (typeof rate !== "number") throw new Error("Không có tỷ giá");
  const payload = { rate, date };
  cache.set(key, { ts: Date.now(), data: payload });
  return payload;
}

async function fetchTimeseries(base, target, days = 30) {
  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const toISO = d => d.toISOString().slice(0,10);

  const url = `${API_BASE}/timeseries?start_date=${toISO(start)}&end_date=${toISO(end)}&base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(target)}`;
  const data = await getJSON(url);
  const rates = data.rates || {};
  const points = Object.keys(rates).sort().map(date => ({ date, value: rates[date][target] }));
  return points;
}

function formatAmountField() {
  let raw = (els.amount.value || "").toString();
  // loại bỏ ký tự không phải số hoặc dấu chấm
  raw = raw.replace(/[^0-9.]/g, "");
  if (!raw) {
    els.amount.dataset.raw = "";
    els.amount.value = "";
    return;
  }
  const parts = raw.split(".");
  const intPart = parts[0] || "0";
  const decPart = parts[1] ?? null;
  const intFormatted = Number(intPart).toLocaleString("en-US"); // dấu phẩy ngăn cách
  els.amount.value = decPart !== null ? `${intFormatted}.${decPart}` : intFormatted;
  els.amount.dataset.raw = raw; // lưu dạng thô để tính toán
}

function formatCurrency(value, code) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: code, maximumFractionDigits: 4 }).format(value);
  } catch (_) {
    return `${value.toFixed(4)} ${code}`;
  }
}

async function updateConversion() {
  const rawVal = (els.amount.dataset.raw || els.amount.value || "").replace(/,/g, "");
  const amount = parseFloat(rawVal || "0");
  const fromOpt = els.fromCountry.options[Math.max(els.fromCountry.selectedIndex, 0)];
  const toOpt = els.toCountry.options[Math.max(els.toCountry.selectedIndex, 0)];
  const base = fromOpt?.dataset?.currency;
  const target = toOpt?.dataset?.currency;
  const fromName = fromOpt?.dataset?.name || "Quốc gia nguồn";
  const toName = toOpt?.dataset?.name || "Quốc gia đích";

  if (!base || !target || Number.isNaN(amount)) {
    els.resultMain.textContent = "—";
    els.rateInfo.textContent = "Vui lòng nhập số tiền hợp lệ hoặc chọn quốc gia.";
    return;
  }

  try {
    els.rateInfo.textContent = "Đang cập nhật tỷ giá…";
    const { rate, date } = await fetchLatestRate(base, target);
    const converted = amount * rate;
    els.resultMain.textContent = `${formatCurrency(amount, base)} (${fromName}) = ${formatCurrency(converted, target)} (${toName})`;

    const dt = new Date(date);
    const dateStr = new Intl.DateTimeFormat("vi-VN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(dt);
    els.rateInfo.textContent = `Tỷ giá: 1 ${base} (${fromName}) = ${formatCurrency(rate, target)} (${toName}) · Cập nhật ${dateStr} · Cặp: ${base}/${target}`;

    drawChart(base, target);
  } catch (err) {
    els.rateInfo.textContent = `Không thể tải dữ liệu: ${err.message}`;
  }
}

async function drawChart(base, target) {
  const ctx = els.chart.getContext("2d");
  const W = els.chart.width;
  const H = els.chart.height;
  ctx.clearRect(0, 0, W, H);

  try {
    const pts = await fetchTimeseries(base, target, 30);
    if (!pts.length) throw new Error("Không có dữ liệu biểu đồ");

    const values = pts.map(p => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const padX = 40; const padY = 26;

    // grid
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let g = 0; g < 4; g++) {
      const y = padY + (g / 3) * (H - 2*padY);
      ctx.moveTo(padX, y); ctx.lineTo(W - padX, y);
    }
    ctx.stroke();

    // scale function
    const xStep = (W - 2*padX) / (pts.length - 1);
    const scaleY = v => {
      if (max === min) return H/2;
      const t = (v - min) / (max - min);
      return H - padY - t * (H - 2*padY);
    };

    // line
    ctx.lineWidth = 2.2;
    const grad = ctx.createLinearGradient(padX, 0, W - padX, 0);
    grad.addColorStop(0, "#22d3ee");
    grad.addColorStop(1, "#7c3aed");
    ctx.strokeStyle = grad;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = padX + i * xStep;
      const y = scaleY(p.value);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // fill under line
    const fillGrad = ctx.createLinearGradient(0, padY, 0, H - padY);
    fillGrad.addColorStop(0, "rgba(34,211,238,0.22)");
    fillGrad.addColorStop(1, "rgba(124,58,237,0.10)");
    ctx.fillStyle = fillGrad;
    ctx.lineTo(W - padX, H - padY);
    ctx.lineTo(padX, H - padY);
    ctx.closePath();
    ctx.fill();

    // labels
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = "12px Inter, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`${base} → ${target}`, padX + 8, padY + 14);
    ctx.textAlign = "right";
    ctx.fillText(`min ${min.toFixed(4)} · max ${max.toFixed(4)}`, W - padX - 8, padY + 14);
  } catch (err) {
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = "14px Inter, sans-serif";
    ctx.fillText(`Lỗi tải biểu đồ: ${err.message}`, 18, 24);
  }
}

function attachEvents(countries) {
  const debounced = debounce(updateConversion, 350);
  els.amount.addEventListener("input", () => { formatAmountField(); debounced(); });
  els.amount.addEventListener("blur", () => { formatAmountField(); });

  els.fromCountry.addEventListener("change", updateConversion);
  els.toCountry.addEventListener("change", updateConversion);

  els.fromFilter.addEventListener("input", () => {
    const currentCode = els.fromCountry.value;
    filterCountries(els.fromCountry, countries, els.fromFilter.value, currentCode);
    updateConversion();
  });
  els.toFilter.addEventListener("input", () => {
    const currentCode = els.toCountry.value;
    filterCountries(els.toCountry, countries, els.toFilter.value, currentCode);
    updateConversion();
  });

  els.swap.addEventListener("click", () => {
    const tmp = els.fromCountry.value;
    els.fromCountry.value = els.toCountry.value;
    els.toCountry.value = tmp;
    updateConversion();
  });
}

async function init() {
  els.amount = document.getElementById("amount");
  els.fromCountry = document.getElementById("fromCountry");
  els.toCountry = document.getElementById("toCountry");
  els.fromFilter = document.getElementById("fromCountryFilter");
  els.toFilter = document.getElementById("toCountryFilter");
  els.swap = document.getElementById("swapBtn");
  els.resultMain = document.getElementById("resultMain");
  els.rateInfo = document.getElementById("rateInfo");
  els.chart = document.getElementById("rateChart");

  let countries = [];
  try {
    countries = await loadCountries();
  } catch (_) {
    // Fallback tối thiểu
    countries = [
      { name: "United States", code: "US", currencyCode: "USD", currencyName: "US Dollar" },
      { name: "Vietnam", code: "VN", currencyCode: "VND", currencyName: "Vietnamese Dong" },
      { name: "Euro Area", code: "EU", currencyCode: "EUR", currencyName: "Euro" },
      { name: "Japan", code: "JP", currencyCode: "JPY", currencyName: "Yen" },
    ];
  }

  const defaultFrom = countries.find(c => c.code === "US")?.code || countries[0]?.code;
  const defaultTo = countries.find(c => c.code === "VN")?.code || countries[1]?.code;
  populateCountrySelect(els.fromCountry, countries, defaultFrom);
  populateCountrySelect(els.toCountry, countries, defaultTo);

  els.amount.value = "1";
  formatAmountField();
  attachEvents(countries);
  updateConversion();
}

document.addEventListener("DOMContentLoaded", init);