// The web server: the page, a small JSON API, and the wiring of everything else.
// Only this file reads process.env, and only in main().

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { isIP } from "node:net";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSpritesBenches, keepAwake } from "./bench.ts";
import { claudeCritic } from "./critic.ts";
import { createDockerBenches } from "./docker.ts";
import { createGithub } from "./github.ts";
import type { GithubReader } from "./github.ts";
import { createJudge } from "./queue.ts";
import type { Judge } from "./queue.ts";
import { readOnly } from "./reading.ts";
import { escapeMarkup, shapesOf, writeShape } from "./share.ts";
import { isId, openStore } from "./store.ts";
import type { ErrorCode, ErrorResponse, HealthResponse, JudgeResponse, Mode, ReadingResponse, Verdict } from "./types.ts";

export type AppOptions = {
  judge: Judge;
  github?: Pick<GithubReader, "source">;
  mode: Mode;
  webDir: string;
  now?: () => number;
};

const MAX_BODY = 2048;
const POSTS_PER_MINUTE = 6;
/** Reading alone needs no machine, so it may be asked more often, and a README is longer than a name. */
const READINGS_PER_MINUTE = 20;
const MAX_README = 200_000;
const MINUTE = 60_000;
const MAX_CLIENTS = 10_000;
const SHUTDOWN_MS = 5_000;

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; " +
    "connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

const HTML = "text/html; charset=utf-8";
const CSS = "text/css; charset=utf-8";
const JAVASCRIPT = "text/javascript; charset=utf-8";

/** Each has a page, a style sheet and a script of its own, all under its name in web/. */
export const PAGES = ["how", "scoring", "sweaters", "read", "docs"] as const;

/** The only addresses that lead to a file. The font names are checked by a pattern instead. */
const FILES = new Map<string, { file: string; type: string }>([
  ["/", { file: "index.html", type: HTML }],
  ["/style.css", { file: "style.css", type: CSS }],
  ["/app.js", { file: "app.js", type: JAVASCRIPT }],
  ["/momos.js", { file: "momos.js", type: JAVASCRIPT }],
  ["/sweater.js", { file: "sweater.js", type: JAVASCRIPT }],
  ["/home.css", { file: "home.css", type: CSS }],
  ["/kit.js", { file: "kit.js", type: JAVASCRIPT }],
  ...PAGES.flatMap((name): [string, { file: string; type: string }][] => [
    [`/${name}`, { file: `${name}.html`, type: HTML }],
    [`/${name}.css`, { file: `${name}.css`, type: CSS }],
    [`/${name}.js`, { file: `${name}.js`, type: JAVASCRIPT }],
  ]),
  ["/terminal.js", { file: "terminal.js", type: JAVASCRIPT }],
  ["/extras.js", { file: "extras.js", type: JAVASCRIPT }],
  ["/icon.svg", { file: "icon.svg", type: "image/svg+xml; charset=utf-8" }],
  ["/manifest.webmanifest", { file: "manifest.webmanifest", type: "application/manifest+json; charset=utf-8" }],
  ["/robots.txt", { file: "robots.txt", type: "text/plain; charset=utf-8" }],
  ["/fonts/OFL.txt", { file: "fonts/OFL.txt", type: "text/plain; charset=utf-8" }],
]);

const STATUS: Record<ErrorCode, number> = {
  "bad-repo": 400,
  "bad-request": 400,
  "not-found": 404,
  "slow-down": 429,
  "daily-limit": 429,
  "queue-full": 429,
  demo: 503,
  internal: 500,
};

/** An answer other than success. Thrown by the handlers, sent in one place. */
class HttpError extends Error {
  status: number;
  code: ErrorCode;
  headers: Record<string, string>;
  constructor(code: ErrorCode, message: string, status = STATUS[code], headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

// ---------------------------------------------------------------- the app

/** Builds the server. It does not listen yet. */
export function createApp(options: AppOptions): Server {
  const { judge, github, mode, webDir } = options;
  const posts = createRateLimit(options.now ?? Date.now);
  const readings = createRateLimit(options.now ?? Date.now, READINGS_PER_MINUTE);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Not decoded and not normalised: "%2e%2e" or "//" simply match nothing.
    const path = (req.url ?? "/").split("?", 1)[0] ?? "/";

    if (path === "/api/judge") {
      requireMethod(req, ["POST"]);
      return sendJson(res, 202, await submit(req));
    }
    if (path === "/api/read") {
      requireMethod(req, ["POST"]);
      return sendJson(res, 200, await read(req));
    }
    if (path === "/api/state") {
      requireMethod(req, ["GET", "HEAD"]);
      return sendJson(res, 200, await judge.state());
    }
    if (path === "/api/health") {
      requireMethod(req, ["GET", "HEAD"]);
      const health: HealthResponse = { ok: true, mode, github: await githubSource() };
      return sendJson(res, 200, health);
    }
    if (path.startsWith("/api/verdicts/")) {
      requireMethod(req, ["GET", "HEAD"]);
      const [id = "", kind, ...rest] = path.slice("/api/verdicts/".length).split("/");
      const verdict = isId(id) && rest.length === 0 ? await judge.get(id) : null;
      if (!verdict) throw new HttpError("not-found", "I don't know that verdict.");
      if (kind === undefined) return sendJson(res, 200, verdict.phase === "done" ? { ...verdict, files: shapesOf(verdict) } : verdict);
      const shape = writeShape(kind, verdict);
      if (!shape) throw new HttpError("not-found", "I have nothing of that kind for this verdict.");
      const body = Buffer.from(shape.text);
      res.writeHead(200, {
        "Content-Type": shape.type,
        "Content-Length": body.length,
        "Cache-Control": "no-cache",
        ...(shape.file ? { "Content-Disposition": `attachment; filename="${shape.file}"` } : {}),
      });
      res.end(body);
      return;
    }
    if (path.startsWith("/v/")) {
      requireMethod(req, ["GET", "HEAD"]);
      // With a slash at the end too: the page reads such an address the same way.
      const id = path.slice("/v/".length).replace(/\/$/, "");
      const verdict = isId(id) ? await judge.get(id).catch(() => null) : null;
      return sendFile(req, res, "index.html", HTML, isId(id) ? 200 : 404, (page) => introduce(page, verdict));
    }
    if (path === "/favicon.ico") {
      requireMethod(req, ["GET", "HEAD"]);
      res.writeHead(204, { "Cache-Control": "no-cache" });
      res.end();
      return;
    }
    const known = FILES.get(path);
    if (known) {
      requireMethod(req, ["GET", "HEAD"]);
      return sendFile(req, res, known.file, known.type);
    }
    const font = /^\/fonts\/([a-z0-9-]{1,100})\.woff2$/.exec(path);
    if (font) {
      requireMethod(req, ["GET", "HEAD"]);
      return sendFile(req, res, `fonts/${font[1]}.woff2`, "font/woff2");
    }
    const knitted = /^\/knitted\/(example-[a-z-]{1,60})\.webp$/.exec(path);
    if (knitted) {
      requireMethod(req, ["GET", "HEAD"]);
      return sendFile(req, res, `knitted/${knitted[1]}.webp`, "image/webp");
    }
    // Somebody mistyped an address in a browser: the page says so, and has a way back.
    const looking = req.method === "GET" && /\btext\/html\b/i.test(req.headers.accept ?? "");
    if (looking && !path.startsWith("/api/")) return sendFile(req, res, "index.html", HTML, 404);
    throw new HttpError("not-found", "There is nothing here.");
  }

  function requireJson(req: IncomingMessage): void {
    if (!fromThisPage(req)) throw new HttpError("bad-request", "That request came from another site.", 403);
    const type = (req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
    if (type !== "application/json") throw new HttpError("bad-request", "Send JSON, please.", 415);
  }

  /** Nothing is typed and nothing is kept. */
  async function read(req: IncomingMessage): Promise<ReadingResponse> {
    requireJson(req);
    // In JSON a character can take six bytes.
    const text = fieldFrom(await readBody(req, MAX_README * 6, "That README is too long for me."), "readme", 'Send {"readme": "# the text"}.');
    if (text.length > MAX_README) throw new HttpError("bad-request", "That README is too long for me.", 413);
    const wait = readings.take(visitor(req) ?? req.socket.remoteAddress ?? "unknown");
    if (wait > 0) {
      throw new HttpError("slow-down", "That was a lot at once. Wait a minute, then ask again.", 429, { "Retry-After": String(wait) });
    }
    return readOnly({ text, now: (options.now ?? Date.now)() });
  }

  async function submit(req: IncomingMessage): Promise<JudgeResponse> {
    requireJson(req);
    const repo = fieldFrom(await readBody(req), "repo", 'Send {"repo": "github.com/owner/name"}.');
    // Only now: what another site's page makes a visitor send must not use up his minute.
    const client = visitor(req);
    const key = client ?? req.socket.remoteAddress ?? "unknown";
    const wait = posts.take(key);
    if (wait > 0) {
      throw new HttpError("slow-down", "That was a lot at once. Wait a minute, then ask again.", 429, { "Retry-After": String(wait) });
    }
    const answer = await judge.submit(repo, client);
    if (!answer.ok) {
      if (answer.code === "bad-repo") posts.giveBack(key); // a typo costs nothing
      throw new HttpError(answer.code, answer.message);
    }
    return { id: answer.id };
  }

  async function githubSource(): Promise<HealthResponse["github"]> {
    if (!github) return "unknown";
    try {
      return await github.source();
    } catch {
      return "unknown";
    }
  }

  async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, type: string, status = 200,
    change: ((text: string) => string) | null = null): Promise<void> {
    let content: Buffer;
    try {
      content = await readFile(join(webDir, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HttpError("not-found", "There is nothing here.");
      throw error;
    }
    if (change) content = Buffer.from(change(content.toString("utf8")));
    const etag = `"${createHash("sha256").update(content).digest("base64url").slice(0, 22)}"`;
    const headers: Record<string, string> = { "Cache-Control": "no-cache", ETag: etag, Vary: "Accept-Encoding" };
    if (status === 200 && sameTag(req.headers["if-none-match"], etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    // Fonts and photos are packed already, and a short file only gets longer.
    if (content.length > 1000 && !type.startsWith("font/") && type !== "image/webp" && takesGzip(req.headers["accept-encoding"])) {
      content = packed(etag, content);
      headers["Content-Encoding"] = "gzip";
    }
    res.writeHead(status, { ...headers, "Content-Type": type, "Content-Length": content.length });
    res.end(content); // Node leaves the body out for HEAD.
  }

  const server = createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((error: unknown) => sendError(req, res, error));
  });
  // Nobody needs longer than this to send 2 kB.
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  return server;
}

// ---------------------------------------------------------------- requests

function requireMethod(req: IncomingMessage, allowed: string[]): void {
  if (allowed.includes(req.method ?? "")) return;
  throw new HttpError("bad-request", "That address doesn't work that way.", 405, { Allow: allowed.join(", ") });
}

/**
 * The visitor's address as Fly.io's proxy gives it, or null without that proxy. X-Forwarded-For is
 * no use: there its last entry is this server's own address, and a visitor can write the first.
 * One household or server usually has a whole /64 of IPv6, so that much counts as one visitor.
 */
function visitor(req: IncomingMessage): string | null {
  const address = String(req.headers["fly-client-ip"] ?? "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
  const kind = isIP(address);
  if (kind !== 6) return kind === 4 ? address : null;
  if (address.includes("%")) return null;
  // URL writes every address in one way: lower case, short, no dots.
  const [head = "", tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const groups = (part: string) => part.split(":").filter((group) => group !== "");
  const [first, last] = [groups(head), groups(tail ?? "")];
  const all = [...first, ...Array<string>(8 - first.length - last.length).fill("0"), ...last];
  return `${all.slice(0, 4).join(":")}::/64`;
}

/**
 * Browsers send Origin with every POST; other programs may leave it out.
 * X-Forwarded-Host counts too, in case the proxy rewrites Host: another site's page
 * can't set that header without a preflight, and this server never answers one.
 */
function fromThisPage(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  const forwarded = req.headers["x-forwarded-host"];
  return [req.headers.host, forwarded].some((host) => {
    if (typeof host !== "string" || host === "") return false;
    try {
      const page = new URL(origin);
      // Through URL as well, so default ports and capitals don't matter.
      return page.host !== "" && page.host === new URL(`${page.protocol}//${host}`).host;
    } catch {
      return false;
    }
  });
}

function readBody(req: IncomingMessage, max = MAX_BODY, complaint = "That is too long for the name of a repo."): Promise<string> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const tooLong = () => fail(new HttpError("bad-request", complaint, 413));
    if (Number(req.headers["content-length"] ?? 0) > max) return tooLong();
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        chunks.length = 0;
        tooLong();
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    const lost = () => fail(new HttpError("bad-request", "The request ended too early."));
    req.on("error", lost);
    req.on("close", lost); // after "end" this changes nothing
  });
}

function fieldFrom(body: string, name: string, usage: string): string {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new HttpError("bad-request", "That is not JSON.");
  }
  const value: unknown = typeof data === "object" && data !== null && Object.hasOwn(data, name) ? (data as Record<string, unknown>)[name] : undefined;
  if (typeof value !== "string") throw new HttpError("bad-request", usage);
  return value;
}

/**
 * Sliding minute per client. `take` returns 0 when the request may pass, else the seconds to wait.
 * `giveBack` undoes the last one that passed.
 * The map is ordered by last use, so when it is full the quietest client is forgotten.
 */
function createRateLimit(now: () => number, limit = POSTS_PER_MINUTE): { take(key: string): number; giveBack(key: string): void } {
  const clients = new Map<string, number[]>();
  const take = (key: string): number => {
    const time = now();
    const recent = (clients.get(key) ?? []).filter((at) => time - at < MINUTE);
    clients.delete(key);
    const wait = recent.length < limit ? 0 : Math.max(1, Math.ceil((recent[0]! + MINUTE - time) / 1000));
    if (wait === 0) recent.push(time);
    if (clients.size >= MAX_CLIENTS) {
      const oldest = clients.keys().next();
      if (!oldest.done) clients.delete(oldest.value);
    }
    clients.set(key, recent);
    return wait;
  };
  return { take, giveBack: (key) => void clients.get(key)?.pop() };
}

// ---------------------------------------------------------------- answers

const takesGzip = (header: string | string[] | undefined): boolean => /(?:^|,)\s*gzip\s*(?:,|$|;\s*q=(?!0(?:\.0*)?\s*(?:,|$)))/i.test(String(header ?? ""));

/** The page's files packed once. Pages of verdicts are many, so the oldest goes first. */
const packs = new Map<string, Buffer>();
function packed(etag: string, content: Buffer): Buffer {
  const found = packs.get(etag);
  if (found) return found;
  const pack = gzipSync(content);
  packs.set(etag, pack);
  for (const key of packs.keys()) {
    if (packs.size <= 50) break;
    packs.delete(key);
  }
  return pack;
}

/** Puts the verdict into the page's head, for the preview where the link is posted. Not for search engines. */
function introduce(page: string, verdict: Verdict | null): string {
  const lines = ['<meta name="robots" content="noindex">'];
  if (verdict) {
    const over = verdict.phase === "done";
    const title = escapeMarkup(over ? `${verdict.words.chest.join(" ")}: ${verdict.repo}` : `Momos and ${verdict.repo}`);
    const about = escapeMarkup(over ? `${verdict.words.headline} ${verdict.words.summary}`.slice(0, 280) : "Does this README work on a computer that isn't yours?");
    lines.push(
      `<meta property="og:site_name" content="Momos">`, `<meta property="og:type" content="website">`, `<meta name="twitter:card" content="summary">`,
      `<meta property="og:title" content="${title}">`, `<meta property="og:description" content="${about}">`,
    );
  }
  return page.replace("</head>", () => `  ${lines.join("\n  ")}\n</head>`);
}

function sameTag(header: string | undefined, etag: string): boolean {
  return (header ?? "").split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
}

function sendJson(res: ServerResponse, status: number, data: object, headers: Record<string, string> = {}): void {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

function sendError(req: IncomingMessage, res: ServerResponse, error: unknown): void {
  if (!(error instanceof HttpError)) console.error(`momos: ${describe(error)}`);
  if (res.headersSent || res.destroyed) {
    res.destroy();
    return;
  }
  const known = error instanceof HttpError ? error : new HttpError("internal", "Something broke on my side.");
  const body: ErrorResponse = { error: { code: known.code, message: known.message } };
  const headers = { ...known.headers };
  if (!req.complete) {
    // Part of the body is still on its way: throw it away and don't reuse the connection.
    headers["Connection"] = "close";
    req.resume();
  }
  sendJson(res, known.status, body, headers);
}

/** Name and message on one line, without control characters. Never an address of a visitor. */
function describe(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").slice(0, 500);
}

// ---------------------------------------------------------------- starting it

export type Settings = {
  mode: Mode;
  /** Null in demo mode, even when one is set. */
  token: string | null;
  /** The Docker context for trials without Sprites. Null with a token, and in demo mode. */
  docker: string | null;
  /** Pays for Claude's opinion on a project. Null: he goes without. */
  claudeKey: string | null;
  daily: number;
  dataDir: string;
  port: number;
  host: string;
};

/** Reads the environment variables. Pure; throws an Error with a plain sentence for a bad PORT. */
export function readSettings(env: Record<string, string | undefined>, root: string): Settings {
  const token = env["SPRITES_TOKEN"]?.trim() || null;
  const docker = token ? null : env["MOMOS_DOCKER"]?.trim() || null;
  const mode: Mode = (token || docker) && env["MOMOS_DEMO"] !== "1" ? "live" : "demo";
  const daily = env["MOMOS_DAILY"]?.trim() ?? "";
  const port = env["PORT"]?.trim() || "8080";
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) throw new Error("PORT must be a number from 0 to 65535.");
  return {
    mode,
    token: mode === "live" ? token : null,
    docker: mode === "live" ? docker : null,
    claudeKey: mode === "live" ? env["ANTHROPIC_API_KEY"]?.trim() || null : null,
    daily: /^\d{1,4}$/.test(daily) && Number(daily) <= 1000 ? Number(daily) : 8,
    dataDir: resolve(root, env["MOMOS_DATA"]?.trim() || "data"),
    port: Number(port),
    host: env["HOST"]?.trim() || (mode === "live" && token ? "0.0.0.0" : "127.0.0.1"),
  };
}

/**
 * Stops accepting, gives running work a moment, then closes what is left. Resolves within `ms`.
 * A trial that is cut off here is closed as "interrupted", and its machine deleted, at the next start.
 */
export async function shutDown(server: Server, judge: Pick<Judge, "idle">, ms: number = SHUTDOWN_MS): Promise<void> {
  const closed = new Promise<void>((done) => server.close(() => done()));
  server.closeIdleConnections();
  let timer: NodeJS.Timeout | undefined;
  const patience = new Promise<void>((done) => {
    timer = setTimeout(done, ms);
  });
  await Promise.race([Promise.all([closed, judge.idle().catch(() => undefined)]), patience]);
  clearTimeout(timer);
  server.closeAllConnections();
}

async function main(): Promise<void> {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const settings = readSettings(process.env, root);
  // So that no child process inherits them.
  delete process.env["SPRITES_TOKEN"];
  delete process.env["ANTHROPIC_API_KEY"];

  const store = await openStore({ dataDir: settings.dataDir, examplesDir: join(root, "examples") });
  const github = createGithub();
  const judge = createJudge({
    mode: settings.mode,
    daily: settings.daily,
    looks: settings.mode === "demo" && process.env["MOMOS_OFFLINE"] !== "1",
    store,
    github,
    critic: await claudeCritic(settings.claudeKey).catch(() => null), // the package is optional
    benches: settings.token
      ? createSpritesBenches({ token: settings.token })
      : settings.docker ? createDockerBenches({ context: settings.docker }) : null,
    keepAwake: settings.token ? keepAwake : async () => {},
  });
  await judge.start();

  const server = createApp({ judge, github, mode: settings.mode, webDir: join(root, "web") });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(settings.port, settings.host, () => {
      server.off("error", fail);
      done();
    });
  });
  const { address, family, port } = server.address() as AddressInfo;
  console.log(`Momos listens on http://${family === "IPv6" ? `[${address}]` : address}:${port} (${settings.mode} mode)`);

  let stopping = false;
  const stop = () => {
    if (stopping) process.exit(1); // asked twice: now
    stopping = true;
    // Slightly less than 5 s, so that the exit itself fits in.
    void shutDown(server, judge, SHUTDOWN_MS - 250).then(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

/** The one failure at the start that a visitor of the README can meet and solve. */
function portTaken(error: unknown): string | null {
  const { code, port } = error as { code?: unknown; port?: unknown };
  if (code !== "EADDRINUSE" || typeof port !== "number") return null;
  return `Something else is using port ${port}. Try another one: PORT=${port < 65535 ? port + 1 : 8081} npm start`;
}

function startedDirectly(): boolean {
  const script = process.argv[1];
  if (!script) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedDirectly()) {
  main().catch((error: unknown) => {
    console.error(`Momos could not start. ${portTaken(error) ?? describe(error)}`);
    process.exit(1);
  });
}
