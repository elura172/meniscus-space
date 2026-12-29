import { STUDIO_CONFIG } from '../studio.config.js';
import { sendProjectInquiry } from './email.js';
import { handleOgImageRequest } from './og.js';

const MAX_JSON_BYTES = 32 * 1024;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 5;
const rateBuckets = new Map();

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

async function readBoundedJson(request, maxBytes = MAX_JSON_BYTES) {
  if (!request.body) return {};
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let total = 0;
  let out = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel('Payload too large');
      const err = new Error('Request payload is too large.');
      err.status = 413;
      throw err;
    }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  if (!out.trim()) return {};
  try {
    return JSON.parse(out);
  } catch {
    const err = new Error('Malformed JSON payload.');
    err.status = 400;
    throw err;
  }
}

function isValidEmail(email) {
  const s = String(email || '').trim();
  return (
    s.length >= 5 && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
  );
}

function generateBriefReference() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = 'MD-';
  for (let i = 0; i < bytes.length; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function getTrustedClientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-local-client-ip') ||
    'local'
  ).trim();
}

function checkRateLimit(request) {
  const ip = getTrustedClientIp(request);
  const now = Date.now();
  const recent = (rateBuckets.get(ip) || []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );
  if (recent.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(ip, recent);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((RATE_WINDOW_MS - (now - recent[0])) / 1000)
    );
    return { ok: false, retryAfterSec };
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  if (rateBuckets.size > 500) {
    for (const [key, stamps] of rateBuckets.entries()) {
      const alive = stamps.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (alive.length === 0) rateBuckets.delete(key);
      else rateBuckets.set(key, alive);
    }
  }
  return { ok: true, retryAfterSec: 0 };
}

function isValidReferenceUrl(raw) {
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const VALID_SCOPES = new Map(
  STUDIO_CONFIG.scopeOptions.map((opt) => [opt.id, opt.label])
);

export async function handleApiRequest(request, env, _ctx) {
  const url = new URL(request.url);
  const { pathname } = url;

  if (
    pathname === '/api/health' &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    return jsonResponse({
      ok: true,
      service: 'meniscus-dev',
      domain: 'dev.meniscus.space',
      emailBinding: Boolean(env?.EMAIL && typeof env.EMAIL.send === 'function')
    });
  }

  if (
    pathname === '/api/og' &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    return handleOgImageRequest(request, env);
  }

  if (pathname === '/api/inquire' && request.method === 'POST') {
    const limitCheck = checkRateLimit(request);
    if (!limitCheck.ok) {
      return jsonResponse(
        {
          error:
            'Too many notes in a short window. Please email directly or wait a few minutes.'
        },
        429,
        { 'Retry-After': String(limitCheck.retryAfterSec) }
      );
    }

    let payload;
    try {
      payload = await readBoundedJson(request);
    } catch (err) {
      return jsonResponse({ error: err.message }, err.status || 400);
    }

    // Silent honeypot trap for automated form bots
    if (String(payload?.website || '').trim().length > 0) {
      return jsonResponse(
        {
          ok: true,
          reference: generateBriefReference(),
          delivered: true,
          provider: 'accepted'
        },
        200
      );
    }

    const senderName = String(payload?.name || '')
      .trim()
      .slice(0, 120);
    const senderEmail = String(payload?.email || '')
      .trim()
      .slice(0, 254);
    const timeline = String(payload?.timeline || '')
      .trim()
      .slice(0, 80);
    const budget = String(payload?.budget || '')
      .trim()
      .slice(0, 80);
    const referenceUrl = String(payload?.referenceUrl || '')
      .trim()
      .slice(0, 300);
    const message = String(payload?.message || '')
      .trim()
      .slice(0, 4000);
    const rawScopes = Array.isArray(payload?.scopes) ? payload.scopes : [];
    const scopes = rawScopes
      .map((id) => VALID_SCOPES.get(String(id || '').trim()))
      .filter(Boolean);

    if (!isValidEmail(senderEmail)) {
      return jsonResponse(
        { error: 'Please enter a valid email address so I can reply.' },
        400
      );
    }

    if (!isValidReferenceUrl(referenceUrl)) {
      return jsonResponse(
        { error: 'Reference link must start with https:// or http://.' },
        400
      );
    }

    if (message.length < 8) {
      return jsonResponse(
        { error: 'Share a brief sentence or two about what you are building.' },
        400
      );
    }

    const referenceCode = generateBriefReference();
    try {
      const delivery = await sendProjectInquiry({
        env,
        referenceCode,
        senderName,
        senderEmail,
        scopes,
        timeline,
        budget,
        referenceUrl,
        message
      });

      if (!delivery.delivered) {
        return jsonResponse(
          {
            ok: false,
            delivered: false,
            reference: referenceCode,
            provider: delivery.provider,
            error: `Email delivery is not configured right now. Your brief is still intact — please write directly to ${STUDIO_CONFIG.defaultContactEmail}.`
          },
          503
        );
      }

      return jsonResponse({
        ok: true,
        reference: referenceCode,
        delivered: delivery.delivered,
        provider: delivery.provider
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'meniscus_dev_inquiry_error',
          reference: referenceCode,
          message: err?.message || String(err)
        })
      );
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          error: `Email dispatch paused right now. Please write directly to ${STUDIO_CONFIG.defaultContactEmail}.`
        },
        502
      );
    }
  }

  if (pathname === '/api/inquire') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, {
      Allow: 'POST'
    });
  }

  return jsonResponse({ error: 'API route not found.' }, 404);
}
