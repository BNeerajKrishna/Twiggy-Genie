/**
 * Plain English: Commerce API cart.
 *   GET    /api/cart                                  view the cart
 *   POST   /api/cart   {"dish_id": "D0001", "quantity": 1}  add a dish
 *   PATCH  /api/cart   {"dish_id": "D0001", "quantity": 2}  set quantity (0 removes)
 *   DELETE /api/cart                                  empty the cart
 */
import { z } from "zod";
import { addToCart, clearCart, updateCartItem, viewCart } from "@/lib/commerce";
import { errorResponse, json, parseBody, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const addSchema = z.object({ dish_id: z.string().min(1).max(20), quantity: z.coerce.number().int().min(1).max(20).default(1) });
const setSchema = z.object({ dish_id: z.string().min(1).max(20), quantity: z.coerce.number().int().min(0).max(20) });

export async function GET(req: Request) {
  try {
    return json(await viewCart(await requireUser(req)));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const { dish_id, quantity } = await parseBody(req, addSchema);
    return json(await addToCart(user, dish_id, quantity));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser(req);
    const { dish_id, quantity } = await parseBody(req, setSchema);
    return json(await updateCartItem(user, dish_id, quantity));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    return json(await clearCart(await requireUser(req)));
  } catch (err) {
    return errorResponse(err);
  }
}
