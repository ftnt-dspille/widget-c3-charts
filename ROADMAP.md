# c3charts — Outstanding work

> **⚠ Mostly DONE / superseded — kept for history.** The items below landed in
> the connector-framework + framework-hardening passes; c3charts now ships from
> the framework repo. Treat this as a historical snapshot, not an open backlog.
> Active reference: the `c3charts` widget source in this dir + the framework repo.

Snapshot of follow-ups left after the connector-framework + d3-flagship landing
(MITRE heatmap, calendar heatmap, gauge, stacked, top-N).

**Update — landed in the framework hardening pass:**
- #4 (no-data race guard via loadGen token in view.controller),
- #5 (`defaultsByModule`/`defaultsForModule` on the gauge connector;
  edit.controller re-applies on relatedModule change),
- #8 (memory: `c3charts_connector_framework`),
- #9 (registry register/get/list/idempotency unit tests),
- #10 (gauge / pivotForStacked / top-N unit tests),
- #11 partial (DIAG-level e2e proves the registry is populated; the
  four demoMode render assertions are `.skip`'d pending the harness
  mount-sequence investigation),
- #12 / #13 (no code change needed — single-member classes already
  prevent cross-class swaps; index.js registration is already
  idempotent and now also self-installs synchronously when loaded
  out of order).

## Should-do before this is "done"

1. **MITRE filter pass-through** — `loadMitreData` aggregates on
   `mitre_techniques`, so chart-level `customFilters` (e.g. `severity=Critical`)
   currently don't narrow which alerts get counted. Fix: rewrite the count
   expression to filter on the linked `alerts.severity` (or pivot the query
   onto `alerts` and join up to techniques). Probe SOAR's filter syntax on
   counts of related records first.
2. **Verify `__selectFields` is honored** — calendar loader assumes the API
   trims response to just `dateField`. If SOAR ignores it, payload sizes
   grow proportionally to record count × attribute count. Probe + adjust
   (e.g. switch to projection via aggregates if `__selectFields` is
   advisory only).
3. **Calendar pagination** — `$limit=10000` covers most installs but a SOAR
   with >10k records/year will silently truncate the calendar. Either
   paginate (loop pages until response empty) or add an explicit
   "data truncated — last N records shown" banner when the limit is hit.
4. **No-data vs still-loading distinction** — when a d3 connector takes
   1–2s to fetch (mitre runs two joins), the existing spinner works, but
   the no-data path fires too aggressively if the loader returns an empty
   array before the late-arriving data shows up. Add a guard against
   premature "no data" rendering.

## Nice-to-haves for the framework

5. **Module-aware connector defaults** — gauge with `relatedModule=alerts`
   defaults `groupByField=ackSlaStatus`, but if the user picks
   `relatedModule=incidents` it should re-default to `state`/`phase`. Today
   defaults are static.
6. **More d3 connectors** — next two highest-impact, both fit the registry:
   - **Sankey: alerts → incidents → assets** (or alerts → MITRE technique
     → impacted asset). Reuse the d3-sankey ideas from the shipped
     `socOverviewSankey-2.1.1` widget; ~150 LOC.
   - **Incident timeline / Gantt** — one row per incident, bar from
     createDate to resDate, colored by phase. SOC-manager view.
7. **Showcase widget** — a separate widget that mounts ~6 connectors in a
   grid using demo data. Marketing / training tool; not part of c3charts.
8. **Memory entry for the connector registry** — explain the contract
   (`needs`, `defaults`, `loadData`, `demoFixture`) so future-you doesn't
   re-derive it. There's already a memory entry for `PICKLIST_PATTERNS`
   that the connector framework note should cross-reference.

## Test coverage gaps

9. **Unit tests for the connector registry** — register / get / list /
   idempotency. Trivially small; just need a jsdom-friendly env.
10. **Unit tests for the new chartService branches** — gauge formatter,
    `pivotForStacked`, top-N collapse. Currently only integration-tested
    via examples. Blocked on the pre-existing `window is not defined`
    unit-test failure (test env needs to switch to jsdom for chartQuery's
    UMD wrapper to load).
11. **Playwright e2e for new chart types** — open edit modal, pick
    gauge / stacked / mitre-heatmap / calendar-heatmap, save, assert the
    view renders without console errors. Mirrors the existing
    `c3charts-richtext-filter.spec.js` pattern.

## Minor / known quirks

12. View-time chart-type switcher (`allowedTypes`) only suggests within the
    same `class` (categorical / stacked / etc). Gauge / mitre-heatmap /
    calendar-heatmap each got their own single-member class so the switcher
    doesn't propose converting a heatmap into a pie. Could expand if there
    are reasonable cross-class swaps (e.g. calendar-heatmap ↔ bar by month).
13. `connectors/index.js` is script-tag-loaded twice (view.html and
    edit.html). Registry is idempotent so it's harmless — noted for
    cleanup if a build pipeline lands.
