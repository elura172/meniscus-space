import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createLocalD1 } from '../src/local-d1.js';
import { buildBookingIcs } from '../src/ics.js';
import { sendBookingReminderEmail } from '../src/email.js';
import { processScheduledReminders } from '../src/reminders.js';
import { handleApiRequest } from '../src/router.js';
import { sha256Hex } from '../src/crypto.js';
import { PRACTICE_CONFIG } from '../practice.config.js';
import { formatReadableDateTime } from '../src/time.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const migrationPath = path.join(pkgRoot, 'migrations', '0001_init.sql');

const SECRET_ROOM = 'https://secret-room.example.test/private-room-99';
const SECRET_STUDIO = '42 Secret Cedar Lane, Montreal QC';

function makeEnv(overrides = {}) {
  const db = createLocalD1(':memory:', migrationPath);
  const sentEmails = [];
  const env = {
    DB: db,
    PUBLIC_SITE_URL: 'https://air.meniscus.space',
    ONLINE_ROOM_URL: SECRET_ROOM,
    SANCTUARY_ADDRESS: SECRET_STUDIO,
    PRACTITIONER_EMAIL: 'hello@meniscus.space',
    PRACTITIONER_NAME: 'Meniscus / air',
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

async function seedBooking(db, overrides = {}) {
  const nowIso = new Date().toISOString();
  const startUtc = overrides.start_utc || new Date(Date.now() + 25 * 3_600_000).toISOString();
  const durationMinutes = overrides.duration_minutes ?? 75;
  const endUtc =
    overrides.end_utc || new Date(Date.parse(startUtc) + durationMinutes * 60_000).toISOString();
  const rawToken = overrides.rawManageToken || `tok_${crypto.randomUUID()}`;
  const manageTokenHash = overrides.manage_token_hash ?? (await sha256Hex(rawToken));

  const row = {
    id: overrides.id || crypto.randomUUID(),
    reference_code: overrides.reference_code || `MN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    ics_uid: overrides.ics_uid || `${crypto.randomUUID()}@meniscus.space`,
    ics_sequence: overrides.ics_sequence ?? 0,
    session_id: overrides.session_id || 'ongoing',
    session_title: overrides.session_title || 'Breath & Movement',
    mode: overrides.mode || 'online',
    duration_minutes: durationMinutes,
    buffer_minutes: overrides.buffer_minutes ?? 30,
    amount_cents: overrides.amount_cents ?? 16500,
    currency: overrides.currency || 'CAD',
    start_utc: startUtc,
    end_utc: endUtc,
    client_timezone: overrides.client_timezone || 'America/Vancouver',
    client_name: overrides.client_name || 'Elena Vance',
    client_email: overrides.client_email || 'elena@example.com',
    client_phone: overrides.client_phone || '',
    intake_intention: overrides.intake_intention || 'Breath steadiness and nervous-system settling.',
    intake_care_notes: overrides.intake_care_notes || '',
    agreed_policy_at: overrides.agreed_policy_at || nowIso,
    status: overrides.status || 'confirmed',
    hold_expires_at: overrides.hold_expires_at ?? null,
    payment_provider: overrides.payment_provider || 'stripe',
    payment_intent_id: overrides.payment_intent_id || `pi_${crypto.randomUUID()}`,
    manage_token_hash: manageTokenHash,
    email_delivery_status: overrides.email_delivery_status || 'sent:cloudflare',
    reminder_24h_sent_at: overrides.reminder_24h_sent_at ?? null,
    reminder_1h_sent_at: overrides.reminder_1h_sent_at ?? null,
    created_at: overrides.created_at || nowIso,
    updated_at: overrides.updated_at || nowIso
  };

  await db
    .prepare(
      `INSERT INTO bookings (
         id, reference_code, ics_uid, ics_sequence, session_id, session_title, mode,
         duration_minutes, buffer_minutes, amount_cents, currency, start_utc, end_utc,
         client_timezone, client_name, client_email, client_phone, intake_intention,
         intake_care_notes, agreed_policy_at, status, hold_expires_at, payment_provider,
         payment_intent_id, manage_token_hash, email_delivery_status,
         reminder_24h_sent_at, reminder_1h_sent_at, created_at, updated_at
       ) VALUES (
         ?1, ?2, ?3, ?4, ?5, ?6, ?7,
         ?8, ?9, ?10, ?11, ?12, ?13,
         ?14, ?15, ?16, ?17, ?18,
         ?19, ?20, ?21, ?22, ?23,
         ?24, ?25, ?26,
         ?27, ?28, ?29, ?30
       )`
    )
    .bind(
      row.id,
      row.reference_code,
      row.ics_uid,
      row.ics_sequence,
      row.session_id,
      row.session_title,
      row.mode,
      row.duration_minutes,
      row.buffer_minutes,
      row.amount_cents,
      row.currency,
      row.start_utc,
      row.end_utc,
      row.client_timezone,
      row.client_name,
      row.client_email,
      row.client_phone,
      row.intake_intention,
      row.intake_care_notes,
      row.agreed_policy_at,
      row.status,
      row.hold_expires_at,
      row.payment_provider,
      row.payment_intent_id,
      row.manage_token_hash,
      row.email_delivery_status,
      row.reminder_24h_sent_at,
      row.reminder_1h_sent_at,
      row.created_at,
      row.updated_at
    )
    .run();

  return { row, rawToken };
}

async function findTwoOpenSlots(env, { session = 'ongoing', mode = 'online' } = {}) {
  const now = new Date();
  const found = [];
  for (let offset = 0; offset < 3; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const monthStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const res = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=${session}&mode=${mode}&month=${monthStr}`),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    for (const dayKey of Object.keys(data.days || {})) {
      for (const slot of data.days[dayKey] || []) {
        // Pick slots well beyond 48h from now so reschedule cutoff is open
        if (Date.parse(slot.startUtc) > Date.now() + 72 * 3_600_000) {
          found.push(slot);
          if (found.length >= 2) return found;
        }
      }
    }
  }
  throw new Error('Expected at least two open slots > 72h ahead');
}

test('buildBookingIcs emits two RFC 5545 VALARM blocks on REQUEST and folds all lines to <= 75 UTF-8 octets', () => {
  const booking = {
    ics_uid: 'booking-valarm-1@meniscus.space',
    ics_sequence: 0,
    start_utc: '2026-08-15T18:30:00.000Z',
    end_utc: '2026-08-15T20:00:00.000Z',
    session_title: 'Warm Compress & Deep Restoration — Né-Jang & Hor-mé Extended Session',
    client_name: 'Elena Vance',
    client_email: 'elena@example.com'
  };

  const ics = buildBookingIcs({
    booking,
    method: 'REQUEST',
    organizerName: 'Meniscus / air',
    organizerEmail: 'hello@meniscus.space',
    locationText: SECRET_ROOM,
    descriptionText: 'Session details with preparation notes.'
  });

  // Verify every single CRLF-delimited line is <= 75 UTF-8 octets
  const encoder = new TextEncoder();
  const lines = ics.split('\r\n');
  for (const line of lines) {
    const octets = encoder.encode(line).byteLength;
    assert.ok(octets <= 75, `Line exceeded 75 UTF-8 octets (${octets}): ${line}`);
  }

  // Unfold and inspect VALARM structure inside VEVENT
  const unfolded = ics.replace(/\r\n[ \t]/g, '');
  const alarmBlocks = unfolded.match(/BEGIN:VALARM[\s\S]*?END:VALARM/g) || [];
  assert.equal(alarmBlocks.length, 2, 'Expected exactly 2 VALARM blocks on REQUEST');

  assert.match(alarmBlocks[0], /ACTION:DISPLAY/);
  assert.match(alarmBlocks[0], /TRIGGER:-P1D/);
  assert.match(alarmBlocks[0], /DESCRIPTION:.+/);

  assert.match(alarmBlocks[1], /ACTION:DISPLAY/);
  assert.match(alarmBlocks[1], /TRIGGER:-PT1H/);
  assert.match(alarmBlocks[1], /DESCRIPTION:.+/);

  // VALARM blocks must appear inside VEVENT
  const eventStart = unfolded.indexOf('BEGIN:VEVENT');
  const eventEnd = unfolded.indexOf('END:VEVENT');
  const firstAlarm = unfolded.indexOf('BEGIN:VALARM');
  const lastAlarmEnd = unfolded.lastIndexOf('END:VALARM');
  assert.ok(eventStart < firstAlarm && lastAlarmEnd < eventEnd, 'VALARM blocks must be nested inside VEVENT');
});

test('buildBookingIcs omits VALARM blocks when method is CANCEL', () => {
  const booking = {
    ics_uid: 'booking-valarm-cancel@meniscus.space',
    ics_sequence: 1,
    start_utc: '2026-08-15T18:30:00.000Z',
    end_utc: '2026-08-15T20:00:00.000Z',
    session_title: 'Breath & Movement',
    client_name: 'Elena Vance',
    client_email: 'elena@example.com'
  };

  const ics = buildBookingIcs({
    booking,
    method: 'CANCEL',
    organizerName: 'Meniscus / air',
    organizerEmail: 'hello@meniscus.space',
    locationText: SECRET_ROOM,
    descriptionText: 'Cancelled session.'
  });

  assert.match(ics, /METHOD:CANCEL/);
  assert.match(ics, /STATUS:CANCELLED/);
  assert.equal(ics.includes('BEGIN:VALARM'), false, 'CANCEL invites must not include VALARM');
  assert.equal(ics.includes('TRIGGER:'), false, 'CANCEL invites must not include TRIGGER');
});

test('processScheduledReminders sends 24h and 1h client-only reminders once and is idempotent on re-run', async () => {
  const { env, db, sentEmails } = makeEnv();
  const baseNowMs = Date.parse('2026-08-10T12:00:00.000Z');

  // Booking 25 hours away (inside 24-26h window)
  const b24 = await seedBooking(db, {
    reference_code: 'MN-24H001',
    mode: 'online',
    client_timezone: 'America/Vancouver',
    client_email: 'client24@example.com',
    start_utc: new Date(baseNowMs + 25 * 3_600_000).toISOString()
  });

  // Booking 60 minutes away (inside 45-75m window)
  const b1 = await seedBooking(db, {
    reference_code: 'MN-01H001',
    mode: 'in_person',
    client_timezone: 'America/Toronto',
    client_email: 'client1h@example.com',
    start_utc: new Date(baseNowMs + 60 * 60_000).toISOString()
  });

  // Booking 5 days away (outside both windows)
  await seedBooking(db, {
    reference_code: 'MN-FAR001',
    client_email: 'far@example.com',
    start_utc: new Date(baseNowMs + 120 * 3_600_000).toISOString()
  });

  const firstRun = await processScheduledReminders(env, { nowMs: baseNowMs });
  assert.equal(firstRun.sent24h, 1);
  assert.equal(firstRun.sent1h, 1);
  assert.equal(firstRun.errors, 0);
  assert.equal(sentEmails.length, 2, 'Should send exactly 2 client-only emails (zero practitioner copies)');

  // Verify 24h email contents
  const mail24 = sentEmails.find(m => m.to === 'client24@example.com');
  assert.ok(mail24, 'Expected 24h email to client24@example.com');
  assert.match(mail24.subject, /24h/i);
  assert.ok(mail24.text.includes(SECRET_ROOM), 'Confirmed 24h online reminder should include ONLINE_ROOM_URL');
  assert.ok(
    mail24.text.includes(formatReadableDateTime(b24.row.start_utc, 'America/Vancouver')),
    '24h reminder must format time in client_timezone'
  );
  assert.ok(
    mail24.text.includes(formatReadableDateTime(b24.row.start_utc, PRACTICE_CONFIG.timezone)),
    '24h reminder must format time in PRACTICE_CONFIG.timezone'
  );
  assert.match(mail24.text, /24 hours/i, '24h reminder must state 24-hour reschedule policy');
  assert.ok(mail24.text.includes('https://air.meniscus.space'), '24h reminder should reference PUBLIC_SITE_URL');
  assert.equal(mail24.text.includes(b24.rawToken), false, 'Cron reminder must never include raw manage token');
  assert.equal(mail24.text.includes('#manage?token='), false, 'Cron reminder must never reconstruct raw manage links');

  // Verify 1h email contents
  const mail1h = sentEmails.find(m => m.to === 'client1h@example.com');
  assert.ok(mail1h, 'Expected 1h email to client1h@example.com');
  assert.match(mail1h.subject, /1h/i);
  assert.ok(mail1h.text.includes(SECRET_STUDIO), 'Confirmed 1h in-person reminder should include SANCTUARY_ADDRESS');
  assert.equal(mail1h.text.includes(b1.rawToken), false, '1h reminder must never include raw manage token');

  // Verify practitioner was NOT emailed
  assert.equal(
    sentEmails.some(m => m.to === 'hello@meniscus.space'),
    false,
    'Reminder emails must be client-only'
  );

  // Verify DB timestamps recorded
  const row24 = await db.prepare(`SELECT reminder_24h_sent_at, reminder_1h_sent_at FROM bookings WHERE id = ?1`).bind(b24.row.id).first();
  assert.equal(row24.reminder_24h_sent_at, new Date(baseNowMs).toISOString());
  assert.equal(row24.reminder_1h_sent_at, null);

  const row1h = await db.prepare(`SELECT reminder_24h_sent_at, reminder_1h_sent_at FROM bookings WHERE id = ?1`).bind(b1.row.id).first();
  assert.equal(row1h.reminder_24h_sent_at, null);
  assert.equal(row1h.reminder_1h_sent_at, new Date(baseNowMs).toISOString());

  // Immediate re-run must send zero duplicates
  const secondRun = await processScheduledReminders(env, { nowMs: baseNowMs + 60_000 });
  assert.equal(secondRun.sent24h, 0);
  assert.equal(secondRun.sent1h, 0);
  assert.equal(sentEmails.length, 2, 'Re-running scheduled handler immediately must send 0 duplicate emails');
});

test('processScheduledReminders skips cancelled, pending_approval, and pending_payment bookings and never leaks private coordinates', async () => {
  const { env, db, sentEmails } = makeEnv();
  const baseNowMs = Date.parse('2026-08-10T12:00:00.000Z');

  for (const status of ['cancelled', 'pending_approval', 'pending_payment']) {
    await seedBooking(db, {
      status,
      mode: 'online',
      client_email: `${status}-24h@example.com`,
      start_utc: new Date(baseNowMs + 25 * 3_600_000).toISOString()
    });
    await seedBooking(db, {
      status,
      mode: 'in_person',
      client_email: `${status}-1h@example.com`,
      start_utc: new Date(baseNowMs + 60 * 60_000).toISOString()
    });
  }

  const result = await processScheduledReminders(env, { nowMs: baseNowMs });
  assert.equal(result.processed, 0);
  assert.equal(result.sent24h, 0);
  assert.equal(result.sent1h, 0);
  assert.equal(sentEmails.length, 0);

  // Direct guard check on sendBookingReminderEmail
  const unconfirmedGuard = await sendBookingReminderEmail({
    env,
    booking: { status: 'pending_approval', mode: 'online', client_email: 'x@example.com' },
    stage: '24h'
  });
  assert.equal(unconfirmedGuard.skipped, true);
  assert.equal(sentEmails.length, 0);
});

test('processScheduledReminders handles concurrent runs without duplicates and releases claim on transport failure', async () => {
  const { env, db, sentEmails } = makeEnv();
  const baseNowMs = Date.parse('2026-08-10T12:00:00.000Z');

  const seeded = await seedBooking(db, {
    reference_code: 'MN-RACE01',
    client_email: 'race@example.com',
    start_utc: new Date(baseNowMs + 25 * 3_600_000).toISOString()
  });

  // Concurrent invocations
  const [r1, r2] = await Promise.all([
    processScheduledReminders(env, { nowMs: baseNowMs }),
    processScheduledReminders(env, { nowMs: baseNowMs })
  ]);
  assert.equal(r1.sent24h + r2.sent24h, 1, 'Concurrent cron runs must send exactly once');
  assert.equal(sentEmails.length, 1);

  // Transient transport failure releases claim so retry succeeds
  let shouldFail = true;
  const retryEnv = {
    ...env,
    EMAIL: {
      async send(payload) {
        if (shouldFail) {
          throw new Error('Simulated 503 email outage');
        }
        sentEmails.push(payload);
        return { messageId: `msg_${sentEmails.length}` };
      }
    }
  };

  await db
    .prepare(`UPDATE bookings SET reminder_24h_sent_at = NULL WHERE id = ?1`)
    .bind(seeded.row.id)
    .run();

  const failedRun = await processScheduledReminders(retryEnv, { nowMs: baseNowMs });
  assert.equal(failedRun.errors, 1);
  assert.equal(failedRun.sent24h, 0);

  const afterFail = await db.prepare(`SELECT reminder_24h_sent_at FROM bookings WHERE id = ?1`).bind(seeded.row.id).first();
  assert.equal(afterFail.reminder_24h_sent_at, null, 'Failed dispatch should release claim for next cron retry');

  shouldFail = false;
  const recoveredRun = await processScheduledReminders(retryEnv, { nowMs: baseNowMs + 15 * 60_000 });
  assert.equal(recoveredRun.errors, 0);
  assert.equal(recoveredRun.sent24h, 1);
  assert.equal(sentEmails.length, 2);
});

test('POST /api/bookings/reschedule clears reminder_24h_sent_at and reminder_1h_sent_at so reminders fire again', async () => {
  const { env, db, sentEmails } = makeEnv();
  const [slotA, slotB] = await findTwoOpenSlots(env, { session: 'ongoing', mode: 'online' });

  const seeded = await seedBooking(db, {
    session_id: 'ongoing',
    mode: 'online',
    start_utc: slotA.startUtc,
    end_utc: slotA.endUtc,
    reminder_24h_sent_at: '2026-08-01T10:00:00.000Z',
    reminder_1h_sent_at: '2026-08-02T09:00:00.000Z'
  });

  const res = await handleApiRequest(
    new Request('https://air.meniscus.space/api/bookings/reschedule', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.77'
      },
      body: JSON.stringify({
        token: seeded.rawToken,
        newStartUtc: slotB.startUtc,
        clientTimezone: 'America/Toronto'
      })
    }),
    env
  );
  assert.equal(res.status, 200);

  const updated = await db
    .prepare(`SELECT start_utc, reminder_24h_sent_at, reminder_1h_sent_at FROM bookings WHERE id = ?1`)
    .bind(seeded.row.id)
    .first();
  assert.equal(updated.start_utc, slotB.startUtc);
  assert.equal(updated.reminder_24h_sent_at, null, 'Reschedule must clear reminder_24h_sent_at');
  assert.equal(updated.reminder_1h_sent_at, null, 'Reschedule must clear reminder_1h_sent_at');

  // Clear reschedule notification emails and verify cron fires again for new start_utc
  sentEmails.length = 0;
  const newStartMs = Date.parse(slotB.startUtc);
  const run24 = await processScheduledReminders(env, { nowMs: newStartMs - 25 * 3_600_000 });
  assert.equal(run24.sent24h, 1);
  const run1 = await processScheduledReminders(env, { nowMs: newStartMs - 60 * 60_000 });
  assert.equal(run1.sent1h, 1);
  assert.equal(sentEmails.length, 2);
});

test('Sequential D1 migrations 0001..0004 apply cleanly and Worker config declares cron trigger and scheduled handler', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    for (const file of ['0001_init.sql', '0002_hardening.sql', '0003_waitlist.sql', '0004_reminders.sql']) {
      const sql = readFileSync(path.join(pkgRoot, 'migrations', file), 'utf8');
      sqlite.exec(sql);
    }
    const cols = sqlite.prepare(`PRAGMA table_info(bookings)`).all().map(c => c.name);
    assert.ok(cols.includes('reminder_24h_sent_at'), 'bookings must have reminder_24h_sent_at column');
    assert.ok(cols.includes('reminder_1h_sent_at'), 'bookings must have reminder_1h_sent_at column');
  } finally {
    sqlite.close();
  }

  const cfConfig = readFileSync(path.join(pkgRoot, 'cloudflare.config.ts'), 'utf8');
  assert.match(cfConfig, /triggers\.scheduled\(\{\s*schedule:\s*['"]\*\/15 \* \* \* \*['"]\s*\}\)/);

  const indexTs = readFileSync(path.join(pkgRoot, 'src', 'index.ts'), 'utf8');
  assert.match(indexTs, /async\s+scheduled\s*\(/);
  assert.match(indexTs, /processScheduledReminders/);
});
