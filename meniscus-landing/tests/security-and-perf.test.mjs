import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalD1 } from '../src/local-d1.js';
import { handleApiRequest } from '../src/router.js';
import { parseIcsBusyWindows } from '../src/ics.js';
import { isValidTimeZone } from '../src/time.js';
import { buildBookingCalendarArtifact } from '../src/email.js';
import {
  getMatrixConfig,
  buildMatrixEventStatements,
  ensureSanctuaryThread,
  loadSerializedThreadState
} from '../src/matrix.js';
import { createBookingPaymentIntent } from '../src/stripe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const migrationPath = path.join(pkgRoot, 'migrations', '0001_init.sql');

function makeTestEnv(overrides = {}) {
  const db = createLocalD1(':memory:', migrationPath);
  return {
    DB: db,
    SITE_ORIGIN: 'https://air.meniscus.space',
    ONLINE_ROOM_URL: 'https://secret-room.example.test/private-123',
    SANCTUARY_ADDRESS: '42 Secret Cedar Lane, Montreal QC',
    PRACTITIONER_SECRET: 'test-practitioner-secret-key',
    SANCTUARY_PASSCODE: 'quiet-water-42',
    ...overrides
  };
}

async function getFirstOpenSlot(env) {
  const now = new Date();
  for (let offset = 0; offset < 3; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const monthStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const res = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=ongoing&mode=online&month=${monthStr}`),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    const dates = Object.keys(data.days || {});
    if (dates.length > 0 && data.days[dates[0]].length > 0) {
      return data.days[dates[0]][0].startUtc;
    }
  }
  throw new Error('Expected at least one open availability slot in next 3 months');
}

test('Booking hold lifecycle: release, pending_approval privacy, Bearer auth, and practitioner approval rotation', async () => {
  const env = makeTestEnv();
  try {
    const startUtc = await getFirstOpenSlot(env);

    // 1. Create hold
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.1'
        },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc,
          clientName: 'Sora "River"\r\nInjected',
          clientEmail: 'sora@example.com',
          intakeIntention: 'Steadying breath and easing jaw tension.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();
    assert.ok(hold.bookingId);
    assert.ok(hold.manageToken);

    // 2. Release hold via POST /api/bookings/release
    const releaseRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/release', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.1'
        },
        body: JSON.stringify({ bookingId: hold.bookingId, manageToken: hold.manageToken })
      }),
      env
    );
    assert.equal(releaseRes.status, 200);
    assert.equal((await releaseRes.json()).released, true);

    // 3. Re-claim freed slot and submit Request-to-Book -> pending_approval without private room URL
    const intent2Res = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.2'
        },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc,
          clientName: 'Sora "River"',
          clientEmail: 'sora@example.com',
          intakeIntention: 'Breath pacing and nervous-system settling.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intent2Res.status, 201);
    const hold2 = await intent2Res.json();

    const confirmRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.2'
        },
        body: JSON.stringify({
          bookingId: hold2.bookingId,
          paymentIntentId: hold2.paymentIntentId,
          manageToken: hold2.manageToken,
          paymentMethod: 'request'
        })
      }),
      env
    );
    assert.equal(confirmRes.status, 200);
    const confirmedData = await confirmRes.json();
    assert.equal(confirmedData.booking.status, 'pending_approval');
    assert.equal(confirmedData.booking.setting, null);
    assert.equal(confirmedData.booking.icsDownloadPath, '/api/bookings/ics');
    assert.equal(JSON.stringify(confirmedData).includes('secret-room.example.test'), false);

    // 4. Query-string tokens are rejected on /api/bookings/manage and /api/bookings/ics; Bearer succeeds
    const qsManage = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/bookings/manage?token=${encodeURIComponent(hold2.manageToken)}`),
      env
    );
    assert.equal(qsManage.status, 401);

    const bearerManage = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${hold2.manageToken}` }
      }),
      env
    );
    assert.equal(bearerManage.status, 200);
    const managePayload = await bearerManage.json();
    assert.equal(managePayload.booking.status, 'pending_approval');
    assert.equal(managePayload.booking.setting, null);

    const qsIcs = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/bookings/ics?token=${encodeURIComponent(hold2.manageToken)}`),
      env
    );
    assert.equal(qsIcs.status, 401);

    const bearerIcs = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/ics', {
        headers: { Authorization: `Bearer ${hold2.manageToken}` }
      }),
      env
    );
    assert.equal(bearerIcs.status, 200);
    const icsText = await bearerIcs.text();
    assert.equal(icsText.includes('secret-room.example.test'), false);
    assert.match(icsText, /CN="Sora River"/);

    // 5. Practitioner approval requires auth, transitions to confirmed, reveals coordinates & rotates token
    const unauthApprove = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: hold2.bookingId })
      }),
      env
    );
    assert.equal(unauthApprove.status, 401);

    const authApprove = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`
        },
        body: JSON.stringify({ bookingId: hold2.bookingId })
      }),
      env
    );
    assert.equal(authApprove.status, 200);
    const approved = await authApprove.json();
    assert.equal(approved.booking.status, 'confirmed');
    assert.ok(approved.booking.setting.locationLine.includes('secret-room.example.test'));

    // Old manage token is invalidated by rotation (hash lookup misses -> 404)
    const staleManage = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${hold2.manageToken}` }
      }),
      env
    );
    assert.equal(staleManage.status, 404);
  } finally {
    env.DB.close();
  }
});

test('POST /api/bookings/release auth, idempotency, and Stripe 3DS confirmation contract', async () => {
  const env = makeTestEnv({
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_fake'
  });
  const origFetch = globalThis.fetch;
  let piCounter = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith('/v1/payment_intents') && opts?.method === 'POST') {
      const piId = `pi_test_3ds_${++piCounter}`;
      return new Response(
        JSON.stringify({ id: piId, client_secret: `${piId}_secret_xyz`, status: 'requires_payment_method' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const piMatch = /\/v1\/payment_intents\/(pi_test_3ds_\d+)$/.exec(u);
    if (piMatch) {
      return new Response(
        JSON.stringify({ id: piMatch[1], status: 'succeeded', amount: 16500, currency: 'cad' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return origFetch(url, opts);
  };
  try {
    const startUtc = await getFirstOpenSlot(env);

    // Create a pending_payment hold
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc,
          clientName: 'Lina',
          clientEmail: 'lina@example.com',
          intakeIntention: 'Grounding breathwork and shoulder release.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();
    assert.equal(hold.paymentMode, 'stripe');

    // Wrong manageToken -> 403
    const badRelease = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({ bookingId: hold.bookingId, manageToken: 'wrong-token' })
      }),
      env
    );
    assert.equal(badRelease.status, 403);

    // First release -> 200, clears hold_expires_at and cancels pending_payment
    const release1 = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({ bookingId: hold.bookingId, manageToken: hold.manageToken })
      }),
      env
    );
    assert.equal(release1.status, 200);
    assert.equal((await release1.json()).released, true);

    const rowAfterRelease = await env.DB.prepare(`SELECT status, hold_expires_at FROM bookings WHERE id = ?1`)
      .bind(hold.bookingId)
      .first();
    assert.equal(rowAfterRelease.status, 'cancelled');
    assert.equal(rowAfterRelease.hold_expires_at, null);

    // Second release (idempotent) -> 200
    const release2 = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({ bookingId: hold.bookingId, manageToken: hold.manageToken })
      }),
      env
    );
    assert.equal(release2.status, 200);
    assert.equal((await release2.json()).released, true);

    // Re-hold same freed slot and confirm via Stripe 3DS return
    const intent2Res = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.78' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc,
          clientName: 'Lina',
          clientEmail: 'lina@example.com',
          intakeIntention: 'Grounding breathwork and shoulder release.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intent2Res.status, 201);
    const hold2 = await intent2Res.json();

    const confirm3ds = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.78' },
        body: JSON.stringify({
          bookingId: hold2.bookingId,
          paymentIntentId: hold2.paymentIntentId,
          manageToken: hold2.manageToken,
          paymentMethod: 'stripe'
        })
      }),
      env
    );
    assert.equal(confirm3ds.status, 200);
    const confirmed = await confirm3ds.json();
    assert.equal(confirmed.booking.status, 'confirmed');
    assert.equal(confirmed.booking.paymentProvider, 'stripe');

    // Releasing an already-confirmed booking must NOT cancel it
    const releaseConfirmed = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.78' },
        body: JSON.stringify({ bookingId: hold2.bookingId, manageToken: hold2.manageToken })
      }),
      env
    );
    assert.equal(releaseConfirmed.status, 200);
    const relConfData = await releaseConfirmed.json();
    assert.equal(relConfData.released, false);
    assert.equal(relConfData.status, 'confirmed');
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

test('Stripe createBookingPaymentIntent omits metadata[manage_token]', async () => {
  let capturedBody = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    capturedBody = String(opts?.body || '');
    return new Response(
      JSON.stringify({ id: 'pi_test_123', client_secret: 'pi_test_123_secret_abc' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    const res = await createBookingPaymentIntent({
      env: {
        STRIPE_SECRET_KEY: 'sk_test_fake',
        STRIPE_PUBLISHABLE_KEY: 'pk_test_fake'
      },
      booking: {
        id: 'bk_1',
        referenceCode: 'MN-TEST',
        clientEmail: 'a@example.com',
        mode: 'online',
        startUtc: '2026-07-01T15:00:00.000Z',
        rawManageToken: 'super-secret-token-must-not-leak'
      },
      session: { id: 'ongoing', title: 'Breath & Movement', amountCents: 16500 }
    });
    assert.equal(res.paymentIntentId, 'pi_test_123');
    assert.equal(capturedBody.includes('manage_token'), false);
    assert.equal(capturedBody.includes('super-secret-token-must-not-leak'), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Matrix security: fail-closed practitioner role, no control-room fallback, simulate-element localhost auth, and media allowlist', async () => {
  const env = makeTestEnv({
    MATRIX_ACCESS_TOKEN: 'mat_secret',
    MATRIX_CONTROL_ROOM_ID: '!control:matrix.org'
  });
  try {
    // 1. No silent fallback from sanctuaryRoomId to controlRoomId
    const cfg = getMatrixConfig(env);
    assert.equal(cfg.sanctuaryRoomId, '');

    // 2. simulate-element must reject unauthenticated calls even on localhost
    const localSim = await handleApiRequest(
      new Request('http://localhost:4173/api/matrix/simulate-element', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'sanctuary', body: '!block 2026-08-01' })
      }),
      env
    );
    assert.equal(localSim.status, 401);

    // 3. connect-id on sanctuary enforces passcode and refuses control-room fallback
    const noPassConnect = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.30' },
        body: JSON.stringify({ channel: 'sanctuary', matrixUserId: '@alice:matrix.org' })
      }),
      env
    );
    assert.equal(noPassConnect.status, 403);

    const passButNoSanctuaryRoom = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.31' },
        body: JSON.stringify({
          channel: 'sanctuary',
          matrixUserId: '@alice:matrix.org',
          passcode: 'quiet-water-42'
        })
      }),
      env
    );
    assert.equal(passButNoSanctuaryRoom.status, 503);

    // 4. Fail-closed isPractitioner when MATRIX_PRACTITIONER_USER_ID is empty
    const sanctuaryThread = await ensureSanctuaryThread(env.DB, env);
    const stmts = buildMatrixEventStatements(
      env.DB,
      { practitionerUserId: '' },
      sanctuaryThread,
      {
        type: 'm.room.message',
        event_id: '$ev_fail_closed',
        sender: '@random:matrix.org',
        origin_server_ts: Date.now(),
        content: { body: '!rx Should not be practitioner', msgtype: 'm.text' }
      }
    );
    assert.equal(stmts.length, 1);
    await stmts[0].run();
    const saved = await env.DB.prepare(`SELECT sender_role, is_pinned FROM matrix_messages WHERE matrix_event_id = ?1`)
      .bind('$ev_fail_closed')
      .first();
    assert.equal(saved.sender_role, 'member');
    assert.equal(saved.is_pinned, 0);

    // 5. Bounded loadSerializedThreadState (<=50 stream, <=20 pinned, zero duplicate rows)
    const now = Date.now();
    const insertStmts = [];
    for (let i = 0; i < 65; i++) {
      insertStmts.push(
        env.DB
          .prepare(
            `INSERT INTO matrix_messages (
              id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
              msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
            ) VALUES (?1, ?2, ?3, 'client', 'Member', '', 'text', '', '', ?4, '', '', 0, 0, ?5)`
          )
          .bind(`msg_${i}`, sanctuaryThread.id, `$ev_s_${i}`, `Stream note ${i}`, new Date(now + i * 1000).toISOString())
      );
    }
    for (let i = 0; i < 25; i++) {
      insertStmts.push(
        env.DB
          .prepare(
            `INSERT INTO matrix_messages (
              id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
              msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
            ) VALUES (?1, ?2, ?3, 'practitioner', 'Meniscus', '', 'prescription', 'nejang', ?4, ?5, '', '', 0, 1, ?6)`
          )
          .bind(
            `rx_${i}`,
            sanctuaryThread.id,
            `$ev_rx_${i}`,
            `Rx ${i}`,
            `Prescription ${i}`,
            new Date(now + (100 + i) * 1000).toISOString()
          )
      );
    }
    await env.DB.batch(insertStmts);
    const threadState = await loadSerializedThreadState(env.DB, env, sanctuaryThread);
    assert.ok(threadState.messages.length <= 50);
    assert.ok(threadState.pinnedPrescriptions.length <= 20);
    const streamIds = new Set(threadState.messages.map(m => m.id));
    for (const rx of threadState.pinnedPrescriptions) {
      assert.equal(streamIds.has(rx.id), false);
    }

    // 6. Media proxy blocks unreferenced mxc:// (404), blocks HTML/SVG (415), allows audio with sandbox CSP
    const unlistedMedia = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/media?mxc=mxc://matrix.org/not-in-db'),
      env
    );
    assert.equal(unlistedMedia.status, 404);

    await env.DB
      .prepare(
        `INSERT INTO matrix_messages (
          id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
          msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
        ) VALUES ('aud_1', ?1, '$ev_aud_1', 'practitioner', 'Meniscus', '', 'audio', 'ngakso', 'Tone', 'Voice', 'mxc://matrix.org/audio123', 'audio/ogg', 5000, 1, ?2)`
      )
      .bind(sanctuaryThread.id, new Date().toISOString())
      .run();

    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response('<svg onload="alert(1)"/>', { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
      const badMimeRes = await handleApiRequest(
        new Request('https://air.meniscus.space/api/matrix/media?mxc=mxc://matrix.org/audio123'),
        env
      );
      assert.equal(badMimeRes.status, 415);

      globalThis.fetch = async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'Content-Type': 'audio/ogg' } });
      const okAudioRes = await handleApiRequest(
        new Request('https://air.meniscus.space/api/matrix/media?mxc=mxc://matrix.org/audio123'),
        env
      );
      assert.equal(okAudioRes.status, 200);
      assert.equal(okAudioRes.headers.get('Content-Disposition'), 'attachment');
      assert.equal(
        okAudioRes.headers.get('Content-Security-Policy'),
        "default-src 'none'; frame-ancestors 'none'; sandbox"
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  } finally {
    env.DB.close();
  }
});

test('ICS RRULE fast-forward, EXDATE, timezone cache, header sanitization & _headers security contract', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'DTSTART:20180101T140000Z',
    'DTEND:20180101T150000Z',
    'RRULE:FREQ=DAILY',
    'EXDATE:20260702T140000Z',
    'SUMMARY:Daily meditation',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART:20180103T160000Z',
    'DTEND:20180103T170000Z',
    'RRULE:FREQ=WEEKLY;INTERVAL=2',
    'SUMMARY:Biweekly block',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const rangeStart = Date.UTC(2026, 6, 1, 0, 0, 0);
  const rangeEnd = Date.UTC(2026, 6, 10, 0, 0, 0);
  const t0 = performance.now();
  const windows = parseIcsBusyWindows(ics, rangeStart, rangeEnd, 'America/Toronto');
  const elapsedMs = performance.now() - t0;

  assert.ok(elapsedMs < 150, `Expected fast-forwarded RRULE <150ms, took ${elapsedMs}ms`);
  // July 1..9 daily = 9 days minus EXDATE July 2 = 8 daily occurrences
  const dailyHits = windows.filter(w => new Date(w.startMs).getUTCHours() === 14);
  assert.equal(dailyHits.length, 8);
  assert.equal(
    dailyHits.some(w => new Date(w.startMs).toISOString().startsWith('2026-07-02')),
    false
  );
  // Bounded COUNT=3 rule from 2018 must produce 0 occurrences in 2026
  const countedIcs = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART:20180101T140000Z',
    'DTEND:20180101T150000Z',
    'RRULE:FREQ=DAILY;COUNT=3',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  assert.equal(parseIcsBusyWindows(countedIcs, rangeStart, rangeEnd, 'America/Toronto').length, 0);

  // Cached timezone validation
  assert.equal(isValidTimeZone('America/Toronto'), true);
  assert.equal(isValidTimeZone('America/Toronto'), true);
  assert.equal(isValidTimeZone('Mars/Olympus_Mons'), false);

  // RFC 5545 CN quoting and status-gated coordinates in ICS artifact
  const pendingIcs = buildBookingCalendarArtifact({
    env: { ONLINE_ROOM_URL: 'https://secret.example/room' },
    booking: {
      ics_uid: 'u1@meniscus.space',
      ics_sequence: 0,
      status: 'pending_approval',
      session_title: 'Breath & Movement',
      mode: 'online',
      reference_code: 'MN-1234',
      start_utc: '2026-07-05T15:00:00.000Z',
      end_utc: '2026-07-05T16:15:00.000Z',
      client_name: 'Ari; "Blue"\r\nLine',
      client_email: 'ari@example.com'
    },
    siteOrigin: 'https://air.meniscus.space',
    rawManageToken: 'tok123'
  });
  assert.equal(pendingIcs.icsContent.includes('https://secret.example/room'), false);
  assert.match(pendingIcs.icsContent, /CN="Ari; Blue Line"/);

  const headersText = readFileSync(path.join(pkgRoot, 'public', '_headers'), 'utf8');
  assert.match(headersText, /Strict-Transport-Security:\s*max-age=31536000/i);
  assert.match(headersText, /Content-Security-Policy:/i);
  assert.match(headersText, /media-src 'self' blob:/i);
  assert.match(headersText, /\/assets\/\*/);
  assert.match(headersText, /immutable/i);
});
