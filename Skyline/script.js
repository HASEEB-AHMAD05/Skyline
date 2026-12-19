// script.js — application logic and UI interactions
import { CONFIG, pickValid } from './config.js';
import {
  searchCities, reverseGeocode, getWeather, describe, fmtTemp, fmtWind, fmtVisibility,
  compass, uvLabel, fmtClock, dayName, shortDate, icon,
} from './weather.js';

// ---------- Helpers ----------
const domCache = new Map();
const $ = (id) => {
  let el = domCache.get(id);
  if (!el) { el = document.getElementById(id); domCache.set(id, el); }
  return el;
};

const K = CONFIG.storageKeys;
const MIN_QUERY = CONFIG.geocoding?.minQueryLength ?? 2;
const THEMES = CONFIG.validThemes ?? ['light', 'dark', 'system'];
const UNITS = CONFIG.validUnits ?? ['c', 'f'];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

/** Escape text before putting it inside innerHTML (city names come from an API). */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const isValidPlace = (p) =>
  p && typeof p.name === 'string' &&
  Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
  Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;

const state = {
  place: null,
  data: null,
  unit: pickValid(store.get(K.unit), UNITS, CONFIG.defaultUnit),
  theme: pickValid(store.get(K.theme), THEMES, CONFIG.defaultTheme),
  requestId: 0,
  controller: null,
  loadingKey: null,
  clockTimer: null,
};

// ---------- Theme ----------
const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');
const resolveTheme = (t) => (t === 'system' ? (systemDark?.matches ? 'dark' : 'light') : t);

function applyTheme(theme) {
  const actual = resolveTheme(theme);
  document.documentElement.setAttribute('data-theme', actual);
  $('themeBtn').setAttribute('aria-pressed', String(actual === 'dark'));
}
function toggleTheme() {
  const next = resolveTheme(state.theme) === 'dark' ? 'light' : 'dark';
  state.theme = next;
  applyTheme(next);
  store.set(K.theme, next);
}

// ---------- Errors ----------
let retryFn = null;
function showError(msg, retry = null) {
  $('alertMsg').textContent = msg;
  retryFn = retry;
  $('alertRetry').hidden = !retry;
  $('alert').hidden = false;
}
const hideError = () => { $('alert').hidden = true; };

// ---------- Loading skeletons ----------
function setLoading(on) {
  $('main').classList.toggle('is-loading', on);
  $('main').setAttribute('aria-busy', String(on));
  if (on && !state.data) {
    $('hourly').innerHTML = Array.from({ length: 8 }, () => '<div class="hour skel-box"></div>').join('');
    $('daily').innerHTML = Array.from({ length: 7 }, () => '<li class="day skel-box"></li>').join('');
  }
}

// ---------- Loading weather ----------
async function loadPlace(place) {
  const key = `${place.latitude.toFixed(2)},${place.longitude.toFixed(2)}`;
  if (key === state.loadingKey) return; // identical request already running
  state.loadingKey = key;
  state.controller?.abort();
  state.controller = new AbortController();
  const id = ++state.requestId;
  hideError();
  setLoading(true);
  try {
    const data = await getWeather(place, state.controller.signal);
    if (id !== state.requestId) return; // a newer request superseded this one
    state.place = place;
    state.data = data;
    store.set(K.place, JSON.stringify(place));
    render();
  } catch (err) {
    if (err.name === 'AbortError' || id !== state.requestId) return;
    showError(err.message || 'Something went wrong loading the forecast.', () => loadPlace(place));
  } finally {
    if (id === state.requestId) { state.loadingKey = null; setLoading(false); }
  }
}

// ---------- Rendering ----------
function renderHero({ data, place, unit }) {
  const c = data.current;
  const d = describe(c.code, c.isDay);
  $('place').textContent = [place.name, place.country].filter(Boolean).join(', ');
  $('hero').dataset.sky = d.sky;
  $('hero').dataset.night = c.isDay ? 'false' : 'true';
  $('heroIcon').innerHTML = d.icon;
  $('temp').textContent = fmtTemp(c.temp, unit);
  $('cond').textContent = d.label;
  $('feels').textContent = `Feels like ${fmtTemp(c.feels, unit)}`;
  $('hilo').textContent = `H: ${fmtTemp(data.today.max, unit)}  L: ${fmtTemp(data.today.min, unit)}`;
  document.title = `${fmtTemp(c.temp, unit)} ${place.name} — Skyline`;
}

function renderHighlights({ data, unit }) {
  const c = data.current;
  const dash = '—';

  $('humidity').textContent = c.humidity ?? dash;
  $('humidityBar').style.width = `${c.humidity ?? 0}%`;
  $('humidityNote').textContent =
    c.humidity == null ? dash : c.humidity < 30 ? 'Dry air' : c.humidity > 70 ? 'Humid' : 'Comfortable';

  const w = fmtWind(c.wind, unit);
  $('wind').textContent = w.v;
  $('windUnit').textContent = w.u;
  $('windDir').textContent = c.windDir == null ? dash : `From ${compass(c.windDir)} (${Math.round(c.windDir)}°)`;
  $('windArrow').style.transform = `rotate(${(c.windDir ?? 0) + 180}deg)`;

  $('uv').textContent = c.uv == null ? dash : c.uv.toFixed(1);
  $('uvBar').style.width = `${Math.min(100, ((c.uv ?? 0) / 11) * 100)}%`;
  $('uvNote').textContent = uvLabel(c.uv);

  const v = fmtVisibility(c.visibility, unit);
  $('vis').textContent = v.v;
  $('visUnit').textContent = v.u;
  $('visNote').textContent =
    c.visibility == null ? dash : c.visibility >= 10000 ? 'Clear view' : c.visibility >= 4000 ? 'Hazy' : 'Poor visibility';

  $('pressure').textContent = c.pressure == null ? dash : Math.round(c.pressure);
  $('pressureNote').textContent =
    c.pressure == null ? dash : c.pressure < 1000 ? 'Low' : c.pressure > 1020 ? 'High' : 'Normal';

  $('sunrise').textContent = fmtClock(data.today.sunrise, true);
  $('sunset').textContent = fmtClock(data.today.sunset, true);
}

function renderHourly({ data, unit }) {
  $('hourly').innerHTML = data.hourly.map((h, i) => {
    const hd = describe(h.code, h.isDay);
    const rain = h.rain != null && h.rain > 0 ? `${h.rain}%` : '&nbsp;';
    return `<div class="hour${i === 0 ? ' now' : ''}" title="${esc(hd.label)}">
      <span class="h-time">${i === 0 ? 'Now' : fmtClock(h.time)}</span>${hd.icon}
      <strong>${fmtTemp(h.temp, unit)}</strong>
      <span class="h-rain">${rain}</span></div>`;
  }).join('');
  $('hourly').scrollLeft = 0;
}

function renderDaily({ data, unit }) {
  const all = data.daily.flatMap((x) => [x.min, x.max]).filter((x) => x != null);
  const lo = Math.min(...all), hi = Math.max(...all), span = Math.max(1, hi - lo);
  $('daily').innerHTML = data.daily.map((day, i) => {
    const dd = describe(day.code, true);
    const hasRange = day.min != null && day.max != null;
    const width = hasRange ? Math.max(((day.max - day.min) / span) * 100, 6) : 6;
    const left = day.min == null ? 0 : Math.min(((day.min - lo) / span) * 100, 100 - width); // never overflow the track
    return `<li class="day">
      <div class="d-name"><strong>${dayName(day.date, i)}</strong><small>${shortDate(day.date)}</small></div>
      ${dd.icon}<span class="d-cond">${esc(dd.label)}</span>
      <span class="d-min">${fmtTemp(day.min, unit)}</span>
      <div class="range"><i style="left:${left}%;width:${width}%"></i></div>
      <span class="d-max">${fmtTemp(day.max, unit)}</span></li>`;
  }).join('');
}

function render() {
  if (!state.data) return;
  renderHero(state);
  renderHighlights(state);
  renderHourly(state);
  renderDaily(state);
  startClock();
}

// ---------- Clock ----------
/** Current date + time in the selected city's timezone. */
function tickClock() {
  if (!state.data) return;
  try {
    const now = new Date();
    const tz = state.data.timezone;
    const date = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz });
    const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
    $('datetime').textContent = `${date} · ${time}`;
  } catch {
    $('datetime').textContent = state.data.localTime.slice(0, 10);
  }
}
function startClock() {
  clearInterval(state.clockTimer);
  tickClock();
  if (!document.hidden) state.clockTimer = setInterval(tickClock, 15000);
}
// Don't tick in background tabs; refresh immediately when the tab returns
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearInterval(state.clockTimer);
  else if (state.data) startClock();
});

// ---------- Units ----------
function setUnit(unit) {
  state.unit = unit;
  store.set(K.unit, unit);
  document.querySelectorAll('.seg-btn').forEach((b) => {
    const on = b.dataset.unit === unit;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  render(); // no refetch needed: data is stored in metric
}

// ---------- Geolocation ----------
function useMyLocation() {
  if (!('geolocation' in navigator)) {
    return showError('Your browser does not support location. Search for a city instead.');
  }
  const btn = $('locBtn');
  if (btn.classList.contains('busy')) return; // ignore double clicks
  btn.classList.add('busy');

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const latitude = +pos.coords.latitude.toFixed(4);
      const longitude = +pos.coords.longitude.toFixed(4);
      try {
        let place;
        try {
          place = await reverseGeocode(latitude, longitude);
        } catch {
          // Name lookup failed, but the coordinates are enough to show weather
          place = { name: 'My location', country: '', latitude, longitude };
        }
        await loadPlace(place);
      } finally {
        btn.classList.remove('busy');
      }
    },
    (err) => {
      btn.classList.remove('busy');
      const msgs = {
        1: 'Location access was blocked. Allow it in your browser settings, or search for a city.',
        2: 'Your location could not be determined. Search for a city instead.',
        3: 'Finding your location took too long. Try again or search for a city.',
      };
      showError(msgs[err.code] || msgs[2], err.code === 1 ? null : useMyLocation);
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
  );
}

// ---------- Search + suggestions ----------
let suggestions = [];
let activeIdx = -1;
let searchCtl = null;
let debounce;
const list = $('suggestions');
const input = $('searchInput');

function closeList() {
  list.hidden = true;
  activeIdx = -1;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}
function renderList(items, emptyMsg) {
  suggestions = items;
  activeIdx = -1;
  list.innerHTML = items.length
    ? items.map((p, i) =>
        `<li role="option" id="sg-${i}" data-i="${i}"><strong>${esc(p.name)}</strong><span>${esc([p.region, p.country].filter(Boolean).join(', '))}</span></li>`
      ).join('')
    : `<li class="empty">${esc(emptyMsg)}</li>`;
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}
function choose(place) {
  clearTimeout(debounce);
  searchCtl?.abort();
  input.value = '';
  closeList();
  input.blur();
  loadPlace(place);
}
function highlight() {
  list.querySelectorAll('li[data-i]').forEach((li, i) => {
    const on = i === activeIdx;
    li.classList.toggle('active', on);
    li.setAttribute('aria-selected', String(on));
    if (on) {
      li.scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', li.id);
    }
  });
}
async function runSearch(q, { pickFirst = false } = {}) {
  searchCtl?.abort();
  searchCtl = new AbortController();
  try {
    const res = await searchCities(q, searchCtl.signal);
    if (pickFirst) {
      if (!res.length) return showError(`No city found for “${q.trim()}”. Check the spelling or try a nearby city.`);
      return choose(res[0]);
    }
    if (input.value.trim().length < MIN_QUERY) return; // user cleared the box while we were fetching
    renderList(res, 'No matching cities');
  } catch (err) {
    if (err.name !== 'AbortError') showError(err.message || 'City search failed. Please try again.');
  }
}

// One-time ARIA setup for the combobox pattern
input.setAttribute('role', 'combobox');
input.setAttribute('aria-autocomplete', 'list');
input.setAttribute('aria-expanded', 'false');
input.setAttribute('aria-controls', 'suggestions');
list.setAttribute('role', 'listbox');

input.addEventListener('input', () => {
  clearTimeout(debounce);
  const q = input.value;
  if (q.trim().length < MIN_QUERY) { searchCtl?.abort(); return closeList(); }
  debounce = setTimeout(() => runSearch(q), CONFIG.suggestionDebounceMs);
});
input.addEventListener('keydown', (e) => {
  const n = suggestions.length;
  const open = !list.hidden;
  if (e.key === 'ArrowDown' && n && open) { e.preventDefault(); activeIdx = (activeIdx + 1) % n; highlight(); }
  else if (e.key === 'ArrowUp' && n && open) { e.preventDefault(); activeIdx = (activeIdx - 1 + n) % n; highlight(); }
  else if (e.key === 'Escape') closeList();
  else if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(debounce);
    if (activeIdx >= 0 && suggestions[activeIdx]) choose(suggestions[activeIdx]);
    else if (input.value.trim().length >= MIN_QUERY) runSearch(input.value, { pickFirst: true });
    else showError(`Type at least ${MIN_QUERY} letters of a city name.`);
  }
});
list.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) { e.preventDefault(); choose(suggestions[+li.dataset.i]); }
});
document.addEventListener('click', (e) => { if (!$('searchWrap').contains(e.target)) closeList(); });

// ---------- Init ----------
function init() {
  applyTheme(state.theme);
  // Follow OS theme changes while the user hasn't picked light/dark manually
  systemDark?.addEventListener?.('change', () => { if (state.theme === 'system') applyTheme('system'); });

  $('themeBtn').addEventListener('click', toggleTheme);
  $('locBtn').addEventListener('click', useMyLocation);
  document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => setUnit(b.dataset.unit)));
  $('alertClose').addEventListener('click', hideError);
  $('alertRetry').addEventListener('click', () => { hideError(); retryFn?.(); });
  $('alert').setAttribute('role', 'alert');
  $('heroIcon').innerHTML = icon('clear', true);

  setUnit(state.unit);

  let saved = null;
  try { saved = JSON.parse(store.get(K.place)); } catch { /* ignore corrupt data */ }
  loadPlace(isValidPlace(saved) ? saved : CONFIG.defaultPlace);
}
init();
