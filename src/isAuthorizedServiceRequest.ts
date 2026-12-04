import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

/**
 * Checks `Authorization: Bearer <token>` against every accepted token in
 * constant time. Both sides are hashed first so their lengths always match,
 * and every token is compared so timing does not reveal which one matched.
 */
export const isAuthorizedServiceRequest = (
  authorization: string | null,
  acceptedTokens: readonly string[]
): boolean => {
  if (!authorization || acceptedTokens.length === 0) return false;
  const match = /^Bearer (\S+)$/.exec(authorization.trim());
  if (!match) return false;
  const presented = digest(match[1]);
  let authorized = false;
  for (const token of acceptedTokens) {
    if (timingSafeEqual(presented, digest(token))) authorized = true;
  }
  return authorized;
};
