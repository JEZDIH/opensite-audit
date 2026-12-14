/** Input rejected before any network activity (bad URL, disallowed destination...). */
export class ValidationError extends Error {
  override name = 'ValidationError';
}

/** A destination was blocked by the network policy (SSRF protection). */
export class BlockedDestinationError extends Error {
  override name = 'BlockedDestinationError';
}

/** A per-audit resource limit was reached (request budget, response size...). */
export class LimitExceededError extends Error {
  override name = 'LimitExceededError';
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message && !error.message.includes(cause.message)) {
      return `${error.message}: ${cause.message}`;
    }
    return error.message;
  }
  return String(error);
}
