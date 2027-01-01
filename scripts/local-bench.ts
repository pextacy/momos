// A bench on this computer, for recording the examples. It is NOT isolated: whatever it is given
// runs with your rights. So it refuses every folder but the invented projects in examples/repos/,
// and nothing in src/ may import it. A stranger's repo belongs on a Sprite.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BenchError, unwrapOutput, WRAPPER } from "../src/bench.ts";
import type { Bench } from "../src/types.ts";

export const REPOS: string = join(dirname(dirname(fileURLToPath(import.meta.url))), "examples", "repos");

export type LocalBench = Bench & {
  /** For runTrial: puts the project where the clone would be. */
  codeScript: string;
  /** Replaces this computer's paths by neutral ones. Throws if a trace of its owner is left. */
  hide(text: string): string;
};

/** The real path of an invented project. Throws for everything else. */
export function checkRepoDir(repoDir: string): string {
  const real = realpathSync(repoDir);
  if (dirname(real) !== realpathSync(REPOS) || !statSync(real).isDirectory()) {
    throw new Error("The local bench only takes the invented projects in examples/repos/.");
  }
  if (!/^[a-z0-9-]+$/.test(basename(real))) throw new Error("This is not a name for an example.");
  for (const entry of readdirSync(real, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error("An example must not contain links: they could lead out of its folder.");
  }
  return real;
}

export function createLocalBench(repoDir: string): LocalBench {
  const repo = checkRepoDir(repoDir);
  const name = basename(repo);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "momos-local-")));
  const home = join(root, "home");
  const temp = join(root, "tmp");
  mkdirSync(home);
  mkdirSync(temp);
  cpSync(repo, join(root, "repo"), { recursive: true });

  // Nothing of the owner's environment gets in. Offline: the examples have nothing to download.
  const env = {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    TMPDIR: temp,
    USER: "sprite",
    LOGNAME: "sprite",
    LANG: "C.UTF-8",
    npm_config_offline: "true",
  };
  let gone = false;

  function run(script: string, timeoutMs: number): Promise<string> {
    const nonce = randomBytes(8).toString("hex");
    return new Promise((done, fail) => {
      const child = spawn("/bin/bash", ["-c", WRAPPER, "momos", nonce, script], {
        cwd: home,
        env,
        stdio: ["ignore", "pipe", "ignore"],
        timeout: timeoutMs,
        killSignal: "SIGKILL",
      });
      let stdout = "";
      child.stdout.setEncoding("utf8").on("data", (text: string) => {
        stdout += text;
      });
      child.on("error", () => fail(new BenchError("unreachable", "bash did not start.")));
      child.on("close", (_code, signal) => {
        if (signal !== null) return fail(new BenchError("timeout", "The script took too long."));
        try {
          done(unwrapOutput(stdout, nonce));
        } catch (error) {
          fail(error);
        }
      });
    });
  }

  return {
    name: "momos-bench-local",
    codeScript: `cp -R "$HOME/../repo" "$HOME/${name}" && echo "code=ok:$HOME/${name}" || echo code=failed`,

    run(script, options) {
      if (gone) return Promise.reject(new BenchError("unreachable", "This bench is gone."));
      return run(script, options?.timeoutMs ?? 30_000);
    },

    async destroy() {
      if (gone) return;
      gone = true;
      // Every command got a process group of its own, so the servers it left can be found again.
      const state = join(home, ".momos");
      for (const signal of ["SIGTERM", "SIGKILL"] as const) {
        let stopped = 0;
        for (const group of processGroups(state)) {
          try {
            process.kill(-group, signal);
            stopped++;
          } catch {
            // It has ended already.
          }
        }
        if (stopped > 0) await new Promise((resolve) => setTimeout(resolve, 200));
      }
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        console.error("local bench: could not delete its temporary folder");
      }
    },

    hide(text) {
      const hidden = text.replaceAll(home, "~").replaceAll(root, "/tmp");
      const trace = traces().find((word) => hidden.toLowerCase().includes(word.toLowerCase()));
      if (trace !== undefined) throw new Error("The recording names this computer or its owner. Nothing was written.");
      return hidden;
    },
  };
}

function processGroups(state: string): number[] {
  try {
    return readdirSync(state).flatMap((run) => {
      try {
        const pid = Number(readFileSync(join(state, run, "pid"), "utf8").trim());
        return Number.isInteger(pid) && pid > 1 ? [pid] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/** What must not appear in a file that is published. */
export function traces(): string[] {
  const host = hostname();
  // Ordinary words that say nothing about anybody, and are in the recordings anyway.
  const names = [host, host.replace(/\.local$/, ""), userInfo().username].filter(
    (name) => name.length >= 4 && !/^(root|runner|sprite|node|user|admin|test|localhost|momos)$/i.test(name),
  );
  const folders = [homedir(), tmpdir()].filter((path) => !/^\/(tmp|root|home\/sprite)?\/?$/.test(path));
  return [...folders, ...names, "/Users/", "/private/var/", "/var/folders/", "momos-local-"];
}
