"use client";
/**
 * Plain English: the profile window. Edit your address, city, diet, allergies
 * and budget, and create a personal token to connect Claude Desktop or Cursor
 * to your Twiggy account over MCP.
 */
import { useState } from "react";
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
  const [msg, setMsg] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data = await res.json();
    setBusy(false);
    if (res.ok) {
      onSaved(data.profile);
      setMsg("Saved. Genie will use your new profile from the next message.");
    } else setMsg(data?.error?.message ?? "Couldn't save.");
  }

  async function makeToken() {
    const res = await fetch("/api/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: "My MCP client" }) });
    const data = await res.json();
    if (res.ok) setToken(data.token);
    else setMsg(data?.error?.message ?? "Couldn't create a token.");
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Profile">
        <div className="modal-head">
          <h2>Your profile</h2>
          <button className="link" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <form onSubmit={save}>
          <label>
            Name
            <input required value={form.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <div className="row">
            <label>
              City
              <select value={form.city} onChange={(e) => set("city", e.target.value)}>
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Default budget (₹)
              <input type="number" min={50} max={100000} value={form.budget} onChange={(e) => set("budget", Number(e.target.value))} />
            </label>
          </div>
          <label>
            Delivery address
            <input required minLength={3} value={form.address} onChange={(e) => set("address", e.target.value)} />
          </label>
          <label>
            Diet
            <select value={form.diet} onChange={(e) => set("diet", e.target.value)}>
              {DIET_OPTIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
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
          {msg && <div className="muted small">{msg}</div>}
          <button className="primary" disabled={busy}>
            Save profile
          </button>
        </form>

        <div className="mcp-box">
          <h3>Use Twiggy from Claude Desktop or Cursor</h3>
          <p className="muted small">
            MCP endpoint: <code>{origin}/mcp</code> (Streamable HTTP, header <code>Authorization: Bearer &lt;token&gt;</code>)
          </p>
          {token ? (
            <>
              <p className="small">Your token (shown only once, keep it secret):</p>
              <code className="token">{token}</code>
            </>
          ) : (
            <button className="secondary" onClick={makeToken}>
              Create MCP token
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
