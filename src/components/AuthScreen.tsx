"use client";
/**
 * Plain English: the login / sign-up screen, plus one-click demo accounts so
 * anyone can try Genie without creating an account.
 */
import { useState } from "react";
import { ALLERGEN_OPTIONS, CITIES, DIET_OPTIONS, type PublicProfile } from "./types";

const DEMOS = [
  { id: "priya", label: "Priya", detail: "Veg, peanut allergy, Bengaluru" },
  { id: "arjun", label: "Arjun", detail: "Non-veg, shellfish allergy, Hyderabad" },
  { id: "meera", label: "Meera", detail: "Jain, gluten-free, Mumbai" },
];

async function post(url: string, body: unknown): Promise<{ ok: boolean; data: { profile?: PublicProfile; error?: { message: string } } }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: { message: "Unexpected server response." } }));
  return { ok: res.ok, data };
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
    else setError(data.error?.message ?? "Something went wrong.");
  }

  async function demo(account: string) {
    setBusy(true);
    setError(null);
    const { ok, data } = await post("/api/auth/demo", { account });
    setBusy(false);
    if (ok && data.profile) onLoggedIn(data.profile);
    else setError(data.error?.message ?? "Demo login failed.");
  }

  return (
    <main className="auth">
      <section className="auth-hero">
        <div className="logo">
          🧞 Twiggy <span>Genie</span>
        </div>
        <h1>Order food just by chatting.</h1>
        <p>
          Say “something spicy under ₹300 in 30 minutes, no peanuts” and Genie finds safe dishes for your diet and allergies, shows you a
          preview, and only orders after you say yes.
        </p>
        <div className="demo-list">
          <div className="demo-title">Try a demo account</div>
          {DEMOS.map((d) => (
            <button key={d.id} className="demo-btn" disabled={busy} onClick={() => demo(d.id)}>
              <strong>{d.label}</strong>
              <span>{d.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="auth-card">
        <div className="tabs">
          <button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>
            Log in
          </button>
          <button className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>
            Sign up
          </button>
        </div>
        <form onSubmit={submit}>
          <label>
            Email
            <input type="email" required value={form.email} onChange={(e) => set("email", e.target.value)} autoComplete="email" />
          </label>
          <label>
            Password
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
                  <input type="number" min={50} max={100000} required value={form.budget} onChange={(e) => set("budget", Number(e.target.value))} />
                </label>
              </div>
              <label>
                Delivery address
                <input required minLength={3} value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="Flat, street, area" />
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
            </>
          )}
          {error && <div className="error">{error}</div>}
          <button className="primary" disabled={busy}>
            {busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>
      </section>
    </main>
  );
}
