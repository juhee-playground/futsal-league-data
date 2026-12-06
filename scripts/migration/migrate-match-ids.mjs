#!/usr/bin/env node
/**
 * Migrate match ids to global sequential m_#### and add gameNumber.
 *
 * Usage:
 *   node scripts/migration/migrate-match-ids.mjs
 *   node scripts/migration/migrate-match-ids.mjs --dry-run
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MATCH_ID_PREFIX,
  MATCH_ID_SEQ_PATH,
  formatMatchId,
  isGlobalMatchId,
  parseLegacyGameNumber,
} from "../lib/match-id.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");
const MAP_PATH = path.join(DATA, "migrations", "match-id-map.json");
const SEQ_PATH = path.join(ROOT, MATCH_ID_SEQ_PATH);
const DIVISION_ORDER = ["fk1", "fk2", "wk"];

const dryRun = process.argv.includes("--dry-run");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function listSeasonDirs() {
  return fs
    .readdirSync(path.join(DATA, "seasons"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function listDivisionDirs(seasonId) {
  const root = path.join(DATA, "seasons", seasonId, "division");
  if (!fs.existsSync(root)) {
    return [];
  }
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(
      (a, b) =>
        (DIVISION_ORDER.indexOf(a) === -1 ? 99 : DIVISION_ORDER.indexOf(a)) -
        (DIVISION_ORDER.indexOf(b) === -1 ? 99 : DIVISION_ORDER.indexOf(b))
    );
}

function divisionRank(divisionId) {
  const idx = DIVISION_ORDER.indexOf(divisionId);
  return idx === -1 ? 99 : idx;
}

function collectMatches() {
  return listSeasonDirs().flatMap((seasonId) =>
    listDivisionDirs(seasonId).flatMap((divisionId) => {
      const filePath = path.join(
        DATA,
        "seasons",
        seasonId,
        "division",
        divisionId,
        "matches.json"
      );
      if (!fs.existsSync(filePath)) {
        return [];
      }
      const matches = readJson(filePath);
      return matches.map((match, index) => ({
        seasonId,
        divisionId,
        filePath,
        index,
        match,
      }));
    })
  );
}

function sortKey(row) {
  const gameNumber = parseLegacyGameNumber(row.match.id) ?? Number.MAX_SAFE_INTEGER;
  return [
    row.seasonId,
    divisionRank(row.divisionId),
    gameNumber,
    row.match.date ?? "",
    row.match.round ?? 0,
    row.match.id,
  ];
}

function compareRows(a, b) {
  const ka = sortKey(a);
  const kb = sortKey(b);
  const firstDiff = ka.findIndex((value, i) => value !== kb[i]);
  if (firstDiff === -1) {
    return 0;
  }
  const left = ka[firstDiff];
  const right = kb[firstDiff];
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  return String(left).localeCompare(String(right));
}

function rebuildMatch(match, newId, gameNumber) {
  const { id: _oldId, gameNumber: _oldGameNumber, ...rest } = match;
  return {
    id: newId,
    gameNumber,
    ...rest,
  };
}

function main() {
  const rows = collectMatches().sort(compareRows);
  if (rows.length === 0) {
    console.error("No matches found");
    process.exitCode = 1;
    return;
  }

  const alreadyMigrated = rows.filter((row) => isGlobalMatchId(row.match.id));
  if (alreadyMigrated.length === rows.length) {
    console.log(
      `All ${rows.length} matches already use global ids. Nothing to do.`
    );
    return;
  }
  if (alreadyMigrated.length > 0) {
    console.error(
      `Partial migration detected (${alreadyMigrated.length}/${rows.length}). Abort.`
    );
    process.exitCode = 1;
    return;
  }

  const entries = [];
  const byFile = new Map();
  let next = 1;
  const goalIdSnapshot = [];

  for (const row of rows) {
    const gameNumber = parseLegacyGameNumber(row.match.id);
    if (gameNumber == null || !Number.isInteger(gameNumber) || gameNumber < 1) {
      console.error(
        `Cannot parse gameNumber from ${row.seasonId}/${row.divisionId}/${row.match.id}`
      );
      process.exitCode = 1;
      return;
    }

    const newId = formatMatchId(next);
    entries.push({
      seasonId: row.seasonId,
      divisionId: row.divisionId,
      oldId: row.match.id,
      newId,
      gameNumber,
    });

    const goals = row.match.goals ?? [];
    goalIdSnapshot.push(
      ...goals.map((goal) => ({
        seasonId: row.seasonId,
        divisionId: row.divisionId,
        oldMatchId: row.match.id,
        newMatchId: newId,
        goalId: goal.id,
      }))
    );

    if (!byFile.has(row.filePath)) {
      byFile.set(row.filePath, {
        seasonId: row.seasonId,
        divisionId: row.divisionId,
        matches: [...readJson(row.filePath)],
      });
    }
    const fileState = byFile.get(row.filePath);
    fileState.matches[row.index] = rebuildMatch(
      fileState.matches[row.index],
      newId,
      gameNumber
    );
    next += 1;
  }

  const lastIssued = next - 1;
  const seq = {
    prefix: MATCH_ID_PREFIX,
    lastIssued,
  };

  const mapDoc = {
    version: 1,
    migratedAt: new Date().toISOString(),
    total: entries.length,
    entries,
  };

  const summary = {
    dryRun,
    totalMatches: rows.length,
    lastIssued,
    files: [...byFile.values()].map((file) => ({
      seasonId: file.seasonId,
      divisionId: file.divisionId,
      count: file.matches.length,
    })),
    sample: entries.slice(0, 5),
    goalIdsPreserved: goalIdSnapshot.length,
  };

  console.log(JSON.stringify(summary, null, 2));

  if (dryRun) {
    console.log("\nDry run — no files written.");
    return;
  }

  for (const [filePath, fileState] of byFile) {
    writeJson(filePath, fileState.matches);
    console.log(
      `✓ ${path.relative(ROOT, filePath)} (${fileState.matches.length})`
    );
  }
  writeJson(MAP_PATH, mapDoc);
  writeJson(SEQ_PATH, seq);
  console.log(`✓ ${path.relative(ROOT, MAP_PATH)}`);
  console.log(`✓ ${path.relative(ROOT, SEQ_PATH)}`);
}

main();
