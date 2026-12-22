import { useEffect, useState, type FormEvent } from "react";
import { api, type Cart, type Group, type Order, type User } from "./api.ts";
import { DishName } from "./Bill.tsx";
import { GroupCard } from "./GroupCard.tsx";
import { describeRules, DietField, fromUser, markFor, PlaceFields, Thali, toProfile, type ProfileForm } from "./ProfileFields.tsx";
import { Mark } from "./marks.tsx";
import { STAGES } from "./stages.ts";

interface Props {
  user: User;
  onUser: (user: User) => void;
  cart: Cart | undefined;
  order: Order | null;
  group: Group | null;
  onChange: () => void;
}

export function SidePanel({ user, onUser, cart, order, group, onChange }: Props) {
  return (
    <aside>
      {order && <Tracker key={order.order_id} initial={order} onChange={onChange} />}
      <CartCard cart={cart} onChange={onChange} />
      <GroupCard group={group} onChange={onChange} />
      <ProfileCard user={user} onUser={onUser} onChange={onChange} />
      <ConnectCard />
    </aside>
  );
}

function Tracker({ initial, onChange }: { initial: Order; onChange: () => void }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");

  // The chat may have cancelled the order.
  useEffect(() => setOrder(initial), [initial]);
  useEffect(() => {
    if (initial.status === "DELIVERED" || initial.status === "CANCELLED") return;
    const events = new EventSource(`/api/orders/${initial.order_id}/events`);
    events.addEventListener("order", (e) => {
      const next = JSON.parse(e.data) as Order;
      setOrder(next);
      // Otherwise the browser would reconnect after the server finishes.
      if (next.status === "DELIVERED" || next.status === "CANCELLED") events.close();
    });
    return () => events.close();
  }, [initial.order_id, initial.status]);

  const cancel = () => {
    setError("");
    api<Order>("POST", `/orders/${order.order_id}/cancel`).then((o) => { setOrder(o); onChange(); }, (err: Error) => setError(err.message));
  };
  const stages = Object.entries(STAGES);
  const reached = stages.findIndex(([s]) => s === order.status);

  return (
    <section className="bill">
      <h2>{order.restaurant.name}</h2>
      <p className="small">₹{order.total}, order {order.order_id}</p>
      {order.status === "CANCELLED" ? (
        <p className="refused">Cancelled</p>
      ) : (
        <ol className="stages" aria-live="polite">
          {stages.map(([status, name], i) => <li key={status} className={i <= reached ? "reached" : ""} aria-current={i === reached ? "step" : undefined}>{name}</li>)}
        </ol>
      )}
      {order.items.some((i) => i.for) && <p className="small">{split(order)}</p>}
      {order.can_cancel && <button className="quiet" onClick={cancel}>Cancel order</button>}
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

function CartCard({ cart, onChange }: { cart: Cart | undefined; onChange: () => void }) {
  const [error, setError] = useState("");
  const set = (dish_id: string, quantity: number) => {
    setError("");
    api("POST", "/cart/items", { dish_id, quantity, mode: "set" }).then(onChange, (err: Error) => setError(err.message));
  };
  return (
    <section className="bill">
      <h2>{cart?.restaurant?.name ?? "Your cart"}</h2>
      {!cart || cart.items.length === 0 ? (
        <p className="small">Nothing in it yet. Dishes Genie picks appear here.</p>
      ) : (
        <>
          <ul className="cart">
            {cart.items.map((i) => (
              <li key={`${i.dish_id} ${i.for}`}>
                <DishName item={i} />
                {i.for ? <span>{i.quantity}</span> : <span className="stepper">
                  <button aria-label={`One less ${i.name}`} onClick={() => set(i.dish_id, i.quantity - 1)}>−</button>
                  {i.quantity}
                  <button aria-label={`One more ${i.name}`} onClick={() => set(i.dish_id, i.quantity + 1)}>+</button>
                </span>}
                <span>₹{i.line_total}</span>
              </li>
            ))}
          </ul>
          <p className="total"><span>Total</span><span>₹{cart.total}</span></p>
          {cart.issues.map((i) => <p key={i.message} className="error">{i.message}</p>)}
          <p className="small">Ask Genie to “order my cart” when you are ready.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function ProfileCard({ user, onUser, onChange }: { user: User; onUser: (user: User) => void; onChange: () => void }) {
  const [form, setForm] = useState(fromUser(user));
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");

  const change = (part: Partial<ProfileForm>) => setForm((f) => ({ ...f, ...part }));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const { address, city, ...rest } = toProfile(form);
      const where = address !== (user.address ?? "") || city !== user.city ? { city, address } : {};
      onUser((await api<{ user: User }>("PATCH", "/profile", { ...rest, ...where })).user);
      setEditing(false);
      setError("");
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!editing) {
    return (
      <section className="card">
        <h2>Your food rules</h2>
        <p className="rules"><Mark type={markFor(user.diet)} silent /> {describeRules(user)}</p>
        <p className="small">Delivering in {user.city}{user.budget !== null && `, usually under ₹${user.budget}`}</p>
        <button className="quiet" onClick={() => { setForm(fromUser(user)); setEditing(true); }}>Change rules</button>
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
        <button className="primary">Save rules</button>
        <button type="button" className="quiet" onClick={() => setEditing(false)}>Cancel</button>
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
          <button className="quiet" onClick={create}>Create access token</button>
          <p className="small">A new token disconnects the previous one.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  );
}
