import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type Cart, type Group, type Order, type User } from "./api.ts";
import { DishArt, DishName } from "./Bill.tsx";
import { GroupCard } from "./GroupCard.tsx";
import { Journey } from "./Journey.tsx";
import { describeRules, DietField, fromUser, markFor, PlaceFields, placeName, Thali, toProfile, type ProfileForm } from "./ProfileFields.tsx";
import { Mark } from "./marks.tsx";
import { isFinished, NOW, STAGES } from "./stages.ts";
import { ConfirmButton, Problem, Skeleton, Stepper } from "./ui.tsx";

interface Props {
  /** Whether the sheet is showing. Matters on small screens only. */
  open: boolean;
  onClose: () => void;
  problem: string;
  user: User;
  onUser: (user: User) => void;
  /** Undefined until it has loaded. */
  cart: Cart | undefined;
  order: Order | null;
  group: Group | null;
  onChange: () => Promise<void>;
  /** Asks Genie to read the cart back and offer to order it. */
  onReview: () => void;
  onLogOut: () => void;
}

export function SidePanel({ open, onClose, problem, user, onUser, cart, order, group, onChange, onReview, onLogOut }: Props) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) closeButton.current?.focus();
  }, [open]);
  const live = order && !isFinished(order.status);
  return (
    <aside id="panel" className={open ? "open" : ""} aria-label="Your order and settings">
      <button ref={closeButton} className="close" onClick={onClose}>Back to chat</button>
      {problem && <Problem message={problem} retry={() => void onChange()} />}
      {!cart ? <section className="bill"><Skeleton lines={3} label="Loading your cart" /></section> : (
        <>
          {live && <Tracker order={order} onChange={onChange} />}
          {(cart.items.length > 0 || !live) && <CartCard cart={cart} onChange={onChange} onReview={onReview} />}
          {order && !live && <LastOrder order={order} onChange={onChange} />}
        </>
      )}
      <GroupCard group={group} onChange={onChange} />
      <ProfileCard user={user} onUser={onUser} onChange={onChange} />
      <ConnectCard />
      <button className="link log-out" onClick={onLogOut}>Log out</button>
    </aside>
  );
}

const time = (at: string, plusMinutes = 0) => new Date(Date.parse(at) + plusMinutes * 60_000).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

function Tracker({ order, onChange }: { order: Order; onChange: () => void }) {
  const [error, setError] = useState("");
  const cancel = () => {
    setError("");
    api<Order>("POST", `/orders/${order.order_id}/cancel`).then(onChange, (err: Error) => setError(err.message));
  };
  const stages = Object.entries(STAGES);
  const reached = stages.findIndex(([s]) => s === order.status);

  return (
    <section className="bill tracker" aria-labelledby="tracking">
      <Journey status={order.status} />
      <div>
        <h2 id="tracking">{NOW[order.status]}</h2>
        <p className="small">{order.restaurant.name}</p>
      </div>
      <p className="eta"><span>Expected by</span><strong>{time(order.placed_at, order.eta_minutes)}</strong></p>
      <div className="bar" aria-hidden="true">{stages.slice(1).map(([status], i) => <span key={status} className={i < reached ? "done" : i === reached ? "now" : ""} />)}</div>
      <p className="sr-only" role="status">Your order is now: {STAGES[order.status as keyof typeof STAGES]}</p>
      <details>
        <summary>See each step</summary>
        <ol className="stages">
          {stages.map(([status, name], i) => (
            <li key={status} className={i <= reached ? "reached" : ""} aria-current={i === reached ? "step" : undefined}>
              {name}{i <= reached && <time>{time(order.timeline.find((t) => t.status === status)!.at)}</time>}
            </li>
          ))}
        </ol>
      </details>
      <ul className="lines">{order.items.map((i) => <li key={`${i.dish_id} ${i.for}`}><DishName item={i} count /><span>₹{i.line_total}</span></li>)}</ul>
      <p className="total"><span>Total</span><span>₹{order.total}</span></p>
      {order.items.some((i) => i.for) && <p className="small">{split(order)}</p>}
      <p className="small">Order {order.order_id}</p>
      {order.can_cancel && <ConfirmButton label="Cancel order" question="Cancel this order?" yes="Yes, cancel it" onConfirm={cancel} />}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** Puts the last meal back in the cart. The dishes, prices and food rules are checked again on the way, as for any other dish. */
function LastOrder({ order, onChange }: { order: Order; onChange: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setError("");
    setBusy(true);
    try {
      for (const { dish_id, quantity } of order.items) await api("POST", "/cart/items", { dish_id, quantity, mode: "set" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      await onChange();
      setBusy(false);
    }
  };
  return (
    <section className="last" aria-labelledby="last">
      <div className="plates">{order.items.slice(0, 3).map((i) => <DishArt key={`${i.dish_id} ${i.for}`} name={i.name} />)}</div>
      <div>
        <h2 id="last">Last order</h2>
        <p className="small">{order.restaurant.name}, ₹{order.total}, {order.status === "CANCELLED" ? "cancelled" : "delivered"}</p>
      </div>
      {order.items.every((i) => !i.for) && <button onClick={() => void again()} disabled={busy}>{busy ? "Adding…" : "Order again"}</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** Who owes what in a group order. */
function split(order: Order): string {
  const shares = new Map<string, number>();
  for (const i of order.items) shares.set(i.for ?? "Shared", (shares.get(i.for ?? "Shared") ?? 0) + i.line_total);
  return [...shares].map(([who, amount]) => `${who} ₹${amount}`).join(", ");
}

function CartCard({ cart, onChange, onReview }: { cart: Cart; onChange: () => Promise<void>; onReview: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = async (dish_id: string, quantity: number) => {
    setError("");
    setBusy(true);
    try {
      await api("POST", "/cart/items", { dish_id, quantity, mode: "set" });
      await onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="bill" aria-labelledby="cart">
      <h2 id="cart">{cart.restaurant?.name ?? "Your cart"}</h2>
      {cart.items.length === 0 ? (
        <p className="small">Empty for now. Ask Genie, or add a dish yourself.</p>
      ) : (
        <>
          <ul className="cart">
            {cart.items.map((i) => (
              <li key={`${i.dish_id} ${i.for}`}>
                <DishName item={i} />
                {i.for ? <span>{i.quantity}</span> : <Stepper name={i.name} count={i.quantity} busy={busy} onSet={(n) => void set(i.dish_id, n)} />}
                <span>₹{i.line_total}</span>
              </li>
            ))}
          </ul>
          <p className="total"><span>Total</span><span>₹{cart.total}</span></p>
          {cart.over_budget_by && <p className="small over">₹{cart.over_budget_by} over your usual budget. You will be asked twice before this is ordered.</p>}
          {cart.issues.map((i) => <p key={i.message} className="error">{i.message}</p>)}
          <button className="primary" onClick={onReview}>Review order</button>
          <p className="small">No extra fees. Nothing is ordered until you see the bill and say yes.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function ProfileCard({ user, onUser, onChange }: { user: User; onUser: (user: User) => void; onChange: () => void }) {
  const [form, setForm] = useState(fromUser(user));
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const change = (part: Partial<ProfileForm>) => setForm((f) => ({ ...f, ...part }));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { address, city, location, ...rest } = toProfile(form);
      const moved = address !== (user.address ?? "") || city !== user.city;
      // Sent only when something about the place changed, so a position saved another way is not lost.
      const where = { ...(moved && { city, address }), ...((moved || form.area !== fromUser(user).area) && { location }) };
      onUser((await api<{ user: User }>("PATCH", "/profile", { ...rest, ...where })).user);
      setEditing(false);
      setError("");
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <section className="card">
        <h2>Your food rules</h2>
        <p className="rules"><Mark type={markFor(user.diet)} silent /> {describeRules(user)}</p>
        <p className="small">Delivering in {placeName(user)}{user.budget !== null && `, usually under ₹${user.budget}`}</p>
        {user.address && !user.location && <p className="small">Delivery times are measured from the city centre. Choose your area for better ones.</p>}
        <button onClick={() => { setForm(fromUser(user)); setEditing(true); }}>Change rules</button>
      </section>
    );
  }
  return (
    <form className="card" onSubmit={save}>
      <h2>Your food rules</h2>
      <DietField value={form} onChange={change} />
      <Thali value={form} onChange={change} />
      <PlaceFields value={form} onChange={change} withAddress />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="primary" disabled={saving}>{saving ? "Saving…" : "Save rules"}</button>
        <button type="button" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  );
}

function ConnectCard() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const create = () => {
    setError("");
    api<{ token: string }>("POST", "/mcp-token").then((r) => setToken(r.token), (err: Error) => setError(err.message));
  };
  return (
    <details className="card">
      <summary>Use another assistant</summary>
      <p className="small">Claude Code, Cursor or another MCP app can order for you, under the same food rules.</p>
      {token ? (
        <>
          <label>Address<input readOnly value={`${location.origin}/mcp`} onFocus={(e) => e.target.select()} /></label>
          <label>Your token<input readOnly value={token} onFocus={(e) => e.target.select()} /></label>
          <label>Command for Claude Code<input readOnly value={`claude mcp add --transport http safebite ${location.origin}/mcp --header "Authorization: Bearer ${token}"`} onFocus={(e) => e.target.select()} /></label>
          <p className="small"><a href="https://github.com/pradeep02712/safebite/blob/main/docs/CONNECT.md" target="_blank" rel="noreferrer">Steps for Cursor and other assistants</a></p>
          <p className="small">Keep this secret. It is shown only once, and it can order food as you.</p>
        </>
      ) : (
        <>
          <button onClick={create}>Create access token</button>
          <p className="small">A new token disconnects the previous one.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  );
}
