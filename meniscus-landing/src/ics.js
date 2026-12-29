import { isValidTimeZone, zonedDateTimeToUtcMs, getZonedParts } from './time.js';

const MAX_ICS_BYTES = 2 * 1024 * 1024; // 2 MiB safety cap per Workers best practices
const BYDAY_INDEX = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseIcsParams(rawKey) {
  const segments = rawKey.split(';');
  const name = segments[0].toUpperCase();
  const params = {};
  for (let i = 1; i < segments.length; i++) {
    const eq = segments[i].indexOf('=');
    if (eq > 0) {
      const k = segments[i].slice(0, eq).toUpperCase();
      const v = segments[i].slice(eq + 1).replace(/^"|"$/g, '');
      params[k] = v;
    }
  }
  return { name, params };
}

function parseIcsTimestamp(val, params, fallbackTz = 'UTC') {
  const clean = String(val || '').trim();
  const tz = params?.TZID && isValidTimeZone(params.TZID) ? params.TZID : fallbackTz;

  // All-day date: YYYYMMDD
  if (/^\d{8}$/.test(clean) || params?.VALUE === 'DATE') {
    const y = Number(clean.slice(0, 4));
    const m = Number(clean.slice(4, 6));
    const d = Number(clean.slice(6, 8));
    return {
      utcMs: zonedDateTimeToUtcMs(y, m, d, 0, 0, 0, tz),
      isDateOnly: true,
      wall: { y, m, d, h: 0, min: 0, s: 0 },
      tz
    };
  }

  // Date-time: YYYYMMDDTHHMMSS(Z)?
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(clean);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const h = Number(match[4]);
  const min = Number(match[5]);
  const s = Number(match[6]);
  const isUtc = Boolean(match[7]);

  if (isUtc) {
    return {
      utcMs: Date.UTC(y, m - 1, d, h, min, s),
      isDateOnly: false,
      wall: { y, m, d, h, min, s },
      tz: 'UTC'
    };
  }

  return {
    utcMs: zonedDateTimeToUtcMs(y, m, d, h, min, s, tz),
    isDateOnly: false,
    wall: { y, m, d, h, min, s },
    tz
  };
}

function parseIsoDurationMs(dur) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(String(dur || '').trim());
  if (!m) return 0;
  const weeks = Number(m[1] || 0);
  const days = Number(m[2] || 0);
  const hours = Number(m[3] || 0);
  const mins = Number(m[4] || 0);
  const secs = Number(m[5] || 0);
  return (((weeks * 7 + days) * 24 + hours) * 60 + mins) * 60_000 + secs * 1000;
}

function parseRrule(rruleStr) {
  const out = {};
  for (const part of String(rruleStr || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      out[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
    }
  }
  return out;
}

/**
 * Parse busy intervals [startMs, endMs] from a Proton Calendar ICS feed.
 */
export function parseIcsBusyWindows(icsText, rangeStartMs, rangeEndMs, fallbackTz = 'America/Toronto') {
  if (!icsText || typeof icsText !== 'string') return [];

  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const busy = [];

  let inEvent = false;
  let props = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.toUpperCase() === 'BEGIN:VEVENT') {
      inEvent = true;
      props = [];
      continue;
    }
    if (trimmed.toUpperCase() === 'END:VEVENT') {
      if (inEvent) {
        expandEventBusy(props, rangeStartMs, rangeEndMs, fallbackTz, busy);
      }
      inEvent = false;
      props = [];
      continue;
    }
    if (inEvent) {
      const colon = line.indexOf(':');
      if (colon > 0) {
        const { name, params } = parseIcsParams(line.slice(0, colon));
        const value = line.slice(colon + 1);
        props.push({ name, params, value });
      }
    }
  }

  return mergeIntervals(busy);
}

function expandEventBusy(props, rangeStartMs, rangeEndMs, fallbackTz, out) {
  const status = props.find(p => p.name === 'STATUS')?.value?.trim().toUpperCase();
  if (status === 'CANCELLED') return;

  const transp = props.find(p => p.name === 'TRANSPARENT' || p.name === 'TRANSP')?.value?.trim().toUpperCase();
  if (transp === 'TRANSPARENT') return;

  const dtStartProp = props.find(p => p.name === 'DTSTART');
  if (!dtStartProp) return;
  const startInfo = parseIcsTimestamp(dtStartProp.value, dtStartProp.params, fallbackTz);
  if (!startInfo) return;

  const dtEndProp = props.find(p => p.name === 'DTEND');
  const durationProp = props.find(p => p.name === 'DURATION');
  let durationMs = 0;

  if (dtEndProp) {
    const endInfo = parseIcsTimestamp(dtEndProp.value, dtEndProp.params, startInfo.tz || fallbackTz);
    if (endInfo && endInfo.utcMs > startInfo.utcMs) {
      durationMs = endInfo.utcMs - startInfo.utcMs;
    }
  } else if (durationProp) {
    durationMs = parseIsoDurationMs(durationProp.value);
  }

  if (durationMs <= 0) {
    durationMs = startInfo.isDateOnly ? 24 * 60 * 60_000 : 60 * 60_000;
  }

  const excludedStartMs = new Set();
  for (const p of props) {
    if (p.name === 'EXDATE') {
      for (const token of p.value.split(',')) {
        const parsed = parseIcsTimestamp(token, p.params, startInfo.tz || fallbackTz);
        if (parsed) excludedStartMs.add(parsed.utcMs);
      }
    }
  }

  const rruleProp = props.find(p => p.name === 'RRULE');
  if (!rruleProp) {
    const endMs = startInfo.utcMs + durationMs;
    if (!excludedStartMs.has(startInfo.utcMs) && endMs > rangeStartMs && startInfo.utcMs < rangeEndMs) {
      out.push({ startMs: startInfo.utcMs, endMs });
    }
    return;
  }

  const rule = parseRrule(rruleProp.value);
  const freq = rule.FREQ?.toUpperCase();
  const interval = Math.max(1, Number(rule.INTERVAL || 1));
  const maxCount = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const untilInfo = rule.UNTIL ? parseIcsTimestamp(rule.UNTIL, {}, startInfo.tz || fallbackTz) : null;
  const untilMs = untilInfo ? untilInfo.utcMs : rangeEndMs;
  const effectiveEndLimit = Math.min(untilMs, rangeEndMs);

  if (startInfo.utcMs > effectiveEndLimit || effectiveEndLimit + durationMs <= rangeStartMs) return;

  const tz = startInfo.tz || fallbackTz;
  const { wall } = startInfo;
  const targetStartMs = rangeStartMs - durationMs;

  if (freq === 'DAILY') {
    const daysBehind = Math.floor((targetStartMs - startInfo.utcMs) / 86_400_000) - 2;
    const startStep = daysBehind > 0 ? Math.floor(daysBehind / interval) : 0;
    if (startStep >= maxCount) return;
    let emitted = startStep;
    for (let step = startStep; step < startStep + 1000 && emitted < maxCount; step++) {
      const occStart = zonedDateTimeToUtcMs(
        wall.y,
        wall.m,
        wall.d + step * interval,
        wall.h,
        wall.min,
        wall.s,
        tz
      );
      if (occStart > effectiveEndLimit) break;
      emitted++;
      if (!excludedStartMs.has(occStart)) {
        const occEnd = occStart + durationMs;
        if (occEnd > rangeStartMs && occStart < rangeEndMs) {
          out.push({ startMs: occStart, endMs: occEnd });
        }
      }
    }
  } else if (freq === 'WEEKLY') {
    const startDow = getZonedParts(startInfo.utcMs, tz).weekday;
    const byDays = rule.BYDAY
      ? [...new Set(
          rule.BYDAY.split(',')
            .map(tok => BYDAY_INDEX[tok.trim().slice(-2).toUpperCase()])
            .filter(v => v !== undefined)
        )].sort((a, b) => a - b)
      : [startDow];

    if (!byDays.length) return;

    const daysBehind = Math.floor((targetStartMs - startInfo.utcMs) / 86_400_000) - 8;
    const startWeek = daysBehind > 0 ? Math.floor(daysBehind / (interval * 7)) : 0;
    const week0Count = byDays.filter(dow => dow >= startDow).length;
    let emitted = startWeek > 0 ? week0Count + (startWeek - 1) * byDays.length : 0;
    if (emitted >= maxCount) return;

    for (let week = startWeek; week < startWeek + 260 && emitted < maxCount; week++) {
      for (const targetDow of byDays) {
        const dayDelta = week * interval * 7 + (targetDow - startDow);
        const occStart = zonedDateTimeToUtcMs(
          wall.y,
          wall.m,
          wall.d + dayDelta,
          wall.h,
          wall.min,
          wall.s,
          tz
        );
        if (occStart < startInfo.utcMs) continue;
        if (occStart > effectiveEndLimit) return;
        emitted++;
        if (!excludedStartMs.has(occStart)) {
          const occEnd = occStart + durationMs;
          if (occEnd > rangeStartMs && occStart < rangeEndMs) {
            out.push({ startMs: occStart, endMs: occEnd });
          }
        }
        if (emitted >= maxCount) return;
      }
    }
  } else {
    // Fallback for uncommon recurrence frequencies: include base occurrence
    const endMs = startInfo.utcMs + durationMs;
    if (!excludedStartMs.has(startInfo.utcMs) && endMs > rangeStartMs && startInfo.utcMs < rangeEndMs) {
      out.push({ startMs: startInfo.utcMs, endMs });
    }
  }
}

export function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  const merged = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, cur.endMs);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/**
 * Bounded stream read for Proton ICS feed (avoids unbounded response.text() buffering).
 */
async function readBoundedText(response, maxBytes = MAX_ICS_BYTES) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let total = 0;
  let result = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel('ICS feed exceeded maximum allowed size');
      throw new Error('Proton ICS feed exceeded 2 MiB limit');
    }
    result += decoder.decode(value, { stream: true });
  }
  result += decoder.decode();
  return result;
}

export async function fetchProtonBusyWindows(protonIcsUrl, rangeStartMs, rangeEndMs, fallbackTz) {
  const url = String(protonIcsUrl || '').trim();
  if (!url) {
    return { busy: [], source: 'unconfigured' };
  }

  const res = await fetch(url, {
    headers: { Accept: 'text/calendar, text/plain;q=0.9' },
    cf: { cacheTtl: 90, cacheEverything: true }
  });

  if (!res.ok) {
    throw new Error(`Proton Calendar ICS feed returned HTTP ${res.status}`);
  }

  const icsText = await readBoundedText(res);
  const busy = parseIcsBusyWindows(icsText, rangeStartMs, rangeEndMs, fallbackTz);
  return { busy, source: 'proton_ics' };
}

function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function escapeIcsParamValue(value) {
  const clean = String(value || '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/"/g, '')
    .trim();
  return `"${clean}"`;
}

function sanitizeIcsEmail(email) {
  return String(email || '').replace(/[\r\n\x00-\x1f\x7f\s]+/g, '').trim();
}

function formatIcsUtc(isoOrDate) {
  const d = new Date(isoOrDate);
  const pad = n => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/**
 * Fold a single ICS property line at <= 75 UTF-8 octets per RFC 5545 Section 3.1.
 */
function foldIcsLine(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).byteLength <= 75) return line;

  const chunks = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).byteLength;
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ' ' + ch;
      currentBytes = 1 + chBytes;
      limit = 75;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) chunks.push(current);
  return chunks.join('\r\n');
}

/**
 * Generate an RFC 5545 VCALENDAR (.ics) invite compatible with Proton Mail / Proton Calendar,
 * Apple Calendar, and Google Calendar.
 */
export function buildBookingIcs({
  booking,
  method = 'REQUEST',
  organizerName,
  organizerEmail,
  locationText,
  descriptionText
}) {
  const upperMethod = method === 'CANCEL' ? 'CANCEL' : 'REQUEST';
  const eventStatus = upperMethod === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED';
  const summary =
    upperMethod === 'CANCEL'
      ? `Cancelled: ${booking.session_title} (${organizerName})`
      : `${booking.session_title} · ${organizerName}`;

  const alarmLines =
    upperMethod === 'REQUEST'
      ? [
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:-P1D',
          `DESCRIPTION:${escapeIcsText(`Reminder: ${booking.session_title} with ${organizerName} in 24 hours`)}`,
          'END:VALARM',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:-PT1H',
          `DESCRIPTION:${escapeIcsText(`Reminder: ${booking.session_title} with ${organizerName} in 1 hour`)}`,
          'END:VALARM'
        ]
      : [];

  const rawLines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Meniscus Sanctuary//Booking Ledger 1.0//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    `METHOD:${upperMethod}`,
    'BEGIN:VEVENT',
    `UID:${booking.ics_uid}`,
    `SEQUENCE:${Number(booking.ics_sequence || 0)}`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(booking.start_utc)}`,
    `DTEND:${formatIcsUtc(booking.end_utc)}`,
    `STATUS:${eventStatus}`,
    'TRANSP:OPAQUE',
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(locationText)}`,
    `DESCRIPTION:${escapeIcsText(descriptionText)}`,
    `ORGANIZER;CN=${escapeIcsParamValue(organizerName)}:mailto:${sanitizeIcsEmail(organizerEmail)}`,
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE;CN=${escapeIcsParamValue(booking.client_name)}:mailto:${sanitizeIcsEmail(booking.client_email)}`,
    ...alarmLines,
    'END:VEVENT',
    'END:VCALENDAR'
  ];

  return rawLines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
