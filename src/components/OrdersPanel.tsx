"use client";
/**
 * Plain English: your recent orders, with live tracking. For each active
 * order we keep a live connection (Server-Sent Events) open; every status
 * change is shown here AND pushed into the chat as a message.
 */
import { useEffect, useRef, useState } from "react";
import { rupees, type Order } from "./types";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const ACTIVE = new Set(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"]);

export default function OrdersPanel({ refreshKey, onStatusUpdate }: { refreshKey: number; onStatusUpdate: (o: Order) => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const sources = useRef(new Map<string, EventSource>());
  const lastStatus = useRef(new Map<string, string>());
  const notify = useRef(onStatusUpdate);
  notify.current = onStatusUpdate;

  useEffect(() => {
    let cancelled = false;
    fetch("/api/orders", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { orders: [] }))
      .then((d) => {
        if (cancelled) return;
        const list: Order[] = d.orders ?? [];
        setOrders(list);
        for (const o of list) if (!lastStatus.current.has(o.order_id)) lastStatus.current.set(o.order_id, o.status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  // Open one live stream per active order.
  useEffect(() => {
    for (const o of orders) {
      if (!ACTIVE.has(o.status) || sources.current.has(o.order_id)) continue;
      const es = new EventSource(`/api/orders/stream?id=${encodeURIComponent(o.order_id)}`);
      es.addEventListener("status", (ev) => {
        const updated: Order = JSON.parse((ev as MessageEvent).data);
        setOrders((prev) => prev.map((p) => (p.order_id === updated.order_id ? updated : p)));
        if (lastStatus.current.get(updated.order_id) !== updated.status) {
          lastStatus.current.set(updated.order_id, updated.status);
          notify.current(updated);
        }
      });
      es.addEventListener("done", () => {
        es.close();
        sources.current.delete(o.order_id);
      });
      sources.current.set(o.order_id, es);
    }
  }, [orders]);

  useEffect(() => {
    const map = sources.current;
    return () => {
      for (const es of map.values()) es.close();
      map.clear();
    };
  }, []);

  async function cancel(id: string) {
    if (!confirm(`Cancel order ${id}?`)) return;
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    const data = await res.json();
    if (res.ok) setOrders((prev) => prev.map((p) => (p.order_id === id ? data : p)));
    else alert(data?.error?.message ?? "Couldn't cancel.");
  }

  return (
    <section className="panel">
      <h2>🛵 Orders</h2>
      {orders.length === 0 && <p className="muted">No orders yet.</p>}
      {orders.slice(0, 5).map((o) => {
        const reached = STEPS.indexOf(o.status);
        return (
          <div key={o.order_id} className="order">
            <div className="order-top">
              <strong>{o.restaurant.name}</strong>
              <span className={`badge ${o.status.toLowerCase()}`}>{o.status_label}</span>
            </div>
            <div className="muted tiny">
              {o.order_id} · {o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")} · {rupees(o.total)}
            </div>
            {o.status !== "CANCELLED" && (
              <div className="steps">
                {STEPS.map((s, i) => (
                  <div key={s} className={`step ${i <= reached ? "done" : ""}`} title={s} />
                ))}
              </div>
            )}
            {ACTIVE.has(o.status) && <div className="muted tiny">About {o.minutes_remaining} min to go (simulated)</div>}
            {o.can_cancel && (
              <button className="link" onClick={() => cancel(o.order_id)}>
                Cancel order
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
