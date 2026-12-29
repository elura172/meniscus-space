import {
  getModeById,
  getSessionById,
  getSessionPrep,
  PRACTICE_CONFIG
} from '../practice.config.js';
import {
  computeMonthSlots,
  fetchDbBusyIntervals,
  findEarliestAvailableDate,
  getMaxBookableMonth,
  verifyCandidateSlot
} from './availability.js';
import {
  generateReferenceCode,
  generateSecureToken,
  sha256Hex,
  timingSafeEqualStrings,
  verifyPractitionerActionToken,
  verifyStripeWebhookSignature
} from './crypto.js';
import {
  buildBookingCalendarArtifact,
  resolvePrivateSettingDetails,
  sendBookingNotifications,
  sendInquiryNotification,
  sendWaitlistNotifications
} from './email.js';
import { fetchProtonBusyWindows } from './ics.js';
import {
  connectClientMatrixId,
  createInquiryMatrixThread,
  ensureBookingMatrixThread,
  ensureMatrixTables,
  ensureSanctuaryThread,
  generateNgaksoDemoWav,
  getMatrixConfig,
  loadSerializedThreadState,
  postMessageToMatrixThread,
  proxyMatrixMedia,
  syncControlRoomCommands
} from './matrix.js';
import { handleOgImageRequest } from './og.js';
import {
  createBookingPaymentIntent,
  isStripeConfigured,
  retrieveStripePaymentIntent
} from './stripe.js';
import { isValidTimeZone, zonedDateTimeToUtcMs } from './time.js';

const MAX_JSON_BYTES = 64 * 1024;
const CANONICAL_SITE_ORIGIN = 'https://air.meniscus.space';
const APPROVAL_HOLD_HOURS = 48;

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

function extractBearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : '';
}

function getTrustedClientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-local-client-ip') ||
    'local'
  ).trim();
}

let ratePruneCounter = 0;

async function enforceRateLimit(
  db,
  request,
  env,
  routeGroup,
  maxRequests,
  windowMs
) {
  if (!db) return null;
  const ip = getTrustedClientIp(request);
  const salt = String(
    env?.PRACTITIONER_SECRET || env?.PUBLIC_SITE_URL || 'meniscus-rl'
  );
  const bucketKey = await sha256Hex(`${salt}:${routeGroup}:${ip}`);
  const nowMs = Date.now();

  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket_key, window_start, count)
       VALUES (?1, ?2, 1)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN (?2 - rate_limits.window_start) >= ?3 THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN (?2 - rate_limits.window_start) >= ?3 THEN ?2 ELSE rate_limits.window_start END
       RETURNING window_start, count`
    )
    .bind(bucketKey, nowMs, windowMs)
    .first();

  ratePruneCounter = (ratePruneCounter + 1) % 25;
  if (ratePruneCounter === 0) {
    try {
      await db
        .prepare(`DELETE FROM rate_limits WHERE (?1 - window_start) > 3600000`)
        .bind(nowMs)
        .run();
    } catch {}
  }

  if (row && Number(row.count) > maxRequests) {
    const elapsed = Math.max(0, nowMs - Number(row.window_start));
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - elapsed) / 1000));
    return jsonResponse(
      {
        error:
          'Too many requests in a short window. Please pause a moment and try again.'
      },
      429,
      { 'Retry-After': String(retryAfterSec) }
    );
  }
  return null;
}

async function readBoundedBodyText(request, maxBytes = MAX_JSON_BYTES) {
  if (!request.body) return '';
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
      const err = new Error('Request body too large.');
      err.status = 413;
      throw err;
    }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

async function readJsonBody(request) {
  const contentType = String(request.headers.get('Content-Type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    const err = new Error('Content-Type must be application/json.');
    err.status = 415;
    throw err;
  }
  const raw = await readBoundedBodyText(request, MAX_JSON_BYTES);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Malformed JSON payload.');
    err.status = 400;
    throw err;
  }
}

export function getSiteOrigin(request, env) {
  const configured = String(env?.PUBLIC_SITE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (configured) {
    try {
      const parsed = new URL(configured);
      const isLoopback =
        parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (
        parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' && isLoopback)
      ) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {}
  }
  try {
    const u = new URL(request.url);
    if (
      u.protocol === 'http:' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    ) {
      return `${u.protocol}//${u.host}`;
    }
  } catch {}
  return CANONICAL_SITE_ORIGIN;
}

function isValidEmail(email) {
  const s = String(email || '').trim();
  return (
    s.length >= 5 && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
  );
}

function scheduleBackground(ctx, promise) {
  const guarded = Promise.resolve(promise).catch((err) => {
    console.error(
      JSON.stringify({
        event: 'background_task_error',
        message: err?.message || String(err)
      })
    );
  });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(guarded);
    return null;
  }
  return guarded;
}

function serializeConfirmedBooking(
  booking,
  env,
  siteOrigin,
  rawManageToken = null
) {
  const isConfirmed = booking.status === 'confirmed';
  const setting = isConfirmed
    ? resolvePrivateSettingDetails(env, booking.mode)
    : null;
  const manageUrl = rawManageToken
    ? `${siteOrigin}/#manage?token=${encodeURIComponent(rawManageToken)}`
    : null;
  const icsDownloadPath = rawManageToken ? '/api/bookings/ics' : null;

  const rescheduleCutoffMs =
    Date.parse(booking.start_utc) -
    PRACTICE_CONFIG.schedule.rescheduleWindowHours * 3_600_000;

  return {
    id: booking.id,
    referenceCode: booking.reference_code,
    status: booking.status,
    paymentProvider: booking.payment_provider,
    sessionId: booking.session_id,
    sessionTitle: booking.session_title,
    mode: booking.mode,
    durationMinutes: booking.duration_minutes,
    amountCents: booking.amount_cents,
    currency: booking.currency,
    priceFormatted: `$${(booking.amount_cents / 100).toFixed(0)} ${booking.currency}`,
    startUtc: booking.start_utc,
    endUtc: booking.end_utc,
    holdExpiresAt: booking.hold_expires_at || null,
    clientTimezone: booking.client_timezone,
    practiceTimezone: PRACTICE_CONFIG.timezone,
    clientName: booking.client_name,
    clientEmail: booking.client_email,
    setting,
    prep: getSessionPrep(booking.session_id),
    canReschedule: isConfirmed && Date.now() <= rescheduleCutoffMs,
    rescheduleWindowHours: PRACTICE_CONFIG.schedule.rescheduleWindowHours,
    manageUrl,
    icsDownloadPath
  };
}

const waitlistReadyDbs = new WeakSet();
async function ensureWaitlistTable(db) {
  if (!db || waitlistReadyDbs.has(db)) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS waitlist_entries (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          mode TEXT NOT NULL CHECK (mode IN ('online', 'in_person')),
          client_name TEXT NOT NULL,
          client_email TEXT NOT NULL,
          client_phone TEXT NOT NULL DEFAULT '',
          preferred_days TEXT NOT NULL DEFAULT '',
          preferred_time TEXT NOT NULL DEFAULT 'flexible',
          date_window TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'contacted', 'booked', 'closed')),
          created_at TEXT NOT NULL
        )`
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_waitlist_status_created
         ON waitlist_entries (status, created_at DESC)`
      )
      .run();
    waitlistReadyDbs.add(db);
  } catch {
    // Allow subsequent attempts if transient
  }
}

async function finalizeBookingConfirmation({
  db,
  env,
  ctx,
  booking,
  siteOrigin,
  rawManageToken = null,
  diagnosisSummary = null,
  fromStatus = 'pending_payment',
  rotateManageToken = false
}) {
  const nowIso = new Date().toISOString();
  let effectiveManageToken = rawManageToken;
  let updateRes;

  if (rotateManageToken) {
    effectiveManageToken = generateSecureToken(24);
    const nextTokenHash = await sha256Hex(effectiveManageToken);
    updateRes = await db
      .prepare(
        `UPDATE bookings
         SET status = 'confirmed',
             hold_expires_at = NULL,
             manage_token_hash = ?1,
             updated_at = ?2
         WHERE id = ?3 AND status = ?4`
      )
      .bind(nextTokenHash, nowIso, booking.id, fromStatus)
      .run();
  } else {
    updateRes = await db
      .prepare(
        `UPDATE bookings
         SET status = 'confirmed',
             hold_expires_at = NULL,
             updated_at = ?1
         WHERE id = ?2 AND status = ?3`
      )
      .bind(nowIso, booking.id, fromStatus)
      .run();
  }

  const wonTransition =
    Number(updateRes?.meta?.changes ?? updateRes?.changes ?? 0) === 1;
  const freshBooking = await db
    .prepare(`SELECT * FROM bookings WHERE id = ?1`)
    .bind(booking.id)
    .first();

  if (wonTransition && rotateManageToken && freshBooking) {
    await db
      .prepare(
        `UPDATE matrix_threads
         SET token_hash = ?1, updated_at = ?2
         WHERE channel_type = 'booking' AND context_id = ?3`
      )
      .bind(freshBooking.manage_token_hash, nowIso, freshBooking.id)
      .run();
  }

  let thread = null;
  if (freshBooking) {
    thread = await ensureBookingMatrixThread({
      db,
      env,
      booking: freshBooking,
      rawManageToken: effectiveManageToken,
      diagnosisSummary
    });
  }

  if (wonTransition && freshBooking) {
    const emailTask = sendBookingNotifications({
      env,
      booking: freshBooking,
      siteOrigin,
      rawManageToken: effectiveManageToken,
      eventKind: 'confirmed'
    }).then(async (outcome) => {
      await db
        .prepare(
          `UPDATE bookings SET email_delivery_status = ?1, updated_at = ?2 WHERE id = ?3`
        )
        .bind(outcome.status, new Date().toISOString(), freshBooking.id)
        .run();
    });

    const awaited = scheduleBackground(ctx, emailTask);
    if (awaited) await awaited;
  }

  return {
    booking: freshBooking,
    thread,
    rawManageToken: effectiveManageToken,
    wonTransition
  };
}

async function checkSlotOverlapInDb(
  db,
  bookingId,
  startUtc,
  endUtc,
  bufferMinutes,
  nowIso
) {
  const startMs = Date.parse(startUtc);
  const endMs = Date.parse(endUtc);
  const bufMs = Math.max(0, bufferMinutes) * 60_000;
  const expandedStartIso = new Date(startMs - bufMs).toISOString();
  const expandedEndIso = new Date(endMs + bufMs).toISOString();

  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM bookings
       WHERE id != ?1
         AND start_utc < ?2
         AND end_utc > ?3
         AND (
           status = 'confirmed'
           OR (status IN ('pending_payment', 'pending_approval') AND (hold_expires_at IS NULL OR hold_expires_at > ?4))
         )`
    )
    .bind(bookingId, expandedEndIso, expandedStartIso, nowIso)
    .first();

  return Number(row?.cnt || 0) > 0;
}

async function authenticatePractitioner(request, env) {
  const secret = String(env?.PRACTITIONER_SECRET || '').trim();
  if (!secret) {
    return {
      ok: false,
      status: 503,
      error: 'PRACTITIONER_SECRET is not configured on this Worker.'
    };
  }
  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) {
    return {
      ok: false,
      status: 401,
      error: 'Missing Bearer authorization token.'
    };
  }
  const valid = await timingSafeEqualStrings(match[1].trim(), secret);
  if (!valid) {
    return { ok: false, status: 403, error: 'Invalid practitioner token.' };
  }
  return { ok: true };
}

/**
 * @param {Request} request
 * @param {Record<string, any>} env
 * @param {ExecutionContext | null} [ctx]
 */
export async function handleApiRequest(request, env, ctx = null) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const db = env?.DB;

  try {
    // 0. GET /api/og (Dynamic Satori Swiss Monograph OpenGraph SVG Card)
    if (
      (pathname === '/api/og' || pathname === '/api/og.svg') &&
      method === 'GET'
    ) {
      return await handleOgImageRequest(request, env);
    }

    // 1. GET /api/config
    if (pathname === '/api/config' && method === 'GET') {
      const stripeReady = isStripeConfigured(env);
      const protonSynced = Boolean(String(env?.PROTON_ICS_URL || '').trim());
      const matrixCfg = getMatrixConfig(env);
      return jsonResponse({
        practiceName: PRACTICE_CONFIG.practiceName,
        subtitle: PRACTICE_CONFIG.subtitle,
        currency: PRACTICE_CONFIG.currency,
        timezone: PRACTICE_CONFIG.timezone,
        publicLocationLabel: PRACTICE_CONFIG.publicLocationLabel,
        policySummary: PRACTICE_CONFIG.policySummary,
        schedule: {
          bufferMinutes: PRACTICE_CONFIG.schedule.bufferMinutes,
          minNoticeHours: PRACTICE_CONFIG.schedule.minNoticeHours,
          rescheduleWindowHours: PRACTICE_CONFIG.schedule.rescheduleWindowHours,
          holdDurationMinutes: PRACTICE_CONFIG.schedule.holdDurationMinutes,
          horizonDays: PRACTICE_CONFIG.schedule.horizonDays,
          maxBookableMonth: getMaxBookableMonth(
            Date.now(),
            PRACTICE_CONFIG.schedule.horizonDays,
            PRACTICE_CONFIG.timezone
          )
        },
        modes: Object.values(PRACTICE_CONFIG.modes),
        sessions: PRACTICE_CONFIG.sessions.map((s) => ({
          ...s,
          prep: getSessionPrep(s.id)
        })),
        payment: {
          mode: stripeReady ? 'stripe' : 'request',
          stripePublishableKey: stripeReady
            ? String(env.STRIPE_PUBLISHABLE_KEY).trim()
            : null
        },
        calendar: {
          protonFeedConfigured: protonSynced
        },
        matrix: {
          enabled: true,
          mode: matrixCfg.isLive ? 'matrix_live' : 'edge_sandbox',
          homeserver: matrixCfg.homeserver,
          requiresSanctuaryPasscode: Boolean(matrixCfg.sanctuaryPasscode)
        }
      });
    }

    // Synthesized Tibetan Singing-Bowl & Ngakso Harmonic WAV Audio Reference
    if (pathname === '/api/matrix/demo-audio.wav' && method === 'GET') {
      const wavBytes = generateNgaksoDemoWav();
      return new Response(wavBytes, {
        status: 200,
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    }

    if (!db) {
      return jsonResponse(
        { error: 'Booking database binding (DB) is unavailable.' },
        503
      );
    }

    await ensureMatrixTables(db);

    // Matrix Media (mxc://) Secure Worker Proxy (requires thread authorization & verified DB membership)
    if (pathname === '/api/matrix/media' && method === 'GET') {
      const mxcUri = url.searchParams.get('mxc') || '';
      const rawToken = extractBearerToken(request);
      return proxyMatrixMedia(db, env, mxcUri, rawToken);
    }

    // 2. GET /api/availability?session=initial&mode=online&month=YYYY-MM
    if (pathname === '/api/availability' && method === 'GET') {
      const sessionId = url.searchParams.get('session') || 'initial';
      const mode = url.searchParams.get('mode') || 'online';
      const nowMs = Date.now();

      const defaultMonth = new Intl.DateTimeFormat('en-CA', {
        timeZone: PRACTICE_CONFIG.timezone,
        year: 'numeric',
        month: '2-digit'
      }).format(new Date(nowMs));
      const monthStr = url.searchParams.get('month') || defaultMonth;

      if (!getSessionById(sessionId) || !getModeById(mode)) {
        return jsonResponse(
          { error: 'Invalid session or setting parameter.' },
          400
        );
      }
      const mMatch = /^(\d{4})-(\d{2})$/.exec(monthStr);
      if (!mMatch) {
        return jsonResponse({ error: 'Month parameter must be YYYY-MM.' }, 400);
      }

      let excludeBookingId = null;
      const excludeToken = extractBearerToken(request);
      if (excludeToken) {
        const tokenHash = await sha256Hex(excludeToken);
        const existing = await db
          .prepare(
            `SELECT id FROM bookings WHERE manage_token_hash = ?1 AND status = 'confirmed'`
          )
          .bind(tokenHash)
          .first();
        if (existing?.id) excludeBookingId = existing.id;
      }

      const year = Number(mMatch[1]);
      const month = Number(mMatch[2]);
      const horizonEndMs =
        nowMs + PRACTICE_CONFIG.schedule.horizonDays * 86_400_000;
      const rangeStartMs =
        zonedDateTimeToUtcMs(
          year,
          month,
          1,
          0,
          0,
          0,
          PRACTICE_CONFIG.timezone
        ) - 86_400_000;
      const rangeEndMs =
        zonedDateTimeToUtcMs(
          year,
          month + 1,
          1,
          0,
          0,
          0,
          PRACTICE_CONFIG.timezone
        ) + 86_400_000;
      const fetchStartMs = Math.min(rangeStartMs, nowMs - 86_400_000);
      const fetchEndMs = Math.max(rangeEndMs, horizonEndMs + 86_400_000);

      // Single-pass Proton ICS + D1 query spanning requested month and bookable horizon
      const [protonResult] = await Promise.all([
        fetchProtonBusyWindows(
          env?.PROTON_ICS_URL,
          fetchStartMs,
          fetchEndMs,
          PRACTICE_CONFIG.timezone
        ),
        syncControlRoomCommands(db, env)
      ]);
      const dbBusy = await fetchDbBusyIntervals(
        db,
        fetchStartMs,
        fetchEndMs,
        nowMs,
        excludeBookingId
      );

      const availability = computeMonthSlots({
        sessionId,
        mode,
        monthStr,
        nowMs,
        protonBusy: protonResult.busy,
        dbBusy
      });

      const alternateMode = mode === 'online' ? 'in_person' : 'online';
      let nextAvailableDate = null;
      let alternateModeNextDate = null;
      if (availability.totalSlots === 0) {
        nextAvailableDate = findEarliestAvailableDate({
          sessionId,
          mode,
          nowMs,
          protonBusy: protonResult.busy,
          dbBusy
        });
        alternateModeNextDate = findEarliestAvailableDate({
          sessionId,
          mode: alternateMode,
          nowMs,
          protonBusy: protonResult.busy,
          dbBusy
        });
      }

      return jsonResponse({
        ...availability,
        nextAvailableDate,
        alternateMode,
        alternateModeNextDate,
        calendarSource: protonResult.source
      });
    }

    // 2b. POST /api/waitlist (Structured 1:1 session waitlist when preferred times are full)
    if (pathname === '/api/waitlist' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'waitlist',
        8,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const session = getSessionById(body.sessionId || 'ongoing');
      const modeCfg = getModeById(body.mode || 'online');
      if (!session || !modeCfg) {
        return jsonResponse(
          { error: 'Please select a valid session and setting.' },
          400
        );
      }

      const clientName = String(body.clientName || '')
        .trim()
        .slice(0, 120);
      const clientEmail = String(body.clientEmail || '')
        .trim()
        .toLowerCase()
        .slice(0, 254);
      const clientPhone = String(body.clientPhone || '')
        .trim()
        .slice(0, 60);
      const preferredDaysRaw = Array.isArray(body.preferredDays)
        ? body.preferredDays
            .map((d) => String(d || '').trim())
            .filter(Boolean)
            .join(', ')
        : String(body.preferredDays || '').trim();
      const preferredDays = preferredDaysRaw.slice(0, 160);
      const rawPrefTime = String(body.preferredTime || 'flexible')
        .trim()
        .toLowerCase();
      const preferredTime = [
        'morning',
        'afternoon',
        'evening',
        'flexible'
      ].includes(rawPrefTime)
        ? rawPrefTime
        : 'flexible';
      const dateWindow = String(body.dateWindow || '')
        .trim()
        .slice(0, 120);
      const notes = String(body.notes || '')
        .trim()
        .slice(0, 2000);

      if (clientName.length < 2) {
        return jsonResponse({ error: 'Please share your name.' }, 400);
      }
      if (!isValidEmail(clientEmail)) {
        return jsonResponse(
          { error: 'Please enter a valid email address so we can notify you.' },
          400
        );
      }

      await ensureWaitlistTable(db);
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();

      await db
        .prepare(
          `INSERT INTO waitlist_entries (
            id, session_id, mode, client_name, client_email, client_phone,
            preferred_days, preferred_time, date_window, notes, status, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'open', ?11)`
        )
        .bind(
          id,
          session.id,
          modeCfg.id,
          clientName,
          clientEmail,
          clientPhone,
          preferredDays,
          preferredTime,
          dateWindow,
          notes,
          createdAt
        )
        .run();

      const entry = {
        id,
        session_id: session.id,
        mode: modeCfg.id,
        client_name: clientName,
        client_email: clientEmail,
        client_phone: clientPhone,
        preferred_days: preferredDays,
        preferred_time: preferredTime,
        date_window: dateWindow,
        notes,
        status: 'open',
        created_at: createdAt
      };

      const mailTask = sendWaitlistNotifications({
        env,
        entry,
        sessionTitle: session.title,
        modeLabel: modeCfg.label,
        siteOrigin: getSiteOrigin(request, env)
      });
      const awaited = scheduleBackground(ctx, mailTask);
      if (awaited) await awaited;

      return jsonResponse(
        {
          ok: true,
          id,
          status: 'open',
          sessionId: session.id,
          sessionTitle: session.title,
          mode: modeCfg.id,
          modeLabel: modeCfg.label,
          createdAt
        },
        201
      );
    }

    // 3. POST /api/bookings/intent
    if (pathname === '/api/bookings/intent' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'bookings_intent',
        12,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const session = getSessionById(body.sessionId);
      const modeCfg = getModeById(body.mode);
      if (!session || !modeCfg) {
        return jsonResponse(
          { error: 'Please select a valid session and setting.' },
          400
        );
      }

      const startUtc = String(body.startUtc || '').trim();
      const startMs = Date.parse(startUtc);
      if (!Number.isFinite(startMs)) {
        return jsonResponse(
          { error: 'Please select a valid session date and time.' },
          400
        );
      }

      const clientName = String(body.clientName || '')
        .trim()
        .slice(0, 120);
      const clientEmail = String(body.clientEmail || '')
        .trim()
        .toLowerCase()
        .slice(0, 254);
      const clientPhone = String(body.clientPhone || '')
        .trim()
        .slice(0, 60);
      const intakeIntention = String(body.intakeIntention || '')
        .trim()
        .slice(0, 4000);
      const intakeCareNotes = String(body.intakeCareNotes || '')
        .trim()
        .slice(0, 4000);
      const clientTimezone = isValidTimeZone(body.clientTimezone)
        ? body.clientTimezone
        : PRACTICE_CONFIG.timezone;

      if (clientName.length < 2) {
        return jsonResponse({ error: 'Please share your name.' }, 400);
      }
      if (!isValidEmail(clientEmail)) {
        return jsonResponse(
          {
            error:
              'Please enter a valid email address for your confirmation and calendar invite.'
          },
          400
        );
      }
      if (intakeIntention.length < 4) {
        return jsonResponse(
          { error: 'Please share a few words about what is bringing you in.' },
          400
        );
      }
      if (body.agreedPolicy !== true) {
        return jsonResponse(
          {
            error:
              'Please confirm the practice agreement and 24-hour rescheduling boundary.'
          },
          400
        );
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Clean up stale expired holds lazily (both pending_payment and expired pending_approval)
      await db
        .prepare(
          `UPDATE bookings
           SET status = 'cancelled', hold_expires_at = NULL, updated_at = ?1
           WHERE status IN ('pending_payment', 'pending_approval')
             AND hold_expires_at IS NOT NULL
             AND hold_expires_at <= ?1`
        )
        .bind(nowIso)
        .run();

      const rangeStartMs = startMs - 48 * 3_600_000;
      const rangeEndMs = startMs + 48 * 3_600_000;
      const [protonResult, dbBusy] = await Promise.all([
        fetchProtonBusyWindows(
          env?.PROTON_ICS_URL,
          rangeStartMs,
          rangeEndMs,
          PRACTICE_CONFIG.timezone
        ),
        fetchDbBusyIntervals(db, rangeStartMs, rangeEndMs, nowMs)
      ]);

      const check = verifyCandidateSlot({
        sessionId: session.id,
        mode: modeCfg.id,
        startUtc,
        nowMs,
        protonBusy: protonResult.busy,
        dbBusy
      });
      if (!check.ok) {
        return jsonResponse({ error: check.reason }, 409);
      }

      const bookingId = crypto.randomUUID();
      const referenceCode = generateReferenceCode();
      const icsUid = `${bookingId}@meniscus.space`;
      const rawManageToken = generateSecureToken(24);
      const manageTokenHash = await sha256Hex(rawManageToken);
      const holdExpiresAt = new Date(
        nowMs + PRACTICE_CONFIG.schedule.holdDurationMinutes * 60_000
      ).toISOString();

      const draftBooking = {
        id: bookingId,
        referenceCode,
        clientEmail,
        mode: modeCfg.id,
        startUtc: check.slot.startUtc,
        endUtc: check.slot.endUtc,
        rawManageToken
      };

      await db
        .prepare(
          `INSERT INTO bookings (
            id, reference_code, ics_uid, ics_sequence,
            session_id, session_title, mode, duration_minutes, buffer_minutes,
            amount_cents, currency, start_utc, end_utc, client_timezone,
            client_name, client_email, client_phone, intake_intention, intake_care_notes,
            agreed_policy_at, status, hold_expires_at, payment_provider, payment_intent_id,
            manage_token_hash, email_delivery_status, created_at, updated_at
          ) VALUES (
            ?1, ?2, ?3, 0,
            ?4, ?5, ?6, ?7, ?8,
            ?9, ?10, ?11, ?12, ?13,
            ?14, ?15, ?16, ?17, ?18,
            ?19, 'pending_payment', ?20, ?21, NULL,
            ?22, 'pending', ?19, ?19
          )`
        )
        .bind(
          bookingId,
          referenceCode,
          icsUid,
          session.id,
          session.title,
          modeCfg.id,
          session.durationMinutes,
          PRACTICE_CONFIG.schedule.bufferMinutes,
          session.amountCents,
          PRACTICE_CONFIG.currency,
          check.slot.startUtc,
          check.slot.endUtc,
          clientTimezone,
          clientName,
          clientEmail,
          clientPhone,
          intakeIntention,
          intakeCareNotes,
          nowIso,
          holdExpiresAt,
          isStripeConfigured(env) ? 'stripe' : 'request',
          manageTokenHash
        )
        .run();

      // Post-insert race check so two simultaneous requests can never double-hold the same window
      const raced = await checkSlotOverlapInDb(
        db,
        bookingId,
        check.slot.startUtc,
        check.slot.endUtc,
        PRACTICE_CONFIG.schedule.bufferMinutes,
        nowIso
      );
      if (raced) {
        await db
          .prepare(`DELETE FROM bookings WHERE id = ?1`)
          .bind(bookingId)
          .run();
        return jsonResponse(
          {
            error:
              'That time was just claimed moments ago. Please choose another opening.'
          },
          409
        );
      }

      let paymentIntent;
      try {
        paymentIntent = await createBookingPaymentIntent({
          env,
          booking: draftBooking,
          session
        });
      } catch (stripeErr) {
        await db
          .prepare(`DELETE FROM bookings WHERE id = ?1`)
          .bind(bookingId)
          .run();
        throw stripeErr;
      }

      await db
        .prepare(
          `UPDATE bookings
           SET payment_provider = ?1, payment_intent_id = ?2, updated_at = ?3
           WHERE id = ?4`
        )
        .bind(
          paymentIntent.provider,
          paymentIntent.paymentIntentId,
          new Date().toISOString(),
          bookingId
        )
        .run();

      return jsonResponse(
        {
          bookingId,
          referenceCode,
          holdExpiresAt,
          amountCents: session.amountCents,
          priceFormatted: session.priceFormatted,
          currency: PRACTICE_CONFIG.currency,
          paymentMode: paymentIntent.provider,
          paymentIntentId: paymentIntent.paymentIntentId,
          clientSecret: paymentIntent.clientSecret,
          manageToken: rawManageToken
        },
        201
      );
    }

    // 3b. POST /api/bookings/release -> Cleanly release an active pending_payment hold when stepping back
    if (pathname === '/api/bookings/release' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'bookings_release',
        20,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const bookingId = String(body.bookingId || '').trim();
      const rawManageToken = String(body.manageToken || '').trim();
      if (!bookingId || !rawManageToken) {
        return jsonResponse(
          { error: 'Missing booking release credentials.' },
          400
        );
      }

      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(bookingId)
        .first();
      if (!booking) {
        return jsonResponse({ ok: true, released: true });
      }

      const providedHash = await sha256Hex(rawManageToken);
      const validToken = await timingSafeEqualStrings(
        providedHash,
        booking.manage_token_hash || ''
      );
      if (!validToken) {
        return jsonResponse({ error: 'Invalid booking release token.' }, 403);
      }

      if (booking.status === 'pending_payment') {
        await db
          .prepare(
            `UPDATE bookings
             SET status = 'cancelled', hold_expires_at = NULL, updated_at = ?1
             WHERE id = ?2 AND status = 'pending_payment'`
          )
          .bind(new Date().toISOString(), booking.id)
          .run();
        return jsonResponse({ ok: true, released: true });
      }

      return jsonResponse({
        ok: true,
        released: booking.status === 'cancelled',
        status: booking.status
      });
    }

    // 4. POST /api/bookings/confirm
    if (pathname === '/api/bookings/confirm' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'bookings_confirm',
        20,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const bookingId = String(body.bookingId || '').trim();
      const paymentIntentId = String(body.paymentIntentId || '').trim();
      const rawManageToken = String(body.manageToken || '').trim();

      if (!bookingId || !rawManageToken) {
        return jsonResponse(
          { error: 'Missing booking confirmation credentials.' },
          400
        );
      }

      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(bookingId)
        .first();
      if (!booking) {
        return jsonResponse({ error: 'Booking record not found.' }, 404);
      }

      const providedHash = await sha256Hex(rawManageToken);
      const validToken = await timingSafeEqualStrings(
        providedHash,
        booking.manage_token_hash || ''
      );
      const siteOrigin = getSiteOrigin(request, env);

      if (!validToken) {
        // Race case: Stripe webhook already confirmed & rotated manage_token_hash; acknowledge safely without leaking token
        if (
          booking.status === 'confirmed' &&
          booking.payment_provider === 'stripe' &&
          paymentIntentId &&
          paymentIntentId === booking.payment_intent_id
        ) {
          return jsonResponse({
            booking: serializeConfirmedBooking(booking, env, siteOrigin, null),
            tokenRotatedByWebhook: true
          });
        }
        return jsonResponse(
          { error: 'Invalid booking confirmation token.' },
          403
        );
      }

      if (booking.status === 'confirmed') {
        const thread = await ensureBookingMatrixThread({
          db,
          env,
          booking,
          rawManageToken
        });
        const matrixState = await loadSerializedThreadState(db, env, thread);
        return jsonResponse({
          booking: serializeConfirmedBooking(
            booking,
            env,
            siteOrigin,
            rawManageToken
          ),
          matrix: matrixState
        });
      }
      if (booking.status === 'pending_approval') {
        const thread = await ensureBookingMatrixThread({
          db,
          env,
          booking,
          rawManageToken
        });
        const matrixState = await loadSerializedThreadState(db, env, thread);
        return jsonResponse({
          booking: serializeConfirmedBooking(
            booking,
            env,
            siteOrigin,
            rawManageToken
          ),
          matrix: matrixState
        });
      }
      if (booking.status === 'cancelled') {
        return jsonResponse(
          {
            error:
              'This reservation hold expired before payment completed. Please select a new time.'
          },
          409
        );
      }

      const requestedMethod = String(body.paymentMethod || '')
        .trim()
        .toLowerCase();
      const isStripeSettlement =
        booking.payment_provider === 'stripe' &&
        requestedMethod !== 'interac' &&
        requestedMethod !== 'request';

      if (isStripeSettlement) {
        const piToVerify = paymentIntentId || booking.payment_intent_id;
        if (!piToVerify || piToVerify !== booking.payment_intent_id) {
          return jsonResponse({ error: 'PaymentIntent mismatch.' }, 400);
        }
        const stripePi = await retrieveStripePaymentIntent(env, piToVerify);
        if (stripePi.status !== 'succeeded') {
          return jsonResponse(
            {
              error: `Payment has not settled yet (status: ${stripePi.status}).`
            },
            402
          );
        }

        const { booking: confirmed, thread } =
          await finalizeBookingConfirmation({
            db,
            env,
            ctx,
            booking,
            siteOrigin,
            rawManageToken,
            diagnosisSummary: body.diagnosisSummary || null
          });
        const matrixState = thread
          ? await loadSerializedThreadState(db, env, thread)
          : null;

        return jsonResponse({
          booking: serializeConfirmedBooking(
            confirmed,
            env,
            siteOrigin,
            rawManageToken
          ),
          matrix: matrixState
        });
      }

      // Request-to-Book / Interac e-Transfer mode: never auto-confirm or disclose private coordinates.
      // Transition to pending_approval with a bounded 48-hour hold until authenticated practitioner approval.
      if (
        booking.hold_expires_at &&
        Date.parse(booking.hold_expires_at) <= Date.now()
      ) {
        await db
          .prepare(
            `UPDATE bookings SET status = 'cancelled', hold_expires_at = NULL WHERE id = ?1`
          )
          .bind(booking.id)
          .run();
        return jsonResponse(
          { error: 'Reservation hold expired. Please select a fresh time.' },
          409
        );
      }

      const nowIso = new Date().toISOString();
      const approvalExpiresAt = new Date(
        Date.now() + APPROVAL_HOLD_HOURS * 3_600_000
      ).toISOString();
      const nextProvider =
        requestedMethod === 'interac' ? 'interac' : 'request';
      const transitionRes = await db
        .prepare(
          `UPDATE bookings
           SET status = 'pending_approval',
               payment_provider = ?1,
               hold_expires_at = ?2,
               updated_at = ?3
           WHERE id = ?4 AND status = 'pending_payment'`
        )
        .bind(nextProvider, approvalExpiresAt, nowIso, booking.id)
        .run();

      const wonTransition =
        Number(transitionRes?.meta?.changes ?? transitionRes?.changes ?? 0) ===
        1;
      const pendingBooking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(booking.id)
        .first();
      const thread = await ensureBookingMatrixThread({
        db,
        env,
        booking: pendingBooking,
        rawManageToken,
        diagnosisSummary: body.diagnosisSummary || null
      });

      if (wonTransition && pendingBooking) {
        const emailTask = sendBookingNotifications({
          env,
          booking: pendingBooking,
          siteOrigin,
          rawManageToken,
          eventKind: 'confirmed'
        }).then(async (outcome) => {
          await db
            .prepare(
              `UPDATE bookings SET email_delivery_status = ?1, updated_at = ?2 WHERE id = ?3`
            )
            .bind(outcome.status, new Date().toISOString(), pendingBooking.id)
            .run();
        });
        const awaited = scheduleBackground(ctx, emailTask);
        if (awaited) await awaited;
      }

      const matrixState = await loadSerializedThreadState(db, env, thread);
      return jsonResponse({
        booking: serializeConfirmedBooking(
          pendingBooking,
          env,
          siteOrigin,
          rawManageToken
        ),
        matrix: matrixState
      });
    }

    // 5. POST /api/webhooks/stripe
    if (pathname === '/api/webhooks/stripe' && method === 'POST') {
      const webhookSecret = String(env?.STRIPE_WEBHOOK_SECRET || '').trim();
      if (!webhookSecret) {
        return jsonResponse({ error: 'Webhook secret not configured.' }, 503);
      }
      const rawBody = await readBoundedBodyText(request, 256 * 1024);
      const sigHeader = request.headers.get('Stripe-Signature') || '';
      const validSig = await verifyStripeWebhookSignature(
        rawBody,
        sigHeader,
        webhookSecret
      );
      if (!validSig) {
        return jsonResponse(
          { error: 'Invalid Stripe webhook signature.' },
          400
        );
      }

      const event = JSON.parse(rawBody);
      const pi = event?.data?.object;
      const bookingId = pi?.metadata?.booking_id;

      if (event?.type === 'payment_intent.succeeded' && bookingId) {
        const booking = await db
          .prepare(`SELECT * FROM bookings WHERE id = ?1`)
          .bind(bookingId)
          .first();
        if (booking && booking.status === 'pending_payment') {
          await finalizeBookingConfirmation({
            db,
            env,
            ctx,
            booking,
            siteOrigin: getSiteOrigin(request, env),
            rotateManageToken: true
          });
        }
      } else if (
        (event?.type === 'payment_intent.canceled' ||
          event?.type === 'payment_intent.payment_failed') &&
        bookingId
      ) {
        await db
          .prepare(
            `UPDATE bookings
             SET status = 'cancelled', hold_expires_at = NULL, updated_at = ?1
             WHERE id = ?2 AND status = 'pending_payment'`
          )
          .bind(new Date().toISOString(), bookingId)
          .run();
      }

      return jsonResponse({ received: true });
    }

    // 6. GET /api/bookings/ics (Authorization: Bearer <token>)
    if (pathname === '/api/bookings/ics' && method === 'GET') {
      const rawToken = extractBearerToken(request);
      if (!rawToken) {
        return jsonResponse(
          { error: 'Missing Authorization Bearer calendar token.' },
          401
        );
      }
      const tokenHash = await sha256Hex(rawToken);
      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE manage_token_hash = ?1`)
        .bind(tokenHash)
        .first();
      if (!booking || booking.status === 'pending_payment') {
        return jsonResponse({ error: 'Calendar invite not found.' }, 404);
      }

      const methodType = booking.status === 'cancelled' ? 'CANCEL' : 'REQUEST';
      const artifact = buildBookingCalendarArtifact({
        booking,
        env,
        siteOrigin: getSiteOrigin(request, env),
        rawManageToken: rawToken,
        method: methodType
      });

      return new Response(artifact.icsContent, {
        status: 200,
        headers: {
          'Content-Type': `text/calendar; method=${methodType}; charset=utf-8`,
          'Content-Disposition': `attachment; filename="meniscus-${booking.reference_code.toLowerCase()}.ics"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    }

    // 7. GET /api/bookings/manage (Authorization: Bearer <token>)
    if (pathname === '/api/bookings/manage' && method === 'GET') {
      const rawToken = extractBearerToken(request);
      if (!rawToken) {
        return jsonResponse(
          { error: 'Missing Authorization Bearer manage token.' },
          401
        );
      }
      const tokenHash = await sha256Hex(rawToken);
      const booking = await db
        .prepare(
          `SELECT * FROM bookings WHERE manage_token_hash = ?1 AND status != 'pending_payment'`
        )
        .bind(tokenHash)
        .first();
      if (!booking) {
        return jsonResponse(
          { error: 'Reservation link not recognized or no longer active.' },
          404
        );
      }

      const siteOrigin = getSiteOrigin(request, env);
      const thread = await ensureBookingMatrixThread({
        db,
        env,
        booking,
        rawManageToken: rawToken
      });
      const matrixState = await loadSerializedThreadState(db, env, thread);

      return jsonResponse({
        booking: serializeConfirmedBooking(booking, env, siteOrigin, rawToken),
        matrix: matrixState
      });
    }

    // 8. POST /api/bookings/reschedule
    if (pathname === '/api/bookings/reschedule' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'bookings_reschedule',
        12,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const rawToken = String(
        body.token || extractBearerToken(request) || ''
      ).trim();
      const newStartUtc = String(body.newStartUtc || '').trim();
      if (!rawToken || !newStartUtc) {
        return jsonResponse(
          { error: 'Missing reschedule token or target time.' },
          400
        );
      }

      const newStartMs = Date.parse(newStartUtc);
      if (!Number.isFinite(newStartMs)) {
        return jsonResponse({ error: 'Invalid target date and time.' }, 400);
      }

      const tokenHash = await sha256Hex(rawToken);
      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE manage_token_hash = ?1`)
        .bind(tokenHash)
        .first();
      if (!booking || booking.status !== 'confirmed') {
        return jsonResponse(
          { error: 'Only active confirmed sessions can be rescheduled.' },
          404
        );
      }

      const nowMs = Date.now();
      const cutoffMs =
        Date.parse(booking.start_utc) -
        PRACTICE_CONFIG.schedule.rescheduleWindowHours * 3_600_000;
      if (nowMs > cutoffMs) {
        return jsonResponse(
          {
            error: `Self-serve rescheduling closes ${PRACTICE_CONFIG.schedule.rescheduleWindowHours} hours before a session begins. Please reach out directly if something urgent arose.`
          },
          409
        );
      }

      if (new Date(newStartMs).toISOString() === booking.start_utc) {
        return jsonResponse(
          {
            error:
              'Please select a different time from your current reservation.'
          },
          400
        );
      }

      const rangeStartMs = newStartMs - 48 * 3_600_000;
      const rangeEndMs = newStartMs + 48 * 3_600_000;
      const [protonResult, dbBusy] = await Promise.all([
        fetchProtonBusyWindows(
          env?.PROTON_ICS_URL,
          rangeStartMs,
          rangeEndMs,
          PRACTICE_CONFIG.timezone
        ),
        fetchDbBusyIntervals(db, rangeStartMs, rangeEndMs, nowMs, booking.id)
      ]);

      const check = verifyCandidateSlot({
        sessionId: booking.session_id,
        mode: booking.mode,
        startUtc: newStartUtc,
        nowMs,
        protonBusy: protonResult.busy,
        dbBusy
      });
      if (!check.ok) {
        return jsonResponse({ error: check.reason }, 409);
      }

      const nowIso = new Date(nowMs).toISOString();
      const nextSeq = Number(booking.ics_sequence || 0) + 1;
      const clientTz = isValidTimeZone(body.clientTimezone)
        ? body.clientTimezone
        : booking.client_timezone;

      await db
        .prepare(
          `UPDATE bookings
           SET start_utc = ?1,
               end_utc = ?2,
               ics_sequence = ?3,
               client_timezone = ?4,
               updated_at = ?5
           WHERE id = ?6 AND status = 'confirmed'`
        )
        .bind(
          check.slot.startUtc,
          check.slot.endUtc,
          nextSeq,
          clientTz,
          nowIso,
          booking.id
        )
        .run();

      const updatedBooking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(booking.id)
        .first();
      const siteOrigin = getSiteOrigin(request, env);

      const emailTask = sendBookingNotifications({
        env,
        booking: updatedBooking,
        siteOrigin,
        rawManageToken: rawToken,
        eventKind: 'rescheduled'
      }).then(async (outcome) => {
        await db
          .prepare(
            `UPDATE bookings SET email_delivery_status = ?1, updated_at = ?2 WHERE id = ?3`
          )
          .bind(outcome.status, new Date().toISOString(), updatedBooking.id)
          .run();
      });

      const awaited = scheduleBackground(ctx, emailTask);
      if (awaited) await awaited;

      return jsonResponse({
        booking: serializeConfirmedBooking(
          updatedBooking,
          env,
          siteOrigin,
          rawToken
        )
      });
    }

    // 9. POST /api/inquiries (Row 02 Correspondence inside 03 Booking)
    if (pathname === '/api/inquiries' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'inquiries',
        8,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const senderName = String(body.name || '')
        .trim()
        .slice(0, 120);
      const senderEmail = String(body.email || '')
        .trim()
        .toLowerCase()
        .slice(0, 254);
      const message = String(body.message || '')
        .trim()
        .slice(0, 4000);

      if (message.length < 3) {
        return jsonResponse({ error: 'Write a few words first.' }, 400);
      }
      if (senderEmail && !isValidEmail(senderEmail)) {
        return jsonResponse(
          { error: 'Please check your reply email address.' },
          400
        );
      }

      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO inquiries (id, sender_name, sender_email, message, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5)`
        )
        .bind(id, senderName, senderEmail, message, createdAt)
        .run();

      const { thread, rawToken } = await createInquiryMatrixThread({
        db,
        env,
        inquiryId: id,
        senderName,
        senderEmail,
        message
      });
      const matrixState = await loadSerializedThreadState(
        db,
        env,
        thread,
        rawToken
      );

      const mailTask = sendInquiryNotification({
        env,
        senderName,
        senderEmail,
        message
      });
      const awaited = scheduleBackground(ctx, mailTask);
      if (awaited) await awaited;

      const siteOrigin = getSiteOrigin(request, env);
      return jsonResponse(
        {
          ok: true,
          id,
          createdAt,
          inquiryToken: rawToken,
          inquiryUrl: `${siteOrigin}/#inquiry?token=${encodeURIComponent(rawToken)}`,
          matrix: matrixState
        },
        201
      );
    }

    // 9b. Matrix UI Wrapper Endpoints:
    // GET /api/matrix/sanctuary -> Live 04 Sanctuary / Specimen 05 Nejang Circle Feed, Audio & Prescriptions
    if (pathname === '/api/matrix/sanctuary' && method === 'GET') {
      const thread = await ensureSanctuaryThread(db, env);
      const state = await loadSerializedThreadState(db, env, thread, '');
      return jsonResponse(state);
    }

    // POST /api/matrix/sanctuary/attune -> Seal Nature Codex Name & Post Check-in/Reflection into Matrix Sanctuary
    if (pathname === '/api/matrix/sanctuary/attune' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'sanctuary_attune',
        15,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const codexName = String(body.codexName || 'Quiet Moss')
        .trim()
        .slice(0, 80);
      const elementKey = String(body.element || 'earth')
        .trim()
        .slice(0, 24);
      const message = String(body.message || body.intention || '')
        .trim()
        .slice(0, 2000);
      const passcode = String(body.passcode || '').trim();

      const cfg = getMatrixConfig(env);
      if (cfg.sanctuaryPasscode) {
        const validPasscode = await timingSafeEqualStrings(
          passcode,
          cfg.sanctuaryPasscode
        );
        if (!validPasscode) {
          return jsonResponse(
            {
              error:
                'Please enter the Sanctuary passcode to post into the circle.'
            },
            403
          );
        }
      }

      const thread = await ensureSanctuaryThread(db, env);
      const formattedBody = message
        ? `[${elementKey.toUpperCase()}] ${message}`
        : `Attuned to the circle as ${codexName} (${elementKey}).`;

      await postMessageToMatrixThread({
        db,
        env,
        thread,
        senderRole: 'member',
        senderName: codexName,
        body: formattedBody
      });

      const state = await loadSerializedThreadState(db, env, thread);
      return jsonResponse(state, 201);
    }

    // GET /api/matrix/thread?channel=booking|inquiry (Authorization: Bearer <token>)
    if (pathname === '/api/matrix/thread' && method === 'GET') {
      const rawToken = extractBearerToken(request);
      const channel = String(
        url.searchParams.get('channel') || 'booking'
      ).trim();
      if (!rawToken) {
        return jsonResponse(
          { error: 'Missing Authorization Bearer thread token.' },
          401
        );
      }
      const tokenHash = await sha256Hex(rawToken);
      let thread = await db
        .prepare(`SELECT * FROM matrix_threads WHERE token_hash = ?1`)
        .bind(tokenHash)
        .first();

      if (!thread && channel === 'booking') {
        const booking = await db
          .prepare(
            `SELECT * FROM bookings WHERE manage_token_hash = ?1 AND status != 'pending_payment'`
          )
          .bind(tokenHash)
          .first();
        if (booking) {
          thread = await ensureBookingMatrixThread({
            db,
            env,
            booking,
            rawManageToken: rawToken
          });
        }
      }

      if (!thread) {
        return jsonResponse({ error: 'Sanctuary thread not found.' }, 404);
      }

      const state = await loadSerializedThreadState(db, env, thread);
      return jsonResponse(state);
    }

    // POST /api/matrix/thread/message -> Send a message from 1:1 Client Sanctuary (#manage) or 02 Correspondence
    if (pathname === '/api/matrix/thread/message' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'thread_message',
        30,
        5 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const rawToken = String(
        body.token || extractBearerToken(request) || ''
      ).trim();
      const message = String(body.message || '')
        .trim()
        .slice(0, 4000);
      const senderName = String(body.senderName || '')
        .trim()
        .slice(0, 120);

      if (!rawToken) {
        return jsonResponse({ error: 'Missing thread token.' }, 400);
      }
      if (message.length < 1) {
        return jsonResponse({ error: 'Please write a message first.' }, 400);
      }

      const tokenHash = await sha256Hex(rawToken);
      let thread = await db
        .prepare(`SELECT * FROM matrix_threads WHERE token_hash = ?1`)
        .bind(tokenHash)
        .first();

      if (!thread) {
        const booking = await db
          .prepare(
            `SELECT * FROM bookings WHERE manage_token_hash = ?1 AND status != 'pending_payment'`
          )
          .bind(tokenHash)
          .first();
        if (booking) {
          thread = await ensureBookingMatrixThread({
            db,
            env,
            booking,
            rawManageToken: rawToken
          });
        }
      }

      if (!thread) {
        return jsonResponse({ error: 'Sanctuary thread not found.' }, 404);
      }

      await postMessageToMatrixThread({
        db,
        env,
        thread,
        senderRole: 'client',
        senderName: senderName || thread.participant_name || 'Client',
        body: message
      });

      const state = await loadSerializedThreadState(db, env, thread);
      return jsonResponse(state, 201);
    }

    // POST /api/matrix/connect-id -> Connect personal @user:matrix.org ID for direct Element room invite
    if (pathname === '/api/matrix/connect-id' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'matrix_connect_id',
        10,
        10 * 60_000
      );
      if (limited) return limited;

      const body = await readJsonBody(request);
      const matrixUserId = String(body.matrixUserId || '').trim();
      const channel = String(body.channel || 'sanctuary').trim();
      const rawToken = String(
        body.token || extractBearerToken(request) || ''
      ).trim();
      const passcode = String(body.passcode || '').trim();

      let thread = null;
      if (channel === 'sanctuary') {
        const cfg = getMatrixConfig(env);
        if (cfg.sanctuaryPasscode) {
          const validPasscode = await timingSafeEqualStrings(
            passcode,
            cfg.sanctuaryPasscode
          );
          if (!validPasscode) {
            return jsonResponse(
              {
                error:
                  'Please enter the Sanctuary passcode to request a room invite.'
              },
              403
            );
          }
        }
        thread = await ensureSanctuaryThread(db, env);
      } else if (rawToken) {
        const tokenHash = await sha256Hex(rawToken);
        thread = await db
          .prepare(`SELECT * FROM matrix_threads WHERE token_hash = ?1`)
          .bind(tokenHash)
          .first();
      }

      if (!thread) {
        return jsonResponse(
          { error: 'Could not locate Sanctuary thread to connect Matrix ID.' },
          404
        );
      }

      const connected = await connectClientMatrixId({
        db,
        env,
        thread,
        matrixUserId
      });
      const state = await loadSerializedThreadState(db, env, connected.thread);

      return jsonResponse({
        ok: true,
        matrixUserId: connected.matrixUserId,
        dedicatedRoomId: connected.dedicatedRoomId,
        inviteMode: connected.inviteMode,
        matrix: state
      });
    }

    // POST /api/matrix/simulate-element -> Practitioner Element reply simulator (strictly authenticated & opt-in)
    if (pathname === '/api/matrix/simulate-element' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'practitioner_ops',
        30,
        10 * 60_000
      );
      if (limited) return limited;

      const auth = await authenticatePractitioner(request, env);
      if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

      if (
        String(env?.ENABLE_ELEMENT_SIMULATOR || '')
          .trim()
          .toLowerCase() !== 'true'
      ) {
        return jsonResponse(
          {
            error:
              'Element simulator is disabled. Set ENABLE_ELEMENT_SIMULATOR=true to enable it.'
          },
          403
        );
      }

      const body = await readJsonBody(request);
      const rawToken = String(body.token || '').trim();
      const channel = String(
        body.channel || (rawToken ? 'token' : 'sanctuary')
      ).trim();
      const message = String(body.message || '').trim();
      const includeAudio = Boolean(body.includeAudio);

      let thread = null;
      if (rawToken) {
        const tokenHash = await sha256Hex(rawToken);
        thread = await db
          .prepare(`SELECT * FROM matrix_threads WHERE token_hash = ?1`)
          .bind(tokenHash)
          .first();
      }
      if (!thread || channel === 'sanctuary') {
        thread = await ensureSanctuaryThread(db, env);
      }

      const outcome = await postMessageToMatrixThread({
        db,
        env,
        thread,
        senderRole: 'practitioner',
        senderName: PRACTICE_CONFIG.practitionerName,
        body: message,
        mediaUrl: includeAudio ? '/api/matrix/demo-audio.wav' : '',
        mediaMime: includeAudio ? 'audio/wav' : '',
        mediaDurationMs: includeAudio ? 4000 : 0
      });

      const state = await loadSerializedThreadState(db, env, thread);
      return jsonResponse({
        ok: true,
        commandResult: outcome.commandResult || null,
        matrix: state
      });
    }

    // 10. Practitioner Action Links (HMAC-SHA256 safe GET inspection + explicit POST execution)
    if (pathname === '/api/practitioner/action' && method === 'GET') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'practitioner_ops',
        30,
        10 * 60_000
      );
      if (limited) return limited;

      const secret = String(env?.PRACTITIONER_SECRET || '').trim();
      if (!secret) {
        return jsonResponse(
          {
            ok: false,
            error: 'PRACTITIONER_SECRET is not configured on this Worker.'
          },
          503
        );
      }

      const token =
        extractBearerToken(request) ||
        String(url.searchParams.get('token') || '').trim();
      const ver = await verifyPractitionerActionToken({ token, secret });
      if (!ver.ok) {
        return jsonResponse(
          {
            ok: false,
            expired: Boolean(ver.expired),
            action: ver.action || null,
            error: ver.error
          },
          ver.expired ? 410 : 403
        );
      }

      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(ver.bookingId)
        .first();
      if (!booking) {
        return jsonResponse({ ok: false, error: 'Booking not found.' }, 404);
      }

      const holdExpired = Boolean(
        booking.hold_expires_at &&
          Date.parse(booking.hold_expires_at) <= Date.now()
      );
      const canExecute = booking.status === 'pending_approval' && !holdExpired;

      return jsonResponse({
        ok: true,
        action: ver.action,
        canExecute,
        holdExpired,
        expiresAt: new Date(ver.expMs).toISOString(),
        booking: {
          id: booking.id,
          referenceCode: booking.reference_code,
          status: booking.status,
          sessionId: booking.session_id,
          sessionTitle: booking.session_title,
          mode: booking.mode,
          durationMinutes: booking.duration_minutes,
          priceFormatted: `$${(booking.amount_cents / 100).toFixed(0)} ${booking.currency}`,
          startUtc: booking.start_utc,
          endUtc: booking.end_utc,
          clientTimezone: booking.client_timezone,
          practiceTimezone: PRACTICE_CONFIG.timezone,
          clientName: booking.client_name,
          clientEmail: booking.client_email,
          clientPhone: booking.client_phone || '',
          intakeIntention: booking.intake_intention,
          intakeCareNotes: booking.intake_care_notes || '',
          holdExpiresAt: booking.hold_expires_at || null
        }
      });
    }

    if (pathname === '/api/practitioner/action' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'practitioner_ops',
        30,
        10 * 60_000
      );
      if (limited) return limited;

      const secret = String(env?.PRACTITIONER_SECRET || '').trim();
      if (!secret) {
        return jsonResponse(
          { error: 'PRACTITIONER_SECRET is not configured on this Worker.' },
          503
        );
      }

      const body = await readJsonBody(request);
      const token = String(
        body.token || extractBearerToken(request) || ''
      ).trim();
      const ver = await verifyPractitionerActionToken({ token, secret });
      if (!ver.ok) {
        return jsonResponse(
          { error: ver.error, expired: Boolean(ver.expired) },
          ver.expired ? 410 : 403
        );
      }

      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(ver.bookingId)
        .first();
      if (!booking) {
        return jsonResponse({ error: 'Booking not found.' }, 404);
      }

      if (booking.status !== 'pending_approval') {
        return jsonResponse(
          {
            error: `This booking has already been processed (status: ${booking.status}).`,
            status: booking.status
          },
          409
        );
      }

      if (
        booking.hold_expires_at &&
        Date.parse(booking.hold_expires_at) <= Date.now()
      ) {
        await db
          .prepare(
            `UPDATE bookings SET status = 'cancelled', hold_expires_at = NULL, updated_at = ?1 WHERE id = ?2 AND status = 'pending_approval'`
          )
          .bind(new Date().toISOString(), booking.id)
          .run();
        return jsonResponse(
          {
            error: 'This hold has expired and can no longer be processed.',
            expired: true,
            status: 'cancelled'
          },
          410
        );
      }

      const siteOrigin = getSiteOrigin(request, env);

      if (ver.action === 'approve') {
        const {
          booking: confirmed,
          rawManageToken,
          wonTransition
        } = await finalizeBookingConfirmation({
          db,
          env,
          ctx,
          booking,
          siteOrigin,
          fromStatus: 'pending_approval',
          rotateManageToken: true
        });
        if (!wonTransition) {
          return jsonResponse(
            {
              error: 'This booking was already processed.',
              status: confirmed?.status || 'unknown'
            },
            409
          );
        }
        return jsonResponse({
          ok: true,
          action: 'approve',
          booking: serializeConfirmedBooking(
            confirmed,
            env,
            siteOrigin,
            rawManageToken
          )
        });
      }

      const declineReason = String(body.reason || '')
        .trim()
        .slice(0, 600);
      const nextSeq = Number(booking.ics_sequence || 0) + 1;
      const updateRes = await db
        .prepare(
          `UPDATE bookings
           SET status = 'cancelled', ics_sequence = ?1, hold_expires_at = NULL, updated_at = ?2
           WHERE id = ?3 AND status = 'pending_approval'`
        )
        .bind(nextSeq, new Date().toISOString(), booking.id)
        .run();

      const wonDecline =
        Number(updateRes?.meta?.changes ?? updateRes?.changes ?? 0) === 1;
      if (!wonDecline) {
        return jsonResponse(
          { error: 'This booking was already processed.' },
          409
        );
      }

      const cancelled = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(booking.id)
        .first();
      const cancelTask = sendBookingNotifications({
        env,
        booking: cancelled,
        siteOrigin,
        rawManageToken: null,
        eventKind: 'cancelled',
        declineReason
      });
      const awaited = scheduleBackground(ctx, cancelTask);
      if (awaited) await awaited;

      return jsonResponse({
        ok: true,
        action: 'decline',
        referenceCode: cancelled.reference_code,
        status: cancelled.status,
        reason: declineReason
      });
    }

    // 10b. Practitioner Secret-Token Endpoints: GET /api/practitioner/bookings, POST /approve, POST /cancel
    if (pathname === '/api/practitioner/bookings' && method === 'GET') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'practitioner_ops',
        30,
        10 * 60_000
      );
      if (limited) return limited;

      const auth = await authenticatePractitioner(request, env);
      if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

      // Lazily expire stale holds before reading queue
      const nowIso = new Date().toISOString();
      await db
        .prepare(
          `UPDATE bookings
           SET status = 'cancelled', hold_expires_at = NULL, updated_at = ?1
           WHERE status IN ('pending_payment', 'pending_approval')
             AND hold_expires_at IS NOT NULL
             AND hold_expires_at <= ?1`
        )
        .bind(nowIso)
        .run();

      const statusFilter = url.searchParams.get('status') || 'confirmed';
      const limit = Math.min(
        200,
        Math.max(1, Number(url.searchParams.get('limit') || 50))
      );

      const rows = await db
        .prepare(
          `SELECT
             id, reference_code, session_id, session_title, mode,
             duration_minutes, amount_cents, currency, start_utc, end_utc,
             hold_expires_at, client_timezone, client_name, client_email, client_phone,
             intake_intention, intake_care_notes, status, payment_provider,
             email_delivery_status, created_at, updated_at
           FROM bookings
           WHERE (?1 = 'all' OR status = ?1)
           ORDER BY start_utc ASC
           LIMIT ?2`
        )
        .bind(statusFilter, limit)
        .all();

      const inquiries = await db
        .prepare(`SELECT * FROM inquiries ORDER BY created_at DESC LIMIT 30`)
        .all();

      await ensureWaitlistTable(db);
      const waitlist = await db
        .prepare(
          `SELECT * FROM waitlist_entries ORDER BY created_at DESC LIMIT 30`
        )
        .all();

      return jsonResponse({
        practiceTimezone: PRACTICE_CONFIG.timezone,
        bookings: rows?.results || [],
        inquiries: inquiries?.results || [],
        waitlist: waitlist?.results || []
      });
    }

    if (
      pathname === '/api/practitioner/bookings/approve' &&
      method === 'POST'
    ) {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'practitioner_ops',
        30,
        10 * 60_000
      );
      if (limited) return limited;

      const auth = await authenticatePractitioner(request, env);
      if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

      const body = await readJsonBody(request);
      const referenceOrId = String(
        body.bookingId || body.referenceCode || ''
      ).trim();
      if (!referenceOrId) {
        return jsonResponse(
          { error: 'Provide bookingId or referenceCode.' },
          400
        );
      }

      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1 OR reference_code = ?1`)
        .bind(referenceOrId)
        .first();
      if (!booking) {
        return jsonResponse({ error: 'Booking not found.' }, 404);
      }

      const siteOrigin = getSiteOrigin(request, env);
      if (booking.status === 'confirmed') {
        return jsonResponse({
          ok: true,
          booking: serializeConfirmedBooking(booking, env, siteOrigin, null)
        });
      }
      if (booking.status !== 'pending_approval') {
        return jsonResponse(
          { error: `Cannot approve booking with status ${booking.status}.` },
          409
        );
      }

      const { booking: confirmed, rawManageToken } =
        await finalizeBookingConfirmation({
          db,
          env,
          ctx,
          booking,
          siteOrigin,
          fromStatus: 'pending_approval',
          rotateManageToken: true
        });

      return jsonResponse({
        ok: true,
        booking: serializeConfirmedBooking(
          confirmed,
          env,
          siteOrigin,
          rawManageToken
        )
      });
    }

    if (pathname === '/api/practitioner/bookings/cancel' && method === 'POST') {
      const limited = await enforceRateLimit(
        db,
        request,
        env,
        'practitioner_ops',
        30,
        10 * 60_000
      );
      if (limited) return limited;

      const auth = await authenticatePractitioner(request, env);
      if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

      const body = await readJsonBody(request);
      const referenceOrId = String(
        body.bookingId || body.referenceCode || ''
      ).trim();
      if (!referenceOrId) {
        return jsonResponse(
          { error: 'Provide bookingId or referenceCode.' },
          400
        );
      }

      const booking = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1 OR reference_code = ?1`)
        .bind(referenceOrId)
        .first();
      if (!booking) {
        return jsonResponse({ error: 'Booking not found.' }, 404);
      }

      const declineReason = String(body.reason || '')
        .trim()
        .slice(0, 600);
      const nextSeq = Number(booking.ics_sequence || 0) + 1;
      await db
        .prepare(
          `UPDATE bookings
           SET status = 'cancelled', ics_sequence = ?1, hold_expires_at = NULL, updated_at = ?2
           WHERE id = ?3`
        )
        .bind(nextSeq, new Date().toISOString(), booking.id)
        .run();

      const cancelled = await db
        .prepare(`SELECT * FROM bookings WHERE id = ?1`)
        .bind(booking.id)
        .first();
      const cancelTask = sendBookingNotifications({
        env,
        booking: cancelled,
        siteOrigin: getSiteOrigin(request, env),
        rawManageToken: null,
        eventKind: 'cancelled',
        declineReason
      });
      const awaited = scheduleBackground(ctx, cancelTask);
      if (awaited) await awaited;

      return jsonResponse({
        ok: true,
        referenceCode: cancelled.reference_code,
        status: cancelled.status,
        reason: declineReason
      });
    }

    return jsonResponse({ error: 'API route not found.' }, 404);
  } catch (err) {
    const status = err?.status || 500;
    console.error(
      JSON.stringify({
        event: 'api_error',
        path: pathname,
        method,
        status,
        message: err?.message || String(err)
      })
    );
    return jsonResponse(
      { error: status < 500 ? err.message : 'Internal booking service error.' },
      status
    );
  }
}
