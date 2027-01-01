import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isId, newId, openStore } from "../src/store.ts";
import type { Marks, Step, Verdict } from "../src/types.ts";

const DAY = Date.UTC(2026, 11, 28, 12);
const SHA = "a".repeat(40);

async function folders(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "momos-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { dataDir: join(root, "data"), examplesDir: join(root, "examples") };
}

const marks = (score: number | null): Marks => ({ score, groups: [] });

const step: Step = {
  id: "s1", command: "npm ci", line: 1, state: "typing", port: null, exit: null, cause: null,
  advice: null, repair: null, tried: [], note: null, output: "", seconds: null,
};

function verdict(change: Partial<Verdict> = {}): Verdict {
  return {
    id: newId(), phase: "done", repo: "Some/Repo", url: "https://github.com/Some/Repo", sha: SHA,
    createdAt: new Date(DAY).toISOString(), finishedAt: new Date(DAY).toISOString(), ahead: 0,
    words: { chest: ["60/100", "OH NO"], headline: "h", summary: "s" }, steps: [], more: 0,
    marks: marks(60), issue: null, commits: null, tools: {}, failure: null, example: null, ...change,
  };
}

test("ids: random ones are valid, dangerous ones are not", () => {
  const ids = new Set(Array.from({ length: 200 }, newId));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[a-z0-9]{14}$/);
  assert.ok(isId("example-weekend-project"));
  for (const bad of ["", "short", "../../etc/passwd", "ABCDEFGHIJ", "-abcdefghij", "abcdefghij.json", "a".repeat(61), "abcdefghij\n"]) {
    assert.equal(isId(bad), false, JSON.stringify(bad));
  }
});

test("put then get, also after a reopen, and no temp file stays", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  const one = verdict();
  await store.put(one);
  assert.deepEqual(await store.get(one.id), one);
  assert.deepEqual(await (await openStore(where)).get(one.id), one);
  assert.deepEqual(await readdir(join(where.dataDir, "verdicts")), [`${one.id}.json`]);
  assert.equal(await store.get("nobodyknowsme"), null);
  assert.equal(await store.get("../usage"), null);
});

test("put refuses ids that are malformed or belong to examples", async (t) => {
  const store = await openStore(await folders(t));
  await assert.rejects(store.put(verdict({ id: "../../outside" })));
  await assert.rejects(store.put(verdict({ id: "example-something" })));
});

test("writes of one id keep their order and take a copy", async (t) => {
  const store = await openStore(await folders(t));
  const one = verdict({ more: 0 });
  const writes: Promise<void>[] = [];
  for (let more = 1; more <= 30; more++) {
    one.more = more;
    writes.push(store.put(one));
  }
  one.more = 999;
  await Promise.all(writes);
  assert.equal((await store.get(one.id))?.more, 30);
});

test("a write that fails rejects, and the next one still works", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  const one = verdict();
  const blocked = join(where.dataDir, "verdicts", `${one.id}.json.tmp`);
  await mkdir(blocked);
  await assert.rejects(store.put(one));
  await rm(blocked, { recursive: true, force: true });
  // Also when only the last move fails. Then no half-done file may stay.
  await mkdir(join(where.dataDir, "verdicts", `${one.id}.json`));
  await assert.rejects(store.put(one));
  assert.deepEqual(await readdir(join(where.dataDir, "verdicts")), [`${one.id}.json`]);
  await rm(join(where.dataDir, "verdicts", `${one.id}.json`), { recursive: true });
  await store.put(one);
  assert.deepEqual(await store.get(one.id), one);
});

test("unreadable files are skipped with a log line, left-over temp files removed", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const where = await folders(t);
  const folder = join(where.dataDir, "verdicts");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "brokenbroken.json"), '{"id":"brokenbro');
  await writeFile(join(folder, "nullnullnull.json"), "null");
  await writeFile(join(folder, "wrongnameabc.json"), JSON.stringify(verdict()));
  await writeFile(join(folder, "halfwritten1.json.tmp"), "{");
  const store = await openStore(where);
  assert.equal(log.mock.callCount(), 3);
  for (const id of ["brokenbroken", "nullnullnull", "wrongnameabc"]) assert.equal(await store.get(id), null);
  assert.ok(!(await readdir(folder)).includes("halfwritten1.json.tmp"));
});

test("findSame: same repo in any case, same commit, scored, young enough, newest", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  const at = (ms: number) => new Date(DAY + ms).toISOString();
  const older = verdict({ finishedAt: at(-2000) });
  const newest = verdict({ finishedAt: at(-1000) });
  await store.put(older);
  await store.put(newest);
  await store.put(verdict({ finishedAt: at(-3000) }));
  await store.put(verdict({ finishedAt: at(0), sha: "b".repeat(40) }));
  await store.put(verdict({ finishedAt: at(0), marks: marks(null) }));
  await store.put(verdict({ finishedAt: at(0), marks: null, phase: "failed" }));
  await store.put(verdict({ finishedAt: null, phase: "typing" }));
  for (const one of [store, await openStore(where)]) {
    assert.equal((await one.findSame("sOME/rEPO", SHA, DAY - 5000))?.id, newest.id);
    assert.equal((await one.findSame("some/repo", SHA, DAY - 1000))?.id, newest.id, "just young enough");
    assert.equal(await one.findSame("some/repo", SHA, DAY - 500), null);
    assert.equal(await one.findSame("some/other", SHA, 0), null);
  }
});

test("the daily count survives a restart and starts again at midnight UTC", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  assert.equal(await store.usedToday(DAY), 0);
  await Promise.all([store.countTrial(DAY), store.countTrial(DAY), store.countTrial(DAY)]);
  assert.equal(await store.usedToday(DAY), 3);
  assert.equal(await readFile(join(where.dataDir, "usage.json"), "utf8"), '{"day":"2026-12-28","used":3}');
  const again = await openStore(where);
  assert.equal(await again.usedToday(DAY), 3);
  const tomorrow = Date.UTC(2026, 11, 29);
  assert.equal(await again.usedToday(tomorrow - 1), 3);
  assert.equal(await again.usedToday(tomorrow), 0);
  await again.countTrial(tomorrow);
  assert.equal(await again.usedToday(tomorrow), 1);
});

test("a count that can't be written rejects and is not counted", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  await mkdir(join(where.dataDir, "usage.json.tmp"));
  await assert.rejects(store.countTrial(DAY));
  assert.equal(await store.usedToday(DAY), 0);
  await rm(join(where.dataDir, "usage.json.tmp"), { recursive: true, force: true });
  await store.countTrial(DAY);
  assert.equal(await store.usedToday(DAY), 1);
});

test("a broken usage.json counts from 0 and says so", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const where = await folders(t);
  await mkdir(where.dataDir, { recursive: true });
  await writeFile(join(where.dataDir, "usage.json"), '{"day":"2026-12-28","used":-4}');
  assert.equal(await (await openStore(where)).usedToday(DAY), 0);
  assert.equal(log.mock.callCount(), 1);
});

test("closeOpen fails what a restart cut off, and only that", async (t) => {
  const where = await folders(t);
  const before = await openStore(where);
  const done = verdict();
  const open = verdict({ phase: "typing", finishedAt: null, marks: null, steps: [step], ahead: 2 });
  await before.put(done);
  await before.put(open);
  const store = await openStore(where);
  assert.equal(await store.closeOpen(), 1);
  const closed = await store.get(open.id);
  assert.equal(closed?.phase, "failed");
  assert.equal(closed.failure?.kind, "interrupted");
  assert.equal(closed.words.summary, closed.failure?.message);
  assert.equal(closed.steps[0]?.state, "waiting");
  assert.equal(closed.ahead, 0);
  assert.ok(closed.finishedAt);
  assert.deepEqual(await store.get(done.id), done);
  assert.equal(await store.closeOpen(), 0);
});

test("closeOpen goes on when one verdict can't be closed", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const where = await folders(t);
  const before = await openStore(where);
  // The bad one is put first, so it is also tried first.
  const bad = verdict({ id: "aaaaaaaaaaaaaa", phase: "typing", finishedAt: null, marks: null });
  const good = verdict({ id: "bbbbbbbbbbbbbb", phase: "typing", finishedAt: null, marks: null, steps: [step] });
  await before.put(bad);
  await before.put(good);
  await writeFile(join(where.dataDir, "verdicts", `${bad.id}.json`), JSON.stringify({ ...bad, steps: [null] }));
  assert.equal(await before.closeOpen(), 1);
  const closed = await before.get(good.id);
  assert.equal(closed?.phase, "failed");
  assert.equal(closed.failure?.kind, "interrupted");
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [[`store: verdict ${bad.id} could not be closed`]]);

  // The same when the file can't be written, and a later start closes it.
  await writeFile(join(where.dataDir, "verdicts", `${bad.id}.json`), JSON.stringify(bad));
  const blocked = join(where.dataDir, "verdicts", `${bad.id}.json.tmp`);
  await mkdir(blocked);
  assert.equal(await before.closeOpen(), 0);
  assert.equal(log.mock.callCount(), 2);
  await rm(blocked, { recursive: true });
  assert.equal(await (await openStore(where)).closeOpen(), 1);
  assert.equal((await before.get(bad.id))?.failure?.kind, "interrupted");
});

test("keeps the newest 300 and never drops an unfinished one", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  const at = (n: number) => new Date(DAY + n * 1000).toISOString();
  const open = verdict({ phase: "typing", finishedAt: null, createdAt: at(0) });
  await store.put(open);
  const made = Array.from({ length: 302 }, (_, n) => verdict({ createdAt: at(n + 1), finishedAt: at(n + 1) }));
  for (const one of made) await store.put(one);
  assert.equal((await readdir(join(where.dataDir, "verdicts"))).length, 300);
  assert.ok(await store.get(open.id));
  assert.equal(await store.get(made[2]!.id), null);
  assert.ok(await store.get(made[3]!.id));
});

test("examples: only labelled ones, from the folder or its verdicts folder, as copies", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const where = await folders(t);
  const good = verdict({ id: "example-works", repo: "invented/works", example: { note: "Recorded." } });
  const inner = join(where.examplesDir, "verdicts");
  await mkdir(inner, { recursive: true });
  await writeFile(join(inner, "example-works.json"), JSON.stringify(good));
  await writeFile(join(inner, "example-nolabel.json"), JSON.stringify(verdict({ id: "example-nolabel" })));
  await writeFile(join(inner, "stranger.json"), JSON.stringify(verdict({ example: { note: "x" } })));
  await writeFile(join(inner, "junk.json"), "{");
  for (const examplesDir of [where.examplesDir, inner]) {
    const store = await openStore({ dataDir: where.dataDir, examplesDir });
    assert.deepEqual(store.examples(), [good]);
    assert.deepEqual(await store.get("example-works"), good);
    store.examples()[0]!.repo = "changed";
    assert.equal(store.examples()[0]!.repo, "invented/works");
  }
  assert.equal(log.mock.callCount(), 6);
  assert.deepEqual((await openStore({ ...where, examplesDir: join(inner, "missing") })).examples(), []);
});

test("failures and copies can't push out real verdicts", async (t) => {
  const where = await folders(t);
  const store = await openStore(where);
  const at = (n: number) => new Date(DAY + n * 1000).toISOString();
  const real = verdict({ createdAt: at(0), finishedAt: at(1) });
  await store.put(real);
  const failed = Array.from({ length: 60 }, (_, n) => verdict({ phase: "failed", marks: null, createdAt: at(n + 2), finishedAt: at(n + 2) }));
  const copies = Array.from({ length: 60 }, (_, n) => verdict({ createdAt: at(n + 100), finishedAt: at(1) }));
  for (const one of [...failed, ...copies]) await store.put(one);
  assert.equal((await readdir(join(where.dataDir, "verdicts"))).length, 101);
  assert.ok(await store.get(real.id));
  assert.equal(await store.get(failed[19]!.id), null);
  assert.ok(await store.get(failed[20]!.id));
  assert.ok(await store.get(copies[59]!.id));
});
