import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { escapeMarkup, SHAPES, shapesOf, writeShape } from "../src/share.ts";
import type { FileKind, Step, Verdict } from "../src/types.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const example = (name: string): Verdict => JSON.parse(readFileSync(join(root, "examples/verdicts", `example-${name}.json`), "utf8"));
const write = (kind: FileKind, verdict: Verdict): string => {
  const shape = writeShape(kind, verdict);
  assert.ok(shape, kind);
  return shape.text;
};
const step = (change: Partial<Step>): Step => ({
  id: "s1", command: "npm ci", line: 3, state: "works", port: null, exit: 0, cause: null, advice: null, repair: null, tried: [],
  note: null, output: "", seconds: 1, ...change,
});
const withSteps = (...steps: Partial<Step>[]): Verdict => ({ ...example("tea-timer"), steps: steps.map(step) });

test("M43 the badge says the score, and is a picture on its own", () => {
  const badge = write("badge.svg", example("cookie-swap"));
  assert.match(badge, /^<svg xmlns=/);
  assert.match(badge, /60\/100 OH NO/);
  assert.doesNotMatch(badge, /style=|<script|href=/);
  const none = example("tea-timer");
  none.marks = { score: null, groups: [] };
  assert.match(write("badge.svg", none), /no score/);
});

test("M44 the card has a hole for what broke and a patch for what was repaired", () => {
  assert.match(write("card.svg", example("weekend-project")), /<ellipse/);
  const swap = write("card.svg", example("cookie-swap"));
  assert.match(swap, /stroke-dasharray="4 3" transform="rotate/);
  assert.doesNotMatch(swap, /<ellipse|NaN|undefined|Infinity/);
  assert.match(write("card.svg", withSteps()), /<\/svg>/);
});

test("M45 the report has every command, every mark and what to do", () => {
  const verdict = example("cookie-swap");
  const report = write("report.md", verdict);
  for (const each of verdict.steps) assert.ok(report.includes(each.command.split("\n")[0]!), each.command);
  for (const group of verdict.marks!.groups) for (const mark of group.marks) assert.ok(report.includes(`${mark.got}/${mark.max} `));
  assert.equal(report.match(/recorded example/gi)?.length, 1);
  // A reason without a full stop gets one before the advice.
  assert.match(report, /1 more after a repair\. Repair the first broken command\./);
});

test("M46 the issue is there when something broke, and only then", () => {
  assert.match(write("issue.md", example("cookie-swap")), /^# .* fails on a laptop\n/);
  assert.equal(writeShape("issue.md", example("tea-timer")), null);
});

test("M47 the setup script types what worked, with its repairs, and really works", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "momos-setup-"));
  try {
    for (const name of ["cookie-swap", "tea-timer"]) {
      const folder = join(dir, name);
      cpSync(join(root, "examples/repos", name), folder, { recursive: true });
      const script = write("setup.sh", example(name));
      assert.match(script, /\nwait\n$/);
      // It keeps the server running, so once that has answered, the whole group is ended.
      const file = join(dir, `${name}.sh`);
      writeFileSync(file, script.replace(/\nwait\n$/, '\necho "it answers"\nwait\n'));
      const child = spawn("bash", [file], { cwd: folder, stdio: ["ignore", "pipe", "ignore"], detached: true });
      try {
        const answered = await new Promise<boolean>((done) => {
          let out = "";
          child.stdout.on("data", (chunk) => {
            out += chunk;
            if (out.includes("it answers")) done(true);
          });
          child.on("exit", () => done(false));
          setTimeout(() => done(false), 25_000).unref();
        });
        assert.ok(answered, name);
      } finally {
        if (child.pid) try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone already */ }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("M47 a script stops at what stayed broken, and a misspelled script is spelled right", () => {
  const broken = write("setup.sh", withSteps({}, { command: "npm run\nboom", state: "broken" }, { command: "npm start", state: "blocked" }));
  assert.match(broken, /# npm run\n# boom\nexit 1\n$/);
  assert.doesNotMatch(broken, /npm start/);
  const spelled = write("setup.sh", withSteps({
    command: "cd app && npm run biuld", state: "repaired", cause: "package.json has no script called biuld.", repair: { commands: ["npm run build"] },
  }));
  assert.match(spelled, /\ncd app && npm run build\n/);
  assert.doesNotMatch(spelled, /biuld/);
  assert.equal(writeShape("setup.sh", withSteps({ state: "broken" })), null);
  // What he typed counts, where that isn't what the README says.
  assert.match(write("setup.sh", withSteps({ command: "git clone x && npm ci", typed: "npm ci" })), /\nnpm ci\n/);
});

test("M48 the workflow is offered for a README that ends well, and fills in nothing of its own", () => {
  const good = write("workflow.yml", example("tea-timer"));
  assert.match(good, /runs-on: ubuntu-latest/);
  assert.match(good, /answers \d+/);
  // Plain `shell: bash` adds pipefail, and he types without it.
  assert.match(good, /\n {8}shell: bash -e \{0\}\n/);
  assert.equal(writeShape("workflow.yml", example("weekend-project")), null);
  const sly = write("workflow.yml", withSteps({ command: "echo ${{ secrets.TOKEN }}\necho two" }));
  assert.doesNotMatch(sly, /\$\{\{ secrets/);
  for (const line of sly.slice(sly.indexOf("run: |") + 7).split("\n")) assert.ok(line === "" || line.startsWith("          "), line);
});

test("M49 the quick start has only what worked, and where to look", () => {
  const text = write("quickstart.md", example("cookie-swap"));
  assert.match(text, /^## Quick start\n/);
  assert.match(text, /npm install --no-audit --no-fund/);
  assert.match(text, /\nnpm run dev\n/);
  assert.match(text, /http:\/\/localhost:4180/);
  assert.doesNotMatch(text, /answers|your-name| &\n/);
  assert.equal(writeShape("quickstart.md", example("weekend-project")), null);
});

test("M50 plain text for a terminal has no control characters", () => {
  const verdict = withSteps({ command: "echo \u001b[31mred\u0007" });
  const text = write("verdict.txt", verdict);
  assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f]/);
  assert.match(text, /The README: \d+\/20/);
  const swap = write("verdict.txt", example("cookie-swap"));
  assert.match(swap, /\n {2}not typed +npm run invite/);
  assert.match(swap.replace(/\s+/g, " "), /on a laptop and not on a Sprite\. $/);
  assert.match(write("verdict.txt", withSteps({ state: "skipped", seconds: 3 })), /\n {2}not counted +npm ci/);
});

test("M51 JUnit counts what failed and what was not typed", () => {
  const xml = write("junit.xml", withSteps({}, { state: "broken", output: "a < b & \u0001 c" }, { state: "blocked" }, { state: "repaired", missing: "pnpm" }));
  assert.match(xml, /tests="4" failures="1" skipped="1"/);
  assert.match(xml, /a &lt; b &amp;/);
  assert.doesNotMatch(xml, /\u0001/);
});

test("no shape lets a stranger's text out of its place", () => {
  const evil = `"><script>alert(1)</script>]]>\n\`\`\`\n@everyone`;
  const verdict = withSteps({ command: evil, cause: evil, output: evil, state: "repaired", repair: { commands: [evil] } });
  verdict.repo = evil;
  verdict.words = { chest: ["60/100", "OH NO"], headline: evil, summary: evil };
  verdict.sha = "a".repeat(40);
  for (const kind of ["badge.svg", "card.svg", "junit.xml"] as const) assert.doesNotMatch(write(kind, verdict), /<script/, kind);
  // Outside of code blocks nothing may be HTML or mention anybody.
  const outside = write("report.md", verdict).replace(/^(`{3,})\w*\n[\s\S]*?\n\1$/gm, "");
  assert.doesNotMatch(outside, /<script|@everyone/);
  // The name of a repo can't leave the comment it stands in.
  const script = write("setup.sh", verdict);
  assert.doesNotMatch(script.slice(0, script.indexOf("set -e")), /\n(?!#)[^\n]/);
  assert.equal(escapeMarkup(`<a b="c">'&`), "&lt;a b=&quot;c&quot;&gt;&#39;&amp;");
});

test("nothing is offered before the end, and only known kinds are", () => {
  assert.deepEqual(shapesOf({ ...example("tea-timer"), phase: "typing" }), []);
  for (const kind of ["", "toString", "constructor", "../x"]) assert.equal(writeShape(kind, example("tea-timer")), null);
  assert.ok(shapesOf(example("cookie-swap")).length === Object.keys(SHAPES).length);
});

test("an example never claims a fresh machine", () => {
  for (const kind of ["setup.sh", "quickstart.md"] as const) {
    assert.doesNotMatch(write(kind, example("cookie-swap")), /fresh Linux machine/);
    assert.match(write(kind, { ...example("cookie-swap"), example: null }), /fresh Linux machine/);
  }
});

test("the scripts are valid shell", () => {
  for (const name of ["tea-timer", "cookie-swap", "weekend-project"]) {
    const shape = writeShape("setup.sh", example(name));
    if (shape) execFileSync("bash", ["-n"], { input: shape.text });
  }
});

test("a server started with & gets time before the next command", () => {
  const verdict = withSteps({ command: "node slow.cjs &" }, { command: "curl -sf http://127.0.0.1:4000" });
  for (const kind of ["setup.sh", "workflow.yml"] as const) {
    assert.match(write(kind, verdict), /\n *node slow\.cjs &\n *sleep 10 #[^\n]*\n\n *# README, line 3\n *curl /, kind);
  }
  assert.doesNotMatch(write("quickstart.md", verdict), /sleep/);
  // Not when it answered on a port, and not after an ordinary command.
  assert.doesNotMatch(write("setup.sh", withSteps({ command: "node server.js &", port: 4000 }, { command: "true && true" })), /sleep 10/);
});
