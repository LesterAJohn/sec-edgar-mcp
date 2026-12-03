import assert from "node:assert/strict";
import test from "node:test";

import {
  SecEdgarClient,
  normalizeCik,
  assertPeriod,
  assertTag,
  assertTaxonomy,
  assertUnit,
  redactUserAgent,
  validateDeclaredUserAgent
} from "../src/services/secEdgar.js";

const UA = "Example Corp admin@example.com";

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const map = { "content-type": "application/json", ...headers };
        return map[String(name).toLowerCase()] ?? null;
      }
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    }
  };
}

function createClient(fetchImpl, overrides = {}) {
  return new SecEdgarClient({
    userAgent: UA,
    maxRequestsPerSecond: 10,
    retryBaseDelayMs: 1,
    fetchImpl,
    ...overrides
  });
}

test("normalizeCik pads and validates", () => {
  assert.equal(normalizeCik("320193"), "0000320193");
  assert.equal(normalizeCik(320193), "0000320193");
  assert.equal(normalizeCik("CIK0000320193"), "0000320193");
  assert.throws(() => normalizeCik("not-a-cik"), { status: 400 });
  assert.throws(() => normalizeCik("12345678901"), { status: 400 });
  assert.throws(() => normalizeCik(""), { status: 400 });
});

test("path parameter validators reject malformed values", () => {
  assert.equal(assertTaxonomy("us-gaap"), "us-gaap");
  assert.throws(() => assertTaxonomy("../etc"), { status: 400 });
  assert.equal(assertTag("AccountsPayableCurrent"), "AccountsPayableCurrent");
  assert.throws(() => assertTag("bad/tag"), { status: 400 });
  assert.equal(assertUnit("USD-per-shares"), "USD-per-shares");
  assert.throws(() => assertUnit("USD per shares"), { status: 400 });
  assert.equal(assertPeriod("CY2024"), "CY2024");
  assert.equal(assertPeriod("CY2024Q1"), "CY2024Q1");
  assert.equal(assertPeriod("CY2024Q4I"), "CY2024Q4I");
  assert.throws(() => assertPeriod("CY24Q1"), { status: 400 });
});

test("declared User-Agent is required and must contain contact info", () => {
  assert.equal(validateDeclaredUserAgent(UA), UA);
  assert.equal(validateDeclaredUserAgent("Bot https://example.com/contact"), "Bot https://example.com/contact");
  assert.throws(() => validateDeclaredUserAgent(""), { status: 400 });
  assert.throws(() => validateDeclaredUserAgent("anonymous-bot"), { status: 400 });
  assert.throws(() => validateDeclaredUserAgent("x".repeat(201) + "@example.com"), { status: 400 });
});

test("redactUserAgent masks email local parts", () => {
  assert.equal(redactUserAgent(UA), "Example Corp a***@example.com");
  assert.equal(redactUserAgent(""), "");
});

test("requests send the declared User-Agent and build documented URLs", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url: String(url), options });
    return jsonResponse({ ok: true });
  });

  await client.getCompanySubmissions({ cik: "320193" });
  await client.getCompanyConcept({ cik: 320193, taxonomy: "us-gaap", tag: "AccountsPayableCurrent" });
  await client.getCompanyFacts({ cik: "320193" });
  await client.getXbrlFrames({ taxonomy: "us-gaap", tag: "AccountsPayableCurrent", unit: "USD", period: "CY2019Q1I" });
  await client.getCompanyTickers();
  await client.getCompanyTickersExchange();
  await client.getCompanyTickersMf();

  assert.deepEqual(
    requests.map((request) => request.url),
    [
      "https://data.sec.gov/submissions/CIK0000320193.json",
      "https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/AccountsPayableCurrent.json",
      "https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json",
      "https://data.sec.gov/api/xbrl/frames/us-gaap/AccountsPayableCurrent/USD/CY2019Q1I.json",
      "https://www.sec.gov/files/company_tickers.json",
      "https://www.sec.gov/files/company_tickers_exchange.json",
      "https://www.sec.gov/files/company_tickers_mf.json"
    ]
  );
  for (const request of requests) {
    assert.equal(request.options.headers["User-Agent"], UA);
    assert.equal(request.options.method, "GET");
  }
});

test("per-call User-Agent override wins over the default", async () => {
  let seen;
  const client = createClient(async (url, options) => {
    seen = options.headers["User-Agent"];
    return jsonResponse({});
  });
  await client.getCompanyFacts({ cik: 1, userAgent: "Tenant Corp tenant@example.com" });
  assert.equal(seen, "Tenant Corp tenant@example.com");
});

test("requests fail fast without any declared User-Agent", async () => {
  const client = createClient(async () => jsonResponse({}), { userAgent: "" });
  await assert.rejects(client.getCompanyFacts({ cik: 1 }), { status: 400 });
});

test("mutating methods are rejected because the upstream is read-only", async () => {
  const client = createClient(async () => jsonResponse({}));
  await assert.rejects(client.request({ method: "POST", path: "/submissions/x" }), { status: 405 });
  await assert.rejects(client.request({ method: "DELETE", path: "/submissions/x" }), { status: 405 });
});

test("credential-style headers are stripped and hosts restricted to the allow-list", async () => {
  let seenHeaders;
  const client = createClient(async (url, options) => {
    seenHeaders = options.headers;
    return jsonResponse({});
  });
  await client.request({
    path: "/submissions/CIK0000320193.json",
    headers: { Authorization: "Bearer leak", Cookie: "nope", "X-Api-Key": "nope", "X-Custom": "fine" }
  });
  assert.equal(seenHeaders.Authorization, undefined);
  assert.equal(seenHeaders.Cookie, undefined);
  assert.equal(seenHeaders["X-Api-Key"], undefined);
  assert.equal(seenHeaders["X-Custom"], "fine");

  await assert.rejects(client.request({ host: "other", path: "/x" }), { status: 400 });
});

test("retries bounded retryable statuses with backoff then succeeds", async () => {
  let attempts = 0;
  const client = createClient(async () => {
    attempts += 1;
    if (attempts < 3) {
      return jsonResponse("slow down", { status: 429, headers: { "content-type": "text/plain", "retry-after": "0" } });
    }
    return jsonResponse({ fine: true });
  });

  const result = await client.getCompanyFacts({ cik: 1 });
  assert.equal(attempts, 3);
  assert.equal(result.data.fine, true);
});

test("non-retryable upstream errors propagate with status and bounded body", async () => {
  const client = createClient(async () => jsonResponse("Not Found", { status: 404, headers: { "content-type": "text/plain" } }));
  await assert.rejects(client.getCompanyFacts({ cik: 1 }), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.response, "Not Found");
    return true;
  });
});

test("retry budget is exhausted for persistent throttling", async () => {
  let attempts = 0;
  const client = createClient(async () => {
    attempts += 1;
    return jsonResponse("throttled", { status: 503, headers: { "content-type": "text/plain", "retry-after": "0" } });
  }, { maxRetries: 2 });

  await assert.rejects(client.getCompanyFacts({ cik: 1 }), { status: 503 });
  assert.equal(attempts, 3);
});

test("client-side rate limit keeps request rate at or below the configured cap", async () => {
  const timestamps = [];
  const client = createClient(async () => {
    timestamps.push(Date.now());
    return jsonResponse({});
  }, { maxRequestsPerSecond: 2 });

  await Promise.all([
    client.getCompanyFacts({ cik: 1 }),
    client.getCompanyFacts({ cik: 2 }),
    client.getCompanyFacts({ cik: 3 })
  ]);

  assert.equal(timestamps.length, 3);
  timestamps.sort((a, b) => a - b);
  assert.ok(timestamps[2] - timestamps[0] >= 900, `third request should wait ~1s, waited ${timestamps[2] - timestamps[0]}ms`);
});

test("rate limit cap rejects values above the SEC fair-access limit", () => {
  assert.throws(() => createClient(async () => jsonResponse({}), { maxRequestsPerSecond: 11 }));
  assert.throws(() => createClient(async () => jsonResponse({}), { maxRequestsPerSecond: 0 }));
});

test("lookupCik resolves exact ticker matches first", async () => {
  const client = createClient(async () =>
    jsonResponse({
      0: { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
      1: { cik_str: 6201, ticker: "AAL", title: "American Airlines Group Inc" },
      2: { cik_str: 1018724, ticker: "AMZN", title: "Amazon com Inc" }
    })
  );

  const exact = await client.lookupCik({ query: "aapl" });
  assert.equal(exact.matches[0].cik, "0000320193");

  const fuzzy = await client.lookupCik({ query: "A", limit: 2 });
  assert.equal(fuzzy.matches.length, 2);

  await assert.rejects(client.lookupCik({ query: "" }), { status: 400 });
});

test("submissions pagination accepts filings.files page names only", async () => {
  const urls = [];
  const client = createClient(async (url) => {
    urls.push(String(url));
    return jsonResponse({});
  });

  await client.getCompanySubmissions({ cik: 320193, page: "CIK0000320193-submissions-001.json" });
  assert.equal(urls[0], "https://data.sec.gov/submissions/CIK0000320193-submissions-001.json");

  await assert.rejects(
    client.getCompanySubmissions({ cik: 320193, page: "../../etc/passwd" }),
    { status: 400 }
  );
});

test("timeouts surface as 504 after bounded retries", async () => {
  let attempts = 0;
  const client = createClient(async (url, options) => {
    attempts += 1;
    return new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      });
    });
  }, { timeoutMs: 20, maxRetries: 1 });

  await assert.rejects(client.getCompanyFacts({ cik: 1 }), { status: 504 });
  assert.equal(attempts, 2);
});

test("getConnectionInfo and bulk info never disclose raw contact details beyond the preview", () => {
  const client = createClient(async () => jsonResponse({}));
  const info = client.getConnectionInfo();
  assert.equal(info.declaredUserAgentConfigured, true);
  assert.equal(info.declaredUserAgentPreview, "Example Corp a***@example.com");
  assert.equal(info.upstreamAuth, "none (public, read-only EDGAR data APIs)");

  const bulk = client.getBulkDataInfo();
  assert.equal(bulk.archives.length, 2);
  assert.ok(bulk.archives.every((archive) => archive.url.startsWith("https://www.sec.gov/")));
});

test("healthCheck probes the data.sec.gov landing page", async () => {
  const urls = [];
  const client = createClient(async (url) => {
    urls.push(String(url));
    return jsonResponse("<html></html>", { headers: { "content-type": "text/html" } });
  });

  const health = await client.healthCheck();
  assert.equal(urls[0], "https://data.sec.gov/");
  assert.equal(health.reachable, true);
  assert.equal(health.status, 200);
});

// --- EDGAR full-text search (efts.sec.gov) ---

test("fullTextSearch builds the efts search-index URL with validated filters", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url: new URL(String(url)), options });
    return jsonResponse({ hits: { total: { value: 1, relation: "eq" }, hits: [] } });
  });

  const result = await client.fullTextSearch({
    q: '"material weakness"',
    forms: ["10-k", "8-K"],
    ciks: 320193,
    startdt: "2024-01-01",
    enddt: "2024-12-31",
    from: 100,
    sort: "desc",
    entityName: "Apple"
  });

  const { url, options } = requests[0];
  assert.equal(url.host, "efts.sec.gov");
  assert.equal(url.pathname, "/LATEST/search-index");
  assert.equal(url.searchParams.get("q"), '"material weakness"');
  assert.equal(url.searchParams.get("forms"), "10-K,8-K");
  assert.equal(url.searchParams.get("ciks"), "0000320193");
  assert.equal(url.searchParams.get("startdt"), "2024-01-01");
  assert.equal(url.searchParams.get("enddt"), "2024-12-31");
  assert.equal(url.searchParams.get("from"), "100");
  assert.equal(url.searchParams.get("sort"), "desc");
  assert.equal(url.searchParams.get("entityName"), "Apple");
  assert.equal(options.headers["User-Agent"], UA);
  assert.equal(options.method, "GET");
  assert.equal(result.data.hits.total.value, 1);
});

test("fullTextSearch rejects malformed parameters before any upstream call", async () => {
  let called = 0;
  const client = createClient(async () => {
    called += 1;
    return jsonResponse({});
  });

  await assert.rejects(client.fullTextSearch({}), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "x".repeat(257) }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", startdt: "2024/01/01" }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", forms: ["bad form!"] }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", from: 10000 }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", from: -1 }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", sort: "newest" }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", dateRange: "custom" }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", dateRange: "2years" }), { status: 400 });
  await assert.rejects(client.fullTextSearch({ q: "ok", ciks: "not-a-cik" }), { status: 400 });
  assert.equal(called, 0, "validation failures must not reach the upstream");
});

test("fullTextSearch requires a declared User-Agent like every upstream call", async () => {
  const client = createClient(async () => jsonResponse({}), { userAgent: "" });
  await assert.rejects(client.fullTextSearch({ q: "ok" }), { status: 400 });
});

test("efts is part of the host allow-list for generic requests", async () => {
  const urls = [];
  const client = createClient(async (url) => {
    urls.push(String(url));
    return jsonResponse({});
  });
  await client.request({ host: "efts", path: "/LATEST/search-index", query: { q: "ok" } });
  assert.ok(urls[0].startsWith("https://efts.sec.gov/LATEST/search-index"));
});

// --- Bulk archive out-of-band download helpers ---

function headResponse(headers = {}) {
  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        const map = {
          "content-type": "application/zip",
          "content-length": "12884901888",
          "last-modified": "Wed, 02 Dec 2026 06:00:00 GMT",
          etag: '"abc123"',
          "accept-ranges": "bytes",
          ...headers
        };
        return map[String(name).toLowerCase()] ?? null;
      }
    },
    async text() {
      return "";
    }
  };
}

function zipResponse(chunks, { status = 200, contentLength } = {}) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const map = {
          "content-type": "application/zip",
          "content-length": String(contentLength ?? total),
          "last-modified": "Wed, 02 Dec 2026 06:00:00 GMT",
          etag: '"zip-etag"',
          "accept-ranges": "bytes"
        };
        return map[String(name).toLowerCase()] ?? null;
      }
    },
    body: chunks,
    async text() {
      return "";
    }
  };
}

test("getBulkArchiveMetadata returns resumable HEAD metadata without fetching the payload", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url: String(url), options });
    return headResponse();
  });

  const metadata = await client.getBulkArchiveMetadata({ archive: "companyfacts" });
  assert.equal(requests[0].url, "https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip");
  assert.equal(requests[0].options.method, "HEAD");
  assert.equal(metadata.url, "https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip");
  assert.equal(metadata.contentLength, "12884901888");
  assert.equal(metadata.etag, '"abc123"');
  assert.equal(metadata.lastModified, "Wed, 02 Dec 2026 06:00:00 GMT");
  assert.equal(metadata.acceptRanges, "bytes");
  assert.match(metadata.resumableDownloadExample, /curl -C -/);
  assert.match(metadata.diskSpaceWarning, /disk space/i);

  const submissions = await client.getBulkArchiveMetadata({ archive: "submissions" });
  assert.equal(submissions.url, "https://www.sec.gov/Archives/edgar/daily-index/bulkdata/submissions.zip");

  await assert.rejects(client.getBulkArchiveMetadata({ archive: "everything" }), { status: 400 });
});

test("downloadBulkArchive streams to the configured directory and reports a digest", async (t) => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const pathMod = await import("node:path");
  const { createHash } = await import("node:crypto");

  const dir = await fs.mkdtemp(pathMod.join(os.tmpdir(), "edgar-bulk-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const chunks = [Buffer.from("PK-archive-part-1-"), Buffer.from("part-2")];
  const client = createClient(async () => zipResponse(chunks), { bulkDownloadDir: dir });

  const result = await client.downloadBulkArchive({ archive: "submissions" });
  assert.equal(result.path, pathMod.join(dir, "submissions.zip"));
  assert.equal(result.bytesWritten, Buffer.concat(chunks).length);
  assert.equal(result.sha256, createHash("sha256").update(Buffer.concat(chunks)).digest("hex"));
  assert.equal(result.sideEffect, "local-disk-write");
  assert.equal(String(await fs.readFile(result.path)), "PK-archive-part-1-part-2");

  // Existing files are never silently replaced.
  await assert.rejects(client.downloadBulkArchive({ archive: "submissions" }), { status: 409 });
  const overwritten = await client.downloadBulkArchive({ archive: "submissions", overwrite: true });
  assert.equal(overwritten.bytesWritten, result.bytesWritten);
});

test("downloadBulkArchive is path-traversal-safe and requires an operator-configured directory", async (t) => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const pathMod = await import("node:path");

  const disabled = createClient(async () => zipResponse([Buffer.from("x")]));
  await assert.rejects(disabled.downloadBulkArchive({ archive: "companyfacts" }), { status: 400 });

  const dir = await fs.mkdtemp(pathMod.join(os.tmpdir(), "edgar-bulk-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const client = createClient(async () => zipResponse([Buffer.from("x")]), { bulkDownloadDir: dir });

  for (const targetFilename of ["../escape.zip", "nested/escape.zip", "..\\escape.zip", "no-extension", ".hidden.zip", "a..b.zip"]) {
    await assert.rejects(
      client.downloadBulkArchive({ archive: "companyfacts", targetFilename }),
      { status: 400 },
      `expected rejection for ${targetFilename}`
    );
  }

  const missingDir = createClient(async () => zipResponse([Buffer.from("x")]), {
    bulkDownloadDir: pathMod.join(dir, "does-not-exist")
  });
  await assert.rejects(missingDir.downloadBulkArchive({ archive: "companyfacts" }), { status: 400 });
});

test("downloadBulkArchive enforces the configured byte cap before and during streaming", async (t) => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const pathMod = await import("node:path");

  const dir = await fs.mkdtemp(pathMod.join(os.tmpdir(), "edgar-bulk-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // Declared Content-Length exceeds the cap: refused before writing.
  const declared = createClient(
    async () => zipResponse([Buffer.from("tiny")], { contentLength: 10_000 }),
    { bulkDownloadDir: dir, bulkMaxDownloadBytes: 100 }
  );
  await assert.rejects(declared.downloadBulkArchive({ archive: "companyfacts" }), { status: 413 });

  // Stream exceeds the cap mid-flight: aborted and partial file removed.
  const sneaky = createClient(
    async () => zipResponse([Buffer.alloc(80), Buffer.alloc(80)], { contentLength: 50 }),
    { bulkDownloadDir: dir, bulkMaxDownloadBytes: 100 }
  );
  await assert.rejects(sneaky.downloadBulkArchive({ archive: "companyfacts" }), { status: 413 });
  const leftovers = (await fs.readdir(dir)).filter((name) => name.includes("companyfacts"));
  assert.deepEqual(leftovers, [], "partial downloads must be cleaned up");
});

test("getBulkDataInfo references the dedicated download helper tools", () => {
  const client = createClient(async () => jsonResponse({}));
  const bulk = client.getBulkDataInfo();
  assert.equal(bulk.archives.length, 2);
  assert.deepEqual(
    bulk.archives.map((archive) => archive.tool).sort(),
    ["edgar_bulk_companyfacts_download", "edgar_bulk_submissions_download"]
  );
  assert.equal(bulk.downloadDirConfigured, false);
  assert.match(bulk.note, /mode=metadata/);
  assert.match(bulk.note, /mode=download/);
  assert.ok(!bulk.note.includes("PENDING USER APPROVAL"));
});
