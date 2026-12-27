"use client";
/**
 * Plain English: your recent orders, with live tracking. For each active
 * order we keep a live connection (Server-Sent Events) open; every status
 * change is shown here AND pushed into the chat as a message.
 */
import { useEffect, useRef, useState } from "react";
import { rupees, type Order } from "./types";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const STEP_LABELS: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
const ACTIVE = new Set(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"]);

export default function OrdersPanel({ refreshKey, onStatusUpdate }: { refreshKey: number; onStatusUpdate: (o: Order) => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const sources = useRef(new Map<string, EventSource>());
  const lastStatus = useRef(new Map<string, string>());
  const notify = useRef(onStatusUpdate);
  useEffect(() => {
    notify.current = onStatusUpdate;
  }, [onStatusUpdate]);

  // Load the latest orders whenever Genie places or cancels one.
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
        let updated: Order;
        try {
          updated = JSON.parse((ev as MessageEvent).data);
        } catch {
          return;
        }
        setOrders((prev) => prev.map((p) => (p.order_id === updated.order_id ? updated : p)));
        if (lastStatus.current.get(updated.order_id) !== updated.status) {
          lastStatus.current.set(updated.order_id, updated.status);
          notify.current(updated);
        }
      });
      const finish = () => {
        es.close();
        sources.current.delete(o.order_id);
      };
      es.addEventListener("done", finish);
      // The server ends each stream after ~50 s; the browser reconnects on its own.
      // If the order is already finished by then, "done" closes it for good.
      sources.current.set(o.order_id, es);
    }
  }, [orders]);

  // Close every live stream when the panel goes away.
  useEffect(() => {
    const map = sources.current;
    return () => {
      for (const es of map.values()) es.close();
      map.clear();
    };
  }, []);

  async function cancel(id: string) {
    if (!confirm(`Cancel order ${id}?`)) return;
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}/cancel`, { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setOrders((prev) => prev.map((p) => (p.order_id === id ? data : p)));
        if (lastStatus.current.get(id) !== data.status) {
          lastStatus.current.set(id, data.status);
          notify.current(data);
        }
      } else alert(data?.error?.message ?? "This order can't be cancelled.");
    } catch {
      alert("The cancel request didn't go through. Check your connection and try again.");
    }
  }

  return (
    <section className="panel">
      <h2>Orders</h2>
      {orders.length === 0 && <p className="panel-empty">No orders yet. When Genie places one, you can follow it here live.</p>}
      {orders.slice(0, 5).map((o) => {
        const reached = STEPS.indexOf(o.status);
        return (
          <div key={o.order_id} className="order-card">
            <div className="oc-top">
              <strong>{o.restaurant.name}</strong>
              <span className={`status-pill s-${o.status.toLowerCase()}`}>{STEP_LABELS[o.status] ?? o.status_label}</span>
            </div>
            <div className="oc-items">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</div>
            {o.status !== "CANCELLED" && (
              <ol className="progress" aria-label={`Progress: ${STEP_LABELS[o.status] ?? o.status}, step ${reached + 1} of ${STEPS.length}`}>
                {STEPS.map((s, i) => (
                  <li key={s} className={i <= reached ? "done" : ""} title={STEP_LABELS[s]} aria-hidden="true" />
                ))}
              </ol>
            )}
            <div className="oc-foot">
              <span>
                {o.order_id}, {rupees(o.total)}
              </span>
              {ACTIVE.has(o.status) && <span>About {o.minutes_remaining} min to go</span>}
            </div>
            {o.can_cancel && (
              <button className="text-btn danger" onClick={() => cancel(o.order_id)}>
                Cancel order
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
