import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Cart, type Group, type Order, type SavedChat, type User } from "./api.ts";
import { Chat } from "./Chat.tsx";
import { Join } from "./Join.tsx";
import { SidePanel } from "./SidePanel.tsx";
import { Welcome } from "./Welcome.tsx";

const joinCode = new URLSearchParams(location.search).get("join");

export const App = () => (joinCode ? <Join code={joinCode} /> : <Main />);

function Main() {
  // undefined while we find out whether someone is logged in
  const [user, setUser] = useState<User | null>();
  const [problem, setProblem] = useState("");

  useEffect(() => {
    api<{ user: User }>("GET", "/profile").then(
      (r) => setUser(r.user),
      (err: ApiError) => (err.code === "NOT_LOGGED_IN" || err.code === "NOT_FOUND" ? setUser(null) : setProblem(err.message)),
    );
  }, []);

  if (problem) return <p className="notice" role="alert">{problem}</p>;
  if (user === undefined) return <p className="notice">Loading…</p>;
  if (user === null) return <Welcome onReady={setUser} />;
  return <Home key={user.id} user={user} onUser={setUser} />;
}

function Home({ user, onUser }: { user: User; onUser: (user: User | null) => void }) {
  const [saved, setSaved] = useState<SavedChat>();
  const [cart, setCart] = useState<Cart>();
  const [order, setOrder] = useState<Order | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [problem, setProblem] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [cart, { orders }, { group }] = await Promise.all([
        api<Cart>("GET", "/cart"),
        api<{ orders: Order[] }>("GET", "/orders"),
        api<{ group: Group | null }>("GET", "/group"),
      ]);
      setCart(cart);
      setOrder(orders[0] ?? null);
      setGroup(group);
    } catch (err) {
      if ((err as ApiError).code === "NOT_LOGGED_IN") onUser(null);
      else setProblem((err as Error).message);
    }
  }, [onUser]);

  useEffect(() => {
    void refresh();
    api<SavedChat>("GET", "/chat").then(setSaved, (err: Error) => setProblem(err.message));
  }, [refresh]);

  const logOut = () => void api("POST", "/auth/logout").then(() => onUser(null), (err: Error) => setProblem(err.message));

  return (
    <div className="home">
      <header className="topbar">
        <span className="brand"><img src="/icon.svg" alt="" width="28" height="28" /> SafeBite</span>
        <button className="link" onClick={logOut}>Log out</button>
      </header>
      {problem && <p className="notice" role="alert">{problem}</p>}
      <main>{saved ? <Chat saved={saved} user={user} onChange={refresh} /> : <p className="notice">Loading your chat…</p>}</main>
      <SidePanel user={user} onUser={onUser} cart={cart} order={order} group={group} onChange={refresh} />
    </div>
  );
}
