import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, chat, type Preview, type Reply, type SavedChat, type ToolTrace, type User } from "./api.ts";
import { DishName } from "./Bill.tsx";
import { useVoice } from "./voice.ts";

interface Message {
  user: string;
  reply: Reply;
  /** Tool running right now. */
  running?: string;
  error?: string;
  stats?: string;
}

// Each of these has matching dishes in all six cities. Dosa, biryani and desserts do not.
const EXAMPLES: Record<User["diet"], string[]> = {
  veg: ["Something spicy under ₹300", "A mild lunch under ₹300", "Kuch paneer ka chahiye"],
  jain: ["Something mild under ₹300", "A Jain rice dish", "Kuch halka khana chahiye"],
  eggetarian: ["Something spicy under ₹300", "An egg dish for lunch", "Kuch paneer ka chahiye"],
  nonveg: ["A chicken dish for two", "Something spicy under ₹300", "Kuch teekha khana hai, 300 ke andar"],
};

const TOOL_NAMES: Record<string, [doing: string, done: string]> = {
  search_restaurants: ["Searching restaurants", "Searched restaurants"],
  get_menu: ["Reading a menu", "Read a menu"],
  add_to_cart: ["Updating your cart", "Updated the cart"],
  view_cart: ["Checking your cart", "Checked the cart"],
  preview_order: ["Checking the order", "Checked the order"],
  place_order: ["Placing the order", "Placed the order"],
  track_order: ["Checking your order", "Checked your order"],
  cancel_order: ["Cancelling", "Cancelled the order"],
};

export function Chat({ saved, user, onChange }: { saved: SavedChat; user: User; onChange: () => void }) {
  const [messages, setMessages] = useState<Message[]>(saved.turns);
  const [pending, setPending] = useState(saved.pending);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const voice = useVoice(setText);

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
    void end.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  const send = async (message: string, confirmation_id?: string) => {
    if (busy || message.trim() === "") return;
    voice.stop();
    setBusy(true);
    setText("");
    setProblem("");
    setPending(null);
    setMessages((all) => [...all, { user: message, reply: { text: "", tools: [] } }]);
    const update = (change: (m: Message) => Message) => setMessages((all) => [...all.slice(0, -1), change(all.at(-1)!)]);
    const updateReply = (change: (r: Reply) => Reply) => update((m) => ({ ...m, reply: change(m.reply) }));
    try {
      await chat({ message, ...(confirmation_id && { confirmation_id }) }, (event) => {
        if (event.type === "text") updateReply((r) => ({ ...r, text: r.text + event.delta }));
        else if (event.type === "tool_start") update((m) => ({ ...m, running: event.name }));
        else if (event.type === "tool_end") update(({ running: _, ...m }) => ({ ...m, reply: { ...m.reply, tools: [...m.reply.tools, event.tool] } }));
        else if (event.type === "preview") {
          updateReply((r) => ({ ...r, preview: event.preview }));
          setPending({ confirmation_id: event.preview.confirmation_id, second_ask: event.second_ask });
        } else if (event.type === "order") updateReply((r) => ({ ...r, order: event.order }));
        else if (event.type === "error") update(({ running: _, ...m }) => ({ ...m, error: event.message }));
        // Confirmations are handled by code and take no noticeable time.
        else if (event.ms >= 100) update((m) => ({ ...m, stats: `${(event.ms / 1000).toFixed(1)} s${event.usage.cost_usd ? `, $${event.usage.cost_usd.toFixed(4)}` : ""}` }));
      });
    } catch (err) {
      update(({ running: _, ...m }) => ({ ...m, error: (err as Error).message }));
    } finally {
      setBusy(false);
      onChange();
      input.current?.focus();
    }
  };

  const startOver = async () => {
    try {
      // Also empties the cart and forgets allergies mentioned only in this chat.
      await api("DELETE", "/chat");
      await api("DELETE", "/cart");
      setMessages([]);
      setPending(null);
      setProblem("");
      onChange();
    } catch (err) {
      setProblem((err as Error).message);
    }
  };

  return (
    <section className="chat" aria-label="Chat with Genie">
      <div className="messages" aria-live="polite" aria-busy={busy}>
        {!saved.online && <p className="notice">Genie has no AI model connected yet, so chat is off. Ordering through MCP still works.</p>}
        {messages.length === 0 && (
          <div className="empty">
            <h1>What do you feel like eating?</h1>
            <div className="examples">{EXAMPLES[user.diet].map((e) => <button key={e} onClick={() => void send(e)}>{e}</button>)}</div>
          </div>
        )}
        {messages.map((m, i) => {
          const last = i === messages.length - 1;
          return (
            <article key={i}>
              <p className="said">{m.user}</p>
              <div className="reply">
                <Trace tools={m.reply.tools} running={m.running} />
                {m.reply.text && <p className="answer">{m.reply.text}</p>}
                {last && busy && !m.reply.text && !m.running && <p className="small">Thinking…</p>}
                {m.error && <p className="error" role="alert">{m.error} <button className="link" disabled={busy} onClick={() => void send(m.user)}>Try again</button></p>}
                {m.reply.preview && (
                  <PreviewCard
                    preview={m.reply.preview}
                    active={last && !busy && pending?.confirmation_id === m.reply.preview.confirmation_id}
                    secondAsk={pending?.second_ask ?? false}
                    onConfirm={(label) => void send(label, m.reply.preview!.confirmation_id)}
                  />
                )}
                {m.stats && <p className="small stats">{m.stats}</p>}
              </div>
            </article>
          );
        })}
        <div ref={end} />
      </div>
      {(problem || voice.error) && <p className="error" role="alert">{problem || voice.error}</p>}
      <form className="composer" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(text); }}>
        {messages.length > 0 && <button type="button" className="quiet" disabled={busy} onClick={() => void startOver()}>New chat</button>}
        <input ref={input} aria-label="Message to Genie" placeholder={voice.listening ? "Listening…" : "Tell Genie what you want"} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        {voice.supported && (
          <button type="button" className="quiet" aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak"} title="Speak in English or Hindi" onClick={voice.toggle}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
          </button>
        )}
        <button className="primary" disabled={busy || text.trim() === ""}>Send</button>
      </form>
    </section>
  );
}

/** What Genie did, including what the safety rules refused. */
function Trace({ tools, running }: { tools: ToolTrace[]; running: string | undefined }) {
  if (tools.length === 0 && !running) return null;
  const refused = tools.filter((t) => !t.ok).length;
  return (
    <details className="trace">
      <summary>
        {running ? `${TOOL_NAMES[running]?.[0] ?? running}…` : `${tools.length} ${tools.length === 1 ? "step" : "steps"}`}
        {!running && refused > 0 && <span className="refused">, {refused} refused by rules</span>}
      </summary>
      <ol>
        {tools.map((t, i) => (
          <li key={i}>
            {t.ok ? (TOOL_NAMES[t.name]?.[1] ?? t.name) : <span className="refused">{t.refusal}</span>} <span className="small">{t.ms} ms</span>
            <code>{t.name}({JSON.stringify(t.args)})</code>
          </li>
        ))}
      </ol>
    </details>
  );
}

function PreviewCard({ preview, active, secondAsk, onConfirm }: { preview: Preview; active: boolean; secondAsk: boolean; onConfirm: (label: string) => void }) {
  const { cart } = preview;
  return (
    <div className={`bill preview${active ? "" : " past"}`}>
      <h2>{cart.restaurant!.name}</h2>
      <ul>{cart.items.map((i) => <li key={`${i.dish_id} ${i.for}`}><DishName item={i} count /><span>₹{i.line_total}</span></li>)}</ul>
      <p className="total"><span>Total</span><span>₹{cart.total}</span></p>
      <p className="small">About {cart.eta_minutes} minutes to {preview.address}</p>
      {cart.avoiding.length > 0 && <p className="safe">Checked: no {cart.avoiding.map((a) => a.replace("_", " ")).join(", no ")} listed</p>}
      {active && <button className="primary" onClick={() => onConfirm("Yes, place it")}>{secondAsk ? `Yes, pay exactly ₹${cart.total}` : `Place order for ₹${cart.total}`}</button>}
    </div>
  );
}
