# Changelog

## 0.2.0 — Full EDGAR coverage: full-text search + user-approved bulk-archive download helpers

Both previously `PENDING USER APPROVAL` coverage items were explicitly
approved by the user on 2026-12-02 and are now implemented. Required
callable coverage is **10/10 (100%) with zero pending exclusions**.

- **Out-of-band bulk-archive download helper tools** (user-approved):
  `edgar_bulk_companyfacts_download` and `edgar_bulk_submissions_download`
  for `GET /Archives/edgar/daily-index/xbrl/companyfacts.zip` and
  `GET /Archives/edgar/daily-index/bulkdata/submissions.zip`.
  `mode=metadata` (default, read-only) returns resumable download metadata
  via HEAD (URL, `Content-Length`, `ETag`, `Last-Modified`,
  `Accept-Ranges`, `curl -C -` resume example). `mode=download` is
  admin-gated (classification: read-only upstream with an explicit
  **local-disk write side effect**) and streams the archive into the
  operator-configured `SEC_EDGAR_BULK_DOWNLOAD_DIR` with path-traversal-safe
  file names, overwrite protection, SHA-256 digests, optional
  `SEC_EDGAR_BULK_MAX_DOWNLOAD_BYTES` enforcement, and partial-file cleanup.
  Multi-gigabyte payloads are never streamed through MCP responses.
  `edgar_bulk_data_info` now points to the new tools.
- **EDGAR full-text search tool** `edgar_full_text_search`
  (`GET efts.sec.gov/LATEST/search-index`, the JSON backend of the official
  search UI) with validated `q`/`forms`/`ciks`/`startdt`/`enddt`/
  `dateRange`/`from`/`sort`/`entityName` parameters, fixed-page-size
  pagination guidance, and the same fair-access User-Agent/throttle/retry
  handling. `efts.sec.gov` joins the host allow-list (including for
  `service_api_request` via `host=efts`). Inventoried with explicit
  `efts-public-interface` provenance: a polite live probe on 2026-12-02 was
  blocked by SEC's automated-tool 403 edge page, so the response shape is
  corroborated from the search UI behavior and third-party references only
  and is marked uncertain; upstream JSON is returned verbatim.
- New environment variables: `SEC_EDGAR_FTS_BASE_URL`,
  `SEC_EDGAR_BULK_DOWNLOAD_DIR`, `SEC_EDGAR_BULK_MAX_DOWNLOAD_BYTES`.
- Discovery updates: `service_list_endpoints` provenance, new
  `service_query_suggestion` operation types (`full_text_search`,
  `bulk_download`), examples, and safety checks.
- Tests: mocked-upstream coverage for full-text search validation/URL
  construction, bulk HEAD metadata, streamed downloads with digest/overwrite/
  traversal/byte-cap behavior, metadata-vs-download authorization gating,
  and updated inventory assertions (zero exclusions).

## 0.1.0 — Initial release

Service-specific MCP server for the SEC EDGAR data APIs, generated in
standalone (`new`) mode from the
[skeleton-mcp](https://github.com/LesterAJohn/skeleton-mcp) reference
architecture at source commit
`bfbf26a6939a3c3c387a34bd2461f1bb5d0b8eec` (the recorded provenance link;
this repository has no git-level relationship to the skeleton).

Added on top of the inherited skeleton architecture:

- SEC EDGAR service adapter ([src/services/secEdgar.js](src/services/secEdgar.js))
  with SEC fair-access enforcement: mandatory declared `User-Agent` with
  contact information, client-side throttling hard-capped at 10 requests per
  second, bounded retries with `Retry-After`-aware backoff, explicit
  timeouts, `data.sec.gov`/`www.sec.gov` host allow-listing,
  credential-header stripping, and read-only (GET/HEAD) method enforcement.
- Dedicated MCP tools for every documented callable EDGAR operation:
  `edgar_company_submissions`, `edgar_company_concept`,
  `edgar_company_facts`, `edgar_xbrl_frames`, `edgar_company_tickers`,
  `edgar_company_tickers_exchange`, `edgar_company_tickers_mf`; plus
  `edgar_lookup_cik` (convenience), `edgar_bulk_data_info` (informational),
  and the scoped fair-access User-Agent lifecycle tools
  `edgar_user_agent_set` / `edgar_user_agent_get` / `edgar_user_agent_delete`.
- Reproducible API inventory with provenance and explicit uncertainty:
  `npm run inventory:generate` / `npm run inventory:check`, source of record
  in [src/services/secEdgarOperations.js](src/services/secEdgarOperations.js),
  artifacts in [inventory/](inventory). Bulk ZIP archive downloads are
  excluded from callable tooling, PENDING USER APPROVAL.
- CI: inventory drift checking plus disposable-Postgres integration tests in
  GitHub Actions; version-controlled pre-push hook enabled via
  `npm run hooks:install`.
- Tests for the adapter, tool registrations, authorization gates, redaction,
  and inventory determinism/coverage.
- Fix (documented deviation from the skeleton source commit): the legacy
  config-table migration copy now coalesces NULL `updated_at` values to
  `NOW()`, preventing a NOT NULL violation surfaced by the opt-in Postgres
  integration test when legacy rows lack timestamps.

Inherited unchanged from the skeleton (see the skeleton repository for its
own changelog): dual stdio/HTTP transports, multi-provider OAuth2
introspection and scope authorization, Vault-backed multi-user token index
and token lifecycle tools, tenant/principal-scoped Postgres configuration,
LangGraph agent with Postgres checkpoints and scoped memories, A2A endpoint,
pg-boss durable task dispatch and revocable schedule grants, Vault Agent
runtime resolution, managed unseal startup ordering, and the app-only
external services compose mode.

`MCP_SERVER_NAME` is `sec-edgar-mcp`; native HTTP TLS defaults to disabled
(`MCP_HTTP_TLS_ENABLED=false`) with reverse-proxy termination recommended and
native TLS environment variables fully supported.
