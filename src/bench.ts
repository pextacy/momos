// The trial machine. One function matters: run a short script, return what it printed.
//
// UNTESTED: nothing in this file has ever talked to a real Sprite. It was written from the public
// docs of the Sprites API (version 2026-12-01) and tested against a fake HTTP server.
// Check first on a real one: does a process started with `setsid` outlive the exec that started it?
// The whole trial depends on that. Then: the `exec` line of the answer, the limit of 8192 bytes
// for one argument, whether the small token may create a Sprite with this `config`, and what the
// gateway list looks like from a bench: if it isn't what the docs describe, every create fails.

import { execFile } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { homedir } from "node:os";
import { posix } from "node:path";
import type { Bench, BenchErrorCode, BenchMaker, FakePlan, FakeResult, RunOptions } from "./types.ts";

export class BenchError extends Error {
  code: BenchErrorCode;
  constructor(code: BenchErrorCode, message: string) {
    super(message);
    this.name = "BenchError";
    this.code = code;
  }
}

// ---------------------------------------------------------------- the script protocol

const KINDS = ["prepare", "code", "start", "look", "knock", "gather", "stop"] as const;
export type ScriptKind = (typeof KINDS)[number];

/** The first line of every script. For bash a comment; the fake bench reads it. */
export function scriptHeader(kind: ScriptKind, data: object): string {
  // JSON.stringify escapes line breaks, so nothing in data can leave the comment.
  return `# momos:${kind} ${JSON.stringify(data)}\n`;
}

export function readScriptHeader(script: string): { kind: ScriptKind; data: Record<string, unknown> } | null {
  const match = /^# momos:([a-z]+) (\{[^\n]*\})(?:\n|$)/.exec(script);
  const kind = KINDS.find((known) => known === match?.[1]);
  const data = asRecord(parseJson(match?.[2] ?? ""));
  return kind && data ? { kind, data } : null;
}

/**
 * Bash source, called as: bash -c WRAPPER momos <nonce> <script>.
 * Prints the script's whole output in base64 between two marks. The nonce is new for every run,
 * so neither a repo nor the machine's own chatter can be mistaken for an answer.
 */
export const WRAPPER: string =
  'o=$(bash -c "$2" 2>&1 </dev/null | base64 | tr -d "\\n"); ' +
  'printf "\\n<<momos:%s>>%s<</momos:%s>>\\n" "$1" "$o" "$1"';

export function unwrapOutput(stdout: string, nonce: string): string {
  const open = `<<momos:${nonce}>>`;
  const close = `<</momos:${nonce}>>`;
  const end = stdout.lastIndexOf(close);
  const start = end < 0 ? -1 : stdout.lastIndexOf(open, end);
  if (start < 0) throw new BenchError("garbled", "The marks around the output were missing.");
  const body = stdout.slice(start + open.length, end).replace(/\s+/g, "");
  if (body.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body)) {
    throw new BenchError("garbled", "The output between the marks was damaged.");
  }
  return Buffer.from(body, "base64").toString("utf8");
}

/** One argument of an exec may have up to 8192 bytes. A longer script is a bug here, not bad luck. */
const SCRIPT_BYTES = 8192;

function assertScript(script: string): void {
  const bytes = Buffer.byteLength(script);
  if (bytes >= SCRIPT_BYTES) throw new Error(`Script too long: ${bytes} bytes, the limit is below ${SCRIPT_BYTES}.`);
}

// ---------------------------------------------------------------- Sprites

export type SpritesOptions = {
  token: string;
  api?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** The 12 characters [a-z0-9] after "momos-bench-". */
  random?: () => string;
};

const PREFIX = "momos-bench-";
const BENCH_NAME = /^momos-bench-[a-z0-9]{12}$/;
const CREATE_MS = 120_000;
const SMALL_CALL_MS = 30_000;
/** Waits before the second and the third attempt. */
const RETRY_WAITS = [1000, 3000];

/**
 * The machine. No env. No labels either: the docs say that labeling a new Sprite needs `org_admin`,
 * which the small token doesn't have, and a connector policy or a grant could match one.
 */
const MACHINE = {
  config: { max_cpus: 2, max_ram_gb: 4, max_disk_gb: 20, ephemeral_disk: true, idle_timeout_ms: 300_000 },
};

/** Asks, from the bench, which connectors it can use. An HTTP error prints nothing (-f). */
const ISOLATION_SCRIPT = `command -v curl >/dev/null 2>&1 || { echo no-curl; exit; }
curl -sf -m 5 --noproxy '*' http://sprite.internal/v1/gateway/list
`;

type Answer = { status: number; retryAfter: string | null; text: string };

export function createSpritesBenches(options: SpritesOptions): BenchMaker {
  const token = options.token.trim();
  // fetch would put a malformed header value, so the token, into its error message.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Error("The Sprites token is empty or has characters that can't be in one.");
  const api = (options.api ?? "https://api.sprites.dev").replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? randomSuffix;

  /** Benches in use: sweep leaves them alone. */
  const inUse = new Set<string>();
  /** Benches that may still exist although we tried to delete them. The next create tries again. */
  const owed = new Set<string>();

  /** Error messages carry no address, header or body: they end up in the log. */
  async function call(method: string, path: string, timeoutMs: number, body?: object): Promise<Answer> {
    try {
      const response = await doFetch(api + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Sprites-Api-Version": "2026-12-01",
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { status: response.status, retryAfter: response.headers.get("retry-after"), text: await response.text() };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new BenchError("timeout", `Sprites did not answer a ${method} within ${timeoutMs} ms.`);
      }
      throw new BenchError("unreachable", `The connection to Sprites failed on a ${method}.`);
    }
  }

  /** True when the machine is gone. Never throws. */
  async function remove(name: string, attempts = 3): Promise<boolean> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await sleep(RETRY_WAITS[attempt - 1] ?? 3000);
      try {
        const { status } = await call("DELETE", `/v1/sprites/${encodeURIComponent(name)}`, SMALL_CALL_MS);
        if ((status >= 200 && status < 300) || status === 404) return true;
      } catch {
        // Try again.
      }
    }
    return false;
  }

  async function discard(name: string): Promise<boolean> {
    const gone = await remove(name);
    if (gone) {
      owed.delete(name);
    } else {
      owed.add(name);
      console.error(`Could not delete the bench ${name}.`);
    }
    return gone;
  }

  async function payOwed(): Promise<number> {
    let gone = 0;
    for (const name of [...owed]) {
      if (await remove(name, 1)) {
        owed.delete(name);
        gone++;
      }
    }
    return gone;
  }

  async function runOnce(name: string, script: string, timeoutMs: number): Promise<string> {
    const nonce = randomBytes(8).toString("hex");
    const answer = await call("POST", `/v1/sprites/${encodeURIComponent(name)}/exec`, timeoutMs + 10_000, {
      argv: ["/bin/bash", "-c", WRAPPER, "momos", nonce, script],
      timeout_ms: timeoutMs,
      max_output_bytes: 262_144,
      stream: false,
    });
    if (answer.status !== 200) throw refusal("exec", answer);

    // One JSON object per line. The last "exec" or "error" line decides.
    let last: Record<string, unknown> | null = null;
    for (const line of answer.text.split("\n")) {
      const event = asRecord(parseJson(line));
      if (event?.["type"] === "exec" || event?.["type"] === "error") last = event;
    }
    if (!last) throw new BenchError("unreachable", "The answer to the exec ended too early.");
    if (last["type"] === "error") {
      const code = errorCode(last);
      if (code === "exec_timeout") throw new BenchError("timeout", `The script took longer than ${timeoutMs} ms.`);
      throw new BenchError("unreachable", `The exec failed${code ? ` (${code})` : ""}.`);
    }
    const stdout = last["stdout"];
    return unwrapOutput(typeof stdout === "string" ? stdout : "", nonce);
  }

  function openBench(name: string): Bench {
    let closed = false;
    let closing: Promise<void> | null = null;

    async function run(script: string, runOptions?: RunOptions): Promise<string> {
      assertScript(script);
      const wanted = Math.round(runOptions?.timeoutMs ?? 30_000);
      const timeoutMs = Math.min(120_000, Math.max(1, Number.isFinite(wanted) ? wanted : 30_000));
      for (let attempt = 0; ; attempt++) {
        if (closed) throw new BenchError("unreachable", "This bench is gone.");
        try {
          return await runOnce(name, script, timeoutMs);
        } catch (error) {
          const wait = RETRY_WAITS[attempt];
          const again =
            error instanceof BenchError &&
            (error.code === "unreachable" || error.code === "garbled" || error instanceof RateLimited);
          if (!again || wait === undefined) throw error;
          await sleep(error instanceof RateLimited ? Math.max(wait, error.waitMs) : wait);
        }
      }
    }

    function destroy(): Promise<void> {
      closed = true;
      closing ??= discard(name).then((gone) => {
        inUse.delete(name);
        // A second call may try again.
        if (!gone) closing = null;
      });
      return closing;
    }

    return { name, run, destroy };
  }

  function newName(): string {
    const name = PREFIX + random();
    if (!BENCH_NAME.test(name)) throw new Error("A bench name needs 12 characters of a-z and 0-9.");
    return name;
  }

  async function makeMachine(): Promise<string> {
    let nameTaken = false;
    let rateLimited = false;
    let lost = false;
    for (;;) {
      const name = newName();
      let answer: Answer;
      try {
        answer = await call("POST", "/v1/sprites", CREATE_MS, { name, ...MACHINE });
      } catch (error) {
        // The machine may exist, or may still appear after this delete, so it stays on the list.
        await discard(name);
        owed.add(name);
        if (lost || !(error instanceof BenchError) || error.code !== "unreachable") throw error;
        lost = true;
        continue;
      }
      if (answer.status >= 200 && answer.status < 300) {
        // The docs say that a create may answer 200 even when it failed. Then its last line is an error.
        const last = lastRecord(answer.text);
        if (last?.["type"] !== "error") return name;
        const code = errorCode(last);
        await discard(name);
        throw new BenchError(/limit/.test(code ?? "") ? "limit" : "unreachable", `Sprites could not create the bench${code ? ` (${code})` : ""}.`);
      }

      const problem = refusal("create", answer);
      if (answer.status === 409 && !nameTaken) {
        nameTaken = true;
      } else if (problem instanceof RateLimited && !rateLimited) {
        rateLimited = true;
        await sleep(problem.waitMs);
      } else if (answer.status >= 500) {
        await discard(name);
        owed.add(name);
        if (lost) throw problem;
        lost = true;
      } else {
        throw problem;
      }
    }
  }

  /** Returns only when the gateway said clearly that this bench has no connector. */
  async function assertIsolated(bench: Bench): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const seen = (await bench.run(ISOLATION_SCRIPT, { timeoutMs: 15_000 })).trim();
      if (seen === "no-curl") {
        throw new BenchError("unreachable", "The bench has no curl, so its isolation can't be checked.");
      }
      const connectors = readConnectors(seen);
      if (connectors === "none") return;
      if (connectors === "some") {
        throw new BenchError("not-isolated", "The bench can see a connector. Fix the connector's access policy.");
      }
      const wait = RETRY_WAITS[attempt];
      if (wait === undefined) {
        throw new BenchError("unreachable", "The gateway gave no clear list of connectors, so the bench's isolation can't be checked.");
      }
      await sleep(wait);
    }
  }

  async function create(): Promise<Bench> {
    // A forgotten machine holds one of the three places of the free plan.
    await payOwed();
    const name = await makeMachine();
    inUse.add(name);
    const bench = openBench(name);
    try {
      await assertIsolated(bench);
      return bench;
    } catch (error) {
      await bench.destroy();
      throw error;
    }
  }

  async function sweep(): Promise<number> {
    let count = 0;
    try {
      count += await payOwed();
      const found = new Set<string>();
      let next = "";
      for (let page = 0; page < 10; page++) {
        const more = next ? `&continuation_token=${encodeURIComponent(next)}` : "";
        const answer = await call("GET", `/v1/sprites?prefix=${PREFIX}&max_results=100${more}`, SMALL_CALL_MS);
        if (answer.status !== 200) {
          console.error(`Could not list left-over benches (HTTP ${answer.status}).`);
          break;
        }
        const list = asRecord(parseJson(answer.text));
        const sprites = Array.isArray(list?.["sprites"]) ? list["sprites"] : [];
        for (const item of sprites) {
          const sprite = asRecord(item);
          const name = sprite?.["name"];
          // The API filters by prefix, but it is this test that keeps every other Sprite safe.
          if (typeof name !== "string" || !BENCH_NAME.test(name)) continue;
          if (!inUse.has(name) && sprite?.["status"] !== "deleting") found.add(name);
        }
        const token = list?.["next_continuation_token"];
        if (list?.["has_more"] !== true || typeof token !== "string" || !token || token === next) break;
        next = token;
      }
      for (const name of found) if (await discard(name)) count++;
    } catch {
      console.error("Could not list left-over benches.");
    }
    return count;
  }

  return { create, sweep };
}

/** A 429. Its own class only to carry the wait. */
class RateLimited extends BenchError {
  waitMs: number;
  constructor(message: string, waitMs: number) {
    super("limit", message);
    this.waitMs = waitMs;
  }
}

/** Turns an HTTP status that isn't success into an error. */
function refusal(what: string, answer: Answer): BenchError {
  const { status, text } = answer;
  const body = lastRecord(text);
  const code = body ? errorCode(body) : null;
  const message = `Sprites answered ${status} to the ${what}${code ? ` (${code})` : ""}.`;
  if (status === 401 || status === 403) return new BenchError("refused", message);
  if (status === 402) return new BenchError("limit", message);
  if (status === 429) return new RateLimited(message, retryAfterMs(answer.retryAfter));
  return new BenchError("unreachable", message);
}

/** Some answers are NDJSON, the others are one document. The last line that parses will do. */
function lastRecord(text: string): Record<string, unknown> | null {
  return asRecord(parseJson(text)) ?? text.split("\n").map((line) => asRecord(parseJson(line))).findLast((x) => x) ?? null;
}

/** Error bodies come in several shapes. Only something that looks like a code gets out of here. */
function errorCode(body: Record<string, unknown>): string | null {
  const inner = asRecord(body["error"]);
  for (const value of [inner?.["code"], body["code"], body["error"]]) {
    if (typeof value === "string" && /^[a-z][a-z0-9_-]{0,63}$/i.test(value)) return value;
  }
  return null;
}

/** Retry-After in seconds or as a date; 5 seconds without one, never more than 20. */
function retryAfterMs(header: string | null): number {
  const text = header?.trim() ?? "";
  const ms = /^\d+$/.test(text) ? Number(text) * 1000 : Date.parse(text) - Date.now();
  return Math.min(20_000, Math.max(0, Number.isFinite(ms) ? ms : 5000));
}

/**
 * Reads the gateway's list. The docs name three parts: connections, restricted and available.
 * Whatever isn't recognizably that list is "unclear", and an unclear bench is not used.
 */
function readConnectors(text: string): "none" | "some" | "unclear" {
  const list = asRecord(parseJson(text));
  if (!list) return "unclear";
  const connections = list["connections"];
  if (Array.isArray(connections)) return connections.length > 0 ? "some" : "none";
  // The full schema isn't documented: an empty part may be left out, if the others are there.
  const left = connections === undefined || connections === null;
  return left && (Array.isArray(list["restricted"]) || Array.isArray(list["available"])) ? "none" : "unclear";
}

function randomSuffix(): string {
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 12 }, () => letters[randomInt(letters.length)]).join("");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

// ---------------------------------------------------------------- the judge's own machine

/**
 * Asks the Sprite this server runs on not to fall asleep during a trial. Best effort: anywhere
 * else the command doesn't exist, and that is fine. The child gets PATH and HOME, not the token.
 */
export function keepAwake(minutes: number): Promise<void> {
  const n = Number.isFinite(minutes) ? Math.min(60, Math.max(1, Math.ceil(minutes))) : 15;
  return new Promise((resolve) => {
    try {
      execFile(
        "sprite-env",
        ["keep-awake", "--for", `${n}m`],
        { env: { PATH: process.env["PATH"] ?? "", HOME: homedir() }, timeout: 5000, killSignal: "SIGKILL" },
        () => resolve(),
      );
    } catch {
      resolve();
    }
  });
}

// ---------------------------------------------------------------- the fake

export type FakeBenches = BenchMaker & {
  /** Every command typed, decoded, in order, repairs included. */
  typed: string[];
  /** Benches that were not destroyed. */
  alive: number;
  /** Every script, as it was sent. */
  scripts: string[];
};

type FakeRun = { result: FakeResult; from: string; looked: number; stopped: boolean };

const FAKE_HOME = "/home/sprite";
const FAKE_TOOLS: Record<string, string> = { node: "v22.20.0", npm: "10.9.3", python3: "3.12.3" };
/** Listening before anything is typed. */
const FAKE_PORT = 22;

/** Benches without a machine. They read the header line of a script and answer from the plan. */
export function createFakeBenches(plan: FakePlan): FakeBenches {
  const typed: string[] = [];
  const scripts: string[] = [];
  const open = new Set<string>();
  let made = 0;

  async function create(): Promise<Bench> {
    if (plan.createFails) throw new BenchError(plan.createFails, "The fake bench was told to fail.");
    const name = PREFIX + String(++made).padStart(12, "0");
    open.add(name);
    const answer = fakeMachine(plan, typed);
    return {
      name,
      async run(script) {
        assertScript(script);
        if (!open.has(name)) throw new BenchError("unreachable", "This bench is gone.");
        scripts.push(script);
        return answer(script);
      },
      async destroy() {
        open.delete(name);
      },
    };
  }

  return {
    typed,
    scripts,
    get alive() {
      return open.size;
    },
    create,
    async sweep() {
      return 0;
    },
  };
}

function fakeMachine(plan: FakePlan, typed: string[]): (script: string) => string {
  const runs = new Map<string, FakeRun>();
  const timesTyped = new Map<string, number>();
  let root = FAKE_HOME;

  /** The answer for the next time this command is typed. */
  function next(command: string): FakeResult {
    const results = Object.hasOwn(plan.commands, command) ? (plan.commands[command] ?? []) : [];
    const nth = timesTyped.get(command) ?? 0;
    timesTyped.set(command, nth + 1);
    const word = command.trim().split(/\s+/)[0] ?? "";
    return (
      results[Math.min(nth, results.length - 1)] ??
      plan.otherwise ?? { exit: 127, output: `bash: line 1: ${word}: command not found\n` }
    );
  }

  const ready = (run: FakeRun) => run.looked >= (run.result.looks ?? 1);

  /** Listening ports with what they answer over HTTP. */
  function listening(): Map<number, number> {
    const ports = new Map([[FAKE_PORT, 0]]);
    for (const run of runs.values()) {
      if (run.result.port !== undefined && ready(run) && !run.stopped) ports.set(run.result.port, run.result.http ?? 200);
    }
    return ports;
  }

  function look(id: string): string {
    const run = runs.get(id);
    if (run) run.looked++;
    const exit = run && !run.stopped && ready(run) ? run.result.exit : null;
    const lines = [
      `exit=${exit ?? ""}`,
      `alive=${run && !run.stopped && exit === null ? 1 : 0}`,
      `ports=${[...listening().keys()].join(",")}`,
    ];
    if (run && exit !== null) lines.push(`cwd=${posix.resolve(run.from, run.result.cwd ?? ".")}`);
    const log = Buffer.from(run?.result.output ?? "").subarray(-16_000).toString("utf8");
    return `${lines.join("\n")}\n---\n${log}`;
  }

  return (script) => {
    const header = readScriptHeader(script);
    if (!header) throw new Error("The fake bench only understands scripts that start with scriptHeader().");
    const { kind, data } = header;
    switch (kind) {
      case "prepare": {
        const tools = Object.entries(plan.tools ?? FAKE_TOOLS).map(([tool, version]) => `tool.${tool}=${version}\n`);
        return `home=${FAKE_HOME}\nports=${FAKE_PORT}\n${tools.join("")}`;
      }
      case "code":
        if (plan.codeFails) return "fatal: unable to access the repository\ncode=failed\n";
        root = `${FAKE_HOME}/${field(data, "name")}`;
        return `HEAD is now at ${field(data, "sha").slice(0, 7)}\ncode=ok:${root}\n`;
      case "start": {
        const id = field(data, "run");
        // Like the real script: starting the same run twice is harmless.
        if (!runs.has(id)) {
          const command = decode(field(data, "cmd"));
          typed.push(command);
          runs.set(id, { result: next(command), from: decode(field(data, "cwd")) || root, looked: 0, stopped: false });
        }
        return "started\n";
      }
      case "look":
        return look(field(data, "run"));
      case "knock": {
        const ports = listening();
        return items(data["ports"]).map((port) => `${port}=${ports.get(Number(port)) ?? "closed"}\n`).join("");
      }
      case "gather": {
        const names = plan.entries ?? (plan.packageJson === undefined ? ["README.md"] : ["README.md", "package.json"]);
        const entries = names.slice(0, 200).map((entry) => `entry=${entry}\n`);
        const packageJson = Buffer.from(plan.packageJson ?? "").subarray(0, 60_000).toString("utf8");
        return `cwd=${decode(field(data, "cwd")) || root}\n${entries.join("")}---\n${packageJson}`;
      }
      case "stop":
        for (const id of items(data["runs"])) {
          const run = runs.get(id);
          if (run) run.stopped = true;
        }
        return "stopped\n";
    }
  };
}

/** A missing field is a bug in the caller, so the fake says so. */
function field(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  if (typeof value !== "string") throw new Error(`The script header has no text "${key}".`);
  return value;
}

/** A list, or text with commas or spaces. */
function items(value: unknown): string[] {
  return (Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\s,]+/)).filter(Boolean);
}

function decode(base64: string): string {
  return Buffer.from(base64, "base64").toString("utf8");
}
