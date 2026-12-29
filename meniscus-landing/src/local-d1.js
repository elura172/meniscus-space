import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Lightweight Cloudflare D1-compatible adapter backed by Node 22 built-in node:sqlite.
 * Used by server.mjs and automated tests so local dev shares 100% of Worker SQL & API logic.
 */
export function createLocalD1(dbPath, migrationSqlPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  if (migrationSqlPath) {
    const schema = readFileSync(migrationSqlPath, 'utf-8');
    sqlite.exec(schema);
    try {
      sqlite.exec(`ALTER TABLE inquiries ADD COLUMN inquiry_token_hash TEXT;`);
    } catch {
      // Column already exists
    }
    try {
      sqlite.exec(`ALTER TABLE bookings ADD COLUMN reminder_24h_sent_at TEXT;`);
    } catch {
      // Column already exists
    }
    try {
      sqlite.exec(`ALTER TABLE bookings ADD COLUMN reminder_1h_sent_at TEXT;`);
    } catch {
      // Column already exists
    }
    try {
      sqlite.exec(`
        CREATE INDEX IF NOT EXISTS idx_bookings_reminders
          ON bookings (status, start_utc, reminder_24h_sent_at, reminder_1h_sent_at);
        CREATE INDEX IF NOT EXISTS idx_matrix_messages_pinned
          ON matrix_messages (thread_id, created_at DESC)
          WHERE is_pinned = 1 OR msg_type = 'prescription';
        CREATE TABLE IF NOT EXISTS rate_limits (
          bucket_key TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          count INTEGER NOT NULL
        );
      `);
    } catch {
      // Already initialized
    }
  }

  function normalizePositionalSql(sql, boundValues) {
    const expanded = [];
    const rewritten = sql.replace(/\?(\d+)/g, (_, numStr) => {
      const idx = Number(numStr) - 1;
      expanded.push(boundValues[idx] === undefined ? null : boundValues[idx]);
      return '?';
    });
    if (expanded.length > 0) {
      return { sql: rewritten, params: expanded };
    }
    return {
      sql,
      params: boundValues.map(v => (v === undefined ? null : v))
    };
  }

  return {
    prepare(rawSql) {
      let bound = [];
      const statementApi = {
        bind(...values) {
          bound = values;
          return statementApi;
        },
        async first(colName) {
          const { sql, params } = normalizePositionalSql(rawSql, bound);
          const row = sqlite.prepare(sql).get(...params) ?? null;
          if (!row) return null;
          return colName ? (row[colName] ?? null) : row;
        },
        async all() {
          const { sql, params } = normalizePositionalSql(rawSql, bound);
          const results = sqlite.prepare(sql).all(...params);
          return { success: true, results, meta: {} };
        },
        async run() {
          const { sql, params } = normalizePositionalSql(rawSql, bound);
          const res = sqlite.prepare(sql).run(...params);
          return {
            success: true,
            meta: {
              changes: Number(res.changes ?? 0),
              last_row_id: Number(res.lastInsertRowid ?? 0)
            }
          };
        }
      };
      return statementApi;
    },
    async batch(statements) {
      const out = [];
      for (const st of statements) {
        out.push(await st.run());
      }
      return out;
    },
    close() {
      sqlite.close();
    }
  };
}
