import { useRef, useState, type FormEvent } from "react";
import { api, type User } from "./api.ts";
import { DietField, emptyProfile, PlaceFields, Thali, toProfile, type ProfileForm } from "./ProfileFields.tsx";
import { safeCount, Tour } from "./Tour.tsx";

type Mode = "demo" | "signup" | "login";
const TITLES: Record<Mode, string> = { demo: "Try it now", signup: "Create account", login: "Log in" };

export function Welcome({ onReady }: { onReady: (user: User) => void }) {
  const [mode, setMode] = useState<Mode>("demo");
  const [profile, setProfile] = useState(emptyProfile);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLFormElement>(null);
  const toggle = (a: string) => change({ allergens: profile.allergens.includes(a) ? profile.allergens.filter((x) => x !== a) : [...profile.allergens, a] });
  const change = (part: Partial<ProfileForm>) => setProfile((p) => ({ ...p, ...part }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { address, location, ...rest } = toProfile(profile);
      const { user } =
        mode === "demo"
          ? await api<{ user: User }>("POST", "/auth/demo", { ...rest, area: profile.area || null })
          : mode === "signup"
            ? await api<{ user: User }>("POST", "/auth/signup", { email, password, profile: { ...rest, address, location } })
            : await api<{ user: User }>("POST", "/auth/login", { email, password });
      onReady(user);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main>
      <form ref={top} className="welcome" onSubmit={(e) => void submit(e)}>
        <header className="masthead">
          <span className="brand"><img src="/icon.svg" alt="" width="34" height="34" /> SafeBite</span>
          <nav aria-label="On this page">
            <a href="#feast">Menu</a>
            <a href="#how">How it works</a>
            <a href="#together">With friends</a>
            <a href="#elsewhere">In Claude</a>
          </nav>
          <button type="button" onClick={() => { setMode(mode === "login" ? "demo" : "login"); setError(""); }}>{mode === "login" ? "New here?" : "Log in"}</button>
        </header>
        <div className="pitch">
          <h1>Tell Genie what you can’t eat. Then ask for anything.</h1>
          {mode === "login" && <p className="lead">Your diet, allergies and usual order are saved with your account.</p>}
        </div>
        <div className="table">
          {mode === "login"
            ? <div className="picture" inert><Thali value={emptyProfile} onChange={() => {}} /></div>
            : <Thali value={profile} onChange={change} dishes={safeCount(profile)} />}
        </div>
        <div className="setup">
          <div className="tabs" role="group" aria-label="How to start">
            {(Object.keys(TITLES) as Mode[]).map((m) => (
              <button key={m} type="button" aria-pressed={m === mode} onClick={() => { setMode(m); setError(""); }}>{TITLES[m]}</button>
            ))}
          </div>
          {mode !== "demo" && (
            <>
              <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <label>
                Password
                <input type="password" required minLength={mode === "signup" ? 8 : 1} maxLength={128} autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
                {mode === "signup" && <span className="small">At least 8 characters</span>}
              </label>
            </>
          )}
          {mode !== "login" && (
            <>
              <DietField value={profile} onChange={change} />
              <PlaceFields value={profile} onChange={change} withAddress={mode === "signup"} />
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary big" disabled={busy}>{busy ? "One moment…" : mode === "demo" ? "Start chatting" : TITLES[mode]}</button>
          {mode === "demo" && <p className="small">No account needed. Your trial is deleted after 2 days.</p>}
          <p className="promise">Nothing is ordered until you see the total and say yes.</p>
        </div>
      </form>
      <Tour rules={profile} onToggle={toggle} onStart={() => { setMode("demo"); top.current?.scrollIntoView({ behavior: "smooth" }); }} />
    </main>
  );
}
