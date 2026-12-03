import assert from "node:assert/strict";
import test from "node:test";

import { createMcpServer } from "../src/mcp/server.js";
import { SEC_EDGAR_OPERATIONS, getImplementedOperations } from "../src/services/secEdgarOperations.js";

function setEnv(updates) {
  const previous = {};
  for (const [key, value] of Object.entries(updates)) {
    previous[key] = process.env[key];
    if (value === undefined || value === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }

  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };
}

function createServiceClientMock() {
  const calls = {
    submissions: [],
    concept: [],
    facts: [],
    frames: [],
    tickers: 0,
    request: [],
    lookup: [],
    fullTextSearch: [],
    bulkMetadata: [],
    bulkDownload: []
  };

  const client = {
    defaultUserAgent: "Example Corp admin@example.com",
    getConnectionInfo() {
      return {
        dataBaseUrl: "https://data.sec.gov",
        wwwBaseUrl: "https://www.sec.gov",
        upstreamAuth: "none (public, read-only EDGAR data APIs)",
        declaredUserAgentConfigured: true,
        declaredUserAgentPreview: "Example Corp a***@example.com"
      };
    },
    listKnownEndpoints() {
      return SEC_EDGAR_OPERATIONS.map((operation) => ({
        method: operation.method,
        path: operation.path,
        operationId: operation.operationId,
        tool: operation.toolName,
        status: operation.status
      }));
    },
    async healthCheck() {
      return { reachable: true, probe: "GET data.sec.gov/", status: 200 };
    },
    async getCompanySubmissions(args) {
      calls.submissions.push(args);
      return { status: 200, data: { cik: args.cik, filings: { recent: {} } } };
    },
    async getCompanyConcept(args) {
      calls.concept.push(args);
      return { status: 200, data: { tag: args.tag, units: {} } };
    },
    async getCompanyFacts(args) {
      calls.facts.push(args);
      return { status: 200, data: { cik: args.cik, facts: {} } };
    },
    async getXbrlFrames(args) {
      calls.frames.push(args);
      return { status: 200, data: { frame: args.period, data: [] } };
    },
    async getCompanyTickers() {
      calls.tickers += 1;
      return { status: 200, data: { 0: { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } } };
    },
    async getCompanyTickersExchange() {
      return { status: 200, data: { fields: ["cik", "name", "ticker", "exchange"], data: [] } };
    },
    async getCompanyTickersMf() {
      return { status: 200, data: { fields: ["cik", "seriesId", "classId", "symbol"], data: [] } };
    },
    async lookupCik(args) {
      calls.lookup.push(args);
      return { query: args.query, matches: [{ cik: "0000320193", ticker: "AAPL", title: "Apple Inc." }] };
    },
    getBulkDataInfo() {
      return {
        note: "Out-of-band bulk archives; use the dedicated download helper tools (mode=metadata / mode=download).",
        downloadDirConfigured: false,
        archives: [
          {
            operationId: "downloadCompanyFactsBulk",
            url: "https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip",
            tool: "edgar_bulk_companyfacts_download"
          },
          {
            operationId: "downloadSubmissionsBulk",
            url: "https://www.sec.gov/Archives/edgar/daily-index/bulkdata/submissions.zip",
            tool: "edgar_bulk_submissions_download"
          }
        ]
      };
    },
    async fullTextSearch(args) {
      calls.fullTextSearch.push(args);
      return {
        status: 200,
        url: "https://efts.sec.gov/LATEST/search-index",
        data: { hits: { total: { value: 1, relation: "eq" }, hits: [{ _id: "0000320193-24-000123:aapl-20240928.htm" }] } }
      };
    },
    async getBulkArchiveMetadata(args) {
      calls.bulkMetadata.push(args);
      return {
        archive: args.archive,
        url: `https://www.sec.gov/Archives/${args.archive}.zip`,
        status: 200,
        contentLength: "12884901888",
        etag: '"abc123"',
        lastModified: "Wed, 02 Dec 2026 06:00:00 GMT",
        acceptRanges: "bytes",
        resumableDownloadExample: "curl -C - ...",
        diskSpaceWarning: "Multi-gigabyte nightly archive."
      };
    },
    async downloadBulkArchive(args) {
      calls.bulkDownload.push(args);
      return {
        archive: args.archive,
        path: `/srv/edgar-bulk/${args.archive}.zip`,
        bytesWritten: 42,
        sha256: "deadbeef",
        sideEffect: "local-disk-write"
      };
    },
    async request(payload) {
      calls.request.push(payload);
      if (!["GET", "HEAD"].includes(payload.method)) {
        throw Object.assign(new Error("read-only"), { status: 405 });
      }
      return { status: 200, ...payload };
    }
  };

  return { client, calls };
}

function createConfigStoreMock(initial = {}) {
  const rows = new Map(Object.entries(initial));
  return {
    defaultScope: { tenantId: "default", principalType: "user", principalId: "default" },
    normalizeScope(scope = {}) {
      return {
        tenantId: scope.tenantId ?? "default",
        principalType: scope.accountId ? "account" : "user",
        principalId: scope.accountId ?? scope.userId ?? "default",
        userId: scope.accountId ? null : scope.userId ?? "default",
        accountId: scope.accountId ?? null
      };
    },
    async getConfig(key, scope = {}) {
      const mapKey = `${scope.tenantId ?? "default"}:${scope.principalId ?? "default"}:${key}`;
      if (!rows.has(mapKey)) return null;
      return { key, value: rows.get(mapKey), tenant_id: scope.tenantId ?? "default" };
    },
    async setConfig(key, value, scope = {}) {
      const mapKey = `${scope.tenantId ?? "default"}:${scope.principalId ?? "default"}:${key}`;
      rows.set(mapKey, value);
      return {
        key,
        value,
        tenant_id: scope.tenantId ?? "default",
        principal_type: scope.principalType ?? "user",
        principal_id: scope.principalId ?? "default",
        updated_at: "2026-11-08T00:00:00Z"
      };
    },
    async deleteConfig(key, scope = {}) {
      const mapKey = `${scope.tenantId ?? "default"}:${scope.principalId ?? "default"}:${key}`;
      return rows.delete(mapKey);
    },
    _rows: rows
  };
}

async function invokeTool(server, name, args = {}) {
  const registeredTools = server._registeredTools;
  assert.ok(registeredTools[name], `Expected tool ${name} to be registered`);
  const result = await registeredTools[name].handler(args);
  const payload = JSON.parse(result.content[0].text);
  return { result, payload };
}

function buildServer(overrides = {}) {
  const { client, calls } = createServiceClientMock();
  const configStore = createConfigStoreMock(overrides.configRows);
  const server = createMcpServer({
    name: "sec-edgar-mcp",
    version: "0.1.0",
    serviceClient: client,
    configStore
  });
  return { server, client, calls, configStore };
}

test("service_health_check returns reachability data", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server } = buildServer();
    const { payload } = await invokeTool(server, "service_health_check");

    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(payload.data.reachable, true);
  } finally {
    restoreEnv();
  }
});

test("every implemented EDGAR operation has a registered dedicated tool", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server } = buildServer();
    for (const operation of getImplementedOperations()) {
      assert.ok(
        server._registeredTools[operation.toolName],
        `Expected tool ${operation.toolName} for ${operation.method} ${operation.path}`
      );
    }
  } finally {
    restoreEnv();
  }
});

test("dedicated EDGAR read tools return upstream data", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server, calls } = buildServer();

    const submissions = await invokeTool(server, "edgar_company_submissions", { cik: "320193" });
    assert.equal(submissions.payload.ok, true);
    assert.equal(calls.submissions.length, 1);
    assert.equal(calls.submissions[0].cik, "320193");

    const concept = await invokeTool(server, "edgar_company_concept", {
      cik: 320193,
      taxonomy: "us-gaap",
      tag: "AccountsPayableCurrent"
    });
    assert.equal(concept.payload.ok, true);
    assert.equal(calls.concept[0].taxonomy, "us-gaap");

    const facts = await invokeTool(server, "edgar_company_facts", { cik: "0000320193" });
    assert.equal(facts.payload.ok, true);

    const frames = await invokeTool(server, "edgar_xbrl_frames", {
      taxonomy: "us-gaap",
      tag: "AccountsPayableCurrent",
      unit: "USD",
      period: "CY2024Q1I"
    });
    assert.equal(frames.payload.ok, true);
    assert.equal(calls.frames[0].period, "CY2024Q1I");

    const tickers = await invokeTool(server, "edgar_company_tickers");
    assert.equal(tickers.payload.ok, true);
    assert.equal(calls.tickers, 1);

    const lookup = await invokeTool(server, "edgar_lookup_cik", { query: "AAPL" });
    assert.equal(lookup.payload.ok, true);
    assert.equal(lookup.payload.data.matches[0].cik, "0000320193");

    const bulk = await invokeTool(server, "edgar_bulk_data_info");
    assert.equal(bulk.payload.ok, true);
    assert.equal(bulk.payload.data.archives.length, 2);
  } finally {
    restoreEnv();
  }
});

test("edgar_xbrl_frames rejects malformed periods at the schema boundary", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server } = buildServer();
    const schema = server._registeredTools.edgar_xbrl_frames.inputSchema;
    assert.equal(schema.safeParse({ taxonomy: "us-gaap", tag: "Assets", unit: "USD", period: "2024Q1" }).success, false);
    assert.equal(schema.safeParse({ taxonomy: "us-gaap", tag: "Assets", unit: "USD", period: "CY2024Q1I" }).success, true);
  } finally {
    restoreEnv();
  }
});

test("service_api_request stays read-only for the public EDGAR upstream", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server, calls } = buildServer();

    const read = await invokeTool(server, "service_api_request", {
      method: "GET",
      path: "/submissions/CIK0000320193.json"
    });
    assert.equal(read.payload.ok, true);
    assert.equal(calls.request.length, 1);

    const mutate = await invokeTool(server, "service_api_request", {
      method: "POST",
      path: "/submissions/CIK0000320193.json"
    });
    assert.equal(mutate.result.isError, true);
    assert.equal(mutate.payload.status, 405);
  } finally {
    restoreEnv();
  }
});

test("edgar_user_agent_set/delete require authorizationKey when admin key is configured", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server, configStore } = buildServer();

    const unauthorized = await invokeTool(server, "edgar_user_agent_set", {
      userAgent: "Example Corp admin@example.com"
    });
    assert.equal(unauthorized.result.isError, true);
    assert.equal(unauthorized.payload.status, 401);

    const authorized = await invokeTool(server, "edgar_user_agent_set", {
      userAgent: "Example Corp admin@example.com",
      authorizationKey: "super-secret"
    });
    assert.equal(authorized.payload.ok, true);
    assert.equal(configStore._rows.size, 1);
    assert.ok(!JSON.stringify(authorized.payload).includes("admin@example.com"),
      "set response must redact the contact address");

    const deleteUnauthorized = await invokeTool(server, "edgar_user_agent_delete", {});
    assert.equal(deleteUnauthorized.result.isError, true);
    assert.equal(deleteUnauthorized.payload.status, 401);

    const deleted = await invokeTool(server, "edgar_user_agent_delete", {
      authorizationKey: "super-secret"
    });
    assert.equal(deleted.payload.data.deleted, true);
    assert.equal(configStore._rows.size, 0);
  } finally {
    restoreEnv();
  }
});

test("edgar_user_agent_set rejects values without contact information", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server } = buildServer();
    const { result, payload } = await invokeTool(server, "edgar_user_agent_set", {
      userAgent: "just-a-bot",
      authorizationKey: "super-secret"
    });
    assert.equal(result.isError, true);
    assert.equal(payload.status, 400);
  } finally {
    restoreEnv();
  }
});

test("edgar_user_agent_get redacts contact details by default and gates disclosure", async () => {
  const restoreEnv = setEnv({
    MCP_ADMIN_AUTH_KEY: "super-secret",
    MCP_ALLOW_SENSITIVE_OUTPUT: "false"
  });

  try {
    const { server } = buildServer();

    const redacted = await invokeTool(server, "edgar_user_agent_get", {});
    assert.equal(redacted.payload.ok, true);
    assert.equal(redacted.payload.data.configured, true);
    assert.equal(redacted.payload.data.userAgent, undefined);
    assert.ok(!JSON.stringify(redacted.payload).includes("admin@example.com"));

    const unauthorizedDisclosure = await invokeTool(server, "edgar_user_agent_get", {
      includeSensitive: true
    });
    assert.equal(unauthorizedDisclosure.result.isError, true);

    const authorizedButDisabled = await invokeTool(server, "edgar_user_agent_get", {
      includeSensitive: true,
      authorizationKey: "super-secret"
    });
    assert.equal(authorizedButDisabled.payload.ok, true);
    assert.equal(authorizedButDisabled.payload.data.userAgent, undefined,
      "raw value stays hidden while MCP_ALLOW_SENSITIVE_OUTPUT=false");
  } finally {
    restoreEnv();
  }
});

test("scoped User-Agent override is passed to upstream calls", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server, calls, configStore } = buildServer();
    await configStore.setConfig("edgar.userAgent", "Scoped Corp scoped@example.com", {
      tenantId: "default",
      principalType: "user",
      principalId: "default"
    });

    await invokeTool(server, "edgar_company_submissions", { cik: "320193" });
    assert.equal(calls.submissions[0].userAgent, "Scoped Corp scoped@example.com");
  } finally {
    restoreEnv();
  }
});

test("service_query_suggestion returns tool schemas and recommended flow", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server } = buildServer();

    const { payload } = await invokeTool(server, "service_query_suggestion", {
      intent: "discover available endpoints and read apple filing history",
      method: "get",
      path: "/submissions/CIK0000320193.json"
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(Array.isArray(payload.data.recommendedOrder), true);
    assert.equal(Array.isArray(payload.data.toolSchemas), true);
    assert.equal(payload.data.summary.operationIsMutating, false);

    const recommendedTools = payload.data.recommendedOrder.map((item) => item.tool);
    assert.ok(recommendedTools.includes("service_connection_info"));
    assert.ok(recommendedTools.includes("service_health_check"));
    assert.ok(recommendedTools.includes("service_list_endpoints"));
    assert.ok(recommendedTools.includes("edgar_company_submissions"));

    const schemaTools = payload.data.toolSchemas.map((item) => item.name);
    for (const toolName of [
      "service_connection_info",
      "service_scope_info",
      "service_list_endpoints",
      "service_health_check",
      "edgar_company_submissions",
      "edgar_company_concept",
      "edgar_company_facts",
      "edgar_xbrl_frames",
      "edgar_company_tickers",
      "edgar_company_tickers_exchange",
      "edgar_company_tickers_mf",
      "edgar_lookup_cik",
      "edgar_bulk_data_info",
      "edgar_bulk_companyfacts_download",
      "edgar_bulk_submissions_download",
      "edgar_full_text_search",
      "edgar_user_agent_set",
      "edgar_user_agent_get",
      "edgar_user_agent_delete",
      "service_api_request"
    ]) {
      assert.ok(schemaTools.includes(toolName), `missing ${toolName} in tool schemas`);
    }
  } finally {
    restoreEnv();
  }
});

test("service_query_suggestion flags mutating configuration operations when admin auth is enabled", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server } = buildServer();

    const { payload } = await invokeTool(server, "service_query_suggestion", {
      operationType: "user_agent"
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.data.summary.operationIsMutating, true);
    assert.equal(payload.data.summary.adminAuthorizationKeyRequired, true);
  } finally {
    restoreEnv();
  }
});

test("service_list_endpoints exposes provenance with zero remaining exclusions", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { server } = buildServer();
    const { payload } = await invokeTool(server, "service_list_endpoints");
    assert.equal(payload.ok, true);
    const excluded = payload.data.endpoints.filter((endpoint) => endpoint.status === "excluded-pending-approval");
    assert.equal(excluded.length, 0, "both bulk-archive exclusions were user-approved and implemented");
    assert.equal(payload.data.endpoints.filter((endpoint) => endpoint.status === "implemented").length, 10);
    assert.ok(payload.data.endpoints.some((endpoint) => endpoint.operationId === "fullTextSearch"));
  } finally {
    restoreEnv();
  }
});

test("edgar_full_text_search forwards validated filters and stays read-only", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server, calls } = buildServer();

    const search = await invokeTool(server, "edgar_full_text_search", {
      q: "\"material weakness\"",
      forms: ["10-K", "8-K"],
      ciks: 320193,
      startdt: "2024-01-01",
      enddt: "2024-12-31",
      from: 100,
      sort: "desc"
    });
    assert.equal(search.payload.ok, true);
    assert.equal(calls.fullTextSearch.length, 1);
    assert.equal(calls.fullTextSearch[0].q, "\"material weakness\"");
    assert.equal(calls.fullTextSearch[0].from, 100);
    assert.equal(search.payload.data.data.hits.total.value, 1);

    const schema = server._registeredTools.edgar_full_text_search.inputSchema;
    assert.equal(schema.safeParse({}).success, false, "q is required");
    assert.equal(schema.safeParse({ q: "ok", from: 10000 }).success, false, "from capped at 9900");
    assert.equal(schema.safeParse({ q: "ok", startdt: "2024/01/01" }).success, false, "dates must be yyyy-mm-dd");
    assert.equal(schema.safeParse({ q: "ok", dateRange: "2years" }).success, false);
    assert.equal(schema.safeParse({ q: "ok", forms: "10-K", from: 0 }).success, true);
  } finally {
    restoreEnv();
  }
});

test("bulk download tools default to read-only metadata mode without admin authorization", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server, calls } = buildServer();

    for (const [toolName, archive] of [
      ["edgar_bulk_companyfacts_download", "companyfacts"],
      ["edgar_bulk_submissions_download", "submissions"]
    ]) {
      const metadata = await invokeTool(server, toolName, {});
      assert.equal(metadata.payload.ok, true, `${toolName} metadata mode must not require authorization`);
      assert.equal(metadata.payload.data.archive, archive);
      assert.equal(metadata.payload.data.contentLength, "12884901888");
      assert.match(metadata.payload.data.resumableDownloadExample, /curl -C -/);
    }
    assert.equal(calls.bulkMetadata.length, 2);
    assert.equal(calls.bulkDownload.length, 0, "metadata mode never writes to disk");
  } finally {
    restoreEnv();
  }
});

test("bulk download tools gate download mode behind admin authorization", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { server, calls } = buildServer();

    const unauthorized = await invokeTool(server, "edgar_bulk_companyfacts_download", { mode: "download" });
    assert.equal(unauthorized.result.isError, true);
    assert.equal(unauthorized.payload.status, 401);
    assert.equal(calls.bulkDownload.length, 0, "unauthorized download mode must not reach the client");

    const authorized = await invokeTool(server, "edgar_bulk_submissions_download", {
      mode: "download",
      overwrite: true,
      authorizationKey: "super-secret"
    });
    assert.equal(authorized.payload.ok, true);
    assert.equal(calls.bulkDownload.length, 1);
    assert.equal(calls.bulkDownload[0].archive, "submissions");
    assert.equal(calls.bulkDownload[0].overwrite, true);
    assert.equal(authorized.payload.data.sideEffect, "local-disk-write");
    assert.ok(!("data" in (authorized.payload.data.archiveBytes ?? {})), "archive bytes are never returned");

    const schema = server._registeredTools.edgar_bulk_companyfacts_download.inputSchema;
    assert.equal(schema.safeParse({ targetFilename: "../escape.zip" }).success, false);
    assert.equal(schema.safeParse({ targetFilename: "nested/escape.zip" }).success, false);
    assert.equal(schema.safeParse({ targetFilename: "companyfacts-2026-12-02.zip" }).success, true);
  } finally {
    restoreEnv();
  }
});
