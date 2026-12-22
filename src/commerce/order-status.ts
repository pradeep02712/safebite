export const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof STAGES)[number] | "CANCELLED";

/** Orders can be cancelled until the kitchen starts, which is when this stage begins. */
export const CANCELLABLE_STAGES = STAGES.indexOf("PREPARING");

export interface OrderClock {
  placed_at: Date;
  stage_seconds: number;
  cancelled_at: Date | null;
}

/**
 * The simulator: each stage lasts `stage_seconds`. Status is worked out from the clock instead of
 * being advanced by a background job, so a restart can neither lose nor freeze an order.
 */
export function orderStatus(order: OrderClock, now = new Date()): OrderStatus {
  if (order.cancelled_at) return "CANCELLED";
  const stage = Math.floor((now.getTime() - order.placed_at.getTime()) / (order.stage_seconds * 1000));
  return STAGES[Math.min(Math.max(stage, 0), STAGES.length - 1)]!;
}

/** When each stage reached so far began. */
export function orderTimeline(order: OrderClock, now = new Date()): { status: OrderStatus; at: string }[] {
  const end = order.cancelled_at ?? now;
  const reached = STAGES.map((status, i) => ({ status: status as OrderStatus, at: new Date(order.placed_at.getTime() + i * order.stage_seconds * 1000) })).filter(
    (s, i) => i === 0 || s.at <= end,
  );
  if (order.cancelled_at) reached.push({ status: "CANCELLED", at: order.cancelled_at });
  return reached.map((s) => ({ status: s.status, at: s.at.toISOString() }));
}
