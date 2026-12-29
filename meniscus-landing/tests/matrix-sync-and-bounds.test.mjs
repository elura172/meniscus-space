import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLocalD1 } from '../src/local-d1.js';
import {
  createInquiryMatrixThread,
  ensureBookingMatrixThread,
  ensureSanctuaryThread,
  loadSerializedThreadState,
  syncThreadFromHomeserver
} from '../src/matrix.js';
import { handleApiRequest } from '../src/router.js';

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

function instrumentDb(db) {
  const stats = {
    selectMessagesCount: 0,
    bookingThreadLookupCount: 0,
    batchCalls: 0,
    totalBatchedStatements: 0,
    individualRuns: 0,
    preparedSql: []
  };

  const wrapped = {
    prepare(sql) {
      stats.preparedSql.push(sql);
      const st = db.prepare(sql);
      const isMessageSelect =
        /SELECT\b/i.test(sql) && /\bFROM\s+matrix_messages\b/i.test(sql);
      const isBookingThreadLookup =
        /SELECT\s+\*\s+FROM\s+matrix_threads\s+WHERE\s+channel_type\s*=\s*'booking'\s+AND\s+context_id\s*=\s*\?1/i.test(
          sql
        );

      const proxyStmt = {
        bind(...values) {
          st.bind(...values);
          return proxyStmt;
        },
        async first(col) {
          if (isMessageSelect) stats.selectMessagesCount++;
          if (isBookingThreadLookup) stats.bookingThreadLookupCount++;
          return st.first(col);
        },
        async all() {
          if (isMessageSelect) stats.selectMessagesCount++;
          return st.all();
        },
        async run() {
          stats.individualRuns++;
          return st.run();
        },
        _raw: st
      };
      return proxyStmt;
    },
    async batch(statements) {
      stats.batchCalls++;
      stats.totalBatchedStatements += statements.length;
      return db.batch(statements.map((s) => (s && s._raw ? s._raw : s)));
    },
    close() {
      return db.close();
    }
  };

  return { db: wrapped, stats };
}

test('GET /api/availability overlaps fetchProtonBusyWindows with syncControlRoomCommands and applies !block overrides', async () => {
  // Determine a future month with open availability
  const now = new Date();
  const targetMonthDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  );
  const monthStr = `${targetMonthDate.getUTCFullYear()}-${String(targetMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;

  // First find an open date in that month without Matrix/Proton configured
  const probeEnv = makeTestEnv();
  let openDateYmd;
  try {
    const probeRes = await handleApiRequest(
      new Request(
        `https://air.meniscus.space/api/availability?session=ongoing&mode=online&month=${monthStr}`
      ),
      probeEnv
    );
    assert.equal(probeRes.status, 200);
    const probeData = await probeRes.json();
    const dates = Object.keys(probeData.days || {});
    assert.ok(
      dates.length > 0,
      'Expected at least one open date in next month'
    );
    openDateYmd = dates[0];
  } finally {
    probeEnv.DB.close();
  }

  // Now test with both PROTON_ICS_URL and Matrix control room live
  const env = makeTestEnv({
    PROTON_ICS_URL: 'https://calendar.proton.example.test/feed.ics',
    MATRIX_HOMESERVER: 'https://matrix.example.test',
    MATRIX_ACCESS_TOKEN: 'mat_avail_token',
    MATRIX_CONTROL_ROOM_ID: '!control:example.test',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:example.test'
  });

  const origFetch = globalThis.fetch;
  let inFlight = 0;
  let maxConcurrency = 0;
  const fetchUrls = [];

  globalThis.fetch = async (url) => {
    const urlStr = String(url);
    fetchUrls.push(urlStr);
    inFlight++;
    if (inFlight > maxConcurrency) maxConcurrency = inFlight;
    // Delay both responses so concurrent requests overlap measurably
    await new Promise((resolve) => setTimeout(resolve, 30));
    inFlight--;

    if (urlStr.includes('calendar.proton.example.test')) {
      return new Response(
        'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n',
        {
          status: 200,
          headers: { 'Content-Type': 'text/calendar' }
        }
      );
    }
    if (urlStr.includes('/_matrix/client/v3/rooms/')) {
      return new Response(
        JSON.stringify({
          chunk: [
            {
              type: 'm.room.message',
              event_id: '$ev_block_avail',
              sender: '@practitioner:example.test',
              origin_server_ts: Date.now(),
              content: {
                msgtype: 'm.text',
                body: `!block ${openDateYmd} Retreat day`
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  try {
    const res = await handleApiRequest(
      new Request(
        `https://air.meniscus.space/api/availability?session=ongoing&mode=online&month=${monthStr}`
      ),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.ok(
      fetchUrls.some((u) => u.includes('calendar.proton.example.test')),
      'Expected Proton ICS fetch'
    );
    assert.ok(
      fetchUrls.some((u) => u.includes('/_matrix/client/v3/rooms/')),
      'Expected Matrix control-room fetch'
    );
    assert.ok(
      maxConcurrency >= 2,
      `Expected Proton ICS and Matrix control-room fetches to overlap (maxConcurrency=${maxConcurrency})`
    );
    assert.equal(
      data.days[openDateYmd],
      undefined,
      `Expected !block ${openDateYmd} to remove slots for that date`
    );
  } finally {
    globalThis.fetch = origFetch;
    env.DB.close();
  }
});

test('SQLite EXPLAIN QUERY PLAN uses idx_matrix_messages_thread and idx_matrix_messages_pinned without temporary sort', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync(migrationPath, 'utf8'));

    const streamPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
           msg_type, rx_category, rx_title, body, media_url, media_mime,
           media_duration_ms, is_pinned, created_at
         FROM matrix_messages
         WHERE thread_id = ?1 AND is_pinned = 0 AND msg_type != 'prescription'
         ORDER BY created_at DESC
         LIMIT ?2`
      )
      .all('thr_plan', 50);

    const pinnedPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
           msg_type, rx_category, rx_title, body, media_url, media_mime,
           media_duration_ms, is_pinned, created_at
         FROM matrix_messages
         WHERE thread_id = ?1 AND (is_pinned = 1 OR msg_type = 'prescription')
         ORDER BY created_at DESC
         LIMIT ?2`
      )
      .all('thr_plan', 20);

    const streamDetail = streamPlan.map((r) => r.detail).join(' | ');
    const pinnedDetail = pinnedPlan.map((r) => r.detail).join(' | ');

    assert.match(streamDetail, /USING INDEX idx_matrix_messages_thread/i);
    assert.doesNotMatch(streamDetail, /TEMP B-TREE/i);
    assert.match(pinnedDetail, /USING INDEX idx_matrix_messages_pinned/i);
    assert.doesNotMatch(pinnedDetail, /TEMP B-TREE/i);
  } finally {
    sqlite.close();
  }
});

test('loadSerializedThreadState bounds 1,000 stream + 25 pinned rows, preserves ASC order, and deduplicates across all thread channels', async () => {
  const env = makeTestEnv();
  try {
    // 1. Sanctuary thread with 1,000 unpinned + 25 pinned rows (newer than initial seed messages)
    const sanctuaryThread = await ensureSanctuaryThread(env.DB, env);
    const baseMs = Date.now() + 60_000;
    const stmts = [];
    for (let i = 0; i < 1000; i++) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO matrix_messages (
              id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
              msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
            ) VALUES (?1, ?2, ?3, 'member', 'Circle Member', '', 'text', '', '', ?4, '', '', 0, 0, ?5)`
        ).bind(
          `s_msg_${String(i).padStart(4, '0')}`,
          sanctuaryThread.id,
          `$ev_stream_${i}`,
          `Reflection message ${i}`,
          new Date(baseMs + i * 1000).toISOString()
        )
      );
    }
    for (let i = 0; i < 25; i++) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO matrix_messages (
              id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
              msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
            ) VALUES (?1, ?2, ?3, 'practitioner', 'Meniscus', '', 'prescription', 'nejang', ?4, ?5, '', '', 0, 1, ?6)`
        ).bind(
          `s_rx_${String(i).padStart(2, '0')}`,
          sanctuaryThread.id,
          `$ev_pinned_${i}`,
          `Rx Title ${i}`,
          `Prescription body ${i}`,
          new Date(baseMs + (2000 + i) * 1000).toISOString()
        )
      );
    }
    await env.DB.batch(stmts);

    const sanctuaryState = await loadSerializedThreadState(
      env.DB,
      env,
      sanctuaryThread
    );
    assert.equal(sanctuaryState.messages.length, 50);
    assert.equal(sanctuaryState.pinnedPrescriptions.length, 20);

    // Verify chronological ASC ordering and that the newest window was selected
    for (let i = 1; i < sanctuaryState.messages.length; i++) {
      assert.ok(
        sanctuaryState.messages[i - 1].createdAt <=
          sanctuaryState.messages[i].createdAt,
        'Expected messages in ascending chronological order'
      );
    }
    assert.equal(sanctuaryState.messages[0].id, 's_msg_0950');
    assert.equal(sanctuaryState.messages[49].id, 's_msg_0999');

    for (let i = 1; i < sanctuaryState.pinnedPrescriptions.length; i++) {
      assert.ok(
        sanctuaryState.pinnedPrescriptions[i - 1].createdAt <=
          sanctuaryState.pinnedPrescriptions[i].createdAt,
        'Expected pinnedPrescriptions in ascending chronological order'
      );
    }
    assert.equal(sanctuaryState.pinnedPrescriptions[0].id, 's_rx_05');
    assert.equal(sanctuaryState.pinnedPrescriptions[19].id, 's_rx_24');

    // Verify zero overlap across sanctuary, booking, and inquiry channels
    const bookingThread = await ensureBookingMatrixThread({
      db: env.DB,
      env,
      booking: {
        id: 'bk_dedup_1',
        reference_code: 'MN-DEDUP1',
        session_id: 'initial',
        session_title: 'Initial Session',
        mode: 'online',
        start_utc: '2026-07-01T15:00:00.000Z',
        client_name: 'Lina',
        client_email: 'lina@example.com',
        client_phone: '',
        intake_intention: 'Ground breath',
        intake_care_notes: '',
        manage_token_hash: 'hash_dedup_1'
      }
    });
    const { thread: inquiryThread } = await createInquiryMatrixThread({
      db: env.DB,
      env,
      inquiryId: 'inq_dedup_1',
      senderName: 'Milo',
      senderEmail: 'milo@example.com',
      message: 'Question about session pacing'
    });
    await env.DB.prepare(
      `INSERT INTO matrix_messages (
          id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
          msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
        ) VALUES ('inq_rx_1', ?1, '$ev_inq_rx_1', 'practitioner', 'Meniscus', '', 'prescription', 'ngakso', 'Tone', 'Practice', '', '', 0, 1, ?2)`
    )
      .bind(inquiryThread.id, new Date().toISOString())
      .run();

    for (const state of [
      sanctuaryState,
      await loadSerializedThreadState(env.DB, env, bookingThread),
      await loadSerializedThreadState(env.DB, env, inquiryThread)
    ]) {
      const streamIds = new Set(state.messages.map((m) => m.id));
      for (const pinned of state.pinnedPrescriptions) {
        assert.equal(
          streamIds.has(pinned.id),
          false,
          `Pinned row ${pinned.id} must not duplicate inside messages for channel ${state.thread.channelType}`
        );
      }
    }
  } finally {
    env.DB.close();
  }
});

test('syncThreadFromHomeserver parallelizes Matrix HTTP calls, batches D1 writes in 1 db.batch(), enforces 3.5s debounce, and deduplicates controlRoomId', async () => {
  const baseEnv = makeTestEnv({
    MATRIX_HOMESERVER: 'https://matrix.example.test',
    MATRIX_ACCESS_TOKEN: 'mat_sync_token',
    MATRIX_CONTROL_ROOM_ID: '!control:example.test',
    MATRIX_SANCTUARY_ROOM_ID: '!sanctuary:example.test',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:example.test'
  });
  const { db, stats } = instrumentDb(baseEnv.DB);
  const env = { ...baseEnv, DB: db };

  const origFetch = globalThis.fetch;
  let inFlight = 0;
  let maxConcurrency = 0;
  let fetchCount = 0;
  const requestedUrls = [];

  const roomEvents = Array.from({ length: 25 }, (_, i) => ({
    type: 'm.room.message',
    event_id: `$ev_room_${i}`,
    sender: '@member:example.test',
    origin_server_ts: Date.UTC(2026, 6, 1, 10, 0, i),
    content: { msgtype: 'm.text', body: `Room event ${i}` }
  }));
  const relEvents = Array.from({ length: 30 }, (_, i) => ({
    type: 'm.room.message',
    event_id: `$ev_rel_${i}`,
    sender: '@practitioner:example.test',
    origin_server_ts: Date.UTC(2026, 6, 1, 11, 0, i),
    content: {
      msgtype: 'm.text',
      body: i % 5 === 0 ? `!rx #nejang Practice ${i}` : `Reply ${i}`
    }
  }));
  const controlEvents = [
    {
      type: 'm.room.message',
      event_id: '$ev_ctrl_block',
      sender: '@practitioner:example.test',
      origin_server_ts: Date.UTC(2026, 6, 1, 9, 0, 0),
      content: { msgtype: 'm.text', body: '!block 2026-09-15 Solitude day' }
    }
  ];

  globalThis.fetch = async (url) => {
    const urlStr = String(url);
    fetchCount++;
    requestedUrls.push(urlStr);
    inFlight++;
    if (inFlight > maxConcurrency) maxConcurrency = inFlight;
    await new Promise((resolve) => setTimeout(resolve, 25));
    inFlight--;

    if (
      urlStr.includes(encodeURIComponent('!control:example.test')) &&
      urlStr.includes('/messages')
    ) {
      return new Response(JSON.stringify({ chunk: controlEvents }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (
      urlStr.includes(encodeURIComponent('!dedicated:example.test')) &&
      urlStr.includes('/messages')
    ) {
      return new Response(JSON.stringify({ chunk: roomEvents }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (urlStr.includes('/relations/')) {
      return new Response(JSON.stringify({ chunk: relEvents }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  try {
    // Seed a booking thread with dedicated room + root event so all 3 fetches trigger
    await baseEnv.DB.prepare(
      `INSERT INTO matrix_threads (
          id, channel_type, context_id, token_hash, title,
          participant_name, participant_email, client_matrix_id,
          matrix_room_id, matrix_root_event_id, dedicated_matrix_room_id,
          live_room_slug, diagnosis_json, last_synced_at, created_at, updated_at
        ) VALUES (
          'thr_sync_perf', 'booking', 'bk_sync_perf', 'tok_sync_perf', 'Sync Test',
          'Ari', 'ari@example.com', '@ari:example.test',
          '!control:example.test', '$root_sync_1', '!dedicated:example.test',
          'slug-sync', '', '2020-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
        )`
    ).run();

    const staleThread = await baseEnv.DB.prepare(
      `SELECT * FROM matrix_threads WHERE id = 'thr_sync_perf'`
    ).first();

    // 1. Stale sync (force = true): 3 parallel HTTP calls, 1 db.batch(), 0 per-event SELECTs
    await syncThreadFromHomeserver(db, env, staleThread, true);

    assert.equal(
      fetchCount,
      3,
      'Expected 3 Matrix HTTP fetches (control, target room, thread relations)'
    );
    assert.ok(
      maxConcurrency > 1,
      `Expected parallel Matrix HTTP calls (maxConcurrency=${maxConcurrency})`
    );
    assert.equal(
      stats.selectMessagesCount,
      0,
      'Expected 0 per-event SELECT queries on matrix_messages'
    );
    assert.equal(
      stats.batchCalls,
      1,
      'Expected all D1 writes to commit in exactly 1 db.batch() call'
    );
    assert.equal(
      stats.individualRuns,
      0,
      'Expected 0 unbatched D1 write runs during sync'
    );
    assert.equal(
      stats.totalBatchedStatements,
      1 + 25 + 30 + 1,
      'Expected 1 control command + 25 room events + 30 thread relations + 1 last_synced_at UPDATE in batch'
    );

    const overrideRow = await baseEnv.DB.prepare(
      `SELECT is_blocked, reason FROM schedule_overrides WHERE date_ymd = '2026-09-15'`
    ).first();
    assert.equal(overrideRow?.is_blocked, 1);

    // 2. Debounced sync (last_synced_at within 3.5s, force = false): 0 HTTP calls and 0 D1 writes
    const freshThread = await baseEnv.DB.prepare(
      `SELECT * FROM matrix_threads WHERE id = 'thr_sync_perf'`
    ).first();

    const prevFetches = fetchCount;
    const prevBatches = stats.batchCalls;
    const prevRuns = stats.individualRuns;

    await syncThreadFromHomeserver(db, env, freshThread, false);

    assert.equal(
      fetchCount,
      prevFetches,
      'Expected 0 Matrix HTTP calls inside 3.5s debounce window'
    );
    assert.equal(
      stats.batchCalls,
      prevBatches,
      'Expected 0 db.batch() calls inside 3.5s debounce window'
    );
    assert.equal(
      stats.individualRuns,
      prevRuns,
      'Expected 0 D1 writes inside 3.5s debounce window'
    );

    // 3. Same-room deduplication when targetRoomId === cfg.controlRoomId
    requestedUrls.length = 0;
    const sameRoomThread = {
      ...staleThread,
      dedicated_matrix_room_id: '!control:example.test',
      matrix_root_event_id: ''
    };
    await syncThreadFromHomeserver(db, env, sameRoomThread, true);
    const controlMsgFetches = requestedUrls.filter(
      (u) =>
        u.includes(encodeURIComponent('!control:example.test')) &&
        u.includes('/messages')
    );
    assert.equal(
      controlMsgFetches.length,
      1,
      'Expected control room messages to be fetched only once when targetRoomId equals controlRoomId'
    );
  } finally {
    globalThis.fetch = origFetch;
    baseEnv.DB.close();
  }
});

test('POST /api/bookings/confirm (Stripe settlement) invokes ensureBookingMatrixThread once and returns booking + matrix payload', async () => {
  const baseEnv = makeTestEnv({
    STRIPE_SECRET_KEY: 'sk_test_confirm_key',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_confirm_key',
    MATRIX_HOMESERVER: 'https://matrix.example.test',
    MATRIX_ACCESS_TOKEN: 'mat_confirm_token',
    MATRIX_CONTROL_ROOM_ID: '!control:example.test',
    MATRIX_PRACTITIONER_USER_ID: '@practitioner:example.test'
  });
  const { db, stats } = instrumentDb(baseEnv.DB);
  const env = { ...baseEnv, DB: db };

  const origFetch = globalThis.fetch;
  let matrixRootPostCount = 0;

  globalThis.fetch = async (url, opts) => {
    const urlStr = String(url);
    const method = String(opts?.method || 'GET').toUpperCase();

    if (
      urlStr === 'https://api.stripe.com/v1/payment_intents' &&
      method === 'POST'
    ) {
      return new Response(
        JSON.stringify({
          id: 'pi_confirm_once_1',
          client_secret: 'pi_confirm_once_1_secret'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (
      urlStr ===
        'https://api.stripe.com/v1/payment_intents/pi_confirm_once_1' &&
      method === 'GET'
    ) {
      return new Response(
        JSON.stringify({ id: 'pi_confirm_once_1', status: 'succeeded' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/send/m.room.message/') && method === 'PUT') {
      matrixRootPostCount++;
      return new Response(
        JSON.stringify({ event_id: `$root_confirm_${matrixRootPostCount}` }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }
      );
    }
    if (urlStr.includes('/_matrix/client/')) {
      return new Response(JSON.stringify({ chunk: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`Unexpected fetch: ${method} ${urlStr}`);
  };

  try {
    // Find an open slot
    const now = new Date();
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
    );
    const monthStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const availRes = await handleApiRequest(
      new Request(
        `https://air.meniscus.space/api/availability?session=ongoing&mode=online&month=${monthStr}`
      ),
      env
    );
    const availData = await availRes.json();
    const firstDate = Object.keys(availData.days)[0];
    const startUtc = availData.days[firstDate][0].startUtc;

    // Create Stripe booking hold
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.77'
        },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc,
          clientName: 'Tenzin',
          clientEmail: 'tenzin@example.com',
          intakeIntention: 'Steadying breath and stillness.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();

    // Reset lookup counter right before confirm
    stats.bookingThreadLookupCount = 0;
    matrixRootPostCount = 0;

    const confirmRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.77'
        },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: hold.paymentIntentId,
          manageToken: hold.manageToken
        })
      }),
      env
    );
    assert.equal(confirmRes.status, 200);
    const payload = await confirmRes.json();

    assert.equal(payload.booking.status, 'confirmed');
    assert.ok(
      payload.matrix?.thread?.id,
      'Expected matrix.thread in confirm response'
    );
    assert.ok(Array.isArray(payload.matrix.pinnedPrescriptions));
    assert.ok(Array.isArray(payload.matrix.messages));
    assert.equal(
      stats.bookingThreadLookupCount,
      1,
      'Expected ensureBookingMatrixThread to execute exactly once during POST /api/bookings/confirm'
    );
    assert.equal(
      matrixRootPostCount,
      1,
      'Expected exactly one Matrix root booking post'
    );
  } finally {
    globalThis.fetch = origFetch;
    baseEnv.DB.close();
  }
});
