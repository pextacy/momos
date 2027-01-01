import assert from "node:assert/strict";
import { test } from "node:test";
import { projectMarks, understand } from "../src/project.ts";
import type { ProjectKind, RepoFacts, Step } from "../src/types.ts";

function facts(text: string, files: string[] = []): RepoFacts {
  return {
    owner: "invented", name: "thing", fullName: "invented/thing", url: "", sha: "a".repeat(40), description: null, language: null,
    license: "MIT", archived: false, hasIssues: true, readme: { path: "README.md", text }, files, filesTruncated: false,
    commits: null, via: "example",
  };
}
const ran = (command: string, change: Partial<Step> = {}): Step => ({
  id: "s1", command, line: 1, state: "works", port: null, exit: 0, cause: null, advice: null, repair: null, tried: [],
  note: null, output: "", seconds: 1, ...change,
});
const marks = (text: string, kind: ProjectKind, steps: Step[] = [], files: string[] = []) =>
  Object.fromEntries(projectMarks(facts(text, files), steps, kind, 9).map((mark) => [mark.id, mark]));

test("he can tell what kind of project it is", () => {
  const cases: [string, string[], string][] = [
    ["# x\nSwap things.", ["Anchor.toml", "programs/x/src/lib.rs"], "a Solana program"],
    ["# x", ["Anchor.toml", "app/next.config.ts"], "a Solana program with a web app"],
    ["# x", ["foundry.toml", "src/Vault.sol"], "a smart contract"],
    ["# x", ["project.godot"], "a game"],
    // An optimiser's solution file is not Solidity, and a link to a website doesn't make one.
    ["# x\nAn agent that writes solvers.", ["results/model.sol", "main.py"], "a project"],
    ["# x\nWebsite | Docs\n\nRuns agents.", ["main.py"], "a project"],
    ["# x\nA tiny puzzle game for one player.", ["index.html"], "a game"],
    ["# x\nA Chrome extension that hides comments.", ["manifest.json", "vite.config.ts"], "a browser extension"],
    ["# x", ["lib/main.dart", "pubspec.yaml"], "a mobile app"],
    ["# x", ["notebooks/train.ipynb"], "a machine learning project"],
    ["# x\nTrack your tea.", ["vite.config.ts", "src/main.tsx"], "a web app"],
    ["# x\nA command-line tool that renames photos.", ["main.go"], "a command line tool"],
    ["# x\nA REST API for recipes.", ["server.py"], "a server"],
    ["# x\nA small library for parsing dates.", ["src/lib.rs"], "a library"],
    ["# x\nThings I like.", ["list.txt"], "a project"],
    // M34 M35 M36 M37 M38 M39 M40 M41
    ["# x", ["src-tauri/tauri.conf.json", "vite.config.ts"], "a desktop app"],
    ["# x\nA Telegram bot that counts cats.", ["bot.py"], "a chat bot"],
    ["# x\nA curated list of teas.", ["README.md"], "a list of links"],
    ["# x\nA starter template for small shops.", ["vite.config.ts"], "a template"],
    ["# x\nA VS Code extension for tea.", [".vscodeignore"], "an editor extension"],
    ["# x\nAn MCP server for tea shops.", ["src/index.ts"], "an MCP server"],
    ["# x\nChecks tea.", ["action.yml", "index.js"], "a GitHub Action"],
    ["# x\nEverything for the tea shop.", ["main.tf"], "an infrastructure setup"],
    // Using actions doesn't make it one.
    ["# x\nThings I like.", [".github/actions/a/action.yml"], "a project"],
    ["# x", ["node_modules/a/next.config.js"], "a project"],
  ];
  for (const [text, files, label] of cases) assert.equal(understand(facts(text, files)).label, label, text + files.join());
  assert.equal(understand(facts("# x\nA tiny web page for tea.", ["server.js"])).label, "a web page");
});

test("when the repo doesn't say, what answered does", () => {
  assert.equal(understand(facts("# x\nEverybody takes a cookie home."), [ran("npm start", { port: 3000 })]).label, "a web app");
  assert.equal(understand(facts("# x\nEverybody takes a cookie home."), [ran("npm start")]).label, "a project");
});

test("he quotes what it says about itself, without the decoration", () => {
  const about = (text: string) => understand(facts(text)).about;
  assert.equal(about('<p align="center"><img src="x.svg"/></p>\n\n<p><b>Perpetuals where risk is public.</b><br/>\nDevnet · Hackathon</p>'), "Perpetuals where risk is public.");
  assert.equal(about("# thing\n[![ci](https://img.shields.io/x)](https://x)\n\n> A **small** tool for `tea` drinkers. And more."), "A small tool for tea drinkers.");
  assert.equal(about("# thing\n\nAn example agent that writes a\nsolver for you. More.\n\nNext."), "An example agent that writes a solver for you.");
  assert.equal(about("# thing\n\nTwo words\n- a list of some things"), null);
  assert.equal(about("# thing\n```\nnot this line of code here\n```"), null);
  assert.ok((about(`# t\n${"many words in a row ".repeat(40)}`) ?? "").length <= 180);
});

test("numbers in the README are compared with what the command printed", () => {
  const text = "## Results\n\n`npm run bench` on three inputs:\n\n| a | b |\n|--|--|\n| 82,300.00 | 22,177.00 |\n| 877.50 | 10,838.50 |\n\n## Next\n99,999.00";
  const kept = marks(text, "other", [ran("npm run bench", { output: "a 82300.00\nb 22,177.00 877.50 10,838.50" })])["numbers"];
  assert.equal(kept?.got, 5);
  assert.match(kept?.reason ?? "", /printed 4 of 4, 82,300\.00 among them/);
  const broken = marks(text, "other", [ran("npm run bench", { output: "a 82,300.00\nb 1.00" })])["numbers"];
  assert.equal(broken?.got, 0);
  assert.ok(broken?.advice);
  // What he can't compare costs nothing: another command, a failed one, or an output that was cut.
  assert.equal(marks(text, "other", [ran("npm test", { output: "82,300.00" })])["numbers"], undefined);
  assert.equal(marks(text, "other", [ran("npm run bench", { state: "broken", output: "82,300.00" })])["numbers"], undefined);
  assert.equal(marks(text, "other", [ran("npm run bench", { output: `${"x".repeat(3900)} 82,300.00` })])["numbers"], undefined);
});

test("the address and the map", () => {
  const server = [ran("npm start", { port: 3000 })];
  assert.equal(marks("Open http://localhost:3000", "web", server)["address"]?.got, 5);
  assert.match(marks("Open http://localhost:8080", "web", server)["address"]?.reason ?? "", /sends me to port 8080, and it answers on port 3000/);
  assert.match(marks("Start it.", "web", server)["address"]?.reason ?? "", /never says where to look/);
  assert.equal(marks("Open http://localhost:3000", "web")["address"], undefined);

  const files = ["packages/core/a.ts", "apps/web/b.ts"];
  assert.equal(marks("See `packages/core` and `apps/web/b.ts`.", "other", [], files)["map"]?.got, 5);
  assert.match(marks("See `packages/core` and `apps/api`.", "other", [], files)["map"]?.reason ?? "", /apps\/api, and there is no such place/);
  // A build's result, a package or somebody else's repo is not a place in this one.
  assert.equal(marks("`packages/core`, `apps/dist/x.js`, `@a/b`, `facebook/react`, `/api/x`", "other", [], files)["map"], undefined);
});

test("each kind is asked for what its users need", () => {
  const lost = (text: string, kind: ProjectKind) => projectMarks(facts(text), [], kind, 4).filter((mark) => mark.got === 0).map((mark) => mark.id);
  assert.deepEqual(lost("A thing.", "chain"), ["deployed", "network"]);
  assert.deepEqual(lost("A thing.", "game"), ["seen", "controls"]);
  assert.deepEqual(lost("A thing.", "library"), ["usage", "install"]);
  assert.deepEqual(lost("A thing.", "cli"), ["options", "sample"]);
  assert.deepEqual(lost("A thing.", "model"), ["data", "measured"]);
  assert.deepEqual(lost("A thing.", "other"), []);
  assert.deepEqual(lost("![shot](a.png)\nUse the arrow keys.", "game"), []);
  assert.deepEqual(lost("npm install thing\n```js\nimport { a } from 'thing'\n```", "library"), []);
  const keyMark = (file: string) => projectMarks(facts("x", [file]), [], "chain", 4).find((mark) => mark.id === "keys");
  for (const file of ["web/locales/id.json", "src/i18n/app/id.json", "certs/ca.pem", "fullchain.pem", "keys/public-key.pem"]) {
    assert.equal(keyMark(file)?.got, keyMark(file)?.max, file);
  }
  for (const file of ["id.json", "keys/id.json", "target/vault-keypair.json", "certs/server.pem"]) assert.equal(keyMark(file)?.got, 0, file);
  const key = projectMarks(facts("x", ["keys/deployer.json"]), [], "chain", 4).find((mark) => mark.id === "keys");
  assert.match(key?.reason ?? "", /^keys\/deployer\.json looks like a private key/);
});

test("every lost point has advice, and hostile text is fast", () => {
  const nasty = ["`".repeat(50_000), "[".repeat(50_000), "<".repeat(50_000), "```\n".repeat(20_000), "1,000".repeat(20_000), "a/".repeat(40_000), "$ a\n".repeat(20_000), "![](".repeat(20_000), "<img ".repeat(20_000)];
  const kinds: ProjectKind[] = ["chain", "web", "service", "cli", "library", "game", "mobile", "model", "extension", "other"];
  const start = process.cpuUsage().user;
  for (const text of ["A thing.", ...nasty]) {
    for (const kind of kinds) {
      for (const mark of projectMarks(facts(text), [ran("npm start", { port: 1234 })], kind, 9)) assert.equal(mark.advice === null, mark.got === mark.max, mark.id);
    }
    understand(facts(text));
  }
  const ms = (process.cpuUsage().user - start) / 1000;
  assert.ok(ms < 8000, `${ms} ms`);
});

test("M34 M35 M36 M37 M38 M39 M40 M41 every new kind has questions of its own, and good answers get the points", () => {
  const cases: [ProjectKind, string, string[]][] = [
    ["desktop", "![window](a.png)\nRuns on macOS and Linux.", ["seen", "systems"]],
    ["bot", "Invite it with a bot token.\nSay `/tea` to it.", ["invite", "talk"]],
    ["list", `[Green](#green)\nPull requests are welcome.\n${"- [tea](https://tea.example)\n".repeat(10)}`, ["linked", "contents", "rules"]],
    ["template", "Use this template, then rename it.\n## Structure\n", ["rename", "inside"]],
    ["editor", "![it](a.png)\nFind it on the Marketplace.", ["seen", "load"]],
    ["mcp", "```json\n{ \"mcpServers\": {} }\n```\n## Tools\n", ["config", "tools"]],
    ["action", "```yaml\n- uses: a/b@v1\n  with:\n```\n", ["uses", "inputs"]],
    ["infra", "Set the variables.\nIt is billed by the hour.", ["variables", "cost", "state"]],
  ];
  for (const [kind, good, ids] of cases) {
    const full = marks(good, kind);
    const empty = marks("Nothing here", kind);
    for (const id of ids) {
      assert.equal(full[id]?.got, 5, `${kind} ${id}`);
      if (id === "state") continue;
      assert.equal(empty[id]?.got, 0, `${kind} ${id}`);
      assert.ok(empty[id]?.advice, `${kind} ${id}`);
    }
  }
  assert.equal(marks("x", "infra", [], ["prod/terraform.tfstate"])["state"]?.got, 0);
});

test("M42 more of what a project is made of is named", () => {
  const stack = (...files: string[]) => understand(facts("# x", files)).stack;
  assert.deepEqual(stack("pom.xml", "mix.exs", "build.zig"), ["Java", "Elixir", "Zig"]);
  assert.deepEqual(stack("src-tauri/tauri.conf.json", "deno.json", "main.tf"), ["Tauri", "Deno", "Terraform"]);
});

test("hostile READMEs don't keep the new checks busy", () => {
  const start = performance.now();
  for (const piece of ["# ", "```\n", "](#", "/a", " tool ", "with:", "MCP ", "create-", "uses: a/"]) {
    for (const kind of ["bot", "list", "template", "editor", "mcp", "action", "infra", "desktop"] as const) marks(piece.repeat(50_000), kind);
  }
  assert.ok(performance.now() - start < 5000);
});

test("very deep folders don't keep him busy", { timeout: 10_000 }, () => {
  const deep = Array.from({ length: 300 }, (_, i) => `src/${Array(1500).fill(`d${i}`).join("/")}/a.ts`);
  const found = marks("# x\nSee `src/d1/d1` and `src/d2/d2`.", "other", [], deep);
  assert.match(found["map"]?.reason ?? "", /names 2 places in the repo, and all of them exist/);
});
