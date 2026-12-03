# sec-edgar API documentation

Official API documentation snapshots, where retrieval succeeded, are stored in `docs/`.
These files are the local API documentation source used to build the `sec-edgar-mcp` server and its [inventory](inventory/COVERAGE.md).

Retrieval checked: 2026-11-07

## Official sources

- [SEC EDGAR API documentation (SEC.gov blocks automated retrieval here)](https://www.sec.gov/edgar/sec-api-documentation)
- [SEC data API home](https://data.sec.gov/)
- [EDGAR full-text search UI](https://www.sec.gov/edgar/search/) — its JSON backend `https://efts.sec.gov/LATEST/search-index` is used by `edgar_full_text_search`. Not an officially documented API and outside the local snapshot; a polite live probe on 2026-12-02 was blocked by SEC's automated-tool 403 edge page, so its request/response shape is corroborated from the search UI behavior and third-party references only (recorded as `efts-public-interface` provenance with explicit uncertainty in the [inventory](inventory/COVERAGE.md)).

## Retrieved files

- [`docs/data-sec-api-home.html`](docs/data-sec-api-home.html)
