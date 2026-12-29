import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalD1 } from '../src/local-d1.js';
import { handleApiRequest } from '../src/router.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const migrationPath = path.join(pkgRoot, 'migrations', '0001_init.sql');
const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');
const styleCss = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');

function makeEnv(overrides = {}) {
  const db = createLocalD1(':memory:', migrationPath);
  const sentEmails = [];
  const env = {
    DB: db,
    PUBLIC_SITE_URL: 'https://air.meniscus.space',
    ONLINE_ROOM_URL: 'https://secret-room.example.test/private-room',
    SANCTUARY_ADDRESS: '42 Secret Cedar Lane, Montreal QC',
    PRACTITIONER_SECRET: 'test-prac-secret-cancel',
    EMAIL_FROM: 'bookings@meniscus.space',
    EMAIL: {
      async send(payload) {
        sentEmails.push(payload);
        return { messageId: `msg_${sentEmails.length}` };
      }
    },
    ...overrides
  };
  return { env, sentEmails };
}

async function findNextOpenSlot(env, { session = 'ongoing', mode = 'online' } = {}) {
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
    const dates = Object.keys(data.days || {});
    for (const ymd of dates) {
      for (const slot of data.days[ymd]) {
        if (Date.parse(slot.startUtc) - Date.now() > 48 * 3_600_000) {
          return { startUtc: slot.startUtc, ymd, monthStr };
        }
      }
    }
  }
  throw new Error('Expected at least one open slot >48h ahead');
}

async function createBooking(env, { ip = '198.51.100.70', confirm = true } = {}) {
  const slot = await findNextOpenSlot(env);
  const intentRes = await handleApiRequest(
    new Request('https://air.meniscus.space/api/bookings/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({
        sessionId: 'ongoing',
        mode: 'online',
        startUtc: slot.startUtc,
        clientName: 'Elena Rostova',
        clientEmail: 'elena.rostova@example.com',
        intakeIntention: 'Restoring breath rhythm.',
        clientTimezone: 'America/Toronto',
        agreedPolicy: true
      })
    }),
    env
  );
  assert.equal(intentRes.status, 201);
  const hold = await intentRes.json();

  if (!confirm) {
    return { hold, slot };
  }

  const confirmRes = await handleApiRequest(
    new Request('https://air.meniscus.space/api/bookings/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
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
  return { hold, confirmed, slot };
}

test('Portal markup, styles, and client JS contracts for status banner, cancel bench, and Step 4 link', () => {
  assert.match(html, /id="manage-status-banner"/);
  assert.match(html, /id="manage-status-kicker"/);
  assert.match(html, /id="manage-status-copy"/);
  assert.match(html, /id="manage-open-cancel-btn"/);
  assert.match(html, /id="manage-resched-note"/);
  assert.match(html, /id="manage-cancel-bench"/);
  assert.match(html, /id="manage-confirm-cancel-btn"/);
  assert.match(html, /id="manage-keep-booking-btn"/);

  assert.match(styleCss, /\.manage-status-banner\[data-status="confirmed"\]/);
  assert.match(styleCss, /\.manage-status-banner\[data-status="pending_approval"\]/);
  assert.match(styleCss, /\.manage-status-banner\[data-status="cancelled"\]/);
  assert.match(styleCss, /\.cancel-bench\s*\{/);

  assert.match(appJs, /View or withdraw request →/);
  assert.match(appJs, /Download calendar cancellation/);
  assert.match(appJs, /Download tentative invite/);
  assert.match(appJs, /\/api\/bookings\/cancel/);
});

test('pending_approval booking: manage payload fields, self-serve withdrawal, METHOD:CANCEL email & ICS, and double-cancel guard', async () => {
  const { env, sentEmails } = makeEnv();
  try {
    const { hold } = await createBooking(env, { ip: '198.51.100.71' });

    const manageRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${hold.manageToken}` }
      }),
      env
    );
    assert.equal(manageRes.status, 200);
    const manageData = await manageRes.json();
    assert.equal(manageData.booking.status, 'pending_approval');
    assert.equal(manageData.booking.canReschedule, false);
    assert.equal(manageData.booking.canCancel, true);
    assert.equal(manageData.booking.rescheduleUnavailableReason, 'pending_approval');
    assert.equal(manageData.booking.setting, null);

    const beforeEmails = sentEmails.length;
    const cancelRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.71' },
        body: JSON.stringify({ token: hold.manageToken })
      }),
      env
    );
    assert.equal(cancelRes.status, 200);
    const cancelData = await cancelRes.json();
    assert.equal(cancelData.booking.status, 'cancelled');
    assert.equal(cancelData.booking.canReschedule, false);
    assert.equal(cancelData.booking.canCancel, false);
    assert.equal(cancelData.booking.rescheduleUnavailableReason, 'cancelled');
    assert.equal(cancelData.booking.holdExpiresAt, null);

    const dbRow = await env.DB.prepare(`SELECT status, ics_sequence, hold_expires_at FROM bookings WHERE id = ?1`)
      .bind(hold.bookingId)
      .first();
    assert.equal(dbRow.status, 'cancelled');
    assert.equal(Number(dbRow.ics_sequence), 1);
    assert.equal(dbRow.hold_expires_at, null);

    // Cancellation emails dispatched with METHOD:CANCEL attachment
    const newEmails = sentEmails.slice(beforeEmails);
    assert.equal(newEmails.length, 2);
    const clientCancelMail = newEmails.find(m => m.to === 'elena.rostova@example.com');
    assert.ok(clientCancelMail);
    assert.match(clientCancelMail.subject, /Session cancelled/);
    assert.ok(clientCancelMail.attachments?.[0]?.type?.includes('method=CANCEL'));

    // ICS endpoint stays accessible and returns METHOD:CANCEL
    const icsRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/ics', {
        headers: { Authorization: `Bearer ${hold.manageToken}` }
      }),
      env
    );
    assert.equal(icsRes.status, 200);
    assert.match(icsRes.headers.get('Content-Type') || '', /method=CANCEL/i);
    const icsBody = await icsRes.text();
    assert.ok(icsBody.includes('METHOD:CANCEL'));

    // Duplicate cancel returns 409 and sends no duplicate emails
    const afterCancelEmailCount = sentEmails.length;
    const secondCancel = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.71' },
        body: JSON.stringify({ token: hold.manageToken })
      }),
      env
    );
    assert.equal(secondCancel.status, 409);
    assert.equal(sentEmails.length, afterCancelEmailCount);
  } finally {
    env.DB.close();
  }
});

test('confirmed booking: outside 24h can cancel via Bearer token; inside 24h cutoff returns 409 and within_cutoff reason', async () => {
  const { env, sentEmails } = makeEnv();
  try {
    // 1. Confirmed booking > 48h out
    const { hold: farHold } = await createBooking(env, { ip: '198.51.100.72' });
    await env.DB.prepare(`UPDATE bookings SET status = 'confirmed' WHERE id = ?1`)
      .bind(farHold.bookingId)
      .run();

    const farManage = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${farHold.manageToken}` }
      }),
      env
    );
    assert.equal(farManage.status, 200);
    const farData = await farManage.json();
    assert.equal(farData.booking.status, 'confirmed');
    assert.equal(farData.booking.canReschedule, true);
    assert.equal(farData.booking.canCancel, true);
    assert.equal(farData.booking.rescheduleUnavailableReason, null);

    const beforeEmails = sentEmails.length;
    const cancelFar = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${farHold.manageToken}`,
          'CF-Connecting-IP': '198.51.100.72'
        },
        body: JSON.stringify({})
      }),
      env
    );
    assert.equal(cancelFar.status, 200);
    const cancelFarData = await cancelFar.json();
    assert.equal(cancelFarData.booking.status, 'cancelled');
    assert.equal(sentEmails.length, beforeEmails + 2);

    // 2. Confirmed booking inside 24h cutoff (starts in 6 hours)
    const { hold: soonHold } = await createBooking(env, { ip: '198.51.100.73' });
    const soonStart = new Date(Date.now() + 6 * 3_600_000).toISOString();
    const soonEnd = new Date(Date.now() + 7.25 * 3_600_000).toISOString();
    await env.DB.prepare(`UPDATE bookings SET status = 'confirmed', start_utc = ?1, end_utc = ?2 WHERE id = ?3`)
      .bind(soonStart, soonEnd, soonHold.bookingId)
      .run();

    const soonManage = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${soonHold.manageToken}` }
      }),
      env
    );
    assert.equal(soonManage.status, 200);
    const soonData = await soonManage.json();
    assert.equal(soonData.booking.status, 'confirmed');
    assert.equal(soonData.booking.canReschedule, false);
    assert.equal(soonData.booking.canCancel, false);
    assert.equal(soonData.booking.rescheduleUnavailableReason, 'within_cutoff');

    const cancelSoon = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.73' },
        body: JSON.stringify({ token: soonHold.manageToken })
      }),
      env
    );
    assert.equal(cancelSoon.status, 409);
    const cancelSoonErr = await cancelSoon.json();
    assert.match(cancelSoonErr.error, /24 hours/i);
    assert.match(cancelSoonErr.error, /hello@meniscus\.space/i);

    // Verify status was not changed
    const stillConfirmed = await env.DB.prepare(`SELECT status FROM bookings WHERE id = ?1`)
      .bind(soonHold.bookingId)
      .first();
    assert.equal(stillConfirmed.status, 'confirmed');

    // 3. pending_payment booking is rejected with 404
    const { hold: unpaidHold } = await createBooking(env, { ip: '198.51.100.74', confirm: false });
    const cancelUnpaid = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.74' },
        body: JSON.stringify({ token: unpaidHold.manageToken })
      }),
      env
    );
    assert.equal(cancelUnpaid.status, 404);

    // 4. Missing token returns 400
    const missingToken = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.74' },
        body: JSON.stringify({})
      }),
      env
    );
    assert.equal(missingToken.status, 400);
  } finally {
    env.DB.close();
  }
});
