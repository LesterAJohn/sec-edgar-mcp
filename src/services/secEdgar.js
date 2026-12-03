import { SEC_EDGAR_OPERATIONS, getImplementedOperations } from "./secEdgarOperations.js";

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_DATA_BASE_URL = "https://data.sec.gov";
const DEFAULT_WWW_BASE_URL = "https://www.sec.gov";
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
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRequestsPerSecond = DEFAULT_MAX_RPS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    fetchImpl
  } = {}) {
    this.defaultUserAgent = String(userAgent ?? "").trim();
    this.dataBaseUrl = String(dataBaseUrl ?? DEFAULT_DATA_BASE_URL).trim().replace(/\/+$/, "");
    this.wwwBaseUrl = String(wwwBaseUrl ?? DEFAULT_WWW_BASE_URL).trim().replace(/\/+$/, "");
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
      [this.dataBaseUrl, this.wwwBaseUrl].map((base) => new URL(base).host)
    );
    this._recentRequestTimes = [];
    this._throttleChain = Promise.resolve();
  }

  getConnectionInfo() {
    return {
      dataBaseUrl: this.dataBaseUrl,
      wwwBaseUrl: this.wwwBaseUrl,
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
      host: operation.host === "data" ? this.dataBaseUrl : this.wwwBaseUrl,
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

    const baseUrl = host === "www" ? this.wwwBaseUrl : host === "data" ? this.dataBaseUrl : null;
    if (!baseUrl) {
      throw badRequest("host must be either 'data' (data.sec.gov) or 'www' (www.sec.gov)");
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

  getBulkDataInfo() {
    return {
      note:
        "Bulk archives are multi-gigabyte nightly ZIP files. They are intentionally not downloadable through MCP tools (exclusion recorded as PENDING USER APPROVAL in the coverage report). Download them out-of-band with a declared User-Agent.",
      archives: SEC_EDGAR_OPERATIONS.filter((operation) => operation.status === "excluded-pending-approval").map(
        (operation) => ({
          operationId: operation.operationId,
          url: `${this.wwwBaseUrl}${operation.path}`,
          description: operation.description,
          provenance: operation.provenance
        })
      ),
      fairAccess: "Keep automated download traffic within SEC fair-access limits (https://www.sec.gov/developer)."
    };
  }
}

export { SEC_EDGAR_OPERATIONS, getImplementedOperations };
