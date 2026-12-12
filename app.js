// Wetter Bamberg – gemessene Tageswerte der DWD-Station 00282 via Bright Sky.
"use strict";

const API = "https://api.brightsky.dev/weather";
const STATION_ID = "00282";      // DWD-Stations-ID Bamberg (per /sources geprüft)
const STATION_NAME = "Bamberg";
const TZ = "Europe/Berlin";
const MIN_DATE = "2010-01-01";   // erster Datensatz der historischen Quelle
const CACHE_PREFIX = "wetter:";

// ---------- Datums-Helfer (Daten immer als "YYYY-MM-DD"-Text) ----------

function addDays(iso, n) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Heutiges Datum in Berlin (nicht in der Zeitzone des Geräts)
function todayBerlin() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

function yesterday() {
  return addDays(todayBerlin(), -1);
}

// UTC-Offset von Berlin in Stunden zu einem Zeitpunkt (z. B. 1 oder 2)
function berlinOffset(date) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(date).find(p => p.type === "timeZoneName").value; // "GMT+02:00"
  const m = name.match(/([+-])(\d\d):(\d\d)/);
  return m ? (m[1] === "-" ? -1 : 1) * (+m[2] + m[3] / 60) : 0;
}

// Stunden des Tages: 23 (Umstellung auf Sommerzeit), 25 (Winterzeit), sonst 24.
// Umgestellt wird nachts um 2/3 Uhr, daher genügt der Vergleich Mittag Vortag ↔ Mittag.
function hoursInDay(iso) {
  const before = berlinOffset(new Date(addDays(iso, -1) + "T12:00:00Z"));
  const after = berlinOffset(new Date(iso + "T12:00:00Z"));
  return 24 + before - after;
}

function isValidDate(iso) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && addDays(iso, 0) === iso;
}

// ---------- Cache (localStorage, nur vollständige Tage) ----------

function cacheGet(iso) {
  try { return JSON.parse(localStorage.getItem(CACHE_PREFIX + iso)); } catch { return null; }
}

function cacheSet(day) {
  if (!day.complete) return;
  try {
    localStorage.setItem(CACHE_PREFIX + day.date, JSON.stringify(day));
  } catch { /* Speicher voll oder gesperrt: dann eben ohne Cache */ }
}

// ---------- API ----------

class AppError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

// Holt Stundenwerte von `from` bis `to` (inklusive) und liefert pro Tag eine Zusammenfassung.
async function fetchDays(from, to) {
  const url = `${API}?dwd_station_id=${STATION_ID}&tz=${encodeURIComponent(TZ)}` +
    `&date=${from}&last_date=${addDays(to, 1)}`; // inkl. 00:00 des Folgetags (Niederschlag!)
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new AppError("offline", "Keine Verbindung zum Wetterdienst. Bitte Internet prüfen.");
  }
  // Bright Sky meldet 404, wenn es für den Zeitraum gar keine Daten gibt
  if (res.status === 404) {
    throw new AppError("range", "Für diesen Zeitraum liegen keine Messwerte vor.");
  }
  if (!res.ok) {
    throw new AppError("api", `Der Wetterdienst antwortet nicht richtig (Fehler ${res.status}).`);
  }
  const data = await res.json();

  // Nur Messwerte: Zeilen aus Vorhersage-Quellen verwerfen
  const forecastIds = new Set((data.sources || [])
    .filter(s => s.observation_type === "forecast").map(s => s.id));
  const rows = (data.weather || []).filter(r => !forecastIds.has(r.source_id));

  const days = {};
  for (let d = from; d <= to; d = addDays(d, 1)) days[d] = summarizeDay(d, rows);
  return days;
}

// Max/Min/Summe für einen Tag (00–24 Uhr Berliner Zeit) aus den Stundenzeilen.
function summarizeDay(iso, rows) {
  const next = addDays(iso, 1);
  const temps = [], precs = [];
  for (const r of rows) {
    const date = r.timestamp.slice(0, 10);   // lokales Datum (API liefert Ortszeit)
    const hour = r.timestamp.slice(11, 13);
    // Temperatur = Momentanwert: 00:00 … 23:00 des Tages
    if (date === iso && r.temperature != null) temps.push(r.temperature);
    // Niederschlag = Summe der Vorstunde: 01:00 … 24:00 (= 00:00 Folgetag)
    const precHour = (date === iso && hour !== "00") || (date === next && hour === "00");
    if (precHour && r.precipitation != null) precs.push(r.precipitation);
  }
  const expected = hoursInDay(iso);
  const missing = Math.max(expected - temps.length, expected - precs.length, 0);
  return {
    date: iso,
    max: temps.length ? Math.max(...temps) : null,
    min: temps.length ? Math.min(...temps) : null,
    sum: precs.length ? Math.round(precs.reduce((a, b) => a + b, 0) * 10) / 10 : null,
    expected,
    missing,
    complete: missing === 0,
  };
}

// Liefert die Tage `from`…`to`, aus dem Cache wenn möglich, sonst mit einem Request.
async function loadDays(from, to) {
  const days = {};
  let allCached = true;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    days[d] = cacheGet(d);
    if (!days[d]) allCached = false;
  }
  if (allCached) return days;
  const fresh = await fetchDays(from, to);
  Object.values(fresh).forEach(cacheSet);
  return fresh;
}

// ---------- Oberfläche ----------

const $ = id => document.getElementById(id);

const fmt = v => v == null ? "–"
  : v.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// "Donnerstag, 11. Dezember 2026" (UTC-Mittag, damit kein Tag verrutscht)
function longDate(iso) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("de-DE",
    { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function showMessage(text) {
  $("msg").textContent = text || "";
  $("msg").hidden = !text;
}

function showDay(day) {
  $("max").textContent = fmt(day && day.max);
  $("min").textContent = fmt(day && day.min);
  $("sum").textContent = fmt(day && day.sum);
  if (day && day.max == null) {
    showMessage("Für diesen Tag liegen keine Messwerte vor.");
  } else if (day && !day.complete) {
    showMessage(`Unvollständige Daten: Es fehlen ${day.missing} von ${day.expected} Stundenwerten.`);
  } else {
    showMessage("");
  }
}

async function render(iso) {
  $("date").textContent = longDate(iso);
  document.body.classList.add("loading");
  try {
    const days = await loadDays(iso, iso);
    showDay(days[iso]);
  } catch (e) {
    showDay(null);
    showMessage(e.message);
  } finally {
    document.body.classList.remove("loading");
  }
}

function init() {
  render(yesterday());
}

if (typeof document !== "undefined") init();
else module.exports = { addDays, hoursInDay, isValidDate, fetchDays, summarizeDay, yesterday };
