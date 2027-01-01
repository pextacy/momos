import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeBenches, readScriptHeader, unwrapOutput, WRAPPER } from "../src/bench.ts";
import type { FakeBenches } from "../src/bench.ts";
import { diagnose } from "../src/diagnose.ts";
import { cleanOutput, endsByItself, firstSteps, isReplacement, LIMITS, runTrial } from "../src/trial.ts";
import type { TrialOptions, TrialUpdate } from "../src/trial.ts";
import type { Bench, Blame, DiagnoseInput, Diagnosis, FakePlan, FakeResult, ReadmeReading, Repair, RepoFacts } from "../src/types.ts";

const facts: RepoFacts = {
  owner: "invented",
  name: "demo",
  fullName: "invented/demo",
  url: "https://github.com/invented/demo",
  sha: "a".repeat(40),
  description: null,
  language: null,
  license: null,
  archived: false,
  hasIssues: true,
  readme: { path: "README.md", text: "# demo" },
  files: ["package.json"],
  filesTruncated: false,
  commits: null,
  via: "example",
};

/** Commands; one that starts with "skip:" is a README skip. */
function reading(...commands: string[]): ReadmeReading {
  return {
    commands: commands.map((text, index) => ({
      id: `s${index + 1}`,
      text,
      run: text,
      line: index + 1,
      skip: text.startsWith("skip:") ? "It has a blank to fill in, and I won't guess." : null,
    })),
    more: 0,
    signs: { saysWhat: true, hasCommands: true, saysNeeds: true, saysResult: true, saysFinished: false },
  };
}

type Rule = { blame: Blame; repair?: Repair; missing?: string };

/** Output "E:name" is looked up here. A tried rule comes back without its repair. */
function rules(table: Record<string, Rule>): (input: DiagnoseInput) => Diagnosis {
  return (input) => {
    const names = [...input.output.matchAll(/E:([\w-]+)/g)].map((match) => match[1]!);
    const rule = names.find((name) => !input.triedRules.includes(name)) ?? names[0] ?? "unknown";
    const found = table[rule] ?? { blame: "unknown" as const };
    const counts = found.blame === "repo" || found.blame === "unknown";
    return {
      rule,
      blame: found.blame,
      cause: `cause ${rule}`,
      advice: counts ? `advice ${rule}` : null,
      repair: input.triedRules.includes(rule) ? null : (found.repair ?? null),
      ...(found.missing === undefined ? {} : { missing: found.missing }),
    };
  };
}

const fix = (command: string): Repair => ({ action: "run", command });

async function trial(
  commands: string[],
  plan: FakePlan,
  extra: Partial<TrialOptions> & { wrap?: (bench: Bench) => Bench } = {},
) {
  const benches: FakeBenches = createFakeBenches(plan);
  const { wrap, ...options } = extra;
  const made = await benches.create();
  const updates: TrialUpdate[] = [];
  const waits: number[] = [];
  let clock = 0;
  const result = await runTrial({
    bench: wrap ? wrap(made) : made,
    facts,
    reading: reading(...commands),
    onUpdate: (update) => updates.push(update),
    sleep: async (ms) => {
      waits.push(ms);
      clock += ms;
    },
    now: () => clock,
    diagnose: rules({}),
    ...options,
  });
  return {
    ...result,
    updates,
    waits,
    benches,
    typed: benches.typed,
    states: result.steps.map((step) => step.state),
    headers: benches.scripts.map((script) => readScriptHeader(script)!),
  };
}

const ok = [{ exit: 0 }];
const fails = (rule: string, exit = 1) => ({ exit, output: `E:${rule}\n` });

test("commands that exit 0 work; the next one gets folder and variables", async () => {
  const t = await trial(["cd app && npm ci", "npm test"], {
    commands: { "cd app && npm ci": [{ exit: 0, cwd: "app", output: "added 1\n" }], "npm test": ok },
  });
  assert.equal(t.failure, null);
  assert.deepEqual(t.states, ["works", "works"]);
  assert.equal(t.steps[0]!.output, "added 1");
  assert.equal(t.steps[0]!.exit, 0);
  assert.equal(t.steps[0]!.port, null);
  const second = t.headers.filter((header) => header.kind === "start")[1]!.data;
  assert.equal(Buffer.from(String(second["cwd"]), "base64").toString(), "/home/sprite/demo/app");
  assert.equal(second["env"], "s1.1");
  assert.ok(t.waits.every((ms) => ms === LIMITS.lookMs));
  assert.equal(t.benches.alive, 1, "the queue deletes the bench, not the trial");
});

test("a port that answers twice is a server, and it stays up", async () => {
  const t = await trial(["npm run dev", "npm test"], {
    commands: { "npm run dev": [{ exit: null, port: 5173, cwd: "app" }], "npm test": [{ exit: 0, looks: 4 }] },
  });
  assert.deepEqual(t.states, ["works", "works"]);
  assert.equal(t.steps[0]!.port, 5173);
  assert.equal(t.steps[0]!.exit, null);
  assert.equal(t.steps[1]!.port, null, "the earlier server's port is not the second command's");
  assert.equal(t.headers.filter((header) => header.kind === "knock").length, 2);
  assert.equal(t.headers.filter((header) => header.kind === "stop").length, 0);
  const second = t.headers.filter((header) => header.kind === "start")[1]!.data;
  assert.equal(Buffer.from(String(second["cwd"]), "base64").toString(), "/home/sprite/demo");
});

test("a server without HTTP counts, one with an error page gets a remark", async () => {
  const t = await trial(["db", "web"], {
    commands: { db: [{ exit: null, port: 5432, http: 0 }], web: [{ exit: null, port: 3000, http: 500 }] },
  });
  assert.deepEqual(t.steps.map((step) => step.port), [5432, 3000]);
  assert.equal(t.steps[0]!.note, null);
  assert.equal(t.steps[1]!.note, "It answers, but with an error page.");
});

test("a port that opens and dies is a failure, not a server", async () => {
  let looks = 0;
  const t = await trial(["start"], { commands: { start: [{ exit: null, port: 3000 }] } }, {
    wrap: (bench) => ({
      ...bench,
      run: async (script) => {
        const answer = await bench.run(script);
        if (readScriptHeader(script)?.kind !== "look" || ++looks < 2) return answer;
        return "exit=1\nalive=0\nports=\ncwd=/home/sprite/demo\n---\nboom\n";
      },
    }),
  });
  assert.deepEqual(t.states, ["broken"]);
  assert.equal(t.steps[0]!.output, "boom");
});

test("a repair that works: repaired, with the repair and the first failed output", async () => {
  const t = await trial(["npm ci", "npm test"], {
    commands: { "npm ci": [fails("lock"), { exit: 0, output: "fine" }], "npm install": ok, "npm test": ok },
  }, { diagnose: rules({ lock: { blame: "repo", repair: fix("npm install") } }) });
  assert.deepEqual(t.typed, ["npm ci", "npm install", "npm ci", "npm test"]);
  assert.deepEqual(t.states, ["repaired", "works"]);
  const step = t.steps[0]!;
  assert.deepEqual(step.repair, { commands: ["npm install"] });
  assert.equal(step.cause, "cause lock");
  assert.equal(step.advice, "advice lock");
  assert.deepEqual(step.tried, []);
  assert.equal(step.output, "E:lock");
  assert.equal(step.exit, 0);
  const starts = t.headers.filter((header) => header.kind === "start").map((header) => header.data["env"]);
  assert.deepEqual(starts, ["", "s1.1", "s1.2", "s1.3"]);
  assert.ok(t.updates.some((update) => update.phase === "repairing" && update.steps[0]!.state === "repairing"));
});

test("a tool the README forgot is named, but only when nothing else was wrong", async () => {
  const lacksPnpm = { blame: "repo" as const, repair: fix("npm install -g pnpm"), missing: "pnpm" };
  const plan = (...results: FakeResult[]) => ({ commands: { "pnpm install": results, "npm install -g pnpm": ok, "pnpm fix": ok } });
  const only = await trial(["pnpm install"], plan(fails("tool"), { exit: 0 }), { diagnose: rules({ tool: lacksPnpm }) });
  assert.deepEqual(only.states, ["repaired"]);
  assert.equal(only.steps[0]!.missing, "pnpm");
  const both = await trial(["pnpm install"], plan(fails("tool"), fails("lock"), { exit: 0 }), {
    diagnose: rules({ tool: lacksPnpm, lock: { blame: "repo", repair: fix("pnpm fix") } }),
  });
  assert.deepEqual(both.states, ["repaired"]);
  assert.equal(both.steps[0]!.missing, undefined);
});

test("the repair runs in the folder after the failure, the command again in the one before", async () => {
  const command = "cd app && npm ci";
  const t = await trial([command], {
    commands: { [command]: [{ ...fails("lock"), cwd: "app" }, { exit: 0, cwd: "app" }], "npm install": ok },
  }, { diagnose: rules({ lock: { blame: "repo", repair: fix("npm install") } }) });
  assert.deepEqual(t.states, ["repaired"]);
  const folders = t.headers
    .filter((header) => header.kind === "start")
    .map((header) => Buffer.from(String(header.data["cwd"]), "base64").toString());
  assert.deepEqual(folders, ["/home/sprite/demo", "/home/sprite/demo/app", "/home/sprite/demo"]);
});

test("two repairs in a row are both named; a third is not tried", async () => {
  const table = rules({
    a: { blame: "repo", repair: fix("fix a") },
    b: { blame: "repo", repair: fix("fix b") },
    c: { blame: "repo", repair: fix("fix c") },
  });
  const good = await trial(["x"], {
    commands: { x: [fails("a"), fails("b"), { exit: 0 }], "fix a": ok, "fix b": ok },
  }, { diagnose: table });
  assert.deepEqual(good.steps[0]!.repair, { commands: ["fix a", "fix b"] });
  assert.equal(good.steps[0]!.cause, "cause a");

  const bad = await trial(["x"], {
    commands: { x: [fails("a"), fails("b"), fails("c")], "fix a": ok, "fix b": ok, "fix c": ok },
  }, { diagnose: table });
  assert.deepEqual(bad.states, ["broken"]);
  assert.deepEqual(bad.steps[0]!.tried, ["fix a", "fix b"]);
  assert.equal(bad.steps[0]!.repair, null);
  assert.equal(bad.steps[0]!.cause, "cause a");
  assert.equal(bad.steps[0]!.output, "E:a");
  assert.ok(!bad.typed.includes("fix c"));
});

test("a repair that fails is listed as tried, and another one may still work", async () => {
  const t = await trial(["x"], {
    commands: { x: [{ exit: 1, output: "E:a E:b" }, { exit: 0 }], "fix a": [{ exit: 1 }], "fix b": ok },
  }, { diagnose: rules({ a: { blame: "repo", repair: fix("fix a") }, b: { blame: "repo", repair: fix("fix b") } }) });
  assert.deepEqual(t.typed, ["x", "fix a", "fix b", "x"]);
  assert.deepEqual(t.states, ["repaired"]);
  assert.deepEqual(t.steps[0]!.repair, { commands: ["fix b"] });
  assert.deepEqual(t.steps[0]!.tried, ["fix a"]);
});

test("after a broken command the rest is blocked and not typed; README skips stay skipped", async () => {
  const t = await trial(["bad", "later", "skip: <x>", "last"], { commands: { bad: [fails("odd")], later: ok, last: ok } });
  assert.deepEqual(t.states, ["broken", "blocked", "skipped", "blocked"]);
  assert.equal(t.steps[1]!.cause, "Never got there.");
  assert.deepEqual(t.typed, ["bad"]);
});

test("bad luck is retried after 3 and 8 seconds and never counts", async () => {
  const diagnose = rules({ net: { blame: "luck" } });
  const once = await trial(["x"], { commands: { x: [fails("net"), { exit: 0 }] } }, { diagnose });
  assert.deepEqual(once.states, ["works"]);
  assert.equal(once.steps[0]!.cause, null);

  const always = await trial(["x", "y"], { commands: { x: [fails("net")], y: [fails("odd")] } }, { diagnose });
  assert.deepEqual(always.typed, ["x", "x", "x", "y"]);
  assert.deepEqual(always.waits.filter((ms) => ms !== LIMITS.lookMs), [3000, 8000]);
  assert.deepEqual(always.states, ["skipped", "skipped"]);
  assert.equal(always.steps[0]!.cause, "cause net");
  assert.equal(always.steps[1]!.cause, "It failed, but an earlier command I couldn't judge may be why.");
});

test("bad luck during a repair costs nothing, neither here nor later", async () => {
  const diagnose = rules({
    a: { blame: "repo", repair: fix("fix a") }, net: { blame: "luck" }, mine: { blame: "machine" }, key: { blame: "key" },
  });
  const t = await trial(["x", "y", "z"], { commands: { x: [fails("a")], "fix a": [fails("net")], y: ok, z: [fails("odd")] } }, { diagnose });
  assert.deepEqual(t.typed, ["x", "fix a", "fix a", "fix a", "y", "z"]);
  assert.deepEqual(t.states, ["skipped", "works", "skipped"]);
  const step = t.steps[0]!;
  assert.equal(step.cause, "cause a I couldn't finish trying a repair. The network got in the way. That doesn't count.");
  assert.deepEqual(step.tried, [], "an interrupted repair is not one that didn't help");
  assert.equal(step.advice, null);
  assert.equal(step.repair, null);
  assert.equal(step.output, "E:a");

  // The same when his machine stops the repair, or when luck or a key stops the retry after it.
  const machine = await trial(["x"], { commands: { x: [fails("a")], "fix a": [fails("mine")] } }, { diagnose });
  assert.deepEqual(machine.states, ["skipped"]);
  assert.match(machine.steps[0]!.cause ?? "", /My machine got in the way/);
  for (const later of ["net", "key"]) {
    const retry = await trial(["x"], { commands: { x: [fails("a"), fails(later)], "fix a": ok } }, { diagnose });
    assert.deepEqual(retry.states, ["skipped"], later);
    assert.equal(retry.steps[0]!.repair, null);
  }
});

test("a repair that was in vain is not recommended", async () => {
  const real = { diagnose };
  const lock = "npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.\n";
  const command = "npm install --no-audit --no-fund";
  for (const repair of [{ exit: 1, output: "odd\n" }, { exit: 0 }]) {
    const t = await trial(["npm ci"], {
      commands: { "npm ci": [{ exit: 1, output: lock }], [command]: [repair] },
      packageJson: "{}",
      entries: ["package.json", "package-lock.json"],
    }, real);
    assert.deepEqual(t.states, ["broken"]);
    assert.deepEqual(t.steps[0]!.tried, [command]);
    assert.ok(t.steps[0]!.advice);
    assert.doesNotMatch(t.steps[0]!.advice!, /npm install/);
  }
});

test("reader and key are skipped; only key casts doubt on what follows", async () => {
  const diagnose = rules({ prose: { blame: "reader" }, key: { blame: "key" } });
  const reader = await trial(["x", "y"], { commands: { x: [fails("prose")], y: [fails("odd")] } }, { diagnose });
  assert.deepEqual(reader.states, ["skipped", "broken"]);
  const key = await trial(["x", "y"], { commands: { x: [fails("key")], y: [fails("odd")] } }, { diagnose });
  assert.deepEqual(key.states, ["skipped", "skipped"]);
});

test("a README skip excuses only failures nobody can explain", async () => {
  const diagnose = rules({ a: { blame: "repo" } });
  const plan = { commands: { x: [fails("a")], y: [fails("odd")] } };
  assert.deepEqual((await trial(["skip: <x>", "x"], plan, { diagnose })).states, ["skipped", "broken"]);
  assert.deepEqual((await trial(["skip: <x>", "y"], plan, { diagnose })).states, ["skipped", "skipped"]);
});

test("the machine's own fault is repaired silently", async () => {
  const diagnose = rules({ venv: { blame: "machine", repair: fix("get venv") }, docker: { blame: "machine" } });
  const t = await trial(["x"], { commands: { x: [fails("venv"), { exit: 0, output: "fine" }], "get venv": ok } }, { diagnose });
  assert.deepEqual(t.states, ["works"]);
  assert.equal(t.steps[0]!.repair, null);
  assert.deepEqual(t.steps[0]!.tried, []);
  assert.match(t.steps[0]!.note ?? "", /^My machine/);
  assert.ok(t.updates.every((update) => update.phase !== "repairing"));

  const none = await trial(["x"], { commands: { x: [fails("docker")] } }, { diagnose });
  assert.deepEqual(none.states, ["skipped"]);
  assert.equal(none.steps[0]!.cause, "cause docker");
});

test("a port clash: earlier servers are stopped and the same port may answer again", async () => {
  const t = await trial(["npm run dev", "npm start"], {
    commands: { "npm run dev": [{ exit: null, port: 3000 }], "npm start": [fails("port"), { exit: null, port: 3000 }] },
  }, { diagnose: rules({ port: { blame: "machine", repair: { action: "stop-servers" } } }) });
  assert.deepEqual(t.states, ["works", "works"]);
  assert.equal(t.steps[1]!.port, 3000);
  assert.match(t.steps[1]!.note ?? "", /earlier command/);
  assert.ok(t.headers.some((header) => header.kind === "stop" && String(header.data["runs"]) === "s1.1"));
});

test("a command that never ends is stopped and doesn't count", async () => {
  const t = await trial(["watch", "slow", "bad"], {
    commands: { watch: [{ exit: null, output: "Watching for changes" }], slow: [{ exit: null, output: "..." }], bad: [fails("odd")] },
  });
  assert.deepEqual(t.states, ["skipped", "skipped", "skipped"]);
  assert.equal(t.steps[0]!.cause, "It was still running and never opened a port, so I can't say.");
  assert.match(t.steps[1]!.cause ?? "", /patience/);
  assert.equal(t.steps[0]!.seconds, 240);
  assert.equal(t.headers.filter((header) => header.kind === "stop").length, 2);

  const watchOnly = await trial(["watch", "bad"], {
    commands: { watch: [{ exit: null, output: "Watching" }], bad: [fails("odd")] },
  });
  assert.deepEqual(watchOnly.states, ["skipped", "broken"], "a watcher casts no doubt on the rest");
});

test("when the trial's time is up the rest is skipped, even with a clock that stands still", async () => {
  const t = await trial(["a", "b", "c", "d", "e"], { commands: {}, otherwise: { exit: null } }, { now: () => 0 });
  assert.deepEqual(t.states, ["skipped", "skipped", "skipped", "skipped", "skipped"]);
  assert.equal(t.steps[4]!.cause, "I ran out of time. That doesn't count.");
  assert.ok(t.waits.reduce((sum, ms) => sum + ms, 0) <= LIMITS.trialMs + LIMITS.lookMs);
});

test("a repair cut short by the time limit costs nothing", async () => {
  const t = await trial(["x", "y"], { commands: { x: [fails("a")], "fix a": [{ exit: null }] } }, {
    diagnose: rules({ a: { blame: "repo", repair: fix("fix a") } }),
    limits: { trialMs: 30_000 },
  });
  assert.deepEqual(t.states, ["skipped", "skipped"]);
  assert.match(t.steps[0]!.cause ?? "", /^cause a .*ran out of time/);
  assert.deepEqual(t.steps[0]!.tried, []);
  assert.equal(t.steps[0]!.repair, null);
});

test("no machine: a failure and untouched steps, never an exception", async () => {
  const code = await trial(["x"], { commands: {}, codeFails: true });
  assert.equal(code.failure?.kind, "machine");
  assert.deepEqual(code.states, ["waiting"]);
  assert.equal(code.headers.filter((header) => header.kind === "code").length, 2);

  const dead = await trial(["x"], { commands: {} }, {
    wrap: (bench) => ({ ...bench, run: () => Promise.reject(new Error("gone")) }),
  });
  assert.equal(dead.failure?.kind, "machine");

  const odd = await trial(["x"], { commands: {} }, { facts: { ...facts, url: "https://example.com/$(id)" } });
  assert.equal(odd.failure?.kind, "machine");
  assert.ok(!odd.headers.some((header) => header.kind === "code"));
});

test("losing sight of a command is his fault, and so is everything that throws", async () => {
  const lost = await trial(["x", "y"], { commands: { x: [{ exit: null }], y: ok } }, {
    wrap: (bench) => ({
      ...bench,
      run: async (script) => {
        const header = readScriptHeader(script);
        if (header?.kind === "look" && header.data["run"] === "s1.1") throw new Error("unreachable");
        return bench.run(script);
      },
    }),
    onUpdate: () => {
      throw new Error("nobody is watching");
    },
  });
  assert.deepEqual(lost.states, ["skipped", "works"]);
  assert.equal(lost.steps[0]!.cause, "I lost sight of it. My fault, so it doesn't count.");

  const bug = await trial(["x"], { commands: { x: [fails("a")] } }, {
    diagnose: () => {
      throw new Error("a bug");
    },
  });
  assert.deepEqual(bug.states, ["skipped"]);
});

test("the scene that diagnose gets", async () => {
  const seen: DiagnoseInput[] = [];
  await trial(["cd app && x"], {
    commands: { "cd app && x": [{ exit: 3, output: "\x1b[31mred\x1b[0m\n", cwd: "app" }] },
    packageJson: '{"scripts":{"build":"tsc","dev":"vite"}}',
    entries: ["package.json", "src"],
    tools: { node: "v22.20.0" },
  }, {
    diagnose: (input) => {
      seen.push(input);
      return rules({})(input);
    },
  });
  assert.deepEqual(seen[0], {
    command: "cd app && x",
    exit: 3,
    output: "red",
    scene: { cwd: "app", entries: ["package.json", "src"], scripts: ["build", "dev"], tools: { node: "v22.20.0" } },
    files: ["package.json"],
    readme: "# demo",
    triedRules: [],
  });
});

test("updates are copies and show the output while a command runs", async () => {
  const t = await trial(["x"], { commands: { x: [{ exit: 0, looks: 3, output: "half way" }] } });
  assert.equal(t.updates[0]!.phase, "unpacking");
  assert.equal(t.updates[0]!.steps[0]!.state, "waiting");
  assert.ok(t.updates.some((update) => update.steps[0]!.state === "typing" && update.steps[0]!.output === "half way"));
  assert.equal(t.updates.at(-1)!.steps[0]!.state, "works");
  t.updates.at(-1)!.steps[0]!.state = "broken";
  assert.equal(t.steps[0]!.state, "works");
});

test("scripts stay under the limit with the longest command", async () => {
  const long = `echo ${"x".repeat(1995)}`;
  const t = await trial([long], { commands: { [long]: ok } });
  assert.deepEqual(t.states, ["works"]);
  assert.ok(t.benches.scripts.every((script) => Buffer.byteLength(script) < 8192));
  const longer = `echo ${"x".repeat(4000)}`;
  assert.equal((await trial([longer], { commands: { [longer]: ok } })).steps[0]!.cause, "It is too long to type.");
});

test("firstSteps", () => {
  const steps = firstSteps(reading("npm ci", "skip: <x>"));
  assert.deepEqual(steps.map((step) => [step.id, step.state, step.cause]), [
    ["s1", "waiting", null],
    ["s2", "skipped", "It has a blank to fill in, and I won't guess."],
  ]);
});

test("cleanOutput", () => {
  assert.equal(cleanOutput("\x1b[1;31mred\x1b[0m \x1b]8;;http://a\x07link\x1b]8;;\x07\r\n", 100), "red link");
  assert.equal(cleanOutput("10%\r50%\r100%\r\ndone\r", 100), "100%\ndone");
  assert.equal(cleanOutput("a\x00\x08b\u202Ec\td", 100), "abc\td");
  assert.equal(cleanOutput("one\ntwo", 3), "two");
  assert.equal(cleanOutput("x\u{1F600}y", 2), "y", "no half characters");
  assert.equal(cleanOutput("abc", 0), "");
  const started = performance.now();
  cleanOutput("\x1b]".repeat(100_000) + "\x1b[".repeat(100_000) + "\r".repeat(100_000), 4000);
  assert.ok(performance.now() - started < 1000);
});

// ---------------------------------------------------------------- the real scripts, with bash

/** Runs the scripts on this computer in a temporary home. Only for the commands written below. */
async function realBench(bin = ""): Promise<{ bench: Bench; home: string; clean(): Promise<void> }> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "momos-trial-")));
  const env = { HOME: home, PATH: `${bin}${process.env["PATH"] ?? ""}` };
  const runs = new Set<string>();
  const run = (script: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const header = readScriptHeader(script);
      if (header?.kind === "start") runs.add(String(header.data["run"]));
      execFile("bash", ["-c", WRAPPER, "momos", "00ff", script], { env, cwd: home, timeout: 30_000 }, (error, stdout) => {
        if (error) reject(error);
        else resolve(unwrapOutput(stdout, "00ff"));
      });
    });
  return {
    bench: { name: "momos-bench-local", run, destroy: async () => {} },
    home,
    async clean() {
      const ids = [...runs].join(" ");
      await run(`for r in ${ids}; do kill -KILL -- "-$(cat "$HOME/.momos/$r/pid")" 2>/dev/null; done`);
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

test("real scripts: exit codes, folder, variables, a server, a repair and a stop", { timeout: 120_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    await mkdir(join(home, "demo", "my app"), { recursive: true });
    await writeFile(join(home, "demo", "my app", "package.json"), '{"scripts":{"build":"true"}}');
    await writeFile(
      join(home, "demo", "server.mjs"),
      'import http from "node:http";\n' +
        'http.createServer((_, r) => r.end("hi")).listen(0, "127.0.0.1", () => console.log("up"));\n',
    );
    const seen: DiagnoseInput[] = [];
    const diagnose = rules({
      gone: { blame: "repo", repair: fix("touch fixed && export REPAIRED=yes") },
      clash: { blame: "machine", repair: { action: "stop-servers" } },
    });
    const commands = [
      `export WORD="it's \\"two\\" words" D=mine S=mine && cd 'my app'`,
      `[ "$WORD" = "it's \\"two\\" words" ] && [ "$D$S$NO_COLOR" = minemine1 ] && basename "$PWD"`,
      "exec node ../server.mjs",
      "[ -f fixed ] && echo \"repaired=$REPAIRED\" || { echo E:gone; (exit 7); }",
      'if kill -0 -- "-$(cat "$HOME/.momos/s3.1/pid")" 2>/dev/null; then echo E:clash; exit 4; fi; echo free',
      "exec sh -c 'echo bye; exit 5'",
    ];
    const result = await runTrial({
      bench,
      facts,
      reading: reading(...commands),
      onUpdate: () => {},
      limits: { lookMs: 100, commandMs: 20_000 },
      codeScript: 'echo hello; echo "code=ok:$HOME/demo"',
      diagnose: (input) => {
        seen.push(input);
        return diagnose(input);
      },
    });
    assert.equal(result.failure, null);
    // What a login shell finds first. With two Node.js on a computer that need not be this one.
    assert.equal(result.tools["node"], (await bench.run("bash -lc 'node --version' 2>/dev/null")).trim().split("\n").at(-1));
    const [folder, words, server, repaired, clash, last] = result.steps;
    assert.equal(folder!.state, "works", folder!.output);
    assert.equal(words!.output, "my app");
    assert.equal(server!.state, "works", server!.output);
    assert.ok(server!.port !== null && server!.port > 0);
    assert.equal(repaired!.state, "repaired", repaired!.output);
    assert.equal(repaired!.output, "E:gone");
    assert.equal(clash!.state, "works", clash!.output);
    assert.equal(clash!.output, "free");
    assert.match(clash!.note ?? "", /stopped/);
    assert.equal(last!.state, "broken");
    assert.equal(last!.exit, 5, "exec keeps the exit code");
    assert.equal(last!.output, "bye");
    assert.equal(seen[0]!.exit, 7);
    assert.equal(seen[0]!.scene.cwd, "my app");
    assert.deepEqual(seen[0]!.scene.entries, ["package.json"]);
    assert.deepEqual(seen[0]!.scene.scripts, ["build"]);
  } finally {
    await clean();
  }
});

test("real scripts: a server that says nothing over HTTP, and a folder that is gone", { timeout: 60_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    await mkdir(join(home, "demo", "sub"), { recursive: true });
    await writeFile(
      join(home, "demo", "quiet.mjs"),
      'import net from "node:net";\nnet.createServer((s) => s.on("error", () => {})).listen(0, "127.0.0.1");\n',
    );
    const result = await runTrial({
      bench,
      facts,
      reading: reading("node quiet.mjs", "cd sub && rmdir ../sub", "echo here"),
      onUpdate: () => {},
      limits: { lookMs: 100, commandMs: 30_000 },
      codeScript: 'echo "code=ok:$HOME/demo"',
      diagnose: rules({}),
    });
    assert.ok(result.steps[0]!.port !== null, result.steps[0]!.output);
    assert.equal(result.steps[1]!.state, "works", result.steps[1]!.output);
    assert.equal(result.steps[2]!.state, "skipped", "his bookkeeping lost the folder, so it doesn't count");
  } finally {
    await clean();
  }
});

test("real scripts: started twice runs once, and a command that vanishes is lost at once", { timeout: 60_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    await mkdir(join(home, "demo"));
    const started: string[] = [];
    const result = await runTrial({
      // Like a lost answer: every start is sent again.
      bench: {
        ...bench,
        run: async (script) => {
          const answer = await bench.run(script);
          if (readScriptHeader(script)?.kind !== "start") return answer;
          started.push(answer.trim(), (await bench.run(script)).trim());
          return answer;
        },
      },
      facts,
      reading: reading(
        "echo once >> times; cat times",
        'echo "$npm_config_yes $npm_config_audit $BROWSER $GIT_TERMINAL_PROMPT $PIP_NO_INPUT"',
        "kill -KILL $PPID",
      ),
      onUpdate: () => {},
      limits: { lookMs: 100, commandMs: 10_000 },
      codeScript: 'echo "code=ok:$HOME/demo"',
      diagnose: rules({}),
    });
    assert.equal(result.steps[0]!.output, "once");
    assert.deepEqual([...new Set(started)], ["started"]);
    assert.equal(result.steps[1]!.output, "true false true 0 1", "nothing may ask a question");
    assert.equal(result.steps[2]!.state, "skipped");
    assert.equal(result.steps[2]!.cause, "I lost sight of it. My fault, so it doesn't count.");
  } finally {
    await clean();
  }
});

test("real scripts: a port of an earlier command's process is not the next command's (invented /proc)", { timeout: 60_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    await mkdir(join(home, "demo"));
    await mkdir(join(home, "proc", "net"), { recursive: true });
    await writeFile(join(home, "proc", "net", "tcp"), "");
    // Opens a port and writes what Linux would say about it, with the process group it is given.
    await writeFile(
      join(home, "demo", "listen.mjs"),
      `import http from "node:http";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
const [group, inode] = process.argv.slice(2);
const proc = process.env.HOME + "/proc";
const server = http.createServer((_, r) => r.end("hi")).listen(0, "127.0.0.1", () => {
  const port = server.address().port.toString(16).toUpperCase().padStart(4, "0");
  mkdirSync(proc + "/" + process.pid + "/fd", { recursive: true });
  symlinkSync("socket:[" + inode + "]", proc + "/" + process.pid + "/fd/3");
  writeFileSync(proc + "/" + process.pid + "/stat", process.pid + " (a (odd) name) S 1 " + group + " 1 0");
  writeFileSync(proc + "/net/tcp", "  0: 0100007F:" + port + " 00000000:0000 0A 0:0 0:0 0 1000 0 " + inode + " 1\\n");
});
`,
    );
    const pid = (run: string): string => `"$(cat "$HOME/.momos/${run}/pid")"`;
    const result = await runTrial({
      bench: { ...bench, run: (script) => bench.run(script.replaceAll("/proc/", `${home}/proc/`)) },
      facts,
      reading: reading(
        "sleep 50 &",
        `node listen.mjs ${pid("s2.1")} 71`,
        "node listen.mjs 999999 72",
        `node listen.mjs ${pid("s1.1")} 73 & sleep 4; exit 5`,
      ),
      onUpdate: () => {},
      limits: { lookMs: 100, commandMs: 20_000 },
      codeScript: 'echo "code=ok:$HOME/demo"',
      diagnose: rules({}),
    });
    assert.deepEqual(result.steps.map((step) => step.state), ["works", "works", "works", "broken"]);
    assert.ok(result.steps[1]!.port, "its own port counts");
    assert.ok(result.steps[2]!.port, "and so does one whose owner nobody knows");
    assert.equal(result.steps[3]!.port, null);
    assert.equal(result.steps[3]!.exit, 5);
  } finally {
    await clean();
  }
});

test("real scripts: the clone asks for exactly this commit (with a stand-in for git)", { timeout: 60_000 }, async () => {
  const bin = await mkdtemp(join(tmpdir(), "momos-git-"));
  const { bench, home, clean } = await realBench(`${bin}:`);
  try {
    // Fails the first fetch, so the second attempt is tried too. Nothing goes over the network.
    await writeFile(
      join(bin, "git"),
      '#!/bin/bash\necho "$PWD: $*" >> "$HOME/git.log"\n' +
        '[ "$1" = fetch ] && [ ! -e "$HOME/again" ] && { touch "$HOME/again"; echo "fatal: no"; exit 128; }\nexit 0\n',
      { mode: 0o755 },
    );
    const result = await runTrial({
      bench,
      facts: { ...facts, name: ".profile", url: "https://github.com/invented/.profile" },
      reading: reading('basename "$PWD"'),
      onUpdate: () => {},
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 100))),
      diagnose: rules({}),
    });
    assert.equal(result.failure, null);
    assert.equal(result.steps[0]!.output, "repo.profile");
    const log = (await readFile(join(home, "git.log"), "utf8")).trim().split("\n");
    const fetch = `${home}/repo.profile: fetch -q --depth 1 https://github.com/invented/.profile.git ${facts.sha}`;
    assert.equal(log.filter((line) => line === fetch).length, 2);
    assert.equal(log.filter((line) => line.includes("remote set-url")).length, 0, "only when adding it fails");
    assert.equal(log.at(-1), `${home}/repo.profile: checkout -q -f FETCH_HEAD`);
  } finally {
    await clean();
    await rm(bin, { recursive: true, force: true });
  }
});

test("a misspelled script: the right name is typed instead, and then counts as the repair", async () => {
  const missing = { exit: 1, cwd: "web", output: 'npm error Missing script: "biuld"\n' };
  const packageJson = JSON.stringify({ scripts: { build: "x", start: "y" } });
  const real = { diagnose };
  const plan = (result: FakePlan["commands"][string]): FakePlan => ({
    packageJson, commands: { "cd web && npm run biuld": [missing], "npm run build": result, "npm start": ok },
  });

  const good = await trial(["cd web && npm run biuld", "npm start"], plan(ok), real);
  assert.deepEqual(good.states, ["repaired", "works"]);
  assert.deepEqual(good.steps[0]!.repair, { commands: ["npm run build"] });
  assert.deepEqual(good.steps[0]!.tried, []);
  assert.equal(good.steps[0]!.cause, "package.json has no script called biuld.");
  assert.match(good.steps[0]!.output, /Missing script/);
  assert.deepEqual(good.typed, ["cd web && npm run biuld", "npm run build", "npm start"]);
  const starts = good.headers.filter((header) => header.kind === "start");
  for (const start of starts.slice(1)) {
    assert.equal(Buffer.from(String(start.data["cwd"]), "base64").toString(), "/home/sprite/demo/web");
  }

  const bad = await trial(["cd web && npm run biuld", "npm start"], plan([{ exit: 1, output: "boom\n" }]), real);
  assert.deepEqual(bad.states, ["broken", "blocked"]);
  assert.equal(bad.steps[0]!.repair, null);
  assert.deepEqual(bad.steps[0]!.tried, ["npm run build"]);

  const server = await trial(["cd web && npm run biuld"], plan([{ exit: null, port: 3000 }]), real);
  assert.deepEqual(server.states, ["repaired"]);
  assert.equal(server.steps[0]!.port, 3000);
  assert.equal(server.steps[0]!.exit, null, "not the exit code of the failure before");
});

test("after a replacement, every further attempt starts in the replacement's folder", async () => {
  const table = rules({ a: { blame: "repo", repair: fix("fix a") }, m: { blame: "machine", repair: fix("fix m") } });
  const t = await trial(["cd app && npm run biuld"], {
    packageJson: '{"scripts":{"build":"x"}}',
    commands: {
      "cd app && npm run biuld": [{ exit: 1, cwd: "app", output: 'npm error Missing script: "biuld"\n' }],
      "npm run build": [fails("a"), fails("m"), { exit: 0 }],
      "fix a": ok,
      "fix m": ok,
    },
  }, { diagnose: (input) => (input.output.includes("Missing script") ? diagnose(input) : table(input)) });
  assert.deepEqual(t.states, ["repaired"]);
  assert.deepEqual(t.typed, ["cd app && npm run biuld", "npm run build", "fix a", "npm run build", "fix m", "npm run build"]);
  const folders = t.headers
    .filter((header) => header.kind === "start")
    .map((header) => Buffer.from(String(header.data["cwd"]), "base64").toString());
  assert.deepEqual(folders, ["/home/sprite/demo", ...Array(5).fill("/home/sprite/demo/app")]);
});

test("a server put in the background gets a moment to open its port", async () => {
  let looks = 0;
  const late = (bench: Bench): Bench => ({
    ...bench,
    run: async (script) => {
      const answer = await bench.run(script);
      // The port of s1.1 opens at the fourth look.
      return readScriptHeader(script)?.kind === "look" && ++looks >= 4 ? answer.replace("ports=", "ports=3000,") : answer;
    },
  });
  const plan = { commands: { "npm start &": ok, "npm test": [{ ...fails("odd"), looks: 4 }] } };
  const t = await trial(["npm start &", "npm test"], plan, { wrap: late });
  assert.deepEqual(t.states, ["works", "broken"], "the port isn't npm test's");
  assert.equal(t.steps[1]!.port, null);

  const none = await trial(["npm start &"], plan);
  assert.deepEqual(none.states, ["works"]);
  assert.equal(none.waits.length, 7, "it doesn't wait for ever");
});

test("a server after a repair leaves the repair's variables and the folder from before", async () => {
  const t = await trial(["cd app && serve", "next"], {
    commands: { "cd app && serve": [{ ...fails("a"), cwd: "app" }, { exit: null, port: 3000, cwd: "app" }], "fix a": ok, next: ok },
  }, { diagnose: rules({ a: { blame: "repo", repair: fix("fix a") } }) });
  assert.deepEqual(t.states, ["repaired", "works"]);
  const last = t.headers.filter((header) => header.kind === "start").at(-1)!.data;
  assert.equal(last["env"], "s1.2");
  assert.equal(Buffer.from(String(last["cwd"]), "base64").toString(), "/home/sprite/demo");
});

test("an address or a commit that isn't GitHub's is never typed", async () => {
  const bad: Partial<RepoFacts>[] = [
    { owner: "a;id", url: "https://github.com/a;id/demo" },
    { name: "$(id)", url: "https://github.com/invented/$(id)" },
    { name: "..", url: "https://github.com/invented/.." },
    { sha: "main; id" },
    { sha: "a".repeat(39) },
  ];
  for (const one of bad) {
    const t = await trial(["x"], { commands: { x: ok } }, { facts: { ...facts, ...one } });
    assert.equal(t.failure?.kind, "machine", JSON.stringify(one));
    assert.ok(!t.headers.some((header) => header.kind === "code"));
  }
});

test("impossible ports and odd package.json files from the bench are ignored", async () => {
  const t = await trial(["x"], { commands: { x: [{ exit: 0, looks: 4 }] } }, {
    wrap: (bench) => ({
      ...bench,
      run: async (script) => (await bench.run(script)).replace("ports=", "ports=0,65536,99999,x,"),
    }),
  });
  assert.deepEqual(t.states, ["works"]);
  assert.ok(!t.headers.some((header) => header.kind === "knock"));

  for (const [packageJson, scripts] of [
    ["[]", null], ['"text"', null], ["null", null], ["{", null],
    ["{}", []], ['{"scripts":"abc"}', []], ['{"scripts":["a"]}', []], ['{"scripts":null}', []],
  ] as const) {
    const seen: DiagnoseInput[] = [];
    await trial(["x"], { commands: { x: [fails("odd")] }, packageJson }, {
      diagnose: (input) => {
        seen.push(input);
        return rules({})(input);
      },
    });
    assert.deepEqual(seen[0]!.scene.scripts, scripts, packageJson);
  }
});

test("only a command that ends in the wrong name is replaced", () => {
  const scripts = ["build", "dev:web"];
  assert.ok(isReplacement("npm run biuld", "npm run build", scripts));
  assert.ok(isReplacement("yarn biuld", "yarn run build", scripts));
  assert.ok(isReplacement("cd a && npm run dve:web", "npm run dev:web", scripts));
  assert.equal(isReplacement("npm run biuld && node out.js", "npm run build", scripts), false);
  assert.equal(isReplacement("npm run biuld -- --fast", "npm run build", scripts), false);
  assert.equal(isReplacement("npm run biuld | tee log", "npm run build", scripts), false);
  assert.equal(isReplacement("npm run dev:web", "npm run build", scripts), false, "the wrong name is inside the script");
  assert.equal(isReplacement("npm ci", "npm install --no-audit --no-fund", scripts), false);
  assert.equal(isReplacement("npm run biuld", "npm run build", null), false);
});

test("a job that ends by itself is told from a server", () => {
  for (const job of [
    "npm test", "npm run test", "cd web && npm ci", "CI=1 pnpm lint", "yarn install --immutable", "bun i", "./gradlew build", "gradle :app:assemble -x lint",
    "./mvnw clean package -DskipTests", "pytest -q", "python3 -m pytest", "go test ./...", "cargo build --release", "dotnet test", "make -j4 test",
    "npm start & npm test", "(cd web && npm test)", "npm test | tee log",
  ]) assert.ok(endsByItself(job), job);
  for (const other of [
    "npm start", "npm run dev", "npm run build", "npm run build && npm start", "npm install && npm start &", "npm test &", "npm run test:ui", "./gradlew bootRun",
    "./gradlew build bootRun", "mvn package spring-boot:run", "make", "make run", "make build serve", "go run .", "cargo run", "cargo watch -x test", "node test.js",
  ]) assert.ok(!endsByItself(other), other);
});

test("a repair after a misspelled script goes before the corrected command", async () => {
  const table = rules({ a: { blame: "repo", repair: fix("npm install") } });
  const t = await trial(["npm run biuld"], {
    packageJson: '{"scripts":{"build":"x"}}',
    commands: {
      "npm run biuld": [{ exit: 1, output: 'npm error Missing script: "biuld"\n' }],
      "npm run build": [fails("a"), { exit: 0 }],
      "npm install": ok,
    },
  }, { diagnose: (input) => (input.output.includes("Missing script") ? diagnose(input) : table(input)) });
  assert.deepEqual(t.states, ["repaired"]);
  assert.deepEqual(t.steps[0]!.repair, { commands: ["npm install", "npm run build"] });
});

test("a slow install that says 'already' is no watcher, and casts doubt on what follows", async () => {
  const plan = (output: string): FakePlan => ({ commands: { slow: [{ exit: null, output }], next: [fails("odd")] } });
  const install = await trial(["slow", "next"], plan("Requirement already satisfied: six\n"));
  assert.deepEqual(install.states, ["skipped", "skipped"]);
  assert.match(install.steps[0]!.cause ?? "", /longer than my patience/);
  const watcher = await trial(["slow", "next"], plan("Watching for changes\n"));
  assert.match(watcher.steps[0]!.cause ?? "", /never opened a port/);
});

test("real scripts: a folder from the first attempt is not in the way of the next one", { timeout: 60_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    await mkdir(join(home, "demo"));
    const result = await runTrial({
      bench,
      facts,
      reading: reading(
        "mkdir one && cd one && { [ -e ../luck ] || { touch ../luck; echo E:net; exit 1; }; }",
        "cd .. && mkdir two && cd two && { [ -e ../fixed ] || { echo E:gone; exit 1; }; }",
        "cd .. && mkdir two",
      ),
      onUpdate: () => {},
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 100))),
      limits: { lookMs: 100, commandMs: 20_000 },
      codeScript: 'echo "code=ok:$HOME/demo"',
      diagnose: rules({ net: { blame: "luck" }, gone: { blame: "repo", repair: fix("touch ../fixed") } }),
    });
    assert.deepEqual(result.steps.map((step) => step.state), ["works", "repaired", "broken"], JSON.stringify(result.steps.map((step) => step.output)));
    assert.match(result.steps[2]!.output, /exists/, "a first attempt is typed as it stands in the README");
  } finally {
    await clean();
  }
});

test("real scripts: a test that opens a port and then fails is broken, not a server", { timeout: 60_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    await mkdir(join(home, "demo"));
    await writeFile(join(home, "demo", "package.json"), '{"scripts":{"test":"node t.mjs"}}');
    await writeFile(
      join(home, "demo", "t.mjs"),
      'import http from "node:http";\nhttp.createServer((_, r) => r.end("hi")).listen(0, "127.0.0.1");\n' +
        'setTimeout(() => { console.log("1 test failed"); process.exit(1); }, 4000);\n',
    );
    const result = await runTrial({
      bench, facts, reading: reading("npm test"), onUpdate: () => {},
      limits: { lookMs: 100, commandMs: 30_000 },
      codeScript: 'echo "code=ok:$HOME/demo"',
      diagnose: rules({}),
    });
    assert.equal(result.steps[0]!.state, "broken", result.steps[0]!.output);
    assert.equal(result.steps[0]!.exit, 1);
    assert.equal(result.steps[0]!.port, null);
  } finally {
    await clean();
  }
});

test("real scripts: branches and a pull work, although he fetched one commit", { timeout: 60_000 }, async () => {
  const { bench, home, clean } = await realBench();
  try {
    // The same git commands as for a real clone, but from a repo of ours on this computer.
    const codeScript = `{ git init -q -b main "$HOME/origin" && cd "$HOME/origin" &&
  git -c user.name=a -c user.email=a@example.org commit -q --allow-empty -m one && git branch dev && git tag v1
  mkdir "$HOME/demo" && cd "$HOME/demo" && git init -q && git remote add origin "file://$HOME/origin" &&
  git fetch -q --depth 1 "file://$HOME/origin" "$(git -C "$HOME/origin" rev-parse HEAD)" && git checkout -q -f FETCH_HEAD; } >&2
echo; echo "code=ok:$HOME/demo"`;
    const result = await runTrial({
      bench, facts, onUpdate: () => {}, codeScript,
      reading: reading("git pull", "git checkout dev", "git checkout v1", "git checkout main && git pull", "git checkout mian"),
      limits: { lookMs: 100, commandMs: 20_000 },
    });
    assert.deepEqual(result.steps.map((step) => step.state), ["skipped", "works", "works", "works", "broken"], JSON.stringify(result.steps));
    assert.equal(result.steps[0]!.cause, "My copy is already the newest, so there is nothing to pull.");
    assert.equal(result.steps[4]!.cause, "The repo has no branch, tag or file of that name.");
  } finally {
    await clean();
  }
});
