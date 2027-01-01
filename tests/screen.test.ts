import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Verdict } from "../src/types.ts";

const address = new URL("../web/terminal.js", import.meta.url).href;
const { atStep, canPlay, excerpt, transcript } = await import(address);
type Line = { kind: string; text: string; step: number; state: string | null };
const example = (name: string): Verdict => JSON.parse(readFileSync(new URL(`../examples/verdicts/example-${name}.json`, import.meta.url), "utf8"));

test("the terminal shows what was recorded, and every step ends in its own state", () => {
  for (const name of ["tea-timer", "cookie-swap", "weekend-project"]) {
    const { steps } = example(name);
    const lines: Line[] = transcript(steps);
    steps.forEach((step, index) => {
      const own = lines.filter((line) => line.step === index);
      assert.equal(own[0]?.text, step.command);
      assert.equal(own.filter((line) => line.state).at(-1)?.state, step.state, `${name} ${index}`);
      // Nothing that looks like output is made up.
      for (const line of own.filter(({ kind }) => kind === "out")) assert.ok(step.output.includes(line.text), line.text);
    });
  }
});

test("a repair is shown between the failure and the success, and a command that wasn't typed looks different", () => {
  const lines: Line[] = transcript(example("cookie-swap").steps);
  const kinds = lines.filter(({ step, kind }) => step === 0 && kind !== "out" && kind !== "quiet").map(({ kind }) => kind);
  assert.deepEqual(kinds, ["command", "bad", "repair", "good"]);
  assert.equal(lines.find(({ step }) => step === 2)?.kind, "untyped");
});

test("long output is cut in the middle and says how much is gone", () => {
  const long = Array.from({ length: 30 }, (_, n) => `line ${n}`).join("\n");
  const lines: Line[] = excerpt(long);
  assert.equal(lines.length, 9);
  assert.equal(lines[5]?.text, "... 22 more lines ...");
  assert.deepEqual(excerpt(""), []);
});

test("while it plays, later steps are still waiting and the score isn't given away", () => {
  const then = atStep(example("cookie-swap"), 1, "typing") as Verdict;
  assert.deepEqual(then.steps.map(({ state }) => state), ["repaired", "typing", "waiting"]);
  assert.deepEqual(then.words.chest, ["HOLD", "STILL"]);
});

test("there is nothing to watch where nothing was typed", () => {
  const verdict = example("tea-timer");
  assert.equal(canPlay(verdict), true);
  assert.equal(canPlay({ ...verdict, steps: verdict.steps.map((step) => ({ ...step, state: "skipped" })) }), false);
});
