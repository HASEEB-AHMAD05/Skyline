// script.js — application logic and UI interactions
import { CONFIG } from './config.js';
import {
  searchCities, reverseGeocode, getWeather, describe, fmtTemp, fmtWind, fmtVisibility,
  compass, uvLabel, fmtClock, dayName, shortDate, icon,
} from './weather.js';

const $ = (id) => document.getElementById(id);
const K = CONFIG.storageKeys;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

const state = {
  place: null,
  data: null,
  unit: store.get(K.unit) === 'f' ? 'f' : CONFIG.defaultUnit,
  requestId: 0,
  controller: null,
  loadingKey: null,
  clockTimer: null,
};

// ---------- Theme ----------
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('themeBtn').setAttribute('aria-pressed', String(theme === 'dark'));
}
function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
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
function render() {
  const { data, place, unit } = state;
  if (!data) return;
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

  // Highlights
  $('humidity').textContent = c.humidity ?? '—';
  $('humidityBar').style.width = `${c.humidity ?? 0}%`;
  $('humidityNote').textContent = c.humidity == null ? '—' : c.humidity < 30 ? 'Dry air' : c.humidity > 70 ? 'Humid' : 'Comfortable';
  const w = fmtWind(c.wind, unit);
  $('wind').textContent = w.v;
  $('windUnit').textContent = w.u;
  $('windDir').textContent = c.windDir == null ? '—' : `From ${compass(c.windDir)} (${Math.round(c.windDir)}°)`;
  $('windArrow').style.transform = `rotate(${(c.windDir ?? 0) + 180}deg)`;
  $('uv').textContent = c.uv == null ? '—' : c.uv.toFixed(1);
  $('uvBar').style.width = `${Math.min(100, ((c.uv ?? 0) / 11) * 100)}%`;
  $('uvNote').textContent = uvLabel(c.uv);
  const v = fmtVisibility(c.visibility, unit);
  $('vis').textContent = v.v;
  $('visUnit').textContent = v.u;
  $('visNote').textContent = c.visibility == null ? '—' : c.visibility >= 10000 ? 'Clear view' : c.visibility >= 4000 ? 'Hazy' : 'Poor visibility';
  $('pressure').textContent = c.pressure == null ? '—' : Math.round(c.pressure);
  $('pressureNote').textContent = c.pressure == null ? '—' : c.pressure < 1000 ? 'Low' : c.pressure > 1020 ? 'High' : 'Normal';
  $('sunrise').textContent = fmtClock(data.today.sunrise, true);
  $('sunset').textContent = fmtClock(data.today.sunset, true);

  // Hourly
  $('hourly').innerHTML = data.hourly.map((h, i) => {
    const hd = describe(h.code, h.isDay);
    return `<div class="hour${i === 0 ? ' now' : ''}" title="${hd.label}">
      <span class="h-time">${i === 0 ? 'Now' : fmtClock(h.time)}</span>${hd.icon}
      <strong>${fmtTemp(h.temp, unit)}</strong>
      <span class="h-rain">${h.rain != null && h.rain > 0 ? h.rain + '%' : '&nbsp;'}</span></div>`;
  }).join('');
  $('hourly').scrollLeft = 0;

  // 7-day
  const all = data.daily.flatMap((x) => [x.min, x.max]).filter((x) => x != null);
  const lo = Math.min(...all), hi = Math.max(...all), span = Math.max(1, hi - lo);
  $('daily').innerHTML = data.daily.map((day, i) => {
    const dd = describe(day.code, true);
    const left = day.min == null ? 0 : ((day.min - lo) / span) * 100;
    const width = day.min == null || day.max == null ? 0 : ((day.max - day.min) / span) * 100;
    return `<li class="day">
      <div class="d-name"><strong>${dayName(day.date, i)}</strong><small>${shortDate(day.date)}</small></div>
      ${dd.icon}<span class="d-cond">${dd.label}</span>
      <span class="d-min">${fmtTemp(day.min, unit)}</span>
      <div class="range"><i style="left:${left}%;width:${Math.max(width, 6)}%"></i></div>
      <span class="d-max">${fmtTemp(day.max, unit)}</span></li>`;
  }).join('');

  tickClock();
  clearInterval(state.clockTimer);
  state.clockTimer = setInterval(tickClock, 15000);
}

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
  if (!('geolocation' in navigator)) return showError('Your browser does not support location. Search for a city instead.');
  $('locBtn').classList.add('busy');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      $('locBtn').classList.remove('busy');
      const place = await reverseGeocode(+pos.coords.latitude.toFixed(4), +pos.coords.longitude.toFixed(4));
      loadPlace(place);
    },
    (err) => {
      $('locBtn').classList.remove('busy');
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

const closeList = () => { list.hidden = true; activeIdx = -1; };
function renderList(items, emptyMsg) {
  suggestions = items;
  activeIdx = -1;
  list.innerHTML = items.length
    ? items.map((p, i) => `<li role="option" data-i="${i}"><strong>${p.name}</strong><span>${[p.region, p.country].filter(Boolean).join(', ')}</span></li>`).join('')
    : `<li class="empty">${emptyMsg}</li>`;
  list.hidden = false;
}
function choose(place) {
  input.value = '';
  closeList();
  input.blur();
  loadPlace(place);
}
function highlight() {
  [...list.querySelectorAll('li[data-i]')].forEach((li, i) => li.classList.toggle('active', i === activeIdx));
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
    renderList(res, 'No matching cities');
  } catch (err) {
    if (err.name !== 'AbortError') showError(err.message);
  }
}

input.addEventListener('input', () => {
  clearTimeout(debounce);
  const q = input.value;
  if (q.trim().length < 2) return closeList();
  debounce = setTimeout(() => runSearch(q), CONFIG.suggestionDebounceMs);
});
input.addEventListener('keydown', (e) => {
  const n = suggestions.length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); activeIdx = (activeIdx + 1) % n; highlight(); }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); activeIdx = (activeIdx - 1 + n) % n; highlight(); }
  else if (e.key === 'Escape') closeList();
  else if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(debounce);
    if (activeIdx >= 0 && suggestions[activeIdx]) choose(suggestions[activeIdx]);
    else if (input.value.trim().length >= 2) runSearch(input.value, { pickFirst: true });
    else showError('Type at least two letters of a city name.');
  }
});
list.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) { e.preventDefault(); choose(suggestions[+li.dataset.i]); }
});
document.addEventListener('click', (e) => { if (!$('searchWrap').contains(e.target)) closeList(); });

// ---------- Init ----------
function init() {
  applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
  $('themeBtn').addEventListener('click', toggleTheme);
  $('locBtn').addEventListener('click', useMyLocation);
  document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => setUnit(b.dataset.unit)));
  $('alertClose').addEventListener('click', hideError);
  $('alertRetry').addEventListener('click', () => { hideError(); retryFn?.(); });
  $('heroIcon').innerHTML = icon('clear', true);

  setUnit(state.unit);
  let saved = null;
  try { saved = JSON.parse(store.get(K.place)); } catch { /* ignore corrupt data */ }
  const valid = saved && Number.isFinite(saved.latitude) && Number.isFinite(saved.longitude);
  loadPlace(valid ? saved : CONFIG.defaultPlace);
}
init();
