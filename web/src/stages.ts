import type { Order } from "./api.ts";

export const STAGES = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Preparing", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered" } as const;
/** The same stages, said to the person waiting. */
export const NOW: Record<Order["status"], string> = { PLACED: "Sent to the restaurant", ACCEPTED: "Order accepted", PREPARING: "Your food is cooking", OUT_FOR_DELIVERY: "On the way to you", DELIVERED: "Delivered", CANCELLED: "Cancelled" };
export const isFinished = (status: Order["status"]) => status === "DELIVERED" || status === "CANCELLED";
