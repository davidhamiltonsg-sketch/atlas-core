# Superseded constitutions — the record

Atlas Core v1.2 (ratified 1 September 2026) is a **standalone** constitution. Its own
ratification note is explicit: *"This is the first version; there is no prior amendment
history to carry forward."*

That is a clean break, not a continuation of the v11.x lineage — and it means the modules
that tracked v11's amendment machinery (`lib/pending-amendment.ts`, `lib/redesign-budget.ts`)
no longer describe anything the app enforces. They are removed.

**Their content is preserved here rather than deleted.** One of them recorded a rule being
waived, and losing the account of a waived rule is the single thing a governance system must
never do. A reader in 2030 asking "was v11.1 adopted properly?" must still be able to find
the answer, and the answer must still be *no*.

---

## v11.1 was adopted by owner override of Article VI

**Ratified:** 19 August 2026, by explicit owner instruction.
**Article overridden:** VI.
**A compliant route existed:** No.

Two Article VI preconditions were unmet at adoption:

| Gate | Would have cleared |
|---|---|
| 30-day cooling-off | 17 September 2026 |
| 90-day redesign moratorium | 15 November 2026 |

The owner asked whether any route through the constitution permitted earlier adoption. There
was none:

- **The cooling-off has exactly one written exception** — "a legal or operational emergency
  makes delay unsafe". No such emergency existed. A portfolio sitting above a cap is remedied
  by pausing additions, which needs no amendment at all.
- **The 90-day limb has no documented-trigger escape.** Article VI's trigger language ("No
  full structural redesign more than once per calendar year without a documented trigger")
  attaches only to the calendar-year sentence. Reading it into the 90-day sentence would have
  manufactured a route the document did not grant.
- **The one exemption reaching both limbs** — "rule-mandated trims, migrations and the Bitcoin
  cycle-overlay's own adjustments" — genuinely covered the VWO → VFEM and US-SMH → UCITS-SMH
  migrations, the VWRA → FWRA core switch, and the paused VWRA additions. It did **not** reach
  the new DBMF sleeve or the discretionary target cuts, which were the substance of the
  amendment.

The owner may set aside their own rules. What a governance system must never do is quietly
relabel that as conformance, because the next reader then cannot tell the difference.

---

## What v11.2 – v11.4 did, and what v1.2 does with it

The last three v11 amendments were all about Article VI itself.

| | v11.4 (superseded) | v1.2 (in force) |
|---|---|---|
| Cooling-off | 7 days | **30 days** |
| Redesign moratorium | 7 days spacing | **90 days**, target-weight changes only |
| Redesign rate | 4 per **rolling** year | **1 per calendar year** |
| Ceiling on any waiting period | 7 days (`MAX_GOVERNANCE_PERIOD_DAYS`) | *none* |

v1.2 restores the long periods. That is a reversal, and it is deliberate: a standalone
ratification is not bound by the lineage it replaces.

Two v11.4 constructs are **deleted rather than carried forward**, and both deletions are
losses worth naming:

- **`MAX_GOVERNANCE_PERIOD_DAYS`** was v11.3's ceiling — "no governance waiting period may
  exceed 7 days". Under v1.2 both the cooling-off and the moratorium exceed it by design.
  Keeping it would have meant either a ceiling every period violates, or silently raising it
  to 90, which would assert a rule v1.2 does not contain.
- **The rolling-year redesign budget.** v11.4 chose a *rolling* window deliberately, because a
  calendar reset permits N redesigns in December and N more in January. v1.2 says calendar
  year. At a budget of one, the burst it guards against is two redesigns eight weeks apart —
  materially smaller than v11.4's eight, but it is a real weakening, and the document's
  reading governs.

---

## Known structural gap, carried forward unresolved

v11.4 recorded that **Article VI was not entrenched**: because the cooling-off applied to
allocation changes rather than to the amendment article itself, a waiting period could be
shortened with no waiting period and then used immediately. v11.2 and v11.3 both travelled
that path legitimately.

v1.2 §10 does not close this. The proposed fix, recorded then and still unimplemented: require
any amendment to the governance section to observe the **longer** of the outgoing and incoming
period, so a reduction can never take effect faster than the rule it replaces.

---

## Served documents

The v11.x constitution HTML in `public/downloads/` is **kept**. Those files are the served
record of what was in force at a given time, and a version number in one of those filenames
names the version the file *is* — which is correct, not stale.

Only the two artifacts that were never in force were removed: `v11.0-proposal` and
`v11.1-draft`.
