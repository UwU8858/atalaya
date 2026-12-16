# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/) (while it is 0.x, a minor version may change things).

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
