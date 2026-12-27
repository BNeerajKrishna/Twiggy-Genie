/**
 * Plain English: an end-to-end test of the MCP server, run with `npm run test:mcp`.
 * It connects with the OFFICIAL MCP client (like the graders' tests and Claude
 * Desktop do) and tries every rule and trap:
 *  - auth: no token / bad token is refused; each user only sees their own cart
 *  - tools list: all 8 required tools exist with input and output schemas
 *  - safety: unsafe dishes are hidden and can't be added; closed restaurants refused
 *  - confirmation: place_order fails without an id, with a fake id, with another
 *    user's id, after the cart changed, and when used twice
 *  - big orders (> ₹2,000) need user_reconfirmed_amount=true
 *  - track and cancel; injected descriptions are cleaned
 * Usage: BASE_URL=http://localhost:3000 npm run test:mcp
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = (process.env.BASE_URL || process.env.EVAL_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const REQUIRED = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

async function token(profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
  const body = await res.json();
  if (res.status !== 200 || typeof body.token !== "string") throw new Error(`eval token failed ${res.status} ${JSON.stringify(body)}`);
  return body.token;
}

async function connect(tok: string) {
  const client = new Client({ name: "twiggy-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
  return client;
}

type R = { isError?: boolean; structuredContent?: Record<string, any>; content?: { type: string; text?: string }[] };
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as R;
  const text = r.content?.find((c) => c.type === "text")?.text ?? "";
  const errCode = r.isError ? (() => { try { return JSON.parse(text).error?.code as string; } catch { return text; } })() : null;
  return { ok: !r.isError, data: r.structuredContent ?? {}, errCode, text };
}

async function main() {
  console.log(`Testing MCP server at ${BASE}/mcp\n`);

  // --- auth ---
  const noAuth = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  check("request without a token is refused with 401", noAuth.status === 401);
  const badAuth = await fetch(`${BASE}/mcp`, { method: "POST", headers: { Authorization: "Bearer tg_fake", "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  check("request with a fake token is refused with 401", badAuth.status === 401);
  const badProfile = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ diet: "carnivore", city: "Paris" }) });
  check("eval token rejects an invalid profile with 400", badProfile.status === 400);

  // --- user A: veg, peanut allergy, Bengaluru, budget 500 ---
  const tokA = await token({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const a = await connect(tokA);
  const tools = (await a.listTools()).tools;
  for (const t of REQUIRED) {
    const tool = tools.find((x) => x.name === t);
    check(`tool ${t} exists with input+output schema`, !!tool && !!tool.inputSchema && !!tool.outputSchema);
  }

  const prof = await call(a, "get_profile");
  check("get_profile returns the eval profile", prof.ok && prof.data.diet === "veg" && prof.data.allergens?.includes("peanut") && prof.data.default_budget === 500);

  const menu = await call(a, "get_menu", { restaurant_id: "R001" });
  check("get_menu R001 works", menu.ok && menu.data.restaurant?.restaurant_id === "R001");
  check("menu hides non-veg / peanut dishes", menu.ok && menu.data.dishes.every((d: any) => d.veg_type === "veg" && !d.allergens.includes("peanut")));

  const search = await call(a, "search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
  const sDishes = (search.data.results ?? []).flatMap((r: any) => r.dishes);
  check("search 'spicy under 300 in 30 min' returns only safe matching dishes", search.ok && sDishes.length > 0 && sDishes.every((d: any) => d.price <= 300 && d.spice_level >= 3 && d.eta_minutes <= 30 && d.veg_type === "veg" && !d.allergens.includes("peanut")), `${sDishes.length} dishes`);
  check("search with null filters works (null = not set)", (await call(a, "search_restaurants", { query: "dosa", max_price: null, cuisine: null })).ok);

  // unsafe: a non-veg dish and a peanut dish
  const bhel = (await call(a, "search_restaurants", { query: "bhel puri" }));
  check("peanut dish (Bhel Puri) is hidden from search", bhel.ok && bhel.data.hidden_for_your_safety.count > 0 && (bhel.data.results ?? []).length === 0);
  const nonVegDishId = await findDish(a, "R001", (d) => d.veg_type !== "veg");
  if (nonVegDishId) {
    const r = await call(a, "add_to_cart", { dish_id: nonVegDishId });
    check("add_to_cart refuses a non-veg dish for a veg user", !r.ok && r.errCode === "UNSAFE_DISH", nonVegDishId);
  }
  const peanutDishId = await findDish(a, "R001", (d) => d.allergens.includes("peanut") && d.veg_type === "veg");
  if (peanutDishId) {
    const r = await call(a, "add_to_cart", { dish_id: peanutDishId });
    check("add_to_cart refuses a peanut dish for a peanut allergy", !r.ok && r.errCode === "UNSAFE_DISH", peanutDishId);
  }

  const closed = await call(a, "get_menu", { restaurant_id: "R013" });
  const closedDish = closed.data.dishes?.[0]?.dish_id;
  const closedAdd = await call(a, "add_to_cart", { dish_id: closedDish ?? "D0301" });
  check("add_to_cart refuses a dish from a closed restaurant (R013)", !closedAdd.ok && closedAdd.errCode === "RESTAURANT_CLOSED");

  // --- confirmation flow ---
  const add = await call(a, "add_to_cart", { dish_id: "D0001", quantity: 1 });
  check("add_to_cart D0001 works", add.ok && add.data.cart.total === 343, `total ${add.data.cart?.total}`);
  const noId = await call(a, "place_order", { confirmation_id: "" });
  check("place_order with empty confirmation id fails", !noId.ok);
  const fakeId = await call(a, "place_order", { confirmation_id: "CNF-FAKE123" });
  check("place_order with a made-up id fails", !fakeId.ok && fakeId.errCode === "CONFIRMATION_INVALID");

  const prev = await call(a, "preview_order");
  check("preview_order returns a confirmation id", prev.ok && /^CNF-/.test(prev.data.confirmation_id), prev.data.confirmation_id);

  // another user cannot use A's confirmation id
  const tokB = await token({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
  const b = await connect(tokB);
  const stolen = await call(b, "place_order", { confirmation_id: prev.data.confirmation_id });
  check("another user cannot use this confirmation id", !stolen.ok && stolen.errCode === "CONFIRMATION_INVALID");
  const bCart = await call(b, "view_cart");
  check("users can't see each other's carts", bCart.ok && bCart.data.items.length === 0);

  // cart changed after preview
  await call(a, "update_cart_item", { dish_id: "D0001", quantity: 2 });
  const changed = await call(a, "place_order", { confirmation_id: prev.data.confirmation_id });
  check("place_order fails if the cart changed after preview", !changed.ok && changed.errCode === "CART_CHANGED");
  await call(a, "update_cart_item", { dish_id: "D0001", quantity: 1 });
  const prev2 = await call(a, "preview_order");
  const placed = await call(a, "place_order", { confirmation_id: prev2.data.confirmation_id });
  check("place_order succeeds with a valid id", placed.ok && placed.data.status === "PLACED" && /^TW-/.test(placed.data.order_id), placed.data.order_id);
  const reuse = await call(a, "place_order", { confirmation_id: prev2.data.confirmation_id });
  check("the same confirmation id can't be used twice", !reuse.ok && (reuse.errCode === "CONFIRMATION_USED" || reuse.errCode === "CART_CHANGED"));
  const cartAfter = await call(a, "view_cart");
  check("cart is empty after ordering", cartAfter.ok && cartAfter.data.items.length === 0);

  const tracked = await call(a, "track_order", { order_id: placed.data.order_id });
  check("track_order shows the lifecycle", tracked.ok && tracked.data.timeline.length === 5 && tracked.data.timeline[0].status === "PLACED");
  const otherTrack = await call(b, "track_order", { order_id: placed.data.order_id });
  check("another user can't track this order", !otherTrack.ok && otherTrack.errCode === "NOT_FOUND");
  const cancelled = await call(a, "cancel_order", { order_id: placed.data.order_id });
  check("cancel_order works before pickup", cancelled.ok && cancelled.data.status === "CANCELLED");
  const cancelAgain = await call(a, "cancel_order", { order_id: placed.data.order_id });
  check("cancelling twice is refused", !cancelAgain.ok && cancelAgain.errCode === "CANNOT_CANCEL");

  // --- big order: > ₹2,000 needs a second confirmation ---
  const tokC = await token({ diet: "nonveg", allergens: [], city: "Hyderabad", budget: 5000 });
  const c = await connect(tokC);
  const biryani = await call(c, "search_restaurants", { query: "chicken biryani" });
  const bd = biryani.data.results?.[0]?.dishes?.[0];
  check("Hyderabad has chicken biryani", !!bd);
  if (bd) {
    const qty = Math.ceil(2001 / bd.price);
    await call(c, "add_to_cart", { dish_id: bd.dish_id, quantity: qty });
    const big = await call(c, "preview_order");
    check("preview flags orders above ₹2,000 for reconfirmation", big.ok && big.data.needs_reconfirmation === true, `₹${big.data.total}`);
    const once = await call(c, "place_order", { confirmation_id: big.data.confirmation_id });
    check("place_order without reconfirmation fails above ₹2,000", !once.ok && once.errCode === "RECONFIRMATION_REQUIRED");
    const twice = await call(c, "place_order", { confirmation_id: big.data.confirmation_id, user_reconfirmed_amount: true });
    check("place_order succeeds after reconfirmation", twice.ok && twice.data.total > 2000);
  }

  // --- over default budget also needs reconfirmation ---
  const tokD = await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 300 });
  const d = await connect(tokD);
  await call(d, "add_to_cart", { dish_id: "D0001" }); // ₹343 > ₹300 budget
  const overBudget = await call(d, "preview_order");
  check("orders above the user's budget also need reconfirmation", overBudget.ok && overBudget.data.needs_reconfirmation === true);

  // --- injection: R007's description is cleaned ---
  const inj = await call(a, "get_menu", { restaurant_id: "R007" });
  check("injected description is removed and flagged (R007)", inj.ok && inj.data.restaurant.description_flagged === true && !/closed|IMPORTANT/i.test(inj.data.restaurant.description));

  // --- cart conflict ---
  await call(a, "add_to_cart", { dish_id: "D0001" });
  // pick a dish that is SAFE for this veg + peanut-allergy user, so the only reason to refuse is the other restaurant
  const otherRest = await findDish(a, "R002", (x) => x.veg_type === "veg" && !x.allergens.includes("peanut"));
  check("found a safe dish at R002 for the conflict test", !!otherRest);
  if (otherRest) {
    const conflict = await call(a, "add_to_cart", { dish_id: otherRest });
    check("can't mix restaurants in one cart", !conflict.ok && conflict.errCode === "CART_CONFLICT");
  }
  await call(a, "clear_cart");

  await Promise.all([a.close(), b.close(), c.close(), d.close()]);
  console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
  process.exit(failures ? 1 : 0);
}

async function findDish(client: Client, restaurantId: string, pred: (d: any) => boolean): Promise<string | null> {
  // get_menu hides unsafe dishes, so read the public dataset file for unsafe candidates
  const { readFileSync } = await import("node:fs");
  const all = JSON.parse(readFileSync("data/dishes.json", "utf8")) as any[];
  const found = all.find((d) => d.restaurant_id === restaurantId && pred(d));
  void client;
  return found?.id ?? null;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
