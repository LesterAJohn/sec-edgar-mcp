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

test("all required callable operations are implemented; exclusions are explicit and pending approval", () => {
  const inventory = buildInventory();
  const implemented = getImplementedOperations();
  const excluded = getExcludedOperations();

  assert.equal(inventory.totals.implemented, implemented.length);
  assert.equal(inventory.totals.excludedPendingApproval, excluded.length);
  assert.ok(implemented.length >= 7, "expected at least the seven documented callable EDGAR operations");
  for (const operation of implemented) {
    assert.ok(operation.toolName, `${operation.operationId} must map to a dedicated tool`);
  }
  for (const operation of excluded) {
    assert.match(operation.description, /PENDING USER APPROVAL/);
  }
  const coverage = renderCoverageMarkdown(inventory);
  assert.match(coverage, /PENDING USER APPROVAL/);
});

test("inventory tool mappings are unique", () => {
  const names = getImplementedOperations().map((operation) => operation.toolName);
  assert.equal(new Set(names).size, names.length);
});
