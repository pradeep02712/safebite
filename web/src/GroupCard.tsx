import { useEffect, useState } from "react";
import { api, type Group } from "./api.ts";
import { Mark } from "./marks.tsx";
import { describeRules, markFor } from "./ProfileFields.tsx";
import { ConfirmButton } from "./ui.tsx";

const REFRESH_MS = 4000;

/** Lets the host invite friends into the current order and see who has joined. */
export function GroupCard({ group, onChange }: { group: Group | null; onChange: () => void }) {
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const open = group !== null;

  useEffect(() => {
    if (!open) return;
    // Friends join and add dishes from their own phones.
    const timer = setInterval(() => document.visibilityState === "visible" && onChange(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, onChange]);

  const change = (method: string, path: string) => {
    setError("");
    api(method, path).then(onChange, (err: Error) => setError(err.message));
  };

  if (!group) {
    return (
      <section className="card">
        <h2>Order with friends</h2>
        <p className="small">Share a link. Friends set their own food rules and add dishes to your cart.</p>
        <button onClick={() => change("POST", "/group")}>Get an invite link</button>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    );
  }

  const link = `${location.origin}/?join=${group.code}`;
  const copy = () => navigator.clipboard.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2500); }, () => setError("Could not copy. Select the link and copy it."));
  return (
    <section className="card">
      <h2>Order with friends</h2>
      <label>Invite link<input readOnly value={link} onFocus={(e) => e.target.select()} /></label>
      <div className="actions">
        <button className="primary" onClick={() => void copy()}>{copied ? "Copied" : "Copy link"}</button>
        <span className="sr-only" role="status">{copied && "Link copied"}</span>
        <a className="button" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Add your food to our order: ${link}`)}`}>WhatsApp</a>
      </div>
      {group.friends.length === 0 ? (
        <p className="small">Waiting for friends. They appear here as they join.</p>
      ) : (
        <ul className="friends">
          {group.friends.map((f) => (
            <li key={f.id}>
              <span className="dish"><Mark type={markFor(f.diet)} silent /><span><strong>{f.name}</strong><span className="small">{describeRules(f)}</span></span></span>
              <ConfirmButton className="link" label={`Remove ${f.name}`} question={`Remove ${f.name} and their dishes?`} yes="Yes, remove" onConfirm={() => change("DELETE", `/group/friends/${f.id}`)} />
            </li>
          ))}
        </ul>
      )}
      {group.friends.length > 0 && <p className="small">Nothing with anyone’s allergens can be added. Dishes you add are shared, so they also suit everyone’s diet.</p>}
      <ConfirmButton className="link" label="End group order" question={group.friends.length > 0 ? "End it? Your friends’ dishes will be removed." : "End it? The link will stop working."} yes="Yes, end it" onConfirm={() => change("DELETE", "/group")} />
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
