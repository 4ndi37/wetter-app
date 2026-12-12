# wetter-app

Kleine Web-App (PWA): gemessene Höchst-/Tiefsttemperatur und Niederschlag der DWD-Station Bamberg für einen beliebigen vergangenen Tag (ab 01.01.2010). Standard: gestern.

**App:** https://4ndi37.github.io/wetter-app/ · Direktlink auf einen Tag: `?datum=2024-07-15`

- Daten: [Bright Sky](https://brightsky.dev/) (Deutscher Wetterdienst, Stundenwerte)
- Vanilla HTML/CSS/JS, kein Build-Schritt
- Lokal testen: `python3 -m http.server 8000` → http://localhost:8000/
