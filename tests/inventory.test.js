import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  INVENTORY_JSON_PATH,
  COVERAGE_MD_PATH,
  buildInventory,
  renderCoverageMarkdown,
  renderInventoryJson,
  validateInventory
} from "../scripts/lib/inventory.js";
import { getImplementedOperations, getExcludedOperations } from "../src/services/secEdgarOperations.js";

test("inventory validation reports no problems", () => {
  const problems = validateInventory(buildInventory());
  assert.deepEqual(problems, []);
});

test("committed inventory artifacts match the source of record (no drift)", () => {
  const inventory = buildInventory();
  assert.equal(fs.readFileSync(INVENTORY_JSON_PATH, "utf8"), renderInventoryJson(inventory));
  assert.equal(fs.readFileSync(COVERAGE_MD_PATH, "utf8"), renderCoverageMarkdown(inventory));
});

test("inventory generation is deterministic", () => {
  assert.equal(renderInventoryJson(buildInventory()), renderInventoryJson(buildInventory()));
  assert.equal(renderCoverageMarkdown(buildInventory()), renderCoverageMarkdown(buildInventory()));
});

test("all required callable operations are implemented with zero pending exclusions", () => {
  const inventory = buildInventory();
  const implemented = getImplementedOperations();
  const excluded = getExcludedOperations();

  assert.equal(inventory.totals.implemented, implemented.length);
  assert.equal(inventory.totals.excludedPendingApproval, 0);
  assert.equal(excluded.length, 0,
    "the two bulk-archive exclusions were explicitly user-approved on 2026-12-02 and are now implemented");
  assert.ok(implemented.length >= 10, "expected at least the ten documented callable EDGAR operations");
  for (const operation of implemented) {
    assert.ok(operation.toolName, `${operation.operationId} must map to a dedicated tool`);
  }
  const coverage = renderCoverageMarkdown(inventory);
  assert.match(coverage, /100% of required callable operations/);
  assert.match(coverage, /- Excluded \(PENDING USER APPROVAL\): 0/);
  assert.doesNotMatch(coverage, /EXCLUDED — PENDING USER APPROVAL/);
  assert.match(coverage, /## Exclusions requiring user approval\n\nNone\./);
});

test("full-text search inventory entry records efts provenance and explicit uncertainty", () => {
  const inventory = buildInventory();
  const fts = inventory.operations.find((operation) => operation.operationId === "fullTextSearch");
  assert.ok(fts, "fullTextSearch must be inventoried");
  assert.equal(fts.host, "efts.sec.gov");
  assert.equal(fts.toolName, "edgar_full_text_search");
  assert.equal(fts.provenance, "efts-public-interface");
  assert.match(fts.uncertainty, /blocked/i);
  assert.match(fts.uncertainty, /UNCERTAIN/);
});

test("bulk archive operations document their local-disk write side effect", () => {
  const inventory = buildInventory();
  for (const operationId of ["downloadCompanyFactsBulk", "downloadSubmissionsBulk"]) {
    const operation = inventory.operations.find((candidate) => candidate.operationId === operationId);
    assert.equal(operation.status, "implemented");
    assert.match(operation.classification, /read-only upstream/);
    assert.match(operation.classification, /local-disk write/);
    assert.match(operation.description, /never returned through an MCP response/i);
  }
});

test("inventory tool mappings are unique", () => {
  const names = getImplementedOperations().map((operation) => operation.toolName);
  assert.equal(new Set(names).size, names.length);
});
