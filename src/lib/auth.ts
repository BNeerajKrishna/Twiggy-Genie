/**
 * Plain English: who is making this request?
 * - Passwords are stored only as bcrypt hashes (a one-way scramble).
 * - After login, the browser keeps a signed cookie that says "this is user X".
 *   It is signed with a secret, so nobody can forge one.
 * - MCP clients (Claude Desktop, Cursor, the graders' tests) send a bearer
 *   token instead. We store only a SHA-256 hash of each token, so even a
 *   database leak would not reveal usable tokens.
 * - Genie (our own chat) talks to our MCP server with a short-lived signed
 *   token made for the logged-in user.
 */
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { db, databaseUrl } from "./db";

export const SESSION_COOKIE = "tg_session";
const SESSION_DAYS = 7;
const API_TOKEN_PREFIX = "tg_";

function signingKey(): Uint8Array {
  // Use SESSION_SECRET if provided; otherwise derive a key from DATABASE_URL
  // (which is itself a secret). Either way the key never appears in the code.
  const secret = process.env.SESSION_SECRET || createHash("sha256").update(`twiggy-session:${databaseUrl()}`).digest("hex");
  return new TextEncoder().encode(secret);
}

// ---------- passwords ----------
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  if (!hash) return Promise.resolve(false);
  return bcrypt.compare(password, hash);
}

// ---------- browser sessions (signed cookie) ----------
export async function createSessionToken(userId: string): Promise<string> {
  return new SignJWT({ typ: "session" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(signingKey());
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_DAYS * 24 * 60 * 60,
};

async function verifyJwt(token: string, expectedType: "session" | "mcp"): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, signingKey(), { algorithms: ["HS256"] });
    if (payload.typ !== expectedType || typeof payload.sub !== "string") return null;
    return payload.sub;
  } catch {
    return null; // expired, tampered or malformed
  }
}

// ---------- short-lived token Genie uses to call our own MCP server ----------
export async function mintInternalMcpToken(userId: string): Promise<string> {
  return new SignJWT({ typ: "mcp" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey());
}

// ---------- long-lived API tokens (MCP bearer tokens) ----------
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a new token for the user and returns it. This is the only time the plain token exists. */
export async function createApiToken(userId: string, label: string): Promise<string> {
  const token = API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  await db()`INSERT INTO api_tokens (token_hash, user_id, label) VALUES (${hashToken(token)}, ${userId}, ${label.slice(0, 60)})`;
  return token;
}

async function verifyApiToken(token: string): Promise<string | null> {
  if (!token.startsWith(API_TOKEN_PREFIX) || token.length > 200) return null;
  const rows = await db()`
    UPDATE api_tokens SET last_used_at = now()
    WHERE token_hash = ${hashToken(token)}
    RETURNING user_id`;
  return rows.length ? String(rows[0].user_id) : null;
}

/** Accepts either kind of bearer token (API token or Genie's internal token). Returns the user id or null. */
export async function resolveBearerToken(token: string | null | undefined): Promise<string | null> {
  if (!token) return null;
  const t = token.trim();
  if (t.startsWith(API_TOKEN_PREFIX)) return verifyApiToken(t);
  return verifyJwt(t, "mcp");
}

export function readBearer(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function readCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/**
 * Who is calling? Checks the bearer token first (MCP clients, eval script),
 * then the browser's login cookie. Returns the user id or null.
 */
export async function getUserIdFromRequest(req: Request): Promise<string | null> {
  const bearer = readBearer(req);
  if (bearer) return resolveBearerToken(bearer);
  const session = readCookie(req, SESSION_COOKIE);
  return session ? verifyJwt(session, "session") : null;
}
