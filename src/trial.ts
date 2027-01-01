// One trial: types the README's commands into a bench, watches them, tries repairs,
// and keeps the repo's faults apart from bad luck. It only talks to `Bench.run`.
//
// Everything that comes back from the bench is untrusted. The repo's code runs there and
// could write to ~/.momos, so every value is checked before it is used again.
//
// Not verified yet: none of these scripts has run on a real Sprite. The first thing to check
// there is whether a process started with `setsid` outlives the exec that started it.

import { posix } from "node:path";
import { scriptHeader } from "./bench.ts";
import { diagnose as realDiagnose } from "./diagnose.ts";
import type {
  Bench,
  DiagnoseInput,
  Diagnosis,
  Failure,
  FoundCommand,
  ReadmeReading,
  RepoFacts,
  Scene,
  Step,
  TrialResult,
} from "./types.ts";

export const LIMITS: {
  commandMs: number;
  repairMs: number;
  trialMs: number;
  lookMs: number;
  repairs: number;
  retries: number;
} = {
  commandMs: 240_000,
  repairMs: 240_000,
  trialMs: 720_000,
  lookMs: 1_500,
  repairs: 2,
  retries: 2,
};

export type TrialUpdate = {
  phase: "unpacking" | "typing" | "repairing";
  steps: Step[];
  tools: Record<string, string>;
};

export type TrialOptions = {
  bench: Bench;
  facts: RepoFacts;
  reading: ReadmeReading;
  onUpdate(update: TrialUpdate): void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  limits?: Partial<typeof LIMITS>;
  /** Body instead of the clone. Must print `code=ok:<absolute folder>` last. Only scripts/ and tests use it. */
  codeScript?: string;
  /** For tests only. Default: diagnose.ts. */
  diagnose?: (input: DiagnoseInput) => Diagnosis;
};

const SCRIPT_BYTES = 8192;
const TAIL = 16_000;
const KEEP = 4_000;
const RETRY_WAITS = [3_000, 8_000];
/** Extra looks after `server &` has exited 0, so that its port is there before the next command. */
const BACKGROUND_LOOKS = 6;
const TOOLS = ["node", "npm", "python3", "go", "cargo", "ruby", "docker"];

const SAY = {
  machine: "My machine gave up before I could type anything. That is my bad luck, not your repo's.",
  lost: "I lost sight of it. My fault, so it doesn't count.",
  watching: "It was still running and never opened a port, so I can't say.",
  slow: "It took longer than my patience, which is 4 minutes. That doesn't count.",
  time: "I ran out of time. That doesn't count.",
  tainted: "It failed, but an earlier command I couldn't judge may be why.",
  blocked: "Never got there.",
  tooLong: "It is too long to type.",
  errorPage: "It answers, but with an error page.",
  stoppedServers: "A server from an earlier command was in its way, so I stopped that one first.",
  fixedMachine: "My machine was missing something, so I put that right first. It costs nothing.",
  repairLuck: "I couldn't finish trying a repair. The network got in the way.",
  repairLost: "I couldn't finish trying a repair. My machine got in the way.",
  repairSlow: "I couldn't finish trying a repair. It took longer than my patience.",
  repairTime: "I couldn't finish trying a repair. I ran out of time.",
  noCount: "That doesn't count.",
  notEnough: "The usual repair wasn't enough here. Start from a fresh clone and work through the errors one by one.",
};

// ---------------------------------------------------------------- the scripts

const encode = (text: string): string => Buffer.from(text, "utf8").toString("base64");

// Written once by `prepare`. ports.sh lists listening ports: all of them on Linux, only those
// of one process group elsewhere, because there the computer runs other programs too.
const PORTS_SH = `{ if [ -r /proc/net/tcp ]; then
  cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk '$4=="0A"{n=split($2,a,":");print a[n]}' | sort -u |
    while read -r h; do echo "$((16#$h))"; done
elif [ -n "$1" ]; then
  lsof -a -g "$1" -nP -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR>1{n=split($(NF-1),a,":");print a[n]}'
fi; } | sort -nu`;

// $1 a port, $2 a run's folder. True when the port belongs to another run, such as a slow
// `npm start &`. Linux only; elsewhere ports.sh has already looked at one group alone.
// A port whose owner can't be found (a container's) is not another run's.
// Only tried with an invented /proc so far, not on a real Linux.
const THEIRS_SH = `i=$(cat /proc/net/tcp /proc/net/tcp6 2>/dev/null |
  awk -v h="$(printf %04X "$1")" '$4=="0A"{n=split($2,a,":");if(a[n]==h)print $10}')
o=1
for n in $i; do
  for f in $(find /proc/[0-9]*/fd -lname "socket:\\[$n\\]" 2>/dev/null); do
    g=$(sed 's/.*) //' "\${f%/fd/*}/stat" 2>/dev/null | cut -d ' ' -f 3)
    [ -n "$g" ] || continue
    [ "$g" = "$(cat "$2/pid")" ] && exit 1
    cat "\${2%/*}"/*/pid | grep -qx "$g" && o=0
  done
done
exit $o`;

// $1 the run's folder, $2 the variables to load. Long names, so a README's variables don't clash.
// From a step's second run on, the folders of its first one may be there already. That is his doing.
const IN_SH = `. "$2"
momos_d=$1
momos_o=$OLDPWD
cd "$(cat "$momos_d/from")" || { : > "$momos_d/lost"; exit 97; }
OLDPWD=$momos_o
trap 'momos_c=$?; export -p > "$momos_d/env"; pwd > "$momos_d/cwd"; exit $momos_c' EXIT
case "\${momos_d##*.}" in 1) ;; *) mkdir() { command mkdir -p "$@"; };; esac
set --
. "$momos_d/cmd"`;

// A process of its own, so that "exec node server.js" still leaves an exit code.
const OUT_SH = `bash "\${0%/*}/in.sh" "$1" "$2"
c=$?
[ -e "$1/lost" ] && exit
echo "$c" > "$1/exit.tmp"
mv "$1/exit.tmp" "$1/exit"`;

const PREPARE = `S=$HOME/.momos
mkdir -p "$S" || exit
cat > "$S/ports.sh" <<'MOMOS_END'
${PORTS_SH}
MOMOS_END
cat > "$S/theirs.sh" <<'MOMOS_END'
${THEIRS_SH}
MOMOS_END
cat > "$S/in.sh" <<'MOMOS_END'
${IN_SH}
MOMOS_END
cat > "$S/out.sh" <<'MOMOS_END'
${OUT_SH}
MOMOS_END
rm -f "$S/env"
bash -lc 'export -p > "$HOME/.momos/env"' >/dev/null 2>&1
cat >> "$S/env" <<'MOMOS_END'
export TERM=dumb NO_COLOR=1 DEBIAN_FRONTEND=noninteractive
export npm_config_yes=true npm_config_audit=false npm_config_fund=false npm_config_update_notifier=false
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 GIT_TERMINAL_PROMPT=0 PIP_NO_INPUT=1 BROWSER=true
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/go/bin:$PATH"
MOMOS_END
echo "home=$HOME"
echo "ports=$(bash "$S/ports.sh" | tr '\\n' ',')"
. "$S/env"
for t in ${TOOLS.join(" ")}; do
  command -v "$t" >/dev/null 2>&1 || continue
  if [ "$t" = go ]; then v=$(go version 2>/dev/null); else v=$("$t" --version 2>/dev/null); fi
  v=$(printf '%s\\n' "$v" | grep -oE 'v?[0-9]+(\\.[0-9]+)+' | head -n 1)
  [ -n "$v" ] && echo "tool.$t=$v"
done
exit 0`;

function prepareScript(): string {
  return `${scriptHeader("prepare", {})}${PREPARE}\n`;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** Null when the address or the commit isn't one we would type. */
function codeScript(facts: RepoFacts, body: string | undefined): string | null {
  const data = { url: facts.url, sha: facts.sha, name: facts.name };
  if (body !== undefined) return `${scriptHeader("code", data)}${body}\n`;
  if (!OWNER.test(facts.owner) || !NAME.test(facts.name)) return null;
  if (facts.url !== `https://github.com/${facts.owner}/${facts.name}`) return null;
  if (!/^[0-9a-f]{40}$/.test(facts.sha)) return null;
  // A repo called ".momos" or ".profile" must not land on a file that is already there.
  const folder = facts.name.startsWith(".") ? `repo${facts.name}` : facts.name;
  return `${scriptHeader("code", data)}export GIT_TERMINAL_PROMPT=0
D=$HOME/${folder}
U=${facts.url}.git
if mkdir -p "$D" && cd "$D" && git init -q &&
  { git remote add origin "$U" 2>/dev/null || git remote set-url origin "$U"; } &&
  git fetch -q --depth 1 "$U" ${facts.sha} && git checkout -q -f FETCH_HEAD
then echo; echo "code=ok:$D"
else echo; echo code=failed
fi
`;
}

function startScript(run: string, command: string, cwd: string, env: string): string {
  const cmd64 = encode(command);
  const cwd64 = encode(cwd);
  return `${scriptHeader("start", { run, cmd: cmd64, cwd: cwd64, env })}S=$HOME/.momos; D=$S/${run}
mkdir "$D" 2>/dev/null || { [ -d "$D" ] && echo started; exit; }
printf %s '${cmd64}' | base64 -d > "$D/cmd"
printf %s '${cwd64}' | base64 -d > "$D/from"
E=$S/${env === "" ? "env" : `${env}/env`}
[ -r "$E" ] || E=$S/env
bash "$S/ports.sh" > "$D/before"
if command -v setsid >/dev/null; then setsid nohup bash "$S/out.sh" "$D" "$E" </dev/null >"$D/log" 2>&1 &
else set -m; nohup bash "$S/out.sh" "$D" "$E" </dev/null >"$D/log" 2>&1 &
fi
echo $! > "$D/pid"
echo started
`;
}

// `alive` is read before `exit`: a process that has just ended has always left its exit code.
// Ports that were open before the start are left out here, daemons of earlier commands too.
// So are those that an earlier command's processes open only now.
function lookScript(run: string): string {
  return `${scriptHeader("look", { run })}S=$HOME/.momos; D=$S/${run}
p=$(cat "$D/pid" 2>/dev/null)
a=0; [ -n "$p" ] && kill -0 "$p" 2>/dev/null && a=1
x=$(cat "$D/exit" 2>/dev/null)
echo "exit=$x"
echo "alive=$a"
echo "ports=$(bash "$S/ports.sh" "$p" | while read -r n; do grep -qx "$n" "$D/before" 2>/dev/null || bash "$S/theirs.sh" "$n" "$D" </dev/null 2>/dev/null || echo "$n"; done | tr '\\n' ',')"
[ -n "$x" ] && echo "cwd=$(head -n 1 "$D/cwd" 2>/dev/null)"
echo ---
tail -c ${TAIL} "$D/log" 2>/dev/null
exit 0
`;
}

function knockScript(ports: number[]): string {
  return `${scriptHeader("knock", { ports })}for p in ${ports.join(" ")}; do
  r=closed
  for h in 127.0.0.1 '[::1]'; do
    c=$(curl -s -m 2 --noproxy '*' -o /dev/null -w '%{http_code}' "http://$h:$p/" 2>/dev/null)
    case $c in [1-9][0-9][0-9]) r=$c; break;; esac
  done
  if [ "$r" = closed ]; then
    for h in 127.0.0.1 ::1; do
      if (exec 3<>"/dev/tcp/$h/$p") 2>/dev/null; then r=0; break; fi
    done
  fi
  echo "$p=$r"
done
`;
}

function gatherScript(cwd: string): string {
  const cwd64 = encode(cwd);
  return `${scriptHeader("gather", { cwd: cwd64 })}cd "$(printf %s '${cwd64}' | base64 -d)" 2>/dev/null || { echo cwd=; echo ---; exit; }
echo "cwd=$(pwd)"
ls -A | head -n 200 | sed 's/^/entry=/'
echo ---
[ -f package.json ] && head -c 60000 package.json
exit 0
`;
}

function stopScript(runs: string[]): string {
  return `${scriptHeader("stop", { runs })}S=$HOME/.momos
each() { for r in ${runs.join(" ")}; do
  p=$(cat "$S/$r/pid" 2>/dev/null)
  case $p in ''|*[!0-9]*|0|1) ;; *) kill "$1" -- "-$p" 2>/dev/null;; esac
done; }
each -TERM
sleep 1
each -KILL
echo stopped
`;
}

// ---------------------------------------------------------------- reading the answers

/** No ANSI, no control characters, progress lines collapsed. Keeps the end. */
export function cleanOutput(raw: string, max: number): string {
  const text = raw
    .replace(/\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "") // titles, links and other strings
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?/g, "") // colours, cursor
    .replace(/\x1b[ -/]*[0-~]?/g, "")
    .split("\n")
    .map((line) => {
      // What a terminal would show in the end: the last non-empty thing written over the line.
      if (!line.includes("\r")) return line;
      const parts = line.split("\r").filter((part) => part.trim() !== "");
      return parts[parts.length - 1] ?? "";
    })
    .join("\n")
    // Control characters except tab and newline, and those that turn or hide text.
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/^(?:\ufffd|[ \t]*\n)+/, "")
    .trimEnd();
  if (max <= 0) return "";
  if (text.length <= max) return text;
  const end = text.slice(-max);
  return /^[\udc00-\udfff]/.test(end) ? end.slice(1) : end;
}

function split(answer: string): { fields: string[]; rest: string } {
  const lines = answer.split("\n");
  const at = lines.indexOf("---");
  return at < 0
    ? { fields: lines, rest: "" }
    : { fields: lines.slice(0, at), rest: lines.slice(at + 1).join("\n") };
}

function field(fields: string[], key: string): string {
  const line = fields.find((entry) => entry.startsWith(`${key}=`));
  return line === undefined ? "" : line.slice(key.length + 1);
}

function readPorts(list: string): number[] {
  const ports = list
    .split(",")
    .filter((part) => /^\d{1,5}$/.test(part))
    .map(Number)
    .filter((port) => port > 0 && port < 65_536);
  return [...new Set(ports)];
}

function readFolder(value: string): string | null {
  return /^\/[^\x00-\x1f]{0,1000}$/.test(value) ? value : null;
}

type Look = { exit: number | null; alive: boolean; ports: number[]; cwd: string | null; log: string };

function readLook(answer: string): Look {
  const { fields, rest } = split(answer);
  if (!fields.some((line) => line.startsWith("alive="))) throw new Error("a look without an answer");
  const exit = field(fields, "exit");
  return {
    exit: /^\d{1,3}$/.test(exit) ? Number(exit) : null,
    alive: field(fields, "alive") === "1",
    ports: readPorts(field(fields, "ports")),
    cwd: readFolder(field(fields, "cwd")),
    log: rest,
  };
}

/** Port to HTTP status; 0 accepts without HTTP. Closed ports are left out. */
function readKnock(answer: string, asked: number[]): Map<number, number> {
  const answers = new Map<number, number>();
  for (const line of answer.split("\n")) {
    const match = /^(\d{1,5})=(\d{1,3})$/.exec(line.trim());
    if (match && asked.includes(Number(match[1]))) answers.set(Number(match[1]), Number(match[2]));
  }
  return answers;
}

function readScripts(text: string): string[] | null {
  try {
    const data: unknown = JSON.parse(text.replace(/^\ufeff/, ""));
    if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
    const scripts = (data as { scripts?: unknown }).scripts;
    if (typeof scripts !== "object" || scripts === null || Array.isArray(scripts)) return [];
    return Object.keys(scripts).slice(0, 200);
  } catch {
    return null;
  }
}

function readTools(fields: string[]): Record<string, string> {
  const tools: Record<string, string> = {};
  for (const tool of TOOLS) {
    const version = field(fields, `tool.${tool}`).trim();
    if (/^[A-Za-z0-9.+_-]{1,40}$/.test(version)) tools[tool] = version;
  }
  return tools;
}

// ---------------------------------------------------------------- the trial

export function firstSteps(reading: ReadmeReading): Step[] {
  return reading.commands.map((command) => ({
    id: command.id,
    command: command.text,
    ...(command.run === command.text ? {} : { typed: command.run }),
    line: command.line,
    state: command.skip === null ? "waiting" : "skipped",
    port: null,
    exit: null,
    cause: command.skip,
    advice: null,
    repair: null,
    tried: [],
    note: null,
    output: "",
    seconds: null,
  }));
}

/** Where the next command starts: a folder, and the run whose variables it loads. */
type Place = { cwd: string; env: string };

type Outcome =
  | { kind: "exit"; run: string; code: number; ports: number[]; cwd: string | null; log: string }
  | { kind: "server"; run: string; port: number; http: number; ports: number[]; log: string }
  | { kind: "slow"; log: string }
  | { kind: "lost" }
  | { kind: "time" };

type Failed = Extract<Outcome, { kind: "exit" }>;

/**
 * True when the repair is the same command with the script's name spelled right: `npm run build`
 * for `npm run biuld`. Then it is typed instead of the command. Before it would change nothing.
 * Only when the wrong name is all that is left of the command, so nothing gets lost.
 */
export function isReplacement(command: string, repair: string, scripts: string[] | null): boolean {
  if (scripts === null) return false;
  const right = /^(npm|pnpm|yarn|bun) run (\S+)$/.exec(repair);
  const last = command.split("&&").at(-1)!.trim();
  const typed = /^(npm|pnpm|yarn|bun)(?: run(?:-script)?)? ([^\s;|&<>()$`'"\\]+)$/.exec(last);
  return right !== null && typed !== null && right[1] === typed[1] && scripts.includes(right[2]!) && !scripts.includes(typed[2]!);
}

const ENDS = [
  /^(?:npm|pnpm|yarn|bun) (?:run )?(?:test|install|i|ci|lint|check)(?= |$)/,
  /^(?:python[\d.]* -m )?pytest(?= |$)/,
  /^(?:go|cargo|dotnet) (?:test|build)(?= |$)/,
];
const TASKS = /^(?:make|(?:\.\/)?gradlew?|(?:\.\/)?mvnw?) (.+)$/;

/**
 * True when its last part is a job that ends by itself, such as `npm test`. A port that such a job
 * opens on the way is no proof that it works: its exit code is. `npm run build` isn't here, because
 * some projects start a server with it.
 */
export function endsByItself(command: string): boolean {
  const last = command.split(/&&|\|\||[;\n]|\s&\s+(?=\S)/).at(-1)!.replace(/[)}\s]+$/, "").replace(/^[({\s]+/, "");
  if (last.endsWith("&")) return false;
  const plain = last.replace(/^(?:\w+=\S* +|sudo +)+/, "").replace(/\s+/g, " ");
  if (ENDS.some((pattern) => pattern.test(plain))) return true;
  const tasks = (TASKS.exec(plain)?.[1] ?? "").split(" ").filter((word) => !word.startsWith("-"));
  return (
    tasks.some((task) => /^(?:.*:)?(?:test|build|check|assemble|package|install)$/.test(task)) &&
    !tasks.some((task) => /run|serve|start|dev|watch/i.test(task))
  );
}

/** What an earlier command that wasn't judged does to later failures. */
type Taint = "none" | "readme" | "full";

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function runTrial(options: TrialOptions): Promise<TrialResult> {
  const { bench, facts, reading } = options;
  const limits = { ...LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const diagnose = options.diagnose ?? realDiagnose;
  const steps = firstSteps(reading);
  let tools: Record<string, string> = {};

  // Time is the clock or the sum of the waits, whichever is more. So a clock that stands still
  // or a sleep that doesn't (as in tests) can't make a trial endless.
  let slept = 0;
  const sleep = async (ms: number): Promise<void> => {
    slept += ms;
    await (options.sleep ?? wait)(ms);
  };
  const stopwatch = (): (() => number) => {
    const from = now();
    const sleptBefore = slept;
    return () => Math.max(now() - from, slept - sleptBefore);
  };
  const trialTime = stopwatch();

  const update = (phase: TrialUpdate["phase"]): void => {
    try {
      options.onUpdate({ phase, steps: structuredClone(steps), tools: { ...tools } });
    } catch {
      // Whoever watches can't stop the trial.
    }
  };

  const giveUp = (): TrialResult => {
    const failure: Failure = { kind: "machine", message: SAY.machine };
    return { steps, tools, failure };
  };

  // ---- unpacking
  update("unpacking");
  let root = "";
  let busyPorts: number[] = [];
  try {
    const { fields } = split(await bench.run(prepareScript(), { timeoutMs: 60_000 }));
    if (readFolder(field(fields, "home")) === null) return giveUp();
    busyPorts = readPorts(field(fields, "ports"));
    tools = readTools(fields);
    update("unpacking");

    const script = codeScript(facts, options.codeScript);
    if (script === null) return giveUp();
    for (let attempt = 0; attempt < 2 && root === ""; attempt++) {
      if (attempt > 0) await sleep(RETRY_WAITS[0]!);
      const lines = (await bench.run(script, { timeoutMs: 120_000 })).trimEnd().split("\n");
      const last = lines[lines.length - 1] ?? "";
      if (last.startsWith("code=ok:")) root = readFolder(last.slice("code=ok:".length)) ?? "";
    }
    if (root === "") return giveUp();
  } catch {
    return giveUp();
  }

  // ---- typing
  let place: Place = { cwd: root, env: "" };
  let taint: Taint = "none";
  /** Commands that worked and may have left something running, with the ports they opened. */
  let kept: { run: string; ports: number[] }[] = [];

  const stop = async (runs: string[]): Promise<void> => {
    if (runs.length > 0) await bench.run(stopScript(runs));
  };
  const stopQuietly = async (run: string): Promise<void> => {
    try {
      await stop([run]);
    } catch {
      // The bench is deleted soon anyway.
    }
  };

  /** Starts one command in the background and looks at it until something is known. */
  async function run(
    id: string,
    command: string,
    from: Place,
    what: { ms: number; server: boolean; seen?: (log: string) => void },
  ): Promise<Outcome> {
    if (trialTime() >= limits.trialMs) return { kind: "time" };
    const script = startScript(id, command, from.cwd, from.env);
    if (Buffer.byteLength(script) >= SCRIPT_BYTES) throw new TooLong();
    const time = stopwatch();
    const known = new Set([...busyPorts, ...kept.flatMap((one) => one.ports)]);
    const answered = new Map<number, number>(); // port to looks in a row
    let log = "";
    let extraLooks = what.server && /[^&]&\s*$/.test(command) ? BACKGROUND_LOOKS : 0;
    try {
      if (!(await bench.run(script)).split("\n").includes("started")) return { kind: "lost" };
      for (;;) {
        await sleep(limits.lookMs);
        const look = readLook(await bench.run(lookScript(id)));
        log = look.log;
        what.seen?.(log);
        const ports = look.ports.filter((port) => !known.has(port));
        if (look.exit !== null) {
          if (look.exit === 0 && ports.length === 0 && extraLooks-- > 0) continue;
          return { kind: "exit", run: id, code: look.exit, ports, cwd: look.cwd, log };
        }
        if (!look.alive) return { kind: "lost" };

        if (what.server) {
          const asked = ports.slice(0, 6);
          const answers =
            asked.length > 0
              ? readKnock(await bench.run(knockScript(asked), { timeoutMs: 60_000 }), asked)
              : new Map<number, number>();
          for (const port of [...answered.keys()]) if (!answers.has(port)) answered.delete(port);
          for (const port of answers.keys()) answered.set(port, (answered.get(port) ?? 0) + 1);
          // A page before an error page before a port that says nothing.
          const rank = (http: number): number => (http === 0 ? 2 : http >= 500 ? 1 : 0);
          const best = [...answers]
            .filter(([port]) => (answered.get(port) ?? 0) >= 2)
            .sort((a, b) => rank(a[1]) - rank(b[1]) || a[0] - b[0])[0];
          if (best) return { kind: "server", run: id, port: best[0], http: best[1], ports, log };
        }

        const outOfTime = trialTime() >= limits.trialMs;
        if (outOfTime || time() >= what.ms) {
          await stopQuietly(id);
          return outOfTime ? { kind: "time" } : { kind: "slow", log };
        }
      }
    } catch (error) {
      await stopQuietly(id);
      throw error;
    }
  }

  async function lookAround(folder: string): Promise<Scene> {
    const { fields, rest } = split(await bench.run(gatherScript(folder)));
    return {
      cwd: posix.relative(root, folder) || ".",
      entries: fields
        .filter((line) => line.startsWith("entry="))
        .slice(0, 200)
        .map((line) => line.slice("entry=".length)),
      scripts: readScripts(rest),
      tools: { ...tools },
    };
  }

  /** Types one command until it is judged. Changes the step, `place`, `kept` and `taint`. */
  async function judge(step: Step, command: FoundCommand): Promise<void> {
    const before = place;
    const triedRules: string[] = [];
    const worked: string[] = []; // repairs that exited 0
    const attempted: string[] = []; // all repairs for the repo's faults
    const failedRepairs: string[] = [];
    const notes: string[] = [];
    let runs = 0;
    let luck = 0;
    let machineRepairs = 0;
    /** The first failure that is the repo's. From then on the command counts. */
    let counted: Diagnosis | null = null;
    /** The tools it lacked, as long as nothing else was wrong. Null: something else was. */
    let lacked: string[] | null = [];
    /** What is typed: the README's command, until a repair replaces it. */
    let typed = command.run;

    const nextRun = (): string => `${command.id}.${++runs}`;
    const phase = (): "typing" | "repairing" => (counted === null ? "typing" : "repairing");
    const skip = (cause: string, taints: boolean): void => {
      step.state = "skipped";
      step.cause = cause;
      if (taints) taint = "full";
    };
    const broken = (): void => {
      const { cause, advice, repair } = counted!;
      // The advice often names the repair, and he recommends one only after it worked. A script's
      // right name stays: the README has it wrong, whatever that script does.
      const inVain = repair?.action === "run" && repair.command !== typed && attempted.includes(repair.command);
      step.state = "broken";
      step.cause = cause;
      step.advice = inVain ? SAY.notEnough : advice;
      step.tried = [...new Set(attempted)];
    };
    /**
     * Something that isn't the repo's fault ended it, so it doesn't count. Not after a fault of
     * the repo either: the repair might have worked, and later commands would be blocked for nothing.
     */
    const end = (cause: string, taints: boolean, note: string): void => {
      if (counted === null) return skip(cause, taints);
      skip(`${counted.cause} ${note}${note.includes("count") ? "" : ` ${SAY.noCount}`}`, taints);
      step.tried = [...new Set(failedRepairs)];
    };
    const works = (): void => {
      // A repair is only recommended when it was needed and the command then worked.
      if (counted !== null && worked.length > 0) {
        step.state = "repaired";
        step.cause = counted.cause;
        step.advice = counted.advice;
        step.repair = { commands: [...worked] };
        step.tried = [...new Set(failedRepairs)];
        if (lacked !== null && lacked.length > 0) step.missing = lacked.join(" and ");
      } else {
        step.state = "works";
      }
    };
    const showLog = (log: string): void => {
      if (counted !== null) return; // the output of the failure stays
      const output = cleanOutput(log, KEEP);
      if (output === step.output) return;
      step.output = output;
      update("typing");
    };

    const typeIt = async (from: Place): Promise<void> => {
      for (;;) {
        const outcome = await run(nextRun(), typed, from, {
          ms: limits.commandMs,
          server: !endsByItself(typed),
          seen: showLog,
        });
        if (outcome.kind === "time") return end(SAY.time, true, SAY.repairTime);
        if (outcome.kind === "lost") return end(SAY.lost, true, SAY.repairLost);
        if (outcome.kind === "slow") {
          const watching = /\b(?:watching|ready|listening|started|compiled)\b/i.test(cleanOutput(outcome.log, KEEP));
          return watching
            ? end(SAY.watching, false, `After the repair I still couldn't tell. ${SAY.watching}`)
            : end(SAY.slow, true, SAY.repairSlow);
        }
        if (outcome.kind === "server") {
          step.exit = null;
          step.port = outcome.port;
          if (outcome.http >= 500) notes.push(SAY.errorPage);
          kept.push({ run: outcome.run, ports: outcome.ports });
          place = { cwd: before.cwd, env: from.env };
          return works();
        }
        step.exit = outcome.code;
        if (outcome.code === 0) {
          kept.push({ run: outcome.run, ports: outcome.ports });
          // Without a folder the variables weren't saved either (exec, or a trap of its own).
          place = outcome.cwd === null ? from : { cwd: outcome.cwd, env: outcome.run };
          return works();
        }
        const next = await afterFailure(outcome, from);
        if (next === null) return;
        await stop([outcome.run]); // what a failed command left running would be in the way
        from = next;
      }
    };

    /** Null: the step is decided. Otherwise where to type the command again. */
    const afterFailure = async (failed: Failed, from: Place): Promise<Place | null> => {
      const after: Place =
        failed.cwd === null ? { cwd: from.cwd, env: from.env } : { cwd: failed.cwd, env: failed.run };
      const scene = await lookAround(after.cwd);
      const input = {
        command: typed,
        exit: failed.code,
        output: cleanOutput(failed.log, TAIL),
        scene,
        files: facts.files,
        readme: facts.readme?.text ?? "",
      };
      for (;;) {
        const found = diagnose({ ...input, triedRules: [...triedRules] });

        if (found.blame === "luck") {
          if (luck >= limits.retries) {
            end(found.cause, true, SAY.repairLuck);
            return null;
          }
          await sleep(RETRY_WAITS[Math.min(luck++, RETRY_WAITS.length - 1)]!);
          return from;
        }

        if (found.blame === "reader" || found.blame === "key") {
          end(found.cause, found.blame === "key", `A repair got it further, then I had to stop. ${found.cause}`);
          return null;
        }

        if (found.blame === "machine") {
          const fixed = await repairMachine(found, after);
          if (fixed === null) {
            end(found.cause, true, `A repair got it further, then I had to stop. ${found.cause}`);
            return null;
          }
          return { cwd: from.cwd, env: fixed === "" ? from.env : fixed };
        }

        // The repo's fault, or nobody knows whose.
        if (counted === null) {
          if (taint === "full" || (taint === "readme" && found.blame === "unknown")) {
            skip(SAY.tainted, true);
            return null;
          }
          counted = found;
          step.output = cleanOutput(failed.log, KEEP);
        }
        if (found.missing === undefined) lacked = null;
        else if (lacked !== null && !lacked.includes(found.missing)) lacked.push(found.missing);
        if (found.repair === null || attempted.length >= limits.repairs || triedRules.includes(found.rule)) {
          broken();
          return null;
        }
        triedRules.push(found.rule);
        step.state = "repairing";
        update("repairing");

        if (found.repair.action === "stop-servers") {
          if (!(await stopServers())) continue;
          notes.push(SAY.stoppedServers);
          return from;
        }
        const repair = found.repair.command;
        attempted.push(repair);
        if (isReplacement(typed, repair, scene.scripts)) {
          // Starts where the failed one gave up, so an `&&` before it isn't done twice.
          worked.push(repair);
          typed = repair;
          return after;
        }
        const result = await runRepair(repair, after);
        if (result.kind === "done") {
          // The corrected command stays last: share.ts takes the last one for it.
          worked.splice(typed === command.run ? worked.length : -1, 0, repair);
          return { cwd: from.cwd, env: result.env };
        }
        if (result.kind === "stopped") {
          end(result.note, true, result.note);
          return null;
        }
        failedRepairs.push(repair);
        // It didn't even run through. Ask for another idea about the same failure.
      }
    };

    const stopServers = async (): Promise<boolean> => {
      if (kept.length === 0) return false;
      await stop(kept.map((one) => one.run));
      kept = [];
      return true;
    };

    /** The run id whose variables to use ("" for unchanged), or null when it didn't help. */
    const repairMachine = async (found: Diagnosis, after: Place): Promise<string | null> => {
      if (found.repair === null || machineRepairs >= limits.repairs || triedRules.includes(found.rule)) return null;
      machineRepairs++;
      triedRules.push(found.rule);
      if (found.repair.action === "stop-servers") {
        if (!(await stopServers())) return null;
        notes.push(SAY.stoppedServers);
        return "";
      }
      const result = await runRepair(found.repair.command, after);
      if (result.kind !== "done") return null;
      notes.push(SAY.fixedMachine);
      return result.env;
    };

    const runRepair = async (
      repair: string,
      from: Place,
    ): Promise<{ kind: "done"; env: string } | { kind: "failed" } | { kind: "stopped"; note: string }> => {
      for (;;) {
        const outcome = await run(nextRun(), repair, from, { ms: limits.repairMs, server: false });
        if (outcome.kind === "time") return { kind: "stopped", note: SAY.repairTime };
        if (outcome.kind === "slow") return { kind: "stopped", note: SAY.repairSlow };
        if (outcome.kind !== "exit") return { kind: "stopped", note: SAY.repairLost };
        if (outcome.code === 0) {
          kept.push({ run: outcome.run, ports: outcome.ports });
          return { kind: "done", env: outcome.cwd === null ? from.env : outcome.run };
        }
        await stop([outcome.run]);
        const found = diagnose({
          command: repair,
          exit: outcome.code,
          output: cleanOutput(outcome.log, TAIL),
          scene: await lookAround(outcome.cwd ?? from.cwd),
          files: facts.files,
          readme: facts.readme?.text ?? "",
          triedRules: [],
        });
        if (found.blame === "machine") return { kind: "stopped", note: SAY.repairLost };
        if (found.blame !== "luck") return { kind: "failed" };
        if (luck >= limits.retries) return { kind: "stopped", note: SAY.repairLuck };
        await sleep(RETRY_WAITS[Math.min(luck++, RETRY_WAITS.length - 1)]!);
      }
    };

    const time = stopwatch();
    step.state = "typing";
    update("typing");
    try {
      await typeIt(before);
    } catch (error) {
      // The bench stopped answering, or a mistake of ours. Neither is the repo's fault.
      if (error instanceof TooLong) end(SAY.tooLong, true, SAY.repairLost);
      else end(SAY.lost, true, SAY.repairLost);
    }
    step.seconds = Math.round(time() / 1000);
    step.note = notes.length > 0 ? [...new Set(notes)].join(" ") : null;
    update(phase());
  }

  let stuck = false;
  for (const [index, command] of reading.commands.entries()) {
    const step = steps[index]!;
    if (command.skip !== null) {
      if (taint === "none") taint = "readme";
    } else if (stuck) {
      step.state = "blocked";
      step.cause = SAY.blocked;
    } else if (trialTime() >= limits.trialMs) {
      step.state = "skipped";
      step.cause = SAY.time;
    } else {
      await judge(step, command);
      stuck = (step.state as Step["state"]) === "broken";
    }
  }
  update("typing");
  return { steps, tools, failure: null };
}

/** The start script would not fit in one exec argument. */
class TooLong extends Error {}
