import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { Step, StepState, SweaterBandState, SweaterInput, Verdict } from "../src/types.ts";
import { createSweater, sweaterInput, sweaterPicture, sweaterPlan } from "../web/sweater.js";

// ---------------------------------------------------------------- made-up input

function bands(...states: SweaterBandState[]): SweaterInput["bands"] {
  return states.map((state, i) => ({ id: `s${i + 1}`, state }));
}

function input(over: Partial<SweaterInput> = {}): SweaterInput {
  return { seed: "invented/thing", chest: ["60/100", "OH NO"], bands: bands("whole", "patched", "hole"), days: null, ...over };
}

function verdict(states: StepState[]): Verdict {
  const steps: Step[] = states.map((state, i) => ({
    id: `s${i + 1}`, command: "npm ci", line: i + 1, state, port: null, exit: null, cause: null, advice: null,
    repair: null, tried: [], note: null, output: "", seconds: null,
  }));
  return {
    id: "x", phase: "typing", repo: "Invented/Thing", url: "", sha: null, createdAt: "2026-01-01T00:00:00Z", finishedAt: null,
    ahead: 0, words: { chest: ["HOLD", "STILL"], headline: "", summary: "" }, steps, more: 0, marks: null, issue: null,
    commits: null, tools: {}, failure: null, example: null,
  };
}

// ---------------------------------------------------------------- input

test("the first page asks for a repo", () => {
  assert.deepEqual(sweaterInput(null), { seed: "", chest: ["SHOW", "ME"], bands: [], days: null });
});

test("every step state becomes its band state", () => {
  const states: StepState[] = ["waiting", "typing", "repairing", "works", "repaired", "broken", "blocked", "skipped"];
  const got = sweaterInput(verdict(states));
  assert.equal(got.seed, "invented/thing");
  assert.deepEqual(got.chest, ["HOLD", "STILL"]);
  assert.equal(got.days, null);
  assert.deepEqual(got.bands.map((band) => band.state), ["empty", "knitting", "knitting", "whole", "patched", "hole", "unknit", "unknit"]);
  assert.deepEqual(got.bands.map((band) => band.id), ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"]);
});

test("the calendar comes from the commits, and ten bands are the most", () => {
  const days = Array.from({ length: 364 }, (_, i) => i % 3);
  const got = sweaterInput({ ...verdict(Array(14).fill("works")), commits: { from: "2025-01-05", days, partial: false } });
  assert.deepEqual(got.days, days);
  assert.equal(got.bands.length, 10);
});

// ---------------------------------------------------------------- plan

test("the same input gives the same plan, and other repos other sweaters", () => {
  assert.deepEqual(sweaterPlan(input()), sweaterPlan(input()));
  const looks = new Set(Array.from({ length: 40 }, (_, i) => {
    const plan = sweaterPlan(input({ seed: `invented/${i}` }));
    return `${plan.colors.ground} ${plan.colors.trim} ${plan.motif.name}`;
  }));
  assert.ok(looks.size > 25, `only ${looks.size} looks among 40 repos`);
});

test("the grid is complete for 0 to 10 bands in every state", () => {
  const states: SweaterBandState[] = ["empty", "knitting", "whole", "patched", "hole", "unknit"];
  for (const days of [null, Array<number>(364).fill(1)]) {
    for (const state of states) {
      for (let n = 0; n <= 10; n += 1) {
        const plan = sweaterPlan(input({ days, bands: bands(...Array<SweaterBandState>(n).fill(state)) }));
        assert.equal(plan.grid.length, plan.rows);
        assert.equal(plan.sleeve.length, plan.rows);
        assert.ok(plan.grid.every((row) => row.length === plan.cols));
        assert.ok(plan.grid.flat().every((color) => color === null || /^#[0-9a-f]{6}$/.test(color)));
        assert.equal(plan.bands.length, n);
        assert.equal(plan.lights.length, n || 5);
        assert.ok(plan.rows <= plan.fullRows && plan.fullRows <= 86, `${n} bands: ${plan.rows} of ${plan.fullRows} rows`);
        // The bands follow each other from the motif to the hem.
        let row = plan.motif.top + 9;
        for (const band of plan.bands) {
          assert.ok(band.top >= row && band.rows >= 1);
          row = band.top + band.rows;
        }
        if (n > 0) assert.equal(row, plan.hem.top);
      }
    }
  }
});

test("a hole has no stitches except at its ends, and only a hole has gaps", () => {
  const plan = sweaterPlan(input());
  const [whole, patched, hole] = plan.bands;
  assert.ok(whole && patched && hole);
  for (let r = 0; r < hole.rows; r += 1) {
    const row = plan.grid[hole.top + r]!;
    assert.ok(row.slice(4, -4).every((color) => color === null));
    assert.ok(row[0] !== null && row.at(-1) !== null);
    assert.equal(plan.sleeve[hole.top + r], null);
  }
  for (const band of [whole, patched]) {
    assert.ok(plan.grid.slice(band.top, band.top + band.rows).flat().every((color) => color !== null));
  }
  assert.ok(patched.patch && patched.patch.left > 0 && patched.patch.left + patched.patch.cols < plan.cols);
  assert.equal(whole.patch, null);
  assert.equal(hole.patch, null);
});

test("waiting bands are plain, blocked ones are thinner, a typed one is half done", () => {
  const plan = sweaterPlan(input({ bands: bands("knitting", "empty", "unknit") }));
  const [knitting, empty, unknit] = plan.bands;
  assert.ok(knitting && empty && unknit);
  assert.equal(new Set(plan.grid[empty.top]).size, 1);
  assert.ok(unknit.rows < empty.rows);
  assert.deepEqual(plan.grid[knitting.top]!.slice(0, 33), knitting.knit[0]!.slice(0, 33));
  assert.ok(plan.grid[knitting.top]!.slice(33).every((color) => color === knitting.plain));
});

test("one light per step, with the colour of its state", () => {
  const plan = sweaterPlan(input({ bands: bands("whole", "patched", "hole", "knitting", "empty", "unknit") }));
  assert.deepEqual(plan.lights.map((light) => light.kind), ["on", "on", "dead", "blinking", "off", "off"]);
  assert.equal(new Set(plan.lights.map((light) => light.color)).size, 5);
});

test("the calendar is 52 by 7, and more commits are brighter", () => {
  assert.equal(sweaterPlan(input()).calendar, null);
  const days = Array<number>(364).fill(0);
  days[0] = 1;
  days[8] = 5;
  days[363] = 60;
  const plan = sweaterPlan(input({ days }));
  const calendar = plan.calendar;
  assert.ok(calendar);
  const at = (day: number) => plan.grid[calendar.top + (day % 7)]![calendar.left + Math.floor(day / 7)];
  assert.equal(at(1), calendar.colors[0]);
  assert.equal(at(363), calendar.colors[4]);
  const levels = [1, 0, 8, 363].map((day) => calendar.levels[day]!);
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  assert.equal(new Set(levels).size, 4);
  // One commit in a year is still easy to see.
  assert.equal(sweaterPlan(input({ days: days.map((_, i) => (i === 3 ? 1 : 0)) })).calendar?.levels[3], 4);
  // Bad counts are days without commits.
  assert.ok(sweaterPlan(input({ days: [Number.NaN, -3] })).calendar?.levels.every((level) => level === 0));
});

test("the chest knows its letters, and nothing else", () => {
  const dots = (chest: [string, string]) => {
    const plan = sweaterPlan(input({ seed: "", chest, bands: [] }));
    return plan.grid.slice(13, 29).flat().filter((color) => color === plan.colors.trim || color === plan.colors.cream).length;
  };
  for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/!?") assert.ok(dots([letter, ""]) >= 5, `no chart for ${letter}`);
  assert.equal(dots(["", ""]), 0);
  assert.equal(dots(["<\u{1F9F6}>", "é#"]), 0);
  assert.deepEqual(sweaterPlan(input({ chest: ["oh<no", "constructor"] })).chest, ["OH NO", "CONSTRU"]);
  // Seven wide letters fit between the edges.
  const row = sweaterPlan(input({ seed: "", chest: ["MMMMMMM", ""] })).grid[13]!;
  assert.equal(row.filter((color) => color === "#4a90dd").length, 14);
});

test("the score can be read on every ground", () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  for (let i = 0; i < 200; i += 1) {
    const { ground, trim, motif, bands: yarn } = sweaterPlan(input({ seed: `a/${i}` })).colors;
    assert.ok(light(trim) / light(ground) >= 2.6);
    assert.notEqual(motif, trim);
    assert.notEqual(yarn[0], motif);
    assert.ok(yarn.every((color, n) => color !== yarn[(n + 1) % yarn.length]));
  }
});

// ---------------------------------------------------------------- drawing, on a canvas that only takes notes

type Call = [name: string, ...rest: unknown[]];
type Listener = () => void;

function fakePen(calls: Call[]) {
  const state: Record<string, unknown> = { globalAlpha: 1 };
  return new Proxy(state, {
    get: (target, key) => {
      if (typeof key !== "string") return undefined;
      if (key in target) return target[key];
      if (key.startsWith("create")) return () => ({ addColorStop() {} });
      return (...args: unknown[]) => {
        for (const x of args) if (typeof x === "number") assert.ok(Number.isFinite(x), `${key} got ${x}`);
        calls.push([key, ...args.filter((x) => typeof x !== "object")]);
      };
    },
    set: (target, key, value) => {
      assert.ok(!(typeof value === "number" && !Number.isFinite(value)), `${String(key)} = ${value}`);
      target[String(key)] = value;
      calls.push([`=${String(key)}`, typeof value === "object" ? "" : value]);
      return true;
    },
  });
}

function fakeCanvas(width = 300) {
  const calls: Call[] = [];
  const ctx = fakePen(calls);
  return {
    calls, width: 0, height: 0, clientWidth: width, clientHeight: (width * 2) / 3,
    getContext: () => ctx,
    toBlob: (done: (blob: Blob | null) => void, type: string) => done(new Blob(["png"], { type })),
  };
}

let clock = 0;
let frames: ((now: number) => void)[] = [];
let listeners: Map<string, Set<Listener>>;
let page: { hidden: boolean; made: ReturnType<typeof fakeCanvas>[] };
const real = Object.getOwnPropertyDescriptors(globalThis);
const FAKED = ["document", "window", "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver"] as const;

beforeEach(() => {
  clock = 1000;
  frames = [];
  listeners = new Map();
  page = { hidden: false, made: [] };
  const target = {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
  };
  const fakes: Record<(typeof FAKED)[number], unknown> = {
    document: {
      ...target,
      get hidden() { return page.hidden; },
      createElement: () => {
        const canvas = fakeCanvas();
        page.made.push(canvas);
        return canvas;
      },
    },
    window: { ...target, devicePixelRatio: 2 },
    requestAnimationFrame: (frame: (now: number) => void) => frames.push(frame),
    cancelAnimationFrame: () => { frames = []; },
    ResizeObserver: undefined,
  };
  for (const name of FAKED) Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true, writable: true });
});

afterEach(() => {
  for (const name of FAKED) {
    const old = real[name as keyof typeof real];
    if (old) Object.defineProperty(globalThis, name, old);
    else Reflect.deleteProperty(globalThis, name);
  }
});

/** Lets time pass, one frame every 40 ms. Returns how many frames were wanted. */
function pass(ms: number): number {
  let count = 0;
  for (const end = clock + ms; clock < end; clock += 40) {
    const now = frames;
    frames = [];
    count += now.length;
    for (const frame of now) frame(clock);
  }
  return count;
}

function hang(options?: { reducedMotion?: boolean }) {
  const canvas = fakeCanvas();
  const sweater = createSweater(canvas as unknown as Parameters<typeof createSweater>[0], options);
  return { canvas, sweater };
}

test("the first picture stands still, whatever it shows", () => {
  const { canvas, sweater } = hang();
  sweater.update(input());
  assert.equal(pass(400), 1);
  assert.equal(canvas.width, 600);
  assert.equal(canvas.height, 400);
  assert.ok(canvas.calls.length > 50);
  sweater.destroy();
});

test("the same input again does nothing", () => {
  const { sweater } = hang();
  sweater.update(input());
  pass(100);
  sweater.update(structuredClone(input()));
  assert.equal(pass(200), 0);
  sweater.destroy();
});

test("a command that breaks unravels for a second and a half, then all is quiet", () => {
  const { sweater } = hang();
  sweater.update(input({ bands: bands("whole", "knitting", "empty") }));
  assert.ok(pass(800) >= 19, "knitting moves");
  sweater.update(input({ bands: bands("whole", "hole", "unknit") }));
  const wanted = pass(4000);
  assert.ok(wanted >= 37 && wanted <= 40, `${wanted} frames of 40 ms`);
  assert.equal(pass(400), 0);
  sweater.destroy();
});

test("a repair is sewn on and ends too", () => {
  const { sweater } = hang();
  sweater.update(input({ bands: bands("knitting") }));
  pass(200);
  sweater.update(input({ bands: bands("patched") }));
  const wanted = pass(4000);
  assert.ok(wanted >= 27 && wanted <= 30, `${wanted} frames of 40 ms`);
  sweater.destroy();
});

test("another repo is another sweater, so nothing unravels", () => {
  const { sweater } = hang();
  sweater.update(input({ bands: bands("whole") }));
  pass(100);
  sweater.update(input({ seed: "invented/other", bands: bands("hole") }));
  assert.equal(pass(1000), 1);
  sweater.destroy();
});

test("with reduced motion nothing ever moves", () => {
  const { sweater } = hang({ reducedMotion: true });
  sweater.update(sweaterInput(null));
  assert.equal(pass(3000), 1);
  sweater.update(input({ bands: bands("knitting") }));
  assert.equal(pass(1000), 1);
  sweater.update(input({ bands: bands("hole") }));
  assert.equal(pass(1000), 1);
  sweater.destroy();
});

test("a hidden page rests, and the unravelling waits for somebody to watch", () => {
  const { sweater } = hang();
  sweater.update(input({ bands: bands("knitting") }));
  pass(200);
  page.hidden = true;
  for (const listener of listeners.get("visibilitychange")!) listener();
  assert.equal(pass(1000), 0);
  sweater.update(input({ bands: bands("hole") }));
  assert.equal(pass(5000), 0);
  page.hidden = false;
  for (const listener of listeners.get("visibilitychange")!) listener();
  assert.ok(pass(4000) >= 37);
  sweater.destroy();
});

test("destroy lets go of everything", () => {
  const { canvas, sweater } = hang();
  sweater.update(input({ bands: bands("knitting") }));
  pass(100);
  sweater.destroy();
  const before = canvas.calls.length;
  sweater.update(input({ bands: bands("hole") }));
  assert.equal(pass(500), 0);
  assert.equal(canvas.calls.length, before);
  for (const [type, set] of listeners) assert.equal(set.size, 0, type);
});

test("the picture is a PNG of the wanted width, and always the same one", async () => {
  const draw = async () => {
    page.made = [];
    const blob = await sweaterPicture(input({ days: Array.from({ length: 364 }, (_, i) => i % 5) }), { width: 800 });
    return { blob, made: page.made };
  };
  const one = await draw();
  const two = await draw();
  assert.equal(one.blob.type, "image/png");
  assert.equal(one.made[0]!.width, 800);
  assert.deepEqual(one.made.map((canvas) => canvas.calls), two.made.map((canvas) => canvas.calls));
  const words = one.made[0]!.calls.find(([name]) => name === "fillText");
  assert.equal(words?.[1], "Momos judged invented/thing");
  assert.equal(frames.length, 0);
});
