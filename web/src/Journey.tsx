import type { CSSProperties } from "react";
import type { Order } from "./api.ts";

/**
 * The street from the restaurant to the door, wider than its window. The rider waits outside until the food is ready.
 * Then the view follows the ride, which takes about as long as the delivery stage itself.
 */
export function Journey({ status }: { status: Order["status"] }) {
  const riding = status === "OUT_FOR_DELIVERY" || status === "DELIVERED";
  return (
    <div className={`journey${riding ? " riding" : ""}${status === "PREPARING" ? " cooking" : ""}`} aria-hidden="true">
      <div className="street">
        <img src="/art/street.webp" alt="" width="1760" height="560" />
        {[0, 1, 2].map((i) => <i key={i} className="steam" style={{ "--i": i } as CSSProperties} />)}
        <div className="ride"><img src="/art/rider.webp" alt="" width="440" height="440" /></div>
      </div>
    </div>
  );
}
