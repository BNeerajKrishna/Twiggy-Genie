"use client";
/**
 * Plain English: shows each tool Genie used (e.g. "search_restaurants") as a
 * small card in the chat: what it asked for, whether it worked, and a
 * one-line summary of the answer. Click it to see the full details.
 */
import { useState } from "react";

interface ToolPartLike {
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

function resultData(output: unknown): { data: Record<string, unknown> | null; error: string | null } {
  if (!output || typeof output !== "object") return { data: null, error: null };
  const o = output as { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };
  const text = o.content?.find((c) => c.type === "text")?.text ?? "";
  if (o.isError) {
    try {
      const parsed = JSON.parse(text);
      return { data: null, error: parsed?.error?.message ?? text };
    } catch {
      return { data: null, error: text || "Tool error" };
    }
  }
  if (o.structuredContent) return { data: o.structuredContent, error: null };
  try {
    return { data: JSON.parse(text), error: null };
  } catch {
    return { data: null, error: null };
  }
}

function summarize(name: string, d: Record<string, unknown>): string {
  const n = (x: unknown) => (typeof x === "number" ? x : 0);
  switch (name) {
    case "search_restaurants": {
      const hidden = (d.hidden_for_your_safety as { count?: number })?.count ?? 0;
      return `${n(d.total_matching_restaurants)} restaurant(s) found${hidden ? `, ${hidden} unsafe dish(es) hidden` : ""}`;
    }
    case "get_menu":
      return `${(d.dishes as unknown[])?.length ?? 0} safe dishes at ${(d.restaurant as { name?: string })?.name ?? "restaurant"}`;
    case "add_to_cart":
    case "update_cart_item":
    case "clear_cart":
    case "view_cart": {
      const cart = (d.cart ?? d) as { item_count?: number; total?: number };
      return `cart: ${cart.item_count ?? 0} item(s), ₹${cart.total ?? 0}`;
    }
    case "preview_order":
      return `preview ${d.confirmation_id}: ₹${d.total}, ETA ${d.eta_minutes} min${d.needs_reconfirmation ? " (needs 2nd confirmation)" : ""}`;
    case "place_order":
    case "track_order":
    case "cancel_order":
      return `${d.order_id}: ${d.status}`;
    case "get_profile":
      return `${d.diet}, allergies: ${((d.allergens as string[]) ?? []).join(", ") || "none"}`;
    default:
      return "done";
  }
}

function argsText(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
}

export default function ToolCall({ part }: { part: ToolPartLike }) {
  const [open, setOpen] = useState(false);
  const running = part.state === "input-streaming" || part.state === "input-available";
  const { data, error } = part.state === "output-available" ? resultData(part.output) : { data: null, error: part.errorText ?? null };
  const failed = part.state === "output-error" || !!error;
  const status = running ? "running" : failed ? "blocked" : "ok";

  return (
    <div className={`tool tool-${status}`}>
      <button className="tool-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="tool-icon">{running ? "⏳" : failed ? "⛔" : "🔧"}</span>
        <span className="tool-name">{part.toolName}</span>
        <span className="tool-args">{argsText(part.input)}</span>
        <span className="tool-sum">{running ? "working…" : failed ? error : data ? summarize(part.toolName, data) : ""}</span>
      </button>
      {open && (
        <pre className="tool-body">{JSON.stringify({ input: part.input, output: data ?? error ?? part.output }, null, 2)}</pre>
      )}
    </div>
  );
}
