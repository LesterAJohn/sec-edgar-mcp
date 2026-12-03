#!/usr/bin/env node
import fs from "node:fs";

import {
  INVENTORY_DIR,
  INVENTORY_JSON_PATH,
  COVERAGE_MD_PATH,
  buildInventory,
  renderCoverageMarkdown,
  renderInventoryJson,
  validateInventory
} from "./lib/inventory.js";

const inventory = buildInventory();
const problems = validateInventory(inventory);
if (problems.length > 0) {
  console.error("Inventory validation failed:");
  for (const problem of problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}

fs.mkdirSync(INVENTORY_DIR, { recursive: true });
fs.writeFileSync(INVENTORY_JSON_PATH, renderInventoryJson(inventory));
fs.writeFileSync(COVERAGE_MD_PATH, renderCoverageMarkdown(inventory));

console.log(`Wrote ${INVENTORY_JSON_PATH}`);
console.log(`Wrote ${COVERAGE_MD_PATH}`);
console.log(
  `Coverage: ${inventory.totals.implemented} implemented, ${inventory.totals.excludedPendingApproval} excluded (PENDING USER APPROVAL)`
);
