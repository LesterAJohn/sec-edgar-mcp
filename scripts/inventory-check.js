#!/usr/bin/env node
import fs from "node:fs";

import {
  INVENTORY_JSON_PATH,
  COVERAGE_MD_PATH,
  buildInventory,
  renderCoverageMarkdown,
  renderInventoryJson,
  validateInventory
} from "./lib/inventory.js";

const inventory = buildInventory();
const problems = validateInventory(inventory);

function compareFile(label, expected, filePath) {
  if (!fs.existsSync(filePath)) {
    problems.push(`${label} is missing (${filePath}); run npm run inventory:generate and commit the output`);
    return;
  }
  const actual = fs.readFileSync(filePath, "utf8");
  if (actual !== expected) {
    problems.push(`${label} is stale (${filePath}); run npm run inventory:generate and commit the output`);
  }
}

compareFile("Machine-readable inventory", renderInventoryJson(inventory), INVENTORY_JSON_PATH);
compareFile("Coverage report", renderCoverageMarkdown(inventory), COVERAGE_MD_PATH);

if (problems.length > 0) {
  console.error("Inventory check failed:");
  for (const problem of problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}

console.log("Inventory check passed: committed inventory matches the source of record and all required callable operations are covered.");
