
import { CONFIG, pickValid } from './config.js';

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
  icon,
} from './weather.js';

// ==========================================
// DOM UTILITIES
// ==========================================

const domCache = new Map();

function $(id) {
  if (!domCache.has(id)) {
    const element = document.getElementById(id);

    if (!element) {
      throw new Error(`Missing HTML element: ${id}`);
    }

    domCache.set(id, element);
  }

  return domCache.get(id);
}

const K = CONFIG.storageKeys;

const MIN_QUERY = CONFIG.geocoding?.minQueryLength ?? 2;
const DEBOUNCE_DELAY = CONFIG.suggestionDebounceMs ?? 300;

const THEMES = CONFIG.validThemes ?? ['light', 'dark', 'system'];
const UNITS = CONFIG.validUnits ?? ['c', 'f'];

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
  },
};

// ==========================================
// VALIDATION AND SECURITY
// ==========================================

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

function isValidPlace(place) {
  return Boolean(
    place &&
    typeof place.name === 'string' &&
    place.name.trim() &&
    Number.isFinite(place.latitude) &&
    Math.abs(place.latitude) <= 90 &&
    Number.isFinite(place.longitude) &&
    Math.abs(place.longitude) <= 180
  );
}

function isValidWeather(data) {
  return Boolean(
    data &&
    data.current &&
    data.today &&
    typeof data.current === 'object'
  );
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// ==========================================
// APPLICATION STATE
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
  controller: null,
  loadingKey: null,
  clockTimer: null,
};

let retryFn = null;

let searchController = null;
let searchTimer = null;
let suggestions = [];
let activeIndex = -1;

// ==========================================
// THEME MANAGEMENT
// ==========================================

const systemDark = window.matchMedia?.(
  '(prefers-color-scheme: dark)'
);

function resolveTheme(theme) {
  return theme === 'system'
    ? systemDark?.matches ? 'dark' : 'light'
    : theme;
}

function applyTheme(theme) {
  const actual = resolveTheme(theme);

  document.documentElement.dataset.theme = actual;

  $('themeBtn').setAttribute(
    'aria-pressed',
    String(actual === 'dark')
  );
}

function toggleTheme() {
  const next =
    resolveTheme(state.theme) === 'dark'
      ? 'light'
      : 'dark';

  state.theme = next;

  applyTheme(next);

  store.set(K.theme, next);
}

// ==========================================
// ERROR HANDLING
// ==========================================

function showError(message, retry = null) {
  $('alertMsg').textContent = message;

  retryFn = retry;

  $('alertRetry').hidden = !retry;

  $('alert').hidden = false;
}

function hideError() {
  $('alert').hidden = true;
  retryFn = null;
}

// ==========================================
// LOADING STATE
// ==========================================

function setLoading(loading) {
  const main = $('main');

  main.classList.toggle('is-loading', loading);

  main.setAttribute('aria-busy', String(loading));

  if (loading && !state.data) {
    $('hourly').innerHTML = Array.from(
      { length: 8 },
      () => '<div class="hour skel-box"></div>'
    ).join('');

    $('daily').innerHTML = Array.from(
      { length: 7 },
      () => '<li class="day skel-box"></li>'
    ).join('');
  }
}

// ==========================================
// WEATHER API
// ==========================================

async function loadPlace(place) {
  if (!isValidPlace(place)) {
    showError('Please select a valid city.');
    return;
  }

  const key =
    `${place.latitude.toFixed(4)},${place.longitude.toFixed(4)}`;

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
    const data = await getWeather(
      place,
      controller.signal
    );

    if (requestId !== state.requestId) {
      return;
    }

    if (!isValidWeather(data)) {
      throw new Error('Weather service returned invalid data.');
    }

    state.place = place;
    state.data = data;

    store.set(K.place, JSON.stringify(place));

    render();

  } catch (error) {
    if (
      error.name === 'AbortError' ||
      requestId !== state.requestId
    ) {
      return;
    }

    showError(
      error.message || 'Unable to load weather information.',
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
// HERO SECTION
// ==========================================

function renderHero({ data, place, unit }) {
  const current = data.current;

  const weather = describe(
    current.code,
    current.isDay
  );

  $('place').textContent = [
    place.name,
    place.country,
  ].filter(Boolean).join(', ');

  $('hero').dataset.sky = weather.sky;

  $('hero').dataset.night = String(!current.isDay);

  $('heroIcon').innerHTML = weather.icon;

  $('temp').textContent = fmtTemp(current.temp, unit);

  $('cond').textContent = weather.label;

  $('feels').textContent =
    `Feels like ${fmtTemp(current.feels, unit)}`;

  $('hilo').textContent =
    `H: ${fmtTemp(data.today.max, unit)}  L: ${fmtTemp(data.today.min, unit)}`;

  document.title =
    `${fmtTemp(current.temp, unit)} ${place.name} — Skyline`;
}

// ==========================================
// WEATHER HIGHLIGHTS
// ==========================================

function renderHighlights({ data, unit }) {
  const current = data.current;

  const dash = '—';

  // Humidity
  $('humidity').textContent =
    current.humidity ?? dash;

  $('humidityBar').style.width =
    `${clamp(current.humidity ?? 0, 0, 100)}%`;

  $('humidityNote').textContent =
    current.humidity == null
      ? dash
      : current.humidity < 30
        ? 'Dry air'
        : current.humidity > 70
          ? 'Humid'
          : 'Comfortable';

  // Wind
  const wind = fmtWind(current.wind, unit);

  $('wind').textContent = wind.v;
  $('windUnit').textContent = wind.u;

  $('windDir').textContent =
    current.windDir == null
      ? dash
      : `From ${compass(current.windDir)} (${Math.round(current.windDir)}°)`;

  $('windArrow').style.transform =
    `rotate(${(current.windDir ?? 0) + 180}deg)`;

  // UV
  $('uv').textContent =
    current.uv == null ? dash : current.uv.toFixed(1);

  $('uvBar').style.width =
    `${clamp((current.uv ?? 0) / 11 * 100, 0, 100)}%`;

  $('uvNote').textContent = uvLabel(current.uv);

  // Visibility
  const visibility = fmtVisibility(
    current.visibility,
    unit
  );

  $('vis').textContent = visibility.v;
  $('visUnit').textContent = visibility.u;

  $('visNote').textContent =
    current.visibility == null
      ? dash
      : current.visibility >= 10000
        ? 'Clear view'
        : current.visibility >= 4000
          ? 'Hazy'
          : 'Poor visibility';

  // Pressure
  $('pressure').textContent =
    current.pressure == null
      ? dash
      : Math.round(current.pressure);

  $('pressureNote').textContent =
    current.pressure == null
      ? dash
      : current.pressure < 1000
        ? 'Low'
        : current.pressure > 1020
          ? 'High'
          : 'Normal';

  // Sun information
  $('sunrise').textContent =
    fmtClock(data.today.sunrise, true);

  $('sunset').textContent =
    fmtClock(data.today.sunset, true);
}

// ==========================================
// HOURLY FORECAST
// ==========================================

function renderHourly({ data, unit }) {
  const hourly = Array.isArray(data.hourly)
    ? data.hourly
    : [];

  $('hourly').innerHTML = hourly.map(
    (hour, index) => {

      const weather = describe(
        hour.code,
        hour.isDay
      );

      const rain =
        Number.isFinite(hour.rain) && hour.rain > 0
          ? `${hour.rain}%`
          : '&nbsp;';

      return `
        <div class="hour ${index === 0 ? 'now' : ''}"
             title="${escapeHTML(weather.label)}">

          <span class="h-time">
            ${index === 0 ? 'Now' : fmtClock(hour.time)}
          </span>

          ${weather.icon}

          <strong>
            ${fmtTemp(hour.temp, unit)}
          </strong>

          <span class="h-rain">
            ${rain}
          </span>

        </div>
      `;
    }
  ).join('');

  $('hourly').scrollLeft = 0;
}

// ==========================================
// DAILY FORECAST
// ==========================================

function renderDaily({ data, unit }) {
  const daily = Array.isArray(data.daily)
    ? data.daily
    : [];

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

  $('daily').innerHTML = daily.map(
    (day, index) => {

      const weather = describe(day.code, true);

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
              ${escapeHTML(dayName(day.date, index))}
            </strong>

            <small>
              ${escapeHTML(shortDate(day.date))}
            </small>
          </div>

          ${weather.icon}

          <span class="d-cond">
            ${escapeHTML(weather.label)}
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
  ).join('');
}

// ==========================================
// MAIN RENDER
// ==========================================

function render() {
  if (!state.data || !state.place) {
    return;
  }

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

    if (!timezone) {
      throw new Error('Timezone unavailable');
    }

    const now = new Date();

    const date = now.toLocaleDateString(
      'en-US',
      {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        timeZone: timezone,
      }
    );

    const time = now.toLocaleTimeString(
      'en-US',
      {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: timezone,
      }
    );

    $('datetime').textContent = `${date} · ${time}`;

  } catch {
    $('datetime').textContent =
      state.data.localTime?.slice(0, 10) ?? '';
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

document.addEventListener(
  'visibilitychange',
  () => {
    if (document.hidden) {
      clearInterval(state.clockTimer);
    } else if (state.data) {
      startClock();
    }
  }
);

// ==========================================
// TEMPERATURE UNIT
// ==========================================

function setUnit(unit) {
  if (!UNITS.includes(unit)) return;

  state.unit = unit;

  store.set(K.unit, unit);

  document.querySelectorAll('.seg-btn').forEach(
    button => {
      const active = button.dataset.unit === unit;

      button.classList.toggle('active', active);

      button.setAttribute(
        'aria-pressed',
        String(active)
      );
    }
  );

  render();
}

// ==========================================
// GEOLOCATION
// ==========================================

function useMyLocation() {
  if (!navigator.geolocation) {
    showError(
      'Your browser does not support location services.'
    );

    return;
  }

  const button = $('locBtn');

  if (button.classList.contains('busy')) return;

  button.classList.add('busy');

  navigator.geolocation.getCurrentPosition(

    async position => {
      try {
        const latitude =
          Number(position.coords.latitude.toFixed(4));

        const longitude =
          Number(position.coords.longitude.toFixed(4));

        let place;

        try {
          place = await reverseGeocode(
            latitude,
            longitude
          );
        } catch {
          place = {
            name: 'My location',
            country: '',
            latitude,
            longitude,
          };
        }

        await loadPlace(place);

      } finally {
        button.classList.remove('busy');
      }
    },

    error => {
      button.classList.remove('busy');

      const messages = {
        1: 'Location permission denied. Check your browser settings.',
        2: 'Your location could not be determined.',
        3: 'Location request timed out. Please try again.',
      };

      showError(
        messages[error.code] || messages[2],
        error.code === 1 ? null : useMyLocation
      );
    },

    {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 300000,
    }
  );
}

// ==========================================
// SEARCH ELEMENTS
// ==========================================

const list = $('suggestions');
const input = $('searchInput');

// ==========================================
// CLOSE SEARCH SUGGESTIONS
// ==========================================

function closeList() {
  list.hidden = true;

  activeIndex = -1;

  input.setAttribute('aria-expanded', 'false');

  input.removeAttribute('aria-activedescendant');

  suggestions = [];
}

// ==========================================
// DISPLAY SEARCH RESULTS
// ==========================================

function renderList(items, emptyMessage) {
  suggestions = items;

  activeIndex = -1;

  list.innerHTML = items.length
    ? items.map((place, index) => {

        const location = [
          place.region,
          place.country,
        ].filter(Boolean).join(', ');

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
      }).join('')
    : `<li class="empty">${escapeHTML(emptyMessage)}</li>`;

  list.hidden = false;

  input.setAttribute('aria-expanded', 'true');
}

// ==========================================
// SELECT CITY
// ==========================================

function choose(place) {
  if (!isValidPlace(place)) return;

  clearTimeout(searchTimer);

  searchController?.abort();

  input.value = '';

  closeList();

  input.blur();

  loadPlace(place);
}

// ==========================================
// KEYBOARD HIGHLIGHT
// ==========================================

function highlight() {
  const items = list.querySelectorAll('li[data-i]');

  items.forEach((item, index) => {
    const active = index === activeIndex;

    item.classList.toggle('active', active);

    item.setAttribute(
      'aria-selected',
      String(active)
    );
  });

  const activeItem = items[activeIndex];

  if (activeItem) {
    activeItem.scrollIntoView({
      block: 'nearest',
    });

    input.setAttribute(
      'aria-activedescendant',
      activeItem.id
    );
  } else {
    input.removeAttribute('aria-activedescendant');
  }
}

// ==========================================
// CITY SEARCH
// ==========================================

async function runSearch(
  query,
  { pickFirst = false } = {}
) {
  searchController?.abort();

  const controller = new AbortController();

  searchController = controller;

  try {
    const results = await searchCities(
      query.trim(),
      controller.signal
    );

    if (controller !== searchController) return;

    if (input.value.trim().length < MIN_QUERY && !pickFirst) {
      return;
    }

    if (pickFirst) {
      if (!results.length) {
        showError(
          `No city found for "${query.trim()}".`
        );

        return;
      }

      choose(results[0]);

      return;
    }

    renderList(results, 'No matching cities');

  } catch (error) {
    if (
      error.name !== 'AbortError' &&
      controller === searchController
    ) {
      showError(
        error.message || 'City search failed.'
      );
    }
  }
}

// ==========================================
// SEARCH ACCESSIBILITY
// ==========================================

input.setAttribute('role', 'combobox');

input.setAttribute('aria-autocomplete', 'list');

input.setAttribute('aria-expanded', 'false');

input.setAttribute('aria-controls', 'suggestions');

list.setAttribute('role', 'listbox');

// ==========================================
// SEARCH INPUT
// ==========================================

input.addEventListener('input', () => {
  clearTimeout(searchTimer);

  const query = input.value.trim();

  if (query.length < MIN_QUERY) {
    searchController?.abort();

    closeList();

    return;
  }

  searchTimer = setTimeout(
    () => runSearch(query),
    DEBOUNCE_DELAY
  );
});

// ==========================================
// SEARCH KEYBOARD CONTROLS
// ==========================================

input.addEventListener('keydown', event => {
  const count = suggestions.length;

  if (
    event.key === 'ArrowDown' &&
    !list.hidden &&
    count
  ) {
    event.preventDefault();

    activeIndex = (activeIndex + 1) % count;

    highlight();
  }

  else if (
    event.key === 'ArrowUp' &&
    !list.hidden &&
    count
  ) {
    event.preventDefault();

    activeIndex =
      (activeIndex - 1 + count) % count;

    highlight();
  }

  else if (event.key === 'Escape') {
    closeList();
  }

  else if (event.key === 'Enter') {
    event.preventDefault();

    clearTimeout(searchTimer);

    if (activeIndex >= 0 && suggestions[activeIndex]) {
      choose(suggestions[activeIndex]);
    }

    else if (input.value.trim().length >= MIN_QUERY) {
      runSearch(input.value, {
        pickFirst: true,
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

list.addEventListener('click', event => {
  const item = event.target.closest('li[data-i]');

  if (!item) return;

  const place = suggestions[Number(item.dataset.i)];

  if (place) {
    choose(place);
  }
});

// ==========================================
// OUTSIDE CLICK
// ==========================================

document.addEventListener('click', event => {
  if (!$('searchWrap').contains(event.target)) {
    closeList();
  }
});

// ==========================================
// INITIALIZATION
// ==========================================

function init() {
  applyTheme(state.theme);

  systemDark?.addEventListener('change', () => {
    if (state.theme === 'system') {
      applyTheme('system');
    }
  });

  $('themeBtn').addEventListener(
    'click',
    toggleTheme
  );

  $('locBtn').addEventListener(
    'click',
    useMyLocation
  );

  document.querySelectorAll('.seg-btn').forEach(
    button => {
      button.addEventListener('click', () => {
        setUnit(button.dataset.unit);
      });
    }
  );

  $('alertClose').addEventListener(
    'click',
    hideError
  );

  $('alertRetry').addEventListener('click', () => {
    const retry = retryFn;

    hideError();

    retry?.();
  });

  $('alert').setAttribute('role', 'alert');

  $('heroIcon').innerHTML = icon('clear', true);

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
