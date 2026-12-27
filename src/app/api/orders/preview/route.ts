/** Plain English: Commerce API preview. POST /api/orders/preview returns the preview and its confirmation id. */
import { previewOrder } from "@/lib/commerce";
import { errorResponse, json, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    return json(await previewOrder(await requireUser(req)));
  } catch (err) {
    return errorResponse(err);
  }
}
