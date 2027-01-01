import assert from "node:assert/strict";
import { test } from "node:test";
import { computeMarks, NO_README } from "../src/marks.ts";
import type { Commits, FoundCommand, Mark, Marks, ReadmeReading, RepoFacts, Step, StepState } from "../src/types.ts";

const NOW = Date.UTC(2026, 11, 30, 12);
// 364 days, 52 whole weeks, the last one holding NOW (a Wednesday).
const FROM = "2026-01-04";

function calendar(...indexes: number[]): Commits {
  const days = new Array<number>(364).fill(0);
  for (const index of indexes) days[index] = 1;
  return { from: FROM, days, partial: false };
}

function facts(change: Partial<RepoFacts> = {}): RepoFacts {
  return {
    owner: "invented", name: "thing", fullName: "invented/thing", url: "https://github.com/invented/thing",
    sha: "a".repeat(40), description: "A thing", language: "TypeScript", license: "MIT", archived: false, hasIssues: true,
    readme: { path: "README.md", text: "# thing" },
    files: ["package.json", "package-lock.json", "tests/a.test.ts", ".github/workflows/ci.yml"],
    filesTruncated: false, commits: calendar(300, 340), via: "example", ...change,
  };
}

function step(state: StepState, index = 1): Step {
  return {
    id: `s${index}`, command: "npm ci", line: index, state, port: null, exit: null, cause: null, advice: null,
    repair: null, tried: [], note: null, output: "", seconds: null,
  };
}

function reading(steps: Step[], signs: Partial<ReadmeReading["signs"]> = {}): ReadmeReading {
  const commands: FoundCommand[] = steps.map((each) => ({ id: each.id, text: each.command, run: each.command, line: each.line, skip: null }));
  return {
    commands, more: 0,
    signs: { saysWhat: true, hasCommands: true, saysNeeds: true, saysResult: true, saysFinished: false, ...signs },
  };
}

function judge(states: StepState[], change: Partial<RepoFacts> = {}, signs: Partial<ReadmeReading["signs"]> = {}): Marks {
  const steps = states.map((state, index) => step(state, index + 1));
  const marks = computeMarks({ facts: facts(change), reading: reading(steps, signs), steps, now: NOW });
  checkSums(marks);
  return marks;
}

function mark(marks: Marks, id: string): Mark {
  const [group, name] = id.split(".");
  const found = marks.groups.find((each) => each.id === group)?.marks.find((each) => each.id === name);
  assert.ok(found, id);
  return found;
}

function checkSums(marks: Marks): void {
  let total = 0;
  for (const group of marks.groups) {
    assert.equal(group.got, group.marks.reduce((sum, each) => sum + each.got, 0));
    assert.equal(group.max, group.marks.reduce((sum, each) => sum + each.max, 0));
    total += group.got;
    for (const each of group.marks) {
      assert.ok(each.got >= 0 && each.got <= each.max);
      assert.notEqual(each.reason, "");
      assert.equal(typeof each.advice === "string", each.got < each.max, each.id);
    }
  }
  if (marks.score !== null) assert.equal(marks.score, total);
}

test("a repo with nothing wrong gets 100", () => {
  const marks = judge(["works", "works", "works"]);
  assert.equal(marks.score, 100);
  assert.deepEqual(marks.groups.map((group) => [group.id, group.max]), [["works", 40], ["readme", 20], ["repo", 20], ["life", 20]]);
  assert.equal(mark(marks, "works.commands").reason, "All 3 README commands work");
});

test("commands beyond the first ten are not claimed to work", () => {
  const reason = (states: StepState[]) => {
    const steps = states.map((state, index) => step(state, index + 1));
    return mark(computeMarks({ facts: facts(), reading: { ...reading(steps), more: 4 }, steps, now: NOW }), "works.commands").reason;
  };
  assert.equal(reason(["works", "works", "works"]), "All 3 README commands I typed work");
  assert.equal(reason(["works", "broken", "blocked"]), "1 of 3 README commands works, and I never got to the rest");
});

test("a repo with nothing right gets 0 and advice for every mark", () => {
  const marks = judge([], {
    readme: null, license: null, description: " ", commits: calendar(), files: ["package.json", "node_modules/a/index.js"],
  }, { saysWhat: false, hasCommands: false, saysNeeds: false, saysResult: false });
  assert.equal(marks.score, 0);
  assert.equal(mark(marks, "works.commands").reason, NO_README);
  assert.equal(marks.groups.flatMap((group) => group.marks).filter((each) => each.advice !== null).length, 13);
});

test("command points and tallies", () => {
  const cases: [StepState[], number, string][] = [
    [["repaired", "works", "skipped"], 25, "1 of 2 README commands work, 1 more after a repair"],
    [["works", "broken", "blocked"], 13, "1 of 3 README commands works, and I never got to the last one"],
    [["works", "works", "broken"], 27, "2 of 3 README commands work"],
    [["works", "works"], 40, "Both README commands work"],
    [["works"], 40, "The only README command works"],
    [["repaired"], 10, "The only README command works, but only after a repair"],
    [["broken"], 0, "The only README command doesn't work"],
    [["broken", "blocked", "blocked"], 0, "None of the 3 README commands works, and I never got to the last 2"],
    [["repaired", "repaired"], 10, "None of the 2 README commands works as written, 2 do after a repair"],
    [["works", "repaired", "broken", "blocked"], 13, "1 of 4 README commands work, 1 more after a repair, and I never got to the last one"],
  ];
  for (const [states, got, reason] of cases) {
    const found = mark(judge(states), "works.commands");
    assert.equal(found.got, got, states.join());
    assert.equal(found.reason, reason);
  }
});

test("skipped commands cost nothing", () => {
  assert.equal(judge(["works", "skipped", "skipped"]).score, 100);
});

test("nothing judged fairly means no score, but the other groups stay", () => {
  const marks = judge(["skipped", "skipped"]);
  assert.equal(marks.score, null);
  assert.deepEqual(mark(marks, "works.commands"), {
    id: "commands", got: 0, max: 0, reason: "None of the commands could be judged fairly.", advice: null,
  });
  assert.equal(marks.groups[1]?.got, 20);
});

test("a README without commands loses the 40", () => {
  const marks = judge([]);
  assert.equal(marks.score, 60);
  assert.equal(mark(judge([], { readme: null }, { saysWhat: false }), "readme.what").reason, "There is no README.");
  assert.equal(mark(judge([], {}, { saysWhat: false }), "readme.what").reason, "The first lines don't say what this is.");
  assert.equal(mark(marks, "works.commands").reason, "The README has no command I could type.");
});

test("licence", () => {
  assert.equal(mark(judge(["works"]), "repo.licence").reason, "There is a licence: MIT.");
  assert.equal(mark(judge(["works"], { license: null }), "repo.licence").reason, "No licence.");
  assert.equal(mark(judge(["works"], { license: "NOASSERTION" }), "repo.licence").reason, "There is a licence, though not one GitHub recognises.");
  assert.equal(mark(judge(["works"], { license: "<b>x</b>" }), "repo.licence").reason, "There is a licence.");
});

test("pinned", () => {
  const cases: [string[], number][] = [
    [["readme.md"], 5],
    [["package.json"], 0],
    [["app/package.json", "app/pnpm-lock.yaml"], 5],
    [["package.json", "bun.lock"], 5],
    [["package.json", "yarn.lock", "Cargo.toml"], 0],
    [["Cargo.toml", "Cargo.lock"], 5],
    [["go.mod"], 5],
    [["Gemfile"], 0],
    [["pyproject.toml"], 0],
    [["pyproject.toml", "uv.lock"], 5],
    [["requirements.txt"], 5],
    [["package.json", "node_modules/a/yarn.lock"], 0],
    [["index.js", "node_modules/a/package.json"], 5],
  ];
  for (const [files, got] of cases) assert.equal(mark(judge(["works"], { files }), "repo.pinned").got, got, files.join());
  assert.equal(mark(judge(["works"], { files: ["a.txt"] }), "repo.pinned").reason, "There is nothing to pin.");
  for (const files of [["go.mod"], ["Cargo.toml", "Cargo.lock"]]) {
    assert.equal(mark(judge(["works"], { files }), "repo.pinned").reason, "The versions are pinned.");
  }
  assert.equal(mark(judge(["works"], { files: ["package.json", "Gemfile"] }), "repo.pinned").reason, "package.json and Gemfile have no lockfile.");
});

test("clean", () => {
  assert.equal(mark(judge(["works"], { files: [".env.example", ".env.sample", "src/env.ts"] }), "repo.clean").got, 5);
  const one = mark(judge(["works"], { files: ["app/.env"] }), "repo.clean");
  assert.equal(one.reason, ".env is in git.");
  assert.equal(one.advice, "Remove .env from git and add it to .gitignore.");
  const many = mark(judge(["works"], { files: ["x/.DS_Store", "node_modules/a/.env", "p/__pycache__/a.pyc"] }), "repo.clean");
  assert.equal(many.advice, "Remove .DS_Store, __pycache__ and node_modules from git and add them to .gitignore.");
});

test("tests", () => {
  for (const file of ["test/a.js", "src/__tests__/a.js", "a.spec.ts", "pkg/a_test.go", "test_a.py", "src/FooTest.java", "test.js"]) {
    assert.equal(mark(judge(["works"], { files: [file] }), "repo.tests").got, 5, file);
  }
  for (const file of ["src/latest.js", "contest.py", "testimonials.html", "node_modules/a/test/a.js", "docs/protest/a.md"]) {
    assert.equal(mark(judge(["works"], { files: [file] }), "repo.tests").got, 0, file);
  }
});

test("Rust keeps its tests where file names don't show them", () => {
  const rust = mark(judge(["works"], { files: ["Cargo.toml", "Cargo.lock", "src/lib.rs"] }), "repo.tests");
  assert.equal(rust.got, 5);
  assert.match(rust.reason, /^Rust often keeps its tests inside the code/);
  assert.equal(mark(judge(["works"], { files: ["Cargo.toml", "src/lib.rs", "tests/a.rs"] }), "repo.tests").reason, "There are tests.");
  for (const files of [["Cargo.toml"], ["src/lib.rs"], ["package.json", "node_modules/a/Cargo.toml", "node_modules/a/lib.rs"]]) {
    assert.equal(mark(judge(["works"], { files }), "repo.tests").got, 0, files.join());
  }
});

test("an archived repo may rest", () => {
  const marks = judge(["works"], { archived: true, commits: calendar() });
  assert.equal(marks.score, 100);
  assert.equal(mark(marks, "life.recent").reason, "It is archived on GitHub, so it may rest.");
  assert.equal(mark(marks, "life.rhythm").reason, "It is archived on GitHub, so I don't ask for more commits.");
  assert.equal(mark(judge(["works"], { archived: true }), "life.recent").reason, "Somebody was here in the last six months.");
});

test("a workflow in any case and place that runs one", () => {
  for (const file of [".github/workflows/CI.yaml", ".gitlab-ci.yml", ".circleci/config.yml", "Jenkinsfile"]) {
    assert.equal(mark(judge(["works"], { files: [file] }), "life.ci").got, 5, file);
  }
  for (const file of [".github/FUNDING.yml", "docs/.github/workflows/a.yml", ".github/workflows/README.md"]) {
    assert.equal(mark(judge(["works"], { files: [file] }), "life.ci").got, 0, file);
  }
});

test("signs of life", () => {
  // NOW is day 360. 182 days before it is day 178.
  assert.equal(mark(judge(["works"], { commits: calendar(178, 100) }), "life.recent").got, 5);
  const old = judge(["works"], { commits: calendar(177) });
  assert.equal(mark(old, "life.recent").got, 0);
  assert.equal(mark(old, "life.rhythm").reason, "All of the year's commits are from one day.");
  const finished = judge(["works"], { commits: calendar() }, { saysFinished: true });
  assert.equal(finished.score, 100);
});

test("what GitHub won't show costs nothing", () => {
  const hidden = judge(["works"], { commits: null });
  assert.equal(hidden.score, 100);
  assert.equal(mark(hidden, "life.recent").reason, "GitHub wouldn't show me the commits, so you get these.");
  assert.equal(mark(judge(["works"], { commits: { ...calendar(360), partial: true } }), "life.rhythm").got, 5);

  const cut = judge(["works"], { files: ["package.json"], filesTruncated: true });
  assert.equal(cut.score, 100);
  assert.equal(mark(cut, "repo.tests").reason, "Too many files to look through, so you get this.");
  const whole = judge(["works"], { files: ["package.json", "package-lock.json"], filesTruncated: true });
  assert.equal(mark(whole, "repo.pinned").reason, "The versions are pinned.");
  // What was found still counts.
  assert.equal(mark(judge(["works"], { files: [".env"], filesTruncated: true }), "repo.clean").got, 0);
});

test("a tool the README forgot costs points once, not twice", () => {
  const steps = [{ ...step("repaired", 1), missing: "pnpm" }, step("works", 2), { ...step("repaired", 3), missing: "cargo" }];
  const marks = computeMarks({ facts: facts(), reading: reading(steps), steps, now: NOW });
  checkSums(marks);
  const works = mark(marks, "works.commands");
  assert.equal(works.got, 40);
  assert.equal(works.reason, "All 3 README commands work, once pnpm and cargo are installed");
  assert.equal(works.advice, null);
  // Even if the README names something else that it needs.
  const needs = mark(marks, "readme.needs");
  assert.equal(needs.got, 0);
  assert.equal(needs.reason, "It doesn't say that pnpm and cargo must be installed first.");
  assert.equal(marks.score, 95);
});

test("a real fault beside a forgotten tool still costs what it did", () => {
  const steps = [{ ...step("repaired", 1), missing: "pnpm" }, step("repaired", 2), step("broken", 3), step("blocked", 4)];
  const marks = computeMarks({ facts: facts(), reading: reading(steps), steps, now: NOW });
  assert.equal(mark(marks, "works.commands").got, 13);
});
