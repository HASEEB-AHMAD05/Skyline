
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
// DOM HELPERS
// ==========================================

const domCache = new Map();

const $ = (id) => {
  if (!domCache.has(id)) {
    const element = document.getElementById(id);

    if (!element) {
      throw new Error(`Element not found: ${id}`);
    }

    domCache.set(id, element);
  }

  return domCache.get(id);
};

// ==========================================
// CONFIGURATION
// ==========================================

const K = CONFIG.storageKeys;

const MIN_QUERY = CONFIG.geocoding?.minQueryLength ?? 2;

const THEMES = CONFIG.validThemes ?? ['light', 'dark', 'system'];

const UNITS = CONFIG.validUnits ?? ['c', 'f'];

const DEBOUNCE_DELAY = CONFIG.suggestionDebounceMs ?? 300;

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
    } catch {
      return false;
    }

    return true;
  },
};

// ==========================================
// SECURITY HELPERS
// ==========================================

const esc = (value) => {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
};

const isValidPlace = (place) => {
  return (
    place &&
    typeof place.name === 'string' &&
    Number.isFinite(place.latitude) &&
    Math.abs(place.latitude) <= 90 &&
    Number.isFinite(place.longitude) &&
    Math.abs(place.longitude) <= 180
  );
};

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

// ==========================================
// THEME MANAGEMENT
// ==========================================

const systemDark = window.matchMedia?.(
  '(prefers-color-scheme: dark)'
);

function resolveTheme(theme) {
  if (theme === 'system') {
    return systemDark?.matches ? 'dark' : 'light';
  }

  return theme;
}

function applyTheme(theme) {
  const actualTheme = resolveTheme(theme);

  document.documentElement.setAttribute(
    'data-theme',
    actualTheme
  );

  $('themeBtn').setAttribute(
    'aria-pressed',
    String(actualTheme === 'dark')
  );
}

function toggleTheme() {
  const currentTheme = resolveTheme(state.theme);

  const nextTheme =
    currentTheme === 'dark' ? 'light' : 'dark';

  state.theme = nextTheme;

  applyTheme(nextTheme);

  store.set(K.theme, nextTheme);
}

// ==========================================
// ERROR MANAGEMENT
// ==========================================

let retryFn = null;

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
// LOADING MANAGEMENT
// ==========================================

function setLoading(isLoading) {
  $('main').classList.toggle(
    'is-loading',
    isLoading
  );

  $('main').setAttribute(
    'aria-busy',
    String(isLoading)
  );

  if (isLoading && !state.data) {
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
// WEATHER DATA LOADING
// ==========================================

async function loadPlace(place) {
  if (!isValidPlace(place)) {
    showError('Invalid location. Please select another city.');
    return;
  }

  const key = [
    place.latitude.toFixed(2),
    place.longitude.toFixed(2),
  ].join(',');

  if (key === state.loadingKey) {
    return;
  }

  // Cancel previous request
  state.controller?.abort();

  state.controller = new AbortController();

  const controller = state.controller;

  const requestId = ++state.requestId;

  state.loadingKey = key;

  hideError();

  setLoading(true);

  try {
    const data = await getWeather(
      place,
      controller.signal
    );

    // Ignore outdated requests
    if (requestId !== state.requestId) {
      return;
    }

    if (!data || !data.current || !data.today) {
      throw new Error('Invalid weather data received.');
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
      error.message ||
      'Unable to load weather information. Please try again.',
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
// HERO WEATHER SECTION
// ==========================================

function renderHero({ data, place, unit }) {
  const current = data.current;

  const description = describe(
    current.code,
    current.isDay
  );

  $('place').textContent = [
    place.name,
    place.country,
  ].filter(Boolean).join(', ');

  $('hero').dataset.sky = description.sky;

  $('hero').dataset.night = String(
    !current.isDay
  );

  $('heroIcon').innerHTML = description.icon;

  $('temp').textContent = fmtTemp(
    current.temp,
    unit
  );

  $('cond').textContent = description.label;

  $('feels').textContent =
    `Feels like ${fmtTemp(current.feels, unit)}`;

  $('hilo').textContent = [
    `H: ${fmtTemp(data.today.max, unit)}`,
    `L: ${fmtTemp(data.today.min, unit)}`,
  ].join('  ');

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
    `${current.humidity ?? 0}%`;

  $('humidityNote').textContent =
    current.humidity == null
      ? dash
      : current.humidity < 30
        ? 'Dry air'
        : current.humidity > 70
          ? 'Humid'
          : 'Comfortable';

  // Wind
  const wind = fmtWind(
    current.wind,
    unit
  );

  $('wind').textContent = wind.v;

  $('windUnit').textContent = wind.u;

  $('windDir').textContent =
    current.windDir == null
      ? dash
      : `From ${compass(current.windDir)} (${Math.round(current.windDir)}°)`;

  $('windArrow').style.transform =
    `rotate(${(current.windDir ?? 0) + 180}deg)`;

  // UV Index
  $('uv').textContent =
    current.uv == null
      ? dash
      : current.uv.toFixed(1);

  $('uvBar').style.width =
    `${Math.min(100, ((current.uv ?? 0) / 11) * 100)}%`;

  $('uvNote').textContent =
    uvLabel(current.uv);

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

  // Sunrise and sunset
  $('sunrise').textContent =
    fmtClock(data.today.sunrise, true);

  $('sunset').textContent =
    fmtClock(data.today.sunset, true);
}

// ==========================================
// HOURLY FORECAST
// ==========================================

function renderHourly({ data, unit }) {
  const hourlyData = Array.isArray(data.hourly)
    ? data.hourly
    : [];

  $('hourly').innerHTML = hourlyData.map(
    (hour, index) => {

      const description = describe(
        hour.code,
        hour.isDay
      );

      const rain =
        hour.rain != null && hour.rain > 0
          ? `${hour.rain}%`
          : '&nbsp;';

      return `
        <div class="hour ${index === 0 ? 'now' : ''}"
             title="${esc(description.label)}">

          <span class="h-time">
            ${index === 0 ? 'Now' : fmtClock(hour.time)}
          </span>

          ${description.icon}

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
  const dailyData = Array.isArray(data.daily)
    ? data.daily
    : [];

  const temperatures = dailyData
    .flatMap(day => [
      day.min,
      day.max,
    ])
    .filter(Number.isFinite);

  const low = temperatures.length
    ? Math.min(...temperatures)
    : 0;

  const high = temperatures.length
    ? Math.max(...temperatures)
    : 1;

  const span = Math.max(1, high - low);

  $('daily').innerHTML = dailyData.map(
    (day, index) => {

      const description = describe(
        day.code,
        true
      );

      const hasRange =
        Number.isFinite(day.min) &&
        Number.isFinite(day.max);

      const width = hasRange
        ? Math.max(
            ((day.max - day.min) / span) * 100,
            6
          )
        : 6;

      const left = hasRange
        ? Math.max(
            0,
            Math.min(
              ((day.min - low) / span) * 100,
              100 - width
            )
          )
        : 0;

      return `
        <li class="day">

          <div class="d-name">
            <strong>
              ${esc(dayName(day.date, index))}
            </strong>

            <small>
              ${esc(shortDate(day.date))}
            </small>
          </div>

          ${description.icon}

          <span class="d-cond">
            ${esc(description.label)}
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
// MAIN RENDER FUNCTION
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
// LOCAL DATE AND TIME
// ==========================================

function tickClock() {
  if (!state.data) {
    return;
  }

  try {
    const now = new Date();

    const timezone = state.data.timezone;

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

    $('datetime').textContent =
      `${date} · ${time}`;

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
// TEMPERATURE UNIT MANAGEMENT
// ==========================================

function setUnit(unit) {
  if (!UNITS.includes(unit)) {
    return;
  }

  state.unit = unit;

  store.set(K.unit, unit);

  document.querySelectorAll('.seg-btn').forEach(
    button => {

      const isActive =
        button.dataset.unit === unit;

      button.classList.toggle(
        'active',
        isActive
      );

      button.setAttribute(
        'aria-pressed',
        String(isActive)
      );
    }
  );

  render();
}

// ==========================================
// USER LOCATION
// ==========================================

function useMyLocation() {
  if (!navigator.geolocation) {
    showError(
      'Your browser does not support location. Search for a city instead.'
    );

    return;
  }

  const button = $('locBtn');

  if (button.classList.contains('busy')) {
    return;
  }

  button.classList.add('busy');

  navigator.geolocation.getCurrentPosition(

    async position => {

      const latitude = Number(
        position.coords.latitude.toFixed(4)
      );

      const longitude = Number(
        position.coords.longitude.toFixed(4)
      );

      try {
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
        1: 'Location access was blocked. Allow it in browser settings or search for a city.',

        2: 'Your location could not be determined. Please search for a city.',

        3: 'Finding your location took too long. Please try again.',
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
// CITY SEARCH AND SUGGESTIONS
// ==========================================

let suggestions = [];

let activeIdx = -1;

let searchCtl = null;

let debounce = null;

const list = $('suggestions');

const input = $('searchInput');

// ==========================================
// CLOSE SUGGESTIONS
// ==========================================

function closeList() {
  list.hidden = true;

  activeIdx = -1;

  input.setAttribute(
    'aria-expanded',
    'false'
  );

  input.removeAttribute(
    'aria-activedescendant'
  );
}

// ==========================================
// DISPLAY SUGGESTIONS
// ==========================================

function renderList(items, emptyMessage) {
  suggestions = items;

  activeIdx = -1;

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

            <strong>
              ${esc(place.name)}
            </strong>

            <span>
              ${esc(location)}
            </span>

          </li>
        `;
      }).join('')

    : `<li class="empty">${esc(emptyMessage)}</li>`;

  list.hidden = false;

  input.setAttribute(
    'aria-expanded',
    'true'
  );
}

// ==========================================
// SELECT CITY
// ==========================================

function choose(place) {
  clearTimeout(debounce);

  searchCtl?.abort();

  input.value = '';

  closeList();

  input.blur();

  loadPlace(place);
}

// ==========================================
// KEYBOARD NAVIGATION
// ==========================================

function highlight() {
  list.querySelectorAll('li[data-i]').forEach(
    (item, index) => {

      const active = index === activeIdx;

      item.classList.toggle(
        'active',
        active
      );

      item.setAttribute(
        'aria-selected',
        String(active)
      );

      if (active) {
        item.scrollIntoView({
          block: 'nearest',
        });

        input.setAttribute(
          'aria-activedescendant',
          item.id
        );
      }
    }
  );
}

// ==========================================
// SEARCH CITIES
// ==========================================

async function runSearch(
  query,
  { pickFirst = false } = {}
) {
  searchCtl?.abort();

  const controller = new AbortController();

  searchCtl = controller;

  try {
    const results = await searchCities(
      query,
      controller.signal
    );

    if (controller !== searchCtl) {
      return;
    }

    if (pickFirst) {

      if (!results.length) {
        showError(
          `No city found for "${query.trim()}". Check the spelling or try another city.`
        );

        return;
      }

      choose(results[0]);

      return;
    }

    if (input.value.trim().length < MIN_QUERY) {
      return;
    }

    renderList(
      results,
      'No matching cities'
    );

  } catch (error) {

    if (
      error.name !== 'AbortError' &&
      controller === searchCtl
    ) {
      showError(
        error.message ||
        'City search failed. Please try again.'
      );
    }
  }
}

// ==========================================
// ACCESSIBILITY SETUP
// ==========================================

input.setAttribute(
  'role',
  'combobox'
);

input.setAttribute(
  'aria-autocomplete',
  'list'
);

input.setAttribute(
  'aria-expanded',
  'false'
);

input.setAttribute(
  'aria-controls',
  'suggestions'
);

list.setAttribute(
  'role',
  'listbox'
);

// ==========================================
// SEARCH INPUT EVENTS
// ==========================================

input.addEventListener(
  'input',
  () => {

    clearTimeout(debounce);

    const query = input.value;

    if (query.trim().length < MIN_QUERY) {

      searchCtl?.abort();

      closeList();

      return;
    }

    debounce = setTimeout(
      () => runSearch(query),
      DEBOUNCE_DELAY
    );
  }
);

// ==========================================
// KEYBOARD EVENTS
// ==========================================

input.addEventListener(
  'keydown',
  event => {

    const count = suggestions.length;

    const isOpen = !list.hidden;

    if (
      event.key === 'ArrowDown' &&
      count &&
      isOpen
    ) {
      event.preventDefault();

      activeIdx = (activeIdx + 1) % count;

      highlight();
    }

    else if (
      event.key === 'ArrowUp' &&
      count &&
      isOpen
    ) {
      event.preventDefault();

      activeIdx =
        (activeIdx - 1 + count) % count;

      highlight();
    }

    else if (event.key === 'Escape') {
      closeList();
    }

    else if (event.key === 'Enter') {

      event.preventDefault();

      clearTimeout(debounce);

      if (
        activeIdx >= 0 &&
        suggestions[activeIdx]
      ) {
        choose(suggestions[activeIdx]);
      }

      else if (
        input.value.trim().length >= MIN_QUERY
      ) {
        runSearch(
          input.value,
          { pickFirst: true }
        );
      }

      else {
        showError(
          `Type at least ${MIN_QUERY} letters of a city name.`
        );
      }
    }
  }
);

// ==========================================
// SUGGESTION CLICK EVENTS
// ==========================================

list.addEventListener(
  'mousedown',
  event => {

    const item = event.target.closest(
      'li[data-i]'
    );

    if (item) {
      event.preventDefault();

      choose(
        suggestions[Number(item.dataset.i)]
      );
    }
  }
);

// ==========================================
// CLOSE SUGGESTIONS ON OUTSIDE CLICK
// ==========================================

document.addEventListener(
  'click',
  event => {

    if (
      !$('searchWrap').contains(event.target)
    ) {
      closeList();
    }
  }
);

// ==========================================
// APPLICATION INITIALIZATION
// ==========================================

function init() {

  // Apply saved theme
  applyTheme(state.theme);

  // Follow operating system theme changes
  systemDark?.addEventListener(
    'change',
    () => {

      if (state.theme === 'system') {
        applyTheme('system');
      }
    }
  );

  // Main buttons
  $('themeBtn').addEventListener(
    'click',
    toggleTheme
  );

  $('locBtn').addEventListener(
    'click',
    useMyLocation
  );

  // Temperature buttons
  document.querySelectorAll('.seg-btn').forEach(
    button => {

      button.addEventListener(
        'click',
        () => setUnit(button.dataset.unit)
      );
    }
  );

  // Error controls
  $('alertClose').addEventListener(
    'click',
    hideError
  );

  $('alertRetry').addEventListener(
    'click',
    () => {

      const retry = retryFn;

      hideError();

      retry?.();
    }
  );

  $('alert').setAttribute(
    'role',
    'alert'
  );

  // Default weather icon
  $('heroIcon').innerHTML = icon(
    'clear',
    true
  );

  // Apply saved temperature unit
  setUnit(state.unit);

  // Restore previously selected location
  let savedPlace = null;

  try {
    savedPlace = JSON.parse(
      store.get(K.place)
    );
  } catch {
    savedPlace = null;
  }

  // Load saved location or default location
  loadPlace(
    isValidPlace(savedPlace)
      ? savedPlace
      : CONFIG.defaultPlace
  );
}

// ==========================================
// START APPLICATION
// ==========================================

init();
