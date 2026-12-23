import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Cart, type Group, type Order, type SavedChat, type User, type UsualOrder } from "./api.ts";
import { Chat } from "./Chat.tsx";
import { Join } from "./Join.tsx";
import { placeName } from "./ProfileFields.tsx";
import { SidePanel } from "./SidePanel.tsx";
import { isFinished, STAGES } from "./stages.ts";
import { Brand, Problem, Skeleton } from "./ui.tsx";
import { Welcome } from "./Welcome.tsx";

const joinCode = new URLSearchParams(location.search).get("join");

export const App = () => (joinCode ? <Join code={joinCode} /> : <Main />);

function Main() {
  // undefined while we find out whether someone is logged in
  const [user, setUser] = useState<User | null>();
  const [problem, setProblem] = useState("");

  const load = useCallback(() => {
    setProblem("");
    api<{ user: User }>("GET", "/profile").then(
      (r) => setUser(r.user),
      (err: ApiError) => (err.code === "NOT_LOGGED_IN" || err.code === "NOT_FOUND" ? setUser(null) : setProblem(err.message)),
    );
  }, []);
  useEffect(load, [load]);

  if (user === null) return <Welcome onReady={setUser} />;
  if (user) return <Home key={user.id} user={user} onUser={setUser} />;
  return (
    <>
      <Brand />
      <main className="page">{problem ? <Problem message={problem} retry={load} /> : <Skeleton lines={3} label="Opening SafeBite" />}</main>
    </>
  );
}

function Home({ user, onUser }: { user: User; onUser: (user: User | null) => void }) {
  const [saved, setSaved] = useState<SavedChat>();
  const [cart, setCart] = useState<Cart>();
  const [order, setOrder] = useState<Order | null>(null);
  const [usual, setUsual] = useState<UsualOrder | null>(null);
  const [mentioned, setMentioned] = useState<string[]>([]);
  const [group, setGroup] = useState<Group | null>(null);
  const [problem, setProblem] = useState("");
  const [chatProblem, setChatProblem] = useState("");
  // On small screens the order panel is a sheet over the chat. On large ones it is always visible.
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<{ text: string; review?: boolean }>();
  const opener = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [cart, { orders, usual }, { group }, { mentioned }] = await Promise.all([
        api<Cart>("GET", "/cart"),
        api<{ orders: Order[]; usual: UsualOrder | null }>("GET", "/orders"),
        api<{ group: Group | null }>("GET", "/group"),
        api<{ mentioned: string[] }>("GET", "/avoiding"),
      ]);
      setCart(cart);
      setOrder(orders[0] ?? null);
      setUsual(usual);
      setGroup(group);
      setMentioned(mentioned);
      setProblem("");
    } catch (err) {
      if ((err as ApiError).code === "NOT_LOGGED_IN") onUser(null);
      else setProblem((err as Error).message);
    }
  }, [onUser]);

  const loadChat = useCallback(() => {
    setChatProblem("");
    api<SavedChat>("GET", "/chat").then(setSaved, (err: Error) => setChatProblem(err.message));
  }, []);

  useEffect(() => {
    void refresh();
    loadChat();
  }, [refresh, loadChat]);

  const following = order && !isFinished(order.status) ? order.order_id : null;
  useEffect(() => {
    if (!following) return;
    const events = new EventSource(`/api/orders/${following}/events`);
    events.addEventListener("order", (e) => {
      const next = JSON.parse(e.data) as Order;
      setOrder(next);
      // Otherwise the browser would reconnect after the server finishes.
      if (isFinished(next.status)) events.close();
    });
    return () => events.close();
  }, [following]);

  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    // Turning a tablet can bring back the wide layout, where there is no sheet to close.
    const wide = matchMedia("(min-width: 861px)");
    const onWide = () => wide.matches && setOpen(false);
    addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      // Runs once the page behind can take focus again.
      opener.current?.focus();
    };
  }, [open, close]);

  const logOut = () => void api("POST", "/auth/logout").then(() => onUser(null), (err: Error) => setProblem(err.message));
  const summary = following ? STAGES[order!.status as keyof typeof STAGES] : cart?.items.length ? `₹${cart.total}` : null;

  return (
    <div className="home">
      <Brand inert={open}>
        <span className="where">Delivering in {placeName(user)}</span>
        <button ref={opener} className="panel-button" aria-expanded={open} aria-controls="panel" onClick={() => setOpen(true)}>
          {following ? "Order" : "Cart"}{summary && <strong>{summary}</strong>}
        </button>
      </Brand>
      <main inert={open}>
        <h1 className="sr-only">Chat with Genie</h1>
        {saved ? <Chat saved={saved} user={user} cart={cart} order={order} usual={usual} mentioned={mentioned} ask={ask} onChange={refresh} />
          : chatProblem ? <div className="page"><Problem message={chatProblem} retry={loadChat} /></div>
          : <div className="page"><Skeleton lines={4} label="Loading your chat" /></div>}
      </main>
      {open && <div className="backdrop" onClick={close} />}
      <SidePanel open={open} onClose={close} problem={problem} user={user} onUser={onUser} cart={cart} order={order} group={group} onChange={refresh} onReview={() => { setOpen(false); setAsk({ text: "Order my cart", review: true }); }} onLogOut={logOut} />
    </div>
  );
}
