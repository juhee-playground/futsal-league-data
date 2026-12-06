import axios from "axios";
import { load } from "cheerio";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  LEAGUE_CONFIG,
  SEASON_ID,
  TEAM_CLUB_IDS,
  type TDivisionCode,
} from "./sync-matches-config.ts";
import {
  dedupeRemarkGoalsAgainstCellGoals,
  extractGoals,
  extractMatchMeta,
  extractOwnGoalsFromNotes,
  extractRemarkCards,
  extractRemarkGoalsFromSides,
  extractRemarks,
  mergeGoals,
  type TGoal,
  type TResolvePlayer,
  type TTeamHint,
} from "./record-parser.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const BASE_URL = "http://www.futsal.or.kr/gameLeagueRecord.action";
const DATA_DIR = join(ROOT, "data/seasons", SEASON_ID, "division");
const MASTERS_PLAYERS_PATH = join(ROOT, "data/masters/players.json");
const REGS_PATH = join(
  ROOT,
  "data/seasons",
  SEASON_ID,
  "player_registrations.json"
);

type TPlayer = { id: string; name: string };
type TRegistration = {
  id: string;
  seasonId: string;
  playerId: string;
  teamId: string;
  shirtNumber: number | null;
  startDate: string;
  endDate: string | null;
};
type TMatch = {
  id: string;
  date: string;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  gameNumber?: number;
  score?: { home: number; away: number };
  goals?: TGoal[];
};

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf-8")) as T;
}

function writeJson(path: string, data: unknown): void {
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

function nextPlayerId(players: TPlayer[]): string {
  const max = players.reduce((acc, p) => {
    const n = Number(String(p.id).replace(/^pl_/, ""));
    return Number.isFinite(n) && n > acc ? n : acc;
  }, 0);
  return `pl_${String(max + 1).padStart(4, "0")}`;
}

function buildCrawlList(
  division: TDivisionCode | null,
  opts: { matchIds?: string[]; dateSet?: Set<string> } = {}
): Array<{
  url: string;
  homeTeamId: string;
  awayTeamId: string;
  matchId: string;
  matchDate: string;
  division: TDivisionCode;
}> {
  const { matchIds, dateSet } = opts;
  const divisions: TDivisionCode[] = division
    ? [division]
    : ["fk1", "fk2", "wk"];
  const games: Array<{
    url: string;
    homeTeamId: string;
    awayTeamId: string;
    matchId: string;
    matchDate: string;
    division: TDivisionCode;
  }> = [];
  const matchIdSet = matchIds?.length ? new Set(matchIds) : null;

  for (const div of divisions) {
    const config = LEAGUE_CONFIG[div];
    if (!config?.league_seq || !config?.league_type) continue;

    const matchesPath = join(DATA_DIR, div, "matches.json");
    let matches: TMatch[];
    try {
      matches = readJson<TMatch[]>(matchesPath);
    } catch {
      continue;
    }

    for (const m of matches) {
      const byMatchId = matchIdSet?.has(m.id);
      const byDate = dateSet?.has(m.date);
      const hasExplicit = matchIdSet || dateSet;
      if (hasExplicit) {
        if (!byMatchId && !byDate) continue;
      } else {
        const today = new Date().toISOString().slice(0, 10);
        const datePassed = Boolean(m.date && m.date <= today);
        if (!datePassed || m.status !== "SCHEDULED") continue;
      }

      const club1 = TEAM_CLUB_IDS[m.homeTeamId];
      const club2 = TEAM_CLUB_IDS[m.awayTeamId];
      const gameNumber =
        Number.isInteger(m.gameNumber) && (m.gameNumber as number) >= 1
          ? m.gameNumber
          : null;

      if (!club1 || !club2 || gameNumber == null) {
        console.warn(
          `skip ${m.id}: club/gameNumber 없음 (${m.homeTeamId}/${m.awayTeamId}, gameNumber=${m.gameNumber})`
        );
        continue;
      }

      const url = `${BASE_URL}?club1_id=${club1}&club2_id=${club2}&league_seq=${config.league_seq}&league_type=${config.league_type}&game_number=${gameNumber}`;
      games.push({
        url,
        homeTeamId: m.homeTeamId,
        awayTeamId: m.awayTeamId,
        matchId: m.id,
        matchDate: m.date,
        division: div,
      });
    }
  }

  return games;
}

function createPlayerResolver(players: TPlayer[], regs: TRegistration[]) {
  const playerById = new Map(players.map((p) => [p.id, p]));
  const activeRegs = regs.filter((r) => r.endDate == null);

  const byTeamShirt = new Map<string, string>();
  const byTeamName = new Map<string, string>();

  for (const r of activeRegs) {
    const player = playerById.get(r.playerId);
    if (!player) continue;
    byTeamShirt.set(`${r.teamId}#${r.shirtNumber}`, r.playerId);
    byTeamName.set(`${r.teamId}#${player.name}`, r.playerId);
  }

  const ensurePlayer: TResolvePlayer = (
    teamId,
    shirtNumber,
    name,
    matchDate
  ) => {
    const shirtKey = `${teamId}#${shirtNumber}`;
    const nameKey = `${teamId}#${name}`;
    const existing =
      byTeamShirt.get(shirtKey) || byTeamName.get(nameKey) || null;
    if (existing) return { playerId: existing, created: false };

    const playerId = nextPlayerId(players);
    const player = { id: playerId, name };
    players.push(player);
    playerById.set(playerId, player);

    const reg: TRegistration = {
      id: `pr_${playerId}_${SEASON_ID}_${teamId.replace(/^t_/, "")}`,
      seasonId: SEASON_ID,
      playerId,
      teamId,
      shirtNumber: Number(shirtNumber) || null,
      startDate: matchDate,
      endDate: null,
    };
    regs.push(reg);
    byTeamShirt.set(shirtKey, playerId);
    byTeamName.set(nameKey, playerId);

    return { playerId, created: true, player, reg };
  };

  return { ensurePlayer, players, regs };
}

function loadTeamNameHints(): TTeamHint[] {
  const path = join(ROOT, "data/seasons", SEASON_ID, "team_seasons.json");
  try {
    return readJson<Array<{ teamId: string; name: string }>>(path).map(
      (t) => ({
        teamId: t.teamId,
        name: t.name,
      })
    );
  } catch {
    return [];
  }
}

async function crawlGameRecord(
  url: string,
  homeTeamId: string,
  awayTeamId: string,
  resolvePlayer: TResolvePlayer,
  matchDate: string,
  teams: TTeamHint[]
) {
  const { data } = await axios.get<string>(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Referer: "http://www.futsal.or.kr",
    },
  });

  const $ = load(data);
  const meta = extractMatchMeta($);
  const score = meta.score;
  const remarks = extractRemarks($);

  const homeTable = $("table[width='499']").eq(0);
  const awayTable = $("table[width='499']").eq(1);
  const home = extractGoals(
    $,
    homeTable,
    homeTeamId,
    awayTeamId,
    resolvePlayer,
    matchDate
  );
  const away = extractGoals(
    $,
    awayTable,
    awayTeamId,
    homeTeamId,
    resolvePlayer,
    matchDate
  );
  const notes = extractOwnGoalsFromNotes(
    $,
    teams,
    homeTeamId,
    awayTeamId,
    resolvePlayer,
    matchDate
  );

  const cellGoals = mergeGoals([...home.goals, ...away.goals], notes.goals);
  const remarkGoalCandidates = dedupeRemarkGoalsAgainstCellGoals(
    extractRemarkGoalsFromSides(remarks, homeTeamId, awayTeamId),
    cellGoals
  );
  const remarkCards = {
    home: extractRemarkCards(remarks.home),
    away: extractRemarkCards(remarks.away),
  };
  const goals = cellGoals;
  const goalTotal =
    goals.filter((g) => g.teamId === homeTeamId).length +
    goals.filter((g) => g.teamId === awayTeamId).length;
  if (goalTotal !== score.home + score.away) {
    console.warn(
      `score/goals 불일치: score ${score.home}-${score.away}, goals ${goalTotal}` +
        (remarkGoalCandidates.length
          ? ` (비고 득점 후보 ${remarkGoalCandidates.length}건 별도 보관)`
          : "")
    );
  }

  return {
    score,
    goals,
    remarkGoalCandidates,
    remarkCards,
    remarks,
    meta,
    createdPlayers: [...home.created, ...away.created, ...notes.created],
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dateIdx = args.indexOf("--date");
  const dateArg = dateIdx >= 0 ? args[dateIdx + 1] : null;
  const idsIdx = args.indexOf("--ids");
  const idsArg = idsIdx >= 0 ? args[idsIdx + 1] : null;
  const dateSet = dateArg
    ? new Set(dateArg.split(",").map((d) => d.trim()))
    : null;

  let matchIds: string[] = [];
  if (idsArg && idsArg.startsWith("[") && idsArg.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(idsArg);
      matchIds = Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : [];
    } catch {
      const inner = idsArg.slice(1, -1).trim();
      matchIds = inner
        ? inner
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.startsWith("m_"))
        : [];
    }
  }
  const writeBack = args.includes("--write");
  const filtered = args.filter(
    (a) =>
      a !== "--date" &&
      a !== dateArg &&
      a !== "--ids" &&
      a !== idsArg &&
      a !== "--write" &&
      !a.startsWith("--")
  );
  const division = filtered[0]?.match(/^fk[12]|wk$/)
    ? (filtered[0] as TDivisionCode)
    : null;
  if (!matchIds.length) {
    matchIds = filtered.filter((a) => a.startsWith("m_"));
  }
  const opts = {
    ...(matchIds.length ? { matchIds } : {}),
    ...(dateSet?.size ? { dateSet } : {}),
  };
  const games = buildCrawlList(
    division,
    Object.keys(opts).length ? opts : undefined
  );

  console.log(
    `시즌 ${SEASON_ID} | 크롤 대상: ${games.length}경기 (${division || "전체"})${writeBack ? " [--write]" : ""}\n`
  );

  const players = readJson<TPlayer[]>(MASTERS_PLAYERS_PATH);
  const regs = readJson<TRegistration[]>(REGS_PATH);
  const teams = loadTeamNameHints();
  const { ensurePlayer } = createPlayerResolver(players, regs);

  const updatesByDiv: Record<
    string,
    Array<{ matchId: string; score: TMatch["score"]; goals: TGoal[] }>
  > = {};
  let createdCount = 0;

  for (const game of games) {
    console.log(
      `--- ${game.matchId} (${game.homeTeamId} vs ${game.awayTeamId}) ---`
    );
    try {
      const result = await crawlGameRecord(
        game.url,
        game.homeTeamId,
        game.awayTeamId,
        ensurePlayer,
        game.matchDate,
        teams
      );
      createdCount += result.createdPlayers.length;
      if (result.createdPlayers.length) {
        console.log(
          `신규 선수 ${result.createdPlayers.length}명:`,
          result.createdPlayers.map((c) => c.playerId).join(", ")
        );
      }
      console.log(
        JSON.stringify(
          {
            matchId: game.matchId,
            score: result.score,
            goals: result.goals.length,
          },
          null,
          2
        )
      );
      const isEmptyRecord =
        result.score.home === 0 &&
        result.score.away === 0 &&
        result.goals.length === 0;
      if (isEmptyRecord) {
        console.warn("기록 없음(미업로드 가능) → skip");
        continue;
      }
      if (writeBack) {
        const div = game.division;
        if (!updatesByDiv[div]) updatesByDiv[div] = [];
        updatesByDiv[div].push({
          matchId: game.matchId,
          score: result.score,
          goals: result.goals,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`실패: ${message}`);
    }
    await delay(500);
  }

  if (writeBack && Object.keys(updatesByDiv).length > 0) {
    for (const [div, updates] of Object.entries(updatesByDiv)) {
      const matchesPath = join(DATA_DIR, div, "matches.json");
      const matches = readJson<TMatch[]>(matchesPath);
      const idToUpdate = new Map(updates.map((u) => [u.matchId, u]));
      for (const m of matches) {
        const u = idToUpdate.get(m.id);
        if (!u) continue;
        m.score = u.score;
        m.goals = u.goals;
        m.status = "FINISHED";
      }
      writeJson(matchesPath, matches);
      console.log(`\n✓ ${div}/matches.json 반영 (${updates.length}경기)`);
    }
    writeJson(MASTERS_PLAYERS_PATH, players);
    writeJson(REGS_PATH, regs);
    console.log(
      `✓ masters/players + registrations 반영 (신규 선수 ${createdCount}명)`
    );
  }
}

main().catch(console.error);
