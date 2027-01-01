// The page quotes him, the recording and his limits. If one of those changes, the page must too.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { diagnose } from "../src/diagnose.ts";
import { parseReadme } from "../src/readme.ts";
import { LIMITS } from "../src/trial.ts";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const text = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const html = read("web/how.html");
const page = text(html);
const verdict = JSON.parse(read("examples/verdicts/example-cookie-swap.json"));
const has = (part: string): void => assert.ok(page.includes(part), part);

test("the walkthrough says what the recording says", () => {
  const [first, second, third] = verdict.steps;
  for (const part of [verdict.sha.slice(0, 12), verdict.project.label, first.command, first.output, first.cause, first.advice.replaceAll("`", ""),
    first.repair.commands[0], `took ${first.seconds} seconds`, second.command, second.output, `answers on port ${second.port}`, third.command, third.cause,
    verdict.words.headline, `${verdict.marks.score}/100`]) has(part);
  for (const { title, got, max } of verdict.marks.groups) assert.ok(html.includes(`<dt>${title}</dt><dd>${got}/${max}</dd>`), title);
  for (const [tool, version] of Object.entries(verdict.tools)) assert.ok(html.includes(`<dt>${tool}</dt><dd>${version}</dd>`), tool);
  const lines = read("examples/repos/cookie-swap/README.md").split("\n");
  const shown = [...html.matchAll(/<span class="nr">(\d+)<\/span><code>(.*?)<\/code>/g)];
  assert.equal(shown.length, 6);
  for (const [, line, code = ""] of shown) assert.equal(text(code), lines[Number(line) - 1]);
});

test("he refuses the commands on the page for the reason above them", () => {
  const skip = (command: string): string | null | undefined =>
    parseReadme(`# x\n\n## Getting started\n\n~~~sh\n${command}\n~~~\n`, { owner: "a", name: "x", files: [] } as never).commands[0]?.skip;
  const kinds = [...html.slice(html.indexOf('class="refusals"')).split("</dl>")[0]!.matchAll(/<dt>(.*?)<\/dt>\s*<dd>(.*?)<\/dd>/g)];
  assert.equal(kinds.length, 5);
  for (const [, reason = "", list = ""] of kinds) {
    const commands = [...list.matchAll(/<code>(.*?)<\/code>/g)].map((match) => text(match[1]!));
    for (const command of commands.length > 0 ? commands : [`echo ${"a".repeat(2001)}`]) assert.equal(skip(command), reason, command);
  }
  assert.equal(skip("git clone https://github.com/a/x.git"), undefined);
});

test("the causes, the advice and the repairs are his own", () => {
  const rows = [...html.matchAll(/<article class="repair-row" data-rule="([^"]+)">([\s\S]*?)<\/article>/g)];
  assert.equal(rows.length, 18);
  for (const [, rule = "", row = ""] of rows) {
    const part = (pattern: RegExp): string => text(pattern.exec(row)?.[1] ?? "");
    const command = part(/class="typed">(.*?)<\/span>/);
    // What the repos of these examples would have in them.
    const files = ["package.json", "requirements.txt", "composer.json", ".env.example", "start.sh"];
    const given = rule === "node-missing-module" || rule === "npm-missing-script" || rule === "node-openssl" ? ["package.json"] : files;
    const found = diagnose({
      command, exit: /not found$/.test(part(/class="wrong">(.*?)<\/span>/)) ? 127 : rule === "permission-denied" ? 126 : 1,
      output: part(/class="wrong">(.*?)<\/span>/), files: given, readme: "# thing\n", triedRules: [],
      scene: { cwd: ".", entries: given, scripts: ["build", "start"], tools: { node: "v22.20.0", python3: "3.13.7" } },
    });
    assert.equal(found.rule, rule);
    assert.equal(part(/<h4>(.*?)<\/h4>/), found.cause);
    assert.equal(part(/<\/h4>\s*<p>(.*?)<\/p>/), found.advice?.replaceAll("`", ""));
    assert.equal(part(/class="tries"><span>He tries<\/span> <code>(.*?)<\/code>/), found.repair?.action === "run" ? found.repair.command : "", rule);
  }
});

test("the limits and quotes are those in the code", () => {
  const minute = 60_000;
  assert.ok(html.includes(`<dt>A whole trial</dt><dd>${LIMITS.trialMs / minute} minutes</dd>`));
  assert.ok(html.includes(`<dt>One command</dt><dd>${LIMITS.commandMs / minute} minutes</dd>`));
  assert.ok(html.includes(`<dt>One repair</dt><dd>${LIMITS.repairMs / minute} minutes</dd>`));
  assert.ok(html.includes(`<dt>repairs for one command, at most</dt><dd>${LIMITS.repairs}</dd>`));
  has(`every ${LIMITS.lookMs / 1000} seconds`);
  const waiting = /MAX_WAITING = (\d+)/.exec(read("src/queue.ts"))?.[1];
  const commands = /MAX_COMMANDS = (\d+)/.exec(read("src/readme.ts"))?.[1];
  assert.ok(html.includes(`<dt>repos waiting, at most</dt><dd>${waiting}</dd>`));
  assert.ok(html.includes(`<dt>commands from a README, at most</dt><dd>${commands}</dd>`));
  const code = read("src/trial.ts") + read("src/diagnose.ts") + read("src/readme.ts");
  for (const [, quote = ""] of html.matchAll(/<q>(.*?)<\/q>/g)) assert.ok(code.includes(quote), quote);
});

test("the sweater follows the recording", async () => {
  const { trialScene, answerTo, STAGE_COUNT } = await import(new URL("../web/how.js", import.meta.url).href);
  assert.equal(html.match(/<li class="trial-step"/g)?.length, STAGE_COUNT);
  const bands = (stage: number): string[] => trialScene(verdict, stage).input.bands.map((band: { state: string }) => band.state);
  assert.deepEqual(bands(0), []);
  assert.deepEqual(bands(1), ["empty", "empty", "unknit"]);
  assert.deepEqual(bands(3), ["knitting", "empty", "unknit"]);
  assert.deepEqual(bands(5), ["patched", "empty", "unknit"]);
  assert.deepEqual(bands(STAGE_COUNT - 1), ["patched", "whole", "unknit"]);
  assert.deepEqual(trialScene(verdict, STAGE_COUNT - 2).input.chest, ["HOLD", "STILL"]);
  assert.deepEqual(trialScene(verdict, STAGE_COUNT - 1).input.chest, verdict.words.chest);

  assert.equal(answerTo(200, { commands: [{ skip: null }] }).tone, "good");
  assert.equal(answerTo(200, { commands: [{ skip: "No." }] }).text, "No.");
  assert.equal(answerTo(200, { commands: [] }).tone, "quiet");
  assert.equal(answerTo(429, { error: { message: "Wait." } }).text, "Wait.");
  assert.equal(answerTo(0, null).tone, "bad");
});
