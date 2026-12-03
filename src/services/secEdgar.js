import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import { SEC_EDGAR_OPERATIONS, getImplementedOperations } from "./secEdgarOperations.js";

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_DATA_BASE_URL = "https://data.sec.gov";
const DEFAULT_WWW_BASE_URL = "https://www.sec.gov";
const DEFAULT_FTS_BASE_URL = "https://efts.sec.gov";
// SEC fair-access guidance caps automated traffic at 10 requests/second;
// the default stays below the cap on purpose.
const SEC_FAIR_ACCESS_MAX_RPS = 10;
const DEFAULT_MAX_RPS = 5;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 10000;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const ALLOWED_METHODS = new Set(["GET", "HEAD"]);

const TAXONOMY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/i;
const TAG_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,255}$/;
const UNIT_PATTERN = /^[A-Za-z][A-Za-z0-9]*(-per-[A-Za-z][A-Za-z0-9]*)?$/;
const PERIOD_PATTERN = /^CY\d{4}(Q[1-4]I?)?$/;

// EDGAR full-text search (efts.sec.gov). Parameter set corroborated from the
// public search UI (https://www.sec.gov/edgar/search/) and third-party
// references; not an officially documented API. See secEdgarOperations.js.
const FTS_PATH = "/LATEST/search-index";
const FTS_MAX_QUERY_LENGTH = 256;
const FTS_MAX_ENTITY_NAME_LENGTH = 200;
const FTS_PAGE_SIZE = 100;
const FTS_MAX_FROM = 9900;
const FTS_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FTS_FORM_PATTERN = /^[A-Za-z0-9][A-Za-z0-9./-]{0,19}$/;
const FTS_DATE_RANGES = new Set(["custom", "30d", "1y", "5y", "10y"]);
const FTS_SORT_VALUES = new Set(["asc", "desc"]);

// Out-of-band bulk archives (nightly, multi-gigabyte ZIP files).
const BULK_ARCHIVES = Object.freeze({
  companyfacts: Object.freeze({
    operationId: "downloadCompanyFactsBulk",
    path: "/Archives/edgar/daily-index/xbrl/companyfacts.zip",
    defaultFilename: "companyfacts.zip"
  }),
  submissions: Object.freeze({
    operationId: "downloadSubmissionsBulk",
    path: "/Archives/edgar/daily-index/bulkdata/submissions.zip",
    defaultFilename: "submissions.zip"
  })
});
const BULK_FILENAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.zip$/;

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

export function normalizeCik(value) {
  const raw = String(value ?? "").trim().replace(/^CIK/i, "");
  if (!/^\d{1,10}$/.test(raw)) {
    throw badRequest("cik must be 1-10 digits (optionally prefixed with 'CIK')");
  }
  return raw.padStart(10, "0");
}

export function assertTaxonomy(value) {
  const taxonomy = String(value ?? "").trim();
  if (!TAXONOMY_PATTERN.test(taxonomy)) {
    throw badRequest("taxonomy must match a documented XBRL taxonomy identifier such as us-gaap, ifrs-full, dei or srt");
  }
  return taxonomy;
}

export function assertTag(value) {
  const tag = String(value ?? "").trim();
  if (!TAG_PATTERN.test(tag)) {
    throw badRequest("tag must be an XBRL tag such as AccountsPayableCurrent");
  }
  return tag;
}

export function assertUnit(value) {
  const unit = String(value ?? "").trim();
  if (!UNIT_PATTERN.test(unit)) {
    throw badRequest("unit must be an XBRL unit such as USD, shares or USD-per-shares");
  }
  return unit;
}

export function assertPeriod(value) {
  const period = String(value ?? "").trim();
  if (!PERIOD_PATTERN.test(period)) {
    throw badRequest("period must match CY#### (annual), CY####Q# (quarterly) or CY####Q#I (instantaneous)");
  }
  return period;
}

export function assertSearchQuery(value) {
  const query = String(value ?? "").trim();
  if (!query) {
    throw badRequest("q is required (search phrase; wrap exact phrases in double quotes)");
  }
  if (query.length > FTS_MAX_QUERY_LENGTH) {
    throw badRequest(`q must be at most ${FTS_MAX_QUERY_LENGTH} characters`);
  }
  return query;
}

export function assertSearchForms(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  const forms = list.map((item) => String(item ?? "").trim().toUpperCase()).filter(Boolean);
  if (forms.length === 0) {
    throw badRequest("forms must contain at least one form type, e.g. 10-K or 10-K,8-K");
  }
  for (const form of forms) {
    if (!FTS_FORM_PATTERN.test(form)) {
      throw badRequest(`forms entry '${form}' is not a valid EDGAR form type (expected e.g. 10-K, 8-K, S-1, 13F-HR)`);
    }
  }
  return forms.join(",");
}

export function assertSearchDate(value, name) {
  const date = String(value ?? "").trim();
  if (!FTS_DATE_PATTERN.test(date)) {
    throw badRequest(`${name} must be a yyyy-mm-dd date (malformed dates are silently ignored upstream)`);
  }
  return date;
}

export function assertSearchFrom(value) {
  const from = Number(value);
  if (!Number.isInteger(from) || from < 0 || from > FTS_MAX_FROM) {
    throw badRequest(
      `from must be an integer between 0 and ${FTS_MAX_FROM} (fixed page size ${FTS_PAGE_SIZE}; upstream caps results at ~10,000 hits — narrow the date range to collect more)`
    );
  }
  return from;
}

export function assertBulkArchive(value) {
  const archive = String(value ?? "").trim().toLowerCase();
  if (!Object.hasOwn(BULK_ARCHIVES, archive)) {
    throw badRequest(`archive must be one of: ${Object.keys(BULK_ARCHIVES).join(", ")}`);
  }
  return archive;
}

export function assertBulkTargetFilename(value, fallback) {
  const filename = String(value ?? "").trim() || fallback;
  if (!BULK_FILENAME_PATTERN.test(filename) || filename.includes("..")) {
    throw badRequest(
      "targetFilename must be a plain .zip file name (letters, digits, '.', '_', '-'; no path separators)"
    );
  }
  return filename;
}

export function validateDeclaredUserAgent(value) {
  const userAgent = String(value ?? "").trim();
  if (!userAgent) {
    throw badRequest(
      "A declared User-Agent with contact information is required by the SEC fair-access policy. " +
        "Set SEC_EDGAR_USER_AGENT (e.g. \"Example Corp admin@example.com\") or store a scoped value with edgar_user_agent_set."
    );
  }
  if (userAgent.length > 200) {
    throw badRequest("Declared User-Agent must be at most 200 characters");
  }
  if (!/@|https?:\/\//i.test(userAgent)) {
    throw badRequest(
      "Declared User-Agent must include contact information (an email address or URL), " +
        "e.g. \"Example Corp admin@example.com\" per SEC fair-access policy."
    );
  }
  return userAgent;
}

export function redactUserAgent(userAgent) {
  const value = String(userAgent ?? "");
  if (!value) return "";
  return value.replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*(@)/g, "$1***$2");
}

function parseResponseBody(contentType, text) {
  if (!text) return null;
  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(headerValue);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SecEdgarClient {
  constructor({
    userAgent = "",
    dataBaseUrl = DEFAULT_DATA_BASE_URL,
    wwwBaseUrl = DEFAULT_WWW_BASE_URL,
    ftsBaseUrl = DEFAULT_FTS_BASE_URL,
    bulkDownloadDir = "",
    bulkMaxDownloadBytes,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRequestsPerSecond = DEFAULT_MAX_RPS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    fetchImpl
  } = {}) {
    this.defaultUserAgent = String(userAgent ?? "").trim();
    this.dataBaseUrl = String(dataBaseUrl ?? DEFAULT_DATA_BASE_URL).trim().replace(/\/+$/, "");
    this.wwwBaseUrl = String(wwwBaseUrl ?? DEFAULT_WWW_BASE_URL).trim().replace(/\/+$/, "");
    this.ftsBaseUrl = String(ftsBaseUrl ?? DEFAULT_FTS_BASE_URL).trim().replace(/\/+$/, "");
    this.bulkDownloadDir = String(bulkDownloadDir ?? "").trim();
    const maxBulkBytes = Number(bulkMaxDownloadBytes);
    this.bulkMaxDownloadBytes =
      Number.isFinite(maxBulkBytes) && maxBulkBytes > 0 ? Math.floor(maxBulkBytes) : 0;
    this.timeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
    const rps = Number(maxRequestsPerSecond);
    if (!Number.isFinite(rps) || rps < 1 || rps > SEC_FAIR_ACCESS_MAX_RPS) {
      throw new Error(
        `SEC_EDGAR_MAX_REQUESTS_PER_SECOND must be between 1 and ${SEC_FAIR_ACCESS_MAX_RPS} (SEC fair-access cap)`
      );
    }
    this.maxRequestsPerSecond = Math.floor(rps);
    const retries = Number(maxRetries);
    this.maxRetries = Number.isInteger(retries) && retries >= 0 ? retries : DEFAULT_MAX_RETRIES;
    this.retryBaseDelayMs = Number(retryBaseDelayMs) > 0 ? Number(retryBaseDelayMs) : DEFAULT_RETRY_BASE_DELAY_MS;
    this.fetchImpl = fetchImpl ?? ((...args) => fetch(...args));
    this.allowedHosts = new Set(
      [this.dataBaseUrl, this.wwwBaseUrl, this.ftsBaseUrl].map((base) => new URL(base).host)
    );
    this._recentRequestTimes = [];
    this._throttleChain = Promise.resolve();
  }

  getConnectionInfo() {
    return {
      dataBaseUrl: this.dataBaseUrl,
      wwwBaseUrl: this.wwwBaseUrl,
      ftsBaseUrl: this.ftsBaseUrl,
      bulkDownloadDirConfigured: Boolean(this.bulkDownloadDir),
      bulkMaxDownloadBytes: this.bulkMaxDownloadBytes || null,
      timeoutMs: this.timeoutMs,
      maxRequestsPerSecond: this.maxRequestsPerSecond,
      maxRetries: this.maxRetries,
      upstreamAuth: "none (public, read-only EDGAR data APIs)",
      declaredUserAgentConfigured: Boolean(this.defaultUserAgent),
      declaredUserAgentPreview: redactUserAgent(this.defaultUserAgent),
      fairAccess: {
        policyUrl: "https://www.sec.gov/developer",
        maxRequestsPerSecondCap: SEC_FAIR_ACCESS_MAX_RPS
      }
    };
  }

  listKnownEndpoints() {
    return SEC_EDGAR_OPERATIONS.map((operation) => ({
      method: operation.method,
      host:
        operation.host === "data"
          ? this.dataBaseUrl
          : operation.host === "efts"
            ? this.ftsBaseUrl
            : this.wwwBaseUrl,
      path: operation.path,
      operationId: operation.operationId,
      tool: operation.toolName,
      status: operation.status,
      provenance: operation.provenance,
      description: operation.description
    }));
  }

  resolveUserAgent(override) {
    return validateDeclaredUserAgent(
      String(override ?? "").trim() || this.defaultUserAgent
    );
  }

  async _acquireRateLimitSlot() {
    const run = this._throttleChain.then(async () => {
      for (;;) {
        const now = Date.now();
        this._recentRequestTimes = this._recentRequestTimes.filter((time) => now - time < 1000);
        if (this._recentRequestTimes.length < this.maxRequestsPerSecond) {
          this._recentRequestTimes.push(now);
          return;
        }
        const waitMs = 1000 - (now - this._recentRequestTimes[0]);
        await sleep(Math.max(waitMs, 25));
      }
    });
    this._throttleChain = run.catch(() => {});
    return run;
  }

  async request({ method = "GET", host = "data", path = "/", query, headers = {}, userAgent } = {}) {
    const upperMethod = String(method).toUpperCase();
    if (!ALLOWED_METHODS.has(upperMethod)) {
      throw Object.assign(
        new Error("SEC EDGAR data APIs are public and read-only; only GET and HEAD requests are supported"),
        { status: 405 }
      );
    }

    const baseUrl =
      host === "www"
        ? this.wwwBaseUrl
        : host === "data"
          ? this.dataBaseUrl
          : host === "efts"
            ? this.ftsBaseUrl
            : null;
    if (!baseUrl) {
      throw badRequest("host must be 'data' (data.sec.gov), 'www' (www.sec.gov) or 'efts' (efts.sec.gov full-text search)");
    }

    const normalizedPath = String(path ?? "/").startsWith("/") ? String(path) : `/${path}`;
    const url = new URL(`${baseUrl}${normalizedPath}`);
    if (!this.allowedHosts.has(url.host)) {
      throw Object.assign(new Error(`Host ${url.host} is not in the SEC EDGAR allow-list`), { status: 403 });
    }
    if (query && typeof query === "object") {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        url.searchParams.set(key, String(value));
      }
    }

    const declaredUserAgent = this.resolveUserAgent(userAgent);
    const requestHeaders = {
      Accept: "application/json, text/plain, text/html",
      ...headers,
      "User-Agent": declaredUserAgent
    };
    // Never forward credential-style headers to the public upstream.
    for (const header of Object.keys(requestHeaders)) {
      if (["authorization", "cookie", "x-api-key"].includes(header.toLowerCase())) {
        delete requestHeaders[header];
      }
    }

    let lastError;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      await this._acquireRateLimitSlot();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(url, {
          method: upperMethod,
          headers: requestHeaders,
          redirect: "follow",
          signal: controller.signal
        });

        const text = upperMethod === "HEAD" ? "" : await response.text();
        const contentType = String(response.headers.get("content-type") ?? "");
        const parsed = parseResponseBody(contentType, text);

        if (!response.ok) {
          const error = new Error(
            `SEC EDGAR request failed: ${upperMethod} ${url.host}${url.pathname} -> ${response.status}`
          );
          error.status = response.status;
          error.response = typeof parsed === "string" ? parsed.slice(0, 2000) : parsed;
          if (RETRYABLE_STATUS.has(response.status) && attempt < this.maxRetries) {
            const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
            const backoffMs = Math.min(
              retryAfterMs ?? this.retryBaseDelayMs * 2 ** attempt,
              MAX_RETRY_DELAY_MS
            );
            lastError = error;
            await sleep(backoffMs);
            continue;
          }
          throw error;
        }

        return {
          method: upperMethod,
          url: url.toString(),
          status: response.status,
          contentType,
          headers: {
            contentLength: response.headers.get("content-length"),
            lastModified: response.headers.get("last-modified"),
            etag: response.headers.get("etag"),
            acceptRanges: response.headers.get("accept-ranges")
          },
          data: parsed
        };
      } catch (error) {
        if (error?.name === "AbortError") {
          const timeoutError = Object.assign(
            new Error(`SEC EDGAR request timed out after ${this.timeoutMs}ms: ${upperMethod} ${url.pathname}`),
            { status: 504 }
          );
          if (attempt < this.maxRetries) {
            lastError = timeoutError;
            await sleep(Math.min(this.retryBaseDelayMs * 2 ** attempt, MAX_RETRY_DELAY_MS));
            continue;
          }
          throw timeoutError;
        }
        if (error?.status !== undefined || attempt >= this.maxRetries) {
          throw error;
        }
        lastError = error;
        await sleep(Math.min(this.retryBaseDelayMs * 2 ** attempt, MAX_RETRY_DELAY_MS));
      } finally {
        clearTimeout(timeoutId);
      }
    }
    throw lastError ?? new Error("SEC EDGAR request failed");
  }

  async healthCheck(options = {}) {
    // data.sec.gov publishes no dedicated health endpoint; this is a
    // reachability probe of the documented API landing page.
    const result = await this.request({ method: "GET", host: "data", path: "/", ...options });
    return {
      reachable: true,
      probe: "GET data.sec.gov/ (landing-page reachability probe; no documented health endpoint exists)",
      status: result.status
    };
  }

  async getCompanySubmissions({ cik, page, userAgent } = {}) {
    if (page !== undefined && page !== null && page !== "") {
      const pageName = String(page).trim();
      if (!/^CIK\d{10}(-submissions-\d{3})?\.json$/.test(pageName)) {
        throw badRequest("page must be an additional-filings file name from filings.files, e.g. CIK0000320193-submissions-001.json");
      }
      return this.request({ host: "data", path: `/submissions/${pageName}`, userAgent });
    }
    const normalizedCik = normalizeCik(cik);
    return this.request({ host: "data", path: `/submissions/CIK${normalizedCik}.json`, userAgent });
  }

  async getCompanyConcept({ cik, taxonomy, tag, userAgent } = {}) {
    const normalizedCik = normalizeCik(cik);
    const safeTaxonomy = assertTaxonomy(taxonomy);
    const safeTag = assertTag(tag);
    return this.request({
      host: "data",
      path: `/api/xbrl/companyconcept/CIK${normalizedCik}/${safeTaxonomy}/${safeTag}.json`,
      userAgent
    });
  }

  async getCompanyFacts({ cik, userAgent } = {}) {
    const normalizedCik = normalizeCik(cik);
    return this.request({ host: "data", path: `/api/xbrl/companyfacts/CIK${normalizedCik}.json`, userAgent });
  }

  async getXbrlFrames({ taxonomy, tag, unit, period, userAgent } = {}) {
    const safeTaxonomy = assertTaxonomy(taxonomy);
    const safeTag = assertTag(tag);
    const safeUnit = assertUnit(unit);
    const safePeriod = assertPeriod(period);
    return this.request({
      host: "data",
      path: `/api/xbrl/frames/${safeTaxonomy}/${safeTag}/${safeUnit}/${safePeriod}.json`,
      userAgent
    });
  }

  async getCompanyTickers({ userAgent } = {}) {
    return this.request({ host: "www", path: "/files/company_tickers.json", userAgent });
  }

  async getCompanyTickersExchange({ userAgent } = {}) {
    return this.request({ host: "www", path: "/files/company_tickers_exchange.json", userAgent });
  }

  async getCompanyTickersMf({ userAgent } = {}) {
    return this.request({ host: "www", path: "/files/company_tickers_mf.json", userAgent });
  }

  async lookupCik({ query, limit = 10, userAgent } = {}) {
    const normalizedQuery = String(query ?? "").trim().toUpperCase();
    if (!normalizedQuery) {
      throw badRequest("query is required (ticker symbol or company-name fragment)");
    }
    const boundedLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);
    const tickers = await this.getCompanyTickers({ userAgent });
    const rows = Object.values(tickers.data ?? {});
    const matches = [];
    for (const row of rows) {
      const ticker = String(row?.ticker ?? "").toUpperCase();
      const title = String(row?.title ?? "").toUpperCase();
      if (ticker === normalizedQuery) {
        matches.unshift(row);
      } else if (ticker.startsWith(normalizedQuery) || title.includes(normalizedQuery)) {
        matches.push(row);
      }
      if (matches.length >= boundedLimit && matches[0]?.ticker?.toUpperCase() === normalizedQuery) break;
    }
    return {
      query: String(query).trim(),
      matches: matches.slice(0, boundedLimit).map((row) => ({
        cik: normalizeCik(row.cik_str ?? row.cik),
        ticker: row.ticker,
        title: row.title
      }))
    };
  }

  // EDGAR full-text search (efts.sec.gov /LATEST/search-index), the public
  // JSON interface behind https://www.sec.gov/edgar/search/. Response is
  // Elasticsearch-shaped (hits.total, hits.hits[]._source) and is returned
  // verbatim; the shape is corroborated but not officially documented — see
  // the fullTextSearch entry in secEdgarOperations.js for provenance.
  async fullTextSearch({
    q,
    forms,
    ciks,
    startdt,
    enddt,
    dateRange,
    from,
    sort,
    entityName,
    userAgent
  } = {}) {
    const query = { q: assertSearchQuery(q) };

    if (forms !== undefined && forms !== null && forms !== "") {
      query.forms = assertSearchForms(forms);
    }
    if (ciks !== undefined && ciks !== null && ciks !== "") {
      const list = Array.isArray(ciks) ? ciks : String(ciks).split(",");
      query.ciks = list.map((value) => normalizeCik(value)).join(",");
    }
    if (startdt !== undefined && startdt !== null && startdt !== "") {
      query.startdt = assertSearchDate(startdt, "startdt");
    }
    if (enddt !== undefined && enddt !== null && enddt !== "") {
      query.enddt = assertSearchDate(enddt, "enddt");
    }
    if (dateRange !== undefined && dateRange !== null && dateRange !== "") {
      const normalizedRange = String(dateRange).trim().toLowerCase();
      if (!FTS_DATE_RANGES.has(normalizedRange)) {
        throw badRequest(`dateRange must be one of: ${[...FTS_DATE_RANGES].join(", ")}`);
      }
      if (normalizedRange === "custom" && (!query.startdt || !query.enddt)) {
        throw badRequest("dateRange=custom requires both startdt and enddt (yyyy-mm-dd)");
      }
      query.dateRange = normalizedRange;
    }
    if (from !== undefined && from !== null && from !== "") {
      query.from = assertSearchFrom(from);
    }
    if (sort !== undefined && sort !== null && sort !== "") {
      const normalizedSort = String(sort).trim().toLowerCase();
      if (!FTS_SORT_VALUES.has(normalizedSort)) {
        throw badRequest("sort must be 'asc' or 'desc' (by filing date)");
      }
      query.sort = normalizedSort;
    }
    if (entityName !== undefined && entityName !== null && entityName !== "") {
      const name = String(entityName).trim();
      if (name.length > FTS_MAX_ENTITY_NAME_LENGTH) {
        throw badRequest(`entityName must be at most ${FTS_MAX_ENTITY_NAME_LENGTH} characters`);
      }
      query.entityName = name;
    }

    return this.request({ host: "efts", path: FTS_PATH, query, userAgent });
  }

  // Resumable out-of-band download metadata for a nightly bulk archive
  // (HEAD request only; the multi-gigabyte payload is never fetched).
  async getBulkArchiveMetadata({ archive, userAgent } = {}) {
    const key = assertBulkArchive(archive);
    const descriptor = BULK_ARCHIVES[key];
    const result = await this.request({ method: "HEAD", host: "www", path: descriptor.path, userAgent });
    const url = `${this.wwwBaseUrl}${descriptor.path}`;
    return {
      archive: key,
      operationId: descriptor.operationId,
      url,
      status: result.status,
      contentLength: result.headers?.contentLength ?? null,
      lastModified: result.headers?.lastModified ?? null,
      etag: result.headers?.etag ?? null,
      acceptRanges: result.headers?.acceptRanges ?? null,
      resumableDownloadExample: `curl -C - -o ${descriptor.defaultFilename} -H "User-Agent: <company contact@example.com>" ${url}`,
      diskSpaceWarning:
        "Multi-gigabyte nightly archive. Ensure tens of GB of free disk space and keep traffic within SEC fair-access limits before downloading.",
      downloadTool: {
        mode: "download",
        note: this.bulkDownloadDir
          ? "download mode writes to the operator-configured SEC_EDGAR_BULK_DOWNLOAD_DIR directory."
          : "download mode is disabled until SEC_EDGAR_BULK_DOWNLOAD_DIR is configured; use the resumable example above out-of-band."
      }
    };
  }

  // Download a nightly bulk archive to the operator-configured local
  // directory. Upstream operation is read-only; this method has an explicit
  // LOCAL-DISK WRITE side effect and never returns archive bytes to callers.
  async downloadBulkArchive({ archive, targetFilename, overwrite = false, userAgent } = {}) {
    const key = assertBulkArchive(archive);
    const descriptor = BULK_ARCHIVES[key];

    if (!this.bulkDownloadDir) {
      throw badRequest(
        "Bulk download mode is disabled: set SEC_EDGAR_BULK_DOWNLOAD_DIR to a validated local destination directory (multi-gigabyte archives; ensure sufficient free disk space), or use mode=metadata for out-of-band resumable downloads."
      );
    }

    const destinationDir = path.resolve(this.bulkDownloadDir);
    let dirStat;
    try {
      dirStat = await fsp.stat(destinationDir);
    } catch {
      throw badRequest(`SEC_EDGAR_BULK_DOWNLOAD_DIR does not exist or is not accessible: ${destinationDir}`);
    }
    if (!dirStat.isDirectory()) {
      throw badRequest(`SEC_EDGAR_BULK_DOWNLOAD_DIR is not a directory: ${destinationDir}`);
    }

    const filename = assertBulkTargetFilename(targetFilename, descriptor.defaultFilename);
    const destination = path.resolve(destinationDir, filename);
    if (destination !== path.join(destinationDir, filename) || path.dirname(destination) !== destinationDir) {
      throw badRequest("targetFilename escapes the configured download directory");
    }
    if (!overwrite && fs.existsSync(destination)) {
      throw Object.assign(
        new Error(`Destination file already exists: ${destination}. Pass overwrite=true to replace it.`),
        { status: 409 }
      );
    }

    const url = new URL(`${this.wwwBaseUrl}${descriptor.path}`);
    if (!this.allowedHosts.has(url.host)) {
      throw Object.assign(new Error(`Host ${url.host} is not in the SEC EDGAR allow-list`), { status: 403 });
    }
    const declaredUserAgent = this.resolveUserAgent(userAgent);

    await this._acquireRateLimitSlot();
    // The configured timeout applies only until response headers arrive; the
    // multi-gigabyte body transfer itself is not time-bounded. Downloads are
    // single-attempt (no automatic retries) — resume out-of-band if needed.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/zip, application/octet-stream", "User-Agent": declaredUserAgent },
        redirect: "follow",
        signal: controller.signal
      });
    } catch (error) {
      if (error?.name === "AbortError") {
        throw Object.assign(
          new Error(`SEC EDGAR bulk download timed out waiting for response headers after ${this.timeoutMs}ms`),
          { status: 504 }
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      const error = new Error(`SEC EDGAR bulk download failed: GET ${url.host}${url.pathname} -> ${response.status}`);
      error.status = response.status;
      throw error;
    }

    const contentLength = Number(response.headers.get("content-length"));
    if (
      this.bulkMaxDownloadBytes > 0 &&
      Number.isFinite(contentLength) &&
      contentLength > this.bulkMaxDownloadBytes
    ) {
      throw Object.assign(
        new Error(
          `Archive size ${contentLength} bytes exceeds SEC_EDGAR_BULK_MAX_DOWNLOAD_BYTES (${this.bulkMaxDownloadBytes})`
        ),
        { status: 413 }
      );
    }

    const body = response.body;
    if (!body) {
      throw new Error("SEC EDGAR bulk download returned no response body stream");
    }
    const source = typeof body.getReader === "function" ? Readable.fromWeb(body) : Readable.from(body);

    const partialPath = `${destination}.partial-${process.pid}`;
    const hash = createHash("sha256");
    let bytesWritten = 0;
    const maxBytes = this.bulkMaxDownloadBytes;
    const startedAt = Date.now();
    try {
      await pipeline(
        source,
        async function* enforceBounds(chunks) {
          for await (const chunk of chunks) {
            bytesWritten += chunk.length;
            if (maxBytes > 0 && bytesWritten > maxBytes) {
              throw Object.assign(
                new Error(`Download aborted: exceeded SEC_EDGAR_BULK_MAX_DOWNLOAD_BYTES (${maxBytes})`),
                { status: 413 }
              );
            }
            hash.update(chunk);
            yield chunk;
          }
        },
        fs.createWriteStream(partialPath, { flags: "w" })
      );
      await fsp.rename(partialPath, destination);
    } catch (error) {
      await fsp.rm(partialPath, { force: true }).catch(() => {});
      throw error;
    }

    return {
      archive: key,
      operationId: descriptor.operationId,
      url: url.toString(),
      status: response.status,
      path: destination,
      bytesWritten,
      sha256: hash.digest("hex"),
      contentLength: Number.isFinite(contentLength) ? contentLength : null,
      etag: response.headers.get("etag") ?? null,
      lastModified: response.headers.get("last-modified") ?? null,
      durationMs: Date.now() - startedAt,
      sideEffect: "local-disk-write",
      note: "Archive bytes were written to local disk only; they are never returned through the MCP response."
    };
  }

  getBulkDataInfo() {
    const bulkOperationIds = new Set(
      Object.values(BULK_ARCHIVES).map((descriptor) => descriptor.operationId)
    );
    return {
      note:
        "Bulk archives are multi-gigabyte nightly ZIP files handled out-of-band. Use the dedicated download helper tools in mode=metadata (read-only HEAD: URL, Content-Length, ETag, Last-Modified) for resumable out-of-band downloads, or mode=download (admin-gated; LOCAL-DISK WRITE side effect) to stream into the operator-configured SEC_EDGAR_BULK_DOWNLOAD_DIR. Archive bytes are never returned through MCP responses.",
      downloadDirConfigured: Boolean(this.bulkDownloadDir),
      archives: SEC_EDGAR_OPERATIONS.filter((operation) => bulkOperationIds.has(operation.operationId)).map(
        (operation) => ({
          operationId: operation.operationId,
          url: `${this.wwwBaseUrl}${operation.path}`,
          tool: operation.toolName,
          description: operation.description,
          provenance: operation.provenance
        })
      ),
      fairAccess: "Keep automated download traffic within SEC fair-access limits (https://www.sec.gov/developer)."
    };
  }
}

export { SEC_EDGAR_OPERATIONS, getImplementedOperations };
