import type { CSSProperties } from "react";
import { AREAS, areaAt, CITIES, type City } from "../../src/accounts/cities.ts";
import { ALLERGENS } from "../../src/safety/allergens.ts";
import type { User } from "./api.ts";
import { Mark, type VegType } from "./marks.tsx";

const DIETS = {
  veg: { name: "Vegetarian", rule: "Vegetarian", mark: "veg" },
  jain: { name: "Jain", rule: "Jain", mark: "veg" },
  eggetarian: { name: "Veg and egg", rule: "Vegetarian and egg", mark: "egg" },
  nonveg: { name: "Everything", rule: "Eats everything", mark: "nonveg" },
} as const satisfies Record<User["diet"], { name: string; rule: string; mark: VegType }>;

export interface FoodRules {
  diet: keyof typeof DIETS | "";
  allergens: string[];
}

export interface ProfileForm extends FoodRules {
  city: City;
  /** Empty when the user did not choose one. Delivery time then starts from the city centre. */
  area: string;
  address: string;
  budget: string;
}

export const emptyFood: FoodRules = { diet: "", allergens: [] };
export const emptyProfile: ProfileForm = { ...emptyFood, city: "Bengaluru", area: "", address: "", budget: "" };
export const fromUser = (u: User): ProfileForm => ({ diet: u.diet, allergens: u.allergens, city: u.city as City, area: areaAt(u.city, u.location) ?? "", address: u.address ?? "", budget: u.budget?.toString() ?? "" });
export const toProfile = ({ area, ...p }: ProfileForm) => ({ ...p, location: AREAS[p.city][area] ?? null, address: p.address.trim(), budget: p.budget === "" ? null : Number(p.budget) });

export const placeName = (u: User) => [areaAt(u.city, u.location), u.city].filter(Boolean).join(", ");

/** What code checked every dish in a bill for: "Jain food, no peanut listed". */
export const checkedFor = (avoiding: string[]): string => {
  const others = avoiding.filter((a) => a !== "non_jain").map((a) => `no ${label(a)}`);
  return [...(avoiding.includes("non_jain") ? ["Jain food"] : []), ...(others.length > 0 ? [`${others.join(", ")} listed`] : [])].join(", ");
};
export const label = (allergen: string) => (allergen === "non_jain" ? "non-Jain food" : allergen.replace("_", " "));
export const describeRules = ({ diet, allergens }: Pick<User, "diet" | "allergens">) => [DIETS[diet].rule, ...allergens.map((a) => `no ${label(a)}`)].join(", ");
export const markFor = (diet: User["diet"]): VegType => DIETS[diet].mark;

interface FoodProps {
  value: FoodRules;
  onChange: (change: Partial<FoodRules>) => void;
}

export function DietField({ value, onChange }: FoodProps) {
  return (
    <fieldset>
      <legend>What do you eat?</legend>
      <div className="diets">
        {(Object.keys(DIETS) as User["diet"][]).map((diet) => (
          <label key={diet}>
            <input type="radio" name="diet" required checked={value.diet === diet} onChange={() => onChange({ diet })} />
            <Mark type={DIETS[diet].mark} silent /> {DIETS[diet].name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Eight allergens, eight bowls. Tapping one lifts that food off the plate and leaves the bowl empty. */
export function Thali({ value, onChange, dishes }: FoodProps & { /** How many dishes on the menu are still fine. */ dishes?: number }) {
  const toggle = (a: string) => onChange({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] });
  const gone = value.allergens.length;
  return (
    <fieldset className="thali-field">
      <legend>Tap what you’re allergic to</legend>
      <div className="thali">
        <img className="plate" src="/art/plate.webp" alt="" width="1100" height="1100" />
        <p className="centre" aria-live="polite">
          {dishes === undefined
            ? <span>{gone === 0 ? "No allergies" : `${gone} off your plate`}</span>
            : <><strong>{dishes}</strong><span>dishes you can eat</span></>}
        </p>
        {ALLERGENS.map((a, i) => (
          <label key={a} className="bowl" style={{ "--turn": `${i * 45 - 90}deg` } as CSSProperties}>
            <input type="checkbox" aria-label={label(a)} checked={value.allergens.includes(a)} onChange={() => toggle(a)} />
            <img src={`/art/${a}.webp`} alt="" width="420" height="420" />
            <span className="tag">{value.allergens.includes(a) && "no "}{label(a)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PlaceFields({ value, onChange, withAddress }: { value: ProfileForm; onChange: (change: Partial<ProfileForm>) => void; withAddress: boolean }) {
  return (
    <>
      <div className="row">
        <label>City<select value={value.city} onChange={(e) => onChange({ city: e.target.value as City, area: "" })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Area<select value={value.area} onChange={(e) => onChange({ area: e.target.value })}><option value="">City centre</option>{Object.keys(AREAS[value.city]).map((a) => <option key={a}>{a}</option>)}</select></label>
      </div>
      <div>
        <label>Usual budget in ₹<input type="number" min={1} max={100000} step={1} placeholder="Optional" value={value.budget} onChange={(e) => onChange({ budget: e.target.value })} /></label>
      </div>
      {withAddress && <label>Delivery address<input required minLength={5} maxLength={300} autoComplete="street-address" value={value.address} onChange={(e) => onChange({ address: e.target.value })} /></label>}
    </>
  );
}
