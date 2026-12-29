import { PRACTICE_CONFIG, getSessionPrep } from '../practice.config.js';
import { buildBookingIcs, utf8ToBase64 } from './ics.js';
import { formatReadableDateTime } from './time.js';
import { signPractitionerActionToken } from './crypto.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeHeaderText(str) {
  return String(str || '')
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .trim();
}

export function resolvePublicSettingDetails(mode) {
  if (mode === 'online') {
    return {
      heading: 'Private Online Room',
      locationLine: 'Private Online Room · Room link shared upon confirmation from hello@meniscus.space',
      arrivalNote: 'Once your time is confirmed, you will receive your private online room link and gentle preparation notes.'
    };
  }
  return {
    heading: 'In-Person Studio',
    locationLine: 'Quiet Studio · Exact street arrival & entry notes shared upon confirmation from hello@meniscus.space',
    arrivalNote: 'Once your time is confirmed, you will receive the studio address and arrival notes.'
  };
}

export function resolvePrivateSettingDetails(env, mode) {
  if (mode === 'online') {
    const roomUrl =
      String(env?.ONLINE_ROOM_URL || '').trim() ||
      'Private Online Room · Room link sent upon confirmation from hello@meniscus.space';
    return {
      heading: 'Private Online Room',
      locationLine: roomUrl,
      arrivalNote: 'Please enter a few moments before our start time from a quiet, unhurried space with warm water or tea (and your warm herbal oil compress if applicable) nearby.'
    };
  }

  const sanctuaryAddress =
    String(env?.SANCTUARY_ADDRESS || '').trim() ||
    'Quiet Studio · Exact street arrival & entry notes sent upon confirmation from hello@meniscus.space';
  return {
    heading: 'In-Person Studio',
    locationLine: sanctuaryAddress,
    arrivalNote: 'Please arrive 5 minutes early so your breath can settle before we begin. Warm herbal oil compresses (Hor-mé) and tea are prepared for your arrival.'
  };
}

export function buildBookingCalendarArtifact({ booking, env, siteOrigin, rawManageToken = null, method = 'REQUEST' }) {
  const organizerEmail = String(env?.PRACTITIONER_EMAIL || PRACTICE_CONFIG.defaultPractitionerEmail).trim();
  const organizerName = String(env?.PRACTITIONER_NAME || PRACTICE_CONFIG.practitionerName).trim();
  const isConfirmed = booking?.status === 'confirmed';
  const setting = isConfirmed
    ? resolvePrivateSettingDetails(env, booking.mode)
    : resolvePublicSettingDetails(booking.mode);
  const manageLink = rawManageToken
    ? `${siteOrigin}/#manage?token=${encodeURIComponent(rawManageToken)}`
    : `${siteOrigin}/#booking`;

  const prep = getSessionPrep(booking.session_id);
  const descriptionLines = [
    `${booking.session_title} (${booking.duration_minutes} min)`,
    `Reference: ${booking.reference_code}`,
    `Setting: ${setting.heading}`,
    `Coordinates: ${setting.locationLine}`,
    '',
    setting.arrivalNote,
    '',
    `${prep.title}:`,
    prep.body
  ];

  if (rawManageToken && method !== 'CANCEL') {
    descriptionLines.push('', `Reschedule (24h+ notice): ${manageLink}`);
  }

  const icsContent = buildBookingIcs({
    booking,
    method,
    organizerName,
    organizerEmail,
    locationText: setting.locationLine,
    descriptionText: descriptionLines.join('\n')
  });

  return {
    icsContent,
    icsBase64: utf8ToBase64(icsContent),
    setting,
    manageLink,
    organizerEmail,
    organizerName
  };
}

async function dispatchSingleEmail(env, message) {
  const configuredProvider = String(env?.EMAIL_PROVIDER || 'auto').trim().toLowerCase();
  const fromAddress = sanitizeHeaderText(env?.EMAIL_FROM || 'bookings@meniscus.space');
  const resendKey = String(env?.RESEND_API_KEY || '').trim();
  const hasCfEmailBinding = Boolean(env?.EMAIL && typeof env.EMAIL.send === 'function');
  const safeSubject = sanitizeHeaderText(message.subject);
  const safeFromName = sanitizeHeaderText(message.fromName) || PRACTICE_CONFIG.practiceName;
  const safeTo = sanitizeHeaderText(message.to);
  const safeReplyTo = sanitizeHeaderText(message.replyTo || fromAddress);

  // 1. Native Cloudflare Email Service Workers Binding (default when bound & EMAIL_FROM is set)
  if ((configuredProvider === 'cloudflare' || configuredProvider === 'auto') && hasCfEmailBinding && fromAddress) {
    const result = await env.EMAIL.send({
      to: safeTo,
      from: { email: fromAddress, name: safeFromName },
      replyTo: safeReplyTo,
      subject: safeSubject,
      text: message.text,
      html: message.html,
      attachments: message.attachments.map(att => ({
        content: att.base64Content,
        filename: att.filename,
        type: att.mimeType,
        disposition: 'attachment'
      }))
    });
    return { delivered: true, provider: 'cloudflare', messageId: result?.messageId || null };
  }

  // 2. Optional Resend HTTP API Fallback
  if ((configuredProvider === 'resend' || configuredProvider === 'auto') && resendKey && fromAddress) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: `${safeFromName} <${fromAddress}>`,
        to: [safeTo],
        reply_to: safeReplyTo,
        subject: safeSubject,
        text: message.text,
        html: message.html,
        attachments: message.attachments.map(att => ({
          filename: att.filename,
          content: att.base64Content,
          content_type: att.mimeType
        }))
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || `Resend returned HTTP ${res.status}`);
    }
    return { delivered: true, provider: 'resend', messageId: data?.id || null };
  }

  // 3. Local Sandbox Mode (before live sender domain / keys are attached)
  console.info(
    JSON.stringify({
      event: 'sandbox_email_simulated',
      to: safeTo,
      subject: safeSubject,
      attachments: message.attachments.map(a => a.filename)
    })
  );
  return { delivered: false, provider: 'sandbox_log', messageId: null };
}

/**
 * Send confirmation / reschedule / cancellation emails + RFC 5545 .ics invites
 * to both the client and the practitioner's Proton Mail inbox.
 */
export async function sendBookingNotifications({
  env,
  booking,
  siteOrigin,
  rawManageToken = null,
  eventKind = 'confirmed', // 'confirmed' | 'rescheduled' | 'cancelled'
  declineReason = ''
}) {
  const method = eventKind === 'cancelled' ? 'CANCEL' : 'REQUEST';
  const artifact = buildBookingCalendarArtifact({
    booking,
    env,
    siteOrigin,
    rawManageToken,
    method
  });
  const prep = getSessionPrep(booking.session_id);
  const cleanDeclineReason = String(declineReason || '').trim().slice(0, 600);

  const practiceTz = PRACTICE_CONFIG.timezone;
  const clientTz = booking.client_timezone || practiceTz;
  const timeInClientTz = formatReadableDateTime(booking.start_utc, clientTz);
  const timeInPracticeTz = formatReadableDateTime(booking.start_utc, practiceTz);
  const amountDollars = `$${(booking.amount_cents / 100).toFixed(0)} ${booking.currency}`;
  const mimeType = `text/calendar; method=${method}; charset=UTF-8`;
  const icsFilename = `meniscus-${booking.reference_code.toLowerCase()}.ics`;

  const actionHeading =
    eventKind === 'rescheduled'
      ? 'Session time updated'
      : eventKind === 'cancelled'
        ? 'Session cancelled'
        : booking.status === 'pending_approval'
          ? 'Session time requested'
          : 'Session confirmed';

  const requestPaymentNote =
    booking.status === 'pending_approval' && eventKind !== 'cancelled'
      ? 'Your chosen window is held pending personal confirmation. Expect a brief note from hello@meniscus.space with your private room link or studio address and simple payment details (Interac e-Transfer in Canada, or card link).'
      : '';

  const prepChecklistText =
    eventKind !== 'cancelled'
      ? `\n${prep.title}\n${prep.body}\n${(prep.checklist || []).map(item => `- ${item}`).join('\n')}`
      : '';

  const clientSubject = sanitizeHeaderText(`${actionHeading} · ${booking.session_title} (${booking.reference_code})`);
  const clientTextLines = [
    `${PRACTICE_CONFIG.practiceName} · ${actionHeading}`,
    '',
    `Session: ${booking.session_title} (${booking.duration_minutes} min)`,
    `Reference: ${booking.reference_code}`,
    `When: ${timeInClientTz}${clientTz !== practiceTz ? ` (${timeInPracticeTz})` : ''}`,
    `Setting: ${artifact.setting.heading}`,
    eventKind === 'cancelled' ? '' : `Location / Room: ${artifact.setting.locationLine}`,
    `Reciprocity: ${amountDollars}`,
    '',
    requestPaymentNote,
    eventKind === 'cancelled'
      ? (cleanDeclineReason ? `Note from practitioner: ${cleanDeclineReason}\n\nThis session has been cancelled and removed from the schedule.` : 'This session has been cancelled and removed from the schedule.')
      : artifact.setting.arrivalNote,
    prepChecklistText,
    rawManageToken && eventKind !== 'cancelled'
      ? `\nNeed to adjust your time (24h+ notice)?\n${artifact.manageLink}`
      : '',
    '',
    'A calendar file (.ics) is attached to add or update this time in your calendar.'
  ].filter(Boolean);

  const prepHtmlBlock =
    eventKind !== 'cancelled'
      ? `<div style="border-top: 1px solid #d9e1e8; margin: 16px 0; padding-top: 14px;">
          <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.05em; text-transform: uppercase; color: #216e9c; margin: 0 0 6px 0;">
            ${escapeHtml(prep.title)}
          </p>
          <p style="font-size: 13px; color: #2f3e4b; margin: 0 0 8px 0;">${escapeHtml(prep.body)}</p>
          <ul style="margin: 0; padding-left: 18px; font-size: 13px; color: #2f3e4b;">
            ${(prep.checklist || []).map(item => `<li style="margin: 0 0 4px 0;">${escapeHtml(item)}</li>`).join('')}
          </ul>
        </div>`
      : '';

  const clientHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #19242e; line-height: 1.62; max-width: 540px; padding: 20px 4px;">
      <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #546370; margin: 0 0 8px 0;">
        ${escapeHtml(PRACTICE_CONFIG.practiceName)} · ${escapeHtml(booking.reference_code)}
      </p>
      <h1 style="font-size: 22px; font-weight: 400; margin: 0 0 18px 0; color: #19242e;">
        ${escapeHtml(actionHeading)}
      </h1>
      <table style="width: 100%; border-collapse: collapse; border-top: 1px solid #d9e1e8; border-bottom: 1px solid #d9e1e8; margin-bottom: 18px; font-size: 14px;">
        <tr>
          <td style="padding: 9px 0; color: #546370; width: 120px;">Session</td>
          <td style="padding: 9px 0; color: #19242e;">${escapeHtml(booking.session_title)} · ${booking.duration_minutes} min</td>
        </tr>
        <tr style="border-top: 1px solid #edf2f6;">
          <td style="padding: 9px 0; color: #546370;">When</td>
          <td style="padding: 9px 0; color: #19242e;">
            ${escapeHtml(timeInClientTz)}
            ${clientTz !== practiceTz ? `<br><span style="font-size: 12px; color: #546370;">Practice time: ${escapeHtml(timeInPracticeTz)}</span>` : ''}
          </td>
        </tr>
        ${
          eventKind === 'cancelled'
            ? ''
            : `<tr style="border-top: 1px solid #edf2f6;">
                <td style="padding: 9px 0; color: #546370;">${escapeHtml(artifact.setting.heading)}</td>
                <td style="padding: 9px 0; color: #19242e; word-break: break-word;">${escapeHtml(artifact.setting.locationLine)}</td>
              </tr>`
        }
        <tr style="border-top: 1px solid #edf2f6;">
          <td style="padding: 9px 0; color: #546370;">Reciprocity</td>
          <td style="padding: 9px 0; color: #19242e;">${escapeHtml(amountDollars)}</td>
        </tr>
      </table>
      ${
        requestPaymentNote
          ? `<p style="font-size: 14px; color: #19242e; margin: 0 0 14px 0;">${escapeHtml(requestPaymentNote)}</p>`
          : ''
      }
      ${
        eventKind === 'cancelled' && cleanDeclineReason
          ? `<p style="font-size: 14px; color: #19242e; border-left: 2px solid #216e9c; padding-left: 12px; margin: 0 0 14px 0;">${escapeHtml(cleanDeclineReason)}</p>`
          : ''
      }
      <p style="font-size: 14px; color: #2f3e4b; margin: 0 0 16px 0;">
        ${escapeHtml(eventKind === 'cancelled' ? 'This session has been cancelled.' : artifact.setting.arrivalNote)}
      </p>
      ${prepHtmlBlock}
      ${
        rawManageToken && eventKind !== 'cancelled'
          ? `<p style="font-size: 13px; color: #2f3e4b; margin: 0 0 16px 0;">
              Rescheduling is open up to 24 hours before our start time:
              <a href="${escapeHtml(artifact.manageLink)}" style="color: #216e9c; text-decoration: underline;">Manage or reschedule session</a>
            </p>`
          : ''
      }
      <p style="font-size: 12px; color: #546370; margin: 20px 0 0 0;">
        An updated calendar invite (.ics) is attached to this note.
      </p>
    </div>
  `.trim();

  // Signed practitioner Approve / Decline action links for pending_approval bookings
  let approveLink = '';
  let declineLink = '';
  const queueLink = `${siteOrigin}/#practitioner`;
  if (booking.status === 'pending_approval' && eventKind !== 'cancelled') {
    const secret = String(env?.PRACTITIONER_SECRET || '').trim();
    if (secret) {
      const expMs = booking.hold_expires_at ? Date.parse(booking.hold_expires_at) : Date.now() + 48 * 3_600_000;
      const [approveTok, declineTok] = await Promise.all([
        signPractitionerActionToken({ bookingId: booking.id, action: 'approve', expMs, secret }),
        signPractitionerActionToken({ bookingId: booking.id, action: 'decline', expMs, secret })
      ]);
      if (approveTok) approveLink = `${siteOrigin}/#practitioner?action_token=${encodeURIComponent(approveTok)}`;
      if (declineTok) declineLink = `${siteOrigin}/#practitioner?action_token=${encodeURIComponent(declineTok)}`;
    }
  }

  const practitionerSubject = sanitizeHeaderText(
    `[${booking.reference_code}] ${actionHeading}: ${booking.client_name} · ${booking.session_title}`
  );
  const practitionerText = [
    `${actionHeading.toUpperCase()} · ${booking.reference_code}`,
    '',
    `Client: ${booking.client_name} <${booking.client_email}>`,
    booking.client_phone ? `Phone / Signal: ${booking.client_phone}` : null,
    `Session: ${booking.session_title} (${booking.duration_minutes} min · ${booking.mode === 'in_person' ? 'In-person' : 'Online'})`,
    `Practice Time: ${timeInPracticeTz}`,
    `Client Timezone: ${clientTz}`,
    `Payment: ${amountDollars} (${booking.payment_provider} · ${booking.payment_intent_id || 'n/a'})`,
    '',
    'INTENTION / WHAT IS BRINGING THEM IN:',
    booking.intake_intention,
    '',
    'CARE & NERVOUS SYSTEM NOTES:',
    booking.intake_care_notes || '(None shared)',
    approveLink ? `\nAPPROVE THIS REQUEST (opens confirmation step):\n${approveLink}` : null,
    declineLink ? `\nDECLINE THIS REQUEST (opens confirmation step):\n${declineLink}` : null,
    booking.status === 'pending_approval' ? `\nPRACTITIONER QUEUE:\n${queueLink}` : null,
    '',
    'Open the attached .ics invite in Proton Mail to add or update this session on Proton Calendar.'
  ]
    .filter(v => v !== null)
    .join('\n');

  const practitionerActionsHtml =
    booking.status === 'pending_approval' && eventKind !== 'cancelled'
      ? `<div style="border-top: 1px solid #d9e1e8; margin-top: 16px; padding-top: 14px;">
          <p style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #546370; margin: 0 0 10px 0;">Practitioner Actions</p>
          <p style="margin: 0 0 10px 0; font-size: 14px;">
            ${approveLink ? `<a href="${escapeHtml(approveLink)}" style="display: inline-block; padding: 8px 14px; background: #216e9c; color: #ffffff; text-decoration: none; border-radius: 4px; margin-right: 10px;">Approve Request</a>` : ''}
            ${declineLink ? `<a href="${escapeHtml(declineLink)}" style="display: inline-block; padding: 8px 14px; border: 1px solid #994636; color: #994636; text-decoration: none; border-radius: 4px;">Decline Request</a>` : ''}
          </p>
          <p style="font-size: 12px; color: #546370; margin: 0;">
            Review all holds in the <a href="${escapeHtml(queueLink)}" style="color: #216e9c; text-decoration: underline;">Practitioner Queue</a>. Links open a safe confirmation step before changing booking state.
          </p>
        </div>`
      : '';

  const practitionerHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #19242e; line-height: 1.6; max-width: 580px; padding: 16px 4px;">
      <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #216e9c; margin: 0 0 6px 0;">
        Practitioner Intake Ledger · ${escapeHtml(booking.reference_code)}
      </p>
      <h2 style="font-size: 20px; font-weight: 500; margin: 0 0 14px 0;">
        ${escapeHtml(actionHeading)}: ${escapeHtml(booking.client_name)}
      </h2>
      <p style="font-size: 14px; margin: 0 0 14px 0;">
        <strong>Session:</strong> ${escapeHtml(booking.session_title)} (${booking.duration_minutes} min · ${booking.mode === 'in_person' ? 'In-person' : 'Online'})<br>
        <strong>When (${escapeHtml(practiceTz)}):</strong> ${escapeHtml(timeInPracticeTz)}<br>
        <strong>Client Email:</strong> ${escapeHtml(booking.client_email)}<br>
        ${booking.client_phone ? `<strong>Phone / Signal:</strong> ${escapeHtml(booking.client_phone)}<br>` : ''}
        <strong>Payment:</strong> ${escapeHtml(amountDollars)} (${escapeHtml(booking.payment_provider)})
      </p>
      <div style="border-top: 1px solid #d9e1e8; padding-top: 12px; margin-top: 12px;">
        <p style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #546370; margin: 0 0 4px 0;">Intention</p>
        <p style="font-size: 14px; white-space: pre-wrap; margin: 0 0 14px 0;">${escapeHtml(booking.intake_intention)}</p>
        <p style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #546370; margin: 0 0 4px 0;">Care &amp; Nervous System Notes</p>
        <p style="font-size: 14px; white-space: pre-wrap; margin: 0;">${escapeHtml(booking.intake_care_notes || 'None shared.')}</p>
      </div>
      ${practitionerActionsHtml}
    </div>
  `.trim();

  const attachment = {
    filename: icsFilename,
    base64Content: artifact.icsBase64,
    mimeType
  };

  const [clientRes, pracRes] = await Promise.allSettled([
    dispatchSingleEmail(env, {
      to: booking.client_email,
      fromName: artifact.organizerName,
      replyTo: artifact.organizerEmail,
      subject: clientSubject,
      text: clientTextLines.join('\n'),
      html: clientHtml,
      attachments: [attachment]
    }),
    dispatchSingleEmail(env, {
      to: artifact.organizerEmail,
      fromName: `${PRACTICE_CONFIG.practiceName} Booking`,
      replyTo: booking.client_email,
      subject: practitionerSubject,
      text: practitionerText,
      html: practitionerHtml,
      attachments: [attachment]
    })
  ]);

  const clientDelivered = clientRes.status === 'fulfilled' && clientRes.value.delivered;
  const pracDelivered = pracRes.status === 'fulfilled' && pracRes.value.delivered;
  const provider =
    clientRes.status === 'fulfilled'
      ? clientRes.value.provider
      : pracRes.status === 'fulfilled'
        ? pracRes.value.provider
        : 'error';

  return {
    status: clientDelivered && pracDelivered ? `sent:${provider}` : provider === 'sandbox_log' ? 'sandbox_simulated' : 'partial_or_failed',
    artifact
  };
}

export async function sendInquiryNotification({ env, senderName, senderEmail, message }) {
  const organizerEmail = String(env?.PRACTITIONER_EMAIL || PRACTICE_CONFIG.defaultPractitionerEmail).trim();
  const subjectName = sanitizeHeaderText(senderName || senderEmail) || 'Visitor';
  const text = [
    `Correspondence via ${PRACTICE_CONFIG.practiceName}`,
    senderName ? `From: ${senderName}` : null,
    senderEmail ? `Reply email: ${senderEmail}` : null,
    '',
    message
  ]
    .filter(v => v !== null)
    .join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; color: #19242e; line-height: 1.6; max-width: 540px;">
      <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #546370;">
        Correspondence · ${escapeHtml(PRACTICE_CONFIG.practiceName)}
      </p>
      ${senderName ? `<p style="margin: 4px 0;"><strong>Name:</strong> ${escapeHtml(senderName)}</p>` : ''}
      ${senderEmail ? `<p style="margin: 4px 0;"><strong>Email:</strong> ${escapeHtml(senderEmail)}</p>` : ''}
      <div style="border-top: 1px solid #d9e1e8; margin-top: 12px; padding-top: 12px; white-space: pre-wrap; font-size: 14px;">${escapeHtml(message)}</div>
    </div>
  `.trim();

  return dispatchSingleEmail(env, {
    to: organizerEmail,
    fromName: `${PRACTICE_CONFIG.practiceName} Note`,
    replyTo: senderEmail || organizerEmail,
    subject: `Note from ${subjectName} · ${PRACTICE_CONFIG.practiceName}`,
    text,
    html,
    attachments: []
  });
}

export async function sendWaitlistNotifications({ env, entry, sessionTitle, modeLabel, siteOrigin }) {
  const organizerEmail = String(env?.PRACTITIONER_EMAIL || PRACTICE_CONFIG.defaultPractitionerEmail).trim();
  const organizerName = String(env?.PRACTITIONER_NAME || PRACTICE_CONFIG.practitionerName).trim();

  const clientText = [
    `${PRACTICE_CONFIG.practiceName} · 1:1 Waitlist Request Received`,
    '',
    `Session: ${sessionTitle} (${modeLabel})`,
    entry.preferred_days ? `Preferred days: ${entry.preferred_days}` : null,
    entry.preferred_time ? `Preferred time of day: ${entry.preferred_time}` : null,
    entry.date_window ? `Window: ${entry.date_window}` : null,
    '',
    'Thank you for leaving your preferred windows. If an opening or cancellation matches, you will receive a personal note from hello@meniscus.space.',
    `You can also revisit live availability anytime at ${siteOrigin}/#booking.`
  ]
    .filter(v => v !== null)
    .join('\n');

  const clientHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #19242e; line-height: 1.62; max-width: 540px; padding: 16px 4px;">
      <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #546370; margin: 0 0 8px 0;">
        ${escapeHtml(PRACTICE_CONFIG.practiceName)} · 1:1 Waitlist
      </p>
      <h1 style="font-size: 20px; font-weight: 400; margin: 0 0 14px 0;">Your waitlist preferences are saved.</h1>
      <p style="font-size: 14px; margin: 0 0 12px 0;">
        <strong>Session:</strong> ${escapeHtml(sessionTitle)} (${escapeHtml(modeLabel)})<br>
        ${entry.preferred_days ? `<strong>Preferred days:</strong> ${escapeHtml(entry.preferred_days)}<br>` : ''}
        ${entry.preferred_time ? `<strong>Time of day:</strong> ${escapeHtml(entry.preferred_time)}<br>` : ''}
        ${entry.date_window ? `<strong>Window:</strong> ${escapeHtml(entry.date_window)}` : ''}
      </p>
      <p style="font-size: 14px; color: #2f3e4b; margin: 0;">
        If a cancellation or fresh opening aligns, expect a personal note from hello@meniscus.space.
      </p>
    </div>
  `.trim();

  const pracText = [
    `1:1 WAITLIST REQUEST · ${sessionTitle} (${modeLabel})`,
    '',
    `Client: ${entry.client_name} <${entry.client_email}>`,
    entry.client_phone ? `Phone / Signal: ${entry.client_phone}` : null,
    `Preferred days: ${entry.preferred_days || 'Any'}`,
    `Preferred time: ${entry.preferred_time || 'flexible'}`,
    entry.date_window ? `Date window: ${entry.date_window}` : null,
    entry.notes ? `\nNotes:\n${entry.notes}` : null
  ]
    .filter(v => v !== null)
    .join('\n');

  const pracHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #19242e; line-height: 1.6; max-width: 560px; padding: 16px 4px;">
      <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #216e9c; margin: 0 0 6px 0;">
        1:1 Waitlist Entry
      </p>
      <h2 style="font-size: 19px; font-weight: 500; margin: 0 0 12px 0;">${escapeHtml(entry.client_name)} · ${escapeHtml(sessionTitle)}</h2>
      <p style="font-size: 14px; margin: 0 0 10px 0;">
        <strong>Setting:</strong> ${escapeHtml(modeLabel)}<br>
        <strong>Email:</strong> ${escapeHtml(entry.client_email)}<br>
        ${entry.client_phone ? `<strong>Phone / Signal:</strong> ${escapeHtml(entry.client_phone)}<br>` : ''}
        <strong>Preferred days:</strong> ${escapeHtml(entry.preferred_days || 'Any')}<br>
        <strong>Time of day:</strong> ${escapeHtml(entry.preferred_time || 'flexible')}<br>
        ${entry.date_window ? `<strong>Date window:</strong> ${escapeHtml(entry.date_window)}` : ''}
      </p>
      ${entry.notes ? `<p style="font-size: 14px; border-top: 1px solid #d9e1e8; padding-top: 10px; white-space: pre-wrap;">${escapeHtml(entry.notes)}</p>` : ''}
    </div>
  `.trim();

  await Promise.allSettled([
    dispatchSingleEmail(env, {
      to: entry.client_email,
      fromName: organizerName,
      replyTo: organizerEmail,
      subject: `Waitlist saved · ${sessionTitle} (${PRACTICE_CONFIG.practiceName})`,
      text: clientText,
      html: clientHtml,
      attachments: []
    }),
    dispatchSingleEmail(env, {
      to: organizerEmail,
      fromName: `${PRACTICE_CONFIG.practiceName} Waitlist`,
      replyTo: entry.client_email,
      subject: `[Waitlist] ${entry.client_name} · ${sessionTitle} (${modeLabel})`,
      text: pracText,
      html: pracHtml,
      attachments: []
    })
  ]);
}

/**
 * Send a concise email alert when a client or practitioner posts a new 1:1 thread reply.
 * Never embeds or requires raw bearer tokens from D1.
 */
export async function sendThreadReplyNotification({
  env,
  thread,
  senderRole = 'client',
  senderName = '',
  messageBody = '',
  siteOrigin = 'https://air.meniscus.space'
}) {
  if (!thread || thread.channel_type === 'sanctuary') {
    return { delivered: false, provider: 'skipped', messageId: null };
  }

  const organizerEmail = String(env?.PRACTITIONER_EMAIL || PRACTICE_CONFIG.defaultPractitionerEmail).trim();
  const organizerName = String(env?.PRACTITIONER_NAME || PRACTICE_CONFIG.practitionerName).trim();
  const cleanOrigin = String(siteOrigin || env?.PUBLIC_SITE_URL || env?.SITE_ORIGIN || 'https://air.meniscus.space')
    .trim()
    .replace(/\/+$/, '');
  const cleanBody = String(messageBody || '').trim().slice(0, 1200);
  const threadTitle = sanitizeHeaderText(thread.title || (thread.channel_type === 'booking' ? 'Booking Thread' : 'Correspondence Thread'));
  const channelLabel = thread.channel_type === 'booking' ? 'Booking Portal' : 'Questions & Correspondence';

  if (senderRole === 'practitioner') {
    const clientEmail = String(thread.participant_email || '').trim();
    if (!clientEmail) {
      return { delivered: false, provider: 'skipped_no_recipient', messageId: null };
    }
    const clientName = String(thread.participant_name || '').trim();
    const portalUrl = `${cleanOrigin}/#booking`;
    const portalGuidance =
      thread.channel_type === 'booking'
        ? `Open your personal session portal link from your booking confirmation email, or visit ${portalUrl} to view your thread.`
        : `Return to 02 Questions & Correspondence at ${portalUrl} to read and reply in your browser.`;

    const subject = sanitizeHeaderText(`New note from ${organizerName} · ${threadTitle}`);
    const text = [
      `${PRACTICE_CONFIG.practiceName} · New Practitioner Note`,
      clientName ? `\nHi ${clientName},` : '',
      `\n${organizerName} left a new note in your ${channelLabel} thread (${threadTitle}):`,
      '',
      cleanBody || '(New practice note or audio transmission available in your portal.)',
      '',
      portalGuidance
    ]
      .filter(line => line !== '')
      .join('\n');

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #19242e; line-height: 1.62; max-width: 540px; padding: 16px 4px;">
        <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #216e9c; margin: 0 0 8px 0;">
          ${escapeHtml(PRACTICE_CONFIG.practiceName)} · ${escapeHtml(channelLabel)}
        </p>
        <h1 style="font-size: 20px; font-weight: 400; margin: 0 0 12px 0; color: #19242e;">
          New note from ${escapeHtml(organizerName)}
        </h1>
        ${clientName ? `<p style="font-size: 14px; color: #2f3e4b; margin: 0 0 10px 0;">Hi ${escapeHtml(clientName)},</p>` : ''}
        <div style="border-left: 2px solid #216e9c; padding: 6px 0 6px 12px; margin: 0 0 16px 0; font-size: 14px; color: #19242e; white-space: pre-wrap;">${escapeHtml(cleanBody || 'A new practice note is waiting in your portal.')}</div>
        <p style="font-size: 13px; color: #2f3e4b; margin: 0;">
          ${escapeHtml(portalGuidance)}
        </p>
      </div>
    `.trim();

    return dispatchSingleEmail(env, {
      to: clientEmail,
      fromName: organizerName,
      replyTo: organizerEmail,
      subject,
      text,
      html,
      attachments: []
    });
  }

  // Client reply -> notify practitioner
  const cleanSender = sanitizeHeaderText(senderName || thread.participant_name || thread.participant_email || 'Client');
  const clientEmail = String(thread.participant_email || '').trim();
  const subject = sanitizeHeaderText(`[Thread Reply] ${cleanSender} · ${threadTitle}`);
  const text = [
    `CLIENT THREAD REPLY · ${channelLabel}`,
    '',
    `Thread: ${threadTitle}`,
    `From: ${cleanSender}${clientEmail ? ` <${clientEmail}>` : ''}`,
    '',
    cleanBody,
    '',
    `Portal: ${cleanOrigin}/#practitioner`
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #19242e; line-height: 1.6; max-width: 560px; padding: 16px 4px;">
      <p style="font-family: ui-monospace, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #216e9c; margin: 0 0 6px 0;">
        Client Thread Reply · ${escapeHtml(channelLabel)}
      </p>
      <h2 style="font-size: 19px; font-weight: 500; margin: 0 0 10px 0;">${escapeHtml(cleanSender)} · ${escapeHtml(threadTitle)}</h2>
      ${clientEmail ? `<p style="font-size: 13px; color: #546370; margin: 0 0 12px 0;"><strong>Client Email:</strong> ${escapeHtml(clientEmail)}</p>` : ''}
      <div style="border-top: 1px solid #d9e1e8; padding-top: 12px; font-size: 14px; white-space: pre-wrap;">${escapeHtml(cleanBody)}</div>
    </div>
  `.trim();

  return dispatchSingleEmail(env, {
    to: organizerEmail,
    fromName: `${PRACTICE_CONFIG.practiceName} Thread`,
    replyTo: clientEmail || organizerEmail,
    subject,
    text,
    html,
    attachments: []
  });
}
