import assert from "node:assert/strict";
import { test } from "node:test";
import { computeMarks } from "../src/marks.ts";
import type { Issue, Marks, Phase, ProjectView, ReadmeReading, RepoFacts, Step, StepState, Words } from "../src/types.ts";
import { failedWords, waitingWords, writeIssue, writeWords } from "../src/words.ts";

const LOCK = {
  cause: "package.json and package-lock.json don't agree, so npm refuses to install.",
  advice: "Run `npm install` and commit the new package-lock.json. It worked for you because your node_modules folder was already there.",
  repair: { commands: ["npm install --no-audit --no-fund"] },
};

function step(state: StepState, change: Partial<Step> = {}): Step {
  return {
    id: "s1", command: "npm ci", line: 12, state, port: null, exit: null, cause: null, advice: null,
    repair: null, tried: [], note: null, output: "", seconds: 1, ...change,
  };
}

function marks(score: number | null, lost: [group: "readme" | "repo" | "life", id: string][] = []): Marks {
  const groups: Marks["groups"] = (["readme", "repo", "life"] as const).map((id) => ({
    id, title: id, got: 0, max: 20,
    marks: lost.filter(([group]) => group === id).map(([, mark]) => ({ id: mark, got: 0, max: 5, reason: "x", advice: "y" })),
  }));
  return { score, groups };
}

function checkChest(words: Words): void {
  for (const line of words.chest) assert.match(line, /^[A-Z0-9/!? ]{1,7}$/);
}

function say(steps: Step[], score: number | null, lost: Parameters<typeof marks>[1] = []): Words {
  const words = writeWords({ name: "peira", steps, marks: marks(score, lost) });
  checkChest(words);
  assert.doesNotMatch(words.summary, /undefined|null|\u2014|!| {2}/);
  return words;
}

test("the verdict in the reference, word for word", () => {
  const words = say([step("repaired", LOCK), step("works", { port: 5173 }), step("skipped")], 60);
  assert.deepEqual(words, {
    chest: ["60/100", "OH NO"],
    headline: "It died on the doorstep.",
    summary:
      "The very first command in the README of peira fails on a fresh machine. package.json and package-lock.json don't agree, so npm refuses to install. I repaired it, because somebody had to. The repair is below, and I tried it.",
  });
});

test("the second verdict in the reference, word for word", () => {
  const steps = [step("works"), step("broken", { cause: "package.json has no script called biuld." }), step("blocked")];
  assert.deepEqual(writeWords({ name: "weekend-project", steps, marks: marks(23) }), {
    chest: ["23/100", "SHAME"],
    headline: "So close. So broken.",
    summary:
      "Command 2 of 3 in the README of weekend-project fails on a fresh machine. package.json has no script called biuld. I never got to the last one.",
  });
});

test("commands beyond the first ten are part of the count", () => {
  const all = [step("works"), step("broken", { cause: "Nope." }), step("blocked")];
  const write = (steps: Step[], score: number | null) => writeWords({ name: "peira", steps, marks: marks(score), more: 4 }).summary;
  assert.equal(write(all, 23), "Command 2 of 7 in the README of peira fails on a fresh machine. Nope. I never got to the rest.");
  assert.match(write([step("works"), step("works")], 90), /^The first 2 commands in the README of peira work on a fresh machine\./);
  assert.match(write([step("skipped"), step("skipped")], null), /^The README of peira has 6 commands\. I got to the first 2, and couldn't judge/);
});

test("the word on the chest", () => {
  const words: [number | null, string, string][] = [
    [0, "0/100", "SHAME"], [39, "39/100", "SHAME"], [40, "40/100", "OH NO"], [69, "69/100", "OH NO"], [70, "70/100", "MEH"],
    [84, "84/100", "MEH"], [85, "85/100", "FINE"], [99, "99/100", "FINE"], [100, "100/100", "WOW"], [null, "?/100", "SHRUG"],
  ];
  for (const [score, line, word] of words) assert.deepEqual(say([step("works")], score).chest, [line, word]);
});

test("headlines", () => {
  const cases: [StepState[], number | null, string][] = [
    [[], 40, "Nothing to type."],
    [["skipped"], null, "I couldn't say."],
    [["skipped", "broken"], 40, "It died on the doorstep."],
    [["works", "repaired", "broken"], 40, "So close. So broken."],
    [["works", "repaired"], 80, "It needed a hand."],
    [["works"], 100, "I have nothing to say."],
    [["works"], 85, "Annoyingly good."],
    [["works"], 84, "It works. It isn't pretty."],
  ];
  for (const [states, score, headline] of cases) {
    assert.equal(say(states.map((state) => step(state)), score).headline, headline, states.join());
  }
});

test("several troubles in one summary", () => {
  const cause = "Nope.";
  const early = say([step("repaired", LOCK), step("repaired"), step("broken", { cause }), step("blocked"), step("blocked")], 20).summary;
  assert.match(early, /Another one needed the same kindness\. Then command 3 fails, and that one stayed broken\. Nope\. I never got to the other 2\.$/);
  const late = say([step("works"), step("repaired"), step("broken", { cause, tried: ["a", "b"] })], 20).summary;
  assert.match(late, /^Command 3 of 3 .* Nope\. I tried 2 repairs\. It stayed broken\. One command before it already needed a repair\.$/);
  const unknown = say([step("broken", { cause: "It fails, and I don't know why. The end of the output is below." })], 40).summary;
  assert.equal(unknown, "The only command in the README of peira fails on a fresh machine. I don't know why. The end of the output is below.");
});

test("a full score has nothing to complain about", () => {
  assert.equal(say([step("works", { port: 3000 })], 100).summary,
    "The only command in the README of peira works on a fresh machine. Every mark is full. I looked for a fault, and all I have to show for it is this sweater.");
});

test("one command that couldn't be judged, or several", () => {
  assert.match(say([step("skipped")], null).summary, /^The README of peira has one command, and I couldn't judge it fairly\./);
  assert.match(say([step("skipped"), step("skipped")], null).summary, /^The README of peira has 2 commands, and I couldn't judge one of them fairly\./);
});

test("when all works he talks about what is missing", () => {
  const good = say([step("works"), step("works", { port: 3000 })], 95, [["repo", "tests"]]).summary;
  assert.equal(good, "Both commands in the README of peira work on a fresh machine. Something even answers on port 3000. There is not one test, so today I was the test.");
  const plain = say([step("works"), step("skipped")], 75, [["life", "ci"], ["repo", "licence"], ["readme", "what"], ["life", "about"]]).summary;
  assert.match(plain, /^The one command I could judge in the README of peira works .* may be used by nobody\. The rest of my complaints are in the marks\.$/);
});

test("he has a remark for every mark that can be lost", () => {
  const facts = repo({ readme: { path: "README.md", text: "x" }, license: null, description: null, files: ["package.json", ".env"],
    commits: { from: "2026-01-04", days: new Array<number>(364).fill(0), partial: false } });
  const signs = { saysWhat: false, hasCommands: false, saysNeeds: false, saysResult: false, saysFinished: false };
  const steps = [step("works")];
  const reading: ReadmeReading = { commands: [], more: 0, signs };
  const all = computeMarks({ facts, reading, steps, now: Date.UTC(2026, 11, 30) });
  assert.equal(all.score, 40);
  for (const group of all.groups.slice(1)) {
    for (const mark of group.marks) {
      const only: Marks = { score: 95, groups: [{ ...group, marks: [mark] }] };
      const { summary } = writeWords({ name: "x", steps, marks: only });
      assert.ok(summary.length > "The only command in the README of x works on a fresh machine.".length + 10, `${group.id}.${mark.id}`);
    }
  }
});

test("no README and no commands are different sentences", () => {
  const signs = { saysWhat: false, hasCommands: false, saysNeeds: false, saysResult: false, saysFinished: false };
  const summary = (readme: RepoFacts["readme"]) =>
    writeWords({ name: "x", steps: [], marks: computeMarks({ facts: repo({ readme }), reading: { commands: [], more: 0, signs }, steps: [], now: 0 }) }).summary;
  assert.match(summary(null), /^There is no README in x\./);
  assert.match(summary({ path: "README.md", text: "hi" }), /^The README of x has no command I could type\./);
});

test("waiting and failing", () => {
  const summaries: [Phase, number, string][] = [
    ["queued", 0, "You are next."], ["queued", 1, "1 repo is ahead of you."], ["queued", 3, "3 repos are ahead of you."],
    ["reading", 0, "Reading the README..."], ["unpacking", 0, "Unpacking a fresh machine..."],
    ["typing", 0, "Typing what the README says..."], ["repairing", 0, "Trying a repair..."], ["judging", 0, "Making up my mind..."],
  ];
  for (const [phase, ahead, summary] of summaries) {
    assert.deepEqual(waitingWords(phase, ahead), { chest: ["HOLD", "STILL"], headline: "Hold still.", summary });
  }
  assert.deepEqual(failedWords({ kind: "machine", message: "m" }), { chest: ["MY", "FAULT"], headline: "That was me.", summary: "m" });
  assert.deepEqual(failedWords({ kind: "not-found", message: "m" }), { chest: ["NO", "REPO"], headline: "I can't find it.", summary: "m" });
});

// ---------------------------------------------------------------- the issue

function repo(change: Partial<RepoFacts> = {}): RepoFacts {
  return {
    owner: "invented", name: "thing", fullName: "invented/thing", url: "https://github.com/invented/thing",
    sha: "65258a7".padEnd(40, "0"), description: "d", language: null, license: "MIT", archived: false, hasIssues: true,
    readme: null, files: [], filesTruncated: false, commits: null, via: "example", ...change,
  };
}

function issue(steps: Step[], change: Partial<RepoFacts> = {}, tools?: Record<string, string>): Issue {
  const found = writeIssue({ facts: repo(change), steps, example: false, ...(tools ? { tools } : {}) });
  assert.ok(found);
  return found;
}

function bodyInUrl(found: Issue): string {
  assert.ok(found.url);
  assert.ok(found.url.length <= 6000 && encodeURIComponent(found.url).length <= 6000);
  const url = new URL(found.url);
  assert.equal(url.origin + url.pathname, "https://github.com/invented/thing/issues/new");
  assert.deepEqual([...url.searchParams.keys()], ["title", "body"]);
  assert.equal(url.searchParams.get("title"), found.title);
  return url.searchParams.get("body") ?? "";
}

test("an issue says what failed and what repaired it", () => {
  const found = issue([step("repaired", { ...LOCK, output: "npm error EUSAGE\n" }), step("works")], {}, { node: "v22.20.0", npm: "`@x`" });
  assert.equal(found.title, "`npm ci` from the README fails on a fresh machine");
  assert.equal(found.body, [
    `I typed the commands from the README into a fresh machine at commit \`${repo().sha}\`. One of them failed.`,
    "```sh\nnpm ci\n```",
    LOCK.cause,
    "The end of the output:",
    "```text\nnpm error EUSAGE\n```",
    "I tried this and it worked:",
    "```sh\nnpm install --no-audit --no-fund\n```",
    LOCK.advice,
    "On that machine: node `v22.20.0`.",
    "Found by Momos, which types READMEs into a fresh machine.",
  ].join("\n\n"));
  assert.equal(bodyInUrl(found), found.body);
});

test("a repair that didn't work is not in the issue", () => {
  const { body } = issue([step("broken", { cause: "No.", advice: "Yes.", tried: ["npm run secret-idea"] }), step("blocked")]);
  assert.doesNotMatch(body, /secret-idea|it worked|On that machine/);
  assert.match(body, /I never got to one later command\./);
});

test("no issue without a failure, no address where it can't go", () => {
  assert.equal(writeIssue({ facts: repo(), steps: [step("works"), step("skipped")], example: false }), null);
  assert.equal(issue([step("broken")], { hasIssues: false }).url, null);
  assert.equal(issue([step("broken")], { archived: true }).url, null);
  const example = writeIssue({ facts: repo(), steps: [step("broken")], example: true });
  assert.match(example?.body ?? "", /^I typed the commands from the README on a laptop at commit /);
  assert.equal(example?.title, "`npm ci` from the README fails on a laptop");
  assert.equal(example?.url, null);
  assert.match(example?.body ?? "", /recorded example/);
});

test("hostile text can't leave its fence, mention people or break the title", () => {
  const found = issue([step("broken", {
    command: `echo \`\`\`\`\n@somebody ${"x".repeat(100)}`,
    output: "\u001b[31m`````\n@everybody\n\ud800",
    cause: "Ask @somebody, <b>not</b> `@scope/pkg`.",
    advice: "``@team`",
  })]);
  assert.equal(found.title.split("`").length, 3);
  assert.doesNotMatch(found.title, /\n/);
  assert.ok(Array.from(found.title).length <= 62 + " from the README fails on a fresh machine".length);
  assert.match(found.body, /\n`{6}text\n/);
  assert.match(found.body, /\n`{5}sh\n/);
  assert.match(found.body, /Ask @\u200bsomebody, &lt;b>not&lt;\/b> `@scope\/pkg`\./);
  assert.match(found.body, /``@\u200bteam`/);
  assert.doesNotMatch(found.body, /\u001b/);
  bodyInUrl(found);
});

test("only the last 30 lines of output", () => {
  const output = Array.from({ length: 50 }, (_, index) => `row ${index + 1}`).join("\n");
  const { body } = issue([step("broken", { output })]);
  assert.match(body, /```text\nrow 21\n/);
  assert.match(body, /row 50\n```/);
});

test("output that is cut starts on a whole line where there is one", () => {
  const output = (text: string) => /```text\n([^]*?)\n```/.exec(issue([step("broken", { output: text })]).body)?.[1];
  assert.equal(output(`${"a".repeat(50)}\n${"b".repeat(3990)}\nend`), `${"b".repeat(3990)}\nend`);
  assert.equal(output("x".repeat(5000)), "x".repeat(4000));
  assert.equal(output("x".repeat(4000)), "x".repeat(4000));
});

test("a long issue is shortened for the address only: output first, then steps", () => {
  const output = Array.from({ length: 30 }, (_, index) => `${index} ${"\u{1f9f6}".repeat(30)}`).join("\n");
  const long = issue([step("broken", { output, cause: "Because." })]);
  assert.ok(long.body.includes(output));
  assert.match(bodyInUrl(long), /Because\./);
  assert.doesNotMatch(bodyInUrl(long), /\ufffd/);

  const many = issue(Array.from({ length: 8 }, (_, index) =>
    step("repaired", { ...LOCK, line: index + 1, command: `echo ${index} ${"a b ".repeat(200)}`, output })));
  const short = bodyInUrl(many);
  assert.match(short, /README, line 1\n/);
  assert.match(short, /\d more failed too\. There was no room for them here\./);
  assert.doesNotMatch(short, /The end of the output/);
});

test("even the worst command gets an address", () => {
  bodyInUrl(issue([step("broken", { command: "\u{1f9f6}".repeat(500), cause: "\u{1f9f6}".repeat(900), output: "`".repeat(4000) })]));
});

test("a forgotten tool is not a death", () => {
  const steps = [step("repaired", { missing: "pnpm" }), step("works"), step("repaired", { missing: "cargo" })];
  const words = writeWords({ name: "thing", steps, marks: marks(95) });
  assert.equal(words.headline, "It forgot to mention pnpm and cargo.");
  assert.equal(words.summary, "All 3 commands in the README of thing work, once pnpm and cargo are there. The README never says so. I installed them myself, because somebody had to.");
  const worse = writeWords({ name: "thing", steps: [...steps, step("broken")], marks: marks(60) });
  assert.equal(worse.headline, "So close. So broken.");
});

test("what he adds is about this project, and only from its own marks", () => {
  const life = (id: string, got: number, reason: string) => ({ id, got, max: 5, reason, advice: got ? null : "y" });
  const about = (project: ProjectView, marks: ReturnType<typeof life>[]) =>
    writeWords({ name: "x", steps: [step("works")], project, marks: { score: 90, groups: [{ id: "life", title: "", got: 0, max: 20, marks }] } }).summary;
  const game: ProjectView = { kind: "game", label: "a game", about: "Jump.", stack: [] };
  const said = about(game, [life("numbers", 5, "`npm start` printed 4 of 4."), life("controls", 0, "It doesn't say which keys."), life("ci", 0, "No workflow.")]);
  assert.match(said, /^I take x for a game\. /);
  assert.match(said, /npm start printed 4 of 4\. I compared them hoping otherwise\. It doesn't say which keys\.$/);
  // A general mark is not a remark about this project, and what he can't name he doesn't name.
  assert.doesNotMatch(about({ ...game, kind: "other", label: "a project" }, [life("ci", 0, "No workflow.")]), /I take|No workflow\.$/);
});
