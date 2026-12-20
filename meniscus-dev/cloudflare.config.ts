import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'meniscus-dev',
    compatibilityDate: '2026-11-15',
    entrypoint,
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*']
    },
    workersDev: true,
    domains: ['dev.meniscus.space'],
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true }
    },
    env: {
      ASSETS: bindings.assets(),
      EMAIL: bindings.sendEmail(),
      EMAIL_PROVIDER: bindings.text('auto'),
      EMAIL_FROM: bindings.text('studio@meniscus.space'),
      PUBLIC_SITE_URL: bindings.text('https://dev.meniscus.space'),
      CONTACT_EMAIL: bindings.text('hello@meniscus.space')
    }
  }
});
