export class IdentityError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}
export function denied() {
  return new IdentityError(
    403,
    "ACCESS_DENIED",
    "Access to this workspace is unavailable.",
  );
}
export function requireFactor() {
  return new IdentityError(
    403,
    "SECOND_FACTOR_REQUIRED",
    "Verify a second factor to continue.",
  );
}
