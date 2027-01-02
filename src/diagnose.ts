// Names the cause of a failed command, and maybe a repair. Pure: text in, one Diagnosis out.
//
// Rules live in one table. They are tried in tiers: bad luck and the bench's own faults first,
// so they never cost the repo points; then text that was no command; then a port clash; then the
// specific rules, where the FIRST error in the output wins, because later ones are usually its
// consequences; then the generic ones. Whatever is left is "unknown", and he says so.
//
// He recommends a repair only after it worked. So where a rule has a repair, its advice is that
// repair, or what makes it last, or it says that he hasn't tried what it names.
//
// The output, the README and the file names are a stranger's text. Nothing from them reaches a
// sentence or a repair unless it passes `safe`. The signatures come from the tools' sources, their
// documentation and memory; most of them have never met a real failure on a Sprite.

import type { Blame, DiagnoseInput, Diagnosis, Repair } from "./types.ts";

type Finding = Omit<Diagnosis, "rule">;
type Tier = "luck" | "reader" | "port" | "specific" | "generic";
type Match = { index: number; groups: (string | undefined)[] };

type Context = DiagnoseInput & {
  /** The output with warnings, passed tests and mere wrappers blanked. Same line order. */
  errors: string;
  /** Last lines of `errors`, without lines about this very machine. For bad luck only. */
  tail: string;
  /** Last lines of the output as they came. */
  rawTail: string;
};

type Rule = {
  id: string;
  tier: Tier;
  /** A pattern for `errors` (or for `tail`, in the luck tier), or a function. */
  match: RegExp | ((c: Context) => Match | null);
  /** Null: it isn't this after all; the next match is asked. */
  say: (c: Context, m: Match) => Finding | null;
};

const MAX_OUTPUT = 16_000;
const TAIL_LINES = 40;
const TIERS: Tier[] = ["luck", "reader", "port", "specific", "generic"];

// ---------------------------------------------------------------- findings

const run = (command: string): Repair => ({ action: "run", command });

function repo(cause: string, advice: string, command: string | null = null): Finding {
  return { blame: "repo", cause, advice, repair: command === null ? null : run(command) };
}

function machine(cause: string, command: string | null = null): Finding {
  return { blame: "machine", cause, advice: null, repair: command === null ? null : run(command) };
}

const quiet = (blame: "luck" | "reader" | "key", cause: string): Finding => ({ blame, cause, advice: null, repair: null });

/** What the README asks for and the bench lacks is the bench's fault; what it keeps quiet about is the repo's. */
function needs(stated: boolean, cause: string, advice: string, command: string | null = null): Finding {
  return stated ? machine(cause, command) : repo(cause, advice, command);
}

/** Nothing is wrong with the command itself: only this tool isn't there, and the README didn't say so. */
const lacks = (tool: string, finding: Finding): Finding => (finding.blame === "repo" ? { ...finding, missing: tool } : finding);

const apt = (packages: string): string => `sudo apt-get update && sudo apt-get install -y ${packages}`;

// ---------------------------------------------------------------- strangers' text

const SAFE = /^[A-Za-z0-9@_][A-Za-z0-9@_./+-]{0,99}$/;

function safe(value: string | undefined): string | null {
  return value !== undefined && SAFE.test(value) && !value.includes("..") ? value : null;
}

/** Script names often have a colon, as in dev:web. It means nothing to a shell inside a word. */
function safeScript(value: string | undefined): string | null {
  return value !== undefined && safe(value.replace(/(?<=\w):(?=\w)/g, "-")) !== null ? value : null;
}

/** A path fit to show: relative to the repo, or only the file name when it lies elsewhere. */
function showPath(value: string | undefined): string | null {
  if (value === undefined) return null;
  let path = value.replace(/^file:\/\//, "").replace(/^\/home\/[^/]+\/[^/]+\//, "").replace(/^(?:\.\/)+/, "");
  if (path.startsWith("/")) path = path.slice(path.lastIndexOf("/") + 1);
  return safe(path);
}

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------------------------------------------------------------- the scene

const inFolder = (c: Context): string => (c.scene.cwd === "." || c.scene.cwd === "" ? "" : `${c.scene.cwd}/`);

/** Is it in the folder where the command ended? */
const here = (c: Context, name: string): boolean =>
  c.scene.entries.includes(name) || c.files.includes(inFolder(c) + name);

/** The one direct subfolder that has this file, or null. */
function onlyFolderWith(c: Context, names: string[]): string | null {
  const prefix = inFolder(c);
  const found = new Set<string>();
  for (const file of c.files) {
    if (!file.startsWith(prefix)) continue;
    const parts = file.slice(prefix.length).split("/");
    if (parts.length === 2 && names.includes(parts[1] ?? "") && parts[0] !== "node_modules") found.add(parts[0] ?? "");
  }
  return found.size === 1 ? safe([...found][0]) : null;
}

function wrongFolder(c: Context, what: string, names: string[]): Finding {
  const folder = onlyFolderWith(c, names);
  return repo(
    `There is no ${what} in the folder where this command runs.`,
    folder ? `Add \`cd ${folder}\` before this command in the README.` : "Say in the README which folder this command belongs in.",
  );
}

const firstWord = (command: string): string => words(command)[0] ?? "";

/** The first word of every part of a command line, after VAR=x and sudo. */
function words(command: string): string[] {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim().split(/\s+/).find((word) => word !== "sudo" && !/^\w+=/.test(word)) ?? "")
    .filter((word) => word !== "");
}

type Manager = "npm" | "pnpm" | "yarn" | "bun";

function manager(c: Context): Manager {
  for (const word of words(c.command)) {
    if (word === "pnpm" || word === "yarn" || word === "bun") return word;
    if (word === "npm" || word === "npx") return "npm";
  }
  return "npm";
}

function installNode(c: Context): string {
  const typed = manager(c);
  if (typed !== "npm") return `${typed} install`;
  if (!words(c.command).some((word) => word === "npm" || word === "npx")) {
    if (here(c, "pnpm-lock.yaml")) return "npx --yes pnpm install";
    if (here(c, "yarn.lock")) return "npx --yes yarn install";
  }
  return "npm install --no-audit --no-fund";
}

// ---------------------------------------------------------------- what the README admits to

/** The README's prose says that this has to be there first. `source` is a regex source of ours. */
function readmeNeeds(c: Context, source: string): boolean {
  const mention = new RegExp(`(?:^|[^\\w-])(?:${source})(?=$|[^\\w-])`, "i");
  const install = new RegExp(`\\binstall (?:the )?[[*\`]{0,4}(?:${source})(?=$|[^\\w-])`, "i");
  let fenced = false;
  /** The level of the heading that says so. 0: none does. */
  let section = 0;
  const all = c.readme.split("\n", 5000);
  for (const [at, raw] of all.entries()) {
    // "Make sure" would name the tool make, and "(not npm)" says nothing against pnpm.
    const line = raw.slice(0, 500).replace(/\bmake sure\b/gi, "").replace(/\(not [^()]{0,80}\)/gi, "");
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const level = headingLevel(line, all[at + 1] ?? "");
    if (level > 0) {
      const says = /require|pre-?requisite|need|before you/i.test(line);
      const deeper = section > 0 && level > section && !/\b(?:usage|install|set ?up|run|start|build)/i.test(line);
      if (!deeper) section = says ? level : 0;
    }
    if (!mention.test(line) || /\b(?:no|not|without|don't|optional)\b/i.test(line)) continue;
    if (section > 0 || install.test(line) || /\b(?:needs?|requires?|required|requirements?|prerequisites?|must have|depends on|installed)\b/i.test(line)) return true;
  }
  return false;
}

/** 1 to 6 as in Markdown, 7 for a line that is only bold, 0 for everything else. */
function headingLevel(line: string, next: string): number {
  const level = /^(#{1,6})\s/.exec(line)?.[1]?.length ?? Number(/^\s*<h([1-6])\b/i.exec(line)?.[1] ?? 0);
  if (level > 0) return level;
  if (/^\s*(?:\*\*|__)[^*_]{1,80}(?:\*\*|__)\s?:?\s*$/.test(line)) return 7;
  const under = /^ {0,3}(=+|-{2,})\s*$/.exec(next.slice(0, 200))?.[1];
  return under === undefined || !/^ {0,3}[^\s>|*+#-]/.test(line) ? 0 : under.startsWith("=") ? 1 : 2;
}

/** The README says that a key is needed, even if it never names the variable. */
const readmeWantsKey = (c: Context): boolean =>
  c.readme.split("\n", 5000).some((raw) => {
    const line = raw.slice(0, 500);
    return /api[ _-]?keys?(?![a-z])|access[ _-]?tokens?(?![a-z])/i.test(line) &&
      !/\b(?:no|without|optional|(?:don't|doesn't|not) (?:need|require))\b/i.test(line);
  });

const readmeStates = (c: Context, tool: string, version: string): boolean =>
  new RegExp(`${tool}[^\\n\\d]{0,30}v?${escapeRegExp(version)}(?!\\d)`, "i").test(c.readme);

const names = (text: string, variable: string): boolean =>
  new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(variable)}(?![A-Za-z0-9_])`).test(text);

// ---------------------------------------------------------------- versions

/** The newest major a range such as ">=18 <21", "^20.1", "16 || 18" clearly allows. */
function nodeMajor(range: string): string | null {
  const last = range.split("||").pop() ?? "";
  const below = /<\s*v?(\d{1,2})(?:\.0)*(?![\d.])/.exec(last);
  const from = /(?:^|[^<\d.])(?:>=|\^|~|=|v)?\s*v?(\d{1,2})(?![\d])/.exec(last.replace(/<=?\s*v?[\d.]+/g, ""));
  if (from) return from[1] ?? null;
  return below ? String(Number(below[1]) - 1) : null;
}

/** A Python 3 minor that a specifier such as "<3.12,>=3.8" allows. */
function pythonMinor(spec: string): string | null {
  const below = /<\s*3\.(\d{1,2})/.exec(spec);
  if (below) return `3.${Math.max(0, Number(below[1]) - 1)}`;
  const upTo = /(?:<=|==|~=|>=|\^|~)\s*3\.(\d{1,2})/.exec(spec);
  return upTo ? `3.${upTo[1]}` : null;
}

/** Is one a slip of the other? In short names a single letter makes another word: dev, web, db. */
function isSlip(a: string, b: string): boolean {
  if (a.length === b.length) {
    const at = [...a].findIndex((_, i) => a[i] !== b[i]);
    if (at >= 0 && a.slice(0, at) + (a[at + 1] ?? "") + a[at] + a.slice(at + 2) === b) return true;
    if (a.length <= 4) return false;
  }
  return distance(a, b) <= (Math.min(a.length, b.length) <= 4 ? 1 : 2);
}

/** Optimal enough: names are at most 100 characters. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

// ---------------------------------------------------------------- fixed maps

/** The only words that ever become an apt package. */
const APT: Record<string, string> = {
  make: "build-essential", gcc: "build-essential", "g++": "build-essential", cc: "build-essential",
  "pkg-config": "pkg-config", cmake: "cmake", unzip: "unzip", jq: "jq", ffmpeg: "ffmpeg", sqlite3: "sqlite3",
  psql: "postgresql-client", "redis-server": "redis-server", convert: "imagemagick", java: "default-jdk",
  mvn: "maven", php: "php-cli", composer: "composer", protoc: "protobuf-compiler", ninja: "ninja-build", "git-lfs": "git-lfs",
  elixir: "elixir", Rscript: "r-base-core", ghc: "ghc", cabal: "cabal-install",
};

const DOTNET = (channel: string): string =>
  `curl -fsSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel ${channel} && export PATH="$HOME/.dotnet:$PATH"`;

/** Tools with an installer of their own. Like APT: only these words, and only these commands. */
const INSTALLERS: Record<string, string> = {
  deno: 'curl -fsSL https://deno.land/install.sh | sh -s -- -y && export PATH="$HOME/.deno/bin:$PATH"',
  dotnet: DOTNET("LTS"),
  forge: 'curl -fsSL https://foundry.paradigm.xyz | bash && "$HOME/.foundry/bin/foundryup" && export PATH="$HOME/.foundry/bin:$PATH"',
  tsc: "npm install -g typescript", tsx: "npm install -g tsx", "ts-node": "npm install -g ts-node typescript",
  nodemon: "npm install -g nodemon", turbo: "npm install -g turbo", "wasm-pack": "npm install -g wasm-pack",
};

/** Development packages by the name that pkg-config knows. */
const LIBRARIES: Record<string, string> = {
  alsa: "libasound2-dev", "glib-2.0": "libglib2.0-dev", "gtk+-3.0": "libgtk-3-dev", gtk4: "libgtk-4-dev", libudev: "libudev-dev",
  "dbus-1": "libdbus-1-dev", "webkit2gtk-4.1": "libwebkit2gtk-4.1-dev", "javascriptcoregtk-4.1": "libwebkit2gtk-4.1-dev",
  fontconfig: "libfontconfig1-dev", sqlite3: "libsqlite3-dev", cairo: "libcairo2-dev", pangocairo: "libpango1.0-dev",
};

/** Libraries that a program loads when it starts. */
const SHARED: Record<string, string> = {
  "libGL.so.1": "libgl1", "libglib-2.0.so.0": "libglib2.0-0", "libgthread-2.0.so.0": "libglib2.0-0", "libgomp.so.1": "libgomp1",
  "libsndfile.so.1": "libsndfile1", "libnss3.so": "libnss3", "libportaudio.so.2": "libportaudio2", "libSM.so.6": "libsm6",
  "libXext.so.6": "libxext6", "libXrender.so.1": "libxrender1", "libpq.so.5": "libpq5",
};

const PHP_EXTENSIONS: Record<string, string> = {
  dom: "php-xml", xml: "php-xml", simplexml: "php-xml", xmlwriter: "php-xml", mbstring: "php-mbstring", curl: "php-curl", gd: "php-gd",
  intl: "php-intl", zip: "php-zip", bcmath: "php-bcmath", pdo_sqlite: "php-sqlite3", sqlite3: "php-sqlite3", pdo_mysql: "php-mysql",
  mysqli: "php-mysql", pdo_pgsql: "php-pgsql", redis: "php-redis",
};

/** The versions of Java that Ubuntu has. */
const JAVA = [8, 11, 17, 21, 25];

/** The installer's own instructions, without its questions. trial.ts has ~/.cargo/bin in the PATH already. */
const RUSTUP = "curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal";

/** Real tools that a sentence never starts with by accident. */
const TOOLS = new Set([
  ...Object.keys(APT), ...Object.keys(INSTALLERS), "node", "npm", "npx", "pnpm", "yarn", "bun", "deno", "corepack", "python", "python3", "pip", "pip3",
  "uv", "poetry", "pipenv", "conda", "cargo", "rustc", "rustup", "go", "ruby", "gem", "bundle", "docker", "docker-compose",
  "git", "curl", "wget", "R", "Rscript",
]);

const PROSE = new Set(
  ("a added after all an and are audited before built by changed collecting compiled compiling creating done downloading " +
    "error first found from go-to if in info installing is it listening local network next note now ok once open or output " +
    "packages press ready running see server starting successfully that the then this to up use using visit warning watching " +
    "when with you your").split(" "),
);

const HEADERS: [RegExp, string, string][] = [
  [/Python\.h/i, "python3-dev", "the Python headers"],
  [/pg_config|libpq-fe\.h/i, "libpq-dev", "the PostgreSQL headers"],
  [/yaml\.h/i, "libyaml-dev", "the YAML headers"],
  [/mysql\.h/i, "libmysqlclient-dev", "the MySQL headers"],
  [/openssl/i, "pkg-config libssl-dev", "the OpenSSL headers"],
];

const PYTHON_PACKAGES: Record<string, string> = {
  attr: "attrs", bs4: "beautifulsoup4", cv2: "opencv-python-headless", dateutil: "python-dateutil", dotenv: "python-dotenv",
  jwt: "pyjwt", PIL: "pillow", serial: "pyserial", skimage: "scikit-image", sklearn: "scikit-learn", yaml: "pyyaml",
};

type Database = { name: string; mention: string; service: string; start: string | null };
const POSTGRES: Database = { name: "PostgreSQL", mention: "postgres\\w*", service: "postgres|^(db|database|pg)$", start: null };
const REDIS: Database = {
  name: "Redis", mention: "redis", service: "redis",
  start: `${apt("redis-server")} && (redis-cli ping || redis-server --daemonize yes)`,
};
const MYSQL: Database = { name: "MySQL", mention: "mysql|mariadb", service: "mysql|mariadb|^(db|database)$", start: null };
const MONGO: Database = { name: "MongoDB", mention: "mongo\\w*", service: "mongo", start: null };
const DATABASES: Record<string, Database> = { "5432": POSTGRES, "6379": REDIS, "3306": MYSQL, "27017": MONGO };

function databaseMissing(c: Context, db: Database): Finding {
  const compose = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"].some((file) => here(c, file));
  const command = compose && c.scene.tools["docker"]
    ? `docker compose config --services | grep -iE '${db.service}' | xargs -r docker compose up -d`
    : db.start;
  return needs(
    readmeNeeds(c, db.mention),
    `It expects ${db.name} to be running already, and on a fresh machine nothing is.`,
    `Say in the README that ${db.name} has to run first, and give the command that starts it.`,
    command,
  );
}

const EXAMPLES = [".env.example", ".env.sample", ".env.template", ".env.dist", "example.env"];

const envExample = (c: Context): string | null =>
  here(c, ".env") ? null : (EXAMPLES.find((file) => here(c, file)) ?? null);

const MISSING_WORD: RegExp[] = [
  /(?:^|\s)([^\s'"]{1,100}): command not found/gim,
  /command not found: ([^\s'"]{1,100})/gim,
  /(?:sh|line \d{1,5}|: \d{1,5}): ([^\s'":]{1,100}): not found/gim,
  /exec: "([^"\s]{1,100})": executable file not found/gim,
  /\bspawn ([^\s'"]{1,100}) ENOENT/gim,
  /^make(?:\[\d+\])?: ([^\s:'"]{1,100}): No such file or directory/gim,
  /env: ['"‘]?([^\s'"’:]{1,100})['"’]?: No such file or directory/gim,
];

/** The first program somebody looked for and did not find. */
function missingWord(c: Context): Match | null {
  let first: Match | null = null;
  for (const pattern of MISSING_WORD) {
    const match = pattern.exec(resetTo(pattern, c.errors));
    if (match && (first === null || match.index < first.index)) first = { index: match.index, groups: [...match] };
  }
  if (first !== null || !c.errors.includes("_execute_child")) return first;
  // Python says the same for a missing program and a missing folder, so only for names he knows.
  const child = /No such file or directory: ['"]([^'"\/\s]{1,100})['"]/i.exec(c.errors);
  return child && TOOLS.has(child[1] ?? "") ? { index: child.index, groups: [...child] } : null;
}

function resetTo(pattern: RegExp, text: string): string {
  pattern.lastIndex = 0;
  return text;
}

/** Only when the missing word is one of these. */
const missing = (...wanted: string[]) => (c: Context): Match | null => {
  const match = missingWord(c);
  return match && wanted.includes(match.groups[1] ?? "") ? match : null;
};

const always: Match = { index: 0, groups: [] };

/** For the luck tier: the pattern anywhere in `errors`, not only in the last lines. */
const inErrors = (pattern: RegExp) => (c: Context): Match | null => {
  const at = pattern.exec(c.errors);
  return at && { index: at.index, groups: [...at] };
};

const VENV = "python3 -m venv .venv && . .venv/bin/activate";

function useVenv(c: Context): string {
  if (c.scene.entries.includes(".venv")) return ". .venv/bin/activate";
  if (c.scene.entries.includes("venv")) return ". venv/bin/activate";
  return VENV;
}

const pythonManifest = (c: Context): string | null =>
  here(c, "requirements.txt") ? "-r requirements.txt" : here(c, "pyproject.toml") || here(c, "setup.py") ? "-e ." : null;

const LOCAL = String.raw`(?:localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)`;

function missingFile(c: Context, value: string | undefined): Finding | null {
  const path = showPath(value);
  const what = path ?? "a file";
  if (path) {
    const base = baseName(path);
    const twin = c.files.find((file) => baseName(file) !== base && baseName(file).toLowerCase() === base.toLowerCase());
    if (twin && safe(twin)) {
      return repo(
        `It wants ${path}, but the file in the repo is ${twin}. Linux minds capital letters.`,
        "Use the same capital letters in the name and wherever it is used.",
      );
    }
    const places = c.files.filter((file) => baseName(file) === base);
    const place = places.length === 1 ? safe(places[0]) : null;
    if (place && place !== path) {
      return repo(`It wants ${path}, and there is no such file where it looks.`, `The repo has ${place}. Correct the path, or add the missing \`cd\` to the README.`);
    }
  }
  return repo(`It wants ${what}, and a fresh copy of the repo doesn't have it.`, "Add the missing file to the repo, or say in the README how to make it.");
}

// ---------------------------------------------------------------- the rules

const NETWORK_CAUSE = "The network let me down. That is my bad luck, not the repo's.";
const RATE_CAUSE = "A server told me to come back later. That is my bad luck, not the repo's.";

const RULES: Rule[] = [
  // ------------------------------------------------ bad luck, and the bench's own faults
  {
    id: "watchers", tier: "luck",
    match: /System limit for number of file watchers|inotify watch(?:es)? limit|EMFILE: too many open files, watch/gi,
    say: () => machine("My machine ran out of file watchers.", "sudo sysctl -w fs.inotify.max_user_watches=524288 fs.inotify.max_user_instances=1024"),
  },
  {
    id: "disk-full", tier: "luck",
    match: /\bENOSPC\b|No space left on device|not enough free space|disk quota exceeded/gi,
    say: () => machine("My machine's disk is full."),
  },
  {
    id: "node-heap", tier: "luck",
    match: /JavaScript heap out of memory/gi,
    say: () => machine("Node ran out of memory on my machine.", "export NODE_OPTIONS=--max-old-space-size=3072"),
  },
  {
    id: "killed", tier: "luck",
    match: (c) =>
      [130, 137, 143].includes(c.exit) || /^(?:.*line \d+:\s+\d+ )?Killed\b|signal: killed|Killed signal terminated program/im.test(c.tail) ? always : null,
    say: () => machine("My machine stopped it halfway, most likely for lack of memory."),
  },
  {
    id: "no-screen", tier: "luck",
    match: inErrors(/Missing X server|\$DISPLAY\b|(?:cannot|can't|could not|couldn't|unable to|failed to) (?:open|connect to) (?:X |the )?display|no display name|DISPLAY environment variable is missing|neither WAYLAND_DISPLAY nor|without having a XServer running/i),
    say: () => machine("It opens a window, and my machine has no screen."),
  },
  {
    id: "no-gpu", tier: "luck",
    match: inErrors(/No CUDA GPUs are available|Found no NVIDIA driver|object on a CUDA device but torch\.cuda\.is_available\(\) is False|could not select device driver .{0,40}capabilities: \[\[gpu|nvidia-smi: (?:command )?not found/i),
    say: () => machine("It needs a graphics card, and my machine has none."),
  },
  {
    id: "apt-lock", tier: "luck",
    match: /Could not get lock \/var\/|is another process using it/gi,
    say: () => machine("My machine was still busy installing something else.", `echo 'DPkg::Lock::Timeout "120";' | sudo tee /etc/apt/apt.conf.d/99wait`),
  },
  {
    id: "rate-limited", tier: "luck",
    match: /\btoomanyrequests\b|429 Too Many Requests|(?:status(?: code)?|HTTP(?:\/[\d.]+)?|returned error|error code|server error)\W{0,4}429\b|npm error code E429|pull rate limit|(?:API|secondary) rate limit/gi,
    say: () => quiet("luck", RATE_CAUSE),
  },
  {
    id: "network", tier: "luck",
    match: (c) => {
      const at = NETWORK.exec(c.tail);
      if (at) return { index: at.index, groups: [] };
      // pip says "No matching distribution" for a dead network too; only the retries before it tell.
      return /Retrying \(Retry\(/i.test(c.rawTail) && /No matching distribution|Could not install packages|Max retries exceeded/i.test(c.rawTail) ? always : null;
    },
    say: () => quiet("luck", NETWORK_CAUSE),
  },
  {
    id: "docker-absent", tier: "luck",
    match: (c) => {
      const at = /Cannot connect to the Docker daemon|failed to connect to the docker API|permission denied while trying to connect to the Docker/i.exec(c.errors);
      if (at) return { index: at.index, groups: [] };
      return missing("docker")(c) ?? (c.scene.tools["docker"] ? null : missing("docker-compose")(c));
    },
    say: () => machine("My machine has no working Docker, so I can't judge this one."),
  },
  {
    id: "py-ensurepip", tier: "luck",
    match: (c) => {
      const at = /ensurepip is not available|No module named '?(?:ensurepip|venv)\b/i.exec(c.errors);
      if (at) return { index: at.index, groups: ["", "said"] };
      // The venv was tried and pip still refuses: making the venv must have failed.
      return c.triedRules.includes("py-externally-managed") && /externally[- ]managed/i.test(c.errors) ? always : null;
    },
    say: (_c, m) =>
      machine(
        "My machine's Python came without the part that makes virtual environments.",
        m.groups[1] ? apt("python3-venv") : `${apt("python3-venv")} && ${VENV}`,
      ),
  },
  {
    id: "apt-lists", tier: "luck",
    match: (c) => {
      // With a new list and still nothing, the name is wrong: that is apt-no-package.
      if (/apt(?:-get)? update/.test(c.command) || c.triedRules.includes("apt-lists")) return null;
      const at = /Unable to locate package|has no installation candidate|E: Failed to fetch \S+\s+404/i.exec(c.errors);
      return at ? { index: at.index, groups: [] } : null;
    },
    say: () => machine("My machine had an old list of packages.", "sudo apt-get update"),
  },
  {
    id: "sudo-password", tier: "luck",
    match: /sudo: a (?:terminal|password) is required|A terminal is required to authenticate/gi,
    say: () => machine("My machine asked for a password, and I have none."),
  },
  {
    id: "apt-prompt", tier: "luck",
    match: /Do you want to continue\? \[Y\/n\]\s*Abort/gi,
    say: () => machine("It asked for a yes, and nobody sits at my machine.", `echo 'APT::Get::Assume-Yes "true";' | sudo tee /etc/apt/apt.conf.d/99yes`),
  },
  {
    id: "prompt", tier: "luck",
    match: /EOFError: EOF when reading a line|the input device is not a TTY|(?:stdin|standard input) is not a (?:tty|terminal)|Raw mode is not supported|Inappropriate ioctl for device|User force closed the prompt/gi,
    say: () => machine("It waited for an answer, and nobody sits at my machine to give one."),
  },
  {
    id: "npm-global-permission", tier: "luck",
    match: (c) => {
      if (!/\bnpm\b.*(?:\s-g\b|--global|\blink\b)/.test(c.command)) return null;
      const at = /npm error code E(?:ACCES|PERM)\b/i.exec(c.errors);
      return at ? { index: at.index, groups: [] } : null;
    },
    say: () => machine("My machine doesn't let npm install global tools in its usual place.", 'export npm_config_prefix="$HOME/.npm-global" PATH="$HOME/.npm-global/bin:$PATH"'),
  },
  {
    id: "gem-permission", tier: "luck",
    match: /You don't have write permissions for the \S+ directory/gi,
    say: () => machine("My machine doesn't let Ruby install gems in its usual place.", 'export GEM_HOME="$HOME/.gem" BUNDLE_PATH="$HOME/.bundle/gems" PATH="$HOME/.gem/bin:$PATH"'),
  },

  // ------------------------------------------------ it was no command
  {
    id: "not-a-command", tier: "reader",
    match: (c) => {
      const broken = /(?:^|\n)(?:\S*\/)?(?:bash|cmd|in\.sh|environment): (?:-c: |eval: )?line \d+: (?:syntax error|unexpected EOF)/i.exec(c.errors);
      if (broken) return { index: broken.index, groups: [] };
      const blank = /: ([^\s:]{1,60}): No such file or directory/i.exec(c.errors);
      if (blank && c.command.includes(`<${blank[1]}>`)) return { index: blank.index, groups: [] };
      if (c.exit !== 127) return null;
      const match = missingWord(c);
      const word = match?.groups[1] ?? "";
      if (!match || TOOLS.has(word) || !words(c.command).includes(word)) return null;
      const sentence = c.command.trim().includes(" ");
      const prose = PROSE.has(word.toLowerCase()) || !/^[A-Za-z0-9_./~@+-]+$/.test(word) || /^[\d.-]+$/.test(word) ||
        (sentence && /^[A-Z][a-z]+$/.test(word)) || /[.,!?]$/.test(word);
      return prose ? match : null;
    },
    say: () => quiet("reader", "That wasn't a command after all. I misread the README."),
  },

  // ------------------------------------------------ a port that is taken
  {
    id: "port-taken", tier: "port",
    match: /\bEADDRINUSE\b|Address already in use|Port \d+ is already (?:in use|allocated|being used)|port is already allocated|Something is already running on port/gi,
    say: () => ({ blame: "machine", cause: "The port was still taken by something I had started before.", advice: null, repair: { action: "stop-servers" } }),
  },

  // ------------------------------------------------ npm and friends
  {
    id: "npm-no-lock", tier: "specific",
    match: /can only install with an existing package-lock\.json|ERR_PNPM_NO_LOCKFILE/gi,
    say: (c) => {
      const other = here(c, "pnpm-lock.yaml") ? "pnpm" : here(c, "yarn.lock") ? "yarn" : null;
      return repo(
        "The command wants a lockfile, and the repo has none for it.",
        other && manager(c) === "npm" ? `Write \`npm install\` in the README. The repo only has a lockfile for ${other}, so naming ${other} there may be better, but I haven't tried that.` : `Commit the lockfile that \`${manager(c)} install\` writes.`,
        installNode(c),
      );
    },
  },
  {
    id: "npm-lock-out-of-sync", tier: "specific",
    match: /can only install packages when your package\.json and/gi,
    say: () => repo(
      "package.json and package-lock.json don't agree, so npm refuses to install.",
      "Run `npm install` and commit the new package-lock.json. It worked for you because your node_modules folder was already there.",
      "npm install --no-audit --no-fund",
    ),
  },
  {
    id: "npm-peer-conflict", tier: "specific",
    match: /npm error code ERESOLVE|unable to resolve dependency tree/gi,
    say: () => repo(
      "Two packages want different versions of the same thing, so npm refuses to install.",
      "The line `legacy-peer-deps=true` in .npmrc only hides it. Updating the packages that disagree would be better, but I haven't tried that.",
      "export npm_config_legacy_peer_deps=true",
    ),
  },
  {
    id: "npm-missing-script", tier: "specific",
    match: /Missing script:? ["']?([^\s"']{1,100})|error Command ["']([^\s"']{1,100})["'] not found|Couldn't find a script named ["']([^\s"']{1,100})|Script not found ["']([^\s"']{1,100})/gi,
    say: (c, m) => {
      const typed = (m.groups.slice(1).find((group) => group !== undefined) ?? "").replace(/[.,]$/, "");
      const name = safeScript(typed);
      const close = (c.scene.scripts ?? []).filter((script) => script.length <= 100 && script !== typed && isSlip(script, typed));
      const only = close.length === 1 ? safeScript(close[0]) : null;
      return repo(
        name ? `package.json has no script called ${name}.` : "The README runs something that package.json has no script for.",
        name ? `Add the script ${name}, or name the right one in the README.` : "Add the script, or name the right one in the README.",
        name && only ? `${manager(c)} run ${only}` : null,
      );
    },
  },
  {
    id: "npm-no-package-json", tier: "specific",
    match: /Could not read package\.json|ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND|No package\.json (?:\(or|was|found)|Couldn't find a package\.json/gi,
    say: (c) => wrongFolder(c, "package.json", ["package.json"]),
  },
  {
    id: "npm-not-found", tier: "specific",
    match: /npm error code E404|ERR_PNPM_FETCH_404|Couldn't find package "/gi,
    say: (c) => {
      const name = safe(/'((?:@[^'@\s]{1,60}\/)?[^'@\s]{1,60})(?:@[^']{0,60})?' is not in (?:this|the npm) registry/i.exec(c.errors)?.[1]);
      return repo(
        `The npm registry doesn't have ${name ?? "something"} that this needs, or won't show it to strangers.`,
        "Publish the package, correct its name, or take it out.",
      );
    },
  },
  {
    id: "npm-login", tier: "specific",
    match: /npm error code (?:E401|ENEEDAUTH)|ERR_PNPM_FETCH_40[13]/gi,
    say: (c) => /npm login|NPM_TOKEN|\.npmrc/i.test(c.readme)
      ? quiet("key", "It needs an account for a private registry, and I don't have one.")
      : repo("It installs from a registry that wants a login, and the README doesn't say so.", "Say in the README which registry needs an account, or use public packages."),
  },
  {
    id: "npm-no-version", tier: "specific",
    match: /npm error code ETARGET|ERR_PNPM_NO_MATCHING_VERSION/gi,
    say: (c) => {
      const name = safe(/No matching version found for ([^\s'"]{1,100})/i.exec(c.errors)?.[1]?.replace(/\.$/, ""));
      return repo(`It asks for ${name ?? "something"} in a version that doesn't exist.`, "Ask for a published version in package.json and commit the new lockfile.");
    },
  },
  {
    id: "npm-engine", tier: "specific",
    match: /npm error code EBADENGINE|ERR_PNPM_UNSUPPORTED_ENGINE|The engine "node" is incompatible|Node\.js version .{1,60} is required|requires Node\.js version|requires a (?:newer|different) version of Node/gi,
    say: (c, m) => {
      const near = c.errors.slice(m.index, m.index + 1200);
      const range =
        /Required:\s*\{[^}\n]{0,80}"?node"?:\s*["']([^"'\n]{1,60})/i.exec(near)?.[1] ??
        /Expected version:?\s*"?([^"\n]{1,60}?)(?:"|\n|\. Got)/i.exec(near)?.[1] ??
        /Node\.js version "?([^"\n]{1,60}?)"? is required/i.exec(near)?.[1] ??
        /requires Node\.js version ([\d.+x |or]{1,60})/i.exec(near)?.[1]?.replace(/ or /g, "||");
      const major = range === undefined ? null : nodeMajor(range);
      return needs(
        major !== null && readmeStates(c, "node(?:\\.?js)?", major),
        major ? `It needs another version of Node, such as ${major}, than a fresh machine has.` : "It needs another version of Node than a fresh machine has.",
        major ? `Say in the README that it needs Node ${major}, and add an .nvmrc file.` : "Say in the README which version of Node it needs, and add an .nvmrc file.",
        major ? `. "\${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm install ${major}` : null,
      );
    },
  },
  {
    id: "npm-git-blocked", tier: "specific",
    match: /npm error code (EALLOWGIT|EALLOWREMOTE)/gi,
    say: (_c, m) => {
      const git = /git/i.test(m.groups[1] ?? "");
      return repo(
        `A dependency comes straight from ${git ? "a git repo" : "a web address"}, and newer versions of npm refuse that.`,
        `Allow it with \`${git ? "allow-git" : "allow-remote"}=all\` in .npmrc. A published version of that package would be better, but I haven't tried that.`,
        `export ${git ? "npm_config_allow_git" : "npm_config_allow_remote"}=all`,
      );
    },
  },
  {
    id: "npm-platform", tier: "specific",
    match: /npm error code EBADPLATFORM/gi,
    say: () => repo("It insists on a package that is made for another kind of computer.", "Move that package to optionalDependencies, so other systems can skip it."),
  },
  {
    id: "npm-workspace", tier: "specific",
    match: /Unsupported URL Type "(?:workspace|catalog|link):/gi,
    say: () => repo("package.json uses workspace links that npm doesn't understand.", "Name the right package manager, pnpm or yarn, in the README."),
  },
  {
    id: "pnpm-lock", tier: "specific",
    match: /ERR_PNPM_(?:OUTDATED_LOCKFILE|LOCKFILE_CONFIG_MISMATCH|FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE)/gi,
    say: () => repo("package.json and pnpm-lock.yaml don't agree, so pnpm refuses to install.", "Run `pnpm install` and commit the new pnpm-lock.yaml.", "pnpm install --no-frozen-lockfile"),
  },
  {
    id: "yarn-lock", tier: "specific",
    match: /lockfile needs to be updated, but yarn was run|\bYN0028\b/gi,
    say: (_c, m) => repo(
      "package.json and yarn.lock don't agree, so yarn refuses to install.",
      "Run `yarn install` and commit the new yarn.lock.",
      /YN0028/i.test(m.groups[0] ?? "") ? "yarn install --no-immutable" : "yarn install",
    ),
  },
  {
    id: "missing-package-manager", tier: "specific",
    match: (c) => {
      const at = /packageManager": ?"(yarn)@.{0,200}However the current global version|This project is configured to use (yarn|pnpm)/i.exec(c.errors);
      if (at) return { index: at.index, groups: ["", "corepack"] };
      return missing("pnpm", "pnpx", "yarn", "bun", "bunx", "corepack", "uv", "uvx", "poetry", "pipenv")(c);
    },
    say: (c, m) => {
      const word = m.groups[1] ?? "";
      const tool = word === "pnpx" ? "pnpm" : word === "bunx" ? "bun" : word === "uvx" ? "uv" : word;
      if (tool === "corepack") {
        return repo(
          "It relies on corepack to fetch its package manager, and a fresh machine doesn't have that set up.",
          "Put the command that installs the package manager into the README, before the first use.",
          "(command -v corepack || npm install -g corepack) && corepack enable",
        );
      }
      const command: Record<string, string> = {
        uv: "curl -LsSf https://astral.sh/uv/install.sh | sh",
        poetry: `python3 -m venv "$HOME/.poetry-venv" && "$HOME/.poetry-venv/bin/pip" install poetry && export PATH="$PATH:$HOME/.poetry-venv/bin"`,
        pipenv: `python3 -m venv "$HOME/.pipenv-venv" && "$HOME/.pipenv-venv/bin/pip" install pipenv && export PATH="$PATH:$HOME/.pipenv-venv/bin"`,
      };
      return lacks(tool, needs(
        readmeNeeds(c, tool),
        `The README uses ${tool}, and a fresh machine doesn't have it.`,
        `Say in the README that ${tool} has to be installed first, and how.`,
        command[tool] ?? `npm install -g ${tool}`,
      ));
    },
  },
  {
    id: "node-openssl", tier: "specific",
    match: /ERR_OSSL_EVP_UNSUPPORTED|digital envelope routines::unsupported/gi,
    say: () => repo(
      "Its build tool uses an old kind of hash that Node has refused since version 17.",
      "The old-OpenSSL switch only hides it. A newer version of the build tool, such as webpack 5, would be better, but I haven't tried that.",
      "export NODE_OPTIONS=--openssl-legacy-provider",
    ),
  },
  {
    id: "node-bindings", tier: "specific",
    match: /Could not locate the bindings file|was compiled against a different Node\.js version|Cannot find module '[^'\n]{1,300}\.node'/gi,
    say: () => repo(
      "A package's compiled part is missing, so the program can't load it.",
      "Add `npm rebuild` to the README, after the install. If a newer npm skipped the package's install script, `allowScripts` in package.json may do it too, but I haven't tried that.",
      "npm rebuild",
    ),
  },
  {
    id: "node-missing-file", tier: "specific",
    match: /Cannot find module ['"]((?:\.{0,2}\/|file:)[^'"\n]{1,300})['"]|(?:Could not resolve|Can't resolve|Failed to resolve import) ['"](\.{1,2}\/[^'"\n]{1,300})['"]/gi,
    say: (c, m) => {
      const value = m.groups[1] ?? m.groups[2];
      const path = showPath(value);
      const building = /\b(?:build|tsc|compile)\b/.test(c.command);
      if (building || !c.scene.scripts?.includes("build") || (path && c.files.some((file) => baseName(file).toLowerCase() === baseName(path).toLowerCase()))) {
        return missingFile(c, value);
      }
      const build = `${manager(c)} run build`;
      return repo(
        `It wants ${path ?? "something"}, which exists only after a build, and the README doesn't mention one.`,
        `Add \`${build}\` to the README, before this command.`,
        c.scene.entries.includes("node_modules") ? build : `${installNode(c)} && ${build}`,
      );
    },
  },
  {
    id: "node-missing-module", tier: "specific",
    match: (c) => {
      if (c.scene.entries.includes("node_modules") || !here(c, "package.json")) return null;
      const at = NODE_MODULE.exec(c.errors);
      if (at) return { index: at.index, groups: [...at] };
      const word = missingWord(c);
      const name = word?.groups[1] ?? "";
      // Not the word he typed, but one that a script in package.json uses: vite, tsc, next.
      if (!word || TOOLS.has(name) || words(c.command).includes(name) || name.includes("/")) return null;
      return /^(?:npm|npx|pnpm|yarn|bun)$/.test(firstWord(c.command)) || words(c.command).some((w) => /^(?:npm|pnpm|yarn|bun)$/.test(w)) ? word : null;
    },
    say: (c, m) => {
      const name = packageOf(m.groups.slice(1).find((group) => group !== undefined));
      const install = installNode(c);
      return repo(
        `It needs ${name ?? "something"}, and at this point no packages are installed.`,
        `Add \`${install.replace(" --no-audit --no-fund", "")}\` to the README, before this command.`,
        /\s(?:--prefix|-C|--cwd|--dir)\b/.test(c.command) ? null : install,
      );
    },
  },
  {
    id: "node-undeclared-module", tier: "specific",
    match: (c) => {
      if (!c.scene.entries.includes("node_modules")) return null;
      const at = NODE_MODULE.exec(c.errors);
      return at ? { index: at.index, groups: [...at] } : null;
    },
    say: (_c, m) => {
      const name = packageOf(m.groups.slice(1).find((group) => group !== undefined));
      if (name === null) return null;
      return repo(
        `It uses ${name}, and installing the project doesn't install that.`,
        `Add ${name} to package.json and commit the lockfile.`,
        `npm install --no-save ${name}`,
      );
    },
  },
  {
    id: "node-module-format", tier: "specific",
    match: /ERR_REQUIRE_ESM|Cannot use import statement outside a module|ERR_UNKNOWN_FILE_EXTENSION|Unknown file extension "/gi,
    say: () => repo("Node refuses to load one of its files, because the kind of module doesn't fit.", "Set the right `type` in package.json, and say which version of Node it needs."),
  },

  // ------------------------------------------------ Python
  {
    id: "py-externally-managed", tier: "specific",
    match: /externally-managed-environment|This environment is externally managed/gi,
    say: (c) => repo(
      "The README installs into the system's own Python, and a fresh Linux refuses that.",
      "Add `python3 -m venv .venv` and `. .venv/bin/activate` to the README, before the first pip command.",
      useVenv(c),
    ),
  },
  {
    id: "py-no-python", tier: "specific",
    match: (c) => {
      const at = /No module named '?pip\b/i.exec(c.errors);
      return at ? { index: at.index, groups: ["", "pip"] } : missing("python", "pip", "pip3")(c);
    },
    say: (c, m) => {
      const known = Object.keys(c.scene.tools).length > 0;
      return repo(
        `There is no command called ${m.groups[1]} on a fresh Linux. It only knows python3.`,
        "Start with `python3 -m venv .venv` and `. .venv/bin/activate`. After that, python and pip both exist.",
        known && !c.scene.tools["python3"] ? null : useVenv(c),
      );
    },
  },
  {
    id: "py-wrong-version", tier: "specific",
    match: /requires a different Python: \S+ not in ['"]([^'"\n]{1,80})['"]|different python version:.{0,200}?Requires-Python ([^\s;]{1,60})|Python version \S+ is not supported by the project \(([^)\n]{1,60})\)|newer than PyO3's maximum supported version \((3\.\d+)\)/gi,
    say: (c, m) => {
      const newest = m.groups[4];
      const version = newest ?? pythonMinor(m.groups[1] ?? m.groups[2] ?? m.groups[3] ?? "");
      return needs(
        version !== null && readmeStates(c, "python", version),
        version ? `It needs an older or newer Python, such as ${version}, than a fresh machine has.` : "It needs another version of Python than a fresh machine has.",
        version ? `Say in the README that it needs Python ${version}, or support the current one.` : "Say in the README which version of Python it needs.",
        version ? `curl -LsSf https://astral.sh/uv/install.sh | sh && uv venv --clear --seed --python ${version} .venv && . .venv/bin/activate` : null,
      );
    },
  },
  {
    id: "py-pkg-resources", tier: "specific",
    match: /No module named '?(pkg_resources|distutils)\b/gi,
    say: (c, m) => {
      const inside = /subprocess-exited-with-error|Getting requirements to build wheel|metadata-generation-failed/i.test(c.output);
      return repo(
        `It uses ${m.groups[1]}, which today's Python no longer brings along.`,
        `Ask for \`setuptools<82\`, which still has it. Replacing ${m.groups[1]}, or updating the package that uses it, would be better, but I haven't tried that.`,
        inside
          ? `echo "setuptools<82" > "$HOME/.setuptools-old" && export PIP_CONSTRAINT="$HOME/.setuptools-old" PIP_BUILD_CONSTRAINT="$HOME/.setuptools-old"`
          : `${useVenv(c)} && pip install "setuptools<82"`,
      );
    },
  },
  {
    id: "py-missing-module", tier: "specific",
    match: /No module named '?([A-Za-z_][\w.]{0,99})/gi,
    say: (c, m) => {
      const name = (m.groups[1] ?? "").split(".")[0] ?? "";
      if (["pip", "pkg_resources", "distutils", "ensurepip", "venv"].includes(name)) return null;
      const prefix = inFolder(c);
      for (const [folder, path] of [["", "."], ["src/", "src"]] as const) {
        if (c.files.some((file) => file === `${prefix}${folder}${name}.py` || file.startsWith(`${prefix}${folder}${name}/`))) {
          const command = `export PYTHONPATH="$PWD${path === "." ? "" : `/${path}`}"`;
          return repo(
            `Python doesn't find ${name}, although it is in the repo.`,
            `Add \`${command}\` to the README, before this command. Making the project installable would be better, but I haven't tried that.`,
            command,
          );
        }
      }
      const manifest = pythonManifest(c);
      if (manifest) {
        return repo(
          `It needs ${name}, and nothing I typed before this installed it.`,
          `Add \`pip install ${manifest}\` to the README, and check that ${name} is on the list.`,
          `${useVenv(c)} && pip install ${manifest}`,
        );
      }
      const pack = PYTHON_PACKAGES[name] ?? name;
      return repo(`It needs ${name}, and the repo has no list of what to install.`, `Add a requirements.txt with ${pack} in it.`, `${useVenv(c)} && pip install ${pack}`);
    },
  },
  {
    id: "py-undeclared-module", tier: "specific",
    match: (c) => {
      if (!c.triedRules.includes("py-missing-module") || !pythonManifest(c)) return null;
      const at = /No module named '?([A-Za-z_]\w{0,99})/i.exec(c.errors);
      return at ? { index: at.index, groups: [...at] } : null;
    },
    say: (c, m) => {
      const name = m.groups[1] ?? "";
      const pack = PYTHON_PACKAGES[name] ?? name;
      return repo(`It uses ${name}, and its own list of requirements doesn't mention it.`, `Add ${pack} to the project's requirements.`, `${useVenv(c)} && pip install ${pack}`);
    },
  },
  {
    id: "py-requirements-missing", tier: "specific",
    match: /Could not open requirements file.{0,80}?No such file or directory(?:: ['"]([^'"\n]{1,200}))?/gi,
    say: (c, m) => {
      const file = showPath(m.groups[1]) ?? "requirements.txt";
      const folder = onlyFolderWith(c, [baseName(file)]);
      return repo(
        `The README installs from ${file}, and it isn't there.`,
        folder ? `Add \`cd ${folder}\` before this command in the README.` : here(c, "pyproject.toml") ? "Write `pip install .` in the README. The repo has a pyproject.toml." : `Commit ${file}, or correct its name in the README.`,
      );
    },
  },
  {
    id: "py-not-installable", tier: "specific",
    match: /is not installable\. Neither/gi,
    say: (c) => wrongFolder(c, "Python project", ["pyproject.toml", "setup.py"]),
  },
  {
    id: "py-no-version", tier: "specific",
    match: /No matching distribution found for ([^\s'"]{1,100})/gi,
    say: (_c, m) => repo(
      `No version of ${safe(/^[A-Za-z0-9_.-]+/.exec(m.groups[1] ?? "")?.[0]) ?? "something"} fits what it asks for on this Python.`,
      "Loosen that pin, or say which version of Python it was made for.",
    ),
  },
  {
    id: "uv-lock", tier: "specific",
    match: /lockfile at .{0,60}uv\.lock.{0,20} needs to be updated/gi,
    say: () => repo("pyproject.toml and uv.lock don't agree, so uv refuses to install.", "Run `uv lock` and commit the new uv.lock.", "uv lock"),
  },

  // ------------------------------------------------ compilers and headers
  {
    id: "missing-headers", tier: "specific",
    match: /(Python\.h|libpq-fe\.h|yaml\.h|mysql\.h|openssl\/\w+\.h): No such file|(pg_config) executable not found|Could not find (openssl) via pkg-config|custom build command for `(openssl)-sys/gi,
    say: (c, m) => {
      const what = m.groups.slice(1).find((group) => group !== undefined) ?? "";
      const header = HEADERS.find(([pattern]) => pattern.test(what));
      if (!header) return null;
      const [, packages, label] = header;
      return needs(
        readmeNeeds(c, packages.split(" ").pop() ?? packages),
        `It compiles something that needs ${label}, and a fresh machine doesn't have them.`,
        `Say in the README that it needs ${packages} on Ubuntu.`,
        apt(packages),
      );
    },
  },
  {
    id: "missing-compiler", tier: "specific",
    match: (c) => {
      const at = /not found: make\b|linker `cc` not found|(?:unable to execute|command) '[\w-]*(?:gcc|g\+\+|cc)'(?: failed)?: No such file|no acceptable C compiler|exec: "(?:gcc|cc|g\+\+)"|Could not find any Python installation to use|No CMAKE_CXX?_COMPILER could be found/i.exec(c.errors);
      return at ? { index: at.index, groups: [] } : missing("gcc", "g++", "cc", "make")(c);
    },
    say: (c) => needs(
      readmeNeeds(c, "build-essential|gcc|g\\+\\+|clang|c compiler|c\\+\\+ compiler|build tools|`make`|gnu make"),
      "It has to compile something, and a fresh machine has no compiler.",
      "Say in the README that it needs a C compiler and make, for example build-essential on Ubuntu.",
      apt(/Python installation/i.test(c.errors) ? "build-essential python3" : "build-essential"),
    ),
  },

  // ------------------------------------------------ Rust, Go, Ruby, make
  {
    id: "cargo-no-manifest", tier: "specific",
    match: /could not find `Cargo\.toml` in/gi,
    say: (c) => wrongFolder(c, "Cargo.toml", ["Cargo.toml"]),
  },
  {
    id: "cargo-rustc-old", tier: "specific",
    match: /rustc \S+ is not supported by the following package|cannot be built because it requires rustc|feature `edition20\d\d` is required/gi,
    say: (c) => needs(
      /rust[^\n\d]{0,30}1\.\d+/i.test(c.readme),
      "It needs a newer Rust than a fresh machine has.",
      "Say in the README which version of Rust it needs, and set `rust-version` in Cargo.toml.",
      "rustup toolchain install stable && rustup default stable",
    ),
  },
  {
    id: "cargo-locked", tier: "specific",
    match: /cannot \w+ the lock file .{0,300}?because --(?:locked|frozen) was passed|the lock file .{0,300}? needs to be updated but --(?:locked|frozen) was passed/gi,
    say: () => repo("Cargo.toml and Cargo.lock don't agree, so cargo refuses to build.", "Run `cargo update --workspace` and commit the new Cargo.lock.", "cargo update --workspace"),
  },
  {
    id: "go-no-mod", tier: "specific",
    match: /go\.mod file not found in current directory|cannot find main module/gi,
    say: (c) => wrongFolder(c, "go.mod", ["go.mod"]),
  },
  {
    id: "go-sum", tier: "specific",
    match: /missing go\.sum entry|no required module provides package|updates to go\.(?:mod|sum) needed/gi,
    say: () => repo("go.mod and go.sum don't list everything the code uses.", "Run `go mod tidy` and commit go.mod and go.sum.", "go mod tidy"),
  },
  {
    id: "go-version", tier: "specific",
    match: /requires go >= ?([\d.]{1,12}).{0,80}|invalid go version '|module requires Go ([\d.]{1,12})/gi,
    say: (c, m) => {
      if (/GOTOOLCHAIN=local/i.test(m.groups[0] ?? "")) return machine("My machine wasn't allowed to fetch the version of Go it asks for.", "export GOTOOLCHAIN=auto");
      const version = safe((m.groups[1] ?? m.groups[2])?.replace(/\.$/, ""));
      return needs(
        version !== null && readmeStates(c, "go(?:lang)?", version),
        "It needs a newer Go than a fresh machine has.",
        version ? `Say in the README that it needs Go ${version}.` : "Say in the README which version of Go it needs.",
      );
    },
  },
  {
    id: "bundler-frozen", tier: "specific",
    match: /lockfile needs to be updated, but it can't be because frozen|gemfiles? .{0,80}changed.{0,80}frozen|updating .{0,60}lockfile.{0,40}frozen/gi,
    say: () => repo("Gemfile and Gemfile.lock don't agree, so bundler refuses to install.", "Run `bundle install` and commit the new Gemfile.lock.", "bundle config set --local frozen false"),
  },
  {
    id: "bundler-platform", tier: "specific",
    match: /Your bundle only supports platforms/gi,
    say: () => repo("Gemfile.lock was written for another kind of computer.", "Run `bundle lock --add-platform x86_64-linux` and commit Gemfile.lock.", "bundle lock --add-platform x86_64-linux"),
  },
  {
    id: "bundler-ruby", tier: "specific",
    match: /Your Ruby version is [\d.]{1,12}, but your Gemfile specified ([^\s]{1,20})/gi,
    say: (c, m) => {
      const version = safe(m.groups[1]?.replace(/[.,]$/, ""));
      return needs(
        version !== null && readmeStates(c, "ruby", version),
        "Its Gemfile insists on another version of Ruby than a fresh machine has.",
        version ? `Say in the README that it needs Ruby ${version}, or allow newer ones in the Gemfile.` : "Say in the README which version of Ruby it needs, or allow newer ones in the Gemfile.",
      );
    },
  },
  {
    id: "bundler-version", tier: "specific",
    match: /Could not find 'bundler' \(([\d.]{1,20})\)/gi,
    say: (_c, m) => {
      const version = safe(m.groups[1]);
      return repo("Gemfile.lock asks for a version of bundler that a fresh machine doesn't have.", version
        ? `Add \`gem install bundler -v ${version}\` to the README, before this command. A newer version in Gemfile.lock would be better, but I haven't tried that.`
        : "Update it with `bundle update --bundler` and commit Gemfile.lock.", version ? `gem install bundler -v ${version}` : null);
    },
  },
  {
    id: "make-no-target", tier: "specific",
    match: /No rule to make target [`'"]([^'"`\n]{1,200})['"](, needed by)?/gi,
    say: (c, m) => {
      if (m.groups[2]) return missingFile(c, m.groups[1]);
      const target = safe(m.groups[1]);
      return repo(
        target ? `The Makefile has no target called ${target}.` : "The Makefile has no such target.",
        target ? `Add the target ${target}, or name the right one in the README.` : "Add the target, or name the right one in the README.",
      );
    },
  },
  {
    id: "make-no-makefile", tier: "specific",
    match: /No targets specified and no makefile found/gi,
    say: (c) => wrongFolder(c, "Makefile", ["Makefile", "makefile", "GNUmakefile"]),
  },
  {
    id: "make-separator", tier: "specific",
    match: /\*\*\* missing separator/gi,
    say: () => repo("The Makefile has spaces where make insists on tabs.", "Indent the recipes in the Makefile with tabs."),
  },

  // ------------------------------------------------ PHP
  {
    id: "composer-no-vendor", tier: "specific",
    match: /(?:Failed opening required|Failed to open stream|require(?:_once)?\()[^\n]{0,200}vendor\/autoload\.php/gi,
    say: () => repo("It needs its PHP packages, and at this point none are installed.", "Add `composer install` to the README, before this command.", "composer install --no-interaction"),
  },
  {
    id: "composer-lock", tier: "specific",
    match: /Your lock file does not contain a compatible set of packages|lock file is not up to date with the latest changes in composer\.json[^\n]{0,200}\n[^\n]{0,40}Required package/gi,
    // A missing extension says the same first, and then names it.
    say: (c) => PHP_EXTENSION.test(c.errors) ? null : repo(
      "composer.lock doesn't fit this version of PHP, or composer.json.",
      "Run `composer update` on a current PHP and commit the new composer.lock.",
      "composer update --no-interaction",
    ),
  },
  {
    id: "php-extension", tier: "specific",
    match: (c) => {
      const at = PHP_EXTENSION.exec(c.errors);
      return at && { index: at.index, groups: [...at] };
    },
    say: (c, m) => {
      const name = safe((m.groups[1] ?? m.groups[2] ?? "").toLowerCase());
      const pack = name !== null && Object.hasOwn(PHP_EXTENSIONS, name) ? PHP_EXTENSIONS[name] : undefined;
      return needs(
        name !== null && readmeNeeds(c, `(?:ext-|php-)?${escapeRegExp(name)}`),
        `It needs the PHP extension ${name ?? "it names below"}, and a fresh machine doesn't have it.`,
        `Say in the README that PHP needs the extension ${name ?? "it asks for"}.`,
        pack ? apt(pack) : null,
      );
    },
  },
  {
    id: "laravel-key", tier: "specific",
    match: /No application encryption key has been specified/gi,
    say: (c) => {
      const example = envExample(c);
      return repo(
        "Laravel wants a key of its own, and the README doesn't say how to make one.",
        `Add ${example ? `\`cp ${example} .env\` and ` : ""}\`php artisan key:generate\` to the README, before this command.`,
        `${example ? `cp -n ${example} .env && ` : ""}php artisan key:generate`,
      );
    },
  },

  // ------------------------------------------------ Java and .NET
  {
    id: "java-version", tier: "specific",
    match: /release version (\d{1,2}) not supported|invalid (?:target|source) release: (\d{1,2})|class file version (\d{2})\.\d|requires at least JVM runtime version (\d{1,2})|toolchain[^\n]{0,80}languageVersion=(\d{1,2})/gi,
    say: (c, m) => {
      const inFile = m.groups[3];
      const wanted = inFile ? Number(inFile) - 44 : Number(m.groups.slice(1).find((group) => group !== undefined));
      const version = JAVA.includes(wanted) ? wanted : null;
      return needs(
        version !== null && readmeStates(c, "(?:java|jdk)", String(version)),
        `It needs ${version ? `Java ${version}` : "another version of Java"}, and a fresh machine has another one.`,
        version ? `Say in the README that it needs Java ${version}.` : "Say in the README which version of Java it needs.",
        version ? `${apt(`openjdk-${version}-jdk-headless`)} && export JAVA_HOME="$(ls -d /usr/lib/jvm/java-${version}-openjdk-* | head -n 1)" && export PATH="$JAVA_HOME/bin:$PATH"` : null,
      );
    },
  },
  {
    id: "java-home", tier: "specific",
    match: /JAVA_HOME (?:is not set|environment variable is not defined|is set to an invalid directory)/gi,
    say: (c) => lacks("java", needs(
      readmeNeeds(c, "java|jdk"),
      "It needs Java, and a fresh machine doesn't have it.",
      "Say in the README that a JDK has to be installed first, and which version.",
      apt("default-jdk"),
    )),
  },
  {
    id: "gradle-wrapper", tier: "specific",
    match: /GradleWrapperMain|gradle-wrapper\.jar(?=[^\n]{0,60}(?:not|unable|no such))/gi,
    say: () => repo("The Gradle wrapper is only half there: its jar isn't in the repo.", "Commit gradle/wrapper/gradle-wrapper.jar. A .gitignore with `*.jar` in it often hides that file."),
  },
  {
    id: "maven-no-pom", tier: "specific",
    match: /there is no POM in this directory/gi,
    say: (c) => wrongFolder(c, "pom.xml", ["pom.xml"]),
  },
  {
    id: "dotnet-sdk", tier: "specific",
    match: /A compatible \.NET SDK was not found|does not support targeting \.NET (\d{1,2}\.\d)|You must install or update \.NET to run/gi,
    say: (c, m) => {
      const found = m.groups[1] ?? /(?:Requested SDK version: |Framework: '[^'\n]{1,60}', version ')(\d{1,2}\.\d)/i.exec(c.errors)?.[1];
      return needs(
        found !== undefined && readmeStates(c, "(?:\\.net|dotnet)", found),
        `It needs ${found ? `.NET ${found}` : "another version of .NET"}, and a fresh machine doesn't have it.`,
        `Say in the README which version of .NET it needs${found ? `: ${found}` : ""}.`,
        found ? DOTNET(found) : null,
      );
    },
  },
  {
    id: "dotnet-no-project", tier: "specific",
    match: /\bMSB1003\b|Couldn't find a project to run/gi,
    say: (c) => repo(
      "There is no .NET project in the folder where this command runs.",
      c.files.some((file) => /\.(?:cs|fs)proj$/.test(file)) ? "Add the missing `cd`, or name the project with `--project`." : "Commit the project file.",
    ),
  },

  // ------------------------------------------------ Elixir, CMake, git
  {
    id: "mix-deps", tier: "specific",
    match: /Unchecked dependencies for environment|the dependency is not available, run "mix deps\.get"/gi,
    say: () => repo("It needs its Elixir packages, and at this point none are installed.", "Add `mix deps.get` to the README, before this command.", "mix deps.get"),
  },
  {
    // He fetched one commit and no branches, so this fails for him alone.
    id: "git-branches", tier: "specific",
    match: (c) => {
      if (!/\bgit (?:\S+ )*?(?:checkout|switch)\b/.test(c.command.slice(0, 2000))) return null;
      const at = /pathspec '([^'\n]{1,200})' did not match any file\(s\) known to git|invalid reference: (\S{1,200})|'([^'\n]{1,200})' is not a commit and a branch/i.exec(c.errors);
      return at && { index: at.index, groups: [...at] };
    },
    say: (c, m) => {
      const name = m.groups.slice(1).find((group) => group !== undefined) ?? "";
      // An older commit may exist all the same. A branch or a tag would be there now.
      if (c.triedRules.includes("git-branches") && !/^[0-9a-f]{7,40}$|[~^]/.test(name)) {
        return repo("The repo has no branch, tag or file of that name.", "Correct the name in the README.");
      }
      return machine("My copy of the repo had only one commit and no branches.", "git fetch -q --depth 1 --tags origin '+refs/heads/*:refs/remotes/origin/*'");
    },
  },
  {
    id: "git-pull", tier: "specific",
    match: (c) => {
      if (!/\bgit pull\b/.test(c.command)) return null;
      const at = /You are not currently on a branch/i.exec(c.errors);
      return at && { index: at.index, groups: [] };
    },
    // With something after it, that wasn't typed either, and what follows may need it.
    say: (c) => /\bgit pull\b[^&|;\n]*$/.test(c.command)
      ? quiet("reader", "My copy is already the newest, so there is nothing to pull.")
      : machine("My copy is already the newest, so the pull failed and the rest wasn't typed."),
  },
  {
    id: "git-submodules", tier: "specific",
    match: (c) => {
      if (!c.files.includes(".gitmodules")) return null;
      const at = /does not contain a CMakeLists\.txt|fatal error: [^\s:]{1,200}: No such file|failed to (?:load source|read `[^`\n]{1,200}Cargo\.toml`)|not an existing directory/i.exec(c.errors);
      return at && { index: at.index, groups: [] };
    },
    say: () => repo(
      "Part of the code lives in git submodules, and a plain clone leaves them empty.",
      "Write `git submodule update --init --recursive` in the README, after the clone.",
      "git submodule update --init --recursive",
    ),
  },
  {
    id: "git-lfs", tier: "specific",
    match: /version https:\/\/git-lfs\.github\.com\/spec|git-lfs(?:: command not found| filter-process|' was not found)|invalid load key, 'v'/gi,
    say: (c) => needs(
      readmeNeeds(c, "git[ -]lfs"),
      "Some files are only pointers to Git LFS, and the real ones were never fetched.",
      "Say in the README that Git LFS has to be installed before the clone.",
      `${apt("git-lfs")} && git lfs install && git lfs pull`,
    ),
  },
  {
    id: "cmake-no-lists", tier: "specific",
    match: /does not appear to contain CMakeLists\.txt/gi,
    say: (c) => wrongFolder(c, "CMakeLists.txt", ["CMakeLists.txt"]),
  },
  {
    id: "cmake-version", tier: "specific",
    match: /CMake (\d\.\d{1,2})[\d.]* or higher is required|Compatibility with CMake < 3\.5 has been removed/gi,
    say: (c, m) => {
      const version = m.groups[1];
      if (version === undefined) {
        return repo("It was written for a CMake so old that today's refuses it.", "Raise `cmake_minimum_required` to 3.5 or more.", "export CMAKE_POLICY_VERSION_MINIMUM=3.5");
      }
      return needs(
        readmeStates(c, "cmake", version),
        `It needs CMake ${version}, and a fresh machine has an older one.`,
        `Say in the README that it needs CMake ${version}, or ask for less.`,
        `${useVenv(c)} && pip install cmake`,
      );
    },
  },

  // ------------------------------------------------ browsers, databases, models: things fetched after the install
  {
    id: "playwright-browsers", tier: "specific",
    match: /Executable doesn't exist at [^\n]{0,200}ms-playwright|npx playwright install|Host system is missing dependencies to run browsers/gi,
    say: (c) => {
      const python = /\b(?:pytest|python3?)\b/.test(c.command);
      const install = python ? "python3 -m playwright install --with-deps chromium" : "npx playwright install --with-deps chromium";
      return repo("Playwright is installed, but the browser it drives isn't.", `Add \`${install}\` to the README, before this command.`, install);
    },
  },
  {
    id: "puppeteer-chrome", tier: "specific",
    match: /Could not find Chrome \(ver/gi,
    say: () => repo("Puppeteer is installed, but the browser it drives isn't.", "Add `npx puppeteer browsers install chrome` to the README, before this command.", "npx puppeteer browsers install chrome"),
  },
  {
    id: "prisma-generate", tier: "specific",
    match: /@prisma\/client did not initialize yet|Cannot find module '\.prisma\/client/gi,
    say: () => repo("Prisma's client is made from the schema, and nobody has made it yet.", "Add `npx prisma generate` to the README, after the install.", "npx prisma generate"),
  },
  {
    id: "database-empty", tier: "specific",
    match: /no such table: |relation "[^"\n]{1,100}" does not exist|The table `[^`\n]{1,100}` does not exist|Table '[^'\n]{1,100}' doesn't exist|You have \d+ unapplied migration/gi,
    say: (c) => {
      const has = (pattern: RegExp) => c.files.some((file) => file.startsWith(inFolder(c)) && pattern.test(file.slice(inFolder(c).length)));
      const command = here(c, "manage.py") ? "python3 manage.py migrate"
        : here(c, "artisan") ? "php artisan migrate"
        : has(/^prisma\/migrations\//) ? "npx prisma migrate deploy"
        : has(/^prisma\/schema\.prisma$/) ? "npx prisma db push"
        : here(c, "alembic.ini") ? "alembic upgrade head"
        : has(/^bin\/rails$/) ? "bin/rails db:prepare" : null;
      return repo(
        "The database is there, but it is empty: its tables were never made.",
        command ? `Add \`${command}\` to the README, before this command.` : "Say in the README how to make the tables.",
        command,
      );
    },
  },
  {
    id: "nltk-data", tier: "specific",
    match: /Resource \W{0,8}([a-z_0-9]{2,50})\W{0,8} not found\.[^\0]{0,200}?nltk/gi,
    say: (_c, m) => {
      const name = safe(m.groups[1]);
      const command = name ? `python3 -m nltk.downloader ${name}` : null;
      return repo(name ? `NLTK is installed, but its data called ${name} isn't.` : "NLTK is installed, but the data it wants isn't.", command ? `Add \`${command}\` to the README, before this command.` : "Say in the README which NLTK data it needs.", command);
    },
  },
  {
    id: "spacy-model", tier: "specific",
    match: /\[E050\] Can't find model '([^'\n]{1,60})'/gi,
    say: (_c, m) => {
      const name = /^[a-z]{2,3}_[a-z]+_[a-z]+_[a-z]+$/.test(m.groups[1] ?? "") ? m.groups[1] : null;
      const command = name ? `python3 -m spacy download ${name}` : null;
      return repo("spaCy is installed, but the language model it wants isn't.", command ? `Add \`${command}\` to the README, before this command.` : "Say in the README where its model comes from.", command);
    },
  },
  {
    id: "numpy-abi", tier: "specific",
    match: /numpy\.dtype size changed|compiled using NumPy 1\.x cannot be run in/gi,
    say: (c) => repo("One of its packages was built for NumPy 1, and it gets NumPy 2.", "Ask for `numpy<2` in its requirements, or update the package that lags behind.", `${useVenv(c)} && pip install "numpy<2"`),
  },
  {
    id: "next-no-build", tier: "specific",
    match: /Could not find a production build in the '[^'\n]{1,60}' directory/gi,
    say: (c) => {
      const build = `${manager(c)} run build`;
      return repo("It starts the finished site, and nobody has built it yet.", `Add \`${build}\` to the README, before this command.`, build);
    },
  },
  {
    id: "bun-lock", tier: "specific",
    match: /lockfile had changes, but lockfile is frozen/gi,
    say: () => repo("package.json and bun.lock don't agree, so bun refuses to install.", "Run `bun install` and commit the new bun.lock.", "bun install --no-frozen-lockfile"),
  },
  {
    id: "deno-permission", tier: "specific",
    match: /Requires (read|write|net|env|run|sys|ffi) access to/gi,
    say: (_c, m) => repo(`Deno wasn't given leave for this: ${m.groups[1]?.toLowerCase()}.`, `Add \`--allow-${m.groups[1]?.toLowerCase()}\` to the command in the README.`),
  },
  {
    id: "poetry-lock", tier: "specific",
    match: /pyproject\.toml changed significantly since poetry\.lock was last generated|poetry\.lock is not up to date with pyproject\.toml/gi,
    say: () => repo("pyproject.toml and poetry.lock don't agree, so poetry refuses to install.", "Run `poetry lock` and commit the new poetry.lock.", "poetry lock"),
  },

  // ------------------------------------------------ system libraries and Rust's extras
  {
    id: "rust-target", tier: "specific",
    match: /the `(wasm32-[a-z0-9-]{3,30})` target may not be installed|error: target '(wasm32-[a-z0-9-]{3,30})' not found/gi,
    say: (_c, m) => {
      const target = m.groups[1] ?? m.groups[2];
      return repo(`It compiles for ${target}, and Rust doesn't bring that along by itself.`, `Add \`rustup target add ${target}\` to the README, before this command.`, `rustup target add ${target}`);
    },
  },
  {
    id: "rust-nightly", tier: "specific",
    match: /may not be used on the stable release channel|only accepted on the nightly compiler|the option `Z` is only accepted/gi,
    say: (c) => needs(
      /\bnightly\b/i.test(c.readme),
      "It only compiles with the nightly version of Rust.",
      "Add a rust-toolchain.toml with `channel = \"nightly\"`, and say so in the README.",
      "rustup toolchain install nightly --profile minimal && rustup override set nightly",
    ),
  },
  {
    id: "missing-protoc", tier: "specific",
    match: /Could not find `protoc`|protoc(?:-gen-\w+)? failed: .{0,60}No such file/gi,
    say: (c) => needs(
      readmeNeeds(c, "protoc|protobuf(?:-compiler)?|protocol buffers?"),
      "It turns .proto files into code, and a fresh machine lacks the program for that.",
      "Say in the README that protoc has to be installed first.",
      apt("protobuf-compiler"),
    ),
  },
  {
    id: "system-library", tier: "specific",
    match: /system library `([\w.+-]{1,60})` required by crate|No package '([\w.+-]{1,60})' found|Package '([\w.+-]{1,60})', required by 'virtual:world', not found/gi,
    say: (c, m) => {
      const name = m.groups.slice(1).find((group) => group !== undefined) ?? "";
      if (/openssl/.test(name)) return null; // missing-headers knows that one
      const pack = Object.hasOwn(LIBRARIES, name) ? LIBRARIES[name] : undefined;
      return needs(
        pack !== undefined && readmeNeeds(c, escapeRegExp(pack)),
        `It is built against ${safe(name) ?? "a system library"}, and a fresh machine doesn't have it.`,
        pack ? `Say in the README that it needs ${pack} on Ubuntu.` : "Say in the README which system libraries have to be installed first.",
        pack ? apt(`pkg-config ${pack}`) : null,
      );
    },
  },
  {
    id: "shared-library", tier: "specific",
    match: /(lib[\w+-]{1,40}(?:-\d\.\d)?\.so(?:\.\d+)?)[^\n]{0,10}: cannot open shared object file/gi,
    say: (c, m) => {
      const name = m.groups[1] ?? "";
      const pack = Object.hasOwn(SHARED, name) ? SHARED[name] : undefined;
      return needs(
        pack !== undefined && readmeNeeds(c, escapeRegExp(pack)),
        `It loads ${safe(name) ?? "a system library"}, and a fresh machine doesn't have it.`,
        pack ? `Say in the README that it needs ${pack} on Ubuntu.` : "Say in the README which system libraries have to be installed first.",
        pack ? apt(pack) : null,
      );
    },
  },

  // ------------------------------------------------ Docker, git, addresses
  {
    id: "docker-compose-old", tier: "specific",
    match: (c) => (c.scene.tools["docker"] ? missing("docker-compose")(c) : null),
    say: () => repo(
      "The README uses docker-compose, which was retired. Today it is `docker compose`.",
      "Write `docker compose` in the README, with a space.",
      `mkdir -p "$HOME/.local/bin" && printf '#!/bin/sh\\nexec docker compose "$@"\\n' > "$HOME/.local/bin/docker-compose" && chmod +x "$HOME/.local/bin/docker-compose"`,
    ),
  },
  {
    id: "docker-image-missing", tier: "specific",
    match: /pull access denied for|no matching manifest for|manifest unknown/gi,
    say: () => repo("It wants a Docker image that isn't there for a stranger.", "Publish the image for Linux, or build it from a Dockerfile in the repo."),
  },
  {
    id: "git-ssh", tier: "specific",
    match: /Permission denied \(publickey|Host key verification failed/gi,
    say: () => repo("It fetches code over SSH, and that needs a key only its owner has.", "Use the https address, so strangers can fetch it too.", 'git config --global url."https://github.com/".insteadOf "git@github.com:"'),
  },
  {
    id: "url-gone", tier: "specific",
    match: /requested URL returned error: (?:404|410)|remote: Repository not found|could not read Username for/gi,
    say: () => repo("It fetches something from an address that is gone, or private.", "Correct the address, and open it once in a private window."),
  },

  // ------------------------------------------------ settings, databases, ports
  {
    id: "env-file-missing", tier: "specific",
    match: /env file \S{1,200} not found|(?:^|[\s/'":])(\.env(?:\.[\w-]{1,30})*|example\.env)['"’]?: (?:No such file|not found)|cannot stat ['"‘]?(?:\.\/)?(\.env[\w.-]{0,40}|example\.env)|ENOENT[^\n]{0,60} ['"][^'"\n]{0,200}\/(\.env[\w.-]{0,40})['"]/gim,
    say: (c, m) => {
      const named = m.groups.slice(1).find((group) => group !== undefined) ?? "";
      const file = /^(?:\.env|example\.env)(?:\.[\w-]{1,30})*$/.test(named) ? named : ".env";
      if (EXAMPLES.includes(file) || /^\s*(?:cp|mv)\b/.test(c.command)) {
        return repo(`The README copies ${file}, and that file isn't in the repo.`, `Commit ${file} with harmless values in it.`);
      }
      const example = file === ".env" ? envExample(c) : null;
      if (example) {
        return repo("It needs a .env file, and the README doesn't say how to make one.", `Add \`cp ${example} .env\` to the README, before this command.`, `cp -n ${example} .env`);
      }
      if (c.readme.includes(file) && /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/.test(c.readme)) {
        return quiet("key", `It needs a ${file} file with values that only its owner can give me.`);
      }
      return repo(`It needs a ${file} file, and the repo doesn't say what goes into it.`, "Commit a .env.example, and copy it in the README.");
    },
  },
  {
    id: "env-var-missing", tier: "specific",
    match: envVariable,
    say: (c, m) => {
      const name = safe(m.groups[1]);
      if (name && names(c.readme, name)) return quiet("key", `It needs a value for ${name}, and I don't have one.`);
      const example = envExample(c);
      return repo(
        `It needs a variable called ${name ?? "something"}, and the README never mentions it.`,
        example ? `Add \`cp ${example} .env\` to the README, and say what goes into it.` : `Say in the README what ${name ?? "it"} is for and where to get a value.`,
        example ? `cp -n ${example} .env` : null,
      );
    },
  },
  {
    id: "api-key-missing", tier: "specific",
    // With the variable's name in the output, env-var-missing knows more.
    match: (c) => (envVariable(c) ? null : inErrors(API_KEY)(c)),
    say: (c) => readmeWantsKey(c)
      ? quiet("key", "It needs an API key, and I don't have one.")
      : repo("It needs an API key, and the README never mentions one.", "Say in the README which key it needs and where to get one."),
  },
  {
    id: "local-database", tier: "specific",
    match: (c) => {
      let first: Match | null = null;
      for (const pattern of DATABASE_REFUSED) {
        const at = pattern.exec(c.errors);
        if (at && (first === null || at.index < first.index)) first = { index: at.index, groups: [...at] };
      }
      return first;
    },
    say: (c, m) => {
      const what = (m.groups[1] ?? "").toLowerCase();
      const db = DATABASES[what] ?? (/redis/.test(what) ? REDIS : /my|maria/.test(what) ? MYSQL : /mongo/.test(what) ? MONGO : POSTGRES);
      return databaseMissing(c, db);
    },
  },
  {
    id: "local-service", tier: "specific",
    match: new RegExp(`ECONNREFUSED ${LOCAL}:(\\d{1,5})|Failed to connect to ${LOCAL} port (\\d{1,5})|dial tcp ${LOCAL}:(\\d{1,5}): connect: connection refused`, "gi"),
    say: (c, m) => {
      const port = m.groups.slice(1).find((group) => group !== undefined) ?? "";
      if (c.triedRules.includes("port-taken")) return machine("It needed a server that I had just stopped.");
      return repo(`It expects something to answer on port ${port}, and nothing does.`, "Say in the README what has to run first, and how to start it.");
    },
  },
  {
    id: "port-privileged", tier: "specific",
    match: /EACCES: permission denied \S*:(\d{1,3})\b|listen tcp \S*:(\d{1,3}): bind: permission denied/gi,
    say: (_c, m) => repo(
      `It wants port ${m.groups[1] ?? m.groups[2]}, and only an administrator may use that one.`,
      "Use a port above 1023 by default, such as 3000.",
    ),
  },

  // ------------------------------------------------ apt
  {
    id: "apt-no-package", tier: "specific",
    match: /Unable to locate package ([^\s'"]{1,100})|Package '?([^\s'"]{1,100})'? has no installation candidate/gi,
    say: (_c, m) => {
      const name = safe(m.groups[1] ?? m.groups[2]);
      return repo(`Ubuntu has no package called ${name ?? "something"}.`, "Correct the name of the package, and say which version of Ubuntu it is for.");
    },
  },
  {
    id: "apt-needs-root", tier: "specific",
    match: /Could not open lock file \/var\/|are you root\?/gi,
    say: () => repo("It installs system packages without asking for permission first.", "Write `sudo` in front of apt in the README."),
  },

  // ------------------------------------------------ generic
  {
    id: "script-line-endings", tier: "generic",
    match: /(?:bash|sh|python3?)(?:\\r|\^M|\r)/gi,
    say: (c) => {
      const script = scriptTyped(c);
      return repo(
        "The script has Windows line endings, and Linux trips over them.",
        "Save the script with LF line endings, and add `*.sh text eol=lf` to .gitattributes.",
        script ? `sed -i 's/\\r$//' ${script}` : null,
      );
    },
  },
  {
    id: "gem-native", tier: "generic",
    match: /Failed to build gem native extension/gi,
    say: (c) => needs(
      readmeNeeds(c, "ruby-dev|build-essential"),
      "One of its gems has to be compiled, and a fresh machine lacks what that takes.",
      "Say in the README that it needs build-essential and ruby-dev on Ubuntu.",
      apt("build-essential ruby-dev"),
    ),
  },
  {
    id: "missing-tool", tier: "generic",
    match: missingWord,
    say: (c, m) => {
      const word = m.groups[1] ?? "";
      if (word.includes("/")) return missingFile(c, word);
      const name = safe(word);
      if (!name) return repo("It uses a tool that a fresh machine doesn't have.", "Say in the README what has to be installed first.");
      const pack = Object.hasOwn(APT, name) ? APT[name] : undefined;
      const installer = Object.hasOwn(INSTALLERS, name) ? (INSTALLERS[name] ?? null) : null;
      const rust = name === "cargo" || name === "rustc" || name === "rustup";
      const source = name === "java" ? "java|jdk" : name === "convert" ? "imagemagick" : rust ? "rust|cargo|rustup" : escapeRegExp(name);
      return lacks(name, needs(
        readmeNeeds(c, source),
        `It uses ${name}, and a fresh machine doesn't have it.`,
        `Say in the README that ${rust ? "Rust" : name} has to be installed first, and how.`,
        rust ? RUSTUP : pack ? apt(pack) : installer,
      ));
    },
  },
  {
    id: "permission-denied", tier: "generic",
    match: /(?:^|[\s:])([^\s:]{1,200}): Permission denied|\b(?:EACCES|EPERM)\b|PermissionError|Permission denied/gim,
    say: (c, m) => {
      const script = c.exit === 126 ? showPath(m.groups[1]) : null;
      if (script && c.files.includes(inFolder(c) + script)) {
        return repo(`${script} isn't marked as a program, so Linux won't start it.`, `Run \`git update-index --chmod=+x ${script}\` and commit that.`, `chmod +x ${script}`);
      }
      return repo("It tries to write or start something that a normal user may not touch.", "Keep everything inside the project folder, or say in the README what needs an administrator.");
    },
  },
  {
    id: "no-such-file", tier: "generic",
    match: /can't open file ['"]([^'"\n]{1,300})['"]|ENOENT: no such file or directory[^'"\n]{0,60}['"]([^'"\n]{1,300})['"]|No such file or directory: ['"]([^'"\n]{1,300})['"]|cannot stat ['"‘]([^'"’\n]{1,300})['"’]|(?:^|[\s:])['"‘]?([^\s:'"‘’]{1,300})['"’]?: No such file or directory|open ([^\s:]{1,200}): no such file or directory/gim,
    say: (c, m) => missingFile(c, m.groups.slice(1).find((group) => group !== undefined)),
  },
  {
    id: "does-not-compile", tier: "generic",
    match: /\berror TS\d{4,5}:|^error\[E\d{4}\]/gim,
    say: () => repo("The code in the repo doesn't compile.", "Build it from a fresh clone, and commit what is missing."),
  },
];

const PHP_EXTENSION = /requires? (?:PHP extension )?ext-(\w{2,20})|requires PHP extension (\w{2,20})/i;

const NETWORK = new RegExp(
  [
    String.raw`getaddrinfo (?:ENOTFOUND|EAI_AGAIN|EAI_FAIL) (?=[^\s]{0,200}\.)`,
    String.raw`npm error code (?:ENOTFOUND|EAI_AGAIN|EAI_FAIL|ECONNREFUSED|E50[0234])\b`,
    String.raw`\b(?:ETIMEDOUT|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT|UND_ERR_CONNECT_TIMEOUT)\b`,
    String.raw`connect ECONNREFUSED (?!10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)\d`,
    "Could(?: not|n't) resolve host", "Temporary failure in name resolution", "Temporary failure resolving", "Name or service not known",
    "Network is unreachable", "TLS handshake timeout", String.raw`\bi/o timeout\b`, "Connection timed out", "Connection reset by peer",
    "trouble with your network connection", "problem related to network connectivity", String.raw`\bYN0035\b.{0,200}(?:timeout|reset|50\d)`,
    String.raw`Failed to connect to \S+ port \d+`, "SSL_ERROR_SYSCALL", "server misbehaving", "lookup .{1,200}: no such host",
    "ReadTimeoutError", "NameResolutionError", "NewConnectionError", "early EOF", "RPC failed; curl", "unexpected disconnect while reading",
    String.raw`dial tcp [^\s]{1,100}: connect: connection refused`, String.raw`download go\S+ for \S+: toolchain not available`,
    String.raw`Failed to fetch .{1,80} from Google Fonts`, "Could not reach host",
    String.raw`(?:status(?: code)?|HTTP(?:/[\d.]+)?|returned error|error code|server error)\W{0,4}50[234]\b`,
    "502 Bad Gateway", "503 Service (?:Temporarily )?Unavailable", "504 Gateway Time-?out",
  ].join("|"),
  "i",
);

/** A bare package name; relative paths belong to node-missing-file. */
const NODE_MODULE =
  /(?:Cannot find (?:module|package)|Could not resolve|Can't resolve|Failed to resolve import) ['"]((?:@[\w.-]{1,100}\/)?[\w][^'"\n:]{0,100})['"]/i;

/** "@a/b/c" and "x/y" to the package that has them. */
function packageOf(value: string | undefined): string | null {
  if (value === undefined) return null;
  const parts = value.split("/");
  return safe(value.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
}

const VARIABLE = String.raw`([A-Z][A-Z0-9_]{2,79})`;
const KEY_WORD = String.raw`(?:api[ _-]?key|access[ _-]?token)`;
const API_KEY = new RegExp(
  String.raw`\b(?:missing|no|required|(?:invalid|incorrect)(?= .{0,20}api))\b.{0,20}\b${KEY_WORD}\b|\b${KEY_WORD}\b.{0,20}\b(?:missing|required|not (?:set|found|provided|configured))\b`,
  "i",
);
const ENV_NAMES: RegExp[] = [
  new RegExp(`KeyError: ['"]${VARIABLE}['"]`),
  new RegExp(`[Ee]nv(?:ironment)? var(?:iable)?s?(?: is)?(?: missing| not found| required| not set)?:? ?["'\`]?${VARIABLE}\\b`),
  new RegExp(`(?:[Mm]issing|MISSING|[Ss]et(?:ting)?|[Pp]rovide)(?: the| a| your| required)? ["'\`]?${VARIABLE}["'\`]?(?: env| variable|$)`, "m"),
  new RegExp(`(?:^|[\\s"'\`:])([A-Z][A-Z0-9]*_[A-Z0-9_]{1,70})["'\`]? (?:env(?:ironment)? var(?:iable)? )?(?:is |must be |was |has )(?:not |un)?(?:set|defined|provided|missing|required)`, "m"),
  new RegExp(`(?:^|[\\s:])${VARIABLE}: (?:unbound variable|parameter null or not set)`, "m"),
  new RegExp(`required variable ${VARIABLE} is missing a value`),
];

/** The first environment variable that the output misses by name. */
function envVariable(c: Context): Match | null {
  let first: Match | null = null;
  for (const pattern of ENV_NAMES) {
    const at = pattern.exec(c.errors);
    if (!at || /ReferenceError|NameError|no-undef/.test(lineAt(c.errors, at.index))) continue;
    if (pattern === ENV_NAMES[0] && !/environ|getenv|frozen os/.test(c.errors)) continue;
    if (at[1] === "JAVA_HOME") continue; // no secret: java-home knows what to install
    if (first === null || at.index < first.index) first = { index: at.index, groups: [...at] };
  }
  return first;
}

const DATABASE_REFUSED: RegExp[] = [
  new RegExp(`(?:ECONNREFUSED |connecting to |database server at .?|dial tcp )${LOCAL}:(5432|6379|3306|27017)\\b`, "i"),
  new RegExp(`${LOCAL}[^\\n]{0,60}port (5432|6379|3306|27017)\\b[^\\n]{0,40}(?:failed|refused)`, "i"),
  new RegExp(`${LOCAL}:(5432|6379|3306|27017)\\b[^\\n]{0,80}(?:refused|ECONNREFUSED)`, "i"),
  /Can't connect to (?:local )?(MySQL|MariaDB) server/i,
  /(?:getaddrinfo (?:ENOTFOUND|EAI_AGAIN)|could not translate host name|lookup) "?(postgres(?:ql)?|pg|db|database|redis|mysql|mariadb|mongo(?:db)?)\b(?!\.)/i,
];

function lineAt(text: string, index: number): string {
  const end = text.indexOf("\n", index);
  return text.slice(text.lastIndexOf("\n", index) + 1, end === -1 ? undefined : end);
}

/** The repo's own script in the command, as a safe path, or null. */
function scriptTyped(c: Context): string | null {
  for (const word of c.command.split(/\s+/)) {
    const path = showPath(word);
    if (path && c.files.includes(inFolder(c) + path)) return path;
  }
  return null;
}

// ---------------------------------------------------------------- reading the output

/** Lines that only warn, only report a passed test, or only wrap the real error. */
const NOISE = [
  /^\s*(?:npm (?:warn|http|notice|info|verbose)\b|\[?warn(?:ing)?\b)/i,
  /^\s*(?:[✓✔√]|ok \d|PASS\b)/,
  /^\s*(?:npm error (?:command|path|workspace|location|Lifecycle script)\b|npm error code (?:ELIFECYCLE|\d+)\s*$)/i,
  /^make(?:\[\d+\])?: \*\*\* \[.{0,300}\] Error \d+/,
];

const LOOPBACK = /\blocalhost\b|\b127\.0\.0\.1\b|\[?::1\]?(?![\w:])/i;
/** A line of source code, or a property of a printed error whose message is elsewhere. */
const SOURCE = /[=!]==|^\s*(?:code|errno|syscall|hostname|address|port): /;

function prepare(input: DiagnoseInput): Context {
  const output = input.output.slice(-MAX_OUTPUT).replace(/^npm ERR!/gm, "npm error");
  const lines = output.split("\n");
  const errors = lines.map((line) => (NOISE.some((pattern) => pattern.test(line)) ? "" : line));
  const last = (list: string[]): string[] => list.filter((line) => line.trim() !== "").slice(-TAIL_LINES);
  return {
    ...input,
    output,
    errors: errors.join("\n"),
    tail: last(errors).filter((line) => !LOOPBACK.test(line) && !SOURCE.test(line)).join("\n"),
    rawTail: last(lines).join("\n"),
  };
}

function apply(rule: Rule, c: Context): { index: number; finding: Finding } | null {
  if (typeof rule.match === "function") {
    const match = rule.match(c);
    const finding = match && rule.say(c, match);
    return match && finding ? { index: match.index, finding } : null;
  }
  const text = rule.tier === "luck" ? c.tail : c.errors;
  let looked = 0;
  for (const match of text.matchAll(rule.match)) {
    const finding = rule.say(c, { index: match.index, groups: [...match] });
    if (finding) return { index: match.index, finding };
    if (++looked === 20) break;
  }
  return null;
}

/** Names of all rules that can appear in a Diagnosis. */
export const RULE_IDS: string[] = [...RULES.map((rule) => rule.id), "unknown"];

export function diagnose(input: DiagnoseInput): Diagnosis {
  const c = prepare(input);
  let tried: Diagnosis | null = null;
  for (const tier of TIERS) {
    const found = RULES.filter((rule) => rule.tier === tier)
      .map((rule) => ({ rule: rule.id, hit: apply(rule, c) }))
      .filter((entry) => entry.hit !== null)
      .map((entry) => ({ index: entry.hit?.index ?? 0, diagnosis: { rule: entry.rule, ...(entry.hit?.finding as Finding) } }));
    // The first error is the real one. In the luck tier the order of the table decides.
    if (tier === "specific") found.sort((a, b) => a.index - b.index);
    for (const { diagnosis } of found) {
      if (input.triedRules.includes(diagnosis.rule)) tried ??= { ...diagnosis, repair: null };
      // After a repair that didn't help, another rule only gets a turn if it has something to try.
      else if (tried === null || diagnosis.repair !== null) return diagnosis;
    }
  }
  return tried ?? {
    rule: "unknown",
    blame: "unknown",
    cause: "It fails, and I don't know why. The end of the output is below.",
    advice: "Try it on a machine that has never seen the project.",
    repair: null,
  };
}
