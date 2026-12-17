import { createHash } from "node:crypto"

// Only the digest is stored, so a database leak does not hand out usable reset links.
export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}
