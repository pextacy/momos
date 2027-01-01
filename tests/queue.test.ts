import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { createFakeBenches } from "../src/bench.ts";
import { GithubError } from "../src/github.ts";
import type { GithubReader } from "../src/github.ts";
import { createJudge } from "../src/queue.ts";
import type { JudgeOptions } from "../src/queue.ts";
import { writeShape } from "../src/share.ts";
import { openStore } from "../src/store.ts";
import type { Store } from "../src/store.ts";
import type { FakePlan, RepoFacts, RepoName, Step, Verdict } from "../src/types.ts";

const NOON = Date.UTC(2026, 11, 28, 12);
const HOUR = 60 * 60 * 1000;
const README = "# Thing\n\nA thing that does what a thing should do, and no more.\n\n## Install\n\n```sh\nnpm ci\nnpm run build\n```\n";
const WORKS: FakePlan = { commands: { "npm ci": [{ exit: 0 }], "npm run build": [{ exit: 0 }] } };

function facts({ owner, name }: RepoName, change: Partial<RepoFacts> = {}): RepoFacts {
  return {
    owner, name, fullName: `${owner}/${name}`, url: `https://github.com/${owner}/${name}`, sha: "c".repeat(40),
    description: "A thing", language: null, license: "MIT", archived: false, hasIssues: true,
    readme: { path: "README.md", text: README }, files: ["README.md", "package.json", "package-lock.json"],
    filesTruncated: false, commits: null, via: "anonymous", ...change,
  };
}

const base: Step = {
  id: "s1", command: "npm ci", line: 5, state: "works", port: null, exit: 0, cause: null,
  advice: null, repair: null, tried: [], note: null, output: "fine", seconds: 2,
};
const EXAMPLE: Verdict = {
  id: "example-thing", phase: "done", repo: "invented/thing", url: "", sha: "d".repeat(40),
  createdAt: "2026-12-01T00:00:00.000Z", finishedAt: "2026-12-01T00:01:00.000Z", ahead: 0,
  words: { chest: ["50/100", "OH NO"], headline: "h", summary: "s" },
  steps: [
    { ...base, state: "repaired", exit: 1, cause: "c", advice: "a", repair: { commands: ["npm install"] } },
    { ...base, id: "s2", state: "skipped", cause: "blank" },
    { ...base, id: "s3", state: "broken", exit: 1, cause: "c", advice: "a", seconds: 90 },
    { ...base, id: "s4", state: "blocked", cause: "Never got there.", seconds: null },
  ],
  more: 1, marks: { score: 50, groups: [] }, issue: null, commits: null, tools: { node: "v22.20.0" },
  failure: null, example: { note: "Recorded." },
};

type Setup = Partial<JudgeOptions> & {
  plan?: FakePlan;
  read?: (repo: RepoName) => Promise<RepoFacts> | RepoFacts;
  wrapStore?: (store: Store) => Store;
};

async function setup(t: TestContext, change: Setup = {}) {
  const root = await mkdtemp(join(tmpdir(), "momos-queue-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dirs = { dataDir: join(root, "data"), examplesDir: join(root, "examples") };
  await mkdir(dirs.examplesDir);
  await writeFile(join(dirs.examplesDir, "example-thing.json"), JSON.stringify(EXAMPLE));
  const { plan = WORKS, read = facts, wrapStore = (store) => store, ...rest } = change;
  const clock = { now: NOON };
  const benches = createFakeBenches(plan);
  const reads: string[] = [];
  const github: GithubReader = {
    async read(repo) {
      reads.push(`${repo.owner}/${repo.name}`);
      return read(repo);
    },
    source: async () => "anonymous",
  };
  const store = wrapStore(await openStore(dirs));
  const options: JudgeOptions = {
    mode: "live", daily: 8, store, github, benches, now: () => clock.now,
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    keepAwake: async () => {},
    ...rest,
  };
  return { judge: createJudge(options), options, store, benches, reads, clock, dirs };
}

/** A GitHub that answers when told to. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, read: async (repo: RepoName) => (await opened, facts(repo)) };
}

async function submit(judge: ReturnType<typeof createJudge>, repo: string, client?: string): Promise<string> {
  const answer = await judge.submit(repo, client);
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.id;
}

async function refusal(judge: ReturnType<typeof createJudge>, repo: string, client?: string): Promise<string> {
  const answer = await judge.submit(repo, client);
  assert.equal(answer.ok, false);
  return answer.ok ? "" : answer.code;
}

const quiet = (t: TestContext) => t.mock.method(console, "error", () => {});

test("a whole trial: typed, marked, stored, counted, machine gone", async (t) => {
  // GitHub's spelling wins over the typed one.
  const { judge, store, benches } = await setup(t, { read: () => facts({ owner: "Some", name: "Thing" }) });
  const id = await submit(judge, "https://github.com/some/THING");
  await judge.idle();
  const verdict = await judge.get(id);
  assert.equal(verdict?.phase, "done");
  assert.equal(verdict.repo, "Some/Thing");
  assert.deepEqual(verdict.steps.map((step) => step.state), ["works", "works"]);
  assert.equal(typeof verdict.marks?.score, "number");
  assert.equal(verdict.finishedAt, new Date(NOON).toISOString());
  assert.deepEqual(await store.get(id), verdict);
  assert.deepEqual(benches.typed, ["npm ci", "npm run build"]);
  assert.equal(benches.alive, 0);
  assert.equal(await store.usedToday(NOON), 1);
});

test("one trial at a time, in order, and the line knows its length", async (t) => {
  const door = gate();
  const { judge, reads } = await setup(t, { read: door.read });
  const ids = [];
  for (const name of ["one", "two", "three"]) ids.push(await submit(judge, `a/${name}`));
  assert.deepEqual(reads, ["a/one"]);
  const seen = await Promise.all(ids.map((id) => judge.get(id)));
  assert.deepEqual(seen.map((verdict) => [verdict?.phase, verdict?.ahead]), [["reading", 0], ["queued", 1], ["queued", 2]]);
  assert.equal((await judge.state()).waiting, 2);
  assert.equal((await judge.state()).daily.left, 5);
  door.open();
  await judge.idle();
  assert.deepEqual(reads, ["a/one", "a/two", "a/three"]);
  for (const id of ids) assert.equal((await judge.get(id))?.phase, "done");
  assert.equal((await judge.state()).daily.left, 5);
});

test("never two machines at once", async (t) => {
  const fake = createFakeBenches(WORKS);
  let most = 0;
  const benches = {
    create: async () => {
      const bench = await fake.create();
      most = Math.max(most, fake.alive);
      return bench;
    },
    sweep: fake.sweep,
  };
  const { judge } = await setup(t, { benches });
  await Promise.all(["a/one", "a/two", "a/three", "a/four"].map((repo) => submit(judge, repo)));
  await judge.idle();
  assert.equal(most, 1);
  assert.equal(fake.alive, 0);
});

test("the same repo while it waits or runs is the same verdict", async (t) => {
  const door = gate();
  const { judge } = await setup(t, { read: door.read });
  const [one, again] = await Promise.all([submit(judge, "a/one"), submit(judge, "github.com/A/One")]);
  assert.equal(one, again);
  const two = await submit(judge, "a/two");
  assert.equal(await submit(judge, "A/TWO"), two);
  door.open();
  await judge.idle();
});

test("a line of five, then queue-full", async (t) => {
  const door = gate();
  const { judge } = await setup(t, { read: door.read, daily: 100 });
  for (let n = 0; n < 6; n++) await submit(judge, `a/n${n}`);
  assert.equal(await refusal(judge, "a/last"), "queue-full");
  door.open();
  await judge.idle();
  await submit(judge, "a/last");
  await judge.idle();
});

test("the daily limit holds against visitors in the same moment, and ends at midnight", async (t) => {
  const { judge, clock, store } = await setup(t, { daily: 2 });
  const answers = await Promise.all(["a/one", "a/two", "a/three", "a/four"].map((repo) => judge.submit(repo)));
  assert.deepEqual(answers.map((answer) => answer.ok || answer.code), [true, true, "daily-limit", "daily-limit"]);
  await judge.idle();
  assert.equal(await store.usedToday(clock.now), 2);
  assert.equal(await refusal(judge, "a/five"), "daily-limit");
  assert.equal((await judge.state()).daily.left, 0);
  clock.now += 12 * HOUR;
  await submit(judge, "a/five");
  await judge.idle();
});

test("a limit of 0 lets nobody in", async (t) => {
  const { judge } = await setup(t, { daily: 0 });
  assert.equal(await refusal(judge, "a/one"), "daily-limit");
});

test("the same commit within 24 hours is reused, not renewed, and not counted", async (t) => {
  const { judge, benches, clock, store } = await setup(t);
  const first = await submit(judge, "a/one");
  await judge.idle();
  clock.now += 10 * HOUR;
  const second = await submit(judge, "A/one");
  await judge.idle();
  assert.notEqual(second, first);
  const [one, two] = [await judge.get(first), await judge.get(second)];
  assert.deepEqual({ ...two, id: first, createdAt: one?.createdAt }, one);
  assert.equal(benches.typed.length, 2);
  assert.equal(await store.usedToday(clock.now), 1);
  clock.now += 15 * HOUR;
  await submit(judge, "a/one");
  await judge.idle();
  assert.equal(benches.typed.length, 4);
});

test("a verdict that his bad luck cut short is not reused", async (t) => {
  const failed = { exit: 1, output: "npm error code ECONNRESET\nnpm error network read ECONNRESET\n" };
  const plan: FakePlan = { commands: { "npm ci": [failed], "npm run build": [{ exit: 0 }] } };
  const { judge, store, clock } = await setup(t, { plan });
  const first = await submit(judge, "a/one");
  await judge.idle();
  assert.equal((await judge.get(first))?.steps[0]?.state, "skipped");
  clock.now += HOUR;
  plan.commands["npm ci"] = [{ exit: 0 }];
  const second = await submit(judge, "a/one");
  await judge.idle();
  assert.deepEqual((await judge.get(second))?.steps.map((step) => step.state), ["works", "works"]);
  assert.equal(await store.usedToday(NOON), 2);
  // This one is whole, so it is reused.
  await submit(judge, "a/one");
  await judge.idle();
  assert.equal(await store.usedToday(NOON), 2);
});

test("a repair that the network stopped costs nothing and is not reused", async (t) => {
  const lock = { exit: 1, output: "npm error code EUSAGE\nnpm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.\n" };
  const network = { exit: 1, output: "npm error code ECONNRESET\nnpm error network read ECONNRESET\n" };
  const { judge, store, clock } = await setup(t, {
    plan: { packageJson: "{}", commands: { "npm ci": [lock], "npm run build": [{ exit: 0 }] }, otherwise: network },
  });
  const first = await submit(judge, "a/one");
  await judge.idle();
  const verdict = await judge.get(first);
  assert.equal(verdict?.steps[0]?.state, "skipped");
  assert.equal(verdict.marks?.groups[0]?.got, verdict.marks?.groups[0]?.max);
  assert.equal(verdict.issue, null);
  clock.now += HOUR;
  await submit(judge, "a/one");
  await judge.idle();
  assert.equal(await store.usedToday(NOON), 2);
});

test("one visitor gets a third of the day, rounded up", async (t) => {
  const { judge, clock, store } = await setup(t);
  const message = async (repo: string) => {
    const answer = await judge.submit(repo, "192.0.2.1");
    return answer.ok ? "" : answer.message;
  };
  // Also when he asks for all of them at once.
  const answers = await Promise.all(["a/one", "a/two", "a/three", "a/four"].map((repo) => judge.submit(repo, "192.0.2.1")));
  assert.deepEqual(answers.map((answer) => answer.ok || answer.code), [true, true, true, "daily-limit"]);
  await judge.idle();
  assert.match(await message("a/four"), /your share/);
  await submit(judge, "a/four", "192.0.2.2");
  await submit(judge, "a/five"); // nobody knows who that was, so only the day's total counts
  await judge.idle();
  assert.equal(await store.usedToday(NOON), 5);
  clock.now += 12 * HOUR;
  assert.equal(await message("a/six"), "");
  await judge.idle();
});

test("what needs no machine doesn't touch a visitor's share", async (t) => {
  const { judge } = await setup(t, { read: (repo) => facts(repo, { readme: null }) });
  for (let n = 0; n < 5; n++) {
    await submit(judge, `a/n${n}`, "192.0.2.1");
    await judge.idle();
  }
});

test("while he works, the page and the disk see how far he is", async (t) => {
  const commits = { from: "2026-01-04", days: new Array<number>(364).fill(1), partial: false };
  const text = `${README}\n\`\`\`sh\n${Array.from({ length: 10 }, (_, n) => `node a${n}.js`).join("\n")}\n\`\`\`\n`;
  const plan: FakePlan = { commands: { "npm ci": [{ exit: 0, looks: 2 }] }, otherwise: { exit: 0 }, tools: { node: "v22.20.0" } };
  const seen: Verdict[] = [];
  const left: number[] = [];
  const stored: string[] = [];
  const awake: number[] = [];
  const door = gate(); // so that the id is known before the first look
  let id = "";
  const { judge } = await setup(t, {
    plan,
    read: async (repo) => (await door.read(repo), facts(repo, { commits, readme: { path: "README.md", text } })),
    keepAwake: async (minutes) => void awake.push(minutes),
    wrapStore: (store) => ({
      ...store,
      put: (verdict) => {
        if (stored.at(-1) !== verdict.phase) stored.push(verdict.phase);
        return store.put(verdict);
      },
    }),
    sleep: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      const verdict = id ? await judge.get(id) : null;
      if (verdict) seen.push(verdict);
      left.push((await judge.state()).daily.left);
    },
  });
  id = await submit(judge, "a/one");
  door.open();
  await judge.idle();

  assert.deepEqual(awake, [15]);
  assert.deepEqual(stored, ["queued", "reading", "unpacking", "typing", "judging", "done"]);
  assert.ok(left.length > 0 && left.every((each) => each === 7), "the running trial is counted once");
  const typing = seen.find((verdict) => verdict.phase === "typing");
  assert.ok(typing);
  assert.equal(typing.words.summary, "Typing what the README says...");
  assert.equal(typing.steps[0]?.state, "typing");
  const done = await judge.get(id);
  for (const verdict of [typing, done!]) {
    assert.equal(verdict.sha, "c".repeat(40));
    assert.equal(verdict.url, "https://github.com/a/one");
    assert.deepEqual(verdict.commits, commits);
    assert.equal(verdict.steps.length, 10);
    assert.equal(verdict.more, 2);
    assert.deepEqual(verdict.tools, { node: "v22.20.0" });
  }
});

test("a broken repo gets an issue with an address", async (t) => {
  const { judge } = await setup(t, { plan: { commands: { "npm ci": [{ exit: 1, output: "no idea" }] } } });
  const id = await submit(judge, "a/one");
  await judge.idle();
  const verdict = await judge.get(id);
  assert.match(verdict?.issue?.url ?? "", /^https:\/\/github\.com\/a\/one\/issues\/new\?title=/);
  assert.doesNotMatch(verdict?.issue?.body ?? "", /recorded example/);
});

test("the line moves up when one is done", async (t) => {
  const one = gate();
  const two = gate();
  const { judge } = await setup(t, { read: (repo) => (repo.name === "one" ? one : two).read(repo) });
  const ids = [];
  for (const name of ["one", "two", "three"]) ids.push(await submit(judge, `a/${name}`));
  one.open();
  while ((await judge.get(ids[1]!))?.phase === "queued") await new Promise((resolve) => setImmediate(resolve));
  const [, second, third] = await Promise.all(ids.map((id) => judge.get(id)));
  assert.deepEqual([second?.phase, second?.ahead], ["reading", 0]);
  assert.deepEqual([third?.phase, third?.ahead, third?.words.summary], ["queued", 1, "1 repo is ahead of you."]);
  two.open();
  await judge.idle();
});

test("no README and nothing to type need no machine", async (t) => {
  for (const readme of [null, { path: "README.md", text: "# Thing\n\nNothing here.\n" }]) {
    const { judge, benches, store } = await setup(t, { read: (repo) => facts(repo, { readme }) });
    const id = await submit(judge, "a/one");
    await judge.idle();
    assert.equal((await judge.get(id))?.phase, "done");
    assert.equal(benches.scripts.length, 0);
    assert.equal(await store.usedToday(NOON), 0);
  }
});

test("a repo that isn't there keeps the typed name", async (t) => {
  const { judge, store } = await setup(t, {
    read: () => {
      throw new GithubError("not-found", "I can't find that repo.");
    },
  });
  const id = await submit(judge, "Some/Secret");
  await judge.idle();
  const verdict = await store.get(id);
  assert.equal(verdict?.phase, "failed");
  assert.equal(verdict.repo, "some/secret");
  assert.deepEqual(verdict.failure, { kind: "not-found", message: "I can't find that repo." });
  assert.equal(verdict.sha, null);
  assert.equal(await store.usedToday(NOON), 0);
});

test("no machine is his bad luck, and the line goes on", async (t) => {
  quiet(t);
  const { judge, store } = await setup(t, { plan: { commands: {}, createFails: "limit" } });
  const ids = [await submit(judge, "a/one"), await submit(judge, "a/two")];
  await judge.idle();
  for (const id of ids) {
    const verdict = await judge.get(id);
    assert.equal(verdict?.phase, "failed");
    assert.equal(verdict.failure?.kind, "machine");
    assert.equal(verdict.marks, null);
  }
  assert.equal(await store.usedToday(NOON), 2);
});

test("a trial that gives up is a failure without marks, and its machine is deleted", async (t) => {
  quiet(t);
  const { judge, benches } = await setup(t, { plan: { commands: {}, codeFails: true } });
  const id = await submit(judge, "a/one");
  await judge.idle();
  const verdict = await judge.get(id);
  assert.equal(verdict?.phase, "failed");
  assert.equal(verdict.failure?.kind, "machine");
  assert.equal(verdict.marks, null);
  assert.equal(benches.alive, 0);
});

test("something unexpected is logged on one line and does not stop the line", async (t) => {
  const log = quiet(t);
  let first = true;
  const { judge } = await setup(t, {
    read: (repo) => {
      if (!first) return facts(repo);
      first = false;
      throw new TypeError(`bad\n\u001b[31m${"x".repeat(5000)}`);
    },
  });
  const [bad, good] = [await submit(judge, "a/one"), await submit(judge, "a/two")];
  await judge.idle();
  assert.equal((await judge.get(bad))?.failure?.kind, "machine");
  assert.equal((await judge.get(good))?.phase, "done");
  const line = String(log.mock.calls[0]?.arguments[0]);
  assert.match(line, /TypeError: bad/);
  assert.ok(line.length < 300 && !/[\n\u001b]/.test(line));
});

test("a disk that refuses verdicts still lets the visitor see his", async (t) => {
  quiet(t);
  const { judge } = await setup(t, {
    wrapStore: (store) => ({ ...store, put: async () => Promise.reject(new Error("disk full")) }),
  });
  const id = await submit(judge, "a/one");
  await judge.idle();
  assert.equal((await judge.get(id))?.phase, "done");
});

test("a trial that can't be counted gets no machine", async (t) => {
  quiet(t);
  const { judge, benches } = await setup(t, {
    wrapStore: (store) => ({ ...store, countTrial: async () => Promise.reject(new Error("disk full")) }),
  });
  const id = await submit(judge, "a/one");
  await judge.idle();
  assert.equal((await judge.get(id))?.phase, "failed");
  assert.equal(benches.scripts.length, 0);
});

test("after a restart: running and waiting ones are closed, benches swept, the count kept", async (t) => {
  quiet(t);
  const door = gate();
  const { judge, options, dirs, store } = await setup(t, { read: door.read });
  await store.countTrial(NOON);
  const ids = [await submit(judge, "a/one"), await submit(judge, "a/two")];
  let swept = 0;
  const benches = { ...options.benches!, sweep: async () => ++swept };
  const after = createJudge({ ...options, benches, store: await openStore(dirs) });
  await after.start();
  assert.equal(swept, 1);
  for (const id of ids) assert.equal((await after.get(id))?.failure?.kind, "interrupted");
  assert.equal((await after.state()).daily.left, 7);
  door.open();
  await judge.idle();
});

test("get hands out copies and refuses strange ids", async (t) => {
  const door = gate();
  const { judge } = await setup(t, { read: door.read });
  const id = await submit(judge, "a/one");
  (await judge.get(id))!.repo = "changed";
  assert.equal((await judge.get(id))?.repo, "a/one");
  assert.equal(await judge.get("../usage"), null);
  door.open();
  await judge.idle();
});

test("what is not a repo is refused", async (t) => {
  const { judge } = await setup(t);
  assert.equal(await refusal(judge, "https://example.com/a/b"), "bad-repo");
});

for (const mode of ["demo", "live"] as const) {
  test(`${mode}: an example is replayed, without GitHub, machine or count`, async (t) => {
    const states: string[] = [];
    const waits: number[] = [];
    let id = "";
    const { judge, reads, benches, store } = await setup(t, {
      mode,
      sleep: async (ms) => {
        waits.push(ms);
        await new Promise((resolve) => setImmediate(resolve));
        const verdict = id ? await judge.get(id) : null;
        if (!verdict) return;
        assert.deepEqual(verdict.example, EXAMPLE.example);
        if (verdict.steps.length > 0) assert.deepEqual([verdict.sha, verdict.more], [EXAMPLE.sha, EXAMPLE.more]);
        if (verdict.phase === "typing") assert.deepEqual(verdict.tools, EXAMPLE.tools);
        states.push(`${verdict.phase}:${verdict.steps.map((step) => step.state).join(",")}`);
      },
    });
    id = await submit(judge, "Invented/Thing");
    assert.equal((await judge.get(id))?.phase, "reading");
    await judge.idle();
    assert.deepEqual(states, [
      "reading:",
      "reading:waiting,skipped,waiting,waiting",
      "typing:typing,skipped,waiting,waiting",
      "repairing:repairing,skipped,waiting,waiting",
      "typing:repaired,skipped,typing,waiting",
      "judging:repaired,skipped,broken,blocked",
    ]);
    assert.deepEqual(waits, [1000, 1500, 2000, 2000, 3000, 1000], "a step takes 1 to 3 seconds");
    const verdict = await judge.get(id);
    assert.deepEqual({ ...verdict, id: EXAMPLE.id, createdAt: EXAMPLE.createdAt, finishedAt: EXAMPLE.finishedAt }, EXAMPLE);
    assert.equal(await store.get(id), null);
    assert.deepEqual([reads.length, benches.scripts.length, await store.usedToday(NOON)], [0, 0, 0]);
  });
}

test("only the last 50 replays are remembered", async (t) => {
  const { judge } = await setup(t, { mode: "demo" });
  const ids = [];
  for (let n = 0; n < 51; n++) ids.push(await submit(judge, "invented/thing"));
  await judge.idle();
  assert.equal(await judge.get(ids[0]!), null);
  assert.equal((await judge.get(ids[1]!))?.phase, "done");
});

test("demo: no real trials, and the state lists examples only", async (t) => {
  const { judge } = await setup(t, { mode: "demo" });
  assert.equal(await refusal(judge, "a/one"), "demo");
  assert.deepEqual(await judge.state(), {
    mode: "demo",
    daily: { limit: 8, left: 0 },
    waiting: 0,
    examples: [{ id: "example-thing", repo: "invented/thing", sha: EXAMPLE.sha, score: 50, word: "OH NO", example: true }],
  });
});

test("demo with looks: a real repo is read, nothing is typed, and nothing claims otherwise", async (t) => {
  const { judge, store, benches, reads } = await setup(t, { mode: "demo", looks: true });
  const id = await submit(judge, "a/one");
  await judge.idle();
  const verdict = await judge.get(id);
  assert.equal(verdict?.phase, "done");
  assert.equal(verdict.looked, true);
  assert.deepEqual(reads, ["a/one"]);
  assert.equal(benches.scripts.length, 0);
  assert.equal(await store.usedToday(NOON), 0);
  assert.deepEqual(verdict.steps.map(({ state, seconds }) => [state, seconds]), [["skipped", null], ["skipped", null]]);
  assert.equal(verdict.marks?.score, null);
  assert.deepEqual([verdict.marks?.groups[0]?.max, verdict.issue], [0, null]);
  assert.match(verdict.words.chest[0], /^\d{1,2}\/60$/);
  assert.match(verdict.words.summary, /typed nothing/);
  assert.doesNotMatch(JSON.stringify(verdict.words), /fresh machine|works\b.*fine/);
  assert.match(writeShape("report.md", verdict)?.text ?? "", /only read[\s\S]*What the README says to type/);
  assert.match(writeShape("badge.svg", verdict)?.text ?? "", /only read/);
  for (const kind of ["setup.sh", "workflow.yml", "quickstart.md"]) assert.equal(writeShape(kind, verdict), null, kind);
  assert.equal((await judge.state()).looks, true);
  // A real trial must never be answered with something that was only read.
  assert.equal(await store.findSame("a/one", "c".repeat(40), 0), null);
});

test("looks has no effect where there is a machine, and no daily limit where there is none", async (t) => {
  const live = await setup(t, { looks: true });
  const id = await submit(live.judge, "a/one");
  await live.judge.idle();
  assert.equal((await live.judge.get(id))?.looked, undefined);
  const demo = await setup(t, { mode: "demo", looks: true, daily: 1 });
  for (const repo of ["a/one", "a/two", "a/three"]) await submit(demo.judge, repo, "visitor");
  await demo.judge.idle();
  assert.equal(demo.reads.length, 3);
});
