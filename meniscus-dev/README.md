# Meniscus Dev — `dev.meniscus.space`

Sibling Cloudflare Worker for full-spectrum web development, interactive shaders, and sovereign software architecture.

## Development

```bash
npm ci
npm run dev       # http://localhost:4174 (sandbox email log locally)
npm run check     # JS/MJS syntax validation
npm test          # automated unit tests
npm run build     # cf build (Vite + Cloudflare Worker bundle)
npm run deploy    # builds fresh then deploys -> dev.meniscus.space
```

## Architecture

- **Sibling Design System**: Golden Ratio spatial scale (`3px` to `89px`, $\varphi = 1.618$), **Hanken Grotesk** & **Martian Mono**, locked `23.6vw` left navigation rail, expandable Swiss specimen ledgers with interactive geometric SVG plates, and an engineering-register WebGL/GLSL glass-surface shader (`meniscus-shader.js`).
- **Centralized Content**: Edit selected works, capabilities, engagement shapes, and contact links in `studio.config.js`.
- **Cloudflare Worker (`src/`)**: Serves static assets, dynamic 1200×630 Satori OpenGraph SVG cards (`/api/og`), health check (`/api/health`), and project inquiry delivery via Cloudflare Email Service (`/api/inquire`).
