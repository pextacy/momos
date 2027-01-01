// The page /scoring explains the rules. Here it is held against the rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { computeMarks } from "../src/marks.ts";
import { projectMarks, understand } from "../src/project.ts";
import { parseReadme } from "../src/readme.ts";
import type { Mark, Marks, ProjectKind, ReadmeReading, RepoFacts, Step } from "../src/types.ts";
import { lookedWords, writeWords } from "../src/words.ts";

type Question = { id: string; ask: string; looks: string; yes: string; no: string | null; advice: string | null; needs: string | null };
type Points = { got: number; max: number; reason: string };
const page = await import(new URL("../web/scoring.js", import.meta.url).href) as {
  SPLIT: { points: number; bands: unknown[] }[]; STATES: string[]; SAMPLE: Record<string, string>; FACTS: Record<string, string>;
  settle(states: string[]): string[]; commandPoints(states: string[]): Points; bestScore(states: string[]): number | null;
  chestWord(score: number | null): string; WORDS: { word: string; from: number; to: number }[];
  KINDS: { kind: ProjectKind; label: string; own: Question[] }[]; GENERAL: Question[]; fourFor(kind: string, facts: Set<string>): Question[];
};
const { clothPlan } = await import(new URL("../web/kit.js", import.meta.url).href);

const NOW = Date.UTC(2026, 11, 30);
const html = readFileSync(new URL("../web/scoring.html", import.meta.url), "utf8").replace(/\s+/g, " ");
const SOURCE = readFileSync(new URL("../src/project.ts", import.meta.url), "utf8");

function facts(change: Partial<RepoFacts> = {}): RepoFacts {
  const days = new Array<number>(364).fill(0);
  days[300] = days[350] = 1;
  return {
    owner: "invented", name: "pancakes", fullName: "invented/pancakes", url: "", sha: "a".repeat(40), description: "Pancakes", language: null,
    license: "MIT", archived: false, hasIssues: true, readme: { path: "README.md", text: "# pancakes" }, filesTruncated: false,
    files: ["package.json", "package-lock.json", "tests/a.test.ts", ".github/workflows/ci.yml"],
    commits: { from: "2026-01-04", days, partial: false }, via: "example", ...change,
  };
}
const step = (state: string, at = 0, change: Partial<Step> = {}): Step => ({
  id: `s${at}`, command: "npm ci", line: at, state: state === "missing" ? "repaired" : state as Step["state"], port: null, exit: 0, cause: null, advice: null,
  repair: null, tried: [], note: null, output: "", seconds: null, ...(state === "missing" ? { missing: "pnpm" } : {}), ...change,
});
const reading = (steps: Step[], signs: Partial<ReadmeReading["signs"]> = {}): ReadmeReading => ({
  commands: steps.map(({ id, command, line }) => ({ id, text: command, run: command, line, skip: null })), more: 0,
  signs: { saysWhat: true, hasCommands: steps.length > 0, saysNeeds: true, saysResult: true, saysFinished: false, ...signs },
});
const judge = (states: string[]): Marks => {
  const steps = states.map((state, at) => step(state, at));
  return computeMarks({ facts: facts(), reading: reading(steps), steps, now: NOW });
};
const group = (marks: Marks, id: string): Mark[] => marks.groups.find((each) => each.id === id)!.marks;

test("the calculator counts as he does", () => {
  const states = ["works", "missing", "repaired", "broken", "blocked", "skipped"];
  let lists: string[][] = [[]];
  let compared = 0;
  for (let length = 0; length <= 4; length += 1) {
    for (const list of lists) {
      const marks = judge(list);
      const { got, max, reason } = group(marks, "works")[0]!;
      const mine = page.commandPoints(list);
      assert.deepEqual({ got: mine.got, max: mine.max, reason: mine.reason }, { got, max, reason }, list.join());
      assert.equal(page.bestScore(list), marks.score, list.join());
      compared += 1;
    }
    lists = lists.flatMap((list) => states.map((state) => [...list, state]));
  }
  assert.equal(compared, 1 + 6 + 36 + 216 + 1296);
  for (let works = 0; works <= 10; works += 1) {
    const list = [...Array<string>(works).fill("works"), ...Array<string>(10 - works).fill("repaired")];
    assert.equal(page.commandPoints(list).got, group(judge(list), "works")[0]!.got);
  }
});

test("after a command that stays broken nothing is typed any more", () => {
  assert.deepEqual(page.settle(["works", "broken", "works", "skipped", "broken"]), ["works", "broken", "blocked", "skipped", "blocked"]);
  assert.deepEqual(page.settle(["repaired", "works"]), ["repaired", "works"]);
  assert.equal(page.commandPoints(page.settle(["works", "broken", "works", "works"])).got, 10); // the example in the text
});

test("the cloth has one row for every point", () => {
  const groups = judge(["works"]).groups;
  assert.deepEqual(page.SPLIT.map(({ points }) => points), groups.map(({ max }) => max));
  for (const { points, bands } of page.SPLIT) assert.equal(clothPlan(20, bands).length, points);
});

test("the words on the chest are his", () => {
  const told = (score: number | null): string => writeWords({ name: "x", steps: [step("works")], marks: { ...judge(["works"]), score } } as Parameters<typeof writeWords>[0]).chest[1];
  for (const score of [null, ...Array.from({ length: 101 }, (_, at) => at)]) assert.equal(page.chestWord(score), told(score), String(score));
  assert.equal(page.WORDS[0]!.from, 0);
  page.WORDS.slice(1).forEach(({ from }, at) => assert.equal(from, page.WORDS[at]!.to + 1));
  for (const { word, from, to } of page.WORDS) assert.ok(html.includes(`<strong>${word}</strong> ${from === to ? from : `${from} to ${to}`}</p>`), word);

  const sixty = { score: null, groups: [{ id: "readme" as const, title: "", got: 45, max: 60, marks: [] }] };
  const project = understand(facts());
  assert.deepEqual(lookedWords({ name: "x", marks: sixty, commands: 1, readme: true, project }).chest, ["45/60", "MEH"]);
});

test("the sample README earns exactly the marks whose pieces are in it", () => {
  const ids = Object.keys(page.SAMPLE);
  for (let mask = 0; mask < 16; mask += 1) {
    const kept = ids.filter((_, at) => mask & (1 << at));
    const pieces = (...names: string[]) => names.filter((id) => kept.includes(id)).map((id) => page.SAMPLE[id]!);
    const text = ["# Pancake Planner", ...pieces("what", "needs"), "## Run it", ...pieces("commands", "result")].join("\n\n");
    const repo = facts({ readme: { path: "README.md", text } });
    const marks = group(computeMarks({ facts: repo, reading: parseReadme(text, repo), steps: [], now: NOW }), "readme");
    assert.deepEqual(marks.filter(({ got }) => got === 5).map(({ id }) => id).sort(), [...kept].sort(), text);
  }
  const shown = html.replace(/<br>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const piece of Object.values(page.SAMPLE)) for (const line of piece.split("\n")) assert.ok(shown.includes(line), line);
});

test("the README and repo marks are explained in his own words", () => {
  const none = { saysWhat: false, hasCommands: false, saysNeeds: false, saysResult: false };
  const bad = computeMarks({ facts: facts({ license: null, files: ["package.json", ".env"] }), reading: reading([step("works")], none), steps: [step("works")], now: NOW });
  const good = judge(["works"]);
  for (const mark of [...group(bad, "readme"), ...group(bad, "repo")]) {
    assert.equal(mark.got, 0, mark.id);
    assert.ok(html.includes(mark.reason), mark.reason);
    assert.ok(html.includes(mark.advice!), mark.advice!);
  }
  for (const { reason } of group(good, "readme")) assert.ok(html.includes(reason), reason);
});

test("the page knows every kind, by the name he gives it", () => {
  const table = /const BY_KIND[^{]*\{([\s\S]*?)\n\};/.exec(SOURCE)![1]!;
  const real = [...table.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]!);
  assert.deepEqual(page.KINDS.map(({ kind }) => kind).sort(), real.sort());
  assert.equal(page.KINDS.length, 18); // "17 kinds", and the rest
  for (const { kind, label } of page.KINDS) assert.ok(kind === "other" ? label === "a project" : SOURCE.includes(`kind: "${kind}", label: "${label}"`), kind);
});

// A README that leaves nothing out, and one that leaves out everything.
const ALL = `Live: [demo](https://pancakes.vercel.app), on devnet at 0x${"a".repeat(40)}. See the docs: [rules](#rules).
${"[link](https://example.com/a) ".repeat(12)}

\`\`\`js
import { pancake } from "pancakes";
\`\`\`

\`\`\`text
pancakes --help
one pancake
\`\`\`

npm install pancakes

GET /pancakes lists them, /brew makes one. Controls: arrow keys. Dataset: pancakes. Accuracy: good. For iOS, macOS and Linux.
Load unpacked, or find it in the marketplace. Invite the bot. Contribute with a pull request. Rename it first. It costs nothing. Variables: none.

claude mcp add pancakes

## Tools

## Inputs

## Features

      - uses: invented/pancakes@v1
`;

test("every question of every kind is his, with his reasons and his advice", () => {
  const bare = facts({ readme: { path: "README.md", text: "pancakes" }, files: ["deployer.json", "terraform.tfstate"] });
  const rich = facts({ readme: { path: "README.md", text: ALL } });
  for (const { kind, own } of page.KINDS) {
    const asked = own.filter(({ needs }) => needs === null);
    const lost = projectMarks(bare, [], kind, 9);
    assert.deepEqual(lost.map(({ id }) => id), asked.map(({ id }) => id), kind);
    const won = projectMarks(rich, [], kind, 9);
    assert.deepEqual(won.map(({ id, got }) => [id, got]), asked.map(({ id }) => [id, 5]), kind);
    asked.forEach((question, at) => {
      assert.equal(question.advice, lost[at]!.advice, kind);
      if (question.id === "linked") return; // it counts
      assert.equal(question.no, lost[at]!.reason, kind);
      assert.equal(question.yes, won[at]!.reason, kind);
    });
  }
  const links = (count: number) => projectMarks(facts({ readme: { path: "", text: "[a](https://example.com) ".repeat(count) } }), [], "list", 1)[0]!.reason;
  const linked = page.KINDS.find(({ kind }) => kind === "list")!.own[0]!;
  assert.deepEqual([linked.no, linked.yes], [links(6), links(120)]);
});

// The repo in which exactly these facts are true.
function repoWith(wanted: Set<string>): { repo: RepoFacts; steps: Step[] } {
  const text: string[] = [];
  const steps: Step[] = [];
  if (wanted.has("numbers")) {
    text.push("Run `pancakes count`: 1,234 and 5,678 and 12.5");
    steps.push(step("works", 1, { command: "pancakes count", output: "1,234 5,678 12.5" }));
  }
  if (wanted.has("port")) {
    text.push("Open localhost:3000");
    steps.push(step("works", 2, { command: "npm start", port: 3000 }));
  }
  if (wanted.has("settings")) text.push("Needs API_KEY");
  if (wanted.has("tests")) steps.push(step("works", 3, { command: "npm test", output: "42 passed" }));
  if (wanted.has("paths")) text.push("See `src/a.ts` and `src/b.ts`.");
  return { repo: facts({ readme: { path: "README.md", text: text.join("\n\n") }, files: ["src/a.ts", "src/b.ts"] }), steps };
}

test("he ends up with the four questions that the page says", () => {
  const names = Object.keys(page.FACTS);
  for (const { kind } of page.KINDS) {
    for (let mask = 0; mask < 32; mask += 1) {
      const wanted = new Set(names.filter((_, at) => mask & (1 << at)));
      const { repo, steps } = repoWith(wanted);
      const four = page.fourFor(kind, wanted);
      const general = new Set(page.GENERAL.map(({ id }) => id));
      assert.equal(four.length, 4);
      assert.deepEqual(projectMarks(repo, steps, kind, 4).map(({ id }) => id), four.map(({ id }) => id).filter((id) => !general.has(id)), `${kind}: ${[...wanted]}`);
    }
  }
});

test("the questions for any repo come in his order and in his words", () => {
  const ids = (marks: Marks) => group(marks, "life").map(({ id }) => id);
  const days = new Array<number>(364).fill(0);
  days[3] = 1;
  const poor = computeMarks({ facts: facts({ files: [], description: null, commits: { from: "2026-01-04", days, partial: false } }), reading: reading([step("works")]), steps: [step("works")], now: NOW });
  assert.deepEqual(ids(poor), page.GENERAL.map(({ id }) => id));
  group(poor, "life").forEach((mark, at) => assert.deepEqual([mark.reason, mark.advice], [page.GENERAL[at]!.no, page.GENERAL[at]!.advice]));
  group(judge(["works"]), "life").slice(0, 3).forEach((mark, at) => assert.equal(mark.reason, page.GENERAL[at]!.yes));
});

test("the other texts that depend on what he finds are close to his", () => {
  const { repo, steps } = repoWith(new Set(["port", "settings", "tests", "paths"]));
  const marks = projectMarks(repo, steps, "web", 9);
  const all = [...page.fourFor("web", new Set(["port", "settings", "tests"])), ...page.fourFor("game", new Set(["paths"]))];
  const on = (id: string) => all.find((each) => each.id === id)!;
  const his = (id: string, from = marks) => from.find((mark) => mark.id === id)!;
  assert.equal(on("address").yes, his("address").reason);
  assert.equal(on("proof").yes, his("proof").reason);
  assert.deepEqual([on("settings").no, on("settings").advice], [his("settings").reason, his("settings").advice]);
  assert.equal(on("map").yes, his("map").reason.replace("2 places", "4 places"));
  const wrong = projectMarks(facts({ readme: { path: "", text: "localhost:3000 `src/old` `src/a.ts`" }, files: ["src/a.ts"] }), [step("works", 1, { port: 5173 })], "other", 4);
  assert.deepEqual([on("address").no, on("address").advice], [his("address", wrong).reason, his("address", wrong).advice]);
  assert.deepEqual([on("map").no, on("map").advice], [his("map", wrong).reason, his("map", wrong).advice]);
});

test("what he says when something costs nothing is quoted correctly", () => {
  const sources = ["trial", "marks", "diagnose", "readme"].map((name) => readFileSync(new URL(`../src/${name}.ts`, import.meta.url), "utf8")).join("\n");
  const quotes = [...html.matchAll(/<blockquote><p>“([^”]+)”/g)].map((match) => match[1]!);
  assert.equal(quotes.length, 4);
  for (const quote of quotes) assert.ok(sources.includes(quote), quote);
});
