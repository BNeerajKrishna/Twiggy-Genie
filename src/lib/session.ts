/**
 * Plain English: logging a browser in and out (sets or clears the signed cookie).
 */
import { NextResponse } from "next/server";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "./auth";
import { publicProfile, type Profile } from "./users";

export async function loggedInResponse(user: Profile): Promise<NextResponse> {
  const res = NextResponse.json({ profile: publicProfile(user) }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(user.id), sessionCookieOptions);
  return res;
}

export function loggedOutResponse(): NextResponse {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return res;
}
