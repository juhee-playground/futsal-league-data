/**
 * Global match ID helpers.
 * Format: m_1, m_2, … (prefix + sequential number, no zero-padding).
 * gameNumber is the external futsal.or.kr game_number — never parsed from id.
 */

export const MATCH_ID_PREFIX = "m_";
export const MATCH_ID_SEQ_PATH = "data/masters/match-id-seq.json";

/** No leading zeros: m_1 … m_208 (not m_01 / m_0001). */
const MATCH_ID_RE = /^m_[1-9]\d*$/;

export type TMatchIdSeq = {
  readonly prefix?: string;
  readonly lastIssued?: number;
};

export function formatMatchId(n: number): string {
  return `${MATCH_ID_PREFIX}${n}`;
}

export function isGlobalMatchId(matchId: unknown): matchId is string {
  return typeof matchId === "string" && MATCH_ID_RE.test(matchId);
}

/**
 * Extract external game_number from a legacy match id (migration only).
 * m_01, m_45 → 1, 45
 * m_fk2_02 → 2
 * m_w_13 → 13
 */
export function parseLegacyGameNumber(legacyId: string): number | null {
  const m = String(legacyId).match(/m_(?:fk2_|w_)?(\d+)$/);
  return m ? Number.parseInt(m[1], 10) : null;
}

export function nextMatchIdFromSeq(seq: TMatchIdSeq): {
  id: string;
  lastIssued: number;
} {
  const lastIssued = Number(seq.lastIssued ?? 0);
  const next = lastIssued + 1;
  return {
    id: formatMatchId(next),
    lastIssued: next,
  };
}
