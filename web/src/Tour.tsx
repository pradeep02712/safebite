import { useEffect, useRef, useState } from "react";
import { ALLERGENS } from "../../src/safety/allergens.ts";
import { checkDish, type DishFacts } from "../../src/safety/policy.ts";
import { DishArt, DishName } from "./Bill.tsx";
import { Mark } from "./marks.tsx";
import { MENU } from "./menu.ts";
import { label, type FoodRules } from "./ProfileFields.tsx";

const NOT_FOR = { veg: "not vegetarian", jain: "not Jain", eggetarian: "has meat or fish", nonveg: "" };

/** Why this dish is off the table, or nothing if it can be eaten. Uses the check that guards real orders. */
function reason({ diet, allergens }: FoodRules, dish: DishFacts): string {
  const problems = checkDish({ diet: diet || "nonveg", allergens }, dish);
  const conflicts = allergens.filter((a) => dish.allergens.includes(a));
  return problems.length === 0 ? "" : conflicts.length > 0 ? `has ${conflicts.map(label).join(", ")}` : NOT_FOR[diet || "nonveg"];
}
export const safeCount = (rules: FoodRules) => MENU.filter((d) => !reason(rules, d)).length;

const ON_THE_COUNTER = ["Masala Dosa", "Prawn Curry", "Gulab Jamun", "Paneer Biryani"];
/** A few dishes around the plate, which leave with the rest. */
export const Counter = ({ rules }: { rules: FoodRules }) => (
  <div className="counter" aria-hidden="true">
    {MENU.filter((d) => ON_THE_COUNTER.includes(d.name)).map((d) => <span key={d.name} className={reason(rules, d) && "gone"}><DishArt name={d.name} /></span>)}
  </div>
);

/** The part of the welcome page below the form. */
export function Tour({ rules, onToggle, onStart }: { rules: FoodRules; onToggle: (allergen: string) => void; onStart: () => void }) {
  const safe = safeCount(rules);
  // The pictures wait until someone scrolls towards them, so they never slow down the form.
  const table = useRef<HTMLUListElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watcher = new IntersectionObserver(([entry]) => entry!.isIntersecting && setNear(true), { rootMargin: "300px" });
    watcher.observe(table.current!);
    return () => watcher.disconnect();
  }, []);
  return (
    <>
      <section className="feast" aria-labelledby="feast">
        <div className="inner">
          <div className="intro">
            <h2 id="feast" className="display" aria-live="polite">{safe === MENU.length ? `${safe} dishes on the table` : `${safe} of ${MENU.length} dishes are safe for you`}</h2>
            <p>Take something off your plate and every dish that contains it leaves the table. The same check guards your real orders.</p>
          </div>
          <div className="chips" role="group" aria-label="Allergies">
            {ALLERGENS.map((a) => <button key={a} type="button" aria-pressed={rules.allergens.includes(a)} onClick={() => onToggle(a)}>{rules.allergens.includes(a) && "no "}{label(a)}</button>)}
          </div>
          <ul ref={table} className="plates-table" tabIndex={0} aria-label="Every dish on the menu">
            {MENU.map((d) => {
              const why = reason(rules, d);
              return <li key={d.name} className={why ? "gone" : ""}>{near ? <DishArt name={d.name} /> : <span className="art" />}<span>{d.name}</span>{why && <span className="why">{why}</span>}</li>;
            })}
          </ul>
        </div>
      </section>

      <section className="how" aria-labelledby="how">
        <div className="inner split">
          <div>
            <h2 id="how" className="display">You ask. Code checks. You say yes.</h2>
            <ol className="steps">
              <li><h3>Ask the way you talk</h3><p>Type or speak in English, Hindi or Hinglish. Genie searches restaurants that are open near you.</p></li>
              <li><h3>Every dish is checked by code</h3><p>Genie is an AI, and an AI can make mistakes. So a separate check, which it cannot skip, refuses any dish that breaks your rules.</p></li>
              <li><h3>You see the bill first</h3><p>Nothing is ordered until you have seen the total and said yes. For a large order you are asked twice.</p></li>
            </ol>
          </div>
          <figure>
            <figcaption>An example order</figcaption>
            <p className="said">Kuch South Indian, ₹350 ke andar. No peanuts please.</p>
            <ol className="working">
              <li className="ok">Searched restaurants</li>
              <li className="refused">Lemon Rice contains peanut. It was not added.</li>
              <li className="ok">Updated the cart</li>
            </ol>
            <div className="bill preview">
              <p className="bill-title">Chaat Hub 1</p>
              <ul className="lines"><li><DishName item={{ name: "Mysore Masala Dosa", veg_type: "veg", quantity: 1 }} count /><span>₹343</span></li></ul>
              <p className="total"><span>Total</span><span>₹343</span></p>
              <p className="safe">Checked: no peanut listed</p>
            </div>
            <p className="said">Haan, order kar do</p>
          </figure>
        </div>
      </section>

      <section className="together" aria-labelledby="together">
        <div className="inner split">
          <div>
            <h2 id="together" className="display">One order. Everyone’s rules.</h2>
            <p className="lead">Share a link with friends. Each sets their own diet and allergies and picks their own food. Nobody’s allergen gets into the bag, and the bill shows who owes what.</p>
          </div>
          <ul className="friends-table">
            {([["Asha", "jain", "Jain", "Idli Sambar", 409], ["Kabir", "nonveg", "No peanut", "Chicken Kathi Roll", 296], ["Meera", "veg", "Vegetarian", "Masala Dosa", 272]] as const).map(([name, diet, rule, dish, price]) => (
              <li key={name}>
                <DishArt name={dish} />
                <span><strong>{name}</strong><span className="rules small"><Mark type={diet === "nonveg" ? "nonveg" : "veg"} silent /> {rule}</span></span>
                <span>{dish}<strong>₹{price}</strong></span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="elsewhere" aria-labelledby="elsewhere">
        <div className="inner split">
          <div>
            <h2 id="elsewhere" className="display">Already use Claude? Order from there.</h2>
            <p className="lead">SafeBite works with any assistant that supports MCP. It gets the same tools as Genie, and the same refusals.</p>
          </div>
          <div className="address">
            <p>Add this address to your assistant</p>
            <code>{location.origin}/mcp</code>
            <p className="small">You get a private token inside SafeBite, under “Use another assistant”.</p>
          </div>
        </div>
      </section>

      <footer>
        <div className="inner">
          <h2 className="display">So, what can’t you eat?</h2>
          <button type="button" className="primary big" onClick={onStart}>Set your plate</button>
          <p className="small">Restaurants, dishes and deliveries here are sample data, and no real payment is taken. Allergen data comes from restaurants. If a reaction could be serious, check with the restaurant too.</p>
        </div>
      </footer>
    </>
  );
}
