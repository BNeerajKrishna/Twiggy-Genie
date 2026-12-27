/**
 * Plain English: Commerce API orders.
 *   GET  /api/orders                                     the user's recent orders
 *   POST /api/orders {"confirmation_id": "CNF-...", "user_reconfirmed_amount": false}  place an order
 */
import { z } from "zod";
import { listOrders, placeOrder } from "@/lib/commerce";
import { errorResponse, json, parseBody, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const placeSchema = z.object({
  confirmation_id: z.string().max(40).default(""),
  user_reconfirmed_amount: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    return json({ orders: await listOrders(await requireUser(req)) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = await parseBody(req, placeSchema);
    return json(await placeOrder(user, body.confirmation_id, body.user_reconfirmed_amount === true), 201);
  } catch (err) {
    return errorResponse(err);
  }
}
