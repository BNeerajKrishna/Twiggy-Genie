/**
 * Plain English: user accounts and profiles.
 * A profile holds the delivery address and city, the diet, the allergens and
 * a default budget per order. Every cart and order is tied to one user id,
 * and every database query below filters by that id, so one user can never
 * see or change another user's data.
 */
import { z } from "zod";
import { db } from "./db";
import { AppError } from "./errors";
import { CITIES, CITY_CENTRES, normalizeCity, type City } from "./geo";
import { DIETS, normalizeAllergens, normalizeDiet, type Diet } from "./rules";

export interface Profile {
  id: string;
  email: string | null;
  name: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  isEval: boolean;
}

// ----- input validation (shared by sign-up, profile edit and the eval token endpoint) -----
const dietField = z
  .string()
  .transform((v, ctx) => {
    const d = normalizeDiet(v);
    if (!d) {
      ctx.addIssue({ code: "custom", message: `diet must be one of: ${DIETS.join(", ")}` });
      return z.NEVER;
    }
    return d;
  });

const cityField = z.string().transform((v, ctx) => {
  const c = normalizeCity(v);
  if (!c) {
    ctx.addIssue({ code: "custom", message: `city must be one of: ${CITIES.join(", ")}` });
    return z.NEVER;
  }
  return c;
});

const allergensInput = z.union([z.array(z.string().max(40)).max(20), z.string().max(300)]);
/** Missing allergens mean "none" (sign-up, eval token). */
const allergensField = allergensInput.optional().transform((v) => normalizeAllergens(v ?? []));

const budgetField = z.coerce.number().int().min(50, "budget must be at least ₹50").max(100000);
const nameField = z.string().trim().min(1).max(60);
const addressField = z.string().trim().min(3).max(200);

export const profileFieldsSchema = z.object({
  name: nameField,
  address: addressField,
  city: cityField,
  diet: dietField,
  allergens: allergensField,
  budget: budgetField,
});

export const signupSchema = profileFieldsSchema.extend({
  email: z.string().trim().toLowerCase().email().max(120),
  password: z.string().min(8, "password must be at least 8 characters").max(100),
});

/**
 * Profile edits: every field optional. Written out by hand (not `.partial()`)
 * so that a missing "allergens" stays missing instead of becoming [] and
 * silently wiping the user's allergies.
 */
export const profilePatchSchema = z.object({
  name: nameField.optional(),
  address: addressField.optional(),
  city: cityField.optional(),
  diet: dietField.optional(),
  allergens: allergensInput.optional().transform((v) => (v === undefined ? undefined : normalizeAllergens(v))),
  budget: budgetField.optional(),
});

/** POST /api/eval/token body: {"diet", "allergens", "city", "budget"} (all others optional). */
export const evalProfileSchema = z.object({
  diet: dietField,
  allergens: allergensField,
  city: cityField,
  budget: budgetField.optional().default(500),
  name: nameField.optional(),
  address: addressField.optional(),
});

function rowToProfile(r: Record<string, unknown>): Profile {
  return {
    id: String(r.id),
    email: r.email ? String(r.email) : null,
    name: String(r.name),
    address: String(r.address),
    city: r.city as City,
    lat: Number(r.lat),
    lng: Number(r.lng),
    diet: r.diet as Diet,
    allergens: Array.isArray(r.allergens) ? (r.allergens as string[]) : [],
    budget: Number(r.budget),
    isEval: Boolean(r.is_eval),
  };
}

export async function getProfile(userId: string): Promise<Profile> {
  const rows = await db()`
    SELECT id, email, name, address, city, lat, lng, diet, allergens, budget, is_eval
    FROM users WHERE id = ${userId}`;
  if (!rows.length) throw new AppError("UNAUTHORIZED", "This account no longer exists. Please sign in again.");
  return rowToProfile(rows[0]);
}

export async function findUserByEmail(email: string): Promise<(Profile & { passwordHash: string | null }) | null> {
  const rows = await db()`
    SELECT id, email, name, address, city, lat, lng, diet, allergens, budget, is_eval, password_hash
    FROM users WHERE email = ${email.trim().toLowerCase()}`;
  if (!rows.length) return null;
  return { ...rowToProfile(rows[0]), passwordHash: rows[0].password_hash ? String(rows[0].password_hash) : null };
}

interface NewUser {
  email: string | null;
  passwordHash: string | null;
  name: string;
  address: string;
  city: City;
  diet: Diet;
  allergens: string[];
  budget: number;
  isEval: boolean;
}

/** Creates a user. The delivery point is the city centre (we don't geocode free-text addresses). */
export async function createUser(u: NewUser): Promise<Profile> {
  const centre = CITY_CENTRES[u.city];
  try {
    const rows = await db()`
      INSERT INTO users (email, password_hash, name, address, city, lat, lng, diet, allergens, budget, is_eval)
      VALUES (${u.email}, ${u.passwordHash}, ${u.name}, ${u.address}, ${u.city}, ${centre.lat}, ${centre.lng},
              ${u.diet}, ${u.allergens}, ${u.budget}, ${u.isEval})
      RETURNING id, email, name, address, city, lat, lng, diet, allergens, budget, is_eval`;
    return rowToProfile(rows[0]);
  } catch (err) {
    if (err instanceof Error && /duplicate key|unique/i.test(err.message)) {
      throw new AppError("VALIDATION_ERROR", "An account with this email already exists. Please log in instead.");
    }
    throw err;
  }
}

/** Updates only the fields given. Changing the city also moves the delivery point to that city. */
export async function updateProfile(userId: string, patch: z.infer<typeof profilePatchSchema>): Promise<Profile> {
  const current = await getProfile(userId);
  const next = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Profile;
  const centre = CITY_CENTRES[next.city];
  const lat = next.city === current.city ? current.lat : centre.lat;
  const lng = next.city === current.city ? current.lng : centre.lng;
  const rows = await db()`
    UPDATE users SET name = ${next.name}, address = ${next.address}, city = ${next.city}, lat = ${lat}, lng = ${lng},
      diet = ${next.diet}, allergens = ${next.allergens}, budget = ${next.budget}
    WHERE id = ${userId}
    RETURNING id, email, name, address, city, lat, lng, diet, allergens, budget, is_eval`;
  return rowToProfile(rows[0]);
}

/** Profile as shown to users and AI tools (no internal fields). */
export function publicProfile(p: Profile) {
  return {
    name: p.name,
    email: p.email,
    city: p.city,
    delivery_address: p.address,
    diet: p.diet,
    allergens: p.allergens,
    default_budget: p.budget,
  };
}
