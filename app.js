// Wetter Bamberg – gemessene Tageswerte der DWD-Station 00282 via Bright Sky.
"use strict";

const API = "https://api.brightsky.dev/weather";
const STATION_ID = "00282";      // DWD-Stations-ID Bamberg (per /sources geprüft)
const STATION_NAME = "Bamberg";
const TZ = "Europe/Berlin";
const MIN_DATE = "2010-01-01";   // erster Datensatz der historischen Quelle
const CACHE_PREFIX = "wetter3:";  // bei Formatänderung hochzählen (alte Einträge werden gelöscht)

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
  const temps = [], precs = [], hums = [], winds = [], gusts = [], dirs = [], conditions = {};
  for (const r of rows) {
    const date = r.timestamp.slice(0, 10);   // lokales Datum (API liefert Ortszeit)
    const hour = r.timestamp.slice(11, 13);
    // Momentanwerte (Temperatur, Feuchte, Wind, Zustand): 00:00 … 23:00 des Tages
    if (date === iso) {
      if (r.temperature != null) temps.push(r.temperature);
      if (r.relative_humidity != null) hums.push(r.relative_humidity);
      if (r.wind_speed != null) winds.push(r.wind_speed);
      if (r.wind_gust_speed != null) gusts.push(r.wind_gust_speed);
      if (r.wind_speed != null && r.wind_direction != null) dirs.push([r.wind_direction, r.wind_speed]);
      if (r.condition) conditions[r.condition] = (conditions[r.condition] || 0) + 1;
    }
    // Niederschlag = Summe der Vorstunde: 01:00 … 24:00 (= 00:00 Folgetag)
    const precHour = (date === iso && hour !== "00") || (date === next && hour === "00");
    if (precHour && r.precipitation != null) precs.push(r.precipitation);
  }
  // "Vollständig" hängt nur an Temperatur und Niederschlag (die Hauptwerte)
  const expected = hoursInDay(iso);
  const missing = Math.max(expected - temps.length, expected - precs.length, 0);
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  return {
    date: iso,
    max: temps.length ? Math.max(...temps) : null,
    min: temps.length ? Math.min(...temps) : null,
    sum: precs.length ? Math.round(precs.reduce((a, b) => a + b, 0) * 10) / 10 : null,
    humidity: hums.length ? Math.round(mean(hums)) : null,
    wind: winds.length ? Math.round(mean(winds)) : null,
    gust: gusts.length ? Math.round(Math.max(...gusts)) : null,
    windDir: windDirection(dirs),
    conditions,                                // z. B. { dry: 17, rain: 5, snow: 2 } (Stunden)
    expected,
    missing,
    complete: missing === 0,
  };
}

// Mittlere Windrichtung als Vektor-Mittel. Ein normaler Durchschnitt geht bei Winkeln
// nicht: aus 350° und 10° würde 180° (Süd) statt 0° (Nord).
// Jede Stunde = Pfeil mit Länge Windstärke; Pfeile addieren, Richtung der Summe nehmen.
// `pairs` = [[Grad, km/h], …]. Ergebnis: Grad (0 = aus Nord) oder null (= wechselnd).
function windDirection(pairs) {
  if (!pairs.length) return null;
  let east = 0, north = 0, total = 0;
  for (const [deg, speed] of pairs) {
    const rad = deg * Math.PI / 180;
    east += speed * Math.sin(rad);
    north += speed * Math.cos(rad);
    total += speed;
  }
  // Summenpfeil kürzer als 30 % der Windstärke → Wind kam aus allen Richtungen
  if (total === 0 || Math.hypot(east, north) < 0.3 * total) return null;
  return (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
}

// Grad → Himmelsrichtung (8 Sektoren à 45°, deutsch: O = Ost)
function compass(deg) {
  return ["N", "NO", "O", "SO", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];
}

// { dry: 17, rain: 5, snow: 2 } → "Schnee 2 Std. · Regen 5 Std. · trocken 17 Std." (schwerste Form zuerst)
function conditionText(conditions) {
  const names = { snow: "Schnee", sleet: "Schneeregen", rain: "Regen", hail: "Hagel",
    thunderstorm: "Gewitter", fog: "Nebel" };
  const order = ["thunderstorm", "hail", "snow", "sleet", "rain", "fog"];
  const parts = order.filter(k => conditions && conditions[k])
    .map(k => `${names[k]} ${conditions[k]} Std.`);
  // Trockene Stunden nur nennen, wenn es auch Niederschlag gab (dann geht die Summe auf)
  if (parts.length && conditions.dry) parts.push(`trocken ${conditions.dry} Std.`);
  return parts.length ? parts.join(" · ") : "trocken";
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

  // Zusatzwerte; ohne Messwerte überall "–" (sonst stünde fälschlich "trocken" da)
  const has = day && day.humidity != null;
  $("cond").textContent = has ? conditionText(day.conditions) : "–";
  $("hum").textContent = has ? `${day.humidity} %` : "–";
  $("wind").textContent = has && day.wind != null ? `${day.wind} km/h` : "–";
  $("gust").textContent = has && day.gust != null ? `Wind, Böen bis ${day.gust} km/h` : "Wind (Mittel)";
  const dir = has ? day.windDir : null;
  $("dir").textContent = !has ? "–" : dir == null ? "wechselnd" : `aus ${compass(dir)}`;
  // Pfeil in Zugrichtung (Herkunft + 180°); SVG-Attribute statt style wegen CSP
  $("arrow").setAttribute("transform", `rotate(${dir == null ? 0 : Math.round(dir + 180) % 360})`);
  $("arrow").setAttribute("visibility", dir == null ? "hidden" : "visible");

  if (day && day.max == null) {
    showMessage("Für diesen Tag liegen keine Messwerte vor.");
  } else if (day && !day.complete) {
    showMessage(`Unvollständige Daten: Es fehlen ${day.missing} von ${day.expected} Stundenwerten.`);
  } else {
    showMessage("");
  }
}

// ---------- 7-Tage-Verlauf als Inline-SVG ----------
// Zwei Diagramme mit gemeinsamer x-Achse (°C und mm nie auf einer Achse mischen).

function drawChart(days, selected) {
  const W = 320, L = 28, R = 8;              // Breite, Rand links (Achse), rechts
  const T_TOP = 18, T_H = 100;               // Temperatur-Bereich
  const P_TOP = T_TOP + T_H + 16, P_H = 44;  // Niederschlag-Bereich
  const H = P_TOP + P_H + 30;                // + Platz für Tagesbeschriftung
  const n = days.length, slot = (W - L - R) / n;
  const cx = i => L + slot * (i + 0.5);

  // Temperatur-Skala: auf ganze 5 °C gerundet, damit die Gitterlinien glatte Werte haben
  const temps = days.flatMap(d => [d.max, d.min]).filter(v => v != null);
  const lo = Math.floor((temps.length ? Math.min(...temps) : 0) / 5) * 5;
  const hi = Math.max(Math.ceil((temps.length ? Math.max(...temps) : 10) / 5) * 5, lo + 5);
  const ty = v => T_TOP + (hi - v) / (hi - lo) * T_H;
  const maxRain = Math.max(1, ...days.map(d => d.sum || 0));  // mind. 1 mm Skala
  const ph = v => v / maxRain * P_H;

  let s = "";
  days.forEach((d, i) => {   // gewählten Tag hinterlegen
    if (d.date === selected) s += `<rect class="sel" x="${L + slot * i}" y="${T_TOP - 14}" width="${slot}" height="${H - T_TOP + 14}" rx="6"/>`;
  });
  for (let v = lo; v <= hi; v += (hi - lo > 20 ? 10 : 5)) {   // Gitter + Achsenwerte
    s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${ty(v)}" y2="${ty(v)}"/>` +
      `<text x="${L - 4}" y="${ty(v) + 4}" text-anchor="end">${v}°</text>`;
  }
  s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${P_TOP + P_H}" y2="${P_TOP + P_H}"/>`;

  for (const key of ["max", "min"]) {
    // Linie mit Lücken bei fehlenden Werten ("M" beginnt neues Teilstück)
    let path = "", gap = true;
    days.forEach((d, i) => {
      if (d[key] == null) { gap = true; return; }
      path += `${gap ? "M" : "L"}${cx(i).toFixed(1)},${ty(d[key]).toFixed(1)}`;
      gap = false;
    });
    s += `<path class="line ${key}" d="${path}"/>`;
    days.forEach((d, i) => {
      if (d[key] != null) s += `<circle class="dot ${key}" cx="${cx(i)}" cy="${ty(d[key])}" r="4"/>`;
    });
  }

  days.forEach((d, i) => {
    // Niederschlagsbalken: oben abgerundet, unten bündig auf der Grundlinie
    if (d.sum > 0) {
      const w = Math.min(18, slot * 0.5), x = cx(i) - w / 2, h = Math.max(ph(d.sum), 2);
      const y = P_TOP + P_H - h, r = Math.min(4, h, w / 2);
      s += `<path class="bar" d="M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z"/>`;
    }
    // Beschriftung: Wochentag + Tag
    const dt = new Date(d.date + "T12:00:00Z");
    const wd = dt.toLocaleDateString("de-DE", { weekday: "short", timeZone: "UTC" }).replace(".", "");
    s += `<text x="${cx(i)}" y="${H - 16}" text-anchor="middle">${wd}</text>` +
      `<text x="${cx(i)}" y="${H - 3}" text-anchor="middle">${dt.getUTCDate()}.</text>`;
    // Werte nur am gewählten Tag direkt anschreiben
    if (d.date === selected) {
      if (d.max != null) s += `<text class="val" x="${cx(i)}" y="${ty(d.max) - 8}" text-anchor="middle">${fmt(d.max)}</text>`;
      if (d.min != null) s += `<text class="val" x="${cx(i)}" y="${ty(d.min) + 17}" text-anchor="middle">${fmt(d.min)}</text>`;
      if (d.sum != null) s += `<text class="val" x="${cx(i)}" y="${P_TOP + P_H - ph(d.sum || 0) - 4}" text-anchor="middle">${fmt(d.sum)}</text>`;
    }
    // Große, unsichtbare Klickfläche pro Tag mit Tooltip
    const tip = `${wd} ${germanDate(d.date)}: max ${fmt(d.max)} °C, min ${fmt(d.min)} °C, ${fmt(d.sum)} mm` +
      (d.missing ? ` (${d.missing} Stundenwerte fehlen)` : "");
    s += `<rect class="hit" data-date="${d.date}" x="${L + slot * i}" y="0" width="${slot}" height="${H}"><title>${tip}</title></rect>`;
  });

  $("chart").innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Temperatur und Niederschlag der letzten ${n} Tage">${s}</svg>`;
}

let current = null;   // aktuell gewählter Tag
let requestNo = 0;    // nur die letzte Anfrage darf die Anzeige ändern

const germanDate = iso => iso.split("-").reverse().join(".");

async function render(iso, updateUrl = true) {
  const max = yesterday();
  current = iso;
  $("picker").value = iso;
  $("picker").max = max;
  $("prev").disabled = iso <= MIN_DATE;
  $("next").disabled = iso >= max;
  $("date").textContent = longDate(iso);

  if (updateUrl) {
    const url = new URL(location.href);
    url.searchParams.set("datum", iso);
    history.replaceState(null, "", url);
  }

  if (iso < MIN_DATE || iso > max) {
    showDay(null);
    $("chart").innerHTML = "";
    showMessage(`Messwerte gibt es nur vom ${germanDate(MIN_DATE)} bis gestern (${germanDate(max)}).`);
    return;
  }

  const myNo = ++requestNo;
  document.body.classList.add("loading");
  try {
    // Ein Request für den Tag samt 6 Vortagen (für den Verlauf)
    const from = addDays(iso, -6) < MIN_DATE ? MIN_DATE : addDays(iso, -6);
    const days = await loadDays(from, iso);
    if (myNo !== requestNo) return;            // inzwischen anderer Tag gewählt
    showDay(days[iso]);
    drawChart(Object.values(days), iso);
  } catch (e) {
    if (myNo !== requestNo) return;
    showDay(null);
    $("chart").innerHTML = "";
    showMessage(e.message);
  } finally {
    if (myNo === requestNo) document.body.classList.remove("loading");
  }
}

function init() {
  // Service Worker (relativer Pfad -> funktioniert auch unter /wetter-app/)
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");

  // Cache-Einträge mit altem Präfix (wetter:, wetter2: …) entfernen
  try {
    Object.keys(localStorage).filter(k => k.startsWith("wetter") && !k.startsWith(CACHE_PREFIX))
      .forEach(k => localStorage.removeItem(k));
  } catch { /* localStorage gesperrt: egal */ }

  $("picker").min = MIN_DATE;
  // Pfeile: ±1 Tag, aber nie aus dem gültigen Zeitraum heraus
  const clamp = iso => iso < MIN_DATE ? MIN_DATE : iso > yesterday() ? yesterday() : iso;
  $("prev").addEventListener("click", () => render(clamp(addDays(current, -1))));
  $("next").addEventListener("click", () => render(clamp(addDays(current, 1))));
  // Tippen auf einen Tag im Verlauf springt zu diesem Tag
  $("chart").addEventListener("click", e => {
    const date = e.target.closest && e.target.closest("[data-date]")?.dataset.date;
    if (date) render(date);
  });
  $("picker").addEventListener("change", e => { if (isValidDate(e.target.value)) render(e.target.value); });

  // Start: ?datum=YYYY-MM-DD aus der URL, sonst gestern
  const param = new URLSearchParams(location.search).get("datum");
  if (param && !isValidDate(param)) {
    // Hinweis erst nach dem Laden zeigen, sonst überschreibt render() ihn
    render(yesterday(), false).then(() => {
      if ($("msg").hidden) showMessage(`„${param}“ ist kein gültiges Datum – angezeigt wird gestern.`);
    });
  } else {
    render(param || yesterday(), Boolean(param));
  }
}

// Im Browser starten; in Node nur die Rechenfunktionen exportieren (zum Testen)
if (typeof document !== "undefined") init();
else module.exports = { addDays, hoursInDay, isValidDate, fetchDays, summarizeDay, yesterday,
  windDirection, compass, conditionText };
