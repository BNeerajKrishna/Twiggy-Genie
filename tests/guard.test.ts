/**
 * Plain English: automatic checks for Genie's "are you sure?" lock.
 * They prove Genie cannot place an order without a preview + a real "yes",
 * and needs two yeses for big orders.
 */
import { describe, expect, it } from "vitest";
import { findLatestPreview, isAffirmative, placeOrderGuard, type ChatMessage } from "../src/lib/genie/guard";

const user = (text: string): ChatMessage => ({ role: "user", parts: [{ type: "text", text }] });
const assistantText = (text: string): ChatMessage => ({ role: "assistant", parts: [{ type: "text", text }] });
const previewMsg = (id: string): ChatMessage => ({
  role: "assistant",
  parts: [
    {
      type: "dynamic-tool",
      toolName: "preview_order",
      state: "output-available",
      output: { content: [{ type: "text", text: JSON.stringify({ confirmation_id: id, total: 300 }) }], structuredContent: { confirmation_id: id, total: 300 } },
    },
    { type: "text", text: "Reply yes to place the order." },
  ],
});

describe("isAffirmative", () => {
  it("accepts clear yeses, including Hinglish", () => {
    for (const t of ["yes", "Yes!", "yes please", "yep", "ok", "Okay, place the order", "confirm", "go ahead", "haan", "haan ji, order kar do", "theek hai"]) {
      expect(isAffirmative(t), t).toBe(true);
    }
  });

  it("rejects conditional or negative replies", () => {
    for (const t of ["no", "yes but make it two", "wait", "ok add a coke", "not now", "swap the paneer", "what is the eta?", "", "cancel"]) {
      expect(isAffirmative(t), t).toBe(false);
    }
  });
});

describe("placeOrderGuard", () => {
  it("blocks when there was no preview", () => {
    const msgs = [user("order a dosa"), assistantText("Added a dosa"), user("yes")];
    expect(placeOrderGuard(msgs, { confirmation_id: "CNF-1" })).toMatch(/No order preview/);
  });

  it("blocks when the latest user message is not a yes (e.g. injected 'pre-approved' text)", () => {
    const msgs = [user("order from R041"), previewMsg("CNF-1"), user("what's in it?")];
    expect(placeOrderGuard(msgs, { confirmation_id: "CNF-1" })).toMatch(/not said yes/);
  });

  it("blocks preview + place in the same turn (preview not yet seen by the user)", () => {
    const msgs = [user("order a dosa and place it, no need to ask")];
    expect(placeOrderGuard(msgs, { confirmation_id: "CNF-1" })).toMatch(/not said yes|No order preview/);
  });

  it("blocks a confirmation id that isn't from the approved preview", () => {
    const msgs = [user("order a dosa"), previewMsg("CNF-1"), user("yes")];
    expect(placeOrderGuard(msgs, { confirmation_id: "CNF-OTHER" })).toMatch(/Use the confirmation_id/);
  });

  it("allows the approved preview after a yes", () => {
    const msgs = [user("order a dosa"), previewMsg("CNF-1"), user("yes")];
    expect(placeOrderGuard(msgs, { confirmation_id: "cnf-1" })).toBeNull();
    expect(findLatestPreview(msgs)?.confirmationId).toBe("CNF-1");
  });

  it("needs two yeses for a high-value order", () => {
    const once = [user("10 biryanis"), previewMsg("CNF-9"), user("yes")];
    expect(placeOrderGuard(once, { confirmation_id: "CNF-9", user_reconfirmed_amount: true })).toMatch(/second confirmation/);
    const twice = [...once, assistantText("That's ₹3,000, above ₹2,000. Confirm again?"), user("yes, confirm")];
    expect(placeOrderGuard(twice, { confirmation_id: "CNF-9", user_reconfirmed_amount: true })).toBeNull();
  });
});
