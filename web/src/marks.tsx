import type { Allergen } from "../../src/safety/allergens.ts";

export type VegType = "veg" | "egg" | "nonveg";
const MEANING: Record<VegType, string> = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

/** The mark printed on food packets in India: a green dot, or a brown triangle for meat. */
export function Mark({ type, silent = false }: { type: VegType; silent?: boolean }) {
  return (
    <svg className={`mark ${type}`} viewBox="0 0 16 16" {...(silent ? { "aria-hidden": true } : { role: "img", "aria-label": MEANING[type] })}>
      <rect x="1" y="1" width="14" height="14" rx="1" fill="#fff" stroke="currentColor" strokeWidth="1.800" />
      {type === "nonveg" ? <path d="M8 3.800 12.300 11.800H3.700z" fill="currentColor" /> : <circle cx="8" cy="8" r="3.900" fill="currentColor" />}
    </svg>
  );
}

/** What sits in each bowl of the plate. */
export const FOOD: Record<Allergen, React.ReactNode> = {
  dairy: <><ellipse cx="24" cy="25" rx="18" ry="15" fill="#fffdf6" /><path d="M13 25c0-7 17-9 19-2s-12 8-12 3 7-4 7-1" fill="none" stroke="#d9d2bd" strokeWidth="2.200" strokeLinecap="round" /></>,
  gluten: <><circle cx="24" cy="24" r="17" fill="#e3b873" /><g fill="#a8692c"><circle cx="17" cy="19" r="2.600" /><circle cx="29" cy="16" r="1.800" /><circle cx="31" cy="27" r="3" /><circle cx="21" cy="31" r="2" /><circle cx="24" cy="23" r="1.500" /></g></>,
  soy: <g fill="#a9bf5a" stroke="#6f8530" strokeWidth="1.300"><ellipse cx="17" cy="18" rx="7.500" ry="6" /><ellipse cx="31" cy="17" rx="7" ry="6" /><ellipse cx="13" cy="30" rx="7" ry="6" /><ellipse cx="35" cy="29" rx="7" ry="6" /><ellipse cx="24" cy="26" rx="7.500" ry="6.200" /><ellipse cx="24" cy="36" rx="7" ry="5.500" /></g>,
  peanut: <g fill="#d39a52" stroke="#8d5a22" strokeWidth="1.300"><path d="M9 21c0-7 8-9 12-5 3 3 6 2 9 1 7-2 11 3 9 8s-8 6-12 3c-3-2-5-2-8 0-5 3-10 0-10-7z" /><path d="M13 19v6M18 18v8M31 21v6M36 20v5" fill="none" strokeWidth="1" /></g>,
  tree_nut: <g fill="#a5602c" stroke="#6f3a13" strokeWidth="1.200"><path d="M17 8c6 5 8 11 5 17s-12 6-14 0 3-12 9-17z" /><path d="M32 13c5 5 8 11 5 17s-12 7-14 1 3-13 9-18z" /><path d="M17 13c1 4 1 8-1 13M32 19c1 4 1 7-1 12" fill="none" strokeWidth="1" /></g>,
  egg: <><path d="M9 22c0-8 9-13 17-11s15 8 13 16-9 11-17 10S9 31 9 22z" fill="#fff" /><circle cx="25" cy="23" r="7.500" fill="#f79a00" /></>,
  shellfish: <><path d="M36 13c-13-6-26 1-26 12 0 8 8 13 16 11 5-1 6-6 2-7-6-1-9-3-8-7 1-5 9-6 16-3z" fill="#f0764a" /><path d="M29 12l-3 7M20 14l2 7M13 20l7 4M12 29l8-2M19 36l3-8" stroke="#b8431c" strokeWidth="1.500" fill="none" /><path d="M36 13l5-6M36 13l7-1" stroke="#b8431c" strokeWidth="1.500" strokeLinecap="round" /></>,
  fish: <><path d="M6 24c6-11 20-13 28-3l8-7v20l-8-7c-8 10-22 8-28-3z" fill="#5d8fae" /><path d="M20 16c3 5 3 11 0 16" stroke="#38627c" strokeWidth="1.500" fill="none" /><circle cx="13" cy="22" r="1.900" fill="#1f3a4a" /></>,
};
