import assert from "node:assert/strict";
import { test } from "node:test";
import { createGithub, GithubError, parseRepo } from "../src/github.ts";

// No network: every answer comes from the table given to `world`.

const API = "https://api.github.com";
const LIST = "http://sprite.internal/v1/gateway/list";
const GATE = "http://sprite.internal/v1/gateway/github/c1";
const SHA = "65258a7".padEnd(40, "0");
const NOW = Date.parse("2026-12-28T10:00:00Z"); // a Monday
const FROM = "2026-01-04"; // the Sunday 51 weeks before Sunday 2026-12-27
const DAY = 86_400_000;

type Reply = () => Response;
type Table = Record<string, Reply | Reply[]>;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Reply => () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
const empty = (status: number, headers: Record<string, string> = {}): Reply => () => new Response(null, { status, headers });
const offline: Reply = () => {
  throw new TypeError("fetch failed");
};

const repoData = (more: object = {}) => ({
  full_name: "Some-Body/peira",
  private: false,
  archived: false,
  has_issues: true,
  description: "A thing",
  language: "TypeScript",
  license: { spdx_id: "MIT" },
  temp_clone_token: "do-not-leak",
  ...more,
});
const readmeData = (content: string | Buffer, more: object = {}) => ({
  path: "README.md",
  encoding: "base64",
  size: Buffer.from(content).length,
  content: Buffer.from(content).toString("base64").replace(/(.{60})/g, "$1\n"),
  ...more,
});
const blobs = (...paths: string[]) => paths.map((path) => ({ path, type: "blob" }));
const sunday = (index: number) => (Date.parse(FROM) + index * 7 * DAY) / 1000;

const REPO = "/repos/some-body/peira";
const R = "/repos/Some-Body/peira";
const HEAD = `${R}/commits/HEAD?per_page=1`;
const README = `${R}/readme?ref=${SHA}`;
const TREE = `${R}/git/trees/${SHA}?recursive=1`;
const STATS = `${R}/stats/commit_activity`;
const page = (n: number) => `${R}/commits?sha=${SHA}&since=${FROM}T00:00:00.000Z&per_page=100&page=${n}`;

function healthy(base = API): Table {
  return {
    [base + REPO]: json(repoData()),
    [base + HEAD]: json({ sha: SHA }),
    [base + README]: json(readmeData("# Peira\n")),
    [base + TREE]: json({ truncated: false, tree: [...blobs("README.md", "src/a.ts"), { path: "src", type: "tree" }, { path: "sub", type: "commit" }] }),
    [base + STATS]: json([{ week: sunday(0), total: 3, days: [1, 2, 0, 0, 0, 0, 0] }]),
  };
}

const connected: Table = { [LIST]: json({ connections: [{ provider: "slack", gateway_base_url: "http://sprite.internal/x" }, { provider: "github", gateway_base_url: `${GATE}/` }] }) };

function world(table: Table) {
  const calls: string[] = [];
  const inits: RequestInit[] = [];
  const slept: number[] = [];
  const clock = { now: NOW };
  const seen: Record<string, number> = {};
  const fake = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    inits.push(init ?? {});
    const entry = table[url];
    if (!entry) {
      if (url === LIST) throw new TypeError("getaddrinfo ENOTFOUND sprite.internal");
      return new Response(null, { status: 404, headers: { "x-ratelimit-remaining": "50" } });
    }
    const replies = Array.isArray(entry) ? entry : [entry];
    const nth = seen[url] ?? 0;
    seen[url] = nth + 1;
    return (replies[Math.min(nth, replies.length - 1)] as Reply)();
  };
  const github = createGithub({
    fetch: fake as typeof fetch,
    sleep: async (ms) => void slept.push(ms),
    now: () => clock.now,
  });
  return { github, calls, inits, slept, clock, read: () => github.read({ owner: "some-body", name: "peira" }) };
}

const fails = (kind: string, message?: RegExp) => (error: unknown) => {
  assert.ok(error instanceof GithubError);
  assert.equal(error.kind, kind);
  if (message) assert.match(error.message, message);
  return true;
};

test("parseRepo takes what people paste", () => {
  for (const input of [
    "Some-Body/peira.js",
    "  github.com/Some-Body/peira.js\n",
    "http://github.com/Some-Body/peira.js",
    "https://www.github.com/Some-Body/peira.js/",
    "https://GitHub.com/Some-Body/peira.js.git",
    "https://github.com/Some-Body/peira.js/tree/main/src?tab=readme#usage",
    "https://github.com/Some-Body/peira.js?x=1",
    "https://github.com/Some-Body/peira.js#top",
    "git@github.com:Some-Body/peira.js.git",
  ]) {
    assert.deepEqual(parseRepo(input), { owner: "Some-Body", name: "peira.js" }, input);
  }
});

test("parseRepo refuses everything else", () => {
  for (const input of [
    "", "peira", "github.com/peira", "https://github.com/", "https://gitlab.com/a/b", "https://github.com.evil.example/a/b",
    "https://evil.example/github.com/a/b", "https://user@github.com/a/b", "https://user:pw@github.com/a/b", "https://github.com:443/a/b",
    "ssh://git@github.com/a/b", "ftp://github.com/a/b", "a/..", "a/.", "a/.git", "a/b/c", "-a/b", "a_b/c", "a/b c", "a/b;id", "a/$(id)",
    "a/b%2e", "https://github.com/a/b x", "https://github.com/a%2f/b", `${"a".repeat(40)}/b`, `a/${"b".repeat(101)}`,
    `https://github.com/a/b/${"c".repeat(300)}`, "https:\\\\github.com\\a\\b",
  ]) {
    assert.equal(parseRepo(input), null, input);
  }
  assert.equal(parseRepo(undefined as unknown as string), null);
  assert.deepEqual(parseRepo(`${"a".repeat(39)}/${"b".repeat(100)}`)?.owner.length, 39);
});

test("reads a repo from the public API when there is no gateway", async () => {
  const { read, github, calls, inits } = world(healthy());
  const facts = await read();
  const { commits, ...rest } = facts;
  assert.deepEqual(rest, {
    owner: "Some-Body",
    name: "peira",
    fullName: "Some-Body/peira",
    url: "https://github.com/Some-Body/peira",
    sha: SHA,
    description: "A thing",
    language: "TypeScript",
    license: "MIT",
    archived: false,
    hasIssues: true,
    readme: { path: "README.md", text: "# Peira\n" },
    files: ["README.md", "src/a.ts"],
    filesTruncated: false,
    via: "anonymous",
  });
  assert.equal(commits?.from, FROM);
  assert.equal(commits?.partial, false);
  assert.equal(commits?.days.length, 364);
  assert.deepEqual(commits?.days.slice(0, 3), [1, 2, 0]);
  assert.doesNotMatch(JSON.stringify(facts), /do-not-leak/);
  assert.equal(await github.source(), "anonymous");
  assert.deepEqual(calls, [LIST, ...[REPO, HEAD, README, TREE, STATS].map((path) => API + path)]);
  for (const init of inits.slice(1)) {
    const headers = new Headers(init.headers);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.equal(headers.get("user-agent"), "momos");
    assert.equal(headers.has("authorization"), false);
  }
});

test("reads through the connector and never touches the public API", async () => {
  const { read, github, calls } = world({ ...connected, ...healthy(GATE) });
  assert.equal((await read()).via, "connector");
  assert.equal(await github.source(), "connector");
  assert.ok(calls.every((url) => url === LIST || url.startsWith(`${GATE}/repos/`)));
});

test("a strange gateway list means the public API", async () => {
  const lists: Reply[] = [
    json({}),
    json([]),
    json(null),
    json({ connections: [null, 3, { provider: "github" }] }),
    json({ connections: [{ provider: "github", gateway_base_url: "https://evil.example/x" }] }),
    json({ connections: [{ provider: "github", gateway_base_url: "http://sprite.internal.evil.example/x" }] }),
    json({ connections: [], restricted: [{ provider: "github", access_reason: "policy" }] }),
    () => new Response("<html>"),
    empty(500),
    json({ connections: [{ provider: "github", gateway_base_url: GATE }] }, 403),
    offline,
  ];
  for (const list of lists) assert.equal(await world({ [LIST]: list }).github.source(), "anonymous");
});

test("the source is looked up once a minute", async () => {
  const { github, calls, clock } = world(connected);
  await Promise.all([github.source(), github.source()]);
  clock.now += 59_000;
  await github.source();
  assert.equal(calls.length, 1);
  clock.now += 1_000;
  await github.source();
  assert.equal(calls.length, 2);
});

test("when the gateway refuses, this read goes on at the public API", async () => {
  const refusals: Table[] = [
    { [GATE + REPO]: empty(403) },
    { [GATE + REPO]: empty(401, { "x-ratelimit-remaining": "59" }) },
    { [GATE + REPO]: empty(404) }, // an outdated gateway address
    { ...healthy(GATE), [GATE + TREE]: empty(403) }, // half way
  ];
  for (const refusal of refusals) {
    const facts = await world({ ...connected, ...healthy(), ...refusal }).read();
    assert.equal(facts.via, "anonymous");
    assert.deepEqual(facts.files, ["README.md", "src/a.ts"]);
  }
});

test("a refusal after a redirect starts again at the public API", async () => {
  const moved = empty(301, { location: `${API}/repositories/7` });
  const { read, calls } = world({
    ...connected, ...healthy(), [GATE + REPO]: moved, [`${GATE}/repositories/7`]: empty(403),
    [API + REPO]: empty(301, { location: `${API}/repositories/7` }),
    [`${API}/repositories/7`]: empty(301, { location: `${API}/repositories/8` }),
    [`${API}/repositories/8`]: json(repoData()),
  });
  assert.equal((await read()).via, "anonymous");
  assert.deepEqual(calls.slice(1, 6), [
    GATE + REPO, `${GATE}/repositories/7`, API + REPO, `${API}/repositories/7`, `${API}/repositories/8`,
  ]);
});

test("a rate limit at the connector is not a refusal", async () => {
  const signs: Record<string, string>[] = [{ "x-ratelimit-remaining": "0" }, { "retry-after": "60" }];
  for (const headers of signs) {
    const { read, calls } = world({ ...connected, ...healthy(), [GATE + REPO]: empty(403, headers) });
    await assert.rejects(read(), fails("github"));
    assert.equal(calls.length, 2);
  }
});

test("a missing repo", async () => {
  await assert.rejects(world({}).read(), fails("not-found", /^I can't find that repo\. It is misspelled, private, or gone\.$/));
  await assert.rejects(world({ [API + REPO]: empty(451) }).read(), fails("not-found"));
  const { read, calls } = world({ ...connected, [GATE + REPO]: empty(404, { "x-github-request-id": "1" }) });
  await assert.rejects(read(), fails("not-found"));
  assert.equal(calls.length, 2);
});

test("a private repo looks exactly like a missing one, and nothing else is asked", async () => {
  const missing = await world({}).read().catch((error: Error) => error.message);
  for (const data of [repoData({ private: true }), repoData({ private: undefined }), repoData({ private: "false" })]) {
    const { read, calls } = world({ ...connected, ...healthy(GATE), [GATE + REPO]: json(data) });
    await assert.rejects(read(), (error: Error) => fails("not-found")(error) && error.message === missing);
    assert.deepEqual(calls, [LIST, GATE + REPO]);
  }
});

test("a name that isn't one never reaches the network", async () => {
  const { github, calls } = world({});
  await assert.rejects(github.read({ owner: "a", name: "../user" }), fails("not-found"));
  assert.equal(calls.length, 0);
});

test("an empty repo", async () => {
  for (const status of [409, 404]) {
    await assert.rejects(world({ ...healthy(), [API + HEAD]: empty(status) }).read(), fails("not-found", /^There is nothing in this repo yet\.$/));
  }
});

test("no README", async () => {
  assert.equal((await world({ ...healthy(), [API + README]: empty(404) }).read()).readme, null);
});

test("an empty README needs no second request", async () => {
  const { read, calls } = world({ ...healthy(), [API + README]: json(readmeData("")) });
  assert.deepEqual((await read()).readme, { path: "README.md", text: "" });
  assert.equal(calls.filter((url) => url.endsWith(README)).length, 1);
});

test("a README over 1 MB is asked for again as a raw file, and cut", async () => {
  const raw: Reply = () => new Response("é".repeat(700_000), { headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" } });
  const { read, inits, calls } = world({ ...healthy(), [API + README]: [json({ path: "docs/README.md", encoding: "none", content: "", size: 1_400_000 }), raw] });
  const { readme } = await read();
  assert.equal(readme?.path, "docs/README.md");
  assert.equal(readme?.text, "é".repeat(100_000));
  const again = inits[calls.lastIndexOf(API + README)];
  assert.equal(new Headers(again?.headers).get("accept"), "application/vnd.github.raw+json");
});

test("a README that can't be read is not mistaken for an empty one", async () => {
  const left = json({ path: "README.md", encoding: "base64", content: "", size: 1_400_000 });
  const rawType = { "content-type": "application/vnd.github.raw+json" };
  for (const reply of [[left, empty(404)], [left, left], empty(410, rawType)]) {
    await assert.rejects(world({ ...healthy(), [API + README]: reply }).read(), fails("github"));
  }
});

test("a README is cut at 200 kB without half a character", async () => {
  const { readme } = await world({ ...healthy(), [API + README]: json(readmeData(`a${"é".repeat(150_000)}`)) }).read();
  assert.equal(readme?.text, `a${"é".repeat(99_999)}`);
});

test("byte order marks and UTF-16", async () => {
  for (const bytes of [Buffer.from("\ufeff# Hi"), Buffer.from("\ufeff# Hi", "utf16le"), Buffer.from("\ufeff# Hi", "utf16le").swap16()]) {
    assert.equal((await world({ ...healthy(), [API + README]: json(readmeData(bytes)) }).read()).readme?.text, "# Hi");
  }
});

test("a gateway that drops the Accept header gives the raw README", async () => {
  const raw: Reply = () => new Response("# Raw", { headers: { "content-type": "application/vnd.github.raw; charset=utf-8" } });
  const tree = json({ tree: blobs("docs/README.md", "a/README.md", "readme.rst") });
  const { readme } = await world({ ...connected, ...healthy(GATE), [GATE + README]: raw, [GATE + TREE]: tree }).read();
  assert.deepEqual(readme, { path: "readme.rst", text: "# Raw" });
});

test("a truncated tree is said to be truncated", async () => {
  const facts = await world({ ...healthy(), [API + TREE]: json({ truncated: true, tree: blobs("a") }) }).read();
  assert.deepEqual([facts.files, facts.filesTruncated], [["a"], true]);
});

test("a file list too long to read counts as truncated", async () => {
  const facts = await world({ ...healthy(), [API + TREE]: () => new Response("x".repeat(32_000_001)) }).read();
  assert.deepEqual([facts.files, facts.filesTruncated], [[], true]);
});

test("licences", async () => {
  const cases: [unknown, string[], string | null][] = [
    [{ spdx_id: "MIT" }, [], "MIT"],
    [{ spdx_id: "NOASSERTION" }, [], "NOASSERTION"],
    [null, ["LICENCE.md"], "NOASSERTION"],
    [null, ["COPYING"], "NOASSERTION"],
    [null, ["vendor/LICENSE", "licenses.ts", "license.d/x"], null],
    [null, [], null],
  ];
  for (const [license, files, expected] of cases) {
    const facts = await world({ ...healthy(), [API + REPO]: json(repoData({ license })), [API + TREE]: json({ tree: blobs(...files) }) }).read();
    assert.equal(facts.license, expected, files.join());
  }
});

test("a renamed repo: the redirect is asked for on the gateway, then the new name is used", async () => {
  const moved = empty(301, { location: `${API}/repositories/7?x=1` });
  const { read, calls } = world({ ...connected, ...healthy(GATE), [GATE + REPO]: moved, [`${GATE}/repositories/7?x=1`]: json(repoData()) });
  assert.equal((await read()).fullName, "Some-Body/peira");
  assert.equal(calls[2], `${GATE}/repositories/7?x=1`);
  assert.ok(!calls.some((url) => url.startsWith(API)));
});

test("redirects elsewhere or without end are not followed", async () => {
  for (const location of ["https://evil.example/repos/a/b", "http://api.github.com/repos/a/b", "http://[", ""]) {
    const { read, calls } = world({ [API + REPO]: empty(302, { location }) });
    await assert.rejects(read(), fails("github"));
    assert.equal(calls.length, 2, location);
  }
  const { read, calls } = world({ [API + REPO]: empty(302, { location: API + REPO }) });
  await assert.rejects(read(), fails("github"));
  assert.equal(calls.length, 4); // the list, the first call, two redirects
});

test("a rate limit is his problem, and he doesn't insist", async () => {
  for (const reply of [empty(403, { "x-ratelimit-remaining": "0" }), empty(429), empty(403), empty(401)]) {
    const { read, calls, slept } = world({ [API + REPO]: reply });
    await assert.rejects(read(), fails("github", /^GitHub won't talk to me right now\. That is my problem, not yours\.$/));
    assert.equal(calls.length, 2);
    assert.deepEqual(slept, []);
  }
});

test("something that isn't a commit is never put into an address", async () => {
  const { read, calls } = world({ ...healthy(), [API + HEAD]: json({ sha: "main&x=1" }) });
  await assert.rejects(read(), fails("github"));
  assert.equal(calls.length, 3);
});

test("a rate limit half way is not mistaken for a missing README", async () => {
  await assert.rejects(world({ ...healthy(), [API + README]: empty(429) }).read(), fails("github"));
});

test("5xx, network errors and a lost connection are tried twice", async () => {
  const lost: Reply = () => new Response(new ReadableStream({ start: (controller) => controller.error(new Error("reset")) }));
  for (const bad of [empty(502), offline, lost]) {
    const once = world({ ...healthy(), [API + TREE]: [bad, json({ tree: blobs("a") })] });
    assert.deepEqual((await once.read()).files, ["a"]);
    assert.deepEqual(once.slept, [1000]);
    const twice = world({ ...healthy(), [API + TREE]: bad });
    await assert.rejects(twice.read(), fails("github"));
    assert.deepEqual(twice.slept, [1000]);
  }
});

test("nonsense from GitHub is a GithubError too", async () => {
  const html: Reply = () => new Response("<html>", { headers: { "content-type": "text/html" } });
  const broken: Table[] = [
    { [API + REPO]: html },
    { [API + REPO]: json([]) },
    { [API + REPO]: json(repoData({ full_name: "a/b/c" })) },
    { [API + REPO]: json(repoData({ full_name: "../user" })) },
    { [API + HEAD]: json({ sha: "main" }) },
    { [API + README]: html },
    { [API + TREE]: json({}) },
  ];
  for (const table of broken) await assert.rejects(world({ ...healthy(), ...table }).read(), fails("github"));
});

test("the calendar ends with this week, and the future is empty", async () => {
  const week = [1, 1, 1, 1, 1, 1, 1];
  const weeks = [-1, 0, 51, 52].map((index) => ({ week: sunday(index), days: week }));
  const { commits } = await world({ ...healthy(), [API + STATS]: json([...weeks, null, { week: "x" }, { week: sunday(2), days: [-3, "x", 1.5] }]) }).read();
  assert.equal(commits?.days.length, 364);
  assert.deepEqual(commits?.days.slice(0, 7), week);
  assert.deepEqual(commits?.days.slice(-7), [1, 1, 0, 0, 0, 0, 0]);
  assert.equal(commits?.days.reduce((a, b) => a + b), 9);
});

test("statistics that take a moment", async () => {
  const { read, slept } = world({ ...healthy(), [API + STATS]: [empty(202), empty(202), json([{ week: sunday(1), days: [4] }])] });
  assert.equal((await read()).commits?.days[7], 4);
  assert.deepEqual(slept, [2000, 2000]);
  const never = world({ ...healthy(), [API + STATS]: empty(202), [API + page(1)]: json([]) });
  await never.read();
  assert.deepEqual(never.slept, [2000, 2000]);
});

const commitsOn = (count: number, date: string) => Array.from({ length: count }, () => ({ commit: { author: { date } } }));

test("without statistics the commits are counted one by one", async () => {
  for (const none of [empty(202), empty(204), json([]), () => new Response("")]) {
    const { commits } = await world({
      ...healthy(),
      [API + STATS]: none,
      [API + page(1)]: json(commitsOn(100, "2026-12-27T23:59:59Z")),
      [API + page(2)]: json([...commitsOn(2, "2026-01-04T01:00:00+02:00"), ...commitsOn(3, "2026-01-04T00:00:00Z"), { commit: null }, ...commitsOn(1, "soon")]),
    }).read();
    assert.equal(commits?.partial, false);
    assert.equal(commits?.days[0], 3); // the other two were on Saturday in UTC
    assert.equal(commits?.days[357], 100);
  }
});

test("a very busy repo is counted in part", async () => {
  const table: Table = { ...healthy(), [API + STATS]: empty(204) };
  for (let n = 1; n <= 6; n++) table[API + page(n)] = json(commitsOn(100, "2026-12-28T01:00:00Z"));
  const { read, calls } = world(table);
  const { commits } = await read();
  assert.equal(commits?.partial, true);
  assert.equal(commits?.days[358], 500);
  assert.ok(!calls.includes(API + page(6)));
});

test("when GitHub won't show the commits, the rest still counts", async () => {
  for (const bad of [empty(500), empty(429), empty(403), offline, () => new Response("<html>")]) {
    const facts = await world({ ...healthy(), [API + STATS]: bad }).read();
    assert.equal(facts.commits, null);
    assert.equal(facts.sha, SHA);
  }
  const { read } = world({ ...healthy(), [API + STATS]: empty(204), [API + page(1)]: empty(500) });
  assert.equal((await read()).commits, null);
});
