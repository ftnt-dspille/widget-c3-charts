# c3charts widget

Renders C3.js charts on FortiSOAR view-panel, list-view, dashboard, and reporting pages, in two modes:

1. **JSON field on a record** — point at a record's JSON-typed field (e.g. `alerts.aggregatedData`) and chart whatever c3-compatible spec lives inside. Use when the chart shape is computed upstream (a playbook, an integration response) and you just want to display it.
2. **Aggregate records from a module** — pick a module, pick a Group-By field, the widget runs a SOAR `/api/query` aggregation and charts the buckets. Use when you don't have the data shaped yet and want SOAR to count for you. On a view panel you can additionally scope this to "only records linked to the current record" — which is the original related-module behavior.

The aggregate path is the more involved one and is where most of the recent work happened.

## How to use it

### Adding the widget

The widget lives in **Choose Widget → Chart library** in:

- **View Panel templates** — Settings → Modules → pick the module → View Template (e.g. Alert View) → drag *C3 Charts* in. After dropping, the **Edit Chart** modal opens immediately. You can also click the pencil icon on an existing chart to reopen it.
- **List View templates** — Settings → Modules → pick the module → List View Template → drag *C3 Charts* in. There's no current record on a list view, so the *Only include records related to the current record* toggle is hidden — the chart aggregates across all records of whichever module you pick (same as Dashboard behavior).
- **Dashboards / Reports** — same widget, same modal; the only thing that changes is which options are available (see below).

If the modal doesn't open when you pick the widget, see *Troubleshooting* at the bottom.

### Mode 1: JSON field on a record

Use this when a record already has the chart spec stored as JSON (typically populated by a playbook).

1. Set **Title**.
2. Pick **Data Source → Use a JSON field on a record**.
3. **Module** — the module containing the record.
4. **Field Containing Chart Data** — must be a JSON-typed (object) field. Its value is passed straight to `c3.generate()`, so it needs to be a valid c3 spec (`data: { columns: [...] }` plus whatever else you want).
5. **Record Selection Filter** + **Take First Record When Sorted on Field** — only relevant on Dashboard/Reports where there's no current record. Use these to pick which record's JSON to read. On a view panel the current record is used automatically.
6. **Save**.

### Mode 2: Aggregate records from a module

Use this when you want SOAR to count/group records on the fly.

1. Set **Title**.
2. Pick **Data Source → Aggregate records from a module**.
3. **(View panel only)** Tick *Only include records related to the current record* if you want the chart to filter to records linked to whatever the user is viewing. Untick to chart across all records of the picked module — same behavior you'd get on a Dashboard.
4. **Module** — the module whose records get aggregated. With scope-to-current-record on, only modules actually related to the host record are listed.
5. **Chart Type** — pie, donut, bar, horizontal-bar, line.
6. **Group By Field** — picklists and booleans give the cleanest charts; lookup and text are also offered. Each unique value becomes one slice/bar. Picklists automatically use SOAR's color/order metadata so chart slice colors match the picklist.
7. **Filter Records** — optional `data-cs-conditional` filter to narrow the records that get aggregated (e.g. only alerts with `severity != Low`).
8. **Allow viewers to switch chart type** — adds a small chart-type selector above the rendered chart so users can flip between compatible types (pie ↔ donut, bar ↔ horizontal-bar) without re-querying.
9. **Save**.

### Examples tab

The **Examples** tab in the edit modal lists pre-built configurations sourced from `widgetAssets/js/exampleCatalog.js`. They're filtered to the module you're working in (or the module you've already picked). Click one to copy its config onto the form — switch back to *Configure* to tweak before saving.

To add your own examples, append entries to `exampleCatalog.js` with `{ title, description, appliesTo: ['<moduleType>'], config: { ... } }`. Anything in `config` is merged onto the live form via `applyExample()`.

### Behavior at view time

- The chart fetches data on initial render. The refresh icon (top-right) re-runs the query.
- "Showing X records grouped by Y — limited to records related to the current record" footer appears in aggregate mode so it's clear what scope is active.
- If the chart switcher is enabled, the user's selection is local to that view (not persisted into the saved config).

### Troubleshooting

- **Edit modal never appears** — usually means a controller dependency failed to resolve in real SOAR. Open the browser console and look for "Unknown provider". The most common cause is a `widgetAssets/*.js` factory not being script-tagged in `view.html` / `edit.html`. The harness lints for this (`harness-only-stub`) and shows the exact `<script>` tag to paste.
- **Chart loads with no data** — check the *Filter Records* section in the saved config for half-formed rows (`null.uuid`, empty values). The save handler scrubs these but pre-existing configs from older versions can still carry them; re-open and re-save the chart to clean up.
- **Picklist groupby shows uuids instead of labels** — the chart-service appends `.itemValue` automatically; if you see uuids you're probably hitting a mismatched/older `chartService.js`.

## Files

| Path | Role |
|---|---|
| `widget/info.json` | name/version metadata; controller names are derived from this |
| `widget/view.html` | renders the chart container (`<div id="c3Chart-{{config.correlationValue}}">`) and the loading / no-data / chart states |
| `widget/view.controller.js` | runtime — fetches data, calls chartService, hands the result to `c3.generate()` |
| `widget/edit.html` | edit-config modal: title, mode toggle, Data Source / Related Module / Group By / Chart Type / filters |
| `widget/edit.controller.js` | edit-config controller; loads modules + fields, validates, persists config |
| `widget/widgetAssets/js/chartService.js` | the only widget-local Angular service — `getRelatedModules`, `buildAggregationQuery`, `formatChartData`, `getFieldMetadata` |
| `widget/widgetAssets/js/*.css` | (none currently — c3 ships its own CSS) |

The widget targets Angular 1.8 / FortiSOAR's `cybersponse` module and is bundled by `~/.local/bin/package-widget-simp`.

## Runtime data flow (related-module mode)

1. `view.controller.js` mints a stable `correlationValue` if the saved config doesn't have one (so `bindto` matches the rendered `<div id="...">`).
2. `loadRelatedDataChart()` calls `chartService.buildAggregationQuery(config, currentModule, currentRecordId)`. The query body is:
   ```json
   {
     "logic": "AND",
     "filters": [{ "field": "<currentModule>.uuid", "operator": "in", "value": ["<uuid>"] }],
     "aggregates": [
       { "operator": "count",   "field": "*",                          "alias": "count" },
       { "operator": "groupby", "field": "<groupByField>[.itemValue]", "alias": "groupValue" }
     ]
   }
   ```
3. `$http.post('/api/query/<relatedModule>', ...)` returns hydra:member of `{count, groupValue, ...}` rows.
4. `chartService.formatChartData()` converts those rows into a c3 spec (`pie`/`donut`/`bar`/`line`).
5. `c3.generate(spec)` mounts SVG inside `#c3Chart-<correlationValue>`.

**Three SOAR query traps the widget must respect** — all enforced by the integration tests:
- `logic: "AND"` is required on the body, otherwise SOAR silently ignores the filter and returns the unfiltered baseline.
- Cross-module filter field is `<currentModule>.uuid` with the bare uuid. `<currentModule>.@id` with the IRI is rejected.
- Picklist `groupby` requires `.itemValue` suffix (and usually pairs with `.color` / `.orderIndex` for chart coloring).
- `sort` entries must be `{field, direction}` objects. A bare string (e.g. legacy default `sort: ['ASC']`) crashes SOAR's `FilterQueryBuilder` 400. `chartService` scrubs malformed sort entries before sending.

## Edit-config modal flow

1. `appModulesService.load()` populates `$scope.modules` (lightweight list).
2. `chartService.getRelatedModules(currentModule)` walks `modelMetadatasService.getMetadataByModuleType` for **forward** (current module's lookup-ish attributes) and **reverse** (other modules' attributes pointing back) relationships and resolves `$scope.relatedModules`.
3. On Related Module change → `populateFieldLists(relatedModule)` calls `Entity(relatedModule).loadFields()`.
4. After `loadFields()` resolves we **`$broadcast('conditional:fieldListChanged')`** inside a `$timeout(0)` — `data-cs-conditional` only re-buckets its dropdown on that event or a `resetField` change, and the latter fires before `loadFields()` resolves. Without the broadcast, the field dropdown stays empty until the user re-picks the module.
5. `groupableFields` is filtered to `picklist | lookup | text | boolean`.
6. Save validates `relatedModule + groupByField` and closes the modal.

## Adding a new chart type

Most chart types are one place to register, one place to render:

1. **Register** in `edit.controller.js`:
   ```js
   $scope.chartTypes = [
     { value: 'pie',    label: 'Pie Chart' },
     { value: 'donut',  label: 'Donut Chart' },
     { value: 'bar',    label: 'Bar Chart' },
     { value: 'line',   label: 'Line Chart' },
     { value: '<new>',  label: '<New> Chart' }, // ← add here
   ];
   ```
2. **Render** in `chartService.formatChartData()` — add a `case '<new>':` branch that fills in the c3-spec shape (`chartData.axis`, `chartData.<type>`, etc.). The `data.columns` shape is the same for any categorical chart; the per-type config (axis labels, label format, legend, etc.) lives in the switch.
3. **Constraints** — pie/donut want a categorical groupby; bar/line need a numeric or categorical x with a numeric y. If the new type has stricter requirements, add a hint or filter in `groupableFields`.

If the new type needs a *new aggregation pattern* (e.g. time-series with `groupby` on a date field), that goes in `chartService.buildAggregationQuery()` — keep the cross-module filter unchanged; only adjust `aggregates` and `sort`.

## Adding new chart-builder UX features

The chart edit modal is the highest-leverage place for UX work. Some ideas with file pointers:

- **Live preview** — render a small chart inside the modal as the user edits. Likely a child controller that calls `chartService` with the in-progress config and re-renders on `$watchCollection`.
- **Top-N + "Other" bucket** — fold low-count categories. Easiest in `formatChartData()` after columns are built; alternative is `__limit` on the aggregate.
- **Numeric aggregations** (sum/avg/min/max/median) — already supported by the SOAR API (see `soar_query_aggregates` memory note). Needs a "Aggregate operator" picklist in `edit.html` and a path through `buildAggregationQuery` for non-`count`.
- **Top-N sort** — second `sort` entry on `count desc` so pie slices come out in size order.
- **Schema-aware Group By guidance** — `groupableFields` currently includes free-text. Default to picklists/booleans, hide text behind an "advanced" toggle.
- **Save validation that mirrors SOAR** — run the actual aggregation in the background on save; surface a 4xx inline instead of letting it fail silently in the chart.

## Integration tests

`fortisoar-widget-harness/tests/integration/` runs against a real SOAR (skipped if `FORTISOAR_HOST` / `FORTISOAR_USERNAME` / `FORTISOAR_PASSWORD` are unset):

- `c3charts.integration.test.js` — full pipeline: metadata → relationship resolution → aggregation; covers string and picklist groupby; explicit regression for malformed sort.
- `c3charts.filter-shapes.integration.test.js` — sweeps `field × operator × value` permutations against a known-linked record pair; asserts `logic` is required and the canonical filter shape is `<m>.uuid in [uuid]`.

When adding new query patterns, add an integration test before the code change — the matrix-style harness will catch the silent-drop bugs that otherwise slip through.

## Background / memory cross-references

- `soar_query_filter_uuid` — the three SOAR `/api/query` traps (`logic`, uuid filter, sort shape)
- `soar_metadata_shape` — `attributes[]` vs `fields[]`; `attr.type` IS the related module name
- `soar_picklist_groupby` — `.itemValue` requirement
- `soar_query_aggregates` — supported operators + `__selectFields`/`__ignoreFields`
- `soar_cs_conditional_field_refresh` — broadcast `conditional:fieldListChanged` after async `loadFields()`
- `soar_module_attribute_registry` — harness-only; explains why the field dropdown values render under the dev harness

## Versioning

`info.json` drives `name` + `version`. The packager (`~/.local/bin/package-widget-simp`) rewrites the controller IDs to `<name><digits>Ctrl` for the published artifact; the source tree uses `<name><digits>DevCtrl` so the harness can mount it without colliding with an installed copy. Don't move `data-ng-controller` onto the `view.html` root — see `soar_widget_text_interpolation_stripped`.
