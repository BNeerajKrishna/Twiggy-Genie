/**
 * Plain English: one-click login as one of the public demo accounts (their
 * passwords are printed in the README anyway). Lets graders try the app in an
 * incognito window without signing up.
 */
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { errorResponse, parseBody } from "@/lib/http";
import { loggedInResponse } from "@/lib/session";
import { findUserByEmail } from "@/lib/users";

export const runtime = "nodejs";

const DEMO_EMAILS: Record<string, string> = {
  priya: "priya@twiggy.demo",
  arjun: "arjun@twiggy.demo",
  meera: "meera@twiggy.demo",
};

const schema = z.object({ account: z.enum(["priya", "arjun", "meera"]).default("priya") });

export async function POST(req: Request) {
  try {
    const { account } = await parseBody(req, schema);
    const user = await findUserByEmail(DEMO_EMAILS[account]);
    if (!user) throw new AppError("NOT_FOUND", "Demo accounts are not set up yet. Run `npm run db:setup`.");
    return loggedInResponse(user);
  } catch (err) {
    return errorResponse(err);
  }
}
