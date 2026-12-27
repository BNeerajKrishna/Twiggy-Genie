/**
 * Plain English: the connection to the database (Postgres hosted on Neon).
 * We send plain SQL over HTTPS. The `sql` tag safely inserts values into
 * queries (it never glues user text into the SQL itself), which prevents
 * "SQL injection" attacks.
 */
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

let client: NeonQueryFunction<false, false> | null = null;

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and add your Neon connection string.");
  }
  return url;
}

/** Returns the shared SQL client. Use as: await db()`SELECT ... WHERE id = ${id}` */
export function db(): NeonQueryFunction<false, false> {
  if (!client) client = neon(databaseUrl());
  return client;
}
