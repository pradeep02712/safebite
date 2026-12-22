import type { CSSProperties } from "react";
import { CITIES } from "../../src/accounts/cities.ts";
import { ALLERGENS } from "../../src/safety/allergens.ts";
import type { User } from "./api.ts";
import { FOOD, Mark, type VegType } from "./marks.tsx";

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
  city: string;
  address: string;
  budget: string;
}

export const emptyFood: FoodRules = { diet: "", allergens: [] };
export const emptyProfile: ProfileForm = { ...emptyFood, city: "Bengaluru", address: "", budget: "" };
export const fromUser = (u: User): ProfileForm => ({ diet: u.diet, allergens: u.allergens, city: u.city, address: u.address ?? "", budget: u.budget?.toString() ?? "" });
export const toProfile = (p: ProfileForm) => ({ ...p, address: p.address.trim(), budget: p.budget === "" ? null : Number(p.budget) });

export const label = (allergen: string) => allergen.replace("_", " ");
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

/** Eight allergens, eight bowls. Tapping one takes that food off the plate. */
export function Thali({ value, onChange, note }: FoodProps & { note?: string }) {
  const toggle = (a: string) => onChange({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] });
  const gone = value.allergens.length;
  return (
    <fieldset className="thali-field">
      <legend>Allergies: tap a bowl to take it off your plate</legend>
      <div className="thali">
        <p className="centre" aria-live="polite">
          {value.diet && <Mark type={DIETS[value.diet].mark} silent />}
          <span>{gone === 0 ? "No allergies" : `${gone} off your plate`}</span>
          {note && gone > 0 && <span className="note">{note}</span>}
        </p>
        {ALLERGENS.map((a, i) => (
          <label key={a} className="bowl" style={{ "--turn": `${i * 45 - 90}deg` } as CSSProperties}>
            <input type="checkbox" aria-label={label(a)} checked={value.allergens.includes(a)} onChange={() => toggle(a)} />
            <svg viewBox="0 0 48 48" aria-hidden="true">{FOOD[a]}</svg>
            <span>{value.allergens.includes(a) && "no "}{label(a)}</span>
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
        <label>City<select value={value.city} onChange={(e) => onChange({ city: e.target.value })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Usual budget in ₹<input type="number" min={1} max={100000} step={1} placeholder="Optional" value={value.budget} onChange={(e) => onChange({ budget: e.target.value })} /></label>
      </div>
      {withAddress && <label>Delivery address<input required minLength={5} maxLength={300} autoComplete="street-address" value={value.address} onChange={(e) => onChange({ address: e.target.value })} /></label>}
    </>
  );
}
