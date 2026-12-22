import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type Cart, type Group, type Order, type User } from "./api.ts";
import { DishName } from "./Bill.tsx";
import { GroupCard } from "./GroupCard.tsx";
import { describeRules, DietField, fromUser, markFor, PlaceFields, Thali, toProfile, type ProfileForm } from "./ProfileFields.tsx";
import { Mark } from "./marks.tsx";
import { isFinished, STAGES } from "./stages.ts";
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
          {order && !live && <LastOrder order={order} />}
        </>
      )}
      <GroupCard group={group} onChange={onChange} />
      <ProfileCard user={user} onUser={onUser} onChange={onChange} />
      <ConnectCard />
      <button className="link log-out" onClick={onLogOut}>Log out</button>
    </aside>
  );
}

const time = (at: string) => new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

function Tracker({ order, onChange }: { order: Order; onChange: () => void }) {
  const [error, setError] = useState("");
  const cancel = () => {
    setError("");
    api<Order>("POST", `/orders/${order.order_id}/cancel`).then(onChange, (err: Error) => setError(err.message));
  };
  const stages = Object.entries(STAGES);
  const reached = stages.findIndex(([s]) => s === order.status);

  return (
    <section className="bill" aria-labelledby="tracking">
      <h2 id="tracking">{order.restaurant.name}</h2>
      <Route progress={reached / (stages.length - 1)} />
      <ol className="stages">
        {stages.map(([status, name], i) => (
          <li key={status} className={i <= reached ? "reached" : ""} aria-current={i === reached ? "step" : undefined}>
            {name}{i <= reached && <time>{time(order.timeline.find((t) => t.status === status)!.at)}</time>}
          </li>
        ))}
      </ol>
      <p className="sr-only" role="status">Your order is now: {STAGES[order.status as keyof typeof STAGES]}</p>
      <ul className="lines">{order.items.map((i) => <li key={`${i.dish_id} ${i.for}`}><DishName item={i} count /><span>₹{i.line_total}</span></li>)}</ul>
      <p className="total"><span>Total</span><span>₹{order.total}</span></p>
      {order.items.some((i) => i.for) && <p className="small">{split(order)}</p>}
      <p className="small">Order {order.order_id}</p>
      {order.can_cancel && <ConfirmButton label="Cancel order" question="Cancel this order?" yes="Yes, cancel it" onConfirm={cancel} />}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** The scooter moves along the road as the order does. */
const Route = ({ progress }: { progress: number }) => (
  <svg className="route" viewBox="0 0 320 84" aria-hidden="true">
    <path d="M0 70h320" stroke="#8f9ca8" strokeWidth="14" /><path d="M6 70h308" stroke="#fff" strokeWidth="2" strokeDasharray="10 9" />
    <g><rect x="8" y="24" width="44" height="39" fill="#f7b801" /><path d="M4 26h52l-5-13H9z" fill="#a3190f" /><path d="M15 26l3-13h7l-1 13zM33 26l-1-13h7l3 13z" fill="#fff" /><rect x="14" y="38" width="14" height="25" fill="#35123f" /><rect x="33" y="38" width="13" height="12" fill="#fff0bd" /></g>
    <g><rect x="272" y="34" width="38" height="29" fill="#fff0bd" /><path d="M266 36 291 13l25 23z" fill="#35123f" /><rect x="285" y="44" width="12" height="19" fill="#0b7a3b" /></g>
    <g className="scooter" style={{ transform: `translateX(${56 + progress * 158}px)` }}>
      <circle cx="10" cy="63" r="7.500" fill="#35123f" /><circle cx="42" cy="63" r="7.500" fill="#35123f" /><circle cx="10" cy="63" r="3" fill="#dbe1e6" /><circle cx="42" cy="63" r="3" fill="#dbe1e6" />
      <path d="M4 58c0-9 8-11 15-10l4 7h9l5-19 5 1-1 8 6 13h-7c-2-5-7-5-8 0H18c-2-6-11-6-14 0z" fill="#0b7a3b" /><rect x="0" y="31" width="19" height="16" rx="2" fill="#f7b801" /><path d="M0 37h19" stroke="#35123f" strokeWidth="1.500" />
      <path d="M22 48c-2-9 0-15 5-17l8 7 4 0" stroke="#a3190f" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" /><circle cx="28" cy="22" r="7.500" fill="#35123f" /><path d="M29 21h7v4h-6z" fill="#f3c98a" />
    </g>
  </svg>
);

const LastOrder = ({ order }: { order: Order }) => (
  <p className="small">Last order: {order.restaurant.name}, ₹{order.total}, {order.status === "CANCELLED" ? "cancelled" : "delivered"}.</p>
);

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
          {cart.issues.map((i) => <p key={i.message} className="error">{i.message}</p>)}
          <button className="primary" onClick={onReview}>Review order</button>
          <p className="small">Nothing is ordered until you see the bill and say yes.</p>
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
      const { address, city, ...rest } = toProfile(form);
      const where = address !== (user.address ?? "") || city !== user.city ? { city, address } : {};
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
        <p className="small">Delivering in {user.city}{user.budget !== null && `, usually under ₹${user.budget}`}</p>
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
      <p className="small">Claude or any other MCP app can order for you, under the same food rules.</p>
      {token ? (
        <>
          <label>Address<input readOnly value={`${location.origin}/mcp`} onFocus={(e) => e.target.select()} /></label>
          <label>Your token<input readOnly value={token} onFocus={(e) => e.target.select()} /></label>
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
