# AGENTS.md — meniscus.space Monorepo

Monorepo for the three Cloudflare Worker sites comprising **meniscus.space**:

- `meniscus-home/` → `https://meniscus.space`
- `meniscus-landing/` → `https://air.meniscus.space`
- `meniscus-dev/` → `https://dev.meniscus.space`

## Runtime

Node.js **22 LTS** (pinned in `.nvmrc`, `engines.node >= 22.12.0`).

## Local Verification (matches `.github/workflows/ci.yml` and `.github/workflows/deploy.yml`)

Run inside each site directory (`meniscus-home`, `meniscus-landing`, `meniscus-dev`):

```bash
npm ci
npm run check
npm test
npm run build
```

## Automated Production Deployment (`.github/workflows/deploy.yml`)

Pushes to `main` automatically detect changed site directories (`meniscus-home/`, `meniscus-landing/`, `meniscus-dev/`) and run independent per-site deploy jobs targeting the protected GitHub `production` environment:

- Each changed site runs `npm ci`, `npm run check`, `npm test`, and `npm run build`, computes a build SHA-256 checksum, and uploads its distinct artifact (`meniscus-home-dist`, `meniscus-landing-dist`, `meniscus-dev-dist`).
- `meniscus-landing` applies pending D1 migrations (`npm run migrate:d1` against `meniscus-bookings`) before deploying `meniscus-practice`.
- Workers deploy via `scripts/deploy-worker.mjs` (`cf deploy --prebuilt --mode production`) using Cloudflare tokens and runtime secrets from the GitHub `production` environment — never from local `.dev.vars` files.
- Post-deploy smoke checks (`scripts/smoke-check.mjs`) validate HTTP 200 `/api/health` responses for each deployed domain (`meniscus.space`, `air.meniscus.space`, `dev.meniscus.space`).
- Never commit `.dev.vars`, `.local/`, `qa/`, or `.DS_Store`.
- Manage production Worker secrets exclusively in the GitHub Actions `production` environment.

