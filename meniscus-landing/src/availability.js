import { PRACTICE_CONFIG, getSessionById, getModeById } from '../practice.config.js';
import { isValidTimeZone, zonedDateTimeToUtcMs, getZonedParts, formatYmd, parseHhMm } from './time.js';
import { mergeIntervals } from './ics.js';

/**
 * Query active D1 bookings (confirmed + unexpired pending holds) overlapping [rangeStartMs, rangeEndMs].
 */
export async function fetchDbBusyIntervals(db, rangeStartMs, rangeEndMs, nowMs, excludeBookingId = null) {
  const padMs = 6 * 60 * 60_000; // 6h buffer pad around query bounds
  const minIso = new Date(rangeStartMs - padMs).toISOString();
  const maxIso = new Date(rangeEndMs + padMs).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  let sql = `
    SELECT id, start_utc, end_utc, buffer_minutes
    FROM bookings
    WHERE end_utc > ?1
      AND start_utc < ?2
      AND (
        status = 'confirmed'
        OR (status IN ('pending_payment', 'pending_approval') AND (hold_expires_at IS NULL OR hold_expires_at > ?3))
      )
  `;
  const params = [minIso, maxIso, nowIso];
  if (excludeBookingId) {
    sql += ` AND id != ?4`;
    params.push(excludeBookingId);
  }

  const res = await db.prepare(sql).bind(...params).all();
  const rows = res?.results || [];

  const intervals = rows.map(row => {
    const startMs = Date.parse(row.start_utc);
    const endMs = Date.parse(row.end_utc);
    const bufMs = Math.max(0, Number(row.buffer_minutes ?? PRACTICE_CONFIG.schedule.bufferMinutes)) * 60_000;
    return {
      startMs: startMs - bufMs,
      endMs: endMs + bufMs
    };
  });

  // Also include any dates blocked via Element (!block YYYY-MM-DD)
  try {
    const ovRes = await db
      .prepare(`SELECT date_ymd FROM schedule_overrides WHERE is_blocked = 1`)
      .all();
    const ovRows = ovRes?.results || [];
    for (const ov of ovRows) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ov.date_ymd || ''));
      if (m) {
        const y = Number(m[1]);
        const mo = Number(m[2]);
        const d = Number(m[3]);
        const dayStartMs = zonedDateTimeToUtcMs(y, mo, d, 0, 0, 0, PRACTICE_CONFIG.timezone);
        const dayEndMs = zonedDateTimeToUtcMs(y, mo, d, 23, 59, 59, PRACTICE_CONFIG.timezone) + 1000;
        if (dayEndMs > rangeStartMs - padMs && dayStartMs < rangeEndMs + padMs) {
          intervals.push({ startMs: dayStartMs, endMs: dayEndMs });
        }
      }
    }
  } catch {
    // schedule_overrides table may not be initialized yet
  }

  return intervals;
}

/**
 * Expand external busy events by the configured integration buffer so sessions never crowd external commitments.
 */
function bufferExternalIntervals(busyList, bufferMinutes) {
  const bufMs = Math.max(0, bufferMinutes) * 60_000;
  return busyList.map(b => ({
    startMs: b.startMs - bufMs,
    endMs: b.endMs + bufMs
  }));
}

function overlapsAny(slotStartMs, slotEndMs, mergedBlocked) {
  // Binary search on sorted, non-overlapping intervals
  let lo = 0;
  let hi = mergedBlocked.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const item = mergedBlocked[mid];
    if (item.endMs <= slotStartMs) {
      lo = mid + 1;
    } else if (item.startMs >= slotEndMs) {
      hi = mid - 1;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * Compute all open booking slots for a given month ('YYYY-MM') bucketed in clientTimezone
 * (defaulting to the practice timezone) while always evaluating weekly windows in the practice timezone.
 */
export function computeMonthSlots({
  sessionId,
  mode,
  monthStr,
  clientTimezone = null,
  nowMs = Date.now(),
  protonBusy = [],
  dbBusy = [],
  config = PRACTICE_CONFIG
}) {
  const session = getSessionById(sessionId);
  const modeCfg = getModeById(mode);
  if (!session || !modeCfg) {
    throw new Error('Unknown session type or setting.');
  }

  const mMatch = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!mMatch) {
    throw new Error('Month must be formatted as YYYY-MM.');
  }

  const year = Number(mMatch[1]);
  const month = Number(mMatch[2]);
  if (month < 1 || month > 12) {
    throw new Error('Month out of range.');
  }

  const practiceTz = config.timezone;
  if (clientTimezone !== null && clientTimezone !== undefined && !isValidTimeZone(clientTimezone)) {
    throw new Error('Invalid timezone.');
  }
  const targetTz = clientTimezone || practiceTz;

  const {
    bufferMinutes,
    minNoticeHours,
    slotStepMinutes,
    horizonDays,
    weeklyWindows
  } = config.schedule;

  const modeWindows = weeklyWindows[mode] || {};
  const durationMs = session.durationMinutes * 60_000;
  const stepMs = slotStepMinutes * 60_000;
  const earliestAllowedMs = nowMs + minNoticeHours * 3_600_000;
  const latestAllowedMs = nowMs + horizonDays * 86_400_000;

  const blocked = mergeIntervals([
    ...bufferExternalIntervals(protonBusy, bufferMinutes),
    ...dbBusy
  ]);

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = {};
  let totalSlots = 0;

  // Iterate one extra practice day before and after the requested month to capture cross-midnight
  // slots at month/year boundaries (e.g. Dec 31 America/Toronto -> Jan 1 Asia/Tokyo).
  for (let dayOffset = 0; dayOffset <= daysInMonth + 1; dayOffset++) {
    const probe = new Date(Date.UTC(year, month - 1, dayOffset));
    const pYear = probe.getUTCFullYear();
    const pMonth = probe.getUTCMonth() + 1;
    const pDay = probe.getUTCDate();

    const noonUtc = zonedDateTimeToUtcMs(pYear, pMonth, pDay, 12, 0, 0, practiceTz);
    const weekday = getZonedParts(noonUtc, practiceTz).weekday;
    const windows = modeWindows[weekday];
    if (!windows || !windows.length) continue;

    for (const win of windows) {
      const startHm = parseHhMm(win.start);
      const endHm = parseHhMm(win.end);
      const winStartMs = zonedDateTimeToUtcMs(pYear, pMonth, pDay, startHm.hour, startHm.minute, 0, practiceTz);
      const winEndMs = zonedDateTimeToUtcMs(pYear, pMonth, pDay, endHm.hour, endHm.minute, 0, practiceTz);

      for (let slotStart = winStartMs; slotStart + durationMs <= winEndMs; slotStart += stepMs) {
        if (slotStart < earliestAllowedMs) continue;
        if (slotStart > latestAllowedMs) continue;
        const slotEnd = slotStart + durationMs;
        if (!overlapsAny(slotStart, slotEnd, blocked)) {
          const clientParts = getZonedParts(slotStart, targetTz);
          if (clientParts.year !== year || clientParts.month !== month) continue;
          const ymd = formatYmd(clientParts.year, clientParts.month, clientParts.day);
          if (!days[ymd]) days[ymd] = [];
          days[ymd].push({
            startUtc: new Date(slotStart).toISOString(),
            endUtc: new Date(slotEnd).toISOString()
          });
          totalSlots += 1;
        }
      }
    }
  }

  return {
    month: monthStr,
    practiceTimezone: practiceTz,
    clientTimezone: targetTz,
    sessionId: session.id,
    durationMinutes: session.durationMinutes,
    bufferMinutes,
    minNoticeHours,
    horizonDays,
    maxBookableMonth: getMaxBookableMonth(nowMs, horizonDays, targetTz),
    totalSlots,
    days
  };
}

/**
 * Compute the final 'YYYY-MM' month allowed within horizonDays in the given timezone.
 */
export function getMaxBookableMonth(nowMs = Date.now(), horizonDays = PRACTICE_CONFIG.schedule.horizonDays, tz = PRACTICE_CONFIG.timezone) {
  const maxMs = nowMs + Math.max(1, Number(horizonDays || 60)) * 86_400_000;
  const parts = getZonedParts(maxMs, tz);
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}`;
}

/**
 * Scan months from now through horizonDays using already-fetched busy intervals to locate
 * the earliest available date ('YYYY-MM-DD') for a given session and mode.
 */
export function findEarliestAvailableDate({
  sessionId,
  mode,
  clientTimezone = null,
  nowMs = Date.now(),
  protonBusy = [],
  dbBusy = [],
  config = PRACTICE_CONFIG
}) {
  const targetTz = clientTimezone && isValidTimeZone(clientTimezone) ? clientTimezone : config.timezone;
  const startParts = getZonedParts(nowMs, targetTz);
  const maxMonth = getMaxBookableMonth(nowMs, config.schedule.horizonDays, targetTz);
  let year = startParts.year;
  let month = startParts.month;

  for (let i = 0; i < 6; i++) {
    const monthStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (monthStr > maxMonth) break;
    const res = computeMonthSlots({
      sessionId,
      mode,
      monthStr,
      clientTimezone: targetTz,
      nowMs,
      protonBusy,
      dbBusy,
      config
    });
    const dates = Object.keys(res.days);
    if (dates.length > 0) {
      return dates[0];
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return null;
}

/**
 * Verify that an exact ISO startUtc is a valid, open slot right now.
 */
export function verifyCandidateSlot({
  sessionId,
  mode,
  startUtc,
  nowMs = Date.now(),
  protonBusy = [],
  dbBusy = [],
  config = PRACTICE_CONFIG
}) {
  const startMs = Date.parse(startUtc);
  if (!Number.isFinite(startMs)) {
    return { ok: false, reason: 'Invalid start time.' };
  }

  const parts = getZonedParts(startMs, config.timezone);
  const monthStr = `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}`;
  const ymd = formatYmd(parts.year, parts.month, parts.day);

  const monthResult = computeMonthSlots({
    sessionId,
    mode,
    monthStr,
    nowMs,
    protonBusy,
    dbBusy,
    config
  });

  const daySlots = monthResult.days[ymd] || [];
  const normalizedTarget = new Date(startMs).toISOString();
  const match = daySlots.find(s => s.startUtc === normalizedTarget);
  if (!match) {
    return { ok: false, reason: 'That time is no longer available. Please choose another opening.' };
  }
  return { ok: true, slot: match };
}
