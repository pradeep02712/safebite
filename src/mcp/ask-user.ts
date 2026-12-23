import { acceptedContent, inputRequired, inputResponse, type InputRequiredResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TotalNotConfirmed } from "../commerce/orders.ts";

const answerSchema = z.object({ agree: z.boolean().describe("Yes, place this order") });

/** Names the amount, so an answer about one total can never count for another. */
const keyFor = (total: number) => `agree_to_${total}`;

/** Asks the user, in their assistant's own window, to agree to the total. The assistant's model does not see or answer this. */
export function askForTotal({ cart, address, reasons }: TotalNotConfirmed): InputRequiredResult {
  const dishes = cart.items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
  return inputRequired({
    inputRequests: {
      [keyFor(cart.total)]: inputRequired.elicit({
        message: `Order ${dishes} from ${cart.restaurant!.name} to ${address}? ${reasons.join(" ").replaceAll("the user's", "your")} You would pay exactly ₹${cart.total}.`,
        requestedSchema: answerSchema,
      }),
    },
  });
}

/** What the user answered about this total, or undefined when they have not been asked yet. */
export function totalAnswer(responses: Record<string, unknown> | undefined, total: number): "agreed" | "refused" | undefined {
  if (inputResponse(responses, keyFor(total)).kind !== "elicit") return undefined;
  return acceptedContent(responses, keyFor(total), answerSchema)?.agree ? "agreed" : "refused";
}
