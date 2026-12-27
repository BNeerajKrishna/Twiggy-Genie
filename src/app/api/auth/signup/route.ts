/** Plain English: create an account (email + password + profile) and log in. */
import { hashPassword } from "@/lib/auth";
import { errorResponse, parseBody } from "@/lib/http";
import { loggedInResponse } from "@/lib/session";
import { createUser, signupSchema } from "@/lib/users";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const body = await parseBody(req, signupSchema);
    const user = await createUser({
      email: body.email,
      passwordHash: await hashPassword(body.password),
      name: body.name,
      address: body.address,
      city: body.city,
      diet: body.diet,
      allergens: body.allergens,
      budget: body.budget,
      isEval: false,
    });
    return loggedInResponse(user);
  } catch (err) {
    return errorResponse(err);
  }
}
