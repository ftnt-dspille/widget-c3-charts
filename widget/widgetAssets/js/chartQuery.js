"use strict";
// Pure payload-builder for the c3charts widget. Extracted from chartService.js
// so integration tests can import it under Node and exercise the SAME code
// the widget ships in the browser. Do not introduce Angular dependencies here.
//
// UMD: attaches to `window.c3chartsChartQuery` in the browser; `module.exports`
// in Node. chartService.js consumes the browser global.

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.c3chartsChartQuery = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  // Heuristic: matches the field-name conventions used by SOAR picklist
  // attributes. Kept in lockstep with edit.controller's groupable-field
  // selector, which gates groupby on these same patterns.
  var PICKLIST_PATTERNS = [
    "status", "priority", "severity", "type", "category",
    "classification", "state", "phase", "level",
    // Module-specific picklist names that don't fit the generic patterns
    // above. Add here when a new groupBy example surfaces a 500 from
    // /api/query because the `.itemValue` suffix wasn't applied.
    "reputation", "tlp",
  ];

  function isPicklistField(fieldName) {
    if (!fieldName) return false;
    var lower = String(fieldName).toLowerCase();
    return PICKLIST_PATTERNS.some(function (p) { return lower.indexOf(p) !== -1; });
  }

  function deepClone(o) {
    return o == null ? o : JSON.parse(JSON.stringify(o));
  }

  /**
   * Build the /api/query/<module> POST body that c3charts uses to fetch
   * aggregated data. `config` is the widget's saved configuration object;
   * `currentModule`/`currentRecordId` scope the query to records linked to a
   * specific record (view-panel mode) and are omitted on dashboards.
   *
   * Mirrors the shape SOAR's FilterQueryBuilder accepts; deviates from the
   * naive shape in three places that matter for the e2e tests:
   *   - empty/half-formed `customFilters.filters` rows are dropped (cs-conditional
   *     leaves them when the user toggles modes mid-edit),
   *   - picklist filter values get UUID-extracted from {@id|.uuid|.itemValue},
   *   - bare-relation picklist filters get `type:"object"` so SOAR doesn't
   *     silently mismatch on the related-attribute join.
   */
  function buildAggregationQuery(config, currentModule, currentRecordId) {
    var queryObject = deepClone(config.customFilters) || {};

    if (!queryObject.filters) queryObject.filters = [];

    queryObject.filters = queryObject.filters
      .filter(function (f) {
        if (!f || typeof f.field !== "string" || !f.field) return false;
        if (f.field.indexOf("null.") === 0 || f.field === "null") return false;
        if (f.value === null || f.value === undefined) return false;
        if (Array.isArray(f.value)) {
          var clean = f.value
            .map(function (v) {
              if (v && typeof v === "object") {
                if (typeof v.uuid === "string") return v.uuid;
                if (typeof v["@id"] === "string") {
                  var parts = v["@id"].split("/");
                  return parts[parts.length - 1];
                }
                if (typeof v.itemValue === "string") return v.itemValue;
              }
              return v;
            })
            .filter(function (v) { return v !== null && v !== undefined && v !== ""; });
          if (clean.length === 0) return false;
          f.value = clean;
        }
        return true;
      })
      .map(function (f) {
        if (f.field.indexOf(".") === -1 && isPicklistField(f.field)) {
          return Object.assign({}, f, { type: "object" });
        }
        return f;
      });

    queryObject.logic = queryObject.logic || "AND";

    if (Array.isArray(queryObject.sort)) {
      queryObject.sort = queryObject.sort.filter(function (s) {
        return s && typeof s === "object" && s.field && s.direction;
      });
      if (queryObject.sort.length === 0) delete queryObject.sort;
    } else {
      delete queryObject.sort;
    }

    if (currentModule && currentRecordId) {
      queryObject.filters.push({
        field: currentModule + ".uuid",
        operator: "in",
        value: [currentRecordId],
      });
    }

    queryObject.aggregates = [
      { operator: "count", field: "*", alias: "count" },
    ];

    var groupByField = config.groupByField;
    if (isPicklistField(groupByField)) {
      groupByField += ".itemValue";
      queryObject.aggregates.push({
        operator: "groupby", field: config.groupByField + ".color", alias: "color",
      });
      queryObject.aggregates.push({
        operator: "groupby", field: config.groupByField + ".orderIndex", alias: "orderIndex",
      });
      queryObject.sort = [{ field: config.groupByField + ".orderIndex", direction: "ASC" }];
    }

    queryObject.aggregates.push({
      operator: "groupby", field: groupByField, alias: "groupValue",
    });

    // Stacked / two-dimensional groupby. The second dimension becomes the
    // stack series in formatChartData; the primary `groupByField` stays as
    // the X-axis bucket. Picklist names get the same `.itemValue` suffix
    // as the primary so SOAR returns the human label.
    if (config.secondaryGroupByField) {
      var secondary = config.secondaryGroupByField;
      if (isPicklistField(secondary)) {
        secondary += ".itemValue";
      }
      queryObject.aggregates.push({
        operator: "groupby", field: secondary, alias: "seriesValue",
      });
    }

    return queryObject;
  }

  return {
    buildAggregationQuery: buildAggregationQuery,
    isPicklistField: isPicklistField,
  };
});
