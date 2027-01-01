import assert from "node:assert/strict";
import { test } from "node:test";
import { readyAt } from "../src/teas.js";

test("green tea takes two minutes", () => {
  assert.equal(readyAt("green", 1000), 121_000);
});

test("nobody knows how long coffee takes", () => {
  assert.equal(readyAt("coffee", 0), null);
});
