# CIStamp

CIStamp is a tiny receipt printer for local CI work. It runs the commands you
would otherwise summarize as “tests pass”, captures versions, git state,
lockfile hashes, exit codes, and redacted logs, then emits portable JSON and
Markdown evidence you can paste into a PR, release, or agent handoff.

It is deliberately boring: no dashboard, no telemetry, no accounts, no network
calls in the V1 runtime path. Just a crisp little stamp for the work you ran.

## Install

CIStamp is not currently published on npm. Before using npm installation
commands, verify that a release is available and matches the repository version:

```sh
npm view cistamp version
npm view cistamp@0.1.0 version
```

Both commands must succeed and report the expected version before using `npx`
or installing globally. If the registry returns `E404` or the version differs,
the published CLI is not available for this version; use a source checkout
instead:

```sh
git clone https://github.com/rogerchappel/cistamp.git
cd cistamp
npm ci
npm run build
node dist/src/cli.js --help
```

You can also create and install a local package tarball without publishing it:

```sh
npm pack
npm install --global ./cistamp-0.1.0.tgz
cistamp --help
```

Once registry verification succeeds, the published CLI can be installed globally:

```sh
npm install --global cistamp@0.1.0
cistamp --help
```

Or run that verified version without a global install:

```sh
npx --yes cistamp@0.1.0 run -- npm test
```

## Quick start

From the source checkout built above:

```sh
npm run build
node dist/src/cli.js run -- npm test -- npm run build
node dist/src/cli.js render .cistamp/latest.json --out verification.md
```

`cistamp run` writes `.cistamp/latest.json` by default. `cistamp render` turns
that JSON into a Markdown receipt.

Options that take values reject a following option token, so a missing output,
hash, mode, or byte-limit value fails before commands run or files are written.

## Examples

Run the checked-in fixture and render evidence:

```sh
node dist/src/cli.js run \
  --out .cistamp/example.json \
  --markdown .cistamp/example.md \
  --hash examples/fixtures/pass.mjs \
  -- node examples/fixtures/pass.mjs

node dist/src/cli.js render .cistamp/example.json --out .cistamp/example-rendered.md
```

For a reproducible demo that builds the CLI, runs the passing fixture, renders
the receipt, and checks the expected output files:

```sh
bash demo/run-receipt-demo.sh
```

The companion walkthrough is
[docs/tutorials/pr-verification-receipt.md](docs/tutorials/pr-verification-receipt.md).
Recording outlines and short promotion hooks are in
[docs/promo/pr-receipt-video-brief.md](docs/promo/pr-receipt-video-brief.md) and
[docs/promo/receipt-demo-brief.md](docs/promo/receipt-demo-brief.md).

Run multiple commands by separating each command with `--`:

```sh
node dist/src/cli.js run -- npm test -- npm run build -- npm run smoke
```

To pass a literal `--` (and any following arguments) to a child command, write
`---`. A bare `--` continues to start the next command:

```sh
node dist/src/cli.js run -- node script.mjs --- --child-option -- npm test
```

Here the first child receives `script.mjs`, `--`, and `--child-option`; CIStamp
then runs `npm test` as the second command in the same receipt.

Use CIStamp as a non-blocking evidence collector:

```sh
node dist/src/cli.js run --fail-on never -- node examples/fixtures/fail.mjs
```

## Library API

The exported `runReceipt(commands, options)` resolves relative `options.out` and
`options.markdownOut` paths from `options.cwd`. Absolute output paths are used
unchanged. Hash paths, command execution, output placement, and collision checks
therefore share the same working-directory base.

## What gets recorded

- CLI version and receipt schema version
- Node/npm/git versions when available
- git branch, commit, dirty state, and origin URL when available
- default hashes for package and lock files
- caller-provided hashes via repeatable relative or absolute `--hash <path>` options; each normalized
  path appears once, even when it overlaps a default or is requested repeatedly.
  Explicit paths are required, readable regular files; invalid paths fail the run
  without writing a receipt, while absent default package-manager files are skipped
- command, arguments, start/finish time, duration, exit code, signal, stdout, and stderr
- redaction status and replacement count

## Safety model

- Redaction is enabled by default for common token, password, private-key, and credential patterns.
- Disable redaction only when you really mean it: `--no-redact`.
- Runtime is local-first and offline by default.
- Hidden writes are limited to `.cistamp/latest.json` unless you pass `--out` or `--markdown`.
- JSON and Markdown outputs must be distinct from every explicit `--hash` input; collisions fail before commands run or files are written.
- CIStamp records evidence; it does not prove a machine was uncompromised.

## Limitations

- Command execution is local and sequential.
- Logs are bounded to 64,000 UTF-8 bytes per stream by default. When truncation
  occurs, the byte limit includes the `[cistamp: log truncated]` marker; the
  retained tail always begins at a complete Unicode code point. For limits too
  small to hold the marker, only the valid UTF-8 tail is retained.
- Redaction catches obvious secrets, not every possible secret format.
- Receipts include absolute working directories; review before publishing if path privacy matters.

## Verify

```sh
npm run check
npm test
npm run build
npm run smoke
bash scripts/validate.sh
```

## Contributing

Small, reviewable changes are best. Please include tests or a smoke receipt for
behavior changes, and keep the V1 path offline and deterministic.

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and the
[PRD](docs/PRD.md) for more context.

## Development

Use Node.js 20, 22, or 24, matching the versions tested in CI. Run the same checks locally before opening a PR:

```sh
npm run build
npm run check
npm test
npm run smoke
npm run package:smoke
npm run release:check
```

## Publishing a release

The package is currently unpublished. Maintainers publish by pushing a
`v*.*.*` tag. To make the post-release install commands above available, first
add a trusted publisher for `cistamp` in the npm package settings with these
values:

- provider: GitHub Actions
- organization or user: `rogerchappel`
- repository: `cistamp`
- workflow filename: `release.yml`
- environment: leave blank

The release workflow uses GitHub's short-lived OIDC identity; it does not need
an `NPM_TOKEN` secret. It runs `npm run release:check`, packs one tarball,
publishes that exact tarball publicly with provenance, and only then creates a
GitHub release containing the same artifact. The tag must match the version in
`package.json` (for example, version `0.1.0` uses tag `v0.1.0`).

Pull requests that change release inputs or workflows run the release dry run.
It uses the same Node 24 and pinned npm 11.5.1 prerequisites as the publishing
workflow, then performs the readiness and release checks without publishing.

## License

MIT
