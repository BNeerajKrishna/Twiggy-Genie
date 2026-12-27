/**
 * Plain English: one standard shape for "something went wrong".
 * Every rule that says "no" (closed restaurant, allergen, expired confirmation...)
 * throws an AppError with a short machine-readable code and a human message.
 * The MCP server and the web API both turn it into a clear error reply.
 */
export type ErrorCode =
  | "UNAUTHORIZED"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "RESTAURANT_CLOSED"
  | "UNSAFE_DISH"
  | "CART_CONFLICT"
  | "CART_EMPTY"
  | "QUANTITY_LIMIT"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "RECONFIRMATION_REQUIRED"
  | "CANNOT_CANCEL"
  | "INTERNAL_ERROR";

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  UNSAFE_DISH: 422,
  CART_CONFLICT: 409,
  CART_EMPTY: 409,
  QUANTITY_LIMIT: 400,
  CONFIRMATION_REQUIRED: 400,
  CONFIRMATION_INVALID: 400,
  CONFIRMATION_EXPIRED: 410,
  CONFIRMATION_USED: 409,
  CART_CHANGED: 409,
  RECONFIRMATION_REQUIRED: 428,
  CANNOT_CANCEL: 409,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = HTTP_STATUS[code];
    this.details = details;
  }

  toJSON() {
    return { error: { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) } };
  }
}

/** Turns any thrown value into an AppError (unknown errors become INTERNAL_ERROR, without leaking internals). */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  console.error("[unexpected error]", err);
  return new AppError("INTERNAL_ERROR", "Something went wrong on our side. Please try again.");
}
