# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/) (while it is 0.x, a minor version may change things).

## Unreleased

From the fourth independent review (function, security, design, accessibility and code).

### Security
- **A question is answered by position, not by its words.** The page sends which option of which question was chosen (or
  the text you typed), and the server puts in the terminal's own words. Before, the page sent back the words it had been
  shown (cleaned, cut or masked), which could differ from what the terminal asked. Two questions with the same text can
  no longer be answered from the page.
- **A plan that was cut cannot be approved here**, only in its terminal (asking for changes still works); a plan with
  something hidden says so. The same rule as permissions: what you approve must be all on the screen.
- **A long request is read to its end before "Allow".** While the end of the text is out of sight, "Allow this once" is off
  and a line says why; scrolling to the end or "Show all of it" turns it on.
- **A connector's action is in the title**: "Wants to run "delete_rows" on the connector "crm"", not only the connector.
- More secrets are masked (tokens of GitLab, npm, Hugging Face, SendGrid and others, `Authorization` headers, passwords in
  URLs and in `curl -u`, `mysql -p`, `--password`), invisible characters used to hide text are removed everywhere a name
  is shown, and the cleaning stays fast on hostile input.
- **Only the real critical-thinking plugin runs**: its marketplace must have been added from
  `UwU8858/critical-thinking-claude`, not just carry that name.
- A file with thousands of `<link>` or `<img>` tags no longer stalls the Compare preview; a line longer than the reader's
  limit no longer makes it re-read; a sub-folder named `..something` is accepted and `..` still refused.

### Fixed
- A subagent's question stayed open after its terminal went on; a permission asked by a subagent is no longer closed when
  the main conversation stops.
- **Spanish stays Spanish**: what the server refuses is said in the language of the page (by its code), and the two lines
  the server writes about a waiting terminal are translated.
- A terminal that waits for you without the plugin said nothing useful; its card now says to answer in its terminal, why,
  and the command to attach.
- Long names, questions and options wrap on a phone instead of pushing the page sideways.
- `--only-under` with a folder that does not exist stops with a clear sentence instead of showing an empty page.
- The release workflow called `npm run verify`, whose secret scan needs a program its runner does not have: a tag could
  never publish. It now runs the same checks with the pinned gitleaks action of CI.

### Accessibility
- Keyboard focus is never dropped at the top of the page: after answering it is on "Sent", when an ask goes away it is on
  its card, when Compare closes it is on its button, and arrows that turn off hand focus to the other one.
- Messages are announced: the message place is always on the page (and has a button to close it), a refused comparison is
  said inside its dialog, and the summary and the banner are only rewritten when their words change.
- The lanes say their stretches in words (a tooltip, and text for a screen reader), differ in shape as well as colour, reach
  3:1 against their track in both themes, and the legend names every colour, on a phone too.
- One `main` landmark; "Skip to the terminals" goes to what is on screen; boxes that scroll can be scrolled with the
  keyboard; grey text and the edges of fields have more contrast; bigger targets for a finger.
- The reputation of a candidate is one named thing for a screen reader, and its name carries what was only a tooltip.

### Changed
- With more than 8 terminals the lanes show the ones that need you first, with "Show all N terminals".
- Dependabot waits 7 days before proposing a version, like `.npmrc`.

### Added
- Fast, seeded mass simulations as tests (thousands of commands, junk requests, texts and files), a test that every error
  code has words in both languages, and browser tests of reading, focus, announcements and phone widths.

## 0.2.1 - 2026-12-15

From the third independent review.

### Changed
- **The front page is only about terminals.** Offers (and their words: offer, reputation levels, prices) are no longer cards
  above the terminal list; they live behind the Compare button, whose badge counts the ones waiting for a yes. Compare opens
  on the offer waiting, not on a finished comparison.
- An offer without a task is named "Offer in demo-api · 3:30" (time only if made today), not a long date that looked like an error.
- README: the Compare section is one line with a link to `docs/compare.md`; Claude Code 2.1 or newer is stated (tested with
  2.1.347); `SECURITY.md` no longer says things twice.
- `engines` and the start guard say Node `>=24.11`, the lowest one CI runs.

### Fixed
- `atalaya` run from a checkout ran an old `dist/` left by `npm run build` or `npm run check:pack`; it now runs `src/` when it exists.
- `npm audit` no longer shows the minimatch advisory (the override was pinned to an affected version).
- The warning of `scripts/scan-secrets.mjs` pointed to the wrong document.

### Added
- A warning at start when Claude Code is not found, its version cannot be read, or it is older than the tested 2.1.347.
- Browser tests of answering (each kind of ask, every outcome), the "Open a terminal" form, the live connection (every event,
  reconnecting, a used link) and Compare when it cannot run. The web coverage minimum goes from 75 % to 85 % (it is about 93 %).
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` points the browser tests at a Chromium of your choice (CONTRIBUTING).

### Removed
- Code nothing used (`isId8`, `createEmptySource`, the offer cards of the list) and exports only used inside their own file.

## 0.2.0 - 2026-12-15

From the second independent review.

### Fixed
- **Compare with an offer that has no `task`.** The confirmation dialog said "Task: " with nothing after it, and the title
  line, the card and the picker showed "project · " or "project: ". An offer without a task is now named by its project and
  date, and the dialog says the project, date, number of candidates and estimated cost. Two offers that read the same get
  their date in the picker. The demo has one such offer.
- A terminal whose Node is missing or older than 24 was silently never answerable; its card now says "update Node".

### Added
- A "?" button explains the four words of the page (terminal, agent, flow, lanes of the day), in English and Spanish.
- A 10-second animation at the top of the README (an animated PNG made by `npm run docs:images`, no outside tools).
- FAQ in the README (cost, privacy, closing Atalaya with a terminal waiting); the Node requirement of the hooks, and a
  Troubleshooting entry for it.
- `docs/threat-model.md` (moved out of `SECURITY.md`, which now opens with five lines: how to report and the response time),
  `docs/releasing.md`, and a short explanation of what an "offer" is and who makes it.
- CI: Node 26 in the matrix, a Windows job that checks the command says it is not supported (use WSL), and
  `npm run test:web-coverage` (how much of `web/` the browser tests run, with a minimum).
- `.github/workflows/release.yml`: on a `v*` tag, `npm publish --provenance` when the secret `NPM_TOKEN` exists; without it
  the job only warns. The package is still not published.
- `bin/guard.js`: on Windows or on a Node older than 24 the command says so in a sentence instead of crashing.
- Tests: the decoy-plugin isolation test of the demo, the hook client's edges (oversized input, quiet server, deadline, a
  parent that left), the pure parts of the hook protocol, offers without a task (store, logic, browser), the guard note.

### Changed
- `web/compare.js` (629 lines) is split into the view and `web/lib/compare-{list,dialog,columns}.js`; `startServer` is split
  into small functions and the Compare set-up moved to `src/server/start-compare.ts`.
- The plugin manifest declares `network.hosts` empty (the hooks reach nothing outside the computer).
- Dependabot ignores a new major of TypeScript (typescript-eslint cannot resolve it yet) and of `@types/node` (which must
  follow the lowest Node the project promises).
- Branch coverage of the hook client went from 65 % to 85 %; the protocol is fully covered.

### Documented
- Removing an optional field from the plugin's files (like `task`) does not raise `schema_version`.
- `npx atalaya-cc` is out of the quick start until the package exists.

## 0.1.0 - 2026-12-15

First public release.

### Added
- **Reputation in Compare**: stars, last update, licence and a trust label (Official, Established, Emerging, Unknown,
  Stale) on the offer card, in the confirmation dialog and in each column head, in English and Spanish. It needs
  critical-thinking 0.4; older offers draw nothing. The fields are validated with limits. The demo shows them.
- Browser tests (Playwright, Chromium) on the demo: desktop, a 390 px phone, dark mode and Spanish. They run in CI.
- A coverage minimum in CI, and CI on Ubuntu (the lowest Node 24 and the newest) and macOS.
- `.claude-plugin/marketplace.json`: `/plugin marketplace add UwU8858/atalaya`, and a plugin icon.
- `CONTRIBUTING.md`, issue and pull request templates, Dependabot for npm and GitHub Actions, actions pinned by commit.
- `docs/` for the Compare view and for how Atalaya works; `README.es.md`; `npm run docs:images` makes the pictures.

### Changed
- `--demo` now uses **only invented data**: it ignores `CT_JOURNAL_DIR`, `CT_CLAUDE_BIN` and the plugin, and `--ct-dir` with
  `--demo` is an error. Before, with `CT_JOURNAL_DIR` set, the demo could read real data and "Run and spend" could run the
  real plugin.
- The scan for personal data keeps its private words only as SHA-256 hashes, never in clear.
- The page code is split by view (`web/lib/`) and checked by TypeScript (`// @ts-check` and JSDoc) in `npm run typecheck`.
- `engines` is `node >=24`. The README is shorter; the details moved to `docs/`.

### Fixed
- A failed start (for example, the port is taken) no longer leaves the demo's temporary folder behind.
- Tests remove their temporary folders.
- **The hook client never started when its path went through a link** (found on macOS, where `/tmp` and `/var` are links; it also affects a linked plugin folder): the terminal was silently never asked. It now compares real paths. The command does the same.
- On macOS, a terminal's process was always taken for dead (there is no `/proc`); the system is now asked.
- On macOS, new transcript folders are found by a quicker safety rescan, and a spurious event for the watched folder itself is ignored.

### Not supported
- Windows: Atalaya uses Unix sockets and `/bin/sh`. Use WSL.

## 0.0.1

Internal, not released.
