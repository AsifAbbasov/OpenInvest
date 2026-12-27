// Map the machine-readable HTTP contract to stable presentation keys.
// Never display server-supplied prose or identifiers; status, code, completion,
// retry metadata and the actual financial request are unchanged.
export const fallbackErrorMessage = "The operation could not be completed. Please check your input and try again.";

const errorMessages = {
  BOOTSTRAP_INVALID_REQUEST: "Session restoration failed. Please retry.",
  BOOTSTRAP_ORIGIN_DENIED: "Forbidden",
  CORPORATE_ACTIONS_SOURCE_INVALID: "Corporate actions source returned unverifiable data",
  CORPORATE_ACTIONS_SOURCE_UNAVAILABLE: "Corporate actions source is unavailable",
  FORBIDDEN: "Forbidden",
  IDEMPOTENCY_CONFLICT: "Idempotency-Key is already bound to another request",
  IDEMPOTENCY_IN_FLIGHT: "Idempotency-Key is currently being processed",
  IDEMPOTENCY_REPLAY_UNAVAILABLE: "The previous response is unavailable. Check the result before retrying.",
  IMPORT_ADMISSION_EXHAUSTED: "Import admission is temporarily exhausted",
  IMPORT_CAPACITY_EXHAUSTED: "Import processing capacity is temporarily exhausted",
  INSUFFICIENT_POSITION_QUANTITY: "Transaction would make the position quantity negative",
  INTERNAL_ERROR: "Internal server error",
  INVALID_VERIFICATION: "Verification could not be completed. Request new instructions.",
  NOT_FOUND: "Resource not found",
  READ_CAPACITY_EXHAUSTED: "Portfolio projection capacity is temporarily exhausted",
  REPLAY_EPOCH_MISSING: "Portfolio replay state is temporarily unavailable",
  REPLAY_STATE_STALE: "Portfolio replay state is temporarily unavailable",
  RETROACTIVE_REPLAY_WINDOW_EXCEEDED: "Requested retroactive change is outside the active replay window",
  SERVICE_NOT_READY: "Service unavailable",
  SERVICE_UNAVAILABLE: "Service unavailable",
  SESSION_INVALID: "Session expired. Sign in again.",
  VALUATION_COMMAND_CANCELLED: "Valuation command cancelled",
  VALUATION_COMMAND_FENCED: "Valuation command fenced",
  VALUATION_REPLAY_EXPIRED: "Valuation replay expired",
} as const;

// The demo gateway has a fixed upstream deadline and emits this exact pair.
// Do not reinterpret arbitrary 504 responses or an unrecognized error code.
export function isGatewayTimeout(code: string, status: number): boolean {
  return status === 504 && code === "DEMO_UPSTREAM_TIMEOUT";
}

export function httpErrorMessage(code: string, status: number, path: string): string {
  if (isGatewayTimeout(code, status)) return "The request timed out. Its outcome could not be confirmed.";
  if (code === "UNAUTHORIZED") {
    return path === "/api/v1/auth/login" ? "Invalid email or password" : "Session expired. Sign in again.";
  }
  if (code === "VALIDATION_ERROR") {
    return path.includes("/import") ? "Check the CSV file and approved rows." : "Check the entered values and try again.";
  }
  if (code === "CONFLICT") return "The data has changed or conflicts with an existing record. Review it before retrying.";
  if (code === "RATE_LIMITED") return "Too many requests";
  if (Object.prototype.hasOwnProperty.call(errorMessages, code)) return errorMessages[code as keyof typeof errorMessages];
  // Status fallback is intentionally limited to HTTP semantics, not guesses
  // about a future or unfamiliar machine code.
  switch (status) {
    case 401: return "Authentication required";
    case 403: return "Forbidden";
    case 429: return "Too many requests";
    default: return fallbackErrorMessage;
  }
}
