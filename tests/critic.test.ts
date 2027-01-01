import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReview, claudeCritic, createCritic } from "../src/critic.ts";
import type { CriticInput } from "../src/critic.ts";
import type { RepoFacts, Step } from "../src/types.ts";

const facts = { fullName: "invented/tea", description: null, readme: { path: "README.md", text: "# tea\nTea that\nnever burns your tongue." },
  files: ["src/kettle.ts"], filesTruncated: false } as unknown as RepoFacts;
const step = { command: "npm start", state: "works", port: 3000, cause: null, output: "kettle is on" } as unknown as Step;
const input: CriticInput = { facts, steps: [step], project: { kind: "web", label: "a web app", about: null, stack: [] } };
const good = {
  what: "It tells you when tea is cool enough to drink.",
  best: { text: "It makes one promise and keeps it.", quote: "never burns your tongue" },
  worst: { text: "The kettle reports itself as on, and nothing says when it is off.", quote: "kettle is on" },
  next: "Show the temperature at which it says yes.",
};

test("an opinion is kept when its quotes are real", async () => {
  let seen = "";
  const critic = createCritic(async (_system, evidence) => { seen = evidence; return JSON.stringify(good); });
  assert.deepEqual(await critic.review(input), good);
  for (const part of ["never burns your tongue", "src/kettle.ts", "kettle is on", "answers on port 3000"]) assert.ok(seen.includes(part), part);
});

test("a quote that isn't there takes its remark with it", () => {
  const evidence = "Tea that\n  never burns your tongue.";
  const invented = { ...good, worst: { text: "It says it cures everything.", quote: "cures everything" } };
  assert.deepEqual(checkReview(invented, evidence), { ...good, worst: null });
  assert.equal(checkReview({ ...invented, best: invented.worst }, evidence), null);
  for (const bad of [null, "x", {}, { ...good, what: 4 }, { ...good, what: "x".repeat(900) }]) assert.equal(checkReview(bad, evidence), null);
});

test("no answer, a broken one or an error is no opinion, and never an exception", async () => {
  const quiet = console.error;
  const said: string[] = [];
  console.error = (text: string) => void said.push(text);
  try {
    assert.equal(await createCritic(async () => null).review(input), null);
    assert.equal(await createCritic(async () => "{").review(input), null);
    assert.equal(await createCritic(async () => { throw new Error("key sk-secret is wrong"); }).review(input), null);
  } finally {
    console.error = quiet;
  }
  assert.doesNotMatch(said.join(), /sk-secret|tongue/);
  assert.equal(await claudeCritic(null), null);
});
