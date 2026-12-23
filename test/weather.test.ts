import { afterAll, describe, expect, it } from "vitest";
import { instructions } from "../src/genie/prompt.ts";
import { openMeteo, weatherFact } from "../src/genie/weather.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("weather");
afterAll(() => pool.end());

/** A stand-in for Open-Meteo that counts its calls and records the address asked. */
function fakeFetch(body: unknown, ok = true) {
  const calls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
  }) as typeof fetch;
  return { impl, calls };
}

describe("weather for suggestions", () => {
  it("reads Open-Meteo, sends only the city centre, and asks each city once per half hour", async () => {
    const { impl, calls } = fakeFetch({ current: { temperature_2m: 24.6, weather_code: 63 } });
    const weather = openMeteo(impl);
    expect(await weather("Pune")).toEqual({ temperature: 25, sky: "rain", raining: true });
    expect(await weather("Pune")).toEqual({ temperature: 25, sky: "rain", raining: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/latitude=18\.53&longitude=73\.88&current=temperature_2m,weather_code$/);
  });

  it("gives null, never an error, when the service fails or the city is unknown", async () => {
    expect(await openMeteo(fakeFetch({}, false).impl)("Pune")).toBeNull();
    expect(await openMeteo((async () => { throw new Error("offline"); }) as typeof fetch)("Pune")).toBeNull();
    expect(await openMeteo(fakeFetch({ current: { temperature_2m: 20, weather_code: 0 } }).impl)("Atlantis")).toBeNull();
  });

  it("suggests hot food in rain or cold, cool food in heat, and nothing extra otherwise", () => {
    expect(weatherFact("Pune", { temperature: 25, sky: "rain", raining: true })).toContain("something hot");
    expect(weatherFact("Delhi", { temperature: 12, sky: "fog", raining: false })).toContain("something hot");
    expect(weatherFact("Chennai", { temperature: 36, sky: "clear sky", raining: false })).toContain("something cool");
    expect(weatherFact("Bengaluru", { temperature: 26, sky: "cloudy", raining: false })).toBe("Weather in Bengaluru now: 26°C, cloudy. Mention the weather only when suggesting.");
    expect(weatherFact("Pune", null)).toBeNull();
  });

  it("puts the weather in Genie's facts, and leaves it out when there is none", async () => {
    const user = await insertUser(pool, { city: "Mumbai" });
    const rainy = async () => ({ temperature: 27, sky: "rain", raining: true });
    expect(await instructions(pool, user, [], {}, rainy)).toContain("- Weather in Mumbai now: 27°C, rain. On a day like this, prefer something hot");
    expect(await instructions(pool, user, [], {}, async () => null)).not.toContain("Weather in");
    expect(await instructions(pool, user, [], {}, async () => { throw new Error("down"); })).not.toContain("Weather in");
  });
});
