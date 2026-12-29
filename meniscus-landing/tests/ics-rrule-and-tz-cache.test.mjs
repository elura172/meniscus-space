import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeIntervals, parseIcsBusyWindows } from '../src/ics.js';
import {
  getZonedParts,
  isValidTimeZone,
  zonedDateTimeToUtcMs
} from '../src/time.js';

const BYDAY_INDEX = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/**
 * Unoptimized brute-force reference parser that iterates DAILY from step=0
 * and WEEKLY from week=0 (no fast-forwarding, no early exit) to verify
 * exact behavioral equivalence with the fast-forwarded implementation.
 */
function parseIcsBusyWindowsBruteForce(
  icsText,
  rangeStartMs,
  rangeEndMs,
  fallbackTz = 'America/Toronto'
) {
  if (!icsText || typeof icsText !== 'string') return [];

  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const busy = [];

  const parseParams = (rawKey) => {
    const segments = rawKey.split(';');
    const name = segments[0].toUpperCase();
    const params = {};
    for (let i = 1; i < segments.length; i++) {
      const eq = segments[i].indexOf('=');
      if (eq > 0) {
        params[segments[i].slice(0, eq).toUpperCase()] = segments[i]
          .slice(eq + 1)
          .replace(/^"|"$/g, '');
      }
    }
    return { name, params };
  };

  const parseTs = (val, params, fbTz = 'UTC') => {
    const clean = String(val || '').trim();
    const tz =
      params?.TZID && isValidTimeZone(params.TZID) ? params.TZID : fbTz;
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
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(
      clean
    );
    if (!match) return null;
    const [, y, m, d, h, min, s, z] = match;
    const wall = {
      y: Number(y),
      m: Number(m),
      d: Number(d),
      h: Number(h),
      min: Number(min),
      s: Number(s)
    };
    if (z) {
      return {
        utcMs: Date.UTC(wall.y, wall.m - 1, wall.d, wall.h, wall.min, wall.s),
        isDateOnly: false,
        wall,
        tz: 'UTC'
      };
    }
    return {
      utcMs: zonedDateTimeToUtcMs(
        wall.y,
        wall.m,
        wall.d,
        wall.h,
        wall.min,
        wall.s,
        tz
      ),
      isDateOnly: false,
      wall,
      tz
    };
  };

  const parseDurationMs = (dur) => {
    const m =
      /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
        String(dur || '').trim()
      );
    if (!m) return 0;
    return (
      (((Number(m[1] || 0) * 7 + Number(m[2] || 0)) * 24 + Number(m[3] || 0)) *
        60 +
        Number(m[4] || 0)) *
        60_000 +
      Number(m[5] || 0) * 1000
    );
  };

  const parseRule = (rruleStr) => {
    const out = {};
    for (const part of String(rruleStr || '').split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) out[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
    }
    return out;
  };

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
        const status = props
          .find((p) => p.name === 'STATUS')
          ?.value?.trim()
          .toUpperCase();
        const transp = props
          .find((p) => p.name === 'TRANSPARENT' || p.name === 'TRANSP')
          ?.value?.trim()
          .toUpperCase();
        const dtStartProp = props.find((p) => p.name === 'DTSTART');
        if (status !== 'CANCELLED' && transp !== 'TRANSPARENT' && dtStartProp) {
          const startInfo = parseTs(
            dtStartProp.value,
            dtStartProp.params,
            fallbackTz
          );
          if (startInfo) {
            const dtEndProp = props.find((p) => p.name === 'DTEND');
            const durationProp = props.find((p) => p.name === 'DURATION');
            let durationMs = 0;
            if (dtEndProp) {
              const endInfo = parseTs(
                dtEndProp.value,
                dtEndProp.params,
                startInfo.tz || fallbackTz
              );
              if (endInfo && endInfo.utcMs > startInfo.utcMs)
                durationMs = endInfo.utcMs - startInfo.utcMs;
            } else if (durationProp) {
              durationMs = parseDurationMs(durationProp.value);
            }
            if (durationMs <= 0)
              durationMs = startInfo.isDateOnly ? 86_400_000 : 3_600_000;

            const excluded = new Set();
            for (const p of props) {
              if (p.name === 'EXDATE') {
                for (const tok of p.value.split(',')) {
                  const parsed = parseTs(
                    tok,
                    p.params,
                    startInfo.tz || fallbackTz
                  );
                  if (parsed) excluded.add(parsed.utcMs);
                }
              }
            }

            const rruleProp = props.find((p) => p.name === 'RRULE');
            if (!rruleProp) {
              const endMs = startInfo.utcMs + durationMs;
              if (
                !excluded.has(startInfo.utcMs) &&
                endMs > rangeStartMs &&
                startInfo.utcMs < rangeEndMs
              ) {
                busy.push({ startMs: startInfo.utcMs, endMs });
              }
            } else {
              const rule = parseRule(rruleProp.value);
              const freq = rule.FREQ?.toUpperCase();
              const interval = Math.max(1, Number(rule.INTERVAL || 1));
              const maxCount = rule.COUNT ? Number(rule.COUNT) : Infinity;
              const untilInfo = rule.UNTIL
                ? parseTs(rule.UNTIL, {}, startInfo.tz || fallbackTz)
                : null;
              const effectiveEndLimit = Math.min(
                untilInfo ? untilInfo.utcMs : rangeEndMs,
                rangeEndMs
              );
              const tz = startInfo.tz || fallbackTz;
              const { wall } = startInfo;

              if (startInfo.utcMs <= effectiveEndLimit) {
                if (freq === 'DAILY') {
                  let emitted = 0;
                  for (
                    let step = 0;
                    step < 5000 && emitted < maxCount;
                    step++
                  ) {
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
                    if (!excluded.has(occStart)) {
                      const occEnd = occStart + durationMs;
                      if (occEnd > rangeStartMs && occStart < rangeEndMs)
                        busy.push({ startMs: occStart, endMs: occEnd });
                    }
                  }
                } else if (freq === 'WEEKLY') {
                  const startDow = getZonedParts(startInfo.utcMs, tz).weekday;
                  const byDays = rule.BYDAY
                    ? [
                        ...new Set(
                          rule.BYDAY.split(',')
                            .map(
                              (tok) =>
                                BYDAY_INDEX[tok.trim().slice(-2).toUpperCase()]
                            )
                            .filter((v) => v !== undefined)
                        )
                      ].sort((a, b) => a - b)
                    : [startDow];

                  let emitted = 0;
                  outer: for (
                    let week = 0;
                    week < 1000 && emitted < maxCount;
                    week++
                  ) {
                    for (const targetDow of byDays) {
                      const dayDelta =
                        week * interval * 7 + (targetDow - startDow);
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
                      if (occStart > effectiveEndLimit) break outer;
                      emitted++;
                      if (!excluded.has(occStart)) {
                        const occEnd = occStart + durationMs;
                        if (occEnd > rangeStartMs && occStart < rangeEndMs)
                          busy.push({ startMs: occStart, endMs: occEnd });
                      }
                      if (emitted >= maxCount) break outer;
                    }
                  }
                }
              }
            }
          }
        }
      }
      inEvent = false;
      props = [];
      continue;
    }
    if (inEvent) {
      const colon = line.indexOf(':');
      if (colon > 0) {
        const { name, params } = parseParams(line.slice(0, colon));
        props.push({ name, params, value: line.slice(colon + 1) });
      }
    }
  }

  return mergeIntervals(busy);
}

function wrapVevents(events) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.flat(),
    'END:VCALENDAR'
  ].join('\r\n');
}

test('parseIcsBusyWindows matches brute-force reference across DST spring-forward and fall-back', () => {
  const ics = wrapVevents([
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240601T090000',
      'DTEND;TZID=America/Toronto:20240601T100000',
      'RRULE:FREQ=DAILY',
      'SUMMARY:Daily morning practice across DST',
      'END:VEVENT'
    ],
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240603T183000',
      'DTEND;TZID=America/Toronto:20240603T200000',
      'RRULE:FREQ=WEEKLY;BYDAY=SU,WE,FR',
      'SUMMARY:Weekly evening practice across DST',
      'END:VEVENT'
    ]
  ]);

  // Spring-forward in America/Toronto: Sunday 2026-03-08
  const springStart = Date.UTC(2026, 2, 5, 0, 0, 0);
  const springEnd = Date.UTC(2026, 2, 12, 0, 0, 0);
  const springActual = parseIcsBusyWindows(
    ics,
    springStart,
    springEnd,
    'America/Toronto'
  );
  const springExpected = parseIcsBusyWindowsBruteForce(
    ics,
    springStart,
    springEnd,
    'America/Toronto'
  );
  assert.deepEqual(springActual, springExpected);
  assert.ok(springActual.length >= 9);

  // Fall-back in America/Toronto: Sunday 2026-11-01
  const fallStart = Date.UTC(2026, 9, 29, 0, 0, 0);
  const fallEnd = Date.UTC(2026, 10, 5, 0, 0, 0);
  const fallActual = parseIcsBusyWindows(
    ics,
    fallStart,
    fallEnd,
    'America/Toronto'
  );
  const fallExpected = parseIcsBusyWindowsBruteForce(
    ics,
    fallStart,
    fallEnd,
    'America/Toronto'
  );
  assert.deepEqual(fallActual, fallExpected);
  assert.ok(fallActual.length >= 9);
});

test('parseIcsBusyWindows matches brute-force reference for exact COUNT boundaries, INTERVAL > 1, and unsorted BYDAY', () => {
  // 2024-06-05 is a Wednesday (dow=3). BYDAY=FR,MO,WE,MO has MO (1 < 3) skipped in week 0,
  // so week0Count = 2 (WE, FR), then 3 per subsequent week.
  // With INTERVAL=2 over 50 weeks (~100 weeks elapsed -> 2026-05), exact COUNT hits right inside the window.
  const ics = wrapVevents([
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240605T100000',
      'DTEND;TZID=America/Toronto:20240605T110000',
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO,WE,MO;COUNT=150',
      'SUMMARY:Biweekly unsorted BYDAY with exact COUNT inside window',
      'END:VEVENT'
    ],
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240601T130000',
      'DTEND;TZID=America/Toronto:20240601T140000',
      'RRULE:FREQ=DAILY;INTERVAL=3;COUNT=235',
      'SUMMARY:Every-3-days DAILY with exact COUNT inside window',
      'END:VEVENT'
    ],
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240605T150000',
      'DTEND;TZID=America/Toronto:20240605T160000',
      'RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=10',
      'SUMMARY:Exhausted WEEKLY COUNT well before window',
      'END:VEVENT'
    ]
  ]);

  const rangeStart = Date.UTC(2026, 3, 25, 0, 0, 0);
  const rangeEnd = Date.UTC(2026, 4, 25, 0, 0, 0);
  const actual = parseIcsBusyWindows(
    ics,
    rangeStart,
    rangeEnd,
    'America/Toronto'
  );
  const expected = parseIcsBusyWindowsBruteForce(
    ics,
    rangeStart,
    rangeEnd,
    'America/Toronto'
  );
  assert.deepEqual(actual, expected);
  assert.ok(actual.length > 0);
});

test('parseIcsBusyWindows matches brute-force reference for UNTIL, EXDATE, multi-day events spanning rangeStartMs, and invalid TZID', () => {
  const ics = wrapVevents([
    // UNTIL before rangeStartMs (early exit)
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240101T080000',
      'DTEND;TZID=America/Toronto:20240101T090000',
      'RRULE:FREQ=DAILY;UNTIL=20250601T000000Z',
      'END:VEVENT'
    ],
    // UNTIL inside window + comma-separated EXDATE
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240901T110000',
      'DTEND;TZID=America/Toronto:20240901T120000',
      'RRULE:FREQ=DAILY;UNTIL=20260706T235959Z',
      'EXDATE;TZID=America/Toronto:20260702T110000,20260704T110000',
      'END:VEVENT'
    ],
    // Multi-day (72h) WEEKLY event whose occurrence starts 2 days before rangeStartMs and spans into rangeStartMs
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240701T090000',
      'DURATION:P3D',
      'RRULE:FREQ=WEEKLY;INTERVAL=1',
      'END:VEVENT'
    ],
    // Multi-day (72h) DAILY event whose UNTIL is before rangeStartMs, yet occEnd > rangeStartMs
    [
      'BEGIN:VEVENT',
      'DTSTART:20240701T000000Z',
      'DURATION:P3D',
      'RRULE:FREQ=DAILY;INTERVAL=14;UNTIL=20260630T120000Z',
      'END:VEVENT'
    ],
    // Invalid TZID should fall back to fallbackTz cleanly
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=Not/A_Real_Zone:20240801T150000',
      'DTEND;TZID=Not/A_Real_Zone:20240801T160000',
      'RRULE:FREQ=WEEKLY;BYDAY=TH,SA',
      'END:VEVENT'
    ],
    // Empty/invalid BYDAY tokens should produce zero occurrences without throwing
    [
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/Toronto:20240801T170000',
      'DTEND;TZID=America/Toronto:20240801T180000',
      'RRULE:FREQ=WEEKLY;BYDAY=XX,YY',
      'END:VEVENT'
    ]
  ]);

  // 2026-07-01 is a Wednesday; Monday 2026-06-29 + 3 days spans into 2026-07-01..2026-07-02
  const rangeStart = Date.UTC(2026, 6, 1, 0, 0, 0);
  const rangeEnd = Date.UTC(2026, 6, 10, 0, 0, 0);
  const actual = parseIcsBusyWindows(
    ics,
    rangeStart,
    rangeEnd,
    'America/Toronto'
  );
  const expected = parseIcsBusyWindowsBruteForce(
    ics,
    rangeStart,
    rangeEnd,
    'America/Toronto'
  );
  assert.deepEqual(actual, expected);
  // Confirm an interval starting before rangeStartMs was retained (multi-day overlap)
  assert.ok(actual.some((w) => w.startMs < rangeStart && w.endMs > rangeStart));
});

test('isValidTimeZone caches repeated valid/invalid inputs, uses dtfCache fast-path, and enforces 256-entry cap', () => {
  const OriginalDTF = Intl.DateTimeFormat;
  let dtfConstructCount = 0;

  Intl.DateTimeFormat = new Proxy(OriginalDTF, {
    construct(target, args, newTarget) {
      dtfConstructCount++;
      return Reflect.construct(target, args, newTarget);
    }
  });

  try {
    // 1. Invalid types, empty string, and strings > 64 chars return false without allocating Intl.DateTimeFormat
    dtfConstructCount = 0;
    assert.equal(isValidTimeZone(null), false);
    assert.equal(isValidTimeZone(undefined), false);
    assert.equal(isValidTimeZone(42), false);
    assert.equal(isValidTimeZone({}), false);
    assert.equal(isValidTimeZone(''), false);
    assert.equal(isValidTimeZone('A'.repeat(65)), false);
    assert.equal(dtfConstructCount, 0);

    // 2. Repeated valid timezone allocates only once
    dtfConstructCount = 0;
    assert.equal(isValidTimeZone('Asia/Tokyo'), true);
    assert.equal(dtfConstructCount, 1);
    for (let i = 0; i < 20; i++) {
      assert.equal(isValidTimeZone('Asia/Tokyo'), true);
    }
    assert.equal(dtfConstructCount, 1);

    // 3. dtfCache fast-path: timezone populated via getZonedParts returns true with 0 extra allocations
    getZonedParts(Date.UTC(2026, 5, 1), 'Pacific/Auckland');
    dtfConstructCount = 0;
    assert.equal(isValidTimeZone('Pacific/Auckland'), true);
    assert.equal(dtfConstructCount, 0);

    // 4. Repeated invalid timezone allocates only once
    const probeInvalid = 'Invalid/Cache_Probe_Zone';
    dtfConstructCount = 0;
    assert.equal(isValidTimeZone(probeInvalid), false);
    assert.equal(dtfConstructCount, 1);
    for (let i = 0; i < 20; i++) {
      assert.equal(isValidTimeZone(probeInvalid), false);
    }
    assert.equal(dtfConstructCount, 1);

    // 5. Inserting 256 additional distinct entries evicts the oldest entry (probeInvalid), proving 256-entry cap
    dtfConstructCount = 0;
    for (let i = 0; i < 256; i++) {
      assert.equal(isValidTimeZone(`Invalid/Evict_Fill_${i}`), false);
    }
    assert.equal(dtfConstructCount, 256);

    // Most recent entry is still cached (0 allocations)
    dtfConstructCount = 0;
    assert.equal(isValidTimeZone('Invalid/Evict_Fill_255'), false);
    assert.equal(dtfConstructCount, 0);

    // probeInvalid was evicted, so calling it again must re-validate (1 allocation)
    dtfConstructCount = 0;
    assert.equal(isValidTimeZone(probeInvalid), false);
    assert.equal(dtfConstructCount, 1);
  } finally {
    Intl.DateTimeFormat = OriginalDTF;
  }
});
