# AGENTS.md

CLI and library that syncs an OpenAPI spec into a Bruno collection. TypeScript, pnpm.

## Commands

Run inside the devenv shell: `devenv shell -- <command>`. `task --list` shows all tasks.

- `task build`: build
- `task lint` / `task lint:fix`: lint, format and type checks
- `task test`: Vitest

Before finishing a change, run `task ci`.

## Conventions

- Tests live in `test/`, fixture specs in `test/fixtures/specs/`.
- Do not relax `tsconfig.json` or ESLint rules to pass a check.

## Boundaries

- Commits and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
- Renovate updates dependency versions. Do not bump them unless asked.
- Never commit secrets or `.env` files with real values.
- CI publishes on release. Do not run `pnpm publish`.

## Docs

- [Contributing](CONTRIBUTING.md): setup, workflow, releases
- [Domain context](CONTEXT.md)
- [Architecture decisions](docs/adr/): record significant decisions here
