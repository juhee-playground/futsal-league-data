/**
 * futsal.or.kr gameLeagueRecord HTML parser.
 *
 * Own-goal rule: if the raw goal cell contains "og" (any case) → isOwnGoal true.
 * Minute: first digit group in the cell. 비고 goals stay separate until mapped.
 */

import { randomUUID } from "node:crypto";

import type { CheerioAPI, Cheerio } from "cheerio";
import type { AnyNode, Element } from "domhandler";

export const GOAL_COL_START = 7;

export type THalfMinute = {
  half: number;
  minute: number;
};

export type TGoal = {
  id: string;
  playerId: string;
  teamId: string;
  half: number;
  minute: number;
  isOwnGoal: boolean;
};

export type TPlayerResolveResult = {
  playerId: string;
  created: boolean;
  player?: { id: string; name: string };
  reg?: unknown;
};

export type TResolvePlayer = (
  teamId: string,
  shirtNumber: string,
  name: string,
  matchDate: string
) => TPlayerResolveResult;

export type TTeamHint = {
  teamId: string;
  name: string;
};

export type TRemarks = {
  home: string;
  away: string;
  combined: string;
  rows: string[];
};

export type TRemarkCard = {
  shirtNumber: string;
  playerName: string;
  absoluteMinute: number;
  kind: string;
};

export type TRemarkGoalCandidate = {
  source: "remarks";
  side: "home" | "away";
  teamId: string | null;
  absoluteMinute: number;
  half: number;
  minute: number;
  playerId: null;
  playerName: string | null;
  shirtNumber: string | null;
  isOwnGoal: false;
  rawSnippet: string;
  mappingStatus: "player_unmapped" | "ready_for_review" | "duplicate_of_cell";
  note?: string;
  duplicateOfCell?: boolean;
};

export function isOwnGoalText(val: string | number): boolean {
  return /og/i.test(String(val));
}

export function parseMinute(val: string | number): THalfMinute | null {
  const match = String(val).match(/(\d+)/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  if (Number.isNaN(n)) return null;
  if (n <= 20) return { half: 1, minute: n };
  if (n <= 40) return { half: 2, minute: n - 20 };
  return { half: 2, minute: 20 };
}

export function collectGoalValues(
  cells: Cheerio<Element>,
  $: CheerioAPI
): string[] {
  const values: string[] = [];
  for (let i = GOAL_COL_START; i < cells.length; i++) {
    const val = $(cells[i]).text().trim();
    if (val) values.push(val);
  }
  return values;
}

export function extractGoals(
  $: CheerioAPI,
  table: Cheerio<AnyNode>,
  teamId: string,
  opponentTeamId: string,
  resolvePlayer: TResolvePlayer,
  matchDate: string
): {
  goals: TGoal[];
  created: TPlayerResolveResult[];
  rawGoalCells: Array<{
    shirtNumber: string;
    playerName: string;
    teamId: string;
    raw: string;
    isOwnGoal: boolean;
    parsed: THalfMinute | null;
  }>;
} {
  const goals: TGoal[] = [];
  const created: TPlayerResolveResult[] = [];
  const rawGoalCells: Array<{
    shirtNumber: string;
    playerName: string;
    teamId: string;
    raw: string;
    isOwnGoal: boolean;
    parsed: THalfMinute | null;
  }> = [];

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
        parsed,
      });
      if (!parsed) continue;

      goals.push({
        id: randomUUID(),
        playerId: resolved.playerId,
        teamId: ownGoal && opponentTeamId ? opponentTeamId : teamId,
        half: parsed.half,
        minute: parsed.minute,
        isOwnGoal: ownGoal,
      });
    }
  });

  return { goals, created, rawGoalCells };
}

export function extractRemarks($: CheerioAPI): TRemarks {
  const rows: string[] = [];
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

export function extractRemarkCards(remarkText: string): TRemarkCard[] {
  const text = String(remarkText || "");
  const cards: TRemarkCard[] = [];
  const re = /(\d+)\s*번\s*([가-힣A-Za-z·]+)\s*(\d+)\s*분\s*(경고|퇴장)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    cards.push({
      shirtNumber: match[1],
      playerName: match[2],
      absoluteMinute: Number(match[3]),
      kind: match[4],
    });
  }
  return cards;
}

export function extractRemarkGoalCandidates(
  remarkText: string,
  side: "home" | "away",
  sideTeamId: string | null
): TRemarkGoalCandidate[] {
  const text = String(remarkText || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return [];

  const cards = extractRemarkCards(text);
  const cardKeys = new Set(
    cards.map((c) => `${c.shirtNumber}|${c.playerName}|${c.absoluteMinute}`)
  );

  const candidates: TRemarkGoalCandidate[] = [];
  const goalPhraseRe =
    /(?:(\d+)\s*번\s*([가-힣A-Za-z·]+)\s+)?((?:\d+\s*분\s*,?\s*)+)\s*득점/g;
  let match: RegExpExecArray | null;
  while ((match = goalPhraseRe.exec(text)) !== null) {
    const shirtNumber = match[1] ?? null;
    const playerName = match[2] ?? null;
    const minuteChunk = match[3];
    const minutes = [...minuteChunk.matchAll(/(\d+)\s*분/g)].map((m) =>
      Number(m[1])
    );
    for (const absoluteMinute of minutes) {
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
          : "비고에 득점 분만 기재됨 — 선수 미지정 (경고 선수와 연결 금지)",
      });
    }
  }
  return candidates;
}

export function extractRemarkGoalsFromSides(
  remarks: TRemarks,
  homeTeamId: string,
  awayTeamId: string
): TRemarkGoalCandidate[] {
  return [
    ...extractRemarkGoalCandidates(remarks.home, "home", homeTeamId),
    ...extractRemarkGoalCandidates(remarks.away, "away", awayTeamId),
  ];
}

export function dedupeRemarkGoalsAgainstCellGoals(
  remarkGoals: TRemarkGoalCandidate[],
  cellGoals: Array<Pick<TGoal, "teamId" | "half" | "minute" | "isOwnGoal">>
): TRemarkGoalCandidate[] {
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
      mappingStatus: duplicateOfCell ? "duplicate_of_cell" : g.mappingStatus,
    };
  });
}

export function extractOwnGoalsFromNotes(
  $: CheerioAPI,
  teams: TTeamHint[],
  homeTeamId: string,
  awayTeamId: string,
  resolvePlayer: TResolvePlayer,
  matchDate: string
): { goals: TGoal[]; created: TPlayerResolveResult[]; remarks: TRemarks } {
  const remarks = extractRemarks($);
  const text = [remarks.combined, $("body").text()]
    .join(" ")
    .replace(/비고/g, " ")
    .replace(/\s+/g, " ");
  const re =
    /([가-힣A-Za-z0-9]+)\s+(\d+)번\s+([가-힣A-Za-z·]+)\s+(\d+)분\s*-\s*OG/gi;
  const goals: TGoal[] = [];
  const created: TPlayerResolveResult[] = [];
  let match: RegExpExecArray | null;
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
      isOwnGoal: true,
    });
  }
  return { goals, created, remarks };
}

export function resolveTeamIdByLabel(
  label: string,
  teams: TTeamHint[]
): string | null {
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
    .filter((row): row is { teamId: string; score: number } => row !== null)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.teamId ?? null;
}

export function extractMatchMeta($: CheerioAPI): {
  score: { home: number; away: number };
  matchDate: string | null;
  gameNumber: number | null;
  teamNames: string[];
} {
  const scores = $(".record_20")
    .map((_, el) => Number($(el).text().trim()))
    .get();
  const body = $("body").text().replace(/\s+/g, " ");
  const dateMatch = body.match(/(20\d{2}-\d{2}-\d{2})/);
  const gameNoMatch = body.match(/경기번호\s*(\d+)/);

  const teamNames: string[] = [];
  $("td.record_text_bg").each((_, el) => {
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (
      t &&
      /FS|풋살|불스|덴포스|제너|LBFS|WFS|위민|시민/.test(t) &&
      t.length < 40
    ) {
      teamNames.push(t);
    }
  });

  return {
    score: { home: scores[0] || 0, away: scores[1] || 0 },
    matchDate: dateMatch?.[1] ?? null,
    gameNumber: gameNoMatch ? Number(gameNoMatch[1]) : null,
    teamNames: [...new Set(teamNames)].slice(0, 4),
  };
}

export function mergeGoals(primary: TGoal[], extras: TGoal[]): TGoal[] {
  const key = (g: TGoal) =>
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
