import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalD1 } from '../src/local-d1.js';
import { handleApiRequest } from '../src/router.js';
import { signPractitionerActionToken } from '../src/crypto.js';
import { createBookingPaymentIntent } from '../src/stripe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const migrationPath = path.join(pkgRoot, 'migrations', '0001_init.sql');
const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

function makeEnv(overrides = {}) {
  const db = createLocalD1(':memory:', migrationPath);
  const sentEmails = [];
  const env = {
    DB: db,
    PUBLIC_SITE_URL: 'https://air.meniscus.space',
    ONLINE_ROOM_URL: 'https://secret-room.example.test/private-room',
    SANCTUARY_ADDRESS: '42 Secret Cedar Lane, Montreal QC',
    PRACTITIONER_SECRET: 'test-prac-secret-recurring',
    EMAIL_FROM: 'bookings@meniscus.space',
    EMAIL: {
      async send(payload) {
        sentEmails.push(payload);
        return { messageId: `msg_${sentEmails.length}` };
      }
    },
    ...overrides
  };
  return { env, db, sentEmails };
}

async function findFirstOpenSlot(env, { session = 'ongoing', mode = 'online' } = {}) {
  const now = new Date();
  for (let offset = 0; offset < 3; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const monthStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const res = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=${session}&mode=${mode}&month=${monthStr}`),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    const dates = Object.keys(data.days || {}).sort();
    for (const ymd of dates) {
      if (data.days[ymd] && data.days[ymd].length > 0) {
        return { startUtc: data.days[ymd][0].startUtc, ymd, monthStr, slot: data.days[ymd][0] };
      }
    }
  }
  throw new Error('Expected at least one open slot within 3 months');
}

test('GET /api/config exposes schedule.recurrence and POST /api/availability/series-preview validates weekly/biweekly + conflicts + swap overrides', async () => {
  const { env, db } = makeEnv();
  try {
    const cfgRes = await handleApiRequest(new Request('https://air.meniscus.space/api/config'), env);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.ok(cfg.schedule.recurrence);
    assert.equal(cfg.schedule.recurrence.minOccurrences, 2);
    assert.equal(cfg.schedule.recurrence.maxOccurrences, 4);
    assert.equal(cfg.schedule.recurrence.cadences.weekly.intervalDays, 7);
    assert.equal(cfg.schedule.recurrence.cadences.biweekly.intervalDays, 14);

    const anchor = await findFirstOpenSlot(env, { session: 'ongoing', mode: 'online' });

    // Clean weekly 4-session preview
    const weeklyRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: anchor.startUtc,
          cadence: 'weekly',
          count: 4
        })
      }),
      env
    );
    assert.equal(weeklyRes.status, 200);
    const weekly = await weeklyRes.json();
    assert.equal(weekly.count, 4);
    assert.equal(weekly.allAvailable, true);
    assert.equal(weekly.hasConflicts, false);
    assert.equal(weekly.totalAmountCents, 16500 * 4);
    assert.equal(weekly.occurrences.length, 4);
    // Each occurrence is 7 days apart in local wall-clock time
    for (let i = 1; i < weekly.occurrences.length; i++) {
      const prev = new Date(weekly.occurrences[i - 1].startUtc).getTime();
      const curr = new Date(weekly.occurrences[i].startUtc).getTime();
      const diffHours = (curr - prev) / 3600000;
      assert.ok(diffHours >= 167 && diffHours <= 169, `Expected ~7 days apart, got ${diffHours}h`);
    }

    // Insert a conflicting D1 booking on occurrence #3 of the weekly series
    const targetOcc = weekly.occurrences[2];
    const targetEnd = new Date(new Date(targetOcc.startUtc).getTime() + 75 * 60000).toISOString();
    const nowIso = new Date().toISOString();
    await db.prepare(
      `INSERT INTO bookings (
        id, reference_code, ics_uid, session_id, session_title, mode, duration_minutes,
        buffer_minutes, amount_cents, currency, start_utc, end_utc, client_timezone,
        client_name, client_email, intake_intention, agreed_policy_at, status,
        payment_provider, manage_token_hash, created_at, updated_at
      ) VALUES (?1, ?2, ?3, 'ongoing', 'Ongoing Somatic Work', 'online', 75, 30, 16500, 'CAD', ?4, ?5, 'America/Toronto', 'Blocker', 'blocker@example.com', 'Block', ?6, 'confirmed', 'request', 'hash_blocker', ?6, ?6)`
    ).bind('blk_occ3', 'MN-BLK003', 'blk_occ3@meniscus.space', targetOcc.startUtc, targetEnd, nowIso).run();

    // Re-preview: occurrence #3 should report a conflict and suggest a replacement slot
    const conflictRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: anchor.startUtc,
          cadence: 'weekly',
          count: 4
        })
      }),
      env
    );
    assert.equal(conflictRes.status, 200);
    const conflictData = await conflictRes.json();
    assert.equal(conflictData.allAvailable, false);
    assert.equal(conflictData.hasConflicts, true);
    assert.equal(conflictData.occurrences[2].status, 'conflict');
    assert.ok(conflictData.occurrences[2].reason);
    assert.ok(conflictData.occurrences[2].suggestedSlot, 'Expected nearest open replacement suggestion');

    // Apply the suggested swap override and re-preview -> should now be allAvailable
    const swapSlot = conflictData.occurrences[2].suggestedSlot.startUtc;
    const swappedRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: anchor.startUtc,
          cadence: 'weekly',
          count: 4,
          overrides: { 2: swapSlot }
        })
      }),
      env
    );
    assert.equal(swappedRes.status, 200);
    const swappedData = await swappedRes.json();
    assert.equal(swappedData.allAvailable, true);
    assert.equal(swappedData.hasConflicts, false);
    assert.equal(swappedData.occurrences[2].startUtc, swapSlot);
    assert.equal(swappedData.occurrences[2].isOverridden, true);

    // Horizon guard: biweekly 4 sessions starting 40 days out pushes the 4th occurrence past 60 days
    const farStart = new Date(Date.now() + 40 * 86400000);
    // Align to a Tuesday/Thursday 14:00 UTC (morning America/Toronto)
    while (farStart.getUTCDay() !== 2 && farStart.getUTCDay() !== 4) {
      farStart.setUTCDate(farStart.getUTCDate() + 1);
    }
    farStart.setUTCHours(14, 0, 0, 0);
    const horizonRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: farStart.toISOString(),
          cadence: 'biweekly',
          count: 4
        })
      }),
      env
    );
    assert.equal(horizonRes.status, 200);
    const horizonData = await horizonRes.json();
    assert.equal(horizonData.allAvailable, false);
    assert.equal(horizonData.occurrences[3].status, 'conflict');
    assert.match(horizonData.occurrences[3].reason, /60-day|horizon/i);
  } finally {
    env.DB.close();
  }
});

test('POST /api/bookings/intent rolls back ALL rows in a series and returns 409 on a concurrent last-occurrence race', async () => {
  const { env, db } = makeEnv();
  try {
    const anchor = await findFirstOpenSlot(env, { session: 'ongoing', mode: 'online' });
    const previewRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: anchor.startUtc,
          cadence: 'weekly',
          count: 4
        })
      }),
      env
    );
    const preview = await previewRes.json();
    assert.equal(preview.allAvailable, true);
    const occurrences = preview.occurrences.map(o => o.startUtc);
    const lastStart = occurrences[3];
    const lastEnd = new Date(new Date(lastStart).getTime() + 75 * 60000).toISOString();

    // Wrap db.prepare so that when the 4th series row is inserted, a concurrent booking
    // lands on that exact slot right before the post-insert race check runs.
    let seriesInsertCount = 0;
    const origPrepare = db.prepare.bind(db);
    const raceDb = {
      ...db,
      batch: db.batch.bind(db),
      close: db.close.bind(db),
      prepare(sql) {
        const stmt = origPrepare(sql);
        if (typeof sql === 'string' && sql.includes('INSERT INTO bookings') && sql.includes('series_id')) {
          const origBind = stmt.bind.bind(stmt);
          stmt.bind = (...args) => {
            const bound = origBind(...args);
            const origRun = bound.run.bind(bound);
            bound.run = async () => {
              const res = await origRun();
              seriesInsertCount += 1;
              if (seriesInsertCount === 4) {
                const nowIso = new Date().toISOString();
                await origPrepare(
                  `INSERT INTO bookings (
                    id, reference_code, ics_uid, session_id, session_title, mode, duration_minutes,
                    buffer_minutes, amount_cents, currency, start_utc, end_utc, client_timezone,
                    client_name, client_email, intake_intention, agreed_policy_at, status,
                    payment_provider, manage_token_hash, created_at, updated_at
                  ) VALUES ('race_winner', 'MN-RACE01', 'race_winner@meniscus.space', 'ongoing', 'Ongoing Somatic Work', 'online', 75, 30, 16500, 'CAD', ?1, ?2, 'America/Toronto', 'Racer', 'racer@example.com', 'Race', ?3, 'confirmed', 'request', 'hash_race', ?3, ?3)`
                ).bind(lastStart, lastEnd, nowIso).run();
              }
              return res;
            };
            return bound;
          };
        }
        return stmt;
      }
    };

    const raceEnv = { ...env, DB: raceDb };
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: occurrences[0],
          occurrences,
          recurrenceRule: 'weekly',
          clientName: 'Soren Lin',
          clientEmail: 'soren@example.com',
          clientPhone: '514-555-0199',
          intakeIntention: 'Steadying weekly breath practice.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      raceEnv
    );

    assert.equal(intentRes.status, 409, 'Expected 409 Conflict when final occurrence loses race');

    // Verify zero rows from the rolled-back series remain in D1 (only race_winner exists)
    const remaining = await db.prepare('SELECT id, series_id FROM bookings').all();
    assert.equal(remaining.results.length, 1);
    assert.equal(remaining.results[0].id, 'race_winner');
    assert.equal(remaining.results[0].series_id, null);
  } finally {
    db.close();
  }
});

test('Recurring series full lifecycle: Request-to-Book, practitioner approval, combined multi-VEVENT .ics, per-session reschedule, and release', async () => {
  const { env, db, sentEmails } = makeEnv();
  try {
    const anchor = await findFirstOpenSlot(env, { session: 'ongoing', mode: 'online' });
    const previewRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: anchor.startUtc,
          cadence: 'biweekly',
          count: 3
        })
      }),
      env
    );
    const preview = await previewRes.json();
    assert.equal(preview.allAvailable, true);
    const occurrences = preview.occurrences.map(o => o.startUtc);

    // 1. Create series intent
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.81' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: occurrences[0],
          occurrences,
          recurrenceRule: 'biweekly',
          clientName: 'Clara Moreau',
          clientEmail: 'clara@example.com',
          clientPhone: '514-555-0142',
          intakeIntention: 'Biweekly nervous system integration.',
          clientTimezone: 'America/Toronto',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();
    assert.ok(hold.seriesId);
    assert.equal(hold.seriesCount, 3);
    assert.equal(hold.recurrenceRule, 'biweekly');
    assert.equal(hold.amountCents, 16500 * 3);
    assert.equal(hold.occurrences.length, 3);

    // 2. Confirm as Request-to-Book -> all 3 rows become pending_approval
    const confirmRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.81' },
        body: JSON.stringify({
          bookingId: hold.bookingId,
          paymentIntentId: hold.paymentIntentId,
          manageToken: hold.manageToken,
          paymentMethod: 'request'
        })
      }),
      env
    );
    assert.equal(confirmRes.status, 200);
    const confirmed = await confirmRes.json();
    assert.equal(confirmed.booking.status, 'pending_approval');
    assert.equal(confirmed.booking.seriesCount, 3);
    assert.equal(confirmed.booking.seriesOccurrences.length, 3);
    assert.equal(confirmed.booking.clientPhone, '514-555-0142');

    const rowsAfterRequest = await db.prepare('SELECT id, status, series_index FROM bookings WHERE series_id = ?1 ORDER BY series_index ASC').bind(hold.seriesId).all();
    assert.equal(rowsAfterRequest.results.length, 3);
    assert.ok(rowsAfterRequest.results.every(r => r.status === 'pending_approval'));

    // 3. Practitioner approves the series -> all 3 rows transition to confirmed
    const approveToken = await signPractitionerActionToken({
      secret: env.PRACTITIONER_SECRET,
      bookingId: hold.bookingId,
      action: 'approve',
      expMs: Date.now() + 3_600_000
    });
    const approveRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: approveToken })
      }),
      env
    );
    assert.equal(approveRes.status, 200);

    const rowsAfterApprove = await db.prepare('SELECT id, status FROM bookings WHERE series_id = ?1').bind(hold.seriesId).all();
    assert.ok(rowsAfterApprove.results.every(r => r.status === 'confirmed'));

    // Practitioner approval rotates the manage token and sends the new link via confirmation email
    const clientConfirmedMail = sentEmails.find(m => m.to === 'clara@example.com' && m.subject.includes('confirmed'));
    assert.ok(clientConfirmedMail);
    assert.ok(clientConfirmedMail.text.includes('3 sessions'));
    assert.ok(clientConfirmedMail.text.includes('$495'));
    const tokenMatch = /#manage\?token=([A-Za-z0-9_-]+)/.exec(clientConfirmedMail.text);
    assert.ok(tokenMatch, 'Expected rotated manage token in confirmation email');
    const confirmedManageToken = tokenMatch[1];

    // 4. Combined .ics contains 3 VEVENT blocks
    const icsRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/ics', {
        headers: { Authorization: `Bearer ${confirmedManageToken}` }
      }),
      env
    );
    assert.equal(icsRes.status, 200);
    const icsText = await icsRes.text();
    const veventMatches = icsText.match(/BEGIN:VEVENT/g) || [];
    assert.equal(veventMatches.length, 3, 'Expected 3 VEVENT blocks in combined series .ics');
    assert.ok(icsText.includes('secret-room.example.test'));

    // 5. Manage endpoint returns clientPhone + seriesOccurrences for rebooking prefill
    const manageRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${confirmedManageToken}` }
      }),
      env
    );
    assert.equal(manageRes.status, 200);
    const manageData = await manageRes.json();
    assert.equal(manageData.booking.clientPhone, '514-555-0142');
    assert.equal(manageData.booking.seriesOccurrences.length, 3);

    // 6. Per-session reschedule of occurrence #2 leaves occurrence #1 untouched
    const occ2 = manageData.booking.seriesOccurrences[1];
    const occ2Date = new Date(occ2.startUtc);
    const occ2Month = `${occ2Date.getUTCFullYear()}-${String(occ2Date.getUTCMonth() + 1).padStart(2, '0')}`;
    const availRes = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=ongoing&mode=online&month=${occ2Month}`),
      env
    );
    const avail = await availRes.json();
    const replacementSlot = Object.values(avail.days).flat().find(s => s.startUtc !== occ2.startUtc && !occurrences.includes(s.startUtc));
    assert.ok(replacementSlot, 'Expected an open replacement slot for occurrence #2');

    const reschedRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/reschedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${confirmedManageToken}` },
        body: JSON.stringify({ bookingId: occ2.id, newStartUtc: replacementSlot.startUtc })
      }),
      env
    );
    assert.equal(reschedRes.status, 200);
    const reschedData = await reschedRes.json();
    assert.equal(reschedData.booking.seriesOccurrences[0].startUtc, occurrences[0]);
    assert.equal(reschedData.booking.seriesOccurrences[1].startUtc, replacementSlot.startUtc);

    // 8. Test release on a separate pending_payment series cancels all rows in that series
    const anchor2 = await findFirstOpenSlot(env, { session: 'ongoing', mode: 'online' });
    const prev2Res = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability/series-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'ongoing', mode: 'online', startUtc: anchor2.startUtc, cadence: 'weekly', count: 2 })
      }),
      env
    );
    const prev2 = await prev2Res.json();
    const hold2Res = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.82' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: prev2.occurrences[0].startUtc,
          occurrences: prev2.occurrences.map(o => o.startUtc),
          recurrenceRule: 'weekly',
          clientName: 'Test Release',
          clientEmail: 'release@example.com',
          intakeIntention: 'Release test',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(hold2Res.status, 201);
    const hold2 = await hold2Res.json();

    const relRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: hold2.bookingId, manageToken: hold2.manageToken })
      }),
      env
    );
    assert.equal(relRes.status, 200);
    const relRows = await db.prepare('SELECT status FROM bookings WHERE series_id = ?1').bind(hold2.seriesId).all();
    assert.equal(relRows.results.length, 2);
    assert.ok(relRows.results.every(r => r.status === 'cancelled'));
  } finally {
    db.close();
  }
});

test('Stripe createBookingPaymentIntent charges total series amount and omits manage_token; single-slot intent remains backward compatible', async () => {
  // 1. Unit test Stripe PI total amount calculation
  let capturedBody = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    capturedBody = String(opts.body || '');
    return new Response(JSON.stringify({ id: 'pi_series_test', client_secret: 'pi_series_test_secret_123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  try {
    const pi = await createBookingPaymentIntent({
      env: { STRIPE_SECRET_KEY: 'sk_test_mock', STRIPE_PUBLISHABLE_KEY: 'pk_test_mock' },
      booking: {
        id: 'bk_1',
        referenceCode: 'MN-SER001',
        mode: 'online',
        startUtc: '2026-06-02T14:00:00.000Z',
        clientName: 'Clara Moreau',
        clientEmail: 'clara@example.com'
      },
      session: { id: 'ongoing', title: 'Ongoing Somatic Work', amountCents: 16500, currency: 'cad' },
      totalAmountCents: 16500 * 4,
      seriesCount: 4,
      seriesId: 'ser_abc123'
    });
    assert.equal(pi.paymentIntentId, 'pi_series_test');
    assert.equal(pi.provider, 'stripe');
    const params = new URLSearchParams(capturedBody);
    assert.equal(params.get('amount'), '66000');
    assert.equal(params.get('metadata[series_count]'), '4');
    assert.equal(params.get('metadata[series_id]'), 'ser_abc123');
    assert.equal(params.get('metadata[manage_token]'), null);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 2. Single-slot booking omitting recurrence fields remains backward compatible
  const { env, db } = makeEnv();
  try {
    const slot = await findFirstOpenSlot(env, { session: 'ongoing', mode: 'online' });
    const res = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.85' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          startUtc: slot.startUtc,
          clientName: 'Single Slot Client',
          clientEmail: 'single@example.com',
          intakeIntention: 'Single session check',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(data.seriesId, null);
    assert.equal(data.seriesCount, 1);
    assert.equal(data.amountCents, 16500);
    const row = await db.prepare('SELECT series_id, recurrence_rule, series_index FROM bookings WHERE id = ?1').bind(data.bookingId).first();
    assert.equal(row.series_id, null);
    assert.equal(row.recurrence_rule, null);
    assert.equal(row.series_index, null);
  } finally {
    db.close();
  }
});

test('Frontend contracts: cadence strip, series preview, portal Book again, Book next session, and safe prefill (never auto-checks consent or signature)', () => {
  // HTML controls
  assert.match(html, /id="manage-book-again-btn"[^>]*>Book again<\/button>/);
  assert.match(html, /id="book-another-btn"[^>]*>Book next session<\/button>/);
  assert.match(html, /id="recurrence-strip"/);
  assert.match(html, /id="cadence-selector"/);
  assert.match(html, /id="series-count-selector"/);
  assert.match(html, /id="series-preview-panel"/);
  assert.match(html, /id="cal-series-legend"/);

  // JS rebook prefill explicitly clears consent checkbox and typed signature
  assert.match(appJs, /function startRebookFlow\(/);
  assert.match(appJs, /if\(intakePolicyEl\) intakePolicyEl\.checked = false;/);
  assert.match(appJs, /if\(intakeSignatureEl\) intakeSignatureEl\.value = '';/);
  assert.match(appJs, /\/api\/availability\/series-preview/);
});
