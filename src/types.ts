// Every type that crosses a file border. Types only: this file has no runtime code,
// so import it with `import type { ... } from "./types.ts"`.

// ---------------------------------------------------------------- the repo

export type RepoName = { owner: string; name: string };

export type Commits = {
  /** The Sunday the first day belongs to, as YYYY-MM-DD (UTC). */
  from: string;
  /** Exactly 364 counts: 52 weeks of 7 days, oldest first, each week from Sunday. */
  days: number[];
  /** True when the page cap was reached, so the counts are too low. */
  partial: boolean;
};

export type RepoFacts = RepoName & {
  /** "owner/name" exactly as GitHub spells it (after a rename too). */
  fullName: string;
  /** https://github.com/owner/name */
  url: string;
  /** Full 40-character commit. */
  sha: string;
  description: string | null;
  language: string | null;
  /** SPDX id; "NOASSERTION" when GitHub saw a licence it doesn't know; null when none. */
  license: string | null;
  archived: boolean;
  hasIssues: boolean;
  readme: { path: string; text: string } | null;
  /** Paths of files (blobs) only, relative to the root. */
  files: string[];
  filesTruncated: boolean;
  /** Null when GitHub would not say. That never costs points. */
  commits: Commits | null;
  /** How the facts were read. */
  via: "connector" | "anonymous" | "example";
};

// ---------------------------------------------------------------- the README

export type FoundCommand = {
  /** "s1", "s2", ... in README order. */
  id: string;
  /** What the README says, prompts removed. Shown on the page. Untrusted. */
  text: string;
  /** What is typed. Usually equal to text. At most 2000 bytes. Untrusted. */
  run: string;
  /** 1-based line in the README. */
  line: number;
  /** Null: type it. Otherwise the sentence that says why he doesn't. */
  skip: string | null;
};

export type ReadmeSigns = {
  /** Prose near the top says what this is. */
  saysWhat: boolean;
  /** At least one runnable command in a code block. */
  hasCommands: boolean;
  /** Names what has to be installed before. */
  saysNeeds: boolean;
  /** Shows or tells what you get: picture, address, output, "you should see". */
  saysResult: boolean;
  /** Says it is finished, archived or in maintenance. */
  saysFinished: boolean;
};

export type ReadmeReading = {
  commands: FoundCommand[];
  /** Runnable commands left out because of the limit of 10. */
  more: number;
  signs: ReadmeSigns;
};

// ---------------------------------------------------------------- the bench

export type RunOptions = {
  /** Default 30000, at most 120000. */
  timeoutMs?: number;
};

export type Bench = {
  /** "momos-bench-..." */
  name: string;
  /**
   * Runs a short bash script and returns everything it printed (stdout and stderr).
   * The script's exit code is ignored: scripts print what matters.
   * Throws BenchError when the machine did not answer. Scripts must be safe to run twice.
   */
  run(script: string, options?: RunOptions): Promise<string>;
  /** Never throws. Safe to call twice. */
  destroy(): Promise<void>;
};

export type BenchMaker = {
  /** Throws BenchError. */
  create(): Promise<Bench>;
  /** Deletes left-over benches. Returns how many. Never throws. */
  sweep(): Promise<number>;
};

export type BenchErrorCode =
  | "refused" // 401, 403: the token
  | "limit" // 402, 429: plan or rate
  | "unreachable" // network, 5xx, stream lost
  | "timeout"
  | "garbled" // the marks were missing
  | "not-isolated"; // the bench could see a connector

/** What a fake bench does when a command (or a repair) is typed. */
export type FakeResult = {
  /** Null: never exits. */
  exit: number | null;
  output?: string;
  /** Starts to listen here. */
  port?: number;
  /** What the port answers over HTTP; 0 means it accepts and says nothing. Default 200. */
  http?: number;
  /** How many looks it takes to finish or to listen. Default 1. */
  looks?: number;
  /** Folder afterwards. Default: unchanged. */
  cwd?: string;
};

export type FakePlan = {
  /** Command text to results; the nth run gets the nth, the last one repeats. */
  commands: Record<string, FakeResult[]>;
  /** For commands not in the plan. Default: exit 127 and "command not found". */
  otherwise?: FakeResult;
  /** Contents of package.json in the current folder, for the gather script. */
  packageJson?: string;
  entries?: string[];
  tools?: Record<string, string>;
  /** Fail the clone. */
  codeFails?: boolean;
  /** create() throws this. */
  createFails?: BenchErrorCode;
};

// ---------------------------------------------------------------- the trial

export type StepState =
  | "waiting"
  | "typing"
  | "repairing"
  | "works" // exit 0, or a server that answers (then port is set)
  | "repaired" // broken by the repo's fault, works after a repair
  | "broken"
  | "blocked" // never got there, because an earlier command stayed broken
  | "skipped"; // not typed, or typed but he can't fairly judge it. Doesn't count.

export type StepRepair = {
  /** The commands that repaired it, in order. Set only after the command then worked. */
  commands: string[];
};

export type Step = {
  id: string;
  /** FoundCommand.text. Untrusted. */
  command: string;
  /** What he really typed, where that differs: his copy of the repo is there already. Untrusted. */
  typed?: string;
  line: number;
  state: StepState;
  /** The port that answered. */
  port: number | null;
  /** Exit code of the last run. */
  exit: number | null;
  /** Why it broke, or why it is skipped or blocked. One or two sentences. */
  cause: string | null;
  /** What the author should change. Set for "broken" and "repaired". */
  advice: string | null;
  repair: StepRepair | null;
  /**
   * Only for "repaired": the command is right, the README just never said that this tool must be
   * there. That costs points once, in the README's marks, and not a second time here.
   */
  missing?: string;
  /** Repairs that did not help. */
  tried: string[];
  /** A remark that costs nothing. */
  note: string | null;
  /** End of the output of the FIRST failed run, else of the last run. Cleaned; at most 4000 characters. Untrusted. */
  output: string;
  seconds: number | null;
};

export type TrialResult = {
  steps: Step[];
  /** "node": "v22.20.0", ... as found on the bench. */
  tools: Record<string, string>;
  /** Null: the trial ran. Otherwise his own bad luck, and there is no verdict. */
  failure: Failure | null;
};

/** What trial.ts sees of the bench when a command failed. All of it untrusted. */
export type Scene = {
  /** Folder after the failed command, relative to the repo root; "." is the root. */
  cwd: string;
  /** Names in that folder, at most 200. */
  entries: string[];
  /** package.json in that folder: script names only. Null: no readable package.json. */
  scripts: string[] | null;
  tools: Record<string, string>;
};

// ---------------------------------------------------------------- diagnosis

export type Blame =
  | "repo" // counts
  | "unknown" // counts: it fails on a fresh machine and he says he doesn't know why
  | "luck" // network and the like: try again, never counts
  | "machine" // the bench's own fault: repair silently, never counts
  | "reader" // it wasn't a command: his reading mistake, never counts
  | "key"; // needs a secret the README names: he stops, never counts

export type Repair =
  | { action: "run"; command: string }
  /** Stop the servers that earlier commands left running. */
  | { action: "stop-servers" };

export type Diagnosis = {
  /** Kebab-case rule name, e.g. "npm-lock-out-of-sync". */
  rule: string;
  blame: Blame;
  cause: string;
  /** Null unless blame is "repo" or "unknown". */
  advice: string | null;
  repair: Repair | null;
  /** The tool that a fresh machine lacks and the README keeps quiet about, if that is all. */
  missing?: string;
};

export type DiagnoseInput = {
  command: string;
  exit: number;
  /** Cleaned output, last 16000 characters. */
  output: string;
  scene: Scene;
  /** All files of the repo. */
  files: string[];
  readme: string;
  /** Rules whose repair was already tried on this command. */
  triedRules: string[];
};

// ---------------------------------------------------------------- the verdict

export type Mark = {
  id: string;
  got: number;
  max: number;
  reason: string;
  /** Set exactly when got < max. */
  advice: string | null;
};

export type ProjectKind =
  | "chain" | "web" | "service" | "cli" | "library" | "game" | "mobile" | "model" | "extension"
  | "desktop" | "bot" | "list" | "template" | "editor" | "mcp" | "action" | "infra" | "other";

/** What he takes the project for. */
export type ProjectView = {
  kind: ProjectKind;
  /** With its article: "a web app". */
  label: string;
  /** The README's own first sentence about itself. Untrusted. */
  about: string | null;
  stack: string[];
};

/** `quote` is really in the README, an output or a path: critic.ts has checked. Both untrusted. */
export type Remark = { text: string; quote: string };
export type Review = { what: string; best: Remark | null; worst: Remark | null; next: string | null };

export type MarkGroupId = "works" | "readme" | "repo" | "life";

export type MarkGroup = { id: MarkGroupId; title: string; got: number; max: number; marks: Mark[] };

export type Marks = {
  /** 0 to 100, or null when no command could be judged fairly. */
  score: number | null;
  groups: MarkGroup[];
};

export type Issue = {
  title: string;
  /** Full Markdown, for the copy button. */
  body: string;
  /** Prefilled GitHub address; null when the repo takes no issues or is an example. */
  url: string | null;
};

export type Words = {
  /** Two lines knitted on the chest, each at most 7 characters of A-Z 0-9 / ! ? and space. */
  chest: [string, string];
  headline: string;
  summary: string;
};

export type FailureKind = "not-found" | "github" | "machine" | "interrupted";
export type Failure = { kind: FailureKind; message: string };

export type Phase =
  | "queued"
  | "reading"
  | "unpacking"
  | "typing"
  | "repairing"
  | "judging"
  | "done"
  | "failed";

/** One JSON document from the first second to the last. Stored, and sent to the page as it is. */
export type Verdict = {
  id: string;
  phase: Phase;
  /** Lower-case "owner/name" until GitHub has answered, then GitHub's spelling. */
  repo: string;
  url: string;
  sha: string | null;
  /** Where the README lies in the repo. Untrusted. */
  readme?: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** Only while phase is "queued": how many are ahead of him. */
  ahead: number;
  words: Words;
  steps: Step[];
  /** Commands left out because of the limit. */
  more: number;
  marks: Marks | null;
  /** Missing on verdicts from before he looked at that. */
  project?: ProjectView | null;
  /** Claude's opinion. Missing or null: there is none. It has no say in the marks. */
  review?: Review | null;
  issue: Issue | null;
  commits: Commits | null;
  tools: Record<string, string>;
  failure: Failure | null;
  /** Set on recorded examples (and on replays of them). The page must show it. */
  example: { note: string } | null;
  /** He read the repo on GitHub and typed nothing, because there is no machine. Then marks.score is null. */
  looked?: true;
};

export type VerdictSummary = {
  id: string;
  repo: string;
  sha: string | null;
  score: number | null;
  word: string;
  example: boolean;
};

// ---------------------------------------------------------------- HTTP

export type Mode = "live" | "demo";

export type StateResponse = {
  mode: Mode;
  daily: { limit: number; left: number };
  waiting: number;
  /** Without a machine he still reads real repos on GitHub. */
  looks?: true;
  /** Recorded examples only. Verdicts on visitors' repos are never listed. */
  examples: VerdictSummary[];
};

/** The shapes in which share.ts can write a finished verdict: /api/verdicts/<id>/<kind>. */
export type FileKind =
  | "badge.svg" | "card.svg" | "report.md" | "issue.md" | "setup.sh" | "workflow.yml" | "quickstart.md" | "verdict.txt" | "junit.xml";

/** What he says to a README that he only reads. */
export type ReadingResponse = {
  commands: Pick<FoundCommand, "text" | "line" | "skip">[];
  more: number;
  project: ProjectView;
  /** Without "works", because nothing was typed, and without what he can't know. */
  groups: MarkGroup[];
};

export type JudgeRequest = { repo: string };
export type JudgeResponse = { id: string };

export type ErrorCode =
  | "bad-repo"
  | "bad-request"
  | "not-found"
  | "daily-limit"
  | "queue-full"
  | "slow-down"
  | "demo"
  | "internal";
export type ErrorResponse = { error: { code: ErrorCode; message: string } };

// ---------------------------------------------------------------- the sweater

export type SweaterBandState =
  | "empty" // waiting: plain grey yarn
  | "knitting" // being typed: half of the row in colour, moving
  | "whole" // works
  | "patched" // repaired
  | "hole" // broken
  | "unknit"; // blocked or skipped: plain grey yarn, thinner

export type SweaterInput = {
  /** Repo name in lower case, or "" on the first page. Decides colours and motifs. */
  seed: string;
  chest: [string, string];
  /** One per step, at most 10, in order. Empty on the first page. */
  bands: { id: string; state: SweaterBandState }[];
  /** 364 counts, or null: no calendar band. */
  days: number[] | null;
  /** Another number gives other colours for the same repo. */
  dye?: number;
};

export type HealthResponse = { ok: true; mode: Mode; github: "connector" | "anonymous" | "unknown" };
