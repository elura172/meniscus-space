# AGENTS.md — meniscus.space Monorepo

Monorepo for the three Cloudflare Worker sites comprising **meniscus.space**:

- `meniscus-home/` → `https://meniscus.space`
- `meniscus-landing/` → `https://air.meniscus.space`
- `meniscus-dev/` → `https://dev.meniscus.space`

## Runtime

Node.js **22 LTS** (pinned in `.nvmrc`, `engines.node >= 22.12.0`).

## Local Setup

Install the root static-analysis toolchain (Biome, TypeScript, `@cloudflare/workers-types`, and Lefthook `pre-commit` hooks via `prepare`) at the repository root, and install each site's independent dependencies from its own lockfile:

```bash
npm install
npm --prefix meniscus-home ci
npm --prefix meniscus-landing ci
npm --prefix meniscus-dev ci
```

## Root Static Checks

Run from the repository root:

```bash
npm run lint          # Biome lint across all three sites
npm run format:check  # Biome format verification across all three sites
npm run typecheck     # tsc --noEmit across meniscus-home, meniscus-landing, and meniscus-dev
npm run check         # runs lint, format:check, typecheck, and per-site syntax checks
```

Lefthook runs Biome on staged files and TypeScript typechecking for modified packages automatically on `pre-commit`.

## Per-Site Verification (matches `.github/workflows/ci.yml`)

Run inside each site directory (`meniscus-home`, `meniscus-landing`, `meniscus-dev`):

```bash
npm ci
npm run check   # node --check across all active .js/.mjs files
npm test        # node --test tests/*.test.mjs
npm run build   # cf build
```

## Deployment

Each site deploys to Cloudflare Workers via `cf` (`npm run deploy` builds fresh before running `cf deploy --prebuilt --mode production`).

- Preserve the independent `package-lock.json` files in `meniscus-home/`, `meniscus-landing/`, and `meniscus-dev/`.
- Never commit `.dev.vars`, `.local/`, `qa/`, or `.DS_Store`.
- Do not overwrite Cloudflare Worker secrets unless intentionally updating them with `npm run deploy:secrets`.
