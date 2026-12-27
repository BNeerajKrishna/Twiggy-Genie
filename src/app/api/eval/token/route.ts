/**
 * Plain English: the graders' test door (required contract).
 * POST /api/eval/token with {"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}
 * creates a brand-new user with exactly that profile and returns {"token": "..."}.
 * That token is the MCP bearer token for the new user.
 */
import { createApiToken } from "@/lib/auth";
import { CITY_CENTRES } from "@/lib/geo";
import { corsPreflight, errorResponse, json, parseBody, withCors } from "@/lib/http";
import { createUser, evalProfileSchema } from "@/lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const p = await parseBody(req, evalProfileSchema);
    const user = await createUser({
      email: null,
      passwordHash: null,
      name: p.name ?? `Eval user (${p.diet}, ${p.city})`,
      address: p.address ?? `${CITY_CENTRES[p.city].label} (test address)`,
      city: p.city,
      diet: p.diet,
      allergens: p.allergens,
      budget: p.budget,
      isEval: true,
    });
    const token = await createApiToken(user.id, "eval");
    return withCors(json({ token }));
  } catch (err) {
    return withCors(errorResponse(err));
  }
}

export function OPTIONS() {
  return corsPreflight();
}
