import { handleApiRequest } from './router.js';
import { processScheduledReminders } from './reminders.js';

function withApiSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has('Strict-Transport-Security')) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('X-Frame-Options')) {
    headers.set('X-Frame-Options', 'DENY');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request: Request, env: Record<string, unknown> & { ASSETS?: { fetch: typeof fetch } }, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return withApiSecurityHeaders(await handleApiRequest(request, env, ctx));
    }
    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return withApiSecurityHeaders(new Response('Not found', { status: 404 }));
  },
  async scheduled(
    controller: ScheduledController,
    env: Record<string, unknown>,
    _ctx: ExecutionContext
  ): Promise<void> {
    await processScheduledReminders(env, {
      nowMs: typeof controller?.scheduledTime === 'number' ? controller.scheduledTime : Date.now()
    });
  }
};
