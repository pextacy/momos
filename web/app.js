// The page: first page, a trial while it runs, the verdict, and errors.
// Everything from the server is untrusted text, so it only ever goes into textContent.

import {
  badgeMarkdown, createNoise, createSnow, duration, FILES, flash, latest, lineLink, pokeLine, postText, progress, readAs, readRepo,
  recall, remember, shortcut, shortestWay, sinceLast, smallPrint, squarePicture, store,
} from "./extras.js";
import { createMomos } from "./momos.js";
import { createSweater, sweaterInput, sweaterPicture } from "./sweater.js";

const GITHUB = "https://github.com/";
const BUSY_LABEL = "typing...";
const LONG_COMMAND = 140;

// ---------------------------------------------------------------- pure helpers

/** The words at the right of a command, and their colour. */
export function stepLabel(step) {
  switch (step.state) {
    case "typing":
    case "repairing":
      return { text: BUSY_LABEL, tone: "busy" };
    case "works":
      return { text: step.port ? `answers on port ${step.port}` : "works", tone: "good" };
    case "repaired":
      // Only a tool was missing: with it the command is fine, and costs nothing.
      return step.missing ? { text: `works, once ${step.missing} is there`, tone: "good" } : { text: "broken, repaired", tone: "bad" };
    case "broken":
      return { text: "broken", tone: "bad" };
    case "blocked":
      return { text: "never got there", tone: "quiet" };
    case "skipped":
      // Only a command that was typed has a time. Then he saw it run, but couldn't judge it.
      return { text: step.seconds == null ? "not typed" : "not counted", tone: "quiet" };
    default:
      return { text: "waiting", tone: "quiet" };
  }
}

/** Milliseconds until the next question, or null when nothing will change any more. */
export function pollDelay(verdict) {
  return verdict.phase === "done" || verdict.phase === "failed" ? null : 1000;
}

/** Wait after the nth failed question in a row: 1, 2, 4, then always 8 seconds. */
export function retryDelay(failures) {
  return Math.min(8000, 1000 * 2 ** (Math.max(1, failures) - 1));
}

/** "home", or the id in /v/<id>, or null id for an address that can't be a verdict, or "lost". */
export function readPath(pathname) {
  if (pathname === "/") return { page: "home" };
  if (!pathname.startsWith("/v/")) return { page: "lost" };
  const id = pathname.slice(3).replace(/\/$/, "");
  return { page: "verdict", id: /^[a-z0-9][a-z0-9-]{7,59}$/.test(id) ? id : null };
}

/** The address if it leads to GitHub, else null. */
export function githubLink(address) {
  return typeof address === "string" && address.startsWith(GITHUB) ? address : null;
}

export function pictureName(verdict) {
  const name = verdict.repo.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return `momos-${name || "sweater"}.png`;
}

/** What a screen reader says instead of the picture. */
export function sweaterLabel(verdict) {
  const chest = verdict ? verdict.words.chest : ["SHOW", "ME"];
  const parts = [`Momos in an ugly knitted sweater. On the chest: ${chest.join(" ")}.`];
  if (verdict && verdict.phase === "done") {
    const count = (state) => verdict.steps.filter((step) => step.state === state).length;
    const holes = count("broken");
    const patches = count("repaired");
    if (holes) parts.push(holes === 1 ? "It has a hole." : `It has ${holes} holes.`);
    if (patches) parts.push(patches === 1 ? "It has a patch." : `It has ${patches} patches.`);
  }
  return parts.join(" ");
}

/** How he looks at it. One of the MOODS in momos.js. */
export function moodOf(verdict) {
  if (!verdict) return "smirk";
  if (verdict.phase === "failed") return "sorry";
  const is = (state) => verdict.steps.some((step) => step.state === state);
  if (verdict.phase !== "done") return is("broken") || is("repairing") ? "horror" : "watching";
  const score = verdict.marks?.score ?? null;
  if (score === null) return "shrug";
  if (score === 100) return "awe";
  if (score >= 85) return "annoyed";
  return score >= 70 ? "shrug" : "gloat";
}

/** Splits "Run `npm install` now." into plain and code parts. */
export function codeParts(text) {
  const parts = [];
  let from = 0;
  for (const match of text.matchAll(/`([^`]+)`/g)) {
    if (match.index > from) parts.push({ code: false, text: text.slice(from, match.index) });
    parts.push({ code: true, text: match[1] });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ code: false, text: text.slice(from) });
  return parts;
}

/** "5/5", or words when nothing could be judged. */
export function points(got, max) {
  return max === 0 ? "not judged" : `${got}/${max}`;
}

/** The total beside "The marks", so that it isn't only in the picture. */
export function totalText(marks) {
  return marks.score === null ? "no score" : `${marks.score}/100`;
}

/** What a screen reader hears after the summary when the verdict is there. */
export function spokenScore(verdict) {
  if (verdict.phase !== "done" || !verdict.marks) return "";
  return verdict.marks.score === null ? "No score." : `${verdict.marks.score} out of 100.`;
}

/** The element of a new row that stands where the focused one stood in the old row, or null. */
export function sameSpot(oldRow, newRow, focused) {
  if (!focused || !oldRow.contains(focused)) return null;
  const part = focused.closest("details")?.dataset.part;
  if (!part) return null;
  return newRow.querySelector(`details[data-part="${part}"] > ${focused.localName === "pre" ? "pre" : "summary"}`);
}

// ---------------------------------------------------------------- the page

if (typeof document !== "undefined") startPage();

function startPage() {
  const $ = (id) => document.getElementById(id);
  const canvas = $("sweater");
  const face = $("face");
  const where = $("where");
  const headline = $("headline");
  const summary = $("summary");
  const notice = $("notice");
  const note = $("note");
  const form = $("form");
  const input = $("repo");
  const submit = $("submit");
  const problem = $("problem");
  const actions = $("actions");
  const home = $("home");
  const stepsList = $("steps-list");

  const homeWords = { headline: headline.textContent, summary: summary.textContent };
  const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");

  /** Goes up with every change of page, so late answers for an old page are dropped. */
  let visit = 0;
  let abort = new AbortController();
  let sweater = null;
  let momos = null;
  let knitted = sweaterInput(null);
  let submitting = false;
  let shownSteps = new Map();
  let shownRest = "";
  /** The verdict on the page, as it came last. */
  let current = null;
  /** Which yarn it is knitted in. */
  let dye = 0;
  let pokes = 0;
  let ticking = null;
  /** Ask the browser to say so when this verdict is there. */
  let tellMe = null;
  let noise = null;
  let snow = null;

  // -------------------------------------------------------------- small tools

  function make(tag, className, ...children) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.append(...children.filter((child) => child !== null));
    return element;
  }

  /** A paragraph with `code` in it. */
  function prose(className, text) {
    return make("p", className, ...codeParts(text).map((part) => (part.code ? make("code", "", part.text) : part.text)));
  }

  /** Writes only what changed, so a screen reader doesn't repeat itself every second. */
  function say(element, text) {
    if (element.textContent !== text) element.textContent = text;
    element.hidden = text === "";
  }

  function button(text, className, onClick) {
    const element = make("button", `button ${className}`.trim(), text);
    element.type = "button";
    element.addEventListener("click", () => onClick(element));
    return element;
  }

  function localLink(text, className, path) {
    const element = make("a", className, text);
    element.href = path;
    element.dataset.local = "";
    return element;
  }

  function githubAnchor(text, className, address) {
    const element = make("a", className, text);
    element.href = address;
    element.rel = "noopener noreferrer";
    return element;
  }

  /** Never throws: { status: 0 } means that the server can't be reached. */
  async function ask(path, options = {}) {
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]);
      const response = await fetch(path, { ...options, signal });
      return { status: response.status, data: await response.json() };
    } catch {
      return { status: 0, data: null };
    }
  }

  // -------------------------------------------------------------- the sweater

  // Drawing must never take the words down with it.
  function hangSweater() {
    try {
      sweater?.destroy();
      momos ??= createMomos(face, { reducedMotion: stillness.matches });
      sweater = createSweater(canvas, { reducedMotion: stillness.matches, onFit: (place) => momos?.place(place) });
    } catch (error) {
      sweater = null;
      console.error("The sweater can't be knitted.", error);
    }
  }

  function knit(next, label, mood = "smirk") {
    knitted = next;
    momos?.mood(mood);
    if (canvas.getAttribute("aria-label") !== label) canvas.setAttribute("aria-label", label);
    try {
      sweater?.update(next);
    } catch (error) {
      console.error("The sweater can't be knitted.", error);
    }
  }

  // -------------------------------------------------------------- pages

  /** Shows what the address says. */
  function open(focus) {
    visit += 1;
    abort.abort();
    abort = new AbortController();
    shownSteps = new Map();
    shownRest = "";
    stepsList.replaceChildren();
    actions.replaceChildren();
    for (const element of [where, notice, note, actions, home, form, $("spoken"), $("project"), $("steps"), $("marks"), ...extraParts]) element.hidden = true;
    current = null;
    dye = 0;
    tellMe = null;
    clearInterval(ticking);
    ticking = null;
    setSwitch($("only-bad"), false);
    setSwitch($("all-outputs"), false);
    stepsList.classList.remove("only-bad");
    complain("");
    // A new sweater: nothing from the last page may unravel on this one.
    hangSweater();

    const route = readPath(window.location.pathname);
    if (route.page === "home") openHome();
    else if (route.page === "lost") showUnknown("There is nothing here.", "The address is misspelled.");
    else if (route.id === null) showUnknown();
    else openVerdict(route.id);

    if (focus) {
      window.scrollTo(0, 0);
      if (route.page === "home") {
        input.focus({ preventScroll: true });
        input.select(); // the last repo is still there, and typing should replace it
      } else headline.focus({ preventScroll: true });
    }
  }

  function go(path) {
    window.history.pushState(null, "", path);
    open(true);
  }

  async function openHome() {
    const mine = visit;
    document.title = "Momos";
    say(headline, homeWords.headline);
    say(summary, homeWords.summary);
    form.hidden = false;
    home.hidden = false;
    $("reader").hidden = false;
    showHistory();
    const wanted = readRepo(new URLSearchParams(window.location.search).get("repo") ?? "");
    if (wanted && input.value === "") input.value = wanted;
    say($("read-as"), readAs(input.value));
    knit(sweaterInput(null), sweaterLabel(null));

    const { status, data } = await ask("/api/state");
    if (mine !== visit) return;
    if (status !== 200) {
      say($("mode"), "I can't reach my own server. Reload the page in a moment.");
      return;
    }
    let line = "";
    if (data.mode === "demo") line = "Demo: these are recorded examples. There is no fresh machine behind this page.";
    else if (data.daily.left <= 0) line = "I have judged enough for today. The recorded examples are still here.";
    say($("mode"), line);
    $("examples").hidden = data.examples.length === 0;
    $("examples-list").replaceChildren(...data.examples.map(exampleRow));
  }

  function exampleRow(example) {
    const picture = make("img", "");
    picture.alt = "";
    const score = example.score === null ? "no score" : `${example.score}/100`;
    const link = localLink("", "", `/v/${encodeURIComponent(example.id)}`);
    link.append(picture, make("span", "score", `${score} ${example.word}`), make("span", "name", example.repo));
    hangExample(example.id, picture);
    return make("li", "example", link);
  }

  /** The list only has names. The sweater comes from the verdict, and may come late or never. */
  async function hangExample(id, picture) {
    try {
      const { status, data } = await ask(`/api/verdicts/${encodeURIComponent(id)}`);
      if (status !== 200) return;
      const blob = await sweaterPicture(sweaterInput(data), { width: 760, bare: true });
      const address = URL.createObjectURL(blob);
      picture.addEventListener("load", () => URL.revokeObjectURL(address), { once: true });
      picture.src = address;
    } catch (error) {
      console.error("An example's sweater can't be knitted.", error);
    }
  }

  async function openVerdict(id) {
    const mine = visit;
    document.title = "Momos";
    say(headline, "One moment.");
    say(summary, "Looking for the verdict...");
    knit({ ...sweaterInput(null), chest: ["HOLD", "STILL"] }, "Momos in an ugly knitted sweater. On the chest: HOLD STILL.", "watching");

    let failures = 0;
    for (;;) {
      const { status, data } = await ask(`/api/verdicts/${id}`);
      if (mine !== visit) return;
      let delay;
      if (status === 200) {
        if (failures > 0) say(notice, "");
        failures = 0;
        showVerdict(data);
        delay = pollDelay(data);
        if (delay === null) return;
      } else if (status === 404) {
        showUnknown();
        return;
      } else {
        failures += 1;
        say(notice, "I can't reach my own server. I keep trying.");
        delay = retryDelay(failures);
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (mine !== visit) return;
    }
  }

  function showUnknown(
    title = "I don't know that verdict.",
    why = "The address is misspelled, or the verdict is gone. I don't keep them forever.",
  ) {
    document.title = "Not found - Momos";
    for (const element of [where, notice, note, $("spoken"), $("project"), $("steps"), $("marks"), ...extraParts]) element.hidden = true;
    say(headline, title);
    say(summary, why);
    actions.replaceChildren(localLink("Judge a repo", "button primary", "/"));
    actions.hidden = false;
    knit({ ...sweaterInput(null), chest: ["WHO", "?"] }, "Momos in an ugly knitted sweater. On the chest: WHO ?", "sorry");
  }

  // -------------------------------------------------------------- a verdict

  function showVerdict(verdict) {
    const failed = verdict.phase === "failed";
    const over = pollDelay(verdict) === null;
    const before = current;
    current = verdict;
    react(before, verdict);
    const going = progress(verdict, 0);
    document.title = going && going.done > 0 ? `${going.done}/${going.total} ${verdict.repo} - Momos` : over ? `${verdict.words.chest.join(" ")}: ${verdict.repo} - Momos` : `${verdict.repo} - Momos`;
    say(headline, verdict.words.headline);
    say(summary, verdict.words.summary);
    say($("spoken"), spokenScore(verdict));
    say(note, verdict.example ? verdict.example.note : "");

    // After a failure there is no verdict, so half-typed commands would only mislead.
    const knitting = { ...sweaterInput(verdict), dye };
    knit(failed ? { ...knitting, bands: [] } : knitting, sweaterLabel(verdict), moodOf(verdict));
    showSteps(failed ? [] : verdict.steps, failed ? 0 : verdict.more);

    const rest = JSON.stringify([verdict.repo, verdict.url, verdict.sha, over, verdict.marks, verdict.issue, verdict.project, verdict.review]);
    if (rest === shownRest) return;
    shownRest = rest;
    showWhere(verdict);
    showProject(failed ? null : verdict);
    showMarks(failed ? null : verdict.marks);
    showExtras(verdict);
    actions.replaceChildren(...(over ? verdictButtons(verdict) : waitingButtons()));
    actions.hidden = actions.children.length === 0;
  }

  function showWhere(verdict) {
    const address = verdict.example ? null : githubLink(verdict.url);
    where.replaceChildren(address ? githubAnchor(verdict.repo, "", address) : make("strong", "", verdict.repo));
    if (verdict.sha) {
      const short = verdict.sha.slice(0, 7);
      const commit = address && /^[0-9a-f]{40}$/.test(verdict.sha) ? githubAnchor(short, "", `${address}/commit/${verdict.sha}`) : short;
      where.append(" at ", commit);
    }
    if (verdict.example) where.append(" ", make("span", "badge", "Recorded example"));
    where.hidden = false;
  }

  function verdictButtons(verdict) {
    const buttons = [];
    if (verdict.phase === "done") {
      const saver = button("Save the sweater", "primary", (element) => savePicture(element, verdict));
      saver.dataset.key = "save";
      buttons.push(saver);
      if (verdict.example) buttons.push(button("Watch it happen", "", (element) => judge(verdict.repo, element, (text) => say(notice, text))));
      const address = verdict.issue && githubLink(verdict.issue.url);
      if (address) {
        const link = githubAnchor("Open an issue with this", "button", address);
        link.target = "_blank";
        link.append(make("span", "offscreen", " (opens GitHub in a new tab)"));
        buttons.push(link);
      }
      if (verdict.issue) buttons.push(button("Copy the issue", "", () => copyIssue(verdict.issue)));
    } else if (verdict.failure?.kind !== "not-found") {
      buttons.push(button("Try again", "primary", (element) => judge(verdict.repo, element, (text) => say(notice, text))));
    }
    buttons.push(localLink("Judge another", "button", "/"));
    return buttons;
  }

  async function savePicture(element, verdict, square = false) {
    if (element.getAttribute("aria-disabled") === "true") return;
    const mine = visit;
    element.setAttribute("aria-disabled", "true");
    say(notice, "");
    try {
      const picture = await sweaterPicture({ ...sweaterInput(verdict), dye }, { width: 1600, mood: moodOf(verdict), headline: verdict.words.headline });
      const blob = square ? await squarePicture(picture) : picture;
      const address = URL.createObjectURL(blob);
      const link = make("a", "");
      link.href = address;
      link.download = square ? pictureName(verdict).replace(/\.png$/, "-square.png") : pictureName(verdict);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(address), 60000);
    } catch (error) {
      console.error("The picture can't be made.", error);
      if (mine === visit) say(notice, "I couldn't make the picture. A screenshot will do.");
      if (square) flash(element, "Square picture", "No luck");
    }
    element.removeAttribute("aria-disabled");
  }

  async function copyIssue(issue) {
    const mine = visit;
    const copied = await copy(`${issue.title}\n\n${issue.body}`);
    if (mine === visit) say(notice, copied ? "Copied. Paste it wherever it helps." : "Your browser wouldn't let me copy that.");
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // No clipboard over plain http: the old way still works there.
      const before = document.activeElement;
      const area = make("textarea", "offscreen");
      area.value = text;
      document.body.append(area);
      area.select();
      const copied = document.execCommand("copy");
      area.remove();
      before?.focus({ preventScroll: true });
      return copied;
    }
  }

  // -------------------------------------------------------------- what he takes it for

  function showProject(verdict) {
    const project = verdict?.project ?? null;
    const review = verdict?.review ?? null;
    const known = project !== null && (project.kind !== "other" || project.about !== null);
    $("project").hidden = !known && review === null;
    if (!known && review === null) return;
    const stack = project?.stack ?? [];
    $("project-body").replaceChildren(
      ...[
        known ? make("p", "kind", project.kind === "other" ? "I can't put it in a box." : `${project.label[0].toUpperCase()}${project.label.slice(1)}.`) : null,
        project?.about ? make("p", "claim", "It says: ", make("q", "", project.about)) : null,
        stack.length ? make("ul", "stack", ...stack.map((name) => make("li", "", name))) : null,
        known && project.kind !== "other" ? make("p", "note", "A fifth of the marks depends on that.") : null,
        review ? reviewList(review) : null,
      ].filter((child) => child !== null),
    );
  }

  /** Claude's opinion. Its quotes are really in the repo, and it has no say in the marks. */
  function reviewList(review) {
    const remark = (title, said) => (said ? [make("dt", "", title), make("dd", "", said.text, make("q", "", said.quote))] : []);
    return make(
      "div",
      "review",
      make("p", "", review.what),
      make(
        "dl",
        "",
        ...remark("What it does best", review.best),
        ...remark("What I doubt", review.worst),
        ...(review.next ? [make("dt", "", "What I would do next"), make("dd", "", review.next)] : []),
      ),
      make("p", "note", "Written with Claude. It changes no marks."),
    );
  }

  // -------------------------------------------------------------- what he typed

  /** Replaces only the commands that changed. Open outputs stay open, and the keyboard keeps its place. */
  function showSteps(steps, more) {
    $("steps").hidden = steps.length === 0;
    showStepsTools(steps);
    say($("more"), more > 0 ? `And ${more} more that I didn't get to.` : "");

    const next = new Map();
    steps.forEach((step, index) => {
      const text = JSON.stringify(step);
      const old = shownSteps.get(step.id);
      let row = old?.row;
      if (old?.text !== text) {
        row = stepRow(step);
        if (old) {
          for (const details of old.row.querySelectorAll("details[open]")) {
            const same = row.querySelector(`details[data-part="${details.dataset.part}"]`);
            if (same) same.open = true;
          }
        }
      }
      next.set(step.id, { text, row });
      const there = stepsList.children[index];
      if (there === row) return;
      if (there && there === old?.row) {
        const spot = sameSpot(there, row, document.activeElement);
        there.replaceWith(row);
        spot?.focus({ preventScroll: true });
      } else stepsList.insertBefore(row, there ?? null);
    });
    while (stepsList.children.length > steps.length) stepsList.lastElementChild.remove();
    shownSteps = next;
  }

  function stepRow(step) {
    const label = stepLabel(step);
    const isLong = step.command.length > LONG_COMMAND || step.command.split("\n").length > 3;
    const row = make(
      "li",
      `step ${step.state === "repaired" && step.missing ? "works" : step.state} ${label.tone === "quiet" ? "quiet" : ""}`.trim(),
      make(
        "div",
        "row",
        make("code", `command ${isLong ? "long" : ""}`.trim(), step.command),
        make("span", `label ${label.tone}`, label.text),
      ),
    );
    if (isLong) row.append(fold("command", "The whole command", step.command));
    row.append(stepFoot(step));
    if (step.state === "waiting" || step.state === "typing") return row;

    // "Never got there." is already the label.
    if (step.cause && step.state !== "blocked") row.append(prose("", step.cause));
    if (step.repair) {
      const commands = step.repair.commands.map((command) => make("code", "", command));
      row.append(make("div", "repair", make("strong", "", step.missing ? "With this it works. I tried." : "This repaired it. I tried."), ...commands,
        copyButton("Copy the repair", step.repair.commands.join("\n"))));
    }
    if (step.advice) row.append(prose("", step.advice));
    for (const command of step.tried) {
      row.append(make("p", "", step.repair ? "I also tried " : "I tried ", make("code", "", command), ". It didn't help."));
    }
    if (step.note) row.append(prose("", step.note));
    if (step.output.trim() && step.state !== "works") row.append(fold("output", "The end of the output", step.output));
    return row;
  }

  function fold(part, title, text) {
    const pre = make("pre", "", text);
    // It scrolls, so the keyboard must be able to reach it.
    pre.tabIndex = 0;
    pre.setAttribute("role", "region");
    pre.setAttribute("aria-label", title);
    const details = make("details", "", make("summary", "", title), pre);
    details.dataset.part = part;
    return details;
  }

  // -------------------------------------------------------------- the marks

  function showMarks(marks) {
    $("marks").hidden = marks === null;
    $("total").textContent = marks ? totalText(marks) : "";
    $("marks-list").replaceChildren(...(marks ? marks.groups.map(markGroup) : []));
  }

  function markGroup(group) {
    return make(
      "div",
      "group",
      make("h3", "row", make("span", "", group.title), make("span", "", points(group.got, group.max))),
      make("ul", "", ...group.marks.map(markRow)),
    );
  }

  function markRow(mark) {
    const lost = mark.got < mark.max;
    return make(
      "li",
      "",
      make("div", "row", make("span", "", mark.reason.replaceAll("`", "")), make("span", `points ${lost ? "bad" : ""}`.trim(), points(mark.got, mark.max))),
      mark.advice ? prose("advice", mark.advice) : null,
    );
  }

  // -------------------------------------------------------------- asking for one

  function complain(text) {
    problem.textContent = text;
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  async function judge(repo, element, onProblem) {
    if (submitting) return;
    const mine = visit;
    submitting = true;
    element.setAttribute("aria-disabled", "true");
    onProblem("");
    const { status, data } = await ask("/api/judge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo }),
    });
    submitting = false;
    element.removeAttribute("aria-disabled");
    if (mine !== visit) return;
    if (status === 202 && typeof data?.id === "string") go(`/v/${encodeURIComponent(data.id)}`);
    else onProblem(data?.error?.message ?? "I can't reach my own server. Try again in a moment.");
  }

  // -------------------------------------------------------------- what else he can do

  const extraParts = ["since", "clock", "reader", "plan", "takeaway", "print", "history", "steps-tools"].map((id) => document.getElementById(id));

  const setSwitch = (element, on) => element.setAttribute("aria-pressed", String(on));
  const isOn = (element) => element.getAttribute("aria-pressed") === "true";

  function copyButton(label, text) {
    const mine = button("Copy", "small", async () => {
      flash(mine, "Copy", (await copy(text)) ? "Copied" : "No luck");
    });
    mine.setAttribute("aria-label", label);
    return mine;
  }

  /** The quiet line under a command: where it stands, how long it took. */
  function stepFoot(step) {
    const address = current ? lineLink(current, step.line) : null;
    const line = `line ${step.line}`;
    const foot = make("div", "foot", address ? githubAnchor(line, "", address) : line);
    if (step.seconds !== null && step.seconds > 0) foot.append(make("span", "", duration(step.seconds)));
    foot.append(copyButton("Copy this command", step.command));
    return foot;
  }

  function showStepsTools(steps) {
    const bad = steps.some((step) => step.state === "broken" || (step.state === "repaired" && !step.missing));
    const outputs = steps.filter((step) => step.output.trim() && !["works", "waiting", "typing"].includes(step.state));
    const over = current !== null && pollDelay(current) === null;
    $("only-bad").hidden = !bad || steps.length < 3;
    $("all-outputs").hidden = outputs.length < 1;
    $("steps-tools").hidden = !over || ($("only-bad").hidden && $("all-outputs").hidden);
  }

  $("only-bad").addEventListener("click", (event) => {
    const on = !isOn(event.currentTarget);
    setSwitch(event.currentTarget, on);
    stepsList.classList.toggle("only-bad", on);
  });
  $("all-outputs").addEventListener("click", (event) => {
    const on = !isOn(event.currentTarget);
    setSwitch(event.currentTarget, on);
    for (const details of stepsList.querySelectorAll('details[data-part="output"]')) details.open = on;
  });

  /** Sounds, the clock, the memory: whatever follows from what has just changed. */
  function react(before, verdict) {
    const over = pollDelay(verdict) === null;
    const states = (each) => each?.steps.map((step) => step.state).join() ?? "";
    if (before && !over && states(before) !== states(verdict)) noise?.needles();
    if (before && over && pollDelay(before) !== null) {
      if (verdict.phase === "done") noise?.jingle(verdict.marks?.score ?? null);
      if (tellMe && document.hidden) {
        try {
          new Notification(`${verdict.words.chest.join(" ")}: ${verdict.repo}`, { body: verdict.words.headline, icon: "/icon.svg" });
        } catch {
          // Some phones only allow this from a service worker.
        }
      }
    }
    if (over) {
      clearInterval(ticking);
      ticking = null;
      $("clock").hidden = true;
      if (verdict.phase === "done") store("history", remember(recall("history", []), verdict, Date.now()));
    } else {
      showClock();
      ticking ??= setInterval(showClock, 1000);
    }
  }

  function showClock() {
    const now = current && progress(current, (Date.now() - Date.parse(current.createdAt)) / 1000);
    $("clock").hidden = !now;
    if (!now) return;
    $("clock-bar").max = now.total;
    $("clock-bar").value = now.done;
    $("clock-text").textContent = now.text;
  }

  /** Only where the browser can do it and hasn't been told never to. */
  function waitingButtons() {
    if (typeof Notification === "undefined" || !window.isSecureContext || Notification.permission === "denied" || tellMe) return [];
    return [button("Tell me when it's done", "", async (element) => {
      tellMe = (await Notification.requestPermission()) === "granted";
      element.replaceWith(make("p", "note", tellMe ? "I will. Go and do something else." : "Your browser said no."));
    })];
  }

  function showExtras(verdict) {
    const done = verdict.phase === "done";
    say($("since"), done ? sinceLast(recall("history", []), verdict) : "");
    showPlan(done ? verdict.marks : null);
    showTakeaway(done ? verdict : null);
    const facts = smallPrint(verdict);
    $("print").hidden = facts.length === 0;
    $("print-list").replaceChildren(...facts.map(([name, text]) => make("div", "", make("dt", "", name), make("dd", "", text))));
  }

  function showPlan(marks) {
    const way = shortestWay(marks);
    $("plan").hidden = way.length === 0;
    if (way.length === 0) return;
    const boxes = way.map(({ points: worth, text }) => {
      const box = make("input", "");
      box.type = "checkbox";
      box.value = String(worth);
      return { box, row: make("li", "", make("label", "", box, make("strong", "", `+${worth}`), make("span", "", text.replaceAll("`", "")))) };
    });
    const count = () => {
      const more = boxes.reduce((sum, { box }) => sum + (box.checked ? Number(box.value) : 0), 0);
      say($("plan-total"), more === 0 ? `You have ${marks.score}. Tick what you would do.` : `${marks.score} becomes ${Math.min(100, marks.score + more)}.`);
    };
    for (const { box } of boxes) box.addEventListener("change", count);
    $("plan-list").replaceChildren(...boxes.map(({ row }) => row));
    count();
  }

  const linkTo = (verdict) => `${window.location.origin}/v/${verdict.id}`;

  /** The notice is far above these buttons, so the button answers as well. */
  const copier = (label, text) => button(label, "", async (element) => flash(element, label, (await copyAndSay(text)) ? "Copied" : "No luck"));

  async function copyAndSay(text) {
    const mine = visit;
    const copied = await copy(text);
    if (mine === visit) say(notice, copied ? "Copied. Paste it wherever it helps." : "Your browser wouldn't let me copy that.");
    return copied;
  }

  function showTakeaway(verdict) {
    $("takeaway").hidden = verdict === null;
    if (!verdict) return;
    const link = linkTo(verdict);
    const buttons = [
      copier("Copy the link", link),
      copier("Copy a post", postText(verdict, link)),
      copier("Copy the badge", badgeMarkdown(verdict, window.location.origin)),
      button("Square picture", "", (element) => savePicture(element, verdict, true)),
      button("Other yarn", "", () => {
        dye += 1;
        say(notice, "");
        knit({ ...sweaterInput(verdict), dye }, sweaterLabel(verdict), moodOf(verdict));
        // On a phone the sweater has scrolled away by now.
        if ($("stage").getBoundingClientRect().bottom <= 0) $("stage").scrollIntoView({ block: "start", behavior: stillness.matches ? "auto" : "smooth" });
      }),
      button("Print it", "", () => window.print()),
    ];
    if (typeof navigator.share === "function") {
      buttons.unshift(button("Share", "", () => void navigator.share({ title: "Momos", text: postText(verdict, ""), url: link }).catch(() => {})));
    }
    $("takeaway-buttons").replaceChildren(...buttons);
    const files = Object.entries(FILES).filter(([kind]) => verdict.files?.includes(kind));
    $("takeaway-files").replaceChildren(...files.map(([kind, [name, what]]) => {
      const anchor = make("a", "", name);
      anchor.href = `/api/verdicts/${encodeURIComponent(verdict.id)}/${kind}`;
      return make("li", "", anchor, make("span", "", what));
    }));
  }

  function showHistory() {
    const list = latest(recall("history", []));
    $("history").hidden = list.length === 0;
    $("repo-list").replaceChildren(...list.map(({ repo }) => Object.assign(document.createElement("option"), { value: repo })));
    $("history-list").replaceChildren(...list.map(({ id, repo, score, word }) =>
      make("li", "", localLink(repo, "", `/v/${encodeURIComponent(id)}`), make("strong", "", `${score === null ? "no score" : `${score}/100`} ${word}`))));
  }

  $("forget").addEventListener("click", () => {
    store("history", null);
    showHistory();
    input.focus();
  });

  // -------------------------------------------------------------- only reading

  $("reader-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const [text, element, trouble] = [$("reader-text").value, $("reader-submit"), $("reader-problem")];
    trouble.textContent = text.trim() === "" ? "There is nothing in it yet." : "";
    if (text.trim() === "" || element.getAttribute("aria-disabled") === "true") return;
    const mine = visit;
    element.setAttribute("aria-disabled", "true");
    const { status, data } = await ask("/api/read", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ readme: text }),
    });
    element.removeAttribute("aria-disabled");
    if (mine !== visit) return;
    if (status !== 200) {
      trouble.textContent = data?.error?.message ?? "I can't reach my own server. Try again in a moment.";
      return;
    }
    showReading(data);
  });

  function showReading(reading) {
    const commands = reading.commands.map(({ text, line, skip }) =>
      make("li", "", make("code", "command", text), make("span", "foot", `line ${line}${skip ? `. Not this one: ${skip}` : ""}`)));
    const { label, kind } = reading.project;
    $("reader-answer").replaceChildren(
      make("p", "kind", kind === "other" ? "I can't tell what it is." : `I take it for ${label}.`),
      make("p", "", commands.length === 0 ? "I found no command that I could type." : "This is what I would type, in this order:"),
      make("ol", "reading", ...commands),
      ...(reading.more > 0 ? [make("p", "", `And ${reading.more} more that I wouldn't get to.`)] : []),
      ...reading.groups.map((group) => make("div", "", make("h3", "row", make("span", "", group.title), make("span", "", points(group.got, group.max))), make("ul", "", ...group.marks.map(markRow)))),
      make("p", "note", "I typed nothing, so I don't know whether any of it works."),
    );
    $("reader-answer").hidden = false;
    $("reader-answer").focus({ preventScroll: true });
    $("reader-answer").scrollIntoView({ block: "nearest" });
  }

  // -------------------------------------------------------------- snow, noise, keys and poking

  function poke() {
    pokes += 1;
    momos?.mood("horror");
    noise?.needles();
    say(notice, pokeLine(pokes - 1));
    setTimeout(() => momos?.mood(current ? moodOf(current) : "smirk"), 900);
  }
  $("stage").addEventListener("click", (event) => {
    const box = face.getBoundingClientRect();
    if (event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom) poke();
  });

  function letItSnow(on) {
    setSwitch($("snow-switch"), on);
    if (on) snow ??= createSnow($("snow"));
    snow?.show(on);
  }
  $("snow-switch").addEventListener("click", () => {
    const on = !isOn($("snow-switch"));
    store("snow", on);
    letItSnow(on);
  });
  letItSnow(recall("snow", !stillness.matches) === true);

  function makeNoise(on) {
    setSwitch($("noise-switch"), on);
    noise = on && typeof AudioContext !== "undefined" ? createNoise() : null;
  }
  $("noise-switch").addEventListener("click", () => {
    const on = !isOn($("noise-switch"));
    store("noise", on);
    makeNoise(on);
    noise?.jingle(current?.marks?.score ?? null);
  });
  makeNoise(recall("noise", false) === true);

  const keys = $("keys");
  $("keys-switch").addEventListener("click", () => keys.showModal());
  $("keys-on").checked = recall("keys", true) !== false;
  $("keys-on").addEventListener("change", (event) => store("keys", event.currentTarget.checked));

  document.addEventListener("keydown", (event) => {
    if (!$("keys-on").checked || keys.open || !(event.target instanceof Element)) return;
    const typing = event.target.closest("input, textarea, select, [contenteditable]") !== null;
    const { key, ctrlKey, metaKey, altKey, defaultPrevented } = event;
    const wish = shortcut({ key, ctrlKey, metaKey, altKey, defaultPrevented, typing });
    if (wish === null) return;
    if (wish === "help") keys.showModal();
    else if (wish === "poke") poke();
    else if (wish === "new" || wish === "field") {
      if (form.hidden) go("/");
      else input.focus();
    } else if (wish === "save") actions.querySelector('[data-key="save"]')?.click();
    else if (wish === "copy" && current?.phase === "done") copyAndSay(linkTo(current));
    else return;
    event.preventDefault();
  });

  /** An address that lands anywhere on the first page goes into the field. */
  function take(text) {
    const repo = form.hidden ? null : readRepo(text ?? "");
    if (!repo) return false;
    input.value = repo;
    complain("");
    say($("read-as"), "");
    input.focus();
    return true;
  }
  document.addEventListener("paste", (event) => {
    if (event.target instanceof Element && event.target.closest("input, textarea")) return;
    if (take(event.clipboardData?.getData("text"))) event.preventDefault();
  });
  document.addEventListener("dragover", (event) => {
    if (!form.hidden && event.dataTransfer?.types.some((type) => type === "text/uri-list" || type === "text/plain")) event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    if (event.target instanceof Element && event.target.closest("input, textarea")) return;
    if (!form.hidden) event.preventDefault();
    take(event.dataTransfer?.getData("text/uri-list") || event.dataTransfer?.getData("text/plain"));
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const repo = input.value.trim();
    if (repo === "") {
      complain("Give me a repo first. Try github.com/owner/name.");
      input.focus();
      return;
    }
    judge(repo, submit, complain);
  });
  input.addEventListener("input", () => {
    complain("");
    say($("read-as"), readAs(input.value));
  });
  // Without a pointer there is still something to look at.
  input.addEventListener("focus", () => {
    const box = input.getBoundingClientRect();
    momos?.lookAt(box.left + box.width / 4, box.top + box.height / 2);
  });

  // Our own links change the page without loading it again.
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[data-local]") : null;
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(link.pathname);
  });
  window.addEventListener("popstate", () => open(false));
  stillness.addEventListener("change", () => {
    momos?.destroy();
    momos = null;
    hangSweater();
    knit(knitted, canvas.getAttribute("aria-label"));
  });

  open(false);
}
