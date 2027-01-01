const { copyFileSync, mkdirSync } = require("node:fs");

mkdirSync("dist", { recursive: true });
copyFileSync("index.js", "dist/index.js");
console.log("bundled 1 file");
