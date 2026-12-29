import { PRACTICE_CONFIG, getSessionById, getModeById } from '../practice.config.js';
import { zonedDateTimeToUtcMs, getZonedParts, formatYmd, parseHhMm } from './time.js';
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
 * Compute all open booking slots for a given month ('YYYY-MM') in the practice timezone.
 */
export function computeMonthSlots({
  sessionId,
  mode,
  monthStr,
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

  const tz = config.timezone;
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

  for (let day = 1; day <= daysInMonth; day++) {
    const noonUtc = zonedDateTimeToUtcMs(year, month, day, 12, 0, 0, tz);
    const weekday = getZonedParts(noonUtc, tz).weekday;
    const windows = modeWindows[weekday];
    if (!windows || !windows.length) continue;

    const ymd = formatYmd(year, month, day);
    const daySlots = [];

    for (const win of windows) {
      const startHm = parseHhMm(win.start);
      const endHm = parseHhMm(win.end);
      const winStartMs = zonedDateTimeToUtcMs(year, month, day, startHm.hour, startHm.minute, 0, tz);
      const winEndMs = zonedDateTimeToUtcMs(year, month, day, endHm.hour, endHm.minute, 0, tz);

      for (let slotStart = winStartMs; slotStart + durationMs <= winEndMs; slotStart += stepMs) {
        if (slotStart < earliestAllowedMs) continue;
        if (slotStart > latestAllowedMs) continue;
        const slotEnd = slotStart + durationMs;
        if (!overlapsAny(slotStart, slotEnd, blocked)) {
          daySlots.push({
            startUtc: new Date(slotStart).toISOString(),
            endUtc: new Date(slotEnd).toISOString()
          });
        }
      }
    }

    if (daySlots.length > 0) {
      days[ymd] = daySlots;
      totalSlots += daySlots.length;
    }
  }

  return {
    month: monthStr,
    practiceTimezone: tz,
    sessionId: session.id,
    durationMinutes: session.durationMinutes,
    bufferMinutes,
    minNoticeHours,
    horizonDays,
    maxBookableMonth: getMaxBookableMonth(nowMs, horizonDays, tz),
    totalSlots,
    days
  };
}

/**
 * Compute the final 'YYYY-MM' month allowed within horizonDays in the practice timezone.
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
  nowMs = Date.now(),
  protonBusy = [],
  dbBusy = [],
  config = PRACTICE_CONFIG
}) {
  const tz = config.timezone;
  const startParts = getZonedParts(nowMs, tz);
  const maxMonth = getMaxBookableMonth(nowMs, config.schedule.horizonDays, tz);
  let year = startParts.year;
  let month = startParts.month;

  for (let i = 0; i < 6; i++) {
    const monthStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (monthStr > maxMonth) break;
    const res = computeMonthSlots({
      sessionId,
      mode,
      monthStr,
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

/**
 * Resolve recurring cadence configuration (weekly / biweekly) and bounds from PRACTICE_CONFIG.
 */
export function getRecurrenceConfig(config = PRACTICE_CONFIG) {
  const rec = config?.schedule?.recurrence || {};
  return {
    cadences: rec.cadences || {
      weekly: { id: 'weekly', label: 'Weekly', intervalDays: 7 },
      biweekly: { id: 'biweekly', label: 'Biweekly', intervalDays: 14 }
    },
    minOccurrences: Number(rec.minOccurrences || 2),
    maxOccurrences: Number(rec.maxOccurrences || 4),
    defaultOccurrences: Number(rec.defaultOccurrences || 4),
    eligibleSessionIds: Array.isArray(rec.eligibleSessionIds)
      ? rec.eligibleSessionIds
      : ['ongoing', 'initial', 'immersion']
  };
}

/**
 * Find the nearest open replacement slot for a conflicting occurrence within +/- searchDays
 * (preferring the same wall-clock time on nearby days, then nearest open time on the same/nearby day).
 */
function findNearestReplacementSlot({
  sessionId,
  mode,
  targetStartMs,
  targetHour,
  targetMinute,
  nowMs,
  protonBusy,
  dbBusy,
  config,
  monthCache,
  reservedWindows,
  bufferMinutes
}) {
  const tz = config.timezone;
  const horizonDays = config.schedule.horizonDays;
  const latestAllowedMs = nowMs + horizonDays * 86_400_000;
  const earliestAllowedMs = nowMs + config.schedule.minNoticeHours * 3_600_000;
  const bufMs = Math.max(0, Number(bufferMinutes ?? config.schedule.bufferMinutes)) * 60_000;

  function getMonthDays(year, month) {
    const mStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (!monthCache.has(mStr)) {
      monthCache.set(
        mStr,
        computeMonthSlots({
          sessionId,
          mode,
          monthStr: mStr,
          nowMs,
          protonBusy,
          dbBusy,
          config
        }).days
      );
    }
    return monthCache.get(mStr);
  }

  function conflictsWithReserved(slotStartMs, slotEndMs) {
    for (const rw of reservedWindows) {
      if (slotStartMs < rw.endMs + bufMs && slotEndMs + bufMs > rw.startMs) {
        return true;
      }
    }
    return false;
  }

  // Clamp search center inside bookable window if targetStartMs exceeded horizon
  const anchorMs = Math.min(targetStartMs, latestAllowedMs - 3_600_000);
  const anchorParts = getZonedParts(anchorMs, tz);
  const targetMinutesOfDay = targetHour * 60 + targetMinute;

  let bestSlot = null;
  let bestScore = Infinity;

  // Search up to +/- 7 days around the target date
  for (let delta = -7; delta <= 7; delta++) {
    const dayNoonMs = zonedDateTimeToUtcMs(
      anchorParts.year,
      anchorParts.month,
      anchorParts.day + delta,
      12,
      0,
      0,
      tz
    );
    if (dayNoonMs + 12 * 3_600_000 < earliestAllowedMs) continue;
    if (dayNoonMs - 12 * 3_600_000 > latestAllowedMs) continue;

    const p = getZonedParts(dayNoonMs, tz);
    const ymd = formatYmd(p.year, p.month, p.day);
    const days = getMonthDays(p.year, p.month);
    const slots = days[ymd] || [];

    for (const slot of slots) {
      const sMs = Date.parse(slot.startUtc);
      const eMs = Date.parse(slot.endUtc);
      if (conflictsWithReserved(sMs, eMs)) continue;

      const sp = getZonedParts(sMs, tz);
      const slotMinutesOfDay = sp.hour * 60 + sp.minute;
      const timeDiffMin = Math.abs(slotMinutesOfDay - targetMinutesOfDay);
      const dayDistance = Math.abs(sMs - targetStartMs) / 86_400_000;
      // Prefer forward dates slightly on ties and strongly reward matching the requested wall-clock time
      const forwardBias = sMs >= targetStartMs ? 0 : 0.15;
      const score = dayDistance * 100 + (timeDiffMin / 60) * 18 + forwardBias;

      if (score < bestScore) {
        bestScore = score;
        bestSlot = {
          startUtc: slot.startUtc,
          endUtc: slot.endUtc,
          ymd
        };
      }
    }
  }

  return bestSlot;
}

/**
 * Preview and validate a recurring series (2..4 sessions, weekly or biweekly) starting at firstStartUtc.
 * Checks weekly windows, Proton ICS busy events, D1 holds, 24h min notice, 30m buffer, and 60-day horizon.
 * When any occurrence conflicts, suggests the nearest open replacement slot inline.
 */
export function previewRecurringSeries({
  sessionId,
  mode,
  firstStartUtc,
  cadence = 'biweekly',
  count = 4,
  overrides = {},
  nowMs = Date.now(),
  protonBusy = [],
  dbBusy = [],
  config = PRACTICE_CONFIG
}) {
  const session = getSessionById(sessionId);
  const modeCfg = getModeById(mode);
  if (!session || !modeCfg) {
    return { ok: false, error: 'Unknown session type or setting.' };
  }

  const recCfg = getRecurrenceConfig(config);
  const cadenceCfg = recCfg.cadences[String(cadence || '').trim().toLowerCase()];
  if (!cadenceCfg) {
    return { ok: false, error: 'Unsupported recurrence cadence. Choose weekly or biweekly.' };
  }

  const numCount = Number(count);
  if (
    !Number.isInteger(numCount) ||
    numCount < recCfg.minOccurrences ||
    numCount > recCfg.maxOccurrences
  ) {
    return {
      ok: false,
      error: `Recurring series must include between ${recCfg.minOccurrences} and ${recCfg.maxOccurrences} sessions.`
    };
  }

  const firstStartMs = Date.parse(firstStartUtc);
  if (!Number.isFinite(firstStartMs)) {
    return { ok: false, error: 'Invalid first session start time.' };
  }

  const tz = config.timezone;
  const firstParts = getZonedParts(firstStartMs, tz);
  const latestAllowedMs = nowMs + config.schedule.horizonDays * 86_400_000;
  const earliestAllowedMs = nowMs + config.schedule.minNoticeHours * 3_600_000;
  const bufferMinutes = config.schedule.bufferMinutes;
  const bufMs = Math.max(0, bufferMinutes) * 60_000;
  const durationMs = session.durationMinutes * 60_000;

  const monthCache = new Map();
  function getMonthDays(year, month) {
    const mStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (!monthCache.has(mStr)) {
      monthCache.set(
        mStr,
        computeMonthSlots({
          sessionId: session.id,
          mode: modeCfg.id,
          monthStr: mStr,
          nowMs,
          protonBusy,
          dbBusy,
          config
        }).days
      );
    }
    return monthCache.get(mStr);
  }

  const overrideMap = {};
  if (Array.isArray(overrides)) {
    overrides.forEach((val, idx) => {
      if (val) overrideMap[idx] = String(val).trim();
    });
  } else if (overrides && typeof overrides === 'object') {
    for (const [k, v] of Object.entries(overrides)) {
      if (v) overrideMap[Number(k)] = String(v).trim();
    }
  }

  // First pass: validate requested/overridden slots and record confirmed windows
  const occurrences = [];
  const reservedWindows = [];

  for (let i = 0; i < numCount; i++) {
    const scheduledMs =
      i === 0
        ? firstStartMs
        : zonedDateTimeToUtcMs(
            firstParts.year,
            firstParts.month,
            firstParts.day + i * cadenceCfg.intervalDays,
            firstParts.hour,
            firstParts.minute,
            0,
            tz
          );
    const scheduledIso = new Date(scheduledMs).toISOString();
    const overrideIso = overrideMap[i] || null;
    const candidateMs = overrideIso ? Date.parse(overrideIso) : scheduledMs;
    const candidateIso = Number.isFinite(candidateMs) ? new Date(candidateMs).toISOString() : scheduledIso;
    const candParts = getZonedParts(Number.isFinite(candidateMs) ? candidateMs : scheduledMs, tz);
    const candYmd = formatYmd(candParts.year, candParts.month, candParts.day);
    const days = getMonthDays(candParts.year, candParts.month);
    const daySlots = days[candYmd] || [];
    const match = daySlots.find(s => s.startUtc === candidateIso);

    let overlapsSeries = false;
    if (match) {
      const sMs = Date.parse(match.startUtc);
      const eMs = Date.parse(match.endUtc);
      overlapsSeries = reservedWindows.some(rw => sMs < rw.endMs + bufMs && eMs + bufMs > rw.startMs);
    }

    if (match && !overlapsSeries) {
      const sMs = Date.parse(match.startUtc);
      const eMs = Date.parse(match.endUtc);
      reservedWindows.push({ startMs: sMs, endMs: eMs });
      occurrences.push({
        index: i,
        seriesIndex: i + 1,
        scheduledStartUtc: scheduledIso,
        startUtc: match.startUtc,
        endUtc: match.endUtc,
        ymd: candYmd,
        status: overrideIso ? 'swapped' : 'available',
        isOverridden: Boolean(overrideIso),
        reason: null,
        suggestedSlot: null
      });
    } else {
      let reason = 'That time is unavailable.';
      if (!Number.isFinite(candidateMs)) {
        reason = 'Invalid date or time.';
      } else if (candidateMs > latestAllowedMs) {
        reason = `Outside the ${config.schedule.horizonDays}-day booking window.`;
      } else if (candidateMs < earliestAllowedMs) {
        reason = `Requires at least ${config.schedule.minNoticeHours} hours notice.`;
      } else if (overlapsSeries) {
        reason = 'Overlaps another session in this series.';
      }

      occurrences.push({
        index: i,
        seriesIndex: i + 1,
        scheduledStartUtc: scheduledIso,
        startUtc: candidateIso,
        endUtc: new Date((Number.isFinite(candidateMs) ? candidateMs : scheduledMs) + durationMs).toISOString(),
        ymd: candYmd,
        status: 'conflict',
        isOverridden: Boolean(overrideIso),
        reason,
        suggestedSlot: null
      });
    }
  }

  // Second pass: compute nearest open replacement slots for any conflicts without colliding with valid occurrences
  const suggestionReserved = [...reservedWindows];
  for (const occ of occurrences) {
    if (occ.status !== 'conflict') continue;
    const targetMs = Date.parse(occ.startUtc);
    const suggestion = findNearestReplacementSlot({
      sessionId: session.id,
      mode: modeCfg.id,
      targetStartMs: Number.isFinite(targetMs) ? targetMs : firstStartMs,
      targetHour: firstParts.hour,
      targetMinute: firstParts.minute,
      nowMs,
      protonBusy,
      dbBusy,
      config,
      monthCache,
      reservedWindows: suggestionReserved,
      bufferMinutes
    });
    if (suggestion) {
      occ.suggestedSlot = suggestion;
      suggestionReserved.push({
        startMs: Date.parse(suggestion.startUtc),
        endMs: Date.parse(suggestion.endUtc)
      });
    }
  }

  const hasConflicts = occurrences.some(o => o.status === 'conflict');
  return {
    ok: true,
    sessionId: session.id,
    mode: modeCfg.id,
    cadence: cadenceCfg.id,
    cadenceLabel: cadenceCfg.label,
    intervalDays: cadenceCfg.intervalDays,
    count: numCount,
    durationMinutes: session.durationMinutes,
    unitAmountCents: session.amountCents,
    totalAmountCents: session.amountCents * numCount,
    currency: config.currency,
    totalPriceFormatted: `$${((session.amountCents * numCount) / 100).toFixed(0)} ${config.currency}`,
    practiceTimezone: tz,
    horizonDays: config.schedule.horizonDays,
    hasConflicts,
    allAvailable: !hasConflicts,
    occurrences
  };
}

/**
 * Verify an explicit list of startUtc timestamps as a valid, non-overlapping recurring series.
 */
export function verifyRecurringSlots({
  sessionId,
  mode,
  startUtcs,
  nowMs = Date.now(),
  protonBusy = [],
  dbBusy = [],
  config = PRACTICE_CONFIG
}) {
  const session = getSessionById(sessionId);
  const modeCfg = getModeById(mode);
  if (!session || !modeCfg) {
    return { ok: false, reason: 'Unknown session type or setting.' };
  }

  if (!Array.isArray(startUtcs) || startUtcs.length === 0) {
    return { ok: false, reason: 'At least one session time is required.' };
  }

  const recCfg = getRecurrenceConfig(config);
  if (startUtcs.length > recCfg.maxOccurrences) {
    return {
      ok: false,
      reason: `A recurring series can include at most ${recCfg.maxOccurrences} sessions.`
    };
  }

  const bufMs = Math.max(0, Number(config.schedule.bufferMinutes || 0)) * 60_000;
  const validatedSlots = [];

  for (let i = 0; i < startUtcs.length; i++) {
    const rawStart = String(startUtcs[i] || '').trim();
    const check = verifyCandidateSlot({
      sessionId: session.id,
      mode: modeCfg.id,
      startUtc: rawStart,
      nowMs,
      protonBusy,
      dbBusy,
      config
    });
    if (!check.ok) {
      return {
        ok: false,
        reason: `Session ${i + 1} is no longer available. Please pick a replacement opening.`,
        conflictingIndex: i,
        conflictingStartUtc: rawStart
      };
    }

    const sMs = Date.parse(check.slot.startUtc);
    const eMs = Date.parse(check.slot.endUtc);
    for (let j = 0; j < validatedSlots.length; j++) {
      const prev = validatedSlots[j];
      const prevStart = Date.parse(prev.startUtc);
      const prevEnd = Date.parse(prev.endUtc);
      if (sMs < prevEnd + bufMs && eMs + bufMs > prevStart) {
        return {
          ok: false,
          reason: `Session ${i + 1} overlaps with session ${j + 1} (including the ${config.schedule.bufferMinutes}-minute integration buffer).`,
          conflictingIndex: i,
          conflictingStartUtc: check.slot.startUtc
        };
      }
    }

    validatedSlots.push(check.slot);
  }

  return { ok: true, slots: validatedSlots };
}
