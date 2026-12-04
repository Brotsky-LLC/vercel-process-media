/** Shorter tokens are treated as unset, so a weak value fails closed. */
export const SERVICE_TOKEN_MIN_LENGTH = 32;

/**
 * The tokens this deployment accepts: `INTERNAL_SERVICE_TOKEN`, plus
 * `INTERNAL_SERVICE_TOKEN_NEXT` while a rotation is in progress.
 * An empty list means the service is not configured and refuses every call.
 */
export const resolveServiceTokens = (
  env: Record<string, string | undefined>
): string[] =>
  [env.INTERNAL_SERVICE_TOKEN, env.INTERNAL_SERVICE_TOKEN_NEXT]
    .map((token) => token?.trim() ?? "")
    .filter((token) => token.length >= SERVICE_TOKEN_MIN_LENGTH);
