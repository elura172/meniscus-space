# AGENTS.md — meniscus.space Monorepo

Monorepo for the three Cloudflare Worker sites comprising **meniscus.space**:

- `meniscus-home/` → `https://meniscus.space`
- `meniscus-landing/` → `https://air.meniscus.space`
- `meniscus-dev/` → `https://dev.meniscus.space`

## Runtime

Node.js **22 LTS** (pinned in `.nvmrc`, `engines.node >= 22.12.0`).

## Local Verification (matches `.github/workflows/ci.yml`)

Run inside each site directory (`meniscus-home`, `meniscus-landing`, `meniscus-dev`):

```bash
npm ci
npm run check
npm test
npm run build
```

## Deployment

Each site deploys to Cloudflare Workers via `cf` (`npm run deploy` builds fresh before running `cf deploy --prebuilt --mode production`).

- Never commit `.dev.vars`, `.local/`, `qa/`, or `.DS_Store`.
- Do not overwrite Cloudflare Worker secrets unless intentionally updating them with `npm run deploy:secrets`.
