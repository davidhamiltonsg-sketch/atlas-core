// Accounts that may not sign in. The account and its data stay in the database;
// remove an address from this list to restore access. Matching is case-insensitive.
const BLOCKED_EMAILS = new Set<string>(["dutszm@gmail.com"])

export function isBlockedEmail(email: string | null | undefined): boolean {
  return !!email && BLOCKED_EMAILS.has(email.trim().toLowerCase())
}
