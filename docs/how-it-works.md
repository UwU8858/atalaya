# How Atalaya works

Atalaya keeps what it reads in memory: nothing your terminals say is written to disk, and it talks to nothing outside your
computer. The only files it writes are its own small ones: the hooks' socket and its key in its state folder, a one-line
note there when a terminal's Node is too old, and short-lived files in the temporary folder (the page that opens the
browser, a scratch folder), removed when it stops.

## What it watches

- `claude agents --json --all`, the official list of terminals, asked rarely: at start, when Claude Code's own files show
  something that matters, when a process ends, and once a minute;
- `~/.claude/sessions/<pid>.json`, only as an immediate hint between two questions;
- the transcripts under `~/.claude/projects/` of the **live** terminals only, reading just the new lines, to draw the
  flow of agents and workflows.

**What this depends on.** `claude agents --json` is a documented command, but its exact values are not a promise. The session
files, the transcript layout (`subagents/`, `workflows/`, `*.meta.json`, `journal.jsonl`) and the `<task-notification>` rows
are **not documented** and can change in any release. Atalaya reads them tolerantly (what it does not understand is
ignored, or shown as `unknown`) and its tests use invented files in the shape written by Claude Code 2.1.347, the version
it was tried with.

## Answering from the dashboard

Answering needs the **Atalaya plugin**: five small hooks that do nothing when Atalaya is not running. It does not edit
your `settings.json`.

- A permission, a question or a plan that a terminal asks shows up on the page. You answer on the page or in the terminal:
  **the first answer wins**, and a late one is turned away.
- The page can only allow **once**, deny (with a reason), answer the options a question brings, approve a plan or ask for
  changes. There is no "always allow", no permission mode and no auto mode.
- **With Atalaya off, the terminal is untouched.** Each hook first looks for a socket in `~/.local/state/atalaya/run/` (or
  `$ATALAYA_STATE_DIR`); if there is none it exits in about 4 ms, prints nothing and writes nothing to stderr. It also
  fails open on a stale socket, a wrong token, unreadable input, a cut connection, or a Node older than 24.
  `ATALAYA_HOOKS=off` switches the hooks off for one terminal.
- **A Node that is too old is said, not hidden.** When Atalaya is running but a terminal's Node is missing or older than 24, the
  hook still prints nothing, but it leaves a one-line note in Atalaya's own state folder (`run/needs-node.<session id>`, mode 600,
  holding only the Node version). Atalaya reads it (bounded, cleaned) and the terminal's card says "this terminal cannot be
  answered from here: update Node". The next hook that runs with a good Node removes the note.
- The hooks talk to Atalaya over a Unix socket in a folder only you can enter (mode 700, socket and token file 600). The
  token is new at every start. Nothing the prompt or the tool input says leaves the terminal, except the permission being
  asked (shown on the page, secrets masked, text cut to 2 KB).
- `--view-only` switches all of it off: no socket, no answering, no new terminals.

Answering and opening depend on things Claude Code does not document either, all seen in 2.1.347: the hook's environment
(`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`, `CLAUDE_CODE_ENTRYPOINT`) and that hooks run through `/bin/sh -c`; that when you
answer in the terminal first, Claude Code does **not** stop the permission hook (Atalaya notices the terminal left
"waiting for you" and lets the hook go); the answers it prints; the output of `claude --bg`; and that a terminal opened
with `--bg` still reads the plugin.

## Opening a terminal

```sh
npm start -- --folder /some/projects --folder /other/place
```

Only inside the folders you list. The page sends an opaque folder id and, optionally, a relative sub-folder; Atalaya resolves
the **real** path and refuses `..`, a link that leaves the folder, absolute paths and your home folder (it will not even
start with a folder that is or contains `$HOME`). It then runs `claude --bg -n <name> --permission-mode default -- "Task: <task>"`
in that folder: no shell, the task is always the last argument, and the new terminal is born in `default` mode. If Claude Code
does not trust the folder yet, Atalaya says so: open that folder once with `claude`.

## Measured

Real runs, Claude Code 2.1.347, haiku, in scratch folders.

- **Watching** (5 terminals started together, one with 3 background agents): CPU of the watcher about 0.9 % of one core over
  218 s (limit 5 %). From the transcript timestamp to the flow event, an agent shows up in 0.4 to 1.0 s and ends in its right
  state 0.15 to 0.25 s after it finishes (limit 2 s).
- **Answering**: from the page, a Bash command, a question and a plan ran in an interactive terminal, and a permission in a
  terminal opened by Atalaya. When the terminal was answered first, the wait closed within a second, the hook process was
  gone and the late answer from the page was turned away. With Atalaya stopped (or killed, leaving a stale socket) the
  terminal showed no error. A folder that was never trusted was reported as such; `..`, a link out and `$HOME` were refused.
