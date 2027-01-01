// Records the examples: node scripts/record.ts
// Types the README of every invented project in examples/repos/ into a local bench, for real,
// and writes what came out to examples/verdicts/. Takes about half a minute, needs no network.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { computeMarks } from "../src/marks.ts";
import { understand } from "../src/project.ts";
import { parseReadme } from "../src/readme.ts";
import { runTrial } from "../src/trial.ts";
import type { TrialOptions } from "../src/trial.ts";
import type { Commits, RepoFacts, StepState, Verdict } from "../src/types.ts";
import { writeIssue, writeWords } from "../src/words.ts";
import { createLocalBench, REPOS } from "./local-bench.ts";

export const VERDICTS: string = join(dirname(REPOS), "verdicts");

export const NOTE =
  "Recorded example. The project is invented and so is its calendar. " +
  "The commands really ran, on a laptop and not on a Sprite.";

/** What each example is there to show. A recording that shows something else is not written. */
export const EXAMPLES: Record<string, StepState[]> = {
  "tea-timer": ["works", "works", "works"],
  "cookie-swap": ["repaired", "works", "skipped"],
  "weekend-project": ["works", "broken", "blocked"],
};

/** examples/repos/<name>.facts.json: what GitHub would say. One string of 7 digits per week. */
type FactsFile = Pick<RepoFacts, "description" | "language" | "license" | "sha"> & {
  commits: { from: string; weeks: string[] };
};

export function readFacts(name: string): RepoFacts {
  const facts = JSON.parse(readFileSync(join(REPOS, `${name}.facts.json`), "utf8")) as FactsFile;
  const folder = join(REPOS, name);
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== ".DS_Store")
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
  const commits: Commits = {
    from: facts.commits.from,
    days: facts.commits.weeks.flatMap((week) => [...week].map(Number)),
    partial: false,
  };
  return {
    owner: "invented",
    name,
    fullName: `invented/${name}`,
    url: "", // there is no such address
    sha: facts.sha,
    description: facts.description,
    language: facts.language,
    license: facts.license,
    archived: false,
    hasIssues: true,
    readme: { path: "README.md", text: readFileSync(join(folder, "README.md"), "utf8") },
    files,
    filesTruncated: false,
    commits,
    via: "example",
  };
}

/** The invented calendar has an end. Marks are given as of then, or a later recording would find the repo dead. */
export function judgedAt(facts: RepoFacts, now: number): number {
  const end = Date.parse(`${facts.commits?.from ?? ""}T00:00:00Z`) + 364 * 86_400_000;
  return Number.isNaN(end) ? now : Math.min(now, end);
}

export async function record(
  name: string,
  options: Pick<TrialOptions, "limits"> & { say?: (line: string) => void } = {},
): Promise<Verdict> {
  const facts = readFacts(name);
  const reading = parseReadme(facts.readme?.text ?? "", facts);
  const createdAt = new Date().toISOString();
  const bench = createLocalBench(join(REPOS, name));
  try {
    const said = new Set<string>();
    const result = await runTrial({
      bench,
      facts,
      reading,
      codeScript: bench.codeScript,
      ...(options.limits ? { limits: options.limits } : {}),
      onUpdate({ steps }) {
        for (const step of steps) {
          const line = `  ${step.command.split("\n")[0]}: ${step.state}`;
          if (step.state === "waiting" || said.has(line)) continue;
          said.add(line);
          options.say?.(line);
        }
      },
    });
    if (result.failure) throw new Error(`${name}: ${result.failure.message}`);

    // First without this computer's paths, then the marks and words, so that these have none either.
    const steps = JSON.parse(bench.hide(JSON.stringify(result.steps))) as typeof result.steps;
    const got = steps.map((step) => step.state);
    const want = EXAMPLES[name] ?? [];
    if (got.join() !== want.join()) {
      const why = steps.map((step) => `${step.command}: ${step.state}. ${step.cause ?? ""}\n${step.output}`).join("\n");
      throw new Error(`${name}: expected ${want.join(", ")}, got ${got.join(", ")}\n${why}`);
    }
    const marks = computeMarks({ facts, reading, steps, now: judgedAt(facts, Date.now()) });
    const project = understand(facts, steps);
    const verdict: Verdict = {
      id: `example-${name}`,
      phase: "done",
      repo: facts.fullName,
      url: "",
      sha: facts.sha,
      createdAt,
      finishedAt: new Date().toISOString(),
      ahead: 0,
      words: writeWords({ name, steps, marks, project, example: true }),
      project,
      steps,
      more: reading.more,
      marks,
      issue: writeIssue({ facts, steps, example: true, tools: result.tools }),
      commits: facts.commits,
      tools: result.tools,
      failure: null,
      example: { note: NOTE },
    };
    return JSON.parse(bench.hide(JSON.stringify(verdict))) as Verdict;
  } finally {
    await bench.destroy();
  }
}

/** JSON with the calendar on one line. Raw line breaks never occur inside a JSON string, so only lists match. */
function layOut(verdict: Verdict): string {
  return JSON.stringify(verdict, null, 2).replace(/\[\n\s+\d+(?:,\n\s+\d+)*\n\s+\]/g, (list) => list.replace(/\s+/g, ""));
}

async function main(): Promise<void> {
  const verdicts: Verdict[] = [];
  for (const name of Object.keys(EXAMPLES)) {
    console.log(`invented/${name}`);
    const verdict = await record(name, { say: (line) => console.log(line) });
    console.log(`  ${verdict.words.chest.join(" ")}: ${verdict.words.headline}`);
    verdicts.push(verdict);
  }
  // Only now, so that a failure leaves the old recordings as they were.
  mkdirSync(VERDICTS, { recursive: true });
  for (const verdict of verdicts) {
    writeFileSync(join(VERDICTS, `${verdict.id}.json`), `${layOut(verdict)}\n`);
  }
  console.log(`Wrote ${verdicts.length} files to examples/verdicts/.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
