import assert from "node:assert/strict";
import {
  dedupeRemarkGoalsAgainstCellGoals,
  extractRemarkCards,
  extractRemarkGoalCandidates
} from "./record-parser.js";

const remark =
  "전반 8'(T/O) 후반 17'(T/O) 37번 장은현 25분경고 / 21분, 38분 득점";

const cards = extractRemarkCards(remark);
assert.equal(cards.length, 1);
assert.deepEqual(cards[0], {
  shirtNumber: "37",
  playerName: "장은현",
  absoluteMinute: 25,
  kind: "경고"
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

// 장은현 must NOT be attached as scorer
assert.ok(goals.every((g) => g.playerName !== "장은현"));

const deduped = dedupeRemarkGoalsAgainstCellGoals(goals, [
  { teamId: "t_namdong_wfs", half: 2, minute: 1, isOwnGoal: false }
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

console.log("ok remark goal parse cases");
