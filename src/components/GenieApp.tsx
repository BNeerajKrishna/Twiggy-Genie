"use client";
/**
 * Plain English: the main Genie screen.
 * Left: the chat. Genie's replies stream in word by word, and every tool it
 * uses appears as a small card (the "tool-call trace"). Live order updates
 * are pushed into the chat too. Right: the live cart and your orders.
 * Bonus: the 🎤 button lets you speak your order, and 🔊 reads replies aloud.
 */
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import CartPanel from "./CartPanel";
import Markdown from "./Markdown";
import OrdersPanel from "./OrdersPanel";
import ProfileDialog from "./ProfileDialog";
import ToolCall from "./ToolCall";
import { rupees, type Order, type PublicProfile } from "./types";

const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "clear_cart", "place_order", "view_cart", "preview_order"]);
const ORDER_TOOLS = new Set(["place_order", "cancel_order"]);

const SUGGESTIONS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "What's good for dinner tonight?",
  "Show me desserts under ₹150",
  "Track my last order",
];

interface LiveNote {
  id: string;
  afterMessage: number;
  text: string;
}

type AnyPart = { type: string; text?: string; toolName?: string; state?: string; input?: unknown; output?: unknown; errorText?: string };

function toolNameOf(p: AnyPart): string | null {
  if (p.type === "dynamic-tool") return p.toolName ?? null;
  if (p.type.startsWith("tool-")) return p.type.slice(5);
  return null;
}

// Browser speech recognition (Chrome/Edge); typed loosely because it isn't in every browser.
type SpeechRec = { lang: string; interimResults: boolean; start: () => void; stop: () => void; onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };

export default function GenieApp({
  profile,
  onProfileChange,
  onLogout,
}: {
  profile: PublicProfile;
  onProfileChange: (p: PublicProfile) => void;
  onLogout: () => void;
}) {
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);
  const { messages, sendMessage, status, error, stop } = useChat({ transport });
  const [input, setInput] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [notes, setNotes] = useState<LiveNote[]>([]);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const busy = status === "submitted" || status === "streaming";

  // Count finished cart/order tool calls; when the count changes, refresh the side panels.
  const { cartKey, orderKey } = useMemo(() => {
    let cart = 0;
    let order = 0;
    for (const m of messages)
      for (const p of m.parts as AnyPart[]) {
        const name = toolNameOf(p);
        if (!name || p.state !== "output-available") continue;
        if (CART_TOOLS.has(name)) cart++;
        if (ORDER_TOOLS.has(name)) order++;
      }
    return { cartKey: cart, orderKey: order };
  }, [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, notes, status]);

  // Read the last reply aloud when it finishes (if the speaker is on).
  const lastSpoken = useRef<string | null>(null);
  useEffect(() => {
    if (!speak || status !== "ready" || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant" || lastSpoken.current === last.id) return;
    lastSpoken.current = last.id;
    const text = (last.parts as AnyPart[])
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .replace(/[*`#]/g, "");
    if (text) {
      const u = new SpeechSynthesisUtterance(text.slice(0, 600));
      u.lang = "en-IN";
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    }
  }, [messages, status, speak]);

  function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    sendMessage({ text: t });
    setInput("");
  }

  function toggleMic() {
    const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Rec = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Rec) {
      alert("Voice input isn't supported in this browser. Try Chrome or Edge.");
      return;
    }
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const rec = new Rec();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const said = e.results[0]?.[0]?.transcript ?? "";
      if (said) send(said);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  function onStatusUpdate(o: Order) {
    const emoji: Record<string, string> = { PLACED: "🧾", ACCEPTED: "👍", PREPARING: "👩‍🍳", OUT_FOR_DELIVERY: "🛵", DELIVERED: "✅", CANCELLED: "❌" };
    setNotes((n) => [
      ...n,
      {
        id: `${o.order_id}-${o.status}`,
        afterMessage: messages.length,
        text: `${emoji[o.status] ?? "•"} Order ${o.order_id} from ${o.restaurant.name}: ${o.status_label}${o.status !== "DELIVERED" && o.status !== "CANCELLED" ? ` (about ${o.minutes_remaining} min to go)` : ""}`,
      },
    ]);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    onLogout();
  }

  const notesAfter = (i: number) => notes.filter((n) => n.afterMessage === i);

  return (
    <div className="app">
      <header className="topbar">
        <div className="logo">
          🧞 Twiggy <span>Genie</span>
        </div>
        <div className="who">
          <span className="pill">{profile.city}</span>
          <span className="pill">{profile.diet}</span>
          {profile.allergens.length > 0 && <span className="pill warn-pill">no {profile.allergens.join(", ").replace(/_/g, " ")}</span>}
          <span className="pill">budget {rupees(profile.default_budget)}</span>
          <button className="link" onClick={() => setShowProfile(true)}>
            {profile.name.split(" (")[0]} ▾
          </button>
          <button className="link" onClick={logout}>
            Log out
          </button>
        </div>
      </header>

      <main className="layout">
        <section className="chat">
          <div className="messages">
            {messages.length === 0 && (
              <div className="welcome">
                <h2>Hi {profile.name.split(" (")[0]}! What would you like to eat?</h2>
                <p className="muted">
                  I only suggest dishes that fit your diet and allergies, and I always show a preview and wait for your “yes” before ordering.
                </p>
                <div className="suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => send(s)} disabled={busy}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {notesAfter(0).map((n) => (
              <div key={n.id} className="live-note">
                {n.text}
              </div>
            ))}
            {messages.map((m, idx) => (
              <div key={m.id}>
                <div className={`msg ${m.role}`}>
                  {m.role === "assistant" && <div className="avatar">🧞</div>}
                  <div className="bubble">
                    {(m.parts as AnyPart[]).map((p, i) => {
                      const name = toolNameOf(p);
                      if (name) return <ToolCall key={i} part={{ toolName: name, state: p.state ?? "", input: p.input, output: p.output, errorText: p.errorText }} />;
                      if (p.type === "text" && p.text) return m.role === "assistant" ? <Markdown key={i} text={p.text} /> : <p key={i}>{p.text}</p>;
                      return null;
                    })}
                  </div>
                </div>
                {notesAfter(idx + 1).map((n) => (
                  <div key={n.id} className="live-note">
                    {n.text}
                  </div>
                ))}
              </div>
            ))}
            {status === "submitted" && <div className="thinking">Genie is thinking…</div>}
            {error && <div className="error">Genie couldn’t answer: {error.message || "please try again."}</div>}
            <div ref={bottomRef} />
          </div>

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <button type="button" className={`icon ${listening ? "on" : ""}`} onClick={toggleMic} title="Speak your order">
              🎤
            </button>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={listening ? "Listening…" : "Tell Genie what you'd like…"} maxLength={1000} />
            <button type="button" className={`icon ${speak ? "on" : ""}`} onClick={() => setSpeak((s) => !s)} title="Read replies aloud">
              🔊
            </button>
            {busy ? (
              <button type="button" className="primary" onClick={() => stop()}>
                Stop
              </button>
            ) : (
              <button className="primary" disabled={!input.trim()}>
                Send
              </button>
            )}
          </form>
        </section>

        <aside className="side">
          <CartPanel refreshKey={cartKey} />
          <OrdersPanel refreshKey={orderKey} onStatusUpdate={onStatusUpdate} />
        </aside>
      </main>

      {showProfile && <ProfileDialog profile={profile} onClose={() => setShowProfile(false)} onSaved={onProfileChange} />}
    </div>
  );
}
