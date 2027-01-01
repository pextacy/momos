import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readOnly } from "../src/reading.ts";
import { askForVerdict, parseArguments, percentOf, readFolder, run } from "../src/terminal.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const finished = JSON.parse(readFileSync(join(root, "examples/verdicts/example-cookie-swap.json"), "utf8"));

async function say(...args: string[]) {
  let [out, err] = ["", ""];
  const code = await run(args, (text) => void (out += text), (text) => void (err += text));
  return { code, out, err };
}

test("M56 a README that is only read shows its commands and never a score", () => {
  const reading = readOnly({ text: "# Tea\nA web page that times tea.\n\n```sh\nnpm ci\nnpm start -- --user <you>\n```\n", now: 0 });
  assert.deepEqual(reading.commands.map(({ text }) => text), ["npm ci", "npm start -- --user <you>"]);
  assert.equal(reading.commands[0]?.skip, null);
  assert.ok(reading.commands[1]?.skip);
  assert.equal(reading.project.label, "a web page");
  // It has seen no repo, so it says nothing about one.
  assert.ok(!reading.groups.some((group) => group.id === "works" || group.id === "repo"));
  const ids = reading.groups.flatMap((group) => group.marks.map((mark) => mark.id));
  for (const unknown of ["about", "recent", "rhythm", "ci"]) assert.ok(!ids.includes(unknown), unknown);
  assert.equal(readOnly({ text: "", now: 0 }).commands.length, 0);
});

test("M57 judging from the terminal waits for the verdict and tells what goes on", async () => {
  const phases = [{ ...finished, phase: "typing", words: { ...finished.words, summary: "Typing..." } }, finished];
  const asked: string[] = [];
  const said: string[] = [];
  const ask = (async (address: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${address}`);
    return init?.method === "POST" ? Response.json({ id: "abcdefgh123456" }, { status: 202 }) : Response.json(phases.shift());
  }) as typeof fetch;
  const verdict = await askForVerdict({ server: "http://x.test", target: "a/b" }, { ask, sleep: async () => {}, say: (line) => said.push(line) });
  assert.equal(verdict.marks?.score, 60);
  assert.deepEqual(said, ["Typing..."]);
  assert.deepEqual(asked.slice(0, 2), ["POST http://x.test/api/judge", "GET http://x.test/api/verdicts/abcdefgh123456"]);
  const refuse = (async () => Response.json({ error: { code: "demo", message: "This is the demo." } }, { status: 503 })) as typeof fetch;
  await assert.rejects(askForVerdict({ server: "http://x.test", target: "a/b" }, { ask: refuse }), /This is the demo/);
});

test("M57 a lost answer in between is no reason to leave, five in a row are", async () => {
  let lost = 1;
  const ask = (async (_: string, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ id: "abcdefgh123456" }, { status: 202 });
    if (lost-- > 0) throw new TypeError("fetch failed");
    return Response.json(finished);
  }) as typeof fetch;
  const wait = () => askForVerdict({ server: "http://x.test", target: "a/b" }, { ask, sleep: async () => {} });
  assert.equal((await wait()).phase, "done");
  lost = 4;
  assert.equal((await wait()).phase, "done");
  lost = 5;
  await assert.rejects(wait(), /Nobody answers at http:\/\/x\.test/);
});

test("M58 the README on the disk counts, whatever git knows", async () => {
  const dir = mkdtempSync(join(tmpdir(), "momos-git-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  try {
    git("init");
    writeFileSync(join(dir, "LICENSE"), "MIT");
    git("add", "LICENSE");
    writeFileSync(join(dir, "README.md"), "# Tea\nTimes tea.\n\n```sh\nnpm start\n```\n");
    writeFileSync(join(dir, "untracked.test.js"), "");
    const fresh = await say("read", dir);
    assert.equal(fresh.code, 0);
    assert.match(fresh.out, /5 {2}npm start/);
    assert.doesNotMatch(fresh.out, /There is no README/);
    assert.match(fresh.out, /- No tests/);
    git("add", "README.md");
    rmSync(join(dir, "README.md"));
    const gone = await say("read", dir);
    assert.equal(gone.code, 0);
    assert.match(gone.out, /There is no README/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("M58 a folder is read here, without typing anything", async () => {
  const dir = mkdtempSync(join(tmpdir(), "momos-read-"));
  try {
    mkdirSync(join(dir, "node_modules", "a"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "a", "a.test.js"), "");
    writeFileSync(join(dir, "README.md"), "# Tea\nTimes tea.\n\n```sh\ntouch typed\n```\n");
    writeFileSync(join(dir, "LICENSE"), "MIT");
    const { code, out } = await say("read", dir);
    assert.equal(code, 0);
    assert.match(out, /5 {2}touch typed/);
    // The file may be a plain MIT licence, so nothing is said about GitHub.
    assert.match(out, /\+ There is a licence\.\n/);
    assert.match(out, /- No tests/);
    assert.throws(() => readFileSync(join(dir, "typed")));
    assert.ok(percentOf(readFolder(dir, 0).groups) > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("M59 --min decides the exit code, and --json is JSON", async () => {
  const tea = join(root, "examples/repos/tea-timer");
  assert.equal((await say("read", tea, "--min", "0")).code, 0);
  assert.equal((await say("read", join(root, "web"), "--min", "100")).code, 1);
  assert.ok(Array.isArray(JSON.parse((await say("read", tea, "--json")).out).commands));
  assert.equal((await say("read", join(root, "nothing-here"))).code, 2);
  assert.match((await say("--help")).out, /Exit codes/);
  for (const bad of [["--min"], ["--min", "101"], ["--server", "ftp://x"], ["dance"], ["judge"], ["read", "a", "b"], ["--loud"]]) {
    assert.throws(() => parseArguments(bad), Error, bad.join(" "));
  }
  assert.deepEqual(parseArguments(["judge", "a/b", "--server", "https://x.test/", "--min", "80"]),
    { action: "judge", target: "a/b", server: "https://x.test", min: 80, json: false });
});
