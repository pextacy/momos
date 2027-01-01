// Finds the commands a stranger would type, and a few signs of care, in a README.
// Pure. Everything in `text` is untrusted: regexes stay linear or bounded, lines are capped.

import type { FoundCommand, ReadmeReading, ReadmeSigns } from "./types.ts";

type Context = { owner: string; name: string; files: string[] };

const MAX_LINES = 5000;
const MAX_LINE_CHARS = 8000;
const MAX_PROSE_CHARS = 2000;
const MAX_COMMANDS = 10;
const MAX_COMMAND_BYTES = 2000;
const MAX_JOINED_LINES = 200;
/** So many lines of a block may look for an end that isn't there. After that he looks no further. */
const MAX_OPEN_ENDS = 20;
const MAX_FOLDER_CHARS = 1000;

const SKIP = {
  blank: "It has a blank to fill in, and I won't guess.",
  system: "It is for another kind of computer.",
  window: "It opens a window. There is nobody in front of this machine.",
  outside: "It changes something outside this machine. I keep my hands off that.",
  long: "It is too long to type.",
} as const;

// ---------------------------------------------------------------- words he knows

const wordSet = (list: string): Set<string> => new Set(list.split(/\s+/).filter(Boolean));

const KNOWN_TOOLS = wordSet(`
  npm npx yarn pnpm pnpx bun bunx node deno corepack nvm fnm volta tsx tsc ts-node vite next turbo nx lerna
  python python3 python3.10 python3.11 python3.12 python3.13 python3.14 py pip pip3 pipx pipenv poetry uv uvx conda mamba
  virtualenv pytest tox nox hatch pdm flask django-admin uvicorn gunicorn streamlit jupyter pre-commit
  cargo rustup rustc go gofmt ruby gem bundle bundler rails rake rbenv php composer artisan perl cpanm lua luarocks
  java javac mvn gradle gradlew sbt scala lein clj dotnet swift zig nim crystal elixir mix iex erl rebar3 stack cabal ghc
  opam dune julia Rscript R dart flutter
  make cmake ctest ninja meson bazel just task gcc g++ clang cc nix nix-shell nix-env nix-build direnv mise asdf
  docker docker-compose podman vagrant
  git gh svn hg curl wget tar unzip zip gunzip
  apt apt-get dpkg snap brew winget choco scoop dnf yum pacman apk zypper
  sudo cd ls cp mv mkdir rm rmdir touch chmod chown ln cat echo printf tee sed awk grep find xargs env export source sh bash
  zsh sleep kill pushd popd eval psql createdb mysql sqlite3 redis-cli redis-server mongosh mongod openssl ssh ssh-keygen
  scp rsync systemctl service terraform kubectl helm aws gcloud az heroku vercel netlify fly flyctl wrangler supabase
  prisma hugo jekyll mkdocs forge anvil hardhat expo ng pixi wasm-pack nodemon ollama ffmpeg vim vi nano emacs code cursor subl open xdg-open
`);

const OTHER_SYSTEM = wordSet("brew winget choco scoop dnf yum pacman apk zypper copy powershell pwsh cmd");
const WINDOWS_OPENERS = wordSet("vim vi nvim nano emacs code cursor subl gedit notepad explorer open xdg-open");
const OUTSIDE_TOOLS = wordSet(
  "gh vercel netlify terraform kubectl helm aws gcloud az heroku fly flyctl shutdown reboot poweroff halt twine ssh scp " +
    "railway netlify-cli surge eas",
);
/** Tested against the first word after the tool, and against the first two. */
const OUTSIDE_ACTIONS: Record<string, RegExp> = {
  git: /^(push|commit)$/,
  npm: /^(publish|login|adduser)$/,
  yarn: /^(publish|login|deploy|release)$/,
  pnpm: /^(publish|login|deploy|release)$/,
  bun: /^(publish|login|deploy)$/,
  cargo: /^(publish|login)$/,
  docker: /^(push|login|compose push)$/,
  "docker-compose": /^push$/,
  podman: /^(push|login)$/,
  poetry: /^publish$/,
  uv: /^publish$/,
  gem: /^push$/,
  wrangler: /^(deploy|publish|login|pages deploy|pages publish)$/,
  supabase: /^login$/,
  stripe: /^login$/,
  "huggingface-cli": /^login$/,
  // Its emulators and its own small server stay on this machine.
  firebase: /^(?!emulators:|serve\b)./,
  "firebase-tools": /^(?!emulators:|serve\b)./,
  make: /^(deploy|publish|release)$/,
};
/** These take several tasks in a row: `mvn clean deploy`. Publishing to the local Maven folder is harmless. */
const OUTSIDE_TASKS: [RegExp, RegExp][] = [
  [/^(?:\.\/)?mvnw?$/, /^deploy$/],
  [/^(?:\.\/)?gradlew?$/, /^(?:.*:)?publish(?!\w*MavenLocal)\w*$/],
];
const REPLS = wordSet("python python3 node irb iex ghci deno psql julia lua");
const STOP_WORDS = wordSet("it sure the a an to your you is are and with for that this all of in on or as");

const SHELL_LANGS = wordSet("sh bash shell zsh console shell-session shellsession sh-session shellscript terminal");
const OUTPUT_LANGS = wordSet("text txt plaintext plain output log json");

// ---------------------------------------------------------------- headings

type SectionClass = "run" | "leave" | "neutral";

const LEAVE_TITLE =
  /\b(contribut\w*|deploy\w*|releas\w*|publish\w*|uninstall\w*|troubleshoot\w*|faqs?|frequently asked|changelog|change log|what'?s new|reference|roadmap|licen[cs]e|credits|acknowledge?ments?|known issues|upgrad\w*|migrat(?:ing|ion guide))\b/;
const LEAVE_API = /^(?:the |our |http |rest |public |library |js |javascript |python |node )*apis?(?: docs| documentation| usage| endpoints| methods| overview)?$/;
const NEVER_TITLE = /\b(deploy\w*|releas\w*|publish\w*|uninstall\w*)\b/;
const NEEDS_TITLE = /\b(requirements?|pre-?requisites?|pre-?reqs?|what you(?:'ll)? need|before you (?:start|begin))\b/;
const RUN_TITLE =
  /\b(install\w*|set-? ?up|setting up|quick-? ?start|get(?:ting)? (?:started|going)|start(?:ing)?|usage|use|using|run|running|develop\w*|dev|build(?:ing)?|compil\w*|tests?|testing|launch\w*|clon(?:e|ing)|configur\w*|environment|try|demo|local|locally|how to|bootstrap\w*|step \d+)\b/;
const TITLE_IS_SECTION = /^(install|installation|setup|getting started|quick-? ?start|usage)$/;

type Section = {
  parent: number;
  level: number;
  title: string;
  own: SectionClass;
  /** Own class, or the one inherited. "leave" of a parent always wins. */
  cls: SectionClass;
  needs: boolean;
  method: Method | null;
};

// ---------------------------------------------------------------- ways to do the same thing

type Tag =
  | "npm" | "yarn" | "pnpm" | "bun"
  | "pip" | "pipx" | "uv" | "poetry" | "conda"
  | "cargo" | "go" | "nix" | "brew"
  | "docker" | "local" | "linux" | "otherlinux" | "mac" | "windows" | "none";

type Method = { key: string; tag: Tag; verb: string; bare: boolean };

const METHOD_WORDS: [string, Tag][] = [
  ["npm", "npm"], ["npx", "npm"], ["yarn", "yarn"], ["pnpm", "pnpm"], ["bun", "bun"],
  ["pip", "pip"], ["pip3", "pip"], ["pipx", "pipx"], ["uv", "uv"], ["poetry", "poetry"], ["conda", "conda"],
  ["cargo", "cargo"], ["go", "go"], ["nix", "nix"], ["homebrew", "brew"], ["brew", "brew"],
  ["docker compose", "docker"], ["docker-compose", "docker"], ["docker", "docker"], ["podman", "docker"],
  ["source", "local"], ["linux", "linux"], ["ubuntu", "linux"], ["debian", "linux"], ["unix", "linux"],
  ["fedora", "otherlinux"], ["arch linux", "otherlinux"], ["arch", "otherlinux"], ["alpine", "otherlinux"],
  ["macos", "mac"], ["mac os", "mac"], ["mac", "mac"], ["osx", "mac"], ["os x", "mac"],
  ["windows", "windows"], ["powershell", "windows"],
];
const METHOD_TAGS = new Map<string, Tag>(METHOD_WORDS);
const METHOD_ALTERNATION = METHOD_WORDS.map(([word]) => word).sort((a, b) => b.length - a.length).join("|");
const METHOD_BARE = new RegExp(`^(${METHOD_ALTERNATION})(?=$|\\s*[(:/,&-]|\\s+(?:users?|install\\w*|setup|and|or)\\b)`);
const METHOD_AFTER = new RegExp(
  `\\b(?:with|using|via|from|on|for|use|prefer|through|in)\\s+(?:the |a |an )?(${METHOD_ALTERNATION})(?![\\w.-])`,
);
const METHOD_LOCAL =
  /\b(locally|manually|without docker|from source|local (?:development|setup|install\w*|machine)|manual (?:install\w*|setup))\b|^(local|manual)$/;
const SERVICE_WORDS = /\b(database|databases|db|postgres\w*|mysql|redis|mongo\w*|services?|infrastructure|dependencies)\b/;
const VERB = /\b(install|build|run|start|set ?up|test|develop)/;
const OR_CUE = /^(?:or|alternatively|otherwise)\b/i;
const OR_AT_END = /(?:^|\s)or\s*:?$/i;

const FAMILY: Partial<Record<Tag, string>> = {
  npm: "js", yarn: "js", pnpm: "js", bun: "js",
  pip: "py", pipx: "py", uv: "py", poetry: "py", conda: "py",
  cargo: "rust", go: "go",
};

function methodOf(raw: string): Method | null {
  const title = raw.toLowerCase().replace(/^[^a-z]+/, "").replace(OR_CUE, "").replace(/^[^a-z]+/, "").replace(/[\s:.]+$/, "");
  if (title === "" || title.length > 80 || title.split(" ").length > 8) return null;
  const verb = VERB.exec(title)?.[1]?.replace(" ", "") ?? "";
  const option = /^(?:option|method|alternative|variant)\b/.test(title);
  let tag: Tag = "none";
  let bare = false;
  if (/\b(linux|ubuntu|debian|unix)\b/.test(title) && !/\barch linux\b/.test(title)) {
    const hit = METHOD_BARE.test(title) || METHOD_AFTER.test(title);
    if (hit) tag = "linux";
  }
  if (tag === "none" && METHOD_LOCAL.test(title)) tag = "local";
  if (tag === "none") {
    const first = METHOD_BARE.exec(title);
    const hit = first ?? METHOD_AFTER.exec(title);
    if (hit) tag = METHOD_TAGS.get(hit[1] ?? "") ?? "none";
    bare = first !== null;
    if (tag === "none" && option && /\bdocker\b/.test(title)) tag = "docker";
  }
  if (tag === "docker" && SERVICE_WORDS.test(title)) return null;
  if (option) return { key: `option ${title}`, tag, verb: "", bare: true };
  return tag === "none" ? null : { key: tag, tag, verb, bare };
}

function areAlternatives(a: Method | null, b: Method | null): boolean {
  if (!a || !b || a.key === b.key || a.verb !== b.verb) return false;
  const x = FAMILY[a.tag];
  const y = FAMILY[b.tag];
  // "Install the server with pip", "Install the page with npm": two jobs, not a choice.
  return !(x && y && x !== y && !(a.bare && b.bare));
}

// ---------------------------------------------------------------- reading the Markdown

type CodeLine = { text: string; no: number };
type Block = {
  lines: CodeLine[];
  /** Null: an indented block. */
  lang: string | null;
  section: number;
  /** Text since the last block or heading, cleaned, newest last. */
  lead: string[];
  /** A block of the same section came right before. */
  follows: boolean;
};
type Prose = { no: number; raw: string; clean: string; section: number; heading: boolean; inQuoteOrList: boolean };
type Document = { sections: Section[]; blocks: Block[]; prose: Prose[] };

function cleanInline(text: string): string {
  return text
    .replace(/!\[[^\][]{0,300}\]\([^()]{0,500}\)/g, "")
    .replace(/\[([^\][]{0,300})\]\([^()]{0,500}\)/g, "$1")
    .replace(/<\/?[a-zA-Z][^<>]{0,500}>/g, " ")
    .replace(/[*`]|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function classify(title: string): SectionClass {
  const lower = title.toLowerCase().replace(/’/g, "'").replace(/^[^a-z]+/, "").replace(/[\s:.!]+$/, "");
  // "Build for release" is about building. "Releasing" alone is not for a stranger.
  const builds = /^(?:install|build|compil|run|download|get)/.test(lower);
  if (LEAVE_TITLE.test(builds ? lower.replace(/\breleases?\b/g, "") : lower) || LEAVE_API.test(lower)) return "leave";
  if (RUN_TITLE.test(lower) || NEEDS_TITLE.test(lower)) return "run";
  return "neutral";
}

const LIST_ITEM = /^(?:[-*+]|\d{1,9}[.)])\s+/;

/** Removes "> ", "- " and "1. " in front, and says how wide that was. */
function unwrap(line: string): { rest: string; width: number; quoted: boolean; list: boolean } {
  let at = 0;
  let quoted = false;
  let list = false;
  for (let round = 0; round < 8; round++) {
    let look = at;
    while (line[look] === " " || line[look] === "\t") look++;
    if (line[look] === ">") {
      quoted = true;
      at = line[look + 1] === " " ? look + 2 : look + 1;
      continue;
    }
    const item = LIST_ITEM.exec(line.slice(look, look + 40));
    if (!item) {
      at = look;
      break;
    }
    list = true;
    at = look + item[0].length;
  }
  return { rest: line.slice(at), width: at, quoted, list };
}

function dedent(line: string, width: number, quoted: boolean): string {
  let text = line;
  if (quoted) text = text.replace(/^\s{0,8}>\s?/, "");
  let at = 0;
  const most = quoted ? Math.max(0, width - 2) : width;
  while (at < most && (text[at] === " " || text[at] === "\t")) at++;
  return text.slice(at);
}

function readDocument(text: string): Document {
  const lines = text
    .replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u00A0\u202F\u2007]/g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n", MAX_LINES)
    .map((line) => line.slice(0, MAX_LINE_CHARS));

  const sections: Section[] = [
    { parent: -1, level: 0, title: "", own: "neutral", cls: "neutral", needs: false, method: null },
  ];
  const blocks: Block[] = [];
  const prose: Prose[] = [];
  let current = 0;
  let lead: string[] = [];
  let blockBefore = false;
  let headings = 0;
  let inComment = false;
  let inList = false;
  let blankBefore = true;
  let at = 0;

  const openSection = (level: number, title: string): void => {
    let parent = current;
    while ((sections[parent]?.level ?? 0) >= level) parent = sections[parent]?.parent ?? 0;
    let own = classify(title);
    // The first big heading is the name of the project, whatever words are in it.
    if (level === 1 && headings === 0 && !TITLE_IS_SECTION.test(title.toLowerCase())) own = "neutral";
    headings++;
    const above = sections[parent]?.cls ?? "neutral";
    const cls = above === "leave" || own === "leave" ? "leave" : own === "neutral" ? above : own;
    const needs = NEEDS_TITLE.test(title.toLowerCase()) || (own === "neutral" && (sections[parent]?.needs ?? false));
    sections.push({ parent, level, title, own, cls, needs, method: methodOf(title) });
    current = sections.length - 1;
    lead = [];
    blockBefore = false;
    prose.push({ no: at + 1, raw: title, clean: title, section: current, heading: true, inQuoteOrList: false });
  };

  const addBlock = (code: CodeLine[], lang: string | null): void => {
    blocks.push({ lines: code, lang, section: current, lead, follows: blockBefore });
    lead = [];
    blockBefore = true;
  };

  if (lines[0]?.trim() === "---") {
    const end = lines.slice(1, 60).findIndex((line) => line.trim() === "---");
    if (end >= 0) at = end + 2;
  }

  for (; at < lines.length; at++) {
    let line = lines[at] ?? "";

    if (inComment) {
      const end = line.indexOf("-->");
      if (end < 0) continue;
      inComment = false;
      line = line.slice(end + 3);
    }

    const inner = unwrap(line);
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(inner.rest);
    if (fence && !(inner.rest[0] === "`" && (fence[2] ?? "").includes("`"))) {
      const mark = fence[1] ?? "```";
      const code: CodeLine[] = [];
      for (at++; at < lines.length; at++) {
        const body = dedent(lines[at] ?? "", inner.width, inner.quoted);
        const trimmed = body.trim();
        if (trimmed.length >= mark.length && trimmed === (mark[0] ?? "`").repeat(trimmed.length)) break;
        code.push({ text: body, no: at + 1 });
      }
      addBlock(code, languageOf(fence[2] ?? ""));
      blankBefore = true;
      continue;
    }

    if (line.trim() === "") {
      blankBefore = true;
      continue;
    }

    if (blankBefore && /^(?: {4}|\t)/.test(line)) {
      const code: CodeLine[] = [];
      let end = at;
      for (; end < lines.length; end++) {
        const body = lines[end] ?? "";
        if (body.trim() !== "" && !/^(?: {4}|\t)/.test(body)) break;
        code.push({ text: body.replace(/^(?: {4}|\t)/, "").trimEnd(), no: end + 1 });
      }
      // In a list this may just as well be a paragraph; then the words decide later.
      const looksLikeFence = code.some((entry) => /^\s*(?:```|~~~)/.test(entry.text));
      if (!looksLikeFence && !inList) {
        addBlock(code, null);
        at = end - 1;
        continue;
      }
      if (!looksLikeFence && !LIST_ITEM.test(line.trim())) {
        const first = code.findIndex((entry) => entry.text.trim() === "");
        const part = first < 0 ? code : code.slice(0, first);
        if (startsKnown(part[0]?.text.trim() ?? "", new Set())) {
          addBlock(part.map((entry) => ({ text: entry.text.trim(), no: entry.no })), null);
          at += part.length - 1;
          continue;
        }
      }
    }

    // Comments, but not in code.
    if (line.includes("<!--")) line = line.replace(/`[^`]{0,300}`/g, (span) => span.replaceAll("<!--", "<! --"));
    for (let start = line.indexOf("<!--"); start >= 0; start = line.indexOf("<!--")) {
      const end = line.indexOf("-->", start + 4);
      if (end < 0) {
        line = line.slice(0, start);
        inComment = true;
        break;
      }
      line = line.slice(0, start) + line.slice(end + 3);
    }
    line = line.slice(0, MAX_PROSE_CHARS).replace(/\s+/g, " ").trimEnd();
    const trimmed = line.trim();
    if (trimmed === "") continue;

    const atx = /^(#{1,6}) (.*)$/.exec(trimmed);
    if (atx) {
      openSection((atx[1] ?? "#").length, cleanInline((atx[2] ?? "").replace(/ #+$/, "")));
      inList = false;
      blankBefore = true;
      continue;
    }
    const html = /^(?:<[a-z]+[^<>]{0,200}> ?)?<h([1-6])[^<>]{0,300}>(.*)$/i.exec(trimmed);
    if (html) {
      openSection(Number(html[1]), cleanInline(html[2] ?? ""));
      continue;
    }
    const next = lines[at + 1]?.trim() ?? "";
    if (next.length >= 3 && next.length < 200 && /^(?:=+|-+)$/.test(next) && !LIST_ITEM.test(trimmed) && !/^[|>]/.test(trimmed)) {
      openSection(next[0] === "=" ? 1 : 2, cleanInline(trimmed));
      at++;
      continue;
    }

    // Small headings that aren't: a bold line, a summary, a tab.
    const label =
      /^(?:\*\*|__)([^*_]{1,80})(?:\*\*|__) ?:?$/.exec(trimmed)?.[1] ??
      /<summary>(.{1,200})<\/summary>/i.exec(trimmed)?.[1] ??
      /^={3}[!+]? "([^"]{1,80})"$/.exec(trimmed)?.[1];
    if (label !== undefined) {
      const title = cleanInline(label);
      if (classify(title) !== "neutral" || methodOf(title)) {
        openSection(7, title);
        blankBefore = true;
        continue;
      }
    }
    if (/^<\/details>/i.test(trimmed) && sections[current]?.level === 7) {
      current = sections[current]?.parent ?? 0;
      lead = [];
      blockBefore = false;
      continue;
    }

    if (LIST_ITEM.test(trimmed)) inList = true;
    else if (blankBefore && !/^\s/.test(line)) inList = false;
    const clean = cleanInline(unwrap(line).rest);
    prose.push({ no: at + 1, raw: trimmed, clean, section: current, heading: false, inQuoteOrList: inner.quoted || inner.list });
    if (clean !== "") lead.push(clean);
    blankBefore = false;
  }
  return { sections, blocks, prose };
}

/** "bash", "" when the fence has no language. */
function languageOf(info: string): string {
  const first = info.trim().replace(/^\{\s*\.?/, "").split(/[\s,{}:]/, 1)[0] ?? "";
  // ```title="x" and the like carry no language.
  return first.includes("=") ? "" : first.toLowerCase();
}

// ---------------------------------------------------------------- a little shell

type ScanState = { stack: string[]; heredocs: { word: string; dash: boolean }[]; after: boolean };
type Separator = { at: number; op: string };
type LineScan = { cut: number; separators: Separator[]; backslash: boolean };

const newScan = (): ScanState => ({ stack: [], heredocs: [], after: false });

/** Looks at one line of shell. Keeps quotes, brackets, loops and heredocs in `state`. */
function scanLine(state: ScanState, line: string): LineScan {
  const { stack } = state;
  const separators: Separator[] = [];
  let expectCommand = true;
  let wordStart = true;
  let i = 0;
  const step = (length: number): void => {
    i += length;
    wordStart = false;
    expectCommand = false;
    state.after = false;
  };
  const pop = (what: string): void => {
    if (stack.at(-1) === what) stack.pop();
  };

  while (i < line.length) {
    const top = stack.at(-1);
    const c = line[i] ?? "";
    if (top === "'" || top === "`") {
      const end = line.indexOf(top, i);
      if (end < 0) return { cut: -1, separators, backslash: false };
      stack.pop();
      i = end;
      step(1);
      continue;
    }
    if (top === '"') {
      if (c === "\\") i += 2;
      else if (c === '"') {
        stack.pop();
        step(1);
      } else if (c === "`") {
        stack.push("`");
        i++;
      } else if (c === "$" && line[i + 1] === "(") {
        stack.push("(");
        i += 2;
        expectCommand = true;
        wordStart = true;
      } else i++;
      continue;
    }
    if (c === " " || c === "\t") {
      i++;
      wordStart = true;
    } else if (c === "\\") {
      if (line.slice(i + 1).trim() === "") return { cut: -1, separators, backslash: true };
      step(2);
    } else if (c === "'" || c === '"' || c === "`") {
      step(1);
      stack.push(c);
    } else if (c === "#" && wordStart) {
      return { cut: i, separators, backslash: false };
    } else if (c === "(") {
      step(1);
      stack.push("(");
      expectCommand = true;
      wordStart = true;
    } else if (c === ")") {
      pop("(");
      step(1);
      expectCommand = true;
      wordStart = true;
    } else if (c === ";" || c === "&" || c === "|") {
      const redirect =
        (c === "&" && (line[i - 1] === ">" || line[i - 1] === "<" || line[i + 1] === ">")) || (c === "|" && line[i - 1] === ">");
      if (redirect) {
        step(1);
        continue;
      }
      const op = line[i + 1] === c ? c + c : c;
      if (stack.length === 0) separators.push({ at: i, op });
      step(op.length);
      state.after = op === "&&" || op === "||" || op === "|";
      expectCommand = true;
      wordStart = true;
    } else if (c === "<" && line[i + 1] === "<" && line[i + 2] !== "<") {
      const found = /^<<(-?)\s{0,20}(?:'([^']{1,100})'|"([^"]{1,100})"|\\?([\w.-]{1,100}))/.exec(line.slice(i, i + 140));
      if (found) state.heredocs.push({ word: found[2] ?? found[3] ?? found[4] ?? "", dash: found[1] === "-" });
      step(found ? found[0].length : 2);
    } else if (c === "<" || c === ">") {
      step(line.startsWith("<<<", i) ? 3 : 1);
      wordStart = true;
    } else {
      let end = i + 1;
      while (end < line.length && !" \t'\"`\\;&|()<>".includes(line[end] ?? "")) end++;
      const word = line.slice(i, end);
      const whole = wordStart && expectCommand && (end === line.length || " \t;&|)<>".includes(line[end] ?? ""));
      step(end - i);
      if (!whole) continue;
      if (word === "if" || word === "case" || word === "{") stack.push(word);
      else if (word === "for" || word === "while" || word === "until" || word === "select") stack.push("do");
      else if (word === "fi") pop("if");
      else if (word === "esac") pop("case");
      else if (word === "done") pop("do");
      else if (word === "}") pop("{");
      if (/^(?:if|while|until|then|do|else|elif|!|time|\{)$/.test(word)) expectCommand = true;
    }
  }
  return { cut: -1, separators, backslash: false };
}

type Part = { text: string; /** The operator after it; "" at the end. */ op: string };

/** Splits at && || | ; & and line ends that aren't inside quotes, brackets, loops or heredocs. */
function splitParts(command: string): Part[] {
  const parts: Part[] = [];
  const state = newScan();
  const lines = command.split("\n");
  let open = "";
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] ?? "";
    const { separators } = scanLine(state, line);
    let from = 0;
    for (const { at, op } of separators) {
      parts.push({ text: (open + line.slice(from, at)).trim(), op });
      open = "";
      from = at + op.length;
    }
    open += line.slice(from);
    if (state.heredocs.length > 0) {
      // The body belongs to the command, and nothing in it is a command.
      for (const { word, dash } of state.heredocs.splice(0)) {
        for (n++; n < lines.length; n++) {
          const body = lines[n] ?? "";
          open += `\n${body}`;
          if ((dash ? body.trimStart() : body) === word) break;
        }
      }
    }
    if (state.stack.length === 0 && !state.after && n < lines.length - 1) {
      parts.push({ text: open.trim(), op: "\n" });
      open = "";
    } else if (n < lines.length - 1) open += "\n";
  }
  parts.push({ text: open.trim(), op: "" });
  return parts.filter((part) => part.text !== "");
}

function joinParts(parts: Part[]): string {
  return parts
    .map((part, index) => {
      if (index === parts.length - 1) return part.op === "&" ? `${part.text} &` : part.text;
      if (part.op === "\n") return `${part.text}\n`;
      return part.op === ";" || part.op === ";;" ? `${part.text}; ` : `${part.text} ${part.op} `;
    })
    .join("");
}

const isTypographic = (text: string): boolean => /[“”„‘’–—]/.test(text);

/** The same length as `text`, so positions fit. */
function flatten(text: string): string {
  if (!isTypographic(text)) return text;
  return text.replace(/(\p{L})’(?=\p{L})/gu, "$1_").replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, "-");
}

/** What the author typed before an editor made it pretty. */
function repairTypography(text: string): string {
  if (!isTypographic(text)) return text;
  return text
    .replace(/(\p{L})’(?=\p{L})/gu, "$1\u0000")
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/(^|\s)[–—](?=[A-Za-z]{2})/g, "$1--")
    .replace(/[–—]/g, "-")
    .replace(/\u0000/g, "’");
}

/** The words of a simple command, without sudo, variables in front and the like. */
function wordsOf(part: string): string[] {
  const words = part.slice(0, 1000).replace(/^[\s({!]+/, "").split(/\s+/).filter(Boolean);
  let at = 0;
  while (at < words.length) {
    const word = words[at] ?? "";
    if (/^[A-Za-z_]\w*=/.test(word)) at++;
    else if (/^(?:sudo|time|nohup|exec|command|env)$/.test(word)) {
      at++;
      while (/^-[EHnkS]+$/.test(words[at] ?? "")) at++;
    } else break;
  }
  return words.slice(at);
}

/** Does this line start like a command, rather than like output or a sentence? */
function startsKnown(line: string, extra: Set<string>): boolean {
  const words = wordsOf(line);
  const first = (words[0] ?? "").replace(/[;,]$/, "");
  if (first === "") return false;
  if (first === "export") return /^[A-Za-z_]\w*(?:=|$)/.test(words[1] ?? "");
  if (/^(?:\.{1,2}|~)\/[\w@./*-]*[\w*]$/.test(first)) return true;
  if (/^(?:\.?venv|env|bin|scripts?|node_modules\/\.bin|target|build|dist)\/[\w./-]*\w$/.test(first)) return true;
  if (first === ".") return words.length === 2;
  if (!KNOWN_TOOLS.has(first) && !extra.has(first)) return false;
  if (words[1] === "all" && /^(?:make|just|task|rake|ninja)$/.test(first)) return !STOP_WORDS.has(words[2] ?? "");
  return !STOP_WORDS.has(words[1] ?? "") || first === "cd";
}

const looksLikeOutput = (line: string): boolean =>
  /^[^\x00-\x7F]/.test(line) ||
  /^(?:\.{3}|>>>|[-=*+]{2,}(?:\s|$)|\[[A-Za-z0-9])/.test(line) ||
  /^[A-Z][a-z]+,? [A-Za-z]/.test(line) ||
  /^[\w ]{1,30}:(?:\s|$)/.test(line) ||
  /^(?:added|removed|changed|audited|found) \d/.test(line);

const DOLLAR =
  /^\s*(?:\([\w.-]{1,40}\)\s?)?(?:\[?[\w.-]{1,40}@[\w.-]{1,60}[: ]?[^\s$%#\]]{0,80}\]?\s?|~[\w/.-]{0,80}\s)?[$%❯](?:\s+|$)/;
const ROOT = /^\s*\[?root@[\w.-]{1,60}[: ]?[^\s$%#\]]{0,80}\]?\s?#\s+/;
const WINDOWS_PROMPT = /^\s*(?:PS )?[A-Za-z]:\\[^>]{0,200}>/;
const VENV = /^\s*\([\w.-]{1,40}\)\s+(?=[a-z])/;

type Unit = { text: string; line: number };
type Segment = { units: Unit[]; label: Method | null; or: boolean };
type BlockReading = { units: Unit[]; output: boolean };

const isEnvFile = (units: Unit[]): boolean => units.length > 0 && units.every((unit) => /^[A-Za-z_]\w*=\S*$/.test(unit.text) || /^[A-Za-z_]\w*=(["']).{0,500}\1$/.test(unit.text));

/** Turns a code block into commands. */
function readBlock(block: Block, prefer: Preference, name: string): BlockReading {
  const nothing: BlockReading = { units: [], output: false };
  const marked = SHELL_LANGS.has(block.lang ?? "");
  if (!marked && block.lang !== null && block.lang !== "") return nothing;
  const lines = block.lines;
  const filled = lines.filter((line) => line.text.trim() !== "");
  if (filled.length === 0 || filled.some((line) => WINDOWS_PROMPT.test(line.text))) return nothing;
  if (!marked && filled.some((line) => /[├└│]/.test(line.text))) return nothing;

  const prompts = filled.some((line) => DOLLAR.test(line.text) || ROOT.test(line.text));
  const angle = !prompts && /^\s*> \S/.test(filled[0]?.text ?? "");
  const extra = new Set<string>([name.toLowerCase()]);
  const root =
    !prompts && filled.every((line) => /^\s*# /.test(line.text) && startsKnown(line.text.replace(/^\s*# +/, ""), extra));

  if (!marked && !prompts) {
    const first = filled.find((line) => {
      const text = line.text.trim();
      return root || (!text.startsWith("#") && !/^[A-Za-z_]\w*=\S*$/.test(text));
    });
    const text = (first?.text ?? "").trim().replace(/^[#>] +/, "").replace(VENV, "");
    if (!startsKnown(flatten(text), extra)) return nothing;
  }

  const segments: Segment[] = [{ units: [], label: null, or: false }];
  let output = false;
  let at = 0;
  const search: Search = { openEnds: 0 };

  while (at < lines.length) {
    const entry = lines[at] ?? { text: "", no: 0 };
    let text = entry.text;
    if (text.trim() === "") {
      const last = segments.at(-1);
      if (last?.or && last.units.length > 0) segments.push({ units: [], label: null, or: false });
      at++;
      continue;
    }
    if (prompts) {
      const isComment = /^\s*#/.test(text);
      if (!DOLLAR.test(text) && !ROOT.test(text) && !isComment) {
        output = true;
        at++;
        continue;
      }
      text = text.replace(ROOT, "").replace(DOLLAR, "");
    } else if (angle) {
      if (!/^\s*> /.test(text)) {
        output = true;
        at++;
        continue;
      }
      text = text.replace(/^\s*> +/, "");
    } else if (root) text = text.replace(/^\s*# +/, "");
    else if (/^\s*> /.test(text)) {
      output = true;
      at++;
      continue;
    }
    text = text.replace(VENV, "").trim();
    if (text === "") {
      at++;
      continue;
    }

    const comment = /^#+\s*(.*)$/.exec(text)?.[1] ?? (/^or:?$/i.test(text) ? "or" : undefined);
    if (comment !== undefined) {
      const or = OR_CUE.test(comment);
      const label = methodOf(comment.slice(0, 200));
      const last = segments.at(-1);
      if (or || label || last?.or || last?.label) segments.push({ units: [], label, or });
      at++;
      continue;
    }

    // What one types into psql, not into the shell.
    if (/^(?:CREATE|ALTER|GRANT|INSERT|SELECT|DROP|USE)\s+\S/.test(text) || /^\\[a-z]+$/.test(text)) {
      at++;
      continue;
    }

    if (!prompts && looksLikeOutput(text) && !startsKnown(flatten(text), extra)) {
      output = true;
      at++;
      continue;
    }
    if (!marked && !prompts && !startsKnown(flatten(text), extra) && !/^[A-Za-z_]\w*=/.test(text)) {
      if (!/^(?:(?:if|for|while|until|case|function|set|alias)\s|\()/.test(text) || (text[0] === "(" && !startsKnown(text, extra))) {
        at++;
        continue;
      }
    }

    const unit = collect(lines, at, text, prompts || angle, search);
    at = unit.next;
    if (unit.text === "") continue;
    // What gets installed may be typed later on.
    const installs = /\b(?:install|add|i)\s+(?:-\S+\s+)*([@\w./-]{1,100})/.exec(unit.text);
    if (installs) extra.add((installs[1] ?? "").split("/").at(-1) ?? "");
    const needsRoot = root && /^(?:apt|apt-get|dpkg|snap|systemctl|service)\b/.test(unit.text);
    segments.at(-1)?.units.push({ text: needsRoot ? `sudo ${unit.text}` : unit.text, line: entry.no });
    // "# Windows", its activation, and then what everybody types: that doesn't go with Windows.
    const last = segments.at(-1)?.units ?? [];
    if (last.length > 0 && last.every((one) => WINDOWS_VENV.test(one.text))) segments.push({ units: [], label: null, or: false });
  }

  const all = segments.flatMap((segment) => segment.units);
  if (isEnvFile(all)) return nothing;
  return { units: choose(segments, prefer), output };
}

/** How many commands of this block had no end. */
type Search = { openEnds: number };

/** One whole command from `start` on: continued lines, open quotes, loops and heredocs included. */
function collect(lines: CodeLine[], start: number, first: string, session: boolean, search: Search): { text: string; next: number } {
  const alreadyLost = search.openEnds >= MAX_OPEN_ENDS;
  const state = newScan();
  let text = "";
  let alone = "";
  let glue = "";
  let at = start;
  for (; at < lines.length; at++) {
    let line = at === start ? first : (lines[at]?.text ?? "").trimEnd();
    if (at > start) {
      if (session) line = line.replace(/^\s*> ?/, "");
      if (glue === " ") {
        line = line.trim();
        if (line === "" && !state.after) break;
      }
    }
    if (at - start >= MAX_JOINED_LINES || text.length > MAX_LINE_CHARS) {
      search.openEnds++;
      return { text: alone, next: start + 1 };
    }
    const scan = scanLine(state, flatten(line));
    let kept = scan.cut < 0 ? line : line.slice(0, scan.cut).trimEnd();
    if (scan.backslash) kept = kept.trimEnd().slice(0, -1).trimEnd();
    if (kept !== "") text = text === "" ? kept : text + glue + kept;
    if (at === start) alone = kept;
    if (alreadyLost && (state.stack.length > 0 || state.after || scan.backslash)) return { text: alone, next: start + 1 };

    if (state.heredocs.length > 0) {
      for (const { word, dash } of state.heredocs.splice(0)) {
        for (at++; at < lines.length; at++) {
          let body = lines[at]?.text ?? "";
          if (session) body = body.replace(/^> ?/, "");
          const end = (dash ? body.trimStart() : body.trimEnd()) === word;
          text += `\n${end ? body.trimEnd() : body}`;
          if (end) break;
        }
      }
      glue = "\n";
      if (state.stack.length === 0 && !state.after) return { text, next: at + 1 };
      continue;
    }
    if (scan.backslash || (state.after && state.stack.length === 0)) glue = " ";
    else if (state.stack.length > 0) glue = "\n";
    else return { text, next: at + 1 };
  }
  // A quote or a bracket that never closes: don't let it swallow the rest.
  if (state.stack.length > 0 && at > start + 1) {
    search.openEnds++;
    return { text: alone, next: start + 1 };
  }
  return { text, next: at };
}

// ---------------------------------------------------------------- choosing between alternatives

type PackageManager = "npm" | "yarn" | "pnpm" | "bun";
type Preference = { managerFor(folder: string): PackageManager | null; python: Tag | null };

const LOCKFILES: [string, PackageManager][] = [
  ["package-lock.json", "npm"], ["npm-shrinkwrap.json", "npm"], ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"],
];

function preferenceFrom(files: string[]): Preference {
  const byFolder = new Map<string, PackageManager>();
  let shallowest: { depth: number; manager: PackageManager } | null = null;
  for (const [lock, manager] of LOCKFILES) {
    for (const file of files) {
      if (file !== lock && !file.endsWith(`/${lock}`)) continue;
      if (file.includes("node_modules/")) continue;
      const folder = file.slice(0, Math.max(0, file.length - lock.length - 1));
      const depth = folder === "" ? 0 : folder.split("/").length;
      if (!byFolder.has(folder)) byFolder.set(folder, manager);
      if (!shallowest || depth < shallowest.depth) shallowest = { depth, manager };
    }
  }
  const fallback = shallowest?.manager ?? null;
  const python = files.includes("uv.lock") ? "uv" : files.includes("poetry.lock") ? "poetry" : null;
  return { managerFor: (folder) => byFolder.get(folder) ?? fallback, python };
}

function managerOf(words: string[]): PackageManager | null {
  switch (words[0]) {
    case "npm": case "npx": return "npm";
    case "yarn": return "yarn";
    case "pnpm": case "pnpx": return "pnpm";
    case "bun": case "bunx": return "bun";
    default: return null;
  }
}

/** The same string for "npm run dev", "yarn dev" and "pnpm dev". */
function managerAction(words: string[]): string {
  const drop = /^(?:--|--save|--save-dev|-D|-S|--legacy-peer-deps|--frozen-lockfile|--immutable|-y|--yes)$/;
  const tool = words[0] ?? "";
  const rest = words.slice(1).filter((word) => !drop.test(word));
  const [verb = "install", ...args] = rest;
  const tail = args.join(" ");
  if (tool === "npx" || tool === "bunx" || tool === "pnpx") return `x ${rest.join(" ")}`;
  if (verb === "dlx" || verb === "exec" || verb === "x") return `x ${tail}`;
  if (verb === "global" && args[0] === "add") return `global ${args.slice(1).join(" ")}`;
  if (/^(?:install|i|ci|add|clean-install)$/.test(verb)) {
    const packages = args.filter((word) => !word.startsWith("-"));
    if (args.includes("-g") || args.includes("--global")) return `global ${packages.join(" ")}`;
    return packages.length === 0 ? "install" : `add ${packages.join(" ")}`;
  }
  if (verb === "run" || verb === "run-script") return `run ${tail}`;
  if (verb === "create" || verb === "init") return `create ${tail}`;
  return `run ${[verb, ...args].join(" ")}`;
}

const WINDOWS_VENV = /Scripts[\\/]+activate/i;
const isDocker = (text: string): boolean => /^(?:docker|docker-compose|podman)$/.test(wordsOf(text)[0] ?? "");

function score(units: Unit[], label: Method | null, prefer: Preference): number {
  const real = units.filter((unit) => !isState(unit.text));
  // Windows loses even to a choice that only changes the shell, such as `source venv/bin/activate`.
  if (label?.tag === "windows" || units.every((unit) => WINDOWS_VENV.test(unit.text))) return -2000;
  if (real.length === 0) return -1000;
  let total = 50;
  if (real.every((unit) => skipReason(unit.text) !== null)) total -= 60;
  const managers = real.map((unit) => managerOf(wordsOf(splitParts(unit.text).at(-1)?.text ?? ""))).filter((one) => one !== null);
  const manager = managers[0] ?? null;
  const lock = prefer.managerFor("");
  if (manager !== null) total += manager === lock ? 30 : manager === "npm" ? 15 : 0;
  const tag = label?.tag ?? "none";
  if (tag === "docker" || real.every((unit) => isDocker(unit.text))) total -= 60;
  if (tag === "local" || tag === "linux") total += 20;
  if (tag === "pip") total += 5;
  if (prefer.python !== null && (tag === prefer.python || wordsOf(real[0]?.text ?? "")[0] === prefer.python)) total += 30;
  if (tag === "mac" || tag === "otherlinux" || tag === "brew") total -= 40;
  return total;
}

/** Keeps everything that isn't an alternative, and one of those that are. */
function choose(items: Segment[], prefer: Preference): Unit[] {
  const kept: Unit[] = [];
  let group: Segment | null = null;
  for (const item of items) {
    if (item.units.length === 0) continue;
    if (group && item.or) {
      // "a, b, or c": c replaces only b.
      let count = item.units.filter((unit) => !isState(unit.text)).length;
      let from = group.units.length;
      if (group.units.every((unit) => isDocker(unit.text))) from = 0;
      else while (from > 0 && count > 0) if (!isState(group.units[--from]?.text ?? "")) count--;
      const rival = group.units.slice(from);
      if (score(item.units, item.label, prefer) > score(rival, group.label, prefer)) {
        kept.push(...group.units.slice(0, from));
        group = item;
      }
      continue;
    }
    if (group && areAlternatives(group.label, item.label)) {
      if (score(item.units, item.label, prefer) > score(group.units, group.label, prefer)) group = item;
      continue;
    }
    if (group) kept.push(...group.units);
    group = item;
  }
  if (group) kept.push(...group.units);
  return kept;
}

// ---------------------------------------------------------------- what he won't type

const PLACEHOLDER_ANYWHERE =
  /\bYOUR[_-]?[A-Z]|\byour[-_][a-z]|(?:^|[\s/'"=~])path\/to\b|\b(?:CHANGE|REPLACE)_?ME\b|(?:\b|[-_])[xX]{3,}\b|…/;
const PLACEHOLDER_ANGLE = /<[A-Za-z](?:[\w .:/|-]{0,60}[\w.])?>/;
const PLACEHOLDER_DOTS = /(?:^|[\s="'])\.\.\.(?=$|[\s"'])|[A-Za-z0-9][-_]\.\.\./;
const PLACEHOLDER_BRACKET = /(?:^|[\s/=:])(?:\[[A-Za-z][\w .-]{0,60}\]|\{[A-Za-z][\w -]{0,60}\})/;

function hasPlaceholder(text: string): boolean {
  const at = /<<-?\s{0,20}['"\\]?\w/.test(text) ? text.indexOf("\n") : -1;
  const head = at < 0 ? text : text.slice(0, at);
  if (PLACEHOLDER_ANYWHERE.test(text) || PLACEHOLDER_ANGLE.test(head) || PLACEHOLDER_DOTS.test(head)) return true;
  return PLACEHOLDER_BRACKET.test(head.replace(/'[^']*'|"[^"]*"/g, "''"));
}

/** What fetches a package and runs it. */
const RUNNER = /^(?:npx|bunx|pnpx|(?:npm|pnpm) exec|(?:pnpm|yarn) dlx|(?:npm|bun) x)(?= |$)/;

/** Null: type it. */
function skipReason(text: string): string | null {
  if (Buffer.byteLength(text) > MAX_COMMAND_BYTES) return SKIP.long;
  if (hasPlaceholder(text)) return SKIP.blank;
  for (const part of splitParts(flatten(text))) {
    let words = wordsOf(part.text);
    const runner = RUNNER.exec(words.slice(0, 2).join(" "))?.[0];
    if (runner) words = words.slice(runner.split(" ").length).filter((word) => !word.startsWith("-"));
    if (/^(?:python[\d.]*|py)$/.test(words[0] ?? "") && words[1] === "-m" && words[2] === "twine") words = words.slice(2);
    const tool = (words[0] ?? "").replace(/(?<=.)@[^@/]*$/, "");
    const said = words.slice(1).filter((word) => !word.startsWith("-"));
    const verb = said[0] ?? "";
    if (/^(?:-v|-V|--version|version|--help)$/.test(words[1] ?? "")) continue;
    if (OTHER_SYSTEM.has(tool) || /^\.\\|\.(?:exe|bat|cmd|ps1)$/i.test(tool)) return SKIP.system;
    if (WINDOWS_OPENERS.has(tool) || (tool === "start" && /^https?:/.test(verb))) return SKIP.window;
    const action = Object.hasOwn(OUTSIDE_ACTIONS, tool) ? OUTSIDE_ACTIONS[tool] : undefined;
    if (OUTSIDE_TOOLS.has(tool) || action?.test(verb) || action?.test(said.slice(0, 2).join(" "))) return SKIP.outside;
    if (OUTSIDE_TASKS.some(([name, task]) => name.test(tool) && said.some((word) => task.test(word)))) return SKIP.outside;
    if (managerOf(words) && verb === "run" && /^(?:deploy|publish|release)\b/.test(words[words.indexOf("run") + 1] ?? "")) {
      return SKIP.outside;
    }
  }
  return null;
}

// ---------------------------------------------------------------- folders, clones, joining

const STATE_WORDS = wordSet("cd export source . set unset alias umask ulimit pushd popd eval shopt deactivate");

function isStatePart(text: string): boolean {
  if (/^[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'(]*)$/.test(text)) return true;
  const words = text.split(/\s+/, 3);
  return STATE_WORDS.has(words[0] ?? "") || (/^(?:conda|mamba)$/.test(words[0] ?? "") && words[1] === "activate");
}

/** Does it only change the shell, so that it means nothing without the next command? */
const isState = (text: string): boolean => splitParts(flatten(text)).every((part) => isStatePart(part.text) && part.op !== "|");

/** The folder of a plain `cd x`, else null. */
function cdTarget(text: string): string | null {
  const found = /^cd\s+(?:--\s+)?(?:"([^"]+)"|'([^']+)'|([^\s"']+|<[^<>]+>))\/?$/.exec(text);
  const target = found?.[1] ?? found?.[2] ?? found?.[3];
  return target === undefined ? null : target.length > 1 ? target.replace(/\/$/, "") : target;
}

/** Joins two relative folders. Null: outside the repo, or unknown. */
function resolveFolder(from: string | null, to: string): string | null {
  if (from === null || /^[/~-]|[$`*?\\]/.test(to)) return null;
  const out = from === "" ? [] : from.split("/");
  for (const piece of to.split("/")) {
    if (piece === "" || piece === ".") continue;
    if (piece !== "..") out.push(piece);
    else if (out.pop() === undefined) return null;
  }
  // A README of nothing but `cd a` would build a path without an end.
  const path = out.join("/");
  return path.length > MAX_FOLDER_CHARS ? null : path;
}

function relativeFolder(from: string, to: string): string {
  const a = from === "" ? [] : from.split("/");
  const b = to === "" ? [] : to.split("/");
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/") || ".";
}

type Clone = { recursive: boolean; folder: string | null; url: string };

/** A clone of this very repo, or of a blank that stands for it. */
function ownClone(text: string, context: Context): Clone | null {
  const spaced = text.replace(/<([^<>]{0,80})>/g, (_all, inner: string) => `<${inner.replace(/\s+/g, "-")}>`);
  const words = wordsOf(spaced).map((word) => word.replace(/^["']|["']$/g, ""));
  const git = words[0] === "git" && words[1] === "clone";
  if (!git && !(words[0] === "gh" && words[1] === "repo" && words[2] === "clone")) return null;
  const rest: string[] = [];
  let recursive = false;
  for (let i = git ? 2 : 3; i < words.length; i++) {
    const word = words[i] ?? "";
    if (/^--recurs/.test(word)) recursive = true;
    if (/^(?:-b|--branch|--depth|-o|--origin|-j|--jobs|-c|--config)$/.test(word)) i++;
    else if (!word.startsWith("-")) rest.push(word);
  }
  const url = rest[0] ?? "";
  const pieces = url.replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).filter(Boolean);
  const name = (pieces.at(-1) ?? "").toLowerCase();
  const owner = (pieces.at(-2) ?? "").toLowerCase();
  const blank =
    url === "" ||
    hasPlaceholder(url) ||
    /<[^<>]*>|^(?:the-|this-)?(?:repo|repository|project)(?:[-_]?(?:url|name|link))?$/.test(name) ||
    /^(?:url|\.{3})$/.test(name);
  const same = name === context.name.toLowerCase();
  const template = /^(?:user|username|user-name|owner|org|me|yourname|yourusername)$/.test(owner) && /^(?:yourrepo|my-?repo|app)$/.test(name);
  if (!blank && !same && !template) return null;
  return { recursive, folder: rest[1] ?? null, url: name };
}

type Pending = { text: string; run: string; line: number };

/**
 * `cd target`, typed so that it ends in the same place from either of two folders. A command that
 * turns out to be a server never leaves the folder it was started from, and only the trial finds out.
 */
function moveFromEither(text: string, target: string, from: string, other: string, to: string, folders: Set<string>): string {
  const plain = (path: string): boolean => /^[\w@./-]+$/.test(path) && !path.startsWith("-");
  const there = (path: string | null): boolean => path === "" || (path !== null && folders.has(path));
  const reached = resolveFolder(other, target);
  const detour = relativeFolder(other, to);
  if (reached === to || !plain(detour)) return text;
  // Only a climb like `cd ..` succeeds outside the repo.
  if (reached === null ? !/^[./]+$/.test(target) : !there(reached)) return `{ ${text} 2>/dev/null || cd ${detour}; }`;
  // It would succeed there too, and end in the wrong place. So look first where he is.
  const sign = relativeFolder(other, from);
  if (!plain(sign) || there(resolveFolder(from, sign))) return text;
  return detour === "." ? `{ [ -d ${sign} ] || ${text}; }` : `{ [ ! -d ${sign} ] && ${text} || cd ${detour}; }`;
}

/** Drops what he already has, joins `cd` and friends to what follows, and marks what he won't type. */
function finish(units: Unit[], context: Context, prefer: Preference): Omit<FoundCommand, "id">[] {
  const folders = new Set<string>();
  for (const file of context.files) {
    for (let at = file.lastIndexOf("/"); at > 0; at = file.lastIndexOf("/", at - 1)) {
      const folder = file.slice(0, at);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  const repoNames = new Set([context.name.toLowerCase()]);
  const submodules = context.files.includes(".gitmodules");

  type Draft = Omit<FoundCommand, "id"> & { folder: string; manager: PackageManager | null; action: string };
  const drafts: Draft[] = [];
  const seen = new Set<string>();
  let pending: Pending[] = [];
  let folder: string | null = "";
  // Where he is if the commands before were servers: the folders they were started from.
  let started = "";
  let others: string[] = [];
  let justCloned = false;
  let madeFolder = false;

  /** What to type for `cd target`; null when there is nowhere to go. Moves `folder`. */
  const move = (text: string, target: string): string | null => {
    const lower = target.toLowerCase();
    const head = lower.split("/")[0] ?? "";
    const blank = hasPlaceholder(target) || /[<>{}[\]]/.test(target);
    const exists = folder !== null && folders.has(resolveFolder(folder, target) ?? "\u0000");
    if (!madeFolder) {
      if (justCloned && (repoNames.has(head) || blank || !exists) && head !== "..") {
        const inside = target.split("/").slice(1).join("/");
        if (inside === "" || !folders.has(inside)) return null;
        folder = inside;
        return `cd ${inside}`;
      }
      if (blank && !exists) return null;
      if (!exists && folder === "" && repoNames.has(lower.split("/").at(-1) ?? "")) return null;
    }
    const before = folder;
    const direct = resolveFolder(before, target);
    const fromTop = resolveFolder("", target);
    // Authors write `cd client` in every section, as if from the top. He is still in the last folder.
    if (before && fromTop && !exists && folders.has(fromTop) && /^[\w@./-]+$/.test(target)) {
      folder = fromTop;
      return `{ ${text} 2>/dev/null || cd ${relativeFolder(before, fromTop)}; }`;
    }
    folder = direct;
    const other = others.find((one) => one !== before);
    if (other === undefined || before === null || direct === null || !(exists || direct === "")) return text;
    others = [];
    return moveFromEither(text, target, before, other, direct, folders);
  };

  for (const unit of units) {
    let parts = splitParts(flatten(unit.text));
    // Work on the pretty text only when it has the same parts.
    const original = isTypographic(unit.text) ? null : parts;
    if (!original) parts = [{ text: unit.text, op: "" }];

    const left: Part[] = [];
    let cloneText: string | null = null;
    let leading = true;
    const wholeBlank = hasPlaceholder(unit.text) && !parts.some((part) => ownClone(part.text, context) || cdTarget(part.text) !== null);
    for (const [index, part] of parts.entries()) {
      const piped = parts[index - 1]?.op === "|";
      const clone = ownClone(part.text, context);
      if (clone) {
        if (clone.folder) repoNames.add(clone.folder.toLowerCase());
        if (clone.url) repoNames.add(clone.url);
        if (folder) {
          const top = relativeFolder(folder, "");
          pending.push({ text: "", run: move(`cd ${top}`, top) ?? `cd ${top}`, line: unit.line });
        }
        folder = "";
        justCloned = true;
        if (clone.recursive && submodules) {
          cloneText = part.text;
          left.push({ text: "git submodule update --init --recursive", op: part.op });
          leading = false;
        }
        continue;
      }
      const target = cdTarget(part.text);
      if (target !== null && (part.op === "&&" || part.op === "" || part.op === ";" || part.op === "\n")) {
        const run = move(part.text, target);
        justCloned = false;
        madeFolder = false;
        if (run === null) continue;
        const text = run.startsWith("{") ? part.text : run;
        if (leading) pending.push({ text, run, line: unit.line });
        else left.push(part);
        continue;
      }
      if (!piped && /^(?:exec\s+)?(?:\$SHELL|"\$SHELL"|bash|zsh|sh)(?:\s+-l)?$/.test(part.text)) continue;
      if (WINDOWS_VENV.test(part.text)) continue;
      if ((!piped && /^exit$/.test(part.text)) || (parts.length === 1 && REPLS.has(part.text))) continue;
      if (leading && !wholeBlank && isStatePart(part.text) && (part.op === "&&" || part.op === "")) {
        pending.push({ text: part.text, run: repairTypography(part.text), line: unit.line });
        continue;
      }
      leading = false;
      if (wordsOf(part.text)[0] === "mkdir") madeFolder = true;
      left.push(part);
    }
    if (left.length === 0) continue;

    const same = cloneText === null && (original === null || left.length === parts.length);
    const command = same ? unit.text : joinParts(left);
    const run = repairTypography(command);
    const shown = cloneText ? command.replace("git submodule update --init --recursive", () => cloneText ?? "") : command;
    const reason = skipReason(command);
    if (reason !== null) {
      // The folder and the variables wait for the next command he does type.
      if (!seen.has(`skip ${shown}`)) {
        seen.add(`skip ${shown}`);
        drafts.push({ text: clip(shown), run: clip(run), line: unit.line, skip: reason, folder: "", manager: null, action: "" });
      }
      continue;
    }

    const variables = pending.filter((one) => cdTarget(one.text) === null && one.text !== "").map((one) => one.text);
    const key = JSON.stringify([folder, variables, shown]);
    if (seen.has(key) || seen.has(JSON.stringify([folder, [], shown])) && variables.every((one) => /activate/.test(one))) continue;
    seen.add(key);

    const text = [...pending.map((one) => one.text).filter(Boolean), shown].join(" && ");
    const typed = [...pending.map((one) => one.run), run].join(" && ");
    const line = pending.find((one) => one.text !== "")?.line ?? unit.line;
    const tooLong = Buffer.byteLength(typed) > MAX_COMMAND_BYTES;
    const words = left.map((part) => wordsOf(part.text));
    const managers = new Set(words.map(managerOf));
    const manager = managers.size === 1 ? (managers.values().next().value ?? null) : null;
    drafts.push({
      text: clip(text),
      run: clip(typed),
      line,
      skip: tooLong ? SKIP.long : null,
      folder: folder ?? "?",
      manager,
      action: manager ? JSON.stringify([folder, ...words.map(managerAction)]) : "",
    });
    if (tooLong) continue;
    if (folder !== null && folder !== started) {
      others = [...new Set(["", started, ...others])].filter((one) => one !== folder);
      started = folder;
    }
    pending = [];
    justCloned = false;
  }

  // npm, yarn, pnpm or bun: one of them does each job.
  const groups = new Map<string, Set<PackageManager>>();
  for (const { action, manager } of drafts) {
    if (manager) groups.set(action, (groups.get(action) ?? new Set<PackageManager>()).add(manager));
  }
  const dropped: Draft[] = [];
  const result = drafts.filter((draft) => {
    const rivals = draft.manager ? groups.get(draft.action) : undefined;
    if (!rivals || rivals.size < 2) return true;
    const lock = prefer.managerFor(draft.folder);
    const order: PackageManager[] = [...(lock ? [lock] : []), "npm", "pnpm", "yarn", "bun"];
    const keep = order.find((one) => rivals.has(one)) === draft.manager;
    if (!keep) dropped.push(draft);
    return keep;
  });
  // The one that went may have carried the `cd`.
  for (const gone of dropped) {
    if (!/^(?:\{|cd) /.test(gone.run)) continue;
    const heir = result.find((draft) => draft.action === gone.action && draft.manager !== null);
    if (!heir || drafts.indexOf(heir) < drafts.indexOf(gone) || heir.run.includes("cd ")) continue;
    const at = gone.run.lastIndexOf(" && ");
    const textAt = gone.text.lastIndexOf(" && ");
    if (at < 0 || textAt < 0) continue;
    heir.run = `${gone.run.slice(0, at)} && ${heir.run}`;
    heir.text = `${gone.text.slice(0, textAt)} && ${heir.text}`;
  }
  return result.map(({ text, run, line, skip }) => ({ text, run, line, skip }));
}

/** At most 2000 bytes, never half a character. */
function clip(text: string): string {
  if (Buffer.byteLength(text) <= MAX_COMMAND_BYTES) return text;
  return Buffer.from(text).subarray(0, MAX_COMMAND_BYTES).toString("utf8").replace(/\uFFFD+$/, "");
}

// ---------------------------------------------------------------- signs of care

const BADGE = /shields\.io|badge|badgen|codecov|travis-ci|circleci|coveralls|workflows\/|\/button|contrib\.rocks|star-history|opencollective|logo|banner|icon/i;
const PICTURE = /!\[[^\][]{0,300}\]\([^()]{0,500}\)|!\[[^\][]{0,300}\]\[[^\][]{0,100}\]|<img\b[^<>]{0,600}>/gi;
const FILM = /<video\b|\.(?:mp4|webm|gif)\b|github\.com\/user-attachments\/assets\/|asciinema\.org\/a\/|youtu\.be\/|youtube\.com\/watch/i;
const ADDRESS = /(?:^|[^/\w@.])(?:https?:\/\/)(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])|(?:^|[^/\w@.])(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5}|\bport:? \d{2,5}\b/i;
const PROMISE =
  /\byou(?: should|'ll| will| can)(?: now)? see\b|\bopens? (?:in|at|on|up|your|a|the)\b|\bthen visit\b|\bvisit https?:|\b(?:will|should) (?:print|output|show|display|open)\b|\b(?:prints|outputs)\b|\b(?:expected|example|sample) output\b/i;
const OUTPUT_LEAD = /\b(?:output|prints?|results?|see|returns?|looks? like|shows?|get)\b/i;

const NEED_WORDS =
  /\byou(?:'ll| will)? (?:also )?(?:need|must have)\b|\brequires?:? (?!no\b|nothing\b|zero\b)\S|\bpre-?requisites?\b|\bmake sure (?:that )?you have\b|\bneeds? to be installed\b|\bmust be installed\b|\bneeds? (?:node|python|docker|go|rust|java|ruby)\b/i;
const NEED_VERSION =
  /\b(?:node(?:\.?js)?|python|go|golang|rust|ruby|java|jdk|php|deno|bun|npm|pnpm|yarn|docker|postgres(?:ql)?|mysql|redis|gcc|cmake|\.net|xcode|elixir|swift|kotlin)\b ?(?:\(?(?:v|version|>=?|≥|\^|~) ?){0,2}\d/i;
const NEED_DOCKER = /\bdocker (?:desktop|installed|running|is required)\b|\b(?:install|have|needs?|requires?) docker\b/i;

const NOT_YET = /\b(?:not|never|until|till|once|when|after|before|if|while|soon|will be|almost|nearly)\b|n't\b/i;
const FINISHED_PHRASE =
  /\bno longer (?:being |actively )?(?:maintained|developed|supported)\b|\bfeature[- ]complete\b|\bmaintenance[- ]mode\b|\b(?:project )?status:? (?:finished|archived|complete|completed|done)\b|\bunmaintained\b/i;

function looksFinished(sentence: string, name: string): boolean {
  if (NOT_YET.test(sentence.replace(/\bno longer\b/gi, ""))) return false;
  if (FINISHED_PHRASE.test(sentence)) return true;
  if (/^(?:archived|finished)$/i.test(sentence.trim())) return true;
  const claim = /^(.{0,120}?)\b(?:is|are|has been|was)(?: now| considered| officially)? (?:finished|archived|deprecated|abandoned|complete|done)\b/i.exec(sentence);
  if (!claim) return false;
  const subject = (claim[1] ?? "").trim().toLowerCase();
  if (subject === "it" || subject === "this") return true;
  if (name !== "" && subject.endsWith(name.toLowerCase())) return true;
  return /\b(?:this|the) (?:\w+ )?(?:project|repo|repository|library|package|tool|app|game|plugin|extension)$/.test(subject);
}

function readSigns(doc: Document, output: boolean, hasCommands: boolean, name: string): ReadmeSigns {
  let what = 0;
  let counted = 0;
  let saysNeeds = false;
  let saysResult = output;
  let saysFinished = false;
  let paragraph = "";

  const readParagraph = (): void => {
    if (paragraph === "") return;
    for (const sentence of paragraph.slice(0, 20000).split(/[.!?](?:\s|$)/)) {
      if (looksFinished(sentence.slice(0, 500), name)) saysFinished = true;
    }
    paragraph = "";
  };

  for (const entry of doc.prose) {
    const { raw, clean, heading } = entry;
    const section = doc.sections[entry.section];
    counted++;
    if (counted <= 15 && !heading && section?.cls === "neutral" && !/^(?:\||\d{1,9}[.)] )/.test(raw)) {
      const links = raw.replace(PICTURE, "").replace(/\[[^\][]{0,300}\]\([^()]{0,500}\)/g, "");
      const isLinks = links !== raw && cleanInline(links).replace(/[^\p{L}]/gu, "").length < 10;
      if (!isLinks) {
        const words = clean.replace(/https?:\/\/\S+/g, "").replace(/\[![A-Z]+\]/g, "").trim();
        const wide = words.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0;
        what += words.length + wide;
      }
    }
    if (heading) {
      readParagraph();
      if (NEEDS_TITLE.test(clean.toLowerCase())) saysNeeds = true;
      if (/^(?:archived|finished|unmaintained|deprecated)$/i.test(clean)) saysFinished = true;
    } else {
      // A list item is a paragraph of its own; wrapped lines belong together.
      if (entry.inQuoteOrList) readParagraph();
      paragraph += ` ${clean}`;
    }
    const plain = clean.replace(/’/g, "'");
    if (NEED_WORDS.test(plain) || NEED_VERSION.test(plain) || NEED_DOCKER.test(plain)) saysNeeds = true;
    if (heading) continue;
    if (ADDRESS.test(clean) || ADDRESS.test(raw) || PROMISE.test(plain) || FILM.test(raw)) saysResult = true;
    for (const picture of raw.match(PICTURE) ?? []) if (!BADGE.test(picture)) saysResult = true;
  }
  readParagraph();

  for (const block of doc.blocks) {
    if (doc.sections[block.section]?.cls === "leave") continue;
    const lang = block.lang ?? "";
    const lead = block.lead.at(-1) ?? "";
    if ((lang === "" || OUTPUT_LANGS.has(lang)) && OUTPUT_LEAD.test(lead) && !block.lines.some((line) => /[├└]/.test(line.text))) {
      if (lang !== "" || !startsKnown(block.lines[0]?.text.trim() ?? "", new Set())) saysResult = true;
    }
    if (SHELL_LANGS.has(lang) && block.lines.some((line) => /https?:\/\/(?:localhost|127\.0\.0\.1)/.test(line.text))) saysResult = true;
  }
  return { saysWhat: what >= 30, hasCommands, saysNeeds, saysResult, saysFinished };
}

// ---------------------------------------------------------------- all together

type ReadBlock = { block: Block; units: Unit[]; label: Method | null; or: boolean };

const chainOf = (doc: Document, section: number): Section[] => {
  const chain: Section[] = [];
  for (let at = section; at > 0; at = doc.sections[at]?.parent ?? 0) {
    const one = doc.sections[at];
    if (!one) break;
    chain.push(one);
  }
  return chain;
};

/** Picks one of "### npm / ### yarn", "### Docker / ### Locally", "Option A / Option B". */
function losingSections(doc: Document, blocks: ReadBlock[], prefer: Preference): Set<Section> {
  const within = new Map<Section, Unit[]>();
  for (const { block, units } of blocks) {
    for (const section of chainOf(doc, block.section)) {
      if (section.method) within.set(section, [...(within.get(section) ?? []), ...units]);
    }
  }
  const groups = new Map<string, Section[]>();
  for (const section of within.keys()) {
    const key = `${section.parent} ${section.method?.verb ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), section]);
  }
  const losers = new Set<Section>();
  for (const group of groups.values()) {
    let best = group[0];
    if (!best) continue;
    for (const section of group.slice(1)) {
      if (!areAlternatives(best.method, section.method)) continue;
      const better = score(within.get(section) ?? [], section.method, prefer) > score(within.get(best) ?? [], best.method, prefer);
      losers.add(better ? best : section);
      if (better) best = section;
    }
  }
  return losers;
}

function commandsFrom(doc: Document, blocks: Block[], context: Context, prefer: Preference): Omit<FoundCommand, "id">[] {
  let read: ReadBlock[] = blocks.map((block) => {
    const last = block.lead.at(-1) ?? "";
    const or = block.follows && (block.lead.some((line) => OR_CUE.test(line)) || OR_AT_END.test(last));
    return { block, units: readBlock(block, prefer, context.name).units, label: methodOf(last), or };
  });
  read = read.filter((one) => one.units.length > 0);

  const losers = losingSections(doc, read, prefer);
  read = read.filter((one) => !chainOf(doc, one.block.section).some((section) => losers.has(section)));

  const tagged = (one: ReadBlock, tag: Tag): boolean =>
    one.label?.tag === tag || chainOf(doc, one.block.section).some((section) => section.method?.tag === tag);
  const isAside = (one: ReadBlock): boolean => tagged(one, "docker") || tagged(one, "windows");
  const main = read.filter((one) => !isAside(one) && !doc.sections[one.block.section]?.needs);
  const mainWorks = main.some((one) =>
    one.units.some((unit) => !isState(unit.text) && !ownClone(unit.text, context) && skipReason(unit.text) === null),
  );
  if (mainWorks) read = read.filter((one) => !isAside(one));

  const units: Unit[] = [];
  for (let at = 0; at < read.length; ) {
    const section = read[at]?.block.section;
    const items: Segment[] = [];
    for (; at < read.length && read[at]?.block.section === section; at++) {
      const one = read[at];
      if (one) items.push({ units: one.units, label: one.label, or: one.or && items.length > 0 });
    }
    units.push(...choose(items, prefer));
  }
  return finish(units, context, prefer);
}

/** Blocks in the sections somebody new would follow. */
function relevantBlocks(doc: Document, blocks: Block[], context: Context, prefer: Preference): Block[] {
  // A list of needs, or a clone alone, doesn't get anybody started: the setup is still to come.
  const typed = new Map<number, Unit[]>();
  for (const block of blocks) {
    const section = doc.sections[block.section];
    if (section?.cls !== "run" || section.needs) continue;
    typed.set(block.section, [...(typed.get(block.section) ?? []), ...readBlock(block, prefer, context.name).units]);
  }
  const onlyFetches = (units: Unit[]): boolean =>
    units.length > 0 &&
    units.every((unit) => splitParts(flatten(unit.text)).every((part) => ownClone(part.text, context) || cdTarget(part.text) !== null));
  const firstRun = doc.sections.findIndex(
    (section, index) => section.cls === "run" && !section.needs && !onlyFetches(typed.get(index) ?? []),
  );
  return blocks.filter((block) => {
    const cls = doc.sections[block.section]?.cls ?? "neutral";
    return cls === "run" || (cls === "neutral" && (firstRun < 0 || block.section < firstRun));
  });
}

/** For READMEs without any code block: `npm start` in a sentence of a setup section. */
function inlineUnits(doc: Document): Unit[] {
  const hasRun = doc.sections.some((section) => section.cls === "run");
  const units: Unit[] = [];
  for (const entry of doc.prose) {
    const section = doc.sections[entry.section];
    if (entry.heading || section?.needs || section?.cls === "leave") continue;
    if (section?.cls !== "run" && hasRun) continue;
    for (const span of entry.raw.matchAll(/`([^`]{2,300})`/g)) {
      const text = (span[1] ?? "").trim().replace(/^\$ +/, "");
      const words = wordsOf(text);
      if (!startsKnown(text, new Set()) || (words.length < 2 && !/^\.\//.test(text))) continue;
      if (/^v?\d/.test(words[1] ?? "") || /^[>=~^]/.test(words[1] ?? "")) continue;
      const before = entry.raw.slice(Math.max(0, span.index - 30), span.index);
      if (/\b(?:don't|do not|never|instead of|rather than|like|such as)\s+(?:\w+\s+)?$/i.test(before.replace(/’/g, "'"))) continue;
      units.push({ text, line: entry.no });
      if (units.length >= 50) return units;
    }
  }
  return units;
}

export function parseReadme(text: string, context: Context): ReadmeReading {
  const doc = readDocument(text);
  const prefer = preferenceFrom(context.files);

  let commands: Omit<FoundCommand, "id">[] = [];
  let hasCommands = false;
  for (const indented of [false, true]) {
    if (commands.length > 0) break;
    const blocks = doc.blocks.filter((block) => (block.lang === null) === indented);
    commands = commandsFrom(doc, relevantBlocks(doc, blocks, context, prefer), context, prefer);
    let tries = 0;
    for (const block of blocks) {
      if (commands.length > 0 || tries >= 20) break;
      if (chainOf(doc, block.section).some((section) => section.own !== "neutral" && NEVER_TITLE.test(section.title.toLowerCase()))) continue;
      if (readBlock(block, prefer, context.name).units.length === 0) continue;
      tries++;
      commands = commandsFrom(doc, [block], context, prefer);
    }
    hasCommands = commands.length > 0;
  }
  if (commands.length === 0) {
    commands = finish(inlineUnits(doc), context, prefer);
  }

  const output = doc.blocks.some(
    (block) => doc.sections[block.section]?.cls !== "leave" && readBlock(block, prefer, context.name).output,
  );
  return {
    commands: commands.slice(0, MAX_COMMANDS).map((command, index) => ({ id: `s${index + 1}`, ...command })),
    more: commands.slice(MAX_COMMANDS).filter((command) => command.skip === null).length,
    signs: readSigns(doc, output, hasCommands, context.name),
  };
}
