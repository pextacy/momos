// Points out of 100. Pure: facts, reading and recorded steps in, marks out.
// Every mark has a reason, every lost point has advice, and what Momos couldn't
// see or couldn't judge never costs anything.

import { projectMarks, understand } from "./project.ts";
import type { Mark, MarkGroup, MarkGroupId, Marks, ProjectView, ReadmeReading, RepoFacts, Step } from "./types.ts";

type MarksInput = { facts: RepoFacts; reading: ReadmeReading; steps: Step[]; now: number };

/** The reason of the first mark when there is no README at all. words.ts looks for it. */
export const NO_README = "There is no README, so there was nothing to type.";

const TOO_MANY = "Too many files to look through, so you get this.";
const NO_COMMITS_SHOWN = "GitHub wouldn't show me the commits, so you get these.";
const DAY = 86_400_000;
const HALF_YEAR_DAYS = 26 * 7;

/** Names from outside go into a sentence only in this form. */
const SAFE = /^[A-Za-z0-9@_][A-Za-z0-9@_./+-]{0,99}$/;

export function computeMarks(input: MarksInput): Marks {
  const { facts, reading, steps, now } = input;
  const project = understand(facts, steps);
  const commands = commandsMark(facts, reading, steps);
  const files = facts.files.map((path) => path.split("/").filter((part) => part !== ""));

  const groups = [
    group("works", "It works", [commands]),
    group("readme", "The README", readmeMarks(facts, reading, missingTools(steps))),
    group("repo", "The repo", [
      licenceMark(facts),
      pinnedMark(files, facts.filesTruncated),
      cleanMark(files, facts.filesTruncated),
      testsMark(files, facts.filesTruncated),
    ]),
    group("life", project.kind === "other" ? "Signs of life" : `As ${project.label}`, forItsKind(facts, reading, steps, project, now)),
  ];
  // max 0 means that nothing could be judged fairly, so there is no score.
  const score = commands.max === 0 ? null : groups.reduce((sum, each) => sum + each.got, 0);
  return { score, groups };
}

function group(id: MarkGroupId, title: string, marks: Mark[]): MarkGroup {
  return {
    id,
    title,
    got: marks.reduce((sum, mark) => sum + mark.got, 0),
    max: marks.reduce((sum, mark) => sum + mark.max, 0),
    marks,
  };
}

function full(id: string, reason: string): Mark {
  return { id, got: 5, max: 5, reason, advice: null };
}

function lost(id: string, reason: string, advice: string): Mark {
  return { id, got: 0, max: 5, reason, advice };
}

// ---------------------------------------------------------------- it works

function commandsMark(facts: RepoFacts, reading: ReadmeReading, steps: Step[]): Mark {
  const id = "commands";
  if (steps.length === 0 && reading.commands.length === 0) {
    return {
      id,
      got: 0,
      max: 40,
      reason: facts.readme === null ? NO_README : "The README has no command I could type.",
      advice: "Write down the commands that start it, in order.",
    };
  }
  const count = (state: Step["state"]) => steps.filter((step) => step.state === state).length;
  const works = count("works");
  const blocked = count("blocked");
  const counted = works + count("repaired") + blocked + count("broken");
  if (counted === 0) {
    return { id, got: 0, max: 0, reason: "None of the commands could be judged fairly.", advice: null };
  }
  // A tool that nobody mentioned is a fault of the README, and is charged there. The command is right.
  const tools = missingTools(steps);
  const right = works + steps.filter((step) => step.missing !== undefined).length;
  const wrong = counted - right - blocked - count("broken");
  const got = Math.round((40 * right + 10 * wrong) / counted);
  return {
    id,
    got,
    max: 40,
    reason: tally(counted, right, wrong, blocked, reading.more) + (tools.length > 0 ? `, once ${list(tools)} ${tools.length === 1 ? "is" : "are"} installed` : ""),
    advice: got < 40 ? "Repair the first broken command. The rest often follows." : null,
  };
}

/** What had to be installed although the README never mentions it. */
export function missingTools(steps: Step[]): string[] {
  return [...new Set(steps.flatMap((step) => (step.state === "repaired" ? step.missing?.split(" and ") ?? [] : [])))];
}

function tally(counted: number, works: number, repaired: number, blocked: number, more: number): string {
  if (counted === 1) {
    if (works === 1) return "The only README command works";
    return repaired === 1 ? "The only README command works, but only after a repair" : "The only README command doesn't work";
  }
  if (works === counted && more > 0) return `All ${counted} README commands I typed work`;
  if (works === counted) return counted === 2 ? "Both README commands work" : `All ${counted} README commands work`;

  let text: string;
  if (works === 0) {
    text = `None of the ${counted} README commands works`;
    if (repaired > 0) text += ` as written, ${repaired} ${repaired === 1 ? "does" : "do"} after a repair`;
  } else {
    text = `${works} of ${counted} README commands ${works === 1 && repaired === 0 ? "works" : "work"}`;
    if (repaired > 0) text += `, ${repaired} more after a repair`;
  }
  if (blocked > 0) text += more > 0 ? ", and I never got to the rest" : `, and I never got to the last ${blocked === 1 ? "one" : blocked}`;
  return text;
}

// ---------------------------------------------------------------- the README

function readmeMarks(facts: RepoFacts, { signs }: ReadmeReading, tools: string[]): Mark[] {
  const none = facts.readme === null;
  const mark = (id: string, ok: boolean, yes: string, no: string, advice: string) =>
    ok ? full(id, yes) : lost(id, none ? "There is no README." : no, advice);
  return [
    mark("what", signs.saysWhat, "It says what this is in the first lines.",
      "The first lines don't say what this is.",
      "Say in two sentences what this is, before the badges."),
    mark("commands", signs.hasCommands, "The commands are in a code block, ready to copy.",
      "There are no commands in a code block.",
      "Put the commands in a code block, so they can be copied."),
    mark("needs", signs.saysNeeds && tools.length === 0, "It names what must be installed first.",
      tools.length > 0 ? `It doesn't say that ${list(tools)} must be installed first.` : "It doesn't say what must be installed first.",
      "Name what must be installed first, with versions."),
    mark("result", signs.saysResult, "It shows what you get at the end.",
      "It doesn't show what you get at the end.",
      "Show what you get at the end: a picture, an address, a line of output."),
  ];
}

// ---------------------------------------------------------------- the repo

function licenceMark({ license }: RepoFacts): Mark {
  if (license === null) {
    return lost("licence", "No licence.", "Add a LICENSE file. Without one nobody may use this.");
  }
  if (license === "NOASSERTION") return full("licence", "There is a licence, though not one GitHub recognises.");
  return full("licence", SAFE.test(license) ? `There is a licence: ${license}.` : "There is a licence.");
}

// go.mod is missing on purpose: without go.sum it may simply have no requirements.
const MANIFESTS: { name: RegExp; label: string; lock: RegExp }[] = [
  {
    name: /^package\.json$/,
    label: "package.json",
    lock: /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/,
  },
  { name: /^cargo\.toml$/, label: "Cargo.toml", lock: /^cargo\.lock$/ },
  { name: /^gemfile$/, label: "Gemfile", lock: /^gemfile\.lock$/ },
  // requirements.txt counts as its own lockfile, so only pyproject.toml can be loose.
  { name: /^(pyproject\.toml|requirements\.txt)$/, label: "pyproject.toml", lock: /^(uv\.lock|poetry\.lock|pdm\.lock|pipfile\.lock|requirements.*\.txt)$/ },
];

const INSTALLED = new Set(["node_modules", ".venv", "venv", "vendor", "site-packages"]);

/** Only what the project wrote itself: an installed package brings its own manifests and tests. */
function ownFiles(files: string[][]): string[][] {
  return files.filter((parts) => !parts.slice(0, -1).some((part) => INSTALLED.has(part.toLowerCase())));
}

function pinnedMark(files: string[][], truncated: boolean): Mark {
  const names = new Set(ownFiles(files).map((parts) => (parts.at(-1) ?? "").toLowerCase()));
  const has = (pattern: RegExp) => [...names].some((name) => pattern.test(name));
  const present = MANIFESTS.filter((manifest) => has(manifest.name));
  const loose = present.filter((manifest) => !has(manifest.lock)).map((manifest) => manifest.label);
  if (truncated && (loose.length > 0 || present.length === 0)) return full("pinned", TOO_MANY);
  if (loose.length > 0) {
    return lost("pinned", `${list(loose)} ${loose.length === 1 ? "has" : "have"} no lockfile.`,
      "Commit the lockfile, so everybody installs the same thing.");
  }
  if (present.length === 0 && !names.has("go.mod")) return full("pinned", "There is nothing to pin.");
  return full("pinned", "The versions are pinned.");
}

function cleanMark(files: string[][], truncated: boolean): Mark {
  const found = new Set<string>();
  for (const parts of files) {
    const lower = parts.map((part) => part.toLowerCase());
    const name = lower.at(-1) ?? "";
    const folders = lower.slice(0, -1);
    for (const folder of ["node_modules", "__pycache__", ".venv"]) {
      if (folders.includes(folder)) found.add(folder);
    }
    // What an installed package carries inside is not a second offence.
    if (folders.some((folder) => INSTALLED.has(folder))) continue;
    if (name === ".env" || name === ".env.local") found.add(name);
    if (name === ".ds_store") found.add(".DS_Store");
  }
  if (found.size > 0) {
    const names = [...found].sort();
    return lost("clean", `${list(names)} ${names.length === 1 ? "is" : "are"} in git.`,
      `Remove ${list(names)} from git and add ${names.length === 1 ? "it" : "them"} to .gitignore.`);
  }
  return full("clean", truncated ? TOO_MANY : "Nothing in git that shouldn't be there.");
}

const TEST_FOLDERS = new Set(["test", "tests", "__tests__", "spec", "specs", "e2e"]);

function isTest(parts: string[]): boolean {
  const name = parts.at(-1) ?? "";
  return (
    parts.slice(0, -1).some((part) => TEST_FOLDERS.has(part.toLowerCase())) ||
    /[._-](test|spec)\.[a-z0-9]+$/i.test(name) ||
    /^tests?([_-].*)?\.[a-z0-9]+$/i.test(name) ||
    /[a-z0-9](Test|Tests|Spec)\.[a-z]+$/.test(name)
  );
}

function testsMark(files: string[][], truncated: boolean): Mark {
  if (ownFiles(files).some(isTest)) return full("tests", "There are tests.");
  if (truncated) return full("tests", TOO_MANY);
  const own = ownFiles(files).map((parts) => (parts.at(-1) ?? "").toLowerCase());
  if (own.includes("cargo.toml") && own.some((name) => name.endsWith(".rs"))) {
    return full("tests", "Rust often keeps its tests inside the code, where I didn't look, so you get this.");
  }
  return lost("tests", "No tests.", "Add one test, even a small one.");
}

// ---------------------------------------------------------------- what counts for this one

const KIND_MARKS = 4;

/** Four marks that depend on what it is. General ones only fill the places that are left. */
function forItsKind(facts: RepoFacts, reading: ReadmeReading, steps: Step[], project: ProjectView, now: number): Mark[] {
  const own = projectMarks(facts, steps, project.kind, KIND_MARKS);
  const general = [() => ciMark(facts), () => recentMark(facts, reading, now), () => aboutMark(facts), () => rhythmMark(facts, reading)];
  return [...own, ...general.slice(0, KIND_MARKS - own.length).map((mark) => mark())];
}

function recentMark({ archived, commits }: RepoFacts, { signs }: ReadmeReading, now: number): Mark {
  const id = "recent";
  if (commits === null) return full(id, NO_COMMITS_SHOWN);
  const start = Date.parse(`${commits.from}T00:00:00Z`);
  const recent = commits.days.some((count, index) => {
    if (count <= 0) return false;
    if (Number.isNaN(start)) return index >= commits.days.length - HALF_YEAR_DAYS;
    // The end of that day, so a commit on the border counts.
    return start + (index + 1) * DAY > now - HALF_YEAR_DAYS * DAY;
  });
  if (recent) return full(id, "Somebody was here in the last six months.");
  if (archived) return full(id, "It is archived on GitHub, so it may rest.");
  if (signs.saysFinished) return full(id, "It says it is finished, so it may rest.");
  return lost(id, "No commit in the last six months.", "If it is finished, say so in the README. If not, touch it.");
}

function rhythmMark({ archived, commits }: RepoFacts, { signs }: ReadmeReading): Mark {
  const id = "rhythm";
  if (commits === null) return full(id, NO_COMMITS_SHOWN);
  const days = commits.days.filter((count) => count > 0).length;
  if (days >= 2) return full(id, `Commits on ${days} days of the last year.`);
  if (archived) return full(id, "It is archived on GitHub, so I don't ask for more commits.");
  if (signs.saysFinished) return full(id, "It says it is finished, so I don't ask for more commits.");
  // The page cap was reached before the year was over. That limit is his, not the repo's.
  if (commits.partial) return full(id, "Too many commits to count, so you get this.");
  return lost(id, days === 1 ? "All of the year's commits are from one day." : "No commit in the last year.",
    "Commit as you go. One big commit tells no story.");
}

const CI = [
  /^\.github\/workflows\/[^/]+\.ya?ml$/,
  /^\.gitlab-ci\.ya?ml$/,
  /^\.(circleci|buildkite|woodpecker)\/./,
  /^\.(travis|drone|woodpecker|cirrus|appveyor)\.ya?ml$/,
  /^(appveyor|azure-pipelines|bitbucket-pipelines)\.ya?ml$/,
  /^jenkinsfile$/,
];

function ciMark({ files, filesTruncated }: RepoFacts): Mark {
  if (files.some((path) => CI.some((pattern) => pattern.test(path.toLowerCase())))) {
    return full("ci", "A workflow is set up.");
  }
  if (filesTruncated) return full("ci", TOO_MANY);
  return lost("ci", "No workflow checks anything.", "Let a workflow run the README's commands on every push.");
}

function aboutMark({ description }: RepoFacts): Mark {
  return description !== null && description.trim() !== ""
    ? full("about", "The description on GitHub is filled in.")
    : lost("about", "The description on GitHub is empty.",
        "Fill in the description on GitHub. It is the first thing people read.");
}

/** "a", "a and b", "a, b and c" */
export function list(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
