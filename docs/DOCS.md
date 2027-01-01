# Momos: technical notes

Node.js runs the TypeScript itself. No package is needed to run it.

## A trial
1. `github.ts` reads the repo's data, the exact commit, the README, the list of files and the commit dates of the last year.
2. `readme.ts` finds the commands.
3. `bench.ts` makes a machine with one function: run a short script, return what it printed.
4. `trial.ts` starts each command in the background there and looks at it every 1.5 seconds. Folder and exported variables are saved after each command and loaded before the next.
5. A new listening port that answers means a server, so the command counts as working and stays up for the next one.
6. On a failure `diagnose.ts` names a cause and maybe a repair. The repair runs, then the command again.
7. The machine is deleted. Marks and words are worked out from the recorded steps.

## Reading what comes back
The exec endpoint answers with one JSON object per line, and replaces bytes that aren't valid UTF-8. So every script prints its answer in base64 between two marks, and everything else is ignored.

## The connector
On Sprites 2 the gateway lists itself at `http://sprite.internal/v1/gateway/list`. Any process on a Sprite that the policy covers can use it. That is why trials must not run on the judge's own Sprite, and why the policy must not cover `momos-bench-`.

## The page
It asks for the verdict once a second. The sweater compares it with the last one: a command that turns to "broken" unravels while you watch. All drawing is in `web/sweater.js`, without a library.

## Docker instead of Sprites
`src/docker.ts` is a second `BenchMaker`: `docker run` for a new machine, `docker exec` for a script, `docker rm` at the end. The trial itself is the same code. It passes no volume, variable or port, and limits processors, memory and processes. The wall is the virtual machine from `docker/setup.sh`, made with no mounts, with iptables rules in `DOCKER-USER` and `INPUT` that reject private addresses. Before every trial `create` opens a port on the host for a moment, and refuses the container if it gets through.

Seen there on 2 January 2027: a process started with `setsid` outlives the exec that started it, servers are found by their port, and Momos's own README passes. None of that says anything about Sprites.
