import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'meniscus-home',
    compatibilityDate: '2026-11-15',
    entrypoint,
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/*']
    },
    workersDev: true,
    domains: ['meniscus.space', 'www.meniscus.space'],
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true }
    },
    env: {
      ASSETS: bindings.assets(),
      PUBLIC_SITE_URL: bindings.text('https://meniscus.space')
    }
  }
});
