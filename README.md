[README.md](https://github.com/user-attachments/files/36612556/README.md)
# Skyline — Weather Forecast App

A fast, responsive weather dashboard built with **plain HTML, CSS and JavaScript** (no frameworks, no build step, no API key). It shows live conditions, a 24-hour forecast and a 7-day outlook for any city in the world, with light and dark themes.

**Live demo:** https://haseeb-ahmad05.github.io/Skyline/skyline/

---

## Features

| Area | What you get |
|---|---|
| **Current weather** | Temperature, feels-like, condition, today's high and low, city and country, local date and time |
| **Highlights** | Humidity, wind speed and direction, UV index, visibility, pressure, sunrise and sunset |
| **Hourly forecast** | Next 24 hours in a horizontally scrollable strip, with icons, temperatures and chance of rain |
| **7-day forecast** | Day names, icons, conditions and a min/max temperature range bar |
| **Search** | Type a city and get live suggestions (arrow keys, Enter and click all work) |
| **My location** | One-click weather for where you are, using the browser's geolocation |
| **Units** | Switch between °C and °F instantly (wind and visibility convert too) |
| **Themes** | Light and dark mode, saved between visits |
| **Reliability** | Loading skeletons, friendly error messages, retry button, no duplicate API requests |
| **Responsive** | Single-column layout on phones, no sideways page scrolling |

The large weather card changes its "sky" colours to match the current condition (clear day, clear night, cloudy, fog, rain, snow, thunderstorm).

---

## Tech stack

- **HTML5**: semantic page structure
- **CSS3**: custom properties for theming, Grid and Flexbox, glassmorphism, responsive breakpoints
- **Vanilla JavaScript (ES modules)**: `async/await`, `fetch`, `AbortController`, `localStorage`
- **APIs** (all free, no key needed):
  - [Open-Meteo Forecast API](https://open-meteo.com/en/docs): weather data
  - [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api): city search
  - [BigDataCloud reverse geocoding](https://www.bigdatacloud.com/free-api/free-reverse-geocode-to-city-api): turns your coordinates into a city name

---

## Project structure

```
skyline/
├── index.html   # Page structure (header, hero, highlight cards, forecasts)
├── style.css    # Themes, layout, components, animations, responsive rules
├── script.js    # App logic: events, rendering, search, geolocation, theme, units
├── weather.js   # API calls, data cleaning, unit conversion, icons
├── config.js    # API URLs, defaults, weather-code map, storage keys
└── README.md    # This file
```

### How the files work together

```
index.html ──loads──> style.css
     └────loads──> script.js ──imports──> weather.js ──imports──> config.js
                         └──────imports──> config.js
```

- **`config.js`** holds every setting in one place: API endpoints, the default city, cache time, and the table that maps WMO weather codes (for example `61` = "Light rain") to a label, an icon and a sky theme.
- **`weather.js`** talks to the APIs. It fetches the forecast, converts the raw response into a clean object (missing values become `null`, never `undefined`), caches results for 5 minutes and prevents the same request from running twice. It also contains the unit helpers (°C/°F, km/h/mph, km/mi) and the inline SVG weather icons.
- **`script.js`** is the UI controller. It listens to clicks and typing, calls `weather.js`, and writes the results into the page.
- **`style.css`** defines both themes through CSS variables, so switching theme only changes the variables.

---

## How to run locally

> You must use a local server. Opening `index.html` by double-click (`file://`) does **not** work, because browsers block ES modules and geolocation there.

### Option A: VS Code Live Server (easiest)

1. Install [VS Code](https://code.visualstudio.com/).
2. Install the **Live Server** extension (by Ritwick Dey).
3. Open the project folder in VS Code (File → Open Folder).
4. Right-click `index.html` and choose **Open with Live Server**.
5. The app opens at `http://127.0.0.1:5500`.

### Option B: Any other local server

```bash
# Python
python -m http.server 8000

# Node.js
npx serve
```

Then open the address it prints, for example `http://localhost:8000`.

---

## Deploy on GitHub Pages

1. Push the files to a GitHub repository.
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to *Deploy from a branch*.
4. Choose branch `main` and folder `/ (root)`, then click **Save**.
5. After a minute or two your site is live at:
   `https://<your-username>.github.io/<repository-name>/`

If the files are inside a sub-folder (like `skyline/`), add that folder to the end of the link: `https://<your-username>.github.io/<repository-name>/skyline/`. File and folder names are **case-sensitive** on GitHub Pages.

Pages uses HTTPS, so the "My location" button works there.

---

## Using the app

1. **Search**: click the search bar, type at least two letters, and pick a city from the list. Pressing **Enter** selects the top result.
2. **My location**: press the crosshair button and allow location access when the browser asks.
3. **Units**: press **°C** or **°F** at the top right. No new request is made.
4. **Theme**: press the moon or sun button. Your choice is remembered.
5. **Hourly strip**: scroll sideways (or swipe on a phone).

Your last city, unit and theme are saved in your browser, so the app opens exactly as you left it.

---

## Customisation

Everything configurable is in `config.js`:

| Setting | What it does |
|---|---|
| `defaultPlace` | City shown on the very first visit |
| `defaultUnit` | `'c'` or `'f'` |
| `cacheMs` | How long a forecast is reused before fetching again |
| `hourlyCount` | Number of hours in the hourly strip |
| `suggestionDebounceMs` | Delay before search suggestions are requested |

Colours, fonts and radii live at the top of `style.css` in the `:root` (light) and `[data-theme='dark']` blocks.

---

## Error handling

| Situation | What the user sees |
|---|---|
| City not found | "No city found for …" message |
| No internet or API down | A clear error with a **Try again** button |
| Location permission blocked | A message explaining how to allow it, or to search instead |
| Location timeout or unavailable | A message with a retry option |
| Missing data from the API | A dash (`—`) instead of `undefined` |

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Blank page or nothing loads | You opened the file directly. Use Live Server or GitHub Pages |
| 404 on GitHub Pages | `index.html` is not at the link you opened. Check the folder name in the link and its capitalisation |
| Weather never loads | Check your internet. Turn off ad-blockers or VPN for `open-meteo.com` |
| Location button does nothing | Allow location for the site in the browser (lock icon in the address bar) |
| Old version shows after an update | Hard refresh with `Ctrl + F5` |

For anything else, open the browser console (`F12` → **Console**) and look for red errors.

---

## Browser support

Any modern browser: current Chrome, Edge, Firefox and Safari (including mobile).

---

## Credits

- Weather data by [Open-Meteo](https://open-meteo.com/) (free for non-commercial use; attribution required)
- Fonts: [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) and [Figtree](https://fonts.google.com/specimen/Figtree) from Google Fonts
- Reverse geocoding by [BigDataCloud](https://www.bigdatacloud.com/)

## License

Free to use and modify for personal and learning projects.
