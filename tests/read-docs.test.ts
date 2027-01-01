import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readOnly } from "../src/reading.ts";
import { PAGES, readSettings } from "../src/server.ts";
import { SHAPES } from "../src/share.ts";
import { parseArguments, readFolder, readingText, run } from "../src/terminal.ts";
import type { ReadingResponse } from "../src/types.ts";

const source = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = (name: string) => import(new URL(`../web/${name}.js`, import.meta.url).href);
/** As a reader sees it. */
const plain = (html: string): string => html.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const read = await page("read");
const docs = source("web/docs.html");
const NOW = Date.parse("2027-01-01T00:00:00Z");
const readingOf = (text: string): ReadingResponse => readOnly({ text, now: NOW });

// ---------------------------------------------------------------- /read

test("the samples show what their buttons promise, and say that they are invented", () => {
  const good = readingOf(read.SAMPLES.good.text);
  assert.ok(good.commands.length >= 4 && good.commands.every(({ skip }) => skip === null));
  assert.equal(read.adviceText(good.groups), "");
  const faults = readingOf(read.SAMPLES.faults.text);
  assert.ok(faults.commands.some(({ skip }) => skip === null));
  assert.equal(new Set(faults.commands.map(({ skip }) => skip).filter(Boolean)).size, 4);
  assert.ok(faults.groups.every(({ got, max }) => got < max));
  assert.deepEqual(readingOf(read.SAMPLES.words.text).commands, []);
  for (const { text, name } of Object.values<{ text: string; name: string }>(read.SAMPLES)) {
    assert.match(text, /This project is invented/);
    assert.match(name, /^Sample: /);
  }
  for (const { text, line } of [...good.commands, ...faults.commands]) {
    const sample = good.commands.some((each) => each.text === text) ? read.SAMPLES.good.text : read.SAMPLES.faults.text;
    assert.equal(sample.split("\n")[line - 1], text);
  }
});

test("a change of the text touches only the lines that changed", () => {
  for (const [before, after] of [["a\nb\nc", "a\nx\ny\nc"], ["a\na\na", "a\na"], ["", "a\nb"], ["a\nb", ""], ["a\nb", "a\nb"], ["a\nb", "b\na\nb"]] as const) {
    const lines = before.split("\n");
    const { start, drop, add } = read.changeOf(lines, after.split("\n"));
    lines.splice(start, drop, ...add);
    assert.deepEqual(lines, after.split("\n"));
  }
  assert.deepEqual(read.changeOf(["a", "b", "c"], ["a", "x", "c"]), { start: 1, drop: 1, add: ["x"] });
});

test("the page knows when there is no point in asking, and what to say when there is no answer", () => {
  assert.equal(read.complaint(" \n"), "There is nothing in it yet.");
  assert.equal(read.complaint("x".repeat(read.MAX_README)), "");
  assert.match(read.complaint("x".repeat(read.MAX_README + 1)), /200,001 characters.*200,000/);
  assert.equal(Number(/MAX_README = ([\d_]+);/.exec(source("src/server.ts"))?.[1]?.replaceAll("_", "")), read.MAX_README);
  assert.equal(read.countText("a\nb"), "2 lines, 3 characters");
  assert.equal(read.countText("a"), "1 line, 1 character");
  assert.match(read.failureText(0, undefined), /can't reach/);
  assert.equal(read.failureText(429, "Wait."), "Wait.");
  assert.match(read.failureText(500, undefined), /broke/);
});

test("the swatch has a row for each command, and its bands can be knitted", async () => {
  const { clothPlan } = await page("kit");
  const reading = readingOf(read.SAMPLES.faults.text);
  const bands = read.swatchBands(reading);
  assert.equal(bands.filter((band: { pattern?: string }) => band.pattern).length, reading.commands.filter(({ skip }) => !skip).length);
  assert.equal(bands.filter((band: { plain?: number }) => band.plain === 3).length, reading.commands.filter(({ skip }) => skip).length);
  assert.ok(clothPlan(37, bands).every((row: string[]) => row.length === 37 && row.every((color) => color.startsWith("#"))));
});

test("/read says what happens to the text, and that nothing is run", () => {
  const html = source("web/read.html");
  assert.match(html, /<textarea id="reader-text"/);
  assert.ok(html.includes("It is not kept."));
  assert.ok(html.includes("Nothing is run."));
  assert.ok(source("web/read.js").includes('"/api/read"'));
});

// ---------------------------------------------------------------- /docs

test("the contents list every chapter in its order", () => {
  const toc = docs.slice(docs.indexOf('id="toc"'), docs.indexOf("</details>"));
  const chapters = [...docs.matchAll(/<section id="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...toc.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]), chapters);
});

test("the documentation names every setting, option, error, file and address, and no other", async () => {
  const used = [...source("src/server.ts").matchAll(/env\["([A-Z_]+)"\]/g)].map((match) => match[1]!);
  const table = (name: string): string[] => {
    const from = docs.indexOf(`<table class="table ${name}">`);
    return [...docs.slice(from, docs.indexOf("</table>", from)).matchAll(/<th scope="row"><code>([^<]+)</g)].map((match) => match[1]!);
  };
  assert.deepEqual(table("settings").sort(), [...new Set(used)].sort());
  assert.deepEqual(table("shapes").sort(), Object.keys(SHAPES).sort());
  assert.deepEqual((await page("docs")).NAMES, table("shapes"));
  const errors = /const STATUS[^{]*\{([^}]*)\}/.exec(source("src/server.ts"))?.[1] ?? "";
  assert.deepEqual(table("errors").sort(), [...errors.matchAll(/^\s*"?([a-z-]+)"?: \d/gm)].map((match) => match[1]!).sort());
  let help = "";
  await run(["--help"], (text) => (help += text), () => {});
  for (const [option] of help.matchAll(/--[a-z]+/g)) assert.ok(docs.includes(`<code>${option}`), option);
  for (const [, path = ""] of source("src/server.ts").matchAll(/"(\/api\/[a-z]+)\/?"/g)) assert.ok(docs.includes(path), path);
  const { daily, port, host } = readSettings({}, "/");
  assert.ok(docs.includes(`<code>${daily}</code>`) && docs.includes(`<code>${port}</code>`) && docs.includes(`<code>${host}</code>`));
});

test("the commands in the documentation are understood, and the printed output is real", () => {
  const commands = [...`${docs}${source("web/read.html")}`.matchAll(/node src\/terminal\.ts ([^\n<]+)/g)].map((match) => match[1]!.trim().split(/\s+/));
  assert.ok(commands.length >= 6);
  for (const words of commands) assert.notEqual(parseArguments(words).action, "help");
  const shown = /\$ node src\/terminal\.ts read examples\/repos\/cookie-swap\n([\s\S]*?)<\/pre>/.exec(docs)?.[1] ?? "";
  const folder = new URL("../examples/repos/cookie-swap", import.meta.url).pathname;
  assert.equal(plain(shown).trimEnd(), readingText(readFolder(decodeURIComponent(folder), NOW)).trimEnd());
});

test("what the documentation shows as JSON is JSON", () => {
  const blocks = [...docs.matchAll(/<pre class="code output">(\{[\s\S]*?)<\/pre>/g)];
  assert.ok(blocks.length >= 5);
  for (const [, text = ""] of blocks) assert.doesNotThrow(() => JSON.parse(plain(text)), text);
  const sent = /-d '(\{"readme"[^']*)'/.exec(docs)?.[1] ?? "";
  assert.deepEqual(readingOf(JSON.parse(plain(sent)).readme).commands.map(({ line, text }) => [line, text]), [[4, "npm install"], [5, "code ."]]);
});

test("the contents know the chapter that is being read", async () => {
  const { chapterAt, readable } = await page("docs");
  assert.equal(chapterAt([300, 900], 200), 0);
  assert.equal(chapterAt([-500, 100, 900], 200), 1);
  assert.equal(chapterAt([-500, 100, 900], 200, true), 2);
  const days = Array.from({ length: 364 }, (_, day) => day % 3);
  assert.equal(readable({ days }).split("\n").length, 3);
  assert.deepEqual(JSON.parse(readable({ days })), { days });
  assert.ok(PAGES.includes("docs") && PAGES.includes("read"));
});
