// What all pages share: small DOM tools, and the knitted cloth in their heads.
// Safe to import in Node: nothing touches the document before a function is called.

import { BRIGHTS, FONT, GROUNDS, MOTIFS, PATTERNS } from "./sweater.js";

export const $ = (id) => document.getElementById(id);

/** An element with children. Text stays text, so this is safe for what strangers wrote. */
export function make(tag, className, ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children.filter((child) => child !== null && child !== undefined));
  return element;
}

/** Never throws: { status: 0 } means that the server can't be reached. */
export async function ask(path, options = {}) {
  try {
    const response = await fetch(path, { ...options, signal: AbortSignal.timeout(15000) });
    return { status: response.status, data: await response.json() };
  } catch {
    return { status: 0, data: null };
  }
}

export async function copyText(text) {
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

/** Every <pre class="code"> gets a button that copies it. */
export function addCopyButtons(root = document) {
  for (const pre of root.querySelectorAll("pre.code")) {
    if (pre.parentElement.classList.contains("code-box")) continue;
    const button = make("button", "button small", "Copy");
    button.type = "button";
    button.setAttribute("aria-label", `Copy: ${pre.textContent.trim().split("\n")[0].slice(0, 60)}`);
    button.addEventListener("click", async () => {
      button.textContent = (await copyText(pre.textContent.trim())) ? "Copied" : "No luck";
      setTimeout(() => (button.textContent = "Copy"), 1500);
    });
    const box = make("div", "code-box");
    pre.replaceWith(box);
    box.append(pre, button);
    pre.tabIndex = 0;
  }
}

/** Tabs: <div role="tablist"> with buttons role="tab" aria-controls="panel id". Arrow keys work. */
export function bindTabs(list, onChange = () => {}) {
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const choose = (tab, focus = false) => {
    for (const each of tabs) {
      const on = each === tab;
      each.setAttribute("aria-selected", String(on));
      each.tabIndex = on ? 0 : -1;
      const panel = $(each.getAttribute("aria-controls"));
      if (panel && tabs.filter((other) => other.getAttribute("aria-controls") === panel.id).length === 1) panel.hidden = !on;
    }
    if (focus) tab.focus();
    onChange(tab);
  };
  for (const tab of tabs) tab.addEventListener("click", () => choose(tab));
  list.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    choose(tabs[(tabs.indexOf(document.activeElement) + step + tabs.length) % tabs.length], true);
  });
  choose(tabs.find((tab) => tab.getAttribute("aria-selected") === "true") ?? tabs[0]);
}

export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- knitting

export const YARN = { ...Object.fromEntries(GROUNDS.map(({ name, color }) => [name, color])), ...BRIGHTS, cream: "#f8edd6", red: "#cb2338" };
const yarn = (name) => YARN[name] ?? name;

/**
 * Pure: a cloth as rows of yarn colours, or null for a hole. `bands` go from top to bottom:
 *   { word: "HOW", color, ground }          knitted letters (A-Z 0-9 / ! ? space)
 *   { motif: "reindeer", color, ground }    a row of pictures, a key of MOTIFS
 *   { pattern: "zigzag", color, ground, rows } a key of PATTERNS
 *   { plain: 2, ground }                    plain rows
 */
export function clothPlan(cols, bands) {
  return bands.flatMap((band) => {
    const ground = yarn(band.ground ?? "maroon");
    const color = yarn(band.color ?? "cream");
    const row = (test) => Array.from({ length: cols }, (_, c) => (test(c) ? color : ground));
    if (band.plain) return Array.from({ length: band.plain }, () => row(() => false));
    if (band.pattern) {
      const high = band.rows ?? 5;
      return Array.from({ length: high }, (_, r) => row((c) => PATTERNS[band.pattern](c, r, high)));
    }
    const space = row(() => false);
    if (band.motif) {
      const chart = MOTIFS[band.motif];
      const shift = Math.floor((cols % 13) / 2);
      return [space, ...chart.map((line) => row((c) => line[(c - shift + 13) % 13] === "#")), space];
    }
    const letters = [...String(band.word).toUpperCase()].map((letter) => FONT[letter] ?? FONT[" "]);
    const left = Math.floor((cols - (letters.length * 6 - 1)) / 2);
    return [space, ...Array.from({ length: 7 }, (_, r) => row((c) => {
      const at = c - left;
      return at >= 0 && letters[Math.floor(at / 6)]?.[r][at % 6] === "#";
    })), space];
  });
}

/** One stitch: two leaves that lean towards each other. */
function stitch(ctx, x, y, w, h, color) {
  for (const side of [-1, 1]) {
    const middle = x + w / 2;
    ctx.beginPath();
    ctx.moveTo(middle, y + h * 1.28);
    ctx.quadraticCurveTo(middle + side * w * 0.62, y + h * 0.9, middle + side * w * 0.5, y - h * 0.08);
    ctx.quadraticCurveTo(middle + side * w * 0.02, y + h * 0.16, middle, y + h * 1.28);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = side < 0 ? "rgba(255,243,220,.13)" : "rgba(18,6,12,.15)";
    ctx.fill();
  }
}

/**
 * Knits a cloth on a canvas, whose size comes from the style sheet. Options:
 *   fill   begin again from the top until the canvas is full
 *   bands  see clothPlan    size  width of a stitch in CSS pixels (default 9)    animate  row by row, default true
 * Returns { update(bands), destroy() }. Columns follow the width; cloth that is too high is cut off.
 */
export function knitCloth(canvas, { bands, size = 9, animate = true, fill = false }) {
  const ctx = canvas.getContext("2d");
  let [current, frame, started] = [bands, 0, null];
  const draw = (share) => {
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (!width || !height) return;
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const cols = Math.max(1, Math.round(width / size));
    const unit = width / cols;
    const plan = clothPlan(cols, current);
    // A cloth with a height of its own goes on until it is full.
    const rows = fill ? Array.from({ length: Math.ceil(height / (unit * 0.84)) }, (_, r) => plan[r % plan.length]) : plan;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const done = rows.length * share;
    for (let r = 0; r < Math.min(rows.length, Math.ceil(done)); r += 1) {
      const last = r === Math.ceil(done) - 1 ? Math.ceil((done - r) * cols) : cols;
      // The same wool in shadow between the stitches.
      for (let c = 0; c < last; c += 1) {
        ctx.fillStyle = rows[r][c] ?? "#12060c";
        ctx.fillRect(c * unit, r * unit * 0.84, unit + 0.5, unit * 0.84 + 0.5);
      }
      ctx.fillStyle = "rgba(18,6,12,.42)";
      ctx.fillRect(0, r * unit * 0.84, last * unit, unit * 0.84 + 0.5);
      for (let c = 0; c < last; c += 1) if (rows[r][c]) stitch(ctx, c * unit, r * unit * 0.84, unit, unit * 0.84, rows[r][c]);
    }
  };
  const tick = (now) => {
    started ??= now;
    const share = Math.min(1, (now - started) / 1100);
    draw(share);
    frame = share < 1 ? requestAnimationFrame(tick) : 0;
  };
  const still = () => !animate || calm();
  const observer = new ResizeObserver(() => {
    if (!frame) draw(1);
  });
  if (still()) draw(1);
  else frame = requestAnimationFrame(tick);
  observer.observe(canvas);
  return {
    update(next) {
      current = next;
      if (!frame) draw(1);
    },
    destroy() {
      cancelAnimationFrame(frame);
      observer.disconnect();
    },
  };
}

/** The height in CSS pixels that a cloth of these bands needs at this stitch size. */
export const clothHeight = (bands, size = 9) => Math.round(clothPlan(1, bands).length * size * 0.84);

/** Every <canvas class="cloth" data-cloth='[bands as JSON]' data-size="9"> in the page. With data-fixed the style sheet sets its height, and the bands repeat. */
export function knitAll(root = document) {
  for (const canvas of root.querySelectorAll("canvas[data-cloth]")) {
    const size = Number(canvas.dataset.size) || 9;
    const bands = JSON.parse(canvas.dataset.cloth);
    if (canvas.dataset.fixed === undefined) canvas.style.height = `${clothHeight(bands, size)}px`;
    knitCloth(canvas, { bands, size, animate: canvas.dataset.still === undefined, fill: canvas.dataset.fixed !== undefined });
  }
}
