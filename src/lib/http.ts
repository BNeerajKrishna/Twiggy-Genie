/**
 * Plain English: small helpers shared by every web endpoint: send JSON,
 * turn errors into clear replies, read and validate request bodies, and allow
 * browser-based tools (like MCP Inspector) to call our API (CORS).
 */
import { z } from "zod";
import { AppError, toAppError } from "./errors";
import { getUserIdFromRequest } from "./auth";
import { getProfile, type Profile } from "./users";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

export function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function corsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}

export function errorResponse(err: unknown): Response {
  const e = toAppError(err);
  return json(e.toJSON(), e.status);
}

/** Reads the JSON body and checks it against a schema; bad input becomes a 400 with a readable message. */
export async function parseBody<S extends z.ZodTypeAny>(req: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 100_000) throw new AppError("VALIDATION_ERROR", "Request body is too large.");
    body = text ? JSON.parse(text) : {};
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("VALIDATION_ERROR", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    throw new AppError("VALIDATION_ERROR", message);
  }
  return parsed.data;
}

/** The signed-in user (cookie or bearer token) or a 401 error. */
export async function requireUser(req: Request): Promise<Profile> {
  const userId = await getUserIdFromRequest(req);
  if (!userId) throw new AppError("UNAUTHORIZED", "Please log in (or send a valid bearer token).");
  return getProfile(userId);
}
