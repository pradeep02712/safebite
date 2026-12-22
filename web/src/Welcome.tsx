import { useState, type FormEvent } from "react";
import { api, type User } from "./api.ts";
import { emptyProfile, ProfileFields, toProfile } from "./ProfileFields.tsx";

type Mode = "demo" | "signup" | "login";
const TITLES: Record<Mode, string> = { demo: "Try it now", signup: "Create account", login: "Log in" };

export function Welcome({ onReady }: { onReady: (user: User) => void }) {
  const [mode, setMode] = useState<Mode>("demo");
  const [profile, setProfile] = useState(emptyProfile);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { address, ...rest } = toProfile(profile);
      const { user } =
        mode === "demo"
          ? await api<{ user: User }>("POST", "/auth/demo", rest)
          : mode === "signup"
            ? await api<{ user: User }>("POST", "/auth/signup", { email, password, profile: { ...rest, address } })
            : await api<{ user: User }>("POST", "/auth/login", { email, password });
      onReady(user);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="welcome">
      <section className="pitch">
        <span className="brand"><img src="/icon.svg" alt="" width="32" height="32" /> SafeBite</span>
        <h1>Say what you feel like eating. Genie handles the rest.</h1>
        <p>“Something spicy under ₹300 in 30 minutes, no peanuts.”</p>
        <ul>
          <li>Your diet and allergies are checked by code on every dish, not left to the AI.</li>
          <li>Nothing is ordered until you see the total and say yes.</li>
          <li>Works in English, Hindi and Hinglish.</li>
        </ul>
        <p className="small">Allergen data comes from restaurants. If a reaction could be serious, check with the restaurant too.</p>
      </section>
      <form className="card" onSubmit={submit}>
        <div className="tabs" role="group" aria-label="How to start">
          {(Object.keys(TITLES) as Mode[]).map((m) => (
            <button key={m} type="button" aria-pressed={m === mode} onClick={() => { setMode(m); setError(""); }}>{TITLES[m]}</button>
          ))}
        </div>
        {mode === "demo" && <p className="small">No account needed. This trial is deleted after 2 days.</p>}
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
        {mode !== "login" && <ProfileFields value={profile} onChange={setProfile} withAddress={mode === "signup"} />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "One moment…" : mode === "demo" ? "Start chatting" : TITLES[mode]}</button>
      </form>
    </div>
  );
}
