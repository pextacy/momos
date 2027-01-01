# Examples

Everything in this folder is made up: the projects, their owner "invented", the commit hashes and the calendars. None of it is somebody's repo.

- `repos/<name>/` is a small project without third-party packages.
- `repos/<name>.facts.json` holds what GitHub would have said about it. All invented.
- `verdicts/example-<name>.json` is what Momos made of it. `node scripts/record.ts` writes these files. It really types the commands, on your computer and not on a Sprite. Don't edit them by hand.

| Project | What happens |
|---|---|
| `tea-timer` | everything works |
| `cookie-swap` | the first command breaks and is repaired |
| `weekend-project` | the second command breaks and stays broken |
