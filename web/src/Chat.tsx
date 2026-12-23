import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, chat, type Cart, type Order, type Preview, type Reply, type SavedChat, type ToolTrace, type User, type UsualOrder } from "./api.ts";
import { DishArt, DishName } from "./Bill.tsx";
import { Mark } from "./marks.tsx";
import { describeRules, checkedFor, label, markFor } from "./ProfileFields.tsx";
import { Shelf, Start } from "./Shelf.tsx";
import { isFinished, NOW, STAGES } from "./stages.ts";
import { suggestionFor } from "./time-of-day.ts";
import { ConfirmButton, Problem } from "./ui.tsx";
import { ORDER_OPENING } from "../../src/genie/wording.ts";
import { useSpeech } from "./speech.ts";
import { useVoice } from "./voice.ts";

interface Message {
  user: string;
  reply: Reply;
  /** Tool running right now. */
  running?: string;
  error?: string;
  stats?: { seconds: string; cost: number | null };
}

// Each of these has matching dishes in all six cities. Dosa, biryani and desserts do not.
const EXAMPLES: Record<User["diet"], string[]> = {
  veg: ["Something spicy under ₹300", "Kuch paneer ka chahiye"],
  jain: ["Something mild under ₹300", "Kuch halka khana chahiye"],
  eggetarian: ["An egg dish", "Kuch paneer ka chahiye"],
  nonveg: ["A chicken dish for two", "Kuch teekha khana hai, 300 ke andar"],
};
const examplesFor = (diet: User["diet"], hour: number) => [suggestionFor(hour), ...EXAMPLES[diet]];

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

interface Props {
  saved: SavedChat;
  user: User;
  cart: Cart | undefined;
  /** The latest order, updated as its status changes. */
  order: Order | null;
  /** The meal this user orders most. */
  usual: UsualOrder | null;
  /** Allergens named in this chat, on top of the profile. */
  mentioned: string[];
  /** Something to say on the user's behalf, from a button elsewhere on the page. */
  ask: { text: string; review?: boolean } | undefined;
  onChange: () => Promise<void>;
}

export function Chat({ saved, user, cart, order, usual, mentioned, ask, onChange }: Props) {
  const [messages, setMessages] = useState<Message[]>(saved.turns);
  const [pending, setPending] = useState(saved.pending);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const voice = useVoice(setText);
  const speech = useSpeech();

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
    if (messages.length > 0) void end.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  const send = async (message: string, { confirmation_id, review = false, retry = false }: { confirmation_id?: string; review?: boolean; retry?: boolean } = {}) => {
    if (busy || message.trim() === "") return;
    voice.stop();
    speech.stop();
    let spoken = "";
    setBusy(true);
    setText("");
    setProblem("");
    setPending(null);
    setMessages((all) => [...(retry ? all.slice(0, -1) : all), { user: message, reply: { text: "", tools: [] } }]);
    const update = (change: (m: Message) => Message) => setMessages((all) => [...all.slice(0, -1), change(all.at(-1)!)]);
    const updateReply = (change: (r: Reply) => Reply) => update((m) => ({ ...m, reply: change(m.reply) }));
    try {
      await chat({ message, ...(confirmation_id && { confirmation_id }), ...(review && { review }) }, (event) => {
        if (event.type === "text") spoken += event.delta;
        if (event.type === "error") spoken = event.message;
        if (event.type === "text") updateReply((r) => ({ ...r, text: r.text + event.delta }));
        else if (event.type === "basic") updateReply((r) => ({ ...r, basic: true }));
        else if (event.type === "tool_start") update((m) => ({ ...m, running: event.name }));
        else if (event.type === "tool_end") update(({ running: _, ...m }) => ({ ...m, reply: { ...m.reply, tools: [...m.reply.tools, event.tool] } }));
        else if (event.type === "preview") {
          updateReply((r) => ({ ...r, preview: event.preview }));
          setPending({ confirmation_id: event.preview.confirmation_id, second_ask: event.second_ask });
        } else if (event.type === "order") updateReply((r) => ({ ...r, order: event.order }));
        else if (event.type === "error") update(({ running: _, ...m }) => ({ ...m, error: event.message }));
        // Confirmations are handled by code and take no noticeable time.
        else if (event.ms >= 100) update((m) => ({ ...m, stats: { seconds: (event.ms / 1000).toFixed(1), cost: event.usage.cost_usd } }));
      });
    } catch (err) {
      spoken = (err as Error).message;
      update(({ running: _, ...m }) => ({ ...m, error: (err as Error).message }));
    } finally {
      setBusy(false);
      speech.say(spoken);
      void onChange();
      input.current?.focus();
    }
  };

  useEffect(() => {
    if (ask) void send(ask.text, { review: ask.review ?? false });
    // Only when a button is pressed, not when `send` is made again.
  }, [ask]);
  const review = () => void send("Order my cart", { review: true });

  const startOver = async () => {
    speech.stop();
    try {
      // Also empties the cart and forgets allergies mentioned only in this chat.
      await api("DELETE", "/chat");
      await api("DELETE", "/cart");
      setMessages([]);
      setPending(null);
      setProblem("");
      void onChange();
    } catch (err) {
      setProblem((err as Error).message);
    }
  };

  const forget = (allergen: string) =>
    void api("DELETE", `/avoiding/${encodeURIComponent(allergen)}`).then(onChange, (err: Error) => setProblem(err.message));

  return (
    <section className="chat" aria-label="Chat with Genie">
      <div className="messages" role="log" aria-label="Conversation" aria-busy={busy} tabIndex={0}>
        {!saved.online && <p className="notice">Genie has no AI model connected yet. Type a dish and you get a basic search instead.</p>}
        {saved.failing && messages.length === 0 && <p className="notice">Genie's AI is not available right now. Type a dish for a basic search, or add one below. You can still order.</p>}
        {messages.length === 0 && (
          <Start user={user} examples={[...(usual ? [`My usual from ${usual.restaurant}`] : []), ...examplesFor(user.diet, new Date().getHours())]} cart={cart} onChange={onChange} onReview={review} onSay={(t) => void send(t)} />
        )}
        {messages.map((m, i) => {
          const last = i === messages.length - 1;
          return (
            <article key={i}>
              <p className="said">{m.user}</p>
              <div className="reply">
                {last && busy ? <Working tools={m.reply.tools} running={m.running} /> : <Trace tools={m.reply.tools} stats={m.stats} />}
                {m.reply.basic && <p className="basic small">Genie's AI is not available right now, so {m.reply.preview ? "this check was done without it" : "this is a basic search, not a conversation"}. Your food rules still apply.</p>}
                <Answer reply={m.reply} />
                {m.error && <Problem message={m.error} {...(last && !busy && { retry: () => void send(m.user, { retry: true }) })} />}
                {last && !busy && <Found reply={m.reply} cart={cart} onChange={onChange} onReview={review} />}
                {m.reply.order && <Placed order={m.reply.order} live={order?.order_id === m.reply.order.order_id ? order : null} />}
                {m.reply.preview && (
                  <PreviewCard
                    preview={m.reply.preview}
                    active={last && !busy && pending?.confirmation_id === m.reply.preview.confirmation_id}
                    secondAsk={pending?.second_ask ?? false}
                    onConfirm={(label) => void send(label, { confirmation_id: m.reply.preview!.confirmation_id })}
                  />
                )}
              </div>
            </article>
          );
        })}
        <div ref={end} />
      </div>
      {(problem || voice.error) && <p className="error" role="alert">{problem || voice.error}</p>}
      <form className="composer" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(text); }}>
        {mentioned.length > 0 && !busy && (
          <div className="mentioned" role="group" aria-label="Also avoiding, from this chat">
            <p className="small">Also avoiding, from this chat:</p>
            {mentioned.map((a) => <ConfirmButton key={a} className="link" label={`${label(a)} (remove)`} question={`Stop avoiding ${label(a)}? Only do this if it was a mistake.`} yes="Yes, stop avoiding it" onConfirm={() => forget(a)} />)}
          </div>
        )}
        <div className="field">
        <input ref={input} aria-label="Message to Genie" placeholder={voice.listening ? "Listening…" : "Tell Genie what you want"} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        {voice.supported && (
          <button type="button" className="mic" aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak"} title="Speak in English or Hindi" onClick={() => { speech.stop(); voice.toggle(); }}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
          </button>
        )}
        <button className="primary" disabled={busy || text.trim() === ""}>Send</button>
        </div>
        <div className="under">
          <p className="rules small"><Mark type={markFor(user.diet)} silent /> Your rules: {describeRules(user)}</p>
          {speech.supported && <button type="button" className="link" onClick={speech.toggle}>Read aloud: {speech.on ? "on" : "off"}</button>}
          {messages.length > 0 && !busy && <ConfirmButton className="link" label="New chat" question="Start again? This clears the chat and your cart." yes="Yes, clear it" onConfirm={() => void startOver()} />}
        </div>
      </form>
    </section>
  );
}

/** The order itself is on the bill below, so its sentence is kept for screen readers only. */
function Answer({ reply }: { reply: Reply }) {
  const at = reply.preview ? reply.text.search(ORDER_OPENING) : -1;
  const shown = at === -1 ? reply.text : reply.text.slice(0, at).trim();
  return (
    <>
      {shown && <p className="answer">{shown}</p>}
      {at !== -1 && <p className="sr-only">{reply.text.slice(at)}</p>}
    </>
  );
}

/** Each step as it happens, so a slow answer still shows progress. */
function Working({ tools, running }: { tools: ToolTrace[]; running: string | undefined }) {
  return (
    <ol className="working">
      {tools.map((t, i) => <li key={i} className={t.ok ? "ok" : "refused"}>{t.ok ? (TOOL_NAMES[t.name]?.[1] ?? t.name) : t.refusal}</li>)}
      <li className="now">{running ? (TOOL_NAMES[running]?.[0] ?? running) : tools.length === 0 ? "Reading your message" : "Deciding what to do next"}</li>
    </ol>
  );
}

/** Pictures of what a search found, while the choice is still open. */
function Found({ reply, ...shelf }: { reply: Reply; cart: Cart | undefined; onChange: () => Promise<void>; onReview: () => void }) {
  const dishes = reply.tools.findLast((t) => t.dishes?.length)?.dishes;
  const settled = reply.preview || reply.order || reply.tools.some((t) => t.ok && t.name === "add_to_cart");
  return dishes && !settled ? <Shelf dishes={dishes} {...shelf} /> : null;
}

/** Follows the order while it is the latest one. The conversation is a live log, so screen readers hear each change. */
function Placed({ order, live }: { order: Order; live: Order | null }) {
  const reached = live ? Object.keys(STAGES).indexOf(live.status) : -1;
  return (
    <div className="placed">
      <div className="plates">{order.items.slice(0, 4).map((i) => <DishArt key={`${i.dish_id} ${i.for}`} name={i.name} />)}</div>
      <div className="progress">
        <p><strong>{live ? NOW[live.status] : "Order placed"}</strong><br />{order.restaurant.name}</p>
        {live && !isFinished(live.status) && <div className="bar" aria-hidden="true">{Object.keys(STAGES).slice(1).map((status, i) => <span key={status} className={i < reached ? "done" : i === reached ? "now" : ""} />)}</div>}
      </div>
    </div>
  );
}

/** What Genie did, including what the safety rules refused. */
function Trace({ tools, stats }: { tools: ToolTrace[]; stats: Message["stats"] }) {
  if (tools.length === 0) return null;
  const refused = tools.filter((t) => !t.ok).length;
  return (
    <details className="trace">
      <summary>
        {tools.length} {tools.length === 1 ? "step" : "steps"}{stats && ` in ${stats.seconds} s`}
        {refused > 0 && <span className="refused">, {refused} refused by rules</span>}
      </summary>
      <ol>
        {tools.map((t, i) => (
          <li key={i}>
            {t.ok ? (TOOL_NAMES[t.name]?.[1] ?? t.name) : <span className="refused">{t.refusal}</span>} <span className="small">{t.ms} ms</span>
            <code>{t.name}({JSON.stringify(t.args)})</code>
          </li>
        ))}
      </ol>
      {!!stats?.cost && <p>AI cost: ${stats.cost.toFixed(4)}</p>}
    </details>
  );
}

function PreviewCard({ preview, active, secondAsk, onConfirm }: { preview: Preview; active: boolean; secondAsk: boolean; onConfirm: (label: string) => void }) {
  const { cart } = preview;
  return (
    <div className={`bill preview${active ? "" : " past"}`}>
      <h2>{cart.restaurant!.name}</h2>
      <ul className="lines">{cart.items.map((i) => <li key={`${i.dish_id} ${i.for}`}><DishName item={i} count /><span>₹{i.line_total}</span></li>)}</ul>
      <p className="total"><span>Total</span><span>₹{cart.total}</span></p>
      <p className="small">About {cart.eta_minutes} minutes to {preview.address}</p>
      {cart.avoiding.length > 0 && <p className="safe">Checked: {checkedFor(cart.avoiding)}</p>}
      {active && <button className="primary" onClick={() => onConfirm("Yes, place it")}>{secondAsk ? `Yes, pay exactly ₹${cart.total}` : `Place order for ₹${cart.total}`}</button>}
    </div>
  );
}
