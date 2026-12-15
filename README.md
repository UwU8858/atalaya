# Atalaya

A small dashboard, running on your own computer, to watch your Claude Code terminals, answer the
ones that are waiting for you, and open a new one.

![Atalaya in light theme: the lanes of the day, a card per terminal and the flow of the chosen one](docs/images/atalaya-light.png)

> Atalaya is an independent open source project. It is **not** an official Anthropic product and is
> not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

**Status: work in progress (v0.0.x).** The secure local server, the demo mode, the live terminal list,
the live flow tree (subagents and workflows), answering permissions, questions and plans, and opening
terminals exist, with the final interface: the lanes of your day, a card per terminal (answer what it asks right on
the card), the flow of the chosen terminal as a timeline, and a form to open a new one. English and Spanish (chosen from
your browser, with a selector), light and dark, keyboard and screen-reader friendly, desktop and phone.
A complete README comes with the first release.

## Screenshots

<p>
  <img src="docs/images/atalaya-dark.png" alt="Atalaya in dark theme on a desktop" width="62%">
  <img src="docs/images/atalaya-phone.png" alt="Atalaya in light theme on a phone" width="22%">
</p>

These screenshots come from the `--demo` mode: everything you see in them is invented.

## Compare: is that repository worth it?

![Compare, in the demo: one column per option, Claude alone first, with the rows lined up](docs/images/atalaya-compare.png)

If you use the [critical-thinking](https://github.com/UwU8858/critical-thinking-claude) plugin (0.3.0 or newer), it offers to
test a repository or skill it found against plain Claude. Atalaya shows that offer and the result:

- **A badge on the Compare button and a card** in the list: "Found a repository for this. See the difference? ≈ $4.20", with
  **Compare** and **Dismiss**.
- **Compare asks first.** A dialog shows the estimated cost, who will be tried and the safety-scan risk of each, and warns that
  code written by other people will run on this computer. Only its button starts anything.
  **This is the only thing in Atalaya that spends money.** It runs `python3 <plugin>/scripts/offer.py run <id> --yes` (no
  shell, one at a time, with a time limit) and follows `progress.json` live.
- **The result**: one column per option (Claude alone first, "Best here" only on a clear improvement, otherwise "Most passes" or nothing), with the rows lined up so you
  read from side to side: what it made (for a design task the page itself, for a code task the diff and a table of tests),
  how many tries worked, time and cost per try against Claude alone ("+23 % slower"), a verdict in plain words, the safety
  scan and the Adopt button. A sentence on top says honestly what the numbers can and cannot prove. A selector moves every
  column between tries ("try 2 of 5"). On a phone the columns swipe, with previous and next buttons.
- **Adopt** shows the lines to install it, to copy. **Atalaya never installs anything.**

```sh
npm start -- --ct-dir /path/to/critical-thinking-claude   # default: the plugin installed in ~/.claude/plugins
npm start -- --compare-budget-per-run 0.5                  # each run stops at $0.50 (default 0.25)
```

The cap is shown in the confirmation ("Each run stops at $0.25") and passed to the plugin as `--budget-per-run`, which
needs critical-thinking 0.3.1 or later. With an older plugin runs still work, without a cap, and the dialog says so.

The data is read from `$CT_JOURNAL_DIR` or `~/.critical-thinking`. Without the plugin the card says how to install it.
The pages the candidates made are shown in a frame with no scripts and no access to Atalaya: see "The Compare view" in
[SECURITY.md](SECURITY.md). In `--demo` there is one offer waiting and three finished comparisons (one of them small, with "Not enough evidence" and costs of a few thousandths of a dollar), all invented; "running"
the demo offer only pretends (it spends nothing and starts nothing).

## Try the demo

```sh
npm ci --ignore-scripts
npm start -- --demo        # invented data, never touches Claude Code
```

The command prints a link. Open it in your browser: it carries a one-time start key after the `#`. In the demo the
buttons show what they would do, but nothing is ever sent or opened.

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

Answering and opening depend on things Claude Code does not document either, all seen in 2.1.347:

- the hook's environment (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`, `CLAUDE_CODE_ENTRYPOINT`) and that hooks run through `/bin/sh -c`;
- that, when you answer in the terminal first, Claude Code **does not stop** the permission hook (it keeps running to its
  timeout). Atalaya notices because the terminal's state leaves "waiting for you" and lets the hook go by itself;
- the answers it prints: `allow` with `updatedInput` carrying `answers` for `AskUserQuestion`, `allow` with the same
  `updatedInput` for `ExitPlanMode`, and `deny` with a message to ask for changes to a plan;
- the output of `claude --bg` (`backgrounded · <id8> · <name>`) and the words "Workspace not trusted";
- that a terminal opened with `--bg` still reads the plugin and `$ATALAYA_STATE_DIR`.

## Answer your terminals from the dashboard

Answering needs the **Atalaya plugin**, which is just five hooks and does nothing when Atalaya is not running.
It does not edit your `settings.json`. Load it in the terminals you want to answer from:

```sh
claude --plugin-dir /path/to/atalaya/plugin     # `npm start` prints the exact line
```

- A permission, a question (`AskUserQuestion`) or a plan (`ExitPlanMode`) that a terminal asks shows up on the page. You
  answer on the page or in the terminal: **the first answer wins**, and a late one is turned away (409).
- The page can only allow **once**, deny (with a reason), answer the options a question brings, approve a plan or ask
  for changes. There is no "always allow", no permission mode and no auto mode, and approving a plan never changes the
  mode of the terminal.
- **With Atalaya off, the terminal is untouched.** Each hook first looks for a socket in `~/.local/state/atalaya/run/`
  (or `$ATALAYA_STATE_DIR`); if there is none it exits 0 in about 4 ms, prints nothing and writes nothing to stderr. It
  also fails open on a stale socket, a wrong token, unreadable input, a cut connection, or a Node older than 24.
  `ATALAYA_HOOKS=off` switches the hooks off for one terminal.
- The hooks talk to Atalaya over a Unix socket in a folder only you can enter (mode 700, socket and token file 600). The
  token is new at every start. Nothing the prompt or the tool input says leaves the terminal, except for the
  permission being asked (shown on the page, with secrets masked and the text cut to 2 KB). The three notices
  (`SessionStart`, `UserPromptSubmit`, `Stop`) and `SessionEnd` send only the session id and the name of the event.
- `--view-only` switches all of it off: no socket, no answering, no new terminals.

## Open a terminal

```sh
npm start -- --folder /some/projects --folder /other/place
```

Only inside the folders you list. The page sends an opaque folder id and, optionally, a relative sub-folder; Atalaya
resolves the **real** path and refuses `..`, a link that leaves the folder, absolute paths, and your home folder (it
will not even start with a folder that is or contains `$HOME`). It then runs `claude --bg -n <name> --permission-mode
default -- "Task: <task>"` with that folder as the working folder: no shell, the task is always the last argument, and the
new terminal is born in `default` mode. If Claude Code does not trust the folder yet, Atalaya says so and does not accept
the question for you: open that folder once with `claude`. The new terminal shows up in the list within seconds.

## Security in one paragraph

Atalaya listens on `127.0.0.1` only and has no option to listen anywhere else. Every start draws a new
random key that you exchange once for an `HttpOnly`, `SameSite=Strict` cookie. Requests are checked for
`Host`, `Origin`, `Sec-Fetch-Site` and a CSRF token, there is no CORS, and the page is served with a
strict Content-Security-Policy and no external resources. The key is never put on a command line: the browser
opens a private redirect file (use `--no-open` on a shared machine, or if the browser does not open under WSL).
See [SECURITY.md](SECURITY.md) for the threat model, the accepted risks and how to report a problem.

## Development

Requires Node 24 and npm 11.

```sh
npm run verify    # types, lint, tests, personal-data scan and secret scan
```

- `npm run check:pack` packs the project, unpacks the tarball inside a `node_modules` folder and runs the CLI and the
  hook client from there. It runs before every publish (`prepublishOnly`). If your npm configuration has
  `ignore-scripts=true`, `npm publish` skips the `prepack` build: publish with `npm publish --ignore-scripts=false`.
- `npm run scan` looks for personal data (user names, home paths, private words, real e-mails,
  session ids, keys) and fails if it finds any.
- `npm run scan:secrets` runs [gitleaks](https://github.com/gitleaks/gitleaks) when it is installed. It
  needs no sudo: download the release binary for your platform and put it in `~/.local/bin`. CI always
  runs it.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The page uses the Schibsted Grotesk font, served by Atalaya
itself, under the SIL Open Font License 1.1 ([web/fonts/OFL.txt](web/fonts/OFL.txt)).

## Measured (E2 and E3)

Real run, Claude Code 2.1.347, haiku, 5 terminals started together, one with 3 background subagents (`--only-under` a scratch folder). CPU of the watcher: 0.36 s of its own plus 1.68 s of the `claude agents` children over 218 s, about 0.9 % of one core (limit 5 %). Latency from the transcript timestamp to the flow event: a subagent shows up in 0.4 to 1.0 s and ends in its right state (done) 0.15 to 0.25 s after it finishes (limit 2 s).


## Measured (E4 and E5)

Real run, Claude Code 2.1.347, haiku, a plugin loaded with `--plugin-dir`, in scratch folders. Answering from the page
let a Bash command, a question (AskUserQuestion) and a plan run in an interactive terminal and a permission in a terminal
opened by Atalaya (`claude --bg`); the terminal's own dialog closed and Claude Code went on. When the terminal was answered
first, the wait closed within a second, the hook process was gone and the late answer from the page was a 409. With
Atalaya stopped (or killed, leaving a stale socket) the terminal showed no error. The guard of a hook with Atalaya off
takes about 4 ms. A folder that was never trusted was reported as such, and `..`, a link out and `$HOME` were refused.
