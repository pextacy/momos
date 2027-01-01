# Momos

Does your README work on a computer that isn't yours?

Paste a public GitHub repo. Momos gets a fresh machine, types your README into it, repairs what fails, judges the repo out of 100, and knits you an ugly sweater. Broken commands are holes, repaired ones are patches.

[![Momos, a turquoise puppet, in a dark red sweater that says 60/100 OH NO, beside the verdict "It died on the doorstep."](docs/media/verdict.png)](docs/media/demo.mp4)

[Watch the video](docs/media/demo.mp4) (49 seconds, no sound): he types this README into a fresh Docker container, not a Sprite. The typing is shown three times as fast. The picture is a recorded example of an invented project.

Momos was the Greek god of mockery. He mocks the repo, never the person. This one was made for Fly.io Hack-mas 2026.

## What he does

1. Reads the repo from GitHub: the exact commit, the README, the list of files, a year of commits.
2. Finds the commands in the README, at most 10. What needs a blank filled in, opens a window or changes something elsewhere is not typed, and he says why.
3. Makes a new machine for this one trial, a [Sprite](https://docs.fly.io/sprites/) or [a Docker container](#try-him-with-docker), and types the commands there, in order. A server counts as working when its port answers.
4. If a command fails, he names a cause and tries a repair, then types the command again. If only a script's name was misspelled, he types the corrected command instead. He recommends a repair only if it worked.
5. Works out what the project is and judges it by that. See below.
6. Deletes the machine, gives marks with a reason for each, and writes an issue you can send to the repo. He never sends it himself.

His own bad luck, such as a network failure or a slow machine, never costs the repo points.

## How he judges

| Points | For | |
|---|---|---|
| 40 | the commands work | the same for every repo |
| 20 | the README explains itself | the same for every repo |
| 20 | the repo is in order | the same for every repo |
| 20 | what this project is, and what its README promises | different for each |

A smart contract has to say where it lives and on which network. A game has to explain its controls. A library needs a line of code that uses it. If a README prints numbers next to a command, he runs the command and compares them. If it says port 3000, something has to answer on port 3000. Whatever doesn't apply, or can't be checked, makes room for something general, such as a workflow or recent commits.

If the only thing wrong with a command is a tool that the README forgot to mention, he installs the tool. The command then counts as working, and only the README loses points.

He works this out from file names, the README and what the commands printed, so the same repo gets the same marks. He doesn't judge the idea or read the code.

With an Anthropic API key, Claude also writes an opinion on the project: what it does best, and what is doubtful. Each remark needs a quote, and a remark whose quote isn't in the README, the output or the file list is thrown away. The opinion never changes the marks.

## What you can take with you

The page types the whole trial again in a terminal, with the real output, while the sweater is knitted. Where something was repaired, it shows the README before and after.

A verdict comes with a setup script with the repairs in it, a quick start for the README, a GitHub workflow that types the README on every push, a report, an issue, JUnit results, plain text, a small card and a badge. There is no issue when nothing broke, and no quick start or workflow when a command stayed broken. Only commands that worked get into the script, the quick start and the workflow. They live at `/api/verdicts/<id>/`, for example `/api/verdicts/<id>/badge.svg`, as long as the verdict does: he keeps the last 300.

The page also shows the shortest way to more points, compares a repo with the last time, and saves the sweater as a wide or a square picture. What it remembers stays in your browser. Snow, sound and shortcuts can be switched at the bottom.

## Without a machine

He can also only read a README: which commands he would type, and which marks it would lose. Nothing is typed, so this works in demo mode too. Paste the text on the page "Check a README", or point him at a folder. Then nothing leaves your computer. This reads his own README; put the path of your project in place of the dot:

```sh
npm run momos -- read .
```

To ask a Momos that is running somewhere, and fail below 80 points:

```text
npm run momos -- judge owner/name --server https://your-momos.example --min 80
```

`npm run momos -- --help` lists the options.

## Run it on your computer

You need Node.js 22.18 or newer. Nothing has to be installed: Node runs the TypeScript as it is. In the folder of this repo:

```sh
npm start
```

Then open http://localhost:8080. If something else is using that port, take another one: `PORT=8081 npm start`. To stop him, press Ctrl+C.

## Demo mode

Without a Sprites token or Docker he starts in demo mode. There is no fresh machine then, and the page says so.

Type any public repo, and he reads it for real: the README, the list of files, a year of commits. He types nothing, so the 40 points for the commands stay open and the repo gets a sum out of 60 instead of a score. GitHub allows 60 anonymous requests an hour, which is enough for about ten repos. With `MOMOS_OFFLINE=1` he doesn't ask GitHub at all.

A whole trial can be watched with the recorded examples, in a terminal beside the sweater that is knitted from it:

| Type this | What happens |
|---|---|
| `invented/tea-timer` | everything works |
| `invented/cookie-swap` | the first command breaks and is repaired |
| `invented/weekend-project` | the second command breaks and stays broken |

These projects are made up. Their commands really ran, but on a laptop and not on a Sprite. The projects are in [examples/repos](examples/repos), and this records them again, without a network:

```sh
node scripts/record.ts
```

## Try him with Docker

He was made for Sprites, but a whole trial also works without an account, on your own computer. It takes [colima](https://github.com/abiosoft/colima) and docker, both free, about 10 GB of disk and some minutes. On a Mac:

```text
brew install colima docker
./docker/setup.sh
MOMOS_DOCKER=colima-momos npm start
```

`docker/setup.sh` makes a virtual machine of its own, called `momos`. It sees none of your folders, and a firewall keeps its containers away from your computer and your network. Every trial gets a new container in it, deleted afterwards. Before he types anything, he checks that the container can't reach your computer, and refuses it if it can. The firewall is gone after a restart of the virtual machine: run the script again then.

Only you can open the page in this mode, unless you set `HOST`. Think twice: a virtual machine is a good wall, but behind it is your computer.

`colima delete --profile momos` removes all of it.

## Tests

```sh
npm test
```

The tests use fake machines and small projects of our own. They need no network and no account. The type check is the only thing that needs packages:

```sh
npm ci
npm run check
```

## Settings

All of them are environment variables. There is no `.env` file, on purpose.

| Variable | Default | Meaning |
|---|---|---|
| `SPRITES_TOKEN` | none | Sprites API token. Without it and without Docker he is in demo mode |
| `MOMOS_DOCKER` | none | A Docker context for trials without Sprites, such as `colima-momos`. A token wins over it |
| `ANTHROPIC_API_KEY` | none | Optional. Pays for Claude's opinion, one request per trial. For that, `npm install` is needed once. The README, file names and output of the judged repo go to Anthropic. Not used in demo mode |
| `MOMOS_DEMO` | none | `1` means demo mode, even with a token or Docker |
| `MOMOS_OFFLINE` | none | `1` means that demo mode shows only the recorded examples and never asks GitHub |
| `MOMOS_DAILY` | `8` | Trials per day (UTC). One visitor gets at most a third of them, rounded up: 3 of 8. A restart forgets who had how many |
| `MOMOS_DATA` | `data` | Folder for the verdicts |
| `PORT` | `8080` | |
| `HOST` | `0.0.0.0`, without a token `127.0.0.1` | |

## Put him on a Sprite

Nobody has followed these steps yet. They were written from the Fly.io documentation of December 2026.

There are two kinds of Sprite here. The **judge** runs the page and may use the GitHub connector. The **benches** are made for one trial each, run strangers' code, and must never have the connector. That is why the connector is tied to a label that only the judge has.

You need a Fly.io organization on Sprites 2, [flyctl](https://fly.io/docs/flyctl/install/) 0.5.34 or newer, and this code in a public GitHub repo. A trial costs money: check the [prices](https://fly.io/pricing) first. An organization that already has older Sprites must first press "Turn on Sprites 2" in its Settings.

**1. Log in and create the judge.** Put in your organization's name.

```sh
export ORG=your-org
fly auth login
fly sprites create -o "$ORG" momos --label momos-judge --skip-console
```

**2. Make a token that can do little.** In the dashboard, under `fly.io/dashboard/your-org/sprites/tokens`, create a token without an expiry. It can do everything, so it stays with you: never give it to the judge as `SPRITES_TOKEN`, not even if the small one is refused. Use it to make a smaller one, for two weeks, that only reaches Sprites called `momos-bench-...`:

```sh
printf 'Dashboard token: '; read -rs ROOT_TOKEN; echo
curl -sS -X POST https://api.sprites.dev/v1/tokens \
  -H "Authorization: Bearer $ROOT_TOKEN" \
  -H "Sprites-Api-Version: 2026-12-01" \
  -H "Content-Type: application/json" \
  -d '{"description":"momos","ttl":1209600,"name_prefix":"momos-bench-","sprites":{"*":["read","create","exec","destroy"]}}'
```

Copy the `token` from the answer. It is shown only once. Don't put it into a file.

**3. Get the code onto the judge.** Open a shell there:

```sh
fly sprites console -o "$ORG" -s momos
```

In that shell, with the address of your repo:

```sh
git clone https://github.com/your-name/momos.git ~/momos
cd ~/momos
node --version
NODE=$(command -v node)
```

If the version is older than 22.18, or node is not found, put a newer Node.js beside it:

```sh
mkdir -p ~/node24 && curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.gz | tar -xz -C ~/node24 --strip-components=1
NODE=~/node24/bin/node
"$NODE" --version
```

**4. Start him as a service.** Still in that shell. Paste the small token when it asks:

```sh
printf 'Small token: '; read -rs SPRITES_TOKEN; echo
sprite-env service register http --port 8080 --protocol http \
  --cwd "$HOME/momos" --env "PATH=$PATH" --env "SPRITES_TOKEN=$SPRITES_TOKEN" \
  -- "$NODE" src/server.ts
unset SPRITES_TOKEN
sprite-env service logs http
exit
```

The log should say `(live mode)`. If the log keeps running, press Ctrl+C before `exit`.

**5. Connect GitHub.** In the dashboard, open your organization, then Connectors, Add connection, GitHub. He only reads public repos, so give as few permissions as it lets you. On the connector's page, under Access Configuration:

- Allow all sprites: **off**
- Name Prefix: **off**. A prefix like `momos` would also match `momos-bench-...`.
- Sprite Labels: `momos-judge`

Save it. "Authorized Sprites" must list `momos` and nothing else. You can also limit it to the addresses he reads. That works only through the API, with the id from the connector's page:

```sh
curl -sS -X PUT https://api.sprites.dev/v1/oauth/connections/CONNECTION_ID \
  -H "Authorization: Bearer $ROOT_TOKEN" \
  -H "Sprites-Api-Version: 2026-12-01" \
  -H "Content-Type: application/json" \
  -d '{"access_policy":{"sprite_labels":["momos-judge"],"allowed_endpoints":["/repos/*","/repositories/*"]}}'
```

**6. Check that a bench can't use it.** On your computer:

```sh
fly sprites connectors find github -o "$ORG" -s momos --json
fly sprites create -o "$ORG" momos-bench-check --skip-console
fly sprites connectors find github -o "$ORG" -s momos-bench-check --json
fly sprites destroy -o "$ORG" momos-bench-check --yes
```

Look at `match` in the two answers. For `momos` it must be `connected`, for `momos-bench-check` it must be `restricted`. If the second is `connected`, stop and repair the policy. He checks this too, before every trial, and types nothing on a bench until it has clearly answered that it has no connector.

**7. Open the page to everybody, and look at it.**

```sh
fly sprites config update -o "$ORG" momos --url-auth public
fly sprites url -o "$ORG" momos
```

Open the address and add `/api/health`. It should say `"mode":"live"` and `"github":"connector"`. Then judge one repo. If something goes wrong, the log knows more:

```sh
fly sprites services logs -o "$ORG" momos http --no-tail
```

**Later: update him.** A restart in the middle of a trial ends that trial.

```sh
fly sprites exec -o "$ORG" -s momos --dir /home/sprite/momos -- git pull
fly sprites services restart -o "$ORG" momos http
```

**Turn him off.** This deletes the judge and all verdicts:

```sh
fly sprites destroy -o "$ORG" momos
```

## How strangers' code is kept away

- It only ever runs on a bench: a new Sprite or container for each trial, deleted afterwards. If he is stopped in between, he deletes the leftovers at the next start.
- A bench gets no token, no secret and no connector.
- A bench can reach the whole internet, because READMEs download things. So whoever submits a repo can use it for about 12 minutes, on your bill, and longer if deleting it fails: then it stays until the next trial or the next start. Sprites can limit this with a network policy, but he doesn't set one.
- One trial at a time, 5 waiting, 4 minutes for a command, 12 minutes for a trial.
- He only reads from GitHub, and treats private repos as if they didn't exist.

The technical notes are in [docs/DOCS.md](docs/DOCS.md).

## What is unfinished

- He has never run on real Sprites. Everything about them comes from the documentation and was tested against fakes. Whole trials of real repos have only run in Docker containers. The first thing to check on a Sprite is whether a command he starts in the background goes on after the call that started it has ended.
- Also unchecked: whether the small token may create a bench with limits on its size, and whether a bench without a connector answers with the empty list he waits for. If not, every trial ends as his bad luck.
- He tells visitors apart by the header `Fly-Client-IP`. That is documented for Fly.io apps, not for Sprites. If a Sprite doesn't send it, all visitors together get 6 requests a minute, and one of them can use up the day.
- Claude's opinion has only been tested with invented answers, never with a real key.
- He guesses what a project is from its files and first lines. If he can't tell, he asks only general questions.
- The GitHub connector has never been used either. Without it he reads GitHub anonymously, which allows 60 requests an hour.
- We don't know which Node.js a new Sprite has, so step 3 may need its second half.
- He knows the usual mistakes in Node.js, Python, Go, Rust, Ruby, PHP, Java, .NET, Elixir, CMake and make projects, and some that can happen anywhere, such as a missing tool, database, API key or Docker image. When he doesn't recognise an error, he says so.
- His diagnoses were tested with error messages written down from the tools' documentation and sources. Most of the repairs have never been tried on a real failure. He tries each one before he recommends it, so a wrong one costs time, not trust.
- The preview of a posted link has a title and a text, but no picture.
- He reads commands from Markdown. Steps that are only described in words, or are on another page, he doesn't find.

## Licence

[MIT](LICENSE). The fonts are Shrikhand and Chivo, under the [SIL Open Font License](web/fonts/OFL.txt).
