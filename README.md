# Atalaya

A small dashboard, running on your own computer, to watch your Claude Code terminals, answer the
ones that are waiting for you, and open a new one.

> Atalaya is an independent open source project. It is **not** an official Anthropic product and is
> not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

**Status: work in progress (v0.0.x).** The secure local server and the demo mode exist; watching real
terminals, the live flow map, answering and the final interface are still being built. A complete
README comes with the first release.

## Try the demo

```sh
npm ci --ignore-scripts
npm start -- --demo        # invented data, never touches Claude Code
```

The command prints a link. Open it in your browser: it carries a one-time start key after the `#`.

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
