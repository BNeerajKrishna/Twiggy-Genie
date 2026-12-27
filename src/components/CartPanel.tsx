"use client";
/**
 * Plain English: the live cart on the right side of the screen. It reloads
 * whenever Genie changes the cart, so you always see what will be ordered.
 */
import { useEffect, useState } from "react";
import { rupees, type Cart } from "./types";

const SPICE = ["mild", "low", "medium", "medium-hot", "hot", "very hot"];

export default function CartPanel({ refreshKey }: { refreshKey: number }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/cart", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) {
          setCart(data);
          setError(null);
        } else setError(data?.error?.message ?? "Couldn't load the cart.");
      })
      .catch(() => !cancelled && setError("Couldn't load the cart."));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return (
    <section className="panel">
      <h2>🛒 Your cart</h2>
      {error && <div className="error small">{error}</div>}
      {!cart || cart.items.length === 0 ? (
        <p className="muted">Empty. Ask Genie for something tasty!</p>
      ) : (
        <>
          <div className="cart-rest">{cart.restaurant?.name}</div>
          <ul className="cart-items">
            {cart.items.map((i) => (
              <li key={i.dish_id}>
                <div>
                  <span className={`dot ${i.veg_type}`} title={i.veg_type} /> {i.name}
                  <div className="muted tiny">
                    {i.dish_id} · {SPICE[i.spice_level] ?? i.spice_level} · {rupees(i.unit_price)} each
                  </div>
                </div>
                <div className="qty">
                  ×{i.quantity}
                  <div>{rupees(i.line_total)}</div>
                </div>
              </li>
            ))}
          </ul>
          <div className="cart-total">
            <span>Total</span>
            <strong>{rupees(cart.total)}</strong>
          </div>
          {cart.eta_minutes !== null && <div className="muted small">Estimated delivery: {cart.eta_minutes} min</div>}
          {cart.warnings.map((w) => (
            <div key={w} className="warn small">
              {w}
            </div>
          ))}
          <p className="muted tiny">Genie will show a preview and wait for your “yes” before ordering.</p>
        </>
      )}
    </section>
  );
}
