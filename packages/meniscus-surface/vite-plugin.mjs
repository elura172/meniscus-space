import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const surfaceDir = path.resolve(fileURLToPath(new URL('.', import.meta.url)));

const ALLOWED_SURFACE_FILES = new Map([
  ['transition-boot.js', 'text/javascript; charset=utf-8'],
  ['transition-veil.js', 'text/javascript; charset=utf-8'],
  ['surface.css', 'text/css; charset=utf-8']
]);

export function meniscusSurfacePlugin() {
  return {
    name: 'meniscus-surface',
    config() {
      return {
        server: {
          fs: {
            allow: [surfaceDir]
          }
        }
      };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url || '').split('?')[0];
        if (!rawUrl.startsWith('/_surface/')) {
          next();
          return;
        }
        const rel = rawUrl.slice('/_surface/'.length);
        const contentType = ALLOWED_SURFACE_FILES.get(rel);
        if (!contentType) {
          next();
          return;
        }
        const fullPath = path.join(surfaceDir, rel);
        res.statusCode = 200;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(readFileSync(fullPath));
      });
    },
    generateBundle() {
      if (this.environment && this.environment.name !== 'client') {
        return;
      }
      const bootPath = path.join(surfaceDir, 'transition-boot.js');
      this.emitFile({
        type: 'asset',
        fileName: '_surface/transition-boot.js',
        source: readFileSync(bootPath, 'utf8')
      });
    }
  };
}
