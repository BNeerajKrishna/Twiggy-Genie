"use client";
/**
 * Plain English: shows each tool Genie used, like Claude's "used a tool" rows.
 * A quiet one-line summary ("Searched restaurants: 4 found") that expands to
 * the full input and output. Two moments get a proper card instead: the order
 * preview (a receipt you approve) and the placed order.
 */
import { useState } from "react";
import { ChevronIcon, FoodMark } from "./icons";
import { rupees } from "./types";

export interface ToolPartLike {
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

const LABELS: Record<string, string> = {
  get_profile: "Checked your profile",
  search_restaurants: "Searched restaurants",
  get_menu: "Opened the menu",
  add_to_cart: "Added to cart",
  update_cart_item: "Updated the cart",
  clear_cart: "Emptied the cart",
  view_cart: "Checked the cart",
  preview_order: "Prepared an order preview",
  place_order: "Placed the order",
  track_order: "Checked the order status",
  cancel_order: "Cancelled the order",
  ask_diet_change: "Asked about your diet",
  change_diet: "Updated your diet",
};

/** Reads a tool result (structured data or JSON text) and its error message, if any. */
export function readToolResult(output: unknown): { data: Record<string, any> | null; error: string | null } {
  if (!output || typeof output !== "object") return { data: null, error: null };
  const o = output as { isError?: boolean; structuredContent?: Record<string, any>; content?: { type: string; text?: string }[] };
  const text = o.content?.find((c) => c.type === "text")?.text ?? "";
  if (o.isError) {
    try {
      const parsed = JSON.parse(text);
      return { data: null, error: parsed?.error?.message ?? text };
    } catch {
      return { data: null, error: text.replace(/^BLOCKED_BY_GENIE:\s*/, "") || "The tool refused this request." };
    }
  }
  if (o.structuredContent) return { data: o.structuredContent, error: null };
  try {
    return { data: JSON.parse(text), error: null };
  } catch {
    return { data: null, error: null };
  }
}

function summary(name: string, d: Record<string, any>): string {
  switch (name) {
    case "search_restaurants": {
      const hidden = d.hidden_for_your_safety?.count ?? 0;
      const found = d.total_matching_restaurants ?? 0;
      return `${found} ${found === 1 ? "restaurant" : "restaurants"} found${hidden ? `, ${hidden} unsafe ${hidden === 1 ? "dish" : "dishes"} hidden` : ""}`;
    }
    case "get_menu":
      return `${d.restaurant?.name ?? "Restaurant"}: ${d.dishes?.length ?? 0} dishes safe for you`;
    case "add_to_cart":
      return `${d.added?.name} (now ${d.added?.quantity_in_cart} in cart)`;
    case "update_cart_item":
      return d.updated?.removed ? `Removed ${d.updated?.name}` : `${d.updated?.name}: quantity ${d.updated?.quantity}`;
    case "clear_cart":
      return "Cart is empty";
    case "view_cart":
      return `${d.item_count ?? 0} items, ${rupees(d.total ?? 0)}`;
    case "track_order":
    case "cancel_order":
      return `${d.order_id}: ${d.status_label}`;
    case "change_diet":
      return `Now ${d.diet}`;
    case "get_profile":
      return `${d.diet}, allergies: ${(d.allergens ?? []).join(", ") || "none"}`;
    default:
      return "";
  }
}

function PreviewCard({ d }: { d: Record<string, any> }) {
  return (
    <div className="receipt">
      <div className="receipt-head">
        <div>
          <div className="receipt-title">Order preview</div>
          <div className="receipt-sub">{d.restaurant?.name}</div>
        </div>
        <div className="receipt-eta">
          <strong>{d.eta_minutes} min</strong>
          <span>delivery</span>
        </div>
      </div>
      <ul className="receipt-items">
        {(d.items ?? []).map((i: any) => (
          <li key={i.dish_id}>
            <FoodMark type={i.veg_type} />
            <span className="ri-name">
              {i.quantity} × {i.name}
            </span>
            <span className="ri-price">{rupees(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="receipt-total">
        <span>Total</span>
        <strong>{rupees(d.total ?? 0)}</strong>
      </div>
      <div className="receipt-foot">Delivering to {d.delivery_address}</div>
      {d.needs_reconfirmation && <div className="receipt-flag">This order needs a second confirmation: {(d.reconfirmation_reasons ?? []).join(" and ")}.</div>}
    </div>
  );
}

function PlacedCard({ d }: { d: Record<string, any> }) {
  return (
    <div className="placed">
      <div className="placed-title">Order placed</div>
      <div>
        {d.restaurant?.name}, {rupees(d.total ?? 0)}, arriving in about {d.eta_minutes} min
      </div>
      <div className="placed-id">Order {d.order_id}</div>
    </div>
  );
}

export default function ToolCall({ part }: { part: ToolPartLike }) {
  const [open, setOpen] = useState(false);
  const running = part.state === "input-streaming" || part.state === "input-available";
  const { data, error } = part.state === "output-available" ? readToolResult(part.output) : { data: null, error: part.state === "output-error" ? part.errorText ?? "Tool failed" : null };
  const failed = !!error;
  const label = LABELS[part.toolName] ?? part.toolName;

  return (
    <div className={`tool ${running ? "is-running" : failed ? "is-blocked" : "is-done"}`}>
      <button type="button" className="tool-row" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`tool-dot ${running ? "pulse" : ""}`} aria-hidden="true" />
        <span className="tool-label">{running ? `${label}…` : failed ? `${label}: not allowed` : label}</span>
        {!running && !failed && data && <span className="tool-summary">{summary(part.toolName, data)}</span>}
        {failed && <span className="tool-summary">{error}</span>}
        <ChevronIcon open={open} />
      </button>
      {open && (
        <div className="tool-detail">
          <div className="tool-raw-name">{part.toolName}</div>
          <pre>{JSON.stringify({ input: part.input ?? {}, output: data ?? error ?? null }, null, 2)}</pre>
        </div>
      )}
      {part.toolName === "preview_order" && data && <PreviewCard d={data} />}
      {part.toolName === "place_order" && data && <PlacedCard d={data} />}
    </div>
  );
}
