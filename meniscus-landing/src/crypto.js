const encoder = new TextEncoder();

export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function generateSecureToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function generateReferenceCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // Unambiguous uppercase chars
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = 'MN-';
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(String(input))
  );
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Constant-time string comparison via HMAC-SHA256 digests + Web Crypto timingSafeEqual fallback.
 * Prevents both value and length timing side-channels.
 */
export async function timingSafeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const keyBytes = new Uint8Array(32);
  crypto.getRandomValues(keyBytes);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const [macA, macB] = await Promise.all([
    crypto.subtle.sign('HMAC', key, encoder.encode(a)),
    crypto.subtle.sign('HMAC', key, encoder.encode(b))
  ]);

  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(macA, macB) && a.length === b.length;
  }

  const viewA = new Uint8Array(macA);
  const viewB = new Uint8Array(macB);
  let diff = a.length ^ b.length;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

/**
 * Verify Stripe-Signature header (t=...,v1=...) using Web Crypto HMAC-SHA256.
 */
export async function verifyStripeWebhookSignature(
  rawBody,
  sigHeader,
  webhookSecret,
  toleranceSec = 300
) {
  if (!sigHeader || !webhookSecret) return false;

  let timestamp = '';
  const signatures = [];
  for (const item of String(sigHeader).split(',')) {
    const eq = item.indexOf('=');
    if (eq <= 0) continue;
    const k = item.slice(0, eq).trim();
    const v = item.slice(eq + 1).trim();
    if (k === 't') timestamp = v;
    else if (k === 'v1') signatures.push(v);
  }

  if (!timestamp || !signatures.length) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;

  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - tsNum);
  if (ageSec > toleranceSec) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(webhookSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signedPayload = `${timestamp}.${rawBody}`;
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(signedPayload)
  );
  const expectedHex = bytesToHex(new Uint8Array(mac));

  for (const candidate of signatures) {
    if (await timingSafeEqualStrings(expectedHex, candidate.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function base64UrlToUtf8(input) {
  const padded = String(input || '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Create a time-bounded HMAC-SHA256 signed practitioner action token bound to
 * bookingId, action ('approve' | 'decline'), and hold expiry timestamp.
 */
export async function signPractitionerActionToken({
  bookingId,
  action,
  expMs,
  secret
}) {
  if (!secret || !bookingId || (action !== 'approve' && action !== 'decline')) {
    return null;
  }
  const exp = Number.isFinite(expMs)
    ? Math.floor(expMs)
    : Date.now() + 48 * 3_600_000;
  const payloadStr = JSON.stringify({
    bid: String(bookingId),
    act: action,
    exp
  });
  const encodedPayload = bytesToBase64Url(encoder.encode(payloadStr));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`prac-action:${encodedPayload}`)
  );
  const sigHex = bytesToHex(new Uint8Array(mac));
  return `${encodedPayload}.${sigHex}`;
}

/**
 * Verify a signed practitioner action token without mutating any booking state.
 */
export async function verifyPractitionerActionToken({
  token,
  secret,
  nowMs = Date.now()
}) {
  if (!token || !secret) {
    return { ok: false, error: 'Missing or unconfigured approval token.' };
  }
  const raw = String(token).trim();
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1 || raw.indexOf('.', dot + 1) !== -1) {
    return { ok: false, error: 'Malformed action link token.' };
  }
  const encodedPayload = raw.slice(0, dot);
  const sigHex = raw.slice(dot + 1).toLowerCase();

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(String(secret)),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const mac = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(`prac-action:${encodedPayload}`)
    );
    const expectedHex = bytesToHex(new Uint8Array(mac));
    const valid = await timingSafeEqualStrings(expectedHex, sigHex);
    if (!valid) {
      return { ok: false, error: 'Invalid or tampered action link signature.' };
    }

    const parsed = JSON.parse(base64UrlToUtf8(encodedPayload));
    if (
      !parsed?.bid ||
      (parsed.act !== 'approve' && parsed.act !== 'decline') ||
      !Number.isFinite(parsed.exp)
    ) {
      return { ok: false, error: 'Malformed action link payload.' };
    }
    if (nowMs > parsed.exp) {
      return {
        ok: false,
        expired: true,
        bookingId: String(parsed.bid),
        action: parsed.act,
        error: 'This action link has expired.'
      };
    }
    return {
      ok: true,
      bookingId: String(parsed.bid),
      action: parsed.act,
      expMs: parsed.exp
    };
  } catch {
    return { ok: false, error: 'Could not verify action link.' };
  }
}
