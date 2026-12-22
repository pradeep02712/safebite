export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

const OTHER_NAMES: Record<string, City> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };

export function parseCity(name: string): City | null {
  const key = name.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === key) ?? (Object.hasOwn(OTHER_NAMES, key) ? OTHER_NAMES[key]! : null);
}
