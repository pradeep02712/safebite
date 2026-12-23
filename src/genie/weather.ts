import { AREAS, type City } from "../accounts/cities.ts";

export interface Weather {
  temperature: number;
  /** What it is doing outside, in words: "rain", "clear sky". */
  sky: string;
  raining: boolean;
}

/** Current weather in a city, or null when it is not known. Never throws: suggestions work without it. */
export type WeatherSource = (city: string) => Promise<Weather | null>;

/** WMO weather codes, as Open-Meteo reports them. */
function describe(code: number): { sky: string; raining: boolean } {
  if (code === 0) return { sky: "clear sky", raining: false };
  if (code <= 3) return { sky: "cloudy", raining: false };
  if (code <= 48) return { sky: "fog", raining: false };
  if (code <= 67 || (code >= 80 && code <= 82)) return { sky: "rain", raining: true };
  if (code <= 86) return { sky: "snow", raining: true };
  return { sky: "thunderstorm", raining: true };
}

/** The middle of the areas we know, which is close enough for weather. Only the city is sent, never the user's address. */
function centre(city: string): { lat: number; lng: number } | null {
  if (!Object.hasOwn(AREAS, city)) return null;
  const points = Object.values(AREAS[city as City]);
  const mean = (pick: (p: { lat: number; lng: number }) => number) => Math.round((points.reduce((s, p) => s + pick(p), 0) / points.length) * 100) / 100;
  return { lat: mean((p) => p.lat), lng: mean((p) => p.lng) };
}

/**
 * Weather from Open-Meteo, which needs no key. Each city is asked at most every 30 minutes, and a slow answer is
 * given up after 1.5 seconds so the chat never waits for it.
 */
export function openMeteo(fetchImpl: typeof fetch = fetch, minutes = 30): WeatherSource {
  const cache = new Map<string, { at: number; weather: Weather | null }>();
  return async (city) => {
    const hit = cache.get(city);
    if (hit && Date.now() - hit.at < minutes * 60_000) return hit.weather;
    const at = centre(city);
    if (!at) return null;
    let weather: Weather | null = null;
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${at.lat}&longitude=${at.lng}&current=temperature_2m,weather_code`;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        const body = (await res.json()) as { current?: { temperature_2m?: unknown; weather_code?: unknown } };
        const { temperature_2m: t, weather_code: code } = body.current ?? {};
        if (typeof t === "number" && typeof code === "number") weather = { temperature: Math.round(t), ...describe(code) };
      }
    } catch {
      // Offline or slow: suggest without the weather.
    }
    cache.set(city, { at: Date.now(), weather });
    return weather;
  };
}

/** Dishes that suit the weather. A test checks that restaurants sell every one of them. */
export const SUITS = {
  hot: ["Hyderabadi Chicken Biryani", "Veg Dum Biryani", "Egg Biryani", "Butter Chicken", "Dal Makhani", "Paneer Butter Masala", "Idli Sambar", "Masala Dosa", "Pav Bhaji", "Millet Khichdi", "Veg Hakka Noodles", "Veg Thali", "Medu Vada"],
  cool: ["Fruit Custard", "Rasmalai", "Quinoa Salad", "Paneer Tikka Salad", "Sprouts Chaat", "Bhel Puri", "Grilled Chicken Bowl", "Lemon Rice", "Idli Sambar", "Schezwan Fried Rice"],
} as const;

export const weatherCallsFor = (weather: Weather | null): keyof typeof SUITS | null =>
  !weather ? null : weather.raining || weather.temperature <= 18 ? "hot" : weather.temperature >= 32 ? "cool" : null;

/** A line for Genie's facts. `dishes` are those that suit the weather and that this user can order. */
export function weatherFact(city: string, weather: Weather | null, dishes: readonly string[] = []): string | null {
  if (!weather) return null;
  const wanted = weatherCallsFor(weather);
  const hint = wanted && `On a day like this, prefer something ${wanted === "hot" ? "hot" : "cool or light"}${dishes.length > 0 ? `, such as ${dishes.join(", ")}` : ""}.`;
  return `Weather in ${city} now: ${weather.temperature}°C, ${weather.sky}.${hint ? ` ${hint}` : ""} Mention the weather only when suggesting.`;
}
