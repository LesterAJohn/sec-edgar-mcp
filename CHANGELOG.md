# Changelog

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
