import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { writeWords } from "../src/words.ts";

const load = (name: string) => import(new URL(`../web/${name}`, import.meta.url).href);
const page = await load("sweaters.js");
const { sweaterPlan, FONT } = await load("sweater.js");
const read = (name: string): string => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8");

test("the studio uses the same words and moods as a real verdict", async () => {
  const { moodOf } = await load("app.js");
  const step = { id: "1", command: "npm ci", state: "works", seconds: 1 };
  for (const score of [0, 39, 40, 69, 70, 84, 85, 99, 100]) {
    const marks = { score, groups: [] };
    assert.equal(page.chestWord(score), writeWords({ name: "a", steps: [step], marks } as never).chest[1], `${score}`);
    assert.equal(page.scoreMood(score), moodOf({ phase: "done", steps: [], marks }), `${score}`);
  }
  assert.equal(page.chestWord(null), writeWords({ name: "a", steps: [{ ...step, state: "skipped" }], marks: { score: null, groups: [] } } as never).chest[1]);
  assert.equal(page.scoreMood(null), "shrug");
});

test("what the visitor chose becomes a sweater, with at most ten bands", () => {
  const choice = { name: " https://github.com/Some/Repo.git ", bands: Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, state: "whole" })), score: 90, year: "none", dye: 2 };
  const { score, sweater } = page.studioInput(choice);
  assert.equal(score, 90);
  assert.deepEqual([sweater.seed, sweater.chest, sweater.bands.length, sweater.days, sweater.dye], ["some/repo", ["90/100", "FINE"], 10, null, 2]);
  const untyped = page.studioInput({ ...choice, bands: [{ id: "a", state: "unknit" }] });
  assert.deepEqual([untyped.score, untyped.sweater.chest], [null, ["?/100", "SHRUG"]]);
  assert.match(page.inWords({ ...sweater, bands: [{ id: "a", state: "hole" }, { id: "b", state: "unknit" }, { id: "c", state: "unknit" }] }), /1 hole, 2 grey bands\.$/);
  assert.match(page.inWords({ ...sweater, bands: [] }), /only stripes\.$/);
});

test("every word fits on the chest", () => {
  for (const score of [null, 0, 50, 75, 90, 100]) assert.ok([...page.chestWord(score)].every((letter) => letter in FONT));
});

test("a made-up year has 364 days and keeps to its kind", () => {
  for (const kind of ["steady", "weekends", "week"]) {
    const days: number[] = page.madeUpYear(kind);
    assert.equal(days.length, 364);
    assert.ok(days.every((count) => Number.isInteger(count) && count >= 0) && days.some((count) => count > 0), kind);
  }
  assert.ok(page.madeUpYear("weekends").every((count: number, day: number) => count === 0 || day % 7 === 0 || day % 7 === 6));
});

test("every note has a place on the sweater, and every place a note", () => {
  const plan = sweaterPlan(page.SPECIMEN);
  const parts = page.partsOf(plan);
  const notes = [...read("sweaters.html").matchAll(/data-part="(\w+)"/g)].map((match) => match[1]);
  assert.deepEqual([...notes].sort(), Object.keys(parts).sort());
  const [wide, high] = [plan.cols * page.STITCH.w, plan.rows * page.STITCH.h];
  for (const [name, { at: [x, y], box }] of Object.entries(parts) as [string, { at: number[]; box: Record<string, number> }][]) {
    assert.ok(x! > 0 && x! < wide && y! > 0 && y! < high + 84, name);
    assert.ok(x! >= box.x! && x! <= box.x! + box.width! && y! >= box.y! && y! <= box.y! + box.height!, `${name}: its line ends outside its box`);
  }
  // The notes are placed with these, and sweater.js keeps them to itself.
  assert.match(read("sweater.js"), new RegExp(`const W = ${page.STITCH.w};\\nconst H = ${page.STITCH.h};`));
});
