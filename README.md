# Atalaya

A small dashboard, running on your own computer, to watch your Claude Code terminals, answer the
ones that are waiting for you, and open a new one.

> Atalaya is an independent open source project. It is **not** an official Anthropic product and is
> not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

**Status: work in progress (v0.0.x).** The secure local server, the demo mode, the live terminal list
and the live flow tree (subagents and workflows) exist. Answering, opening terminals and the final
interface are still being built. A complete README comes with the first release.

## Try the demo

```sh
npm ci --ignore-scripts
npm start -- --demo        # invented data, never touches Claude Code
```

The command prints a link. Open it in your browser: it carries a one-time start key after the `#`.

## Watch your own terminals

```sh
npm start                              # every Claude Code terminal of this computer
npm start -- --only-under /some/folder # only the ones started under that folder
```

Atalaya keeps everything in memory (nothing is written to disk). It looks at:

- `claude agents --json --all`, the official list of terminals, asked rarely (at start, when Claude Code's
  session registry shows something that matters, when a process ends, and once a minute);
- `~/.claude/sessions/<pid>.json`, only as an immediate hint between two questions;
- the transcripts under `~/.claude/projects/` of the **live** terminals only, reading just the new lines, to
  draw the tree of subagents and workflows.

**What this depends on.** `claude agents --json` is a documented command, but its exact values are not a
promise. The session registry, the transcript layout (`subagents/`, `workflows/`, `*.meta.json`,
`journal.jsonl`) and the `<task-notification>` rows are **not documented** and can change in any release. Atalaya
reads them tolerantly (what it does not understand is ignored, or shown as `unknown`) and its contract tests
use invented files in the shape written by Claude Code 2.1.347, the version it was tried with.

## Security in one paragraph

Atalaya listens on `127.0.0.1` only and has no option to listen anywhere else. Every start draws a new
random key that you exchange once for an `HttpOnly`, `SameSite=Strict` cookie. Requests are checked for
`Host`, `Origin`, `Sec-Fetch-Site` and a CSRF token, there is no CORS, and the page is served with a
strict Content-Security-Policy and no external resources.

## Development

Requires Node 24 and npm 11.

```sh
npm run verify    # types, lint, tests, personal-data scan and secret scan
```

- `npm run scan` looks for personal data (user names, home paths, private words, real e-mails,
  session ids, keys) and fails if it finds any.
- `npm run scan:secrets` runs [gitleaks](https://github.com/gitleaks/gitleaks) when it is installed. It
  needs no sudo: download the release binary for your platform and put it in `~/.local/bin`. CI always
  runs it.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

## Measured (E2 and E3)

Real run, Claude Code 2.1.347, haiku, 5 terminals started together, one with 3 background subagents (`--only-under` a scratch folder). CPU of the watcher: 0.36 s of its own plus 1.68 s of the `claude agents` children over 218 s, about 0.9 % of one core (limit 5 %). Latency from the transcript timestamp to the flow event: a subagent shows up in 0.4 to 1.0 s and ends in its right state (done) 0.15 to 0.25 s after it finishes (limit 2 s).
