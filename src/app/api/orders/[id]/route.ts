/** Plain English: Commerce API tracking. GET /api/orders/TW-... returns the order's current status and timeline. */
import { trackOrder } from "@/lib/commerce";
import { errorResponse, json, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    return json(await trackOrder(user, id));
  } catch (err) {
    return errorResponse(err);
  }
}
