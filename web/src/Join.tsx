import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type GroupDish, type GroupView } from "./api.ts";
import { DishName } from "./Bill.tsx";
import { Mark } from "./marks.tsx";
import { describeRules, DietField, emptyFood, markFor, Thali } from "./ProfileFields.tsx";
import { STAGES } from "./stages.ts";

const REFRESH_MS = 4000;

/** The page a friend opens from an invite link. No account: the browser remembers who they are in this group. */
export function Join({ code }: { code: string }) {
  const storageKey = `safebite-group-${code}`;
  const [token, setToken] = useState(() => localStorage.getItem(storageKey) ?? undefined);
  const [view, setView] = useState<GroupView>();
  const [problem, setProblem] = useState("");
  const [ended, setEnded] = useState("");
  const path = `/groups/${encodeURIComponent(code)}`;

  const refresh = useCallback(
    () =>
      api<GroupView>("GET", path, undefined, token).then(
        (v) => { setView(v); setProblem(""); },
        (err: ApiError) => (err.code === "NOT_FOUND" ? setEnded(err.message) : setProblem(err.message)),
      ),
    [path, token],
  );

  useEffect(() => {
    if (ended) return;
    void refresh();
    const timer = setInterval(() => document.visibilityState === "visible" && void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh, ended]);

  const onJoined = (t: string) => { localStorage.setItem(storageKey, t); setToken(t); };
  return (
    <div className="join">
      <header className="topbar"><span className="brand"><img src="/icon.svg" alt="" width="30" height="30" /> SafeBite</span></header>
      {problem && <p className="error" role="alert">{problem}</p>}
      {ended ? <p>{ended}</p>
        : !view ? <p className="small">Loading…</p>
        : view.order ? <Placed view={view} />
        : view.you ? <Picker view={view} path={path} token={token!} onView={setView} />
        : <JoinForm view={view} path={path} onJoined={onJoined} />}
    </div>
  );
}

function JoinForm({ view, path, onJoined }: { view: GroupView; path: string; onJoined: (token: string) => void }) {
  const [name, setName] = useState("");
  const [food, setFood] = useState(emptyFood);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change = (part: Partial<typeof food>) => setFood((f) => ({ ...f, ...part }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onJoined((await api<{ token: string }>("POST", `${path}/join`, { name, ...food })).token);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <h1>Add your food to a friend’s order</h1>
      <p>{view.restaurant ? `Ordering from ${view.restaurant} in ${view.city}.` : `Ordering in ${view.city}. The first dish anyone adds sets the restaurant.`}</p>
      <form className="setup" onSubmit={(e) => void submit(e)}>
        <label>Your name<input required maxLength={20} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <DietField value={food} onChange={change} />
        <Thali value={food} onChange={change} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary big" disabled={busy}>Join the order</button>
        <p className="small">Your friend sees your name and food rules, and pays for the order. Allergen data comes from restaurants. If a reaction could be serious, check with the restaurant too.</p>
      </form>
    </>
  );
}

function Picker({ view, path, token, onView }: { view: GroupView; path: string; token: string; onView: (v: GroupView) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ dishes: GroupDish[]; hidden: number }>();
  const [error, setError] = useState("");
  const you = view.you!;
  const mine = view.items.filter((i) => i.for === you.name);
  const others = view.items.filter((i) => i.for !== you.name);

  useEffect(() => {
    let current = true;
    // Waits for a pause in typing.
    const timer = setTimeout(() => {
      api<{ dishes: GroupDish[]; hidden: number }>("GET", `${path}/dishes?query=${encodeURIComponent(query)}`, undefined, token).then(
        (r) => current && setFound(r),
        (err: Error) => current && setError(err.message),
      );
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [path, token, query, view.restaurant]);

  const set = (dish_id: string, quantity: number) => {
    setError("");
    api<GroupView>("POST", `${path}/items`, { dish_id, quantity }, token).then(onView, (err: Error) => setError(err.message));
  };
  const count = (dish_id: string) => mine.find((i) => i.dish_id === dish_id)?.quantity ?? 0;

  return (
    <>
      <h1>{view.restaurant ?? `What would you like, ${you.name}?`}</h1>
      <p className="rules"><Mark type={markFor(you.diet)} silent /> {describeRules(you)}. Dishes with anyone’s allergens are left out.</p>
      <section className="bill">
        <h2>Your food</h2>
        {mine.length === 0 ? <p className="small">Nothing yet. Add a dish below.</p> : (
          <>
            <ul className="cart">{mine.map((i) => <li key={i.dish_id}><DishName item={{ ...i, for: undefined }} /><Stepper name={i.name} count={i.quantity} onSet={(n) => set(i.dish_id, n)} /><span>₹{i.line_total}</span></li>)}</ul>
            <p className="total"><span>Your share</span><span>₹{mine.reduce((sum, i) => sum + i.line_total, 0)}</span></p>
          </>
        )}
        {others.length > 0 && <p className="small">Also in the order: {others.map((i) => `${i.quantity} × ${i.name}${i.for ? ` (${i.for})` : " (shared)"}`).join(", ")}</p>}
        <p className="small">Your friend places the order when everyone is ready. You can change your food until then.</p>
      </section>
      {error && <p className="error" role="alert">{error}</p>}
      <label>Find a dish<input type="search" placeholder="Paneer, rice, chicken…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {found && (
        <ul className="dishes">
          {found.dishes.map((d) => (
            <li key={d.dish_id}>
              <DishName item={d} note={`₹${d.price}${d.spice_level >= 3 ? ", spicy" : ""}${view.restaurant ? "" : `, ${d.restaurant}`}`} />
              {count(d.dish_id) > 0
                ? <Stepper name={d.name} count={count(d.dish_id)} onSet={(n) => set(d.dish_id, n)} />
                : <button aria-label={`Add ${d.name}`} onClick={() => set(d.dish_id, 1)}>Add</button>}
            </li>
          ))}
        </ul>
      )}
      {found?.dishes.length === 0 && <p className="small">No matching dish is safe for this group. Try another word.</p>}
      {!!found?.hidden && <p className="small">{found.hidden} {found.hidden === 1 ? "dish is" : "dishes are"} hidden because of your diet or someone’s allergies.</p>}
    </>
  );
}

function Stepper({ name, count, onSet }: { name: string; count: number; onSet: (n: number) => void }) {
  return (
    <span className="stepper">
      <button aria-label={`One less ${name}`} onClick={() => onSet(count - 1)}>−</button>
      {count}
      <button aria-label={`One more ${name}`} disabled={count >= 20} onClick={() => onSet(count + 1)}>+</button>
    </span>
  );
}

function Placed({ view }: { view: GroupView }) {
  const mine = view.items.filter((i) => i.for !== undefined && i.for === view.you?.name);
  return (
    <>
      <h1>{view.order!.status === "CANCELLED" ? "This order was cancelled" : "The order is placed"}</h1>
      <section className="bill">
        <h2>{view.restaurant}</h2>
        {view.order!.status !== "CANCELLED" && <p aria-live="polite"><strong>{STAGES[view.order!.status]}</strong>, about {view.order!.eta_minutes} minutes in all</p>}
        {mine.map((i) => <p key={i.dish_id}>{i.quantity} × {i.name}</p>)}
        {mine.length > 0 && <p className="total"><span>Your share</span><span>₹{mine.reduce((sum, i) => sum + i.line_total, 0)}</span></p>}
      </section>
    </>
  );
}
