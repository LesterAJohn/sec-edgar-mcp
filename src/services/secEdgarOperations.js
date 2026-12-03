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
//
// Statuses:
// - "implemented": a dedicated MCP tool calls this operation.
// - "excluded-pending-approval": documented operation intentionally not
//   implemented as a callable tool; requires explicit user approval and
//   remains visible in the coverage report.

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
    toolName: null,
    classification: "read-only",
    status: "excluded-pending-approval",
    provenance: "sec-api-documentation",
    uncertainty: "Bulk archive location transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "Nightly bulk ZIP of all companyfacts API JSON documents (multi-gigabyte). PENDING USER APPROVAL: not implemented as a callable MCP tool because the payload cannot be returned safely through an MCP response. edgar_bulk_data_info reports the documented download URL instead.",
    parameters: [],
    pagination: "Not applicable.",
    errors: ["403 missing/undeclared User-Agent", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js"]
  },
  {
    operationId: "downloadSubmissionsBulk",
    method: "GET",
    host: "www",
    path: "/Archives/edgar/daily-index/bulkdata/submissions.zip",
    toolName: null,
    classification: "read-only",
    status: "excluded-pending-approval",
    provenance: "sec-api-documentation",
    uncertainty: "Bulk archive location transcribed from the documented EDGAR data API set; the documentation page blocks automated retrieval.",
    description:
      "Nightly bulk ZIP of all submissions API JSON documents (multi-gigabyte). PENDING USER APPROVAL: not implemented as a callable MCP tool because the payload cannot be returned safely through an MCP response. edgar_bulk_data_info reports the documented download URL instead.",
    parameters: [],
    pagination: "Not applicable.",
    errors: ["403 missing/undeclared User-Agent", "429/503 fair-access throttling"],
    tests: ["tests/server.integration.test.js"]
  }
];

// Convenience/supporting tools that do not map 1:1 to a documented upstream
// operation. Listed so the inventory can prove they do not replace dedicated
// endpoint coverage.
export const SEC_EDGAR_SUPPORTING_TOOLS = [
  { toolName: "edgar_lookup_cik", kind: "convenience", backedBy: "getCompanyTickers" },
  { toolName: "edgar_bulk_data_info", kind: "informational", backedBy: null },
  { toolName: "edgar_user_agent_set", kind: "service-credential", backedBy: null },
  { toolName: "edgar_user_agent_get", kind: "service-credential", backedBy: null },
  { toolName: "edgar_user_agent_delete", kind: "service-credential", backedBy: null },
  { toolName: "service_connection_info", kind: "diagnostic", backedBy: null },
  { toolName: "service_scope_info", kind: "diagnostic", backedBy: null },
  { toolName: "service_list_endpoints", kind: "discovery", backedBy: null },
  { toolName: "service_health_check", kind: "diagnostic", backedBy: null },
  { toolName: "service_api_request", kind: "generic-read-only", backedBy: "all data.sec.gov / www.sec.gov GET endpoints" },
  { toolName: "service_query_suggestion", kind: "discovery", backedBy: null }
];

export function getImplementedOperations() {
  return SEC_EDGAR_OPERATIONS.filter((operation) => operation.status === "implemented");
}

export function getExcludedOperations() {
  return SEC_EDGAR_OPERATIONS.filter((operation) => operation.status !== "implemented");
}
