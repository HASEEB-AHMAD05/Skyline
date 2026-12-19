// config.js — centralized configuration (API URLs, defaults, WMO weather code map)

export const CONFIG = {
  api: {
    forecast: 'https://api.open-meteo.com/v1/forecast',
    geocoding: 'https://geocoding-api.open-meteo.com/v1/search',
    reverseGeocoding: 'https://api.bigdatacloud.net/data/reverse-geocode-client',
  },
  // Used on first visit when nothing has been saved yet
  defaultPlace: { name: 'London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 },
  defaultUnit: 'c',            // 'c' | 'f'
  defaultTheme: 'system',      // 'light' | 'dark' | 'system'
  cacheMs: 5 * 60 * 1000,      // reuse a fetched forecast for 5 minutes
  suggestionDebounceMs: 300,
  hourlyCount: 24,
  storageKeys: { theme: 'skyline.theme', unit: 'skyline.unit', place: 'skyline.place' },
};

// WMO weather interpretation codes -> [label, icon kind, sky theme]
export const WMO = {
  0: ['Clear sky', 'clear', 'clear'],
  1: ['Mainly clear', 'clear', 'clear'],
  2: ['Partly cloudy', 'partly', 'cloud'],
  3: ['Overcast', 'cloud', 'cloud'],
  45: ['Fog', 'fog', 'fog'],
  48: ['Rime fog', 'fog', 'fog'],
  51: ['Light drizzle', 'drizzle', 'rain'],
  53: ['Drizzle', 'drizzle', 'rain'],
  55: ['Heavy drizzle', 'drizzle', 'rain'],
  56: ['Freezing drizzle', 'drizzle', 'rain'],
  57: ['Freezing drizzle', 'drizzle', 'rain'],
  61: ['Light rain', 'rain', 'rain'],
  63: ['Rain', 'rain', 'rain'],
  65: ['Heavy rain', 'rain', 'rain'],
  66: ['Freezing rain', 'rain', 'rain'],
  67: ['Freezing rain', 'rain', 'rain'],
  71: ['Light snow', 'snow', 'snow'],
  73: ['Snow', 'snow', 'snow'],
  75: ['Heavy snow', 'snow', 'snow'],
  77: ['Snow grains', 'snow', 'snow'],
  80: ['Rain showers', 'rain', 'rain'],
  81: ['Rain showers', 'rain', 'rain'],
  82: ['Violent showers', 'rain', 'rain'],
  85: ['Snow showers', 'snow', 'snow'],
  86: ['Heavy snow showers', 'snow', 'snow'],
  95: ['Thunderstorm', 'storm', 'storm'],
  96: ['Thunderstorm, hail', 'storm', 'storm'],
  99: ['Severe thunderstorm', 'storm', 'storm'],
};    haseeb
