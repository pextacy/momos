// Trial machines in Docker, for a Momos without Sprites. Each trial gets a new container, deleted afterwards.
//
// A container alone is a thin wall. docker/setup.sh puts the containers into a virtual machine
// that sees none of the host's folders and can't reach the host. Before every trial this file
// checks the second part, and refuses the machine if the host answers.

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { BenchError, unwrapOutput, WRAPPER } from "./bench.ts";
import type { Bench, BenchMaker } from "./types.ts";

const IMAGE = "momos-bench";
const PREFIX = "momos-bench-";
const BENCH_NAME = /^momos-bench-[a-z0-9]{12}$/;
/** Where a container may find the computer it runs on: colima's address, and Docker Desktop's name. */
const HOSTS = ["192.168.5.2", "host.docker.internal", "host.lima.internal"];

export type Exec = (args: string[], timeoutMs: number) => Promise<string>;

/** Runs the docker command. Its error text stays here: it could name the host's paths. */
function dockerCommand(context: string): Exec {
  return (args, timeoutMs) =>
    new Promise((done, fail) => {
      execFile("docker", ["--context", context, ...args], { timeout: timeoutMs, maxBuffer: 1_000_000, killSignal: "SIGKILL" }, (error, stdout) => {
        if (!error) return done(stdout);
        // 124 and 137 are what `timeout` inside leaves behind.
        if (error.killed || (args[0] === "exec" && (error.code === 124 || error.code === 137))) return fail(new BenchError("timeout", `Docker took longer than ${timeoutMs} ms.`));
        fail(new BenchError("unreachable", `Docker could not do a "${args[0]}". Has docker/setup.sh been run?`));
      });
    });
}

export function createDockerBenches(options: { context: string; exec?: Exec }): BenchMaker {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(options.context)) throw new Error("MOMOS_DOCKER must be the name of a Docker context.");
  const docker = options.exec ?? dockerCommand(options.context);
  const inUse = new Set<string>();

  async function remove(name: string): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await docker(["rm", "--force", "--volumes", name], 30_000);
        return true;
      } catch {
        // Try again.
      }
    }
    console.error(`Could not delete the bench ${name}.`);
    return false;
  }

  function openBench(name: string): Bench {
    let closed = false;
    return {
      name,
      async run(script, runOptions) {
        if (closed) throw new BenchError("unreachable", "This bench is gone.");
        const nonce = randomBytes(8).toString("hex");
        const ms = Math.min(120_000, Math.max(1, Math.round(runOptions?.timeoutMs ?? 30_000)));
        // `timeout` ends it inside too. Ending the docker command would leave it running there.
        const inside = ["timeout", "-k", "2", String(Math.ceil(ms / 1000)), "/bin/bash", "-c", WRAPPER, "momos", nonce, script];
        return unwrapOutput(await docker(["exec", name, ...inside], ms + 10_000), nonce);
      },
      async destroy() {
        if (closed) return;
        closed = true;
        await remove(name);
        inUse.delete(name);
      },
    };
  }

  /** Opens a door on this computer for a moment. If the container gets through, it isn't used. */
  async function assertIsolated(bench: Bench): Promise<void> {
    let visited = false;
    const door = createServer((socket) => {
      visited = true;
      socket.destroy();
    });
    await new Promise<void>((done, fail) => door.once("error", fail).listen(0, "127.0.0.1", done));
    try {
      const { port } = door.address() as AddressInfo;
      const answer = await bench.run(
        `for h in ${HOSTS.join(" ")}; do timeout 2 bash -c "exec 3<>/dev/tcp/$h/${port}" 2>/dev/null && echo open; done; echo checked`,
      );
      if (visited || answer.includes("open")) {
        throw new BenchError("not-isolated", "A container can reach this computer. Run docker/setup.sh.");
      }
      if (!answer.includes("checked")) throw new BenchError("unreachable", "The container's isolation can't be checked.");
    } finally {
      door.close();
    }
  }

  return {
    async create() {
      const name = PREFIX + randomBytes(6).toString("hex");
      inUse.add(name);
      const bench = openBench(name);
      try {
        // No volume, no variable and no port of the host. The sizes are those of the Sprite.
        await docker(["run", "--detach", "--init", "--name", name, "--cpus", "2", "--memory", "4g", "--pids-limit", "2048", "--dns", "1.1.1.1", "--pull", "never", IMAGE], 60_000);
        await assertIsolated(bench);
        return bench;
      } catch (error) {
        await bench.destroy();
        throw error;
      }
    },

    async sweep() {
      try {
        const names = (await docker(["ps", "--all", "--filter", `name=${PREFIX}`, "--format", "{{.Names}}"], 30_000)).split("\n");
        let count = 0;
        for (const name of names) if (BENCH_NAME.test(name) && !inUse.has(name) && (await remove(name))) count++;
        return count;
      } catch {
        console.error("Could not list left-over benches.");
        return 0;
      }
    },
  };
}
