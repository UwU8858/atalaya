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
- **Guessing the start key.** It is 32 random bytes, works once, and only wrong attempts are limited (10 a minute), so
  spending the limit never locks the right key out.

What Atalaya does **not** try to resist (see the next section): anything that already runs as you.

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
- the session registry (`~/.claude/sessions/<pid>.json`) and the transcript layout under `~/.claude/projects/`;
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
