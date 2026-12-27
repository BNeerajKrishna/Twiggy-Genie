"use client";
/**
 * Plain English: the main Genie screen, laid out like ChatGPT / Claude.
 * - Left sidebar: logo, "New chat", your food profile, account.
 * - Centre: the conversation. Genie's replies stream in word by word; every
 *   tool it uses shows as a quiet row you can expand. The order preview shows
 *   as a receipt with "Yes, place the order" / "Change something" buttons.
 *   Live order updates are pushed into the conversation.
 * - Right: the live cart and your orders (a drawer on small screens).
 * Bonus: the mic button lets you speak your order; the speaker reads replies aloud.
 */
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import CartPanel from "./CartPanel";
import Markdown from "./Markdown";
import OrdersPanel from "./OrdersPanel";
import ProfileDialog from "./ProfileDialog";
import ToolCall, { readToolResult } from "./ToolCall";
import { BagIcon, CloseIcon, MenuIcon, MicIcon, PlusIcon, SendIcon, SpeakerIcon, StopIcon } from "./icons";
import { DIET_OPTIONS, rupees, type Order, type PublicProfile } from "./types";

const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "clear_cart", "place_order", "view_cart", "preview_order"]);
const ORDER_TOOLS = new Set(["place_order", "cancel_order"]);

const SUGGESTIONS = [
  { title: "Something spicy", text: "Order something spicy under ₹300 that arrives in 30 minutes" },
  { title: "Dinner ideas", text: "What's good for dinner tonight?" },
  { title: "A sweet treat", text: "Show me desserts under ₹150" },
  { title: "Where's my food?", text: "Track my last order" },
];

interface LiveNote {
  id: string;
  afterMessage: number;
  order: Order;
}

type AnyPart = { type: string; text?: string; toolName?: string; state?: string; input?: unknown; output?: unknown; errorText?: string };

function toolNameOf(p: AnyPart): string | null {
  if (p.type === "dynamic-tool") return p.toolName ?? null;
  if (p.type.startsWith("tool-")) return p.type.slice(5);
  return null;
}

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

const STATUS_TEXT: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "The restaurant accepted your order",
  PREPARING: "Your food is being prepared",
  OUT_FOR_DELIVERY: "Your rider is on the way",
  DELIVERED: "Delivered. Enjoy your meal!",
  CANCELLED: "Order cancelled",
};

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
  // The conversation is kept in this browser (per account), so a page refresh doesn't lose it.
  const storageKey = `genie-chat:${profile.email ?? profile.name}`;
  const [savedMessages] = useState<UIMessage[]>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem(storageKey) : null;
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const { messages, sendMessage, setMessages, status, error, stop } = useChat({ transport, messages: savedMessages });

  useEffect(() => {
    if (status !== "ready" && status !== "error") return;
    try {
      if (messages.length) window.localStorage.setItem(storageKey, JSON.stringify(messages.slice(-60)));
      else window.localStorage.removeItem(storageKey);
    } catch {
      /* storage full or disabled: the chat still works, it just won't survive a refresh */
    }
  }, [messages, status, storageKey]);
  const [input, setInput] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [notes, setNotes] = useState<LiveNote[]>([]);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const busy = status === "submitted" || status === "streaming";
  const firstName = profile.name.split(" (")[0];
  const dietLabel = DIET_OPTIONS.find((d) => d.value === profile.diet)?.label ?? profile.diet;

  // Refresh the cart / orders panels whenever a cart or order tool finishes.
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

  // When Genie saves a new diet (after your yes), refresh the profile shown in the sidebar.
  const dietChanges = useMemo(
    () => messages.flatMap((m) => m.parts as AnyPart[]).filter((p) => toolNameOf(p) === "change_diet" && p.state === "output-available" && readToolResult(p.output).data).length,
    [messages],
  );
  useEffect(() => {
    if (!dietChanges) return;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.profile && onProfileChange(d.profile))
      .catch(() => {});
  }, [dietChanges, onProfileChange]);

  // Quick replies under the latest preview / reconfirmation request.
  const quickReply = useMemo(() => {
    if (status !== "ready" || !messages.length) return null;
    const last = messages[messages.length - 1];
    if (last.role !== "assistant") return null;
    let kind: "confirm" | "reconfirm" | "diet" | null = null;
    let total = 0;
    for (const p of last.parts as AnyPart[]) {
      const name = toolNameOf(p);
      if (p.state !== "output-available") continue;
      const { data, error: err } = readToolResult(p.output);
      if (name === "ask_diet_change" && data) kind = "diet";
      if (name === "preview_order" && data) {
        kind = "confirm";
        total = Number(data.total);
      }
      if (name === "place_order" && err && /second|again|reconfirm|above/i.test(err)) kind = "reconfirm";
      if (name === "place_order" && data) kind = null;
    }
    return kind ? { kind, total } : null;
  }, [messages, status]);

  // Follow new text only while the reader is at the bottom (like ChatGPT):
  // if you scroll up to read something, the page stops jumping down.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, notes, status, quickReply]);

  function onScroll() {
    const el = scrollRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  // Auto-grow the message box.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  // Read the latest reply aloud when it finishes (if the speaker is on).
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
    stickToBottom.current = true;
    sendMessage({ text: t });
    setInput("");
  }

  function newChat() {
    if (busy) stop();
    setMessages([]);
    setNotes([]);
    setSidebarOpen(false);
    stickToBottom.current = true;
    inputRef.current?.focus();
  }

  function toggleMic() {
    const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Rec = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Rec) {
      alert("Voice input needs Chrome or Edge.");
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
    setNotes((n) => (n.some((x) => x.id === `${o.order_id}-${o.status}`) ? n : [...n, { id: `${o.order_id}-${o.status}`, afterMessage: messages.length, order: o }]));
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    onLogout();
  }

  const notesAfter = (i: number) =>
    notes
      .filter((n) => n.afterMessage === i)
      .map((n) => (
        <div key={n.id} className={`live-note s-${n.order.status.toLowerCase()}`} role="status">
          <span className="live-dot" aria-hidden="true" />
          <span>
            <strong>{STATUS_TEXT[n.order.status] ?? n.order.status_label}</strong>
            <span className="live-meta">
              {n.order.restaurant.name}, order {n.order.order_id}
              {n.order.status !== "DELIVERED" && n.order.status !== "CANCELLED" ? `, about ${n.order.minutes_remaining} min to go` : ""}
            </span>
          </span>
        </div>
      ));

  return (
    <div className={`shell ${sidebarOpen ? "sidebar-open" : ""} ${cartOpen ? "cart-open" : ""}`}>
      {/* ---------- left sidebar ---------- */}
      <aside className="sidebar" aria-label="Sidebar">
        <div className="sb-top">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              ✦
            </span>
            Twiggy Genie
          </div>
          <button className="icon-btn only-mobile" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar">
            <CloseIcon />
          </button>
        </div>
        <button className="new-chat" onClick={newChat}>
          <PlusIcon /> New chat
        </button>

        <div className="sb-section">
          <div className="sb-heading">Genie orders for</div>
          <dl className="facts">
            <div>
              <dt>Diet</dt>
              <dd>{dietLabel}</dd>
            </div>
            <div>
              <dt>Allergies</dt>
              <dd>{profile.allergens.length ? profile.allergens.map((a) => a.replace("_", " ")).join(", ") : "None"}</dd>
            </div>
            <div>
              <dt>City</dt>
              <dd>{profile.city}</dd>
            </div>
            <div>
              <dt>Budget</dt>
              <dd>{rupees(profile.default_budget)} per order</dd>
            </div>
          </dl>
          <button className="text-btn" onClick={() => setShowProfile(true)}>
            Edit profile
          </button>
        </div>

        <div className="sb-section sb-note">
          Every dish is checked against your diet and allergies, and nothing is ordered until you say yes.
        </div>

        <div className="sb-foot">
          <button className="account" onClick={() => setShowProfile(true)}>
            <span className="avatar-circle">{firstName.slice(0, 1).toUpperCase()}</span>
            <span className="account-name">{firstName}</span>
          </button>
          <button className="text-btn" onClick={logout}>
            Log out
          </button>
        </div>
      </aside>
      <div className="scrim" onClick={() => { setSidebarOpen(false); setCartOpen(false); }} aria-hidden="true" />

      {/* ---------- conversation ---------- */}
      <main className="main">
        <header className="main-top">
          <button className="icon-btn only-mobile" onClick={() => setSidebarOpen(true)} aria-label="Open sidebar">
            <MenuIcon />
          </button>
          <div className="main-title">Genie</div>
          <button className="cart-toggle" onClick={() => setCartOpen((o) => !o)} aria-label="Show cart and orders">
            <BagIcon />
            <span>Cart</span>
            {cartCount > 0 && <span className="count">{cartCount}</span>}
          </button>
        </header>

        <div className="scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="thread">
            {messages.length === 0 ? (
              <div className="welcome">
                <h1>What are you craving, {firstName}?</h1>
                <p>Tell me what you feel like eating. I’ll find dishes that fit your diet and allergies, show you the order, and wait for your yes.</p>
                <div className="suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s.title} onClick={() => send(s.text)} disabled={busy}>
                      <strong>{s.title}</strong>
                      <span>{s.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {notesAfter(0)}
            {messages.map((m, idx) => (
              <div key={m.id}>
                {m.role === "user" ? (
                  <div className="turn user">
                    <div className="user-bubble">
                      {(m.parts as AnyPart[]).map((p, i) => (p.type === "text" ? <p key={i}>{p.text}</p> : null))}
                    </div>
                  </div>
                ) : (
                  <div className="turn assistant">
                    <div className="genie-avatar" aria-hidden="true">
                      ✦
                    </div>
                    <div className="assistant-body">
                      {(m.parts as AnyPart[]).map((p, i) => {
                        const name = toolNameOf(p);
                        if (name) return <ToolCall key={i} part={{ toolName: name, state: p.state ?? "", input: p.input, output: p.output, errorText: p.errorText }} />;
                        if (p.type === "text" && p.text) return <Markdown key={i} text={p.text} />;
                        return null;
                      })}
                    </div>
                  </div>
                )}
                {notesAfter(idx + 1)}
              </div>
            ))}
            {quickReply && (
              <div className="quick-replies">
                <button className="qr-yes" onClick={() => send(quickReply.kind === "reconfirm" ? "yes, I confirm the amount" : "yes")}>
                  {quickReply.kind === "diet" ? "Yes, switch my diet" : quickReply.kind === "reconfirm" ? "Yes, I confirm the amount" : `Yes, place the order${quickReply.total ? ` (${rupees(quickReply.total)})` : ""}`}
                </button>
                <button className="qr-alt" onClick={() => inputRef.current?.focus()}>
                  {quickReply.kind === "diet" ? "Something else" : "Change something"}
                </button>
              </div>
            )}
            {status === "submitted" && (
              <div className="turn assistant">
                <div className="genie-avatar" aria-hidden="true">
                  ✦
                </div>
                <div className="typing" aria-label="Genie is thinking">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
            {error && (
              <div className="chat-error" role="alert">
                Genie couldn’t reply. {error.message && !/^\s*\{/.test(error.message) ? error.message : "Send your message again."}
              </div>
            )}
          </div>
        </div>

        <div className="composer-wrap">
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder={listening ? "Listening…" : "Ask Genie for food"}
              maxLength={1000}
              aria-label="Message Genie"
            />
            <div className="composer-actions">
              <div className="left-actions">
                <button type="button" className={`icon-btn ${listening ? "active" : ""}`} onClick={toggleMic} aria-label="Speak your order" title="Speak your order">
                  <MicIcon />
                </button>
                <button type="button" className={`icon-btn ${speak ? "active" : ""}`} onClick={() => setSpeak((s) => !s)} aria-label="Read replies aloud" title="Read replies aloud">
                  <SpeakerIcon />
                </button>
              </div>
              {busy ? (
                <button type="button" className="send-btn" onClick={() => stop()} aria-label="Stop">
                  <StopIcon />
                </button>
              ) : (
                <button className="send-btn" disabled={!input.trim()} aria-label="Send">
                  <SendIcon />
                </button>
              )}
            </div>
          </form>
          <p className="composer-hint">Genie checks every dish against your diet and allergies and always asks before ordering.</p>
        </div>
      </main>

      {/* ---------- right: cart + orders ---------- */}
      <aside className="rightbar" aria-label="Cart and orders">
        <div className="rb-top only-drawer">
          <strong>Cart and orders</strong>
          <button className="icon-btn" onClick={() => setCartOpen(false)} aria-label="Close cart">
            <CloseIcon />
          </button>
        </div>
        <CartPanel refreshKey={cartKey} onCount={setCartCount} />
        <OrdersPanel refreshKey={orderKey} onStatusUpdate={onStatusUpdate} />
      </aside>

      {showProfile && <ProfileDialog profile={profile} onClose={() => setShowProfile(false)} onSaved={onProfileChange} />}
    </div>
  );
}
