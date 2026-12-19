
import { CONFIG, WMO } from "./config.js";

const CACHE = new Map();
const CACHE_LIMIT = 30;
const CACHE_TIME = 10 * 60 * 1000;
const REQUEST_TIMEOUT = 15000;

const pendingRequests = new Map();

function isValidNumber(value) {
  return value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value));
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

  if (Date.now() >= item.expiry) {
    CACHE.delete(key);
    return null;
  }

  CACHE.delete(key);
  CACHE.set(key, item);

  return item.data;
}

function setCache(key, data, duration = CACHE_TIME) {
  if (CACHE.has(key)) {
    CACHE.delete(key);
  }

  while (CACHE.size >= CACHE_LIMIT) {
    CACHE.delete(CACHE.keys().next().value);
  }

  CACHE.set(key, {
    data,
    expiry: Date.now() + duration
  });
}

async function getJSON(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT
  );

  const externalSignal = options.signal;

  const abortRequest = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", abortRequest, {
        once: true
      });
    }
  }

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error("Too many requests. Try again later.");
      }

      if (response.status >= 500) {
        throw new Error("Weather service is unavailable.");
      }

      throw new Error(`Request failed: ${response.status}`);
    }

    try {
      return await response.json();
    } catch {
      throw new Error("Invalid response received from server.");
    }

  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Request cancelled or timed out.");
    }

    throw error;

  } finally {
    clearTimeout(timeout);

    if (externalSignal) {
      externalSignal.removeEventListener("abort", abortRequest);
    }
  }
}

async function cachedRequest(key, request, duration = CACHE_TIME) {
  const cached = getCache(key);

  if (cached !== null) {
    return cached;
  }

  if (pendingRequests.has(key)) {
    return pendingRequests.get(key);
  }

  const promise = (async () => {
    try {
      const data = await request();
      setCache(key, data, duration);
      return data;
    } finally {
      pendingRequests.delete(key);
    }
  })();

  pendingRequests.set(key, promise);

  return promise;
}

export async function searchCities(query) {
  const search = cleanText(query);

  if (search.length < 2) return [];

  const key = makeCacheKey(`search:${search}`);

  return cachedRequest(key, async () => {
    const url = new URL(CONFIG.api.geocoding);

    url.searchParams.set("name", search);
    url.searchParams.set("count", "8");
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");

    const data = await getJSON(url);

    const results = Array.isArray(data.results)
      ? data.results
      : [];

    const unique = new Map();

    for (const place of results) {
      if (
        !isValidNumber(place.latitude) ||
        !isValidNumber(place.longitude)
      ) {
        continue;
      }

      const locationKey =
        `${place.latitude},${place.longitude}`;

      if (!unique.has(locationKey)) {
        unique.set(locationKey, {
          name: place.name || "Unknown",
          country: place.country || "",
          admin1: place.admin1 || "",
          latitude: Number(place.latitude),
          longitude: Number(place.longitude),
          timezone: place.timezone || "auto"
        });
      }
    }

    return [...unique.values()];
  }, 60 * 60 * 1000);
}

export async function reverseGeocode(latitude, longitude) {
  if (!isValidNumber(latitude) || !isValidNumber(longitude)) {
    throw new Error("Invalid coordinates.");
  }

  const lat = Number(latitude);
  const lon = Number(longitude);

  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error("Coordinates are outside valid limits.");
  }

  const key = makeCacheKey(`reverse:${lat}:${lon}`);

  return cachedRequest(key, async () => {
    const url = new URL(CONFIG.api.reverseGeocoding);

    url.searchParams.set("latitude", lat);
    url.searchParams.set("longitude", lon);
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");

    const data = await getJSON(url);

    return {
      name:
        data.name ||
        data.address?.city ||
        data.address?.town ||
        data.address?.village ||
        "Unknown location",

      country: data.address?.country || "",
      latitude: lat,
      longitude: lon
    };
  }, 60 * 60 * 1000);
}

export async function getWeather(latitude, longitude) {
  if (!isValidNumber(latitude) || !isValidNumber(longitude)) {
    throw new Error("Invalid location coordinates.");
  }

  const lat = Number(latitude);
  const lon = Number(longitude);

  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error("Invalid geographic coordinates.");
  }

  const key = makeCacheKey(`weather:${lat}:${lon}`);

  return cachedRequest(key, async () => {
    const url = new URL(CONFIG.api.forecast);

    url.searchParams.set("latitude", lat);
    url.searchParams.set("longitude", lon);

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

    if (!data.current || !data.hourly || !data.daily) {
      throw new Error("Incomplete weather data received.");
    }

    return {
      latitude: data.latitude,
      longitude: data.longitude,
      timezone: data.timezone || "auto",

      current: data.current,
      hourly: data.hourly,
      daily: data.daily,

      units: {
        current: data.current_units || {},
        hourly: data.hourly_units || {},
        daily: data.daily_units || {}
      }
    };
  });
}

export function describe(code) {
  const weatherCode = Number(code);

  const item = WMO.find(
    weather => Number(weather.code) === weatherCode
  );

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

  return `${Math.round(Number(value))}°${unit}`;
}

export function fmtWind(value) {
  if (!isValidNumber(value)) return "--";

  return `${Math.round(Number(value))} km/h`;
}

export function fmtVisibility(value) {
  if (!isValidNumber(value)) return "--";

  return `${(Number(value) / 1000).toFixed(1)} km`;
}

export function compass(degrees) {
  if (!isValidNumber(degrees)) return "--";

  const directions = [
    "N", "NE", "E", "SE",
    "S", "SW", "W", "NW"
  ];

  const normalized = ((Number(degrees) % 360) + 360) % 360;

  const index = Math.round(normalized / 45) % 8;

  return directions[index];
}

export function uvLabel(value) {
  if (!isValidNumber(value)) return "Unknown";

  const uv = Number(value);

  if (uv < 0) return "Unknown";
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
  return describe(code).icon || "cloud";
}
