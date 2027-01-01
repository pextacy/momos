// /sweaters: the sweater taken apart, a studio to knit one, and everything it is made of.
// Safe to import in Node: nothing touches the document before startPage.

import { pokeLine, readRepo } from "./extras.js";
import { $, calm, clothHeight, knitAll, knitCloth, make } from "./kit.js";
import { createMomos, drawMomos, HEAD } from "./momos.js";
import { BRIGHTS, createSweater, GROUNDS, MOTIFS, PATTERNS, sweaterPicture, sweaterPlan } from "./sweater.js";

// ---------------------------------------------------------------- pure helpers

/** One stitch in the sweater's own units, as in sweater.js. */
export const STITCH = { w: 10, h: 8.4 };
const MOST = 10;

/** The word under a score. Same limits as chestWord in src/words.ts. */
export function chestWord(score) {
  if (score === null) return "SHRUG";
  if (score < 40) return "SHAME";
  if (score < 70) return "OH NO";
  if (score < 85) return "MEH";
  return score < 100 ? "FINE" : "WOW";
}

/** How he looks at a finished sweater. Same limits as moodOf in app.js. */
export function scoreMood(score) {
  if (score === null) return "shrug";
  if (score === 100) return "awe";
  if (score >= 85) return "annoyed";
  return score >= 70 ? "shrug" : "gloat";
}

/** A year that nobody lived: 364 days, the first one a Sunday. */
export function madeUpYear(kind) {
  if (kind === "none") return null;
  return Array.from({ length: 364 }, (_, day) => {
    const [week, weekday] = [Math.floor(day / 7), day % 7];
    let stir = Math.imul(day + 11, 2654435761);
    stir = Math.imul(stir ^ (stir >>> 15), 0x2c1b3c6d);
    const dice = ((stir ^ (stir >>> 13)) >>> 0) / 4294967296;
    if (kind === "weekends") return weekday === 0 || weekday === 6 ? 1 + Math.floor(dice * 5) : 0;
    if (kind === "week") return week === 38 ? 9 + Math.floor(dice * 20) : week === 39 && weekday < 2 ? 1 : 0;
    return weekday === 0 || weekday === 6 || dice < 0.25 ? 0 : 1 + Math.floor(dice * dice * 9);
  });
}

/** What the visitor chose, as the sweater wants it. When nothing was typed there is no score, as in a real trial. */
export function studioInput({ name, bands, score, year, dye }) {
  const untyped = bands.length > 0 && bands.every(({ state }) => state === "unknit");
  const shown = untyped ? null : score;
  return {
    score: shown,
    sweater: {
      seed: (readRepo(name) ?? name.trim()).toLowerCase(),
      chest: [shown === null ? "?/100" : `${shown}/100`, chestWord(shown)],
      bands: bands.slice(0, MOST).map(({ id, state }) => ({ id, state })),
      days: madeUpYear(year),
      dye,
    },
  };
}

const many = (count, one, more) => (count === 1 ? `1 ${one}` : `${count} ${more}`);

/** What hangs there, in words. */
export function inWords(input) {
  const plan = sweaterPlan(input);
  const wool = GROUNDS.find(({ color }) => color === plan.colors.ground)?.name ?? "odd";
  const count = (state) => input.bands.filter((band) => band.state === state).length;
  const damage = [
    [count("hole"), "hole", "holes"],
    [count("patched"), "patch", "patches"],
    [count("unknit"), "grey band", "grey bands"],
  ].filter(([n]) => n > 0).map(([n, one, more]) => many(n, one, more));
  const state = input.bands.length === 0 ? "no commands, so only stripes" : damage.length === 0 ? "every band whole" : damage.join(", ");
  return `${wool[0].toUpperCase()}${wool.slice(1)} wool, ${plan.motif.name} motif, ${state}.`;
}

/** Made up for the drawing with the notes: one band of each kind. */
export const SPECIMEN = {
  seed: "invented/one-of-each",
  chest: ["47/100", "OH NO"],
  bands: [{ id: "a", state: "whole" }, { id: "b", state: "patched" }, { id: "c", state: "unknit" }, { id: "d", state: "hole" }],
  days: madeUpYear("steady"),
  dye: 0,
};

/** Where each part is, in units: `at` is where its line ends, `box` what lights up. */
export function partsOf(plan) {
  const { w, h } = STITCH;
  const wide = plan.cols * w;
  const rows = (top, count, left = 0, width = wide) => ({ x: left, y: top * h, width, height: count * h });
  const band = (state) => plan.bands.find((each) => each.state === state);
  const [whole, patched, grey, hole] = ["whole", "patched", "unknit", "hole"].map(band);
  const middle = (each) => (each.top + each.rows / 2) * h;
  const bottom = plan.rows * h;
  const bulb = plan.bands.indexOf(hole);
  const { patch } = patched;
  return {
    wool: { at: [58, 9 * h], box: rows(0, 11) },
    chest: { at: [wide - 160, 25.5 * h], box: rows(12, 18, 110, wide - 220) },
    year: { at: [90, (plan.calendar.top + 3.5) * h], box: rows(plan.calendar.top - 1, 9) },
    motif: { at: [60, (plan.motif.top + 4.5) * h], box: rows(plan.motif.top, 9) },
    band: { at: [60, middle(whole)], box: rows(whole.top, whole.rows) },
    patch: { at: [(patch.left + 1) * w, middle(patched)], box: rows(patch.top - 1, patch.rows + 2, patch.left * w - 10, patch.cols * w + 20) },
    grey: { at: [wide - 40, middle(grey)], box: rows(grey.top, grey.rows) },
    hole: { at: [wide - 90, middle(hole)], box: rows(hole.top, hole.rows) },
    thread: { at: [wide - 24, bottom - 14], box: { x: wide - 300, y: middle(hole), width: 330, height: bottom + 80 - middle(hole) } },
    lights: { at: [((bulb + 0.5) / plan.lights.length) * wide + 15, bottom + 28], box: { x: 0, y: bottom - 2, width: wide, height: 56 } },
  };
}

// ---------------------------------------------------------------- the page

/** Calls back once for each element, when it is nearly in view. */
function whenSeen(elements, callback) {
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      callback(target);
    }
  }, { rootMargin: "300px" });
  for (const element of elements) observer.observe(element);
}

/** Momos in a sweater, in a .stage. Returns null when the browser can't draw. */
function hang(stage, onFit = () => {}) {
  try {
    const [canvas, face] = stage.querySelectorAll("canvas");
    const momos = createMomos(face, { reducedMotion: calm() });
    const sweater = createSweater(canvas, {
      reducedMotion: calm(),
      onFit: (place) => {
        momos.place(place);
        onFit(place);
      },
    });
    return { canvas, momos, sweater };
  } catch (error) {
    console.error("The sweater can't be knitted.", error);
    return null;
  }
}

function startPage() {
  knitAll();
  whenSeen([$("anatomy")], startAnatomy);
  whenSeen([$("studio")], startStudio);
  whenSeen(document.querySelectorAll("canvas[data-mood]"), drawMood);
  startSwatches();
}

// ---------------------------------------------------------------- the sweater taken apart

function startAnatomy(section) {
  const [stage, light, lines] = [$("specimen"), $("spotlight"), $("leaders")];
  const plan = sweaterPlan(SPECIMEN);
  const parts = partsOf(plan);
  const items = [...section.querySelectorAll("[data-part]")];
  const wide = window.matchMedia("(min-width: 1100px)");
  let place = null;
  let chosen = null;
  const X = (x) => place.x + (x - (plan.cols * STITCH.w) / 2) * place.unit;
  const Y = (y) => place.y + y * place.unit;

  function show(name) {
    chosen = name;
    for (const item of items) {
      const on = item.dataset.part === name;
      item.classList.toggle("lit", on);
      item.querySelector("button").setAttribute("aria-pressed", String(on));
    }
    for (const line of lines.children) line.classList.toggle("lit", line.dataset.for === name);
    light.classList.toggle("on", name !== null && place !== null);
    if (!name || !place) return;
    const { box } = parts[name];
    Object.assign(light.style, { left: `${X(box.x)}px`, top: `${Y(box.y)}px`, width: `${box.width * place.unit}px`, height: `${box.height * place.unit}px` });
  }

  function shape(tag, name, attributes) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    element.dataset.for = name;
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function drawLines() {
    if (!place || !wide.matches) return lines.replaceChildren();
    const frame = lines.getBoundingClientRect();
    const on = stage.getBoundingClientRect();
    lines.replaceChildren(...items.flatMap((item) => {
      const name = item.dataset.part;
      const box = item.getBoundingClientRect();
      const left = item.parentElement.classList.contains("at-left");
      const from = [(left ? box.right + 10 : box.left - 10) - frame.left, box.top + 13 - frame.top];
      const to = [on.left - frame.left + X(parts[name].at[0]), on.top - frame.top + Y(parts[name].at[1])];
      const bend = from[0] + (left ? 28 : -28);
      const d = `M${from} H${bend} L${to}`;
      return [
        shape("path", name, { d, class: "halo" }),
        shape("path", name, { d }),
        shape("circle", name, { cx: to[0], cy: to[1], r: 5 }),
      ];
    }));
    show(chosen);
  }

  for (const item of items) {
    const title = item.querySelector("h3");
    const button = make("button", "", title.textContent);
    button.type = "button";
    title.replaceChildren(button);
    const name = item.dataset.part;
    button.addEventListener("click", () => show(chosen === name && !wide.matches ? null : name));
    button.addEventListener("focus", () => button.matches(":focus-visible") && show(name));
    button.addEventListener("blur", () => wide.matches && show(null));
    item.addEventListener("pointerenter", (event) => event.pointerType === "mouse" && show(name));
    item.addEventListener("pointerleave", (event) => event.pointerType === "mouse" && wide.matches && show(null));
  }

  // Beside or under the sweater the list scrolls, and the light goes along with it.
  let asked = false;
  window.addEventListener("scroll", () => {
    if (wide.matches || asked) return;
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      const box = stage.getBoundingClientRect();
      const under = items[0].getBoundingClientRect().left < box.right;
      const line = under ? box.bottom + 40 : window.innerHeight * 0.45;
      const first = items[0].getBoundingClientRect().top;
      const last = items.at(-1).getBoundingClientRect().bottom;
      const now = first > line || last < line ? null : items.findLast((item) => item.getBoundingClientRect().top <= line);
      const name = now?.dataset.part ?? null;
      if (name !== chosen) show(name);
    });
  }, { passive: true });

  const hung = hang(stage, (next) => {
    place = next;
    drawLines();
    show(chosen);
  });
  hung?.momos.mood("gloat");
  hung?.sweater.update(SPECIMEN);
  new ResizeObserver(drawLines).observe(lines);
  document.fonts?.ready.then(drawLines);
}

// ---------------------------------------------------------------- the studio

const STATES = [["whole", "Works"], ["patched", "Repaired"], ["hole", "Broken"], ["unknit", "Not typed"]];
const SAYS = {
  whole: "It works. He had hoped otherwise.",
  patched: "It broke and was repaired. That makes a patch.",
  hole: "It stayed broken. Mind the thread.",
  unknit: "He didn't type it. Grey wool, and thin.",
};

function startStudio() {
  const [stage, list, add, score, said] = [$("studio-stage"), $("studio-commands"), $("studio-add"), $("studio-score"), $("studio-said")];
  const choice = { name: $("studio-name").value, bands: [], score: Number(score.value), year: $("studio-year").value, dye: 0 };
  let made = 0;
  let place = null;
  let calming = null;
  let typing = null;
  const hung = hang(stage, (next) => (place = next));

  function knit(words = "") {
    const { score: shown, sweater } = studioInput(choice);
    const text = inWords(sweater);
    $("studio-score-says").textContent = shown === null ? "No score: nothing was typed" : sweater.chest.join(" ");
    said.textContent = words;
    $("studio-facts").textContent = text;
    hung?.canvas.setAttribute("aria-label", `Momos in a made-up sweater. On the chest: ${sweater.chest.join(" ")}. ${text}`);
    if (calming === null) hung?.momos.mood(scoreMood(shown));
    hung?.sweater.update(sweater);
  }

  /** A moment of his first reaction, then what he makes of the whole. */
  function react(mood, words) {
    clearTimeout(calming);
    hung?.momos.mood(mood);
    calming = setTimeout(() => {
      calming = null;
      hung?.momos.mood(scoreMood(studioInput(choice).score));
    }, 1700);
    knit(words);
  }

  let pokes = 0;
  stage.addEventListener("click", (event) => {
    const box = stage.querySelector(".face").getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) return;
    react("horror", pokeLine(pokes));
    pokes += 1;
  });

  function number() {
    [...list.children].forEach((row, i) => {
      row.querySelector("legend").textContent = `Command ${i + 1}`;
      row.querySelector(".studio-remove").setAttribute("aria-label", `Remove command ${i + 1}`);
    });
    const full = choice.bands.length >= MOST;
    add.disabled = full;
    add.textContent = full ? "Ten is the most he types" : "Add a command";
  }

  function addBand(state) {
    made += 1;
    const band = { id: `made-${made}`, state };
    choice.bands.push(band);
    const options = STATES.map(([value, label]) => {
      const radio = make("input", "");
      Object.assign(radio, { type: "radio", name: band.id, value, checked: value === state });
      radio.addEventListener("change", () => {
        band.state = value;
        react(value === "hole" ? "horror" : value === "whole" ? "annoyed" : "watching", SAYS[value]);
      });
      return make("label", value, radio, make("span", "", label));
    });
    const remove = make("button", "studio-remove", "Remove");
    remove.type = "button";
    const row = make("li", "", make("fieldset", "", make("legend", ""), make("div", "choices", ...options)), remove);
    remove.addEventListener("click", () => {
      choice.bands.splice(choice.bands.indexOf(band), 1);
      row.remove();
      number();
      knit("One command less.");
      add.focus({ preventScroll: true });
    });
    list.append(row);
    number();
  }

  for (const state of ["whole", "patched", "unknit"]) addBand(state);
  add.addEventListener("click", () => {
    addBand("whole");
    knit("One more band.");
  });
  $("studio-name").addEventListener("input", (event) => {
    choice.name = event.target.value;
    choice.dye = 0;
    clearTimeout(typing);
    typing = setTimeout(() => knit(choice.name.trim() === "" ? "No name? Then you get the wool from the first page." : ""), 180);
  });
  score.addEventListener("input", () => {
    choice.score = Number(score.value);
    knit();
  });
  $("studio-year").addEventListener("change", (event) => {
    choice.year = event.target.value;
    knit(choice.year === "none" ? "Without the commits there is no calendar." : "");
  });
  $("studio-dye").addEventListener("click", () => {
    choice.dye += 1;
    knit("Same damage, other wool.");
  });

  $("studio-save").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!hung || !place || button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    try {
      const { score: shown, sweater } = studioInput(choice);
      const blob = await studioPicture(sweater, scoreMood(shown), { ...place, y: place.y - hung.canvas.offsetTop }, hung.canvas);
      const address = URL.createObjectURL(blob);
      const link = make("a", "");
      Object.assign(link, { href: address, download: "momos-studio-sweater.png" });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(address), 60000);
      said.textContent = "Saved. It says that it was made in the studio.";
    } catch (error) {
      console.error("The picture can't be made.", error);
      said.textContent = "I couldn't make the picture. A screenshot will do.";
    }
    button.removeAttribute("aria-disabled");
  });
  knit("Go on. Break something.");
}

/**
 * sweaterPicture's own caption says "Momos judged", and nobody judged this one. So it only
 * makes the bare sweater here; he and the words are put around it. `place` is where the
 * neckline is on the living sweater of the same input, and tells the size of a unit.
 */
async function studioPicture(input, mood, place, canvas) {
  await document.fonts?.load('400 60px "Shrikhand"').catch(() => {});
  const bare = await createImageBitmap(await sweaterPicture(input, { width: 1320, bare: true }));
  const units = Math.min(canvas.clientWidth, (canvas.clientHeight * bare.width) / bare.height) / place.unit;
  const scale = bare.width / units;
  const top = Math.round(-HEAD.top * scale + 36);
  const sheet = make("canvas", "");
  Object.assign(sheet, { width: 1600, height: top + bare.height + 210 });
  const ctx = sheet.getContext("2d");
  ctx.fillStyle = "#f8edd6";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.drawImage(bare, (sheet.width - bare.width) / 2, top);
  bare.close();
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, sheet.width / 2, top + (place.y / place.unit) * scale);
  drawMomos(ctx, mood);
  ctx.restore();
  ctx.textAlign = "center";
  ctx.fillStyle = "#761b34";
  ctx.font = '400 92px Shrikhand, "Cooper Black", Georgia, serif';
  ctx.fillText("Made in the studio", sheet.width / 2, sheet.height - 112);
  ctx.fillStyle = "#12262a";
  ctx.font = '700 38px Chivo, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText("A made-up sweater. Not a verdict on any repo.", sheet.width / 2, sheet.height - 46);
  return new Promise((resolve, reject) => sheet.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The browser could not make the picture."))), "image/png"));
}

// ---------------------------------------------------------------- the line-up, the faces, the swatches

function drawMood(canvas) {
  const scale = (canvas.clientWidth / HEAD.width) * Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  Object.assign(canvas, { width: Math.round(HEAD.width * scale), height: Math.round(HEAD.height * scale) });
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, -HEAD.left * scale, -HEAD.top * scale);
  drawMomos(ctx, canvas.dataset.mood);
}

/** Ground and figure of each swatch. */
const PICTURES = [["petrol", "mint"], ["forest", "cream"], ["plum", "pink"], ["navy", "cream"], ["lime", "forest"], ["cream", "maroon"], ["brown", "yellow"], ["purple", "cream"]];
const BANDS = [["purple", "cream"], ["orange", "plum"], ["teal", "cream"], ["magenta", "yellow"], ["yellow", "navy"], ["blue", "cream"]];

function startSwatches() {
  const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
  const swatch = (bands, size) => {
    const canvas = make("canvas", "swatch");
    canvas.setAttribute("aria-hidden", "true");
    return { canvas, bands, size };
  };
  const all = new Map();
  const keep = (each) => (all.set(each.canvas, each), each.canvas);

  $("motifs").replaceChildren(...Object.keys(MOTIFS).map((motif, i) => {
    const [ground, color] = PICTURES[i % PICTURES.length];
    return make("li", "", make("div", "", keep(swatch([{ plain: 2, ground }, { motif, ground, color }, { plain: 2, ground }], null))), make("span", "", sentence(motif)));
  }));
  $("patterns").replaceChildren(...Object.keys(PATTERNS).map((pattern, i) => {
    const [ground, color] = BANDS[i % BANDS.length];
    return make("li", "", make("span", "", sentence(pattern)), keep(swatch([{ pattern, ground, color, rows: 6 }], 10)));
  }));
  // The height first, so that nothing jumps when the wool comes.
  for (const each of all.values()) {
    each.size ??= each.canvas.clientWidth / 28;
    each.canvas.style.height = `${clothHeight(each.bands, each.size)}px`;
  }
  whenSeen(all.keys(), (canvas) => knitCloth(canvas, { ...all.get(canvas), animate: false }));

  const wool = ({ name, color }) => {
    const ball = make("i", "");
    ball.style.backgroundColor = color;
    return make("li", "", ball, make("span", "", sentence(name)));
  };
  $("grounds").replaceChildren(...GROUNDS.map(wool));
  $("brights").replaceChildren(...Object.entries(BRIGHTS).map(([name, color]) => wool({ name, color })));
}

if (typeof document !== "undefined") startPage();
