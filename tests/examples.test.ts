import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { computeMarks } from "../src/marks.ts";
import { parseReadme } from "../src/readme.ts";
import { openStore } from "../src/store.ts";
import type { Verdict } from "../src/types.ts";
import { writeWords } from "../src/words.ts";
import { checkRepoDir, createLocalBench, REPOS, traces } from "../scripts/local-bench.ts";
import { EXAMPLES, judgedAt, NOTE, readFacts, record, VERDICTS } from "../scripts/record.ts";

const names = Object.keys(EXAMPLES);
const text = (name: string): string => readFileSync(join(VERDICTS, `example-${name}.json`), "utf8");
const load = (name: string): Verdict => JSON.parse(text(name)) as Verdict;

test("there is one recording for each invented project, and nothing else", () => {
  const folders = readdirSync(REPOS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  assert.deepEqual(folders.sort(), [...names].sort());
  assert.deepEqual(readdirSync(VERDICTS).sort(), names.map((name) => `example-${name}.json`).sort());
});

for (const name of names) {
  test(`${name}: the recording is labelled and invented`, () => {
    const verdict = load(name);
    assert.equal(verdict.id, `example-${name}`);
    assert.equal(verdict.repo, `invented/${name}`);
    assert.equal(verdict.url, "");
    assert.equal(verdict.phase, "done");
    assert.equal(verdict.failure, null);
    assert.deepEqual(verdict.example, { note: NOTE });
    assert.equal(verdict.issue?.url ?? null, null);
    if (verdict.issue) assert.match(verdict.issue.body, /invented/);
    assert.match(readFacts(name).readme?.text ?? "", /made up/);
    assert.doesNotMatch(text(name), /https?:\/\/(?!localhost)/);
  });

  test(`${name}: the recording fits the project and the rules of today`, () => {
    const verdict = load(name);
    const facts = readFacts(name);
    const reading = parseReadme(facts.readme?.text ?? "", facts);
    assert.deepEqual(verdict.steps.map((step) => step.state), EXAMPLES[name]);
    assert.deepEqual(verdict.steps.map((step) => step.command), reading.commands.map((command) => command.text));
    assert.equal(verdict.sha, facts.sha);
    assert.deepEqual(verdict.commits, facts.commits);
    const now = judgedAt(facts, Date.parse(verdict.finishedAt ?? ""));
    assert.deepEqual(verdict.marks, computeMarks({ facts, reading, steps: verdict.steps, now }));
  });

  test(`${name}: marks add up, and every lost point has advice`, () => {
    const { marks, words } = load(name);
    assert.ok(marks);
    assert.equal(marks.groups.reduce((sum, group) => sum + group.max, 0), 100);
    assert.equal(marks.groups.reduce((sum, group) => sum + group.got, 0), marks.score);
    for (const mark of marks.groups.flatMap((group) => group.marks)) {
      assert.notEqual(mark.reason, "");
      assert.equal(mark.advice !== null, mark.got < mark.max, mark.id);
    }
    assert.equal(words.chest[0], `${marks.score}/100`);
  });

  test(`${name}: the words are those of today, and claim no fresh machine`, () => {
    const { steps, marks, project, more, words, issue } = load(name);
    assert.ok(marks && project);
    assert.deepEqual(words, writeWords({ name, steps, marks, project, more: more ?? 0, example: true }));
    assert.match(words.summary, / on a laptop\./);
    assert.doesNotMatch(`${words.headline} ${words.summary} ${issue?.title}`, /fresh machine/);
  });

  test(`${name}: a repair is shown exactly where it worked`, () => {
    for (const step of load(name).steps) {
      assert.equal(step.repair !== null, step.state === "repaired");
      assert.equal(step.advice !== null, step.state === "repaired" || step.state === "broken");
    }
  });

  test(`${name}: nothing in the files points to the computer it was recorded on`, () => {
    const facts = readFacts(name);
    assert.match(facts.sha, /^[0-9a-f]{40}$/);
    assert.equal(facts.commits?.days.length, 364);
    assert.ok(facts.commits?.days.every((count) => Number.isInteger(count)));
    assert.equal(new Date(`${facts.commits?.from}T00:00:00Z`).getUTCDay(), 0);
    for (const trace of [...traces(), "/Users/", "/home/runner", "/var/folders"]) {
      assert.ok(!text(name).toLowerCase().includes(trace.toLowerCase()), "a local path or name");
    }
  });
}

test("the examples need nothing from the internet", () => {
  for (const name of names) {
    for (const path of readFacts(name).files) {
      if (path.endsWith("package.json")) {
        const manifest = JSON.parse(readFileSync(join(REPOS, name, path), "utf8")) as Record<string, Record<string, string>>;
        const wanted = { ...manifest["dependencies"], ...manifest["devDependencies"] };
        assert.ok(Object.values(wanted).every((version) => version.startsWith("file:")), path);
      }
      if (path.endsWith("package-lock.json")) {
        assert.doesNotMatch(readFileSync(join(REPOS, name, path), "utf8"), /https?:/);
      }
    }
  }
});

test("the store takes all three", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "momos-examples-"));
  try {
    const store = await openStore({ dataDir, examplesDir: dirname(VERDICTS) });
    assert.deepEqual(store.examples().map((verdict) => verdict.id).sort(), names.map((name) => `example-${name}`).sort());
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("the local bench refuses every other folder", () => {
  const elsewhere = mkdtempSync(join(tmpdir(), "momos-elsewhere-"));
  try {
    mkdirSync(join(elsewhere, "tea-timer"));
    symlinkSync(elsewhere, join(elsewhere, "link"));
    const refused = [
      elsewhere,
      join(elsewhere, "tea-timer"),
      join(elsewhere, "link"),
      REPOS,
      dirname(REPOS),
      join(REPOS, "tea-timer", "src"),
      join(REPOS, "tea-timer", "..", "..", "verdicts"),
      join(REPOS, "tea-timer.facts.json"),
      join(REPOS, "no-such-project"),
    ];
    for (const folder of refused) assert.throws(() => createLocalBench(folder), basename(folder));
    assert.equal(basename(checkRepoDir(join(REPOS, "tea-timer"))), "tea-timer");
  } finally {
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test("nothing in src/ or web/ uses the local bench", () => {
  const root = dirname(dirname(REPOS));
  for (const folder of ["src", "web"]) {
    for (const file of readdirSync(join(root, folder)).filter((name) => /\.(ts|js)$/.test(name))) {
      assert.doesNotMatch(readFileSync(join(root, folder, file), "utf8"), /(from|import)\s*\(?\s*["'][^"']*(local-bench|scripts\/)/, file);
    }
  }
});

test("the local bench hides its own paths, passes no environment on, and ends for good", async () => {
  process.env["MOMOS_TEST_SECRET"] = "not for a bench";
  const bench = createLocalBench(join(REPOS, "tea-timer"));
  try {
    const answer = await bench.run('echo "$HOME/x"; echo "[$MOMOS_TEST_SECRET][$SPRITES_TOKEN]"; echo oops >&2; exit 3');
    assert.equal(bench.hide(answer), "~/x\n[][]\noops\n");
    assert.throws(() => bench.hide("/Users/somebody"), /Nothing was written/);
    await assert.rejects(bench.run("sleep 5", { timeoutMs: 50 }), { code: "timeout" });
  } finally {
    delete process.env["MOMOS_TEST_SECRET"];
    await bench.destroy();
  }
  await bench.destroy();
  await assert.rejects(bench.run("echo hello"), { code: "unreachable" });
});

// The one that opens no port, so it can run anywhere. The real scripts, bash and npm.
test("typing the README of weekend-project again gives the recorded verdict", { timeout: 60_000 }, async () => {
  const fresh = await record("weekend-project", { limits: { lookMs: 100 } });
  const recorded = load("weekend-project");
  assert.deepEqual(fresh.steps.map((step) => [step.state, step.cause]), recorded.steps.map((step) => [step.state, step.cause]));
  assert.equal(fresh.marks?.score, recorded.marks?.score);
  assert.deepEqual(fresh.words, recorded.words);
});
