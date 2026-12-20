
import { CONFIG, WMO } from "./config.js";

// ==========================================
// CONSTANTS
// ==========================================

const CACHE = new Map();
const PENDING_REQUESTS = new Map();

const CACHE_LIMIT = 30;
const CACHE_TIME = 10 * 60 * 1000;
const GEOCODE_CACHE_TIME = 60 * 60 * 1000;
const REQUEST_TIMEOUT = 15000;

// ==========================================
// VALIDATION HELPERS
// ==========================================

function isValidNumber(value) {
  return (
    value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value))
  );
}

function cleanText(value) {
  return String(value ?? "").trim();
}

function makeCacheKey(value) {
  return cleanText(value).toLowerCase();
}

function validateCoordinates(latitude, longitude) {
  if (!isValidNumber(latitude) || !isValidNumber(longitude)) {
    throw new Error("Invalid location coordinates.");
  }

  const lat = Number(latitude);
  const lon = Number(longitude);

  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error("Coordinates are outside valid limits.");
  }

  return { lat, lon };
}

// ==========================================
// CACHE MANAGEMENT
// ==========================================

function getCache(key) {
  const item = CACHE.get(key);

  if (!item) return null;

  if (Date.now() >= item.expiry) {
    CACHE.delete(key);
    return null;
  }

  // Refresh recently used item.
  CACHE.delete(key);
  CACHE.set(key, item);

  return item.data;
}

function setCache(key, data, duration = CACHE_TIME) {
  CACHE.delete(key);

  while (CACHE.size >= CACHE_LIMIT) {
    const oldestKey = CACHE.keys().next().value;
    CACHE.delete(oldestKey);
  }

  CACHE.set(key, {
    data,
    expiry: Date.now() + duration
  });
}

async function cachedRequest(
  key,
  request,
  duration = CACHE_TIME
) {
  const cached = getCache(key);

  if (cached !== null) {
    return cached;
  }

  if (PENDING_REQUESTS.has(key)) {
    return PENDING_REQUESTS.get(key);
  }

  const promise = Promise.resolve()
    .then(request)
    .then(data => {
      setCache(key, data, duration);
      return data;
    })
    .finally(() => {
      PENDING_REQUESTS.delete(key);
    });

  PENDING_REQUESTS.set(key, promise);

  return promise;
}

// ==========================================
// API REQUEST HANDLER
// ==========================================

async function getJSON(url, options = {}) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT);

  const externalSignal = options.signal;

  const abortRequest = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener(
        "abort",
        abortRequest,
        { once: true }
      );
    }
  }

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error(
          "Too many requests. Try again later."
        );
      }

      if (response.status >= 500) {
        throw new Error(
          "Weather service is temporarily unavailable."
        );
      }

      throw new Error(
        `Request failed: ${response.status}`
      );
    }

    try {
      return await response.json();
    } catch {
      throw new Error(
        "Invalid response received from server."
      );
    }

  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(
        externalSignal?.aborted
          ? "Request cancelled."
          : "Request timed out. Please try again."
      );
    }

    if (error instanceof TypeError) {
      throw new Error(
        "Network error. Check your internet connection."
      );
    }

    throw error;

  } finally {
    clearTimeout(timeout);

    externalSignal?.removeEventListener(
      "abort",
      abortRequest
    );
  }
}

// ==========================================
// CITY SEARCH
// ==========================================

export async function searchCities(query, options = {}) {
  const search = cleanText(query);

  if (search.length < 2) return [];

  const key = makeCacheKey(`search:${search}`);

  return cachedRequest(
    key,
    async () => {
      const url = new URL(CONFIG.api.geocoding);

      url.searchParams.set("name", search);
      url.searchParams.set("count", "8");
      url.searchParams.set("language", "en");
      url.searchParams.set("format", "json");

      const data = await getJSON(url, options);

      if (!Array.isArray(data.results)) {
        return [];
      }

      const unique = new Map();

      for (const place of data.results) {
        if (
          !isValidNumber(place.latitude) ||
          !isValidNumber(place.longitude)
        ) {
          continue;
        }

        const locationKey =
          `${place.latitude},${place.longitude}`;

        if (unique.has(locationKey)) continue;

        unique.set(locationKey, {
          name: place.name || "Unknown",
          country: place.country || "",
          admin1: place.admin1 || "",
          latitude: Number(place.latitude),
          longitude: Number(place.longitude),
          timezone: place.timezone || "auto"
        });
      }

      return [...unique.values()];
    },
    GEOCODE_CACHE_TIME
  );
}

// ==========================================
// REVERSE GEOCODING
// ==========================================

export async function reverseGeocode(
  latitude,
  longitude,
  options = {}
) {
  const { lat, lon } = validateCoordinates(
    latitude,
    longitude
  );

  const key = makeCacheKey(
    `reverse:${lat}:${lon}`
  );

  return cachedRequest(
    key,
    async () => {
      const url = new URL(
        CONFIG.api.reverseGeocoding
      );

      url.searchParams.set("latitude", lat);
      url.searchParams.set("longitude", lon);
      url.searchParams.set("language", "en");
      url.searchParams.set("format", "json");

      const data = await getJSON(url, options);

      const address = data.address || {};

      return {
        name:
          data.name ||
          address.city ||
          address.town ||
          address.village ||
          address.municipality ||
          address.county ||
          "Unknown location",

        country: address.country || "",
        latitude: lat,
        longitude: lon
      };
    },
    GEOCODE_CACHE_TIME
  );
}

// ==========================================
// WEATHER FORECAST
// ==========================================

export async function getWeather(
  latitude,
  longitude,
  options = {}
) {
  const { lat, lon } = validateCoordinates(
    latitude,
    longitude
  );

  const key = makeCacheKey(
    `weather:${lat}:${lon}`
  );

  return cachedRequest(
    key,
    async () => {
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

      const data = await getJSON(url, options);

      if (
        !data ||
        !data.current ||
        !data.hourly ||
        !data.daily
      ) {
        throw new Error(
          "Incomplete weather data received."
        );
      }

      const requiredArrays = [
        [data.hourly, "time"],
        [data.hourly, "temperature_2m"],
        [data.daily, "time"],
        [data.daily, "temperature_2m_max"],
        [data.daily, "temperature_2m_min"]
      ];

      for (const [section, property] of requiredArrays) {
        if (!Array.isArray(section[property])) {
          throw new Error(
            "Invalid weather forecast data received."
          );
        }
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
    }
  );
}

// ==========================================
// WEATHER DESCRIPTION
// ==========================================

export function describe(code) {
  if (!isValidNumber(code)) {
    return {
      description: "Unknown weather",
      icon: "cloud",
      type: "cloudy"
    };
  }

  const item = WMO.find(
    weather => Number(weather.code) === Number(code)
  );

  return item || {
    description: "Unknown weather",
    icon: "cloud",
    type: "cloudy"
  };
}

// ==========================================
// TEMPERATURE CONVERSION
// ==========================================

export function toF(celsius) {
  if (!isValidNumber(celsius)) return null;

  return (Number(celsius) * 9 / 5) + 32;
}

// ==========================================
// FORMATTING HELPERS
// ==========================================

export function fmtTemp(value, unit = "C") {
  if (!isValidNumber(value)) return "--";

  const normalizedUnit =
    String(unit).toUpperCase() === "F" ? "F" : "C";

  return `${Math.round(Number(value))}°${normalizedUnit}`;
}

export function fmtWind(value) {
  if (!isValidNumber(value)) return "--";

  return `${Math.round(Number(value))} km/h`;
}

export function fmtVisibility(value) {
  if (!isValidNumber(value)) return "--";

  return `${(Number(value) / 1000).toFixed(1)} km`;
}

// ==========================================
// WIND DIRECTION
// ==========================================

export function compass(degrees) {
  if (!isValidNumber(degrees)) return "--";

  const directions = [
    "N", "NE", "E", "SE",
    "S", "SW", "W", "NW"
  ];

  const normalized =
    ((Number(degrees) % 360) + 360) % 360;

  return directions[
    Math.round(normalized / 45) % 8
  ];
}

// ==========================================
// UV INDEX
// ==========================================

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

// ==========================================
// DATE AND TIME
// ==========================================

export function fmtClock(value) {
  if (!value) return "--";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "--";
  }

  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function dayName(value) {
  if (!value) return "--";

  const date = new Date(`${value}T12:00:00`);

  if (Number.isNaN(date.getTime())) {
    return "--";
  }

  return date.toLocaleDateString("en-US", {
    weekday: "long"
  });
}

export function shortDate(value) {
  if (!value) return "--";

  const date = new Date(`${value}T12:00:00`);

  if (Number.isNaN(date.getTime())) {
    return "--";
  }

  return date.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short"
  });
}

// ==========================================
// WEATHER ICON
// ==========================================

export function icon(code) {
  return describe(code).icon || "cloud";
}
