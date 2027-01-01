// What Momos says. Pure: recorded steps and marks in, sentences out.
// He mocks the repo, never the person, and every joke stands on a fact.
// The issue text is different: it goes to strangers, so it is plain and kind.

import { list, missingTools, NO_README } from "./marks.ts";
import type { Failure, Issue, Mark, Marks, Phase, ProjectView, RepoFacts, Step, Words } from "./types.ts";

// ---------------------------------------------------------------- the verdict

const COUNTED = new Set<Step["state"]>(["works", "repaired", "broken", "blocked"]);

export function writeWords(input: WordsInput): Words {
  const words = verdictWords(input);
  const { project, marks } = input;
  if (!project) return words;
  const said = [introduction(oneLine(input.name) || "this repo", project), words.summary, ...aboutThisOne(marks)];
  return { ...words, summary: said.filter((text) => text !== "").join(" ") };
}

type WordsInput = {
  name: string;
  steps: Step[];
  marks: Marks;
  /** Commands the README has beyond `steps`. */
  more?: number;
  /** What he takes it for. Without it he only talks about the commands. */
  project?: ProjectView;
  /** Recorded on a laptop, so he must not say that it was a fresh machine. */
  example?: boolean;
};

const placeOf = (example: boolean): string => (example ? "on a laptop" : "on a fresh machine");

/** What the README says about itself stands beside this on the page. */
function introduction(name: string, { kind, label }: ProjectView): string {
  return kind === "other" ? "" : `I take ${name} for ${label}.`;
}

/** What he adds after a promise that was kept. He checked it, or it isn't said. */
const KEPT: Record<string, string> = {
  numbers: "I compared them hoping otherwise.",
  proof: "Annoying.",
  address: "That is rarer than it sounds.",
};

/** One thing that this project got right and one that it didn't, both from its own marks. */
function aboutThisOne(marks: Marks): string[] {
  const own = marks.groups.find((group) => group.id === "life")?.marks ?? [];
  const words = (mark: Mark) => mark.reason.replaceAll("`", "");
  const kept = Object.keys(KEPT).flatMap((id) => own.filter((mark) => mark.id === id && mark.got === mark.max))[0];
  const lost = own.find((mark) => mark.got < mark.max && !GENERAL.has(mark.id));
  return [...(kept ? [`${words(kept)} ${KEPT[kept.id]}`] : []), ...(lost ? [words(lost)] : [])];
}

/** Marks that any repo can have; the others in that group belong to its kind. */
const GENERAL = new Set(["ci", "recent", "about", "rhythm"]);

function verdictWords(input: WordsInput): Words {
  const { steps, marks, more = 0, example = false } = input;
  const name = oneLine(input.name) || "this repo";
  const { score } = marks;
  const chest: Words["chest"] = [score === null ? "?/100" : `${score}/100`, chestWord(score)];

  if (steps.length === 0 && score !== null) {
    return { chest, headline: "Nothing to type.", summary: nothingToType(name, marks) };
  }
  const counted = steps.filter((step) => COUNTED.has(step.state));
  const first = counted[0];
  if (score === null || first === undefined) {
    return { chest, headline: "I couldn't say.", summary: couldNotSay(name, steps.length, more) };
  }
  // Only a tool was missing: the commands are right, so nothing "died".
  const failed = (step: Step): boolean => step.state === "broken" || (step.state === "repaired" && step.missing === undefined);
  const tools = missingTools(steps);
  if (tools.length > 0 && !counted.some(failed)) {
    return { chest, headline: `It forgot to mention ${list(tools)}.`, summary: forgot(name, steps, counted, tools, marks, more) };
  }
  if (failed(first)) {
    return { chest, headline: "It died on the doorstep.", summary: trouble(name, steps, first, more, example) };
  }
  const broken = counted.find((step) => step.state === "broken");
  if (broken) return { chest, headline: "So close. So broken.", summary: trouble(name, steps, broken, more, example) };
  const repaired = counted.find(failed);
  if (repaired) return { chest, headline: "It needed a hand.", summary: trouble(name, steps, repaired, more, example) };

  const headline =
    score === 100 ? "I have nothing to say." : score >= 85 ? "Annoyingly good." : "It works. It isn't pretty.";
  return { chest, headline, summary: allWorks(name, steps, counted, marks, score, more, example) };
}

function chestWord(score: number | null): string {
  if (score === null) return "SHRUG";
  if (score < 40) return "SHAME";
  if (score < 70) return "OH NO";
  if (score < 85) return "MEH";
  return score < 100 ? "FINE" : "WOW";
}

/** Nothing was typed, so the forty points for it are neither won nor lost, and there is no score out of 100. */
export function lookedMarks({ groups }: Marks): Marks {
  const untyped: Mark = { id: "commands", got: 0, max: 0, reason: "I typed nothing, so these 40 points are still open.", advice: null };
  return { score: null, groups: groups.map((group) => (group.id === "works" ? { ...group, got: 0, max: 0, marks: [untyped] } : group)) };
}

/** For a repo that he has read but not tried. He must not sound as if he had. */
export function lookedWords(input: { name: string; marks: Marks; commands: number; readme: boolean; project: ProjectView }): Words {
  const name = oneLine(input.name) || "this repo";
  const sum = (key: "got" | "max") => input.marks.groups.reduce((total, group) => total + group[key], 0);
  const share = sum("max") === 0 ? 0 : Math.round((100 * sum("got")) / sum("max"));
  const chest: Words["chest"] = [`${sum("got")}/${sum("max")}`, chestWord(share)];
  const headline = !input.readme ? "Nothing to read." : share >= 85 ? "Good on paper." : share >= 60 ? "Fine, on paper." : "Not even on paper.";
  const found = !input.readme ? `There is no README in ${name}.`
    : input.commands === 0 ? "Its README has no command I could type."
    : `Its README has ${input.commands === 1 ? "one command" : `${input.commands} commands`}. I read ${input.commands === 1 ? "it" : "them"} and typed nothing, so whether ${input.commands === 1 ? "it works" : "they work"} is still open.`;
  const said = [introduction(name, input.project), found, ...aboutThisOne(input.marks)];
  return { chest, headline, summary: said.filter((text) => text !== "").join(" ") };
}

function nothingToType(name: string, marks: Marks): string {
  const noReadme = marks.groups.some((group) => group.marks.some((mark) => mark.reason === NO_README));
  return noReadme
    ? `There is no README in ${name}. I came to type what it says, and it says nothing. The code may be wonderful. It is keeping that to itself.`
    : `The README of ${name} has no command I could type. It may describe a wonderful thing, but not how to start it.`;
}

function couldNotSay(name: string, count: number, more: number): string {
  if (more > 0) {
    return `The README of ${name} has ${count + more} commands. I got to the first ${count}, and couldn't judge one of them fairly. The reasons are below, and they cost the repo nothing. I mock on evidence.`;
  }
  return count === 1
    ? `The README of ${name} has one command, and I couldn't judge it fairly. The reason is below, and it costs the repo nothing. I mock on evidence.`
    : `The README of ${name} has ${count} commands, and I couldn't judge one of them fairly. The reasons are below, and they cost the repo nothing. I mock on evidence.`;
}

/** Something failed. `focus` is the step the headline is about. */
function trouble(name: string, steps: Step[], focus: Step, more: number, example: boolean): string {
  const at = steps.indexOf(focus);
  const which =
    steps.length === 1 ? "The only command" : at === 0 ? "The very first command" : `Command ${at + 1} of ${steps.length + more}`;
  const said = [`${which} in the README of ${name} fails ${placeOf(example)}.`, causeOf(focus)];

  if (focus.state === "repaired") {
    said.push("I repaired it, because somebody had to. The repair is below, and I tried it.");
    const later = steps.slice(at + 1);
    const others = later.filter((step) => step.state === "repaired").length;
    if (others > 0) said.push(others === 1 ? "Another one needed the same kindness." : `${others} more needed the same kindness.`);
    const broken = later.find((step) => step.state === "broken");
    if (broken) {
      said.push(`Then command ${steps.indexOf(broken) + 1} fails, and that one stayed broken.`, causeOf(broken));
      said.push(neverGotTo(steps, broken, more));
    }
  } else {
    if (focus.tried.length > 0) {
      said.push(`I tried ${focus.tried.length === 1 ? "a repair" : `${focus.tried.length} repairs`}. It stayed broken.`);
    }
    said.push(neverGotTo(steps, focus, more));
    const before = steps.slice(0, at).filter((step) => step.state === "repaired").length;
    if (before > 0) {
      said.push(`${before === 1 ? "One command" : `${before} commands`} before it already needed a repair.`);
    }
  }
  return said.filter((text) => text !== "").join(" ");
}

function causeOf(step: Step): string {
  const cause = sentence(step.cause ?? "");
  // The sentence before already says that it fails.
  return cause.replace(/^It fails, and I don't know why\./, "I don't know why.");
}

function neverGotTo(steps: Step[], broken: Step, more: number): string {
  const blocked = steps.slice(steps.indexOf(broken) + 1).filter((step) => step.state === "blocked").length;
  if (more > 0) return "I never got to the rest.";
  if (blocked === 0) return "";
  if (blocked > 1) return `I never got to the other ${blocked}.`;
  return steps.at(-1)?.state === "blocked" ? "I never got to the last one." : "I never got to the one after it.";
}

/** One remark per lost mark, most telling first. */
const REMARKS: [mark: string, remark: string][] = [
  ["readme.what", "The README doesn't say what it is, though. I ran it, it worked, and I still couldn't tell you what it does."],
  ["repo.licence", "There is no licence, so it works for everybody and may be used by nobody."],
  ["repo.tests", "There is not one test, so today I was the test."],
  ["readme.result", "The README never says what should happen at the end. I took the silence as success."],
  ["readme.needs", "The README doesn't say what must be installed first. It lets you find out."],
  ["repo.pinned", "There is a lockfile missing, so tomorrow it may install something else."],
  ["repo.clean", "Git holds things that belong in .gitignore. They are named below."],
  ["life.ci", "No workflow runs these commands, so on the day they break, nobody will hear it."],
  ["life.recent", "Nothing has moved in six months, and the README doesn't say whether that is on purpose."],
  ["life.rhythm", "Its calendar has one busy day at most. I knitted it anyway."],
  ["life.about", "The description on GitHub is empty. It works, and tells nobody."],
  ["readme.commands", "The commands aren't in a code block, so I had to pick them out of the prose."],
];

/** Every command is right, but he had to bring the tools himself. */
function forgot(name: string, steps: Step[], counted: Step[], tools: string[], marks: Marks, more: number): string {
  const n = counted.length;
  const which =
    n < steps.length || more > 0
      ? n === 1 ? "The one command I could judge" : `The ${n} commands I could judge`
      : n === 1 ? "The only command" : n === 2 ? "Both commands" : `All ${n} commands`;
  const it = tools.length === 1 ? "it" : "them";
  const said = [
    `${which} in the README of ${name} ${n === 1 ? "works" : "work"}, once ${list(tools)} ${tools.length === 1 ? "is" : "are"} there.`,
    `The README never says so. I installed ${it} myself, because somebody had to.`,
  ];
  const remark = REMARKS.find(([id]) =>
    id !== "readme.needs" && marks.groups.some((group) => group.marks.some((mark) => `${group.id}.${mark.id}` === id && mark.got < mark.max)));
  if (remark) said.push(remark[1]);
  return said.join(" ");
}

function allWorks(name: string, steps: Step[], counted: Step[], marks: Marks, score: number, more: number, example: boolean): string {
  const n = counted.length;
  const which =
    n < steps.length
      ? n === 1 ? "The one command I could judge" : `The ${n} commands I could judge`
      : more > 0 ? `The first ${n} commands` : n === 1 ? "The only command" : n === 2 ? "Both commands" : `All ${n} commands`;
  const said = [`${which} in the README of ${name} ${n === 1 ? "works" : "work"} ${placeOf(example)}.`];

  if (score === 100) {
    said.push("Every mark is full. I looked for a fault, and all I have to show for it is this sweater.");
    return said.join(" ");
  }
  const port = counted.find((step) => step.port !== null)?.port;
  if (port !== undefined) said.push(`Something even answers on port ${port}.`);
  const lost = new Set(
    marks.groups.flatMap((group) => group.marks.filter((mark) => mark.got < mark.max).map((mark) => `${group.id}.${mark.id}`)),
  );
  const remarks = REMARKS.filter(([mark]) => lost.has(mark)).map(([, remark]) => remark);
  const shown = remarks.slice(0, score >= 85 ? 1 : 2);
  said.push(...shown);
  if (remarks.length > shown.length) said.push("The rest of my complaints are in the marks.");
  return said.join(" ");
}

// ---------------------------------------------------------------- before and instead of a verdict

export function waitingWords(phase: Phase, ahead: number): Words {
  return { chest: ["HOLD", "STILL"], headline: "Hold still.", summary: waitingFor(phase, ahead) };
}

function waitingFor(phase: Phase, ahead: number): string {
  switch (phase) {
    case "queued":
      if (ahead <= 0) return "You are next.";
      return ahead === 1 ? "1 repo is ahead of you." : `${ahead} repos are ahead of you.`;
    case "reading":
      return "Reading the README...";
    case "unpacking":
      return "Unpacking a fresh machine...";
    case "typing":
      return "Typing what the README says...";
    case "repairing":
      return "Trying a repair...";
    case "judging":
    case "done":
    case "failed":
      return "Making up my mind...";
  }
}

export function failedWords(failure: Failure): Words {
  return failure.kind === "not-found"
    ? { chest: ["NO", "REPO"], headline: "I can't find it.", summary: failure.message }
    : { chest: ["MY", "FAULT"], headline: "That was me.", summary: failure.message };
}

// ---------------------------------------------------------------- the issue

const URL_LIMIT = 6000;

/** How much of each step goes in. The first is the full text, the others are for the address. */
type Size = { lines: number; chars: number; command: number };
const FULL: Size = { lines: 30, chars: 4000, command: 2000 };
const SMALLER: Size[] = [
  { lines: 30, chars: 1500, command: 2000 },
  { lines: 15, chars: 800, command: 2000 },
  { lines: 8, chars: 400, command: 2000 },
  { lines: 0, chars: 0, command: 2000 },
];

export function writeIssue(input: {
  facts: RepoFacts;
  steps: Step[];
  example: boolean;
  /** Versions found on the bench. Optional: the body leaves that line out without them. */
  tools?: Record<string, string>;
}): Issue | null {
  const { facts, steps, example, tools = {} } = input;
  const failed = steps.filter((step) => step.state === "broken" || step.state === "repaired");
  const first = failed[0];
  if (first === undefined) return null;

  const title = `\`${titleCommand(first.command)}\` from the README fails ${placeOf(example)}`;
  const blocked = steps.filter((step) => step.state === "blocked").length;
  const write = (shown: number, size: Size) => issueBody(facts, failed, shown, size, blocked, tools, example);
  const body = write(failed.length, FULL);
  if (!facts.hasIssues || facts.archived || example) return { title, body, url: null };

  const address = (text: string) =>
    `https://github.com/${encodeURIComponent(facts.owner)}/${encodeURIComponent(facts.name)}/issues/new` +
    `?title=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
  // A sign-in page encodes the address once more, so that length has to fit too.
  const fits = (url: string) => url.length <= URL_LIMIT && encodeURIComponent(url).length <= URL_LIMIT;

  const none: Size = { lines: 0, chars: 0, command: 2000 };
  const attempts: (() => string)[] = [
    () => body,
    ...SMALLER.map((size) => () => write(failed.length, size)),
    ...failed.slice(1).map((_, index) => () => write(failed.length - 1 - index, none)),
    () => write(1, { ...none, command: 200 }),
    () => write(0, none),
  ];
  for (const attempt of attempts) {
    const url = address(attempt());
    if (fits(url)) return { title, body, url };
  }
  return { title, body, url: null };
}

function issueBody(
  facts: RepoFacts, failed: Step[], shown: number, size: Size,
  blocked: number, tools: Record<string, string>, example: boolean,
): string {
  const sha = /^[0-9a-f]{7,40}$/i.test(facts.sha) ? ` at commit \`${facts.sha}\`` : "";
  const parts = [
    `I typed the commands from the README ${example ? "on a laptop" : "into a fresh machine"}${sha}. ` +
      (failed.length === 1 ? "One of them failed." : `${failed.length} of them failed.`),
  ];
  for (const step of failed.slice(0, shown)) parts.push(...issueStep(step, size, failed.length > 1));

  const left = failed.length - shown;
  if (left > 0 && shown > 0) parts.push(`${left} more failed too. There was no room for ${left === 1 ? "it" : "them"} here.`);
  if (blocked > 0) {
    parts.push(`Because of that, I never got to ${blocked === 1 ? "one later command" : `${blocked} later commands`}.`);
  }
  const versions = Object.entries(tools)
    .filter(([tool, version]) => /^[a-z0-9]{1,20}$/i.test(tool) && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(version))
    .slice(0, 10)
    .map(([tool, version]) => `${tool} \`${version}\``);
  if (versions.length > 0) parts.push(`On that machine: ${versions.join(", ")}.`);
  if (example) parts.push("This is from a recorded example. The project is invented.");
  parts.push("Found by Momos, which types READMEs into a fresh machine.");
  return parts.join("\n\n");
}

function issueStep(step: Step, size: Size, heading: boolean): string[] {
  const command = clean(step.command).trim();
  const cut = shorten(command, size.command);
  const parts: string[] = [];
  if (heading) parts.push(`### README, line ${step.line}`);
  parts.push(fence(cut, "sh"));
  if (step.cause) parts.push(prose(step.cause));

  const output = tail(clean(step.output), size);
  if (output !== "") parts.push("The end of the output:", fence(output, "text"));

  // Only a repair that worked is ever recommended.
  if (step.state === "repaired" && step.repair !== null && step.repair.commands.length > 0) {
    parts.push("I tried this and it worked:", fence(step.repair.commands.map(clean).join("\n"), "sh"));
  }
  if (step.advice) parts.push(prose(step.advice));
  return parts;
}

/** The last lines, then the last characters, starting on a whole line where there is one. */
function tail(output: string, size: Size): string {
  if (size.lines === 0) return "";
  const text = output.trimEnd().split("\n").slice(-size.lines).join("\n").replace(/^\n+/, "");
  const letters = Array.from(text);
  if (letters.length <= size.chars) return text;
  const end = letters.slice(-size.chars).join("");
  const line = end.indexOf("\n");
  return line >= 0 && line < end.length - 1 ? end.slice(line + 1) : end;
}

/** A code block that its content can't close. */
export function fence(content: string, language: string): string {
  const longest = (content.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const marks = "`".repeat(Math.max(3, longest + 1));
  return `${marks}${language}\n${content}\n${marks}`;
}

/** One line of Markdown text that mentions nobody and holds no HTML. Code spans stay as they are. */
export function prose(text: string): string {
  const line = oneLine(text);
  const defuse = (part: string) => part.replace(/@(?=[A-Za-z0-9])/g, "@\u200b").replace(/</g, "&lt;");
  // With doubled or escaped backticks it is not clear what is code, so nothing is.
  if (/``|\\`/.test(line)) return defuse(line);
  return line.split(/(`[^`]+`)/).map((part, index) => (index % 2 === 1 ? part : defuse(part))).join("");
}

function titleCommand(command: string): string {
  return shorten(oneLine(command).replace(/`/g, ""), 60) || "A command";
}

// ---------------------------------------------------------------- text

/** Counts whole characters, so an emoji is never cut in half. */
function shorten(text: string, max: number): string {
  const letters = Array.from(text);
  return letters.length <= max ? text : `${letters.slice(0, max - 3).join("").trimEnd()}...`;
}

/** No control, invisible or direction-changing characters, and no half surrogate pairs. Keeps tabs and line ends. */
export function clean(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/\p{Cs}/gu, "\ufffd");
}

export function oneLine(text: string): string {
  return clean(text).replace(/\s+/g, " ").trim();
}

/** One line with a full stop, unless it has an end already. */
export function sentence(text: string): string {
  const line = oneLine(text);
  return line === "" || /[.!?]$/.test(line) ? line : `${line}.`;
}
