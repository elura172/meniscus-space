import { sendBookingReminderEmail } from './email.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

export const REMINDER_STAGES = [
  {
    stage: '24h',
    column: 'reminder_24h_sent_at',
    minLeadMs: 24 * HOUR_MS,
    maxLeadMs: 26 * HOUR_MS
  },
  {
    stage: '1h',
    column: 'reminder_1h_sent_at',
    minLeadMs: 45 * MINUTE_MS,
    maxLeadMs: 75 * MINUTE_MS
  }
];

/**
 * Query confirmed bookings entering the 24-hour (24–26h) or 1-hour (45–75m)
 * pre-session windows, atomically claim each reminder row in D1 before dispatch,
 * and send client-only reminder emails.
 */
export async function processScheduledReminders(env, { nowMs = Date.now() } = {}) {
  const db = env?.DB;
  const summary = {
    processed: 0,
    sent24h: 0,
    sent1h: 0,
    skipped: 0,
    errors: 0
  };

  if (!db) {
    return summary;
  }

  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const claimTimestamp = new Date(effectiveNowMs).toISOString();
  const siteOrigin = String(env?.PUBLIC_SITE_URL || 'https://air.meniscus.space').trim();

  for (const config of REMINDER_STAGES) {
    const windowStartIso = new Date(effectiveNowMs + config.minLeadMs).toISOString();
    const windowEndIso = new Date(effectiveNowMs + config.maxLeadMs).toISOString();

    const queryResult = await db
      .prepare(
        `SELECT *
         FROM bookings
         WHERE status = 'confirmed'
           AND ${config.column} IS NULL
           AND start_utc >= ?1
           AND start_utc <= ?2
         ORDER BY start_utc ASC`
      )
      .bind(windowStartIso, windowEndIso)
      .all();

    const rows = Array.isArray(queryResult?.results) ? queryResult.results : [];

    for (const booking of rows) {
      summary.processed += 1;

      const claimRes = await db
        .prepare(
          `UPDATE bookings
           SET ${config.column} = ?1,
               updated_at = ?1
           WHERE id = ?2
             AND status = 'confirmed'
             AND start_utc = ?3
             AND ${config.column} IS NULL`
        )
        .bind(claimTimestamp, booking.id, booking.start_utc)
        .run();

      const claimed = Number(claimRes?.meta?.changes ?? claimRes?.changes ?? 0) === 1;
      if (!claimed) {
        summary.skipped += 1;
        continue;
      }

      try {
        const outcome = await sendBookingReminderEmail({
          env,
          booking,
          stage: config.stage,
          siteOrigin
        });
        if (outcome?.skipped) {
          summary.skipped += 1;
          continue;
        }
        if (config.stage === '24h') {
          summary.sent24h += 1;
        } else {
          summary.sent1h += 1;
        }
      } catch (err) {
        summary.errors += 1;
        // Release claim on transient transport failure so the next cron tick can retry
        try {
          await db
            .prepare(
              `UPDATE bookings
               SET ${config.column} = NULL
               WHERE id = ?1 AND ${config.column} = ?2`
            )
            .bind(booking.id, claimTimestamp)
            .run();
        } catch {
          // Best-effort release
        }
        console.error(
          JSON.stringify({
            event: 'scheduled_reminder_failed',
            stage: config.stage,
            bookingId: booking.id,
            message: err instanceof Error ? err.message : String(err)
          })
        );
      }
    }
  }

  return summary;
}
