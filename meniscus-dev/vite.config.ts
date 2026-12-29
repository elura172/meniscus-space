import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import { meniscusSurfacePlugin } from '../packages/meniscus-surface/vite-plugin.mjs';

export default defineConfig({
  plugins: [meniscusSurfacePlugin(), cloudflare()]
});
