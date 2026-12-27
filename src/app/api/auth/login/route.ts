/** Plain English: log in with email + password. The same vague message is used for a wrong email or a wrong password, so attackers can't tell which emails exist. */
import { z } from "zod";
import { verifyPassword } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, parseBody } from "@/lib/http";
import { loggedInResponse } from "@/lib/session";
import { findUserByEmail } from "@/lib/users";

export const runtime = "nodejs";

const loginSchema = z.object({ email: z.string().trim().toLowerCase().max(120), password: z.string().max(100) });

export async function POST(req: Request) {
  try {
    const { email, password } = await parseBody(req, loginSchema);
    const user = await findUserByEmail(email);
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new AppError("UNAUTHORIZED", "Wrong email or password.");
    }
    return loggedInResponse(user);
  } catch (err) {
    return errorResponse(err);
  }
}
