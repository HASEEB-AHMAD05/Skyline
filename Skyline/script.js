
import { CONFIG, pickValid } from "./config.js";

import {
  searchCities,
  reverseGeocode,
  getWeather,
  describe,
  fmtTemp,
  fmtWind,
  fmtVisibility,
  compass,
  uvLabel,
  fmtClock,
  dayName,
  shortDate,
  icon
} from "./weather.js";

// ==========================================
// CONSTANTS
// ==========================================

const $ = id => {
  const element = document.getElementById(id);

  if (!element) {
    throw new Error(`Missing HTML element: ${id}`);
  }

  return element;
};

const K = CONFIG.storageKeys;

const MIN_QUERY = CONFIG.geocoding?.minQueryLength ?? 2;
const DEBOUNCE_DELAY = CONFIG.suggestionDebounceMs ?? 300;

const THEMES = CONFIG.validThemes ?? ["light", "dark", "system"];
const UNITS = CONFIG.validUnits ?? ["c", "f"];

const CACHE_PLACE_KEY = K.place;

// ==========================================
// STORAGE
// ==========================================

const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  set(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }
};

// ==========================================
// VALIDATION
// ==========================================

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function isValidNumber(value) {
  return value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value));
}

function isValidPlace(place) {
  return Boolean(
    place &&
    typeof place.name === "string" &&
    place.name.trim() &&
    isValidNumber(place.latitude) &&
    isValidNumber(place.longitude) &&
    Number(place.latitude) >= -90 &&
    Number(place.latitude) <= 90 &&
    Number(place.longitude) >= -180 &&
    Number(place.longitude) <= 180
  );
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function safeNumber(value) {
  return isValidNumber(value) ? Number(value) : null;
}

// ==========================================
// STATE
// ==========================================

const state = {
  place: null,
  data: null,

  unit: pickValid(
    store.get(K.unit),
    UNITS,
    CONFIG.defaultUnit
  ),

  theme: pickValid(
    store.get(K.theme),
    THEMES,
    CONFIG.defaultTheme
  ),

  requestId: 0,
  searchId: 0,

  controller: null,
  loadingKey: null,

  clockTimer: null,
  searchTimer: null,

  suggestions: [],
  activeIndex: -1
};

let retryFn = null;

let searchController = null;

// ==========================================
// THEME MANAGEMENT
// ==========================================

const systemDark = window.matchMedia?.(
  "(prefers-color-scheme: dark)"
);

function resolveTheme(theme) {
  if (theme === "system") {
    return systemDark?.matches ? "dark" : "light";
  }

  return theme;
}

function applyTheme(theme) {
  const actual = resolveTheme(theme);

  document.documentElement.dataset.theme = actual;

  $("themeBtn").setAttribute(
    "aria-pressed",
    String(actual === "dark")
  );
}

function toggleTheme() {
  state.theme =
    resolveTheme(state.theme) === "dark"
      ? "light"
      : "dark";

  applyTheme(state.theme);

  store.set(K.theme, state.theme);
}

// ==========================================
// ERROR HANDLING
// ==========================================

function showError(message, retry = null) {
  $("alertMsg").textContent = message;

  retryFn = retry;

  $("alertRetry").hidden = !retry;

  $("alert").hidden = false;
}

function hideError() {
  $("alert").hidden = true;

  retryFn = null;
}

// ==========================================
// LOADING STATE
// ==========================================

function setLoading(loading) {
  const main = $("main");

  main.classList.toggle("is-loading", loading);

  main.setAttribute(
    "aria-busy",
    String(loading)
  );

  if (loading && !state.data) {
    $("hourly").innerHTML = Array.from(
      { length: 8 },
      () => '<div class="hour skel-box"></div>'
    ).join("");

    $("daily").innerHTML = Array.from(
      { length: 7 },
      () => '<li class="day skel-box"></li>'
    ).join("");
  }
}

// ==========================================
// WEATHER DATA NORMALIZATION
// ==========================================

function normalizeWeather(raw) {
  if (!raw?.current || !raw?.hourly || !raw?.daily) {
    throw new Error("Incomplete weather data received.");
  }

  const current = raw.current;
  const hourly = raw.hourly;
  const daily = raw.daily;

  const todayIndex = Math.max(
    0,
    daily.time?.findIndex(date =>
      date === current.time?.slice(0, 10)
    ) ?? 0
  );

  const getDaily = (key, index = todayIndex) =>
    daily[key]?.[index] ?? null;

  const normalizedHourly = (hourly.time || []).map(
    (time, index) => ({
      time,

      temp: safeNumber(hourly.temperature_2m?.[index]),

      humidity: safeNumber(
        hourly.relative_humidity_2m?.[index]
      ),

      rain: safeNumber(
        hourly.precipitation_probability?.[index]
      ),

      code: hourly.weather_code?.[index],

      wind: safeNumber(
        hourly.wind_speed_10m?.[index]
      )
    })
  );

  const now = new Date(current.time).getTime();

  let nextHourIndex = normalizedHourly.findIndex(hour =>
    new Date(hour.time).getTime() >= now
  );

  if (nextHourIndex < 0) {
    nextHourIndex = 0;
  }

  const today = {
    date: getDaily("time"),
    max: safeNumber(getDaily("temperature_2m_max")),
    min: safeNumber(getDaily("temperature_2m_min")),
    sunrise: getDaily("sunrise"),
    sunset: getDaily("sunset"),
    uv: safeNumber(getDaily("uv_index_max"))
  };

  const dailyForecast = (daily.time || []).map(
    (date, index) => ({
      date,

      min: safeNumber(
        daily.temperature_2m_min?.[index]
      ),

      max: safeNumber(
        daily.temperature_2m_max?.[index]
      ),

      code: daily.weather_code?.[index],

      uv: safeNumber(
        daily.uv_index_max?.[index]
      ),

      rain: safeNumber(
        daily.precipitation_probability_max?.[index]
      )
    })
  );

  return {
    timezone: raw.timezone || "auto",

    current: {
      temp: safeNumber(current.temperature_2m),

      feels: safeNumber(current.apparent_temperature),

      humidity: safeNumber(current.relative_humidity_2m),

      wind: safeNumber(current.wind_speed_10m),

      windDir: safeNumber(current.wind_direction_10m),

      uv: today.uv,

      visibility: null,

      pressure: safeNumber(current.pressure_msl),

      precipitation: safeNumber(current.precipitation),

      cloud: safeNumber(current.cloud_cover),

      code: current.weather_code,

      isDay: Boolean(current.is_day)
    },

    today,

    hourly: normalizedHourly.slice(
      nextHourIndex,
      nextHourIndex + 24
    ),

    daily: dailyForecast
  };
}

// ==========================================
// WEATHER API
// ==========================================

async function loadPlace(place) {
  if (!isValidPlace(place)) {
    showError("Please select a valid city.");
    return;
  }

  const key =
    `${Number(place.latitude).toFixed(4)},` +
    `${Number(place.longitude).toFixed(4)}`;

  if (
    key === state.loadingKey &&
    state.controller
  ) {
    return;
  }

  state.controller?.abort();

  const controller = new AbortController();

  state.controller = controller;

  const requestId = ++state.requestId;

  state.loadingKey = key;

  hideError();

  setLoading(true);

  try {
    // getWeather expects latitude and longitude.
    const raw = await getWeather(
      Number(place.latitude),
      Number(place.longitude)
    );

    if (
      controller.signal.aborted ||
      requestId !== state.requestId
    ) {
      return;
    }

    const data = normalizeWeather(raw);

    state.place = place;
    state.data = data;

    store.set(
      CACHE_PLACE_KEY,
      JSON.stringify(place)
    );

    render();

  } catch (error) {
    if (
      controller.signal.aborted ||
      requestId !== state.requestId
    ) {
      return;
    }

    showError(
      error.message || "Unable to load weather information.",
      () => loadPlace(place)
    );

  } finally {
    if (requestId === state.requestId) {
      state.loadingKey = null;
      state.controller = null;

      setLoading(false);
    }
  }
}

// ==========================================
// WEATHER ICON
// ==========================================

function weatherIcon(code) {
  const result = describe(code);

  // WMO icon markup must come from trusted config data.
  const markup = result.icon || icon(code);

  return typeof markup === "string"
    ? markup
    : "";
}

// ==========================================
// HERO SECTION
// ==========================================

function renderHero({ data, place, unit }) {
  const current = data.current;

  const weather = describe(current.code);

  $("place").textContent = [
    place.name,
    place.country
  ].filter(Boolean).join(", ");

  $("hero").dataset.sky = weather.type || "cloudy";

  $("hero").dataset.night = String(!current.isDay);

  $("heroIcon").innerHTML = weatherIcon(current.code);

  $("temp").textContent = fmtTemp(current.temp, unit);

  $("cond").textContent =
    weather.description || "Unknown weather";

  $("feels").textContent =
    `Feels like ${fmtTemp(current.feels, unit)}`;

  $("hilo").textContent =
    `H: ${fmtTemp(data.today.max, unit)}  L: ${fmtTemp(data.today.min, unit)}`;

  document.title =
    `${fmtTemp(current.temp, unit)} ${place.name} — Skyline`;
}

// ==========================================
// WEATHER HIGHLIGHTS
// ==========================================

function renderHighlights({ data }) {
  const current = data.current;
  const dash = "—";

  // Humidity
  $("humidity").textContent =
    current.humidity ?? dash;

  $("humidityBar").style.width =
    `${clamp(current.humidity ?? 0, 0, 100)}%`;

  $("humidityNote").textContent =
    current.humidity == null
      ? dash
      : current.humidity < 30
        ? "Dry air"
        : current.humidity > 70
          ? "Humid"
          : "Comfortable";

  // Wind
  $("wind").textContent =
    current.wind == null
      ? dash
      : fmtWind(current.wind);

  $("windUnit").textContent =
    current.wind == null ? "" : "km/h";

  $("windDir").textContent =
    current.windDir == null
      ? dash
      : `From ${compass(current.windDir)} (${Math.round(current.windDir)}°)`;

  $("windArrow").style.transform =
    `rotate(${(current.windDir ?? 0) + 180}deg)`;

  // UV
  $("uv").textContent =
    current.uv == null ? dash : current.uv.toFixed(1);

  $("uvBar").style.width =
    `${clamp((current.uv ?? 0) / 11 * 100, 0, 100)}%`;

  $("uvNote").textContent = uvLabel(current.uv);

  // Visibility
  $("vis").textContent = dash;
  $("visUnit").textContent = "";
  $("visNote").textContent =
    "Not available from current API request";

  // Pressure
  $("pressure").textContent =
    current.pressure == null
      ? dash
      : Math.round(current.pressure);

  $("pressureNote").textContent =
    current.pressure == null
      ? dash
      : current.pressure < 1000
        ? "Low"
        : current.pressure > 1020
          ? "High"
          : "Normal";

  // Sunrise and sunset
  $("sunrise").textContent =
    fmtClock(data.today.sunrise);

  $("sunset").textContent =
    fmtClock(data.today.sunset);
}

// ==========================================
// HOURLY FORECAST
// ==========================================

function renderHourly({ data, unit }) {
  const hourly = data.hourly || [];

  $("hourly").innerHTML = hourly.map(
    (hour, index) => {

      const weather = describe(hour.code);

      const rain =
        hour.rain != null
          ? `${Math.round(hour.rain)}%`
          : "&nbsp;";

      return `
        <div
          class="hour ${index === 0 ? "now" : ""}"
          title="${escapeHTML(weather.description)}"
        >

          <span class="h-time">
            ${index === 0 ? "Now" : fmtClock(hour.time)}
          </span>

          ${weatherIcon(hour.code)}

          <strong>
            ${fmtTemp(hour.temp, unit)}
          </strong>

          <span class="h-rain">
            ${rain}
          </span>

        </div>
      `;
    }
  ).join("");

  $("hourly").scrollLeft = 0;
}

// ==========================================
// DAILY FORECAST
// ==========================================

function renderDaily({ data, unit }) {
  const daily = data.daily || [];

  const temperatures = daily
    .flatMap(day => [day.min, day.max])
    .filter(Number.isFinite);

  const lowest = temperatures.length
    ? Math.min(...temperatures)
    : 0;

  const highest = temperatures.length
    ? Math.max(...temperatures)
    : 1;

  const range = Math.max(1, highest - lowest);

  $("daily").innerHTML = daily.map(
    (day, index) => {

      const weather = describe(day.code);

      const validRange =
        Number.isFinite(day.min) &&
        Number.isFinite(day.max);

      const width = validRange
        ? clamp(
            (day.max - day.min) / range * 100,
            6,
            100
          )
        : 6;

      const left = validRange
        ? clamp(
            (day.min - lowest) / range * 100,
            0,
            100 - width
          )
        : 0;

      return `
        <li class="day">

          <div class="d-name">
            <strong>
              ${index === 0 ? "Today" : escapeHTML(dayName(day.date))}
            </strong>

            <small>
              ${escapeHTML(shortDate(day.date))}
            </small>
          </div>

          ${weatherIcon(day.code)}

          <span class="d-cond">
            ${escapeHTML(weather.description)}
          </span>

          <span class="d-min">
            ${fmtTemp(day.min, unit)}
          </span>

          <div class="range">
            <i style="left:${left}%;width:${width}%"></i>
          </div>

          <span class="d-max">
            ${fmtTemp(day.max, unit)}
          </span>

        </li>
      `;
    }
  ).join("");
}

// ==========================================
// MAIN RENDER
// ==========================================

function render() {
  if (!state.data || !state.place) return;

  renderHero(state);
  renderHighlights(state);
  renderHourly(state);
  renderDaily(state);

  startClock();
}

// ==========================================
// CITY CLOCK
// ==========================================

function tickClock() {
  if (!state.data) return;

  try {
    const timezone = state.data.timezone;

    const now = new Date();

    const date = now.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: timezone
    });

    const time = now.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: timezone
    });

    $("datetime").textContent = `${date} · ${time}`;

  } catch {
    $("datetime").textContent = "";
  }
}

function startClock() {
  clearInterval(state.clockTimer);

  tickClock();

  if (!document.hidden) {
    state.clockTimer = setInterval(
      tickClock,
      15000
    );
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearInterval(state.clockTimer);
  } else if (state.data) {
    startClock();
  }
});

// ==========================================
// TEMPERATURE UNIT
// ==========================================

function setUnit(unit) {
  if (!UNITS.includes(unit)) return;

  state.unit = unit;

  store.set(K.unit, unit);

  document.querySelectorAll(".seg-btn").forEach(button => {
    const active = button.dataset.unit === unit;

    button.classList.toggle("active", active);

    button.setAttribute(
      "aria-pressed",
      String(active)
    );
  });

  render();
}

// ==========================================
// GEOLOCATION
// ==========================================

function useMyLocation() {
  if (!navigator.geolocation) {
    showError(
      "Your browser does not support location services."
    );

    return;
  }

  const button = $("locBtn");

  if (button.classList.contains("busy")) return;

  button.classList.add("busy");

  navigator.geolocation.getCurrentPosition(

    async position => {
      try {
        const latitude = Number(
          position.coords.latitude.toFixed(4)
        );

        const longitude = Number(
          position.coords.longitude.toFixed(4)
        );

        let place;

        try {
          place = await reverseGeocode(
            latitude,
            longitude
          );
        } catch {
          place = {
            name: "My location",
            country: "",
            latitude,
            longitude
          };
        }

        await loadPlace(place);

      } finally {
        button.classList.remove("busy");
      }
    },

    error => {
      button.classList.remove("busy");

      const messages = {
        1: "Location permission denied. Check your browser settings.",
        2: "Your location could not be determined.",
        3: "Location request timed out. Please try again."
      };

      showError(
        messages[error.code] || messages[2],
        error.code === 1 ? null : useMyLocation
      );
    },

    {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 300000
    }
  );
}

// ==========================================
// SEARCH ELEMENTS
// ==========================================

const input = $("searchInput");
const list = $("suggestions");

// ==========================================
// CLOSE SUGGESTIONS
// ==========================================

function closeList() {
  list.hidden = true;

  state.activeIndex = -1;
  state.suggestions = [];

  input.setAttribute("aria-expanded", "false");

  input.removeAttribute("aria-activedescendant");
}

// ==========================================
// RENDER SUGGESTIONS
// ==========================================

function renderList(items, emptyMessage) {
  state.suggestions = items;
  state.activeIndex = -1;

  list.innerHTML = items.length
    ? items.map((place, index) => {

        const location = [
          place.admin1,
          place.country
        ].filter(Boolean).join(", ");

        return `
          <li
            role="option"
            id="sg-${index}"
            data-i="${index}"
            aria-selected="false"
          >
            <strong>${escapeHTML(place.name)}</strong>
            <span>${escapeHTML(location)}</span>
          </li>
        `;
      }).join("")
    : `<li class="empty">${escapeHTML(emptyMessage)}</li>`;

  list.hidden = false;

  input.setAttribute("aria-expanded", "true");
}

// ==========================================
// SELECT CITY
// ==========================================

function choose(place) {
  if (!isValidPlace(place)) return;

  clearTimeout(state.searchTimer);

  searchController?.abort();

  state.searchId++;

  input.value = "";

  closeList();

  input.blur();

  loadPlace(place);
}

// ==========================================
// KEYBOARD NAVIGATION
// ==========================================

function highlight() {
  const items = list.querySelectorAll("li[data-i]");

  items.forEach((item, index) => {
    const active = index === state.activeIndex;

    item.classList.toggle("active", active);

    item.setAttribute(
      "aria-selected",
      String(active)
    );
  });

  const activeItem = items[state.activeIndex];

  if (activeItem) {
    activeItem.scrollIntoView({
      block: "nearest"
    });

    input.setAttribute(
      "aria-activedescendant",
      activeItem.id
    );
  } else {
    input.removeAttribute("aria-activedescendant");
  }
}

// ==========================================
// CITY SEARCH
// ==========================================

async function runSearch(query, { pickFirst = false } = {}) {
  searchController?.abort();

  const controller = new AbortController();

  searchController = controller;

  const searchId = ++state.searchId;

  try {
    // searchCities accepts only the query in weather.js.
    const results = await searchCities(query.trim());

    if (
      controller.signal.aborted ||
      searchId !== state.searchId
    ) {
      return;
    }

    if (pickFirst) {
      if (!results.length) {
        showError(`No city found for "${query.trim()}".`);
        return;
      }

      choose(results[0]);
      return;
    }

    if (input.value.trim().length < MIN_QUERY) return;

    renderList(results, "No matching cities");

  } catch (error) {
    if (
      !controller.signal.aborted &&
      searchId === state.searchId
    ) {
      showError(
        error.message || "City search failed."
      );
    }
  }
}

// ==========================================
// SEARCH ACCESSIBILITY
// ==========================================

input.setAttribute("role", "combobox");
input.setAttribute("aria-autocomplete", "list");
input.setAttribute("aria-expanded", "false");
input.setAttribute("aria-controls", "suggestions");

list.setAttribute("role", "listbox");

// ==========================================
// SEARCH INPUT
// ==========================================

input.addEventListener("input", () => {
  clearTimeout(state.searchTimer);

  const query = input.value.trim();

  if (query.length < MIN_QUERY) {
    searchController?.abort();

    state.searchId++;

    closeList();

    return;
  }

  state.searchTimer = setTimeout(
    () => runSearch(query),
    DEBOUNCE_DELAY
  );
});

// ==========================================
// SEARCH KEYBOARD CONTROLS
// ==========================================

input.addEventListener("keydown", event => {
  const count = state.suggestions.length;

  if (
    event.key === "ArrowDown" &&
    !list.hidden &&
    count
  ) {
    event.preventDefault();

    state.activeIndex =
      (state.activeIndex + 1) % count;

    highlight();
  }

  else if (
    event.key === "ArrowUp" &&
    !list.hidden &&
    count
  ) {
    event.preventDefault();

    state.activeIndex =
      (state.activeIndex - 1 + count) % count;

    highlight();
  }

  else if (event.key === "Escape") {
    closeList();
  }

  else if (event.key === "Enter") {
    event.preventDefault();

    clearTimeout(state.searchTimer);

    if (
      state.activeIndex >= 0 &&
      state.suggestions[state.activeIndex]
    ) {
      choose(state.suggestions[state.activeIndex]);
    }

    else if (input.value.trim().length >= MIN_QUERY) {
      runSearch(input.value, {
        pickFirst: true
      });
    }

    else {
      showError(
        `Enter at least ${MIN_QUERY} characters.`
      );
    }
  }
});

// ==========================================
// SEARCH RESULT CLICK
// ==========================================

list.addEventListener("click", event => {
  const item = event.target.closest("li[data-i]");

  if (!item) return;

  const place = state.suggestions[
    Number(item.dataset.i)
  ];

  if (place) choose(place);
});

// ==========================================
// OUTSIDE CLICK
// ==========================================

document.addEventListener("click", event => {
  if (!$("searchWrap").contains(event.target)) {
    closeList();
  }
});

// ==========================================
// INITIALIZATION
// ==========================================

function init() {
  applyTheme(state.theme);

  systemDark?.addEventListener("change", () => {
    if (state.theme === "system") {
      applyTheme("system");
    }
  });

  $("themeBtn").addEventListener(
    "click",
    toggleTheme
  );

  $("locBtn").addEventListener(
    "click",
    useMyLocation
  );

  document.querySelectorAll(".seg-btn").forEach(button => {
    button.addEventListener("click", () => {
      setUnit(button.dataset.unit);
    });
  });

  $("alertClose").addEventListener(
    "click",
    hideError
  );

  $("alertRetry").addEventListener("click", () => {
    const retry = retryFn;

    hideError();

    retry?.();
  });

  $("alert").setAttribute("role", "alert");

  setUnit(state.unit);

  let savedPlace = null;

  try {
    savedPlace = JSON.parse(store.get(K.place));
  } catch {
    savedPlace = null;
  }

  const initialPlace = isValidPlace(savedPlace)
    ? savedPlace
    : CONFIG.defaultPlace;

  loadPlace(initialPlace);
}

// ==========================================
// START APPLICATION
// ==========================================

init();
