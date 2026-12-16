# Contributing to Atalaya

Thanks for looking. Atalaya is small on purpose: a local dashboard for your Claude Code terminals. Please keep changes small
and easy to review.

## Set up

You need **Node 24.11 or newer** (see `.node-version`) and npm. Windows is not supported (use WSL).

```sh
git clone https://github.com/UwU8858/atalaya.git
cd atalaya
npm ci --ignore-scripts
npm start -- --demo            # invented data, never touches Claude Code
```

## Before you open a pull request

```sh
npm run verify                 # types, lint, tests with a coverage minimum, personal-data scan, secret scan
npx playwright-core install chromium
npm run test:browser           # the page in a real browser, on the demo
npm run test:web-coverage      # the same, and how much of web/ the tests ran (a minimum, like the other coverage)
npm run check:pack             # the published package runs from node_modules
```

- Every bug fix comes with a test that fails without it.
- Browser tests use Playwright's own Chromium. To use another one, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its file
  (or `PLAYWRIGHT_BROWSERS_PATH` to a folder of browsers). On a machine missing system libraries, set `LD_LIBRARY_PATH`.
- `npm run scan:secrets` needs [gitleaks](https://github.com/gitleaks/gitleaks) (CI always runs it).
- Never put real data in a test, a picture or an example: no names, paths, e-mails, session ids or keys. `npm run scan` checks.
- Text on the page is English and Spanish. Both, always. Set text with `textContent`, never HTML.
- Dependencies: exact versions, at least 7 days old (`.npmrc`). Ask first before adding one.
- Pictures of the README come from `npm run docs:images`.

## Words

Use the same short words in the README and in the page: **terminal** (a Claude Code session), **agent** (a subagent or a
workflow agent), **flow** (the tree of what a terminal is doing) and **lanes of the day** (the timeline at the top). Keep
technical terms for `docs/`. The page explains these four with its "?" button; keep that text in step.

## Security

Atalaya runs on your machine and can answer prompts for your terminals, so changes near the server, the hooks or Compare get
extra care: read [SECURITY.md](SECURITY.md) and the [threat model](docs/threat-model.md) first. To report a vulnerability, use GitHub's private vulnerability reporting
on this repository, not a public issue.
