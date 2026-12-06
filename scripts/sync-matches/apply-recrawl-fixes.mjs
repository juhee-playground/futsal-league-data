#!/usr/bin/env node
/**
 * Apply agreed recrawl/manual fixes into data/ (2025-2026).
 */
import { randomUUID } from "crypto";
import { readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { load } from "cheerio";
import {
  extractGoals,
  extractRemarks,
  extractRemarkGoalCandidates,
  parseMinute
} from "./record-parser.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SEASON = "2025-2026";
const HTML_DIR = join(
  ROOT,
  "migration/stage-masters/reports/recrawl-mismatch-31/html"
);
const REPORT_OUT = join(
  ROOT,
  "migration/stage-masters/reports/recrawl-mismatch-31/apply-data-result.json"
);

const AUTO_IDS = [
  "m_54", "m_55", "m_56", "m_57", "m_58", "m_59", "m_60", "m_61", "m_62",
  "m_63", "m_64", "m_65", "m_66", "m_67", "m_68", "m_69", "m_72", "m_73",
  "m_74", "m_75", "m_76", "m_77"
];
const OG_FIX_IDS = ["m_34", "m_35", "m_40", "m_95"];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}
function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", "utf-8");
}

function matchPath(division) {
  return join(ROOT, "data/seasons", SEASON, "division", division, "matches.json");
}

function loadAllMatches() {
  const byId = new Map();
  for (const division of ["fk1", "fk2", "wk"]) {
    const path = matchPath(division);
    const matches = readJson(path);
    matches.forEach((m, index) => {
      byId.set(m.id, { match: m, division, index, path });
    });
  }
  return byId;
}

function nextPlayerId(players) {
  const max = players.reduce((acc, p) => {
    const n = Number(String(p.id).replace(/^pl_/, ""));
    return Number.isFinite(n) && n > acc ? n : acc;
  }, 0);
  return `pl_${String(max + 1).padStart(4, "0")}`;
}

function createResolver(players, regs) {
  const playerById = new Map(players.map((p) => [p.id, p]));
  const active = regs.filter((r) => r.endDate == null);
  const byTeamShirt = new Map();
  const byTeamName = new Map();
  for (const r of active) {
    const player = playerById.get(r.playerId);
    if (!player) continue;
    byTeamShirt.set(`${r.teamId}#${r.shirtNumber}`, r.playerId);
    byTeamName.set(`${r.teamId}#${player.name}`, r.playerId);
  }
  return {
    resolve(teamId, shirtNumber, name) {
      return {
        playerId:
          byTeamShirt.get(`${teamId}#${shirtNumber}`) ||
          byTeamName.get(`${teamId}#${name}`) ||
          null,
        created: false
      };
    },
    register(teamId, shirtNumber, name, matchDate) {
      const existing =
        byTeamShirt.get(`${teamId}#${shirtNumber}`) ||
        byTeamName.get(`${teamId}#${name}`);
      if (existing) return { playerId: existing, created: false };
      const playerId = nextPlayerId(players);
      const player = { id: playerId, name };
      players.push(player);
      playerById.set(playerId, player);
      const reg = {
        id: `pr_${playerId}_${SEASON}_${teamId.replace(/^t_/, "")}`,
        seasonId: SEASON,
        playerId,
        teamId,
        shirtNumber: Number(shirtNumber) || null,
        startDate: matchDate || `${SEASON.slice(0, 4)}-11-01`,
        endDate: null
      };
      regs.push(reg);
      byTeamShirt.set(`${teamId}#${shirtNumber}`, playerId);
      byTeamName.set(`${teamId}#${name}`, playerId);
      return { playerId, created: true, player, reg };
    }
  };
}

function credited(goals, homeTeamId, awayTeamId) {
  return {
    home: goals.filter((g) => g.teamId === homeTeamId).length,
    away: goals.filter((g) => g.teamId === awayTeamId).length
  };
}

function parseMatchHtml(htmlPath, homeTeamId, awayTeamId, resolvePlayer) {
  const html = readFileSync(htmlPath, "utf-8");
  const $ = load(html);
  const home = extractGoals(
    $,
    $("table[width='499']").eq(0),
    homeTeamId,
    awayTeamId,
    resolvePlayer
  );
  const away = extractGoals(
    $,
    $("table[width='499']").eq(1),
    awayTeamId,
    homeTeamId,
    resolvePlayer
  );
  const remarks = extractRemarks($);
  return {
    goals: [...home.goals, ...away.goals],
    remarks,
    raw: [...home.rawGoalCells, ...away.rawGoalCells]
  };
}

function absMinute(half, minute) {
  return half === 1 ? minute : minute + 20;
}

function main() {
  const playersPath = join(ROOT, "data/masters/players.json");
  const regsPath = join(ROOT, "data/seasons", SEASON, "player_registrations.json");
  const players = readJson(playersPath);
  const regs = readJson(regsPath);
  const resolver = createResolver(players, regs);
  const byId = loadAllMatches();
  const results = [];

  // Ensure 정민우 for m_71
  const m71meta = byId.get("m_71");
  const jung = resolver.register("t_cheongju", 45, "정민우", m71meta.match.date);

  function applyFromHtml(id, opts = {}) {
    const entry = byId.get(id);
    if (!entry) throw new Error(`missing match ${id}`);
    const { match } = entry;
    const htmlName = opts.htmlName || `${id}.html`;
    const htmlPath = join(HTML_DIR, htmlName);
    const parsed = parseMatchHtml(
      htmlPath,
      match.homeTeamId,
      match.awayTeamId,
      (teamId, shirt, name) => resolver.resolve(teamId, shirt, name)
    );
    let goals = parsed.goals.map((g) => ({
      id: randomUUID(),
      playerId: g.playerId,
      teamId: g.teamId,
      half: g.half,
      minute: g.minute,
      isOwnGoal: Boolean(g.isOwnGoal)
    }));

    // manual extras
    for (const extra of opts.extraGoals || []) {
      goals.push({
        id: randomUUID(),
        playerId: extra.playerId,
        teamId: extra.teamId,
        half: extra.half,
        minute: extra.minute,
        isOwnGoal: Boolean(extra.isOwnGoal)
      });
    }

    // remark goals with explicit player mapping
    if (opts.remarkGoals?.length) {
      for (const rg of opts.remarkGoals) {
        goals.push({
          id: randomUUID(),
          playerId: rg.playerId,
          teamId: rg.teamId,
          half: rg.half,
          minute: rg.minute,
          isOwnGoal: false
        });
      }
    }

    // fail if unresolved playerIds (except explicitly allowed null — none)
    const unresolved = goals.filter((g) => !g.playerId);
    if (unresolved.length) {
      // try recover OG raw cells for m_71-like cases via register already done
      throw new Error(
        `${id}: unresolved playerId x${unresolved.length} ${JSON.stringify(unresolved)}`
      );
    }

    const c = credited(goals, match.homeTeamId, match.awayTeamId);
    const score = opts.score || match.score;
    const ok = c.home === score.home && c.away === score.away;
    match.score = { home: score.home, away: score.away };
    match.goals = goals;
    match.status = "FINISHED";
    if (opts.resultType) match.resultType = opts.resultType;
    if (opts.forfeitReason !== undefined) match.forfeitReason = opts.forfeitReason;

    results.push({
      matchId: id,
      division: entry.division,
      score: match.score,
      goalCount: goals.length,
      credited: `${c.home}-${c.away}`,
      ok,
      remarks: parsed.remarks.combined,
      extras: (opts.extraGoals || []).length + (opts.remarkGoals || []).length
    });
    if (!ok) {
      console.warn(
        `WARN ${id}: credited ${c.home}-${c.away} != score ${score.home}-${score.away}`
      );
    } else {
      console.log(`OK ${id}: ${score.home}-${score.away} goals=${goals.length}`);
    }
  }

  // 1) auto empty fills
  for (const id of AUTO_IDS) applyFromHtml(id);

  // 2) og format fixes
  for (const id of OG_FIX_IDS) applyFromHtml(id);

  // 3) m_71 with 정민우 registered
  applyFromHtml("m_71");

  // 4) m_51 + 부성인 20'
  applyFromHtml("m_51", {
    extraGoals: [
      {
        playerId: "pl_0233",
        teamId: "t_hwaseong",
        half: 1,
        minute: 20,
        isOwnGoal: false
      }
    ]
  });

  // 5) m_94 + 김종문 37' => half2 minute 17
  applyFromHtml("m_94", {
    extraGoals: [
      {
        playerId: "pl_0221",
        teamId: "t_hwaseong",
        half: 2,
        minute: 17,
        isOwnGoal: false
      }
    ]
  });

  // 6) m_104 from refetch html + 장은현 remark goals
  applyFromHtml("m_104", {
    htmlName: "m_104_refetch.html",
    remarkGoals: [
      {
        playerId: "pl_0332",
        teamId: "t_namdong_wfs",
        half: 2,
        minute: 1 // 21'
      },
      {
        playerId: "pl_0332",
        teamId: "t_namdong_wfs",
        half: 2,
        minute: 18 // 38'
      }
    ]
  });

  // 7) m_28 forfeit
  {
    const entry = byId.get("m_28");
    const { match } = entry;
    match.score = { home: 0, away: 3 };
    match.goals = [];
    match.status = "FINISHED";
    match.resultType = "forfeit";
    match.forfeitReason = "홈팀 몰수패";
    results.push({
      matchId: "m_28",
      division: entry.division,
      score: match.score,
      goalCount: 0,
      credited: "0-0",
      ok: true,
      forfeit: true
    });
    console.log("OK m_28: forfeit 0-3");
  }

  // write match files
  const byPath = new Map();
  for (const { match, path } of byId.values()) {
    if (!byPath.has(path)) byPath.set(path, []);
    // rebuild in original order via re-read indices — simpler: group by path from map values sorted by index
  }
  for (const division of ["fk1", "fk2", "wk"]) {
    const path = matchPath(division);
    const matches = readJson(path);
    const updated = matches.map((m) => byId.get(m.id).match);
    writeJson(path, updated);
  }
  writeJson(playersPath, players);
  writeJson(regsPath, regs);

  const failed = results.filter((r) => !r.ok);
  writeJson(REPORT_OUT, {
    generatedAt: new Date().toISOString(),
    applied: results.length,
    failed: failed.map((f) => f.matchId),
    jungMinwoo: jung,
    results
  });

  console.log(
    JSON.stringify(
      {
        applied: results.length,
        failed: failed.length,
        jungMinwoo: jung,
        out: REPORT_OUT
      },
      null,
      2
    )
  );
  if (failed.length) process.exitCode = 1;
}

main();
