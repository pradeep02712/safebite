import { afterAll, describe, expect, it } from "vitest";
import { instructions } from "../src/genie/prompt.ts";
import { baseName } from "../web/src/menu.ts";
import { openMeteo, SUITS, weatherFact } from "../src/genie/weather.ts";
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

  it("names only dishes that are sold in the user's city and pass their food rules", async () => {
    const { rows } = await pool.query("select d.name, r.city, d.allergens, d.jain_friendly from dishes d join restaurants r on r.id = d.restaurant_id where r.is_open");
    const sold = new Set(rows.map((d) => baseName(d.name)));
    expect(Object.values(SUITS).flat().filter((name) => !sold.has(name))).toEqual([]);
    for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
      for (const [temperature, raining] of [[24, true], [36, false]] as const) {
        const user = await insertUser(pool, { city, diet: "jain" });
        const facts = await instructions(pool, user, ["tree_nut"], {}, async () => ({ temperature, sky: "x", raining }));
        const named = /such as ([^.]+)\./.exec(/- Weather in.*/.exec(facts)![0])?.[1]?.split(", ") ?? [];
        expect(named.length, `${city} ${temperature}`).toBeGreaterThan(0);
        for (const name of named) expect(rows.some((d) => baseName(d.name) === name && d.city === city && d.jain_friendly && !d.allergens.includes("tree_nut")), `${name} in ${city}`).toBe(true);
      }
    }
  });

  it("puts the weather in Genie's facts, and leaves it out when there is none", async () => {
    const user = await insertUser(pool, { city: "Mumbai" });
    const rainy = async () => ({ temperature: 27, sky: "rain", raining: true });
    expect(await instructions(pool, user, [], {}, rainy)).toContain("- Weather in Mumbai now: 27°C, rain. On a day like this, prefer something hot");
    expect(await instructions(pool, user, [], {}, async () => null)).not.toContain("Weather in");
    expect(await instructions(pool, user, [], {}, async () => { throw new Error("down"); })).not.toContain("Weather in");
  });
});
