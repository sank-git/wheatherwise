"use strict";

/* ============================================================
   WeatherWise — frontend logic
   Talks to the backend:  GET /api/weather?city=Kolkata
   ============================================================ */

// If the page is opened as a file or from another local port (e.g. Live Server),
// call the backend on port 2819. If the backend itself serves the page
// (http://localhost:2819 or your hosted site), use the same address.
const isLocalDev =
  location.protocol === "file:" ||
  ((location.hostname === "localhost" || location.hostname === "127.0.0.1") && location.port !== "2819");
const API_BASE = isLocalDev ? "http://localhost:2819" : "";

/* ---------- tiny helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const round = (n) => Math.round(n);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

const state = {
  data: null,
  metric: "temperature",
  chart: null,
  insights: null,
  alertText: "",
};

/* ---------- weather codes (WMO) ---------- */
const WMO = {
  0: ["Clear sky", "☀"], 1: ["Mainly clear", "🌤"], 2: ["Partly cloudy", "⛅"], 3: ["Overcast", "☁"],
  45: ["Foggy", "🌫"], 48: ["Rime fog", "🌫"],
  51: ["Light drizzle", "🌦"], 53: ["Drizzle", "🌦"], 55: ["Dense drizzle", "🌧"],
  56: ["Freezing drizzle", "🌧"], 57: ["Freezing drizzle", "🌧"],
  61: ["Light rain", "🌦"], 63: ["Rain", "🌧"], 65: ["Heavy rain", "🌧"],
  66: ["Freezing rain", "🌧"], 67: ["Freezing rain", "🌧"],
  71: ["Light snow", "🌨"], 73: ["Snow", "🌨"], 75: ["Heavy snow", "❄"], 77: ["Snow grains", "🌨"],
  80: ["Light showers", "🌦"], 81: ["Showers", "🌧"], 82: ["Violent showers", "⛈"],
  85: ["Snow showers", "🌨"], 86: ["Heavy snow showers", "❄"],
  95: ["Thunderstorm", "⛈"], 96: ["Thunderstorm, hail", "⛈"], 99: ["Severe thunderstorm", "⛈"],
};
const wmo = (code) => WMO[code] || ["Unknown", "☁"];
function codeIcon(code, hour) {
  const night = hour < 6 || hour >= 19;
  if (night && (code === 0 || code === 1)) return "🌙";
  if (night && code === 2) return "☁";
  return wmo(code)[1];
}
function codeColor(code) {
  if (code <= 2) return "amber-text";
  if (code >= 95) return "mint-text";
  if (code >= 51) return "blue-text";
  return "amber-text";
}

/* ---------- formatting ---------- */
const hourOf = (iso) => +iso.slice(11, 13);
function fmtHour(h) {
  const hh = ((h % 24) + 24) % 24;
  const ap = hh >= 12 ? "PM" : "AM";
  return `${hh % 12 === 0 ? 12 : hh % 12} ${ap}`;
}
function fmtClock(h, m = 0) {
  const ap = h >= 12 ? "PM" : "AM";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${ap}`;
}
function fmtIsoClock(iso) {
  return fmtClock(+iso.slice(11, 13), +iso.slice(14, 16));
}
function fmtDay(dateStr, i) {
  if (i === 0) return "Today";
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const compass = (deg) => COMPASS[Math.round(deg / 22.5) % 16];

function uvLabel(uv) {
  if (uv < 3) return "Low";
  if (uv < 6) return "Moderate";
  if (uv < 8) return "High";
  if (uv < 11) return "Very High";
  return "Extreme";
}

/* ---------- AQI categories (US scale) ---------- */
function aqiInfo(aqi) {
  if (aqi == null) return { label: "N/A", color: "#9baec5", bg: "#2a3a50", note: "Air quality data is not available for this location." };
  if (aqi <= 50) return { label: "GOOD", color: "#2dd4a4", bg: "#12483f", note: "Air quality is satisfactory. Enjoy outdoor activities." };
  if (aqi <= 100) return { label: "MODERATE", color: "#ffc857", bg: "#48391d", note: "Acceptable air quality. Unusually sensitive people should take it easy outdoors." };
  if (aqi <= 150) return { label: "SENSITIVE GROUPS", color: "#ff9f5a", bg: "#4d2f1a", note: "Sensitive groups, children, and the elderly should reduce prolonged outdoor exertion." };
  if (aqi <= 200) return { label: "UNHEALTHY", color: "#ff8f70", bg: "#581d2a", note: "Everyone may begin to feel effects. Limit prolonged outdoor exertion." };
  if (aqi <= 300) return { label: "VERY UNHEALTHY", color: "#ff6b8a", bg: "#5a1a3a", note: "Health alert: avoid outdoor exertion and keep windows closed." };
  return { label: "HAZARDOUS", color: "#d96bff", bg: "#401a5a", note: "Emergency conditions. Stay indoors." };
}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}

/* ============================================================
   Turn the raw API response into easy-to-use hourly records
   ============================================================ */
function buildContext(data) {
  const { current: c, hourly: h, daily: d, air, airHourly } = data;

  const aqiMap = {};
  if (airHourly && airHourly.time) {
    airHourly.time.forEach((t, i) => { aqiMap[t] = airHourly.us_aqi[i]; });
  }

  let nowIdx = h.time.indexOf(c.time.slice(0, 13) + ":00");
  if (nowIdx < 0) nowIdx = 0;
  const nowHour = hourOf(c.time);
  const dayStart = nowIdx - nowHour;

  const hourAt = (i) => {
    const t = h.time[i];
    return {
      i,
      time: t,
      hour: hourOf(t),
      temp: h.temperature_2m[i],
      hum: h.relative_humidity_2m[i] ?? c.relative_humidity_2m,
      rain: h.precipitation_probability[i] ?? 0,
      wind: h.wind_speed_10m[i] ?? 0,
      uv: h.uv_index[i] ?? 0,
      code: h.weather_code[i],
      aqi: aqiMap[t] ?? (air ? air.us_aqi : null),
    };
  };

  return { c, h, d, air, nowIdx, nowHour, dayStart, hourAt, total: h.time.length };
}

/* ============================================================
   Scoring for activities / best time
   ============================================================ */
const PROFILE = {
  running: { ideal: 20, tol: 5, tempK: 2.5, humFrom: 65, humK: 0.5, aqiK: 0.3, rainK: 0.4, windFrom: 30, windK: 0.5 },
  cycling: { ideal: 22, tol: 5, tempK: 2, humFrom: 70, humK: 0.3, aqiK: 0.25, rainK: 0.4, windFrom: 15, windK: 1.2 },
  walking: { ideal: 24, tol: 6, tempK: 1.8, humFrom: 70, humK: 0.25, aqiK: 0.2, rainK: 0.3, windFrom: 35, windK: 0.5 },
};

function activityScore(kind, x) {
  const p = PROFILE[kind];
  const heat = x.temp - p.ideal;
  const pen = {
    temp: Math.max(0, Math.abs(heat) - p.tol) * p.tempK,
    hum: Math.max(0, x.hum - p.humFrom) * p.humK,
    aqi: Math.max(0, (x.aqi ?? 0) - 50) * p.aqiK,
    rain: x.rain * p.rainK,
    wind: Math.max(0, x.wind - p.windFrom) * p.windK,
    uv: Math.max(0, x.uv - 7) * 2,
  };
  const total = Object.values(pen).reduce((a, b) => a + b, 0);
  const score = clamp(round(100 - total), 0, 100);

  const worst = Object.entries(pen).sort((a, b) => b[1] - a[1])[0];
  let reason = "Excellent conditions";
  if (worst[1] >= 5) {
    reason = {
      temp: heat > 0 ? "Heat stress" : "Chilly conditions",
      hum: "High humidity restriction",
      aqi: "Poor air quality",
      rain: "Rain likely",
      wind: "Strong wind",
      uv: "High UV exposure",
    }[worst[0]];
  }
  return { score, reason };
}

function rating(score) {
  if (score >= 75) return { text: "Optimal", cls: "optimal", color: "mint" };
  if (score >= 55) return { text: "Good", cls: "good", color: "blue" };
  if (score >= 35) return { text: "Fair", cls: "fair", color: "amber" };
  return { text: "Poor", cls: "fair", color: "amber" };
}

// Candidate hours: from now over the next 24 h, only 5 AM – 9 PM
function candidateHours(ctx) {
  const out = [];
  for (let i = ctx.nowIdx; i < Math.min(ctx.nowIdx + 24, ctx.total); i++) {
    const x = ctx.hourAt(i);
    if (x.hour >= 5 && x.hour <= 21) out.push(x);
  }
  return out;
}

function bestSlot(ctx, kind) {
  let best = null;
  for (let i = ctx.nowIdx; i < Math.min(ctx.nowIdx + 24, ctx.total - 1); i++) {
    const a = ctx.hourAt(i);
    const b = ctx.hourAt(i + 1);
    if (a.hour < 5 || b.hour > 21 || b.hour < a.hour) continue;
    const s = (activityScore(kind, a).score + activityScore(kind, b).score) / 2;
    if (!best || s > best.s) best = { s, start: a.hour, end: (a.hour + 2) % 24 };
  }
  return best;
}

/* ============================================================
   Renderers
   ============================================================ */
function renderHeader(data) {
  const { location: loc } = data;
  const nav = $(".nav-location");
  if (nav) nav.innerHTML = `<span class="pin">●</span> ${esc(loc.name)}, ${esc(loc.country || "")}`;
  document.title = `${loc.name} — WeatherWise`;
}

function renderHero(ctx, data) {
  const { c, air, nowIdx } = ctx;
  const loc = data.location;
  const [desc] = wmo(c.weather_code);
  const humid = c.relative_humidity_2m >= 75 && c.temperature_2m >= 26;
  const title = humid ? `Humid and ${desc.toLowerCase()}` : desc;
  const place = loc.region ? `${esc(loc.name)}, ${esc(loc.region)}` : esc(loc.name);

  $(".hero .eyebrow").innerHTML =
    `<span class="live-dot"></span> LIVE WEATHER <span class="eyebrow-divider">·</span> ` +
    `<span class="pin">●</span> ${place} <span class="muted">· Updated ${fmtIsoClock(c.time)}</span>`;

  $(".hero .temperature").innerHTML = `${round(c.temperature_2m)}<span>°C</span>`;
  $(".hero .condition h1").textContent = title;
  $(".hero .condition p").innerHTML =
    `Feels like <strong>${round(c.apparent_temperature)}°C</strong> <span>·</span> Dew point ${round(c.dew_point_2m)}°C`;

  const uv = ctx.h.uv_index[nowIdx] ?? 0;
  const chips = $$(".weather-chips .chip");
  if (chips[0]) chips[0].innerHTML = `<b>◉</b> Humidity ${round(c.relative_humidity_2m)}%`;
  if (chips[1]) chips[1].innerHTML = `<b class="mint">≋</b> Wind ${round(c.wind_speed_10m)} km/h ${compass(c.wind_direction_10m)}`;
  if (chips[2]) chips[2].innerHTML = `<b class="amber">☼</b> UV Index ${round(uv)} (${uvLabel(uv)})`;

  // Air quality card
  const aqi = air ? air.us_aqi : null;
  const info = aqiInfo(aqi);
  const pill = $(".aqi-card .status-pill");
  pill.textContent = info.label;
  pill.style.background = info.bg;
  pill.style.color = info.color;
  $(".gauge-number").textContent = aqi == null ? "—" : round(aqi);
  const gauge = $(".gauge-value");
  gauge.style.stroke = info.color;
  gauge.setAttribute("stroke-dasharray", `${aqi == null ? 0 : clamp((aqi / 300) * 100, 2, 100)} 100`);
  $(".gauge-wrap svg").setAttribute("aria-label", `AQI ${aqi ?? "unknown"}, ${info.label.toLowerCase()}`);
  const pol = $$(".pollutants strong");
  const val = (v) => (v == null ? "—" : v.toFixed(1));
  if (pol[0]) pol[0].innerHTML = `${val(air?.pm2_5)} <small>µg/m³</small>`;
  if (pol[1]) pol[1].innerHTML = `${val(air?.pm10)} <small>µg/m³</small>`;
  $(".aqi-note").textContent = info.note;
  $(".aqi-note").dataset.aqi = aqi == null ? "AQI unavailable" : `AQI ${round(aqi)} · ${info.label.charAt(0) + info.label.slice(1).toLowerCase()}`;
}

function renderAlert(ctx) {
  const { c, air, h, nowIdx } = ctx;
  const aqi = air ? air.us_aqi : null;
  const maxRain = Math.max(0, ...h.precipitation_probability.slice(nowIdx, nowIdx + 12).map((v) => v ?? 0));
  const maxUv = Math.max(0, ...h.uv_index.slice(nowIdx, nowIdx + 12).map((v) => v ?? 0));
  const msgs = [];

  if (aqi >= 151) msgs.push(`Air quality is unhealthy (AQI ${round(aqi)}). Limit outdoor exertion and keep windows closed.`);
  else if (aqi >= 101) msgs.push(`Air quality is poor for sensitive groups (AQI ${round(aqi)}). Consider reducing time outdoors.`);
  if (c.apparent_temperature >= 41) msgs.push(`Extreme heat: it feels like ${round(c.apparent_temperature)}°C. Avoid the sun and drink plenty of water.`);
  else if (c.apparent_temperature >= 35) msgs.push(`It feels like ${round(c.apparent_temperature)}°C. Stay hydrated and avoid midday exertion.`);
  if (c.weather_code >= 95) msgs.push("Thunderstorms in the area. Stay indoors if possible.");
  else if (maxRain >= 70) msgs.push(`High chance of rain (${round(maxRain)}%) in the next 12 hours. Carry an umbrella.`);
  if (c.wind_gusts_10m >= 50) msgs.push(`Strong wind gusts up to ${round(c.wind_gusts_10m)} km/h.`);
  if (maxUv >= 8) msgs.push(`Very high UV expected (index ${round(maxUv)}). Use sun protection.`);

  const banner = $("#weatherAlert");
  state.alertText = msgs.join(" ");
  if (msgs.length === 0) {
    banner.style.display = "none";
    return;
  }
  banner.style.display = "";
  $(".alert-copy p", banner).textContent = msgs.slice(0, 2).join(" ");
}

function renderHourlyStrip(ctx) {
  const strip = $(".hourly-strip");
  const picks = [0, 2, 4, 6, 8].map((o) => ctx.nowIdx + o).filter((i) => i < ctx.total);
  const items = picks.map(ctx.hourAt);
  const peakTemp = Math.max(...items.map((x) => x.temp));
  const peakIdx = items.findIndex((x) => x.temp === peakTemp);

  strip.innerHTML = items
    .map((x, n) => {
      const label = n === 0 ? "Now" : fmtHour(x.hour);
      const isPeak = n === peakIdx && items.length > 1;
      return (
        `<article class="hour-card${isPeak ? " peak-hour" : ""}"><small>${label}</small>` +
        (isPeak ? `<span class="peak-tag">PEAK</span>` : "") +
        `<span class="hour-icon">${codeIcon(x.code, x.hour)}</span>` +
        `<strong>${round(x.temp)}°</strong><em>♧ ${round(x.rain)}%</em></article>`
      );
    })
    .join("");
}

/* ----- chart ----- */
const CHART_HOURS = [6, 9, 12, 14, 17, 21];
const CHART_X = [35, 190, 330, 470, 610, 725];
const Y_TOP = 30;
const Y_BOTTOM = 186;

function smoothPath(pts) {
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2.x} ${p2.y}`;
  }
  return d;
}

function renderChart(ctx) {
  if (ctx) state.chart = ctx;
  ctx = state.chart;
  if (!ctx) return;

  const metric = state.metric;
  const rows = CHART_HOURS.map((hr) => ctx.hourAt(Math.min(ctx.dayStart + hr, ctx.total - 1)));
  const key = { temperature: "temp", rain: "rain", wind: "wind" }[metric];
  const unit = { temperature: "°", rain: "%", wind: "" }[metric];
  const vals = rows.map((r) => r[key]);

  let lo, hi;
  if (metric === "temperature") {
    lo = Math.floor(Math.min(...vals)) - 1;
    hi = Math.ceil(Math.max(...vals)) + 1;
    const step = Math.max(1, Math.ceil((hi - lo) / 3));
    hi = lo + step * 3;
  } else if (metric === "rain") {
    lo = 0; hi = 100;
  } else {
    lo = 0; hi = Math.max(6, Math.ceil(Math.max(...vals) / 3) * 3);
  }

  // y-axis labels (top → bottom)
  $$(".chart-y-labels span").forEach((el, k) => {
    el.textContent = `${round(hi - ((hi - lo) * k) / 3)}${unit}`;
  });

  const pts = vals.map((v, i) => ({
    x: CHART_X[i],
    y: Y_BOTTOM - ((v - lo) / (hi - lo)) * (Y_BOTTOM - Y_TOP),
  }));
  const peak = vals.indexOf(Math.max(...vals));

  $("#chartLine").setAttribute("d", smoothPath(pts));
  $("#chartPoints").innerHTML = pts
    .map((p, i) => `<circle${i === peak ? ' class="peak-dot"' : ""} cx="${p.x}" cy="${p.y.toFixed(1)}" r="${i === peak ? 6 : 5}"/>`)
    .join("");

  $(".chart-values").innerHTML = pts
    .map((p, i) => {
      const label = `${round(vals[i])}${unit}`;
      if (i === peak) {
        return `<text class="peak-label" x="${Math.max(10, p.x - 30)}" y="${(p.y - 24).toFixed(1)}">${label} Peak</text>`;
      }
      return `<text x="${p.x - 11}" y="${(p.y - 19).toFixed(1)}">${label}</text>`;
    })
    .join("");

  $$(".chart-times span").forEach((el, i) => el.classList.toggle("bold", i === peak));
}

function renderMetricCards(ctx) {
  const cards = $$(".metric-card strong");
  const { c, d } = ctx;
  if (cards[0]) cards[0].textContent = `${round(c.wind_gusts_10m)} km/h`;
  if (cards[1]) cards[1].textContent = `${round(c.cloud_cover)}%`;
  if (cards[2]) cards[2].textContent = d.sunset && d.sunset[0] ? fmtIsoClock(d.sunset[0]) : "—";
  if (cards[3]) cards[3].textContent = `${round(d.precipitation_probability_max[0] ?? 0)}%`;
}

function renderBestTime(ctx) {
  const cands = candidateHours(ctx);
  const copy = $(".best-copy");
  if (!cands.length) {
    $("h2", copy).textContent = "Best time to go out: tomorrow morning";
    $("p", copy).textContent = "It's late in the day. Check back after sunrise for the best window.";
    return;
  }
  let best = cands[0];
  let bestScore = -1;
  cands.forEach((x) => {
    const s = activityScore("walking", x).score;
    if (s > bestScore) { bestScore = s; best = x; }
  });

  const tomorrow = best.time.slice(0, 10) !== ctx.c.time.slice(0, 10);
  $("h2", copy).textContent = `Best time to go out: ${fmtClock(best.hour)}${tomorrow ? " (tomorrow)" : ""}`;
  $("p", copy).textContent =
    `Most comfortable window ahead: ${round(best.temp)}°C, ` +
    `${best.aqi != null ? `AQI ${round(best.aqi)}, ` : ""}` +
    `${round(best.rain)}% rain chance and UV ${round(best.uv)}.`;

  const tags = $$(".best-tags span");
  if (tags[0]) tags[0].textContent = `♨ ${round(best.temp)}°C`;
  if (tags[1]) tags[1].textContent = best.aqi != null ? `◉ AQI ${round(best.aqi)}` : `◉ UV ${round(best.uv)}`;

  state.insights = state.insights || {};
  state.insights.best = { hour: best.hour, tomorrow, temp: round(best.temp) };
}

function renderActivities(ctx) {
  const kinds = ["running", "cycling", "walking"];
  const cards = $$(".activity-card");
  const now = ctx.hourAt(ctx.nowIdx);
  state.insights = state.insights || {};
  state.insights.activities = {};

  kinds.forEach((kind, i) => {
    const card = cards[i];
    if (!card) return;
    const { score, reason } = activityScore(kind, now);
    const r = rating(score);

    const badge = $(".rating", card);
    badge.className = `rating ${r.cls}`;
    badge.textContent = r.text;

    const scoreEl = $(".score", card);
    scoreEl.className = `score ${r.color}-text`;
    scoreEl.innerHTML = `${score}<span>/100</span>`;
    $(".activity-body p", card).textContent = reason;
    $(".score-ring", card).className = `score-ring ring-${r.color}`;

    const slot = bestSlot(ctx, kind);
    $(".best-slot strong", card).textContent = slot ? `${fmtClock(slot.start)} – ${fmtClock(slot.end)}` : "No good slot today";

    state.insights.activities[kind] = { score, rating: r.text, reason, slot: slot ? `${fmtClock(slot.start)} – ${fmtClock(slot.end)}` : null };
  });
}

function renderWeek(ctx) {
  const { d } = ctx;
  const lows = d.temperature_2m_min;
  const highs = d.temperature_2m_max;
  const lo = Math.min(...lows);
  const hi = Math.max(...highs);
  const span = Math.max(1, hi - lo);

  $("#weekList").innerHTML = d.time
    .map((date, i) => {
      const [text] = wmo(d.weather_code[i]);
      const icon = wmo(d.weather_code[i])[1];
      const left = ((lows[i] - lo) / span) * 100;
      const width = Math.max(10, ((highs[i] - lows[i]) / span) * 100);
      const cool = highs[i] <= 30 ? "cool" : "";
      return (
        `<div class="day-row"><strong>${esc(fmtDay(date, i))}</strong>` +
        `<span class="day-condition"><b class="${codeColor(d.weather_code[i])}">${icon}</b> ${esc(text)}</span>` +
        `<span class="rain">♧ ${round(d.precipitation_probability_max[i] ?? 0)}%</span>` +
        `<span class="low">${round(lows[i])}°</span>` +
        `<div class="temp-track"><i class="${cool}" style="left:${left.toFixed(0)}%;width:${Math.min(width, 100 - left).toFixed(0)}%"></i></div>` +
        `<strong class="high">${round(highs[i])}°</strong></div>`
      );
    })
    .join("");
}

function renderTips(ctx) {
  const { c, air, h, nowIdx } = ctx;
  const maxRain = Math.max(0, ...h.precipitation_probability.slice(nowIdx, nowIdx + 12).map((v) => v ?? 0));
  const maxUv = Math.max(0, ...h.uv_index.slice(nowIdx, nowIdx + 12).map((v) => v ?? 0));
  const aqi = air ? air.us_aqi : null;
  const t = c.temperature_2m;
  const tips = [];

  if (maxRain >= 40) tips.push(["blue-bg", "♜", "Carry Umbrella", `Rain chance reaches ${round(maxRain)}% in the next 12 hours. Keep a compact umbrella handy.`]);
  if (maxUv >= 6) tips.push(["amber-bg", "▣", "Sun Protection", `UV index reaches ${round(maxUv)} (${uvLabel(maxUv)}). Wear sunglasses and sunscreen.`]);
  if (t >= 28 || c.relative_humidity_2m >= 75) tips.push(["mint-bg", "♧", "Breathable Attire", `Light, loose cotton or linen is best with ${round(t)}°C and ${round(c.relative_humidity_2m)}% humidity.`]);
  if (t >= 32) tips.push(["amber-bg", "▣", "Hydration Alert", "It's hot. Drink water regularly and avoid long stretches in direct sun."]);
  if (t <= 15) tips.push(["blue-bg", "♜", "Layer Up", `It's ${round(t)}°C. Wear a warm jacket and layers you can remove.`]);
  if (aqi != null && aqi > 100) tips.push(["amber-bg", "▣", "Consider a Mask", `AQI is ${round(aqi)}. A well-fitted mask helps on busy roads.`]);
  if (c.wind_gusts_10m >= 35) tips.push(["blue-bg", "♜", "Windbreaker", `Gusts up to ${round(c.wind_gusts_10m)} km/h. A light windbreaker helps.`]);
  tips.push(["mint-bg", "♧", "Comfortable Casuals", "Conditions are mild. Everyday casual wear works well today."]);

  const panel = $(".wear-panel");
  $$(".tip-card", panel).forEach((el) => el.remove());
  tips.slice(0, 3).forEach(([bg, icon, title, text]) => {
    panel.insertAdjacentHTML(
      "beforeend",
      `<article class="tip-card"><span class="tip-icon ${bg}">${icon}</span><div><h3>${esc(title)}</h3><p>${esc(text)}</p></div></article>`
    );
  });
  state.insights = state.insights || {};
  state.insights.tips = tips.slice(0, 3).map((x) => `${x[2]}: ${x[3]}`);
}

/* ----- map ----- */
let map, marker, tileLayer, radarAdded = false;
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function setTiles() {
  if (!map) return;
  const light = document.body.classList.contains("light-theme");
  if (tileLayer) map.removeLayer(tileLayer);
  tileLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 18,
    className: light ? "" : "dark-tiles",
  }).addTo(map);
  tileLayer.bringToBack();
}

async function addRadar() {
  if (radarAdded || !map) return;
  radarAdded = true;
  try {
    const res = await fetch("https://api.rainviewer.com/public/weather-maps.json");
    const j = await res.json();
    const frame = j.radar.past[j.radar.past.length - 1];
        L.tileLayer(`${j.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0.6, zIndex: 5, maxNativeZoom: 7, attribution: '<a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer</a>'  }).addTo(map);
  } catch {
    /* radar is optional — ignore if unavailable */
  }
}

function renderMap(data) {
  const { latitude: lat, longitude: lon, name, region } = data.location;
  const meta = $(".map-meta");
  if (meta) {
    const ns = lat >= 0 ? "N" : "S";
    const ew = lon >= 0 ? "E" : "W";
    meta.innerHTML = `<span>${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}</span><strong>${esc(name)}${region ? ", " + esc(region) : ""}</strong>`;
  }
    const el = $("#weatherMap");
  const showMapError = (msg) => {
    el.innerHTML = `<div class="map-placeholder"><span>◎</span><b>${esc(name)}</b><small>${msg}</small></div>`;
  };

  if (typeof L === "undefined") {
    showMapError("Map library failed to load. Check your connection or ad-blocker.");
    return;
  }

  try {
    if (!map) {
      el.innerHTML = "";
      map = L.map(el, { scrollWheelZoom: false }).setView([lat, lon], 8);
      setTiles();
      marker = L.circleMarker([lat, lon], { radius: 8, color: "#2dd4a4", fillColor: "#2dd4a4", fillOpacity: 0.8 }).addTo(map);
      addRadar();
    } else {
      map.setView([lat, lon], 8);
      marker.setLatLng([lat, lon]);
    }
    setTimeout(() => map.invalidateSize(), 250);
  } catch (err) {
    console.error("Map error:", err);
    showMapError("Map couldn't start. See the browser console for details.");
  }
}
/* ============================================================
   Main render + data loading
   ============================================================ */
function render(data) {
  state.data = data;
  state.insights = {};
  const ctx = buildContext(data);
  state.ctx = ctx;

  renderHeader(data);
  renderHero(ctx, data);
  renderAlert(ctx);
  renderHourlyStrip(ctx);
  renderChart(ctx);
  renderMetricCards(ctx);
  renderBestTime(ctx);
  renderActivities(ctx);
  renderWeek(ctx);
  renderTips(ctx);
  renderMap(data);
}

/* Fallback: ask Open-Meteo straight from the browser (used if the backend is rate-limited) */
async function omJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo responded with status ${res.status}`);
  return res.json();
}

async function fetchDirect(city, coords) {
  let name, admin1, country_code, latitude, longitude;
  if (coords) {
    // live location: coordinates are already known, no city lookup needed
    ({ latitude, longitude } = coords);
    name = coords.name;
    admin1 = coords.region;
    country_code = coords.country;
  } else {
    const geo = await omJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`);
    if (!geo.results || geo.results.length === 0) {
      const e = new Error(`City "${city}" not found`);
      e.notFound = true;
      throw e;
    }
    ({ name, admin1, country_code, latitude, longitude } = geo.results[0]);
  }

  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,wind_speed_10m,uv_index` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,uv_index_max` +
    `&timezone=auto&forecast_days=7`;
  const airUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latitude}&longitude=${longitude}` +
    `&current=us_aqi,pm10,pm2_5&hourly=us_aqi&timezone=auto&forecast_days=7`;

  const [weather, air] = await Promise.all([
    omJSON(weatherUrl),
    omJSON(airUrl).catch(() => null), // air quality is optional
  ]);

  return {
    location: { name, region: admin1, country: country_code, latitude, longitude },
    current: weather.current,
    hourly: weather.hourly,
    daily: weather.daily,
    air: air ? air.current : null,
    airHourly: air ? air.hourly : null,
  };
}

let reqId = 0;
async function loadCity(city, coords = null) {
  const myReq = ++reqId;
  document.body.style.cursor = "progress";
  try {
    let json = null;

    // 1. City searches try our backend first (live location skips it)
    if (!coords) {
      try {
        const res = await fetch(`${API_BASE}/api/weather?city=${encodeURIComponent(city)}`);
        const body = await res.json().catch(() => ({}));
        if (res.ok) json = body;
        else if (res.status === 404) {
          if (myReq === reqId) toast(body.error || "City not found.");
          return;
        }
      } catch (err) {
        console.warn("Backend unavailable, using direct fallback:", err);
      }
    }

    // 2. Straight from the browser (fallback, and always for live location)
    if (!json) {
      try {
        json = await fetchDirect(city, coords);
      } catch (err) {
        console.error(err);
        if (myReq === reqId) toast(err.notFound ? err.message : "Could not load weather data. Please try again in a moment.");
        return;
      }
    }

    if (myReq !== reqId) return; // a newer request took over
    render(json);
    state.last = { city, coords };
    if (!coords) store.set("ww-city", city);
  } finally {
    if (myReq === reqId) document.body.style.cursor = "";
  }
}

/* ============================================================
   Live location
   ============================================================ */
async function reverseGeocode(lat, lon) {
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`
    );
    if (!res.ok) throw new Error(res.status);
    const j = await res.json();
    return {
      name: j.city || j.locality || j.principalSubdivision || "Your location",
      region: j.principalSubdivision || "",
      country: j.countryCode || "",
    };
  } catch {
    return { name: "Your location", region: "", country: "" };
  }
}

function detectLocation(manual = false) {
  if (!("geolocation" in navigator)) {
    if (manual) toast("Your browser doesn't support location.");
    return;
  }
  if (manual) toast("Detecting your location…");

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const latitude = +pos.coords.latitude.toFixed(4);
      const longitude = +pos.coords.longitude.toFixed(4);
      const place = await reverseGeocode(latitude, longitude);
      if (!manual && state.userPicked) return; // user already searched a city
      state.userPicked = false;
      loadCity(place.name, { latitude, longitude, ...place });
    },
    (err) => {
      const shown = state.data ? state.data.location.name : (store.get("ww-city") || "Kolkata");
      if (err.code === 1) toast(`Location is blocked. Showing ${shown}. Search a city, or allow location in your browser settings.`);
      else toast("Couldn't detect your location. Showing " + shown + ".");
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60 * 1000 }
  );
}

function setupLocationButton() {
  const run = () => detectLocation(true);

  const btn = $("#locateButton");
  if (btn) btn.addEventListener("click", run);

  const pill = $(".nav-location");
  if (pill) {
    pill.setAttribute("role", "button");
    pill.tabIndex = 0;
    pill.title = "Use my current location";
    pill.style.cursor = "pointer";
    pill.addEventListener("click", run);
    pill.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); run(); }
    });
  }
}

/* ============================================================
   UI events
   ============================================================ */
function setupSearch() {
  const form = $("#searchForm");
  const input = $("#citySearch");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    loadCity(q);
    input.blur();
    form.classList.remove("mobile-search-open");
     state.userPicked = true; // a manual search beats a late location result
  });
  $("#mobileSearchButton").addEventListener("click", () => {
    form.classList.toggle("mobile-search-open");
    if (form.classList.contains("mobile-search-open")) input.focus();
  });
}

function setupTheme() {
  const btn = $("#themeToggle");
  const apply = (light) => {
    document.body.classList.toggle("light-theme", light);
    btn.textContent = light ? "☀" : "☾";
    btn.title = light ? "Toggle dark mode" : "Toggle light mode";
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#f3f6fb" : "#0B1220");
    setTiles();
  };
  apply(store.get("ww-theme") === "light");
  btn.addEventListener("click", () => {
    const light = !document.body.classList.contains("light-theme");
    store.set("ww-theme", light ? "light" : "dark");
    apply(light);
  });
}

function setupTabs() {
  $$(".chart-tabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".chart-tabs .tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      state.metric = tab.dataset.metric;
      renderChart();
    });
  });
}

function setupAlert() {
  $("#closeAlert").addEventListener("click", () => { $("#weatherAlert").style.display = "none"; });
  $("#alertDetails").addEventListener("click", () => toast(state.alertText || "No active advisories."));
}

/* ----- simple built-in assistant (answers from the loaded data) ----- */
function assistantReply(q) {
  const data = state.data;
  const ctx = state.ctx;
  if (!data || !ctx) return "Weather data is still loading. Try again in a moment.";
  const { c, air } = ctx;
  const ins = state.insights || {};
  const city = data.location.name;
  const text = q.toLowerCase();
  const act = ins.activities || {};
  const actLine = (k, label) =>
    act[k] ? `${label}: ${act[k].rating} (${act[k].score}/100, ${act[k].reason.toLowerCase()}). Best slot ${act[k].slot || "none today"}.` : "";

  if (/umbrella|rain|shower/.test(text)) {
    const maxRain = Math.max(0, ...ctx.h.precipitation_probability.slice(ctx.nowIdx, ctx.nowIdx + 12).map((v) => v ?? 0));
    return maxRain >= 40 ? `Yes, take an umbrella. Rain chance reaches ${round(maxRain)}% in the next 12 hours.` : `Rain looks unlikely (up to ${round(maxRain)}% in the next 12 hours), so you can leave the umbrella.`;
  }
  if (/wear|cloth|dress|jacket/.test(text)) return (ins.tips || []).join(" ") || "Light, comfortable clothing should work.";
  if (/run|jog/.test(text)) return actLine("running", "Running");
  if (/cycl|bike/.test(text)) return actLine("cycling", "Cycling");
  if (/walk/.test(text)) return actLine("walking", "Walking");
  if (/air|aqi|pollut|mask/.test(text)) return air ? `AQI in ${city} is ${round(air.us_aqi)} (${aqiInfo(air.us_aqi).label.toLowerCase()}). ${aqiInfo(air.us_aqi).note}` : "Air quality data isn't available here.";
  if (/best time|go out|when/.test(text)) return ins.best ? `The best time to go out is around ${fmtClock(ins.best.hour)}${ins.best.tomorrow ? " tomorrow" : ""} (about ${ins.best.temp}°C).` : "I couldn't find a good window right now.";
  return `Right now in ${city}: ${round(c.temperature_2m)}°C (feels like ${round(c.apparent_temperature)}°C), ${wmo(c.weather_code)[0].toLowerCase()}, humidity ${round(c.relative_humidity_2m)}%. Ask me about rain, clothing, air quality, running, cycling, walking, or the best time to go out.`;
}

function setupChat() {
  const panel = $("#chatPanel");
  const form = $("#chatForm");
  const input = $("#chatInput");

  const style = document.createElement("style");
  style.textContent = ".chat-message.user{margin-left:auto;background:#1c3655;}.chat-panel{max-height:70vh;overflow-y:auto;}";
  document.head.appendChild(style);

  const add = (text, who) => {
    const div = document.createElement("div");
    div.className = `chat-message${who === "user" ? " user" : ""}`;
    div.textContent = text;
    form.before(div);
    panel.scrollTop = panel.scrollHeight;
  };

  const setOpen = (open) => {
    panel.classList.toggle("open", open);
    panel.setAttribute("aria-hidden", String(!open));
    if (open) input.focus();
  };
  $("#aiButton").addEventListener("click", () => setOpen(!panel.classList.contains("open")));
  $("#closeChat").addEventListener("click", () => setOpen(false));

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    add(q, "user");
    input.value = "";
    setTimeout(() => add(assistantReply(q), "bot"), 250);
  });
}

function setupNav() {
  $$(".nav-link, .bottom-nav-item").forEach((a) => {
    a.addEventListener("click", () => {
      const href = a.getAttribute("href");
      $$(".nav-link").forEach((n) => n.classList.toggle("active", n.getAttribute("href") === href));
      $$(".bottom-nav-item").forEach((n) => n.classList.toggle("selected", n.getAttribute("href") === href));
      if (href === "#settings") toast("Settings coming soon.");
    });
  });
}

/* ============================================================
   Start
   ============================================================ */
document.addEventListener("DOMContentLoaded", () => {
  setupTheme();
  setupSearch();
  setupTabs();
  setupAlert();
  setupChat();
  setupNav();
  setupLocationButton();

  loadCity(store.get("ww-city") || "Kolkata");
  detectLocation();  

  // refresh every 10 minutes
  setInterval(() => {
    if (state.last) loadCity(state.last.city, state.last.coords);}, 10 * 60 * 1000);});