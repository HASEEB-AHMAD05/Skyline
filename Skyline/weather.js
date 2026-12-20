// weather.js — API calls, geocoding, data processing, unit helpers and icons
import { CONFIG, WMO } from './config.js';

/** Fetch JSON with friendly errors. */
async function getJSON(url, signal) {
  let res;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error('Network error. Check your internet connection and try again.');
  }
  if (!res.ok) throw new Error(`The weather service returned an error (${res.status}). Try again shortly.`);
  return res.json();
}

/** Search cities by name. Returns [] when nothing matches. */
export async function searchCities(query, signal, count = 5) {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = `${CONFIG.api.geocoding}?name=${encodeURIComponent(q)}&count=${count}&language=en&format=json`;
  const data = await getJSON(url, signal);
  return (data.results || []).map((r) => ({
    name: r.name,
    region: r.admin1 || '',
    country: r.country || r.country_code || '',
    latitude: r.latitude,
    longitude: r.longitude,
  }));
}

/** Turn coordinates into a city/country name (best effort, never throws). */
export async function reverseGeocode(latitude, longitude) {
  try {
    const url = `${CONFIG.api.reverseGeocoding}?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`;
    const d = await getJSON(url);
    const name = d.city || d.locality || d.principalSubdivision;
    return { name: name || 'Your location', country: d.countryName || '', latitude, longitude };
  } catch {
    return { name: 'Your location', country: '', latitude, longitude };
  }
}

const cache = new Map(); // key -> { time, data }
const inflight = new Map(); // key -> Promise  (prevents duplicate requests)

/** Fetch + normalise the forecast. Always requests metric; units convert client-side. */
export function getWeather(place, signal) {
  const key = `${place.latitude.toFixed(2)},${place.longitude.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < CONFIG.cacheMs) return Promise.resolve(hit.data);
  if (inflight.has(key)) return inflight.get(key);

  const params = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    timezone: 'auto',
    forecast_days: 8,
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,pressure_msl,wind_speed_10m,wind_direction_10m',
    hourly: 'temperature_2m,weather_code,is_day,visibility,uv_index,precipitation_probability',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max',
  });
  const p = getJSON(`${CONFIG.api.forecast}?${params}`, signal)
    .then((raw) => {
      const data = normalise(raw);
      cache.set(key, { time: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Convert the raw API response into a clean, undefined-free model. */
function normalise(raw) {
  if (!raw || !raw.current || !raw.hourly || !raw.daily) throw new Error('The weather service sent incomplete data.');
  const c = raw.current;
  const h = raw.hourly;
  // Index of the current hour in the hourly arrays (times are local ISO strings)
  const nowHour = c.time.slice(0, 13);
  let idx = h.time.findIndex((t) => t.slice(0, 13) === nowHour);
  if (idx < 0) idx = 0;

  const hourly = h.time.slice(idx, idx + CONFIG.hourlyCount).map((t, i) => ({
    time: t,
    temp: num(h.temperature_2m[idx + i]),
    code: h.weather_code[idx + i],
    isDay: h.is_day[idx + i] === 1,
    rain: num(h.precipitation_probability?.[idx + i]),
  }));

  const daily = raw.daily.time.slice(0, 7).map((d, i) => ({
    date: d,
    code: raw.daily.weather_code[i],
    max: num(raw.daily.temperature_2m_max[i]),
    min: num(raw.daily.temperature_2m_min[i]),
    rain: num(raw.daily.precipitation_probability_max?.[i]),
  }));

  return {
    timezone: raw.timezone,
    localTime: c.time,
    current: {
      temp: num(c.temperature_2m),
      feels: num(c.apparent_temperature),
      humidity: num(c.relative_humidity_2m),
      pressure: num(c.pressure_msl),
      wind: num(c.wind_speed_10m),
      windDir: num(c.wind_direction_10m),
      code: c.weather_code,
      isDay: c.is_day === 1,
      uv: num(h.uv_index?.[idx]),
      visibility: num(h.visibility?.[idx]),
    },
    today: {
      max: daily[0]?.max ?? null,
      min: daily[0]?.min ?? null,
      sunrise: raw.daily.sunrise[0] || null,
      sunset: raw.daily.sunset[0] || null,
    },
    hourly,
    daily,
  };
}

// ---------- Presentation helpers ----------

export function describe(code, isDay = true) {
  const [label, kind, sky] = WMO[code] || ['Unknown', 'cloud', 'cloud'];
  return { label, kind, sky: kind === 'clear' ? (isDay ? 'clear-day' : 'clear-night') : sky + (isDay ? '' : '') , icon: icon(kind, isDay) };
}

export const toF = (c) => (c * 9) / 5 + 32;
export function fmtTemp(c, unit) {
  if (c == null) return '—';
  return `${Math.round(unit === 'f' ? toF(c) : c)}°`;
}
export function fmtWind(kmh, unit) {
  if (kmh == null) return { v: '—', u: '' };
  return unit === 'f' ? { v: Math.round(kmh * 0.621371), u: 'mph' } : { v: Math.round(kmh), u: 'km/h' };
}
export function fmtVisibility(m, unit) {
  if (m == null) return { v: '—', u: '' };
  return unit === 'f' ? { v: (m / 1609.34).toFixed(1), u: 'mi' } : { v: (m / 1000).toFixed(1), u: 'km' };
}
export function compass(deg) {
  if (deg == null) return '—';
  return ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(deg / 22.5) % 16];
}
export function uvLabel(uv) {
  if (uv == null) return '—';
  if (uv < 3) return 'Low';
  if (uv < 6) return 'Moderate';
  if (uv < 8) return 'High';
  if (uv < 11) return 'Very high';
  return 'Extreme';
}
/** "2026-12-19T14:00" -> "2 PM" / "2:30 PM" (no timezone maths: API already gives local time) */
export function fmtClock(iso, withMinutes = false) {
  if (!iso) return '—';
  const [hh, mm] = iso.slice(11, 16).split(':').map(Number);
  const h12 = hh % 12 || 12;
  return `${h12}${withMinutes ? ':' + String(mm).padStart(2, '0') : ''} ${hh < 12 ? 'AM' : 'PM'}`;
}
export function dayName(dateStr, index) {
  if (index === 0) return 'Today';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' });
}
export function shortDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// ---------- Icons (inline SVG, colours come from CSS variables) ----------

const CLOUD = '<path d="M7 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 9a4.5 4.5 0 0 1 .5 9z" fill="var(--ic-cloud)"/>';
const SUN = (cx, cy, r) => {
  let rays = '';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4, r1 = r + 1.6, r2 = r + 3.2;
    rays += `<line x1="${(cx + Math.cos(a) * r1).toFixed(2)}" y1="${(cy + Math.sin(a) * r1).toFixed(2)}" x2="${(cx + Math.cos(a) * r2).toFixed(2)}" y2="${(cy + Math.sin(a) * r2).toFixed(2)}"/>`;
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--ic-sun)"/><g stroke="var(--ic-sun)" stroke-width="1.8" stroke-linecap="round">${rays}</g>`;
};
const MOON = (s = 1, tx = 0, ty = 0) => `<path transform="translate(${tx} ${ty}) scale(${s})" d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="var(--ic-moon)"/>`;
const drops = (xs, c = 'var(--ic-rain)') => `<g stroke="${c}" stroke-width="1.8" stroke-linecap="round">${xs.map((x) => `<line x1="${x}" y1="19.5" x2="${x - 1}" y2="22"/>`).join('')}</g>`;

export function icon(kind, isDay = true) {
  let body;
  switch (kind) {
    case 'clear': body = isDay ? SUN(12, 12, 4.5) : MOON(); break;
    case 'partly': body = (isDay ? SUN(8, 8, 3) : MOON(0.5, 1, 1)) + `<g transform="translate(4.5 5) scale(.78)">${CLOUD}</g>`; break;
    case 'cloud': body = CLOUD; break;
    case 'fog': body = `<g transform="translate(0 -2)">${CLOUD}</g><g stroke="var(--ic-cloud)" stroke-width="1.8" stroke-linecap="round"><line x1="5" y1="19" x2="19" y2="19"/><line x1="8" y1="22" x2="16" y2="22"/></g>`; break;
    case 'drizzle': body = `<g transform="translate(0 -2)">${CLOUD}</g>${drops([9, 14])}`; break;
    case 'rain': body = `<g transform="translate(0 -2)">${CLOUD}</g>${drops([8.5, 12.5, 16.5])}`; break;
    case 'snow': body = `<g transform="translate(0 -2)">${CLOUD}</g><g fill="var(--ic-snow)"><circle cx="8.5" cy="20" r="1.2"/><circle cx="12.5" cy="21.5" r="1.2"/><circle cx="16.5" cy="20" r="1.2"/></g>`; break;
    case 'storm': body = `<g transform="translate(0 -2)">${CLOUD}</g><polygon points="13,15 9.5,20.5 12.2,20.5 11,24 15.5,18.5 12.8,18.5" fill="var(--ic-sun)"/>`; break;
    default: body = CLOUD;
  }
  return `<svg class="wicon" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}
