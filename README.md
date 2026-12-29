# meniscus.space

Monorepo for the three Cloudflare Worker sites comprising **meniscus.space**:

| Directory | Domain | Role | Local Dev |
| --- | --- | --- | --- |
| `meniscus-home/` | `meniscus.space`, `www.meniscus.space` | Root doorway linking `air` and `dev` | `http://localhost:4175` |
| `meniscus-landing/` | `air.meniscus.space` | Breathwork, restorative movement & vocal resonance practice (D1 bookings, Stripe, Matrix, email) | `http://localhost:4173` |
| `meniscus-dev/` | `dev.meniscus.space` | Web engineering, shaders & sovereign systems studio | `http://localhost:4174` |

## Common Commands

Run inside any of the three site directories (Node 22 LTS via `.nvmrc`):

```bash
npm ci
npm run check   # dynamic JS/MJS syntax validation
npm test        # automated node:test suite
npm run build   # cf build
npm run dev     # local development server
```

## Production Deployment (CI/CD)

Production deployments run automatically via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on pushes to `main` (or via manual `workflow_dispatch` with a site selector):

- **Per-package change detection**: Only modified site directories (`meniscus-home/`, `meniscus-landing/`, `meniscus-dev/`) build and deploy, with independent per-site concurrency groups (`cancel-in-progress: false`).
- **Pre-deploy verification**: Each changed site runs `npm ci`, `npm run check`, `npm test`, and `npm run build`, then records a SHA-256 checksum manifest and uploads a distinct build artifact (`meniscus-home-dist`, `meniscus-landing-dist`, `meniscus-dev-dist`).
- **Automated D1 migrations**: Before deploying `meniscus-landing`, the workflow runs `npm run migrate:d1` to apply pending SQL migrations in `meniscus-landing/migrations/` to the `meniscus-bookings` D1 database.
- **Post-deploy smoke checks**: Each deploy job verifies HTTP 200 JSON responses with retries against `https://meniscus.space/api/health`, `https://air.meniscus.space/api/health`, and `https://dev.meniscus.space/api/health`.

## Secrets

- **Production**: Managed exclusively in the protected GitHub Actions `production` environment (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, optional `CLOUDFLARE_D1_DATABASE_ID`, and the runtime secrets listed in `meniscus-landing/.dev.vars.example` and `meniscus-dev/.dev.vars.example`). Do not upload production secrets from local `.dev.vars` files.
- **Local development**: `.dev.vars` and `.local/` SQLite state are gitignored and used only for local `npm run dev` runs.

