import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseRepo } from "../src/github.ts";
import { SHAPES } from "../src/share.ts";
import type { Verdict } from "../src/types.ts";
import { sweaterPlan } from "../web/sweater.js";

const address = new URL("../web/extras.js", import.meta.url).href;
const extras = (await import(address)) as Record<string, any>;
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");
const example = (name: string): Verdict => JSON.parse(read(`examples/verdicts/example-${name}.json`));
const [html, css, app] = [read("web/index.html"), read("web/style.css"), read("web/app.js")];

const mine = (change: Partial<Verdict> = {}): Verdict =>
  ({ ...example("cookie-swap"), id: "abcdefgh1234", repo: "a/b", example: null, url: "https://github.com/a/b", ...change });

test("M60 the page can have a README read without a repo", () => {
  const page = read("web/read.html");
  assert.match(page, /<textarea id="reader-text"/);
  assert.match(read("web/read.js"), /"\/api\/read"/);
  assert.match(page, /It is not kept\./);
  assert.match(html, /<main[\s\S]*href="\/read"[\s\S]*<\/main>/); // and the first page leads there
});

test("M61 the browser remembers its own verdicts, never examples or failures, and distrusts its memory", () => {
  let list: unknown[] = extras.remember([], mine(), 1000);
  assert.deepEqual(list, [{ id: "abcdefgh1234", repo: "a/b", score: 60, word: "OH NO", at: 1000 }]);
  list = extras.remember(list, mine(), 9000); // looking at it again doesn't make it newer
  assert.equal((list as { at: number }[])[0]?.at, 1000);
  assert.equal(extras.remember(list, example("tea-timer"), 2000).length, 1);
  assert.equal(extras.remember(list, mine({ id: "failed123456", phase: "failed" }), 2000).length, 1);
  for (const junk of [null, "x", {}, [null, 1, { id: "../../x", repo: "a", word: "b", at: 1, score: 1 }, { id: "abcdefgh1234" }]]) {
    assert.deepEqual(extras.cleanList(junk), []);
  }
  for (let i = 0; i < 60; i++) list = extras.remember(list, mine({ id: `verdict${1000 + i}`, repo: `a/${i % 20}` }), 2000 + i);
  assert.equal(list.length, 40);
  assert.equal(extras.latest(list).length, 8);
});

test("M62 a repo is compared with the last time", () => {
  const list = extras.remember(extras.remember([], mine({ id: "first1234567" }), 1), mine(), 2);
  const now = (score: number) => mine({ marks: { score, groups: [] } });
  assert.match(extras.sinceLast(list, now(75)), /^15 more/);
  assert.match(extras.sinceLast(list, now(50)), /^10 fewer/);
  assert.match(extras.sinceLast(list, now(60)), /same 60/);
  assert.equal(extras.sinceLast(list, mine({ id: "first1234567" })), ""); // the first one has nothing before it
  assert.equal(extras.sinceLast([], now(60)), "");
});

test("M63 the way up starts with the dearest mark and adds up to 100", () => {
  for (const name of ["cookie-swap", "weekend-project"]) {
    const { marks } = example(name);
    const way = extras.shortestWay(marks) as { points: number }[];
    assert.deepEqual(way.map(({ points }) => points), way.map(({ points }) => points).sort((a, b) => b - a));
    assert.equal(marks!.score! + way.reduce((sum, { points }) => sum + points, 0), 100, name);
  }
  assert.deepEqual(extras.shortestWay({ score: null, groups: [] }), []);
});

test("M64 M65 M66 commands can be copied, filtered and opened", () => {
  assert.match(app, /copyButton\("Copy this command"/);
  assert.match(app, /copyButton\("Copy the repair"/);
  assert.match(css, /\.steps\.only-bad > \.works/);
  for (const id of ["only-bad", "all-outputs"]) assert.match(html, new RegExp(`id="${id}"[^>]*aria-pressed="false"`));
});

test("M67 M70 the small print has the machine, the date and the time", () => {
  const facts = Object.fromEntries(extras.smallPrint(mine({ finishedAt: "2026-12-31T10:20:30.000Z", tools: { node: "v22.20.0" }, commits: null })));
  assert.deepEqual(facts, { Judged: "2026-12-31 at 10:20 UTC", "Typing took": "9 seconds", "The fresh machine had": "node v22.20.0" });
  // An example ran on a laptop, and nothing may claim otherwise.
  assert.ok(!extras.smallPrint(example("tea-timer")).some(([name]: string[]) => /fresh/.test(name ?? "")));
  assert.deepEqual([1, 59, 60, 125].map(extras.duration), ["1 second", "59 seconds", "1 min", "2 min 5 s"]);
});

test("M68 a command links to its line at the judged commit, and only to GitHub", () => {
  assert.equal(extras.lineLink(mine({ readme: "docs/READ ME.md" }), 7), `https://github.com/a/b/blob/${mine().sha}/docs/READ%20ME.md?plain=1#L7`);
  assert.equal(extras.lineLink(example("tea-timer"), 7), null);
  for (const url of ["javascript:alert(1)", "https://github.com.evil.test/a/b", "https://github.com/a/b/../../c"]) {
    assert.equal(extras.lineLink(mine({ url }), 7), null, url);
  }
});

test("M69 the calendar is put into words", () => {
  const days = Array<number>(364).fill(0);
  days[7] = 20; // a Sunday
  days[9] = days[10] = days[11] = 1;
  assert.equal(extras.calendarFacts({ from: "", days, partial: false }), "23 commits in the last year, most of them on Sundays, 3 days in a row at best.");
  assert.equal(extras.calendarFacts({ from: "", days: days.map(() => 0), partial: false }), "No commit in the last year.");
  assert.equal(extras.calendarFacts(null), "");
});

test("M71 the clock knows which command it is", () => {
  const [first, second, third] = example("cookie-swap").steps;
  const steps = [{ ...first!, state: "works" as const }, { ...second!, state: "typing" as const }, third!];
  assert.deepEqual(extras.progress(mine({ phase: "typing", steps }), 65), { done: 1, total: 2, text: "Command 2 of 2, 1:05" });
  assert.equal(extras.progress(mine(), 5), null);
  assert.equal(extras.progress(mine({ phase: "reading", steps: [] }), -3).text, "0:00");
});

test("M72 he asks before he notifies, and only if the browser can", () => {
  assert.match(app, /typeof Notification === "undefined" \|\| !window\.isSecureContext/);
  assert.match(app, /Notification\.requestPermission\(\)/);
});

test("M73 noise is off until somebody wants it, and a bad score ends flat", () => {
  assert.match(app, /recall\("noise", false\)/);
  const [good, bad] = [extras.tune(100), extras.tune(20)] as [number, number][][];
  assert.equal(good!.length, bad!.length);
  assert.deepEqual(good!.slice(0, 5), bad!.slice(0, 5));
  assert.ok(bad!.at(-1)![0] < good!.at(-1)![0] * 0.8);
});

test("M74 snow is off until somebody wants it, lets clicks through and stays away for those who want no motion", () => {
  assert.match(css, /\.snow \{[^}]*pointer-events: none/);
  assert.match(app, /recall\("snow", false\) === true && !stillness\.matches/);
  assert.match(html, /<canvas id="snow"[^>]*aria-hidden="true"/);
});

test("M75 M76 the post and the badge lead to the verdict", () => {
  assert.equal(extras.postText(mine(), "https://x.test/v/1"), 'Momos typed the README of a/b into a fresh machine. 60/100 OH NO: "It died on the doorstep." https://x.test/v/1');
  assert.equal(extras.badgeMarkdown(mine(), "https://x.test"),
    "[![Momos: 60/100](https://x.test/api/verdicts/abcdefgh1234/badge.svg)](https://x.test/v/abcdefgh1234)");
  // Every file the page names is one the server can write.
  for (const kind of Object.keys(extras.FILES)) assert.ok(Object.hasOwn(SHAPES, kind), kind);
});

test("M77 M78 there is a square picture, and a certificate on paper", () => {
  assert.match(app, /squarePicture\(picture\)/);
  assert.match(css, /@media print/);
});

test("M77 the square picture holds the picture once, on plain wool", async (t) => {
  const drawn: number[][] = [];
  const ctx = { fillRect() {}, drawImage: (_picture: unknown, ...place: number[]) => drawn.push(place) };
  const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (done: (made: string) => void) => done("made") };
  const page = globalThis as Record<string, unknown>;
  const before = [page.document, page.createImageBitmap];
  t.after(() => ([page.document, page.createImageBitmap] = before));
  page.document = { createElement: () => canvas };
  page.createImageBitmap = async () => ({ width: 1600, height: 1600, close() {} });
  assert.equal(await extras.squarePicture("blob"), "made");
  assert.deepEqual(drawn, [[20, 20, 1040, 1040]]);
  assert.deepEqual([canvas.width, canvas.height], [1080, 1080]);
});

test("a button answers in its own place, and always gets its own label back", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const element = { textContent: "Copy the link", offsetWidth: 120, style: { minWidth: "" } };
  extras.flash(element, "Copy the link", "Copied");
  assert.deepEqual([element.textContent, element.style.minWidth], ["Copied", "120px"]);
  t.mock.timers.tick(700);
  extras.flash(element, "Copy the link", "Copied"); // an impatient second click
  t.mock.timers.tick(1500);
  assert.deepEqual([element.textContent, element.style.minWidth], ["Copy the link", ""]);
  for (const label of ["Copy the link", "Copy a post", "Copy the badge"]) assert.match(app, new RegExp(`copier\\("${label}"`));
  assert.match(app, /if \(square\) flash\(element, "Square picture", "No luck"\)/);
});

test("M79 keys do nothing while somebody types or holds another key", () => {
  const press = (key: string, more = {}) => extras.shortcut({ key, ...more });
  assert.deepEqual(["/", "n", "s", "c", "m", "?"].map((key) => press(key)), ["field", "new", "save", "copy", "poke", "help"]);
  for (const more of [{ typing: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { defaultPrevented: true }]) assert.equal(press("s", more), null);
  assert.equal(press("toString"), null);
  assert.match(html, /id="keys-on"/); // and they can be switched off
});

test("M80 M81 the page reads an address exactly as the server does", () => {
  const inputs = [
    "a/b", " a/b ", "github.com/a/b", "https://github.com/a/b/tree/main?x#y", "http://www.github.com/A/b.git", "git@github.com:a/b.git",
    "", "a", "a/b/c", "a/..", "a/.", "-a/b", "https://gitlab.com/a/b", "a b/c", `${"a".repeat(40)}/b`, "x".repeat(301), "https://github.com/a",
  ];
  for (const input of inputs) {
    const there = parseRepo(input);
    assert.equal(extras.readRepo(input), there && `${there.owner}/${there.name}`, input);
  }
  assert.equal(extras.readAs("https://github.com/a/b/issues"), "I read that as a/b.");
  assert.equal(extras.readAs("a/b"), "");
  assert.match(app, /URLSearchParams\(window\.location\.search\)\.get\("repo"\)/);
});

test("M82 an example can be watched again", () => {
  assert.match(html, /id="replay"[^>]*>Watch it happen</);
});

test("M83 other yarn changes the colours and nothing else, and he answers when poked", () => {
  const input = { seed: "a/b", chest: ["60/100", "OH NO"] as [string, string], bands: [{ id: "s1", state: "hole" as const }], days: null };
  const [plain, other, zero] = [sweaterPlan(input), sweaterPlan({ ...input, dye: 1 }), sweaterPlan({ ...input, dye: 0 })];
  assert.deepEqual(zero, plain);
  assert.notDeepEqual(other.colors, plain.colors);
  assert.deepEqual([other.seed, other.chest, other.rows], [plain.seed, plain.chest, plain.rows]);
  assert.notEqual(extras.pokeLine(0), extras.pokeLine(1));
  assert.equal(extras.pokeLine(0), extras.pokeLine(7));
  // A phone scrolls up to the sweater, but only if it is out of sight.
  assert.match(app, /if \(\$\("stage"\)\.getBoundingClientRect\(\)\.bottom <= 0\) \$\("stage"\)\.scrollIntoView/);
});
