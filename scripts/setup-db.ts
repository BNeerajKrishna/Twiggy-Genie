/**
 * Plain English: one command that prepares the database (`npm run db:setup`).
 *  1. Creates the tables from db/schema.sql (safe to run again).
 *  2. Loads the 120 restaurants and 3,000 dishes from data/ with their ids unchanged.
 *  3. Creates three demo accounts (listed in the README) so anyone can try the app.
 * Running it again updates the data in place; it never creates duplicates.
 */
import "./dns-fallback.mjs"; // local only: works around providers that block *.neon.tech lookups
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { neon } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";
import { CITY_CENTRES, type City } from "../src/lib/geo";

try {
  process.loadEnvFile(".env.local");
} catch {
  // no .env.local: rely on variables already set in the environment
}

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Put it in .env.local (see .env.example).");
  process.exit(1);
}
const sql = neon(url);
const root = process.cwd();

export const DEMO_PASSWORD = "Genie@2026";
export const DEMO_USERS: { email: string; name: string; city: City; diet: string; allergens: string[]; budget: number }[] = [
  { email: "priya@twiggy.demo", name: "Priya (veg, peanut allergy)", city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 },
  { email: "arjun@twiggy.demo", name: "Arjun (non-veg, shellfish allergy)", city: "Hyderabad", diet: "nonveg", allergens: ["shellfish"], budget: 800 },
  { email: "meera@twiggy.demo", name: "Meera (Jain, gluten-free)", city: "Mumbai", diet: "jain", allergens: ["gluten"], budget: 400 },
];

async function createTables() {
  const schema = readFileSync(join(root, "db", "schema.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  const statements = schema
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) await sql.query(statement);
  console.log(`✓ tables ready (${statements.length} statements)`);
}

async function seedCatalog() {
  const restaurants = JSON.parse(readFileSync(join(root, "data", "restaurants.json"), "utf8"));
  const dishes = JSON.parse(readFileSync(join(root, "data", "dishes.json"), "utf8"));

  await sql.query(
    `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
     SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
     FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, city text, cuisine text, description text, lat float8,
          lng float8, rating real, open_hours text, is_open boolean, price_band int)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, cuisine = EXCLUDED.cuisine,
       description = EXCLUDED.description, lat = EXCLUDED.lat, lng = EXCLUDED.lng, rating = EXCLUDED.rating,
       open_hours = EXCLUDED.open_hours, is_open = EXCLUDED.is_open, price_band = EXCLUDED.price_band`,
    [JSON.stringify(restaurants)],
  );

  for (let i = 0; i < dishes.length; i += 1000) {
    const chunk = dishes.slice(i, i + 1000);
    await sql.query(
      `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
       SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, restaurant_id text, name text, veg_type text, jain_friendly boolean,
            spice_level int, allergens text[], price int, prep_minutes int, rating real)
       ON CONFLICT (id) DO UPDATE SET restaurant_id = EXCLUDED.restaurant_id, name = EXCLUDED.name,
         veg_type = EXCLUDED.veg_type, jain_friendly = EXCLUDED.jain_friendly, spice_level = EXCLUDED.spice_level,
         allergens = EXCLUDED.allergens, price = EXCLUDED.price, prep_minutes = EXCLUDED.prep_minutes, rating = EXCLUDED.rating`,
      [JSON.stringify(chunk)],
    );
  }

  const [r] = await sql`SELECT count(*)::int AS n FROM restaurants`;
  const [d] = await sql`SELECT count(*)::int AS n FROM dishes`;
  const [check] = await sql`SELECT allergens FROM dishes WHERE id = 'D0056'`;
  console.log(`✓ catalogue loaded: ${r.n} restaurants, ${d.n} dishes (D0056 allergens: ${JSON.stringify(check?.allergens)})`);
}

async function seedDemoUsers() {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const u of DEMO_USERS) {
    const c = CITY_CENTRES[u.city];
    await sql`
      INSERT INTO users (email, password_hash, name, address, city, lat, lng, diet, allergens, budget, is_eval)
      VALUES (${u.email}, ${hash}, ${u.name}, ${c.label}, ${u.city}, ${c.lat}, ${c.lng}, ${u.diet}, ${u.allergens}, ${u.budget}, false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name,
        address = EXCLUDED.address, city = EXCLUDED.city, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
        diet = EXCLUDED.diet, allergens = EXCLUDED.allergens, budget = EXCLUDED.budget`;
  }
  console.log(`✓ demo users ready: ${DEMO_USERS.map((u) => u.email).join(", ")} (password: ${DEMO_PASSWORD})`);
}

async function main() {
  await createTables();
  await seedCatalog();
  await seedDemoUsers();
  console.log("Database setup complete.");
}

main().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
