import assert from "node:assert/strict";

import {
  dedupeRemarkGoalsAgainstCellGoals,
  extractRemarkCards,
  extractRemarkGoalCandidates,
  isOwnGoalText,
  parseMinute,
} from "./record-parser.ts";

const ogCases: Array<[string, boolean, { half: number; minute: number }]> = [
  ["12", false, { half: 1, minute: 12 }],
  ["5", false, { half: 1, minute: 5 }],
  ["22", false, { half: 2, minute: 2 }],
  ["40", false, { half: 2, minute: 20 }],
  ["12(og", true, { half: 1, minute: 12 }],
  ["12(og)", true, { half: 1, minute: 12 }],
  ["18(og", true, { half: 1, minute: 18 }],
  ["22(og", true, { half: 2, minute: 2 }],
  ["22(og)", true, { half: 2, minute: 2 }],
  ["40(og", true, { half: 2, minute: 20 }],
  ["og(4)", true, { half: 1, minute: 4 }],
  ["og(1)", true, { half: 1, minute: 1 }],
  ["og(19", true, { half: 1, minute: 19 }],
  ["og(19)", true, { half: 1, minute: 19 }],
  ["OG(4)", true, { half: 1, minute: 4 }],
  ["og(22)", true, { half: 2, minute: 2 }],
  ["og(40)", true, { half: 2, minute: 20 }],
];

for (const [raw, og, expected] of ogCases) {
  assert.equal(isOwnGoalText(raw), og, `isOwnGoalText(${JSON.stringify(raw)})`);
  assert.deepEqual(
    parseMinute(raw),
    expected,
    `parseMinute(${JSON.stringify(raw)})`
  );
}

assert.equal(isOwnGoalText("10"), false);
assert.equal(parseMinute("no-minute"), null);

const remark =
  "전반 8'(T/O) 후반 17'(T/O) 37번 장은현 25분경고 / 21분, 38분 득점";

const cards = extractRemarkCards(remark);
assert.equal(cards.length, 1);
assert.deepEqual(cards[0], {
  shirtNumber: "37",
  playerName: "장은현",
  absoluteMinute: 25,
  kind: "경고",
});

const goals = extractRemarkGoalCandidates(remark, "away", "t_namdong_wfs");
assert.equal(goals.length, 2);
assert.equal(goals[0].absoluteMinute, 21);
assert.equal(goals[1].absoluteMinute, 38);
assert.equal(goals[0].teamId, "t_namdong_wfs");
assert.equal(goals[0].playerName, null);
assert.equal(goals[0].playerId, null);
assert.equal(goals[0].mappingStatus, "player_unmapped");
assert.equal(goals[0].half, 2);
assert.equal(goals[0].minute, 1);
assert.equal(goals[1].half, 2);
assert.equal(goals[1].minute, 18);
assert.ok(goals.every((g) => g.playerName !== "장은현"));

const deduped = dedupeRemarkGoalsAgainstCellGoals(goals, [
  { teamId: "t_namdong_wfs", half: 2, minute: 1, isOwnGoal: false },
]);
assert.equal(deduped[0].duplicateOfCell, true);
assert.equal(deduped[0].mappingStatus, "duplicate_of_cell");
assert.equal(deduped[1].duplicateOfCell, false);

const named = extractRemarkGoalCandidates(
  "10번 김보라 21분 득점",
  "away",
  "t_namdong_wfs"
);
assert.equal(named.length, 1);
assert.equal(named[0].playerName, "김보라");
assert.equal(named[0].shirtNumber, "10");
assert.equal(named[0].mappingStatus, "ready_for_review");

console.log(`ok ${ogCases.length} own-goal + remark parse cases`);
