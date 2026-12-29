/**
 * Build one-click web calendar URLs (Google Calendar & Outlook Web)
 * from exact UTC timestamps and booking metadata.
 */

function formatGoogleUtc(isoOrDate) {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function formatIsoUtc(isoOrDate) {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

export function buildCalendarLinks({
  title = '',
  startUtc,
  endUtc,
  description = '',
  location = ''
}) {
  const startGoogle = formatGoogleUtc(startUtc);
  const endGoogle = formatGoogleUtc(endUtc);
  const startIso = formatIsoUtc(startUtc);
  const endIso = formatIsoUtc(endUtc);

  if (!startGoogle || !endGoogle || !startIso || !endIso) {
    return null;
  }

  const googleParams = new URLSearchParams({
    action: 'TEMPLATE',
    text: String(title || '').trim(),
    dates: `${startGoogle}/${endGoogle}`,
    details: String(description || '').trim(),
    location: String(location || '').trim()
  });

  const outlookParams = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: String(title || '').trim(),
    startdt: startIso,
    enddt: endIso,
    body: String(description || '').trim(),
    location: String(location || '').trim()
  });

  return {
    googleUrl: `https://calendar.google.com/calendar/render?${googleParams.toString()}`,
    outlookUrl: `https://outlook.live.com/calendar/0/deeplink/compose?${outlookParams.toString()}`
  };
}
