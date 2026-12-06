#!/usr/bin/env node
/**
 * Re-crawl baseline 31 score-mismatch matches (2025-2026).
 * Does NOT write to data/. Writes review reports only.
 *
 * Usage:
 *   node recrawl-mismatch-31.mjs
 *   node recrawl-mismatch-31.mjs --ids m_40,m_51
 */
import axios from "axios";
import { load } from "cheerio";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import {
  extractGoals,
  extractMatchMeta,
  extractOwnGoalsFromNotes,
  extractRemarks,
  mergeGoals
} from "./record-parser.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SEASON_ID = "2025-2026";
const BASE_URL = "http://www.futsal.or.kr/gameLeagueRecord.action";
const OUT_DIR = join(
  ROOT,
  "migration/stage-masters/reports/recrawl-mismatch-31"
);
const PREV = join(
  ROOT,
  "migration/stage-masters/reports/data-integrity-review.json"
);

const LEAGUE_CONFIG = {
  fk1: { league_seq: 108, league_type: 10 },
  fk2: { league_seq: 109, league_type: 10 },
  wk: { league_seq: 110, league_type: 11 }
};

const TEAM_CLUB_IDS = {
  t_gangwon: "gwFSclub",
  t_goyang: "GoyangBulls",
  t_nowon: "fsseoul",
  t_eunpyeong: "eunpyeongfs",
  t_gyeonggi: "LBFS",
  t_jeonju: "jeonjumag",
  t_yongin: "yongintmt",
  t_hwaseong: "hwaseongFS",
  t_gumi: "yesgumi",
  t_daegu: "daeguFS",
  t_gunsan: "gunsanfs",
  t_jecheon: "jecheonFutsal",
  t_cheongju: "CHFS",
  t_namdong: "agonFutsal",
  t_hwaseong_wfs: "hwaseong_WFS",
  t_namdong_wfs: "IncheonFSwomen",
  t_goyang_wfs: "GoyangBullsWomen"
};

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", "utf-8");
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadBaseline31() {
  const prev = readJson(PREV);
  return prev.scoreMismatch.baseline31_sumCriterion;
}

function loadTargetMatches(matchIds) {
  const idSet = new Set(matchIds);
  const found = [];
  for (const division of ["fk1", "fk2", "wk"]) {
    const path = join(
      ROOT,
      "data/seasons",
      SEASON_ID,
      "division",
      division,
      "matches.json"
    );
    for (const match of readJson(path)) {
      if (!idSet.has(match.id)) continue;
      found.push({ ...match, _division: division, _season: SEASON_ID });
    }
  }
  return found.sort(
    (a, b) =>
      Number(String(a.id).replace(/^m_/, "")) -
      Number(String(b.id).replace(/^m_/, ""))
  );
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
  return (teamId, shirtNumber, name) => {
    const playerId =
      byTeamShirt.get(`${teamId}#${shirtNumber}`) ||
      byTeamName.get(`${teamId}#${name}`) ||
      null;
    if (!playerId) {
      return {
        playerId: null,
        created: false,
        unresolved: { teamId, shirtNumber, name }
      };
    }
    return { playerId, created: false };
  };
}

function goalSig(g) {
  return {
    playerId: g.playerId ?? null,
    teamId: g.teamId,
    half: g.half,
    minute: g.minute,
    isOwnGoal: Boolean(g.isOwnGoal)
  };
}

function sigKey(s) {
  return `${s.playerId}|${s.teamId}|${s.half}|${s.minute}|${s.isOwnGoal}`;
}

function compareGoals(existing, crawled) {
  const a = existing.map(goalSig);
  const b = crawled.map(goalSig);
  const aKeys = a.map(sigKey);
  const bKeys = b.map(sigKey);
  const aCount = new Map();
  const bCount = new Map();
  for (const k of aKeys) aCount.set(k, (aCount.get(k) || 0) + 1);
  for (const k of bKeys) bCount.set(k, (bCount.get(k) || 0) + 1);
  const missing = [];
  const extra = [];
  for (const [k, n] of aCount) {
    const m = bCount.get(k) || 0;
    for (let i = 0; i < n - m; i++) missing.push(k);
  }
  for (const [k, n] of bCount) {
    const m = aCount.get(k) || 0;
    for (let i = 0; i < n - m; i++) extra.push(k);
  }
  const existingOg = a.filter((g) => g.isOwnGoal);
  const crawledOg = b.filter((g) => g.isOwnGoal);
  const newOwnGoals = crawledOg.filter(
    (g) => !existingOg.some((e) => sigKey(e) === sigKey(g))
  );
  return {
    equal: missing.length === 0 && extra.length === 0,
    missing,
    extra,
    existingCount: a.length,
    crawledCount: b.length,
    existingOwnGoalCount: existingOg.length,
    crawledOwnGoalCount: crawledOg.length,
    newOwnGoals
  };
}

function creditedTotals(goals, homeTeamId, awayTeamId) {
  return {
    home: goals.filter((g) => g.teamId === homeTeamId).length,
    away: goals.filter((g) => g.teamId === awayTeamId).length
  };
}

async function crawlOne(match, resolvePlayer, teams) {
  const league = LEAGUE_CONFIG[match._division];
  if (!league?.league_seq) {
    return { ok: false, error: `missing league config for ${match._division}` };
  }
  const club1 = TEAM_CLUB_IDS[match.homeTeamId];
  const club2 = TEAM_CLUB_IDS[match.awayTeamId];
  if (!club1 || !club2) {
    return {
      ok: false,
      error: `missing club id for ${match.homeTeamId}/${match.awayTeamId}`
    };
  }
  if (!Number.isInteger(match.gameNumber)) {
    return { ok: false, error: `missing gameNumber` };
  }

  const url = `${BASE_URL}?club1_id=${club1}&club2_id=${club2}&league_seq=${league.league_seq}&league_type=${league.league_type}&game_number=${match.gameNumber}`;

  const { data: html } = await axios.get(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Referer: "http://www.futsal.or.kr"
    },
    timeout: 30000
  });

  const $ = load(html);
  const meta = extractMatchMeta($);
  const remarks = extractRemarks($);
  const homeTable = $("table[width='499']").eq(0);
  const awayTable = $("table[width='499']").eq(1);
  const home = extractGoals(
    $,
    homeTable,
    match.homeTeamId,
    match.awayTeamId,
    resolvePlayer,
    match.date
  );
  const away = extractGoals(
    $,
    awayTable,
    match.awayTeamId,
    match.homeTeamId,
    resolvePlayer,
    match.date
  );
  const notes = extractOwnGoalsFromNotes(
    $,
    teams,
    match.homeTeamId,
    match.awayTeamId,
    resolvePlayer,
    match.date
  );
  const goals = mergeGoals([...home.goals, ...away.goals], notes.goals).map(
    (g) => ({
      ...g,
      // keep unresolved marker as null playerId
      playerId: g.playerId
    })
  );

  const unresolved = [
    ...home.created,
    ...away.created,
    ...notes.created
  ].flatMap((c) => (c.unresolved ? [c.unresolved] : []));
  // also collect from raw if playerId null
  const nullPlayers = goals.filter((g) => g.playerId == null);

  const matchOk =
    meta.matchDate === match.date &&
    (meta.gameNumber == null || meta.gameNumber === match.gameNumber);

  const htmlPath = join(OUT_DIR, "html", `${match.id}.html`);
  writeFileSync(htmlPath, html, "utf-8");

  return {
    ok: true,
    url,
    matchOk,
    meta,
    remarks,
    goals,
    rawGoalCells: [...home.rawGoalCells, ...away.rawGoalCells],
    unresolvedPlayers: [
      ...unresolved,
      ...nullPlayers.map((g) => ({
        teamId: g.teamId,
        note: "playerId unresolved after crawl"
      }))
    ],
    htmlPath: `html/${match.id}.html`
  };
}

function buildMarkdown(report) {
  const lines = [
    "# 불일치 31경기 재크롤링 비교 리포트",
    "",
    `- 생성: \`${report.generatedAt}\``,
    `- 시즌: \`${SEASON_ID}\``,
    `- 대상: **${report.targetCount}**경기 (baseline31)`,
    `- 성공: **${report.successCount}** / 실패: **${report.failCount}**`,
    `- 데이터 덮어쓰기: **없음** (검토용 리포트만 생성)`,
    "",
    "## 파싱 규칙",
    "",
    "- 득점 셀 `12(og` / `12(og)` → `isOwnGoal: true`, 분은 `12`",
    "- `(og)` 없으면 `isOwnGoal: false`",
    "- 자책골 `teamId` = 상대팀(득점 인정 팀)",
    "- 비고: 홈/원정 테이블 하단 `비고` 행 원문 수집 (임의 수정 없음)",
    "",
    "## 요약",
    "",
    `| 항목 | 건수 |`,
    `|---|---:|`,
    `| Goal 동일 | ${report.summary.goalsEqual} |`,
    `| Goal 변경 | ${report.summary.goalsChanged} |`,
    `| 신규 자책골 발견 | ${report.summary.newOwnGoalMatches} |`,
    `| 공식 스코어 vs Goal 불일치(재크롤) | ${report.summary.scoreMismatchAfter} |`,
    `| 비고 내용 있음 | ${report.summary.remarksNonEmpty} |`,
    `| 확인 불가/실패 | ${report.summary.unverifiable} |`,
    "",
    "## 경기별 결과",
    "",
    "| 경기 ID | 디비전 | 날짜 | 대진 | 기존 점수 | 재크롤 점수 | 기존 Goal | 재크롤 Goal | 신규 OG | 비고 | 상태 |",
    "|---|---|---|---|---|---|---|---|---|---|---|"
  ];

  for (const row of report.matches) {
    if (!row.ok) {
      lines.push(
        `| ${row.matchId} | ${row.division} | ${row.date} | ${row.fixture} | ${row.existingScore} | - | ${row.existingGoalCount} | - | - | - | 실패: ${row.error} |`
      );
      continue;
    }
    const remarksPreview = (row.remarks?.combined || "")
      .replace(/\n/g, " / ")
      .slice(0, 40);
    lines.push(
      `| ${row.matchId} | ${row.division} | ${row.date} | ${row.fixture} | ${row.existingScore} | ${row.crawledScore} | ${row.existingGoalCount} | ${row.crawledGoalCount} | ${row.newOwnGoalCount} | ${remarksPreview || "(빈값)"} | ${row.status} |`
    );
  }

  lines.push("", "## 상세", "");
  for (const row of report.matches) {
    lines.push(`### ${row.matchId} — ${row.fixture}`, "");
    if (!row.ok) {
      lines.push(`- 실패: ${row.error}`, "");
      continue;
    }
    lines.push(
      `- URL: ${row.url}`,
      `- 매칭: date=${row.meta?.matchDate} game#=${row.meta?.gameNumber} (expected ${row.date} / ${row.gameNumber})`,
      `- 기존 score ${row.existingScore} / goals ${row.existingGoalCount} (credited ${row.existingCredited})`,
      `- 재크롤 score ${row.crawledScore} / goals ${row.crawledGoalCount} (credited ${row.crawledCredited})`,
      `- Goal 비교: ${row.goalCompare.equal ? "동일" : "변경"} (missing ${row.goalCompare.missing.length}, extra ${row.goalCompare.extra.length})`,
      `- 신규 자책골: ${row.newOwnGoalCount}`,
      `- 공식 vs Goal(재크롤): ${row.scoreGoalMismatch ? "불일치" : "일치"}`,
      ""
    );
    lines.push("비고 원문", "");
    lines.push("```");
    lines.push(row.remarks?.combined || "");
    lines.push("```", "");
    if (row.remarksInsights?.length) {
      lines.push("비고에서 확인한 정보", "");
      for (const tip of row.remarksInsights) lines.push(`- ${tip}`);
      lines.push("");
    }
    if (row.goalCompare.newOwnGoals?.length) {
      lines.push("신규 자책골", "");
      lines.push("| playerId | teamId | half | minute |", "|---|---|---|---|");
      for (const g of row.goalCompare.newOwnGoals) {
        lines.push(
          `| ${g.playerId} | ${g.teamId} | ${g.half} | ${g.minute} |`
        );
      }
      lines.push("");
    }
    if (!row.goalCompare.equal) {
      lines.push("기존 Goal 시그니처 대비 변경", "");
      if (row.goalCompare.missing.length) {
        lines.push("- 재크롤에서 없음: " + row.goalCompare.missing.join(", "));
      }
      if (row.goalCompare.extra.length) {
        lines.push("- 재크롤에서 추가: " + row.goalCompare.extra.join(", "));
      }
      lines.push("");
    }
    lines.push("재크롤 Goal 목록", "");
    lines.push(
      "| playerId | teamId | half | minute | isOwnGoal |",
      "|---|---|---|---|---|"
    );
    for (const g of row.crawledGoals) {
      lines.push(
        `| ${g.playerId} | ${g.teamId} | ${g.half} | ${g.minute} | ${g.isOwnGoal} |`
      );
    }
    lines.push("");
  }

  lines.push(
    "## 최종",
    "",
    "- 이 리포트는 검토용이며 `data/` 및 migration stage JSON을 수정하지 않았다.",
    "- 반영 여부는 별도 승인 후 진행한다.",
    ""
  );
  return lines.join("\n");
}

function analyzeRemarks(remarks, crawledGoals) {
  const insights = [];
  const text = remarks?.combined || "";
  if (!text) {
    insights.push("비고 없음(빈 값)");
    return insights;
  }
  if (/T\.O|타임아웃/i.test(text)) insights.push("타임아웃(T.O) 기록 있음");
  if (/경고|퇴장|YC|RC/i.test(text)) insights.push("경고/퇴장 관련 문구 있음");
  if (/\bOG\b|자책|\(og/i.test(text)) insights.push("비고에 자책골(OG) 언급 있음");
  const minuteHits = [...text.matchAll(/(\d+)\s*분/g)].map((m) => Number(m[1]));
  if (minuteHits.length) {
    insights.push(`비고 언급 분: ${[...new Set(minuteHits)].join(", ")}`);
    const goalAbs = new Set(
      crawledGoals.map((g) => (g.half === 1 ? g.minute : g.minute + 20))
    );
    const onlyInRemarks = minuteHits.filter((m) => !goalAbs.has(m));
    if (onlyInRemarks.length) {
      insights.push(
        `비고 분만 Goal에 없음(확인 필요): ${[...new Set(onlyInRemarks)].join(", ")}`
      );
    }
  }
  return insights;
}

async function main() {
  const args = process.argv.slice(2);
  const idsIdx = args.indexOf("--ids");
  const only =
    idsIdx >= 0
      ? args[idsIdx + 1].split(",").map((s) => s.trim()).filter(Boolean)
      : null;

  const baseline31 = loadBaseline31();
  const targetIds = only ?? baseline31;
  const matches = loadTargetMatches(targetIds);
  const teamsMaster = readJson(join(ROOT, "data/masters/teams.json"));
  const teamNames = Object.fromEntries(teamsMaster.map((t) => [t.id, t.name]));
  const teamHints = readJson(
    join(ROOT, "data/seasons", SEASON_ID, "team_seasons.json")
  ).map((t) => ({ teamId: t.teamId, name: t.name }));
  const players = readJson(join(ROOT, "data/masters/players.json"));
  const regs = readJson(
    join(ROOT, "data/seasons", SEASON_ID, "player_registrations.json")
  );
  const resolvePlayer = createResolver(players, regs);

  mkdirSync(join(OUT_DIR, "html"), { recursive: true });

  // Unique request key = league_seq + game_number (+ clubs). Dates may duplicate; URLs do not.
  const seenUrls = new Set();
  const rows = [];

  console.log(`targets=${matches.length} (baseline31=${baseline31.length})`);

  for (const match of matches) {
    const fixture = `${teamNames[match.homeTeamId] ?? match.homeTeamId} vs ${
      teamNames[match.awayTeamId] ?? match.awayTeamId
    }`;
    const existingGoals = match.goals || [];
    const existingScore = match.score || { home: null, away: null };
    const existingCredited = creditedTotals(
      existingGoals,
      match.homeTeamId,
      match.awayTeamId
    );

    let crawled;
    try {
      crawled = await crawlOne(match, resolvePlayer, teamHints);
    } catch (err) {
      crawled = { ok: false, error: err.message };
    }

    if (!crawled.ok) {
      rows.push({
        ok: false,
        matchId: match.id,
        division: match._division,
        date: match.date,
        fixture,
        existingScore: `${existingScore.home}-${existingScore.away}`,
        existingGoalCount: existingGoals.length,
        error: crawled.error
      });
      console.log(`FAIL ${match.id}: ${crawled.error}`);
      await delay(400);
      continue;
    }

    if (seenUrls.has(crawled.url)) {
      console.warn(`duplicate URL skipped body re-parse note: ${crawled.url}`);
    }
    seenUrls.add(crawled.url);

    const goalCompare = compareGoals(existingGoals, crawled.goals);
    const crawledCredited = creditedTotals(
      crawled.goals,
      match.homeTeamId,
      match.awayTeamId
    );
    const scoreGoalMismatch =
      crawled.meta.score.home !== crawledCredited.home ||
      crawled.meta.score.away !== crawledCredited.away;
    const remarksInsights = analyzeRemarks(crawled.remarks, crawled.goals);

    let status = "ok";
    if (!crawled.matchOk) status = "확인불가(메타 불일치)";
    else if (!goalCompare.equal) status = "Goal 변경";
    else if (scoreGoalMismatch) status = "스코어-Goal 불일치";
    else status = "동일";

    rows.push({
      ok: true,
      matchId: match.id,
      division: match._division,
      date: match.date,
      gameNumber: match.gameNumber,
      fixture,
      url: crawled.url,
      meta: crawled.meta,
      matchOk: crawled.matchOk,
      existingScore: `${existingScore.home}-${existingScore.away}`,
      crawledScore: `${crawled.meta.score.home}-${crawled.meta.score.away}`,
      existingGoalCount: existingGoals.length,
      crawledGoalCount: crawled.goals.length,
      existingCredited: `${existingCredited.home}-${existingCredited.away}`,
      crawledCredited: `${crawledCredited.home}-${crawledCredited.away}`,
      goalCompare,
      newOwnGoalCount: goalCompare.newOwnGoals.length,
      remarks: crawled.remarks,
      remarksInsights,
      scoreGoalMismatch,
      crawledGoals: crawled.goals.map(goalSig),
      existingGoals: existingGoals.map(goalSig),
      rawGoalCells: crawled.rawGoalCells,
      unresolvedPlayers: crawled.unresolvedPlayers,
      htmlPath: crawled.htmlPath,
      status
    });

    console.log(
      `${status.padEnd(16)} ${match.id} goals ${existingGoals.length}->${crawled.goals.length} og+${goalCompare.newOwnGoals.length} remarks=${JSON.stringify(crawled.remarks.combined)}`
    );
    await delay(500);
  }

  const summary = {
    goalsEqual: rows.filter((r) => r.ok && r.goalCompare.equal).length,
    goalsChanged: rows.filter((r) => r.ok && !r.goalCompare.equal).length,
    newOwnGoalMatches: rows.filter((r) => r.ok && r.newOwnGoalCount > 0).length,
    scoreMismatchAfter: rows.filter((r) => r.ok && r.scoreGoalMismatch).length,
    remarksNonEmpty: rows.filter((r) => r.ok && r.remarks?.combined).length,
    unverifiable: rows.filter((r) => !r.ok || r.status.includes("확인불가"))
      .length
  };

  const report = {
    generatedAt: new Date().toISOString(),
    seasonId: SEASON_ID,
    targetCount: matches.length,
    successCount: rows.filter((r) => r.ok).length,
    failCount: rows.filter((r) => !r.ok).length,
    baseline31: baseline31,
    summary,
    matches: rows,
    note: "No writes to data/ or migration stage JSON."
  };

  writeJson(join(OUT_DIR, "recrawl-comparison.json"), report);
  writeFileSync(join(OUT_DIR, "recrawl-comparison.md"), buildMarkdown(report), "utf-8");
  console.log(`\nWrote ${OUT_DIR}/recrawl-comparison.md`);
  console.log(JSON.stringify({ ...summary, success: report.successCount, fail: report.failCount }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
