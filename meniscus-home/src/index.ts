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

function withApiSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has('Strict-Transport-Security')) {
    headers.set(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains'
    );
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
    headers.set(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'"
    );
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown> & { ASSETS?: { fetch: typeof fetch } }
  ): Promise<Response> {
    const url = new URL(request.url);
    const { hostname, pathname, search } = url;

    // Canonical apex redirect: www.meniscus.space -> https://meniscus.space
    if (hostname === 'www.meniscus.space') {
      return Response.redirect(
        `https://meniscus.space${pathname}${search}`,
        301
      );
    }

    if (
      pathname === '/api/health' &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      return withApiSecurityHeaders(
        new Response(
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
        )
      );
    }

    if (
      (pathname === '/api/og' || pathname === '/api/og.svg') &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      return withApiSecurityHeaders(handleOgImageRequest());
    }

    // Preserve any legacy booking, .ics download, or Matrix API links by forwarding to air.meniscus.space
    if (
      LEGACY_AIR_API_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
      )
    ) {
      return Response.redirect(
        `https://air.meniscus.space${pathname}${search}`,
        307
      );
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }

    return withApiSecurityHeaders(new Response('Not found', { status: 404 }));
  }
};
