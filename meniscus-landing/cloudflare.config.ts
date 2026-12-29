import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'meniscus-practice',
    compatibilityDate: '2026-11-15',
    entrypoint,
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*']
    },
    workersDev: true,
    domains: ['air.meniscus.space'],
    triggers: [
      triggers.scheduled({ schedule: '*/15 * * * *' })
    ],
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true }
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: 'meniscus-bookings' }),
      EMAIL: bindings.sendEmail(),
      EMAIL_PROVIDER: bindings.text('auto'),
      EMAIL_FROM: bindings.text('bookings@meniscus.space'),
      PUBLIC_SITE_URL: bindings.text('https://air.meniscus.space')
    }
  }
});
