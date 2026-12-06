#!/usr/bin/env node
/**
 * Build data/masters/matches-index.json from all season division matches.json files.
 *
 * Usage:
 *   node scripts/build-matches-index.mjs
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeMatchesIndexIfChanged } from "./lib/matches-index.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

try {
  const result = writeMatchesIndexIfChanged();
  const rel = path.relative(ROOT, result.path);
  if (result.written) {
    console.log(`✓ wrote ${rel} (${result.count} matches)`);
  } else {
    console.log(`✓ unchanged ${rel} (${result.count} matches)`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
