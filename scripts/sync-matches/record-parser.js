/**
 * futsal.or.kr gameLeagueRecord HTML parser.
 *
 * Own-goal rule (simple): if the raw goal cell contains "og" (any case) → isOwnGoal true.
 *
 * Goal cell examples:
 *   "12"      → minute 12, isOwnGoal false
 *   "12(og"   → minute 12, isOwnGoal true  (closing ')' often truncated)
 *   "12(og)"  → minute 12, isOwnGoal true
 *   "og(4)"   → minute 4,  isOwnGoal true
 *   "og(1)"   → minute 1,  isOwnGoal true
 *   "og(19"   → minute 19, isOwnGoal true
 *   "22(og"   → absolute minute 22 → half 2 / minute 2, isOwnGoal true
 *
 * Minute: first digit group in the cell (before or after og).
 * 비고: table row labeled 비/고 (문자 사이 br), content kept as raw text.
 */

import { randomUUID } from "crypto";

export const GOAL_COL_START = 7;

/** @param {string|number} val */
export function isOwnGoalText(val) {
  return /og/i.test(String(val));
}

/**
 * Extract absolute minute from a goal cell, then map to { half, minute }.
 * @param {string|number} val
 * @returns {{ half: number, minute: number } | null}
 */
export function parseMinute(val) {
  const match = String(val).match(/(\d+)/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  if (Number.isNaN(n)) return null;
  if (n <= 20) return { half: 1, minute: n };
  if (n <= 40) return { half: 2, minute: n - 20 };
  return { half: 2, minute: 20 };
}

export function collectGoalValues(cells, $) {
  const values = [];
  for (let i = GOAL_COL_START; i < cells.length; i++) {
    const val = $(cells[i]).text().trim();
    if (val) values.push(val);
  }
  return values;
}

/**
 * Extract goals from one side's roster table.
 * Own-goal credit goes to opponentTeamId.
 */
export function extractGoals(
  $,
  table,
  teamId,
  opponentTeamId,
  resolvePlayer,
  matchDate
) {
  const goals = [];
  const created = [];
  const rawGoalCells = [];

  table.find("tr").each((_, row) => {
    const cells = $(row).find("td.record_text_bg2");
    if (cells.length < GOAL_COL_START + 1) return;

    const number = $(cells[0]).text().trim();
    const name = $(cells[1]).text().trim();
    if (!number || !name) return;

    const values = collectGoalValues(cells, $);
    if (!values.length) return;

    const resolved = resolvePlayer(teamId, number, name, matchDate);
    if (resolved.created) created.push(resolved);

    for (const val of values) {
      const ownGoal = isOwnGoalText(val);
      const parsed = parseMinute(val);
      rawGoalCells.push({
        shirtNumber: number,
        playerName: name,
        teamId,
        raw: val,
        isOwnGoal: ownGoal,
        parsed
      });
      if (!parsed) continue;

      goals.push({
        id: randomUUID(),
        playerId: resolved.playerId,
        teamId: ownGoal && opponentTeamId ? opponentTeamId : teamId,
        half: parsed.half,
        minute: parsed.minute,
        isOwnGoal: ownGoal
      });
    }
  });

  return { goals, created, rawGoalCells };
}

/**
 * Extract 비고 rows from home/away roster tables.
 * Label cell contains 비<br>고 (vertical text).
 * @returns {{ home: string, away: string, combined: string, rows: string[] }}
 */
export function extractRemarks($) {
  const rows = [];
  $("tr").each((_, tr) => {
    const label = $(tr)
      .children("td")
      .first()
      .text()
      .replace(/\s+/g, "");
    if (label !== "비고") return;
    const content = $(tr)
      .children("td")
      .eq(1)
      .text()
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .trim();
    rows.push(content);
  });

  const home = rows[0] ?? "";
  const away = rows[1] ?? "";
  const combined = rows.filter(Boolean).join("\n").trim();
  return { home, away, combined, rows };
}

/**
 * Parse card notes from a single 비고 string.
 * Example: "37번 장은현 25분경고"
 * These must NEVER be treated as goals.
 */
export function extractRemarkCards(remarkText) {
  const text = String(remarkText || "");
  const cards = [];
  const re =
    /(\d+)\s*번\s*([가-힣A-Za-z·]+)\s*(\d+)\s*분\s*(경고|퇴장)/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    cards.push({
      shirtNumber: match[1],
      playerName: match[2],
      absoluteMinute: Number(match[3]),
      kind: match[4]
    });
  }
  return cards;
}

/**
 * Parse unnamed/named goal mentions from a single 비고 string.
 *
 * Supported goal phrases:
 *   "21분, 38분 득점"
 *   "21분 38분 득점"
 *   "21분,38분득점"
 *
 * Team is taken from which side's 비고 row this text came from.
 * Player is set ONLY when the goal phrase itself names a scorer.
 * Nearby card notes (e.g. "37번 장은현 25분경고") are NOT used as scorers.
 *
 * @returns {Array<{
 *   source: 'remarks',
 *   side: 'home'|'away',
 *   teamId: string|null,
 *   absoluteMinute: number,
 *   half: number,
 *   minute: number,
 *   playerId: null,
 *   playerName: string|null,
 *   shirtNumber: string|null,
 *   isOwnGoal: false,
 *   rawSnippet: string,
 *   mappingStatus: 'player_unmapped'|'ready_for_review'
 * }>}
 */
export function extractRemarkGoalCandidates(
  remarkText,
  side,
  sideTeamId
) {
  const text = String(remarkText || "").replace(/\s+/g, " ").trim();
  if (!text) return [];

  const cards = extractRemarkCards(text);
  const cardKeys = new Set(
    cards.map((c) => `${c.shirtNumber}|${c.playerName}|${c.absoluteMinute}`)
  );

  const candidates = [];
  const goalPhraseRe =
    /(?:(\d+)\s*번\s*([가-힣A-Za-z·]+)\s+)?((?:\d+\s*분\s*,?\s*)+)\s*득점/g;
  let match;
  while ((match = goalPhraseRe.exec(text)) !== null) {
    const shirtNumber = match[1] ?? null;
    const playerName = match[2] ?? null;
    const minuteChunk = match[3];
    const minutes = [...minuteChunk.matchAll(/(\d+)\s*분/g)].map((m) =>
      Number(m[1])
    );
    for (const absoluteMinute of minutes) {
      // Ignore if this minute+player is actually a card note only.
      if (
        shirtNumber &&
        playerName &&
        cardKeys.has(`${shirtNumber}|${playerName}|${absoluteMinute}`)
      ) {
        continue;
      }
      const parsed = parseMinute(String(absoluteMinute));
      if (!parsed) continue;
      const named = Boolean(shirtNumber && playerName);
      candidates.push({
        source: "remarks",
        side,
        teamId: sideTeamId ?? null,
        absoluteMinute,
        half: parsed.half,
        minute: parsed.minute,
        playerId: null,
        playerName: named ? playerName : null,
        shirtNumber: named ? shirtNumber : null,
        isOwnGoal: false,
        rawSnippet: match[0].trim(),
        mappingStatus: named ? "ready_for_review" : "player_unmapped",
        note: named
          ? "비고에 선수+득점이 함께 기재됨 — 등록 대조 후 반영 후보"
          : "비고에 득점 분만 기재됨 — 선수 미지정 (경고 선수와 연결 금지)"
      });
    }
  }
  return candidates;
}

/**
 * Extract remark goal candidates from home/away 비고 rows.
 */
export function extractRemarkGoalsFromSides(
  remarks,
  homeTeamId,
  awayTeamId
) {
  return [
    ...extractRemarkGoalCandidates(remarks.home, "home", homeTeamId),
    ...extractRemarkGoalCandidates(remarks.away, "away", awayTeamId)
  ];
}

/**
 * Drop remark candidates that already exist in cell goals
 * (same credited team + half + minute).
 */
export function dedupeRemarkGoalsAgainstCellGoals(remarkGoals, cellGoals) {
  const cellKeys = new Set(
    (cellGoals || []).map(
      (g) => `${g.teamId}|${g.half}|${g.minute}|${Boolean(g.isOwnGoal)}`
    )
  );
  return (remarkGoals || []).map((g) => {
    const key = `${g.teamId}|${g.half}|${g.minute}|${Boolean(g.isOwnGoal)}`;
    const duplicateOfCell = cellKeys.has(key);
    return {
      ...g,
      duplicateOfCell,
      mappingStatus: duplicateOfCell ? "duplicate_of_cell" : g.mappingStatus
    };
  });
}

/** Notes-pattern OG: "청주 6번 박성민 24분 - OG" */
export function extractOwnGoalsFromNotes(
  $,
  teams,
  homeTeamId,
  awayTeamId,
  resolvePlayer,
  matchDate
) {
  const remarks = extractRemarks($);
  const text = [remarks.combined, $("body").text()]
    .join(" ")
    .replace(/비고/g, " ")
    .replace(/\s+/g, " ");
  const re =
    /([가-힣A-Za-z0-9]+)\s+(\d+)번\s+([가-힣A-Za-z·]+)\s+(\d+)분\s*-\s*OG/gi;
  const goals = [];
  const created = [];
  let match;
  while ((match = re.exec(text)) !== null) {
    const [, teamLabel, shirt, name, minuteRaw] = match;
    const scorerTeamId = resolveTeamIdByLabel(teamLabel, teams);
    if (!scorerTeamId) continue;
    const creditedTeamId =
      scorerTeamId === homeTeamId
        ? awayTeamId
        : scorerTeamId === awayTeamId
          ? homeTeamId
          : null;
    if (!creditedTeamId) continue;
    const parsed = parseMinute(minuteRaw);
    if (!parsed) continue;
    const resolved = resolvePlayer(
      scorerTeamId,
      shirt,
      name.trim(),
      matchDate
    );
    if (resolved.created) created.push(resolved);
    goals.push({
      id: randomUUID(),
      playerId: resolved.playerId,
      teamId: creditedTeamId,
      half: parsed.half,
      minute: parsed.minute,
      isOwnGoal: true
    });
  }
  return { goals, created, remarks };
}

export function resolveTeamIdByLabel(label, teams) {
  const raw = String(label).trim();
  const ranked = teams
    .map((t) => {
      if (t.name === raw) return { teamId: t.teamId, score: 100 };
      if (t.name.startsWith(raw))
        return { teamId: t.teamId, score: 80 + raw.length };
      if (t.name.includes(raw))
        return { teamId: t.teamId, score: 50 + raw.length };
      if (raw.includes(t.name)) return { teamId: t.teamId, score: 40 };
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.teamId ?? null;
}

export function extractMatchMeta($) {
  const scores = $(".record_20")
    .map((_, el) => Number($(el).text().trim()))
    .get();
  const body = $("body").text().replace(/\s+/g, " ");
  const dateMatch = body.match(/(20\d{2}-\d{2}-\d{2})/);
  const gameNoMatch = body.match(/경기번호\s*(\d+)/);
  const homeName =
    $("td.record_text_bg")
      .filter((_, el) => $(el).text().includes("클럽") || $(el).text().trim().length > 2)
      .eq(0)
      .text()
      .trim() || null;

  // Team names appear in the scoreboard block
  const teamNames = [];
  $("td.record_text_bg").each((_, el) => {
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t && /FS|풋살|불스|덴포스|제너|LBFS|WFS|위민|시민/.test(t) && t.length < 40) {
      teamNames.push(t);
    }
  });

  return {
    score: { home: scores[0] || 0, away: scores[1] || 0 },
    matchDate: dateMatch?.[1] ?? null,
    gameNumber: gameNoMatch ? Number(gameNoMatch[1]) : null,
    teamNames: [...new Set(teamNames)].slice(0, 4)
  };
}

/**
 * Deduplicate goals that appear both in cells and notes (same player/half/minute/og).
 */
export function mergeGoals(primary, extras) {
  const key = (g) =>
    `${g.playerId}|${g.teamId}|${g.half}|${g.minute}|${Boolean(g.isOwnGoal)}`;
  const seen = new Set(primary.map(key));
  const merged = [...primary];
  for (const g of extras) {
    const k = key(g);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(g);
  }
  return merged;
}
