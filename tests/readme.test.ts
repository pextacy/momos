import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { parseReadme } from "../src/readme.ts";
import type { ReadmeReading } from "../src/types.ts";

const F = "```";
const read = (text: string, files: string[] = [], name = "lantern"): ReadmeReading =>
  parseReadme(text, { owner: "mira", name, files });
const block = (body: string, lang = "bash"): string => `${F}${lang}\n${body}\n${F}\n`;
const texts = (reading: ReadmeReading): string[] => reading.commands.map((c) => c.text);
const runs = (reading: ReadmeReading): string[] => reading.commands.map((c) => c.run);
/** Commands from one bash block under "Setup". */
const setup = (body: string, files: string[] = [], lang = "bash"): ReadmeReading => read(`# Lantern\n\n## Setup\n\n${block(body, lang)}`, files);

const BLANK = "It has a blank to fill in, and I won't guess.";
const SYSTEM = "It is for another kind of computer.";
const WINDOW = "It opens a window. There is nobody in front of this machine.";
const OUTSIDE = "It changes something outside this machine. I keep my hands off that.";
const LONG = "It is too long to type.";

test("an empty README has nothing", () => {
  assert.deepEqual(read(""), {
    commands: [], more: 0,
    signs: { saysWhat: false, hasCommands: false, saysNeeds: false, saysResult: false, saysFinished: false },
  });
});

test("the plain case: ids, lines, clone and cd dropped", () => {
  const reading = read(`# Lantern

A small web page that lights a lantern for every visitor.

## Getting started

You need Node 22.

${F}bash
git clone https://github.com/mira/lantern.git
cd lantern
npm ci
npm start
${F}

Then visit http://localhost:3000.
`);
  assert.deepEqual(reading.commands, [
    { id: "s1", text: "npm ci", run: "npm ci", line: 12, skip: null },
    { id: "s2", text: "npm start", run: "npm start", line: 13, skip: null },
  ]);
  assert.deepEqual(reading.signs, { saysWhat: true, hasCommands: true, saysNeeds: true, saysResult: true, saysFinished: false });
});

test("the reference: cd app joins npm ci", () => {
  assert.deepEqual(texts(setup("cd app\nnpm ci\nnpm test", ["app/package.json"])), ["cd app && npm ci", "npm test"]);
});

test("clones: one line, ssh, blanks, a fork, another folder, another repo", () => {
  for (const line of [
    "git clone https://github.com/mira/lantern.git && cd lantern && npm ci",
    "git clone git@github.com:mira/lantern.git; cd lantern; npm ci",
    "git clone <repo-url>\ncd <folder>\nnpm ci",
    "git clone <your repo url>\ncd lantern\nnpm ci",
    "git clone https://github.com/YOUR_USERNAME/lantern.git\ncd lantern\nnpm ci",
    "git clone https://github.com/username/repo.git\ncd repo\nnpm ci",
    "git clone --depth 1 -b main https://github.com/mira/lantern lamp\ncd lamp\nnpm ci",
    "gh repo clone mira/lantern\ncd lantern\nnpm ci",
    "cd path/to/lantern\nnpm ci",
    "cd lantern\nnpm ci",
  ]) assert.deepEqual(texts(setup(line)), ["npm ci"], line);
  assert.deepEqual(texts(setup("git clone https://github.com/mira/lantern\ncd lantern/web\nnpm ci", ["web/package.json"])), ["cd web && npm ci"]);
  assert.deepEqual(texts(setup("git clone https://github.com/else/oil.git\ncd oil\nmake")), ["git clone https://github.com/else/oil.git", "cd oil && make"]);
});

test("the cd after the clone is dropped even when the repo has a folder of that name", () => {
  assert.deepEqual(texts(setup("git clone https://github.com/mira/lantern\ncd lantern\npip install .", ["lantern/__init__.py"])), ["pip install ."]);
});

test("a recursive clone still fetches the submodules", () => {
  const url = "git clone --recursive https://github.com/mira/lantern";
  const reading = setup(`${url}\ncd lantern\nmake`, [".gitmodules"]);
  assert.deepEqual(texts(reading), [url, "make"]);
  assert.equal(runs(reading)[0], "git submodule update --init --recursive");
  assert.deepEqual(texts(setup(`${url}\ncd lantern\nmake`)), ["make"]);
});

test("prompts are stripped, and lines without them are output", () => {
  const reading = setup("$ npm install\nadded 120 packages in 3s\n$ npm start\n> lantern@1.0.0 start\n> node server.js\nListening on 3000", [], "console");
  assert.deepEqual(texts(reading), ["npm install", "npm start"]);
  assert.equal(reading.signs.saysResult, true);
  for (const prompt of ["$ ", "% ", "(venv) $ ", "user@host:~$ ", "user@host:~/code/lantern$ ", "[user@host lantern]$ ", "user@host ~ % ", "~/lantern $ ", "root@box:/# "]) {
    assert.deepEqual(texts(setup(`${prompt}make all`)), ["make all"], prompt);
  }
});

test("continued lines inside a session, with the second prompt", () => {
  assert.deepEqual(texts(setup("$ docker run \\\n>   -p 80:80 \\\n>   nginx\n$ make", [], "console")), ["docker run -p 80:80 nginx", "make"]);
  assert.deepEqual(texts(setup("$ npm install \\\n    left right\n$ make")), ["npm install left right", "make"]);
});

test("> as a prompt, and > as npm's own output", () => {
  assert.deepEqual(texts(setup("> npm install\n> npm start")), ["npm install", "npm start"]);
  assert.deepEqual(texts(setup("npm start\n> lantern@1.0.0 start\n> node server.js")), ["npm start"]);
  assert.deepEqual(texts(setup("cat a b \\\n> c")), ["cat a b > c"]);
});

test("# is a comment, or a root prompt when everything has it", () => {
  assert.deepEqual(texts(setup("# install everything\nnpm install # takes a while\necho 'a # b' x#y")), ["npm install", "echo 'a # b' x#y"]);
  assert.deepEqual(texts(setup("# apt-get update\n# apt-get install -y jq")), ["sudo apt-get update", "sudo apt-get install -y jq"]);
  assert.deepEqual(texts(setup("# make it shine")), []);
});

test("one unit per command: joins, quotes, heredocs, loops, brackets", () => {
  assert.deepEqual(texts(setup("npm install &&\n  npm run build\nmake")), ["npm install && npm run build", "make"]);
  assert.deepEqual(texts(setup("cat a |\n  sort\nmake")), ["cat a | sort", "make"]);
  const units = [
    "cat <<'EOF' > config.json\n{ \"a\": \"it's\" }\nnpm publish\nEOF",
    "cat <<-END\n\tx\n\tEND",
    "echo 'one\ntwo'",
    "for f in a b; do\n  echo $f\ndone",
    "if [ -f x ]; then\n  cat x\nfi",
    "(cd app\nmake)",
    "greet() {\n  echo hi\n}",
    "case $x in\n  a) echo a ;;\nesac",
    'echo "$(date\n)"',
  ];
  for (const unit of units) assert.deepEqual(texts(setup(`${unit}\nmake`)), [unit, "make"], unit);
});

test("a script piped into a shell keeps its shell, a bare shell is dropped", () => {
  assert.deepEqual(texts(setup("curl -fsSL https://a.example/i.sh | sh\nexec $SHELL\npython3\ncurl -LsSf https://b.example/i.sh | sudo bash")), [
    "curl -fsSL https://a.example/i.sh | sh", "curl -LsSf https://b.example/i.sh | sudo bash",
  ]);
});

test("an open quote doesn't swallow the rest", () => {
  assert.deepEqual(texts(setup("echo don't\nnpm ci\nmake")), ["echo don't", "npm ci", "make"]);
});

test("lines that only change the shell join the next command", () => {
  assert.deepEqual(texts(setup("python3 -m venv .venv\nsource .venv/bin/activate\npip install -r requirements.txt")), [
    "python3 -m venv .venv", "source .venv/bin/activate && pip install -r requirements.txt",
  ]);
  assert.deepEqual(texts(setup("export PORT=4000\nset -e\nnpm start\ncd web")), ["export PORT=4000 && set -e && npm start"]);
  assert.deepEqual(texts(read(`## Setup\n${block("cd web")}\nand\n${block("npm ci")}`, ["web/a"])), ["cd web && npm ci"]);
});

test("a blank variable is skipped alone and doesn't take the next command with it", () => {
  const reading = setup("cd web\nexport API_KEY=your-key\nnpm ci", ["web/a"]);
  assert.deepEqual(reading.commands.map((c) => [c.text, c.skip]), [["export API_KEY=your-key", BLANK], ["cd web && npm ci", null]]);
});

test("cd written as if from the top still finds its folder", () => {
  const reading = setup("cd client\nnpm ci\ncd server\nnpm ci", ["client/package.json", "server/package.json"]);
  assert.deepEqual(texts(reading), ["cd client && npm ci", "cd server && npm ci"]);
  assert.equal(runs(reading)[1], "{ cd server 2>/dev/null || cd ../server; } && npm ci");
  const after = setup("cd client\nnpm start\ncd ../server\nnpm start", ["client/a", "server/a"]);
  assert.equal(runs(after)[1], "{ cd ../server 2>/dev/null || cd server; } && npm start");
});

/** Types a `run` in a real folder of ours and says where it ends, relative to the root. */
function endsIn(run: string, root: string, from: string): string {
  const shell = spawnSync("bash", ["-c", `${run} && pwd -P`], { cwd: join(root, from), encoding: "utf8" });
  return shell.status === 0 ? relative(root, shell.stdout.trim()) : `failed: ${shell.stderr}`;
}

test("a cd ends in the same folder, whether the command before it stayed as a server or not", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "momos-cd-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = ["api/a", "web/a", "docs/a", "packages/ui/a", "packages/ui/src/a", "src/a"];
  for (const file of files) mkdirSync(join(root, file, ".."), { recursive: true });
  // The block's own commands, then the folders he may be in before the last one, then where it must end.
  const cases: [string, string[], string][] = [
    ["cd api\npython3 app.py\ncd ../web", ["api", ""], "web"],
    ["cd api; uvicorn main:app\ncd ../web", ["api", ""], "web"],
    ["cd api\ngo run .\ncd ..", ["api", ""], ""],
    ["cd api\ngo run .\ncd ..\ncd web", ["api", ""], "web"],
    ["cd api\nflask run\ncd ../web\nnode build.js\ncd ../docs", ["web", ""], "docs"],
    ["cd packages/ui\ncargo run\ncd ../..", ["packages/ui", ""], ""],
    ["cd packages/ui\ncargo run\ncd src", ["packages/ui", ""], "packages/ui/src"],
    ["cd api\npython3 app.py\npython3 check.py\ncd ../web", ["api", ""], "web"],
    ["cd api\npython3 app.py\ngit clone https://github.com/mira/lantern.git\ncd lantern", ["api", ""], ""],
  ];
  for (const [body, places, end] of cases) {
    const last = setup(`${body}\ntrue --last`, files).commands.at(-1)!;
    assert.match(last.run, / && true --last$/, body);
    for (const place of places) assert.equal(endsIn(last.run, root, place), end, `${body} from "${place}": ${last.run}`);
  }
  assert.equal(setup("cd api\npython3 app.py\ncd ../web\nnode build.js", files).commands[1]?.text, "cd ../web && node build.js");
});

test("sections: contributing, deploy, release, reference are not listed", () => {
  const part = (title: string, command: string): string => `## ${title}\n\n${block(command)}\n`;
  const reading = read(
    `# Release Runner\n\n${part("Installation", "npm ci")}${part("Usage", "npm start")}${part("Tests", "npm test")}` +
      `${part("Contributing", "make hooks")}### Development setup\n\n${block("make dev")}\n${part("Deployment", "make ship")}` +
      `${part("Troubleshooting", "rm -rf node_modules")}${part("API reference", "curl x")}${part("Uninstall", "make remove")}${part("Architecture", "make graph")}`,
  );
  assert.deepEqual(texts(reading), ["npm ci", "npm start", "npm test"]);
});

test("blocks before the first setup heading count, and other headings only as a last resort", () => {
  assert.deepEqual(texts(read(`# Lantern\n\n${block("npx lantern")}\n## Install\n\n${block("npm ci")}`)), ["npx lantern", "npm ci"]);
  assert.deepEqual(texts(read(`# L\n## Install\nSee below.\n## Deploy\n${block("make ship")}\n## Architecture\n${block("make graph")}\n## More\n${block("make x")}`)), ["make graph"]);
  assert.deepEqual(texts(read(`# L\n## Deploy\n${block("make ship")}`)), []);
});

test("fences: only shell, or unmarked with a known tool", () => {
  const other = ["json", "yaml", "js", "python", "env", "text", "diff", "powershell", "cmd", "bat"];
  for (const lang of other) assert.deepEqual(texts(setup("npm install", [], lang)), [], lang);
  for (const lang of ["sh", "bash", "shell", "zsh", "console", "shell-session", "terminal", "Bash", "bash title=\"x\"", "{.bash}", ""]) {
    assert.deepEqual(texts(setup("npm install", [], lang)), ["npm install"], lang);
  }
  assert.deepEqual(texts(setup("./run.sh --fast", [], "")), ["./run.sh --fast"]);
  assert.deepEqual(texts(setup("src/\n├── index.ts\n└── a.ts", [], "")), []);
  assert.deepEqual(texts(setup("Hello from the lantern", [], "")), []);
  assert.deepEqual(texts(setup("C:\\> npm install", [], "")), []);
  assert.deepEqual(texts(setup("PORT=3000\nNAME=x")), []);
});

test("fences with tildes, in lists and quotes, CRLF, BOM, hard spaces", () => {
  assert.deepEqual(texts(read(`## Setup\n~~~sh\nnpm ci\n~~~\n`)), ["npm ci"]);
  assert.deepEqual(texts(read(`## Setup\n1. Install:\n\n   ${F}bash\n   npm ci\n   ${F}\n2. ${F}bash\n   npm start\n   ${F}\n`)), ["npm ci", "npm start"]);
  assert.deepEqual(texts(read(`## Setup\n> ${F}bash\n> npm ci\n> make\n> ${F}\n`)), ["npm ci", "make"]);
  const reading = read(`\uFEFF## Setup\r\n${F}bash\r\nnpm\u00A0ci\r\n${F}\r\n`);
  assert.deepEqual(reading.commands[0], { id: "s1", text: "npm ci", run: "npm ci", line: 3, skip: null });
});

test("indented code counts only when no fence has commands", () => {
  assert.deepEqual(texts(read("Install\n=======\n\n    npm ci\n    npm start\n\nDone.")), ["npm ci", "npm start"]);
  assert.deepEqual(texts(read(`## Install\n\n    make old\n\n${block("npm ci")}`)), ["npm ci"]);
});

test("without any block, commands in a sentence are read, but earn no point", () => {
  const reading = read("# L\n\n## Setup\n\nYou need `node` 22. Run `npm install`, then `npm start`. Don't use `yarn install`.");
  assert.deepEqual(texts(reading), ["npm install", "npm start"]);
  assert.equal(reading.commands[0]?.line, 5);
  assert.equal(reading.signs.hasCommands, false);
});

test("npm, yarn, pnpm, bun: the lockfile decides, else npm", () => {
  const body = "npm install\n# or\nyarn\n# or\npnpm install\n# or\nbun install";
  assert.deepEqual(texts(setup(body)), ["npm install"]);
  assert.deepEqual(texts(setup(body, ["yarn.lock"])), ["yarn"]);
  assert.deepEqual(texts(setup(body, ["pnpm-lock.yaml"])), ["pnpm install"]);
  assert.deepEqual(texts(setup(body, ["bun.lock"])), ["bun install"]);
  const tabs = `## Install\n\n### npm\n${block("npm install\nnpm run dev")}\n### Yarn\n${block("yarn\nyarn dev")}\n### pnpm\n${block("pnpm i\npnpm dev")}`;
  assert.deepEqual(texts(read(tabs)), ["npm install", "npm run dev"]);
  assert.deepEqual(texts(read(tabs, ["pnpm-lock.yaml"])), ["pnpm i", "pnpm dev"]);
  assert.deepEqual(texts(setup("npm install\nyarn install\nnpm run dev\nyarn dev", ["yarn.lock"])), ["yarn install", "yarn dev"]);
});

test("another package manager for another job stays", () => {
  assert.deepEqual(texts(setup("npm install -g pnpm\npnpm install", ["pnpm-lock.yaml"])), ["npm install -g pnpm", "pnpm install"]);
  assert.deepEqual(texts(setup("npm ci\ncd web\nyarn", ["package-lock.json", "web/yarn.lock"])), ["npm ci", "cd web && yarn"]);
});

test("uv or pip: the lockfile decides", () => {
  const text = `## Install\n${block("uv sync")}\nor with pip:\n${block("pip install -e .")}`;
  assert.deepEqual(texts(read(text, ["uv.lock"])), ["uv sync"]);
  assert.deepEqual(texts(read(text)), ["pip install -e ."]);
});

test("the cd survives when its alternative goes", () => {
  assert.deepEqual(texts(setup("cd web\nnpm install\n# or\nyarn install", ["web/yarn.lock"])), ["cd web && yarn install"]);
});

test("\"or\" between blocks takes one", () => {
  assert.deepEqual(texts(read(`## Run\n${block("npm install\nnpm start")}\nOr, with more output:\n${block("npm run dev")}`)), ["npm install", "npm start"]);
  assert.deepEqual(texts(read(`## Run\n${block("npm install\nnpm start")}\nThen the tests:\n${block("npm test")}`)), ["npm install", "npm start", "npm test"]);
});

test("Docker or local: local. Docker alone: Docker. A database in Docker stays", () => {
  const docker = block("docker compose up");
  const local = block("npm ci\nnpm start");
  assert.deepEqual(texts(read(`## Run\n### With Docker\n${docker}\n### Locally\n${local}`)), ["npm ci", "npm start"]);
  assert.deepEqual(texts(read(`## Setup\n### Option A: Docker (recommended)\n${docker}\n### Option B: Local\n${local}`)), ["npm ci", "npm start"]);
  assert.deepEqual(texts(read(`## Run with Docker\n${docker}\n## Install\n${local}`)), ["npm ci", "npm start"]);
  assert.deepEqual(texts(read(`## Run\n${docker}`)), ["docker compose up"]);
  assert.deepEqual(texts(read(`## Setup\nStart the database with Docker:\n${block("docker compose up -d db")}\nThen:\n${local}`)), ["docker compose up -d db", "npm ci", "npm start"]);
});

test("operating systems: Linux wins, and tabs in details work", () => {
  const reading = read(`## Install\n<details>\n<summary>macOS</summary>\n\n${block("brew install jq")}\n</details>\n<details>\n<summary>Ubuntu</summary>\n\n${block("sudo apt-get install -y jq")}\n</details>\n<details>\n<summary>Windows</summary>\n\n${block("choco install jq")}\n</details>\n\n${block("make")}`);
  assert.deepEqual(texts(reading), ["sudo apt-get install -y jq", "make"]);
});

test("two jobs with two tools are no alternatives", () => {
  const reading = read(`## Setup\nInstall the server with pip:\n${block("pip install -r requirements.txt")}\nInstall the page with npm:\n${block("npm ci")}`);
  assert.deepEqual(texts(reading), ["pip install -r requirements.txt", "npm ci"]);
});

test("exact repeats are listed once, but not in another folder", () => {
  assert.deepEqual(texts(read(`## Install\n${block("npm ci")}\n## Development\n${block("npm ci\nnpm run dev")}`)), ["npm ci", "npm run dev"]);
  assert.deepEqual(texts(setup("npm ci\ncd web\nnpm ci", ["web/a"])), ["npm ci", "cd web && npm ci"]);
});

test("what he skips, and why", () => {
  const cases: [string, string][] = [
    ["lantern <file>", BLANK], ["curl -H 'X-Key: YOUR_KEY' localhost", BLANK], ["cp a path/to/b", BLANK], ["lantern [options]", BLANK],
    ["lantern {name}", BLANK], ["lantern ...", BLANK], ["export KEY=sk-...", BLANK], ["KEY=your-key npm start", BLANK],
    ["brew install jq", SYSTEM], ["sudo dnf install jq", SYSTEM], ["pacman -S jq", SYSTEM], ["winget install jq", SYSTEM],
    ["vim .env", WINDOW], ["code .", WINDOW], ["open http://localhost:3000", WINDOW], ["xdg-open index.html", WINDOW],
    ["git push origin main", OUTSIDE], ["git commit -m x", OUTSIDE], ["npm publish", OUTSIDE], ["npm login", OUTSIDE], ["gh pr create", OUTSIDE],
    ["npx vercel --prod", OUTSIDE], ["fly deploy", OUTSIDE], ["terraform apply", OUTSIDE], ["make && kubectl apply -f x", OUTSIDE],
    ["sudo reboot", OUTSIDE], ["npm run deploy", OUTSIDE], [`echo ${"a".repeat(2000)}`, LONG],
  ];
  for (const [command, why] of cases) {
    const found = setup(command).commands;
    assert.equal(found.length, 1, command);
    assert.equal(found[0]?.skip, why, command);
    assert.ok(Buffer.byteLength(found[0]?.run ?? "") <= 2000);
  }
});

test("what looks like a blank but isn't", () => {
  for (const command of ["go test ./...", "pip install '.[dev]'", "pip install .[dev]", "echo ${HOME}", "[ -f .env ] || cp .env.example .env", "sort < in.txt > out.txt", "gh --version", "git status", "cat <<EOF > a.html\n<html>\nEOF"]) {
    assert.deepEqual(setup(command).commands.map((c) => [c.text, c.skip]), [[command, null]], command);
  }
});

test("smart quotes stay in the text and are repaired in what he types", () => {
  const command = setup("git config user.name “Mira” –global").commands[0];
  assert.equal(command?.text, "git config user.name “Mira” –global");
  assert.equal(command?.run, 'git config user.name "Mira" --global');
});

test("at most ten, and more counts the runnable rest", () => {
  const reading = setup([...Array.from({ length: 13 }, (_, i) => `make step${i}`), "vim x"].join("\n"));
  assert.equal(reading.commands.length, 10);
  assert.equal(reading.commands[9]?.id, "s10");
  assert.equal(reading.more, 3);
});

test("comments in HTML and front matter are not read", () => {
  assert.deepEqual(texts(read(`---\ntitle: x\n---\n## Setup\n<!--\n${block("make secret")}-->\n${block("make")}`)), ["make"]);
});

test("a Python README as people write them", () => {
  const reading = read(`# Lantern 🏮

[![CI](https://github.com/mira/lantern/actions/workflows/ci.yml/badge.svg)](https://x.example)

> Turns a folder of notes into a small lantern festival.

## 📋 Prerequisites

- Python 3.11+

## 🚀 Quick Start

**1. Install dependencies**

${block("python -m venv venv\nsource venv/bin/activate  # On Windows: venv\\Scripts\\activate\npip install -r requirements.txt")}
**2. Configure**

${block("cp .env.example .env\nnano .env")}
**3. Run**

${block("python main.py")}
You should see a lantern.
`);
  assert.deepEqual(reading.commands.map((c) => [c.text, c.skip]), [
    ["python -m venv venv", null], ["source venv/bin/activate && pip install -r requirements.txt", null],
    ["cp .env.example .env", null], ["nano .env", WINDOW], ["python main.py", null],
  ]);
  assert.deepEqual(reading.signs, { saysWhat: true, hasCommands: true, saysNeeds: true, saysResult: true, saysFinished: false });
});

test("saysWhat", () => {
  const says = (text: string): boolean => read(text).signs.saysWhat;
  assert.ok(says("# L\n\nKnits a lantern out of your git history."));
  assert.ok(says('<p align="center">Knits a lantern out of your git history.</p>'));
  assert.ok(!says("# A long heading that says a lot about the project"));
  assert.ok(!says("# L\n\n![a long description of the picture](a.png)\n\n[Docs](https://a.example) | [Website and blog](https://b.example) | [Chat with us](https://c.example)"));
  assert.ok(!says("# L\n\n## Install\n\nRun the following command to install the dependencies."));
  assert.ok(!says(`# L\n${"- a\n".repeat(16)}\nKnits a lantern out of your git history, really.`));
});

test("saysNeeds", () => {
  const says = (text: string): boolean => read(text).signs.saysNeeds;
  for (const yes of ["## Requirements\n- a", "You'll need a compiler.", "Requires Docker.", "Works with Node 22.", "Python >= 3.11", "Install Docker first."]) assert.ok(says(yes), yes);
  for (const no of ["Fast and small.", "It requires no configuration.", "## Install"]) assert.ok(!says(no), no);
});

test("saysResult", () => {
  const says = (text: string): boolean => read(text).signs.saysResult;
  for (const yes of ["![The page](docs/page.png)", "Open http://localhost:3000", "It listens on port 8080.", "You should see a lantern.", `Output:\n\n${block("lit", "text")}`, '<img src="docs/shot.png">']) assert.ok(says(yes), yes);
  for (const no of ["![build](https://img.shields.io/x.svg)", "![logo](logo.svg)", "Uses postgres://localhost:5432/x", "Fast and small."]) assert.ok(!says(no), no);
});

test("saysFinished is only a statement about the project", () => {
  const says = (text: string): boolean => read(text).signs.saysFinished;
  for (const yes of ["This project is finished.", "This repository has been archived.", "It is no longer actively maintained.", "Lantern is feature complete.", "The library is in maintenance mode.", "Lantern is finished."]) assert.ok(says(yes), yes);
  for (const no of ["This project is not finished.", "When the build is finished, open it.", "Logs are archived daily.", "Once this project is complete we celebrate.", "The download is finished."]) assert.ok(!says(no), no);
});

test("hostile input stays fast and within limits", () => {
  const nasty = [
    "`".repeat(200_000), "#".repeat(200_000), " ".repeat(200_000), "![".repeat(100_000), "<".repeat(200_000), "> ".repeat(100_000),
    "## Setup\n".repeat(20_000), `## Setup\n${F}bash\n${"echo 'a\n".repeat(25_001)}`, `## Setup\n${F}bash\n${"cat <<EOF\n".repeat(20_000)}`,
    `## Setup\n${F}bash\n${"(".repeat(190_000)}`, `## Setup\n${F}bash\n${"a && ".repeat(38_000)}`, `## Setup\n${`${F}bash\ncd a\n# or\n${F}\n`.repeat(8000)}`,
    `## Setup\n${`${F}bash\ngit clone x\n${F}\n`.repeat(8000)}`, `## Setup\n${Array.from({ length: 9000 }, (_, i) => `### npm\n${F}bash\nnpm run a${i}\n${F}\n`).join("")}`,
    `## Setup\n${"`npm run x` ".repeat(18_000)}`, `## Setup\n${F}bash\n${"make \\\n".repeat(28_000)}`, "this project ".repeat(15_000), "[a](".repeat(50_000),
    `## Setup\n${F}bash\n${"echo “a” –b\n".repeat(16_000)}`, "<!--".repeat(50_000), "\u0000\uD800".repeat(1000),
    `## Setup\n${F}sh\n${"cd a\n".repeat(5000)}`, `## Setup\n${F}sh\n${`${"cd a && ".repeat(900)}cd a\n`.repeat(25)}`,
    ...["-->\\\n", "if a; then\n", "for a in b; do\n", "| a |\n", "(cat <<EOF\n"].map((line) => `## Setup\n${F}sh\n${line.repeat(16_000)}`),
    `## Setup\n${`${F}sh\n${"if a; then\n".repeat(150)}${F}\n`.repeat(33)}`, `${`## Install\n${F}\ngit clone x/lantern\n${F}\n`.repeat(1250)}`,
    `${"`a<!--".repeat(1300)}\n`.repeat(25),
  ];
  const files = Array.from({ length: 50_000 }, (_, i) => `a/b${i % 500}/c${i}.ts`);
  for (const text of nasty) {
    // Processor time, not the clock: a busy computer must not fail this. Usually below 400 ms.
    const start = process.cpuUsage();
    const reading = read(text, files);
    const { user, system } = process.cpuUsage(start);
    const took = Math.round((user + system) / 1000);
    assert.ok(took < 5000, `${JSON.stringify(text.slice(0, 40))} took ${took} ms`);
    assert.ok(reading.commands.length <= 10);
    for (const command of reading.commands) assert.ok(Buffer.byteLength(command.run) <= 2000 && command.line >= 1);
  }
});

test("neutral headings after a list of needs or a clone are read", () => {
  const parts = `## Backend\n${block("pip install -r requirements.txt\npython3 app.py")}\n## Frontend\n${block("npm ci\nnpm start")}`;
  const four = ["pip install -r requirements.txt", "python3 app.py", "npm ci", "npm start"];
  assert.deepEqual(texts(read(`# L\n## Prerequisites\n- Node 22\n\n${parts}`)), four);
  assert.deepEqual(texts(read(`# L\n## Prerequisites\n${block("node --version")}\n${parts}`)), ["node --version", ...four]);
  assert.deepEqual(texts(read(`# L\n## Installation\n${block("git clone https://github.com/mira/lantern\ncd lantern")}\n${parts}`)), four);
  assert.deepEqual(texts(read(`# L\n## Installation\n${block("npm ci")}\n${parts}`)), ["npm ci"], "a setup of its own is enough");
});

test("the venv of this system is activated, in whatever order the systems come", () => {
  const typed = ["python -m venv venv", "source venv/bin/activate && pip install -r requirements.txt"];
  const unix = "source venv/bin/activate";
  const windows = "venv\\Scripts\\activate";
  const end = "pip install -r requirements.txt";
  assert.deepEqual(texts(setup(`python -m venv venv\n# macOS/Linux\n${unix}\n# Windows\n${windows}\n${end}`)), typed);
  assert.deepEqual(texts(setup(`python -m venv venv\n${unix}\n# or on Windows\n${windows}\n\n${end}`)), typed);
  assert.deepEqual(texts(setup(`python -m venv venv\n# Windows\n${windows}\n# macOS/Linux\n${unix}\n${end}`)), typed);
  const make = `## Setup\n${block("python -m venv venv")}`;
  const sections = [`### macOS / Linux\n${block(unix)}`, `### Windows\n${block(windows)}`];
  for (const order of [sections, [...sections].reverse()]) {
    assert.deepEqual(texts(read(`${make}\n${order.join("\n")}\n## Install\n${block(end)}`)), typed);
  }
});

test("unmarked blocks: make all and the tools of smart contracts", () => {
  const bare = (body: string): string[] => texts(setup(body, [], ""));
  assert.deepEqual(bare("./configure\nmake all\nmake install"), ["./configure", "make all", "make install"]);
  assert.deepEqual(bare("npm install\nforge build\nnpm start"), ["npm install", "forge build", "npm start"]);
  assert.deepEqual(bare("forge build\nforge test"), ["forge build", "forge test"]);
  assert.deepEqual(bare("make all the lanterns shine"), []);
});

test("publishing and deploying are not typed, their harmless neighbours are", () => {
  for (const command of [
    "firebase deploy", "npx firebase-tools@latest deploy --only hosting", "npx wrangler pages deploy dist", "pnpm dlx vercel", "yarn dlx vercel",
    "bun x vercel", "npm exec -- vercel", "npx vercel@latest deploy", "railway up", "npx netlify-cli deploy", "surge dist", "eas build",
    "mvn deploy", "./mvnw clean deploy", "./gradlew publish", "gradle :lib:publishPlugins", "python -m twine upload dist/*",
    "docker compose push", "docker-compose push", "supabase login", "stripe login", "huggingface-cli login", "pnpm release", "yarn release",
  ]) assert.deepEqual(setup(command).commands.map((c) => c.skip), [OUTSIDE], command);
  for (const command of [
    "docker compose up", "npx hardhat test", "npx serve@latest dist", "pnpm dlx tsx a.ts", "firebase emulators:start", "supabase start", "mvn package",
    "./gradlew publishToMavenLocal", "npx wrangler dev", "npx wrangler pages dev dist", "python -m pytest", "npx @acme/tool@1 x", "cargo build --release",
  ]) assert.deepEqual(setup(command).commands.map((c) => c.skip), [null], command);
});

test("a release that is built or installed is part of the setup", () => {
  for (const title of ["Build for release", "Installing the latest release", "Build a release version"]) {
    const reading = read(`# L\n## ${title}\n${block("cargo build --release")}\n## Run\n${block("./target/release/lantern")}`);
    assert.deepEqual(texts(reading), ["cargo build --release", "./target/release/lantern"], title);
  }
  for (const title of ["Releasing", "Release process", "Build and deploy"]) {
    assert.deepEqual(texts(read(`# L\n## ${title}\n${block("make ship")}\n## Run\n${block("npm start")}`)), ["npm start"], title);
  }
});

test("what is typed into psql is not a shell command", () => {
  assert.deepEqual(texts(setup("psql postgres\nCREATE DATABASE lantern;\n\\q\nnpm start")), ["psql postgres", "npm start"]);
});

test("a comment mark inside inline code hides nothing", () => {
  const reading = read(`# L\n\nWe strip \`<!--\` markers.\n\n## Setup\n${block("npm install\nnpm start")}`);
  assert.deepEqual(texts(reading), ["npm install", "npm start"]);
  assert.equal(reading.signs.hasCommands, true);
});
