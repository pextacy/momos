// The page about the points. What it says about the rules is kept here as plain data and pure
// functions, and tests/scoring.test.ts holds them against src/marks.ts, src/project.ts and src/words.ts.

import { $, bindTabs, calm, clothHeight, knitAll, knitCloth, make } from "./kit.js";
import { createMomos } from "./momos.js";
import { createSweater } from "./sweater.js";

// ---------------------------------------------------------------- one row, one point

/** 100 rows from top to bottom: 40, 20, 20, 20. */
export const SPLIT = [
  { points: 40, bands: [
    { pattern: "lattice", color: "pink", ground: "plum", rows: 5 }, { plain: 1, ground: "plum" },
    { motif: "reindeer", color: "lime", ground: "plum" }, { plain: 1, ground: "plum" },
    { word: "40", color: "cream", ground: "plum" }, { plain: 1, ground: "plum" },
    { motif: "heart", color: "pink", ground: "plum" }, { pattern: "zigzag", color: "yellow", ground: "plum", rows: 5 },
  ] },
  { points: 20, bands: [
    { pattern: "teeth", color: "mint", ground: "petrol", rows: 4 }, { plain: 1, ground: "petrol" },
    { word: "20", color: "cream", ground: "petrol" }, { plain: 1, ground: "petrol" },
    { pattern: "lattice", color: "yellow", ground: "petrol", rows: 5 },
  ] },
  { points: 20, bands: [
    { pattern: "slant", color: "yellow", ground: "maroon", rows: 4 }, { plain: 1, ground: "maroon" },
    { word: "20", color: "cream", ground: "maroon" }, { plain: 1, ground: "maroon" },
    { pattern: "teeth", color: "orange", ground: "maroon", rows: 5 },
  ] },
  { points: 20, bands: [
    { pattern: "zigzag", color: "lime", ground: "forest", rows: 4 }, { plain: 1, ground: "forest" },
    { word: "20", color: "cream", ground: "forest" }, { plain: 1, ground: "forest" },
    { pattern: "crosses", color: "orange", ground: "forest", rows: 5 },
  ] },
];

// ---------------------------------------------------------------- the commands

/** What can become of a command here. "missing" is his "repaired", where only an unmentioned tool was missing. */
export const STATES = ["works", "missing", "repaired", "broken", "skipped"];

/** After a command that stays broken he stops. What he wouldn't have typed anyway stays out of the sum. */
export function settle(states) {
  const stop = states.indexOf("broken");
  return states.map((state, at) => (stop >= 0 && at > stop && state !== "skipped" ? "blocked" : state));
}

/** The same sum as commandsMark in src/marks.ts, for a repo with a README. */
export function commandPoints(states, tool = "pnpm") {
  const count = (wanted) => states.filter((state) => state === wanted).length;
  const right = count("works") + count("missing");
  const repaired = count("repaired");
  const blocked = count("blocked");
  const counted = right + repaired + blocked + count("broken");
  const sum = { right, repaired, counted };
  if (states.length === 0) return { ...sum, got: 0, max: 40, reason: "The README has no command I could type." };
  if (counted === 0) return { ...sum, got: 0, max: 0, reason: "None of the commands could be judged fairly." };
  const reason = tally(counted, right, repaired, blocked) + (count("missing") > 0 ? `, once ${tool} is installed` : "");
  return { ...sum, got: Math.round((40 * right + 10 * repaired) / counted), max: 40, reason };
}

function tally(counted, works, repaired, blocked) {
  if (counted === 1) {
    if (works === 1) return "The only README command works";
    return repaired === 1 ? "The only README command works, but only after a repair" : "The only README command doesn't work";
  }
  if (works === counted) return counted === 2 ? "Both README commands work" : `All ${counted} README commands work`;
  let text = `${works} of ${counted} README commands ${works === 1 && repaired === 0 ? "works" : "work"}`;
  if (works > 0 && repaired > 0) text += `, ${repaired} more after a repair`;
  if (works === 0) {
    text = `None of the ${counted} README commands works`;
    if (repaired > 0) text += ` as written, ${repaired} ${repaired === 1 ? "does" : "do"} after a repair`;
  }
  return blocked > 0 ? `${text}, and I never got to the last ${blocked === 1 ? "one" : blocked}` : text;
}

/** The best score that is left when everything else is perfect. Null: no score. */
export function bestScore(states) {
  const { got, max } = commandPoints(states);
  if (max === 0) return null;
  return got + 60 - (states.includes("missing") || states.length === 0 ? 5 : 0);
}

// ---------------------------------------------------------------- the words on the chest

export const WORDS = [
  { word: "SHAME", from: 0, to: 39 },
  { word: "OH NO", from: 40, to: 69 },
  { word: "MEH", from: 70, to: 84 },
  { word: "FINE", from: 85, to: 99 },
  { word: "WOW", from: 100, to: 100 },
];
export const chestWord = (score) => (score === null ? "SHRUG" : WORDS.find(({ to }) => score <= to).word);

// ---------------------------------------------------------------- the last twenty

/** What has to be true of a repo before he can ask some of the questions. */
export const FACTS = {
  numbers: "The README prints three or more figures, like 1,234 or 12.5, after a command it names",
  port: "One of its commands starts a server that answers",
  settings: "The README mentions a .env file, environment variables, or a name like API_KEY",
  tests: "One of its commands runs the tests, and they pass",
  paths: "The README names two or more places in the repo, like src/main.ts",
};

const q = (id, ask, looks, yes, no, advice, needs = null) => ({ id, ask, looks, yes, no, advice, needs });
const seen = (thing) => q("seen", "Can I see it without installing it?",
  "A picture that isn't a badge, a video, or a link to a running copy.",
  "There is a link where it can be tried without installing it.", `${thing}, and the README shows neither a picture nor a link to try.`, "Add one screenshot, or a link to a running copy.");
const LOOK_AT = "It is something to look at";

const NUMBERS = q("numbers", "Does the command print the figures the README promises?",
  "He types the command and compares. Seven figures in ten have to match.",
  "The README promises numbers, and the command printed them.", "The README promises numbers for a command, and it printed only some of them.", "Run the command again and paste what it prints today.", "numbers");
const ADDRESS = q("address", "Does it answer where the README says?",
  "An address such as localhost:3000 in the README, and the port that really opened.",
  "The README says port 3000, and port 3000 is where it answers.", "The README sends me to port 3000, and it answers on port 5173.", "Put the right port into the README.", "port");
const MAP = q("map", "Do the places it names exist?",
  "Paths between backticks, or at the start of a line with an explanation after them, held against the list of files.",
  "The README names 4 places in the repo, and all of them exist.", "The README sends me to src/old, and there is no such place.", "Correct that path in the README.", "paths");
const PROOF = q("proof", "Did its tests pass when I ran them?",
  "A test command in the README that worked. He can't ask this if there is none, so it is never lost.",
  "I ran its tests myself: 42 passed.", null, null, "tests");
const SETTINGS = q("settings", "Is there an example of the settings it needs?",
  "An .env.example, .env.sample or .env.template in the repo, or a table of the names in the README.",
  "It lists the settings it needs.", "It needs settings from the environment, and there is no example of them.", "Add an .env.example with every name and no secret.", "settings");

/** In his order, as in projectMarks: the first of a kind's own questions always has a place. */
export const KINDS = [
  { kind: "web", name: "Web app or page", label: "a web app",
    knows: "A config file of Next.js, Vite, Nuxt, Svelte, Astro, Remix, Angular or Gatsby, an index.html at the top, or a README that calls itself a web page or site. If nothing tells him what it is and a server answers, he takes it for a web app too.",
    own: [seen(LOOK_AT), SETTINGS, PROOF] },
  { kind: "service", name: "Server or API", label: "a server",
    knows: "First lines that speak of a REST, GraphQL or HTTP API, a web server or a backend.",
    own: [q("endpoints", "What can I ask it?", "A route such as GET /teas, a path between backticks, or the word command.",
      "It lists what the server answers to.", "It is a server, and the README names nothing I could ask it.", "List the routes or commands, with one example."), SETTINGS, PROOF] },
  { kind: "cli", name: "Command line tool", label: "a command line tool",
    knows: "A cmd, bin or cli folder at the top, or first lines that speak of a command line tool or terminal app.",
    own: [q("options", "Which options does it have?", "An option written out, such as --help.",
      "The README shows its options.", "It is a command line tool, and the README names no option.", "Paste the output of --help into the README."),
    q("sample", "What does a call print?", "A plain or output block of two lines or more, or a line that starts with $ and the answer below it.",
      "It shows a call and what comes back.", "It never shows what a call prints.", "Show one call and what it prints."), PROOF] },
  { kind: "library", name: "Library", label: "a library",
    knows: "First lines with a phrase such as “library for”, “package that”, “framework to” or “wrapper for”.",
    own: [q("usage", "Where is the code that uses it?", "A code block with an import, require, use or #include in it.",
      "It shows how to use it in code.", "It is a library, and the README has no line of code that uses it.", "Add the smallest example that does something useful."),
    q("install", "How do I add it to my project?", "A line such as npm install, pip install, cargo add or go get, with the name of a package.",
      "It says how to add it to another project.", "It doesn't say how to add it to another project.", "Add the one line that installs it as a dependency."), PROOF] },
  { kind: "game", name: "Game", label: "a game",
    knows: "A Godot, Unity, Unreal, Roblox or LÖVE project, or first lines that call it a game.",
    own: [seen("It is a game"), q("controls", "How is it played?", "The word controls, or the keys and gestures themselves: WASD, arrow keys, click, tap, swipe, gamepad.",
      "It explains the controls.", "It is a game, and the README doesn't say how to play it.", "Add the controls to the README.")] },
  { kind: "mobile", name: "Mobile app", label: "a mobile app",
    knows: "A pubspec.yaml, an AndroidManifest.xml, a Podfile or an Xcode project.",
    own: [seen("It is an app"), q("platform", "Which phones is it for?", "iOS, Android, a simulator or emulator, Xcode, Expo Go, an APK or TestFlight.",
      "It says which phones it is for.", "It is a mobile app, and the README doesn't say for which phones.", "Name the platforms, and how to start it in a simulator."), SETTINGS] },
  { kind: "desktop", name: "Desktop app", label: "a desktop app",
    knows: "A config file of Tauri, electron-builder, electron-vite or Electron Forge.",
    own: [seen(LOOK_AT), q("systems", "Which systems does it run on?", "macOS, Windows or Linux by name.",
      "It says which systems it runs on.", "It is a desktop app, and the README doesn't say for which systems.", "Name the systems it runs on, and where to download it."), PROOF] },
  { kind: "extension", name: "Browser extension", label: "a browser extension",
    knows: "First lines that speak of a browser, Chrome or Firefox extension or add-on.",
    own: [seen(LOOK_AT), q("load", "How do I load it?", "“Load unpacked”, chrome://extensions, about:debugging, add-ons or the web store.",
      "It says how to load it into the browser.", "It is an extension, and the README doesn't say how to load it.", "Describe how to load it: chrome://extensions, then Load unpacked.")] },
  { kind: "editor", name: "Editor extension", label: "an editor extension",
    knows: "A .vscodeignore, or first lines that speak of a VS Code, Neovim, Vim, JetBrains, Emacs or Zed extension or plugin.",
    own: [seen(LOOK_AT), q("load", "How do I get it into the editor?", "The marketplace, Open VSX, a .vsix file, or the lines for a plugin manager such as lazy.nvim.",
      "It says how to get it into the editor.", "It is for an editor, and the README doesn't say how to get it in there.", "Link the marketplace page, or show the lines for the plugin manager.")] },
  { kind: "bot", name: "Chat bot", label: "a chat bot",
    knows: "First lines that speak of a Discord, Slack, Telegram, WhatsApp or Matrix bot.",
    own: [q("invite", "How does it get into a chat?", "An invite, a bot token, BotFather, the developer portal, slash commands, or the permissions it wants.",
      "It says how to get the bot into a chat.", "It is a bot, and the README doesn't say how to get it into a chat.", "Say where the token comes from, and how to invite the bot."),
    q("talk", "What can I say to it?", "A command with its slash or exclamation mark, such as /brew.",
      "It lists what I can say to it.", "It never says what I can say to it.", "List its commands, with one example."), SETTINGS, PROOF] },
  { kind: "mcp", name: "MCP server", label: "an MCP server",
    knows: "First lines that speak of an MCP server or a Model Context Protocol server.",
    own: [q("config", "How do I connect it?", "A block with mcpServers, an mcp.json, or a line such as claude mcp add.",
      "It shows the lines that connect it to a client.", "It is an MCP server, and the README doesn't show how to connect it.", "Add the block for mcpServers, ready to copy."),
    q("tools", "Which tools does it offer?", "A heading, a table or a list that names its tools.",
      "It lists its tools.", "It never lists the tools it offers.", "List every tool, with one line on what it does."), SETTINGS, PROOF] },
  { kind: "action", name: "GitHub Action", label: "a GitHub Action",
    knows: "An action.yml at the top of the repo.",
    own: [q("uses", "What do I put into my workflow?", "A uses: line with an owner, a name and a version.",
      "It shows the step to put into a workflow.", "It is an action, and the README doesn't show the `uses:` line.", "Add a workflow that uses it, ready to copy."),
    q("inputs", "What are its inputs?", "A heading about inputs, options or parameters, or a with: block.",
      "It lists its inputs.", "It doesn't list its inputs.", "Add a table of the inputs and their defaults.")] },
  { kind: "chain", name: "Smart contract", label: "a smart contract",
    knows: "An Anchor.toml, which makes it a Solana program, a config file of Foundry, Hardhat or Truffle, a Move.toml, or a .sol file in a contracts folder.",
    own: [q("deployed", "At which address does it live?", "An address written out, of Ethereum or of Solana.",
      "The address of the deployed program is in the README, so anyone can look it up.", "It lives on a chain, and the README doesn't say at which address.", "Add the program's address and its network to the README."),
    q("network", "Is real money involved?", "The network by name, such as devnet, Sepolia or mainnet.",
      "It says which network it runs on.", "It never says which network it is on, so I can't tell if real money is involved.", "Say whether this is a test network or real money."),
    q("keys", "Is a wallet key lying around?", "Files such as deployer.json, wallet.json, a keypair or a .pem file.",
      "No wallet key is lying in the repo.", "deployer.json looks like a private key, and it is public now.", "Make a new key, move the funds, and take this one out of git."), PROOF] },
  { kind: "model", name: "Machine learning", label: "a machine learning project",
    knows: "A notebook, a file of weights, or a train.py.",
    own: [q("data", "What did it learn from?", "A dataset, training data, a corpus, Kaggle or Hugging Face.",
      "It says where the data comes from.", "It learns from data, and the README doesn't say which.", "Say where the data comes from, and how to get it."),
    q("measured", "How good is it?", "The name of a measure, such as accuracy, F1, loss, recall or a benchmark.",
      "It gives a figure for how good the model is.", "It never says how good the model is.", "Add one honest figure, and how it was measured."), SETTINGS] },
  { kind: "infra", name: "Infrastructure", label: "an infrastructure setup",
    knows: "A Terraform file, a Chart.yaml, a kustomization.yaml or a Pulumi.yaml.",
    own: [q("variables", "Which values do I fill in?", "Variables, inputs, a tfvars file or a values.yaml.",
      "It says which values to fill in.", "It doesn't say which values to fill in.", "List the variables, with one example each."),
    q("cost", "What does it cost, and how do I get rid of it?", "Costs, a price, a free tier, or how to destroy it and clean up.",
      "It says what it costs, or how to take it down again.", "It builds things that cost money, and never says how to take them down.", "Add the command that removes everything again."),
    q("state", "Is a state file in git?", "A .tfstate file or its backup.",
      "No state file with secrets is lying in the repo.", "terraform.tfstate is in git, and such files hold secrets in plain text.", "Take it out of git, change the secrets in it, and keep the state elsewhere.")] },
  { kind: "template", name: "Template", label: "a template",
    knows: "First lines that speak of a starter kit, a boilerplate or a template.",
    own: [q("rename", "What do I change first?", "“Use this template”, a tool such as degit or cookiecutter, or words such as rename, replace and customize.",
      "It says what to change after copying it.", "It is a template, and the README doesn't say what to change first.", "List what has to be renamed after copying it."),
    q("inside", "What comes with it?", "A drawn tree of folders, or a heading about the structure, the features or what is included.",
      "It says what is inside.", "It never says what comes with it.", "Show the folders, or list what is included."), PROOF] },
  { kind: "list", name: "List of links", label: "a list of links",
    knows: "First lines that speak of an awesome or curated list or collection.",
    own: [q("linked", "Can I follow the links?", "Ten links or more that are written as links.",
      "It has 120 links to follow.", "It is a list of links, and it has only 6.", "Write the entries as links."),
    q("contents", "Is there a way through it?", "A link to a section of the README itself.",
      "It has a table of contents.", "It is a long list without a table of contents.", "Link the sections at the top."),
    q("rules", "How does something get onto it?", "Contributing, pull requests or suggestions.",
      "It says how to get something onto the list.", "It doesn't say how to get something onto the list.", "Say in two lines what belongs here, and how to propose it.")] },
  { kind: "other", name: "Anything else", label: "a project",
    knows: "Nothing above fits, and no server answers. Then he doesn't guess, and asks only what fits any repo.",
    own: [PROOF] },
];

/** They fill the places that the questions above leave empty, in this order. */
export const GENERAL = [
  q("ci", "Does a workflow check anything?", "A file in .github/workflows, or the config of GitLab, CircleCI, Travis, Jenkins and the like.",
    "A workflow is set up.", "No workflow checks anything.", "Let a workflow run the README's commands on every push."),
  q("recent", "Was anybody here lately?", "A commit in the last six months. Archived or finished repos may rest, if they say so.",
    "Somebody was here in the last six months.", "No commit in the last six months.", "If it is finished, say so in the README. If not, touch it."),
  q("about", "What does GitHub say about it?", "The description at the top right of the repo's page.",
    "The description on GitHub is filled in.", "The description on GitHub is empty.", "Fill in the description on GitHub. It is the first thing people read."),
  q("rhythm", "Did it grow, or was it dropped?", "Commits on two different days of the last year.",
    "Commits on 31 days of the last year.", "All of the year's commits are from one day.", "Commit as you go. One big commit tells no story."),
];

/** The four questions he ends up with, when the things in `facts` (keys of FACTS) are true of the repo. */
export function fourFor(kind, facts) {
  const own = KINDS.find((each) => each.kind === kind).own;
  const order = [NUMBERS, ...own.slice(0, 1), ADDRESS, ...own.slice(1), MAP];
  const asked = order.filter(({ needs }) => needs === null || facts.has(needs)).slice(0, 4);
  return [...asked, ...GENERAL.slice(0, 4 - asked.length)];
}

// ---------------------------------------------------------------- a README to take apart

/** The pieces of the sample in the page (data-piece), by the mark that each of them earns. Above the last two stands "## Run it". */
export const SAMPLE = {
  what: "Plans a pancake breakfast for any number of hungry people, down to the last egg.",
  needs: "## Requirements\n\nNode.js 22 or newer.",
  commands: "```sh\nnpm ci\nnpm start\n```",
  result: "Then open http://localhost:3000. You should see one large pancake.",
};

// ---------------------------------------------------------------- the page

const TYPED = ["install", "build", "test", "start", "lint", "docs", "format", "bench", "e2e", "preview"].map((word) => `pnpm ${word}`);
const NAMES = { works: "Works", missing: "No tool", repaired: "Repaired", broken: "Broken", skipped: "Skipped" };
const SPOKEN = { works: "works", missing: "only a tool was missing", repaired: "works after a repair", broken: "stays broken", skipped: "not typed or not judged" };
const PRESETS = {
  perfect: ["works", "works", "works", "works", "works"],
  tool: ["missing", "works", "works", "works", "works"],
  repair: ["works", "repaired", "works", "works", "works"],
  halfway: ["works", "works", "broken", "works", "works"],
  doorstep: ["broken", "works", "works", "works", "works"],
};
const BANDS = { works: "whole", missing: "patched", repaired: "patched", broken: "hole", blocked: "unknit", skipped: "unknit" };
const mood = (score) => (score === null ? "shrug" : score === 100 ? "awe" : score >= 85 ? "annoyed" : score >= 70 ? "shrug" : "gloat");

function startCalculator() {
  const canvas = $("calc-sweater");
  const rows = $("calc-rows");
  let states = [...PRESETS.repair];
  let momos = null;
  let sweater = null;
  try {
    momos = createMomos($("calc-face"), { reducedMotion: calm() });
    sweater = createSweater(canvas, { reducedMotion: calm(), onFit: (place) => momos.place(place) });
  } catch (error) {
    console.error("The sweater can't be knitted.", error);
  }

  const row = (command, at) => {
    const choices = STATES.map((state) => {
      const input = make("input");
      Object.assign(input, { type: "radio", name: `command-${at}`, value: state });
      input.setAttribute("aria-label", SPOKEN[state]);
      input.addEventListener("change", () => {
        states[at] = state;
        show();
      });
      const label = make("label", `choice ${state}`, input, make("span", "", NAMES[state]));
      return label;
    });
    const set = make("fieldset", "calc-row", make("legend", "", make("code", "", command)), make("div", "choices", ...choices),
      make("p", "never", "Never got there. It counts, and gets nothing."));
    rows.append(set);
    return set;
  };
  const sets = TYPED.map(row);

  function show() {
    const settled = settle(states);
    sets.forEach((set, at) => {
      set.hidden = at >= states.length;
      set.classList.toggle("blocked", settled[at] === "blocked");
      for (const input of set.querySelectorAll("input")) {
        input.checked = input.value === states[at];
        input.disabled = settled[at] === "blocked";
      }
    });
    $("calc-less").setAttribute("aria-disabled", String(states.length === 0));
    $("calc-more").setAttribute("aria-disabled", String(states.length === TYPED.length));
    for (const button of $("calc-presets").children) button.setAttribute("aria-pressed", String(PRESETS[button.dataset.preset].join() === states.join()));

    const { got, max, right, repaired, counted, reason } = commandPoints(settled);
    const best = bestScore(settled);
    $("calc-got").textContent = max === 0 ? "No score" : `${got} of 40`;
    $("calc-sum").textContent = counted === 0
      ? (max === 0 ? "Nothing to divide by" : "Nothing was typed")
      : `(${right} × 40 + ${repaired} × 10) ÷ ${counted} = ${Number(((40 * right + 10 * repaired) / counted).toFixed(2))}`;
    $("calc-reason").textContent = /[.]$/.test(reason) ? reason : `${reason}.`;
    $("calc-best").textContent = best === null
      ? "Without one fair command he gives no score at all. The other 60 points are still listed."
      : states.length === 0 ? `The README loses 5 more, for having no commands in a code block. At best it gets ${best}.`
      : settled.includes("missing") ? `The README loses 5 more, for not naming pnpm. If everything else is perfect, it gets ${best}.`
      : `If everything else is perfect, the repo gets ${best}.`;
    const chest = [best === null ? "?/100" : `${best}/100`, chestWord(best)];
    canvas.setAttribute("aria-label", `Momos in the sweater for these commands. On the chest: ${chest.join(" ")}.`);
    momos?.mood(mood(best));
    try {
      sweater?.update({ seed: "invented/pancakes", chest, bands: settled.map((state, at) => ({ id: `c${at}`, state: BANDS[state] })), days: null, dye: 3 });
    } catch (error) {
      console.error("The sweater can't be knitted.", error);
    }
  }

  $("calc-less").addEventListener("click", () => {
    if (states.length > 0) states.pop();
    show();
  });
  $("calc-more").addEventListener("click", () => {
    if (states.length < TYPED.length) states.push("works");
    show();
  });
  for (const button of $("calc-presets").children) {
    button.addEventListener("click", () => {
      states = [...PRESETS[button.dataset.preset]];
      show();
    });
  }
  $("calc").hidden = false;
  show();
}

function startSample() {
  const buttons = [...document.querySelectorAll("button[data-take]")];
  const show = () => {
    for (const button of buttons) {
      const out = button.getAttribute("aria-pressed") === "true";
      button.textContent = out ? "Put it back" : "Take it out";
      button.closest("li").classList.toggle("out", out);
      for (const piece of document.querySelectorAll(`[data-piece="${button.dataset.take}"]`)) piece.classList.toggle("out", out);
    }
    $("sample-points").textContent = `${20 - 5 * buttons.filter((button) => button.getAttribute("aria-pressed") === "true").length} of 20`;
  };
  for (const button of buttons) {
    button.hidden = false;
    button.addEventListener("click", () => {
      button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
      show();
    });
  }
  show();
}

function startKinds() {
  const list = $("kind-tabs");
  const facts = new Set(["port"]);
  let current = "web";
  for (const { kind, name } of KINDS) {
    const tab = make("button", "tab", name);
    Object.assign(tab, { type: "button", id: `kind-${kind}` });
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "kind-panel");
    tab.dataset.kind = kind;
    list.append(tab);
  }
  const boxes = Object.entries(FACTS).map(([fact, text]) => {
    const input = make("input");
    input.type = "checkbox";
    input.checked = facts.has(fact);
    input.addEventListener("change", () => {
      if (input.checked) facts.add(fact);
      else facts.delete(fact);
      show();
    });
    const label = make("label", "", input, make("span", "", `${text}.`));
    $("kind-facts").append(label);
    return { fact, label };
  });

  function show() {
    const { kind, label, knows, own } = KINDS.find((each) => each.kind === current);
    $("kind-panel").setAttribute("aria-labelledby", `kind-${kind}`);
    $("kind-title").textContent = kind === "other" ? "He can't tell what it is" : `He takes it for ${label}`;
    $("kind-knows").textContent = knows;
    for (const box of boxes) {
      // Something that answers makes a web app of what he can't name, so that box would contradict the kind.
      box.label.hidden = box.fact === "port" ? kind === "other"
        : (box.fact === "settings" || box.fact === "tests") && !own.some(({ needs }) => needs === box.fact);
    }
    $("kind-four").replaceChildren(...fourFor(kind, new Set(boxes.filter(({ fact, label: box }) => facts.has(fact) && !box.hidden).map(({ fact }) => fact))).map((each) => {
      const general = GENERAL.includes(each);
      return make("li", general ? "general" : "",
        make("div", "", make("h4", "", each.ask), make("p", "quiet", each.looks), general ? make("p", "filler", "Asked of any repo, because there was room.") : null),
        make("dl", "",
          make("div", "", make("dt", "good", "5 points"), make("dd", "", each.yes)),
          each.no === null ? null : make("div", "", make("dt", "bad", "0 points"), make("dd", "", each.no.replaceAll("`", ""), make("span", "advice", each.advice)))));
    }));
  }
  bindTabs(list, (tab) => {
    current = tab.dataset.kind;
    show();
  });
  $("kinds").hidden = false;
}

if (typeof document !== "undefined") {
  knitAll();
  const split = SPLIT.flatMap(({ bands }) => bands);
  $("split-cloth").style.height = `${clothHeight(split)}px`;
  knitCloth($("split-cloth"), { bands: split });
  startCalculator();
  startSample();
  startKinds();
}
