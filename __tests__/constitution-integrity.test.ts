import fs from "node:fs"
import path from "node:path"
import { describe, it, expect } from "vitest"
import { canonicalise, parsePreservingNumbers, numberOf, isRawNumber } from "@/lib/ratified/canonical-json"
import { verifyIntegrity, hashedScope, sha256 } from "@/lib/ratified/integrity"

const DOC_PATH = path.join(process.cwd(), "constitution", "atlas-core-v1.3.json")
const RAW = fs.readFileSync(DOC_PATH, "utf8")

// The hash the Principal signed. If this constant ever has to change, a rule changed — that is
// the whole point of the check, and the change belongs in a commit of its own.
const RATIFIED_HASH = "a5d58bbdc39a6f4704c27382b6a05119b750a1f838d2ba9a6846e35529a3e291"

describe("§10.5 integrity check", () => {
  it("reproduces the ratified hash from the checked-in document", () => {
    const result = verifyIntegrity(RAW)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.sha256).toBe(RATIFIED_HASH)
      expect(result.version).toBe("1.3")
    }
  })

  it("fails when a rule-bearing value is edited without regenerating the hash", () => {
    // The exact failure §10.5 exists to catch: VWRA's target moved, hash untouched.
    const tampered = RAW.replace('"target": 0.66', '"target": 0.67')
    expect(tampered).not.toBe(RAW)

    const result = verifyIntegrity(tampered)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.expected).toBe(RATIFIED_HASH)
      expect(result.actual).not.toBe(RATIFIED_HASH)
      expect(result.reason).toContain("without its hash being regenerated")
    }
  })

  it("fails when the hash itself is edited to match a tampered document", () => {
    const result = verifyIntegrity(RAW.replace(RATIFIED_HASH, "0".repeat(64)))
    expect(result.ok).toBe(false)
  })

  it("still passes when only changelog prose changes — it is outside the hashed scope by rule", () => {
    const prose = RAW.replace('"type": "resolution_amendment"', '"type": "resolution-amendment"')
    expect(prose).not.toBe(RAW)
    expect(verifyIntegrity(prose).ok).toBe(true)
  })

  it("catches a version bump that was never logged — the gap the changelog exclusion leaves open", () => {
    const unlogged = RAW.replace('"document_version": "1.3"', '"document_version": "1.4"')
    expect(unlogged).not.toBe(RAW)

    const result = verifyIntegrity(unlogged)
    expect(result.ok).toBe(false)
    // document_version is inside the hashed scope, so the hash catches it first; either way
    // the document is refused, which is what §10.5 requires.
    if (!result.ok) expect(result.reason).toMatch(/hash being regenerated|changelog is out of step/)
  })

  it("rejects a document that is not parseable rather than throwing", () => {
    const result = verifyIntegrity("{ not json")
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain("not parseable")
  })
})

describe("canonical-json", () => {
  // A known-answer fixture, so a later refactor that still happens to match this one document
  // cannot silently change the serialisation's semantics.
  it("sorts keys at every level, emits no whitespace, and keeps number literals verbatim", () => {
    const src = `{
      "b": { "z": 1.0, "a": [ 2, 3.50, -1e-7 ] },
      "a": "x",
      "c": [ { "n": null, "m": true } ]
    }`
    expect(canonicalise(parsePreservingNumbers(src))).toBe('{"a":"x","b":{"a":[2,3.50,-1e-7],"z":1.0},"c":[{"m":true,"n":null}]}')
  })

  it("preserves the int-versus-float distinction that JSON.parse destroys", () => {
    // This is the property the whole approach rests on. JSON.parse maps both to 1.
    const preserved = parsePreservingNumbers('{"float":1.0,"int":1}') as Record<string, ReturnType<typeof parsePreservingNumbers>>
    expect(canonicalise(preserved)).toBe('{"float":1.0,"int":1}')
    expect(JSON.stringify(JSON.parse('{"float":1.0,"int":1}'))).toBe('{"float":1,"int":1}')

    expect(numberOf(preserved.float)).toBe(1)
    expect(isRawNumber(preserved.int)).toBe(true)
  })

  it("round-trips the ratified document's values as real numbers", () => {
    const doc = parsePreservingNumbers(RAW) as Record<string, Record<string, Record<string, ReturnType<typeof parsePreservingNumbers>>>>
    expect(numberOf(doc.targets.VWRA.target)).toBe(0.66)
    expect(numberOf(doc.targets.IBIT.target)).toBe(0.08)
  })

  it("hashes the same scope the rule defines — integrity_check and changelog excluded", () => {
    const doc = parsePreservingNumbers(RAW) as Record<string, ReturnType<typeof parsePreservingNumbers>>
    const scope = hashedScope(doc)
    expect(scope).not.toContain('"integrity_check"')
    expect(scope).not.toContain('"changelog"')
    expect(scope).toContain('"targets"')
    expect(sha256(scope)).toBe(RATIFIED_HASH)
  })

  it("hashes a scope that is pure ASCII, so escaping cannot be ambiguous", () => {
    const doc = parsePreservingNumbers(RAW) as Record<string, ReturnType<typeof parsePreservingNumbers>>
    expect(hashedScope(doc)).toMatch(/^[\x20-\x7E]*$/)
  })

  it("rejects malformed input instead of guessing", () => {
    expect(() => parsePreservingNumbers('{"a":1,}')).toThrow(/canonical-json/)
    expect(() => parsePreservingNumbers('{"a":1} trailing')).toThrow(/trailing content/)
    expect(() => parsePreservingNumbers('{"a":1,"a":2}')).toThrow(/duplicate key/)
  })
})
