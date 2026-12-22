import { useEffect, useRef, useState } from "react";
import { api, type ApiError, type Cart, type FoundDish, type SearchResult, type User } from "./api.ts";
import { DishArt } from "./Bill.tsx";
import { Mark } from "./marks.tsx";
import { baseName } from "./menu.ts";
import { Skeleton, Stepper } from "./ui.tsx";

interface ShelfProps {
  dishes: FoundDish[];
  cart: Cart | undefined;
  onChange: () => Promise<void>;
  onReview: () => void;
}

/** Dishes to pick from by hand. The server checks each one again before it enters the cart. */
export function Shelf({ dishes, cart, onChange, onReview }: ShelfProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** A dish from another restaurant, waiting for the user to decide about the present cart. */
  const [other, setOther] = useState<FoundDish>();
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter, as in Chat: newer browsers return a promise here.
    void notice.current?.scrollIntoView({ block: "nearest" });
  }, [other]);
  const count = (d: FoundDish) => cart?.items.find((i) => i.dish_id === d.dish_id && !i.for)?.quantity ?? 0;

  const set = async (dish: FoundDish, quantity: number, replace_cart = false) => {
    setBusy(true);
    setError("");
    setOther(undefined);
    try {
      await api("POST", "/cart/items", { dish_id: dish.dish_id, quantity, mode: "set", replace_cart });
      await onChange();
    } catch (err) {
      if ((err as ApiError).code === "DIFFERENT_RESTAURANT" && !replace_cart) setOther(dish);
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shelf">
      <ul>
        {dishes.map((d) => (
          <li key={d.dish_id}>
            <DishArt name={d.name} />
            <h3>{d.name}{"\u00a0"}<Mark type={d.veg_type} /></h3>
            <p className="small">{d.restaurant}</p>
            <p className="small">Rated {d.rating.toFixed(1)}, {d.eta_minutes} min{d.spice_level >= 3 && ", spicy"}</p>
            <div className="buy">
              <strong>₹{d.price}</strong>
              {count(d) > 0
                ? <Stepper name={d.name} count={count(d)} busy={busy} onSet={(n) => void set(d, n)} />
                : <button aria-label={`Add ${d.name}`} disabled={busy} onClick={() => void set(d, 1)}>Add</button>}
            </div>
          </li>
        ))}
      </ul>
      {other && (
        <div ref={notice} className="problem nothing" role="alert">
          <p>Your cart is from {cart?.restaurant?.name ?? "another restaurant"}, and one order comes from one restaurant.</p>
          <div className="actions">
            <button onClick={() => void set(other, 1, true)}>Empty it and add {baseName(other.name)}</button>
            <button onClick={() => setOther(undefined)}>Keep my cart</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {dishes.some((d) => count(d) > 0) && <button className="primary" onClick={onReview}>Review order, ₹{cart!.total}</button>}
    </div>
  );
}

const greeting = (hour: number) => (hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

/** What someone sees before they say anything: real dishes, open now, that already passed their rules. */
export function Start({ user, examples, onSay, ...shelf }: Omit<ShelfProps, "dishes"> & { user: User; examples: string[]; onSay: (text: string) => void }) {
  const [found, setFound] = useState<SearchResult["restaurants"]>();
  const rules = `${user.city} ${user.diet} ${user.allergens.join()}`;
  useEffect(() => {
    let current = true;
    setFound(undefined);
    // Without suggestions the page still works, so a failure here is not worth a message.
    api<SearchResult>("GET", "/restaurants?limit=20").then((r) => current && setFound(r.restaurants), () => current && setFound([]));
    return () => { current = false; };
  }, [rules]);

  const seen = new Set<string>();
  const dishes = (found ?? [])
    .flatMap((r) => r.top_dishes.map((d) => ({ ...d, restaurant: r.name })))
    .filter((d) => !seen.has(baseName(d.name)) && seen.add(baseName(d.name)));
  const cuisines = new Map((found ?? []).map((r) => [r.cuisine, r.top_dishes[0]!.name]));

  return (
    <div className="empty">
      <h2 className="display">{greeting(new Date().getHours())}. What do you feel like eating?</h2>
      <div className="examples">{examples.map((e) => <button key={e} onClick={() => onSay(e)}>{e}</button>)}</div>
      {!found ? <Skeleton lines={5} label="Finding dishes you can eat" /> : dishes.length > 0 && (
        <>
          <section aria-labelledby="cuisines">
            <h3 id="cuisines">Ask Genie for</h3>
            <div className="cuisines">
              {[...cuisines].map(([cuisine, dish]) => <button key={cuisine} aria-label={`Ask for ${cuisine}`} onClick={() => onSay(`Show me ${cuisine} food`)}><DishArt name={dish} />{cuisine}</button>)}
            </div>
          </section>
          <section aria-labelledby="safe">
            <h3 id="safe">Safe for you in {user.city}, open now</h3>
            <Shelf dishes={dishes.slice(0, 12)} {...shelf} />
          </section>
        </>
      )}
    </div>
  );
}
