// A finished verdict in other shapes: a badge, a card, a report, scripts. Pure: verdict in, text out.
// The verdict holds a stranger's text. Each shape escapes it in its own way, in one place.
// Only what he has seen working goes into anything that somebody may run.

import type { FileKind, Step, Verdict } from "./types.ts";
import { clean, fence, oneLine, prose, sentence } from "./words.ts";

type Shape = {
  type: string;
  /** Offered as a download with this name. Null: shown in the browser. */
  file: string | null;
  /** Null: there is nothing of this kind for that verdict. */
  write: (verdict: Verdict) => string | null;
};

const TEXT = "text/plain; charset=utf-8";
const MARKDOWN = "text/markdown; charset=utf-8";
const SVG = "image/svg+xml; charset=utf-8";

export const SHAPES: Record<FileKind, Shape> = {
  "badge.svg": { type: SVG, file: null, write: badge },
  "card.svg": { type: SVG, file: null, write: card },
  "report.md": { type: MARKDOWN, file: "momos-report.md", write: report },
  "issue.md": { type: MARKDOWN, file: "momos-issue.md", write: ({ issue }) => issue && `# ${issue.title}\n\n${issue.body}\n` },
  "setup.sh": { type: TEXT, file: "setup.sh", write: setupScript },
  "workflow.yml": { type: "application/yaml; charset=utf-8", file: "readme.yml", write: workflow },
  "quickstart.md": { type: MARKDOWN, file: "quickstart.md", write: quickstart },
  "verdict.txt": { type: TEXT, file: null, write: plainText },
  "junit.xml": { type: "application/xml; charset=utf-8", file: "momos-junit.xml", write: junit },
};

/** Null when it is not finished, or has nothing of that kind. */
export function writeShape(kind: string, verdict: Verdict): { type: string; file: string | null; text: string } | null {
  if (!Object.hasOwn(SHAPES, kind) || verdict.phase !== "done" || !verdict.marks) return null;
  const { type, file, write } = SHAPES[kind as FileKind];
  const text = write(verdict);
  return text === null ? null : { type, file, text };
}

/** What the page can offer for this verdict. */
export const shapesOf = (verdict: Verdict): FileKind[] =>
  (Object.keys(SHAPES) as FileKind[]).filter((kind) => writeShape(kind, verdict) !== null);

/** What he only read has points, but no score: the commands are not in it. */
const scoreText = ({ marks, looked, words }: Verdict): string =>
  looked ? `${words.chest[0]}, only read` : typeof marks?.score === "number" ? `${marks.score}/100` : "no score";

// ---------------------------------------------------------------- pictures

/** For element content and quoted attributes, in HTML and in XML. */
export function escapeMarkup(text: string): string {
  return clean(text)
    .replace(/[\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const cut = (text: string, max: number): string => {
  const letters = Array.from(oneLine(text));
  return letters.length <= max ? letters.join("") : `${letters.slice(0, max - 3).join("")}...`;
};

function colourOf(score: number | null): string {
  if (score === null) return "#6a4358";
  return score >= 85 ? "#0c5f2a" : score >= 70 ? "#8a5a00" : "#c4163a";
}

function badge(verdict: Verdict): string {
  const score = verdict.marks?.score ?? null;
  const value = verdict.looked ? scoreText(verdict) : `${scoreText(verdict)} ${verdict.words.chest[1]}`;
  const [left, right] = [58, 18 + value.length * 7];
  const label = escapeMarkup(`Momos: ${value}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${left + right}" height="22" role="img" aria-label="${label}">
<title>${label}</title>
<rect width="${left + right}" height="22" rx="5" fill="${colourOf(score)}"/>
<path d="M5 0h${left - 5}v22H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5z" fill="#3a0b2e"/>
<path d="M2.5 2.5h${left + right - 5}v17H2.5z" fill="none" stroke="#fff" stroke-opacity=".55" stroke-dasharray="4 3"/>
<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" font-weight="700" text-anchor="middle">
<text x="${left / 2}" y="15">momos</text>
<text x="${left + right / 2}" y="15" textLength="${right - 16}" lengthAdjust="spacingAndGlyphs">${escapeMarkup(value)}</text>
</g>
</svg>
`;
}

const YARN: Record<Step["state"], string> = {
  works: "#2fc45c", repaired: "#ff9d1e", broken: "#c4163a", blocked: "#a19a97", skipped: "#c9bfb8",
  waiting: "#c9bfb8", typing: "#c9bfb8", repairing: "#c9bfb8",
};

/** One knitted row per command: a zigzag of its colour, a hole when it broke, a patch when it was repaired. */
function card(verdict: Verdict): string {
  const steps = verdict.steps.slice(0, 10);
  const high = steps.length > 0 ? 126 / steps.length : 0;
  const rows = steps.map((step, index) => {
    const y = 150 + index * high;
    const middle = y + high / 2;
    const zigzag = Array.from({ length: 34 }, (_, i) => `${i === 0 ? "M" : "L"}${40 + i * 10} ${(middle + (i % 2 ? 1 : -1) * high * 0.22).toFixed(1)}`).join("");
    const x = 90 + ((index * 97) % 230);
    const colour = step.state === "repaired" && step.missing ? YARN.works : YARN[step.state];
    const size = Math.min(15, high * 0.42);
    const extra =
      step.state === "broken"
        ? `<ellipse cx="${x}" cy="${middle.toFixed(1)}" rx="${(size * 2).toFixed(1)}" ry="${size.toFixed(1)}" fill="#3a0b2e"/>`
        : step.state === "repaired" && !step.missing
          ? `<rect x="${x}" y="${(middle - size).toFixed(1)}" width="${(size * 3).toFixed(1)}" height="${(size * 2).toFixed(1)}" fill="#ffe266" stroke="#c4163a" stroke-width="2" stroke-dasharray="4 3" transform="rotate(-6 ${x} ${middle.toFixed(1)})"/>`
          : "";
    return `<path d="${zigzag}" fill="none" stroke="${colour}" stroke-width="${Math.max(3, high * 0.34).toFixed(1)}"/>${extra}`;
  });
  const [first, second] = verdict.words.chest;
  const title = escapeMarkup(`Momos judged ${verdict.repo}: ${first} ${second}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="300" viewBox="0 0 720 300" role="img" aria-label="${title}">
<title>${title}</title>
<defs><pattern id="a" width="60" height="100" patternUnits="userSpaceOnUse"><path d="M30 0 60 50 30 100 0 50z" fill="#ff78ad"/><path d="M0 0 60 100M60 0 0 100" stroke="#fff4e0" stroke-opacity=".6"/></pattern></defs>
<rect width="720" height="300" rx="22" fill="#ff9dc4"/>
<rect width="720" height="300" rx="22" fill="url(#a)" fill-opacity=".6"/>
<path d="M24 24h362v260H24z" fill="#0b4f3c"/>
<path d="M24 284h362" stroke="#ffe266" stroke-width="10" stroke-dasharray="9 6"/>
<g font-family="Georgia,serif" font-weight="700" text-anchor="middle" fill="#ffe266">
<text x="205" y="82" font-size="50">${escapeMarkup(first)}</text>
<text x="205" y="130" font-size="40">${escapeMarkup(second)}</text>
</g>
${rows.join("\n")}
<rect x="410" y="24" width="286" height="252" rx="18" fill="#ffe266"/>
<rect x="417" y="31" width="272" height="238" rx="13" fill="none" stroke="#c4163a" stroke-width="2" stroke-dasharray="7 5"/>
<g fill="#3a0b2e" font-family="Verdana,DejaVu Sans,sans-serif">
<text x="436" y="68" font-size="14" font-weight="700">${escapeMarkup(cut(verdict.repo, 30))}</text>
${wrap(verdict.words.headline, 17).slice(0, 4).map((line, index) => `<text x="436" y="${108 + index * 32}" font-size="26" font-family="Georgia,serif" font-weight="700">${escapeMarkup(line)}</text>`).join("\n")}
<text x="436" y="252" font-size="12">${verdict.example ? "A recorded example. " : ""}Knitted by Momos</text>
</g>
</svg>
`;
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of oneLine(text).split(" ")) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + word.length < width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(cut(word, width));
  }
  return lines;
}

// ---------------------------------------------------------------- the report

const STATES: Record<Step["state"], string> = {
  works: "works", repaired: "broken, repaired", broken: "broken", blocked: "never got there", skipped: "not counted",
  waiting: "not typed", typing: "not typed", repairing: "not typed",
};

const stateText = (step: Step): string =>
  step.state === "skipped" && step.seconds === null ? "not typed" :
  step.state === "repaired" && step.missing ? `works, once ${step.missing} is installed` : step.port !== null ? `answers on port ${step.port}` : STATES[step.state];

function report(verdict: Verdict): string {
  const parts = [
    `# ${prose(verdict.repo)}: ${scoreText(verdict)}`,
    `**${prose(verdict.words.headline)}** ${prose(verdict.words.summary)}`,
    `Judged by Momos${verdict.finishedAt ? ` on ${verdict.finishedAt.slice(0, 10)}` : ""}${verdict.sha ? `, at commit \`${verdict.sha.slice(0, 12)}\`` : ""}.`,
  ];
  if (verdict.example) parts.push(prose(verdict.example.note));
  if (verdict.steps.length > 0) parts.push(verdict.looked ? "## What the README says to type" : "## What he typed");
  for (const step of verdict.steps) {
    parts.push(fence(clean(step.command), "sh"), `Line ${step.line}: ${stateText(step)}.${step.cause ? ` ${prose(step.cause)}` : ""}`);
    if (step.repair) parts.push("This repaired it:", fence(step.repair.commands.map(clean).join("\n"), "sh"));
    if (step.advice) parts.push(prose(step.advice));
  }
  parts.push("## The marks");
  for (const group of verdict.marks?.groups ?? []) {
    parts.push(`### ${prose(group.title)}: ${group.max === 0 ? "not judged" : `${group.got}/${group.max}`}`);
    parts.push(group.marks.map((mark) => `- ${mark.got}/${mark.max} ${prose(sentence(mark.reason))}${mark.advice ? ` ${prose(mark.advice)}` : ""}`).join("\n"));
  }
  return `${parts.join("\n\n")}\n`;
}

function plainText(verdict: Verdict): string {
  const lines = [
    `${oneLine(verdict.repo)}  ${verdict.words.chest.join(" ")}`,
    oneLine(verdict.words.headline),
    "",
    ...wrap(verdict.words.summary, 78),
    "",
    ...verdict.steps.map((step) => `  ${stateText(step).padEnd(24)} ${cut(step.command, 60)}`),
    "",
    ...(verdict.marks?.groups ?? []).flatMap((group) => [
      `${oneLine(group.title)}: ${group.max === 0 ? "not judged" : `${group.got}/${group.max}`}`,
      ...group.marks.filter((mark) => mark.advice !== null).map((mark) => `  - ${oneLine(mark.advice ?? "").replaceAll("`", "")}`),
    ]),
  ];
  if (verdict.example) lines.push("", ...wrap(verdict.example.note, 78));
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- what somebody may run

const typedOf = (step: Step): string => clean(step.typed ?? step.command).trim();
const comment = (text: string): string => clean(text).trim().split("\n").map((line) => `# ${line}`.trimEnd()).join("\n");
const counted = (step: Step): boolean => ["works", "repaired", "broken", "blocked"].includes(step.state);

/** `cd app && npm ci` failed in app, so its repair was typed in app. */
function folderOf(command: string): string | null {
  const folders: string[] = [];
  for (const part of command.split(/&&|\n/)) {
    const folder = /^\s*cd\s+([A-Za-z0-9_.][A-Za-z0-9_./-]*)\s*$/.exec(part)?.[1];
    if (folder === undefined) break;
    folders.push(folder);
  }
  return folders.length > 0 ? folders.join("/") : null;
}

/** The lines that made this command work, as he typed them. */
function linesOf(step: Step): string[] {
  let command = typedOf(step);
  const repairs = (step.repair?.commands ?? []).map(clean);
  // A misspelled script: the last repair is the command itself, spelled right.
  if (/^(?:package\.json has no script|The README runs something that package\.json)/.test(step.cause ?? "") && repairs.length > 0) {
    const at = command.lastIndexOf("&&");
    command = `${at < 0 ? "" : command.slice(0, at + 3)}${repairs.pop()}`;
  }
  const folder = folderOf(command);
  const before = repairs.length > 0 && folder !== null ? [`pushd ${folder} > /dev/null`, ...repairs, "popd > /dev/null"] : repairs;
  const main = step.port === null ? [command] : ["(", command, ") &", `answers ${step.port}`];
  return [...before, ...main];
}

const ANSWERS = `answers() {
  for _ in $(seq 120); do
    for host in 127.0.0.1 ::1; do
      (exec 3<> "/dev/tcp/$host/$1") 2> /dev/null && return 0
    done
    sleep 1
  done
  echo "Nothing answers on port $1." >&2
  return 1
}`;

function body(steps: Step[]): string {
  const parts = steps.some((step) => step.port !== null) ? [ANSWERS] : [];
  for (const step of steps) {
    if (step.state === "works" || step.state === "repaired") {
      const lines = linesOf(step);
      // He saw no port in time, so there is none to wait for. The next command may still need it.
      if (step.port === null && /[^&]&\s*$/.test(lines.at(-1) ?? "")) lines.push("sleep 10 # It starts in the background. Give it time.");
      parts.push([`# README, line ${step.line}${step.state === "repaired" && !step.missing ? ", repaired" : ""}`, ...lines].join("\n"));
    } else if (step.state === "broken") {
      parts.push(`# This one stayed broken, so the script ends here.\n${comment(typedOf(step))}\nexit 1`);
      break;
    } else {
      parts.push(`# Not typed.${step.cause ? ` ${oneLine(step.cause)}` : ""}\n${comment(typedOf(step))}`);
    }
  }
  return parts.join("\n\n");
}

/** The examples were recorded on a laptop, and nothing may claim otherwise. */
const place = ({ example }: Verdict): string => (example ? "the laptop where this example was recorded" : "a fresh Linux machine");

const works = (verdict: Verdict): boolean => verdict.steps.some((step) => step.state === "works" || step.state === "repaired");

function setupScript(verdict: Verdict): string | null {
  if (!works(verdict)) return null;
  const head = [
    "#!/usr/bin/env bash",
    `# What got ${oneLine(verdict.repo)} running on ${place(verdict)}.`,
    `# Written by Momos${verdict.sha ? ` for commit ${verdict.sha.slice(0, 12)}` : ""}. Read it, then run it in the root of a fresh clone.`,
    "set -e",
  ].join("\n");
  const end = verdict.steps.some((step) => step.port !== null) ? "\n\n# Keeps the server running. Press Ctrl+C to stop it.\nwait" : "";
  return `${head}\n\n${body(verdict.steps)}${end}\n`;
}

/** Only for a README that ends well: a check that is red from the start helps nobody. */
function workflow(verdict: Verdict): string | null {
  if (!works(verdict) || verdict.steps.some((step) => step.state === "broken" || step.state === "blocked")) return null;
  const node = usedTools(verdict).find(([tool]) => tool === "node");
  // GitHub would fill in what stands between these braces before the shell sees it.
  const script = body(verdict.steps).replaceAll("${{", "${{ '${{' }}");
  const indented = script.split("\n").map((line) => (line === "" ? "" : `          ${line}`)).join("\n");
  return `# Types the README's commands on every push, so you hear it when they break.
# Written by Momos. Save it as .github/workflows/readme.yml
name: readme

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  readme:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
${node ? `      - uses: actions/setup-node@v7\n        with:\n          node-version: "${node[1].replace(/^v/, "").split(".")[0]}"\n` : ""}      - name: Type the README
        shell: bash -e {0}
        run: |
${indented}
`;
}

const USES: Record<string, RegExp> = {
  node: /\b(?:node|npm|npx|pnpm|yarn|tsx|tsc)\b/, python3: /\b(?:python3?|pip3?|pytest)\b/, go: /\bgo (?:run|build|test|install)\b/,
  cargo: /\bcargo\b/, ruby: /\b(?:ruby|bundle|gem|rails|rake)\b/, docker: /\bdocker\b/,
};
const NAMES: Record<string, string> = { node: "Node.js", python3: "Python", go: "Go", cargo: "Rust", ruby: "Ruby", docker: "Docker" };

/** Tools that the commands use, with the version that was there. */
function usedTools({ steps, tools }: Verdict): [tool: string, version: string][] {
  const typed = steps.filter(counted).map(typedOf).join("\n");
  return Object.entries(USES).flatMap(([tool, pattern]) => {
    const version = tools[tool];
    return version && /^v?\d[\w.+-]{0,30}$/.test(version) && pattern.test(typed) ? [[tool, version] as [string, string]] : [];
  });
}

/** A section to paste into the README. Every line in it has worked. */
function quickstart(verdict: Verdict): string | null {
  const { steps } = verdict;
  if (!works(verdict) || steps.some((step) => step.state === "broken" || step.state === "blocked")) return null;
  const good = steps.filter((step) => step.state === "works" || step.state === "repaired");
  const needs = usedTools(verdict).map(([tool, version]) => `${NAMES[tool]} ${version.replace(/^v/, "").split(".").slice(0, tool === "node" ? 1 : 2).join(".")}`);
  const lines = good.flatMap((step) => {
    const all = linesOf(step);
    // A reader starts the server himself, and sees that it answers.
    return step.port === null ? all : [...all.slice(0, -4), all.at(-3) ?? ""];
  });
  const port = good.find((step) => step.port !== null)?.port;
  const parts = ["## Quick start"];
  if (needs.length > 0) parts.push(`You need ${needs.join(", ")}. It has been tried with ${needs.length === 1 ? "that version" : "those versions"} on ${place(verdict)}.`);
  parts.push(fence(lines.join("\n"), "sh"));
  if (port) parts.push(`Then open http://localhost:${port}.`);
  return `${parts.join("\n\n")}\n`;
}

// ---------------------------------------------------------------- for machines

function junit(verdict: Verdict): string {
  const { steps } = verdict;
  const failed = steps.filter((step) => step.state === "broken" || (step.state === "repaired" && !step.missing));
  const skipped = steps.filter((step) => !failed.includes(step) && step.state !== "works" && step.state !== "repaired");
  const cases = steps.map((step) => {
    const inner = failed.includes(step)
      ? `<failure message="${escapeMarkup(oneLine(step.cause ?? "It fails."))}">${escapeMarkup(step.output)}</failure>`
      : skipped.includes(step) ? `<skipped message="${escapeMarkup(oneLine(step.cause ?? "Not typed."))}"/>` : "";
    return `  <testcase classname="README" name="${escapeMarkup(`line ${step.line}: ${cut(step.command, 200)}`)}" time="${step.seconds ?? 0}">${inner}</testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="${escapeMarkup(verdict.repo)}" tests="${steps.length}" failures="${failed.length}" skipped="${skipped.length}">
${cases.join("\n")}
</testsuite>
`;
}
