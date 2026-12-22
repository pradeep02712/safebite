import { CITIES } from "../../src/accounts/cities.ts";
import { ALLERGENS } from "../../src/safety/allergens.ts";
import type { User } from "./api.ts";

const DIETS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian + egg", nonveg: "Everything" } as const;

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

const EATS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian + egg", nonveg: "Eats everything" } as const;
export const describeRules = ({ diet, allergens }: Pick<User, "diet" | "allergens">) => [EATS[diet], ...allergens.map((a) => `no ${label(a)}`)].join(", ");

export function FoodFields({ value, onChange }: { value: FoodRules; onChange: (change: Partial<FoodRules>) => void }) {
  const toggle = (a: string) => onChange({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] });
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="chips">
          {Object.entries(DIETS).map(([diet, name]) => (
            <label key={diet} className="chip">
              <input type="radio" name="diet" required checked={value.diet === diet} onChange={() => onChange({ diet: diet as FoodRules["diet"] })} />
              <span>{name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="chips">
          {ALLERGENS.map((a) => (
            <label key={a} className="chip avoid">
              <input type="checkbox" checked={value.allergens.includes(a)} onChange={() => toggle(a)} />
              <span>{label(a)}</span>
            </label>
          ))}
        </div>
        {value.allergens.length === 0 && <span className="small">None selected</span>}
      </fieldset>
    </>
  );
}

export function ProfileFields({ value, onChange, withAddress }: { value: ProfileForm; onChange: (p: ProfileForm) => void; withAddress: boolean }) {
  const set = (change: Partial<ProfileForm>) => onChange({ ...value, ...change });
  return (
    <>
      <FoodFields value={value} onChange={set} />
      <div className="row">
        <label>City<select value={value.city} onChange={(e) => set({ city: e.target.value })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Usual budget (₹)<input type="number" min={1} max={100000} step={1} placeholder="Optional" value={value.budget} onChange={(e) => set({ budget: e.target.value })} /></label>
      </div>
      {withAddress && <label>Delivery address<input required minLength={5} maxLength={300} autoComplete="street-address" value={value.address} onChange={(e) => set({ address: e.target.value })} /></label>}
    </>
  );
}
