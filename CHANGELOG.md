# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/) (while it is 0.x, a minor version may change things).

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
