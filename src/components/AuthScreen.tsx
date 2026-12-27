"use client";
/**
 * Plain English: the login / sign-up screen, plus one-click demo accounts so
 * anyone (including the judges) can try Genie without creating an account.
 * On wide screens the right half shows a short example conversation, using
 * real dishes from the Twiggy dataset.
 */
import { useState } from "react";
import { FoodMark } from "./icons";
import { ALLERGEN_OPTIONS, CITIES, DIET_OPTIONS, type PublicProfile } from "./types";

const DEMOS = [
  { id: "priya", label: "Priya", detail: "Vegetarian, peanut allergy, Bengaluru" },
  { id: "arjun", label: "Arjun", detail: "Non-vegetarian, shellfish allergy, Hyderabad" },
  { id: "meera", label: "Meera", detail: "Jain, gluten-free, Mumbai" },
];

async function post(url: string, body: unknown): Promise<{ ok: boolean; data: { profile?: PublicProfile; error?: { message: string } } }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({ error: { message: "The server sent an unexpected reply. Try again in a moment." } }));
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: { message: "Couldn't reach Twiggy. Check your connection and try again." } } };
  }
}

export default function AuthScreen({ onLoggedIn }: { onLoggedIn: (p: PublicProfile) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    email: "",
    password: "",
    name: "",
    address: "",
    city: "Bengaluru",
    diet: "veg",
    allergens: [] as string[],
    budget: 500,
  });

  const set = (k: keyof typeof form, v: unknown) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, data } =
      mode === "login" ? await post("/api/auth/login", { email: form.email, password: form.password }) : await post("/api/auth/signup", form);
    setBusy(false);
    if (ok && data.profile) onLoggedIn(data.profile);
    else setError(data.error?.message ?? "That didn't work. Check the details and try again.");
  }

  async function demo(account: string) {
    setBusy(true);
    setError(null);
    const { ok, data } = await post("/api/auth/demo", { account });
    setBusy(false);
    if (ok && data.profile) onLoggedIn(data.profile);
    else setError(data.error?.message ?? "The demo login didn't work. Try again in a moment.");
  }

  return (
    <div className="auth">
      <main className="auth-main">
        <div className="auth-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              ✦
            </span>
            Twiggy Genie
          </div>
          <h1 className="auth-title">Order food by chatting.</h1>
          <p className="auth-lede">
            Tell Genie what you feel like eating. It only suggests dishes that fit your diet and allergies, shows you the bill, and orders only
            after you say yes.
          </p>

          <section className="demo-block" aria-labelledby="demo-heading">
            <h2 id="demo-heading">Try it with a demo account</h2>
            <div className="demo-list">
              {DEMOS.map((d) => (
                <button key={d.id} className="demo-card" disabled={busy} onClick={() => demo(d.id)}>
                  <span className="avatar-circle" aria-hidden="true">
                    {d.label.slice(0, 1)}
                  </span>
                  <span className="demo-text">
                    <strong>Continue as {d.label}</strong>
                    <span>{d.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <div className="divider">
            <span>or use your own account</span>
          </div>

          <div className="segmented" role="tablist" aria-label="Log in or sign up">
            <button role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>
              Log in
            </button>
            <button role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>
              Sign up
            </button>
          </div>

          <form className="form" onSubmit={submit}>
            <label className="field">
              <span>Email</span>
              <input type="email" required value={form.email} onChange={(e) => set("email", e.target.value)} autoComplete="email" />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                type="password"
                required
                minLength={mode === "signup" ? 8 : 1}
                value={form.password}
                onChange={(e) => set("password", e.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
              />
            </label>
            {mode === "signup" && (
              <>
                <label className="field">
                  <span>Name</span>
                  <input required value={form.name} onChange={(e) => set("name", e.target.value)} autoComplete="name" />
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
                    <input type="number" min={50} max={100000} required value={form.budget} onChange={(e) => set("budget", Number(e.target.value))} />
                  </label>
                </div>
                <label className="field">
                  <span>Delivery address</span>
                  <input
                    required
                    minLength={3}
                    value={form.address}
                    onChange={(e) => set("address", e.target.value)}
                    placeholder="Flat, street, area"
                    autoComplete="street-address"
                  />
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
              </>
            )}
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button className="btn-primary" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
            </button>
          </form>
        </div>
      </main>

      {/* An example conversation with real Twiggy data (decorative). */}
      <aside className="auth-showcase" aria-hidden="true">
        <div className="showcase">
          <div className="turn user">
            <div className="user-bubble">
              <p>Something spicy under ₹300 in 35 minutes, no peanuts</p>
            </div>
          </div>
          <div className="turn assistant">
            <div className="genie-avatar">✦</div>
            <div className="assistant-body">
              <div className="tool is-done">
                <div className="tool-row">
                  <span className="tool-dot" />
                  <span className="tool-label">Searched restaurants</span>
                  <span className="tool-summary">spicy, under ₹300, within 35 min</span>
                </div>
              </div>
              <div className="md">
                <p>
                  Urban Junction 109 is closest, rated 4.4. Here’s the order. Shall I place it?
                </p>
              </div>
              <div className="receipt">
                <div className="receipt-head">
                  <div>
                    <div className="receipt-title">Order preview</div>
                    <div className="receipt-sub">Urban Junction 109</div>
                  </div>
                  <div className="receipt-eta">
                    <strong>31 min</strong>
                    <span>delivery</span>
                  </div>
                </div>
                <ul className="receipt-items">
                  <li>
                    <FoodMark type="veg" />
                    <span className="ri-name">2 × Pani Puri (Regular)</span>
                    <span className="ri-price">₹184</span>
                  </li>
                  <li>
                    <FoodMark type="veg" />
                    <span className="ri-name">1 × Pav Bhaji (Regular)</span>
                    <span className="ri-price">₹92</span>
                  </li>
                </ul>
                <div className="receipt-total">
                  <span>Total</span>
                  <strong>₹276</strong>
                </div>
              </div>
              <div className="quick-replies">
                <span className="qr-yes">Yes, place the order (₹276)</span>
                <span className="qr-alt">Change something</span>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
