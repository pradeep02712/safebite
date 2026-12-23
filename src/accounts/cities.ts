export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

/** Well-known areas with their approximate centres, so delivery time can start from near the user without a map service. */
export const AREAS: Record<City, Record<string, { lat: number; lng: number }>> = {
  Bengaluru: { "HSR Layout": { lat: 12.912, lng: 77.645 }, Indiranagar: { lat: 12.978, lng: 77.641 }, Jayanagar: { lat: 12.93, lng: 77.583 }, Koramangala: { lat: 12.935, lng: 77.624 }, Malleshwaram: { lat: 13.003, lng: 77.57 }, "MG Road": { lat: 12.975, lng: 77.606 } },
  Mumbai: { "Andheri East": { lat: 19.115, lng: 72.87 }, "Bandra West": { lat: 19.06, lng: 72.836 }, Chembur: { lat: 19.052, lng: 72.9 }, Dadar: { lat: 19.018, lng: 72.848 }, Kurla: { lat: 19.073, lng: 72.88 }, Powai: { lat: 19.118, lng: 72.906 } },
  Delhi: { "Civil Lines": { lat: 28.677, lng: 77.225 }, "Connaught Place": { lat: 28.632, lng: 77.22 }, "Hauz Khas": { lat: 28.549, lng: 77.2 }, "Karol Bagh": { lat: 28.652, lng: 77.19 }, "Lajpat Nagar": { lat: 28.57, lng: 77.243 }, "Rajouri Garden": { lat: 28.642, lng: 77.122 } },
  Hyderabad: { "Banjara Hills": { lat: 17.416, lng: 78.435 }, Begumpet: { lat: 17.444, lng: 78.463 }, Charminar: { lat: 17.362, lng: 78.475 }, Dilsukhnagar: { lat: 17.369, lng: 78.525 }, "Jubilee Hills": { lat: 17.431, lng: 78.407 }, Secunderabad: { lat: 17.44, lng: 78.498 } },
  Chennai: { Adyar: { lat: 13.001, lng: 80.257 }, "Anna Nagar": { lat: 13.085, lng: 80.21 }, Egmore: { lat: 13.073, lng: 80.261 }, Mylapore: { lat: 13.034, lng: 80.268 }, Nungambakkam: { lat: 13.06, lng: 80.242 }, "T. Nagar": { lat: 13.042, lng: 80.234 } },
  Pune: { Camp: { lat: 18.513, lng: 73.879 }, Hadapsar: { lat: 18.509, lng: 73.926 }, "Koregaon Park": { lat: 18.536, lng: 73.894 }, Kothrud: { lat: 18.507, lng: 73.808 }, Shivajinagar: { lat: 18.531, lng: 73.847 }, "Viman Nagar": { lat: 18.568, lng: 73.914 } },
};

/** The area saved as this position, or null for the city centre and for positions from elsewhere. */
export function areaAt(city: string, at: { lat: number; lng: number } | null): string | null {
  const areas = Object.hasOwn(AREAS, city) ? AREAS[city as City] : {};
  return Object.entries(areas).find(([, p]) => p.lat === at?.lat && p.lng === at.lng)?.[0] ?? null;
}

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/** The known area that a written address names first, or null. "HSR" and "Bandra" are enough. */
export function areaIn(city: string, address: string): { lat: number; lng: number } | null {
  const text = plain(address);
  const found = Object.entries(Object.hasOwn(AREAS, city) ? AREAS[city as City] : {})
    .map(([name, point]) => ({ point, at: text.indexOf(plain(name.replace(/ (?:East|West|Layout)$/, ""))) }))
    .filter((a) => a.at >= 0)
    .sort((a, b) => a.at - b.at);
  return found[0]?.point ?? null;
}

const OTHER_NAMES: Record<string, City> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };

export function parseCity(name: string): City | null {
  const key = name.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === key) ?? (Object.hasOwn(OTHER_NAMES, key) ? OTHER_NAMES[key]! : null);
}
