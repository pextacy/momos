// Reads everything Momos wants to know about a public repo. Only GET requests, never a token:
// on a Sprite the connector's gateway adds the credential, elsewhere GitHub's public API is asked.
//
// Not verified: the connector has never been tried on a real Sprite. Which headers the gateway
// passes on is not documented, so none of them is relied on here.

import { setTimeout as wait } from "node:timers/promises";
import type { Commits, RepoFacts, RepoName } from "./types.ts";

export type GithubErrorKind = "not-found" | "github";

/** The message is written for visitors. It never contains anything GitHub sent. */
export class GithubError extends Error {
  kind: GithubErrorKind;
  constructor(kind: GithubErrorKind, message: string) {
    super(message);
    this.name = "GithubError";
    this.kind = kind;
  }
}

export type GithubReader = {
  /** Throws GithubError only. */
  read(repo: RepoName): Promise<RepoFacts>;
  /** Cached for 60 seconds. Never throws. */
  source(): Promise<"connector" | "anonymous">;
};

export type GithubOptions = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  gatewayList?: string;
};

const PUBLIC_API = "https://api.github.com";
const GATEWAY = "http://sprite.internal/";
const GATEWAY_LIST = `${GATEWAY}v1/gateway/list`;

const JSON_TYPE = "application/vnd.github+json";
const RAW_TYPE = "application/vnd.github.raw+json";

const CALL_MS = 15_000;
const LIST_MS = 3_000;
const SOURCE_MS = 60_000;
const REDIRECTS = 2;
const COMMIT_PAGES = 5;
const JSON_BYTES = 32_000_000;
const README_BYTES = 200_000;

const DAY = 86_400_000;
const DAYS = 364;

const NOT_FOUND = "I can't find that repo. It is misspelled, private, or gone.";
const NOTHING_YET = "There is nothing in this repo yet.";
const NOT_TALKING = "GitHub won't talk to me right now. That is my problem, not yours.";

const notFound = () => new GithubError("not-found", NOT_FOUND);
const notTalking = () => new GithubError("github", NOT_TALKING);

// ---------------------------------------------------------------- names

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

function checkName(owner: string, name: string): RepoName | null {
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null;
  return { owner, name };
}

/** Understands what people paste: owner/name, a github.com address, or the SSH form. */
export function parseRepo(input: string): RepoName | null {
  if (typeof input !== "string" || input.length > 300) return null;
  const text = input.trim();
  const found =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/([^/?#\s]+)(?:[/?#].*)?$/i.exec(text) ??
    /^git@github\.com:([^/\s]+)\/([^/\s]+)$/i.exec(text) ??
    /^([^/\s]+)\/([^/\s]+)$/.exec(text);
  if (!found) return null;
  return checkName(found[1] ?? "", (found[2] ?? "").replace(/\.git$/, ""));
}

// ---------------------------------------------------------------- answers

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

type Answer = {
  status: number;
  type: string;
  body: Uint8Array;
  /** The body was longer than allowed; `body` holds the start. */
  cut: boolean;
};

async function readBody(response: Response, max: number): Promise<{ body: Uint8Array; cut: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  if (response.body) {
    // Leaving the loop early cancels the download.
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      chunks.push(chunk);
      size += chunk.byteLength;
      if (size > max) {
        cut = true;
        break;
      }
    }
  }
  return { body: Buffer.concat(chunks).subarray(0, max), cut };
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing was wanted from it anyway.
  }
}

function parseJson(answer: Answer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(answer.body));
  } catch {
    throw notTalking();
  }
}

/** At most 200 kB. A character cut in half at the end is dropped, and so is a byte order mark. */
function decodeReadme(bytes: Uint8Array): string {
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  return new TextDecoder(encoding).decode(bytes.subarray(0, README_BYTES), { stream: true });
}

const README_FILE = /^(?:\.github\/|docs\/)?readme(?:\.[a-z]+)?$/i;

/** GitHub's own order: .github, then the root, then docs. */
function findReadmePath(files: string[]): string {
  const rank = (path: string) => (path.startsWith(".github/") ? 0 : path.includes("/") ? 2 : 1);
  const found = files.filter((path) => README_FILE.test(path)).sort((a, b) => rank(a) - rank(b));
  return found[0] ?? "README.md";
}

// ---------------------------------------------------------------- the calendar

type Calendar = { start: number; days: number[]; add(time: number, count: number): void };

/** 52 weeks from Sunday to Saturday in UTC; the last one is the current week. */
function createCalendar(now: number): Calendar {
  const today = Math.floor(now / DAY) * DAY;
  const start = today - (new Date(today).getUTCDay() + 51 * 7) * DAY;
  const last = (today - start) / DAY;
  const days = new Array<number>(DAYS).fill(0);
  return {
    start,
    days,
    add(time, count) {
      const index = Math.floor((time - start) / DAY);
      if (index >= 0 && index <= last && Number.isSafeInteger(count) && count > 0) {
        days[index] = (days[index] ?? 0) + count;
      }
    },
  };
}

// ---------------------------------------------------------------- the reader

/** One read. It starts at the connector, if there is one, and may move to the public API. */
type Visit = { base: string };

type Ask = { accept?: string; max?: number; first?: boolean };

export function createGithub(options: GithubOptions = {}): GithubReader {
  const get = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => wait(ms));
  const now = options.now ?? Date.now;
  const gatewayList = options.gatewayList ?? GATEWAY_LIST;

  let known: { base: Promise<string>; until: number } | null = null;

  async function findConnector(): Promise<string> {
    try {
      const response = await get(gatewayList, { redirect: "manual", signal: AbortSignal.timeout(LIST_MS) });
      if (response.status !== 200) {
        await discard(response);
        return PUBLIC_API;
      }
      const { body } = await readBody(response, 1_000_000);
      const connections = fields(JSON.parse(new TextDecoder().decode(body)))?.connections;
      if (!Array.isArray(connections)) return PUBLIC_API;
      for (const entry of connections) {
        const connection = fields(entry);
        const base = text(connection?.gateway_base_url);
        if (connection?.provider === "github" && base?.startsWith(GATEWAY)) return base.replace(/\/+$/, "");
      }
    } catch {
      // Not on a Sprite, or the gateway is not well. The public API will do.
    }
    return PUBLIC_API;
  }

  function currentBase(): Promise<string> {
    if (!known || now() >= known.until) known = { base: findConnector(), until: now() + SOURCE_MS };
    return known.base;
  }

  /** One request, tried a second time after a network error or a 5xx. */
  async function request(url: string, accept: string, max: number): Promise<Answer & { headers: Headers }> {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await get(url, {
          method: "GET",
          headers: { Accept: accept, "User-Agent": "momos", "X-GitHub-Api-Version": "2026-03-10" },
          redirect: "manual",
          signal: AbortSignal.timeout(CALL_MS),
        });
        const { status, headers } = response;
        const type = (headers.get("content-type") ?? "").toLowerCase();
        if (status === 200) return { status, headers, type, ...(await readBody(response, max)) };
        await discard(response);
        if (status < 500) return { status, headers, type, body: new Uint8Array(), cut: false };
      } catch {
        // Network or timeout: the same as a 5xx.
      }
      if (attempt === 2) throw notTalking();
      await sleep(1000);
    }
  }

  /** Follows redirects and leaves the connector when it refuses. Rate limits and 5xx throw. */
  async function call(visit: Visit, path: string, ask: Ask = {}): Promise<Answer> {
    let target = path;
    let redirects = 0;
    for (;;) {
      const answer = await request(visit.base + target, ask.accept ?? JSON_TYPE, ask.max ?? JSON_BYTES);
      const { status, headers } = answer;

      if ([301, 302, 307, 308].includes(status)) {
        // The address points past the gateway, so only its path is used, on the same base.
        const location = headers.get("location") ?? "";
        const next = location && URL.canParse(location, PUBLIC_API) ? new URL(location, PUBLIC_API) : null;
        if (!next || next.origin !== PUBLIC_API || ++redirects > REDIRECTS) throw notTalking();
        target = next.pathname + next.search;
        continue;
      }

      const counted = [...headers.keys()].some((key) => key.startsWith("x-ratelimit-"));
      const fromGithub = counted || headers.has("retry-after") || headers.has("x-github-request-id");
      if (visit.base !== PUBLIC_API) {
        // 401: the credential is no good. 403 without GitHub's counters: the gateway's policy.
        // 404 on the very first call may be an outdated gateway address, not a missing repo.
        const refused =
          status === 401 ||
          (status === 403 && !counted && !headers.has("retry-after")) ||
          (status === 404 && ask.first === true && !fromGithub);
        if (refused) {
          visit.base = PUBLIC_API;
          target = path;
          redirects = 0;
          continue;
        }
      }
      if (status === 401 || status === 403 || status === 429) throw notTalking();
      return answer;
    }
  }

  async function readReadme(visit: Visit, repo: string, sha: string): Promise<{ path: string | null; text: string } | null> {
    const address = `${repo}/readme?ref=${sha}`;
    const isRaw = (answer: Answer) => /raw|^text\/plain/.test(answer.type);

    const answer = await call(visit, address);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw notTalking();
    // The gateway may drop our Accept header, and GitHub's docs call the raw file the default.
    if (isRaw(answer)) return { path: null, text: decodeReadme(answer.body) };

    const file = fields(parseJson(answer));
    if (!file) throw notTalking();
    const path = text(file.path);
    const content = text(file.content);
    if (file.encoding === "base64" && (content || file.size === 0)) {
      return { path, text: decodeReadme(Buffer.from(content ?? "", "base64")) };
    }
    // Over 1 MB the content is left out.
    const raw = await call(visit, address, { accept: RAW_TYPE, max: README_BYTES });
    if (raw.status !== 200 || (raw.type.includes("json") && !isRaw(raw))) throw notTalking();
    return { path, text: decodeReadme(raw.body) };
  }

  async function readFiles(visit: Visit, repo: string, sha: string): Promise<{ files: string[]; truncated: boolean }> {
    const answer = await call(visit, `${repo}/git/trees/${sha}?recursive=1`);
    if (answer.status !== 200) throw notTalking();
    if (answer.cut) return { files: [], truncated: true };
    const listing = fields(parseJson(answer));
    if (!listing || !Array.isArray(listing.tree)) throw notTalking();
    const files: string[] = [];
    for (const item of listing.tree) {
      const entry = fields(item);
      const path = text(entry?.path);
      if (entry?.type === "blob" && path) files.push(path);
    }
    return { files, truncated: listing.truncated === true };
  }

  /** The weekly statistics, or null when GitHub has none ready. */
  async function readStatistics(visit: Visit, repo: string): Promise<Commits | null> {
    let answer = await call(visit, `${repo}/stats/commit_activity`);
    for (let retry = 0; retry < 2 && answer.status === 202; retry++) {
      await sleep(2000);
      answer = await call(visit, `${repo}/stats/commit_activity`);
    }
    if (answer.status === 202 || answer.status === 204) return null;
    if (answer.status !== 200) throw notTalking();
    if (answer.body.length === 0) return null;
    const weeks = parseJson(answer);
    if (!Array.isArray(weeks) || weeks.length === 0) return null;

    const calendar = createCalendar(now());
    for (const item of weeks) {
      const week = fields(item);
      if (typeof week?.week !== "number" || !Array.isArray(week.days)) continue;
      for (const [day, count] of week.days.slice(0, 7).entries()) {
        calendar.add(week.week * 1000 + day * DAY, Number(count));
      }
    }
    return finish(calendar, false);
  }

  async function readCommitPages(visit: Visit, repo: string, sha: string): Promise<Commits> {
    const calendar = createCalendar(now());
    const since = new Date(calendar.start).toISOString();
    for (let page = 1; page <= COMMIT_PAGES; page++) {
      const answer = await call(visit, `${repo}/commits?sha=${sha}&since=${since}&per_page=100&page=${page}`);
      if (answer.status !== 200) throw notTalking();
      const commits = parseJson(answer);
      if (!Array.isArray(commits)) throw notTalking();
      for (const item of commits) {
        const date = text(fields(fields(fields(item)?.commit)?.author)?.date);
        if (date) calendar.add(Date.parse(date), 1);
      }
      if (commits.length < 100) return finish(calendar, false);
    }
    return finish(calendar, true);
  }

  function finish(calendar: Calendar, partial: boolean): Commits {
    return { from: new Date(calendar.start).toISOString().slice(0, 10), days: calendar.days, partial };
  }

  async function readCommits(visit: Visit, repo: string, sha: string): Promise<Commits | null> {
    try {
      return (await readStatistics(visit, repo)) ?? (await readCommitPages(visit, repo, sha));
    } catch {
      return null; // Never costs the repo anything.
    }
  }

  async function readFacts(asked: RepoName): Promise<RepoFacts> {
    const wanted = checkName(asked.owner, asked.name);
    if (!wanted) throw notFound();
    const visit: Visit = { base: await currentBase() };

    const first = await call(visit, `/repos/${wanted.owner}/${wanted.name}`, { first: true });
    // 451: taken down for legal reasons.
    if (first.status === 404 || first.status === 451) throw notFound();
    if (first.status !== 200) throw notTalking();
    // May hold a temp_clone_token: take single fields, never pass it on or log it.
    const data = fields(parseJson(first));
    if (!data) throw notTalking();
    // The connector may see the owner's private repos. To a visitor they don't exist.
    if (data.private !== false) throw notFound();

    const [ownerPart = "", namePart = "", ...rest] = (text(data.full_name) ?? "").split("/");
    const named = rest.length === 0 ? checkName(ownerPart, namePart) : null;
    if (!named) throw notTalking();
    const fullName = `${named.owner}/${named.name}`;
    const repo = `/repos/${fullName}`;

    // per_page keeps the list of changed files short. It isn't used.
    const head = await call(visit, `${repo}/commits/HEAD?per_page=1`);
    if (head.status === 404 || head.status === 409) throw new GithubError("not-found", NOTHING_YET);
    if (head.status !== 200) throw notTalking();
    const sha = text(fields(parseJson(head))?.sha) ?? "";
    if (!/^[0-9a-f]{40}$/.test(sha)) throw notTalking();

    const readme = await readReadme(visit, repo, sha);
    const { files, truncated } = await readFiles(visit, repo, sha);
    const commits = await readCommits(visit, repo, sha);

    const hasLicenceFile = files.some((path) => /^(licen[cs]e|copying)(\.|$)/i.test(path) && !path.includes("/"));
    return {
      owner: named.owner,
      name: named.name,
      fullName,
      url: `https://github.com/${fullName}`,
      sha,
      description: text(data.description),
      language: text(data.language),
      license: text(fields(data.license)?.spdx_id) ?? (hasLicenceFile ? "NOASSERTION" : null),
      archived: data.archived === true,
      hasIssues: data.has_issues === true,
      readme: readme && { path: readme.path ?? findReadmePath(files), text: readme.text },
      files,
      filesTruncated: truncated,
      commits,
      via: visit.base === PUBLIC_API ? "anonymous" : "connector",
    };
  }

  return {
    async read(repo) {
      try {
        return await readFacts(repo);
      } catch (error) {
        throw error instanceof GithubError ? error : notTalking();
      }
    },
    async source() {
      return (await currentBase()) === PUBLIC_API ? "anonymous" : "connector";
    },
  };
}
