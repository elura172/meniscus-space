import { PRACTICE_CONFIG } from '../practice.config.js';
import { buildBookingIcs, utf8ToBase64 } from './ics.js';
import { formatReadableDateTime } from './time.js';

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

  const descriptionLines = [
    `${booking.session_title} (${booking.duration_minutes} min)`,
    `Reference: ${booking.reference_code}`,
    `Setting: ${setting.heading}`,
    `Coordinates: ${setting.locationLine}`,
    '',
    setting.arrivalNote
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
  eventKind = 'confirmed' // 'confirmed' | 'rescheduled' | 'cancelled'
}) {
  const method = eventKind === 'cancelled' ? 'CANCEL' : 'REQUEST';
  const artifact = buildBookingCalendarArtifact({
    booking,
    env,
    siteOrigin,
    rawManageToken,
    method
  });

  const practiceTz = PRACTICE_CONFIG.timezone;
  const clientTz = booking.client_timezone || practiceTz;
  const timeInClientTz = formatReadableDateTime(booking.start_utc, clientTz);
  const timeInPracticeTz = formatReadableDateTime(booking.start_utc, practiceTz);
  const amountDollars = `$${(booking.amount_cents / 100).toFixed(0)} ${booking.currency}`;
  const mimeType = `text/calendar; method=${method}; charset=UTF-8`;
  const icsFilename = `meniscus-${booking.reference_code.toLowerCase()}.ics`;

  const isRequestOnly =
    booking.status === 'pending_approval' ||
    booking.payment_provider === 'request' ||
    booking.payment_provider === 'interac';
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
      ? 'This session has been cancelled and removed from the schedule.'
      : artifact.setting.arrivalNote,
    rawManageToken && eventKind !== 'cancelled'
      ? `\nNeed to adjust your time (24h+ notice)?\n${artifact.manageLink}`
      : '',
    '',
    'A calendar file (.ics) is attached to add or update this time in your calendar.'
  ].filter(Boolean);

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
      <p style="font-size: 14px; color: #2f3e4b; margin: 0 0 16px 0;">
        ${escapeHtml(eventKind === 'cancelled' ? 'This session has been cancelled.' : artifact.setting.arrivalNote)}
      </p>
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
    '',
    'Open the attached .ics invite in Proton Mail to add or update this session on Proton Calendar.'
  ]
    .filter(v => v !== null)
    .join('\n');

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
