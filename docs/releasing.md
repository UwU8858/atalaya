# Releasing

1. Work on a branch, update `CHANGELOG.md` and the version in `package.json`, and make `npm run verify` and
   `npm run check:pack` pass.
2. Merge to `main` with a fast-forward and wait for the CI there to be green (Linux, macOS, Windows message).
3. Tag it and push the tag: `git tag v0.2.1 && git push origin refs/tags/v0.2.1`, then create the GitHub release with the
   notes of the CHANGELOG (`gh release create v0.2.1 --notes-file ...`).

## npm

The package (`atalaya-cc`) is **not published yet**: publishing needs the npm account of the owner.
`.github/workflows/release.yml` is ready: when a tag `v*` is pushed it checks the tag matches `package.json`, runs
the checks of `npm run verify` (the secret scan as its own step, with the same pinned gitleaks action as CI) and
`npm run check:pack`, and runs `npm publish --provenance --access public`.

It only does that when the repository secret **`NPM_TOKEN`** exists (a granular npm token that can publish `atalaya-cc`).
Without the secret the job writes a warning and stops: a tag never fails because of it. To turn it on, the owner creates the
token on npmjs.com and saves it as a repository secret (Settings, Secrets and variables, Actions). Nobody should paste the
token anywhere else.
