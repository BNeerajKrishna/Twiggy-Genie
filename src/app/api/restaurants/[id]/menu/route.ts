/** Plain English: Commerce API menu. GET /api/restaurants/R001/menu (only dishes safe for the signed-in user). */
import { getMenu } from "@/lib/commerce";
import { errorResponse, json, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    return json(await getMenu(user, id));
  } catch (err) {
    return errorResponse(err);
  }
}
