# Contributing

## Reporting bugs & requesting features

- **Found a bug?** Open an issue using the [Bug report](.github/ISSUE_TEMPLATE/bug_report.yml) template. Include the command you ran, the spec (or a minimal excerpt), and your Node.js/tool version.
- **Have an idea?** Open an issue using the [Feature request](.github/ISSUE_TEMPLATE/feature_request.yml) template describing the problem before proposing a solution.
- Search existing issues first to avoid duplicates.

## Development environment

[devenv](https://devenv.sh/getting-started/) provides Node, pnpm and the other tools. [direnv](https://direnv.net/) is optional and loads the environment when you enter the folder.

```bash
git clone https://github.com/brpaz/bruno-openapi-sync.git
cd bruno-openapi-sync
direnv allow # or: devenv shell
```

Without devenv, install Node.js ≥ 22, [pnpm](https://pnpm.io/), [Task](https://taskfile.dev/), [gitleaks](https://github.com/gitleaks/gitleaks), [actionlint](https://github.com/rhysd/actionlint) and [zizmor](https://docs.zizmor.sh/), then run `pnpm install`.

### Development loop

| Command         | Does                                        |
| --------------- | ------------------------------------------- |
| `task test`     | Runs the tests, with coverage in `reports/` |
| `task lint`     | Checks linting, formatting and types        |
| `task lint:fix` | Fixes linting and formatting                |
| `task build`    | Builds the package into `dist/`             |
| `task ci`       | Runs the checks of the CI workflow          |

Tests live in `test/`, fixture OpenAPI specs in `test/fixtures/specs/`. The whole tool is exercised through one library seam — `sync()` in `src/index.ts` — which the CLI and every test call directly.

### Git hooks

[Lefthook](https://lefthook.dev/) runs:

- **pre-commit** — ESLint, Prettier, gitleaks, and actionlint and zizmor on changed workflows
- **commit-msg** — commitlint, enforcing [Conventional Commits](https://www.conventionalcommits.org/)
- **pre-push** — the tests

## Submitting changes

### Commit messages

Use Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, etc.) — commitlint rejects anything else. Mark a breaking change with `!` or a `BREAKING CHANGE:` footer. Release notes are generated from these messages; `[skip changelog]` leaves a commit out.

### Pull requests

- Pull requests are squash merged, so the title must be a Conventional Commit.
- Keep PRs focused on one change; split unrelated work into separate PRs.
- Make sure `pnpm test`, `pnpm typecheck`, and `pnpm lint` pass before opening.
- For a change to the field-ownership model (generated/seeded/user-owned) or other lasting design decisions, add an ADR under `docs/adr/` — see [`CONTEXT.md`](./CONTEXT.md) for the existing rationale.

## Releases

A push to `main` updates the draft release. Publishing the draft publishes to npm from the release tag and updates the changelog.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).
