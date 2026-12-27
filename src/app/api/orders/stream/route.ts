/**
 * Plain English: live order tracking (Server-Sent Events).
 * The browser opens GET /api/orders/stream?id=TW-... and keeps the connection
 * open. Every few seconds we check the order; whenever its status changes we
 * push the new status down the connection, and Genie shows it in the chat.
 * The stream ends when the order is delivered or cancelled. If the connection
 * drops (hosting time limit), the browser reconnects automatically.
 */
import { trackOrder } from "@/lib/commerce";
import { errorResponse, requireUser } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POLL_MS = 3000;
const MAX_STREAM_MS = 50_000;

export async function GET(req: Request) {
  let user;
  const orderId = new URL(req.url).searchParams.get("id") ?? undefined;
  try {
    user = await requireUser(req);
    await trackOrder(user, orderId); // fail fast (404) if the order doesn't exist
  } catch (err) {
    return errorResponse(err);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const started = Date.now();
      let lastStatus = "";
      let closed = false;
      req.signal.addEventListener("abort", () => {
        closed = true;
      });
      const send = (event: string, data: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        while (!closed && Date.now() - started < MAX_STREAM_MS) {
          const order = await trackOrder(user, orderId);
          if (order.status !== lastStatus) {
            lastStatus = order.status;
            send("status", order);
          }
          if (order.status === "DELIVERED" || order.status === "CANCELLED") {
            send("done", { order_id: order.order_id, status: order.status });
            break;
          }
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      } catch (err) {
        console.error("[order stream]", err);
        send("error", { message: "Tracking paused; it will reconnect." });
      } finally {
        if (!closed) controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
