// ─────────────────────────────────────────────────────────────────────────────
// Atlas Core Constitution §10.5 — the integrity check.
//
// The ratified document carries a machine-readable mirror of every rule, plus a SHA-256 hash
// over it. §10.5 is explicit about what a cockpit application must do with that hash:
//
//   "Recompute this hash from the JSON as actually loaded and compare against content_hash
//    before trusting the file. A mismatch is a hard stop: refuse to display targets or route
//    a contribution until a human reconciles the difference."
//
// So this module answers one question — does the checked-in document still hash to the value
// its own Principal signed? — and it answers it as a VALUE, never by throwing. A throw at
// module load would 500 every route including /login and the error boundary itself, which is
// a worse failure than the one being guarded and is much harder to diagnose. Callers gate on
// the result; see lib/ratified/load.ts for what each surface does with a failure.
//
// Note what the check does and does not cover. `integrity_check` and `changelog` are excluded
// from the hashed scope by the rule itself, so the changelog can be edited without breaking
// the hash. verifyIntegrity() adds one weak compensating assertion for that gap: the newest
// changelog entry must name the document's own version.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from "node:crypto"
import { canonicalise, parsePreservingNumbers, type RawJson } from "@/lib/ratified/canonical-json"

/** Keys the rule excludes from the hashed scope. */
export const UNHASHED_KEYS = ["integrity_check", "changelog"] as const

export type IntegrityResult =
  | { ok: true; sha256: string; version: string }
  | { ok: false; reason: string; expected: string | null; actual: string | null; version: string | null }

function asObject(v: RawJson): Record<string, RawJson> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !("__raw" in v)
    ? (v as Record<string, RawJson>)
    : null
}

function asString(v: RawJson | undefined): string | null {
  return typeof v === "string" ? v : null
}

/** The canonical serialisation §10.5 hashes: the document minus the two excluded keys. */
export function hashedScope(doc: Record<string, RawJson>): string {
  const scope: Record<string, RawJson> = {}
  for (const key of Object.keys(doc)) {
    if ((UNHASHED_KEYS as readonly string[]).includes(key)) continue
    scope[key] = doc[key]
  }
  return canonicalise(scope)
}

export function sha256(text: string): string {
  return crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex")
}

/**
 * Verifies a ratified constitution document supplied as RAW TEXT.
 *
 * Raw text, not a parsed object, and not negotiable: JSON.parse collapses the document's
 * explicit floats (1.0) into bare numbers, and the hash then cannot be reproduced from any
 * amount of downstream formatting. See the header of lib/ratified/canonical-json.ts.
 */
export function verifyIntegrity(rawText: string): IntegrityResult {
  let parsed: RawJson
  try {
    parsed = parsePreservingNumbers(rawText)
  } catch (err) {
    return {
      ok: false,
      reason: `document is not parseable: ${err instanceof Error ? err.message : String(err)}`,
      expected: null,
      actual: null,
      version: null,
    }
  }

  const doc = asObject(parsed)
  if (!doc) return { ok: false, reason: "document root is not an object", expected: null, actual: null, version: null }

  const version = asString(doc.document_version)
  const check = asObject(doc.integrity_check ?? null)
  const expected = check ? asString(check.content_hash) : null

  if (!expected) {
    return { ok: false, reason: "integrity_check.content_hash is missing", expected: null, actual: null, version }
  }

  const actual = sha256(hashedScope(doc))
  if (actual !== expected) {
    return {
      ok: false,
      reason:
        "the document was edited without its hash being regenerated — §10.5 requires a hard stop until a human reconciles the difference",
      expected,
      actual,
      version,
    }
  }

  if (!version) {
    return { ok: false, reason: "document_version is missing", expected, actual, version: null }
  }

  // The changelog sits outside the hashed scope, so it can be edited undetected. This does not
  // close that gap — nothing can, given the rule as written — but it does catch the most likely
  // accident: bumping document_version and forgetting to log it.
  //
  // Order-agnostic on purpose. The ratified document lists entries oldest-first (1.0, 1.1, 1.2);
  // assuming either end would make this check a hostage to a presentation choice the rule says
  // nothing about.
  const changelog = Array.isArray(doc.changelog) ? doc.changelog : []
  const logged = changelog.map((e) => asString(asObject(e)?.version)).filter((v): v is string => v !== null)
  if (!logged.includes(version)) {
    return {
      ok: false,
      reason: `changelog is out of step with the document: no entry for version ${version} (logged: ${logged.join(", ") || "none"})`,
      expected,
      actual,
      version,
    }
  }

  return { ok: true, sha256: actual, version }
}
