#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MATCH_ID_SEQ_PATH,
  isGlobalMatchId,
  parseLegacyGameNumber,
} from "../lib/match-id.ts";
import { MATCHES_INDEX_PATH } from "../lib/matches-index.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");
const MATCH_ID_MAP_PATH = path.join(DATA, "migrations", "match-id-map.json");

type TIdRow = { id: string };
type TPlayer = TIdRow & { uuid?: unknown };
type TSeasonDivision = { divisionId: string };
type TSeason = { id: string; divisions?: TSeasonDivision[] };
type TTeamSeason = {
  id: string;
  teamId: string;
  divisionId: string;
  seasonId: string;
};
type TRegistration = {
  id: string;
  playerId: string;
  teamId: string;
  playerUuid?: unknown;
  legacyPlayerId?: unknown;
  divisionId?: unknown;
};
type TGoal = {
  id?: string;
  playerId?: string;
  teamId?: string;
  playerUuid?: unknown;
};
type TMatch = {
  id: string;
  gameNumber?: number;
  homeTeamId: string;
  awayTeamId: string;
  status?: string;
  score?: { home: number; away: number };
  goals?: TGoal[];
};
type TMatchIdMapEntry = {
  seasonId: string;
  divisionId: string;
  oldId: string;
  newId: string;
  gameNumber: number;
};

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function listSeasonDirs(): string[] {
  return fs
    .readdirSync(path.join(DATA, "seasons"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function listDivisionDirs(seasonId: string): string[] {
  const root = path.join(DATA, "seasons", seasonId, "division");
  if (!fs.existsSync(root)) {
    return [];
  }
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function main(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const summary: Record<string, unknown> = {};

  const teams = readJson<TIdRow[]>(path.join(DATA, "masters", "teams.json"));
  const players = readJson<TPlayer[]>(
    path.join(DATA, "masters", "players.json")
  );
  const divisions = readJson<TIdRow[]>(
    path.join(DATA, "masters", "divisions.json")
  );

  const teamIds = new Set(teams.map((t) => t.id));
  const playerIds = new Set(players.map((p) => p.id));
  const divisionIds = new Set(divisions.map((d) => d.id));

  if (teamIds.size !== teams.length) {
    errors.push("duplicate team id in masters/teams.json");
  }
  if (playerIds.size !== players.length) {
    errors.push("duplicate player id in masters/players.json");
  }
  if (players.some((p) => !p.id || p.uuid)) {
    errors.push("players must use id (pl_*) and must not keep uuid");
  }

  summary.masters = {
    teams: teams.length,
    players: players.length,
    divisions: divisions.length,
  };

  let matchCount = 0;
  let goalCount = 0;
  const goalIds = new Set<string>();
  const scoreMismatches: Array<Record<string, unknown>> = [];
  const globalMatchIds = new Set<string>();
  let maxIssuedMatchNumber = 0;
  const matchLookup = new Map<string, TMatch>();
  const matchLocations = new Map<
    string,
    { seasonId: string; divisionId: string }
  >();

  for (const seasonId of listSeasonDirs()) {
    const seasonPath = path.join(DATA, "seasons", seasonId, "season.json");
    const season = readJson<TSeason>(seasonPath);
    if (season.id !== seasonId) {
      errors.push(`season id mismatch: dir=${seasonId} id=${season.id}`);
    }

    const seasonDivisionIds = new Set(
      (season.divisions ?? []).map((d) => d.divisionId)
    );
    for (const divisionId of seasonDivisionIds) {
      if (!divisionIds.has(divisionId)) {
        errors.push(`unknown division ${divisionId} in ${seasonId}/season.json`);
      }
    }

    const teamSeasonsPath = path.join(
      DATA,
      "seasons",
      seasonId,
      "team_seasons.json"
    );
    const teamSeasons = readJson<TTeamSeason[]>(teamSeasonsPath);
    const teamSeasonKeys = new Set<string>();
    for (const row of teamSeasons) {
      if (!teamIds.has(row.teamId)) {
        errors.push(`${seasonId} team_seasons unknown team ${row.teamId}`);
      }
      if (!divisionIds.has(row.divisionId)) {
        errors.push(
          `${seasonId} team_seasons unknown division ${row.divisionId}`
        );
      }
      if (row.seasonId !== seasonId) {
        errors.push(`${seasonId} team_seasons seasonId mismatch ${row.id}`);
      }
      const key = `${row.teamId}:${row.divisionId}`;
      if (teamSeasonKeys.has(key)) {
        errors.push(`${seasonId} duplicate team_seasons ${key}`);
      }
      teamSeasonKeys.add(key);
    }

    const teamDivisionByTeamId = new Map(
      teamSeasons.map((row) => [row.teamId, row.divisionId])
    );

    const regsPath = path.join(
      DATA,
      "seasons",
      seasonId,
      "player_registrations.json"
    );
    let registrations: TRegistration[] = [];
    if (fs.existsSync(regsPath)) {
      registrations = readJson<TRegistration[]>(regsPath);
      for (const row of registrations) {
        if (!playerIds.has(row.playerId)) {
          errors.push(
            `${seasonId} registration unknown player ${row.playerId}`
          );
        }
        if (!teamIds.has(row.teamId)) {
          errors.push(`${seasonId} registration unknown team ${row.teamId}`);
        }
        if (row.playerUuid || row.legacyPlayerId || row.divisionId) {
          errors.push(
            `${seasonId} registration still has legacy fields: ${row.id}`
          );
        }
        if (!teamDivisionByTeamId.has(row.teamId)) {
          warnings.push(
            `${seasonId} registration team not in team_seasons: ${row.teamId}`
          );
        }
      }
    }

    for (const divisionId of listDivisionDirs(seasonId)) {
      const leaguePath = path.join(
        DATA,
        "seasons",
        seasonId,
        "division",
        divisionId,
        "league.json"
      );
      if (fs.existsSync(leaguePath)) {
        errors.push(`league.json should be removed: ${seasonId}/${divisionId}`);
      }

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

      const matches = readJson<TMatch[]>(matchesPath);
      matchCount += matches.length;

      for (const match of matches) {
        if (!isGlobalMatchId(match.id)) {
          errors.push(
            `match id format invalid ${seasonId}/${divisionId}/${match.id}`
          );
        }
        if (globalMatchIds.has(match.id)) {
          errors.push(`duplicate global match id ${match.id}`);
        }
        globalMatchIds.add(match.id);
        matchLocations.set(match.id, { seasonId, divisionId });

        const issuedNumber = Number(String(match.id).replace(/^m_/, ""));
        if (Number.isFinite(issuedNumber) && issuedNumber > maxIssuedMatchNumber) {
          maxIssuedMatchNumber = issuedNumber;
        }

        if (!Number.isInteger(match.gameNumber) || (match.gameNumber ?? 0) < 1) {
          errors.push(
            `match ${match.id} missing/invalid gameNumber (${match.gameNumber})`
          );
        }

        matchLookup.set(`${seasonId}|${divisionId}|${match.id}`, match);

        if (!teamIds.has(match.homeTeamId) || !teamIds.has(match.awayTeamId)) {
          errors.push(`match ${match.id} unknown team`);
        }

        const homeDiv = teamDivisionByTeamId.get(match.homeTeamId);
        const awayDiv = teamDivisionByTeamId.get(match.awayTeamId);
        if (homeDiv && homeDiv !== divisionId) {
          warnings.push(
            `match ${match.id} home team division ${homeDiv} != ${divisionId}`
          );
        }
        if (awayDiv && awayDiv !== divisionId) {
          warnings.push(
            `match ${match.id} away team division ${awayDiv} != ${divisionId}`
          );
        }

        let calcHome = 0;
        let calcAway = 0;
        for (const goal of match.goals ?? []) {
          goalCount += 1;
          if (!goal.id) {
            errors.push(`match ${match.id} goal missing id`);
          } else if (goalIds.has(goal.id)) {
            errors.push(`duplicate goal id ${goal.id}`);
          } else {
            goalIds.add(goal.id);
          }

          if (!playerIds.has(goal.playerId ?? "")) {
            errors.push(
              `match ${match.id} goal unknown player ${goal.playerId}`
            );
          }
          if (!String(goal.playerId ?? "").startsWith("pl_")) {
            errors.push(
              `match ${match.id} goal playerId not pl_*: ${goal.playerId}`
            );
          }
          if (goal.playerUuid) {
            errors.push(`match ${match.id} goal still has playerUuid`);
          }
          if (!teamIds.has(goal.teamId ?? "")) {
            errors.push(`match ${match.id} goal unknown team ${goal.teamId}`);
          }

          if (goal.teamId === match.homeTeamId) {
            calcHome += 1;
          } else if (goal.teamId === match.awayTeamId) {
            calcAway += 1;
          }
        }

        if (
          match.status === "FINISHED" &&
          match.score &&
          (calcHome !== match.score.home || calcAway !== match.score.away)
        ) {
          scoreMismatches.push({
            seasonId,
            divisionId,
            matchId: match.id,
            score: match.score,
            calc: { home: calcHome, away: calcAway },
            goals: (match.goals ?? []).length,
          });
        }
      }
    }

    summary[seasonId] = {
      teamSeasons: teamSeasons.length,
      registrations: registrations.length,
      divisions: [...seasonDivisionIds],
    };
  }

  summary.matches = matchCount;
  summary.uniqueMatchIds = globalMatchIds.size;
  summary.goals = goalCount;
  summary.scoreMismatchCount = scoreMismatches.length;
  summary.maxIssuedMatchNumber = maxIssuedMatchNumber;

  const seqPath = path.join(ROOT, MATCH_ID_SEQ_PATH);
  if (!fs.existsSync(seqPath)) {
    errors.push(`missing match id sequence file: ${MATCH_ID_SEQ_PATH}`);
  } else {
    const seq = readJson<{ lastIssued?: number }>(seqPath);
    summary.matchIdSeq = seq;
    if (!Number.isInteger(seq.lastIssued) || (seq.lastIssued ?? -1) < 0) {
      errors.push("match-id-seq.lastIssued must be a non-negative integer");
    } else if ((seq.lastIssued as number) < maxIssuedMatchNumber) {
      errors.push(
        `match-id-seq.lastIssued (${seq.lastIssued}) < max match number (${maxIssuedMatchNumber})`
      );
    } else if ((seq.lastIssued as number) > maxIssuedMatchNumber) {
      warnings.push(
        `match-id-seq.lastIssued (${seq.lastIssued}) > max match number (${maxIssuedMatchNumber}) — deleted ids not reused`
      );
    }
  }

  if (fs.existsSync(MATCH_ID_MAP_PATH)) {
    const mapDoc = readJson<{ entries?: TMatchIdMapEntry[] }>(MATCH_ID_MAP_PATH);
    const mapKeys = new Set<string>();
    const mapNewIds = new Set<string>();
    let mapOk = 0;

    for (const entry of mapDoc.entries ?? []) {
      const key = `${entry.seasonId}|${entry.divisionId}|${entry.oldId}`;
      if (mapKeys.has(key)) {
        errors.push(`duplicate migration map key ${key}`);
      }
      mapKeys.add(key);

      if (mapNewIds.has(entry.newId)) {
        errors.push(`duplicate migration map newId ${entry.newId}`);
      }
      mapNewIds.add(entry.newId);

      const parsed = parseLegacyGameNumber(entry.oldId);
      if (parsed !== entry.gameNumber) {
        errors.push(
          `migration map gameNumber mismatch ${key}: map=${entry.gameNumber} parsed=${parsed}`
        );
      }

      const match = matchLookup.get(
        `${entry.seasonId}|${entry.divisionId}|${entry.newId}`
      );
      if (!match) {
        errors.push(
          `migration map newId missing in data: ${entry.seasonId}/${entry.divisionId}/${entry.newId}`
        );
      } else if (match.gameNumber !== entry.gameNumber) {
        errors.push(
          `migration map gameNumber != data for ${entry.newId}: map=${entry.gameNumber} data=${match.gameNumber}`
        );
      } else {
        mapOk += 1;
      }
    }

    if ((mapDoc.entries ?? []).length !== matchCount) {
      errors.push(
        `migration map size ${(mapDoc.entries ?? []).length} != match count ${matchCount}`
      );
    }

    summary.matchIdMap = {
      entries: (mapDoc.entries ?? []).length,
      verified: mapOk,
    };
  } else {
    warnings.push("match-id-map.json missing — skip migration map checks");
  }

  if (!fs.existsSync(MATCHES_INDEX_PATH)) {
    errors.push(
      `missing matches index: ${path.relative(ROOT, MATCHES_INDEX_PATH)}`
    );
  } else {
    const indexDoc = readJson<{
      count?: number;
      matches?: Record<string, { seasonId?: string; divisionId?: string }>;
    }>(MATCHES_INDEX_PATH);
    const indexMatches =
      indexDoc.matches && typeof indexDoc.matches === "object"
        ? indexDoc.matches
        : null;

    if (!indexMatches) {
      errors.push("matches-index.json missing matches object");
    } else {
      const indexIds = new Set(Object.keys(indexMatches));
      const dataIds = globalMatchIds;
      let locationOk = 0;

      for (const id of dataIds) {
        if (!indexIds.has(id)) {
          errors.push(`matches-index missing id ${id}`);
        }
      }
      for (const id of indexIds) {
        if (!dataIds.has(id)) {
          errors.push(`matches-index has unknown id ${id}`);
        }
        if (!isGlobalMatchId(id)) {
          errors.push(`matches-index invalid id format ${id}`);
        }

        const loc = indexMatches[id];
        const actual = matchLocations.get(id);
        if (
          !loc ||
          typeof loc.seasonId !== "string" ||
          typeof loc.divisionId !== "string"
        ) {
          errors.push(`matches-index ${id} missing seasonId/divisionId`);
          continue;
        }
        if (!actual) {
          continue;
        }
        if (
          loc.seasonId !== actual.seasonId ||
          loc.divisionId !== actual.divisionId
        ) {
          errors.push(
            `matches-index location mismatch ${id}: index=${loc.seasonId}/${loc.divisionId} data=${actual.seasonId}/${actual.divisionId}`
          );
          continue;
        }
        if (!matchLookup.has(`${loc.seasonId}|${loc.divisionId}|${id}`)) {
          errors.push(
            `matches-index ${id} not found in ${loc.seasonId}/${loc.divisionId}/matches.json`
          );
          continue;
        }
        locationOk += 1;
      }

      if (indexDoc.count !== matchCount) {
        errors.push(
          `matches-index.count (${indexDoc.count}) != match count (${matchCount})`
        );
      }
      if (indexDoc.count !== indexIds.size) {
        errors.push(
          `matches-index.count (${indexDoc.count}) != keys (${indexIds.size})`
        );
      }

      summary.matchesIndex = {
        count: indexDoc.count,
        keys: indexIds.size,
        locationOk,
      };
    }
  }

  const report = {
    ok: errors.length === 0,
    summary,
    errors,
    warnings,
    scoreMismatches,
    finishedAt: new Date().toISOString(),
  };

  console.log(JSON.stringify(report, null, 2));
  process.exitCode = errors.length === 0 ? 0 : 1;
}

main();
