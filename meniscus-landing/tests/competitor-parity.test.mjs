import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalD1 } from '../src/local-d1.js';
import { handleApiRequest } from '../src/router.js';
import { signPractitionerActionToken } from '../src/crypto.js';
import { getSessionPrep } from '../practice.config.js';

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
    PRACTITIONER_SECRET: 'test-prac-secret-wave4',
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
    if (dates.length > 0 && data.days[dates[0]].length > 0) {
      return { startUtc: data.days[dates[0]][0].startUtc, ymd: dates[0], monthStr, data };
    }
  }
  throw new Error('Expected at least one open slot in next 3 months');
}

async function createPendingApprovalBooking(env, {
  sessionId = 'ongoing',
  mode = 'online',
  clientEmail = 'elena@example.com',
  intakeCareNotes = '[Screening] None noted\n[Consent] Signed: Elena Vance · Policy v2026-04',
  ip = '198.51.100.40'
} = {}) {
  const slot = await findNextOpenSlot(env, { session: sessionId, mode });
  const intentRes = await handleApiRequest(
    new Request('https://air.meniscus.space/api/bookings/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({
        sessionId,
        mode,
        startUtc: slot.startUtc,
        clientName: 'Elena Vance',
        clientEmail,
        intakeIntention: 'Steadying nervous system and restoring breath depth.',
        intakeCareNotes,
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

test('0e33d912: Step III screening, consent signature, draft persistence, and non-Matrix prep delivery', async () => {
  // Markup contracts
  assert.match(html, /id="intake-screening-group"/);
  assert.match(html, /id="screening-breath-group"/);
  assert.match(html, /id="screening-compress-group"/);
  assert.match(html, /id="intake-care-notes"/);
  assert.match(html, /id="intake-signature"[^>]*required/);
  assert.match(html, /id="intake-signature-error"/);
  assert.match(html, /id="confirmed-prep-card"/);
  assert.match(html, /id="manage-prep-card"/);

  // Client JS contracts: serializes intakeCareNotes + sessionStorage draft per session
  assert.match(appJs, /meniscus\.intake\.draft\./);
  assert.match(appJs, /buildSerializedCareNotes/);
  assert.match(appJs, /intakeCareNotes,/);
  assert.match(appJs, /renderSessionPrepCard\(/);

  // Backend & email + .ics contracts (with Matrix NOT live -> edge_sandbox)
  const { env, sentEmails } = makeEnv();
  try {
    const cfgRes = await handleApiRequest(new Request('https://air.meniscus.space/api/config'), env);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.matrix.mode, 'edge_sandbox');
    assert.ok(cfg.schedule.maxBookableMonth);
    assert.ok(cfg.sessions.every(s => s.prep && s.prep.title && Array.isArray(s.prep.checklist)));

    const { hold, confirmed } = await createPendingApprovalBooking(env, {
      sessionId: 'immersion',
      mode: 'online',
      intakeCareNotes: '[Screening] Sensitivity to nutmeg, cumin, or sesame oil\n[Care Notes] Prefer plain warm cloth\n[Consent] Signed: Elena Vance · Policy v2026-04'
    });

    assert.equal(confirmed.booking.prep.title, getSessionPrep('immersion').title);
    assert.ok(confirmed.booking.prep.checklist.length >= 2);

    // Client email & practitioner email both dispatched
    const clientMail = sentEmails.find(m => m.to === 'elena@example.com');
    const pracMail = sentEmails.find(m => m.to === 'hello@meniscus.space');
    assert.ok(clientMail, 'Expected client email to be dispatched');
    assert.ok(pracMail, 'Expected practitioner email to be dispatched');
    assert.ok(clientMail.text.includes(getSessionPrep('immersion').title));
    assert.ok(clientMail.html.includes(getSessionPrep('immersion').title));
    assert.ok(pracMail.text.includes('Sensitivity to nutmeg, cumin, or sesame oil'));
    assert.ok(pracMail.text.includes('Signed: Elena Vance'));

    // .ics includes tailored preparation notes without leaking private coordinates while pending_approval
    const icsRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/bookings/ics', {
        headers: { Authorization: `Bearer ${hold.manageToken}` }
      }),
      env
    );
    assert.equal(icsRes.status, 200);
    const icsText = await icsRes.text();
    assert.ok(icsText.includes('Warm Herbal Compress'));
    assert.equal(icsText.includes('secret-room.example.test'), false);
  } finally {
    env.DB.close();
  }
});

test('dbe4453e: 60-day maxBookableMonth bounds, nextAvailableDate/alternateMode hints, and POST /api/waitlist', async () => {
  assert.match(appJs, /function isAtOrAfterMaxMonth\(/);
  assert.match(appJs, /nextBtn\.disabled = isAtOrAfterMaxMonth\(/);
  assert.match(appJs, /data-cal-jump-date|dataset\.calJumpDate/);
  assert.match(appJs, /data-cal-switch-mode|dataset\.calSwitchMode/);
  assert.match(html, /id="waitlist-1to1-panel"/);
  assert.match(html, /id="waitlist-1to1-form"/);

  const { env, sentEmails } = makeEnv();
  try {
    // 1. Availability includes maxBookableMonth
    const open = await findNextOpenSlot(env, { session: 'ongoing', mode: 'in_person' });
    assert.match(open.data.maxBookableMonth, /^\d{4}-\d{2}$/);
    assert.equal(open.data.alternateMode, 'online');

    // 2. Querying a month beyond 60-day horizon returns totalSlots=0 + nextAvailableDate + alternateModeNextDate
    const now = new Date();
    const far = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 4, 1));
    const farMonth = `${far.getUTCFullYear()}-${String(far.getUTCMonth() + 1).padStart(2, '0')}`;
    const farRes = await handleApiRequest(
      new Request(`https://air.meniscus.space/api/availability?session=ongoing&mode=in_person&month=${farMonth}`),
      env
    );
    assert.equal(farRes.status, 200);
    const farData = await farRes.json();
    assert.equal(farData.totalSlots, 0);
    assert.match(farData.maxBookableMonth, /^\d{4}-\d{2}$/);
    assert.match(farData.nextAvailableDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(farData.alternateMode, 'online');
    assert.match(farData.alternateModeNextDate, /^\d{4}-\d{2}-\d{2}$/);

    // 3. POST /api/waitlist validates Content-Type, persists to D1, sends emails without leaking private coordinates
    const badCt = await handleApiRequest(
      new Request('https://air.meniscus.space/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '198.51.100.51' },
        body: '{}'
      }),
      env
    );
    assert.equal(badCt.status, 415);

    const badEmail = await handleApiRequest(
      new Request('https://air.meniscus.space/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.51' },
        body: JSON.stringify({ sessionId: 'ongoing', mode: 'in_person', clientName: 'Mina', clientEmail: 'not-an-email' })
      }),
      env
    );
    assert.equal(badEmail.status, 400);

    const wlRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.52' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'in_person',
          clientName: 'Mina Lin',
          clientEmail: 'mina@example.com',
          clientPhone: '+1 514 555 0199',
          preferredDays: ['Wed', 'Fri'],
          preferredTime: 'afternoon',
          dateWindow: 'July 2026',
          notes: 'Flexible for short-notice openings.'
        })
      }),
      env
    );
    assert.equal(wlRes.status, 201);
    const wlData = await wlRes.json();
    assert.equal(wlData.ok, true);
    assert.equal(wlData.status, 'open');
    assert.equal(JSON.stringify(wlData).includes('42 Secret Cedar Lane'), false);

    const dbRow = await env.DB.prepare(`SELECT * FROM waitlist_entries WHERE id = ?1`).bind(wlData.id).first();
    assert.ok(dbRow);
    assert.equal(dbRow.client_email, 'mina@example.com');
    assert.equal(dbRow.preferred_days, 'Wed, Fri');
    assert.equal(dbRow.preferred_time, 'afternoon');

    const wlClientMail = sentEmails.find(m => m.to === 'mina@example.com');
    const wlPracMail = sentEmails.find(m => m.to === 'hello@meniscus.space' && m.subject.includes('[Waitlist]'));
    assert.ok(wlClientMail, 'Expected waitlist client confirmation email');
    assert.ok(wlPracMail, 'Expected waitlist practitioner notification email');
    assert.equal(wlClientMail.text.includes('42 Secret Cedar Lane'), false);

    // 4. Waitlist rate limit enforces 429 after 8 requests from same IP
    for (let i = 0; i < 7; i++) {
      const r = await handleApiRequest(
        new Request('https://air.meniscus.space/api/waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.52' },
          body: JSON.stringify({
            sessionId: 'initial',
            mode: 'online',
            clientName: `Guest ${i}`,
            clientEmail: `guest${i}@example.com`
          })
        }),
        env
      );
      assert.equal(r.status, 201);
    }
    const ninth = await handleApiRequest(
      new Request('https://air.meniscus.space/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.52' },
        body: JSON.stringify({
          sessionId: 'initial',
          mode: 'online',
          clientName: 'Guest 9',
          clientEmail: 'guest9@example.com'
        })
      }),
      env
    );
    assert.equal(ninth.status, 429);
  } finally {
    env.DB.close();
  }
});

test('3a00b9eb: signed HMAC email approval/decline links, safe GET inspection, decline reason, and hidden sessionStorage queue', async () => {
  // Hidden route is NOT linked in public left navigation rail
  const navMatch = /<nav class="index-links"[\s\S]*?<\/nav>/.exec(html);
  assert.ok(navMatch, 'Expected .index-links nav in index.html');
  assert.equal(navMatch[0].includes('practitioner'), false, 'Public nav rail must not link to #practitioner');
  assert.match(html, /<section id="practitioner-view"[^>]*hidden/);
  assert.match(html, /id="prac-lock-btn"/);
  assert.match(appJs, /const SESSION_KEY = 'meniscus\.practitioner_key'/);
  assert.equal(appJs.includes("localStorage.setItem('meniscus.practitioner_key'"), false);

  const { env, sentEmails } = makeEnv();
  try {
    // 1. Create first pending_approval booking -> verify practitioner email contains signed Approve & Decline links
    const { hold: hold1 } = await createPendingApprovalBooking(env, {
      clientEmail: 'clara@example.com',
      ip: '198.51.100.61'
    });
    const pracMail1 = sentEmails.find(m => m.to === 'hello@meniscus.space' && m.text.includes('clara@example.com'));
    assert.ok(pracMail1, 'Expected practitioner email for pending_approval');
    const approveMatch = /#practitioner\?action_token=([A-Za-z0-9._%-]+)/.exec(pracMail1.text);
    assert.ok(approveMatch, 'Expected signed approve action_token link in practitioner text email');
    assert.ok(pracMail1.html.includes('Approve Request'));
    assert.ok(pracMail1.html.includes('Decline Request'));

    const approveToken = decodeURIComponent(approveMatch[1]);

    // 2. GET /api/practitioner/action inspects safely with ZERO DB mutation
    const inspectRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        headers: { Authorization: `Bearer ${approveToken}` }
      }),
      env
    );
    assert.equal(inspectRes.status, 200);
    const inspected = await inspectRes.json();
    assert.equal(inspected.ok, true);
    assert.equal(inspected.action, 'approve');
    assert.equal(inspected.canExecute, true);
    assert.equal(inspected.booking.id, hold1.bookingId);

    const stillPending = await env.DB.prepare(`SELECT status FROM bookings WHERE id = ?1`).bind(hold1.bookingId).first();
    assert.equal(stillPending.status, 'pending_approval', 'GET /api/practitioner/action must NEVER mutate booking state');

    // 3. Tampered & expired tokens fail cleanly without mutating DB
    const tamperedRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.62' },
        body: JSON.stringify({ token: approveToken.slice(0, -2) + '00' })
      }),
      env
    );
    assert.equal(tamperedRes.status, 403);

    const expiredToken = await signPractitionerActionToken({
      bookingId: hold1.bookingId,
      action: 'approve',
      expMs: Date.now() - 60_000,
      secret: env.PRACTITIONER_SECRET
    });
    const expiredRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.62' },
        body: JSON.stringify({ token: expiredToken })
      }),
      env
    );
    assert.equal(expiredRes.status, 410);

    // 4. GET /api/practitioner/bookings includes hold_expires_at and waitlist
    const listRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings?status=all', {
        headers: { Authorization: `Bearer ${env.PRACTITIONER_SECRET}` }
      }),
      env
    );
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.ok(Array.isArray(listData.waitlist));
    const queuedRow = listData.bookings.find(b => b.id === hold1.bookingId);
    assert.ok(queuedRow?.hold_expires_at, 'Expected hold_expires_at in practitioner bookings payload');

    // 5. POST /api/practitioner/action executes approve once, reveals coordinates, and blocks replay (409)
    const execApprove = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.63' },
        body: JSON.stringify({ token: approveToken })
      }),
      env
    );
    assert.equal(execApprove.status, 200);
    const approved = await execApprove.json();
    assert.equal(approved.ok, true);
    assert.equal(approved.booking.status, 'confirmed');
    assert.ok(approved.booking.setting.locationLine.includes('secret-room.example.test'));

    const replayApprove = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.63' },
        body: JSON.stringify({ token: approveToken })
      }),
      env
    );
    assert.equal(replayApprove.status, 409);

    // 6. Second pending_approval booking -> signed Decline with optional reason included in client email
    const { hold: hold2 } = await createPendingApprovalBooking(env, {
      sessionId: 'initial',
      clientEmail: 'noah@example.com',
      ip: '198.51.100.64'
    });
    const declineTok = await signPractitionerActionToken({
      bookingId: hold2.bookingId,
      action: 'decline',
      expMs: Date.now() + 3_600_000,
      secret: env.PRACTITIONER_SECRET
    });

    const declineReason = 'That afternoon filled unexpectedly — would Thursday at 3pm work?';
    const execDecline = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.65' },
        body: JSON.stringify({ token: declineTok, reason: declineReason })
      }),
      env
    );
    assert.equal(execDecline.status, 200);
    const declined = await execDecline.json();
    assert.equal(declined.status, 'cancelled');

    const cancelMail = sentEmails.find(m => m.to === 'noah@example.com' && m.subject.includes('Session cancelled'));
    assert.ok(cancelMail, 'Expected cancellation email to declined client');
    assert.ok(cancelMail.text.includes(declineReason));
    assert.ok(cancelMail.html.includes(declineReason));

    // 7. POST /api/practitioner/bookings/cancel also forwards optional reason to client email
    const { hold: hold3 } = await createPendingApprovalBooking(env, {
      sessionId: 'initial',
      clientEmail: 'tara@example.com',
      ip: '198.51.100.66'
    });
    const directCancelReason = 'Studio schedule shifted — please pick any open Friday window.';
    const directCancel = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
          'CF-Connecting-IP': '198.51.100.67'
        },
        body: JSON.stringify({ bookingId: hold3.bookingId, reason: directCancelReason })
      }),
      env
    );
    assert.equal(directCancel.status, 200);
    const directCancelMail = sentEmails.find(m => m.to === 'tara@example.com' && m.subject.includes('Session cancelled'));
    assert.ok(directCancelMail);
    assert.ok(directCancelMail.text.includes(directCancelReason));
  } finally {
    env.DB.close();
  }
});

test('practitioner console queue controls: waitlist status API, confirmed cancel, inquiries tab, and action retry recovery', async () => {
  // 1. Markup & client JS contracts
  assert.match(html, /id="prac-status-tabs"[\s\S]*data-prac-tab="inquiries"/);
  assert.match(html, /id="prac-inquiries-list"/);

  assert.match(appJs, /function getWaitlistSessionTitle\(/);
  assert.match(appJs, /entry\?\.session_title/);
  assert.match(appJs, /\/api\/practitioner\/waitlist\/status/);
  assert.match(appJs, /data-prac-waitlist-status=/);
  assert.match(appJs, /data-prac-toggle-cancel=/);
  assert.match(appJs, /data-prac-confirm-cancel=/);
  assert.match(appJs, /Stripe Dashboard/);
  assert.match(appJs, /cachedInquiries = data\.inquiries \|\| \[\]/);
  assert.match(appJs, /escapeHtmlText\(inq\.sender_name/);
  assert.match(appJs, /escapeHtmlText\(inq\.sender_email\)/);
  assert.match(appJs, /escapeHtmlText\(inq\.message/);

  // Verify #prac-action-confirm-btn re-enables on both non-OK HTTP response and network catch
  const actionHandlerMatch = /actionConfirmBtn\?\.addEventListener\('click', async \(\) => \{([\s\S]*?)\n  \}\);/.exec(appJs);
  assert.ok(actionHandlerMatch, 'Expected actionConfirmBtn click handler in app.js');
  const actionHandlerBody = actionHandlerMatch[1];
  const nonOkBranch = /if\(!res\.ok\)\{([\s\S]*?)return;/.exec(actionHandlerBody);
  const catchBranch = /catch\s*\{([\s\S]*?)$/.exec(actionHandlerBody);
  assert.ok(nonOkBranch && nonOkBranch[1].includes('actionConfirmBtn.disabled = false;'), 'Expected actionConfirmBtn re-enabled in !res.ok branch');
  assert.ok(catchBranch && catchBranch[1].includes('actionConfirmBtn.disabled = false;'), 'Expected actionConfirmBtn re-enabled in catch branch');

  const { env, sentEmails } = makeEnv();
  try {
    // 2. Seed a waitlist entry via POST /api/waitlist and an unknown-slug entry directly
    const wlCreate = await handleApiRequest(
      new Request('https://air.meniscus.space/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.70' },
        body: JSON.stringify({
          sessionId: 'ongoing',
          mode: 'online',
          clientName: 'Sora Chen',
          clientEmail: 'sora.waitlist@example.com',
          preferredDays: ['Tue', 'Thu'],
          preferredTime: 'afternoon',
          notes: 'Looking for an afternoon opening.'
        })
      }),
      env
    );
    assert.equal(wlCreate.status, 201);
    const wlCreated = await wlCreate.json();

    await env.DB.prepare(
      `INSERT INTO waitlist_entries (id, session_id, mode, client_name, client_email, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 'open', ?6)`
    ).bind('wl_unknown_slug', 'custom-legacy-slug', 'in_person', 'Legacy Guest', 'legacy@example.com', new Date().toISOString()).run();

    // 3. POST /api/practitioner/waitlist/status auth, validation, 404, and lifecycle transitions
    const unauthRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/waitlist/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.71' },
        body: JSON.stringify({ id: wlCreated.id, status: 'contacted' })
      }),
      env
    );
    assert.equal(unauthRes.status, 401);

    const badStatusRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/waitlist/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
          'CF-Connecting-IP': '198.51.100.71'
        },
        body: JSON.stringify({ id: wlCreated.id, status: 'archived' })
      }),
      env
    );
    assert.equal(badStatusRes.status, 400);

    const missingIdRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/waitlist/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
          'CF-Connecting-IP': '198.51.100.71'
        },
        body: JSON.stringify({ status: 'contacted' })
      }),
      env
    );
    assert.equal(missingIdRes.status, 400);

    const unknownIdRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/waitlist/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
          'CF-Connecting-IP': '198.51.100.71'
        },
        body: JSON.stringify({ id: 'wl_does_not_exist', status: 'contacted' })
      }),
      env
    );
    assert.equal(unknownIdRes.status, 404);

    for (const nextStatus of ['contacted', 'booked', 'closed', 'open']) {
      const updateRes = await handleApiRequest(
        new Request('https://air.meniscus.space/api/practitioner/waitlist/status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
            'CF-Connecting-IP': '198.51.100.71'
          },
          body: JSON.stringify({ id: wlCreated.id, status: nextStatus })
        }),
        env
      );
      assert.equal(updateRes.status, 200);
      const updated = await updateRes.json();
      assert.equal(updated.ok, true);
      assert.equal(updated.entry.id, wlCreated.id);
      assert.equal(updated.entry.status, nextStatus);
      assert.equal(updated.entry.session_title, 'Breath & Movement');

      const dbRow = await env.DB.prepare(`SELECT status FROM waitlist_entries WHERE id = ?1`).bind(wlCreated.id).first();
      assert.equal(dbRow.status, nextStatus);
    }

    // 4. Confirmed booking cancellation flow
    const { hold } = await createPendingApprovalBooking(env, {
      sessionId: 'immersion',
      mode: 'in_person',
      clientEmail: 'nadia@example.com',
      ip: '198.51.100.72'
    });
    const approveRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
          'CF-Connecting-IP': '198.51.100.73'
        },
        body: JSON.stringify({ bookingId: hold.bookingId })
      }),
      env
    );
    assert.equal(approveRes.status, 200);
    const approvedData = await approveRes.json();
    assert.equal(approvedData.booking.status, 'confirmed');

    const cancelReason = 'Practitioner travel conflict — please rebook any open slot next week.';
    const cancelRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.PRACTITIONER_SECRET}`,
          'CF-Connecting-IP': '198.51.100.73'
        },
        body: JSON.stringify({ bookingId: hold.bookingId, reason: cancelReason })
      }),
      env
    );
    assert.equal(cancelRes.status, 200);
    const cancelledData = await cancelRes.json();
    assert.equal(cancelledData.status, 'cancelled');

    const cancelMail = sentEmails.find(m => m.to === 'nadia@example.com' && m.subject.includes('Session cancelled'));
    assert.ok(cancelMail, 'Expected cancellation email to be dispatched for confirmed booking');
    assert.ok(cancelMail.text.includes(cancelReason));

    // 5. Submit an inquiry and verify GET /api/practitioner/bookings returns inquiries, friendly waitlist titles, and cancelled booking
    const inquiryRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.74' },
        body: JSON.stringify({
          name: 'Julian Park',
          email: 'julian@example.com',
          message: 'Do you offer weekend breathwork sessions for beginners?'
        })
      }),
      env
    );
    assert.equal(inquiryRes.status, 201);

    const queueRes = await handleApiRequest(
      new Request('https://air.meniscus.space/api/practitioner/bookings?status=all', {
        headers: { Authorization: `Bearer ${env.PRACTITIONER_SECRET}` }
      }),
      env
    );
    assert.equal(queueRes.status, 200);
    const queueData = await queueRes.json();

    const wlKnown = queueData.waitlist.find(w => w.id === wlCreated.id);
    const wlUnknown = queueData.waitlist.find(w => w.id === 'wl_unknown_slug');
    assert.equal(wlKnown?.session_title, 'Breath & Movement');
    assert.equal(wlUnknown?.session_title, 'custom-legacy-slug');

    const cancelledRow = queueData.bookings.find(b => b.id === hold.bookingId);
    assert.equal(cancelledRow?.status, 'cancelled');

    const inquiryRow = queueData.inquiries.find(i => i.sender_email === 'julian@example.com');
    assert.ok(inquiryRow, 'Expected submitted inquiry in GET /api/practitioner/bookings');
    assert.equal(inquiryRow.sender_name, 'Julian Park');
    assert.match(inquiryRow.message, /weekend breathwork sessions/);
  } finally {
    env.DB.close();
  }
});
