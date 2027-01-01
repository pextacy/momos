import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Judge } from "../src/queue.ts";
import { createApp, readSettings, shutDown } from "../src/server.ts";
import type { AppOptions } from "../src/server.ts";
import type { ErrorCode, StateResponse, Verdict } from "../src/types.ts";

const ID = "abcdefgh123456";
const PAGE = "<!doctype html><title>the page</title>";
const STATE: StateResponse = { mode: "live", daily: { limit: 8, left: 7 }, waiting: 0, examples: [] };

const VERDICT: Verdict = {
  id: ID,
  phase: "queued",
  repo: "invented/thing",
  url: "",
  sha: null,
  createdAt: "2026-12-28T10:00:00.000Z",
  finishedAt: null,
  ahead: 0,
  words: { chest: ["HOLD", "STILL"], headline: "Hold still.", summary: "You are next." },
  steps: [],
  more: 0,
  marks: null,
  issue: null,
  commits: null,
  tools: {},
  failure: null,
  example: null,
};

let dir = "";
let webDir = "";

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "momos-server-"));
  webDir = join(dir, "web");
  await mkdir(join(webDir, "fonts"), { recursive: true });
  await writeFile(join(webDir, "index.html"), PAGE);
  await writeFile(join(webDir, "style.css"), "body{}");
  await writeFile(join(webDir, "app.js"), "export {};");
  await writeFile(join(webDir, "momos.js"), "export {};");
  await writeFile(join(webDir, "sweater.js"), "export {};");
  await writeFile(join(webDir, "extras.js"), `// ${"wool ".repeat(1000)}`);
  await writeFile(join(webDir, "icon.svg"), "<svg/>");
  await writeFile(join(webDir, "manifest.webmanifest"), "{}");
  await writeFile(join(webDir, "robots.txt"), "User-agent: *");
  await writeFile(join(webDir, "fonts", "chivo-900.woff2"), "font");
  await writeFile(join(webDir, "fonts", "OFL.txt"), "licence");
  await writeFile(join(webDir, "notes.txt"), "not listed");
  await writeFile(join(dir, "secret.txt"), "TOP SECRET");
});

after(() => rm(dir, { recursive: true, force: true }));

type FakeJudge = Judge & { submitted: string[] };

function fakeJudge(changes: Partial<Judge> = {}): FakeJudge {
  const submitted: string[] = [];
  return {
    submitted,
    async submit(input) {
      submitted.push(input);
      return { ok: true, id: ID };
    },
    get: async (id) => (id === ID ? VERDICT : null),
    state: async () => STATE,
    start: async () => {},
    idle: async () => {},
    ...changes,
  };
}

type Answer = { status: number; headers: IncomingHttpHeaders; text: string };
type Ask = { method?: string; headers?: Record<string, string>; body?: string | Buffer };

/** node:http and not fetch: fetch would tidy up the paths and forbids some headers. */
function ask(server: Server, path: string, options: Ask = {}): Promise<Answer> {
  const { port } = server.address() as AddressInfo;
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers ?? {}, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }));
      res.on("error", fail);
    });
    req.on("error", fail);
    req.end(options.body);
  });
}

const JSON_TYPE = { "Content-Type": "application/json" };

function post(server: Server, body: string | Buffer = '{"repo":"github.com/o/n"}', headers: Record<string, string> = {}): Promise<Answer> {
  return ask(server, "/api/judge", { method: "POST", body, headers: { ...JSON_TYPE, ...headers } });
}

function errorOf(answer: Answer): { code: ErrorCode; message: string } {
  assert.match(String(answer.headers["content-type"]), /^application\/json/);
  const { error } = JSON.parse(answer.text);
  assert.equal(typeof error.message, "string");
  assert.notEqual(error.message, "");
  return error;
}

async function open(t: TestContext, options: Partial<AppOptions> = {}): Promise<Server> {
  const server = createApp({ judge: fakeJudge(), mode: "live", webDir, ...options });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return server;
}

function quiet(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, "error", (line: unknown) => void lines.push(String(line)));
  return lines;
}

// ---------------------------------------------------------------- pages and files

test("the page and its files come with the right types", async (t) => {
  const server = await open(t);
  const expected: [string, string, string][] = [
    ["/", "text/html; charset=utf-8", PAGE],
    ["/?x=1", "text/html; charset=utf-8", PAGE],
    [`/v/${ID}`, "text/html; charset=utf-8", PAGE],
    [`/v/${ID}/`, "text/html; charset=utf-8", PAGE],
    ["/style.css", "text/css; charset=utf-8", "body{}"],
    ["/app.js", "text/javascript; charset=utf-8", "export {};"],
    ["/momos.js", "text/javascript; charset=utf-8", "export {};"],
    ["/sweater.js", "text/javascript; charset=utf-8", "export {};"],
    ["/fonts/chivo-900.woff2", "font/woff2", "font"],
    ["/fonts/OFL.txt", "text/plain; charset=utf-8", "licence"],
  ];
  for (const [path, type, text] of expected) {
    const answer = await ask(server, path);
    assert.equal(answer.status, 200, path);
    assert.equal(answer.headers["content-type"], type, path);
    assert.equal(answer.headers["cache-control"], "no-cache", path);
    assert.equal(answer.text, text, path);
  }
});

test("a malformed verdict address gets the page with 404", async (t) => {
  const server = await open(t);
  for (const path of ["/v/", "/v/short", "/v/UPPERCASE123", "/v/../../secret.txt", `/v/${ID}/more`, `/v/${ID}//`, "/v/%2e%2e%2fsecret"]) {
    const answer = await ask(server, path);
    assert.equal(answer.status, 404, path);
    assert.equal(answer.text, PAGE, path);
  }
});

test("a browser gets the page for an unknown address, with 404", async (t) => {
  const server = await open(t);
  const headers = { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
  for (const path of ["/nope", "/index.html", "/../secret.txt", "/fonts/", "//example.com/"]) {
    const answer = await ask(server, path, { headers });
    assert.equal(answer.status, 404, path);
    assert.equal(answer.text, PAGE, path);
  }
  for (const path of ["/api/nope", "/api/verdicts/unknown-but-fine"]) {
    assert.equal(errorOf(await ask(server, path, { headers })).code, "not-found", path);
  }
  assert.equal(errorOf(await ask(server, "/nope", { method: "POST", headers })).code, "not-found");
});

test("no address reaches a file that is not on the list", async (t) => {
  const server = await open(t);
  const paths = [
    "/../secret.txt",
    "/..%2fsecret.txt",
    "/%2e%2e/secret.txt",
    "/fonts/../../secret.txt",
    "/fonts/..%2f..%2fsecret.txt",
    "/fonts/../../secret.woff2",
    "/fonts/a.b.woff2",
    "/fonts/chivo-900.woff2%00",
    "/fonts/missing.woff2",
    "/fonts/",
    "/notes.txt",
    "/index.html",
    "//style.css",
    "/style.css/",
    "/\\..\\secret.txt",
    "/api",
    "/api/verdicts",
    "/data/usage.json",
    "http://example.com/style.css",
  ];
  for (const path of paths) {
    const answer = await ask(server, path);
    assert.equal(answer.status, 404, path);
    assert.equal(errorOf(answer).code, "not-found", path);
    assert.doesNotMatch(answer.text, /SECRET|not listed/, path);
  }
});

test("favicon is empty, HEAD has headers only, an unchanged file is not sent again", async (t) => {
  const server = await open(t);
  assert.equal((await ask(server, "/favicon.ico")).status, 204);
  for (const path of ["/", "/api/state", "/api/health", `/api/verdicts/${ID}`]) {
    const get = await ask(server, path);
    const head = await ask(server, path, { method: "HEAD" });
    assert.equal(head.status, 200, path);
    assert.equal(head.text, "", path);
    assert.equal(head.headers["content-length"], get.headers["content-length"], path);
  }
  const tag = String((await ask(server, "/app.js")).headers.etag);
  const again = await ask(server, "/app.js", { headers: { "If-None-Match": `W/${tag}` } });
  assert.equal(again.status, 304);
  assert.equal(again.text, "");
  assert.equal((await ask(server, "/app.js", { headers: { "If-None-Match": '"other"' } })).status, 200);
});

test("every answer carries the security headers", async (t) => {
  quiet(t);
  const server = await open(t, { judge: fakeJudge({ state: () => Promise.reject(new Error("no")) }) });
  const answers = await Promise.all([
    ask(server, "/"),
    ask(server, "/nothing"),
    ask(server, "/favicon.ico"),
    ask(server, "/api/health"),
    ask(server, "/api/state"),
    ask(server, "/", { method: "DELETE" }),
    post(server),
    post(server, "x".repeat(5000)),
  ]);
  assert.deepEqual(answers.map((a) => a.status), [200, 404, 204, 200, 500, 405, 202, 413]);
  for (const { headers } of answers) {
    const policy = String(headers["content-security-policy"]);
    for (const part of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'", "base-uri 'none'"]) assert.ok(policy.includes(part));
    assert.doesNotMatch(policy, /unsafe/);
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(headers["referrer-policy"], "no-referrer");
    assert.equal(headers["access-control-allow-origin"], undefined);
  }
});

// ---------------------------------------------------------------- the API

test("state, verdicts and health", async (t) => {
  const asked: string[] = [];
  const judge = fakeJudge({
    async get(id) {
      asked.push(id);
      return id === ID ? VERDICT : null;
    },
  });
  const server = await open(t, { judge, github: { source: async () => "connector" } });

  const state = await ask(server, "/api/state");
  assert.equal(state.headers["cache-control"], "no-store");
  assert.deepEqual(JSON.parse(state.text), STATE);

  const verdict = await ask(server, `/api/verdicts/${ID}`);
  assert.equal(verdict.status, 200);
  assert.equal(verdict.headers["cache-control"], "no-store");
  assert.deepEqual(JSON.parse(verdict.text), VERDICT);

  for (const id of ["unknown-but-fine", "..%2f..%2fusage", "../usage", "", "a".repeat(61)]) {
    const missing = await ask(server, `/api/verdicts/${id}`);
    assert.equal(missing.status, 404, id);
    assert.equal(errorOf(missing).code, "not-found");
  }
  assert.deepEqual(asked, [ID, "unknown-but-fine"], "malformed ids never reach the judge");

  assert.deepEqual(JSON.parse((await ask(server, "/api/health")).text), { ok: true, mode: "live", github: "connector" });
});

test("health says unknown when GitHub's source can't be told", async (t) => {
  const failing = await open(t, { mode: "demo", github: { source: () => Promise.reject(new Error("no")) } });
  const without = await open(t, { mode: "demo" });
  for (const server of [failing, without]) {
    assert.deepEqual(JSON.parse((await ask(server, "/api/health")).text), { ok: true, mode: "demo", github: "unknown" });
  }
});

test("a repo is handed to the judge as it was typed", async (t) => {
  const judge = fakeJudge();
  const server = await open(t, { judge });
  const answer = await post(server, '{"repo":" github.com/O/n "}', { "Content-Type": "Application/JSON; charset=utf-8" });
  assert.equal(answer.status, 202);
  assert.equal(answer.headers["cache-control"], "no-store");
  assert.deepEqual(JSON.parse(answer.text), { id: ID });
  assert.deepEqual(judge.submitted, [" github.com/O/n "]);
});

test("the judge's refusals get the statuses of the contract", async (t) => {
  const expected: [ErrorCode, number][] = [
    ["bad-repo", 400],
    ["bad-request", 400],
    ["not-found", 404],
    ["daily-limit", 429],
    ["queue-full", 429],
    ["slow-down", 429],
    ["demo", 503],
    ["internal", 500],
  ];
  for (const [code, status] of expected) {
    const server = await open(t, { judge: fakeJudge({ submit: async () => ({ ok: false, code, message: `about ${code}` }) }) });
    const answer = await post(server);
    assert.equal(answer.status, status, code);
    assert.deepEqual(errorOf(answer), { code, message: `about ${code}` });
  }
});

test("bodies that are not the agreed JSON are refused before the judge sees them", async (t) => {
  const judge = fakeJudge();
  let time = 0;
  const server = await open(t, { judge, now: () => (time += 60_000) });
  for (const body of ["", "{", "null", "[]", '"o/n"', "{}", '{"repo":7}', '{"repo":null}', Buffer.from([0xff, 0xfe])]) {
    const answer = await post(server, body);
    assert.equal(answer.status, 400, String(body));
    assert.equal(errorOf(answer).code, "bad-request");
  }
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""]) {
    const answer = await post(server, undefined, { "Content-Type": type });
    assert.equal(answer.status, 415, type);
    assert.equal(errorOf(answer).code, "bad-request");
  }
  assert.deepEqual(judge.submitted, []);
});

test("a body over 2 kB is refused, announced or not", async (t) => {
  const judge = fakeJudge();
  const server = await open(t, { judge });
  const fits = JSON.stringify({ repo: "x".repeat(2048 - 11) });
  assert.equal(Buffer.byteLength(fits), 2048);
  assert.equal((await post(server, fits)).status, 202);
  assert.equal((await post(server, `${fits} `)).status, 413);

  const chunked = await post(server, `${fits} `, { "Transfer-Encoding": "chunked" });
  assert.equal(chunked.status, 413);
  assert.equal(errorOf(chunked).code, "bad-request");

  // Announced as huge and never sent: answered at once, and the connection is given up.
  const { port } = server.address() as AddressInfo;
  const text = await new Promise<string>((done, fail) => {
    let got = "";
    const socket = connect(port, "127.0.0.1", () => {
      socket.write("POST /api/judge HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 999999999\r\n\r\n{");
    });
    socket.on("data", (chunk) => (got += chunk));
    socket.on("end", () => done(got));
    socket.on("error", fail);
  });
  assert.match(text, /^HTTP\/1\.1 413 /);
  assert.match(text, /\r\nConnection: close\r\n/i);
  assert.equal(judge.submitted.length, 1);
});

test("a POST from another site is refused", async (t) => {
  const judge = fakeJudge();
  let time = 0;
  const server = await open(t, { judge, now: () => (time += 60_000) });
  const good: Record<string, string>[] = [
    { Host: "momos.example", Origin: "https://momos.example" },
    { Host: "Momos.example:443", Origin: "https://momos.example" },
    { Host: "127.0.0.1:8080", Origin: "http://127.0.0.1:8080" },
    { Host: "inner:8080", "X-Forwarded-Host": "momos.example", Origin: "https://momos.example" },
  ];
  for (const headers of good) assert.equal((await post(server, undefined, headers)).status, 202, JSON.stringify(headers));
  const bad: Record<string, string>[] = [
    { Host: "momos.example", Origin: "https://evil.example" },
    { Host: "momos.example", Origin: "https://momos.example.evil.example" },
    { Host: "momos.example", Origin: "https://momos.example:8443" },
    { Host: "momos.example", Origin: "null" },
    { Host: "momos.example", Origin: "" },
  ];
  for (const headers of bad) {
    const answer = await post(server, undefined, headers);
    assert.equal(answer.status, 403, JSON.stringify(headers));
    assert.equal(errorOf(answer).code, "bad-request");
  }
  assert.equal(judge.submitted.length, good.length);
});

test("the wrong method gets 405 and the right ones in Allow", async (t) => {
  const server = await open(t);
  const cases: [string, string, string][] = [
    ["GET", "/api/judge", "POST"],
    ["HEAD", "/api/judge", "POST"],
    ["OPTIONS", "/api/judge", "POST"],
    ["POST", "/", "GET, HEAD"],
    ["PUT", "/style.css", "GET, HEAD"],
    ["POST", "/fonts/chivo-900.woff2", "GET, HEAD"],
    ["DELETE", `/v/${ID}`, "GET, HEAD"],
    ["DELETE", `/api/verdicts/${ID}`, "GET, HEAD"],
    ["POST", "/api/state", "GET, HEAD"],
    ["POST", "/api/health", "GET, HEAD"],
    ["POST", "/favicon.ico", "GET, HEAD"],
  ];
  for (const [method, path, allow] of cases) {
    const answer = await ask(server, path, { method });
    assert.equal(answer.status, 405, `${method} ${path}`);
    assert.equal(answer.headers.allow, allow, `${method} ${path}`);
  }
});

test("six POSTs a minute per visitor, by the address Fly.io's proxy gives", async (t) => {
  let time = 1_000_000;
  const judge = fakeJudge();
  const server = await open(t, { judge, now: () => time });
  // The last entry of X-Forwarded-For is the app's own address there: the same for everybody.
  const from = (address: string) => post(server, undefined, { "Fly-Client-IP": address, "X-Forwarded-For": `${address}, 192.0.2.99` });

  for (let i = 0; i < 6; i += 1) {
    assert.equal((await from("192.0.2.1")).status, 202);
    time += 1000;
  }
  const refused = await from("192.0.2.1");
  assert.equal(refused.status, 429);
  assert.equal(errorOf(refused).code, "slow-down");
  assert.equal(refused.headers["retry-after"], "54");
  for (let i = 2; i < 10; i += 1) assert.equal((await from(`192.0.2.${i}`)).status, 202, "other visitors are not affected");
  assert.equal((await ask(server, "/api/state", { headers: { "Fly-Client-IP": "192.0.2.1" } })).status, 200, "reading is free");

  time += 54_000;
  assert.equal((await from("192.0.2.1")).status, 202, "the first one has expired");
  assert.equal((await from("192.0.2.1")).status, 429, "the second one has not");
  assert.equal(judge.submitted.length, 15);
});

test("without that proxy the connection counts, whatever the headers claim", async (t) => {
  const server = await open(t, { now: () => 0 });
  const statuses: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    statuses.push((await post(server, undefined, { "X-Forwarded-For": `192.0.2.${i}`, "Fly-Client-IP": `not an address ${i}` })).status);
  }
  assert.deepEqual(statuses, [202, 202, 202, 202, 202, 202, 429]);
});

test("a refused request doesn't use up the visitor's minute", async (t) => {
  const server = await open(t, { now: () => 0 });
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await post(server, undefined, { Host: "momos.example", Origin: "https://evil.example" })).status, 403);
    assert.equal((await post(server, undefined, { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await post(server, "{")).status, 400);
  }
  assert.equal((await post(server)).status, 202);
});

test("a typo doesn't use up the visitor's minute, but a real request does", async (t) => {
  const judge = fakeJudge({
    submit: async (input) => (input === "typo" ? { ok: false, code: "bad-repo", message: "No." } : { ok: false, code: "demo", message: "Demo." }),
  });
  const server = await open(t, { judge, now: () => 0 });
  for (let i = 0; i < 6; i += 1) {
    assert.equal((await post(server, '{"repo":"typo"}')).status, 400);
    assert.equal((await post(server, '{"repo":"typo"}')).status, 400);
    assert.equal((await post(server)).status, 503);
  }
  assert.equal((await post(server)).status, 429);
});

test("the judge hears who asks: IPv4 whole, IPv6 by its network, null when it isn't known", async (t) => {
  const clients: unknown[] = [];
  const judge = fakeJudge({
    async submit(_input, client) {
      clients.push(client);
      return { ok: true, id: ID };
    },
  });
  let time = 0;
  const server = await open(t, { judge, now: () => (time += 60_000) });
  const cases: [string | null, string | null][] = [
    ["192.0.2.1", "192.0.2.1"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["2001:DB8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::9", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["fe80::1%eth0", null],
    ["192.0.2.1, 192.0.2.2", null],
    [null, null],
  ];
  for (const [address] of cases) assert.equal((await post(server, undefined, address ? { "Fly-Client-IP": address } : {})).status, 202);
  assert.deepEqual(clients, cases.map(([, client]) => client));
});

test("something unexpected becomes a plain 500 and one clean log line", async (t) => {
  const lines = quiet(t);
  const boom = () => Promise.reject(new TypeError("inner\nsecond line \u001b[31m"));
  const server = await open(t, { judge: fakeJudge({ submit: boom, get: boom }) });
  for (const answer of [await post(server), await ask(server, `/api/verdicts/${ID}`)]) {
    assert.equal(answer.status, 500);
    assert.deepEqual(errorOf(answer), { code: "internal", message: "Something broke on my side." });
  }
  assert.deepEqual(lines, Array(2).fill("momos: TypeError: inner second line  [31m"));
});

// ---------------------------------------------------------------- stopping

test("shutDown waits for the work, but not forever", async () => {
  const listening = async (judge: Judge) => {
    const server = createApp({ judge, mode: "live", webDir });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return server;
  };

  let finish = () => {};
  const idle = new Promise<void>((done) => (finish = done));
  const first = await listening(fakeJudge());
  let stopped = false;
  const stopping = shutDown(first, { idle: () => idle }, 60_000).then(() => (stopped = true));
  await new Promise(setImmediate);
  assert.equal(first.listening, false);
  assert.equal(stopped, false);
  finish();
  await stopping;

  // Nor for an answer that never comes: the connection is cut.
  let asked = () => {};
  const reached = new Promise<void>((done) => (asked = done));
  const second = await listening(fakeJudge({ state: () => (asked(), new Promise(() => {})) }));
  const cut = assert.rejects(ask(second, "/api/state"));
  await reached;
  await shutDown(second, { idle: () => new Promise(() => {}) }, 10);
  assert.equal(second.listening, false);
  await cut;
});

test("nobody can hold a connection open by sending slowly", (t) => {
  const server = createApp({ judge: fakeJudge(), mode: "live", webDir });
  t.after(() => server.close());
  assert.deepEqual([server.headersTimeout, server.requestTimeout], [10_000, 15_000]);
});

// ---------------------------------------------------------------- settings and the real program

test("settings: demo without a token, and odd values fall back", () => {
  const read = (env: Record<string, string>) => readSettings(env, "/app");
  assert.deepEqual(read({}), { mode: "demo", token: null, docker: null, claudeKey: null, daily: 8, dataDir: "/app/data", port: 8080, host: "127.0.0.1" });
  assert.deepEqual(read({ SPRITES_TOKEN: " t \n", MOMOS_DAILY: "3", MOMOS_DATA: "/var/momos", PORT: "9000" }), {
    mode: "live",
    token: "t",
    docker: null,
    claudeKey: null,
    daily: 3,
    dataDir: "/var/momos",
    port: 9000,
    host: "0.0.0.0",
  });
  // Docker instead of Sprites: a whole trial, but only for this computer. A token wins.
  const docker = read({ MOMOS_DOCKER: "colima-momos" });
  assert.deepEqual([docker.mode, docker.docker, docker.host], ["live", "colima-momos", "127.0.0.1"]);
  assert.equal(read({ MOMOS_DOCKER: "x", SPRITES_TOKEN: "t" }).docker, null);
  assert.equal(read({ MOMOS_DOCKER: "x", MOMOS_DEMO: "1" }).docker, null);
  // Demo mode pays for nothing, whatever keys are around.
  assert.equal(read({ ANTHROPIC_API_KEY: "k" }).claudeKey, null);
  assert.equal(read({ SPRITES_TOKEN: "t", ANTHROPIC_API_KEY: " k " }).claudeKey, "k");
  const forced = read({ SPRITES_TOKEN: "t", MOMOS_DEMO: "1", HOST: "::1" });
  assert.deepEqual([forced.mode, forced.token, forced.host], ["demo", null, "::1"]);
  assert.equal(read({ SPRITES_TOKEN: "t", MOMOS_DEMO: "0" }).mode, "live");
  assert.equal(read({ SPRITES_TOKEN: "  " }).mode, "demo");
  for (const [value, daily] of [["0", 0], ["1000", 1000], ["1001", 8], ["-1", 8], ["2.5", 8], ["many", 8], ["", 8]] as const) {
    assert.equal(read({ MOMOS_DAILY: value }).daily, daily, value);
  }
  assert.equal(read({ PORT: "65535" }).port, 65535);
  for (const port of ["http", "-1", "65536", "80.5"]) assert.throws(() => read({ PORT: port }), /PORT must be/);
});

test("the program starts in demo mode, answers, never prints the token, and stops on SIGTERM", async (t) => {
  const token = "not-a-real-token-1234";
  await mkdir(join(dir, "data", "verdicts"), { recursive: true });
  await writeFile(join(dir, "data", "verdicts", `${ID}.json`), JSON.stringify({ ...VERDICT, phase: "typing" }));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/server.ts", import.meta.url))], {
    // MOMOS_DEMO wins over the token, so nothing is ever sent to Sprites.
    env: { PATH: process.env["PATH"], PORT: "0", MOMOS_DEMO: "1", MOMOS_OFFLINE: "1", MOMOS_DATA: join(dir, "data"), SPRITES_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill("SIGKILL"));
  let printed = "";
  const exited = new Promise<number | null>((done) => child.on("exit", done));
  const address = await new Promise<string>((done, fail) => {
    const read = (chunk: Buffer) => {
      printed += chunk;
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(printed);
      if (found) done(found[0]);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    void exited.then((code) => fail(new Error(`exited with ${code}: ${printed}`)));
  });
  assert.match(printed, /\(demo mode\)/);

  const state = (await (await fetch(`${address}/api/state`)).json()) as StateResponse;
  assert.equal(state.mode, "demo");
  const cutOff = (await (await fetch(`${address}/api/verdicts/${ID}`)).json()) as Verdict;
  assert.equal(cutOff.failure?.kind, "interrupted", "what a restart cut off is closed");
  const refused = await fetch(`${address}/api/judge`, { method: "POST", headers: JSON_TYPE, body: '{"repo":"someone/something"}' });
  assert.equal(refused.status, 503);
  assert.equal(((await refused.json()) as { error: { code: string } }).error.code, "demo");

  child.kill("SIGTERM");
  assert.equal(await exited, 0);
  assert.ok(!printed.includes(token));
});

test("the program says why it can't start", async (t) => {
  const busy = await open(t);
  const { port } = busy.address() as AddressInfo;
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/server.ts", import.meta.url))], {
    env: { PATH: process.env["PATH"], PORT: String(port), MOMOS_DEMO: "1", MOMOS_DATA: join(dir, "busy") },
    stdio: ["ignore", "ignore", "pipe"],
  });
  t.after(() => child.kill("SIGKILL"));
  let printed = "";
  child.stderr.on("data", (chunk: Buffer) => (printed += chunk));
  assert.equal(await new Promise((done) => child.on("close", done)), 1);
  assert.match(printed, new RegExp(`^Momos could not start\\. Something else is using port ${port}\\. Try another one: PORT=\\d+ npm start\\n$`));
});

// ---------------------------------------------------------------- M43 to M56: other shapes, previews, reading

const DONE: Verdict = {
  ...VERDICT, phase: "done", repo: "invented/<b>thing</b>", finishedAt: "2026-12-28T10:05:00.000Z",
  words: { chest: ["60/100", "OH NO"], headline: "It \"died\".", summary: "Badly." }, marks: { score: 60, groups: [] },
};
const HEAD = "<!doctype html><html><head><title>Momos</title></head></html>";

test("a finished verdict comes in other shapes, an unfinished one doesn't", async (t) => {
  const server = await open(t, { judge: fakeJudge({ get: async (id) => (id === ID ? DONE : null) }) });
  const badge = await ask(server, `/api/verdicts/${ID}/badge.svg`);
  assert.deepEqual([badge.status, badge.headers["content-type"], badge.headers["content-disposition"]], [200, "image/svg+xml; charset=utf-8", undefined]);
  const report = await ask(server, `/api/verdicts/${ID}/report.md`);
  assert.equal(report.headers["content-disposition"], 'attachment; filename="momos-report.md"');
  assert.ok(JSON.parse((await ask(server, `/api/verdicts/${ID}`)).text).files.includes("badge.svg"));
  for (const path of ["setup.sh", "nothing", "badge.svg/x", "__proto__", ""]) {
    assert.equal((await ask(server, `/api/verdicts/${ID}/${path}`)).status, 404, path);
  }
  assert.equal((await ask(server, `/api/verdicts/${ID}/badge.svg`, { method: "HEAD" })).text, "");
  assert.equal((await ask(server, `/api/verdicts/${ID}/badge.svg`, { method: "POST" })).status, 405);
  const early = await open(t);
  assert.equal((await ask(early, `/api/verdicts/${ID}/badge.svg`)).status, 404);
});

test("M52 a posted link has a preview, and search engines stay out", async (t) => {
  await writeFile(join(webDir, "index.html"), HEAD);
  t.after(() => writeFile(join(webDir, "index.html"), PAGE));
  const server = await open(t, { judge: fakeJudge({ get: async () => DONE }) });
  const { text } = await ask(server, `/v/${ID}`);
  assert.match(text, /og:title" content="60\/100 OH NO: invented\/&lt;b&gt;thing&lt;\/b&gt;"/);
  assert.match(text, /og:description" content="It &quot;died&quot;\. Badly\."/);
  assert.match(text, /name="robots" content="noindex"/);
  assert.equal((await ask(server, "/")).text, HEAD);
});

test("M53 M54 robots, icon and manifest are there", async (t) => {
  const server = await open(t);
  for (const [path, type] of [["/robots.txt", "text/plain"], ["/icon.svg", "image/svg+xml"], ["/manifest.webmanifest", "application/manifest+json"]] as const) {
    const answer = await ask(server, path);
    assert.equal(answer.status, 200, path);
    assert.ok(String(answer.headers["content-type"]).startsWith(type), path);
  }
});

test("M55 long files are packed for those who can unpack them", async (t) => {
  const server = await open(t);
  const plain = await ask(server, "/extras.js");
  const small = await ask(server, "/extras.js", { headers: { "Accept-Encoding": "br, gzip" } });
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(small.headers["content-encoding"], "gzip");
  assert.ok(Number(small.headers["content-length"]) < Number(plain.headers["content-length"]) / 5);
  assert.equal(small.headers["vary"], "Accept-Encoding");
  for (const no of ["identity", "gzip;q=0", "br, gzip;q=0.0"]) {
    assert.equal((await ask(server, "/extras.js", { headers: { "Accept-Encoding": no } })).headers["content-encoding"], undefined, no);
  }
});

test("M56 a README can be read without a trial, but not from another site, and not without end", async (t) => {
  const judge = fakeJudge();
  const server = await open(t, { judge });
  const read = (readme: unknown, headers: Record<string, string> = {}) =>
    ask(server, "/api/read", { method: "POST", body: JSON.stringify({ readme }), headers: { ...JSON_TYPE, ...headers } });
  const answer = await read("# Tea\n\n```sh\nnpm ci\n```\n");
  assert.equal(answer.status, 200);
  assert.equal(JSON.parse(answer.text).commands[0].text, "npm ci");
  assert.equal(judge.submitted.length, 0);
  assert.equal((await read(7)).status, 400);
  assert.equal((await read("x", { Origin: "https://evil.test" })).status, 403);
  assert.equal((await read("x".repeat(200_001))).status, 413);
  assert.equal((await ask(server, "/api/read")).status, 405);
  const more = await Promise.all(Array.from({ length: 20 }, () => read("x")));
  assert.ok(more.some((each) => each.status === 429));
});
