import { expect, test } from "bun:test";
import { appendEditActivity, type EditActivityStep } from "./edit-activity";

test("progress is bounded, immutable and scoped to the current tool", () => {
  const update = { step: "Checking audio", detail: "Voiceover", after: 0, at: 2000, logs: ["private"], prompt: "private" };
  const first = appendEditActivity([], update);
  expect(appendEditActivity(first, { ...update, at: 3000 })).toBe(first);
  const second = appendEditActivity(first, { ...update, after: 1, at: 3500 });
  expect(first).toEqual([{ step: "Checking audio", detail: "Voiceover", after: 0, at: 2000 }]);
  expect(second.map(s => s.at)).toEqual([2000, 3500]);
  expect(JSON.stringify(second)).not.toContain("private");
  let steps: EditActivityStep[] = [];
  for (let i = 0; i < 45; i++) {
    steps = appendEditActivity(steps, { ...update, at: i, step: i + "x".repeat(200) });
  }
  expect(steps).toHaveLength(24);
  expect(steps[0]?.at).toBe(21);
  expect(steps.at(-1)?.step).toHaveLength(180);
});
