// What the page can do beyond showing a verdict: remember, compare, plan, share, snow and noise.
// The first half is pure and tested. Nothing here ever leaves the browser.

// ---------------------------------------------------------------- pure helpers

const ID = /^[a-z0-9][a-z0-9-]{7,59}$/;
const KEEP = 40;

/** What the server will read out of a pasted text: "owner/name", or null. Same rules as parseRepo in github.ts. */
export function readRepo(input) {
  if (typeof input !== "string" || input.length > 300) return null;
  const text = input.trim();
  const found =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/([^/?#\s]+)(?:[/?#].*)?$/i.exec(text) ??
    /^git@github\.com:([^/\s]+)\/([^/\s]+)$/i.exec(text) ??
    /^([^/\s]+)\/([^/\s]+)$/.exec(text);
  const [owner, name] = [found?.[1] ?? "", (found?.[2] ?? "").replace(/\.git$/, "")];
  return /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner) && /^[A-Za-z0-9._-]{1,100}$/.test(name) && !/^\.{1,2}$/.test(name) ? `${owner}/${name}` : null;
}

/** Said under the field, but only when it isn't plain to see. */
export function readAs(input) {
  const repo = readRepo(input);
  return repo !== null && repo !== input.trim() ? `I read that as ${repo}.` : "";
}

/** The list as it is after this verdict. Newest first; failures and examples are not remembered. */
export function remember(list, verdict, now) {
  const kept = cleanList(list).filter((entry) => entry.id !== verdict.id);
  if (verdict.phase !== "done" || verdict.example || !ID.test(verdict.id)) return cleanList(list);
  const old = cleanList(list).find((entry) => entry.id === verdict.id);
  const entry = { id: verdict.id, repo: verdict.repo, score: verdict.marks?.score ?? null, word: verdict.words.chest[1], at: old?.at ?? now };
  return [entry, ...kept].sort((a, b) => b.at - a.at).slice(0, KEEP);
}

/** Whatever is in the browser's storage may be old, or not ours. */
export function cleanList(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((entry) => entry && ID.test(entry.id) && typeof entry.repo === "string" && typeof entry.word === "string" &&
    typeof entry.at === "number" && (entry.score === null || Number.isInteger(entry.score)));
}

/** The newest verdict of every repo. */
export function latest(list) {
  const seen = new Set();
  return cleanList(list).filter(({ repo }) => !seen.has(repo.toLowerCase()) && seen.add(repo.toLowerCase())).slice(0, 8);
}

/** How this one compares with the last time, in a sentence, or "". */
export function sinceLast(list, verdict) {
  const score = verdict.marks?.score ?? null;
  if (verdict.phase !== "done" || verdict.example || score === null) return "";
  const own = cleanList(list).find((entry) => entry.id === verdict.id);
  const before = cleanList(list).find((entry) =>
    entry.id !== verdict.id && entry.score !== null && entry.repo.toLowerCase() === verdict.repo.toLowerCase() && (!own || entry.at < own.at));
  if (!before) return "";
  const gap = score - before.score;
  if (gap === 0) return `The same ${score} as last time.`;
  return gap > 0 ? `${gap} more than last time. Somebody has been listening.` : `${-gap} fewer than last time. That takes effort.`;
}

/** What is lost, dearest first: [{ id, points, text }]. */
export function shortestWay(marks) {
  if (!marks || marks.score === null) return [];
  return marks.groups
    .flatMap((group) => group.marks.map((mark) => ({ id: `${group.id}.${mark.id}`, points: mark.max - mark.got, text: mark.advice ?? "" })))
    .filter(({ points, text }) => points > 0 && text !== "")
    .sort((a, b) => b.points - a.points);
}

export function duration(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return whole === 1 ? "1 second" : `${whole} seconds`;
  const minutes = Math.floor(whole / 60);
  return `${minutes} min${whole % 60 ? ` ${whole % 60} s` : ""}`;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** { done, total, text } while he works, or null. */
export function progress(verdict, seconds) {
  if (verdict.phase === "done" || verdict.phase === "failed" || verdict.phase === "queued") return null;
  const typed = verdict.steps.filter((step) => step.state !== "skipped");
  const busy = typed.findIndex((step) => step.state === "typing" || step.state === "repairing");
  const done = typed.filter((step) => !["waiting", "typing", "repairing"].includes(step.state)).length;
  const what = busy >= 0 ? `Command ${busy + 1} of ${typed.length}, ` : "";
  return { done, total: Math.max(1, typed.length), text: `${what}${clock(Math.max(0, seconds))}` };
}

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** What the calendar on the sweater says, in a sentence, or "". */
export function calendarFacts(commits) {
  if (!commits || !Array.isArray(commits.days)) return "";
  const total = commits.days.reduce((sum, count) => sum + count, 0);
  if (total === 0) return "No commit in the last year.";
  const week = DAYS.map((_, day) => commits.days.reduce((sum, count, index) => sum + (index % 7 === day ? count : 0), 0));
  const best = week.indexOf(Math.max(...week));
  let [run, streak] = [0, 0];
  for (const count of commits.days) {
    run = count > 0 ? run + 1 : 0;
    streak = Math.max(streak, run);
  }
  const parts = [`${commits.partial ? "More than " : ""}${total} ${total === 1 ? "commit" : "commits"} in the last year`];
  if (total >= 10) parts.push(`most of them on ${DAYS[best]}`);
  if (streak >= 3) parts.push(`${streak} days in a row at best`);
  return `${parts.join(", ")}.`;
}

/** The other facts, for the small print. */
export function smallPrint(verdict) {
  if (verdict.phase !== "done") return [];
  const seconds = verdict.steps.reduce((sum, step) => sum + (step.seconds ?? 0), 0);
  const tools = Object.entries(verdict.tools ?? {}).map(([tool, version]) => `${tool} ${version}`);
  const facts = [];
  if (verdict.finishedAt) facts.push(["Judged", new Date(verdict.finishedAt).toISOString().slice(0, 16).replace("T", " at ").concat(" UTC")]);
  if (seconds > 0) facts.push(["Typing took", duration(seconds)]);
  if (tools.length > 0) facts.push([verdict.example ? "The computer had" : "The fresh machine had", tools.join(", ")]);
  const calendar = calendarFacts(verdict.commits);
  if (calendar) facts.push(["The calendar", calendar]);
  return facts;
}

/** A line of the README on GitHub, at the commit that was judged, or null. */
export function lineLink(verdict, line) {
  if (verdict.example || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(verdict.url) || !/^[0-9a-f]{40}$/.test(verdict.sha ?? "")) return null;
  const path = typeof verdict.readme === "string" ? verdict.readme : "README.md";
  return `${verdict.url}/blob/${verdict.sha}/${path.split("/").map(encodeURIComponent).join("/")}?plain=1#L${line}`;
}

export function postText(verdict, address) {
  if (verdict.looked) return `Momos read ${verdict.repo} and typed nothing. ${verdict.words.chest.join(" ")}: "${verdict.words.headline}" ${address}`;
  return `Momos typed the README of ${verdict.repo} into ${verdict.example ? "a computer, as a recorded example" : "a fresh machine"}. ${verdict.words.chest.join(" ")}: "${verdict.words.headline}" ${address}`;
}

export function badgeMarkdown(verdict, origin) {
  const score = verdict.marks?.score ?? null;
  return `[![Momos: ${verdict.looked ? `${verdict.words.chest[0]}, only read` : score === null ? "no score" : `${score}/100`}](${origin}/api/verdicts/${verdict.id}/badge.svg)](${origin}/v/${verdict.id})`;
}

/** What each file is good for. The order is the order on the page. */
export const FILES = {
  "setup.sh": ["Setup script", "Everything that worked, repairs included, in one go."],
  "quickstart.md": ["Quick start for the README", "Only commands that worked. Paste it in."],
  "workflow.yml": ["GitHub workflow", "Types the README on every push, so you hear it when it breaks."],
  "report.md": ["Report", "The whole verdict in Markdown."],
  "issue.md": ["Issue", "What to tell the repo, politely."],
  "junit.xml": ["JUnit results", "For machines that read test results."],
  "verdict.txt": ["Plain text", "For a terminal, or a very old printer."],
  "card.svg": ["Card", "A small picture that fits anywhere."],
};

const KEYS = new Map([["/", "field"], ["n", "new"], ["s", "save"], ["c", "copy"], ["m", "poke"], ["?", "help"]]);

/** Which key does what, or null. Nothing while somebody types, or holds another key. */
export function shortcut(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return null;
  if (event.typing) return null;
  return KEYS.get(event.key) ?? null;
}

const LINES = [
  "Stop that. I am working.",
  "The eyes are loose. The judgement isn't.",
  "I was thrown off Olympus for less.",
  "This crown is real laurel. The wool isn't.",
  "A README is a promise. I collect the broken ones.",
  "It works on your machine. I believe you. Nobody else will.",
  "Poke a repo instead.",
];
export const pokeLine = (count) => LINES[count % LINES.length];

/** Notes of "Jingle Bells" (1857, so everybody's): [pitch in Hz, beats]. A bad score gets it wrong. */
export function tune(score) {
  const [e, g, c, d] = [659.3, 784, 523.3, 587.3];
  const notes = [[e, 1], [e, 1], [e, 2], [e, 1], [e, 1], [e, 2], [e, 1], [g, 1], [c, 1.5], [d, 0.5], [e, 4]];
  if (score === null || score >= 85) return notes;
  // The worse the score, the flatter the end.
  const flat = score >= 70 ? 0.97 : score >= 40 ? 0.88 : 0.75;
  return notes.map(([pitch, beats], index) => [index > 5 ? pitch * flat ** ((index - 5) / 3) : pitch, beats]);
}

// ---------------------------------------------------------------- the browser's memory

/** Storage may be switched off, or full. Then he forgets, and nothing else happens. */
export function recall(key, otherwise) {
  try {
    const text = window.localStorage.getItem(`momos.${key}`);
    return text === null ? otherwise : JSON.parse(text);
  } catch {
    return otherwise;
  }
}

export function store(key, value) {
  try {
    if (value === null) window.localStorage.removeItem(`momos.${key}`);
    else window.localStorage.setItem(`momos.${key}`, JSON.stringify(value));
  } catch {
    // He forgets.
  }
}

// ---------------------------------------------------------------- noise

/** Plucked, slightly out of tune, and only after somebody has switched it on. */
export function createNoise() {
  let context = null;
  const note = (pitch, at, length, volume, type) => {
    const [voice, loud] = [context.createOscillator(), context.createGain()];
    voice.type = type;
    voice.frequency.value = pitch;
    loud.gain.setValueAtTime(0.0001, at);
    loud.gain.exponentialRampToValueAtTime(volume, at + 0.01);
    loud.gain.exponentialRampToValueAtTime(0.0001, at + length);
    voice.connect(loud).connect(context.destination);
    voice.start(at);
    voice.stop(at + length + 0.05);
  };
  const ready = () => {
    context ??= new AudioContext();
    void context.resume();
    return context.currentTime + 0.03;
  };
  return {
    needles() {
      const now = ready();
      for (const [index, pitch] of [2100, 1700, 2300].entries()) note(pitch, now + index * 0.07, 0.05, 0.05, "triangle");
    },
    jingle(score) {
      let at = ready();
      for (const [pitch, beats] of tune(score)) {
        note(pitch, at, beats * 0.2 + 0.12, 0.09, "square");
        note(pitch * 1.007, at, beats * 0.2 + 0.12, 0.05, "triangle");
        at += beats * 0.2;
      }
    },
  };
}

// ---------------------------------------------------------------- snow

/** Yarn fluff. A canvas over the page that lets every click through. */
export function createSnow(canvas) {
  const ctx = canvas.getContext("2d");
  const flakes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), size: 2 + Math.random() * 4, sway: Math.random() * 6.3 }));
  let [frame, last] = [0, 0];
  const tick = (now) => {
    frame = requestAnimationFrame(tick);
    if (now - last < 32) return;
    const time = Math.min(0.1, (now - last) / 1000);
    last = now;
    const [width, height] = [window.innerWidth, window.innerHeight];
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "rgb(150 178 184 / 45%)";
    ctx.beginPath();
    for (const flake of flakes) {
      flake.y += (time * (18 + flake.size * 9)) / height;
      if (flake.y > 1.02) Object.assign(flake, { y: -0.02, x: Math.random() });
      const x = flake.x * width + Math.sin(now / 1400 + flake.sway) * 14;
      ctx.moveTo(x + flake.size, flake.y * height);
      ctx.arc(x, flake.y * height, flake.size, 0, 6.3);
    }
    ctx.fill();
  };
  return {
    show(on) {
      canvas.hidden = !on;
      cancelAnimationFrame(frame);
      if (on) frame = requestAnimationFrame(tick);
    },
  };
}

/** A button answers in its own place for a moment. It keeps its width, so its neighbours stay under the pointer. */
export function flash(element, label, answer) {
  element.style.minWidth = `${element.offsetWidth}px`;
  element.textContent = answer;
  setTimeout(() => {
    element.textContent = label;
    element.style.minWidth = "";
  }, 1500);
}

/** The saved picture on a square of 1080, as the networks like it. */
export async function squarePicture(blob) {
  const picture = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ff9dc4";
  ctx.fillRect(0, 0, 1080, 1080);
  const scale = 1040 / Math.max(picture.width, picture.height);
  ctx.drawImage(picture, (1080 - picture.width * scale) / 2, (1080 - picture.height * scale) / 2, picture.width * scale, picture.height * scale);
  picture.close();
  return new Promise((done, fail) => canvas.toBlob((made) => (made ? done(made) : fail(new Error("The browser could not make the picture."))), "image/png"));
}
