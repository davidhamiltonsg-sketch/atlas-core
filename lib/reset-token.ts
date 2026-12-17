import { createHash } from "node:crypto"

// Stored hashed, with a version prefix, so a database leak does not hand out usable reset
// links and a hashed row can never be matched as if it were a raw (legacy) token.
export const RESET_TOKEN_PREFIX = "h1:"

export function hashResetToken(token: string): string {
  return RESET_TOKEN_PREFIX + createHash("sha256").update(token).digest("hex")
}
