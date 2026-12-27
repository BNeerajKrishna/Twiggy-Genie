/**
 * Plain English: Commerce API search. GET /api/restaurants?query=biryani&max_price=300&max_eta_minutes=30
 * Same rules as the MCP tool: only dishes safe for the signed-in user.
 */
import { z } from "zod";
import { searchRestaurants } from "@/lib/commerce";
import { AppError } from "@/lib/errors";
import { errorResponse, json, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const num = z.coerce.number().optional();
const querySchema = z.object({
  query: z.string().max(100).optional(),
  cuisine: z.string().max(40).optional(),
  city: z.string().max(40).optional(),
  veg_only: z.enum(["true", "false"]).optional().transform((v) => (v === undefined ? undefined : v === "true")),
  max_price: num,
  min_rating: num,
  max_eta_minutes: num,
  min_spice: num,
  max_spice: num,
  sort_by: z.enum(["relevance", "rating", "price", "eta", "spice"]).optional(),
  limit: num,
  dishes_per_restaurant: num,
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const params = Object.fromEntries(new URL(req.url).searchParams.entries());
    const parsed = querySchema.safeParse(params);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return json(await searchRestaurants(user, parsed.data));
  } catch (err) {
    return errorResponse(err);
  }
}
