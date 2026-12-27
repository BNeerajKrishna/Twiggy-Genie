"use client";
/**
 * Plain English: the live cart on the right. It reloads whenever Genie changes
 * the cart, so you always see exactly what would be ordered.
 */
import { useEffect, useState } from "react";
import { FoodMark } from "./icons";
import { rupees, type Cart } from "./types";

const SPICE = ["Not spicy", "Mild", "Medium", "Spicy", "Hot", "Very hot"];

export default function CartPanel({ refreshKey, onCount }: { refreshKey: number; onCount?: (n: number) => void }) {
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
          onCount?.(data.item_count ?? 0);
        } else setError(data?.error?.message ?? "The cart didn't load. It will retry after Genie's next step.");
      })
      .catch(() => !cancelled && setError("The cart didn't load. Check your connection."));
    return () => {
      cancelled = true;
    };
  }, [refreshKey, onCount]);

  return (
    <section className="panel">
      <h2>Cart</h2>
      {error && <div className="panel-error">{error}</div>}
      {!cart || cart.items.length === 0 ? (
        <p className="panel-empty">Nothing here yet. Ask Genie for a dish and it will appear here.</p>
      ) : (
        <>
          <div className="cart-restaurant">{cart.restaurant?.name}</div>
          <ul className="cart-items">
            {cart.items.map((i) => (
              <li key={i.dish_id}>
                <FoodMark type={i.veg_type} />
                <div className="ci-main">
                  <div className="ci-name">{i.name}</div>
                  <div className="ci-meta">
                    {SPICE[i.spice_level] ?? `Spice ${i.spice_level}`}, {rupees(i.unit_price)} each
                  </div>
                </div>
                <div className="ci-right">
                  <div className="ci-qty">×{i.quantity}</div>
                  <div>{rupees(i.line_total)}</div>
                </div>
              </li>
            ))}
          </ul>
          <div className="cart-total">
            <span>Total</span>
            <strong>{rupees(cart.total)}</strong>
          </div>
          {cart.eta_minutes !== null && <div className="cart-eta">Arrives in about {cart.eta_minutes} min</div>}
          {cart.warnings.map((w) => (
            <div key={w} className="panel-warn">
              {w}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
