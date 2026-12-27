/** Plain English: Commerce API cancel. POST /api/orders/TW-.../cancel (only before the rider picks it up). */
import { cancelOrder } from "@/lib/commerce";
import { errorResponse, json, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    return json(await cancelOrder(user, id));
  } catch (err) {
    return errorResponse(err);
  }
}
