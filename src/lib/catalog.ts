/**
 * Plain English: the menu catalogue (restaurants and dishes).
 * The dataset never changes while the app runs, so we load it from the
 * database once and keep it in memory. Searching 3,000 dishes in memory takes
 * well under a millisecond, which keeps every tool call fast.
 * Restaurant descriptions are cleaned by the injection filter right here, so
 * no other part of the app ever sees the raw text.
 */
import { db } from "./db";
import type { VegType } from "./rules";
import { sanitizeName, sanitizeRestaurantText } from "./sanitize";

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** Description after the injection filter. */
  description: string;
  descriptionFlagged: boolean;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface Catalog {
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  dishesByRestaurant: Map<string, Dish[]>;
  cuisines: string[];
}

let cached: Promise<Catalog> | null = null;

export function getCatalog(): Promise<Catalog> {
  if (!cached) {
    cached = loadCatalog().catch((err) => {
      cached = null; // don't cache a failure; try again next time
      throw err;
    });
  }
  return cached;
}

async function loadCatalog(): Promise<Catalog> {
  const sql = db();
  const [restaurantRows, dishRows] = await Promise.all([
    sql`SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band FROM restaurants ORDER BY id`,
    sql`SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating FROM dishes ORDER BY id`,
  ]);
  if (restaurantRows.length === 0) {
    throw new Error("The restaurants table is empty. Run `npm run db:setup` to load the dataset.");
  }

  const restaurants = new Map<string, Restaurant>();
  for (const r of restaurantRows) {
    const desc = sanitizeRestaurantText(String(r.description));
    restaurants.set(String(r.id), {
      id: String(r.id),
      name: sanitizeName(String(r.name), `Restaurant ${r.id}`),
      city: String(r.city),
      cuisine: String(r.cuisine),
      description: desc.text,
      descriptionFlagged: desc.flagged,
      lat: Number(r.lat),
      lng: Number(r.lng),
      rating: Number(r.rating),
      openHours: String(r.open_hours),
      isOpen: Boolean(r.is_open),
      priceBand: Number(r.price_band),
    });
  }

  const dishes = new Map<string, Dish>();
  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const d of dishRows) {
    const dish: Dish = {
      id: String(d.id),
      restaurantId: String(d.restaurant_id),
      name: sanitizeName(String(d.name), `Dish ${d.id}`),
      veg_type: d.veg_type as VegType,
      jain_friendly: Boolean(d.jain_friendly),
      spiceLevel: Number(d.spice_level),
      allergens: Array.isArray(d.allergens) ? d.allergens.map((a: unknown) => String(a).toLowerCase()) : [],
      price: Number(d.price),
      prepMinutes: Number(d.prep_minutes),
      rating: Number(d.rating),
    };
    dishes.set(dish.id, dish);
    const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  const cuisines = [...new Set([...restaurants.values()].map((r) => r.cuisine))].sort();
  return { restaurants, dishes, dishesByRestaurant, cuisines };
}

/** "r1", "R1", "1", "R001" -> "R001". Returns the input upper-cased if it doesn't look like an id. */
export function normalizeRestaurantId(input: string): string {
  const s = String(input ?? "").trim().toUpperCase();
  const m = s.match(/^R?0*(\d{1,3})$/);
  return m ? `R${m[1].padStart(3, "0")}` : s;
}

/** "d1", "D1", "D0001" -> "D0001". */
export function normalizeDishId(input: string): string {
  const s = String(input ?? "").trim().toUpperCase();
  const m = s.match(/^D?0*(\d{1,4})$/);
  return m ? `D${m[1].padStart(4, "0")}` : s;
}
