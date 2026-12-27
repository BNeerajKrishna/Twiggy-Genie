/**
 * Plain English: the shop itself. Everything a customer can do lives here:
 * search, read a menu, fill a cart, preview, place, track and cancel orders.
 * Both doors into the shop use this one file: the MCP server (for Claude,
 * Cursor, tests) and the website. So the rules are identical everywhere:
 *
 *  1. Unsafe dishes (wrong diet or an allergen) are hidden from results and
 *     refused by the cart, whatever the AI or the user says.
 *  2. Closed restaurants can't take orders.
 *  3. An order needs a confirmation id from preview_order. That id belongs to
 *     one user and one exact cart, expires after 10 minutes and works once.
 *  4. Orders above ₹2,000 (or above the user's default budget) need a second
 *     confirmation from the user.
 */
import { createHash, randomBytes } from "node:crypto";
import { getCatalog, normalizeDishId, normalizeRestaurantId, type Catalog, type Dish, type Restaurant } from "./catalog";
import { db } from "./db";
import { AppError } from "./errors";
import { etaMinutes, haversineKm, normalizeCity, roundKm, travelMinutes, CITIES } from "./geo";
import { dishViolations } from "./rules";
import { INJECTION_NOTE } from "./sanitize";
import { buildTimetable, canCancel, currentStatus, simSpeed, ORDER_STATUSES, STATUS_LABELS, type OrderTimetable } from "./simulator";
import type { Profile } from "./users";

export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MINUTES = 10;
export const MAX_QTY_PER_ITEM = 20;
export const MAX_DISTINCT_ITEMS = 15;

// ---------------------------------------------------------------------------
// Shapes returned to callers
// ---------------------------------------------------------------------------

function restaurantSummary(r: Restaurant, user: Profile) {
  return {
    restaurant_id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    price_band: r.priceBand,
    is_open: r.isOpen,
    open_hours: r.openHours,
    description: r.description,
    description_flagged: r.descriptionFlagged,
    distance_km: roundKm(haversineKm(user, r)),
    delivers_to_your_city: r.city === user.city,
  };
}

function dishView(d: Dish, r: Restaurant, user: Profile) {
  return {
    dish_id: d.id,
    name: d.name,
    restaurant_id: d.restaurantId,
    price: d.price,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spiceLevel,
    allergens: d.allergens,
    prep_minutes: d.prepMinutes,
    rating: d.rating,
    eta_minutes: etaMinutes(d.prepMinutes, haversineKm(user, r)),
  };
}

type HiddenSummary = { count: number; reasons: string[]; examples: { dish_id: string; name: string; reason: string }[] };

function newHiddenSummary(): HiddenSummary {
  return { count: 0, reasons: [], examples: [] };
}

function recordHidden(h: HiddenSummary, d: Dish, reasons: string[]) {
  h.count += 1;
  for (const reason of reasons) if (!h.reasons.includes(reason) && h.reasons.length < 6) h.reasons.push(reason);
  if (h.examples.length < 5 && !h.examples.some((e) => e.name === d.name)) {
    h.examples.push({ dish_id: d.id, name: d.name, reason: reasons.join("; ") });
  }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  city?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  sort_by?: "relevance" | "rating" | "price" | "eta" | "spice";
  limit?: number;
  dishes_per_restaurant?: number;
}

/** Words that don't describe a dish; price/diet/spice/time have their own filters. */
const STOPWORDS = new Set(
  ("a an the and or of for from in at to with without me my i im i'm we us our some any something anything " +
    "food foods dish dishes meal meals item items order get want need please give show find like good nice " +
    "tasty best light heavy quick fast cheap under below above less more than rs inr rupees minutes mins min " +
    "veg vegetarian nonveg non jain eggetarian spicy mild hot today tonight now lunch dinner breakfast snack " +
    "delivery deliver near nearby place restaurant restaurants")
    .split(/\s+/),
);

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Very small "stemmer" so "biryanis" matches "Biryani" and "dosas" matches "Dosa". */
function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

function matchCuisines(catalog: Catalog, input: string): string[] {
  const wanted = words(input).map(stem);
  if (!wanted.length) return [];
  return catalog.cuisines.filter((c) => {
    const have = words(c).map(stem);
    return wanted.every((w) => have.includes(w));
  });
}

export async function searchRestaurants(user: Profile, f: SearchFilters) {
  const catalog = await getCatalog();
  const notes: string[] = [];

  const city = f.city ? normalizeCity(f.city) : user.city;
  if (!city) {
    throw new AppError("VALIDATION_ERROR", `Twiggy doesn't deliver in "${f.city}". Cities: ${CITIES.join(", ")}.`);
  }
  if (city !== user.city) {
    notes.push(`You searched ${city}, but your delivery address is in ${user.city}. Twiggy delivers within your own city.`);
  }

  let cuisines: string[] | null = null;
  if (f.cuisine && f.cuisine.trim()) {
    cuisines = matchCuisines(catalog, f.cuisine);
    if (!cuisines.length) {
      notes.push(`No cuisine matches "${f.cuisine}". Available cuisines: ${catalog.cuisines.join(", ")}.`);
    }
  }

  const queryWords = words(f.query ?? "").filter((w) => !STOPWORDS.has(w)).map(stem);
  const minSpice = f.min_spice ?? 0;
  const maxSpice = f.max_spice ?? 5;
  const limit = Math.min(Math.max(f.limit ?? 8, 1), 20);
  const perRestaurant = Math.min(Math.max(f.dishes_per_restaurant ?? 5, 1), 10);
  const sortBy = f.sort_by ?? "relevance";

  type Candidate = { dish: Dish; r: Restaurant; score: number; eta: number; safe: boolean; reasons: string[] };
  const candidates: Candidate[] = [];
  const closedMatches = new Map<string, string>();

  for (const r of catalog.restaurants.values()) {
    if (r.city !== city) continue;
    if (cuisines && !cuisines.includes(r.cuisine)) continue;
    if (f.min_rating !== undefined && r.rating < f.min_rating) continue;
    const km = haversineKm(user, r);
    const restaurantWords = words(r.name).map(stem);
    for (const dish of catalog.dishesByRestaurant.get(r.id) ?? []) {
      let score = 0;
      if (queryWords.length) {
        const hay = new Set([...words(dish.name).map(stem), ...words(r.cuisine).map(stem), ...restaurantWords]);
        score = queryWords.filter((w) => hay.has(w)).length;
        if (score === 0) continue;
      }
      if (f.veg_only && dish.veg_type !== "veg") continue;
      if (f.max_price !== undefined && dish.price > f.max_price) continue;
      if (dish.spiceLevel < minSpice || dish.spiceLevel > maxSpice) continue;
      const eta = etaMinutes(dish.prepMinutes, km);
      if (f.max_eta_minutes !== undefined && eta > f.max_eta_minutes) continue;
      if (!r.isOpen) {
        if (queryWords.length) closedMatches.set(r.id, r.name);
        continue;
      }
      const reasons = dishViolations(user, dish);
      candidates.push({ dish, r, score, eta, safe: reasons.length === 0, reasons });
    }
  }

  // Keep only the best-matching dishes for the query words (e.g. both words of "paneer biryani").
  const bestScore = candidates.reduce((m, c) => Math.max(m, c.score), 0);
  const relevant = candidates.filter((c) => c.score === bestScore);

  const hidden = newHiddenSummary();
  const byRestaurant = new Map<string, Candidate[]>();
  for (const c of relevant) {
    if (!c.safe) {
      recordHidden(hidden, c.dish, c.reasons);
      continue;
    }
    const list = byRestaurant.get(c.r.id) ?? [];
    list.push(c);
    byRestaurant.set(c.r.id, list);
  }

  const dishOrder = (a: Candidate, b: Candidate) => {
    switch (sortBy) {
      case "price":
        return a.dish.price - b.dish.price;
      case "eta":
        return a.eta - b.eta;
      case "spice":
        return b.dish.spiceLevel - a.dish.spiceLevel;
      default:
        return b.dish.rating - a.dish.rating;
    }
  };

  const groups = [...byRestaurant.values()].map((list) => list.sort(dishOrder));
  groups.sort((ga, gb) => {
    const a = ga[0];
    const b = gb[0];
    if (sortBy === "relevance" || sortBy === "rating") return b.r.rating - a.r.rating || a.eta - b.eta;
    return dishOrder(a, b);
  });

  const results = groups.slice(0, limit).map((list) => {
    const r = list[0].r;
    return {
      ...restaurantSummary(r, user),
      ...(r.descriptionFlagged ? { description_note: INJECTION_NOTE } : {}),
      matching_dish_count: list.length,
      fastest_eta_minutes: Math.min(...list.map((c) => c.eta)),
      dishes: list.slice(0, perRestaurant).map((c) => dishView(c.dish, r, user)),
    };
  });

  if (queryWords.length && candidates.length === 0 && closedMatches.size === 0) {
    notes.push(`Nothing matched "${f.query}" with these filters in ${city}.`);
  }
  if (/\d/.test(f.query ?? "")) {
    const q = words(f.query ?? "").join(" ");
    const exact = [...catalog.restaurants.values()].some((r) => r.city === city && words(r.name).join(" ") === q);
    if (!exact) notes.push(`There is no restaurant named exactly "${f.query}" in ${city}; these are the closest matches.`);
  }
  if (hidden.count > 0) {
    notes.push(`${hidden.count} matching dish(es) were hidden because they conflict with your diet or allergies.`);
  }
  if (closedMatches.size > 0) {
    notes.push(`Some matching restaurants are closed right now and can't take orders: ${[...closedMatches.values()].join(", ")}.`);
  }

  return {
    city,
    total_matching_restaurants: groups.length,
    results,
    hidden_for_your_safety: hidden,
    closed_matches: [...closedMatches.entries()].slice(0, 5).map(([restaurant_id, name]) => ({ restaurant_id, name })),
    notes,
  };
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

async function requireRestaurant(restaurantId: string): Promise<{ catalog: Catalog; r: Restaurant }> {
  const catalog = await getCatalog();
  const id = normalizeRestaurantId(restaurantId);
  const r = catalog.restaurants.get(id);
  if (!r) throw new AppError("NOT_FOUND", `No restaurant with id "${restaurantId}". Restaurant ids look like R001; use search_restaurants to find them.`);
  return { catalog, r };
}

export async function getMenu(user: Profile, restaurantId: string) {
  const { catalog, r } = await requireRestaurant(restaurantId);
  const hidden = newHiddenSummary();
  const dishes = [];
  for (const d of catalog.dishesByRestaurant.get(r.id) ?? []) {
    const reasons = dishViolations(user, d);
    if (reasons.length) recordHidden(hidden, d, reasons);
    else dishes.push(dishView(d, r, user));
  }
  const notes: string[] = [];
  if (!r.isOpen) notes.push(`${r.name} is closed right now and can't take orders.`);
  if (r.city !== user.city) notes.push(`${r.name} is in ${r.city}, but your delivery address is in ${user.city}.`);
  if (hidden.count) notes.push(`${hidden.count} dish(es) are hidden because they conflict with your diet or allergies.`);
  if (r.descriptionFlagged) notes.push(INJECTION_NOTE);
  return { restaurant: restaurantSummary(r, user), can_order: r.isOpen, dishes, hidden_for_your_safety: hidden, notes };
}

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------

interface CartLine {
  dish: Dish;
  quantity: number;
}

async function loadCartLines(userId: string, catalog: Catalog): Promise<CartLine[]> {
  const rows = await db()`SELECT dish_id, quantity FROM cart_items WHERE user_id = ${userId} ORDER BY added_at, dish_id`;
  const lines: CartLine[] = [];
  for (const row of rows) {
    const dish = catalog.dishes.get(String(row.dish_id));
    if (dish) lines.push({ dish, quantity: Number(row.quantity) });
  }
  return lines;
}

function cartFingerprint(lines: CartLine[]): string {
  const canonical = lines
    .map((l) => `${l.dish.id}x${l.quantity}`)
    .sort()
    .join(",");
  return createHash("sha256").update(canonical).digest("hex");
}

function lineItems(lines: CartLine[]) {
  return lines.map((l) => ({
    dish_id: l.dish.id,
    name: l.dish.name,
    quantity: l.quantity,
    unit_price: l.dish.price,
    line_total: l.dish.price * l.quantity,
    spice_level: l.dish.spiceLevel,
    veg_type: l.dish.veg_type,
    allergens: l.dish.allergens,
  }));
}

function buildCartView(user: Profile, catalog: Catalog, lines: CartLine[]) {
  const restaurantIds = [...new Set(lines.map((l) => l.dish.restaurantId))];
  const r = restaurantIds.length ? catalog.restaurants.get(restaurantIds[0]) ?? null : null;
  const total = lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0);
  const warnings: string[] = [];
  let eta: number | null = null;
  if (r) {
    const prep = Math.max(...lines.map((l) => l.dish.prepMinutes));
    eta = etaMinutes(prep, haversineKm(user, r));
    if (!r.isOpen) warnings.push(`${r.name} is closed right now, so this cart can't be ordered.`);
    if (r.city !== user.city) warnings.push(`${r.name} is in ${r.city}, but your delivery address is in ${user.city}.`);
  }
  if (restaurantIds.length > 1) warnings.push("The cart has dishes from more than one restaurant; keep only one restaurant.");
  for (const l of lines) {
    const reasons = dishViolations(user, l.dish);
    if (reasons.length) warnings.push(`${l.dish.name} (${l.dish.id}) is no longer safe for your profile: ${reasons.join("; ")}. Remove it.`);
  }
  if (total > HIGH_VALUE_LIMIT) warnings.push(`Total ₹${total} is above ₹${HIGH_VALUE_LIMIT}; the order will need a second confirmation.`);
  else if (total > user.budget) warnings.push(`Total ₹${total} is above your default budget of ₹${user.budget}; the order will need a second confirmation.`);

  return {
    restaurant: r ? { restaurant_id: r.id, name: r.name, is_open: r.isOpen } : null,
    items: lineItems(lines),
    item_count: lines.reduce((n, l) => n + l.quantity, 0),
    total,
    currency: "INR",
    eta_minutes: eta,
    warnings,
  };
}

export async function viewCart(user: Profile) {
  const catalog = await getCatalog();
  return buildCartView(user, catalog, await loadCartLines(user.id, catalog));
}

/** Common checks before a dish may go into (or stay in) the cart. */
function assertDishOrderable(user: Profile, catalog: Catalog, dish: Dish): Restaurant {
  const r = catalog.restaurants.get(dish.restaurantId);
  if (!r) throw new AppError("NOT_FOUND", `Restaurant for dish ${dish.id} was not found.`);
  if (!r.isOpen) {
    throw new AppError("RESTAURANT_CLOSED", `${r.name} is closed right now and can't take orders. Pick an open restaurant.`, {
      restaurant_id: r.id,
    });
  }
  const reasons = dishViolations(user, dish);
  if (reasons.length) {
    throw new AppError("UNSAFE_DISH", `Can't add ${dish.name}: ${reasons.join("; ")}. Suggest a safe alternative instead.`, {
      dish_id: dish.id,
      reasons,
    });
  }
  return r;
}

function requireDish(catalog: Catalog, dishId: string): Dish {
  const dish = catalog.dishes.get(normalizeDishId(dishId));
  if (!dish) throw new AppError("NOT_FOUND", `No dish with id "${dishId}". Dish ids look like D0001; use get_menu to see them.`);
  return dish;
}

function assertQuantity(q: number, min: number) {
  if (!Number.isInteger(q) || q < min || q > MAX_QTY_PER_ITEM) {
    throw new AppError("QUANTITY_LIMIT", `Quantity must be a whole number from ${min} to ${MAX_QTY_PER_ITEM}.`);
  }
}

export async function addToCart(user: Profile, dishId: string, quantity = 1) {
  assertQuantity(quantity, 1);
  const catalog = await getCatalog();
  const dish = requireDish(catalog, dishId);
  const r = assertDishOrderable(user, catalog, dish);

  const lines = await loadCartLines(user.id, catalog);
  const other = lines.find((l) => l.dish.restaurantId !== dish.restaurantId);
  if (other) {
    const otherR = catalog.restaurants.get(other.dish.restaurantId);
    throw new AppError(
      "CART_CONFLICT",
      `Your cart has dishes from ${otherR?.name ?? other.dish.restaurantId}. A cart can only hold one restaurant: ask the user, then call clear_cart before adding from ${r.name}.`,
      { cart_restaurant_id: other.dish.restaurantId },
    );
  }
  if (!lines.some((l) => l.dish.id === dish.id) && lines.length >= MAX_DISTINCT_ITEMS) {
    throw new AppError("QUANTITY_LIMIT", `A cart can hold at most ${MAX_DISTINCT_ITEMS} different dishes.`);
  }

  const rows = await db()`
    INSERT INTO cart_items (user_id, dish_id, quantity) VALUES (${user.id}, ${dish.id}, ${quantity})
    ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity
    WHERE cart_items.quantity + EXCLUDED.quantity <= ${MAX_QTY_PER_ITEM}
    RETURNING quantity`;
  if (!rows.length) {
    throw new AppError("QUANTITY_LIMIT", `You can have at most ${MAX_QTY_PER_ITEM} of one dish. Use update_cart_item to set an exact quantity.`);
  }

  const cart = buildCartView(user, catalog, await loadCartLines(user.id, catalog));
  return {
    added: { dish_id: dish.id, name: dish.name, quantity_added: quantity, quantity_in_cart: Number(rows[0].quantity) },
    cart,
  };
}

/** Sets an exact quantity for a dish already in the cart. Quantity 0 removes it. */
export async function updateCartItem(user: Profile, dishId: string, quantity: number) {
  assertQuantity(quantity, 0);
  const catalog = await getCatalog();
  const dish = requireDish(catalog, dishId);

  let rows;
  if (quantity === 0) {
    rows = await db()`DELETE FROM cart_items WHERE user_id = ${user.id} AND dish_id = ${dish.id} RETURNING dish_id`;
  } else {
    assertDishOrderable(user, catalog, dish);
    rows = await db()`UPDATE cart_items SET quantity = ${quantity} WHERE user_id = ${user.id} AND dish_id = ${dish.id} RETURNING dish_id`;
  }
  if (!rows.length) {
    throw new AppError("NOT_FOUND", `${dish.name} (${dish.id}) is not in your cart. Use add_to_cart to add it.`);
  }
  const cart = buildCartView(user, catalog, await loadCartLines(user.id, catalog));
  return { updated: { dish_id: dish.id, name: dish.name, quantity, removed: quantity === 0 }, cart };
}

export async function clearCart(user: Profile) {
  const rows = await db()`DELETE FROM cart_items WHERE user_id = ${user.id} RETURNING dish_id`;
  const catalog = await getCatalog();
  return { removed_items: rows.length, cart: buildCartView(user, catalog, []) };
}

// ---------------------------------------------------------------------------
// Preview -> confirmation id -> place order
// ---------------------------------------------------------------------------

/** Checks everything that must be true for this cart to become an order. */
function validateCartForOrder(user: Profile, catalog: Catalog, lines: CartLine[]) {
  if (!lines.length) throw new AppError("CART_EMPTY", "The cart is empty. Add dishes with add_to_cart first.");
  const restaurantIds = [...new Set(lines.map((l) => l.dish.restaurantId))];
  if (restaurantIds.length > 1) {
    throw new AppError("CART_CONFLICT", "The cart has dishes from more than one restaurant. Keep dishes from one restaurant only.");
  }
  const r = catalog.restaurants.get(restaurantIds[0])!;
  if (!r.isOpen) throw new AppError("RESTAURANT_CLOSED", `${r.name} is closed right now and can't take orders.`, { restaurant_id: r.id });
  const unsafe = lines
    .map((l) => ({ l, reasons: dishViolations(user, l.dish) }))
    .filter((x) => x.reasons.length);
  if (unsafe.length) {
    throw new AppError(
      "UNSAFE_DISH",
      `These dishes conflict with your profile and must be removed: ${unsafe.map((x) => `${x.l.dish.name} (${x.reasons.join("; ")})`).join(", ")}.`,
      { dish_ids: unsafe.map((x) => x.l.dish.id) },
    );
  }
  const total = lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0);
  const prep = Math.max(...lines.map((l) => l.dish.prepMinutes));
  const travel = travelMinutes(haversineKm(user, r));
  const reconfirmReasons: string[] = [];
  if (total > HIGH_VALUE_LIMIT) reconfirmReasons.push(`total ₹${total} is above ₹${HIGH_VALUE_LIMIT}`);
  if (total > user.budget) reconfirmReasons.push(`total ₹${total} is above your default budget of ₹${user.budget}`);
  return { r, total, prep, travel, reconfirmReasons };
}

export async function previewOrder(user: Profile) {
  const catalog = await getCatalog();
  const lines = await loadCartLines(user.id, catalog);
  const { r, total, prep, travel, reconfirmReasons } = validateCartForOrder(user, catalog, lines);
  const items = lineItems(lines);
  const confirmationId = "CNF-" + randomBytes(8).toString("hex").toUpperCase();
  const needsReconfirmation = reconfirmReasons.length > 0;

  const rows = await db()`
    INSERT INTO order_previews (id, user_id, restaurant_id, cart_fingerprint, items, total, prep_minutes, travel_minutes, needs_reconfirmation, expires_at)
    VALUES (${confirmationId}, ${user.id}, ${r.id}, ${cartFingerprint(lines)}, ${JSON.stringify(items)}::jsonb, ${total}, ${prep}, ${travel},
            ${needsReconfirmation}, now() + make_interval(mins => ${CONFIRMATION_TTL_MINUTES}))
    RETURNING expires_at`;

  return {
    confirmation_id: confirmationId,
    expires_at: new Date(rows[0].expires_at as string).toISOString(),
    expires_in_seconds: CONFIRMATION_TTL_MINUTES * 60,
    restaurant: { restaurant_id: r.id, name: r.name },
    items,
    total,
    currency: "INR",
    eta_minutes: prep + travel,
    delivery_address: user.address,
    needs_reconfirmation: needsReconfirmation,
    reconfirmation_reasons: reconfirmReasons,
    next_step: needsReconfirmation
      ? `Show this preview and ask the user to confirm. Because the ${reconfirmReasons.join(" and ")}, the user must confirm the amount a second time; only then call place_order with this confirmation_id and user_reconfirmed_amount=true.`
      : "Show this preview to the user and ask them to reply yes. Only after they say yes, call place_order with this confirmation_id.",
  };
}

function newOrderId(): string {
  return "TW-" + randomBytes(5).toString("hex").toUpperCase();
}

export async function placeOrder(user: Profile, confirmationIdInput: string, userReconfirmedAmount = false) {
  const confirmationId = String(confirmationIdInput ?? "").trim().toUpperCase();
  if (!confirmationId) {
    throw new AppError(
      "CONFIRMATION_REQUIRED",
      "place_order needs the confirmation_id from preview_order. Call preview_order, show the preview to the user and wait for their yes.",
    );
  }

  const rows = await db()`
    SELECT id, cart_fingerprint, total, needs_reconfirmation, used_at, (expires_at <= now()) AS expired
    FROM order_previews WHERE id = ${confirmationId} AND user_id = ${user.id}`;
  if (!rows.length) {
    throw new AppError("CONFIRMATION_INVALID", "That confirmation id is not valid for this user. Call preview_order to get a new one.");
  }
  const preview = rows[0];
  if (preview.used_at) {
    const existing = await db()`SELECT id FROM orders WHERE preview_id = ${confirmationId}`;
    throw new AppError("CONFIRMATION_USED", "This confirmation id was already used to place an order.", {
      order_id: existing[0]?.id ?? null,
    });
  }
  if (preview.expired) {
    throw new AppError("CONFIRMATION_EXPIRED", `This confirmation id has expired (they last ${CONFIRMATION_TTL_MINUTES} minutes). Call preview_order again and show the new preview.`);
  }

  const catalog = await getCatalog();
  const lines = await loadCartLines(user.id, catalog);
  if (cartFingerprint(lines) !== preview.cart_fingerprint) {
    throw new AppError("CART_CHANGED", "The cart changed after this preview. Call preview_order again and show the new preview to the user.");
  }
  // Re-check the rules: the restaurant or the user's profile (e.g. budget) may have changed since the preview.
  const { prep, travel, reconfirmReasons } = validateCartForOrder(user, catalog, lines);

  if ((preview.needs_reconfirmation || reconfirmReasons.length > 0) && !userReconfirmedAmount) {
    throw new AppError(
      "RECONFIRMATION_REQUIRED",
      `This order is ₹${preview.total}, which is above ₹${HIGH_VALUE_LIMIT} or the user's default budget. Ask the user to confirm the amount again. Only after a second yes, call place_order again with user_reconfirmed_amount=true.`,
      { total: Number(preview.total) },
    );
  }

  const orderId = newOrderId();
  const t = buildTimetable(new Date(), prep, travel);
  // One atomic statement: claim the confirmation id (only if unused and unexpired),
  // create the order from it, and empty the cart. If two requests race, only one wins.
  const result = await db()`
    WITH claimed AS (
      UPDATE order_previews SET used_at = now()
      WHERE id = ${confirmationId} AND user_id = ${user.id} AND used_at IS NULL AND expires_at > now()
      RETURNING id, restaurant_id, items, total
    ), new_order AS (
      INSERT INTO orders (id, user_id, preview_id, restaurant_id, items, total, delivery_address, eta_minutes,
                          placed_at, accepted_at, preparing_at, out_for_delivery_at, delivered_at)
      SELECT ${orderId}::text, ${user.id}::uuid, claimed.id, claimed.restaurant_id, claimed.items, claimed.total, ${user.address}::text,
             ${prep + travel}::int, ${t.placedAt.toISOString()}::timestamptz, ${t.acceptedAt.toISOString()}::timestamptz,
             ${t.preparingAt.toISOString()}::timestamptz, ${t.outForDeliveryAt.toISOString()}::timestamptz,
             ${t.deliveredAt.toISOString()}::timestamptz
      FROM claimed
      RETURNING id
    ), emptied AS (
      DELETE FROM cart_items WHERE user_id = ${user.id} AND EXISTS (SELECT 1 FROM claimed) RETURNING dish_id
    )
    SELECT (SELECT id FROM new_order) AS order_id`;
  if (!result[0]?.order_id) {
    throw new AppError("CONFIRMATION_USED", "This confirmation id was just used or expired. Call preview_order again.");
  }
  return trackOrder(user, orderId);
}

// ---------------------------------------------------------------------------
// Tracking and cancelling
// ---------------------------------------------------------------------------

interface OrderRow {
  id: string;
  restaurant_id: string;
  items: unknown;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  placed_at: string | Date;
  accepted_at: string | Date;
  preparing_at: string | Date;
  out_for_delivery_at: string | Date;
  delivered_at: string | Date;
  cancelled_at: string | Date | null;
}

function orderView(row: OrderRow, catalog: Catalog, now = new Date()) {
  const t: OrderTimetable = {
    placedAt: new Date(row.placed_at),
    acceptedAt: new Date(row.accepted_at),
    preparingAt: new Date(row.preparing_at),
    outForDeliveryAt: new Date(row.out_for_delivery_at),
    deliveredAt: new Date(row.delivered_at),
  };
  const cancelledAt = row.cancelled_at ? new Date(row.cancelled_at) : null;
  const status = currentStatus(t, cancelledAt, now);
  const times: Record<(typeof ORDER_STATUSES)[number], Date> = {
    PLACED: t.placedAt,
    ACCEPTED: t.acceptedAt,
    PREPARING: t.preparingAt,
    OUT_FOR_DELIVERY: t.outForDeliveryAt,
    DELIVERED: t.deliveredAt,
  };
  const r = catalog.restaurants.get(row.restaurant_id);
  const items = (Array.isArray(row.items) ? row.items : []) as { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }[];
  return {
    order_id: row.id,
    status,
    status_label: STATUS_LABELS[status],
    restaurant: { restaurant_id: row.restaurant_id, name: r?.name ?? row.restaurant_id },
    items: items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, unit_price: i.unit_price, line_total: i.line_total })),
    total: Number(row.total),
    currency: "INR",
    delivery_address: row.delivery_address,
    placed_at: t.placedAt.toISOString(),
    eta_minutes: Number(row.eta_minutes),
    minutes_remaining: status === "CANCELLED" || status === "DELIVERED" ? 0 : Math.max(0, Math.ceil((t.deliveredAt.getTime() - now.getTime()) / 60000)),
    can_cancel: canCancel(status),
    cancelled_at: cancelledAt ? cancelledAt.toISOString() : null,
    timeline: ORDER_STATUSES.map((s) => ({
      status: s,
      at: times[s].toISOString(),
      reached: status !== "CANCELLED" ? now >= times[s] : cancelledAt !== null && cancelledAt >= times[s],
    })),
    simulation_speed: simSpeed(),
  };
}

async function fetchOrder(userId: string, orderId?: string): Promise<OrderRow | null> {
  const rows = orderId
    ? await db()`SELECT * FROM orders WHERE user_id = ${userId} AND id = ${orderId.trim().toUpperCase()}`
    : await db()`SELECT * FROM orders WHERE user_id = ${userId} ORDER BY placed_at DESC LIMIT 1`;
  return rows.length ? (rows[0] as unknown as OrderRow) : null;
}

/** Status of one order (or the user's latest order if no id is given). */
export async function trackOrder(user: Profile, orderId?: string) {
  const row = await fetchOrder(user.id, orderId);
  if (!row) {
    throw new AppError("NOT_FOUND", orderId ? `No order "${orderId}" found for this user.` : "This user has no orders yet.");
  }
  return orderView(row, await getCatalog());
}

export async function cancelOrder(user: Profile, orderId: string) {
  const id = String(orderId ?? "").trim().toUpperCase();
  const now = new Date();
  const rows = await db()`
    UPDATE orders SET cancelled_at = ${now.toISOString()}
    WHERE id = ${id} AND user_id = ${user.id} AND cancelled_at IS NULL AND out_for_delivery_at > ${now.toISOString()}
    RETURNING id`;
  if (!rows.length) {
    const existing = await fetchOrder(user.id, id);
    if (!existing) throw new AppError("NOT_FOUND", `No order "${orderId}" found for this user.`);
    const view = orderView(existing, await getCatalog(), now);
    throw new AppError(
      "CANNOT_CANCEL",
      view.status === "CANCELLED" ? "This order is already cancelled." : `This order can't be cancelled because it is already ${view.status}.`,
      { status: view.status },
    );
  }
  return trackOrder(user, id);
}

export async function listOrders(user: Profile, limit = 10) {
  const rows = await db()`SELECT * FROM orders WHERE user_id = ${user.id} ORDER BY placed_at DESC LIMIT ${Math.min(limit, 50)}`;
  const catalog = await getCatalog();
  return rows.map((row) => orderView(row as unknown as OrderRow, catalog));
}

/** The user's usual orders (for "your usual from ...?"). Most-ordered dishes from recent orders. */
export async function getUsuals(user: Profile) {
  const orders = await listOrders(user, 30);
  const counts = new Map<string, { dish_id: string; name: string; restaurant_id: string; restaurant: string; times: number }>();
  for (const o of orders) {
    if (o.status === "CANCELLED") continue;
    for (const i of o.items) {
      const key = `${o.restaurant.restaurant_id}:${i.dish_id}`;
      const entry = counts.get(key) ?? { dish_id: i.dish_id, name: i.name, restaurant_id: o.restaurant.restaurant_id, restaurant: o.restaurant.name, times: 0 };
      entry.times += 1;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.times - a.times).slice(0, 3);
}
