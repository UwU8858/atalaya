# Atalaya

[![CI](https://github.com/UwU8858/atalaya/actions/workflows/ci.yml/badge.svg)](https://github.com/UwU8858/atalaya/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![version](https://img.shields.io/github/v/release/UwU8858/atalaya?label=version)](CHANGELOG.md)
[![node](https://img.shields.io/badge/node-%E2%89%A5%2024-339933.svg)](package.json)

**English** · [Español](README.es.md)

A small dashboard, running on your own computer, to watch your Claude Code terminals, answer the ones that are waiting for
you, and open a new one. Nothing leaves your machine.

![Atalaya in light theme: the lanes of the day, a card per terminal and the flow of the chosen one](docs/images/atalaya-light.png)

> Atalaya is an independent open source project. It is **not** an official Anthropic product and is not affiliated with or
> endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

## Quick start

**Requires Node 24 or newer** (`node --version`). macOS and Linux; on Windows use WSL.

```sh
git clone https://github.com/UwU8858/atalaya.git && cd atalaya && npm ci --ignore-scripts && npm start -- --demo
```

or, without cloning:

```sh
npx atalaya-cc --demo
```

It prints a link: open it. The demo shows invented terminals and never touches Claude Code; its buttons only say what they
would do. (The npm package is being prepared: until it is published, use the first command.)

## Watch your own terminals

```sh
npm start                              # every Claude Code terminal of this computer
npm start -- --only-under /some/folder # only the ones started under that folder
```

You get **the lanes of your day** (what each terminal did and when), **a card per terminal**, and **the flow** of the chosen one:
its agents and workflows as a timeline. English and Spanish, light and dark, keyboard and screen-reader friendly, desktop and
phone.

<p>
  <img src="docs/images/atalaya-dark.png" alt="Atalaya in dark theme on a desktop" width="62%">
  <img src="docs/images/atalaya-phone.png" alt="Atalaya in light theme on a phone" width="22%">
</p>

## Answer your terminals from the dashboard

Load the Atalaya plugin (five small hooks) in the terminals you want to answer from:

```
/plugin marketplace add UwU8858/atalaya
/plugin install atalaya --marketplace UwU8858/atalaya
```

or, for one terminal, `claude --plugin-dir /path/to/atalaya/plugin` (`npm start` prints the exact line). A permission, a
question or a plan that a terminal asks then shows up on its card. Answer there or in the terminal: **the first answer wins**.
With Atalaya off, the terminal is untouched. See [how it works](docs/how-it-works.md).

## Open a terminal

```sh
npm start -- --folder /some/projects
```

Only inside the folders you list, never your home folder. The new terminal starts in `default` permission mode.

## Compare: is that repository worth it?

An **offer** is a proposal that the [critical-thinking](https://github.com/UwU8858/critical-thinking-claude) plugin writes
while you work (not you, not Atalaya): "I found a repository or skill; want me to test it against plain Claude?". If you use
that plugin, it can offer to test a
repository or skill it found against plain Claude. Atalaya shows the offer, asks before anything runs (**the only thing that
spends money**), and shows one column per option with how much each repository can be trusted:
`Established · ★ 1.2k · updated 2 weeks ago · MIT`. Atalaya never installs anything. [Read more](docs/compare.md).

![Compare: one column per option, Claude alone first](docs/images/atalaya-compare.png)

## Security in one paragraph

Atalaya listens on `127.0.0.1` only, with no option to listen elsewhere. Every start draws a new random key that you exchange
once for an `HttpOnly`, `SameSite=Strict` cookie; requests are checked for `Host`, `Origin` and a CSRF token; the page has a
strict Content-Security-Policy and no external resources. The key is never put on a command line. See
[SECURITY.md](SECURITY.md) for the threat model and how to report a problem.

## Troubleshooting

- **The browser does not open (WSL, a shared machine).** Start with `--no-open` and paste the printed link into your browser.
- **"This link was already used" or a second tab shows nothing.** The link works once, for the tab that used it. Stop
  Atalaya (Ctrl+C) and start it again for a new link.
- **A new terminal says "Workspace not trusted".** Open that folder once with `claude` and accept the prompt.
- **The port is taken.** Use `--port <another>`.
- **Windows.** Not supported: Atalaya uses Unix sockets and `/bin/sh`. Use WSL.
- **Nothing shows up.** Check `claude --version` works in the same shell, and try `--demo` first.

## Development

```sh
npm run verify          # types, lint, tests with a coverage minimum, personal-data scan, secret scan
npm run test:browser    # the page in a real Chromium (npx playwright-core install chromium)
npm run check:pack      # the package runs from node_modules
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [CHANGELOG](CHANGELOG.md).

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The page uses the Schibsted Grotesk font, served by Atalaya itself,
under the SIL Open Font License 1.1 ([web/fonts/OFL.txt](web/fonts/OFL.txt)).
