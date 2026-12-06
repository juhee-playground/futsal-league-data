import assert from "node:assert/strict";
import { isOwnGoalText, parseMinute } from "./record-parser.js";

const cases = [
  // normal
  ["12", false, { half: 1, minute: 12 }],
  ["5", false, { half: 1, minute: 5 }],
  ["22", false, { half: 2, minute: 2 }],
  ["40", false, { half: 2, minute: 20 }],

  // minute(og...) forms
  ["12(og", true, { half: 1, minute: 12 }],
  ["12(og)", true, { half: 1, minute: 12 }],
  ["18(og", true, { half: 1, minute: 18 }],
  ["22(og", true, { half: 2, minute: 2 }],
  ["22(og)", true, { half: 2, minute: 2 }],
  ["40(og", true, { half: 2, minute: 20 }],

  // og(minute) forms (recorded as own-goal-first)
  ["og(4)", true, { half: 1, minute: 4 }],
  ["og(1)", true, { half: 1, minute: 1 }],
  ["og(19", true, { half: 1, minute: 19 }],
  ["og(19)", true, { half: 1, minute: 19 }],
  ["OG(4)", true, { half: 1, minute: 4 }],
  ["og(22)", true, { half: 2, minute: 2 }],
  ["og(40)", true, { half: 2, minute: 20 }]
];

for (const [raw, og, expected] of cases) {
  assert.equal(isOwnGoalText(raw), og, `isOwnGoalText(${JSON.stringify(raw)})`);
  assert.deepEqual(
    parseMinute(raw),
    expected,
    `parseMinute(${JSON.stringify(raw)})`
  );
}

assert.equal(isOwnGoalText("10"), false);
assert.equal(parseMinute("no-minute"), null);

console.log(`ok ${cases.length} own-goal parse cases`);
