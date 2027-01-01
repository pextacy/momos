// The judge's desk: one trial at a time, a short line, a daily limit.
// Only this file changes a Verdict.

import type { Critic } from "./critic.ts";
import { BenchError, keepAwake as keepSpriteAwake } from "./bench.ts";
import { GithubError, parseRepo } from "./github.ts";
import type { GithubReader } from "./github.ts";
import { computeMarks } from "./marks.ts";
import { understand } from "./project.ts";
import { parseReadme } from "./readme.ts";
import { isId, newId, stopSteps } from "./store.ts";
import type { Store } from "./store.ts";
import { firstSteps, runTrial } from "./trial.ts";
import type {
  BenchMaker,
  ErrorCode,
  Failure,
  Mode,
  Phase,
  ReadmeReading,
  RepoFacts,
  StateResponse,
  Step,
  TrialResult,
  Verdict,
} from "./types.ts";
import { failedWords, lookedMarks, lookedWords, waitingWords, writeIssue, writeWords } from "./words.ts";

export type Judge = {
  /** `client` is the visitor's address where it is known. It stays in memory, for his share of the day. */
  submit(input: string, client?: string | null): Promise<{ ok: true; id: string } | { ok: false; code: ErrorCode; message: string }>;
  get(id: string): Promise<Verdict | null>;
  state(): Promise<StateResponse>;
  /** Call once, before the first submit. */
  start(): Promise<void>;
  /** Resolves when nothing runs, replays included. */
  idle(): Promise<void>;
};

export type JudgeOptions = {
  /** Writes an opinion on the project. Without one the rest is the same. */
  critic?: Critic | null;
  mode: Mode;
  /** In demo mode: read real repos on GitHub, and type nothing. Without it the demo refuses them. */
  looks?: boolean;
  daily: number;
  store: Store;
  github: GithubReader;
  benches: BenchMaker | null;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  keepAwake?: (minutes: number) => Promise<void>;
};

const MAX_WAITING = 5;
const MAX_IN_MEMORY = 50;
/** One visitor gets at most a third of the day's trials, so that nobody can use them all up. */
const SHARES = 3;
const REUSE_MS = 24 * 60 * 60 * 1000;
const NO_MACHINE: Failure = {
  kind: "machine",
  message: "I couldn't get a fresh machine. That is my bad luck, not your repo's.",
};

type Job = {
  verdict: Verdict;
  /** What the visitor typed, in lower case. */
  asked: string;
  client: string | null;
  /** Its trial is in the store's count for the day. */
  counted: boolean;
};

export function createJudge(options: JudgeOptions): Judge {
  const { mode, daily, store, github, benches } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const keepAwake = options.keepAwake ?? keepSpriteAwake;
  const looks = mode === "demo" && options.looks === true;

  const waiting: Job[] = [];
  let running: Job | null = null;
  /** Goes up with every counted trial, so that submit notices a stale count. */
  let counts = 0;
  /** Trials counted today per visitor. A restart forgets them; the day's total is on disk. */
  let shares = { day: "", used: new Map<string, number>() };
  /** Replays, and verdicts the disk refused. The oldest is forgotten first. */
  const inMemory = new Map<string, Verdict>();
  const active = new Set<Promise<void>>();

  function track(work: Promise<void>): void {
    const tracked = work.catch((error) => logError("queue", error)).finally(() => active.delete(tracked));
    active.add(tracked);
  }

  function remember(verdict: Verdict): void {
    inMemory.set(verdict.id, verdict);
    for (const id of inMemory.keys()) {
      if (inMemory.size <= MAX_IN_MEMORY) break;
      inMemory.delete(id);
    }
  }

  /** The page reads running verdicts from memory, so a full disk must not stop a trial. */
  async function save(verdict: Verdict): Promise<boolean> {
    try {
      await store.put(verdict);
      return true;
    } catch (error) {
      logError("could not store a verdict", error);
      return false;
    }
  }

  function setPhase(verdict: Verdict, phase: Phase): void {
    verdict.phase = phase;
    verdict.words = waitingWords(phase, verdict.ahead);
  }

  /**
   * Hands over the trials used today plus those promised to somebody. `decide`
   * runs in the same tick as the sum: with an await in between, two visitors
   * could get the same last place.
   */
  async function withTaken<T>(decide: (taken: number) => T): Promise<T> {
    for (;;) {
      const seen = counts;
      const used = await store.usedToday(now());
      if (seen === counts) return decide(used + waiting.length + (running && !running.counted ? 1 : 0));
    }
  }

  function usedBy(client: string): number {
    const open = running ? [running, ...waiting] : waiting;
    const promised = open.filter((job) => job.client === client && !job.counted).length;
    return promised + (shares.day === stamp().slice(0, 10) ? (shares.used.get(client) ?? 0) : 0);
  }

  function countFor(client: string | null): void {
    const day = stamp().slice(0, 10);
    if (shares.day !== day) shares = { day, used: new Map() };
    if (client !== null) shares.used.set(client, (shares.used.get(client) ?? 0) + 1);
  }

  function findOpen(asked: string): Job | undefined {
    const jobs = running ? [running, ...waiting] : waiting;
    return jobs.find((job) => job.asked === asked || job.verdict.repo.toLowerCase() === asked);
  }

  function updateLine(): void {
    waiting.forEach((job, index) => {
      job.verdict.ahead = index + (running ? 1 : 0);
      setPhase(job.verdict, "queued");
    });
  }

  function next(): void {
    if (running) return;
    const job = waiting.shift();
    if (!job) return;
    running = job;
    job.verdict.ahead = 0;
    updateLine();
    track(
      work(job).finally(() => {
        running = null;
        updateLine();
        next();
      }),
    );
  }

  async function work(job: Job): Promise<void> {
    const { verdict } = job;
    try {
      await judge(job);
    } catch (error) {
      fail(verdict, failureOf(error));
    }
    if (!(await save(verdict))) remember(verdict);
  }

  async function judge(job: Job): Promise<void> {
    const { verdict } = job;
    setPhase(verdict, "reading");
    void save(verdict);
    if (!looks) await keepAwake(15).catch((error) => logError("keep-awake", error));

    const [owner = "", name = ""] = job.asked.split("/");
    const facts = await github.read({ owner, name });
    const reading = parseReadme(facts.readme?.text ?? "", facts);
    const same = await store.findSame(facts.fullName, facts.sha, now() - REUSE_MS);
    if (same && !cutShort(same, reading)) {
      // finishedAt stays that of the real trial. Otherwise each copy would
      // renew the 24 hours and the repo would never be tried again.
      Object.assign(verdict, same, { id: verdict.id, createdAt: verdict.createdAt });
      return;
    }

    verdict.repo = facts.fullName;
    verdict.url = facts.url;
    verdict.sha = facts.sha;
    verdict.commits = facts.commits;
    verdict.readme = facts.readme?.path ?? null;
    verdict.more = reading.more;
    verdict.steps = firstSteps(reading);

    if (looks) {
      // No cause: the words say once for all of them that nothing was typed.
      verdict.steps = verdict.steps.map((step) => ({ ...step, state: "skipped" }));
      const marks = lookedMarks(computeMarks({ facts, reading, steps: verdict.steps, now: now() }));
      const project = understand(facts);
      const words = lookedWords({ name: facts.name, marks, commands: reading.commands.length + reading.more, readme: facts.readme !== null, project });
      Object.assign(verdict, { marks, words, project, looked: true, phase: "done", finishedAt: stamp() });
      return;
    }

    if (reading.commands.some((command) => command.skip === null)) {
      const result = await tryOut(job, facts, reading);
      verdict.steps = result.steps;
      verdict.tools = result.tools;
      if (result.failure) {
        fail(verdict, result.failure);
        return;
      }
    }

    setPhase(verdict, "judging");
    void save(verdict);
    const { steps } = verdict;
    const marks = computeMarks({ facts, reading, steps, now: now() });
    const project = understand(facts, steps);
    const words = writeWords({ name: facts.name, steps, marks, more: reading.more, project });
    const review = (await options.critic?.review({ facts, steps, project })) ?? null;
    const issue = writeIssue({ facts, steps, example: false, tools: verdict.tools });
    Object.assign(verdict, { marks, words, project, review, issue, phase: "done", finishedAt: stamp() });
  }

  async function tryOut(job: Job, facts: RepoFacts, reading: ReadmeReading): Promise<TrialResult> {
    const { verdict } = job;
    if (!benches) throw new Error("there is no bench maker");
    setPhase(verdict, "unpacking");
    void save(verdict);
    // Counted before the machine exists: a crash must not give trials away.
    await store.countTrial(now());
    job.counted = true;
    countFor(job.client);
    counts++;

    const bench = await benches.create();
    try {
      return await runTrial({
        bench,
        facts,
        reading,
        sleep,
        now,
        onUpdate({ phase, steps, tools }) {
          const changed = phase !== verdict.phase;
          setPhase(verdict, phase);
          verdict.steps = steps;
          verdict.tools = tools;
          if (changed) void save(verdict);
        },
      });
    } finally {
      await bench.destroy().catch((error) => logError("destroy", error));
    }
  }

  function stamp(): string {
    return new Date(now()).toISOString();
  }

  function fail(verdict: Verdict, failure: Failure): void {
    Object.assign(verdict, {
      phase: "failed",
      finishedAt: stamp(),
      words: failedWords(failure),
      steps: stopSteps(verdict.steps),
      marks: null,
      issue: null,
      failure,
    });
  }

  /** Plays a recording back, 1 to 3 seconds a step. No GitHub, no machine. */
  async function replay(verdict: Verdict, recording: Verdict): Promise<void> {
    // False once 50 newer ones have pushed it out: then nobody can see it any more.
    const pause = async (ms: number): Promise<boolean> => {
      await sleep(ms);
      return inMemory.get(verdict.id) === verdict;
    };

    if (!(await pause(1000))) return;
    verdict.sha = recording.sha;
    verdict.commits = recording.commits;
    verdict.more = recording.more;
    verdict.steps = recording.steps.map((step) => (step.state === "skipped" ? step : unplayed(step)));
    // Never "unpacking": there is no machine behind a recording.
    if (!(await pause(1500))) return;
    verdict.tools = recording.tools;

    for (const [index, step] of recording.steps.entries()) {
      if (step.state !== "skipped" && step.state !== "blocked") {
        const typed = unplayed(step);
        verdict.steps[index] = { ...typed, state: "typing" };
        setPhase(verdict, "typing");
        if (!(await pause(Math.min(3000, Math.max(1000, (step.seconds ?? 0) * 1000))))) return;
        if (step.repair || step.tried.length > 0) {
          verdict.steps[index] = { ...typed, state: "repairing" };
          setPhase(verdict, "repairing");
          if (!(await pause(2000))) return;
        }
      }
      verdict.steps[index] = step;
    }

    setPhase(verdict, "judging");
    if (!(await pause(1000))) return;
    Object.assign(verdict, recording, { id: verdict.id, createdAt: verdict.createdAt, finishedAt: stamp() });
  }

  function newVerdict(repo: string, url: string): Verdict {
    return {
      id: newId(),
      phase: "queued",
      repo,
      url,
      sha: null,
      createdAt: stamp(),
      finishedAt: null,
      ahead: 0,
      words: waitingWords("queued", 0),
      steps: [],
      more: 0,
      marks: null,
      issue: null,
      commits: null,
      tools: {},
      failure: null,
      example: null,
    };
  }

  return {
    async submit(input, client = null) {
      const repo = parseRepo(input);
      if (!repo) {
        return { ok: false, code: "bad-repo", message: "That is not a GitHub repo. Try github.com/owner/name." };
      }
      const asked = `${repo.owner}/${repo.name}`.toLowerCase();

      const recording = store.examples().find((example) => example.repo.toLowerCase() === asked);
      if (recording) {
        const verdict = newVerdict(recording.repo, recording.url);
        verdict.example = recording.example;
        setPhase(verdict, "reading");
        remember(verdict);
        track(replay(verdict, recording));
        return { ok: true, id: verdict.id };
      }

      if (mode === "demo" && !looks) {
        return {
          ok: false,
          code: "demo",
          message: "This is the demo: there is no fresh machine here. Try one of the recorded examples below.",
        };
      }

      let saved: Promise<boolean> | undefined;
      const answer = await withTaken<Awaited<ReturnType<Judge["submit"]>>>((taken) => {
        const open = findOpen(asked);
        if (open) return { ok: true, id: open.verdict.id };
        if (!looks && taken >= daily) {
          return { ok: false, code: "daily-limit", message: "I have judged enough for today. Come back tomorrow." };
        }
        if (!looks && client !== null && usedBy(client) >= Math.ceil(daily / SHARES)) {
          return { ok: false, code: "daily-limit", message: "You have had your share for today. The rest is for the others. Come back tomorrow." };
        }
        if (waiting.length >= MAX_WAITING) {
          return { ok: false, code: "queue-full", message: "There is a line. Come back in a few minutes." };
        }
        const verdict = newVerdict(asked, `https://github.com/${asked}`);
        waiting.push({ verdict, asked, client, counted: false });
        updateLine();
        saved = save(verdict);
        next();
        return { ok: true, id: verdict.id };
      });
      // On disk before the visitor has the id, so that a restart can explain itself.
      await saved;
      return answer;
    },

    async get(id) {
      if (!isId(id)) return null;
      const jobs = running ? [running, ...waiting] : waiting;
      const verdict = jobs.find((job) => job.verdict.id === id)?.verdict ?? inMemory.get(id);
      return verdict ? structuredClone(verdict) : store.get(id);
    },

    async state() {
      // In the demo there is no machine, so there is nothing left to give.
      const left = mode === "demo" ? 0 : await withTaken((taken) => Math.max(0, daily - taken));
      return {
        mode,
        daily: { limit: daily, left },
        waiting: waiting.length,
        ...(looks ? { looks: true as const } : {}),
        examples: store.examples().map((example) => ({
          id: example.id,
          repo: example.repo,
          sha: example.sha,
          score: example.marks?.score ?? null,
          word: example.words.chest[1],
          example: true,
        })),
      };
    },

    async start() {
      const closed = await store.closeOpen();
      if (closed > 0) console.error(`queue: closed ${closed} unfinished after a restart`);
      if (mode === "live" && benches) await benches.sweep();
    },

    async idle() {
      while (active.size > 0) await Promise.all(active);
    },
  };
}

/**
 * True when he typed a command, or meant to, and then couldn't judge it. That is often his own bad
 * luck, so the repo gets another trial instead of the same verdict again.
 */
function cutShort(verdict: Verdict, reading: ReadmeReading): boolean {
  return verdict.steps.some((step, index) => step.state === "skipped" && reading.commands[index]?.skip === null);
}

/** A recorded step as it was before he got to it. */
function unplayed(step: Step): Step {
  return {
    ...step,
    state: "waiting",
    port: null,
    exit: null,
    cause: null,
    advice: null,
    repair: null,
    tried: [],
    note: null,
    output: "",
    seconds: null,
  };
}

function failureOf(error: unknown): Failure {
  if (error instanceof GithubError) return { kind: error.kind, message: error.message };
  logError(error instanceof BenchError ? `bench (${error.code})` : "trial", error);
  return { ...NO_MACHINE };
}

/** One short line. The message may quote something a stranger wrote. */
function logError(what: string, error: unknown): void {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "not an Error";
  console.error(`queue: ${what}: ${text.replace(/[^\x20-\x7e]+/g, " ").slice(0, 200)}`);
}
