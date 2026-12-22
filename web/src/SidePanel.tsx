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
  onLogOut: () => void;
}

export function SidePanel({ open, onClose, problem, user, onUser, cart, order, group, onChange, onLogOut }: Props) {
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
          {(cart.items.length > 0 || !live) && <CartCard cart={cart} onChange={onChange} />}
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

const LastOrder = ({ order }: { order: Order }) => (
  <p className="small">Last order: {order.restaurant.name}, ₹{order.total}, {order.status === "CANCELLED" ? "cancelled" : "delivered"}.</p>
);

/** Who owes what in a group order. */
function split(order: Order): string {
  const shares = new Map<string, number>();
  for (const i of order.items) shares.set(i.for ?? "Shared", (shares.get(i.for ?? "Shared") ?? 0) + i.line_total);
  return [...shares].map(([who, amount]) => `${who} ₹${amount}`).join(", ");
}

function CartCard({ cart, onChange }: { cart: Cart; onChange: () => Promise<void> }) {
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
        <p className="small">Empty for now. Ask Genie for something and it will appear here.</p>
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
          <p className="small">When you are ready, tell Genie “order my cart”.</p>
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
