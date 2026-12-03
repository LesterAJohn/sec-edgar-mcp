// Single source of truth for the SEC EDGAR API operation inventory.
//
// Consumed by:
// - SecEdgarClient.listKnownEndpoints()
// - MCP tool registration sanity tests
// - scripts/inventory-generate.js and scripts/inventory-check.js
//
// Provenance levels:
// - "local-snapshot": referenced by docs/data-sec-api-home.html or API-DOCS.md.
// - "sec-api-documentation": documented at
//   https://www.sec.gov/edgar/sec-api-documentation (the page blocks automated
//   retrieval; entries were transcribed from the well-established documented
//   endpoint set and must be re-verified manually against that page).
// - "sec-developer-resources": well-established supporting reference files
//   published under https://www.sec.gov/files/ and linked from
//   https://www.sec.gov/developer. Not covered by the local snapshot;
//   treated with explicit uncertainty.
// - "efts-public-interface": the JSON backend used by the official EDGAR
//   full-text search UI (https://www.sec.gov/edgar/search/). Outside the
//   local documentation snapshot and not published as an official API. A
//   polite live probe (single low-volume GET with a compliant declared
//   User-Agent) was attempted on 2026-12-02 from the build environment and
//   was blocked by SEC's edge with the "Undeclared Automated Tool" 403 page,
//   so the response shape could not be live-verified here. Parameter and
//   response shapes are corroborated from the search UI's network behavior
//   and independent third-party references (Elasticsearch-shaped JSON:
//   hits.total.{value,relation}, hits.hits[]._id, hits.hits[]._source with
//   adsh/ciks/display_names/form/root_forms/file_type/file_date/
//   period_ending and related fields). Treat every field as UNCERTAIN until
//   re-verified from a network the SEC edge accepts; the MCP tool returns
//   the upstream JSON verbatim and does not re-shape or invent fields.
//
// Statuses:
// - "implemented": a dedicated MCP tool calls this operation.
// - "excluded-pending-approval": documented operation intentionally not
//   implemented as a callable tool; requires explicit user approval and
//   remains visible in the coverage report. (None at present: the two
//   bulk-archive exclusions were explicitly approved for implementation by
//   the user on 2026-12-02 and are now implemented as out-of-band download
//   helper tools.)

export const SEC_EDGAR_API_VERSION = "data.sec.gov (unversioned, LATEST as of 2026-12-02)";

export const SEC_EDGAR_OPERATIONS = [
  {
    operationId: "getCompanySubmissions",
    method: "GET",
    host: "data",
    path: "/submissions/CIK{cik}.json",
    toolName: "edgar_company_submissions",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-api-documentation",
    uncertainty: "Endpoint shape transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "Each entity's current filing history, including at least one year (or 1,000) of the most recent filings, plus entity metadata such as name, tickers, exchanges and addresses.",
    parameters: [
      { name: "cik", in: "path", required: true, schema: "string|number (1-10 digits, zero-padded to 10)" }
    ],
    pagination:
      "Older filings are referenced by the `filings.files` array of additional JSON pages fetched with the same operation via `service_api_request` or `edgar_company_submissions` with `page`.",
    errors: ["400 invalid CIK", "403 missing/undeclared User-Agent", "404 unknown CIK", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "getCompanyConcept",
    method: "GET",
    host: "data",
    path: "/api/xbrl/companyconcept/CIK{cik}/{taxonomy}/{tag}.json",
    toolName: "edgar_company_concept",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-api-documentation",
    uncertainty: "Endpoint shape transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "All XBRL disclosures for a single company (CIK) and concept (taxonomy and tag), with a separate array of facts for each unit of measure.",
    parameters: [
      { name: "cik", in: "path", required: true, schema: "string|number (1-10 digits, zero-padded to 10)" },
      { name: "taxonomy", in: "path", required: true, schema: "string (e.g. us-gaap, ifrs-full, dei, srt)" },
      { name: "tag", in: "path", required: true, schema: "string (XBRL tag, e.g. AccountsPayableCurrent)" }
    ],
    pagination: "None (single JSON document).",
    errors: ["400 invalid parameters", "403 missing/undeclared User-Agent", "404 unknown CIK/taxonomy/tag", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "getCompanyFacts",
    method: "GET",
    host: "data",
    path: "/api/xbrl/companyfacts/CIK{cik}.json",
    toolName: "edgar_company_facts",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-api-documentation",
    uncertainty: "Endpoint shape transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description: "All company concepts (XBRL facts) for a single company (CIK) in one API call.",
    parameters: [
      { name: "cik", in: "path", required: true, schema: "string|number (1-10 digits, zero-padded to 10)" }
    ],
    pagination: "None (single, potentially large JSON document).",
    errors: ["400 invalid CIK", "403 missing/undeclared User-Agent", "404 unknown CIK", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "getXbrlFrames",
    method: "GET",
    host: "data",
    path: "/api/xbrl/frames/{taxonomy}/{tag}/{unit}/{period}.json",
    toolName: "edgar_xbrl_frames",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-api-documentation",
    uncertainty: "Endpoint shape transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "Aggregates one XBRL fact for each reporting entity that most closely fits the calendrical period requested (annual CY####, quarterly CY####Q#, instantaneous CY####Q#I).",
    parameters: [
      { name: "taxonomy", in: "path", required: true, schema: "string (e.g. us-gaap, ifrs-full, dei, srt)" },
      { name: "tag", in: "path", required: true, schema: "string (XBRL tag, e.g. AccountsPayableCurrent)" },
      { name: "unit", in: "path", required: true, schema: "string (e.g. USD, shares, USD-per-shares)" },
      { name: "period", in: "path", required: true, schema: "string matching CY#### | CY####Q# | CY####Q#I" }
    ],
    pagination: "None (single JSON document).",
    errors: ["400 invalid parameters", "403 missing/undeclared User-Agent", "404 unknown frame", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "getCompanyTickers",
    method: "GET",
    host: "www",
    path: "/files/company_tickers.json",
    toolName: "edgar_company_tickers",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-developer-resources",
    uncertainty: "Reference file not covered by the local snapshot; widely published SEC developer resource. Verify manually at https://www.sec.gov/developer.",
    description: "CIK, ticker and company-name reference data used to resolve tickers to CIK numbers.",
    parameters: [],
    pagination: "None (single JSON document).",
    errors: ["403 missing/undeclared User-Agent", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "getCompanyTickersExchange",
    method: "GET",
    host: "www",
    path: "/files/company_tickers_exchange.json",
    toolName: "edgar_company_tickers_exchange",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-developer-resources",
    uncertainty: "Reference file not covered by the local snapshot; widely published SEC developer resource. Verify manually at https://www.sec.gov/developer.",
    description: "CIK, company-name, ticker and exchange reference data in tabular fields/data form.",
    parameters: [],
    pagination: "None (single JSON document).",
    errors: ["403 missing/undeclared User-Agent", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "getCompanyTickersMf",
    method: "GET",
    host: "www",
    path: "/files/company_tickers_mf.json",
    toolName: "edgar_company_tickers_mf",
    classification: "read-only",
    status: "implemented",
    provenance: "sec-developer-resources",
    uncertainty: "Reference file not covered by the local snapshot; widely published SEC developer resource. Verify manually at https://www.sec.gov/developer.",
    description: "Mutual fund series/class ticker reference data (CIK, seriesId, classId, symbol).",
    parameters: [],
    pagination: "None (single JSON document).",
    errors: ["403 missing/undeclared User-Agent", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "downloadCompanyFactsBulk",
    method: "GET",
    host: "www",
    path: "/Archives/edgar/daily-index/xbrl/companyfacts.zip",
    toolName: "edgar_bulk_companyfacts_download",
    classification: "read-only upstream; local-disk write side effect (download mode)",
    status: "implemented",
    provenance: "sec-api-documentation",
    uncertainty: "Bulk archive location transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "Nightly bulk ZIP of all companyfacts API JSON documents (multi-gigabyte). Implemented as an out-of-band download helper (user-approved 2026-12-02): mode=metadata (default, read-only) returns resumable download metadata via HEAD (URL, Content-Length, ETag, Last-Modified, Accept-Ranges); mode=download (admin-gated) streams the archive to the operator-configured SEC_EDGAR_BULK_DOWNLOAD_DIR. Archive bytes are never returned through an MCP response.",
    parameters: [
      { name: "mode", in: "tool", required: false, schema: "enum: metadata|download (default metadata)" },
      { name: "targetFilename", in: "tool", required: false, schema: "string (plain .zip file name; no path separators; default companyfacts.zip)" },
      { name: "overwrite", in: "tool", required: false, schema: "boolean (default false; existing files are not replaced)" },
      { name: "authorizationKey", in: "tool", required: false, schema: "string (required for mode=download under key-based authorization)" }
    ],
    pagination: "Not applicable (single archive; resume interrupted out-of-band downloads with HTTP ranges, e.g. curl -C -).",
    errors: ["400 download dir unconfigured/invalid or bad parameters", "403 missing/undeclared User-Agent", "409 destination file exists without overwrite", "413 archive exceeds SEC_EDGAR_BULK_MAX_DOWNLOAD_BYTES", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "downloadSubmissionsBulk",
    method: "GET",
    host: "www",
    path: "/Archives/edgar/daily-index/bulkdata/submissions.zip",
    toolName: "edgar_bulk_submissions_download",
    classification: "read-only upstream; local-disk write side effect (download mode)",
    status: "implemented",
    provenance: "sec-api-documentation",
    uncertainty: "Bulk archive location transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "Nightly bulk ZIP of all submissions API JSON documents (multi-gigabyte). Implemented as an out-of-band download helper (user-approved 2026-12-02): mode=metadata (default, read-only) returns resumable download metadata via HEAD (URL, Content-Length, ETag, Last-Modified, Accept-Ranges); mode=download (admin-gated) streams the archive to the operator-configured SEC_EDGAR_BULK_DOWNLOAD_DIR. Archive bytes are never returned through an MCP response.",
    parameters: [
      { name: "mode", in: "tool", required: false, schema: "enum: metadata|download (default metadata)" },
      { name: "targetFilename", in: "tool", required: false, schema: "string (plain .zip file name; no path separators; default submissions.zip)" },
      { name: "overwrite", in: "tool", required: false, schema: "boolean (default false; existing files are not replaced)" },
      { name: "authorizationKey", in: "tool", required: false, schema: "string (required for mode=download under key-based authorization)" }
    ],
    pagination: "Not applicable (single archive; resume interrupted out-of-band downloads with HTTP ranges, e.g. curl -C -).",
    errors: ["400 download dir unconfigured/invalid or bad parameters", "403 missing/undeclared User-Agent", "409 destination file exists without overwrite", "413 archive exceeds SEC_EDGAR_BULK_MAX_DOWNLOAD_BYTES", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  },
  {
    operationId: "fullTextSearch",
    method: "GET",
    host: "efts",
    path: "/LATEST/search-index",
    toolName: "edgar_full_text_search",
    classification: "read-only",
    status: "implemented",
    provenance: "efts-public-interface",
    uncertainty:
      "Outside the local documentation snapshot and not an officially documented SEC API. Live verification from the build environment was attempted on 2026-12-02 (single polite GET with a compliant declared User-Agent) and blocked by SEC's automated-tool 403 page. Parameters (q, forms, ciks, startdt, enddt, dateRange, from, sort, entityName) and the Elasticsearch-shaped response (hits.total.{value,relation}, hits.hits[]._id as {accession}:{filename}, hits.hits[]._source incl. adsh/ciks/display_names/form/root_forms/file_type/file_date/period_ending) are corroborated from the official search UI's network behavior and third-party references only. All fields are UNCERTAIN until re-verified; the tool returns upstream JSON verbatim without inventing or re-shaping fields.",
    description:
      "EDGAR full-text search across filing documents (2001 and later): the JSON backend of https://www.sec.gov/edgar/search/. Phrase queries with form-type, CIK, date-range and entity filters; fixed page size of 100 hits with an upstream ceiling of ~10,000 results per query.",
    parameters: [
      { name: "q", in: "query", required: true, schema: "string (search text; wrap exact phrases in double quotes)" },
      { name: "forms", in: "query", required: false, schema: "string|string[] (comma-separated EDGAR form types, e.g. 10-K,8-K)" },
      { name: "ciks", in: "query", required: false, schema: "string|number|array (CIKs, zero-padded to 10 digits automatically)" },
      { name: "startdt", in: "query", required: false, schema: "string yyyy-mm-dd (malformed dates are silently ignored upstream)" },
      { name: "enddt", in: "query", required: false, schema: "string yyyy-mm-dd" },
      { name: "dateRange", in: "query", required: false, schema: "enum: custom|30d|1y|5y|10y (custom requires startdt+enddt; presets uncertain — prefer explicit dates)" },
      { name: "from", in: "query", required: false, schema: "integer 0-9900 (pagination offset; fixed page size 100)" },
      { name: "sort", in: "query", required: false, schema: "enum: asc|desc (by filing date; uncertain)" },
      { name: "entityName", in: "query", required: false, schema: "string (filer name filter; uncertain)" }
    ],
    pagination:
      "Fixed page size of 100 hits; paginate with `from` in steps of 100 up to 9,900. Upstream caps total results at ~10,000 (hits.total.relation='gte' signals truncation); split the date range into smaller windows to collect more.",
    errors: ["400 malformed query parameters", "403 missing/undeclared User-Agent or SEC automated-tool edge block", "429/503 fair-access throttling", "5xx for pre-2001 date windows (full-text coverage starts 2001)"],
    tests: ["tests/server.integration.test.js", "tests/sec-edgar-client.test.js"]
  }
];

// Convenience/supporting tools that do not map 1:1 to a documented upstream
// operation. Listed so the inventory can prove they do not replace dedicated
// endpoint coverage.
export const SEC_EDGAR_SUPPORTING_TOOLS = [
  { toolName: "edgar_lookup_cik", kind: "convenience", backedBy: "getCompanyTickers" },
  { toolName: "edgar_bulk_data_info", kind: "informational", backedBy: "downloadCompanyFactsBulk, downloadSubmissionsBulk (points to the dedicated download helper tools)" },
  { toolName: "edgar_user_agent_set", kind: "service-credential", backedBy: null },
  { toolName: "edgar_user_agent_get", kind: "service-credential", backedBy: null },
  { toolName: "edgar_user_agent_delete", kind: "service-credential", backedBy: null },
  { toolName: "service_connection_info", kind: "diagnostic", backedBy: null },
  { toolName: "service_scope_info", kind: "diagnostic", backedBy: null },
  { toolName: "service_list_endpoints", kind: "discovery", backedBy: null },
  { toolName: "service_health_check", kind: "diagnostic", backedBy: null },
  { toolName: "service_api_request", kind: "generic-read-only", backedBy: "all data.sec.gov / www.sec.gov / efts.sec.gov GET endpoints" },
  { toolName: "service_query_suggestion", kind: "discovery", backedBy: null }
];

export function getImplementedOperations() {
  return SEC_EDGAR_OPERATIONS.filter((operation) => operation.status === "implemented");
}

export function getExcludedOperations() {
  return SEC_EDGAR_OPERATIONS.filter((operation) => operation.status !== "implemented");
}
