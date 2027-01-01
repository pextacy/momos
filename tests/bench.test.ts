import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import {
  BenchError,
  WRAPPER,
  createFakeBenches,
  createSpritesBenches,
  keepAwake,
  readScriptHeader,
  scriptHeader,
  unwrapOutput,
} from "../src/bench.ts";
import type { SpritesOptions } from "../src/bench.ts";
import type { FakePlan } from "../src/types.ts";

const TOKEN = "fm2_not-a-real-token";
const b64 = (text: string) => Buffer.from(text).toString("base64");

// ---------------------------------------------------------------- a fake Sprites API

type Call = { method: string; url: string; headers: IncomingHttpHeaders; body: any };
type Reply = { status: number; body?: string; headers?: Record<string, string> } | "hang-up";
type Handler = (call: Call) => Reply | undefined | Promise<Reply | undefined>;

const wrap = (nonce: string, text: string) => `\n<<momos:${nonce}>>${b64(text)}<</momos:${nonce}>>\n`;
const execLine = (stdout: string) => JSON.stringify({ type: "exec", exit_status: 0, stdout, stderr: "", truncated: false });
const printed = (call: Call, text: string): Reply => ({
  status: 200,
  body: `${JSON.stringify({ type: "exec_status", name: "x", status: "running" })}\n${execLine(wrap(call.body.argv[4], text))}\n`,
});
const isExec = (call: Call) => call.method === "POST" && call.url.endsWith("/exec");
const isIsolation = (call: Call) => isExec(call) && call.body.argv[5].includes("sprite.internal");
const isCreate = (call: Call) => call.method === "POST" && call.url === "/v1/sprites";
const nameIn = (call: Call) => call.url.split("/")[3];

/** The handler may leave a call to the defaults: everything works and nothing is connected. */
async function setUp(t: TestContext, handler: Handler = () => undefined, more: Partial<SpritesOptions> = {}) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    const call: Call = {
      method: request.method ?? "",
      url: request.url ?? "",
      headers: request.headers,
      body: text ? JSON.parse(text) : null,
    };
    calls.push(call);
    let reply = await handler(call);
    if (!reply) {
      if (isCreate(call)) reply = { status: 201, body: JSON.stringify({ name: call.body.name, status: "running" }) };
      else if (isIsolation(call)) reply = printed(call, '{"connections":[],"restricted":[{"provider":"github"}]}');
      else if (isExec(call)) reply = printed(call, "hello\n");
      else if (call.method === "DELETE") reply = { status: 204 };
      else reply = { status: 200, body: '{"sprites":[],"has_more":false}' };
    }
    if (reply === "hang-up") return void request.socket.destroy();
    response.writeHead(reply.status, reply.headers);
    response.end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  let count = 0;
  const maker = createSpritesBenches({
    token: TOKEN,
    api: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => String(++count).padStart(12, "a"),
    ...more,
  });
  const deleted = () => calls.filter((call) => call.method === "DELETE").map(nameIn);
  return { maker, calls, sleeps, deleted };
}

function hasCode(code: string) {
  return (error: unknown) => {
    assert.ok(error instanceof BenchError, String(error));
    assert.equal(error.code, code);
    assert.ok(!String(error.stack).includes(TOKEN));
    return true;
  };
}

/** Catches console.error, so that a log line can be checked and the test output stays clean. */
function catchLog(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, "error", (...parts: unknown[]) => void lines.push(parts.join(" ")));
  return lines;
}

// ---------------------------------------------------------------- the client

test("create, run and destroy send what the docs ask for", async (t) => {
  const { maker, calls } = await setUp(t);
  const bench = await maker.create();
  assert.equal(bench.name, "momos-bench-aaaaaaaaaaa1");
  assert.equal(await bench.run("echo hello", { timeoutMs: 5000 }), "hello\n");
  await bench.destroy();

  assert.deepEqual(calls.map((call) => `${call.method} ${call.url}`), [
    "POST /v1/sprites",
    "POST /v1/sprites/momos-bench-aaaaaaaaaaa1/exec",
    "POST /v1/sprites/momos-bench-aaaaaaaaaaa1/exec",
    "DELETE /v1/sprites/momos-bench-aaaaaaaaaaa1",
  ]);
  for (const call of calls) {
    assert.equal(call.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(call.headers["sprites-api-version"], "2026-12-01");
    assert.equal(call.headers["content-type"], "application/json");
    assert.ok(!JSON.stringify(call.body).includes(TOKEN), "the token never goes to a bench");
  }
  // No labels: by the docs, the small token may not set them.
  assert.deepEqual(calls[0]?.body, {
    name: "momos-bench-aaaaaaaaaaa1",
    config: { max_cpus: 2, max_ram_gb: 4, max_disk_gb: 20, ephemeral_disk: true, idle_timeout_ms: 300000 },
  });
  const { argv, ...rest } = calls[2]?.body;
  assert.deepEqual(rest, { timeout_ms: 5000, max_output_bytes: 262144, stream: false });
  assert.deepEqual([...argv.slice(0, 4), argv[5]], ["/bin/bash", "-c", WRAPPER, "momos", "echo hello"]);
  assert.match(argv[4], /^[0-9a-f]{16}$/);
  assert.notEqual(argv[4], calls[1]?.body.argv[4], "a new nonce for every run");
});

test("names are random and well formed without an injected source", async (t) => {
  const { maker } = await setUp(t, undefined, { random: undefined });
  const [a, b] = [await maker.create(), await maker.create()];
  assert.match(a.name, /^momos-bench-[a-z0-9]{12}$/);
  assert.notEqual(a.name, b.name);
});

test("the time limit of a script has a default and a ceiling", async (t) => {
  const { maker, calls } = await setUp(t);
  const bench = await maker.create();
  await bench.run("true");
  await bench.run("true", { timeoutMs: 999_999 });
  assert.deepEqual(calls.slice(2).map((call) => call.body.timeout_ms), [30_000, 120_000]);
});

test("a script of 8192 bytes is a bug and never leaves", async (t) => {
  const { maker, calls } = await setUp(t);
  const bench = await maker.create();
  const before = calls.length;
  await assert.rejects(bench.run("é".repeat(4096)), (error) => error instanceof Error && !(error instanceof BenchError));
  assert.equal(calls.length, before);
  await bench.run("#".repeat(8191));
});

test("a bench that sees a connector is destroyed", async (t) => {
  const { maker, deleted } = await setUp(t, (call) =>
    isIsolation(call) ? printed(call, '{"connections":[{"provider":"github"}],"available":[]}') : undefined,
  );
  await assert.rejects(maker.create(), hasCode("not-isolated"));
  assert.deepEqual(deleted(), ["momos-bench-aaaaaaaaaaa1"]);
});

test("a list without a usable connection counts as isolated", async (t) => {
  for (const text of ['{"connections":[]}\n', '{"restricted":[{"provider":"github"}]}', '{"connections":null,"available":[]}']) {
    const { maker, deleted, sleeps } = await setUp(t, (call) => (isIsolation(call) ? printed(call, text) : undefined));
    await maker.create();
    assert.deepEqual([deleted(), sleeps], [[], []]);
  }
});

test("without a clear list there is no bench", async (t) => {
  const unclear = [
    "", "curl error", "<html>502</html>", "{}", "[]", "null", '{"error":{"code":"rate_limited"}}',
    '{"connections":[{"provider":"github"', '{"connections":{"github":1},"restricted":[]}', '{"connections":"x"}',
  ];
  for (const text of unclear) {
    const { maker, calls, deleted, sleeps } = await setUp(t, (call) => (isIsolation(call) ? printed(call, text) : undefined));
    await assert.rejects(maker.create(), hasCode("unreachable"), text);
    assert.equal(calls.filter(isIsolation).length, 3);
    assert.deepEqual(sleeps, [1000, 3000]);
    assert.deepEqual(deleted(), ["momos-bench-aaaaaaaaaaa1"]);
  }
});

test("an unclear list is asked for again", async (t) => {
  for (const [second, code] of [['{"connections":[]}', null], ['{"connections":[{}]}', "not-isolated"]] as const) {
    const answers = ["", second];
    const { maker, calls, deleted } = await setUp(t, (call) => (isIsolation(call) ? printed(call, answers.shift() ?? "") : undefined));
    if (code) await assert.rejects(maker.create(), hasCode(code));
    else await maker.create();
    assert.equal(calls.filter(isIsolation).length, 2);
    assert.equal(deleted().length, code ? 1 : 0);
  }
});

test("when the isolation can't be checked there is no bench", async (t) => {
  const lost = await setUp(t, (call) => (isIsolation(call) ? { status: 200, body: "" } : undefined));
  await assert.rejects(lost.maker.create(), hasCode("unreachable"));
  assert.equal(lost.deleted().length, 1);
  const blind = await setUp(t, (call) => (isIsolation(call) ? printed(call, "no-curl\n") : undefined));
  await assert.rejects(blind.maker.create(), hasCode("unreachable"));
  assert.equal(blind.deleted().length, 1);
});

test("create: refusals by the token and the plan are not repeated", async (t) => {
  const bodies: [number, string, string][] = [
    [401, '{"error":"authentication failed"}', "refused"],
    [403, '{"error":{"code":"forbidden","message":"x"}}', "refused"],
    [402, '{"type":"about:blank","code":"free_plan_limit"}', "limit"],
    [400, "not json", "unreachable"],
  ];
  for (const [status, body, code] of bodies) {
    const { maker, calls } = await setUp(t, () => ({ status, body }));
    await assert.rejects(maker.create(), hasCode(code));
    assert.equal(calls.length, 1);
  }
});

test("create: an error behind a 200 is an error, and the name is deleted", async (t) => {
  for (const [name, code] of [["sprite_limit_reached", "limit"], ["internal", "unreachable"]] as const) {
    const body = `{"type":"status"}\n${JSON.stringify({ type: "error", error: { code: name } })}\n`;
    const { maker, calls, deleted } = await setUp(t, (call) => (isCreate(call) ? { status: 200, body } : undefined));
    await assert.rejects(maker.create(), (error) => hasCode(code)(error) && String(error).includes(name));
    assert.deepEqual(deleted(), ["momos-bench-aaaaaaaaaaa1"]);
    assert.equal(calls.length, 2, "nothing is sent to a bench that isn't there");
  }
});

test("create: a taken name is replaced once", async (t) => {
  let left = 1;
  const once = await setUp(t, (call) => (isCreate(call) && left-- > 0 ? { status: 409 } : undefined));
  assert.equal((await once.maker.create()).name, "momos-bench-aaaaaaaaaaa2");
  assert.deepEqual(once.deleted(), [], "the other machine isn't ours");

  const always = await setUp(t, () => ({ status: 409, body: '{"error":{"code":"already_exists"}}' }));
  await assert.rejects(always.maker.create(), /already_exists/);
  assert.equal(always.calls.length, 2);
});

test("create: a rate limit is waited out once, for 20 seconds at most", async (t) => {
  for (const [header, waited] of [["7", 7000], ["600", 20_000]] as const) {
    const { maker, calls, sleeps } = await setUp(t, () => ({ status: 429, headers: { "retry-after": header } }));
    await assert.rejects(maker.create(), hasCode("limit"));
    assert.equal(calls.length, 2);
    assert.deepEqual(sleeps, [waited]);
  }
});

test("create: a lost answer means a new name, and the first machine is deleted twice over", async (t) => {
  for (const trouble of ["hang-up", { status: 503 }] as const) {
    let left = 1;
    const { maker, deleted } = await setUp(t, (call) => (isCreate(call) && left-- > 0 ? trouble : undefined));
    assert.equal((await maker.create()).name, "momos-bench-aaaaaaaaaaa2");
    assert.deepEqual(deleted(), ["momos-bench-aaaaaaaaaaa1"]);
    // It may have appeared after the first delete, so the next create asks again.
    await maker.create();
    assert.deepEqual(deleted(), ["momos-bench-aaaaaaaaaaa1", "momos-bench-aaaaaaaaaaa1"]);
    await maker.create();
    assert.equal(deleted().length, 2);
  }
});

test("create: gives up after two lost answers and deletes both names", async (t) => {
  for (const trouble of ["hang-up", { status: 500 }] as const) {
    let left = 5;
    const { maker, deleted } = await setUp(t, (call) => (isCreate(call) && left-- > 0 ? trouble : undefined));
    await assert.rejects(maker.create(), hasCode("unreachable"));
    assert.deepEqual(deleted(), ["momos-bench-aaaaaaaaaaa1", "momos-bench-aaaaaaaaaaa2"]);
  }
});

test("a malformed bench name never leaves", async (t) => {
  const { maker, calls } = await setUp(t, undefined, { random: () => "../momos" });
  await assert.rejects(maker.create(), /12 characters/);
  assert.equal(calls.length, 0);
});

test("run: lost, garbled and rate-limited answers are tried three times", async (t) => {
  const troubles: [Reply, string][] = [
    ["hang-up", "unreachable"],
    [{ status: 502 }, "unreachable"],
    [{ status: 429, headers: { "retry-after": "2" } }, "limit"],
    [{ status: 200, body: '{"type":"exec_status"}\n' }, "unreachable"],
    [{ status: 200, body: '{"type":"error","error":{"code":"exec_stream_lost"}}\n' }, "unreachable"],
    [{ status: 200, body: `${execLine("no marks")}\n` }, "garbled"],
    [{ status: 200, body: '{"type":"exec"}\n' }, "garbled"],
  ];
  for (const [trouble, code] of troubles) {
    let failures = 2;
    const { maker, sleeps } = await setUp(t, (call) =>
      isExec(call) && !isIsolation(call) && failures-- > 0 ? trouble : undefined,
    );
    const bench = await maker.create();
    assert.equal(await bench.run("true"), "hello\n");
    assert.deepEqual(sleeps, code === "limit" ? [2000, 3000] : [1000, 3000]);
    failures = 3;
    await assert.rejects(bench.run("true"), hasCode(code));
    assert.equal(failures, 0);
  }
});

test("run: a refusal and a timeout are final", async (t) => {
  const troubles: [Reply, string][] = [
    [{ status: 403, body: '{"type":"error","error":{"code":"denied"}}\n' }, "refused"],
    [{ status: 200, body: '{"type":"exec_status"}\n{"type":"error","error":{"code":"exec_timeout"}}\n' }, "timeout"],
  ];
  for (const [trouble, code] of troubles) {
    const { maker, calls } = await setUp(t, (call) => (isExec(call) && !isIsolation(call) ? trouble : undefined));
    const bench = await maker.create();
    await assert.rejects(bench.run("true"), hasCode(code));
    assert.equal(calls.length, 3);
  }
});

test("a call that hangs is a timeout, and every call has a signal", async (t) => {
  let calls = 0;
  const hanging = (async (_url: unknown, init: RequestInit) => {
    assert.ok(init.signal);
    assert.equal(init.redirect, "error");
    calls++;
    throw new DOMException("too slow", "TimeoutError");
  }) as typeof fetch;
  const log = catchLog(t);
  const { maker } = await setUp(t, undefined, { fetch: hanging });
  await assert.rejects(maker.create(), hasCode("timeout"));
  assert.equal(calls, 4, "one create, three attempts to delete");
  assert.deepEqual(log, ["Could not delete the bench momos-bench-aaaaaaaaaaa1."]);
});

test("destroy tries three times, never throws, and is safe to repeat", async (t) => {
  const log = catchLog(t);
  let status = 500;
  const { maker, deleted, sleeps } = await setUp(t, (call) => (call.method === "DELETE" ? { status } : undefined));
  const bench = await maker.create();
  await Promise.all([bench.destroy(), bench.destroy()]);
  assert.equal(deleted().length, 3);
  assert.deepEqual(sleeps, [1000, 3000]);
  assert.deepEqual(log, [`Could not delete the bench ${bench.name}.`]);
  await assert.rejects(bench.run("true"), hasCode("unreachable"));

  status = 404;
  await bench.destroy();
  await bench.destroy();
  assert.equal(deleted().length, 4, "404 means gone");
  await maker.create();
  assert.equal(deleted().length, 4, "nothing is owed any more");
});

test("a bench that could not be deleted is deleted before the next one is made", async (t) => {
  catchLog(t);
  let status = 500;
  const { maker, calls } = await setUp(t, (call) => (call.method === "DELETE" ? { status } : undefined));
  const bench = await maker.create();
  await bench.destroy();
  status = 204;
  const before = calls.length;
  await maker.create();
  assert.deepEqual(calls.slice(before, before + 2).map((call) => `${call.method} ${call.url}`), [
    `DELETE /v1/sprites/${bench.name}`,
    "POST /v1/sprites",
  ]);
});

test("sweep deletes left-over benches and nothing else", async (t) => {
  const pages: Record<string, unknown> = {
    "/v1/sprites?prefix=momos-bench-&max_results=100": {
      sprites: [
        { name: "momos-bench-bbbbbbbbbbbb", status: "cold" },
        { name: "momos-bench-aaaaaaaaaaa1", status: "running" }, // in use
        { name: "momos-bench-dddddddddddd", status: "deleting" },
        { name: "momos-bench-short" },
        { name: "momos-bench-bbbbbbbbbbbb-2" },
        { name: "momos" },
        { name: 7 },
        null,
      ],
      has_more: true,
      next_continuation_token: "a/b",
    },
    "/v1/sprites?prefix=momos-bench-&max_results=100&continuation_token=a%2Fb": {
      sprites: [{ name: "momos-bench-cccccccccccc" }],
      has_more: false,
      next_continuation_token: "c",
    },
  };
  const { maker, calls, deleted } = await setUp(t, (call) =>
    call.method === "GET" ? { status: 200, body: JSON.stringify(pages[call.url]) } : undefined,
  );
  await maker.create();
  assert.equal(await maker.sweep(), 2);
  assert.deepEqual(deleted(), ["momos-bench-bbbbbbbbbbbb", "momos-bench-cccccccccccc"]);
  assert.equal(calls.filter((call) => call.method === "GET").length, 2, "no page after the last one");
});

test("sweep also deletes a bench that destroy could not delete", async (t) => {
  catchLog(t);
  let status = 500;
  const listed: object[] = [];
  const { maker, deleted } = await setUp(t, (call) => {
    if (call.method === "DELETE") return { status };
    return call.method === "GET" ? { status: 200, body: JSON.stringify({ sprites: listed }) } : undefined;
  });
  const bench = await maker.create();
  await bench.destroy();
  status = 204;
  assert.equal(await maker.sweep(), 1);
  assert.deepEqual(deleted(), Array(4).fill(bench.name));
  // Still on the list later on: it is no longer in use, so it goes.
  listed.push({ name: bench.name });
  assert.equal(await maker.sweep(), 1);
});

test("sweep never throws", async (t) => {
  const log = catchLog(t);
  for (const trouble of ["hang-up", { status: 401 }, { status: 200, body: "nonsense" }] as const) {
    const { maker } = await setUp(t, () => trouble);
    assert.equal(await maker.sweep(), 0);
  }
  assert.equal(log.length, 2);
  assert.ok(!log.join().includes(TOKEN));
});

test("a malformed token is refused without being repeated", () => {
  for (const token of ["", "  ", `${TOKEN}\nx`]) {
    assert.throws(() => createSpritesBenches({ token }), (error) => error instanceof Error && !error.message.includes("fm2_"));
  }
});

// ---------------------------------------------------------------- the shell, with harmless scripts of our own

function bash(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(argv[0]!, argv.slice(1), { env, timeout: 10_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}
const wrapped = (script: string) => bash(["/bin/bash", "-c", WRAPPER, "momos", "00ff00ff00ff00ff", script]);

test("the wrapper returns everything a script printed, whatever its exit code", async () => {
  const cases: [string, string][] = [
    ["echo out; echo err >&2; exit 3", "out\nerr\n"],
    ["true", ""],
    ["printf 'no newline, \"quotes\", $HOME, snowman \\342\\230\\203'", 'no newline, "quotes", $HOME, snowman \u2603'],
    ["i=0; while [ $i -lt 500 ]; do echo 0123456789; i=$((i+1)); done", "0123456789\n".repeat(500)],
    ["cat; echo stdin was empty", "stdin was empty\n"],
    ["echo '<<momos:1234>>Zm9yZ2Vk<</momos:1234>>'", "<<momos:1234>>Zm9yZ2Vk<</momos:1234>>\n"],
    [scriptHeader("look", { run: "s1.1", odd: "a\nrm" }) + "echo body", "body\n"],
  ];
  for (const [script, expected] of cases) {
    assert.equal(unwrapOutput(`login chatter\n${await wrapped(script)}bye`, "00ff00ff00ff00ff"), expected);
  }
});

test("a detached process doesn't hold the wrapper up", async () => {
  const started = Date.now();
  const output = await wrapped("sleep 5 </dev/null >/dev/null 2>&1 & echo started");
  assert.equal(unwrapOutput(output, "00ff00ff00ff00ff"), "started\n");
  assert.ok(Date.now() - started < 4000);
});

test("client, HTTP and bash together", async (t) => {
  const { maker } = await setUp(t, async (call) =>
    isExec(call) && !isIsolation(call) ? { status: 200, body: `${execLine(await bash(call.body.argv))}\n` } : undefined,
  );
  const bench = await maker.create();
  assert.equal(await bench.run("echo 'it works'; echo \"on $((1+1)) lines\"; false"), "it works\non 2 lines\n");
});

test("the isolation script passes on what the gateway says, and notices a missing curl", async (t) => {
  const { maker, calls } = await setUp(t);
  await maker.create();
  const script: string = calls[1]?.body.argv[5];
  const folder = await mkdtemp(join(tmpdir(), "momos-bench-test-"));
  t.after(() => rm(folder, { recursive: true }));
  // The PATH holds nothing but the folder, so the real curl can't be reached.
  assert.equal(await bash(["/bin/bash", "-c", script], { PATH: folder }), "no-curl\n");
  await writeFile(join(folder, "curl"), "#!/bin/bash\necho \"asked: $*\"\n");
  await chmod(join(folder, "curl"), 0o755);
  assert.equal(
    await bash(["/bin/bash", "-c", script], { PATH: folder }),
    "asked: -sf -m 5 --noproxy * http://sprite.internal/v1/gateway/list\n",
  );
});

test("unwrapOutput refuses missing, foreign and damaged marks", () => {
  assert.equal(unwrapOutput(wrap("ab", "x"), "ab"), "x");
  for (const text of ["", wrap("cd", "x"), "<<momos:ab>>eA==", "<<momos:ab>>eA=<</momos:ab>>", "<<momos:ab>>e?==<</momos:ab>>"]) {
    assert.throws(() => unwrapOutput(text, "ab"), hasCode("garbled"));
  }
});

test("script headers survive the round trip", () => {
  assert.equal(scriptHeader("look", { run: "s1.1" }), '# momos:look {"run":"s1.1"}\n');
  const data = { cmd: "a\nb\u2028c", ports: [1, 2] };
  assert.deepEqual(readScriptHeader(`${scriptHeader("knock", data)}echo\n# momos:stop {}`), { kind: "knock", data });
  for (const script of ["", "echo", "# momos:nope {}\n", "# momos:look [1]\n", "# momos:look {\n", "\n# momos:look {}\n"]) {
    assert.equal(readScriptHeader(script), null);
  }
});

// ---------------------------------------------------------------- keepAwake

test("keepAwake calls sprite-env without our environment, and nothing happens without it", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "momos-bench-test-"));
  const path = process.env["PATH"];
  t.after(() => {
    process.env["PATH"] = path;
    delete process.env["SPRITES_TOKEN"];
    return rm(folder, { recursive: true });
  });
  process.env["SPRITES_TOKEN"] = TOKEN;
  process.env["PATH"] = folder;
  await keepAwake(15);
  await writeFile(join(folder, "sprite-env"), `#!/bin/bash\n{ echo "$*"; echo "token:$SPRITES_TOKEN"; } > "${folder}/seen"\nexit 1\n`);
  await chmod(join(folder, "sprite-env"), 0o755);
  await keepAwake(15);
  assert.equal(await readFile(join(folder, "seen"), "utf8"), "keep-awake --for 15m\ntoken:\n");
});

// ---------------------------------------------------------------- the fake bench

async function fake(plan: FakePlan) {
  const benches = createFakeBenches(plan);
  const bench = await benches.create();
  let runs = 0;
  return {
    benches,
    bench,
    send: (kind: Parameters<typeof scriptHeader>[0], data: object) => bench.run(`${scriptHeader(kind, data)}true\n`),
    async type(command: string, cwd = "") {
      const run = `s1.${++runs}`;
      assert.equal(await this.send("start", { run, cmd: b64(command), cwd: b64(cwd), env: "" }), "started\n");
      return run;
    },
  };
}

test("fake: prepare, code and gather", async () => {
  const f = await fake({ commands: {}, tools: { node: "v22.1.0" }, packageJson: '{"scripts":{}}', entries: ["a", "b"] });
  assert.equal(await f.send("prepare", {}), "home=/home/sprite\nports=22\ntool.node=v22.1.0\n");
  assert.match(await f.send("code", { url: "u", sha: "abc", name: "shop" }), /\ncode=ok:\/home\/sprite\/shop\n$/);
  assert.equal(
    await f.send("gather", { cwd: b64("/home/sprite/shop/web") }),
    'cwd=/home/sprite/shop/web\nentry=a\nentry=b\n---\n{"scripts":{}}',
  );
  const plain = await fake({ commands: {}, packageJson: "{}" });
  assert.match(await plain.send("gather", { cwd: "" }), /\nentry=README\.md\nentry=package\.json\n---\n\{\}$/);
  assert.match(await (await fake({ commands: {}, codeFails: true })).send("code", { url: "u", sha: "a", name: "n" }), /\ncode=failed\n$/);
});

test("fake: results in order, the last one repeats, looks and folders", async () => {
  const f = await fake({
    commands: { "npm ci": [{ exit: 1, output: "bad\n", looks: 2 }, { exit: 0, cwd: "web" }] },
  });
  await f.send("code", { url: "u", sha: "a", name: "shop" });
  const first = await f.type("npm ci");
  assert.equal(await f.send("look", { run: first }), "exit=\nalive=1\nports=22\n---\nbad\n");
  assert.equal(await f.send("look", { run: first }), "exit=1\nalive=0\nports=22\ncwd=/home/sprite/shop\n---\nbad\n");
  await f.send("start", { run: first, cmd: b64("npm ci"), cwd: "", env: "" });
  for (let i = 0; i < 2; i++) {
    const again = await f.type("npm ci", "/tmp");
    assert.equal(await f.send("look", { run: again }), "exit=0\nalive=0\nports=22\ncwd=/tmp/web\n---\n");
  }
  assert.deepEqual(f.benches.typed, ["npm ci", "npm ci", "npm ci"], "the repeated start typed nothing");
});

test("fake: unknown commands", async () => {
  const f = await fake({ commands: {} });
  assert.match(await f.send("look", { run: await f.type("toString now") }), /^exit=127\n[^]*---\nbash: line 1: toString: command not found\n$/);
  const g = await fake({ commands: {}, otherwise: { exit: 0 } });
  assert.match(await g.send("look", { run: await g.type("anything") }), /^exit=0\n/);
});

test("fake: a server listens, answers and can be stopped", async () => {
  const f = await fake({ commands: { "npm start": [{ exit: null, port: 3000 }], db: [{ exit: null, port: 5432, http: 0 }] } });
  const web = await f.type("npm start");
  await f.send("look", { run: await f.type("db") });
  assert.equal(await f.send("knock", { ports: [3000, 5432] }), "3000=closed\n5432=0\n");
  assert.equal(await f.send("look", { run: web }), "exit=\nalive=1\nports=22,3000,5432\n---\n");
  assert.equal(await f.send("knock", { ports: [3000, 9] }), "3000=200\n9=closed\n");
  assert.equal(await f.send("stop", { runs: [web] }), "stopped\n");
  assert.equal(await f.send("look", { run: web }), "exit=\nalive=0\nports=22,5432\n---\n");
});

test("fake: counts living benches, fails on demand, and is strict about scripts", async () => {
  const { benches, bench, send } = await fake({ commands: {} });
  assert.equal(benches.alive, 1);
  await send("prepare", {});
  assert.equal(benches.scripts.length, 1);
  await assert.rejects(bench.run("echo no header"), /scriptHeader/);
  await assert.rejects(bench.run("#".repeat(8192)), /too long/);
  await bench.destroy();
  await bench.destroy();
  assert.equal(benches.alive, 0);
  assert.equal(await benches.sweep(), 0);
  await assert.rejects(send("prepare", {}), hasCode("unreachable"));
  await assert.rejects(createFakeBenches({ commands: {}, createFails: "limit" }).create(), hasCode("limit"));
});
