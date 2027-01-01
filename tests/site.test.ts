import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PAGES } from "../src/server.ts";

const read = (name: string): string => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8");
const all = ["index", ...PAGES];
const part = (html: string, tag: string): string => html.slice(html.indexOf(`<${tag} class=`), html.indexOf(`</${tag}>`)).replace(' aria-current="page"', "");

test("every page has the same head and foot, and knows where it is", () => {
  const first = read("index.html");
  for (const name of PAGES) {
    const html = read(`${name}.html`);
    assert.equal(part(html, "header"), part(first, "header"), name);
    assert.ok(part(first, "footer").startsWith(part(html, "footer").trimEnd()), name);
    assert.match(html, new RegExp(`<a href="/${name}" aria-current="page">`));
    assert.equal(html.match(/aria-current="page"/g)?.length, 1, name);
  }
});

test("every page keeps to the content security policy and has one h1, unique ids and real links", () => {
  const addresses = new Set(["/", ...PAGES.map((name) => `/${name}`), "/style.css", "/home.css", "/app.js", "/icon.svg", "/manifest.webmanifest", "/fonts/chivo.woff2",
    ...PAGES.flatMap((name) => [`/${name}.css`, `/${name}.js`]), "/v/example-tea-timer", "/v/example-cookie-swap", "/v/example-weekend-project",
    ...["cookie-swap", "weekend-project", "tea-timer"].map((name) => `/knitted/example-${name}.webp`)]);
  for (const name of all) {
    const html = read(`${name}.html`);
    assert.doesNotMatch(html, /\sstyle=|<style|\son\w+=|<script(?![^>]*\ssrc=)/i, name);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1, name);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]!);
    assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), [], name);
    for (const [, target = ""] of html.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) assert.ok(addresses.has(target), `${name}: ${target}`);
    for (const [, page = "", id = ""] of html.matchAll(/href="(\/[a-z]*)?#([^"]+)"/g)) {
      assert.ok(read(`${page === "" ? name : page === "/" ? "index" : page.slice(1)}.html`).includes(`id="${id}"`), `${name}: #${id}`);
    }
    for (const [, wanted = ""] of html.matchAll(/aria-(?:controls|labelledby|describedby)="([^"]+)"/g)) for (const id of wanted.split(" ")) assert.ok(ids.includes(id), `${name}: ${id}`);
  }
  for (const name of PAGES) {
    assert.doesNotMatch(read(`${name}.css`), /url\(|@import/, name);
    assert.doesNotMatch(read(`${name}.js`), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, name);
  }
});

test("a cloth has the rows that were asked for, and letters where they belong", async () => {
  const { clothPlan, YARN } = await import(new URL("../web/kit.js", import.meta.url).href);
  const rows = clothPlan(20, [{ plain: 2, ground: "navy" }, { word: "I", color: "cream", ground: "navy" }, { motif: "heart", ground: "navy" }, { pattern: "slant", rows: 3 }]);
  assert.equal(rows.length, 2 + 9 + 9 + 3);
  assert.ok(rows.every((row: string[]) => row.length === 20));
  assert.equal(rows[2 + 1].filter((color: string) => color === YARN.cream).length, 3);
});
