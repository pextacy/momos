import { createServer } from "node:http";
import { teas } from "./teas.js";

const port = 4170;
const rows = Object.entries(teas).map(([tea, minutes]) => `<li>${tea}: ${minutes} minutes</li>`);
const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Tea timer</title>
<h1>Tea timer</h1>
<ul>${rows.join("")}</ul>
<p>Milk goes in last.</p>
</html>`;

createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(page);
}).listen(port, "127.0.0.1", () => console.log(`The kettle is on: http://localhost:${port}`));
