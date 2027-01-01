// He reads a README without typing anything: which commands he would type, what he takes the
// project for, and the marks that need no machine. Pure, so it works in the demo too.

import { computeMarks } from "./marks.ts";
import { understand } from "./project.ts";
import { parseReadme } from "./readme.ts";
import type { MarkGroup, ReadingResponse, RepoFacts } from "./types.ts";

/** What can't be known without GitHub, so it is left out instead of guessed. */
const UNKNOWN = new Set(["about", "recent", "rhythm"]);

/** `files` is null when only the text is there: then nothing is said about the repo itself. */
export function readOnly(input: { text: string; name?: string; files?: string[] | null; license?: string | null; now: number }): ReadingResponse {
  const files = input.files ?? null;
  const facts: RepoFacts = {
    owner: "you", name: input.name ?? "this project", fullName: "", url: "", sha: "", description: null, language: null,
    license: input.license ?? null, archived: false, hasIssues: false,
    readme: input.text.trim() === "" ? null : { path: "README.md", text: input.text },
    files: files ?? [], filesTruncated: false, commits: null, via: "example",
  };
  const reading = parseReadme(facts.readme?.text ?? "", facts);
  const { groups } = computeMarks({ facts, reading, steps: [], now: input.now });
  return {
    commands: reading.commands.map(({ text, line, skip }) => ({ text, line, skip })),
    more: reading.more,
    project: understand(facts),
    groups: groups
      .filter((group) => group.id !== "works" && (group.id !== "repo" || files !== null))
      .map((group) => without(group, (id) => UNKNOWN.has(id) || (files === null && ["ci", "map", "keys", "state", "settings"].includes(id))))
      .filter((group) => group.marks.length > 0),
  };
}

function without(group: MarkGroup, drop: (id: string) => boolean): MarkGroup {
  const marks = group.marks.filter((mark) => !drop(mark.id));
  const sum = (key: "got" | "max") => marks.reduce((total, mark) => total + mark[key], 0);
  return { ...group, marks, got: sum("got"), max: sum("max") };
}
