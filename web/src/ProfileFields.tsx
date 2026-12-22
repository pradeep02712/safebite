import { CITIES } from "../../src/accounts/cities.ts";
import { ALLERGENS } from "../../src/safety/allergens.ts";
import type { User } from "./api.ts";

const DIETS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian + egg", nonveg: "Everything" } as const;

export interface ProfileForm {
  diet: keyof typeof DIETS | "";
  allergens: string[];
  city: string;
  address: string;
  budget: string;
}

export const emptyProfile: ProfileForm = { diet: "", allergens: [], city: "Bengaluru", address: "", budget: "" };
export const fromUser = (u: User): ProfileForm => ({ diet: u.diet, allergens: u.allergens, city: u.city, address: u.address ?? "", budget: u.budget?.toString() ?? "" });
export const toProfile = (p: ProfileForm) => ({ ...p, address: p.address.trim(), budget: p.budget === "" ? null : Number(p.budget) });

export const label = (allergen: string) => allergen.replace("_", " ");

export function ProfileFields({ value, onChange, withAddress }: { value: ProfileForm; onChange: (p: ProfileForm) => void; withAddress: boolean }) {
  const set = (change: Partial<ProfileForm>) => onChange({ ...value, ...change });
  const toggle = (a: string) => set({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] });
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="chips">
          {Object.entries(DIETS).map(([diet, name]) => (
            <label key={diet} className="chip">
              <input type="radio" name="diet" required checked={value.diet === diet} onChange={() => set({ diet: diet as ProfileForm["diet"] })} />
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
      <div className="row">
        <label>City<select value={value.city} onChange={(e) => set({ city: e.target.value })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Usual budget (₹)<input type="number" min={1} max={100000} step={1} placeholder="Optional" value={value.budget} onChange={(e) => set({ budget: e.target.value })} /></label>
      </div>
      {withAddress && <label>Delivery address<input required minLength={5} maxLength={300} autoComplete="street-address" value={value.address} onChange={(e) => set({ address: e.target.value })} /></label>}
    </>
  );
}
