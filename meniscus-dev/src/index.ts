import { handleApiRequest } from './router.js';

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown> & { ASSETS?: { fetch: typeof fetch } },
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env, ctx);
    }
    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};
