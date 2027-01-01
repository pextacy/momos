import { createServer } from "node:http";
import { recipes } from "cookie-recipes";
import { swap } from "./swap.js";

const port = 4180;
const rows = swap(Object.keys(recipes)).map(({ person, gets }) => `<li>${person} takes home ${recipes[gets]}</li>`);
const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Cookie swap</title>
<h1>Cookie swap</h1>
<ul>${rows.join("")}</ul>
</html>`;

createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(page);
}).listen(port, "127.0.0.1", () => console.log(`Cookies at http://localhost:${port}`));
