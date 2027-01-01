import assert from "node:assert/strict";
import { connect } from "node:net";
import { test } from "node:test";
import { BenchError } from "../src/bench.ts";
import { createDockerBenches } from "../src/docker.ts";
import type { Exec } from "../src/docker.ts";

/** Answers like docker. `reply` is what the script inside prints. */
function fake(reply: (script: string) => string | Promise<string>, listed = ""): { exec: Exec; calls: string[][] } {
  const calls: string[][] = [];
  const exec: Exec = async (args) => {
    calls.push(args);
    if (args[0] === "ps") return listed;
    if (args[0] !== "exec") return "";
    const [nonce = "", script = ""] = args.slice(-2);
    return `\n<<momos:${nonce}>>${Buffer.from(await reply(script)).toString("base64")}<</momos:${nonce}>>\n`;
  };
  return { exec, calls };
}
const quiet = () => "checked\n";

test("docker: a new container gets nothing of the host, answers, and is deleted", async () => {
  const { exec, calls } = fake((script) => (script === "echo hi" ? "hi\n" : "checked\n"));
  const bench = await createDockerBenches({ context: "colima-momos", exec }).create();
  assert.match(bench.name, /^momos-bench-[a-z0-9]{12}$/);
  const run = calls[0]!;
  assert.equal(run[0], "run");
  for (const open of ["-v", "--volume", "--mount", "-e", "--env", "-p", "--publish", "--privileged", "--network"]) assert.ok(!run.includes(open), open);
  for (const limit of ["--cpus", "--memory", "--pids-limit"]) assert.ok(run.includes(limit), limit);
  assert.equal(await bench.run("echo hi"), "hi\n");
  await bench.destroy();
  await bench.destroy();
  assert.deepEqual(calls.filter(([verb]) => verb === "rm"), [["rm", "--force", "--volumes", bench.name]]);
  await assert.rejects(bench.run("echo hi"), BenchError);
});

test("docker: a container that reaches this computer is refused and deleted", async () => {
  const { exec, calls } = fake(async (script) => {
    const port = Number(/\$h\/(\d+)/.exec(script)?.[1]);
    await new Promise<void>((done) => connect(port, "127.0.0.1").on("close", () => done()).resume());
    return "checked\n"; // even if it says nothing about it
  });
  await assert.rejects(createDockerBenches({ context: "x", exec }).create(), (error: BenchError) => error.code === "not-isolated");
  assert.ok(calls.some(([verb]) => verb === "rm"));
});

test("docker: a container that can't say is refused too, and odd contexts never reach a command", async () => {
  await assert.rejects(createDockerBenches({ context: "x", exec: fake(() => "").exec }).create(), BenchError);
  for (const context of ["", "--host=x", "a b", "$(id)"]) assert.throws(() => createDockerBenches({ context, exec: fake(quiet).exec }), /MOMOS_DOCKER/);
});

test("docker: sweep deletes only his own left-over containers", async () => {
  const { exec, calls } = fake(quiet, "momos-bench-0123456789ab\nmomos-bench-mine\nmy-momos-bench-0123456789ab\npostgres\n");
  assert.equal(await createDockerBenches({ context: "x", exec }).sweep(), 1);
  assert.deepEqual(calls.filter(([verb]) => verb === "rm").map((call) => call.at(-1)), ["momos-bench-0123456789ab"]);
});
