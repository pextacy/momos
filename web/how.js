// Only /how: the recorded trial that is knitted while you scroll, the question about one
// command, and the tabs. Everything there is to read stands in the HTML already.

import { $, addCopyButtons, ask, bindTabs, calm, knitAll } from "./kit.js";
import { createMomos } from "./momos.js";
import { createSweater, sweaterInput } from "./sweater.js";

// ---------------------------------------------------------------- pure

/** Per stage of the walkthrough: how far each command is, and his face. Missing states are the recorded ones. */
const STAGES = [
  { mood: "smirk", bands: null },
  { mood: "watching", bands: ["waiting", "waiting"] },
  { mood: "watching", bands: ["waiting", "waiting"] },
  { mood: "watching", bands: ["typing", "waiting"] },
  { mood: "horror", bands: ["repairing", "waiting"] },
  { mood: "shrug", bands: [undefined, "waiting"] },
  { mood: "annoyed", bands: [] },
  { mood: "gloat", bands: [], finished: true },
];
export const STAGE_COUNT = STAGES.length;

/** What the sweater looked like at that stage of the recorded trial, and his mood. */
export function trialScene(verdict, stage) {
  const { mood, bands, finished = false } = STAGES[stage];
  const steps = bands === null ? [] : verdict.steps.map((step, index) => ({ ...step, state: bands[index] ?? step.state }));
  const words = finished ? verdict.words : { ...verdict.words, chest: ["HOLD", "STILL"] };
  return { mood, input: sweaterInput({ ...verdict, steps, words, commits: bands === null ? null : verdict.commits }) };
}

/** One command as the README it would stand in. */
export const asReadme = (command) => `# Your project\n\n## Getting started\n\n~~~sh\n${command}\n~~~\n`;

/** His answer about that command, from what /api/read says. */
export function answerTo(status, data) {
  if (status !== 200 || !Array.isArray(data?.commands)) return { tone: "bad", text: data?.error?.message ?? "I can't be reached right now." };
  const [first] = data.commands;
  if (!first) return { tone: "quiet", text: "Nothing in there that I would have to type." };
  return first.skip === null ? { tone: "good", text: "I would type that." } : { tone: "bad", text: first.skip };
}

// ---------------------------------------------------------------- the page

/** Hangs a sweater with him in it, or returns null where it can't be drawn. */
function hang(canvas, face) {
  try {
    const momos = createMomos(face, { reducedMotion: calm() });
    const sweater = createSweater(canvas, { reducedMotion: calm(), onFit: (place) => momos.place(place) });
    return (input, mood) => {
      momos.mood(mood);
      sweater.update(input);
    };
  } catch (error) {
    console.error("The sweater can't be knitted.", error);
    return null;
  }
}

async function startTrial() {
  const { status, data } = await ask("/api/verdicts/example-cookie-swap");
  if (status !== 200 || !data?.steps?.length) return; // the text beside it says it all
  const trial = $("trial");
  trial.classList.add("live");
  const show = hang($("trial-sweater"), $("trial-face"));
  if (!show) return trial.classList.remove("live");

  const steps = [...$("trial-steps").children];
  const [back, next] = [$("trial-back"), $("trial-next")];
  let current = -1;
  const go = (stage) => {
    if (stage === current) return;
    current = stage;
    const scene = trialScene(data, stage);
    show(scene.input, scene.mood);
    steps.forEach((step, index) => {
      step.classList.toggle("reached", index <= stage);
      step.classList.toggle("now", index === stage);
    });
    const caption = steps[stage].dataset.caption;
    $("trial-caption").textContent = `${stage + 1} of ${steps.length}. ${caption}`;
    $("trial-sweater").setAttribute("aria-label", `Momos in a sweater. ${caption}`);
    back.setAttribute("aria-disabled", String(stage === 0));
    next.setAttribute("aria-disabled", String(stage === steps.length - 1));
  };
  const jump = (by) => {
    const stage = Math.min(steps.length - 1, Math.max(0, current + by));
    steps[stage].scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
  };
  back.addEventListener("click", () => jump(-1));
  next.addEventListener("click", () => jump(1));

  // The step that crosses a line in the upper part of the window is the one being told.
  const follow = () => {
    const line = window.innerHeight * 0.5;
    const reached = steps.filter((step) => step.getBoundingClientRect().top <= line).length;
    go(Math.max(0, reached - 1));
  };
  let asked = 0;
  const later = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      follow();
    });
  };
  window.addEventListener("scroll", later, { passive: true });
  window.addEventListener("resize", later);
  follow();
}

function startQuestion() {
  const [form, input, answer] = [$("try"), $("try-command"), $("try-answer")];
  form.hidden = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const command = input.value.trim();
    if (command === "") return input.focus();
    const { status, data } = await ask("/api/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ readme: asReadme(command) }),
    });
    const { tone, text } = answerTo(status, data);
    answer.className = `try-answer ${tone}`;
    answer.textContent = text;
  });
}

function startLuck() {
  const side = $("luck-side");
  side.classList.add("live");
  const show = hang($("luck-sweater"), $("luck-face"));
  if (show) show({ seed: "momos", chest: ["MY", "FAULT"], bands: [], days: null }, "sorry");
  else side.classList.remove("live");
}

if (typeof document !== "undefined") {
  knitAll();
  addCopyButtons();
  $("repairs").classList.add("live");
  bindTabs($("repair-tabs"));
  startQuestion();
  startLuck();
  startTrial();
}
