"use client";
/**
 * Plain English: the profile window. Edit your address, city, diet, allergies
 * and budget, and create a personal token to connect Claude Desktop or Cursor
 * to your Twiggy account over MCP. Press Escape or click outside to close.
 */
import { useEffect, useRef, useState } from "react";
import { CloseIcon } from "./icons";
import { ALLERGEN_OPTIONS, CITIES, DIET_OPTIONS, type PublicProfile } from "./types";

export default function ProfileDialog({
  profile,
  onClose,
  onSaved,
}: {
  profile: PublicProfile;
  onClose: () => void;
  onSaved: (p: PublicProfile) => void;
}) {
  const [form, setForm] = useState({
    name: profile.name,
    address: profile.delivery_address,
    city: profile.city,
    diet: profile.diet as string,
    allergens: profile.allergens,
    budget: profile.default_budget,
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const set = (k: keyof typeof form, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  // Escape closes the window; focus moves into it once, when it opens.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const data = await res.json();
      if (res.ok) {
        onSaved(data.profile);
        setMsg({ ok: true, text: "Saved. Genie uses your new profile from your next message." });
      } else setMsg({ ok: false, text: data?.error?.message ?? "Your profile wasn't saved. Check the fields and try again." });
    } catch {
      setMsg({ ok: false, text: "Couldn't reach Twiggy. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function makeToken() {
    try {
      const res = await fetch("/api/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: "My MCP client" }) });
      const data = await res.json();
      if (res.ok) setToken(data.token);
      else setMsg({ ok: false, text: data?.error?.message ?? "The token wasn't created. Try again." });
    } catch {
      setMsg({ ok: false, text: "Couldn't reach Twiggy. Check your connection and try again." });
    }
  }

  async function copyToken() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the token is still visible to copy by hand */
    }
  }

  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div
        className="dialog"
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-title"
      >
        <div className="dialog-head">
          <h2 id="profile-title">Your profile</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        <p className="dialog-lede">Genie reads this before every message. Dishes that break your diet or contain your allergens are never shown or ordered.</p>
        <form className="form" onSubmit={save}>
          <label className="field">
            <span>Name</span>
            <input required value={form.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <div className="field-row">
            <label className="field">
              <span>City</span>
              <select value={form.city} onChange={(e) => set("city", e.target.value)}>
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Budget per order (₹)</span>
              <input type="number" min={50} max={100000} value={form.budget} onChange={(e) => set("budget", Number(e.target.value))} />
            </label>
          </div>
          <label className="field">
            <span>Delivery address</span>
            <input required minLength={3} value={form.address} onChange={(e) => set("address", e.target.value)} />
          </label>
          <label className="field">
            <span>Diet</span>
            <select value={form.diet} onChange={(e) => set("diet", e.target.value)}>
              {DIET_OPTIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="chip-group">
            <legend>Allergies</legend>
            <div className="chips">
              {ALLERGEN_OPTIONS.map((a) => (
                <label key={a} className={`chip ${form.allergens.includes(a) ? "on" : ""}`}>
                  <input
                    type="checkbox"
                    checked={form.allergens.includes(a)}
                    onChange={(e) => set("allergens", e.target.checked ? [...form.allergens, a] : form.allergens.filter((x) => x !== a))}
                  />
                  {a.replace("_", " ")}
                </label>
              ))}
            </div>
          </fieldset>
          {msg && (
            <div className={msg.ok ? "form-note" : "form-error"} role="status">
              {msg.text}
            </div>
          )}
          <button className="btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save profile"}
          </button>
        </form>

        <section className="mcp-box">
          <h3>Use Twiggy from Claude Desktop or Cursor</h3>
          <p>
            Add the MCP server <code>{origin}/mcp</code> (Streamable HTTP) with the header <code>Authorization: Bearer &lt;your token&gt;</code>.
          </p>
          {token ? (
            <>
              <p>Your token. It’s shown only once, so keep it somewhere safe.</p>
              <div className="token-row">
                <code className="token">{token}</code>
                <button className="btn-secondary" onClick={copyToken}>
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </>
          ) : (
            <button className="btn-secondary" onClick={makeToken}>
              Create MCP token
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
