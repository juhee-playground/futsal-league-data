/**
 * Issue the next global match id and persist the counter.
 * Does not create match rows — callers attach the id to new fixtures.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MATCH_ID_PREFIX,
  MATCH_ID_SEQ_PATH,
  nextMatchIdFromSeq,
  type TMatchIdSeq,
} from "./match-id.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SEQ_PATH = path.join(ROOT, MATCH_ID_SEQ_PATH);

function readSeq(): TMatchIdSeq & { prefix?: string; lastIssued: number } {
  if (!fs.existsSync(SEQ_PATH)) {
    return { prefix: MATCH_ID_PREFIX, lastIssued: 0 };
  }
  return JSON.parse(fs.readFileSync(SEQ_PATH, "utf8")) as TMatchIdSeq & {
    prefix?: string;
    lastIssued: number;
  };
}

function writeSeq(seq: { prefix: string; lastIssued: number }): void {
  fs.mkdirSync(path.dirname(SEQ_PATH), { recursive: true });
  fs.writeFileSync(SEQ_PATH, `${JSON.stringify(seq, null, 2)}\n`, "utf8");
}

export function issueNextMatchId(opts: { dryRun?: boolean } = {}): {
  id: string;
  lastIssued: number;
} {
  const seq = readSeq();
  const issued = nextMatchIdFromSeq(seq);
  if (!opts.dryRun) {
    writeSeq({
      prefix: seq.prefix ?? MATCH_ID_PREFIX,
      lastIssued: issued.lastIssued,
    });
  }
  return issued;
}
