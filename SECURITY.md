# Security

Atalaya is a local dashboard that can **answer** the permission prompts of your Claude Code terminals and **open** new
ones. That makes it a sensitive tool: a mistake in it is a mistake in what your terminals are allowed to run. This page
says what it defends against, what it knowingly does not, and how to tell us about a problem.

## Threat model, in short

What Atalaya is built to resist:

- **A web page in your browser** (another site, or DNS rebinding) trying to read the dashboard or answer for you. Defences:
  it listens on `127.0.0.1` only (there is no option to listen elsewhere); the remote address must be loopback; the
  `Host` must be exactly `localhost:<port>`; every change needs the exact `Origin`, `Sec-Fetch-Site` same-origin and a JSON
  body; there is no CORS; the page is served with a strict Content-Security-Policy and Trusted Types and loads nothing
  from outside.
- **Another program or page on `localhost`, on another port.** Browsers send cookies to every port of `localhost`, so the
  session cookie alone proves nothing. Every `/api` route (reads and the event stream too) also needs a **CSRF token**
  that is handed out only in the answer of the key exchange and kept in the page's `sessionStorage`.
- **Another user of the same machine.** The start key is never put on a command line (the browser opens a private
  redirect file, mode 600 in a folder 700, removed on exit). The channel the hooks use is a Unix socket in a folder only
  you can enter (700, socket and token file 600, token new at every start).
- **Paths and spellings that confuse a rule.** The rules never read the raw URL: only plain paths are accepted
  (anything with `%`, `;`, `//` or `..` is a 400) and a route that was not explicitly marked public needs a session.
- **Text that tries to make you approve something you cannot see.** Everything shown from a terminal is cleaned of
  control and invisible characters, and secrets are masked. When anything was masked or cut, the page does **not** offer
  "Allow" (you can still deny); it says to answer in the terminal.
- **Other people's code and pages (the Compare view).** A comparison runs a skill or plugin that somebody else wrote and
  stores what it produced: diffs, and web pages. Defences are listed in "The Compare view" below.
- **Guessing the start key.** It is 32 random bytes, works once, and only wrong attempts are limited (10 a minute), so
  spending the limit never locks the right key out.

What Atalaya does **not** try to resist (see the next section): anything that already runs as you.

## The Compare view and the one action that spends money

**The demo never spends.** With `--demo`, `CT_JOURNAL_DIR`, `CT_CLAUDE_BIN` and `--ct-dir` are ignored (`--ct-dir` together with `--demo` is an error): the demo reads only invented data from a private temporary folder, and running its offer only pretends. A test covers it. The reputation of each repository (stars, date, licence, trust) is read from the same untrusted files and checked against limits (stars from 0 to 10 million, real dates, an SPDX-like licence, one of five trust levels); a value that does not fit is dropped.

The Compare view reads the files of the [critical-thinking](https://github.com/UwU8858/critical-thinking-claude) plugin
(`offers.jsonl`, `progress.json`, `results.json`, the diffs and the pages), by default in `~/.critical-thinking` (or
`$CT_JOURNAL_DIR`). Those files are **data from a program we do not control**, and the pages are **made by code that Claude
ran from somebody else's repository**. So:

- **The only action that spends money** is `POST /api/compare/<id>/run`. It goes through every check of any change (exact
  `Origin`, `Sec-Fetch-Site`, JSON, session cookie, CSRF token, a rate limit) and its body must be `{"confirm": true}`. The page
  only sends it from a confirmation dialog that shows the estimated cost, who is tried, the scan risk of each and the warning
  that code written by other people will run on this computer. The server runs exactly
  `python3 <ct-dir>/scripts/offer.py run <id> --yes`, with an argument list and no shell, the id checked against
  `^\d{8}-\d{6}-[0-9a-f]{6}$` and against the offers that exist and wait for a yes, **one run at a time** (a second request is
  refused), a deadline of 30 minutes after which the whole process group is killed, and the same allow-listed environment as the
  rest of Atalaya (plus `CT_JOURNAL_DIR`, and `CT_CLAUDE_BIN` only if you set it). `<ct-dir>` is `--ct-dir`, else the plugin Claude
  Code installed; if there is none, nothing runs and the card explains how to install it. With `--view-only` it is off.
  `POST /api/compare/<id>/dismiss` runs `offer.py dismiss <id>` (it writes one line to the plugin's log, no money).
- **Atalaya never installs anything.** "Adopt" only shows lines to copy.
- **Every path that comes from those files** (`results_path`, `progress_path`, `diff_path`, an artifact path) is resolved with
  `realpath`, and refused if it is absolute, starts with `~`, has `..`, a backslash or any character outside letters, digits and
  `. _ ~ - /`, passes through a symbolic link (every component is checked with `lstat`) or ends up outside the data folder or,
  for a file of a run, outside that run's results folder. Only files under `artifacts/` with an allow-listed extension (html,
  css, svg, png, jpg, webp, gif) and at most 1 MB are ever served; `results.json`, diffs and trials are not.
- **The pages are served like everything else**: `GET /api/compare/<id>/file/<path>` needs the session cookie and the CSRF
  token. A frame cannot set a header, so for this one route a **read-only token** may travel in the `csrf` query parameter: it is
  derived (HMAC) from the session token and the offer id, is handed out in the answer of `/result`, and works only on this route
  and only for that offer. The session token itself is not accepted in an address there, so a leaked frame address cannot
  authorize `/run` or read anything else. Nothing is public. It answers with `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` and its own CSP,
  `default-src 'none'; style-src 'unsafe-inline' 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox`. The page puts each one in an
  `<iframe sandbox="">`: no scripts, no forms, no top navigation, no access to the Atalaya page, and an opaque origin, so
  it sends no cookie and cannot ask the Atalaya API for anything. Nothing it contains can load from the internet (the CSP).
  A linked stylesheet or picture next to the page is pasted into it by the server (only plain relative links to other
  artifacts of the same run), because a sandboxed frame could not fetch it.
- **Every read of those files is bounded and only of regular files.** One function opens the path with
  `O_NOFOLLOW|O_NONBLOCK`, checks on the open descriptor that it is a regular file (a named pipe reports size 0 and used to
  freeze Atalaya; a link swapped in after the check is refused) and reads at most the limit. A diff over its limit is cut and
  marked as truncated; a huge file never gets into memory.
- **Pasting pictures and styles is bounded**: the size and the budget are checked before reading, a path is read once per
  request, and only the first 200 `<link>` and 200 `<img>` of a page are pasted (a page of 40,000 pictures used to block the
  server for seconds).
- **Adopt lines are built only from plain names**: the GitHub owner must match `^[A-Za-z0-9][A-Za-z0-9-]{0,38}$`; repository
  and plugin names never start with `.` or `-` (so never `.` or `..`). Otherwise no command is shown, only a notice that a safe
  command could not be built.
- **Only the expected plugin runs.** Atalaya uses an installed `critical-thinking` only from the marketplace
  `critical-thinking-claude` (UwU8858/critical-thinking-claude); one from another marketplace is not run and a message on the
  terminal says so (`--ct-dir` explicit still works). Versions are compared as numbers (0.10.0 is newer than 0.9.0).
- **Everything shown is text.** Diffs, names, tasks and errors are cleaned (control and invisible characters removed, secrets
  masked, length capped) and set with `textContent`, never as HTML.
- **A file of a newer `schema_version`** than Atalaya knows (1) is refused and reported, a broken one is skipped.

What is **not** defended: the code of a candidate really runs, with your user's rights, inside a temporary copy of a test
project (that is what the plugin does, after its own safety scan, which is not a guarantee). The estimate is a guess and the
real cost can be higher; the plugin sets a budget of twice the estimate and refuses to start above it. Run comparisons only for
repositories you would be willing to try.

## Accepted risks

- **A program running as your user can do what you can.** It can read the memory of Atalaya, read the token file of the
  hook channel, talk to the socket or drive your browser. Atalaya does not defend against malware on your own account.
- **The start key is visible for a moment** in the terminal that printed the link (and its scrollback), and, through the
  redirect file, to anything that can read your temporary folder as you. It works once. Use `--no-open` on a machine you
  share, and open the printed link yourself.
- **On WSL** the link is opened with `wslview` on a redirect file that lives in the Linux temporary folder, which the
  Windows browser reads through `\\wsl.localhost\...`. That path depends on `wslview` and on your Windows browser; if the
  page does not open, use `--no-open` and paste the link. Windows programs of your own Windows user can also reach
  `localhost` ports forwarded from WSL. This path has not been tested on every setup.
- **The CSRF token lives in `sessionStorage`**, so a script injected into the Atalaya page would read it. The strict CSP
  (`script-src 'self'`, Trusted Types, no inline code) is what prevents that.
- **Secret masking is a list of known shapes**, not a guarantee. A secret of an unknown shape can be shown on the page
  (which only you can open) and is never stored. The same masking can hide part of a command: that is why a masked or
  cut permission can only be denied from the page.
- **Plans are not gated** that way: approving a plan runs nothing by itself (each tool it uses asks again), so a long
  plan can be approved from the page.
- **Any terminal that loads the plugin can raise a question** on the page. They all belong to you. Atalaya limits how many
  are open at once (50, 10 per terminal), but it does not tell your own terminals apart from each other beyond their id.
- **Opening terminals** is off unless you pass `--folder`, only works inside those folders, never takes your home
  folder, and always starts the new terminal in `default` permission mode. You are trusting the task text you type.
- **Accepted risk: a manipulated agent running as you.** If an agent is tricked by prompt injection, it runs with your
  user's rights, so it can read the hook token, invent events or try to approve its own requests. Atalaya cannot fully
  prevent that: anything that runs as you can read your files. It limits the damage: the panel only answers a request
  that a live hook made, only once, and shows it on screen. Run agents you do not trust in a separate user or container.

## What depends on parts of Claude Code that are not documented

Atalaya works with Claude Code 2.1.347 (the version it was tried with). These are not promises of Claude Code and can
change in any release; Atalaya reads them tolerantly and fails open (your terminals keep working as if it were not there):

- the values of `claude agents --json --all` (the command is documented, its exact output is not);
- the session files (`~/.claude/sessions/<pid>.json`) and the transcript layout under `~/.claude/projects/`;
- the `PermissionRequest` hook: the environment it gets (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`, `CLAUDE_CODE_ENTRYPOINT`),
  that it runs through `/bin/sh -c`, the answers it accepts (`allow` with `updatedInput`, `deny` with a message), and that
  Claude Code does **not** stop the hook when you answer in the terminal first;
- the output of `claude --bg` and the words "Workspace not trusted";
- that a terminal opened with `--bg` still reads the plugin.

If any of this changes, the usual result is that Atalaya shows less or stops answering, not that it answers wrongly: the
hook client prints nothing unless the answer came from you on the page.

## Reporting a problem

Please use **GitHub Security Advisories** of the project's repository ("Security" tab, "Report a vulnerability"), not a
public issue and not e-mail. Say what you did, what you expected and what happened; a small script is the best proof.
Please do not include real data from your terminals. We will answer in the advisory.

Only the latest release is supported.
