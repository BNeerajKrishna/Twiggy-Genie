/**
 * Plain English: the order-status simulator.
 * When an order is placed we write down, in advance, the times at which it
 * will be ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED (like a train
 * timetable). The current status is simply the latest step whose time has
 * passed. No background worker is needed, which suits serverless hosting.
 *
 * The timetable is compressed by ORDER_SIM_SPEED (default 10x) so a demo order
 * finishes in a few minutes instead of 40.
 */

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number] | "CANCELLED";

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted the order",
  PREPARING: "Food is being prepared",
  OUT_FOR_DELIVERY: "Rider is on the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function simSpeed(): number {
  const n = Number(process.env.ORDER_SIM_SPEED);
  return Number.isFinite(n) && n >= 1 && n <= 600 ? n : 10;
}

export interface OrderTimetable {
  placedAt: Date;
  acceptedAt: Date;
  preparingAt: Date;
  outForDeliveryAt: Date;
  deliveredAt: Date;
}

/**
 * Builds the timetable (in simulated minutes, divided by the speed factor):
 *   ACCEPTED at 1 min, PREPARING at 2 min, OUT_FOR_DELIVERY when the kitchen
 *   is done (prep time, at least 3 min), DELIVERED at the full ETA (prep + travel).
 */
export function buildTimetable(placedAt: Date, prepMinutes: number, travelMinutes: number, speed = simSpeed()): OrderTimetable {
  const at = (simMinutes: number) => new Date(placedAt.getTime() + (simMinutes * 60_000) / speed);
  const outForDelivery = Math.max(prepMinutes, 3);
  return {
    placedAt,
    acceptedAt: at(1),
    preparingAt: at(2),
    outForDeliveryAt: at(outForDelivery),
    deliveredAt: at(outForDelivery + Math.max(travelMinutes, 1)),
  };
}

export function currentStatus(t: OrderTimetable, cancelledAt: Date | null, now = new Date()): OrderStatus {
  if (cancelledAt) return "CANCELLED";
  if (now >= t.deliveredAt) return "DELIVERED";
  if (now >= t.outForDeliveryAt) return "OUT_FOR_DELIVERY";
  if (now >= t.preparingAt) return "PREPARING";
  if (now >= t.acceptedAt) return "ACCEPTED";
  return "PLACED";
}

/** Orders can be cancelled until the rider picks them up. */
export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}
