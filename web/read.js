// The page where a README is only read: an editor at one side, what he makes of it at the other.
// The first half is pure and tested.

import { $, addCopyButtons, calm, clothHeight, copyText, knitAll, knitCloth, make } from "./kit.js";

/** As in src/server.ts. */
export const MAX_README = 200_000;

// ---------------------------------------------------------------- samples

const NOTE = "<!-- A sample from the Momos page. This project is invented. -->";

export const SAMPLES = {
  good: {
    name: "Sample: kettle-log",
    text: `# Kettle Log

Kettle Log is a command line tool that writes down when you boiled water, and for what.

You need Node.js 22 or newer.

## Install

\`\`\`sh
npm ci
npm link
\`\`\`

## Use

\`\`\`sh
kettle add "green tea" --minutes 3
kettle list
\`\`\`

\`kettle list\` prints one line for each cup:

\`\`\`text
09:12  green tea  3 min
11:40  black tea  4 min
\`\`\`

\`--minutes\` sets the time, and \`--json\` prints the list as JSON.

## Test

\`\`\`sh
npm test
\`\`\`

${NOTE}
`,
  },
  faults: {
    name: "Sample: sock-pairs",
    text: `# Sock Pairs

Sock Pairs is a browser game about a drawer that is never complete.

## Getting started

Easy, just do this:

\`\`\`sh
brew install redis
export SOCK_API_KEY=your-key-here
npm install
npm run dev
open http://localhost:3000
\`\`\`

## Development

\`\`\`sh
code .
npm run build
git push origin main
\`\`\`

It works on my machine.

${NOTE}
`,
  },
  words: {
    name: "Sample: lamp-choir",
    text: `# Lamp Choir

A small game in which four desk lamps sing when you click them.

## Running it

Install the dependencies with your favourite package manager. Then start the
development server, and open the page it tells you about. Everything else should
be clear from the code.

## Controls

Click a lamp to make it sing. Press the space bar to make it stop.

${NOTE}
`,
  },
};

// ---------------------------------------------------------------- pure helpers

const number = (value) => value.toLocaleString("en-US");
const many = (count, one, more = `${one}s`) => `${number(count)} ${count === 1 ? one : more}`;

export function countText(text) {
  if (text === "") return "";
  const over = text.length - MAX_README;
  if (over > 0) return `${many(over, "character")} too many`;
  return `${many(text.split("\n").length, "line")}, ${many(text.length, "character")}`;
}

/** Why there is no point in sending it, or "". */
export function complaint(text) {
  if (text.trim() === "") return "There is nothing in it yet.";
  if (text.length > MAX_README) return `That is ${number(text.length)} characters. He reads at most ${number(MAX_README)}.`;
  return "";
}

/** What changed between two lists of lines: replace `drop` lines from `start` with `add`. */
export function changeOf(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { start, drop: before.length - start - end, add: after.slice(start, after.length - end) };
}

/** What to say when there is no reading. `status` 0: nobody answered. */
export function failureText(status, message) {
  if (status === 0) return "I can't reach my own server. Your text is still here, so try again in a moment.";
  return message || "Something broke on my side. Your text is still here.";
}

export function totals(groups) {
  const sum = (key) => groups.reduce((total, group) => total + group[key], 0);
  return { got: sum("got"), max: sum("max") };
}

/** One knitted row for each command: zigzag if he would type it, plain grey if not. */
export function swatchBands(reading) {
  const { got, max } = totals(reading.groups);
  const rows = reading.commands.flatMap(({ skip }) => [
    skip ? { plain: 3, ground: "#8f9a98" } : { pattern: "zigzag", rows: 3, color: "lime", ground: "forest" },
    { plain: 1, ground: "forest" },
  ]);
  return [{ plain: 1, ground: "forest" }, { word: `${got}/${max}`, color: "cream", ground: "forest" }, { plain: 1, ground: "forest" }, ...rows, { plain: 1, ground: "forest" }];
}

/** The advice as a list for an issue or a notebook, or "". */
export function adviceText(groups) {
  return groups.flatMap(({ marks }) => marks).filter(({ advice }) => advice).map(({ advice }) => `- [ ] ${advice}`).join("\n");
}

/** What was spoken when the answer came. */
export function spoken(reading) {
  const typed = reading.commands.filter(({ skip }) => !skip).length;
  const { got, max } = totals(reading.groups);
  return `He has read it. He would type ${many(typed, "command")} and leave ${reading.commands.length - typed} alone. ${got} of ${max} points.`;
}

/** How many lines of the README a command covers, as far as its text shows. */
export const linesOf = ({ text }) => text.split("\n").length;

// ---------------------------------------------------------------- the page

async function send(text) {
  try {
    const response = await fetch("/api/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ readme: text }),
      signal: AbortSignal.timeout(15000),
    });
    return { status: response.status, wait: Number(response.headers.get("Retry-After")) || 0, data: await response.json().catch(() => null) };
  } catch {
    return { status: 0, wait: 0, data: null };
  }
}

function start() {
  const [field, mirror, scroller, editor, pane, body] =
    [$("reader-text"), $("reader-mirror"), $("reader-scroller"), $("reader-form"), $("reading"), $("reading-body")];
  const [submit, problem, note] = [$("reader-submit"), $("reader-problem"), $("reader-note")];
  let lines = [];
  let answer = null; // { text, reading }
  let busy = false;
  let waiting = 0;
  let swatch = null;

  // ------------------------------------------------------------ the editor

  /** Keeps one element per line under the field. Only what changed is touched. */
  function follow() {
    const next = field.value.split("\n");
    const { start: from, drop, add } = changeOf(lines, next);
    for (let i = 0; i < drop; i += 1) mirror.children[from].remove();
    const fresh = document.createDocumentFragment();
    for (const line of add) fresh.append(make("div", "ln", line));
    mirror.insertBefore(fresh, mirror.children[from] ?? null);
    lines = next;
    $("reader-count").textContent = countText(field.value);
    $("reader-count").classList.toggle("over", field.value.length > MAX_README);
    age();
  }

  /** An answer about another text than the one in the field is old. */
  function age() {
    const old = answer !== null && answer.text !== field.value;
    pane.classList.toggle("old", old);
    $("reading-stale").hidden = !old;
    for (const button of pane.querySelectorAll(".jump")) button.disabled = old;
    paint(old ? [] : answer?.reading.commands ?? []);
  }

  function paint(commands) {
    for (const line of mirror.querySelectorAll(".typed, .left, .here, .picked")) line.className = "ln";
    for (const command of commands) {
      for (let i = 0; i < linesOf(command); i += 1) mirror.children[command.line - 1 + i]?.classList.add(command.skip ? "left" : "typed");
    }
  }

  function light(command, name) {
    for (const line of mirror.querySelectorAll(`.${name}`)) line.classList.remove(name);
    if (command === null || pane.classList.contains("old")) return;
    for (let i = 0; i < linesOf(command); i += 1) mirror.children[command.line - 1 + i]?.classList.add(name);
    const first = mirror.children[command.line - 1];
    if (!first) return;
    // Only the editor scrolls, and only if the line can't be seen.
    const [top, high] = [first.offsetTop, scroller.clientHeight];
    if (top < scroller.scrollTop + 20 || top + 60 > scroller.scrollTop + high) scroller.scrollTo({ top: Math.max(0, top - high / 3), behavior: calm() ? "auto" : "smooth" });
  }

  function pick(command) {
    if (pane.classList.contains("old")) return;
    light(command, "picked");
    mark(command.line);
    const narrow = window.matchMedia("(max-width: 900px)").matches;
    if (narrow) editor.scrollIntoView({ block: "start", behavior: calm() ? "auto" : "smooth" });
    // On a phone this would open the keyboard.
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const at = lines.slice(0, command.line - 1).reduce((sum, line) => sum + line.length + 1, 0);
    field.focus({ preventScroll: true });
    field.setSelectionRange(at, at);
  }

  /** The other way round: the command that stands where the cursor is. */
  function mark(line) {
    for (const row of pane.querySelectorAll(".cmd")) row.classList.toggle("on", line >= Number(row.dataset.line) && line <= Number(row.dataset.end));
  }

  let before = null;
  /** Puts another text in, and offers the old one back if it was somebody's own. */
  function put(text, name) {
    const own = field.value;
    const mine = own.trim() !== "" && !Object.values(SAMPLES).some((sample) => sample.text === own);
    before = mine && own !== text ? { text: own, name: $("reader-name").textContent } : null;
    field.value = text;
    $("reader-name").textContent = name;
    problem.textContent = "";
    follow();
    scroller.scrollTop = 0;
    for (const button of document.querySelectorAll("[data-sample]")) button.setAttribute("aria-pressed", String(SAMPLES[button.dataset.sample].text === text));
    note.replaceChildren();
    if (before) {
      const back = make("button", "button small", "Put it back");
      back.type = "button";
      back.addEventListener("click", () => {
        const { text: old, name: oldName } = before;
        put(old, oldName);
        before = null;
        note.replaceChildren();
        field.focus();
      });
      note.append("Your text made room for this one.", back);
    }
  }

  function open(file) {
    if (!file) return;
    // A character takes at most three bytes in the file for each unit that counts here.
    if (file.size > MAX_README * 3) {
      problem.textContent = `${file.name} is too long. He reads at most ${number(MAX_README)} characters.`;
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("error", () => (problem.textContent = `The browser could not open ${file.name}.`));
    reader.addEventListener("load", () => {
      const text = String(reader.result).replace(/\r\n?/g, "\n");
      if (text.includes("\0")) {
        problem.textContent = `${file.name} is not a text.`;
        return;
      }
      put(text, file.name);
      problem.textContent = text.trim() === "" || text.length > MAX_README ? complaint(text) : "";
      submit.focus({ preventScroll: true });
    });
    reader.readAsText(file);
  }

  // ------------------------------------------------------------ the answer

  function row(command) {
    const jump = make("button", "jump", String(command.line));
    jump.type = "button";
    jump.setAttribute("aria-label", `Line ${command.line}, show it in the text`);
    const item = make("li", "cmd", jump, make("code", "", command.text), command.skip ? make("p", "why", command.skip) : null);
    Object.assign(item.dataset, { line: command.line, end: command.line + linesOf(command) - 1 });
    item.addEventListener("click", () => {
      // Somebody who selects the command wants to copy it.
      if (String(window.getSelection()) === "") pick(command);
    });
    for (const event of ["mouseenter", "focusin"]) item.addEventListener(event, () => light(command, "here"));
    for (const event of ["mouseleave", "focusout"]) item.addEventListener(event, () => light(null, "here"));
    return item;
  }

  function markRow({ got, max, reason, advice }) {
    const lost = got < max;
    return make("li", lost ? "lost" : "kept", make("b", "", `${got}/${max}`),
      make("div", "", make("p", "", reason), advice ? make("p", "do", advice.replaceAll("`", "")) : null));
  }

  function group({ title, got, max, marks }) {
    const meter = make("progress", `meter${got === max ? "" : got * 2 < max ? " low" : " some"}`);
    Object.assign(meter, { max, value: got });
    meter.setAttribute("aria-hidden", "true");
    return make("section", "marks", make("h4", "", make("span", "", title), make("span", "", `${got} of ${max}`)), meter,
      make("ul", "", ...[...marks].sort((a, b) => (a.got - a.max) - (b.got - b.max)).map(markRow)));
  }

  function show(reading) {
    const typed = reading.commands.filter(({ skip }) => !skip);
    const left = reading.commands.filter(({ skip }) => skip);
    const { got, max } = totals(reading.groups);
    const canvas = make("canvas", "swatch");
    canvas.setAttribute("aria-hidden", "true");
    const { kind, label, about } = reading.project;
    const advice = adviceText(reading.groups);

    const parts = [
      make("div", "verdict", canvas, make("div", "",
        make("h3", "", kind === "other" ? "I can't tell what it is." : `I take it for ${label}.`),
        about ? make("blockquote", "", `"${about}"`) : null,
        make("p", "sum", `${got} of the ${max} points that the text alone can earn.`),
        reading.commands.length > 0 ? make("p", "key", "On the swatch, each zigzag is a command I would type. Grey is one I wouldn't.") : null)),
    ];

    if (typed.length > 0) {
      parts.push(make("section", "part", make("h3", "", `I would type ${many(typed.length, "command")}${typed.length > 1 ? ", in this order" : ""}`), make("ol", "typing", ...typed.map(row)),
        reading.more > 0 ? make("p", "", `And ${reading.more} more that I wouldn't get to. I stop after ten.`) : null,
        make("p", "", "I typed none of it, so I don't know whether it works.")));
    } else {
      parts.push(make("section", "part", make("h3", "", left.length > 0 ? "I would type none of it" : "I found no command"),
        make("p", "", left.length > 0
          ? "Every command I found is one I leave alone. In a trial there would be nothing to judge."
          : "I read commands from Markdown, best from code blocks that start with three backticks. Steps that are only described in words I don't find, and a stranger has to guess them.")));
    }
    if (left.length > 0) parts.push(make("section", "part", make("h3", "", `I would leave ${many(left.length, "command")} alone`), make("ol", "leaving", ...left.map(row))));

    const marks = make("section", "part", make("h3", "", advice ? "What it would lose" : "Nothing to complain about"), ...reading.groups.map(group));
    if (advice) {
      const copy = make("button", "button", "Copy the advice as a list");
      copy.type = "button";
      copy.addEventListener("click", async () => {
        copy.textContent = (await copyText(advice)) ? "Copied" : "The browser won't let me copy";
        setTimeout(() => (copy.textContent = "Copy the advice as a list"), 1500);
      });
      marks.append(copy);
    }
    parts.push(marks);

    swatch?.destroy();
    body.replaceChildren(...parts);
    const bands = swatchBands(reading);
    canvas.style.height = `${clothHeight(bands, 4)}px`;
    swatch = knitCloth(canvas, { bands, size: 4 });
  }

  // ------------------------------------------------------------ asking

  function label() {
    submit.textContent = busy ? "Reading" : waiting > 0 ? `Wait ${waiting} s` : "Read it";
    submit.setAttribute("aria-disabled", String(busy || waiting > 0));
  }

  function holdOn(seconds) {
    waiting = seconds;
    label();
    const timer = setInterval(() => {
      waiting -= 1;
      if (waiting <= 0) {
        clearInterval(timer);
        problem.textContent = "";
      }
      label();
    }, 1000);
  }

  async function read() {
    if (busy || waiting > 0) return;
    const text = field.value;
    problem.textContent = complaint(text);
    if (problem.textContent !== "") {
      field.focus();
      return;
    }
    busy = true;
    label();
    const { status, wait, data } = await send(text);
    busy = false;
    label();
    if (status !== 200 || !data) {
      problem.textContent = failureText(status, data?.error?.message);
      if (status === 429) holdOn(Math.max(1, wait));
      return;
    }
    answer = { text, reading: data };
    show(data);
    age();
    $("reading-status").textContent = spoken(data);
    if (pane.getBoundingClientRect().top > window.innerHeight * 0.6) pane.scrollIntoView({ block: "start", behavior: calm() ? "auto" : "smooth" });
  }

  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    void read();
  });
  field.addEventListener("input", () => {
    problem.textContent = "";
    note.replaceChildren();
    for (const button of document.querySelectorAll("[data-sample]")) button.setAttribute("aria-pressed", "false");
    follow();
  });
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    void read();
  });
  for (const event of ["click", "keyup"]) {
    field.addEventListener(event, () => {
      light(null, "picked");
      if (!pane.classList.contains("old")) mark(field.value.slice(0, field.selectionStart).split("\n").length);
    });
  }
  // The field never scrolls itself: the paper around it does.
  field.addEventListener("scroll", () => (field.scrollTop = 0));

  for (const button of document.querySelectorAll("[data-sample]")) {
    button.addEventListener("click", () => {
      const { name, text } = SAMPLES[button.dataset.sample];
      put(text, name);
      void read();
    });
  }
  $("reader-open").addEventListener("click", () => $("reader-file").click());
  $("reader-file").addEventListener("change", (event) => {
    open(event.currentTarget.files[0]);
    event.currentTarget.value = "";
  });
  $("reader-clear").addEventListener("click", () => {
    put("", "Your README");
    field.focus();
  });
  editor.addEventListener("dragover", (event) => {
    if (![...event.dataTransfer.types].includes("Files")) return;
    event.preventDefault();
    editor.classList.add("over");
  });
  editor.addEventListener("dragleave", (event) => {
    if (!editor.contains(event.relatedTarget)) editor.classList.remove("over");
  });
  editor.addEventListener("drop", (event) => {
    editor.classList.remove("over");
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    open(event.dataTransfer.files[0]);
  });

  knitCloth($("reading-blank"), { bands: [{ plain: 2, ground: "#8f9a98" }, { word: "?", color: "cream", ground: "#8f9a98" }, { plain: 1, ground: "#8f9a98" }], size: 6, fill: true });
  follow();
}

if (typeof document !== "undefined") {
  knitAll();
  addCopyButtons();
  start();
}
