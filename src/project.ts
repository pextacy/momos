// What kind of project is this, and what does its README promise? Pure: file names, README and
// recorded steps in, findings out. No model and no network, so the same repo gets the same marks.
// Every check returns null when it doesn't apply or can't be judged: then another one takes its place.

import type { Mark, ProjectKind, ProjectView, RepoFacts, Step } from "./types.ts";

type Look = {
  facts: RepoFacts;
  steps: Step[];
  text: string;
  /** The README without code blocks and tags. */
  prose: string;
  files: string[];
  has(pattern: RegExp): boolean;
};
type Check = (look: Look) => Mark | null;

const POINTS = 5;
const SAFE_PATH = /^[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)*\/?$/;
const README_LINES = 5000;
/** More than any honest README has. The rest is not looked at, so no text can keep him busy. */
const README_LENGTH = 100_000;

// ---------------------------------------------------------------- what it is

/** A repo that is one action, not one that merely uses some. */
const ACTION = /^action\.ya?ml$/;

const KINDS: { kind: ProjectKind; label: string; files?: RegExp; prose?: RegExp }[] = [
  { kind: "chain", label: "a Solana program", files: /(^|\/)Anchor\.toml$/ },
  { kind: "chain", label: "a smart contract", files: /(^|\/)(foundry\.toml|hardhat\.config\.[cm]?[jt]s|truffle-config\.js|Move\.toml)$|(^|\/)contracts\/.*\.sol$/ },
  { kind: "game", label: "a game", files: /(^|\/)(project\.godot|ProjectSettings\/ProjectVersion\.txt|default\.project\.json)$|\.(uproject|rbxlx?|love)$/ },
  { kind: "action", label: "a GitHub Action", files: ACTION },
  { kind: "desktop", label: "a desktop app", files: /(^|\/)(tauri\.conf\.json5?|electron-builder\.(ya?ml|json5?)|electron\.vite\.config\.[cm]?[jt]s|forge\.config\.[cm]?[jt]s)$/ },
  { kind: "mcp", label: "an MCP server", prose: /\bMCP server\b|\bModel Context Protocol\b[\w ()-]{0,20}\bserver\b/i },
  { kind: "editor", label: "an editor extension", files: /(^|\/)\.vscodeignore$/, prose: /\b(VS ?Code|Visual Studio Code|Neovim|Vim|JetBrains|Emacs|Zed) (extension|plugin)\b/i },
  { kind: "list", label: "a list of links", prose: /\b(awesome|curated) (list|collection)\b/i },
  { kind: "template", label: "a template", prose: /\b(starter (kit|template|project)|boilerplate|(project|repo(sitory)?|app) template|template (for|to start))\b/i },
  { kind: "bot", label: "a chat bot", prose: /\b(discord|slack|telegram|whatsapp|matrix) bot\b/i },
  { kind: "extension", label: "a browser extension", prose: /\b(browser|chrome|firefox) (extension|add-on)\b/i },
  { kind: "web", label: "a web page", prose: /\b(?:a|one|single|this)\b[\w ,-]{0,30} web ?(?:page|site)\b/i },
  { kind: "mobile", label: "a mobile app", files: /(^|\/)(pubspec\.yaml|AndroidManifest\.xml|Podfile)$|\.xcodeproj\// },
  { kind: "model", label: "a machine learning project", files: /\.(ipynb|safetensors|onnx|pt|ckpt)$|(^|\/)train[\w-]*\.py$/ },
  { kind: "web", label: "a web app", files: /(^|\/)(next|vite|nuxt|svelte|astro|remix|angular|gatsby)[\w.-]*\.(config\.)?(m?[jt]s|json)$/ },
  { kind: "game", label: "a game", prose: /\b(is|a|an|this) [\w -]{0,40}\bgame\b/i },
  { kind: "cli", label: "a command line tool", files: /^(cmd\/|bin\/|src\/cli\b|cli\/)/, prose: /\b(command[- ]line (tool|utility|program|app)|CLI (tool|for)|terminal (tool|app))\b/i },
  { kind: "service", label: "a server", prose: /\b(REST|GraphQL|HTTP) API\b|\b(web|API) server\b|\bbackend\b/i },
  { kind: "library", label: "a library", prose: /\b(library|package|SDK|framework|module|plugin|bindings|wrapper) (for|that|to|which)\b/i },
  { kind: "infra", label: "an infrastructure setup", files: /\.tf$|(^|\/)(Chart\.yaml|kustomization\.ya?ml|Pulumi\.ya?ml)$/ },
  { kind: "web", label: "a web page", files: /^(public\/|web\/|src\/)?index\.html$/ },
];

const STACK: [RegExp, string][] = [
  [/(^|\/)Anchor\.toml$/, "Anchor"], [/(^|\/)(contracts|src)\/.*\.sol$/, "Solidity"], [/(^|\/)Cargo\.toml$/, "Rust"], [/(^|\/)go\.mod$/, "Go"],
  [/(^|\/)(pyproject\.toml|requirements\.txt|setup\.py)$/, "Python"], [/(^|\/)Gemfile$/, "Ruby"], [/(^|\/)composer\.json$/, "PHP"],
  [/(^|\/)next\.config\./, "Next.js"], [/(^|\/)vite\.config\./, "Vite"], [/(^|\/)svelte\.config\./, "Svelte"],
  [/(^|\/)pubspec\.yaml$/, "Flutter"], [/(^|\/)project\.godot$/, "Godot"], [/\.ipynb$/, "Jupyter"],
  [/(^|\/)(pom\.xml|build\.gradle)$/, "Java"], [/(^|\/)build\.gradle\.kts$|\.kt$/, "Kotlin"], [/(^|\/)Package\.swift$|\.swift$/, "Swift"],
  [/\.(cs|fs)proj$/, ".NET"], [/(^|\/)mix\.exs$/, "Elixir"], [/(^|\/)build\.zig$/, "Zig"], [/(^|\/)CMakeLists\.txt$/, "CMake"],
  [/(^|\/)tauri\.conf\.json5?$/, "Tauri"], [/(^|\/)(electron-builder|electron\.vite\.config)\./, "Electron"],
  [/(^|\/)nuxt\.config\./, "Nuxt"], [/(^|\/)astro\.config\./, "Astro"], [/(^|\/)deno\.jsonc?$/, "Deno"], [/(^|\/)bun\.lockb?$/, "Bun"],
  [/\.tf$/, "Terraform"], [/\.tsx?$/, "TypeScript"], [/(^|\/)(Dockerfile|(docker-)?compose\.ya?ml)$/, "Docker"],
];

const ownFile = (path: string): boolean => !/(^|\/)(node_modules|vendor|\.venv|venv|site-packages|third_party)\//.test(path);

function lookAt(facts: RepoFacts, steps: Step[]): Look {
  const text = (facts.readme?.text ?? "").slice(0, README_LENGTH);
  const files = facts.files.filter(ownFile);
  return { facts, steps, text, prose: plain(text), files, has: (pattern) => files.some((path) => pattern.test(path)) };
}

/** Prose lines only: no code blocks, tags, badges, tables or link targets. */
function plain(text: string): string {
  let fence = false;
  const lines: string[] = [];
  for (const raw of text.split("\n", README_LINES)) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence || /^\s*\|/.test(raw)) continue;
    lines.push(
      raw.slice(0, 2000)
        .replace(/!\[[^\]]{0,300}\]\([^)]{0,1000}\)/g, "")
        .replace(/\[([^\]]{0,300})\]\([^)]{0,1000}\)/g, "$1")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^<>]{0,1000}>/g, "")
        .replace(/\*+|_{2,}|`/g, ""),
    );
  }
  return lines.join("\n");
}

/** The README's own first sentence about itself. Untrusted, one line, at most 180 characters. */
function aboutOf(prose: string, name: string): string | null {
  const lines = prose.split("\n", 120).map((raw) => raw.replace(/^\s*>\s?/, "").replace(/\p{Cc}/gu, " ").trim());
  for (const [at, first] of lines.entries()) {
    // A paragraph may be wrapped over several lines.
    const rest = lines.slice(at + 1, at + 6);
    const end = rest.findIndex((next) => next === "" || /^(#|[-+*] |\d+\. )/.test(next));
    const line = /[.!?]$/.test(first) ? first : [first, ...rest.slice(0, end < 0 ? 5 : end)].join(" ").trim();
    if (/^(#|\W?\(|[-+*] |\d+\. |---|===)/.test(line) || line.includes("·") || line.split(/\s+/).length < 4) continue;
    const sentence = (/^.{12,}?[.!?](?=\s|$)/.exec(line)?.[0] ?? line).trim();
    if (sentence.toLowerCase() === name.toLowerCase()) continue;
    return sentence.length <= 180 ? sentence : `${sentence.slice(0, 177).replace(/\s+\S*$/, "")}...`;
  }
  return null;
}

export function understand(facts: RepoFacts, steps: Step[] = []): ProjectView {
  const look = lookAt(facts, steps);
  const intro = look.prose.slice(0, 1500) + " " + (facts.description ?? "");
  const found = KINDS.find(({ files, prose }) => (files !== undefined && look.has(files)) || (prose !== undefined && prose.test(intro)));
  // Nothing in the repo says it, but something answered when he started it.
  const answered = steps.some((step) => step.port !== null);
  const kind: ProjectKind = found?.kind ?? (answered ? "web" : "other");
  let label = found?.label ?? (answered ? "a web app" : "a project");
  const web = KINDS.find((each) => each.label === "a web app")?.files;
  if (kind === "chain" && web && look.has(web)) label += " with a web app";
  const stack = STACK.filter(([pattern]) => look.has(pattern)).map(([, name]) => name).slice(0, 5);
  return { kind, label, about: aboutOf(look.prose, facts.name), stack };
}

// ---------------------------------------------------------------- promises, whatever the kind

const yes = (id: string, reason: string): Mark => ({ id, got: POINTS, max: POINTS, reason, advice: null });
const no = (id: string, reason: string, advice: string): Mark => ({ id, got: 0, max: POINTS, reason, advice });
const oneLine = (command: string): string => command.replace(/[`\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

/** The README prints results next to a command that he typed: did it print the same? */
const numbers: Check = ({ text, steps }) => {
  const lines = text.split("\n", README_LINES);
  for (const step of steps) {
    if ((step.state !== "works" && step.state !== "repaired") || step.port !== null || step.output === "") continue;
    const command = step.command.trim();
    if (command.length < 4) continue;
    const promised = new Set<string>();
    lines.forEach((line, at) => {
      if (!line.includes(`\`${command}\``)) return;
      // The table or block that follows, up to the next heading.
      for (const next of lines.slice(at, at + 25)) {
        if (/^#{1,6}\s/.test(next)) break;
        for (const [value] of next.matchAll(/(?<![\w.,$/-])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w,/-])|(?<![\w.,$/-])\d{2,}\.\d+(?![\w.,/%-])/g)) promised.add(value);
      }
    });
    if (promised.size < 3) continue;
    const printed = step.output.replace(/(?<=\d),(?=\d{3})/g, "");
    const kept = [...promised].filter((value) => printed.includes(value.replaceAll(",", "")));
    const share = kept.length / promised.size;
    if (share >= 0.7) return yes("numbers", `The README promises numbers, and \`${oneLine(command)}\` printed ${kept.length} of ${promised.size}, ${kept[0]} among them.`);
    // Only the end of a long output is kept, so what isn't there proves nothing.
    if (step.output.length > 3500 || kept.length === 0) continue;
    return no("numbers", `The README promises ${promised.size} numbers for \`${oneLine(command)}\`, and it printed only ${kept.length} of them.`, "Run the command again and paste what it prints today.");
  }
  return null;
};

/** "Open localhost:3000": did anything answer there? */
const address: Check = ({ text, steps }) => {
  const ports = new Set([...text.matchAll(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/g)].map((match) => Number(match[1])));
  const open = steps.filter((step) => step.port !== null).map((step) => step.port as number);
  if (open.length === 0) return null; // a server that never came up has cost its points already
  const right = open.find((port) => ports.has(port));
  if (right !== undefined) return yes("address", `The README says port ${right}, and port ${right} is where it answers.`);
  if (ports.size === 0) return no("address", `It answers on port ${open[0]}, and the README never says where to look.`, `Write the address into the README: http://localhost:${open[0]}.`);
  return no("address", `The README sends me to port ${[...ports][0]}, and it answers on port ${open[0]}.`, "Put the right port into the README.");
};

const GENERATED = /(^|\/)(dist|build|out|target|node_modules|\.next|coverage|data|logs?|tmp|uploads|cache|\.env[\w.]*|venv|\.venv)(\/|$)/i;

/** Paths of this repo that the README names: are they there? */
const map: Check = ({ text, files, facts }) => {
  const folders = new Set<string>();
  for (const file of files) {
    for (let at = file.lastIndexOf("/"); at > 0; at = file.lastIndexOf("/", at - 1)) {
      const folder = file.slice(0, at);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  const top = new Set([...folders].filter((folder) => !folder.includes("/")));
  const named = new Set<string>();
  const add = (word: string) => {
    const path = word.replace(/^\.\//, "").replace(/\/$/, "");
    if (path.includes("/") && SAFE_PATH.test(path) && !path.includes("..") && !GENERATED.test(path) && top.has(path.split("/")[0] ?? "")) named.add(path);
  };
  for (const match of text.matchAll(/`([^`\s]{3,120})`/g)) add(match[1] ?? "");
  for (const line of text.split("\n", README_LINES)) {
    const first = /^([\w.@-]+(?:\/[\w.@-]+)+\/?)\s{2,}\S/.exec(line)?.[1];
    if (first) add(first);
  }
  if (named.size < 2) return null;
  const known = new Set(files);
  const gone = [...named].filter((path) => !known.has(path) && !folders.has(path));
  if (gone.length === 0) return yes("map", `The README names ${named.size} places in the repo, and all of them exist.`);
  if (facts.filesTruncated) return null;
  return no("map", `The README sends me to ${gone[0]}, and there is no such place.`, `Correct ${gone.length === 1 ? "that path" : "those paths"} in the README.`);
};

// ---------------------------------------------------------------- what counts for its kind

const PICTURE = /!\[[^\][]{0,300}\]\((?![^()]{0,500}(?:badge|shields\.io))[^()]{1,1000}\)|<(?:img|video)\b(?![^<>]{0,1000}(?:badge|shields\.io|logo))[^<>]{0,1000}>|\.(?:gif|mp4)\b|youtu\.?be/i;
const LIVE = /\[[^\][]{0,100}\b(?:live|demo|try it|play|website|app)\b[^\][]{0,100}\]\(https?:|>[^<>]{0,100}\b(?:live|demo|play)\b[^<>]{0,100}<\/a>|https?:\/\/[\w.-]{1,100}\.(?:vercel\.app|netlify\.app|github\.io|fly\.dev|pages\.dev|onrender\.com|itch\.io)/i;

function says(id: string, pattern: RegExp, reason: string, missing: string, advice: string, where: "text" | "prose" = "text"): Check {
  return (look) => (pattern.test(look[where]) ? yes(id, reason) : no(id, missing, advice));
}

const seen = (thing: string): Check => ({ text }) => {
  if (LIVE.test(text)) return yes("seen", "There is a link where it can be tried without installing it.");
  if (PICTURE.test(text)) return yes("seen", "The README shows it in a picture.");
  return no("seen", `${thing}, and the README shows neither a picture nor a link to try.`, "Add one screenshot, or a link to a running copy.");
};

const deployed: Check = ({ text }) =>
  /\b(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{43,44})\b/.test(text)
    ? yes("deployed", "The address of the deployed program is in the README, so anyone can look it up.")
    : no("deployed", "It lives on a chain, and the README doesn't say at which address.", "Add the program's address and its network to the README.");

const network = says("network", /\b(devnet|testnet|mainnet|sepolia|holesky|localnet|anvil)\b/i,
  "It says which network it runs on.", "It never says which network it is on, so I can't tell if real money is involved.", "Say whether this is a test network or real money.");

/** Indonesian, and certificates: the same names, and nothing secret in them. */
const NO_KEY = /(^|\/)(?:locales?|i18n|langs?|translations|messages)\/(?:.*\/)?id\.json$|(^|\/)(?:ca|cert|chain|fullchain|[^/]*public[^/]*)\.pem$/i;

const keys: Check = ({ files }) => {
  const key = files.find((path) => (/(^|\/)(id|deployer|wallet|authority|keypair|[\w-]+-keypair)\.json$/.test(path) || /\.pem$/.test(path)) && !NO_KEY.test(path));
  return key && SAFE_PATH.test(key)
    ? no("keys", `${key} looks like a private key, and it is public now.`, "Make a new key, move the funds, and take this one out of git.")
    : yes("keys", "No wallet key is lying in the repo.");
};

const ranTests: Check = ({ steps, files }) => {
  const ran = steps.find((step) => /\b(test|vitest|pytest|jest)\b/.test(step.command) && (step.state === "works" || step.state === "repaired"));
  if (!ran) return null;
  const count = /(?:Tests?:?\s+|^)(\d{1,6}) (?:passed|passing)/im.exec(ran.output)?.[1];
  return files.length === 0 ? null : yes("proof", count ? `I ran its tests myself: ${count} passed.` : `I ran \`${oneLine(ran.command)}\` myself, and it passed.`);
};

const usage = says("usage", /```[\w-]*\n[^`]{0,4000}?(?:\bimport\b|\brequire\(|\buse \w+::|\bfrom \w[\w.]* import\b|#include)/,
  "It shows how to use it in code.", "It is a library, and the README has no line of code that uses it.", "Add the smallest example that does something useful.");
const install = says("install", /\b(?:npm (?:i|install|add)|pnpm add|yarn add|bun add|pip install|cargo add|go get|gem install|composer require)\s+(?!-r\b|--?\w+\s*$)[@\w]/m,
  "It says how to add it to another project.", "It doesn't say how to add it to another project.", "Add the one line that installs it as a dependency.");
const options = says("options", /(?:^|\s|`)--?[a-z][\w-]+/m,
  "The README shows its options.", "It is a command line tool, and the README names no option.", "Paste the output of --help into the README.");
const sample = says("sample", /```(?:text|console|output|sh-session)?\n[^`\n]{1,300}\n[^`\n]{1,300}\n|^\$ .{1,300}\n(?!\$|```).+/m,
  "It shows a call and what comes back.", "It never shows what a call prints.", "Show one call and what it prints.");
const endpoints = says("endpoints", /\b(?:GET|POST|PUT|DELETE|PATCH)\s+\/|`\/[\w/:-]+`|\bcommands?\b/,
  "It lists what the server answers to.", "It is a server, and the README names nothing I could ask it.", "List the routes or commands, with one example.");
const controls = says("controls", /\b(controls?|WASD|arrow keys|space ?bar|left click|click|tap|swipe|touch|drag|joystick|gamepad)\b/i,
  "It explains the controls.", "It is a game, and the README doesn't say how to play it.", "Add the controls to the README.");
const data = says("data", /\b(datasets?|training data|kaggle|hugging ?face|corpus)\b/i,
  "It says where the data comes from.", "It learns from data, and the README doesn't say which.", "Say where the data comes from, and how to get it.");
const measured = says("measured", /\b(accuracy|f1|loss|bleu|rouge|auc|rmse|mAP|perplexity|benchmark|precision|recall)\b/i,
  "It gives a figure for how good the model is.", "It never says how good the model is.", "Add one honest figure, and how it was measured.");
const platform = says("platform", /\b(iOS|Android|simulator|emulator|Xcode|Expo Go|APK|TestFlight)\b/,
  "It says which phones it is for.", "It is a mobile app, and the README doesn't say for which phones.", "Name the platforms, and how to start it in a simulator.");
const load = says("load", /\b(load unpacked|chrome:\/\/extensions|about:debugging|web store|add-ons)\b/i,
  "It says how to load it into the browser.", "It is an extension, and the README doesn't say how to load it.", "Describe how to load it: chrome://extensions, then Load unpacked.");
const systems = says("systems", /\b(macOS|Windows|Linux)\b/,
  "It says which systems it runs on.", "It is a desktop app, and the README doesn't say for which systems.", "Name the systems it runs on, and where to download it.");
const invite = says("invite", /\b(invite|bot token|BotFather|developer portal|slash commands?|bot[_ -]?token|permissions?|scopes?)\b/i,
  "It says how to get the bot into a chat.", "It is a bot, and the README doesn't say how to get it into a chat.", "Say where the token comes from, and how to invite the bot.");
const talk = says("talk", /(?:^|[\s`"'])[/!][a-z][\w-]{1,30}\b/m,
  "It lists what I can say to it.", "It never says what I can say to it.", "List its commands, with one example.");
const contents = says("contents", /\]\(#[^)\s]{1,200}\)/,
  "It has a table of contents.", "It is a long list without a table of contents.", "Link the sections at the top.");
const rulesFor = says("rules", /\bcontribut\w*|\bpull requests?\b|\bsuggest\w*\b/i,
  "It says how to get something onto the list.", "It doesn't say how to get something onto the list.", "Say in two lines what belongs here, and how to propose it.");
/** Marks of a list: links that aren't written as links can't be followed. */
const linked: Check = ({ text }) => {
  const count = (text.match(/\]\(https?:\/\//g) ?? []).length;
  return count >= 10
    ? yes("linked", `It has ${count} links to follow.`)
    : no("linked", `It is a list of links, and it has ${count === 0 ? "none" : `only ${count}`}.`, "Write the entries as links.");
};
const rename = says("rename", /\buse this template\b|\bdegit\b|\bcreate-[\w-]+|\bcookiecutter\b|\bcopier\b|\b(rename|replace|change|customi[sz]e|edit)\b/i,
  "It says what to change after copying it.", "It is a template, and the README doesn't say what to change first.", "List what has to be renamed after copying it.");
const inside = says("inside", /```[\w-]*\n[^`]{0,2000}[├└]|^#{1,4} .{0,40}\b(structure|what'?s (inside|included)|features|layout)\b/im,
  "It says what is inside.", "It never says what comes with it.", "Show the folders, or list what is included.");
const editorLoad = says("load", /\b(marketplace|open vsx|\.vsix|ext install|code --install-extension|lazy\.nvim|vim-plug|packer|Plug '|settings\.json|F5)\b/i,
  "It says how to get it into the editor.", "It is for an editor, and the README doesn't say how to get it in there.", "Link the marketplace page, or show the lines for the plugin manager.");
const mcpConfig = says("config", /"?mcpServers"?|\b(claude|codex|gemini) mcp add\b|\bmcp\.json\b/i,
  "It shows the lines that connect it to a client.", "It is an MCP server, and the README doesn't show how to connect it.", "Add the block for mcpServers, ready to copy.");
const mcpTools = says("tools", /^#{1,4} .{0,40}\btools?\b|\btools?\b.{0,40}:\s*$|\|\s*tool\b/im,
  "It lists its tools.", "It never lists the tools it offers.", "List every tool, with one line on what it does.");
const actionUse = says("uses", /\buses:\s*[\w.-]+\/[\w./-]+@/,
  "It shows the step to put into a workflow.", "It is an action, and the README doesn't show the `uses:` line.", "Add a workflow that uses it, ready to copy.");
const actionInputs = says("inputs", /^#{1,4} .{0,40}\b(inputs?|options|parameters)\b|^\s*with:\s*$/im,
  "It lists its inputs.", "It doesn't list its inputs.", "Add a table of the inputs and their defaults.");
const cost = says("cost", /\b(costs?|pric(?:e|ing)|free tier|billed|destroy|tear ?down|clean ?up)\b/i,
  "It says what it costs, or how to take it down again.", "It builds things that cost money, and never says how to take them down.", "Add the command that removes everything again.");
const inputs = says("variables", /\b(variables?|tfvars|values\.ya?ml|inputs?)\b/i,
  "It says which values to fill in.", "It doesn't say which values to fill in.", "List the variables, with one example each.");
/** State files hold passwords in plain text. */
const state: Check = ({ files }) => {
  const leak = files.find((path) => /\.tfstate(\.backup)?$/.test(path));
  return leak && SAFE_PATH.test(leak)
    ? no("state", `${leak} is in git, and such files hold secrets in plain text.`, "Take it out of git, change the secrets in it, and keep the state elsewhere.")
    : yes("state", "No state file with secrets is lying in the repo.");
};
const settings: Check = ({ text, has }) => {
  if (!/\.env\b|environment variables?|\b[A-Z][A-Z0-9]+_(?:KEY|TOKEN|SECRET|URL)\b/.test(text)) return null;
  return has(/(^|\/)\.?env\.(example|sample|template)$|(^|\/)\.env\.(example|sample|template)$/) || /\|\s*`?[A-Z][A-Z0-9_]{3,}`?\s*\|/.test(text)
    ? yes("settings", "It lists the settings it needs.")
    : no("settings", "It needs settings from the environment, and there is no example of them.", "Add an .env.example with every name and no secret.");
};

const BY_KIND: Record<ProjectKind, Check[]> = {
  chain: [deployed, network, keys, ranTests],
  web: [seen("It is something to look at"), settings, ranTests],
  service: [endpoints, settings, ranTests],
  cli: [options, sample, ranTests],
  library: [usage, install, ranTests],
  game: [seen("It is a game"), controls],
  mobile: [seen("It is an app"), platform, settings],
  model: [data, measured, settings],
  extension: [seen("It is something to look at"), load],
  desktop: [seen("It is something to look at"), systems, ranTests],
  bot: [invite, talk, settings, ranTests],
  list: [linked, contents, rulesFor],
  template: [rename, inside, ranTests],
  editor: [seen("It is something to look at"), editorLoad],
  mcp: [mcpConfig, mcpTools, settings, ranTests],
  action: [actionUse, actionInputs],
  infra: [inputs, cost, state],
  other: [ranTests],
};

/** Up to `count` marks made for this project: its README's promises first, then what its kind needs. */
export function projectMarks(facts: RepoFacts, steps: Step[], kind: ProjectKind, count: number): Mark[] {
  if (facts.readme === null) return [];
  const look = lookAt(facts, steps);
  const own = BY_KIND[kind];
  // One place at least stays for what its kind needs most.
  const order = [numbers, ...own.slice(0, 1), address, ...own.slice(1), map];
  return order.map((check) => check(look)).filter((mark) => mark !== null).slice(0, count);
}
