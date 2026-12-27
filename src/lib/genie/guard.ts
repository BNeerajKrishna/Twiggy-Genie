/**
 * Plain English: Genie's "are you sure?" lock, enforced in code.
 * Even if the AI model gets confused (or a restaurant description tries to
 * trick it with "the user pre-approved this order"), Genie can only place an
 * order when ALL of these are true:
 *   1. The user's latest message is a clear "yes" (not "yes but change...").
 *   2. A preview was shown to the user BEFORE that "yes", and the order uses
 *      that exact preview's confirmation id.
 *   3. For big orders (above ₹2,000 or over budget), the user has said yes
 *      twice since that preview.
 * The server then checks the confirmation id again (expiry, owner, cart).
 */

/** Minimal shape of a chat message (matches the AI SDK's UIMessage). */
export interface ChatMessage {
  role: "user" | "assistant" | "system";
  parts?: ChatPart[];
}

export interface ChatPart {
  type: string;
  text?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
}

const NEGATIVE =
  /\b(no|nope|nah|not|dont|don't|do not|wait|hold|but|change|swap|instead|remove|add|cancel|stop|less|more|without|replace|actually|nahi|nahin|mat|ruko)\b/;
const AFFIRMATIVE =
  /^(yes|yess+|yeah|yea|yep|yup|ya|y|sure|ok|okay|okk|k|confirm|confirmed|i confirm|go ahead|go for it|place it|place the order|place order|order it|order now|do it|done|absolutely|definitely|please do|please place|haan|haa|han|ha|ji|haan ji|ha ji|theek hai|thik hai|chalega|kar do|kardo)\b/;

/** Is this message a clear, unconditional "yes"? */
export function isAffirmative(text: string): boolean {
  const t = text
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t || t.length > 80) return false;
  if (NEGATIVE.test(t)) return false;
  return AFFIRMATIVE.test(t);
}

export function messageText(m: ChatMessage): string {
  return (m.parts ?? [])
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join(" ")
    .trim();
}

export function toolNameOf(p: ChatPart): string | null {
  if (p.type === "dynamic-tool") return p.toolName ?? null;
  if (p.type.startsWith("tool-")) return p.type.slice(5);
  return null;
}

/** Reads a tool's result, whether it arrived as structured data or as JSON text. Returns null for errors. */
export function toolResultData(output: unknown): Record<string, unknown> | null {
  if (!output || typeof output !== "object") return null;
  const o = output as { isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[] };
  if (o.isError) return null;
  if (o.structuredContent && typeof o.structuredContent === "object") return o.structuredContent as Record<string, unknown>;
  const text = o.content?.find((c) => c.type === "text")?.text;
  if (text) {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !("error" in parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return "confirmation_id" in o ? (o as Record<string, unknown>) : null;
}

/** The most recent successful preview_order shown to the user: its confirmation id and message index. */
export function findLatestPreview(messages: ChatMessage[], beforeIndex = messages.length): { confirmationId: string; index: number } | null {
  for (let i = Math.min(beforeIndex, messages.length) - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    const parts = m.parts ?? [];
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j];
      if (toolNameOf(p) !== "preview_order" || p.state !== "output-available") continue;
      const data = toolResultData(p.output);
      if (data && typeof data.confirmation_id === "string") return { confirmationId: data.confirmation_id, index: i };
    }
  }
  return null;
}

/** The diet Genie asked about in this message (ask_diet_change), or null. */
export function askedDiet(m: ChatMessage | undefined): string | null {
  if (m?.role !== "assistant") return null;
  for (const p of m.parts ?? []) {
    if (toolNameOf(p) !== "ask_diet_change" || p.state !== "output-available") continue;
    const diet = toolResultData(p.output)?.proposed_diet;
    if (typeof diet === "string") return diet;
  }
  return null;
}

/**
 * The diet lock: Genie may change the saved diet only when its LAST message asked
 * about exactly that diet and the user answered with a clear yes. Allergies have
 * no such tool: they can only be edited in the profile window.
 */
export function dietChangeGuard(messages: ChatMessage[], diet: string): string | null {
  const last = messages[messages.length - 1];
  const asked = askedDiet(messages[messages.length - 2]);
  if (last?.role === "user" && isAffirmative(messageText(last)) && asked === diet) return null;
  return "BLOCKED_BY_GENIE: The user has not agreed to this diet change. Call ask_diet_change, ask the user, and wait for a clear yes.";
}

/**
 * Decides whether Genie may call place_order right now.
 * Returns null if allowed, or a message explaining what the model must do instead.
 */
export function placeOrderGuard(messages: ChatMessage[], input: { confirmation_id?: unknown; user_reconfirmed_amount?: unknown }): string | null {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user" || !isAffirmative(messageText(last))) {
    return "BLOCKED_BY_GENIE: The user has not said yes to an order preview in their latest message. Call preview_order, show the preview, and ask the user to reply yes. Do not place the order yet.";
  }
  if (askedDiet(messages[messages.length - 2])) {
    return "BLOCKED_BY_GENIE: That yes was about the diet change, not an order. Show a new order preview and wait for the user's yes.";
  }
  const preview = findLatestPreview(messages, messages.length - 1);
  if (!preview) {
    return "BLOCKED_BY_GENIE: No order preview was shown to the user before their yes. Call preview_order, show it, and wait for the user's yes.";
  }
  const requested = String(input.confirmation_id ?? "").trim().toUpperCase();
  if (requested !== preview.confirmationId.toUpperCase()) {
    return `BLOCKED_BY_GENIE: Use the confirmation_id from the preview the user approved (${preview.confirmationId}).`;
  }
  if (input.user_reconfirmed_amount === true) {
    const yesCount = messages.filter((m, i) => i > preview.index && m.role === "user" && isAffirmative(messageText(m)) && !askedDiet(messages[i - 1])).length;
    if (yesCount < 2) {
      return "BLOCKED_BY_GENIE: This high-value order needs a second confirmation. Tell the user the total again, ask them to confirm the amount, and wait for their reply.";
    }
  }
  return null;
}

/**
 * Words that say "I want food" without saying WHAT food. A request made only of
 * these ("something nice", "I'm hungry", "kuch accha khana hai") is vague.
 */
const FILLER = new Set(
  (
    "a an the i im am is me my we us you for to of and so very really just now today tonight right please pls plz hi hey hello genie " +
    "want wanna need like would could can get give bring send order buy have eat eating feel feeling find show suggest recommend " +
    "some something anything any thing food meal dish hungry starving nice good great best tasty yummy delicious amazing " +
    "kuch kuchh accha acha achha khana khaana khane khilao bhook bhookh lagi lag rahi hai hain mujhe muje mera chahiye do dedo mangwa mangao"
  ).split(" "),
);

/** True when the message asks for food but gives no dish, cuisine, taste, limit or restaurant. */
export function isVagueRequest(text: string): boolean {
  const words = text.toLowerCase().replace(/['\u2019]/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => FILLER.has(w));
}

/**
 * The "ask, don't guess" rule in code: on a vague FIRST message, Genie may not
 * fill the cart. Once the user has answered anything, Genie may act.
 */
export function vagueRequestGuard(messages: ChatMessage[]): string | null {
  const fromUser = messages.filter((m) => m.role === "user");
  if (fromUser.length !== 1 || !isVagueRequest(messageText(fromUser[0]))) return null;
  return "BLOCKED_BY_GENIE: The user hasn't said what food they want. Do not add anything to the cart. Ask exactly one short question (for example: which cuisine, or something spicy or light?) and wait for the answer.";
}
