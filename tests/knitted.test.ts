import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sweaterInput } from "../web/sweater.js";

const root = join(import.meta.dirname, "..");

// The sweaters of the recorded examples are pictures, because knitting three takes seconds on a slow computer.
// When an example changes, this fails. Then draw it again with sweaterPicture(sweaterInput(verdict), { bare: true }),
// 1600 wide for cookie-swap and 920 for the others, save it as WebP, look at it, and put the new mark here.
const KNITTED: Record<string, string> = {
  "example-cookie-swap": "659baaed1e84",
  "example-weekend-project": "1693cc0b7eb2",
  "example-tea-timer": "37753e24bedd",
};

test("the pictures of the example sweaters show what the examples say", () => {
  for (const [id, mark] of Object.entries(KNITTED)) {
    const verdict = JSON.parse(readFileSync(join(root, `examples/verdicts/${id}.json`), "utf8"));
    const now = createHash("sha256").update(JSON.stringify(sweaterInput(verdict))).digest("hex").slice(0, 12);
    assert.equal(now, mark, `${id} has changed since its sweater was drawn`);
    const picture = readFileSync(join(root, `web/knitted/${id}.webp`));
    assert.equal(picture.subarray(8, 12).toString(), "WEBP");
  }
});
