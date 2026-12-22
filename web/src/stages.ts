import type { Order } from "./api.ts";

export const STAGES = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Preparing", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered" } as const;
export const isFinished = (status: Order["status"]) => status === "DELIVERED" || status === "CANCELLED";
