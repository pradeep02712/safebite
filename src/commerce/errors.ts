export type CommerceErrorCode =
  | "NOT_FOUND"
  | "INVALID_QUANTITY"
  | "RESTAURANT_CLOSED"
  | "NOT_ALLOWED"
  | "DIFFERENT_RESTAURANT"
  | "EMPTY_CART"
  | "CART_HAS_ISSUES"
  | "OVER_LIMIT"
  | "TOO_SLOW"
  | "INVALID_CONFIRMATION"
  | "CONFIRMATION_EXPIRED"
  | "CART_CHANGED"
  | "TOTAL_NOT_CONFIRMED"
  | "USER_DECLINED"
  | "CANNOT_CANCEL"
  | "NOT_IN_GROUP"
  | "GROUP_CLOSED"
  | "GROUP_FULL"
  | "NAME_TAKEN";

/** A rule said no. The message is written for the assistant or person who has to act on it. */
export class CommerceError extends Error {
  constructor(
    readonly code: CommerceErrorCode,
    message: string,
  ) {
    super(message);
  }
}
