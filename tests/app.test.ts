import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Marks, Step, Verdict } from "../src/types.ts";

// The page's logic is tested without the sweater, which has its own tests.
const FAKE_SWEATER =
  "data:text/javascript,export const createSweater=()=>{},sweaterInput=()=>{},sweaterPicture=()=>{},sweaterPlan=()=>{};";
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "./sweater.js" && context.parentURL?.endsWith("/web/app.js")
      ? { url: FAKE_SWEATER, shortCircuit: true }
      : next(specifier, context),
});

type App = {
  stepLabel(step: Step): { text: string; tone: string };
  pollDelay(verdict: Verdict): number | null;
  retryDelay(failures: number): number;
  readPath(path: string): { page: string; id?: string | null };
  githubLink(address: unknown): string | null;
  pictureName(verdict: Verdict): string;
  sweaterLabel(verdict: Verdict | null): string;
  moodOf(verdict: Verdict | null): string;
  codeParts(text: string): { code: boolean; text: string }[];
  points(got: number, max: number): string;
  totalText(marks: Marks): string;
  spokenScore(verdict: Verdict): string;
  pointCells(groups: unknown[]): { group: string; mark: string | null; state: string }[];
  sameSpot(oldRow: unknown, newRow: unknown, focused: unknown): unknown;
};
const appAddress = new URL("../web/app.js", import.meta.url).href;
const app = (await import(appAddress)) as App;

const read = (name: string) => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8");
const html = read("index.html");
const css = read("style.css");
const js = read("app.js");

function step(change: Partial<Step>): Step {
  return {
    id: "s1", command: "npm ci", line: 1, state: "waiting", port: null, exit: null, cause: null,
    advice: null, repair: null, tried: [], note: null, output: "", seconds: null, ...change,
  };
}

function verdict(change: Partial<Verdict>): Verdict {
  return {
    id: "abcdefgh", phase: "done", repo: "invented/thing", url: "", sha: null, createdAt: "", finishedAt: null,
    ahead: 0, words: { chest: ["60/100", "OH NO"], headline: "", summary: "" }, steps: [], more: 0, marks: null,
    issue: null, commits: null, tools: {}, failure: null, example: null, ...change,
  };
}

test("every state of a command has its label", () => {
  const label = (change: Partial<Step>) => app.stepLabel(step(change));
  assert.deepEqual(label({ state: "waiting" }), { text: "waiting", tone: "quiet" });
  assert.deepEqual(label({ state: "typing" }), { text: "typing...", tone: "busy" });
  assert.deepEqual(label({ state: "repairing" }), { text: "typing...", tone: "busy" });
  assert.deepEqual(label({ state: "works" }), { text: "works", tone: "good" });
  assert.deepEqual(label({ state: "works", port: 5173 }), { text: "answers on port 5173", tone: "good" });
  assert.deepEqual(label({ state: "repaired" }), { text: "broken, repaired", tone: "bad" });
  assert.deepEqual(label({ state: "repaired", missing: "pnpm" }), { text: "works, once pnpm is there", tone: "good" });
  assert.deepEqual(label({ state: "broken" }), { text: "broken", tone: "bad" });
  assert.deepEqual(label({ state: "blocked" }), { text: "never got there", tone: "quiet" });
  assert.deepEqual(label({ state: "skipped", seconds: null }), { text: "not typed", tone: "quiet" });
  assert.deepEqual(label({ state: "skipped", seconds: 240 }), { text: "not counted", tone: "quiet" });
});

test("his mood follows what he sees", () => {
  const scored = (score: number | null) => app.moodOf(verdict({ marks: { score, groups: [] } }));
  assert.deepEqual([null, 0, 69, 70, 84, 85, 99, 100].map(scored), ["shrug", "gloat", "gloat", "shrug", "shrug", "annoyed", "annoyed", "awe"]);
  assert.equal(app.moodOf(null), "smirk");
  assert.equal(app.moodOf(verdict({ phase: "failed" })), "sorry");
  assert.equal(app.moodOf(verdict({ phase: "typing", steps: [step({ state: "typing" })] })), "watching");
  assert.equal(app.moodOf(verdict({ phase: "repairing", steps: [step({ state: "repairing" })] })), "horror");
});

test("it asks each second until the verdict is final", () => {
  for (const phase of ["queued", "reading", "unpacking", "typing", "repairing", "judging"] as const) {
    assert.equal(app.pollDelay(verdict({ phase })), 1000);
  }
  assert.equal(app.pollDelay(verdict({ phase: "done" })), null);
  assert.equal(app.pollDelay(verdict({ phase: "failed" })), null);
  assert.deepEqual([1, 2, 3, 4, 5, 50].map(app.retryDelay), [1000, 2000, 4000, 8000, 8000, 8000]);
});

test("addresses", () => {
  assert.deepEqual(app.readPath("/"), { page: "home" });
  assert.deepEqual(app.readPath("/v/example-weekend"), { page: "verdict", id: "example-weekend" });
  assert.deepEqual(app.readPath("/v/abcdefgh/"), { page: "verdict", id: "abcdefgh" });
  for (const bad of ["/v/", "/v/short", "/v/../../x", "/v/ABCDEFGHIJ", "/v/abcdefgh/more"]) {
    assert.deepEqual(app.readPath(bad), { page: "verdict", id: null }, bad);
  }
  for (const lost of ["/nope", "/index.html", "/v"]) assert.deepEqual(app.readPath(lost), { page: "lost" }, lost);
  assert.equal(app.githubLink("https://github.com/a/b"), "https://github.com/a/b");
  for (const bad of ["", null, "javascript:alert(1)", "http://github.com/a/b", "https://github.com.evil.test/"]) {
    assert.equal(app.githubLink(bad), null);
  }
});

test("the picture has a safe name and the sweater a description", () => {
  assert.equal(app.pictureName(verdict({ repo: "Invented/Weekend.Project" })), "momos-invented-weekend.project.png");
  assert.equal(app.pictureName(verdict({ repo: "../" })), "momos-sweater.png");
  assert.match(app.sweaterLabel(null), /SHOW ME/);
  const label = app.sweaterLabel(verdict({ steps: [step({ state: "broken" }), step({ state: "repaired" })] }));
  assert.equal(label, "Momos in an ugly knitted sweater. On the chest: 60/100 OH NO. It has a hole. It has a patch.");
});

test("code in sentences, and points", () => {
  assert.deepEqual(app.codeParts("Run `npm install` now."), [
    { code: false, text: "Run " }, { code: true, text: "npm install" }, { code: false, text: " now." },
  ]);
  assert.deepEqual(app.codeParts("one ` alone"), [{ code: false, text: "one ` alone" }]);
  assert.deepEqual(app.codeParts(""), []);
  assert.equal(app.points(25, 40), "25/40");
  assert.equal(app.points(0, 0), "not judged");
});

test("the score is also there as text, and is said once the verdict is final", () => {
  const marks = { score: 65, groups: [] };
  assert.equal(app.totalText(marks), "65/100");
  assert.equal(app.totalText({ score: 0, groups: [] }), "0/100");
  assert.equal(app.totalText({ score: null, groups: [] }), "no score");
  assert.equal(app.spokenScore(verdict({ marks })), "65 out of 100.");
  assert.equal(app.spokenScore(verdict({ marks: { score: null, groups: [] } })), "No score.");
  assert.equal(app.spokenScore(verdict({ phase: "judging", marks })), "");
  assert.equal(app.spokenScore(verdict({ phase: "failed", marks: null })), "");
  const live = html.match(/<div aria-live="polite">([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.match(live, /id="spoken"/);
});

test("a command that changes keeps the keyboard's place in it", () => {
  const focused = (localName: string, part: string | null) => ({
    localName, closest: () => (part === null ? null : { dataset: { part } }),
  });
  const oldRow = { contains: (element: { inside?: boolean }) => element.inside !== false };
  const newRow = { querySelector: (selector: string) => selector };
  assert.equal(app.sameSpot(oldRow, newRow, focused("summary", "output")), 'details[data-part="output"] > summary');
  assert.equal(app.sameSpot(oldRow, newRow, focused("pre", "command")), 'details[data-part="command"] > pre');
  assert.equal(app.sameSpot(oldRow, newRow, focused("body", null)), null);
  assert.equal(app.sameSpot(oldRow, newRow, { ...focused("pre", "output"), inside: false }), null);
  assert.equal(app.sameSpot(oldRow, newRow, null), null);
});

test("the page keeps to the content security policy", () => {
  assert.doesNotMatch(html, /\sstyle=|<style|\son\w+=/i);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/);
  const loaded = [...html.matchAll(/<(?:script|link|img)[^>]*(?:src|href)="([^"]*)"/g)].map((match) => match[1] ?? "");
  assert.ok(loaded.length >= 4);
  for (const address of loaded) assert.match(address, /^(\/(?!\/)|data:image\/)/);
  assert.doesNotMatch(css, /url\((?!"\/fonts\/)|@import/);
});

test("every element the script looks for is in the page", () => {
  const ids = [...js.matchAll(/\$\("([^"]+)"\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 10);
  for (const id of ids) assert.equal(html.split(`id="${id}"`).length, 2, id);
});

test("a hundred points are a hundred stitches, and what was not judged is neither kept nor dropped", () => {
  for (const name of ["cookie-swap", "weekend-project", "tea-timer"]) {
    const { marks, words } = JSON.parse(read(`../examples/verdicts/example-${name}.json`)) as Verdict;
    const cells = app.pointCells(marks!.groups);
    assert.equal(cells.length, 100);
    assert.equal(cells.filter(({ state }) => state === "got").length, marks!.score, name);
    assert.ok(cells.every(({ state }) => state !== "open"));
    // The first page says it in the same words.
    assert.ok(html.includes(`<span class="score">${words.chest.join(" ")}</span><span class="name">invented/${name}</span>`), name);
  }
  const looked = app.pointCells([{ id: "works", marks: [{ id: "commands", got: 0, max: 0 }] }, { id: "repo", marks: [{ id: "tests", got: 5, max: 5 }] }]);
  const count = (state: string) => looked.filter((cell) => cell.state === state).length;
  assert.deepEqual([looked.length, count("open"), count("got"), count("lost")], [100, 95, 5, 0]);
});

test("the bar in a verdict leads to every section of it", () => {
  const bar = html.match(/<nav id="contents"[\s\S]*?<\/nav>/)?.[0] ?? "";
  const links = [...bar.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
  const sections = [...html.matchAll(/<section id="([^"]+)" class="block part/g)].map((match) => match[1]);
  assert.deepEqual(links, sections);
  // Jumping to one is not another page.
  assert.match(js, /pathname \+ window\.location\.search !== opened\) open\(false\)/);
});

test("text contrast is at least 4.5 to 1", () => {
  const colour = (name: string) => {
    const found = css.match(new RegExp(`--${name}: #([0-9a-f]{6})`))?.[1];
    assert.ok(found, name);
    return found;
  };
  const light = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
      const part = parseInt(hex.slice(at, at + 2), 16) / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [low = 0, high = 0] = [light(a), light(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
  };
  for (const back of ["paper", "mist"]) {
    for (const text of ["ink", "quiet", "teal", "teal-dark", "red", "green", "amber"]) {
      const ratio = contrast(colour(text), colour(back));
      assert.ok(ratio >= 4.5, `${text} on ${back}: ${ratio.toFixed(2)}`);
    }
  }
  for (const text of ["night-text", "night-quiet", "night-good", "night-bad", "night-patch"]) assert.ok(contrast(colour(text), colour("night")) >= 4.5, text);
  // The edges of fields and buttons need 3 to 1.
  assert.ok(contrast(colour("edge"), colour("paper")) >= 3);
});
