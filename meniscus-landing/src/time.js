const dtfCache = new Map();
const validTzCache = new Map();
const MAX_TZ_CACHE_ENTRIES = 256;

function getFormatter(timeZone) {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    if (dtfCache.size >= MAX_TZ_CACHE_ENTRIES) {
      const oldest = dtfCache.keys().next().value;
      if (oldest !== undefined) dtfCache.delete(oldest);
    }
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false;
  if (dtfCache.has(tz)) return true;
  if (validTzCache.has(tz)) return validTzCache.get(tz);
  let valid = false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    valid = true;
  } catch {
    valid = false;
  }
  if (validTzCache.size >= MAX_TZ_CACHE_ENTRIES) {
    const oldest = validTzCache.keys().next().value;
    if (oldest !== undefined) validTzCache.delete(oldest);
  }
  validTzCache.set(tz, valid);
  return valid;
}

export function getZonedParts(utcMs, timeZone) {
  const parts = getFormatter(timeZone).formatToParts(new Date(utcMs));
  const out = {
    year: 0,
    month: 0,
    day: 0,
    weekday: 0,
    hour: 0,
    minute: 0,
    second: 0
  };
  for (const p of parts) {
    if (p.type === 'year') out.year = Number(p.value);
    else if (p.type === 'month') out.month = Number(p.value);
    else if (p.type === 'day') out.day = Number(p.value);
    else if (p.type === 'weekday') out.weekday = WEEKDAY_MAP[p.value] ?? 0;
    else if (p.type === 'hour') out.hour = Number(p.value) % 24;
    else if (p.type === 'minute') out.minute = Number(p.value);
    else if (p.type === 'second') out.second = Number(p.value);
  }
  return out;
}

function getOffsetMsAt(utcMs, timeZone) {
  const p = getZonedParts(utcMs, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second
  );
  const roundedUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtc - roundedUtc;
}

/**
 * Convert wall-clock date/time in an IANA timeZone to exact UTC milliseconds.
 * Two-pass offset refinement handles DST transitions cleanly.
 */
export function zonedDateTimeToUtcMs(
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  timeZone = 'UTC'
) {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset1 = getOffsetMsAt(naiveUtc, timeZone);
  const pass1 = naiveUtc - offset1;
  const offset2 = getOffsetMsAt(pass1, timeZone);
  return naiveUtc - offset2;
}

export function formatYmd(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseHhMm(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str).trim());
  if (!m) throw new Error(`Invalid HH:MM time: ${str}`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

export function formatReadableDateTime(isoUtc, timeZone) {
  const date = new Date(isoUtc);
  const dateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  }).format(date);
  const timeFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(date);
  return `${dateFmt} at ${timeFmt}`;
}
