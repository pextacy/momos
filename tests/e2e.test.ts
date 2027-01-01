// Everything at once: a visitor's POST goes through the real server, queue, GitHub reader, README
// reader, Sprites client, trial, diagnosis, marks, words and store, and the page's own code reads
// what comes back. Only the two outside worlds are fakes of ours: GitHub behind the connector (a
// fetch function), and the Sprites API (an HTTP server here, whose machines are fake benches).
// So this says nothing about a real Sprite.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createFakeBenches, createSpritesBenches } from "../src/bench.ts";
import { createGithub } from "../src/github.ts";
import { createJudge } from "../src/queue.ts";
import type { Judge } from "../src/queue.ts";
import { createApp } from "../src/server.ts";
import { openStore } from "../src/store.ts";
import type { Bench, FakePlan, HealthResponse, Mode, StateResponse, Verdict } from "../src/types.ts";
// @ts-ignore: plain JavaScript, without types
import { pollDelay, stepLabel } from "../web/app.js";
// @ts-ignore: plain JavaScript, without types
import { sweaterInput } from "../web/sweater.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TOKEN = "made-up-token-for-the-test";
const SHA = "0123456789abcdef0123456789abcdef01234567";

// ---------------------------------------------------------------- the fake GitHub

const README = `# Lamp

Lamp tells you which lamp in your house has been on for too long, and for how long.

## Getting started

You need Node 22.

\`\`\`sh
$ git clone https://github.com/momos-e2e/lamp.git
$ cd lamp
$ cd app
$ npm ci
$ npm run biuld
$ npm run dev
$ npm run invite -- --name <your-name>
\`\`\`

Then open http://localhost:5173.
`;

const PACKAGE = JSON.stringify({ name: "lamp", scripts: { build: "node build.js", dev: "node server.js" } });
const INSTALL = "npm install --no-audit --no-fund";
const LOCK_ERROR =
  "npm error code EUSAGE\nnpm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.\n";

/** What the machine does when this README is typed: two commands need a repair, then a server answers. */
const PLAN: FakePlan = {
  packageJson: PACKAGE,
  entries: ["package.json", "package-lock.json", "server.js", "build.js"],
  tools: { node: "v22.20.0", npm: "10.9.3" },
  commands: {
    "cd app && npm ci": [{ exit: 1, output: LOCK_ERROR, cwd: "app" }, { exit: 0, output: "added 3 packages\n", cwd: "app" }],
    [INSTALL]: [{ exit: 0, output: "up to date\n" }],
    "npm run biuld": [{ exit: 1, output: 'npm error Missing script: "biuld"\n' }],
    "npm run build": [{ exit: 0, output: "built\n" }],
    "npm run dev": [{ exit: null, port: 5173, output: "listening on 5173\n", looks: 2 }],
  },
};

const GATEWAY = "http://sprite.internal/v1/gateway/github/c1";

function fakeGithub(owner: string, readme: string, isPrivate = false) {
  const asked: { url: string; headers: Headers; method: string }[] = [];
  const base = `/repos/${owner}/lamp`;
  const sunday = Date.parse("2026-01-04T00:00:00Z") / 1000;
  const weeks = Array.from({ length: 52 }, (_, n) => ({ week: sunday + n * 604_800, total: 2, days: [0, 1, 0, 0, 1, 0, 0] }));
  const answers: Record<string, unknown> = {
    [base]: {
      full_name: `${owner}/lamp`, private: isPrivate, archived: false, has_issues: true,
      description: "Which lamp is on?", language: "JavaScript", license: { spdx_id: "MIT" }, temp_clone_token: "never-show-this",
    },
    [`${base}/commits/HEAD`]: { sha: SHA },
    [`${base}/readme`]: { path: "README.md", encoding: "base64", content: Buffer.from(readme).toString("base64") },
    [`${base}/git/trees/${SHA}`]: {
      truncated: false,
      tree: ["README.md", "LICENSE", "app/package.json", "app/package-lock.json", "app/server.js", "app/build.js"].map((path) => ({ path, type: "blob" })),
    },
    [`${base}/stats/commit_activity`]: weeks,
  };
  const fetchIt = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    asked.push({ url, headers: new Headers(init.headers), method: init.method ?? "GET" });
    if (url === "http://sprite.internal/v1/gateway/list") {
      return Response.json({ connections: [{ provider: "github", gateway_base_url: GATEWAY }] });
    }
    const path = url.startsWith(GATEWAY) ? new URL(url).pathname.slice(new URL(GATEWAY).pathname.length) : "";
    const known = Object.keys(answers).find((one) => one.toLowerCase() === path.toLowerCase());
    return known
      ? Response.json(answers[known])
      : Response.json({ message: "Not Found" }, { status: 404, headers: { "x-ratelimit-remaining": "4000", "x-github-request-id": "1" } });
  };
  return { asked, fetch: fetchIt as typeof fetch };
}

// ---------------------------------------------------------------- the fake Sprites API

type FakeSprites = {
  api: string;
  machines: Map<string, Bench>;
  made: string[];
  typed: string[];
  problems: string[];
};

/** Cleans up in reverse order: judges finish, then servers close, then folders go. */
const cleanups = new WeakMap<TestContext, (() => unknown)[]>();
function atEnd(t: TestContext, clean: () => unknown): void {
  const list = cleanups.get(t) ?? [];
  if (list.length === 0) {
    cleanups.set(t, list);
    t.after(async () => {
      for (const each of list.reverse()) await each();
    });
  }
  list.push(clean);
}

async function listen(t: TestContext, server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  atEnd(t, () => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of req.setEncoding("utf8")) text += chunk;
  return text;
}

async function fakeSprites(t: TestContext, plan: FakePlan, connections: object[] = []): Promise<FakeSprites> {
  const benches = createFakeBenches(plan);
  const machines = new Map<string, Bench>();
  const made: string[] = [];
  const problems: string[] = [];

  /** The wrapper as bash would run it: the script's output in base64 between the marks. */
  async function exec(machine: Bench, argv: string[]): Promise<string> {
    const [shell, flag, wrapper, , nonce = "", script = ""] = argv;
    if (shell !== "/bin/bash" || flag !== "-c" || !wrapper?.includes("base64")) problems.push("a strange exec");
    if (argv.some((arg) => Buffer.byteLength(arg) >= 8192)) problems.push("an argument over the limit");
    const output = script.startsWith("# momos:") ? await machine.run(script) : JSON.stringify({ connections });
    return `a login message\n<<momos:${nonce}>>${Buffer.from(output).toString("base64")}<</momos:${nonce}>>\n`;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://sprites.test");
    const text = await bodyOf(req);
    const send = (status: number, body: object | string = "") => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: "unauthorized" });
    if (text.includes(TOKEN)) problems.push("the token was in a body");

    const [, name = "", action] = /^\/v1\/sprites\/([^/]+)(\/exec)?$/.exec(url.pathname) ?? [];
    const machine = machines.get(name);
    if (req.method === "POST" && url.pathname === "/v1/sprites") {
      const wanted = JSON.parse(text) as { name: string };
      machines.set(wanted.name, await benches.create());
      made.push(wanted.name);
      return send(201, { name: wanted.name, status: "running" });
    }
    if (req.method === "GET" && url.pathname === "/v1/sprites") {
      const names = [...machines.keys(), "momos", "somebody-elses"];
      return send(200, { sprites: names.map((one) => ({ name: one, status: "running" })), has_more: false });
    }
    if (!machine) return send(404, { error: "not_found" });
    if (req.method === "DELETE") {
      machines.delete(name);
      await machine.destroy();
      return send(204);
    }
    if (action === "/exec") {
      const { argv } = JSON.parse(text) as { argv: string[] };
      const stdout = await exec(machine, argv);
      return send(200, `{"type":"info","data":"warming up"}\n${JSON.stringify({ type: "exec", exit_status: 0, stdout, stderr: "", truncated: false })}\n`);
    }
    problems.push(`${req.method} ${url.pathname}`);
    return send(400, { error: "bad_request" });
  });
  return { api: await listen(t, server), machines, made, typed: benches.typed, problems };
}

// ---------------------------------------------------------------- Momos

type World = {
  dataDir: string;
  github: ReturnType<typeof fakeGithub>;
  sprites: FakeSprites | null;
  sleep?: (ms: number) => Promise<void>;
  /** This one never finishes its work. */
  dies?: boolean;
};

async function tempFolder(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "momos-e2e-"));
  atEnd(t, () => rm(folder, { recursive: true, force: true }));
  return folder;
}

/** The same wiring as main(), except for the outside worlds. */
async function momos(t: TestContext, world: World): Promise<{ judge: Judge; site: string }> {
  const mode: Mode = world.sprites ? "live" : "demo";
  const sleep = world.sleep ?? (() => new Promise((done) => setImmediate(done)));
  const github = createGithub({ fetch: world.github.fetch, sleep: async () => {} });
  const judge = createJudge({
    mode,
    daily: 8,
    store: await openStore({ dataDir: world.dataDir, examplesDir: join(ROOT, "examples") }),
    github,
    benches: world.sprites ? createSpritesBenches({ token: TOKEN, api: world.sprites.api, sleep: async () => {} }) : null,
    sleep,
    keepAwake: async () => {},
  });
  if (!world.dies) atEnd(t, () => judge.idle());
  await judge.start();
  return { judge, site: await listen(t, createApp({ judge, github, mode, webDir: join(ROOT, "web") })) };
}

async function getJson<T>(address: string): Promise<T> {
  const response = await fetch(address);
  assert.equal(response.status, 200, address);
  const text = await response.text();
  assert.ok(!text.includes(TOKEN) && !text.includes("never-show-this"), "no secret in an answer");
  return JSON.parse(text) as T;
}

async function ask(site: string, repo: string): Promise<{ status: number; body: { id: string; error?: { code: string } } }> {
  const response = await fetch(`${site}/api/judge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: site },
    body: JSON.stringify({ repo }),
  });
  return { status: response.status, body: (await response.json()) as { id: string } };
}

/** Asks for the verdict like the page does, without its waits. */
async function follow(site: string, id: string): Promise<{ last: Verdict; phases: string[] }> {
  const phases: string[] = [];
  for (;;) {
    const last = await getJson<Verdict>(`${site}/api/verdicts/${id}`);
    if (phases.at(-1) !== last.phase) phases.push(last.phase);
    if (pollDelay(last) === null) return { last, phases };
  }
}

test("a link goes in, a verdict comes out, and the machine is gone", async (t) => {
  const github = fakeGithub("Momos-E2E", README);
  const sprites = await fakeSprites(t, PLAN);
  const world: World = { dataDir: await tempFolder(t), github, sprites };
  // Every wait of the trial lasts until the page has asked once more, so it sees each state.
  let id = "";
  let site = "";
  const seen: Verdict[] = [];
  world.sleep = async () => {
    if (id) seen.push(await getJson<Verdict>(`${site}/api/verdicts/${id}`));
    else await new Promise((done) => setTimeout(done, 5));
  };
  const app = await momos(t, world);
  site = app.site;
  assert.deepEqual(await getJson<HealthResponse>(`${site}/api/health`), { ok: true, mode: "live", github: "connector" });

  const answer = await ask(site, "https://github.com/momos-e2e/lamp");
  assert.equal(answer.status, 202);
  id = answer.body.id;
  const { last } = await follow(site, id);
  await app.judge.idle();

  assert.equal(last.phase, "done");
  assert.equal(last.repo, "Momos-E2E/lamp", "GitHub's spelling");
  assert.equal(last.sha, SHA);
  assert.deepEqual(
    last.steps.map((step) => [step.command, step.state, stepLabel(step).text]),
    [
      ["cd app && npm ci", "repaired", "broken, repaired"],
      ["npm run biuld", "repaired", "broken, repaired"],
      ["npm run dev", "works", "answers on port 5173"],
      ["npm run invite -- --name <your-name>", "skipped", "not typed"],
    ],
  );
  assert.deepEqual(last.steps.map((step) => step.repair?.commands ?? null), [[INSTALL], ["npm run build"], null, null]);
  assert.deepEqual(sprites.typed, ["cd app && npm ci", INSTALL, "cd app && npm ci", "npm run biuld", "npm run build", "npm run dev"]);

  // While it ran, the page saw him type and repair.
  const live = seen.map((verdict) => `${verdict.phase}:${verdict.steps.map((step) => step.state).join()}`);
  for (const state of ["typing:typing,waiting,waiting,skipped", "repairing:repairing,waiting,waiting,skipped", "typing:repaired,repaired,typing,skipped"]) {
    assert.ok(live.includes(state), `${state} in ${[...new Set(live)].join(" ")}`);
  }

  // Marks: (1 + 2 * 0.25) / 3 of 40, and the sum adds up.
  assert.ok(last.marks);
  assert.equal(last.marks.groups[0]?.got, 20);
  assert.equal(last.marks.score, last.marks.groups.reduce((sum, group) => sum + group.got, 0));
  assert.equal(last.words.chest[0], `${last.marks.score}/100`);
  assert.equal(last.words.headline, "It died on the doorstep.");
  assert.ok(last.issue?.url?.startsWith("https://github.com/Momos-E2E/lamp/issues/new?title="));
  assert.match(last.issue?.body ?? "", /On that machine: node `v22\.20\.0`, npm `10\.9\.3`\./);

  const wool = sweaterInput(last);
  assert.deepEqual(wool.bands.map((band: { state: string }) => band.state), ["patched", "patched", "whole", "unknit"]);
  assert.equal(wool.days?.length, 364);

  // One machine, deleted; nothing written to GitHub, and no key sent there.
  assert.equal(sprites.made.length, 1);
  assert.match(sprites.made[0]!, /^momos-bench-[a-z0-9]{12}$/);
  assert.equal(sprites.machines.size, 0);
  assert.deepEqual(sprites.problems, []);
  assert.ok(github.asked.length > 1);
  for (const { method, headers, url } of github.asked) {
    assert.equal(method, "GET", url);
    assert.equal(headers.get("authorization"), null, url);
  }

  // The link still works after a restart, and the same commit is not tried twice.
  const later = await momos(t, { dataDir: world.dataDir, github, sprites });
  assert.deepEqual(await getJson<Verdict>(`${later.site}/api/verdicts/${id}`), last);
  const again = await ask(later.site, "momos-e2e/LAMP");
  assert.notEqual(again.body.id, id);
  const copy = await follow(later.site, again.body.id);
  assert.deepEqual({ ...copy.last, id, createdAt: last.createdAt }, last);
  assert.equal(sprites.made.length, 1);
  await later.judge.idle();

  const state = await getJson<StateResponse>(`${later.site}/api/state`);
  assert.deepEqual(state.daily, { limit: 8, left: 7 });
  assert.ok(state.examples.every((example) => example.repo.startsWith("invented/")), "a visitor's verdict is never listed");
});

test("a bench that can see a connector: nothing is typed, no verdict, no machine left", async (t) => {
  t.mock.method(console, "error", () => {});
  const sprites = await fakeSprites(t, PLAN, [{ provider: "github" }]);
  const { site } = await momos(t, { dataDir: await tempFolder(t), github: fakeGithub("momos-e2e", README), sprites });
  const { body } = await ask(site, "momos-e2e/lamp");
  const { last } = await follow(site, body.id);
  assert.equal(last.phase, "failed");
  assert.equal(last.failure?.kind, "machine");
  assert.equal(last.marks, null, "his bad luck never becomes a score");
  assert.deepEqual(sprites.typed, []);
  assert.equal(sprites.made.length, 1);
  assert.equal(sprites.machines.size, 0);
});

test("a private repo looks like one that doesn't exist", async (t) => {
  const sprites = await fakeSprites(t, PLAN);
  const { site } = await momos(t, { dataDir: await tempFolder(t), github: fakeGithub("momos-e2e", README, true), sprites });
  const secret = (await follow(site, (await ask(site, "momos-e2e/lamp")).body.id)).last;
  const missing = (await follow(site, (await ask(site, "momos-e2e/nothing")).body.id)).last;
  assert.equal(secret.failure?.kind, "not-found");
  assert.deepEqual(secret.failure, missing.failure);
  assert.deepEqual([secret.sha, secret.commits, secret.steps], [null, null, []]);
  assert.equal(sprites.made.length, 0);
});

test("a restart in the middle of a trial closes the verdict and deletes the machine", async (t) => {
  t.mock.method(console, "error", () => {});
  const world: World = { dataDir: await tempFolder(t), github: fakeGithub("momos-e2e", README), sprites: await fakeSprites(t, PLAN) };
  let asleep = () => {};
  const stuck = new Promise<void>((done) => (asleep = done));
  // The first wait of the trial never ends, as if the process had died there.
  const { site } = await momos(t, { ...world, dies: true, sleep: () => (asleep(), new Promise(() => {})) });
  const { body } = await ask(site, "momos-e2e/lamp");
  await stuck;
  // The dead write nothing: wait for the last thing it wrote.
  const file = join(world.dataDir, "verdicts", `${body.id}.json`);
  while (!(await readFile(file, "utf8")).includes('"phase":"typing"')) await new Promise((done) => setTimeout(done, 5));
  assert.equal(world.sprites!.machines.size, 1);

  const after = await momos(t, world);
  assert.equal(world.sprites!.machines.size, 0);
  const verdict = await getJson<Verdict>(`${after.site}/api/verdicts/${body.id}`);
  assert.equal(verdict.failure?.kind, "interrupted");
  assert.equal(verdict.marks, null);
});

test("demo: the recorded examples play back to the end, and nothing outside is asked", async (t) => {
  const github = fakeGithub("momos-e2e", README);
  const { site } = await momos(t, { dataDir: await tempFolder(t), github, sprites: null });
  const { examples, mode } = await getJson<StateResponse>(`${site}/api/state`);
  assert.equal(mode, "demo");
  assert.equal(examples.length, 3);
  for (const example of examples) {
    const recorded = await getJson<Verdict>(`${site}/api/verdicts/${example.id}`);
    const { status, body } = await ask(site, example.repo);
    assert.equal(status, 202);
    const { last } = await follow(site, body.id);
    assert.ok(last.example, "labelled as a recording");
    const { id, createdAt, finishedAt } = recorded;
    assert.deepEqual({ ...last, id, createdAt, finishedAt }, recorded);
  }
  const refused = await ask(site, "momos-e2e/lamp");
  assert.deepEqual([refused.status, refused.body.error?.code], [503, "demo"]);
  assert.deepEqual(github.asked, []);
});

test("every file the page asks for is there", async (t) => {
  const { site } = await momos(t, { dataDir: await tempFolder(t), github: fakeGithub("momos-e2e", README), sprites: null });
  const web = (name: string) => readFile(join(ROOT, "web", name), "utf8");
  const found = [
    ...(await web("index.html")).matchAll(/(?:href|src)="(\/[^"]*)"/g),
    ...(await web("style.css")).matchAll(/url\(["']?(\/?[^"')]+)["']?\)/g),
    ...(await web("app.js")).matchAll(/from "\.(\/[^"]+)"/g),
  ].map((match) => match[1]!);
  assert.ok(found.length >= 5, found.join());
  for (const path of [...new Set([...found, "/v/example-tea-timer"])]) {
    const response = await fetch(new URL(path, site));
    assert.equal(response.status, 200, path);
    assert.ok((await response.arrayBuffer()).byteLength > 0, path);
  }
});
