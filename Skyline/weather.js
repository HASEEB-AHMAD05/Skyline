import { CONFIG, WMO } from "./config.js";

const CACHE = new Map();
const CACHE_LIMIT = 30;

function isValidNumber(value) {
  return Number.isFinite(Number(value));
}

function cleanText(value) {
  return String(value ?? "").trim();
}

function makeCacheKey(key) {
  return cleanText(key).toLowerCase();
}

function getCache(key) {
  const item = CACHE.get(key);

  if (!item) return null;

  if (Date.now() > item.expiry) {
    CACHE.delete(key);
    return null;
  }

  CACHE.delete(key);
  CACHE.set(key, item);

  return item.data;
}

function setCache(key, data, duration = 600000) {
  if (CACHE.size >= CACHE_LIMIT) {
    const firstKey = CACHE.keys().next().value;
    CACHE.delete(firstKey);
  }

  CACHE.set(key, {
    data,
    expiry: Date.now() + duration
  });
}

async function getJSON(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      ...options,
      signal: options.signal || controller.signal
    });

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error("Too many requests. Please try again later.");
      }

      if (response.status >= 500) {
        throw new Error("Weather service is temporarily unavailable.");
      }

      throw new Error(`Request failed: ${response.status}`);
    }

    return await response.json();

  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Request timed out. Please try again.");
    }

    throw error;

  } finally {
    clearTimeout(timeout);
  }
}

export async function searchCities(query) {
  const search = cleanText(query);

  if (search.length < 2) return [];

  const cacheKey = makeCacheKey(`search:${search}`);
  const cached = getCache(cacheKey);

  if (cached) return cached;

  const url = new URL(CONFIG.api.geocoding);

  url.searchParams.set("name", search);
  url.searchParams.set("count", "8");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");

  const data = await getJSON(url);

  const results = (data.results || []).map(place => ({
    name: place.name || "Unknown",
    country: place.country || "",
    admin1: place.admin1 || "",
    latitude: place.latitude,
    longitude: place.longitude,
    timezone: place.timezone || "auto"
  }));

  const unique = results.filter((place, index, array) =>
    array.findIndex(item =>
      item.latitude === place.latitude &&
      item.longitude === place.longitude
    ) === index
  );

  setCache(cacheKey, unique, 3600000);

  return unique;
}

export async function reverseGeocode(latitude, longitude) {
  if (!isValidNumber(latitude) || !isValidNumber(longitude)) {
    throw new Error("Invalid coordinates.");
  }

  const cacheKey = makeCacheKey(`reverse:${latitude}:${longitude}`);
  const cached = getCache(cacheKey);

  if (cached) return cached;

  try {
    const url = new URL(CONFIG.api.reverseGeocoding);

    url.searchParams.set("latitude", latitude);
    url.searchParams.set("longitude", longitude);
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");

    const data = await getJSON(url);

    const result = {
      name: data.name || data.address?.city || data.address?.town || "Unknown location",
      country: data.address?.country || "",
      latitude: Number(latitude),
      longitude: Number(longitude)
    };

    setCache(cacheKey, result, 3600000);

    return result;

  } catch (error) {
    return {
      name: "Unknown location",
      country: "",
      latitude: Number(latitude),
      longitude: Number(longitude)
    };
  }
}

export async function getWeather(latitude, longitude) {
  if (!isValidNumber(latitude) || !isValidNumber(longitude)) {
    throw new Error("Invalid location coordinates.");
  }

  const cacheKey = makeCacheKey(`weather:${latitude}:${longitude}`);
  const cached = getCache(cacheKey);

  if (cached) return cached;

  const url = new URL(CONFIG.api.forecast);

  url.searchParams.set("latitude", latitude);
  url.searchParams.set("longitude", longitude);

  url.searchParams.set(
    "current",
    [
      "temperature_2m",
      "relative_humidity_2m",
      "apparent_temperature",
      "is_day",
      "precipitation",
      "weather_code",
      "cloud_cover",
      "pressure_msl",
      "wind_speed_10m",
      "wind_direction_10m"
    ].join(",")
  );

  url.searchParams.set(
    "hourly",
    [
      "temperature_2m",
      "relative_humidity_2m",
      "precipitation_probability",
      "weather_code",
      "wind_speed_10m"
    ].join(",")
  );

  url.searchParams.set(
    "daily",
    [
      "weather_code",
      "temperature_2m_max",
      "temperature_2m_min",
      "sunrise",
      "sunset",
      "uv_index_max",
      "precipitation_probability_max"
    ].join(",")
  );

  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "7");

  const data = await getJSON(url);

  const weather = {
    latitude: data.latitude,
    longitude: data.longitude,
    timezone: data.timezone,

    current: data.current || {},
    hourly: data.hourly || {},
    daily: data.daily || {},

    units: {
      current: data.current_units || {},
      hourly: data.hourly_units || {},
      daily: data.daily_units || {}
    }
  };

  setCache(cacheKey, weather, 600000);

  return weather;
}

export function describe(code) {
  const item = WMO.find(weather => weather.code === code);

  return item || {
    description: "Unknown weather",
    icon: "cloud",
    type: "cloudy"
  };
}

export function toF(celsius) {
  if (!isValidNumber(celsius)) return null;

  return (Number(celsius) * 9 / 5) + 32;
}

export function fmtTemp(value, unit = "C") {
  if (!isValidNumber(value)) return "--";

  const temperature = Number(value);

  return `${Math.round(temperature)}°${unit}`;
}

export function fmtWind(value) {
  if (!isValidNumber(value)) return "--";

  return `${Math.round(Number(value))} km/h`;
}

export function fmtVisibility(value) {
  if (!isValidNumber(value)) return "--";

  const km = Number(value) / 1000;

  return `${km.toFixed(1)} km`;
}

export function compass(degrees) {
  if (!isValidNumber(degrees)) return "--";

  const directions = [
    "N",
    "NE",
    "E",
    "SE",
    "S",
    "SW",
    "W",
    "NW"
  ];

  const index = Math.round(Number(degrees) / 45) % 8;

  return directions[index];
}

export function uvLabel(value) {
  if (!isValidNumber(value)) {
    return "Unknown";
  }

  const uv = Number(value);

  if (uv <= 2) return "Low";
  if (uv <= 5) return "Moderate";
  if (uv <= 7) return "High";
  if (uv <= 10) return "Very High";

  return "Extreme";
}

export function fmtClock(value) {
  if (!value) return "--";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "--";

  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function dayName(value) {
  if (!value) return "--";

  const date = new Date(`${value}T12:00:00`);

  if (Number.isNaN(date.getTime())) return "--";

  return date.toLocaleDateString("en-US", {
    weekday: "long"
  });
}

export function shortDate(value) {
  if (!value) return "--";

  const date = new Date(`${value}T12:00:00`);

  if (Number.isNaN(date.getTime())) return "--";

  return date.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short"
  });
}

export function icon(code) {
  const weather = describe(code);

  return weather.icon || "cloud";
}
