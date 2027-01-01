// Verdicts and the daily count, as plain JSON files. One process owns the folder.

import { randomInt } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Failure, Step, Verdict } from "./types.ts";
import { failedWords } from "./words.ts";

export type Store = {
  /** Examples too. A malformed or unknown id gives null. */
  get(id: string): Promise<Verdict | null>;
  /** Atomic. The verdict is copied at the moment of the call. */
  put(verdict: Verdict): Promise<void>;
  examples(): Verdict[];
  /** The newest finished verdict with a score, judged at `sinceMs` (epoch) or later. */
  findSame(repo: string, sha: string, sinceMs: number): Promise<Verdict | null>;
  usedToday(now: number): Promise<number>;
  countTrial(now: number): Promise<void>;
  /** After a restart: what was not finished never will be. Returns how many. */
  closeOpen(): Promise<number>;
};

const KEEP = 300;
/** Of those, at most this many that cost nothing to make: failures and copies. */
const KEEP_CHEAP = 100;
const ID = /^[a-z0-9][a-z0-9-]{7,59}$/;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const INTERRUPTED: Failure = {
  kind: "interrupted",
  message: "I was restarted in the middle of this one. That is my bad luck, not your repo's. Ask me again.",
};

export function isId(id: string): boolean {
  return ID.test(id);
}

export function newId(): string {
  let id = "";
  for (let i = 0; i < 14; i++) id += ALPHABET[randomInt(ALPHABET.length)];
  return id;
}

/** A failed verdict must not show a command that is still being typed. */
export function stopSteps(steps: Step[]): Step[] {
  return steps.map((step) =>
    step.state === "typing" || step.state === "repairing" ? { ...step, state: "waiting" } : step,
  );
}

/** What the store remembers of each file, so that it need not read them all again. */
type Entry = {
  repo: string;
  sha: string | null;
  createdAt: number;
  finishedAt: number;
  open: boolean;
  scored: boolean;
  /** Failed, or a copy of an earlier verdict. Anybody can have many of these made. */
  cheap: boolean;
};

type Usage = { day: string; used: number };

export async function openStore(options: { dataDir: string; examplesDir: string }): Promise<Store> {
  const folder = join(options.dataDir, "verdicts");
  const usageFile = join(options.dataDir, "usage.json");
  await mkdir(folder, { recursive: true });

  const examples = await readExamples(options.examplesDir);
  const entries = new Map<string, Entry>();
  for (const name of await readdir(folder)) {
    if (name.endsWith(".tmp")) {
      // Left by a process that died while writing.
      await rm(join(folder, name), { force: true });
      continue;
    }
    const id = name.endsWith(".json") ? name.slice(0, -5) : "";
    if (!isId(id)) continue;
    const verdict = await load(id);
    if (verdict) entries.set(id, describe(verdict));
  }
  await rm(`${usageFile}.tmp`, { force: true });
  let usage = await readUsage(usageFile);

  /** The last write per id; the next one waits for it. */
  const writing = new Map<string, Promise<void>>();
  let counting: Promise<void> = Promise.resolve();

  function fileOf(id: string): string {
    return join(folder, `${id}.json`);
  }

  async function load(id: string): Promise<Verdict | null> {
    const text = await readText(fileOf(id));
    if (text === null) return null;
    const verdict = parseVerdict(text);
    if (verdict?.id === id) return verdict;
    console.error(`store: verdict ${id} is unreadable, skipped`);
    return null;
  }

  async function prune(): Promise<void> {
    const drop = async (extra: number, fits: (entry: Entry) => boolean): Promise<void> => {
      if (extra <= 0) return;
      const oldest = [...entries]
        .filter(([, entry]) => !entry.open && fits(entry))
        .sort(([, a], [, b]) => a.createdAt - b.createdAt)
        .slice(0, extra);
      for (const [id] of oldest) entries.delete(id);
      for (const [id] of oldest) await rm(fileOf(id), { force: true });
    };
    // Cheap ones first, so that a flood of misspelled names can't push out real verdicts.
    await drop([...entries.values()].filter((entry) => entry.cheap).length - KEEP_CHEAP, (entry) => entry.cheap);
    await drop(entries.size - KEEP, () => true);
  }

  async function put(verdict: Verdict): Promise<void> {
    const { id } = verdict;
    if (!isId(id) || id.startsWith("example-")) throw new Error("store: this id can't be written");
    const text = JSON.stringify(verdict);
    const entry = describe(verdict);
    const write = (writing.get(id) ?? Promise.resolve())
      .catch(() => {}) // the earlier caller has heard of it
      .then(async () => {
        await writeAtomic(fileOf(id), text);
        entries.set(id, entry);
      });
    writing.set(id, write);
    try {
      await write;
    } finally {
      if (writing.get(id) === write) writing.delete(id);
    }
    await prune();
  }

  return {
    put,

    async get(id) {
      if (!isId(id)) return null;
      const example = examples.find((one) => one.id === id);
      return example ? structuredClone(example) : load(id);
    },

    examples: () => structuredClone(examples),

    async findSame(repo, sha, sinceMs) {
      const wanted = repo.toLowerCase();
      const found = [...entries]
        .filter(([, e]) => e.scored && e.repo === wanted && e.sha === sha && e.finishedAt >= sinceMs)
        .sort(([, a], [, b]) => b.finishedAt - a.finishedAt);
      for (const [id] of found) {
        const verdict = await load(id);
        if (verdict) return verdict;
      }
      return null;
    },

    async usedToday(now) {
      return usage.day === dayOf(now) ? usage.used : 0;
    },

    countTrial(now) {
      const count = counting.then(async () => {
        const day = dayOf(now);
        const next = { day, used: (usage.day === day ? usage.used : 0) + 1 };
        await writeAtomic(usageFile, JSON.stringify(next));
        usage = next;
      });
      counting = count.catch(() => {});
      return count;
    },

    async closeOpen() {
      let closed = 0;
      for (const [id, entry] of [...entries]) {
        if (!entry.open) continue;
        try {
          const verdict = await load(id);
          if (!verdict) continue;
          await put({
            ...verdict,
            phase: "failed",
            finishedAt: new Date().toISOString(),
            ahead: 0,
            words: failedWords(INTERRUPTED),
            steps: stopSteps(verdict.steps),
            marks: null,
            issue: null,
            failure: { ...INTERRUPTED },
          });
          closed++;
        } catch {
          // A full disk, for example. It must not keep the page from starting.
          console.error(`store: verdict ${id} could not be closed`);
        }
      }
      return closed;
    },
  };
}

function describe(verdict: Verdict): Entry {
  const createdAt = Date.parse(verdict.createdAt) || 0;
  const finishedAt = Date.parse(verdict.finishedAt ?? "") || 0;
  return {
    repo: verdict.repo.toLowerCase(),
    sha: verdict.sha,
    createdAt,
    finishedAt,
    // A copy keeps the end of the real trial, so it "ended" before it was asked for.
    cheap: verdict.phase === "failed" || (verdict.phase === "done" && finishedAt < createdAt),
    open: verdict.phase !== "done" && verdict.phase !== "failed",
    scored: verdict.phase === "done" && typeof verdict.marks?.score === "number",
  };
}

function dayOf(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function parseVerdict(text: string): Verdict | null {
  let value: Partial<Verdict> | null;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const fits =
    typeof value === "object" &&
    value !== null &&
    typeof value.id === "string" &&
    typeof value.phase === "string" &&
    typeof value.repo === "string" &&
    typeof value.createdAt === "string" &&
    Array.isArray(value.words?.chest) &&
    Array.isArray(value.steps);
  return fits ? (value as Verdict) : null;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function readUsage(path: string): Promise<Usage> {
  const text = await readText(path);
  if (text !== null) {
    try {
      const value = JSON.parse(text) as Partial<Usage> | null;
      if (typeof value?.day === "string" && Number.isSafeInteger(value.used) && value.used! >= 0) {
        return { day: value.day, used: value.used! };
      }
    } catch {
      // Falls through to the log line.
    }
    console.error("store: usage.json is unreadable, counting from 0");
  }
  return { day: "", used: 0 };
}

/** Accepts the examples folder or its "verdicts" folder. */
async function readExamples(examplesDir: string): Promise<Verdict[]> {
  const inner = join(examplesDir, "verdicts");
  const innerNames = await list(inner);
  const folder = innerNames ? inner : examplesDir;
  const names = innerNames ?? (await list(examplesDir)) ?? [];
  const examples: Verdict[] = [];
  for (const name of names.filter((one) => one.endsWith(".json")).sort()) {
    const verdict = parseVerdict((await readText(join(folder, name))) ?? "");
    if (verdict && isId(verdict.id) && verdict.id.startsWith("example-") && verdict.example && verdict.phase === "done") {
      examples.push(verdict);
    } else {
      console.error(`store: ${JSON.stringify(name)} is not a recorded example, ignored`);
    }
  }
  return examples;
}

async function list(folder: string): Promise<string[] | null> {
  try {
    return await readdir(folder);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

/** Callers never write the same path twice at once, so one temp name per file is enough. */
async function writeAtomic(path: string, text: string): Promise<void> {
  const temp = `${path}.tmp`;
  try {
    const file = await open(temp, "w");
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}
