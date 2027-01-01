// The documentation: contents that know where you are, answers from the server, and the files of the examples.

import { $, addCopyButtons, ask, bindTabs, knitAll, make } from "./kit.js";

const EXAMPLES = ["cookie-swap", "tea-timer", "weekend-project"];
/** In the order of the table. */
export const NAMES = ["setup.sh", "quickstart.md", "workflow.yml", "report.md", "issue.md", "junit.xml", "verdict.txt", "card.svg", "badge.svg"];

/** The last chapter that has begun. At the very end it is the last one, however short. */
export function chapterAt(tops, line, atEnd = false) {
  if (atEnd) return tops.length - 1;
  let now = 0;
  for (const [index, top] of tops.entries()) if (top <= line) now = index;
  return now;
}

/** A long list of numbers, like the calendar, would be all there is to see. */
export function readable(data) {
  return JSON.stringify(data, null, 2).replace(/\[\s*(\d+(?:,\s*\d+){20,})\s*\]/g, (_, list) => `[${list.replace(/\s+/g, " ")}]`);
}

function contents() {
  const toc = $("toc");
  const links = [...toc.querySelectorAll("a")];
  const chapters = links.map((link) => document.querySelector(link.getAttribute("href")));
  const narrow = window.matchMedia("(max-width: 900px)");
  const header = document.querySelector(".top");
  let frame = 0;
  const look = () => {
    frame = 0;
    const end = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
    const now = chapterAt(chapters.map((chapter) => chapter.getBoundingClientRect().top), 200, end);
    for (const [index, link] of links.entries()) {
      if (index === now) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    $("toc-now").textContent = links[now].textContent;
  };
  const fit = () => {
    toc.open = !narrow.matches;
    document.documentElement.style.setProperty("--top", `${header.offsetHeight}px`);
    look();
  };
  narrow.addEventListener("change", fit);
  window.addEventListener("resize", () => {
    document.documentElement.style.setProperty("--top", `${header.offsetHeight}px`);
    frame ||= requestAnimationFrame(look);
  });
  window.addEventListener("scroll", () => (frame ||= requestAnimationFrame(look)), { passive: true });
  for (const link of links) link.addEventListener("click", () => narrow.matches && (toc.open = false));
  fit();
}

/** "Ask now" puts the real answer in the place of the written one. */
function askers() {
  for (const article of document.querySelectorAll("[data-ask]")) {
    const path = article.dataset.ask;
    const button = make("button", "button", "Ask now");
    button.type = "button";
    button.setAttribute("aria-label", `Ask now: ${path}`);
    const said = make("p", "");
    said.setAttribute("role", "status");
    const output = article.querySelector("pre.output");
    button.addEventListener("click", async () => {
      said.textContent = "Asking";
      const { status, data } = await ask(path);
      said.textContent = status === 0 ? "Nobody answers. Try again in a moment." : `Status ${status}. This is the real answer, complete.`;
      if (status === 0) return;
      article.querySelector(".caption")?.remove();
      output.textContent = readable(data);
      output.classList.add("answer-box");
    });
    article.append(make("div", "live", button, said));
  }
  $("api-live").hidden = false;
}

async function shelf() {
  const [who, list, view] = [$("shelf-who"), $("shelf-list"), $("shelf-view")];
  let [example, file, turn] = [EXAMPLES[0], "setup.sh", 0];
  const has = new Map();

  const press = (buttons, chosen) => {
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.textContent === chosen));
  };

  async function show() {
    const mine = (turn += 1);
    press(who.children, example);
    if (!has.has(example)) {
      const { status, data } = await ask(`/api/verdicts/example-${example}`);
      if (status === 200) has.set(example, data.files);
    }
    if (mine !== turn) return;
    const files = has.get(example);
    if (!files) {
      view.replaceChildren(make("pre", "", "The server doesn't answer. Choose again in a moment."));
      return;
    }
    if (!files.includes(file)) file = files.includes("setup.sh") ? "setup.sh" : "report.md";
    for (const button of list.querySelectorAll("button")) {
      button.disabled = !files.includes(button.textContent);
      button.title = button.disabled ? "This verdict has no such file." : "";
    }
    press(list.querySelectorAll("button"), file);

    const path = `/api/verdicts/example-${example}/${file}`;
    let content;
    if (file.endsWith(".svg")) {
      const image = make("img", file === "badge.svg" ? "tiny" : "");
      image.src = path;
      image.alt = `${file} of the recorded example ${example}`;
      content = make("div", "picture", image);
    } else {
      const text = await fetch(path).then((answer) => (answer.ok ? answer.text() : null)).catch(() => null);
      content = make("pre", "", text ?? "The server doesn't answer. Choose again in a moment.");
      content.tabIndex = 0;
      content.setAttribute("aria-label", `${file} of ${example}`);
    }
    if (mine !== turn) return;
    const link = make("a", "", "Open the file");
    link.href = path;
    view.replaceChildren(content, make("div", "bar", make("span", "", `${example}/${file}`), link));
  }

  for (const name of EXAMPLES) {
    const button = make("button", "tab", name);
    button.type = "button";
    button.addEventListener("click", () => {
      example = name;
      void show();
    });
    who.append(button);
  }
  for (const name of NAMES) {
    const button = make("button", "", name);
    button.type = "button";
    button.addEventListener("click", () => {
      file = name;
      void show();
    });
    list.append(make("li", "", button));
  }
  $("shelf").hidden = false;
  await show();
}

if (typeof document !== "undefined") {
  knitAll();
  addCopyButtons();
  bindTabs(document.querySelector('[role="tablist"]'));
  contents();
  askers();
  void shelf();
}
