import { useState, type FormEvent } from "react";
import { api, type User } from "./api.ts";
import { DietField, emptyProfile, PlaceFields, Thali, toProfile, type ProfileForm } from "./ProfileFields.tsx";

type Mode = "demo" | "signup" | "login";
const TITLES: Record<Mode, string> = { demo: "Try it now", signup: "Create account", login: "Log in" };

export function Welcome({ onReady }: { onReady: (user: User) => void }) {
  const [mode, setMode] = useState<Mode>("demo");
  const [profile, setProfile] = useState(emptyProfile);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change = (part: Partial<ProfileForm>) => setProfile((p) => ({ ...p, ...part }));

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
    <main>
      <form className="welcome" onSubmit={(e) => void submit(e)}>
        <div className="table">
          <div className="masthead">
            <span className="brand"><img src="/icon.svg" alt="" width="34" height="34" /> SafeBite</span>
            {/* On a phone the tabs are far below the plate. */}
            <button type="button" className="link" onClick={() => { setMode(mode === "login" ? "demo" : "login"); setError(""); }}>{mode === "login" ? "New here?" : "Have an account?"}</button>
          </div>
          <h1>Tell Genie what you can’t eat. Then ask for anything.</h1>
          {mode === "login"
            ? <><p className="lead">Your diet, allergies and usual order are saved with your account.</p><div className="picture" inert><Thali value={emptyProfile} onChange={() => {}} /></div></>
            : <Thali value={profile} onChange={change} />}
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
          <div className="promise">
            <p>Code checks every dish against your rules. The AI cannot skip them.</p>
            <p>Nothing is ordered until you see the total and say yes.</p>
            <p className="small">Allergen data comes from restaurants. If a reaction could be serious, check with the restaurant too.</p>
          </div>
        </div>
      </form>
    </main>
  );
}
