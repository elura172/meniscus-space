import { handleOgImageRequest } from './og.js';

const LEGACY_AIR_API_PREFIXES = [
  '/api/config',
  '/api/availability',
  '/api/bookings',
  '/api/matrix',
  '/api/inquiries',
  '/api/practitioner',
  '/api/webhooks'
];

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown> & { ASSETS?: { fetch: typeof fetch } }
  ): Promise<Response> {
    const url = new URL(request.url);
    const { hostname, pathname, search } = url;

    // Canonical apex redirect: www.meniscus.space -> https://meniscus.space
    if (hostname === 'www.meniscus.space') {
      return Response.redirect(`https://meniscus.space${pathname}${search}`, 301);
    }

    if (pathname === '/api/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'meniscus-home',
          domain: 'meniscus.space',
          wings: ['https://air.meniscus.space', 'https://dev.meniscus.space']
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
          }
        }
      );
    }

    if ((pathname === '/api/og' || pathname === '/api/og.svg') && (request.method === 'GET' || request.method === 'HEAD')) {
      return handleOgImageRequest();
    }

    // Preserve any legacy booking, .ics download, or Matrix API links by forwarding to air.meniscus.space
    if (LEGACY_AIR_API_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
      return Response.redirect(`https://air.meniscus.space${pathname}${search}`, 307);
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not found', { status: 404 });
  }
};
