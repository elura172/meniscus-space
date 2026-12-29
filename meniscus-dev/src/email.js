import { STUDIO_CONFIG } from '../studio.config.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeHeaderText(str) {
  return String(str || '')
    .replace(/[\r\n\p{Cc}]+/gu, ' ')
    .trim();
}

async function dispatchEmail(env, message) {
  const configuredProvider = String(env?.EMAIL_PROVIDER || 'auto')
    .trim()
    .toLowerCase();
  const fromAddress = sanitizeHeaderText(
    env?.EMAIL_FROM || 'studio@meniscus.space'
  );
  const resendKey = String(env?.RESEND_API_KEY || '').trim();
  const hasCfEmailBinding = Boolean(
    env?.EMAIL && typeof env.EMAIL.send === 'function'
  );
  const safeSubject = sanitizeHeaderText(message.subject);
  const safeFromName =
    sanitizeHeaderText(message.fromName) || STUDIO_CONFIG.studioName;
  const safeTo = sanitizeHeaderText(message.to);
  const safeReplyTo = sanitizeHeaderText(message.replyTo || fromAddress);

  // 1. Native Cloudflare Email Service Workers Binding
  if (
    (configuredProvider === 'cloudflare' || configuredProvider === 'auto') &&
    hasCfEmailBinding &&
    fromAddress
  ) {
    const result = await env.EMAIL.send({
      to: safeTo,
      from: { email: fromAddress, name: safeFromName },
      replyTo: safeReplyTo,
      subject: safeSubject,
      text: message.text,
      html: message.html
    });
    return {
      delivered: true,
      provider: 'cloudflare',
      messageId: result?.messageId || null
    };
  }

  // 2. Optional Resend HTTP Fallback
  if (
    (configuredProvider === 'resend' || configuredProvider === 'auto') &&
    resendKey &&
    fromAddress
  ) {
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
        html: message.html
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || `Resend returned HTTP ${res.status}`);
    }
    return { delivered: true, provider: 'resend', messageId: data?.id || null };
  }

  // 3. Local Sandbox Mode (during local `npm run dev` without live binding)
  console.info(
    JSON.stringify({
      event: 'meniscus_dev_inquiry_sandbox',
      to: safeTo,
      replyTo: safeReplyTo,
      subject: safeSubject,
      preview: message.text.slice(0, 240)
    })
  );
  return { delivered: false, provider: 'sandbox_log', messageId: null };
}

/**
 * Send a structured project brief to the studio contact inbox.
 * Intentionally sends only to the verified studio address to prevent spam-relay abuse.
 */
export async function sendProjectInquiry({
  env,
  referenceCode,
  senderName,
  senderEmail,
  scopes = [],
  timeline = '',
  budget = '',
  referenceUrl = '',
  message
}) {
  const recipient = String(
    env?.CONTACT_EMAIL || STUDIO_CONFIG.defaultContactEmail
  ).trim();
  const scopeList =
    scopes.length > 0 ? scopes.join(' · ') : 'General / Full-Spectrum';
  const subjectName =
    sanitizeHeaderText(senderName || senderEmail) || 'Visitor';
  const receivedIso = new Date().toISOString();

  const text = [
    `PROJECT BRIEF · ${referenceCode}`,
    `Source: ${STUDIO_CONFIG.publicSiteUrl}`,
    `Received: ${receivedIso}`,
    '',
    `Name: ${senderName || '(Not provided)'}`,
    `Reply Email: ${senderEmail}`,
    `Scope: ${scopeList}`,
    timeline ? `Timeline: ${timeline}` : null,
    budget ? `Budget / Range: ${budget}` : null,
    referenceUrl ? `Reference URL: ${referenceUrl}` : null,
    '',
    'BRIEF:',
    message
  ]
    .filter((line) => line !== null)
    .join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; color: #161d26; line-height: 1.62; max-width: 580px; padding: 18px 4px;">
      <p style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #245c96; margin: 0 0 6px 0;">
        Meniscus Dev · Project Brief · ${escapeHtml(referenceCode)}
      </p>
      <h1 style="font-size: 20px; font-weight: 500; margin: 0 0 16px 0; color: #161d26;">
        ${escapeHtml(subjectName)}
      </h1>
      <table style="width: 100%; border-collapse: collapse; border-top: 1px solid #d7dfe8; border-bottom: 1px solid #d7dfe8; margin-bottom: 16px; font-size: 14px;">
        <tr>
          <td style="padding: 8px 0; color: #4e5d6c; width: 120px;">From</td>
          <td style="padding: 8px 0; color: #161d26;">${escapeHtml(senderName || 'Visitor')} &lt;${escapeHtml(senderEmail)}&gt;</td>
        </tr>
        <tr style="border-top: 1px solid #ecf0f5;">
          <td style="padding: 8px 0; color: #4e5d6c;">Scope</td>
          <td style="padding: 8px 0; color: #161d26;">${escapeHtml(scopeList)}</td>
        </tr>
        ${
          timeline
            ? `<tr style="border-top: 1px solid #ecf0f5;">
                <td style="padding: 8px 0; color: #4e5d6c;">Timeline</td>
                <td style="padding: 8px 0; color: #161d26;">${escapeHtml(timeline)}</td>
              </tr>`
            : ''
        }
        ${
          budget
            ? `<tr style="border-top: 1px solid #ecf0f5;">
                <td style="padding: 8px 0; color: #4e5d6c;">Budget</td>
                <td style="padding: 8px 0; color: #161d26;">${escapeHtml(budget)}</td>
              </tr>`
            : ''
        }
        ${
          referenceUrl
            ? `<tr style="border-top: 1px solid #ecf0f5;">
                <td style="padding: 8px 0; color: #4e5d6c;">Reference</td>
                <td style="padding: 8px 0; color: #161d26; word-break: break-all;">${escapeHtml(referenceUrl)}</td>
              </tr>`
            : ''
        }
      </table>
      <p style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #4e5d6c; margin: 0 0 6px 0;">
        Project Notes
      </p>
      <div style="font-size: 14px; white-space: pre-wrap; color: #1f2a36; margin: 0 0 18px 0;">${escapeHtml(message)}</div>
      <p style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #677685; margin: 0;">
        Hit reply to respond directly to ${escapeHtml(senderEmail)}.
      </p>
    </div>
  `.trim();

  return dispatchEmail(env, {
    to: recipient,
    fromName: STUDIO_CONFIG.studioName,
    replyTo: senderEmail,
    subject: `[${referenceCode}] Project inquiry · ${subjectName}`,
    text,
    html
  });
}
