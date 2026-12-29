import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalD1 } from '../src/local-d1.js';
import { handleApiRequest } from '../src/router.js';
import { computeMonthSlots, verifyCandidateSlot } from '../src/availability.js';
import { buildCalendarLinks } from '../src/calendar-links.js';
import { zonedDateTimeToUtcMs, getZonedParts, formatYmd } from '../src/time.js';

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
    PRACTITIONER_SECRET: 'test-prac-secret-tz-cal',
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

test('computeMonthSlots buckets evening America/Toronto slots onto next Asia/Tokyo calendar date, including Dec 31 -> Jan 1 boundary', () => {
  // Dec 2026: Thursday 2026-12-31 in America/Toronto (EST, UTC-5) has online window 14:30 - 18:30 EST
  // 17:30 EST = 22:30 UTC on Dec 31 = 07:30 JST on 2027-01-01!
  // Anchor nowMs to 2026-12-20T12:00:00Z so Dec 31 and Jan 1 are well within [minNoticeHours, horizonDays].
  const nowMs = Date.parse('2026-12-20T12:00:00.000Z');

  // 1. Default (omitted clientTimezone) -> America/Toronto
  const decToronto = computeMonthSlots({
    sessionId: 'initial', // 60 min
    mode: 'online',
    monthStr: '2026-12',
    nowMs
  });
  assert.equal(decToronto.practiceTimezone, 'America/Toronto');
  assert.equal(decToronto.clientTimezone, 'America/Toronto');
  assert.ok(decToronto.days['2026-12-31']?.length > 0, 'Expected Dec 31 slots in America/Toronto');
  const dec31LateUtc = new Date(zonedDateTimeToUtcMs(2026, 12, 31, 17, 30, 0, 'America/Toronto')).toISOString();
  assert.ok(
    decToronto.days['2026-12-31'].some(s => s.startUtc === dec31LateUtc),
    'Expected 17:30 EST slot on 2026-12-31 in America/Toronto'
  );

  // 2. Asia/Tokyo for 2026-12 must NOT contain 2026-12-31's 17:30 EST slot (that is 2027-01-01 07:30 JST)
  const decTokyo = computeMonthSlots({
    sessionId: 'initial',
    mode: 'online',
    monthStr: '2026-12',
    clientTimezone: 'Asia/Tokyo',
    nowMs
  });
  assert.equal(decTokyo.clientTimezone, 'Asia/Tokyo');
  assert.equal(
    (decTokyo.days['2026-12-31'] || []).some(s => s.startUtc === dec31LateUtc),
    false,
    'Dec 31 17:30 EST must not be bucketed under 2026-12-31 in Asia/Tokyo'
  );
  // Every single slot in decTokyo must belong to 2026-12 in Asia/Tokyo
  for (const [ymd, slots] of Object.entries(decTokyo.days)) {
    assert.ok(ymd.startsWith('2026-12-'), `Unexpected key ${ymd} in 2026-12 Tokyo result`);
    for (const slot of slots) {
      const p = getZonedParts(Date.parse(slot.startUtc), 'Asia/Tokyo');
      assert.equal(formatYmd(p.year, p.month, p.day), ymd);
    }
  }

  // 3. Asia/Tokyo for 2027-01 MUST capture Dec 31 17:30 EST under 2027-01-01!
  const janTokyo = computeMonthSlots({
    sessionId: 'initial',
    mode: 'online',
    monthStr: '2027-01',
    clientTimezone: 'Asia/Tokyo',
    nowMs
  });
  assert.equal(janTokyo.clientTimezone, 'Asia/Tokyo');
  assert.ok(janTokyo.days['2027-01-01']?.length > 0, 'Expected 2027-01-01 slots in Asia/Tokyo from Dec 31 EST');
  assert.ok(
    janTokyo.days['2027-01-01'].some(s => s.startUtc === dec31LateUtc),
    'Expected Dec 31 17:30 EST slot under 2027-01-01 in Asia/Tokyo'
  );

  // 4. Tuesday evening Toronto slot appears under Wednesday in Asia/Tokyo
  // 2026-12-22 is Tuesday; 17:30 EST = 22:30 UTC = 2026-12-23 07:30 JST (Wednesday)
  const tueLateUtc = new Date(zonedDateTimeToUtcMs(2026, 12, 22, 17, 30, 0, 'America/Toronto')).toISOString();
  assert.ok(
    (decTokyo.days['2026-12-23'] || []).some(s => s.startUtc === tueLateUtc),
    'Expected Tuesday evening America/Toronto slot under Wednesday in Asia/Tokyo'
  );

  // 5. verifyCandidateSlot still validates UTC slots strictly against America/Toronto windows
  const validCheck = verifyCandidateSlot({
    sessionId: 'initial',
    mode: 'online',
    startUtc: dec31LateUtc,
    nowMs
  });
  assert.equal(validCheck.ok, true);

  // Monday 14:30 EST (2026-12-28) has no online window in America/Toronto -> rejected
  const monInvalidUtc = new Date(zonedDateTimeToUtcMs(2026, 12, 28, 14, 30, 0, 'America/Toronto')).toISOString();
  const invalidCheck = verifyCandidateSlot({
    sessionId: 'initial',
    mode: 'online',
    startUtc: monInvalidUtc,
    nowMs
  });
  assert.equal(invalidCheck.ok, false);
});

test('GET /api/availability validates tz parameter (400 on invalid, defaults to America/Toronto when omitted, buckets in requested tz)', async () => {
  const { env } = makeEnv();
  try {
    // 1. Invalid tz -> HTTP 400
    const badTzRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability?session=initial&mode=online&tz=Mars/Olympus_Mons'),
      env
    );
    assert.equal(badTzRes.status, 400);
    const badTzData = await badTzRes.json();
    assert.match(badTzData.error, /timezone/i);

    const emptyTzRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/availability?session=initial&mode=online&tz='),
      env
    );
    assert.equal(emptyTzRes.status, 400);

    // 2. Omitted tz -> preserves America/Toronto output
    const now = new Date();
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const monthStr = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}`;

    const defaultRes = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=initial&mode=online&month=${monthStr}`),
      env
    );
    assert.equal(defaultRes.status, 200);
    const defaultData = await defaultRes.json();
    assert.equal(defaultData.practiceTimezone, 'America/Toronto');
    assert.equal(defaultData.clientTimezone, 'America/Toronto');
    for (const [ymd, slots] of Object.entries(defaultData.days)) {
      for (const slot of slots) {
        const p = getZonedParts(Date.parse(slot.startUtc), 'America/Toronto');
        assert.equal(formatYmd(p.year, p.month, p.day), ymd);
      }
    }

    // 3. Explicit tz=Asia/Tokyo -> every bucket matches Asia/Tokyo calendar date
    const tokyoRes = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=initial&mode=online&month=${monthStr}&tz=Asia%2FTokyo`),
      env
    );
    assert.equal(tokyoRes.status, 200);
    const tokyoData = await tokyoRes.json();
    assert.equal(tokyoData.practiceTimezone, 'America/Toronto');
    assert.equal(tokyoData.clientTimezone, 'Asia/Tokyo');
    assert.ok(tokyoData.totalSlots > 0, 'Expected open slots in Asia/Tokyo');
    for (const [ymd, slots] of Object.entries(tokyoData.days)) {
      assert.ok(ymd.startsWith(`${monthStr}-`));
      for (const slot of slots) {
        const p = getZonedParts(Date.parse(slot.startUtc), 'Asia/Tokyo');
        assert.equal(formatYmd(p.year, p.month, p.day), ymd);
      }
    }
  } finally {
    env.DB.close();
  }
});

test('buildCalendarLinks generates valid Google Calendar and Outlook Web URLs with exact UTC timestamps', () => {
  const links = buildCalendarLinks({
    title: 'Breath & Movement · Meniscus / air',
    startUtc: '2026-07-14T21:30:00.000Z',
    endUtc: '2026-07-14T22:45:00.000Z',
    description: 'Reference: MN-ABC123\nSetting: Private Online Room',
    location: 'https://room.example/session'
  });

  assert.ok(links);
  const gUrl = new URL(links.googleUrl);
  assert.equal(gUrl.origin, 'https://calendar.google.com');
  assert.equal(gUrl.pathname, '/calendar/render');
  assert.equal(gUrl.searchParams.get('action'), 'TEMPLATE');
  assert.equal(gUrl.searchParams.get('text'), 'Breath & Movement · Meniscus / air');
  assert.equal(gUrl.searchParams.get('dates'), '20260714T213000Z/20260714T224500Z');
  assert.equal(gUrl.searchParams.get('location'), 'https://room.example/session');
  assert.ok(gUrl.searchParams.get('details').includes('MN-ABC123'));

  const oUrl = new URL(links.outlookUrl);
  assert.equal(oUrl.origin, 'https://outlook.live.com');
  assert.equal(oUrl.pathname, '/calendar/0/deeplink/compose');
  assert.equal(oUrl.searchParams.get('rru'), 'addevent');
  assert.equal(oUrl.searchParams.get('subject'), 'Breath & Movement · Meniscus / air');
  assert.equal(oUrl.searchParams.get('startdt'), '2026-07-14T21:30:00.000Z');
  assert.equal(oUrl.searchParams.get('enddt'), '2026-07-14T22:45:00.000Z');
  assert.equal(oUrl.searchParams.get('location'), 'https://room.example/session');
  assert.ok(oUrl.searchParams.get('body').includes('MN-ABC123'));
});

test('Booking confirmation, approval, rescheduling, and cancellation expose calendar links with strict pending_approval privacy', async () => {
  const { env, sentEmails } = makeEnv();
  try {
    // Pick two open slots in Asia/Tokyo
    const now = new Date();
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const monthStr = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}`;
    const availRes = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=initial&mode=online&month=${monthStr}&tz=Asia%2FTokyo`),
      env
    );
    assert.equal(availRes.status, 200);
    const availData = await availRes.json();
    const dates = Object.keys(availData.days);
    assert.ok(dates.length >= 2, 'Expected at least 2 available dates');
    const slot1 = availData.days[dates[0]][0];
    const slot2 = availData.days[dates[1]][0];

    // 1. Create booking intent with Asia/Tokyo
    const intentRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({
          sessionId: 'initial',
          mode: 'online',
          startUtc: slot1.startUtc,
          clientName: 'Kenji Sato',
          clientEmail: 'kenji@example.com',
          intakeIntention: 'Evening breath settling from Tokyo.',
          intakeCareNotes: '[Consent] Signed: Kenji Sato',
          clientTimezone: 'Asia/Tokyo',
          agreedPolicy: true
        })
      }),
      env
    );
    assert.equal(intentRes.status, 201);
    const hold = await intentRes.json();

    // 2. Confirm in request mode -> pending_approval
    const confirmRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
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
    const pendingData = await confirmRes.json();
    assert.equal(pendingData.booking.status, 'pending_approval');
    assert.equal(pendingData.booking.clientTimezone, 'Asia/Tokyo');
    assert.ok(pendingData.booking.calendarLinks?.googleUrl.startsWith('https://calendar.google.com/calendar/render?'));
    assert.ok(pendingData.booking.calendarLinks?.outlookUrl.startsWith('https://outlook.live.com/calendar/0/deeplink/compose?'));
    // Privacy guardrail: private room URL must NOT leak in pending_approval calendarLinks or email
    assert.equal(pendingData.booking.calendarLinks.googleUrl.includes('secret-room.example.test'), false);
    assert.equal(pendingData.booking.calendarLinks.outlookUrl.includes('secret-room.example.test'), false);

    const pendingClientMail = sentEmails.find(m => m.to === 'kenji@example.com');
    assert.ok(pendingClientMail);
    assert.ok(pendingClientMail.html.includes('Google Calendar'));
    assert.ok(pendingClientMail.html.includes('Outlook Web'));
    assert.ok(pendingClientMail.html.includes('Apple Calendar (.ics)'));
    assert.ok(pendingClientMail.text.includes('https://calendar.google.com/calendar/render?'));
    assert.ok(pendingClientMail.text.includes('https://outlook.live.com/calendar/0/deeplink/compose?'));
    assert.equal(pendingClientMail.html.includes('secret-room.example.test'), false);

    // 3. Practitioner approves -> confirmed booking exposes private room URL in calendarLinks & email
    const approveRes = await handleApiRequest(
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
    assert.equal(approveRes.status, 200);
    const approvedData = await approveRes.json();
    const approvedToken = new URL(approvedData.booking.manageUrl).hash.split('token=')[1];
    assert.ok(approvedToken);

    const confirmedManageRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/manage', {
        headers: { Authorization: `Bearer ${decodeURIComponent(approvedToken)}` }
      }),
      env
    );
    assert.equal(confirmedManageRes.status, 200);
    const manageData = await confirmedManageRes.json();
    assert.equal(manageData.booking.status, 'confirmed');
    assert.ok(
      decodeURIComponent(manageData.booking.calendarLinks.googleUrl).includes('secret-room.example.test'),
      'Confirmed booking Google Calendar link should include private room URL'
    );
    assert.ok(
      decodeURIComponent(manageData.booking.calendarLinks.outlookUrl).includes('secret-room.example.test'),
      'Confirmed booking Outlook link should include private room URL'
    );

    // 4. Reschedule to slot2 with new timezone Europe/London -> updated calendar links in response and email
    const prevMailCount = sentEmails.length;
    const reschedRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/reschedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.78' },
        body: JSON.stringify({
          token: decodeURIComponent(approvedToken),
          newStartUtc: slot2.startUtc,
          clientTimezone: 'Europe/London'
        })
      }),
      env
    );
    assert.equal(reschedRes.status, 200);
    const reschedData = await reschedRes.json();
    assert.equal(reschedData.booking.clientTimezone, 'Europe/London');
    assert.equal(reschedData.booking.startUtc, slot2.startUtc);
    const reschedOutlook = new URL(reschedData.booking.calendarLinks.outlookUrl);
    assert.equal(reschedOutlook.searchParams.get('startdt'), slot2.startUtc);
    assert.equal(reschedOutlook.searchParams.get('enddt'), slot2.endUtc);

    const reschedMail = sentEmails.slice(prevMailCount).find(m => m.to === 'kenji@example.com');
    assert.ok(reschedMail, 'Expected reschedule email to client');
    assert.ok(reschedMail.html.includes('Google Calendar'));
    assert.ok(reschedMail.html.includes('Outlook Web'));
    assert.ok(reschedMail.text.includes(encodeURIComponent(slot2.startUtc)));
  } finally {
    env.DB.close();
  }
});

test('HTML and app.js expose accessible timezone selectors, fallback list, and Google/Outlook/Apple calendar actions', () => {
  // Timezone selectors in Step II and Reschedule bench
  assert.match(html, /<label[^>]*for="booking-tz-select"[^>]*>Timezone<\/label>/);
  assert.match(html, /<select[^>]*id="booking-tz-select"/);
  assert.match(html, /<label[^>]*for="manage-tz-select"[^>]*>Timezone<\/label>/);
  assert.match(html, /<select[^>]*id="manage-tz-select"/);

  // Calendar links in confirmation and manage views
  assert.match(html, /id="confirmed-gcal-link"[^>]*>Google Calendar/);
  assert.match(html, /id="confirmed-outlook-link"[^>]*>Outlook Web/);
  assert.match(html, /id="confirmed-ics-link"[^>]*>Apple Calendar \(\.ics\)/);
  assert.match(html, /id="manage-gcal-link"[^>]*>Google Calendar/);
  assert.match(html, /id="manage-outlook-link"[^>]*>Outlook Web/);
  assert.match(html, /id="manage-ics-link"[^>]*>Apple Calendar \(\.ics\)/);

  // Client JS contracts: curated fallback, tz query param & cache key, clientTimezone submission
  assert.match(appJs, /const CURATED_TIMEZONES = \[/);
  assert.match(appJs, /Intl\.supportedValuesOf/);
  assert.match(appJs, /const cacheKey = `\$\{reqParams\.session\}\|\$\{reqParams\.mode\}\|\$\{monthStr\}\|\$\{activeTz\}`;/);
  assert.match(appJs, /&tz=\$\{encodeURIComponent\(activeTz\)\}/);
  assert.match(appJs, /clientTimezone:\s*selectedTimezone/);
  assert.match(appJs, /clientTimezone:\s*reschedCalendar\.getTimezone\(\)/);
});
