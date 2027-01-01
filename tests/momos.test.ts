import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { drawMomos, HEAD, MOODS } from "../web/momos.js";

/** Remembers every call, with its numbers. */
function pen() {
  const calls: [string, ...unknown[]][] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (own, name: string) => own[name] ?? ((...args: unknown[]) => void calls.push([name, ...args])),
    set: (own, name: string, value) => ((own[name] = value), true),
  });
  return { ctx: ctx as unknown as Parameters<typeof drawMomos>[0], calls };
}
const draw = (mood: string) => {
  const { ctx, calls } = pen();
  drawMomos(ctx, mood);
  return calls;
};

test("every mood is another face, always drawn the same, and an unknown one is the first", () => {
  const faces = Object.keys(MOODS).map((mood) => JSON.stringify(draw(mood)));
  assert.equal(new Set(faces).size, faces.length);
  assert.equal(JSON.stringify(draw("horror")), JSON.stringify(draw("horror")));
  assert.equal(JSON.stringify(draw("nonsense")), JSON.stringify(draw("smirk")));
});

test("he is drawn with real numbers, and what he puts down he picks up", () => {
  for (const mood of Object.keys(MOODS)) {
    const calls = draw(mood);
    for (const [name, ...args] of calls) for (const arg of args) assert.ok(typeof arg !== "number" || Number.isFinite(arg), `${mood}: ${name}`);
    const count = (name: string) => calls.filter(([called]) => called === name).length;
    assert.equal(count("save"), count("restore"));
  }
  assert.ok(HEAD.width > 0 && HEAD.height > 0);
});

test("the page only asks for moods that he has", () => {
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  for (const mood of ["smirk", "sorry", "horror", "watching", "shrug", "awe", "annoyed", "gloat"]) {
    assert.ok(mood in MOODS && app.includes(`"${mood}"`), mood);
  }
});
