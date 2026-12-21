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
npm run dev     # local development server
npm run check   # dynamic JS/MJS syntax validation
npm test        # automated node:test suite
npm run build   # cf build
npm run deploy  # builds fresh then runs cf deploy --prebuilt --mode production
```

## Secrets

Runtime secrets (`.dev.vars`) and local SQLite state (`.local/`) are excluded from version control. See `.dev.vars.example` in `meniscus-landing/` and `meniscus-dev/` for required environment variables.
