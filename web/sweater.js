// The sweater: a year of commits, one band per command, and no taste.
// Plain canvas, no library. Nothing here touches the DOM at import time.
//
// Three layers of work:
//   sweaterInput  verdict -> the little that the drawing needs
//   sweaterPlan   input -> which stitch has which colour (pure, tested in Node)
//   the rest      plan -> pixels, and time -> pixels while something moves

import { HEAD, drawMomos } from "./momos.js";

/** @import { SweaterBandState, SweaterInput, Verdict } from "../src/types.ts" */

// ---------------------------------------------------------------- sizes

const COLS = 66;
/** One stitch, in drawing units. Everything else is measured in these. */
const W = 10;
const H = 8.4;
const BODY = COLS * W;

const CHEST_ROWS = 31;
const FIRST_LINE = 13;
const SECOND_LINE = 22;
const HEM_ROWS = 6;
const MOTIF_ROWS = 9;
const WEEKS = 52;
const DAYS = WEEKS * 7;
const MAX_BANDS = 10;
/** Rows of a band by the number of bands, so that ten still fit. */
const BAND_ROWS = [0, 9, 8, 6, 5, 4, 4, 3, 3, 3, 3];

const NECK = { x: BODY / 2, rx: 143, ry: 81, ringWidth: 23 };
/** Where the shoulder starts to fall, and how steeply. */
const SHOULDER_X = 50;
const SHOULDER_FALL = 0.379;
const SLEEVE = { angle: 0.148, pivotRow: 30, cols: 15, tucked: 5 };

const MARGIN = { side: 14, top: 10, bottom: 84 };

const TIMES = { hole: 1500, patched: 1100, whole: 550, knitIn: 4200, knitHold: 350, knitOut: 900, twinkle: 900 };
const FRAME_GAP = 30;

// ---------------------------------------------------------------- yarn

const CREAM = "#f8edd6";
const GREY = "#86808a";
const PALE_GREY = "#a19a97";
const INK = "#2b2430";
const PATCH_RED = "#cb2338";

/** @typedef {{ name: string, color: string }} Yarn */

/** @type {Yarn[]} */
export const GROUNDS = [
  { name: "maroon", color: "#761b34" },
  { name: "brown", color: "#8a431b" },
  { name: "forest", color: "#1f5a3c" },
  { name: "navy", color: "#2a3872" },
  { name: "plum", color: "#592468" },
  { name: "petrol", color: "#14525f" },
  { name: "olive", color: "#5a5517" },
];

/** Red is missing on purpose: it belongs to the patches. */
export const BRIGHTS = {
  lime: "#94ba2a",
  orange: "#e9842c",
  pink: "#e8698d",
  magenta: "#d93583",
  purple: "#8a5cc6",
  blue: "#4a90dd",
  teal: "#1fa39b",
  yellow: "#e8bb2c",
  mint: "#5fcaa4",
};

/** Hand-picked for the first page. */
const HOME_YARN = {
  ground: "#761b34",
  trim: BRIGHTS.blue,
  motif: BRIGHTS.lime,
  pompom: BRIGHTS.teal,
  bands: [BRIGHTS.purple, BRIGHTS.magenta, BRIGHTS.orange, BRIGHTS.yellow, BRIGHTS.teal],
};

const LIGHTS = {
  green: "#4fd673",
  orange: "#ffae3d",
  darkRed: "#7c1a28",
  red: "#ff4a55",
  white: "#ffffff",
  grey: "#6d6672",
};
const HOME_LIGHTS = ["#2fc6bb", "#a8d13a", "#ff7fa6", "#5cabf2", "#a877e0"];

// ---------------------------------------------------------------- charts

/** Each is 11 stitches wide and 7 rows high. */
export const MOTIFS = {
  reindeer: ["#.#.....#.#", ".##.....##.", "..##...##..", "...#####...", "..##.#.##..", "....###....", "....###...."],
  tree: [".....#.....", "....###....", "...#####...", "....###....", "..#######..", ".#########.", ".....#....."],
  heart: ["..##...##..", ".####.####.", ".#########.", "..#######..", "...#####...", "....###....", ".....#....."],
  snowflake: [".....#.....", "..#..#..#..", "...#.#.#...", ".####.####.", "...#.#.#...", "..#..#..#..", ".....#....."],
  bug: [".#..###..#.", "..#.###.#..", "...#####...", ".####.####.", "...##.##...", "..#.#.#.#..", ".#..###..#."],
  skull: ["..#######..", ".#########.", ".#..###..#.", ".#..###..#.", "..###.###..", "...#####...", "...#.#.#..."],
  computer: [".#########.", ".#.......#.", ".#.#...#.#.", ".#..###..#.", ".#.#...#.#.", ".#########.", "###########"],
  ghost: ["...#####...", "..#######..", "..#..#..#..", "..#..#..#..", "..#######..", "..#######..", "..#.#.#.#.."],
};

export const FONT = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "##..#", "#.#.#", "#..##", "#..##", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  0: [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  1: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  2: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  3: ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  4: ["#..#.", "#..#.", "#..#.", "#####", "...#.", "...#.", "...#."],
  5: ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  6: [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  7: ["#####", "....#", "...#.", "...#.", "..#..", "..#..", "..#.."],
  8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  9: [".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
  "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

/** A wave between 0 and high, one stitch at a time. */
function triangle(x, high) {
  if (high < 1) return 0;
  const at = x % (2 * high);
  return at <= high ? at : 2 * high - at;
}

/** Which stitches of a band take the second yarn. Each gets (column, row, rows). */
export const PATTERNS = {
  lattice: (c, r, n) => triangle(c, n - 1) === r || triangle(c, n - 1) === n - 1 - r,
  zigzag: (c, r, n) => triangle(c, n - 1) === n - 1 - r,
  slant: (c, r) => (c + r) % 5 === 0,
  dots: (c, r) => r % 2 === 1 && (c + (r % 4 === 1 ? 0 : 2)) % 4 === 0,
  teeth: (c, r, n) => (Math.floor(c / 3) % 2 === 0 ? r === 0 : r === n - 1) || (c % 3 === 0 && r > 0 && r < n - 1),
  crosses: (c, r, n) => {
    const x = Math.abs((c % 6) - 2);
    const y = Math.abs(r - Math.floor((n - 1) / 2));
    return (x === 0 && y <= 1) || (y === 0 && x <= 1);
  },
};

// ---------------------------------------------------------------- small mathematics

/** FNV-1a with a final stir: the same words always give the same number. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** A number from 0 to 1 that belongs to a place on the cloth. */
function grain(a, b, c = 0) {
  let h = Math.imul(a + 101, 0x9e3779b1) ^ Math.imul(b + 57, 0x85ebca6b) ^ Math.imul(c + 13, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function shuffled(list, seed) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = hash(`${seed}:${i}`) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const easeOut = (x) => 1 - (1 - x) ** 3;

function channels(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, share) {
  const y = channels(b);
  const out = channels(a).map((x, i) => Math.round(x + (y[i] - x) * share));
  return `#${out.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

const lighter = (color, share) => mix(color, "#fff3dc", share);
const darker = (color, share) => mix(color, "#12060c", share);

function alpha(color, share) {
  return `rgba(${channels(color).join(",")},${share})`;
}

function luminance(color) {
  const [r, g, b] = channels(color).map((x) => {
    const c = x / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

// ---------------------------------------------------------------- verdict -> input

/** @type {Record<string, SweaterBandState>} */
const BAND_STATES = {
  waiting: "empty",
  typing: "knitting",
  repairing: "knitting",
  works: "whole",
  repaired: "patched",
  broken: "hole",
  blocked: "unknit",
  skipped: "unknit",
};

/**
 * @param {Verdict | null} verdict null: the first page
 * @returns {SweaterInput}
 */
export function sweaterInput(verdict) {
  if (!verdict) return { seed: "", chest: ["SHOW", "ME"], bands: [], days: null };
  return {
    seed: verdict.repo.toLowerCase(),
    chest: [verdict.words.chest[0], verdict.words.chest[1]],
    bands: verdict.steps.slice(0, MAX_BANDS).map((step) => ({ id: step.id, state: BAND_STATES[step.state] ?? "empty" })),
    days: verdict.commits?.days ?? null,
  };
}

// ---------------------------------------------------------------- input -> plan

function knittable(line) {
  const text = [...String(line ?? "").toUpperCase()].slice(0, 7);
  return text.map((letter) => (Object.hasOwn(FONT, letter) ? letter : " ")).join("");
}

function chooseYarn(seed) {
  if (seed === "") return HOME_YARN;
  const ground = GROUNDS[hash(`${seed}:ground`) % GROUNDS.length].color;
  const order = shuffled(Object.values(BRIGHTS), `${seed}:yarn`);
  const trim = order.find((color) => contrast(color, ground) >= 2.6) ?? BRIGHTS.yellow;
  const rest = order.filter((color) => color !== trim);
  const motif = rest.find((color) => contrast(color, ground) >= 2.6) ?? CREAM;
  const others = rest.filter((color) => color !== motif);
  return { ground, trim, motif, pompom: others[0], bands: [...others.slice(1), motif, others[0]] };
}

/** The second yarn of a band: whichever tint can be told apart from the first. */
function accentFor(color, seed) {
  const tints = ["#f7e3b0", "#7fe0d0", "#ffb1cf", "#ffd35c", "#c9b5f5", "#5b1c3c", "#22305f"];
  return shuffled(tints, seed).find((tint) => contrast(tint, color) >= 1.9) ?? CREAM;
}

/** 0 for a day without commits, else 1 to 4. */
function commitLevel(count, most) {
  if (!(count > 0)) return 0;
  return clamp(Math.ceil((4 * Math.log1p(count)) / Math.log1p(most)), 1, 4);
}

function neckCuts(x, y) {
  const dx = (x - NECK.x) / NECK.rx;
  const dy = y / NECK.ry;
  return dx * dx + dy * dy < 0.86;
}

/**
 * Pure: every colour and every place, nothing drawn.
 *
 * `grid[row][column]` is the colour of a finished stitch, or null where there is no
 * stitch: outside the shoulders, in the neck, and in the holes. `sleeve[row]` is one
 * colour per row (null in a hole). `bands[i].knit` is the band as it would be if
 * everything had worked, which the animations need.
 *
 * @param {SweaterInput} input
 */
export function sweaterPlan(input) {
  const repo = String(input.seed ?? "");
  // Another number is another dye: same repo, same holes, other wool.
  const seed = input.dye ? `${repo}#${input.dye}` : repo;
  const yarn = chooseYarn(seed);
  const chest = [knittable(input.chest?.[0]), knittable(input.chest?.[1])];
  const steps = (input.bands ?? []).slice(0, MAX_BANDS);
  const days = Array.isArray(input.days) ? Array.from({ length: DAYS }, (_, i) => Number(input.days?.[i]) || 0) : null;

  /** @type {(string | null)[][]} */
  const grid = [];
  /** @type {(string | null)[]} */
  const sleeve = [];
  const row = (paint, sleeveColor) => {
    grid.push(Array.from({ length: COLS }, (_, c) => paint(c)));
    sleeve.push(sleeveColor);
  };

  // The chest, with its two lines.
  const letters = new Map();
  chest.forEach((line, index) => {
    // Blanks at the ends would push the words off the middle.
    const text = line.trim();
    const widths = [...text].map((letter) => (letter === " " ? 3 : 6));
    const left = Math.round((COLS - (widths.reduce((a, b) => a + b, 0) - 1)) / 2);
    [...text].forEach((letter, i) => {
      const from = left + widths.slice(0, i).reduce((a, b) => a + b, 0);
      FONT[letter].forEach((dots, y) => {
        [...dots].forEach((dot, x) => {
          if (dot === "#") letters.set(`${(index === 0 ? FIRST_LINE : SECOND_LINE) + y}:${from + x}`, index);
        });
      });
    });
  });
  for (let r = 0; r < CHEST_ROWS; r += 1) {
    row((c) => {
      const x = (c + 0.5) * W;
      const y = (r + 0.5) * H;
      if (Math.min(x, BODY - x) < SHOULDER_X - y / SHOULDER_FALL || neckCuts(x, y)) return null;
      const line = letters.get(`${r}:${c}`);
      return line === undefined ? yarn.ground : line === 0 ? yarn.trim : CREAM;
    }, yarn.ground);
  }

  // A year of commits: one column a week, one row a day.
  let calendar = null;
  if (days) {
    const backing = darker(yarn.ground, 0.5);
    const most = days.reduce((a, b) => Math.max(a, b), 0);
    const levels = days.map((count) => commitLevel(count, most));
    const colors = [
      lighter(yarn.ground, 0.17),
      mix(lighter(yarn.ground, 0.2), yarn.trim, 0.62),
      lighter(yarn.trim, 0.22),
      lighter(yarn.trim, 0.58),
      "#fff6e0",
    ];
    const left = (COLS - WEEKS) / 2;
    calendar = { top: grid.length + 1, left, levels, colors };
    for (let r = -1; r < 8; r += 1) {
      row((c) => {
        const week = c - left;
        if (r < 0 || r > 6 || week < 0 || week >= WEEKS) return backing;
        return colors[levels[week * 7 + r]];
      }, backing);
    }
  }

  // The motif.
  const names = Object.keys(MOTIFS);
  const name = seed === "" ? "tree" : names[hash(`${seed}:motif`) % names.length];
  const motif = { name, top: grid.length };
  const figure = darker(yarn.ground, 0.3);
  for (let r = 0; r < MOTIF_ROWS; r += 1) {
    row((c) => (MOTIFS[name][r - 1]?.[(c % 13) - 1] === "#" && c < 65 ? figure : yarn.motif), yarn.motif);
  }

  // One band per command. Without commands: stripes, because it's that kind of sweater.
  const bands = [];
  if (steps.length === 0) {
    yarn.bands.slice(0, 4).forEach((color) => {
      row(() => color, color);
      row(() => color, color);
      row(() => CREAM, CREAM);
    });
  }
  const full = BAND_ROWS[steps.length] ?? 0;
  const dividers = steps.length <= 6;
  const patterns = shuffled(Object.keys(PATTERNS), `${seed}:patterns`);
  steps.forEach((step, index) => {
    if (dividers && index > 0) {
      const color = index % 2 === 1 ? yarn.ground : CREAM;
      row(() => color, color);
    }
    const color = yarn.bands[index % yarn.bands.length];
    const accent = accentFor(color, `${seed}:accent:${index}`);
    const pattern = patterns[index % patterns.length];
    const rows = step.state === "unknit" ? Math.max(1, Math.min(3, Math.floor(full / 2))) : full;
    const top = grid.length;
    const knit = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: COLS }, (_, c) => (PATTERNS[pattern](c, r, rows) ? accent : color)),
    );
    const plain = step.state === "unknit" ? (index % 2 ? PALE_GREY : mix(PALE_GREY, GREY, 0.45)) : index % 2 ? mix(GREY, PALE_GREY, 0.35) : GREY;
    // A hole leaves a few stitches at both ends. That is all that holds it together.
    const rags = Array.from({ length: rows }, (_, r) => ({
      left: 1 + (hash(`${seed}:${index}:${r}:left`) % 4),
      right: 1 + (hash(`${seed}:${index}:${r}:right`) % 4),
    }));
    for (let r = 0; r < rows; r += 1) {
      const colored = step.state === "whole" || step.state === "patched";
      row(
        (c) => {
          if (colored) return knit[r][c];
          if (step.state === "hole") return c < rags[r].left || c >= COLS - rags[r].right ? knit[r][c] : null;
          if (step.state === "knitting") return c < COLS / 2 ? knit[r][c] : plain;
          return plain;
        },
        colored ? color : step.state === "hole" ? null : plain,
      );
    }
    const patchCols = 20;
    const extra = rows < 5 ? 1 : 0;
    const patch =
      step.state === "patched"
        ? {
            left: 9 + (hash(`${seed}:${index}:patch`) % (COLS - patchCols - 18)),
            cols: patchCols,
            top: top - extra,
            rows: rows + 2 * extra,
            tilt: (hash(`${seed}:${index}:tilt`) % 2 ? 1 : -1) * 0.022,
          }
        : null;
    bands.push({ id: step.id, state: step.state, top, rows, color, accent, pattern, plain, knit, rags, patch });
  });

  // Ribbed hem.
  const hemTop = grid.length;
  const rib = darker(yarn.trim, 0.42);
  for (let r = 0; r < HEM_ROWS; r += 1) row((c) => (Math.floor((c + 1) / 2) % 2 ? rib : yarn.trim), yarn.trim);

  const lights =
    steps.length === 0
      ? HOME_LIGHTS.map((color) => ({ kind: "decoration", color }))
      : steps.map(({ state }) => {
          if (state === "whole") return { kind: "on", color: LIGHTS.green };
          if (state === "patched") return { kind: "on", color: LIGHTS.orange };
          if (state === "hole") return { kind: "dead", color: LIGHTS.darkRed };
          if (state === "knitting") return { kind: "blinking", color: LIGHTS.white };
          return { kind: "off", color: LIGHTS.grey };
        });

  const bandRows = steps.length === 0 ? 12 : steps.length * full + (dividers ? steps.length - 1 : 0);
  return {
    seed: repo,
    chest,
    colors: { ...yarn, rib, cream: CREAM },
    cols: COLS,
    rows: grid.length,
    /** Rows if every band had its full height. The scale follows this, so nothing jumps when a band gets thin. */
    fullRows: CHEST_ROWS + (days ? 9 : 0) + MOTIF_ROWS + bandRows + HEM_ROWS,
    grid,
    sleeve,
    calendar,
    motif,
    bands,
    hem: { top: hemTop, rows: HEM_ROWS },
    lights,
  };
}

/** @typedef {ReturnType<typeof sweaterPlan>} Plan */
/** @typedef {Plan["bands"][number]} Band */

// ---------------------------------------------------------------- stitches

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  return canvas;
}

function pen(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser gives no 2D canvas.");
  return ctx;
}

const SPRITE = { left: 1.5, top: 3.5, width: W + 3, height: H + 7 };

/** One leg of the V. The other one is its mirror image. */
function legPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(4.95, 9.9);
  ctx.bezierCurveTo(2.2, 9.1, -0.9, 5.4, 0.1, 0.5);
  ctx.bezierCurveTo(0.5, -2, 3, -2.2, 3.7, -0.2);
  ctx.bezierCurveTo(4.1, 2.2, 5.3, 4, 4.95, 9.9);
  ctx.closePath();
}

function drawStitch(ctx, color, variant) {
  const tone = variant === 0 ? color : variant === 1 ? lighter(color, 0.05) : darker(color, 0.06);
  for (const side of [1, -1]) {
    ctx.save();
    if (side < 0) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    const body = ctx.createLinearGradient(0, -2, 4.5, 10);
    // The light comes from the upper left, so the two legs differ a little.
    body.addColorStop(0, lighter(tone, side > 0 ? 0.2 : 0.12));
    body.addColorStop(0.55, lighter(tone, 0.03));
    body.addColorStop(1, darker(tone, side > 0 ? 0.16 : 0.24));
    legPath(ctx);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.strokeStyle = alpha(darker(color, 0.72), 0.55);
    ctx.lineWidth = 0.75;
    ctx.stroke();
    // Two twisted plies and a glint.
    ctx.clip();
    ctx.lineCap = "round";
    ctx.lineWidth = 0.55;
    ctx.strokeStyle = alpha(darker(color, 0.6), 0.34);
    for (let i = 0; i < 3; i += 1) {
      const y = 0.6 + i * 3 + variant * 0.5;
      ctx.beginPath();
      ctx.moveTo(-0.2 + i * 0.7, y + 1.7);
      ctx.lineTo(4.4 + i * 0.4, y - 0.4);
      ctx.stroke();
    }
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = alpha(lighter(color, 0.6), side > 0 ? 0.42 : 0.26);
    ctx.beginPath();
    ctx.moveTo(1.5, -0.4);
    ctx.quadraticCurveTo(1.5, 4, 3.5, 7);
    ctx.stroke();
    ctx.restore();
  }
}

/** Draws each colour once and stamps it afterwards. Seven thousand stitches are a lot of curves. */
function stitchBox(scale) {
  const sprites = new Map();
  return (ctx, color, x, y, variant) => {
    const key = `${color}${variant}`;
    let sprite = sprites.get(key);
    if (!sprite) {
      sprite = makeCanvas(SPRITE.width * scale, SPRITE.height * scale);
      const at = pen(sprite);
      at.scale(sprite.width / SPRITE.width, sprite.height / SPRITE.height);
      at.translate(SPRITE.left, SPRITE.top);
      drawStitch(at, color, variant);
      sprites.set(key, sprite);
    }
    ctx.drawImage(sprite, x - SPRITE.left, y - SPRITE.top, SPRITE.width, SPRITE.height);
  };
}

function variantAt(r, c) {
  const g = grain(r, c);
  return g < 0.62 ? 0 : g < 0.82 ? 1 : 2;
}

function bodyStitch(kit, ctx, color, r, c) {
  kit.stitch(ctx, color, c * W, r * H, variantAt(r, c));
}

// ---------------------------------------------------------------- sleeves

function sleeveInset(plan, r) {
  const below = r - SLEEVE.pivotRow;
  if (below <= 0) return -SLEEVE.tucked;
  return Math.min(2, Math.floor((3 * below) / (plan.rows - SLEEVE.pivotRow)));
}

/** Calls back for every stitch of a sleeve, k = 0 next to the body, in the sleeve's own slanted frame. */
function eachSleeveStitch(plan, from, to, visit) {
  const sin = Math.sin(SLEEVE.angle);
  const cos = Math.cos(SLEEVE.angle);
  for (let r = to - 1; r >= from; r -= 1) {
    const v = (r - SLEEVE.pivotRow) * H;
    for (let k = sleeveInset(plan, r); k < SLEEVE.cols; k += 1) {
      const u = -(k + 1) * W;
      const x = (u + W / 2) * cos - (v + H / 2) * sin;
      const y = SLEEVE.pivotRow * H + (u + W / 2) * sin + (v + H / 2) * cos;
      if (y > (SHOULDER_X - x) * SHOULDER_FALL + 2) visit(r, k, u, v);
    }
  }
}

function onSleeves(ctx, draw) {
  for (const side of [1, -1]) {
    ctx.save();
    if (side < 0) {
      ctx.translate(BODY, 0);
      ctx.scale(-1, 1);
    }
    ctx.translate(0, SLEEVE.pivotRow * H);
    ctx.rotate(SLEEVE.angle);
    draw(side);
    ctx.restore();
  }
}

function sleeveStitch(kit, ctx, color, r, k, u, v) {
  kit.stitch(ctx, color, u, v, variantAt(r + 200, k + 9));
}

// ---------------------------------------------------------------- cloth

function holeColor(plan) {
  return mix("#160d18", plan.colors.ground, 0.16);
}

/** What a hole looks like inside: dark, and the threads that ran across. */
function drawHoleCell(ctx, plan, band, x, y, r, c) {
  ctx.fillStyle = holeColor(plan);
  ctx.fillRect(x - 0.4, y - 0.4, W + 0.8, H + 0.8);
  const sag = (n) => Math.sin(n * 0.42 + r * 1.9) * 1.1 + Math.sin(n * 0.17 + r) * 1.2;
  ctx.strokeStyle = alpha(mix(band.color, "#d9cfe0", 0.25), 0.42);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - 0.2, y + H / 2 + sag(c));
  ctx.lineTo(x + W + 0.2, y + H / 2 + sag(c + 1));
  ctx.stroke();
}

function drawHoleShade(ctx, plan, band) {
  // The row above throws a shadow into the hole.
  const top = band.top * H;
  const shade = ctx.createLinearGradient(0, top, 0, top + 2.4 * H);
  shade.addColorStop(0, "rgba(6,2,8,0.75)");
  shade.addColorStop(1, "rgba(6,2,8,0)");
  ctx.fillStyle = shade;
  const { left, right } = band.rags[0];
  ctx.fillRect(left * W, top, BODY - (left + right) * W, Math.min(2.4, band.rows) * H);
  // Stitches of the row below that lost what they held: open loops.
  const y = (band.top + band.rows) * H;
  ctx.strokeStyle = alpha(mix(band.color, "#ffffff", 0.12), 0.75);
  ctx.lineWidth = 1.9;
  const last = band.rags[band.rows - 1];
  for (let c = last.left + 1; c < COLS - last.right - 1; c += 1) {
    if (grain(c, band.top, 5) > 0.34) continue;
    const high = 5 + grain(c, band.top, 6) * 4;
    ctx.beginPath();
    ctx.moveTo(c * W + 2, y + 1);
    ctx.bezierCurveTo(c * W + 0.5, y - high * 1.3, c * W + W - 0.5, y - high * 1.3, c * W + W - 2, y + 1);
    ctx.stroke();
  }
}

function neckPath(ctx, rx, ry) {
  ctx.beginPath();
  ctx.moveTo(NECK.x - rx, 0);
  ctx.ellipse(NECK.x, 0, rx, ry, 0, Math.PI, 0, true);
  ctx.closePath();
}

function drawCollar(kit, ctx, plan) {
  const { ground, trim, rib } = plan.colors;
  const inner = { rx: NECK.rx - NECK.ringWidth, ry: NECK.ry - NECK.ringWidth };
  // The inside of the back.
  neckPath(ctx, NECK.rx - 6, NECK.ry - 6);
  const inside = ctx.createLinearGradient(0, 0, 0, NECK.ry);
  inside.addColorStop(0, darker(ground, 0.72));
  inside.addColorStop(1, darker(ground, 0.45));
  ctx.fillStyle = inside;
  ctx.fill();

  // The back of the collar, further away and darker.
  for (let r = 1; r >= 0; r -= 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (Math.abs((c + 0.5) * W - NECK.x) > inner.rx + 8) continue;
      kit.stitch(ctx, darker(c % 4 < 2 ? trim : rib, 0.3), c * W, r * H - 1, variantAt(r + 300, c));
    }
  }

  // The front: three rounds along the curve, all pointing away from the neck.
  const rounds = 3;
  ctx.save();
  ctx.shadowColor = "rgba(20,5,10,0.5)";
  ctx.shadowBlur = 5 * kit.scale;
  ctx.shadowOffsetY = 2 * kit.scale;
  ctx.beginPath();
  ctx.ellipse(NECK.x, 0, NECK.rx - 1, NECK.ry - 1, 0, Math.PI, 0, true);
  ctx.ellipse(NECK.x, 0, inner.rx + 2, inner.ry + 2, 0, 0, Math.PI, false);
  ctx.closePath();
  ctx.fillStyle = darker(trim, 0.5);
  ctx.fill();
  ctx.restore();
  for (let round = rounds - 1; round >= 0; round -= 1) {
    const out = (round * (NECK.ringWidth - 1)) / rounds;
    const rx = inner.rx + out;
    const ry = inner.ry + out;
    // Equal steps along the curve, not equal angles.
    const points = [];
    let length = 0;
    for (let i = 0; i <= 240; i += 1) {
      const a = Math.PI - (Math.PI * i) / 240;
      const x = NECK.x + rx * Math.cos(a);
      const y = ry * Math.sin(a);
      const last = points[points.length - 1];
      if (last) length += Math.hypot(x - last.x, y - last.y);
      points.push({ x, y, length });
    }
    const count = 38;
    let at = 0;
    for (let i = 0; i < count; i += 1) {
      const want = ((i + 0.5) / count) * length;
      while (points[at + 1].length < want) at += 1;
      const a = points[at];
      const b = points[at + 1];
      const share = (want - a.length) / (b.length - a.length);
      const x = a.x + (b.x - a.x) * share;
      const y = a.y + (b.y - a.y) * share;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
      const wide = length / count / W;
      ctx.scale(wide * 1.03, 0.95);
      kit.stitch(ctx, Math.floor((i + 1) / 2) % 2 ? mix(trim, rib, 0.55) : trim, -W / 2, 0, variantAt(round + 400, i));
      ctx.restore();
    }
  }
}

function drawPompom(ctx, x, y, color, seed) {
  const radius = 15;
  const ball = ctx.createRadialGradient(x - 4, y - 5, 1, x, y, radius);
  ball.addColorStop(0, lighter(color, 0.25));
  ball.addColorStop(1, darker(color, 0.35));
  ctx.fillStyle = "rgba(20,5,10,0.28)";
  ctx.beginPath();
  ctx.arc(x + 1.5, y + 4, radius - 1, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = ball;
  ctx.beginPath();
  ctx.arc(x, y, radius - 3, 0, 2 * Math.PI);
  ctx.fill();
  ctx.lineCap = "round";
  for (let i = 0; i < 130; i += 1) {
    const angle = grain(i, seed, 1) * 2 * Math.PI;
    const from = grain(i, seed, 2) * 7;
    const to = from + 4 + grain(i, seed, 3) * (radius - from - 3);
    const bright = clamp(0.5 - (Math.sin(angle) * to) / radius / 2 - (Math.cos(angle) * to) / radius / 4);
    ctx.strokeStyle = bright > 0.5 ? lighter(color, (bright - 0.5) * 0.9) : darker(color, (0.5 - bright) * 0.8);
    ctx.lineWidth = 1 + grain(i, seed, 4) * 0.7;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * from, y + Math.sin(angle) * from);
    ctx.lineTo(x + Math.cos(angle + 0.12) * to, y + Math.sin(angle + 0.12) * to);
    ctx.stroke();
  }
}

function drawPompoms(ctx, plan) {
  const cords = [
    { from: [NECK.x - 122, 32], bend: [NECK.x - 160, 34], to: [NECK.x - 166, 68], seed: 1 },
    { from: [NECK.x + 122, 32], bend: [NECK.x + 164, 34], to: [NECK.x + 167, 84], seed: 2 },
  ];
  for (const { from, bend, to, seed } of cords) {
    for (const [color, width, dy] of [["rgba(20,5,10,0.35)", 3.4, 1.6], [CREAM, 2.6, 0]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(from[0], from[1] + dy);
      ctx.quadraticCurveTo(bend[0], bend[1] + dy, to[0], to[1] + dy);
      ctx.stroke();
    }
    drawPompom(ctx, to[0], to[1], plan.colors.pompom, seed);
  }
}

/** A checked patch, sewn on by somebody in a hurry. progress 0 to 1. */
function drawPatch(kit, ctx, band, progress = 1) {
  const { left, cols, top, rows, tilt } = band.patch;
  const width = cols * W;
  const height = rows * H;
  const landed = easeOut(clamp(progress / 0.35));
  const sewn = clamp((progress - 0.35) / 0.65);
  ctx.save();
  ctx.globalAlpha *= landed;
  ctx.translate(left * W + width / 2, top * H + height / 2);
  ctx.rotate(tilt + (1 - landed) * 0.25);
  ctx.scale(1.35 - 0.35 * landed, 1.35 - 0.35 * landed);
  ctx.translate(-width / 2, -height / 2);
  ctx.save();
  ctx.shadowColor = "rgba(20,5,10,0.55)";
  ctx.shadowBlur = 6 * kit.scale;
  ctx.shadowOffsetY = 2.5 * kit.scale;
  ctx.fillStyle = darker(PATCH_RED, 0.4);
  ctx.fillRect(0.5, -1, width - 1, height + 2);
  ctx.restore();
  for (let r = rows - 1; r >= 0; r -= 1) {
    for (let c = 0; c < cols; c += 1) {
      const red = (Math.floor(c / 2) + Math.floor(r / 2)) % 2 === 0;
      kit.stitch(ctx, red ? PATCH_RED : CREAM, c * W, r * H, variantAt(r + 500, c));
    }
  }
  // Around the edge, clockwise from the upper left.
  const seams = [];
  const across = Math.round(width / 17);
  const down = Math.max(2, Math.round(height / 15));
  for (let i = 0; i < across; i += 1) seams.push([((i + 0.5) / across) * width, 0, 0, -1]);
  for (let i = 0; i < down; i += 1) seams.push([width, ((i + 0.5) / down) * height, 1, 0]);
  for (let i = across - 1; i >= 0; i -= 1) seams.push([((i + 0.5) / across) * width, height, 0, 1]);
  for (let i = down - 1; i >= 0; i -= 1) seams.push([0, ((i + 0.5) / down) * height, -1, 0]);
  ctx.lineCap = "round";
  seams.slice(0, Math.round(seams.length * sewn)).forEach(([x, y, nx, ny], i) => {
    const lean = 2.5 + grain(i, rows, 7) * 3.5;
    const out = 5.5 + grain(i, rows, 8) * 3.5;
    const ends = [x + nx * out - ny * lean, y + ny * out + nx * lean, x - nx * 6.5 + ny * lean, y - ny * 6.5 - nx * lean];
    for (const [color, lineWidth, dy] of [["rgba(30,8,16,0.5)", 2.8, 1.2], ["#fffaf0", 2.2, 0]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(ends[0], ends[1] + dy);
      ctx.lineTo(ends[2], ends[3] + dy);
      ctx.stroke();
    }
  });
  ctx.restore();
}

/**
 * Everything that stands still. Bands that move are drawn as what lies under them:
 * a hole under stitches that go, grey yarn under stitches that come.
 * @param {Map<string, string>} moving band id to the kind of movement
 */
function drawCloth(kit, plan, moving) {
  const { stitch, scale } = kit;
  const layer = () => {
    const canvas = makeCanvas(kit.width, kit.height);
    const ctx = pen(canvas);
    ctx.setTransform(scale, 0, 0, scale, kit.x, kit.y);
    return { canvas, ctx };
  };
  const bandAt = new Map();
  for (const band of plan.bands) for (let r = 0; r < band.rows; r += 1) bandAt.set(band.top + r, band);
  const colorAt = (r, c) => {
    const band = bandAt.get(r);
    const move = band && moving.get(band.id);
    if (move === "knitting" || move === "whole") return band.plain;
    return plan.grid[r][c];
  };

  const sleeves = layer();
  onSleeves(sleeves.ctx, (side) => {
    eachSleeveStitch(plan, 0, plan.rows, (r, k, u, v) => {
      const band = bandAt.get(r);
      const move = band && moving.get(band.id);
      const color = move === "knitting" || move === "whole" ? band.plain : plan.sleeve[r];
      if (color === null) drawHoleCell(sleeves.ctx, plan, band, u, v, r, side > 0 ? -k : k);
      else stitchBacking(sleeves.ctx, color, u, v, r === plan.rows - 1);
    });
    eachSleeveStitch(plan, 0, plan.rows, (r, k, u, v) => {
      const band = bandAt.get(r);
      const move = band && moving.get(band.id);
      const color = move === "knitting" || move === "whole" ? band.plain : plan.sleeve[r];
      if (color === null) return;
      sleeveStitch(kit, sleeves.ctx, r >= plan.hem.top && k % 2 ? plan.colors.rib : color, r, k, u, v);
    });
  });

  const body = layer();
  for (let r = 0; r < plan.rows; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const color = colorAt(r, c);
      const band = bandAt.get(r);
      if (color !== null) stitchBacking(body.ctx, color, c * W, r * H, r === plan.rows - 1);
      else if (band) drawHoleCell(body.ctx, plan, band, c * W, r * H, r, c);
    }
  }
  for (const band of plan.bands) if (band.state === "hole") drawHoleShade(body.ctx, plan, band);
  for (let r = plan.rows - 1; r >= 0; r -= 1) {
    for (let c = 0; c < COLS; c += 1) {
      const color = colorAt(r, c);
      if (color !== null) stitch(body.ctx, color, c * W, r * H, variantAt(r, c));
    }
  }
  drawCollar(kit, body.ctx, plan);

  const cloth = layer();
  const flat = (canvas, blur, dy, color) => {
    cloth.ctx.save();
    cloth.ctx.setTransform(1, 0, 0, 1, 0, 0);
    cloth.ctx.shadowColor = color;
    cloth.ctx.shadowBlur = blur * scale;
    cloth.ctx.shadowOffsetY = dy * scale;
    cloth.ctx.drawImage(canvas, 0, 0);
    cloth.ctx.restore();
  };
  flat(sleeves.canvas, 13, 7, "rgba(110,60,0,0.42)");
  flat(body.canvas, 13, 7, "rgba(80,35,0,0.5)");
  for (const band of plan.bands) if (band.patch && !moving.has(band.id)) drawPatch(kit, cloth.ctx, band);
  drawPompoms(cloth.ctx, plan);

  return { cloth: cloth.canvas, folds: drawFolds(plan, layer, [sleeves.canvas, body.canvas]) };
}

/** The shadow between the stitches. At the bottom edge the tips of the last row show instead. */
function stitchBacking(ctx, color, x, y, last = false) {
  ctx.fillStyle = darker(color, 0.5);
  ctx.fillRect(x - 0.3, y + 0.6, W + 0.6, last ? 3 : H + 0.6);
}

/** Soft light and shade over the whole cloth, so that it hangs instead of lying flat. */
function drawFolds(plan, layer, cloths) {
  const { canvas, ctx } = layer();
  const bottom = plan.rows * H;
  const pivot = SLEEVE.pivotRow * H;
  onSleeves(ctx, (side) => {
    const across = ctx.createLinearGradient(-SLEEVE.cols * W, 0, 0, 0);
    across.addColorStop(0, "rgba(20,4,16,0.24)");
    across.addColorStop(0.22, "rgba(20,4,16,0.04)");
    across.addColorStop(0.45, `rgba(255,244,220,${side > 0 ? 0.07 : 0.04})`);
    across.addColorStop(0.7, "rgba(20,4,16,0.05)");
    across.addColorStop(1, "rgba(20,4,16,0.32)");
    ctx.fillStyle = across;
    ctx.beginPath();
    ctx.moveTo(-SLEEVE.cols * W, -pivot + 82);
    ctx.lineTo(-3, -pivot + 24);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-2 * W, bottom - pivot);
    ctx.lineTo(-SLEEVE.cols * W, bottom - pivot);
    ctx.closePath();
    ctx.fill();
  });
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(SHOULDER_X, 0);
  ctx.lineTo(0, SHOULDER_X * SHOULDER_FALL);
  ctx.lineTo(0, bottom);
  ctx.lineTo(BODY, bottom);
  ctx.lineTo(BODY, SHOULDER_X * SHOULDER_FALL);
  ctx.lineTo(BODY - SHOULDER_X, 0);
  ctx.closePath();
  ctx.clip();
  ctx.clearRect(0, 0, BODY, bottom);
  const sides = ctx.createLinearGradient(0, 0, BODY, 0);
  sides.addColorStop(0, "rgba(20,4,16,0.24)");
  sides.addColorStop(0.05, "rgba(20,4,16,0.08)");
  sides.addColorStop(0.22, "rgba(255,244,220,0.07)");
  sides.addColorStop(0.5, "rgba(255,244,220,0)");
  sides.addColorStop(0.8, "rgba(20,4,16,0.03)");
  sides.addColorStop(0.95, "rgba(20,4,16,0.12)");
  sides.addColorStop(1, "rgba(20,4,16,0.28)");
  ctx.fillStyle = sides;
  ctx.fillRect(0, 0, BODY, bottom);
  ctx.restore();
  // No shade where there is no cloth.
  const shape = layer();
  shape.ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const cloth of cloths) shape.ctx.drawImage(cloth, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(shape.canvas, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------- lights and loose threads

function wireY(plan, x) {
  // The wire is sewn on at both ends and at each bulb, and sags between.
  const n = plan.lights.length;
  const bottom = plan.rows * H;
  const at = (x / BODY) * n - 0.5;
  if (at < 0 || at > n - 1) {
    const share = at < 0 ? -at * 2 : (at - n + 1) * 2;
    return bottom + 9 - 12 * share * share;
  }
  const between = at - Math.floor(at);
  return bottom + 9 + Math.sin(between * Math.PI) * Math.min(5, 14 / n);
}

function drawLights(ctx, plan, glowOf) {
  ctx.lineCap = "round";
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  for (let x = 4; x <= BODY - 4; x += 4) {
    if (x === 4) ctx.moveTo(x, wireY(plan, x));
    else ctx.lineTo(x, wireY(plan, x));
  }
  ctx.stroke();
  plan.lights.forEach((light, i) => {
    const x = ((i + 0.5) / plan.lights.length) * BODY;
    const y = wireY(plan, x) - 3;
    const { color, glow } = glowOf(light, i);
    if (glow > 0) {
      const halo = ctx.createRadialGradient(x, y + 22, 2, x, y + 22, 36);
      halo.addColorStop(0, alpha(color, 0.75 * glow));
      halo.addColorStop(0.4, alpha(color, 0.3 * glow));
      halo.addColorStop(1, alpha(color, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(x - 36, y - 14, 72, 72);
    }
    const glass = ctx.createLinearGradient(x - 11, y + 8, x + 11, y + 34);
    glass.addColorStop(0, lighter(color, 0.25 + 0.2 * glow));
    glass.addColorStop(0.5, color);
    glass.addColorStop(1, darker(color, 0.3 - 0.22 * glow));
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.moveTo(x, y + 42);
    ctx.bezierCurveTo(x - 5, y + 36, x - 11.5, y + 29, x - 11.5, y + 20);
    ctx.bezierCurveTo(x - 11.5, y + 12, x - 7, y + 8, x, y + 8);
    ctx.bezierCurveTo(x + 7, y + 8, x + 11.5, y + 12, x + 11.5, y + 20);
    ctx.bezierCurveTo(x + 11.5, y + 29, x + 5, y + 36, x, y + 42);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.translate(x - 4.6, y + 18);
    ctx.rotate(0.3);
    ctx.fillStyle = `rgba(255,255,255,${0.45 + 0.35 * glow})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 1.9, 5.2, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#28302c";
    ctx.fillRect(x - 5.5, y, 11, 10);
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(x - 5.5, y + 2.5, 11, 1.4);
    ctx.fillRect(x - 5.5, y + 6, 11, 1.4);
  });
}

/** Points on a cubic curve, 24 of them, without the first. */
function curve(p, q, r, s) {
  return Array.from({ length: 24 }, (_, i) => {
    const t = (i + 1) / 24;
    const u = 1 - t;
    const at = (k) => u ** 3 * p[k] + 3 * u * u * t * q[k] + 3 * u * t * t * r[k] + t ** 3 * s[k];
    return [at(0), at(1)];
  });
}

/** Yarn that was knitted keeps its kinks. */
function drawYarn(ctx, points, color, kink) {
  const line = [];
  let along = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const length = Math.hypot(bx - ax, by - ay);
    if (length === 0) continue;
    const steps = Math.max(1, Math.ceil(length / 1.5));
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const wave = Math.sin((along + t * length) * 0.62) * kink * clamp((along + t * length) / 40);
      line.push([ax + (bx - ax) * t - ((by - ay) / length) * wave, ay + (by - ay) * t + ((bx - ax) / length) * wave]);
    }
    along += length;
  }
  if (line.length < 2) return;
  const trace = (dx, dy) => {
    ctx.beginPath();
    line.forEach(([x, y], i) => (i ? ctx.lineTo(x + dx, y + dy) : ctx.moveTo(x + dx, y + dy)));
    ctx.stroke();
  };
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(60,20,10,0.25)";
  ctx.lineWidth = 5;
  trace(1.5, 3);
  ctx.strokeStyle = darker(color, 0.4);
  ctx.lineWidth = 5;
  trace(0, 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.6;
  trace(0, 0);
  ctx.strokeStyle = lighter(color, 0.45);
  ctx.lineWidth = 1.1;
  ctx.setLineDash([2.2, 3]);
  trace(-0.4, -0.7);
  ctx.restore();
}

/**
 * The thread that hangs out of a hole.
 * @param {number} order the how manieth hole this is, so that threads don't hide each other
 * @param {number} progress 0 to 1
 * @param {{ x: number, y: number } | null} front the stitch that is going just now
 */
function drawLooseThread(ctx, plan, band, order, progress, front) {
  if (progress <= 0) return;
  const side = BODY - (3 + (order % 4) * 5) * W;
  const holeY = (band.top + band.rows / 2) * H;
  const floor = plan.rows * H + 66 - (order % 3) * 7;
  const points = [];
  if (front) {
    const dip = Math.min(26, Math.abs(side - front.x) * 0.2);
    points.push([front.x, front.y]);
    points.push(...curve([front.x, front.y], [front.x + (side - front.x) * 0.3, front.y + dip], [side - (side - front.x) * 0.3, holeY + dip], [side, holeY]));
  } else {
    points.push([side - 26, holeY - 1]);
    points.push(...curve([side - 26, holeY - 1], [side - 14, holeY - 6], [side - 2, holeY - 4], [side, holeY]));
  }
  // Over the edge of the hole, down, and along the floor for as long as there is yarn.
  const swing = front ? Math.sin(progress * 22) * 9 * (1 - progress) : 0;
  const turn = [side - 46, floor];
  const fall = curve([side, holeY], [side + 10 + swing, holeY + (floor - holeY) * 0.45], [side + 4 + swing, floor + 1], turn);
  const run = 90 + 130 * ((hash(`${plan.seed}:${band.id}:yarn`) % 100) / 100);
  const end = [turn[0] - run, floor];
  const floorPart = curve(turn, [turn[0] - run * 0.3, floor - 2], [turn[0] - run * 0.7, floor + 3], end);
  const curl = [
    ...curve(end, [end[0] - 24, floor - 1], [end[0] - 28, floor - 19], [end[0] - 8, floor - 18]),
    ...curve([end[0] - 8, floor - 18], [end[0] + 6, floor - 17], [end[0] + 4, floor - 5], [end[0] - 6, floor - 7]),
  ];
  const hanging = [...fall, ...floorPart, ...curl];
  points.push(...hanging.slice(0, Math.max(1, Math.round(hanging.length * progress))));
  drawYarn(ctx, points, lighter(band.color, 0.08), 1.5);
}

function drawNeedles(ctx, x, y, beat) {
  for (const [angle, color] of [[-0.62 - beat * 0.1, "#c98d4d"], [-2.42 + beat * 0.1, "#dba566"]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    for (const [stroke, width, dy] of [["rgba(20,5,10,0.35)", 5, 3], [darker(color, 0.45), 5.4, 0], [color, 3.8, 0], [lighter(color, 0.5), 1, -0.9]]) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-13, dy);
      ctx.lineTo(74, dy);
      ctx.stroke();
    }
    ctx.fillStyle = PATCH_RED;
    ctx.beginPath();
    ctx.arc(77, 0, 6, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath();
    ctx.arc(75.5, -2, 1.8, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }
}

// ---------------------------------------------------------------- movement

/** Rows are knitted there and back again: which stitch is the nth. */
function stitchPlace(n) {
  const r = Math.floor(n / COLS);
  const c = n % COLS;
  return { r, c: r % 2 ? COLS - 1 - c : c };
}

/** Draws the stitches of a band that are there when `share` of it is knitted. Returns the last one. */
function drawPartOfBand(kit, ctx, plan, band, share) {
  const total = band.rows * COLS;
  const count = Math.round(total * clamp(share));
  const place = new Array(total).fill(false);
  for (let n = 0; n < count; n += 1) {
    const { r, c } = stitchPlace(n);
    place[r * COLS + c] = true;
  }
  for (let r = band.rows - 1; r >= 0; r -= 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (!place[r * COLS + c]) continue;
      stitchBacking(ctx, band.knit[r][c], c * W, (band.top + r) * H);
      bodyStitch(kit, ctx, band.knit[r][c], band.top + r, c);
    }
  }
  const rowsDone = (count / total) * band.rows;
  onSleeves(ctx, () => {
    eachSleeveStitch(plan, band.top, band.top + band.rows, (r, k, u, v) => {
      const done = rowsDone - (r - band.top);
      if (done * SLEEVE.cols > SLEEVE.cols - 1 - k) {
        stitchBacking(ctx, band.color, u, v);
        sleeveStitch(kit, ctx, band.color, r, k, u, v);
      }
    });
  });
  const { r, c } = stitchPlace(Math.max(0, Math.min(total - 1, count)));
  return { x: (c + 0.5) * W, y: (band.top + r + 0.5) * H };
}

function knittingShare(time) {
  const round = TIMES.knitIn + TIMES.knitHold + TIMES.knitOut;
  const at = time % round;
  if (at < TIMES.knitIn) return at / TIMES.knitIn;
  if (at < TIMES.knitIn + TIMES.knitHold) return 1;
  // Not good enough. Again.
  return 1 - (at - TIMES.knitIn - TIMES.knitHold) / TIMES.knitOut;
}

/** Without a clock: how a light looks in a still picture. */
function stillLight(light) {
  if (light.kind === "off" || light.kind === "dead") return { color: light.color, glow: 0 };
  return { color: light.color, glow: 1 };
}

/**
 * One picture.
 * @param {Map<string, { kind: string, from: number, progress: number, time: number }>} moves by band id
 * @param {number | null} beat counts up on the first page to change its lights; null: all on
 */
function compose(kit, ctx, plan, layers, moves, beat) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layers.cloth, 0, 0);
  ctx.restore();
  ctx.save();
  ctx.setTransform(kit.scale, 0, 0, kit.scale, kit.x, kit.y);

  let holes = 0;
  const after = [];
  for (const band of plan.bands) {
    const move = moves.get(band.id);
    if (band.state === "hole") {
      const order = holes;
      holes += 1;
      if (move?.kind === "hole") {
        const front = drawPartOfBand(kit, ctx, plan, band, 1 - move.progress);
        after.push(() => drawLooseThread(ctx, plan, band, order, move.progress, front));
      } else after.push(() => drawLooseThread(ctx, plan, band, order, 1, null));
      if (move?.kind === "hole" && move.progress > 0) {
        // The last stitches stay, in the end too.
        for (let r = band.rows - 1; r >= 0; r -= 1) {
          for (let c = 0; c < COLS; c += 1) {
            const color = plan.grid[band.top + r][c];
            if (color !== null) bodyStitch(kit, ctx, color, band.top + r, c);
          }
        }
      }
    } else if (move?.kind === "knitting") {
      const front = drawPartOfBand(kit, ctx, plan, band, knittingShare(move.time));
      after.push(() => drawNeedles(ctx, front.x, front.y, Math.sin(move.time / 70)));
    } else if (move?.kind === "whole") drawPartOfBand(kit, ctx, plan, band, move.from + (1 - move.from) * move.progress);
    else if (move?.kind === "patched") after.push(() => drawPatch(kit, ctx, band, move.progress));
  }

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layers.folds, 0, 0);
  ctx.restore();

  drawLights(ctx, plan, (light, i) => {
    const move = plan.bands[i] && moves.get(plan.bands[i].id);
    if (move?.kind === "hole") {
      // Flickers, then goes out for good.
      const on = Math.sin(move.progress * 34) > -0.2 && move.progress < 0.92;
      return on ? { color: LIGHTS.red, glow: 1 - move.progress * 0.4 } : { color: LIGHTS.darkRed, glow: 0 };
    }
    if (light.kind === "blinking" && move) {
      const glow = 0.5 - 0.5 * Math.cos(move.time / 190);
      return { color: mix("#a8a2ad", LIGHTS.white, glow), glow };
    }
    if (light.kind === "decoration" && beat !== null && (i * 2 + beat) % 5 < 2) return { color: darker(light.color, 0.55), glow: 0 };
    return stillLight(light);
  });
  for (const draw of after) draw();
  ctx.restore();
}

// ---------------------------------------------------------------- fitting it in

function extent(plan) {
  const below = (plan.fullRows - SLEEVE.pivotRow) * H;
  const out = SLEEVE.cols * W * Math.cos(SLEEVE.angle) + below * Math.sin(SLEEVE.angle);
  return { width: BODY + 2 * (out + MARGIN.side), height: plan.fullRows * H + MARGIN.top + MARGIN.bottom, out };
}

/** A kit is a size: where the drawing sits in the pixels, and stitches made for it. */
function makeKit(plan, width, height, scale, left, top) {
  const { out } = extent(plan);
  return {
    width,
    height,
    scale,
    x: left + (out + MARGIN.side) * scale,
    y: top + MARGIN.top * scale,
    stitch: stitchBox(scale),
  };
}

function cleanInput(input) {
  return JSON.stringify([input.seed, input.chest, input.bands.map(({ id, state }) => [id, state]), input.days, input.dye ?? 0]);
}

/**
 * Hangs a living sweater on a canvas. The style sheet decides the size of the canvas.
 * `onFit` hears where the middle of the neckline is, in CSS pixels, and how big a unit is.
 * @param {HTMLCanvasElement} canvas
 * @param {{ reducedMotion?: boolean }} [options]
 */
export function createSweater(canvas, options = {}) {
  const ctx = pen(canvas);
  const still = options.reducedMotion === true;
  let destroyed = false;
  let known = "";
  /** @type {SweaterInput | null} */
  let last = null;
  /** @type {Plan | null} */
  let plan = null;
  let kit = null;
  let layers = null;
  /** What the layers were drawn for. */
  let drawnFor = "";
  let frame = 0;
  let timer = null;
  let lastPaint = -Infinity;
  /** Band id to movement. `start` is null until the first picture of it is seen. */
  const moves = new Map();

  const duration = (kind) => (kind === "knitting" ? Infinity : TIMES[kind]);

  function paint(now) {
    if (!plan || destroyed) return;
    const ratio = clamp(window.devicePixelRatio || 1, 1, 3);
    const cssWidth = canvas.clientWidth;
    if (!cssWidth) return;
    const cssHeight = canvas.clientHeight || (cssWidth * 2) / 3;
    const width = Math.min(4096, Math.round(cssWidth * ratio));
    const height = Math.min(4096, Math.round(cssHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    for (const [id, move] of moves) {
      move.start ??= now;
      if (now - move.start >= duration(move.kind)) moves.delete(id);
    }

    const size = extent(plan);
    const scale = Math.min(width / size.width, height / size.height);
    const wanted = `${width}x${height}:${known}:${[...moves].map(([id, move]) => `${id}=${move.kind}`).join()}`;
    if (wanted !== drawnFor) {
      if (!kit || kit.width !== width || kit.height !== height || kit.scale !== scale) {
        kit = makeKit(plan, width, height, scale, (width - size.width * scale) / 2, 0);
        const css = cssWidth / width;
        options.onFit?.({ x: canvas.offsetLeft + (kit.x + NECK.x * scale) * css, y: canvas.offsetTop + kit.y * css, unit: scale * css });
      }
      layers = drawCloth(kit, plan, new Map([...moves].map(([id, move]) => [id, move.kind])));
      drawnFor = wanted;
    }

    const pictures = new Map();
    for (const [id, move] of moves) {
      const time = Math.max(0, now - move.start);
      pictures.set(id, { kind: move.kind, from: move.from ?? 0, time, progress: clamp(time / duration(move.kind)) });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    compose(kit, ctx, plan, layers, pictures, still ? null : Math.floor(now / TIMES.twinkle));
    lastPaint = now;
  }

  function tick(now) {
    frame = 0;
    if (destroyed || document.hidden) return;
    if (moves.size === 0 || now - lastPaint >= FRAME_GAP) paint(now);
    if (moves.size > 0) ask();
    else if (!still && plan?.lights[0]?.kind === "decoration" && timer === null) {
      timer = setTimeout(() => {
        timer = null;
        ask();
      }, TIMES.twinkle);
    }
  }

  function ask() {
    if (!frame && !destroyed && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function rest() {
    if (frame) cancelAnimationFrame(frame);
    if (timer !== null) clearTimeout(timer);
    frame = 0;
    timer = null;
  }

  function onVisibility() {
    if (document.hidden) rest();
    else ask();
  }

  // Changing the size empties the canvas, so fill it again before anybody sees that.
  const onResize = () => {
    if (!document.hidden) paint(performance.now());
    ask();
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
  observer?.observe(canvas);
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibility);

  return {
    /** @param {SweaterInput} input */
    update(input) {
      if (destroyed) return;
      const text = cleanInput(input);
      if (text === known) return;
      const before = last && last.seed === input.seed ? new Map(last.bands.map((band) => [band.id, band.state])) : null;
      const first = before === null;
      known = text;
      last = input;
      plan = sweaterPlan(input);
      const shown = new Set();
      for (const { id, state } of plan.bands) {
        shown.add(id);
        const changed = before?.get(id) !== state;
        if (!changed) continue;
        const old = moves.get(id);
        moves.delete(id);
        if (still) continue;
        if (state === "knitting") moves.set(id, { kind: state, start: null });
        // A band that was never seen before has nothing to change from.
        else if (!first && before.has(id) && (state === "hole" || state === "patched" || state === "whole")) {
          // What is knitted already stays knitted.
          const from = old?.kind === "knitting" && old.start !== null ? knittingShare(Math.max(0, lastPaint - old.start)) : 0;
          moves.set(id, { kind: state, start: null, from });
        }
      }
      for (const id of [...moves.keys()]) if (!shown.has(id)) moves.delete(id);
      ask();
    },
    destroy() {
      destroyed = true;
      rest();
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      moves.clear();
      layers = null;
      kit = null;
    },
  };
}

/** The page's wallpaper. */
function drawArgyle(ctx, width, height) {
  ctx.fillStyle = "#ff9dc4";
  ctx.fillRect(0, 0, width, height);
  const wide = width / 13;
  const reach = height * Math.tan(Math.PI / 6);
  for (const side of [-1, 1]) {
    for (let x = -reach - wide; x < width + reach + wide; x += wide * 2) {
      ctx.fillStyle = "rgba(255,84,150,0.34)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + wide, 0);
      ctx.lineTo(x + wide + side * reach, height);
      ctx.lineTo(x + side * reach, height);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255,244,224,0.75)";
      ctx.lineWidth = width / 800;
      ctx.beginPath();
      ctx.moveTo(x + wide * 1.5, 0);
      ctx.lineTo(x + wide * 1.5 + side * reach, height);
      ctx.stroke();
    }
  }
}

/**
 * The picture to save: Momos in the finished sweater, what he said, and about whom.
 * `bare` is only the sweater, on nothing.
 * @param {SweaterInput} input
 * @param {{ width?: number, bare?: boolean, mood?: string, headline?: string }} [options]
 * @returns {Promise<Blob>}
 */
export async function sweaterPicture(input, options = {}) {
  const width = Math.round(clamp(Number(options.width) || 1600, 200, 4096));
  const bare = options.bare === true;
  const plan = sweaterPlan(input);
  const size = extent(plan);
  const side = bare ? 0 : width * 0.07;
  const scale = (width - 2 * side) / size.width;
  const caption = bare ? 0 : width * 0.027;
  const saying = bare || !options.headline ? 0 : width * 0.062;
  const top = bare ? 0 : -HEAD.top * scale;
  const height = Math.round(top + size.height * scale + saying * 1.35 + caption * 2.6);
  const canvas = makeCanvas(width, height);
  const ctx = pen(canvas);

  if (!bare) drawArgyle(ctx, width, height);
  const kit = makeKit(plan, width, height, scale, side, top);
  compose(kit, ctx, plan, drawCloth(kit, plan, new Map()), new Map(), null);

  if (!bare) {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, kit.x + NECK.x * scale, kit.y);
    drawMomos(ctx, options.mood);
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#3a0b2e";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    if (saying) {
      ctx.font = `400 ${saying}px Shrikhand, "Cooper Black", Georgia, serif`;
      ctx.fillText(options.headline, width / 2, height - caption * 3.3, width - side);
    }
    ctx.font = `700 ${caption}px Chivo, "Helvetica Neue", Arial, sans-serif`;
    const words = plan.seed ? `Momos judged ${plan.seed}` : "Momos";
    ctx.fillText(words, width / 2, height - caption * 1.4, width - side);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The browser could not make the picture."))), "image/png");
  });
}
