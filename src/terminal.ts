// Momos in a terminal.
//   node src/terminal.ts read [folder or README]     reads it here, types nothing, sends nothing
//   node src/terminal.ts judge owner/name            asks a running Momos, and waits for the verdict

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { readOnly } from "./reading.ts";
import { writeShape } from "./share.ts";
import type { MarkGroup, ReadingResponse, Verdict } from "./types.ts";
import { clean, oneLine, sentence } from "./words.ts";

const HELP = `Momos in a terminal.

  read [folder or README]   Which commands he would type, and the marks that need no machine.
                            Nothing is typed, and nothing leaves this computer.
  judge owner/name          Asks a running Momos for a verdict, and waits for it.

Options
  --server URL   Where Momos runs. Default: http://localhost:8080
  --min N        Fail when the score is lower than N (judge), or when fewer than N percent
                 of the marks are there (read)
  --json         Print JSON instead of text
  --help         This text

Exit codes: 0 fine, 1 below --min, 2 something went wrong.
`;

export type Options = { action: "read" | "judge" | "help"; target: string; server: string; min: number | null; json: boolean };

/** Throws an Error with a plain sentence. */
export function parseArguments(args: string[]): Options {
  const options: Options = { action: "help", target: "", server: "http://localhost:8080", min: null, json: false };
  const words: string[] = [];
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? "";
    if (arg === "--help" || arg === "-h") return { ...options, action: "help" };
    if (arg === "--json") options.json = true;
    else if (arg === "--server" || arg === "--min") {
      const value = args[++at];
      if (value === undefined) throw new Error(`${arg} needs a value.`);
      if (arg === "--min") {
        if (!/^\d{1,3}$/.test(value) || Number(value) > 100) throw new Error("--min must be a number from 0 to 100.");
        options.min = Number(value);
      } else {
        if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) throw new Error("--server must be an http address.");
        options.server = value.replace(/\/+$/, "");
      }
    } else if (arg.startsWith("-")) throw new Error(`I don't know ${arg}. Try --help.`);
    else words.push(arg);
  }
  const [action, target, ...rest] = words;
  if (action === undefined) return options;
  if (action !== "read" && action !== "judge") throw new Error(`I can read or judge, not ${action}. Try --help.`);
  if (rest.length > 0) throw new Error("One at a time, please.");
  if (action === "judge" && target === undefined) throw new Error("Which repo? Try: judge owner/name");
  return { ...options, action, target: target ?? "." };
}

// ---------------------------------------------------------------- reading a folder

const README = /^readme(?:\.(?:md|markdown|rst|txt))?$/i;
const MAX_FILES = 20_000;

/** What git knows, or everything but the obvious. */
function filesOf(folder: string): string[] {
  try {
    const text = execFileSync("git", ["-C", folder, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64_000_000, stdio: ["ignore", "pipe", "ignore"] });
    const files = text.split("\0").filter((path) => path !== "");
    if (files.length > 0) return files.slice(0, MAX_FILES);
  } catch {
    // Not a git repo, or no git.
  }
  const files: string[] = [];
  const walk = (inside: string): void => {
    for (const entry of readdirSync(join(folder, inside), { withFileTypes: true })) {
      if (files.length >= MAX_FILES) return;
      // Without git there is no telling what is ignored, so nothing here counts as committed.
      if ([".git", "node_modules", ".venv", "venv", "__pycache__", ".DS_Store", ".env"].includes(entry.name)) continue;
      const path = inside === "" ? entry.name : `${inside}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walk("");
  return files;
}

export function readFolder(target: string, now: number): ReadingResponse {
  const path = resolve(target);
  if (!existsSync(path)) throw new Error(`There is no ${oneLine(target)}.`);
  const isFile = statSync(path).isFile();
  if (isFile) return readOnly({ text: readFileSync(path, "utf8"), name: basename(dirname(path)), now });
  // The README on the disk counts, also before it is in git, and not after it was deleted.
  const there = readdirSync(path).filter((name) => README.test(name) && statSync(join(path, name), { throwIfNoEntry: false })?.isFile()).sort();
  const files = filesOf(path).filter((file) => !README.test(file) || there.includes(file));
  const readme = files.find((file) => README.test(file)) ?? there[0];
  if (readme !== undefined && !files.includes(readme)) files.push(readme);
  return readOnly({
    text: readme ? readFileSync(join(path, readme), "utf8") : "",
    name: basename(path),
    files,
    // Only GitHub names licences. With spaces it isn't a name, so he says just that there is one.
    license: files.some((file) => /^(?:licen[cs]e|copying)(?:[.-].*)?$/i.test(file)) ? "a licence file" : null,
    now,
  });
}

function groupLines(groups: MarkGroup[]): string[] {
  return groups.flatMap((group) => [
    "",
    `${group.title}: ${group.got}/${group.max}`,
    ...group.marks.map((mark) => `  ${mark.got === mark.max ? "+" : "-"} ${plain(sentence(mark.reason))}${mark.advice ? ` ${plain(mark.advice)}` : ""}`),
  ]);
}

const plain = (text: string): string => oneLine(text).replaceAll("`", "");

export function percentOf(groups: MarkGroup[]): number {
  const sum = (key: "got" | "max") => groups.reduce((total, group) => total + group[key], 0);
  return sum("max") === 0 ? 0 : Math.floor((100 * sum("got")) / sum("max"));
}

export function readingText(reading: ReadingResponse): string {
  const lines = [`I take it for ${reading.project.label}.`, ""];
  if (reading.commands.length === 0) lines.push("I found no command to type.");
  else lines.push("I would type:");
  for (const { text, line, skip } of reading.commands) {
    lines.push(...clean(text).split("\n").map((each, index) => `${index === 0 ? String(line).padStart(5) : "     "}  ${each}`));
    if (skip) lines.push(`       Not this one. ${skip}`);
  }
  if (reading.more > 0) lines.push(`       And ${reading.more} more that I wouldn't get to.`);
  lines.push(...groupLines(reading.groups), "", `${percentOf(reading.groups)} percent of the marks that need no machine. Nothing was typed.`);
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- asking a server

type Ask = typeof fetch;

async function json(ask: Ask, address: string, init?: RequestInit): Promise<{ status: number; data: any }> {
  let response: Response;
  try {
    response = await ask(address, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error(`Nobody answers at ${new URL(address).origin}. Is Momos running there?`);
  }
  return { status: response.status, data: await response.json().catch(() => null) };
}

export async function askForVerdict(options: Pick<Options, "server" | "target">, tools: {
  ask?: Ask; sleep?: (ms: number) => Promise<void>; say?: (line: string) => void;
} = {}): Promise<Verdict> {
  const { ask = fetch, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), say = () => {} } = tools;
  const asked = await json(ask, `${options.server}/api/judge`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repo: options.target }),
  });
  if (asked.status !== 202) throw new Error(plain(asked.data?.error?.message ?? `The server answered ${asked.status}.`));
  const id = String(asked.data?.id);
  let last = "";
  let misses = 0;
  for (;;) {
    const answer = await json(ask, `${options.server}/api/verdicts/${encodeURIComponent(id)}`).catch((error: unknown) => {
      // The trial goes on without him, so one lost answer is no reason to leave.
      if (++misses >= 5) throw error;
      return null;
    });
    if (answer === null) {
      await sleep(1500);
      continue;
    }
    const { status, data } = answer;
    if (status === 200) {
      misses = 0;
      const verdict = data as Verdict;
      if (verdict.phase === "done") return verdict;
      if (verdict.phase === "failed") throw new Error(plain(verdict.failure?.message ?? "It failed."));
      const line = plain(verdict.words.summary);
      if (line !== last) say(line);
      last = line;
    } else if (++misses >= 5) throw new Error(`The server answered ${status}.`);
    await sleep(1500);
  }
}

// ---------------------------------------------------------------- running it

export async function run(args: string[], out: (text: string) => void, err: (text: string) => void): Promise<number> {
  try {
    const options = parseArguments(args);
    if (options.action === "help") {
      out(HELP);
      return 0;
    }
    if (options.action === "read") {
      const reading = readFolder(options.target, Date.now());
      out(options.json ? `${JSON.stringify(reading, null, 2)}\n` : readingText(reading));
      return options.min !== null && percentOf(reading.groups) < options.min ? 1 : 0;
    }
    const verdict = await askForVerdict(options, { say: (line) => err(`${line}\n`) });
    out(options.json ? `${JSON.stringify(verdict, null, 2)}\n` : (writeShape("verdict.txt", verdict)?.text ?? ""));
    const score = verdict.marks?.score ?? null;
    // Without a score there is nothing to hold against the repo.
    return options.min !== null && score !== null && score < options.min ? 1 : 0;
  } catch (error) {
    err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await run(process.argv.slice(2), (text) => process.stdout.write(text), (text) => process.stderr.write(text));
}
