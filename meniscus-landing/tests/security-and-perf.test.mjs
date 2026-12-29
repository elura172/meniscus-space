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
  createInquiryMatrixThread,
  postMessageToMatrixThread,
  connectClientMatrixId,
  syncControlRoomCommands,
  syncThreadFromHomeserver,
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

test('Matrix simulate-element enforces Bearer auth, opt-in flag, and strict application/json Content-Type across localhost and 127.0.0.1', async () => {
  const envWithSecret = makeTestEnv({ ENABLE_ELEMENT_SIMULATOR: 'true' });
  const envWithoutSecret = makeTestEnv({ PRACTITIONER_SECRET: '', ENABLE_ELEMENT_SIMULATOR: 'true' });
  const envDisabled = makeTestEnv();

  try {
    for (const origin of ['http://localhost:4173', 'http://127.0.0.1:4173']) {
      // Missing Authorization with PRACTITIONER_SECRET configured -> 401
      const unauthRes = await handleApiRequest(
        new Request(`${origin}/api/matrix/simulate-element`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel: 'sanctuary', message: '!block 2026-08-01' })
        }),
        envWithSecret
      );
      assert.equal(unauthRes.status, 401, `Expected 401 for unauthenticated ${origin}`);

      // Missing Authorization with PRACTITIONER_SECRET unset -> 503
      const unsetRes = await handleApiRequest(
        new Request(`${origin}/api/matrix/simulate-element`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel: 'sanctuary', message: '!block 2026-08-01' })
        }),
        envWithoutSecret
      );
      assert.equal(unsetRes.status, 503, `Expected 503 when PRACTITIONER_SECRET is unset for ${origin}`);

      // Invalid Bearer token -> 403
      const badTokenRes = await handleApiRequest(
        new Request(`${origin}/api/matrix/simulate-element`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer wrong-practitioner-secret'
          },
          body: JSON.stringify({ channel: 'sanctuary', message: 'Unauthorized note' })
        }),
        envWithSecret
      );
      assert.equal(badTokenRes.status, 403, `Expected 403 for invalid Bearer token on ${origin}`);
    }

    // Valid Bearer token when ENABLE_ELEMENT_SIMULATOR is unset -> 403
    const disabledRes = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/matrix/simulate-element', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${envDisabled.PRACTITIONER_SECRET}`
        },
        body: JSON.stringify({ channel: 'sanctuary', message: 'Simulator disabled check' })
      }),
      envDisabled
    );
    assert.equal(disabledRes.status, 403);

    // Valid Bearer token + enabled flag, but text/plain Content-Type -> 415
    const plainTextRes = await handleApiRequest(
      new Request('http://localhost:4173/api/matrix/simulate-element', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          Authorization: `Bearer ${envWithSecret.PRACTITIONER_SECRET}`
        },
        body: JSON.stringify({ channel: 'sanctuary', message: 'Cross-origin simple POST attempt' })
      }),
      envWithSecret
    );
    assert.equal(plainTextRes.status, 415);

    // Missing Content-Type header -> 415
    const missingCtRes = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/matrix/simulate-element', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${envWithSecret.PRACTITIONER_SECRET}`
        },
        body: JSON.stringify({ channel: 'sanctuary', message: 'Missing content type' })
      }),
      envWithSecret
    );
    assert.equal(missingCtRes.status, 415);

    // Valid Bearer token + enabled flag + application/json -> 200
    const okRes = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/matrix/simulate-element', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Authorization: `Bearer ${envWithSecret.PRACTITIONER_SECRET}`
        },
        body: JSON.stringify({ channel: 'sanctuary', message: 'Evening breath practice check-in.' })
      }),
      envWithSecret
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.ok, true);
    assert.ok(okBody.matrix);

    // Global JSON POST protection: text/plain on public /api/inquiries -> 415
    const plainInquiryRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/inquiries', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          'CF-Connecting-IP': '198.51.100.77'
        },
        body: JSON.stringify({ name: 'Test', email: 'test@example.com', message: 'Hello there' })
      }),
      envWithSecret
    );
    assert.equal(plainInquiryRes.status, 415);
  } finally {
    envWithSecret.DB.close();
    envWithoutSecret.DB.close();
    envDisabled.DB.close();
  }
});

test('Sanctuary passcode enforcement on /api/matrix/connect-id & /attune and preservation of shared client_matrix_id', async () => {
  const env = makeTestEnv({
    MATRIX_ACCESS_TOKEN: 'mat_secret',
    MATRIX_CONTROL_ROOM_ID: '!control:matrix.org',
    MATRIX_SANCTUARY_ROOM_ID: '!sanctuary:matrix.org',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:matrix.org',
    SANCTUARY_PASSCODE: 'quiet-water-42'
  });

  const invitedCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('/invite')) {
      invitedCalls.push({ url: urlStr, body: JSON.parse(String(opts?.body || '{}')) });
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (urlStr.includes('/createRoom')) {
      return new Response(JSON.stringify({ room_id: '!dedicated_1to1:matrix.org' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ chunk: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    // 1. Missing passcode returns HTTP 403 and never leaks raw passcode
    const missingPassRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.40' },
        body: JSON.stringify({ channel: 'sanctuary', matrixUserId: '@member1:matrix.org' })
      }),
      env
    );
    assert.equal(missingPassRes.status, 403);
    assert.equal((await missingPassRes.text()).includes('quiet-water-42'), false);
    assert.equal(invitedCalls.length, 0);

    // 2. Mismatched passcode returns HTTP 403 and never issues invite
    const wrongPassRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.41' },
        body: JSON.stringify({
          channel: 'sanctuary',
          matrixUserId: '@member1:matrix.org',
          passcode: 'wrong-passcode'
        })
      }),
      env
    );
    assert.equal(wrongPassRes.status, 403);
    assert.equal((await wrongPassRes.text()).includes('quiet-water-42'), false);
    assert.equal(invitedCalls.length, 0);

    // 3. Matching passcode succeeds (HTTP 200), invites to sanctuary room, and does NOT mutate shared client_matrix_id
    const okPassRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.42' },
        body: JSON.stringify({
          channel: 'sanctuary',
          matrixUserId: '@member1:matrix.org',
          passcode: 'quiet-water-42'
        })
      }),
      env
    );
    assert.equal(okPassRes.status, 200);
    const okPayload = await okPassRes.json();
    assert.equal(okPayload.ok, true);
    assert.equal(okPayload.matrixUserId, '@member1:matrix.org');
    assert.equal(okPayload.dedicatedRoomId, '!sanctuary:matrix.org');
    assert.equal(okPayload.inviteMode, 'live_invited');
    assert.equal(invitedCalls.length, 1);
    assert.ok(invitedCalls[0].url.includes(encodeURIComponent('!sanctuary:matrix.org')));
    assert.equal(invitedCalls[0].body.user_id, '@member1:matrix.org');

    const sanctuaryRow = await env.DB
      .prepare(`SELECT client_matrix_id FROM matrix_threads WHERE channel_type = 'sanctuary' AND context_id = 'nejang-sanctuary'`)
      .first();
    assert.equal(sanctuaryRow.client_matrix_id, '');

    // 4. POST /api/matrix/sanctuary/attune enforces constant-time SANCTUARY_PASSCODE
    const badAttune = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/sanctuary/attune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.43' },
        body: JSON.stringify({ codexName: 'Quiet Moss', element: 'water', message: 'Hello', passcode: 'nope' })
      }),
      env
    );
    assert.equal(badAttune.status, 403);

    const okAttune = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/sanctuary/attune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.44' },
        body: JSON.stringify({ codexName: 'Quiet Moss', element: 'water', message: 'Hello', passcode: 'quiet-water-42' })
      }),
      env
    );
    assert.equal(okAttune.status, 201);

    // 5. Token-authenticated 1:1 inquiry thread still updates client_matrix_id without needing SANCTUARY_PASSCODE
    const { thread: inquiryThread, rawToken: inquiryToken } = await createInquiryMatrixThread({
      db: env.DB,
      env,
      inquiryId: 'inq_test_1',
      senderName: 'Mina',
      senderEmail: 'mina@example.com',
      message: 'Initial question about breath sessions.'
    });
    const inquiryConnectRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.45' },
        body: JSON.stringify({
          channel: 'inquiry',
          token: inquiryToken,
          matrixUserId: '@mina:matrix.org'
        })
      }),
      env
    );
    assert.equal(inquiryConnectRes.status, 200);
    const updatedInquiry = await env.DB
      .prepare(`SELECT client_matrix_id, dedicated_matrix_room_id FROM matrix_threads WHERE id = ?1`)
      .bind(inquiryThread.id)
      .first();
    assert.equal(updatedInquiry.client_matrix_id, '@mina:matrix.org');
    assert.equal(updatedInquiry.dedicated_matrix_room_id, '!dedicated_1to1:matrix.org');
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

test('connectClientMatrixId refuses sanctuary invites when MATRIX_SANCTUARY_ROOM_ID is unset or matches MATRIX_CONTROL_ROOM_ID', async () => {
  const unsetEnv = makeTestEnv({
    MATRIX_ACCESS_TOKEN: 'mat_secret',
    MATRIX_CONTROL_ROOM_ID: '!control:matrix.org',
    MATRIX_SANCTUARY_ROOM_ID: ''
  });
  const sameRoomEnv = makeTestEnv({
    MATRIX_ACCESS_TOKEN: 'mat_secret',
    MATRIX_CONTROL_ROOM_ID: '!control:matrix.org',
    MATRIX_SANCTUARY_ROOM_ID: '!control:matrix.org'
  });

  let inviteFetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    inviteFetchCount++;
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    assert.equal(getMatrixConfig(unsetEnv).sanctuaryRoomId, '');
    assert.equal(getMatrixConfig(sameRoomEnv).sanctuaryRoomId, '');

    const unsetThread = await ensureSanctuaryThread(unsetEnv.DB, unsetEnv);
    await assert.rejects(
      () => connectClientMatrixId({ db: unsetEnv.DB, env: unsetEnv, thread: unsetThread, matrixUserId: '@alice:matrix.org' }),
      err => err?.status === 503
    );

    const sameThread = await ensureSanctuaryThread(sameRoomEnv.DB, sameRoomEnv);
    await assert.rejects(
      () => connectClientMatrixId({ db: sameRoomEnv.DB, env: sameRoomEnv, thread: sameThread, matrixUserId: '@alice:matrix.org' }),
      err => err?.status === 503
    );

    assert.equal(inviteFetchCount, 0);
  } finally {
    globalThis.fetch = origFetch;
    unsetEnv.DB.close();
    sameRoomEnv.DB.close();
  }
});

test('Matrix ingestion and syncControlRoomCommands enforce fail-closed exact MATRIX_PRACTITIONER_USER_ID allowlist', async () => {
  const env = makeTestEnv({
    MATRIX_ACCESS_TOKEN: 'mat_secret',
    MATRIX_CONTROL_ROOM_ID: '!control:matrix.org',
    MATRIX_SANCTUARY_ROOM_ID: '!sanctuary:matrix.org',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:matrix.org'
  });

  const origFetch = globalThis.fetch;
  try {
    const sanctuaryThread = await ensureSanctuaryThread(env.DB, env);
    // Simulate a thread row that has client_matrix_id populated to verify sender !== client_matrix_id cannot escalate
    const threadWithClientId = { ...sanctuaryThread, client_matrix_id: '@other_client:matrix.org' };

    // 1. Non-practitioner sender (even when differing from thread.client_matrix_id) cannot pin !rx or run !block
    const forgedRxStmts = buildMatrixEventStatements(
      env.DB,
      { practitionerUserId: '@practitioner:matrix.org' },
      threadWithClientId,
      {
        type: 'm.room.message',
        event_id: '$ev_forged_rx',
        sender: '@attacker:matrix.org',
        origin_server_ts: Date.now(),
        content: { body: '!rx #nejang Forged prescription', msgtype: 'm.text' }
      },
      sanctuaryThread.id
    );
    assert.equal(forgedRxStmts.length, 1);
    await forgedRxStmts[0].run();
    const forgedRxRow = await env.DB
      .prepare(`SELECT sender_role, msg_type, is_pinned FROM matrix_messages WHERE matrix_event_id = ?1`)
      .bind('$ev_forged_rx')
      .first();
    assert.equal(forgedRxRow.sender_role, 'member');
    assert.equal(forgedRxRow.msg_type, 'text');
    assert.equal(forgedRxRow.is_pinned, 0);

    const forgedBlockStmts = buildMatrixEventStatements(
      env.DB,
      { practitionerUserId: '@practitioner:matrix.org' },
      threadWithClientId,
      {
        type: 'm.room.message',
        event_id: '$ev_forged_block',
        sender: '@attacker:matrix.org',
        origin_server_ts: Date.now(),
        content: { body: '!block 2026-09-10 Spoofed closure', msgtype: 'm.text' }
      },
      sanctuaryThread.id
    );
    assert.equal(forgedBlockStmts.length, 1);
    await forgedBlockStmts[0].run();
    const spoofedOverride = await env.DB
      .prepare(`SELECT * FROM schedule_overrides WHERE date_ymd = '2026-09-10'`)
      .first();
    assert.equal(spoofedOverride, null);

    // 2. When MATRIX_PRACTITIONER_USER_ID is unset, !block is treated as regular member text (never mutates schedule_overrides)
    const unsetPractStmts = buildMatrixEventStatements(
      env.DB,
      { practitionerUserId: '' },
      threadWithClientId,
      {
        type: 'm.room.message',
        event_id: '$ev_unset_pract_block',
        sender: '@practitioner:matrix.org',
        origin_server_ts: Date.now(),
        content: { body: '!block 2026-09-11 Should not apply', msgtype: 'm.text' }
      },
      sanctuaryThread.id
    );
    assert.equal(unsetPractStmts.length, 1);
    await unsetPractStmts[0].run();
    const unsetOverride = await env.DB
      .prepare(`SELECT * FROM schedule_overrides WHERE date_ymd = '2026-09-11'`)
      .first();
    assert.equal(unsetOverride, null);

    // 3. Exact matching MATRIX_PRACTITIONER_USER_ID pins !rx as practitioner
    const validRxStmts = buildMatrixEventStatements(
      env.DB,
      { practitionerUserId: '@practitioner:matrix.org' },
      threadWithClientId,
      {
        type: 'm.room.message',
        event_id: '$ev_valid_rx',
        sender: '@practitioner:matrix.org',
        origin_server_ts: Date.now(),
        content: { body: '!rx #nejang Gentle breath cadence', msgtype: 'm.text' }
      },
      sanctuaryThread.id
    );
    assert.equal(validRxStmts.length, 1);
    await validRxStmts[0].run();
    const validRxRow = await env.DB
      .prepare(`SELECT sender_role, msg_type, is_pinned FROM matrix_messages WHERE matrix_event_id = ?1`)
      .bind('$ev_valid_rx')
      .first();
    assert.equal(validRxRow.sender_role, 'practitioner');
    assert.equal(validRxRow.msg_type, 'prescription');
    assert.equal(validRxRow.is_pinned, 1);

    // 4. syncControlRoomCommands ignores !block, !unblock, !broadcast when MATRIX_PRACTITIONER_USER_ID is unset
    let controlFetchCount = 0;
    globalThis.fetch = async () => {
      controlFetchCount++;
      return new Response(
        JSON.stringify({
          chunk: [
            {
              type: 'm.room.message',
              event_id: '$ctrl_unset_1',
              sender: '@practitioner:matrix.org',
              content: { body: '!block 2026-10-01 Unset practitioner', msgtype: 'm.text' }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    await syncControlRoomCommands(env.DB, { ...env, MATRIX_PRACTITIONER_USER_ID: '' }, true);
    assert.equal(controlFetchCount, 0);
    assert.equal(
      await env.DB.prepare(`SELECT * FROM schedule_overrides WHERE date_ymd = '2026-10-01'`).first(),
      null
    );

    // 5. syncControlRoomCommands ignores commands from non-practitioner senders and executes only exact practitioner commands
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          // Matrix dir=b returns newest-first; syncControlRoomCommands reverses chunk before applying
          chunk: [
            {
              type: 'm.room.message',
              event_id: '$ctrl_spoof_unblock',
              sender: '@intruder:matrix.org',
              content: { body: '!unblock 2026-10-05', msgtype: 'm.text' }
            },
            {
              type: 'm.room.message',
              event_id: '$ctrl_spoof_broadcast',
              sender: '@intruder:matrix.org',
              content: { body: '!broadcast Spoofed sanctuary announcement', msgtype: 'm.text' }
            },
            {
              type: 'm.room.message',
              event_id: '$ctrl_spoof_block',
              sender: '@intruder:matrix.org',
              content: { body: '!block 2026-10-06 Intruder block', msgtype: 'm.text' }
            },
            {
              type: 'm.room.message',
              event_id: '$ctrl_valid_broadcast',
              sender: '@practitioner:matrix.org',
              content: { body: '!broadcast Authentic midday practice notice', msgtype: 'm.text' }
            },
            {
              type: 'm.room.message',
              event_id: '$ctrl_valid_unblock',
              sender: '@practitioner:matrix.org',
              content: { body: '!unblock 2026-10-07', msgtype: 'm.text' }
            },
            {
              type: 'm.room.message',
              event_id: '$ctrl_valid_block_then_unblock',
              sender: '@practitioner:matrix.org',
              content: { body: '!block 2026-10-07 Retreat morning', msgtype: 'm.text' }
            },
            {
              type: 'm.room.message',
              event_id: '$ctrl_valid_block',
              sender: '@practitioner:matrix.org',
              content: { body: '!block 2026-10-05 Retreat day', msgtype: 'm.text' }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    await syncControlRoomCommands(env.DB, env, true);

    // Authentic !block 2026-10-05 applied and NOT undone by intruder's !unblock 2026-10-05
    const blockedDay = await env.DB
      .prepare(`SELECT is_blocked, reason FROM schedule_overrides WHERE date_ymd = '2026-10-05'`)
      .first();
    assert.equal(blockedDay?.is_blocked, 1);
    assert.equal(blockedDay?.reason, 'Retreat day');

    // Intruder !block 2026-10-06 ignored
    assert.equal(
      await env.DB.prepare(`SELECT * FROM schedule_overrides WHERE date_ymd = '2026-10-06'`).first(),
      null
    );

    // Authentic !block then !unblock on 2026-10-07 removes the schedule_overrides row
    const unblockedDay = await env.DB
      .prepare(`SELECT is_blocked FROM schedule_overrides WHERE date_ymd = '2026-10-07'`)
      .first();
    assert.equal(unblockedDay, null);

    // Authentic !broadcast saved; intruder !broadcast ignored
    const validBroadcast = await env.DB
      .prepare(`SELECT body, sender_role, msg_type FROM matrix_messages WHERE matrix_event_id = '$ctrl_valid_broadcast'`)
      .first();
    assert.equal(validBroadcast?.sender_role, 'practitioner');
    assert.equal(validBroadcast?.msg_type, 'announcement');
    assert.equal(validBroadcast?.body, 'Authentic midday practice notice');

    const spoofBroadcast = await env.DB
      .prepare(`SELECT * FROM matrix_messages WHERE matrix_event_id = '$ctrl_spoof_broadcast'`)
      .first();
    assert.equal(spoofBroadcast, null);
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

async function getOpenSlotForMode(env, mode = 'online', index = 0) {
  const now = new Date();
  let seen = 0;
  for (let offset = 0; offset < 3; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const monthStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const res = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=ongoing&mode=${mode}&month=${monthStr}`),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    for (const ymd of Object.keys(data.days || {})) {
      for (const slot of data.days[ymd] || []) {
        if (seen === index) return slot.startUtc;
        seen++;
      }
    }
  }
  throw new Error(`Expected open ${mode} availability slot at index ${index}`);
}

async function signStripeWebhook(rawBody, secret) {
  const ts = Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${ts}.${rawBody}`));
  const hex = Array.from(new Uint8Array(mac))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${ts},v1=${hex}`;
}

test('Interac in-person booking: pending_approval gates SANCTUARY_ADDRESS across JSON, manage, ICS, and emails; idempotent retry does not resend', async () => {
  const sentEmails = [];
  const env = makeTestEnv({
    EMAIL_PROVIDER: 'cloudflare',
    EMAIL_FROM: 'bookings@meniscus.space',
    EMAIL: {
      async send(msg) {
        sentEmails.push(msg);
        return { messageId: `msg_${sentEmails.length}` };
      }
    }
  });

  try {
    const startUtc = await getOpenSlotForMode(env, 'in_person', 0);

    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.40' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'in_person',
          startUtc,
          clientName: 'Lin Cedar',
          clientEmail: 'lin@example.com',
          intakeIntention: 'Grounding breathwork and shoulder release.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();

    const confirmRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.40' },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: hold.paymentIntentId,
          manageToken: hold.manageToken,
          paymentMethod: 'interac'
        })
      }),
      env
    );
    assert.equal(confirmRes.status, 200);
    const pendingData = await confirmRes.json();
    assert.equal(pendingData.booking.status, 'pending_approval');
    assert.equal(pendingData.booking.paymentProvider, 'interac');
    assert.equal(pendingData.booking.setting, null);
    assert.equal(JSON.stringify(pendingData).includes('42 Secret Cedar Lane'), false);
    assert.equal(JSON.stringify(pendingData).includes('secret-room.example.test'), false);

    // Client email & attached .ics must omit SANCTUARY_ADDRESS and ONLINE_ROOM_URL while pending_approval
    const pendingClientEmail = sentEmails.find(m => m.to === 'lin@example.com');
    assert.ok(pendingClientEmail, 'Expected tentative receipt email to client');
    assert.equal(pendingClientEmail.text.includes('42 Secret Cedar Lane'), false);
    assert.equal(pendingClientEmail.html.includes('42 Secret Cedar Lane'), false);
    assert.equal(pendingClientEmail.text.includes('secret-room.example.test'), false);
    assert.equal(pendingClientEmail.html.includes('secret-room.example.test'), false);
    const pendingIcsDecoded = Buffer.from(pendingClientEmail.attachments[0].content, 'base64').toString('utf8');
    assert.equal(pendingIcsDecoded.includes('42 Secret Cedar Lane'), false);

    // Idempotent retry on pending_approval returns 200 with setting: null and does NOT re-send emails
    const emailCountBeforeRetry = sentEmails.length;
    const retryRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.40' },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: hold.paymentIntentId,
          manageToken: hold.manageToken,
          paymentMethod: 'interac'
        })
      }),
      env
    );
    assert.equal(retryRes.status, 200);
    const retryData = await retryRes.json();
    assert.equal(retryData.booking.status, 'pending_approval');
    assert.equal(retryData.booking.setting, null);
    assert.equal(sentEmails.length, emailCountBeforeRetry);

    // GET /api/bookings/manage and GET /api/bookings/ics omit SANCTUARY_ADDRESS while pending_approval
    const manageRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${hold.manageToken}` }
      }),
      env
    );
    assert.equal(manageRes.status, 200);
    const manageData = await manageRes.json();
    assert.equal(manageData.booking.setting, null);
    assert.equal(JSON.stringify(manageData).includes('42 Secret Cedar Lane'), false);

    const icsRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/ics', {
        headers: { Authorization: `Bearer ${hold.manageToken}` }
      }),
      env
    );
    assert.equal(icsRes.status, 200);
    const icsBody = await icsRes.text();
    assert.equal(icsBody.includes('42 Secret Cedar Lane'), false);

    // Invalid practitioner Bearer token is rejected with 403 and booking stays pending_approval
    const badAuthApprove = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong-secret-token'
        },
        body: JSON.stringify({ bookingId: hold.bookingId })
      }),
      env
    );
    assert.equal(badAuthApprove.status, 403);

    // Valid practitioner approval transitions to confirmed, clears hold_expires_at, and reveals SANCTUARY_ADDRESS
    const okApprove = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`
        },
        body: JSON.stringify({ bookingId: hold.bookingId })
      }),
      env
    );
    assert.equal(okApprove.status, 200);
    const approvedData = await okApprove.json();
    assert.equal(approvedData.booking.status, 'confirmed');
    assert.ok(approvedData.booking.setting.locationLine.includes('42 Secret Cedar Lane'));

    const dbRow = await env.DB.prepare(`SELECT status, hold_expires_at FROM bookings WHERE id = ?1`)
      .bind(hold.bookingId)
      .first();
    assert.equal(dbRow.status, 'confirmed');
    assert.equal(dbRow.hold_expires_at, null);

    const confirmedClientEmails = sentEmails.filter(m => m.to === 'lin@example.com');
    assert.equal(confirmedClientEmails.length, 2);
    assert.ok(confirmedClientEmails[1].text.includes('42 Secret Cedar Lane'));
    const confirmedIcsDecoded = Buffer.from(confirmedClientEmails[1].attachments[0].content, 'base64').toString('utf8');
    assert.ok(confirmedIcsDecoded.includes('42 Secret Cedar Lane'));
  } finally {
    env.DB.close();
  }
});

test('Stripe booking confirmation: rejects mismatched/unsettled PaymentIntent, prevents unpaid downgrade auto-confirm, and confirms on succeeded', async () => {
  const sentEmails = [];
  const env = makeTestEnv({
    STRIPE_SECRET_KEY: 'sk_test_fake_key',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_fake_key',
    EMAIL_PROVIDER: 'cloudflare',
    EMAIL_FROM: 'bookings@meniscus.space',
    EMAIL: {
      async send(msg) {
        sentEmails.push(msg);
        return { messageId: `msg_${sentEmails.length}` };
      }
    }
  });

  let piCounter = 0;
  let mockRetrieveStatus = 'requires_payment_method';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith('/v1/payment_intents') && opts?.method === 'POST') {
      piCounter++;
      return new Response(
        JSON.stringify({ id: `pi_stripe_${piCounter}`, client_secret: `pi_stripe_${piCounter}_secret_xyz` }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/v1/payment_intents/') && opts?.method === 'GET') {
      const piId = u.split('/v1/payment_intents/')[1];
      return new Response(
        JSON.stringify({ id: piId, status: mockRetrieveStatus }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL in test: ${u}`);
  };

  try {
    const slot1 = await getOpenSlotForMode(env, 'online', 0);
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.50' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: slot1,
          clientName: 'Mira Lake',
          clientEmail: 'mira@example.com',
          intakeIntention: 'Evening nervous-system settling.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();
    assert.equal(hold.paymentMode, 'stripe');
    assert.equal(hold.paymentIntentId, 'pi_stripe_1');

    // 1. Mismatched PaymentIntent ID -> HTTP 400
    const mismatchRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.50' },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: 'pi_tampered_other',
          manageToken: hold.manageToken,
          paymentMethod: 'stripe'
        })
      }),
      env
    );
    assert.equal(mismatchRes.status, 400);

    // 2. Unsettled PaymentIntent -> HTTP 402, stays pending_payment, no email sent
    mockRetrieveStatus = 'requires_payment_method';
    const unsettledRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.50' },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: hold.paymentIntentId,
          manageToken: hold.manageToken,
          paymentMethod: 'stripe'
        })
      }),
      env
    );
    assert.equal(unsettledRes.status, 402);
    assert.equal(sentEmails.length, 0);

    // 3. Verified succeeded PaymentIntent -> HTTP 200, confirmed, private room URL disclosed
    mockRetrieveStatus = 'succeeded';
    const paidRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.50' },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: hold.paymentIntentId,
          manageToken: hold.manageToken,
          paymentMethod: 'stripe'
        })
      }),
      env
    );
    assert.equal(paidRes.status, 200);
    const paidData = await paidRes.json();
    assert.equal(paidData.booking.status, 'confirmed');
    assert.ok(paidData.booking.setting.locationLine.includes('secret-room.example.test'));
    const paidEmail = sentEmails.find(m => m.to === 'mira@example.com');
    assert.ok(paidEmail && paidEmail.text.includes('secret-room.example.test'));

    // 4. Attempting to downgrade a Stripe hold via paymentMethod: 'request' moves to pending_approval (never confirmed)
    const slot2 = await getOpenSlotForMode(env, 'online', 4);
    const intent2Res = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.51' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: slot2,
          clientName: 'Juno Wind',
          clientEmail: 'juno@example.com',
          intakeIntention: 'Requesting breathwork slot without card settlement.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intent2Res.status, 201);
    const hold2 = await intent2Res.json();
    assert.equal(hold2.paymentMode, 'stripe');

    const downgradeRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.51' },
        body: JSON.stringify({
          bookingId: hold2.bookingId,
          paymentIntentId: hold2.paymentIntentId,
          manageToken: hold2.manageToken,
          paymentMethod: 'request'
        })
      }),
      env
    );
    assert.equal(downgradeRes.status, 200);
    const downgradeData = await downgradeRes.json();
    assert.equal(downgradeData.booking.status, 'pending_approval');
    assert.equal(downgradeData.booking.setting, null);
    assert.equal(JSON.stringify(downgradeData).includes('secret-room.example.test'), false);
    const junoEmail = sentEmails.find(m => m.to === 'juno@example.com');
    assert.ok(junoEmail);
    assert.equal(junoEmail.text.includes('secret-room.example.test'), false);
    assert.equal(junoEmail.html.includes('secret-room.example.test'), false);
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

test('Stripe webhook payment_intent.succeeded confirms pending_payment booking and releases private coordinates', async () => {
  const sentEmails = [];
  const webhookSecret = 'whsec_test_signing_secret';
  const env = makeTestEnv({
    STRIPE_SECRET_KEY: 'sk_test_fake_key',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_fake_key',
    STRIPE_WEBHOOK_SECRET: webhookSecret,
    EMAIL_PROVIDER: 'cloudflare',
    EMAIL_FROM: 'bookings@meniscus.space',
    EMAIL: {
      async send(msg) {
        sentEmails.push(msg);
        return { messageId: `msg_${sentEmails.length}` };
      }
    }
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).endsWith('/v1/payment_intents') && opts?.method === 'POST') {
      return new Response(
        JSON.stringify({ id: 'pi_webhook_1', client_secret: 'pi_webhook_1_secret_abc' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL in webhook test: ${url}`);
  };

  try {
    const startUtc = await getOpenSlotForMode(env, 'online', 0);
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.60' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc,
          clientName: 'Tenzin River',
          clientEmail: 'tenzin@example.com',
          intakeIntention: 'Deep vocal resonance session.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();

    const payload = JSON.stringify({
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: hold.paymentIntentId,
          status: 'succeeded',
          metadata: { booking_id: hold.bookingId }
        }
      }
    });
    const sigHeader = await signStripeWebhook(payload, webhookSecret);

    const webhookRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/webhooks/stripe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': sigHeader
        },
        body: payload
      }),
      env
    );
    assert.equal(webhookRes.status, 200);
    assert.equal((await webhookRes.json()).received, true);

    const dbRow = await env.DB.prepare(`SELECT status, hold_expires_at FROM bookings WHERE id = ?1`)
      .bind(hold.bookingId)
      .first();
    assert.equal(dbRow.status, 'confirmed');
    assert.equal(dbRow.hold_expires_at, null);

    const clientEmail = sentEmails.find(m => m.to === 'tenzin@example.com');
    assert.ok(clientEmail && clientEmail.text.includes('secret-room.example.test'));
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

test('index.html exposes explicit Matrix labels, visible required/min-length instructions, and polite status live regions', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  // Explicit <label for="..."> bindings for all four Matrix inputs
  for (const id of [
    'manage-matrix-input',
    'manage-matrix-id-input',
    'inquiry-matrix-input',
    'inquiry-matrix-id-input'
  ]) {
    assert.match(html, new RegExp(`<label[^>]+for="${id}"[^>]*>[^<]+</label>`));
  }
  // Visible required and min-length instructions in #intake-form and #brief-form
  assert.match(html, /Your name\s*<span class="optional-tag">\(required\)<\/span>/);
  assert.match(html, /Email address\s*<span class="optional-tag">\(required\)<\/span>/);
  assert.match(html, /Intention &amp; Care Notes\s*<span class="optional-tag">\(required · min 4 chars\)<\/span>/);
  assert.match(html, /24-hour rescheduling boundary\s*<span class="optional-tag">\(required\)<\/span>/);
  assert.match(html, /Message\s*<span class="optional-tag">\(required · min 3 chars\)<\/span>/);
  // Polite role="status" live regions for Matrix IDs and Nejang timer milestones
  assert.match(html, /id="manage-matrix-id-status"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(html, /id="inquiry-matrix-id-status"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(html, /id="nejang-timer-live"[^>]+role="status"[^>]+aria-live="polite"/);
  // Per-second visual timer readout must NOT have aria-live
  const timerStatusTag = html.match(/<span[^>]+id="nejang-timer-status"[^>]*>/);
  assert.ok(timerStatusTag, 'Expected #nejang-timer-status element');
  assert.equal(/aria-live/.test(timerStatusTag[0]), false);
});

test('POST /api/matrix/connect-id reports linked_on_portal and inviteSucceeded=false when Matrix createRoom or invite fails', async () => {
  const env = makeTestEnv({
    MATRIX_ACCESS_TOKEN: 'mat_secret',
    MATRIX_CONTROL_ROOM_ID: '!control:matrix.org',
    MATRIX_SANCTUARY_ROOM_ID: '!sanctuary:matrix.org',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:matrix.org',
    SANCTUARY_PASSCODE: 'quiet-water-42'
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const urlStr = String(url);
    if (urlStr.includes('/createRoom') || urlStr.includes('/invite')) {
      return new Response(JSON.stringify({ errcode: 'M_UNKNOWN', error: 'Homeserver unavailable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ chunk: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    // 1. 1:1 inquiry thread where createRoom fails
    const { thread: inquiryThread, rawToken: inquiryToken } = await createInquiryMatrixThread({
      db: env.DB,
      env,
      inquiryId: 'inq_fallback_1',
      senderName: 'Maya',
      senderEmail: 'maya@example.com',
      message: 'Question about preparation.'
    });

    const connectRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.60' },
        body: JSON.stringify({
          channel: 'inquiry',
          token: inquiryToken,
          matrixUserId: '@maya:matrix.org'
        })
      }),
      env
    );
    assert.equal(connectRes.status, 200);
    const payload = await connectRes.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.matrixUserId, '@maya:matrix.org');
    assert.equal(payload.inviteMode, 'linked_on_portal');
    assert.equal(payload.inviteSucceeded, false);
    assert.equal(payload.dedicatedRoomId, '');

    const sysMsg = (payload.matrix?.messages || []).find(m => m.senderRole === 'system');
    assert.ok(sysMsg, 'Expected system fallback message in thread');
    assert.match(sysMsg.body, /could not be completed/i);
    assert.doesNotMatch(sysMsg.body, /open the room in Element/i);

    const updatedRow = await env.DB
      .prepare(`SELECT client_matrix_id, dedicated_matrix_room_id FROM matrix_threads WHERE id = ?1`)
      .bind(inquiryThread.id)
      .first();
    assert.equal(updatedRow.client_matrix_id, '@maya:matrix.org');
    assert.equal(updatedRow.dedicated_matrix_room_id, '');

    // 2. Sanctuary invite failure still enforces SANCTUARY_PASSCODE and returns inviteSucceeded=false
    const sanctuaryFailRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/connect-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.61' },
        body: JSON.stringify({
          channel: 'sanctuary',
          matrixUserId: '@circle:matrix.org',
          passcode: 'quiet-water-42'
        })
      }),
      env
    );
    assert.equal(sanctuaryFailRes.status, 200);
    const sanctuaryPayload = await sanctuaryFailRes.json();
    assert.equal(sanctuaryPayload.inviteMode, 'linked_on_portal');
    assert.equal(sanctuaryPayload.inviteSucceeded, false);
    assert.equal(sanctuaryPayload.dedicatedRoomId, '');
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

test('Unread count transitions: practitioner replies increment unreadCount and POST /api/matrix/thread/read resets to zero', async () => {
  const env = makeTestEnv();
  try {
    const { thread, rawToken } = await createInquiryMatrixThread({
      db: env.DB,
      env,
      inquiryId: 'inq_unread_1',
      senderName: 'Nadia',
      senderEmail: 'nadia@example.com',
      message: 'Initial question.'
    });

    // Initially 0 unread (only client message exists)
    const initialRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/thread?channel=inquiry', {
        headers: { Authorization: `Bearer ${rawToken}` }
      }),
      env
    );
    assert.equal(initialRes.status, 200);
    const initialState = await initialRes.json();
    assert.equal(initialState.unreadCount, 0);
    assert.equal(initialState.thread.bridgeMode, 'edge_sandbox');

    // Practitioner posts two replies
    await postMessageToMatrixThread({
      db: env.DB,
      env,
      thread,
      senderRole: 'practitioner',
      senderName: 'Practitioner',
      body: 'First preparation note.'
    });
    await postMessageToMatrixThread({
      db: env.DB,
      env,
      thread,
      senderRole: 'practitioner',
      senderName: 'Practitioner',
      body: 'Second note: bring warm tea.'
    });

    const unreadRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/thread?channel=inquiry', {
        headers: { Authorization: `Bearer ${rawToken}` }
      }),
      env
    );
    assert.equal(unreadRes.status, 200);
    const unreadState = await unreadRes.json();
    assert.equal(unreadState.unreadCount, 2);
    assert.equal(unreadState.messages.filter(m => m.isUnread).length, 2);

    // Unauthenticated read request is rejected
    const unauthReadRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/thread/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.62' },
        body: JSON.stringify({ channel: 'inquiry' })
      }),
      env
    );
    assert.equal(unauthReadRes.status, 401);

    // Authenticated read request resets unreadCount to 0
    const readRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/thread/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawToken}`,
          'CF-Connecting-IP': '198.51.100.63'
        },
        body: JSON.stringify({ channel: 'inquiry' })
      }),
      env
    );
    assert.equal(readRes.status, 200);
    const readPayload = await readRes.json();
    assert.equal(readPayload.ok, true);
    assert.equal(readPayload.unreadCount, 0);
    assert.ok(readPayload.clientLastReadAt);

    // Subsequent GET reports 0 unread
    const afterReadRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/thread?channel=inquiry', {
        headers: { Authorization: `Bearer ${rawToken}` }
      }),
      env
    );
    assert.equal(afterReadRes.status, 200);
    const afterReadState = await afterReadRes.json();
    assert.equal(afterReadState.unreadCount, 0);
    assert.equal(afterReadState.messages.filter(m => m.isUnread).length, 0);
  } finally {
    env.DB.close();
  }
});

test('Thread reply email alerts: client reply notifies practitioner, and synced practitioner reply notifies client once without duplicates', async () => {
  const sentEmails = [];
  const env = makeTestEnv({
    EMAIL_PROVIDER: 'cloudflare',
    EMAIL_FROM: 'bookings@meniscus.space',
    PRACTITIONER_EMAIL: 'practitioner@meniscus.space',
    EMAIL: {
      async send(msg) {
        sentEmails.push(msg);
        return { messageId: `msg_${sentEmails.length}` };
      }
    },
    MATRIX_HOMESERVER: 'https://matrix.example.test',
    MATRIX_ACCESS_TOKEN: 'mat_live_token',
    MATRIX_CONTROL_ROOM_ID: '!control:example.test',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:example.test'
  });

  const practitionerEvents = [
    {
      type: 'm.room.message',
      event_id: '$ev_prac_reply_1',
      sender: '@practitioner:example.test',
      origin_server_ts: Date.now() + 1000,
      content: { msgtype: 'm.text', body: 'Please keep warm water nearby for our session.' }
    }
  ];

  const origFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const urlStr = String(url);
    if (urlStr.includes('/send/m.room.message/')) {
      return new Response(JSON.stringify({ event_id: `$ev_sent_${Date.now()}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (urlStr.includes('/relations/')) {
      return new Response(JSON.stringify({ chunk: practitionerEvents }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ chunk: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    const { thread, rawToken } = await createInquiryMatrixThread({
      db: env.DB,
      env,
      inquiryId: 'inq_email_1',
      senderName: 'Clara',
      senderEmail: 'clara@example.com',
      message: 'Initial inquiry.'
    });

    // 1. Client reply triggers practitioner email alert
    const msgRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/matrix/thread/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.64' },
        body: JSON.stringify({
          token: rawToken,
          senderName: 'Clara',
          message: 'Can we focus on lateral ribcage breathing?'
        })
      }),
      env
    );
    assert.equal(msgRes.status, 201);
    const pracAlerts = sentEmails.filter(e => e.to === 'practitioner@meniscus.space');
    assert.equal(pracAlerts.length, 1);
    assert.ok(pracAlerts[0].text.includes('Can we focus on lateral ribcage breathing?'));

    // 2. First sync with practitioner reply sends exactly 1 client email without leaking rawToken
    const freshThread = await env.DB.prepare(`SELECT * FROM matrix_threads WHERE id = ?1`).bind(thread.id).first();
    await syncThreadFromHomeserver(env.DB, env, freshThread, true);

    const clientAlertsAfterFirstSync = sentEmails.filter(e => e.to === 'clara@example.com');
    assert.equal(clientAlertsAfterFirstSync.length, 1);
    assert.ok(clientAlertsAfterFirstSync[0].text.includes('warm water nearby'));
    assert.equal(clientAlertsAfterFirstSync[0].text.includes(rawToken), false, 'Email must never embed raw bearer token');

    // 3. Repeated sync with same event + another rapid practitioner reply within cooldown sends 0 duplicate emails
    practitionerEvents.push({
      type: 'm.room.message',
      event_id: '$ev_prac_reply_2',
      sender: '@practitioner:example.test',
      origin_server_ts: Date.now() + 2000,
      content: { msgtype: 'm.text', body: 'Also bring a folded blanket.' }
    });
    const reloadedThread = await env.DB.prepare(`SELECT * FROM matrix_threads WHERE id = ?1`).bind(thread.id).first();
    assert.ok(reloadedThread.client_last_notified_at, 'Expected client_last_notified_at to be persisted');
    await syncThreadFromHomeserver(env.DB, env, reloadedThread, true);

    const clientAlertsAfterSecondSync = sentEmails.filter(e => e.to === 'clara@example.com');
    assert.equal(clientAlertsAfterSecondSync.length, 1, 'Expected deduplicated client reply email on repeated syncs');
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});
