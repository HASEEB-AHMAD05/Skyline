// config.js — centralized configuration (API URLs, defaults, WMO weather code map)

/** Recursively freeze an object so config can't be mutated by accident. */
const deepFreeze = (obj) => {
  Object.values(obj).forEach((v) => {
    if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  });
  return Object.freeze(obj);
};

const MINUTE = 60 * 1000;

export const CONFIG = deepFreeze({
  api: {
    forecast: 'https://api.open-meteo.com/v1/forecast',
    geocoding: 'https://geocoding-api.open-meteo.com/v1/search',
    reverseGeocoding: 'https://api.bigdatacloud.net/data/reverse-geocode-client',
    timeoutMs: 10_000,          // abort requests that hang
    retries: 1,                 // retry once on network failure
  },

  // Query parameters for the forecast API (keeps URL-building out of other files)
  forecastParams: {
    current: [
      'temperature_2m', 'apparent_temperature', 'relative_humidity_2m',
      'precipitation', 'weather_code', 'wind_speed_10m', 'wind_direction_10m',
      'is_day',
    ].join(','),
    hourly: ['temperature_2m', 'precipitation_probability', 'weather_code', 'is_day'].join(','),
    daily: [
      'weather_code', 'temperature_2m_max', 'temperature_2m_min',
      'precipitation_probability_max', 'sunrise', 'sunset', 'uv_index_max',
    ].join(','),
    timezone: 'auto',
    forecastDays: 7,
  },

  geocoding: {
    count: 6,                   // number of search suggestions
    language: 'en',
    minQueryLength: 2,
  },

  // Used on first visit when nothing has been saved yet
  defaultPlace: { name: 'London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 },
  defaultUnit: 'c',             // 'c' | 'f'
  defaultTheme: 'system',       // 'light' | 'dark' | 'system'

  units: {
    c: { temperature: 'celsius',    wind: 'kmh', precipitation: 'mm',   symbol: '°C', windLabel: 'km/h' },
    f: { temperature: 'fahrenheit', wind: 'mph', precipitation: 'inch', symbol: '°F', windLabel: 'mph' },
  },

  validUnits: ['c', 'f'],
  validThemes: ['light', 'dark', 'system'],

  cacheMs: 5 * MINUTE,          // reuse a fetched forecast for 5 minutes
  suggestionDebounceMs: 300,
  hourlyCount: 24,

  storageKeys: {
    theme: 'skyline.theme',
    unit: 'skyline.unit',
    place: 'skyline.place',
  },
});

// WMO weather interpretation codes -> [label, icon kind, sky theme]
export const WMO = deepFreeze({
  0:  ['Clear sky',           'clear',   'clear'],
  1:  ['Mainly clear',        'clear',   'clear'],
  2:  ['Partly cloudy',       'partly',  'cloud'],
  3:  ['Overcast',            'cloud',   'cloud'],
  45: ['Fog',                 'fog',     'fog'],
  48: ['Rime fog',            'fog',     'fog'],
  51: ['Light drizzle',       'drizzle', 'rain'],
  53: ['Drizzle',             'drizzle', 'rain'],
  55: ['Heavy drizzle',       'drizzle', 'rain'],
  56: ['Light freezing drizzle', 'drizzle', 'rain'],
  57: ['Freezing drizzle',    'drizzle', 'rain'],
  61: ['Light rain',          'rain',    'rain'],
  63: ['Rain',                'rain',    'rain'],
  65: ['Heavy rain',          'rain',    'rain'],
  66: ['Light freezing rain', 'rain',    'rain'],
  67: ['Freezing rain',       'rain',    'rain'],
  71: ['Light snow',          'snow',    'snow'],
  73: ['Snow',                'snow',    'snow'],
  75: ['Heavy snow',          'snow',    'snow'],
  77: ['Snow grains',         'snow',    'snow'],
  80: ['Light rain showers',  'rain',    'rain'],
  81: ['Rain showers',        'rain',    'rain'],
  82: ['Violent rain showers','rain',    'rain'],
  85: ['Light snow showers',  'snow',    'snow'],
  86: ['Heavy snow showers',  'snow',    'snow'],
  95: ['Thunderstorm',        'storm',   'storm'],
  96: ['Thunderstorm, slight hail', 'storm', 'storm'],
  99: ['Thunderstorm, heavy hail',  'storm', 'storm'],
});

const UNKNOWN_WEATHER = Object.freeze(['Unknown', 'cloud', 'cloud']);

/** Safe lookup: never returns undefined, even for unexpected codes. */
export function getWeather(code) {
  const [label, icon, sky] = WMO[code] ?? UNKNOWN_WEATHER;
  return { label, icon, sky };
}

/** Return `value` if it's one of `allowed`, otherwise `fallback`. Handy for localStorage values. */
export function pickValid(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}
