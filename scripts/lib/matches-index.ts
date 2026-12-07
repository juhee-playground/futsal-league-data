/**
 * Build / write masters/matches-index.json (id to seasonId + divisionId).
 * Deterministic: keys sorted by numeric match id. No generatedAt.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isGlobalMatchId } from "./match-id.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA = path.join(ROOT, "data");
export const MATCHES_INDEX_PATH = path.join(
  DATA,
  "masters",
  "matches-index.json"
);

type TMatchLocation = {
  seasonId: string;
  divisionId: string;
};

type TMatchesIndex = {
  version: 1;
  count: number;
  matches: Record<string, TMatchLocation>;
};

type TMatchRow = {
  id: string;
};

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function listSeasonDirs(): string[] {
  return fs
    .readdirSync(path.join(DATA, "seasons"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function listDivisionDirs(seasonId: string): string[] {
  const root = path.join(DATA, "seasons", seasonId, "division");
  if (!fs.existsSync(root)) {
    return [];
  }
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function matchIdNumber(matchId: string): number {
  return Number(String(matchId).replace(/^m_/, ""));
}

export function buildMatchesIndex(): {
  index: TMatchesIndex;
  duplicates: string[];
} {
  const locations: Record<string, TMatchLocation> = {};
  const duplicates: string[] = [];

  for (const seasonId of listSeasonDirs()) {
    for (const divisionId of listDivisionDirs(seasonId)) {
      const matchesPath = path.join(
        DATA,
        "seasons",
        seasonId,
        "division",
        divisionId,
        "matches.json"
      );
      if (!fs.existsSync(matchesPath)) {
        continue;
      }
      const matches = readJson<TMatchRow[]>(matchesPath);
      for (const match of matches) {
        const id = match.id;
        if (!isGlobalMatchId(id)) {
          throw new Error(
            `invalid match id format at ${seasonId}/${divisionId}: ${id}`
          );
        }
        if (locations[id]) {
          duplicates.push(
            `${id} at ${seasonId}/${divisionId} and ${locations[id].seasonId}/${locations[id].divisionId}`
          );
          continue;
        }
        locations[id] = { seasonId, divisionId };
      }
    }
  }

  if (duplicates.length > 0) {
    return {
      index: { version: 1, count: 0, matches: {} },
      duplicates,
    };
  }

  const orderedKeys = Object.keys(locations).sort(
    (a, b) => matchIdNumber(a) - matchIdNumber(b)
  );
  const matches: Record<string, TMatchLocation> = {};
  for (const id of orderedKeys) {
    matches[id] = locations[id];
  }

  return {
    index: {
      version: 1,
      count: orderedKeys.length,
      matches,
    },
    duplicates: [],
  };
}

export function serializeMatchesIndex(index: TMatchesIndex): string {
  return `${JSON.stringify(index, null, 2)}\n`;
}

export function writeMatchesIndexIfChanged(): {
  written: boolean;
  count: number;
  path: string;
} {
  const { index, duplicates } = buildMatchesIndex();
  if (duplicates.length > 0) {
    throw new Error(`duplicate match ids:\n${duplicates.join("\n")}`);
  }

  const next = serializeMatchesIndex(index);
  const exists = fs.existsSync(MATCHES_INDEX_PATH);
  const prev = exists ? fs.readFileSync(MATCHES_INDEX_PATH, "utf8") : null;
  if (prev === next) {
    return {
      written: false,
      count: index.count,
      path: MATCHES_INDEX_PATH,
    };
  }

  fs.mkdirSync(path.dirname(MATCHES_INDEX_PATH), { recursive: true });
  fs.writeFileSync(MATCHES_INDEX_PATH, next, "utf8");
  return {
    written: true,
    count: index.count,
    path: MATCHES_INDEX_PATH,
  };
}
