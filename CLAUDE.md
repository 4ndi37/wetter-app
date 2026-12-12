# Wetter-App Bamberg

## Ziel
Kleine PWA (für Android/Chrome), die für einen vergangenen Tag die **gemessenen** Werte der DWD-Station Bamberg zeigt: Höchst-, Tiefsttemperatur (°C) und Niederschlagssumme (mm). Standard: gestern. Keine Vorhersage.
Läuft auf GitHub Pages unter `https://4ndi37.github.io/wetter-app/` (Unterpfad!).

## Datenquelle
- Bright Sky API: `https://api.brightsky.dev/weather?dwd_station_id=00282&date=…&last_date=…&tz=Europe/Berlin`
- Station Bamberg: DWD-ID `00282`, historische Daten (source 6882) ab **2010-01-01**.
- `temperature` = Momentanwert zur vollen Stunde, `precipitation` = Summe der **vorangegangenen** 60 min.
- Tagesfenster (Europe/Berlin): Temperatur 00:00–23:00, Niederschlag 01:00–24:00. Tage mit Zeitumstellung haben 23 bzw. 25 Stunden.
- Zeilen aus `forecast`-Quellen werden verworfen.
- Zusatzwerte (Stunden 00–23): Luftfeuchte = Tagesmittel (%), Wind = Tagesmittel `wind_speed` + stärkste `wind_gust_speed` (km/h), Windrichtung = Vektor-Mittel (gewichtet mit Windstärke; Summenpfeil < 30 % → „wechselnd“), Wetterzustand = Stunden je `condition` (in Bamberg nur dry/rain/sleet/snow), schwerste zuerst, trockene Stunden am Ende nur wenn es auch Niederschlag gab.
- „Vollständig“ hängt nur an Temperatur und Niederschlag.
- `sunshine`/`solar` sind für Bamberg seit ca. 09/2025 leer → nicht verwenden.

## Anforderungen
- Beim Öffnen sofort gestern; Pfeile ±1 Tag (vor max. bis gestern); `<input type="date">` begrenzt auf 2010-01-01 … gestern.
- Gewählter Tag in der URL: `?datum=YYYY-MM-DD`.
- 7-Tage-Verlauf bis zum gewählten Tag als Inline-SVG.
- Unter den drei Hauptwerten vier Kacheln: Wetterzustand, Luftfeuchte, Wind (+ Böen), Windrichtung (Pfeil zeigt Zugrichtung).
- Vollständige Tage in localStorage cachen (`wetter3:YYYY-MM-DD`), unvollständige nie. Ändert sich das gespeicherte Format, Präfix hochzählen und alte Schlüssel in `init()` löschen.
- Verständliche Fehlermeldungen: kein Netz, API-Fehler, Datum außerhalb des Zeitraums, unvollständige Daten (Anzahl fehlender Stunden).
- Dark Mode nach Systemeinstellung; mobil zuerst, am PC zentriert.
- Hinweis: „Quelle: Deutscher Wetterdienst (via Bright Sky), Stundenwerte“.

## Konventionen
- Vanilla JS/HTML/CSS, kein Framework, kein Build-Schritt, kein Backend, kein API-Key.
- **Nur relative Pfade** (`./app.js`, nicht `/app.js`) wegen des GitHub-Pages-Unterpfads.
- Code schlank halten, wichtige Stellen kurz kommentieren (Deutsch).
- Bei Änderungen an App-Dateien `CACHE`-Version in `sw.js` erhöhen.
- Lokal testen: `python3 -m http.server 8000` → http://localhost:8000/
