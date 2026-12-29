import { PRACTICE_CONFIG, getSessionPrep } from '../practice.config.js';
import { sha256Hex, generateSecureToken } from './crypto.js';
import { sendThreadReplyNotification } from './email.js';

const CLIENT_REPLY_NOTIFY_COOLDOWN_MS = 60_000;

function canNotifyClientReply(thread, nowMs = Date.now()) {
  if (!thread || thread.channel_type === 'sanctuary') return false;
  if (!String(thread.participant_email || '').trim()) return false;
  if (!thread.client_last_notified_at) return true;
  const lastMs = Date.parse(thread.client_last_notified_at);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= CLIENT_REPLY_NOTIFY_COOLDOWN_MS;
}

let schemaEnsured = false;

/**
 * Lazily ensure Matrix UI Wrapper & Schedule Override tables exist in D1 / local SQLite.
 */
export async function ensureMatrixTables(db) {
  if (!db || schemaEnsured) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS matrix_threads (
          id TEXT PRIMARY KEY,
          channel_type TEXT NOT NULL CHECK (channel_type IN ('booking', 'inquiry', 'sanctuary')),
          context_id TEXT NOT NULL UNIQUE,
          token_hash TEXT,
          title TEXT NOT NULL DEFAULT '',
          participant_name TEXT NOT NULL DEFAULT '',
          participant_email TEXT NOT NULL DEFAULT '',
          client_matrix_id TEXT NOT NULL DEFAULT '',
          matrix_room_id TEXT NOT NULL DEFAULT '',
          matrix_root_event_id TEXT NOT NULL DEFAULT '',
          dedicated_matrix_room_id TEXT NOT NULL DEFAULT '',
          live_room_slug TEXT NOT NULL DEFAULT '',
          diagnosis_json TEXT NOT NULL DEFAULT '',
          last_synced_at TEXT,
          client_last_read_at TEXT,
          client_last_notified_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`
      )
      .run();

    try {
      await db.prepare(`ALTER TABLE matrix_threads ADD COLUMN client_last_read_at TEXT`).run();
    } catch {
      // Column already exists
    }
    try {
      await db.prepare(`ALTER TABLE matrix_threads ADD COLUMN client_last_notified_at TEXT`).run();
    } catch {
      // Column already exists
    }

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS matrix_messages (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          matrix_event_id TEXT UNIQUE,
          sender_role TEXT NOT NULL CHECK (sender_role IN ('practitioner', 'client', 'member', 'system')),
          sender_name TEXT NOT NULL DEFAULT '',
          sender_matrix_id TEXT NOT NULL DEFAULT '',
          msg_type TEXT NOT NULL CHECK (msg_type IN ('text', 'prescription', 'audio', 'announcement', 'diagnosis')),
          rx_category TEXT NOT NULL DEFAULT '',
          rx_title TEXT NOT NULL DEFAULT '',
          body TEXT NOT NULL DEFAULT '',
          media_url TEXT NOT NULL DEFAULT '',
          media_mime TEXT NOT NULL DEFAULT '',
          media_duration_ms INTEGER NOT NULL DEFAULT 0,
          is_pinned INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS schedule_overrides (
          date_ymd TEXT PRIMARY KEY,
          is_blocked INTEGER NOT NULL DEFAULT 1,
          reason TEXT NOT NULL DEFAULT '',
          source_event_id TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL
        )`
      )
      .run();

    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_matrix_messages_pinned
         ON matrix_messages (thread_id, created_at DESC)
         WHERE is_pinned = 1 OR msg_type = 'prescription'`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS rate_limits (
          bucket_key TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          count INTEGER NOT NULL
        )`
      )
      .run();

    schemaEnsured = true;
  } catch (err) {
    console.warn('ensureMatrixTables warning:', err?.message || String(err));
  }
}

export function getMatrixConfig(env) {
  const homeserver = String(env?.MATRIX_HOMESERVER || 'https://matrix.org')
    .trim()
    .replace(/\/+$/, '');
  const accessToken = String(env?.MATRIX_ACCESS_TOKEN || '')
    .split(',')[0]
    .trim();
  const controlRoomId = String(
    env?.MATRIX_CONTROL_ROOM_ID || env?.MATRIX_ROOM_ID || '!mUghMyBJNAOyYiPINc:matrix.org'
  ).trim();
  const explicitSanctuaryRoomId = String(env?.MATRIX_SANCTUARY_ROOM_ID || '').trim();
  const sanctuaryRoomId =
    explicitSanctuaryRoomId && explicitSanctuaryRoomId !== controlRoomId
      ? explicitSanctuaryRoomId
      : '';
  const practitionerUserId = String(env?.MATRIX_PRACTITIONER_USER_ID || '').trim();
  const botUserId = String(env?.MATRIX_USER_ID || '')
    .split(',')[0]
    .trim();
  const liveCallBaseUrl = String(env?.MATRIX_CALL_BASE_URL || 'https://meet.jit.si').trim().replace(/\/+$/, '');
  const sanctuaryPasscode = String(env?.SANCTUARY_PASSCODE || '').trim();

  return {
    homeserver,
    accessToken,
    controlRoomId,
    sanctuaryRoomId,
    practitionerUserId,
    botUserId,
    liveCallBaseUrl,
    sanctuaryPasscode,
    isLive: Boolean(accessToken && controlRoomId)
  };
}

/**
 * Call the Matrix Client-Server HTTP API.
 */
async function callMatrixApi(cfg, method, endpoint, body = null) {
  if (!cfg.isLive) return null;
  const url = `${cfg.homeserver}${endpoint}`;
  const headers = {
    Authorization: `Bearer ${cfg.accessToken}`,
    Accept: 'application/json'
  };
  const init = { method, headers };
  if (body !== null) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Matrix API ${method} ${endpoint} failed (${res.status}): ${errText.slice(0, 220)}`);
  }
  return res.json();
}

const RX_CATEGORY_META = {
  ngakso: { key: 'ngakso', label: 'Vocal Resonance Notes (Ngakso)', element: 'space', seed: 'E · YAM · RAM · BAM · LAM' },
  nejang: { key: 'nejang', label: 'Breath & Joint Clearing (Né-Jang · Bumpachen)', element: 'wind', seed: 'Twenty-Four Movements & Vessel Breath' },
  horme:  { key: 'horme',  label: 'Warm Herbal Compress Care (Hor-mé)', element: 'fire', seed: 'Warm Spiced Oil & Nervous-System Grounding' },
  lha:    { key: 'lha',    label: 'Monthly Cycle Focus (La)', element: 'water', seed: '30-Day Rhythm & Restorative Pacing' },
  diet:   { key: 'diet',   label: 'Seasonal Warmth & Daily Rhythm', element: 'earth', seed: 'Digestive Warmth (Mé-Drod) & Rest' }
};

/**
 * Parse a practitioner message from Element for !rx prescriptions, #ngakso/#nejang/#horme/#lha/#diet tags,
 * or !broadcast / !announce notices.
 */
export function parsePractitionerElementMessage(rawBody = '') {
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) return null;

  // 1. Calendar control commands: !block YYYY-MM-DD [reason] / !unblock YYYY-MM-DD
  const blockMatch = /^!block\s+(\d{4}-\d{2}-\d{2})(?:\s+(.+))?$/i.exec(trimmed);
  if (blockMatch) {
    return {
      command: 'block',
      dateYmd: blockMatch[1],
      reason: (blockMatch[2] || 'Blocked via Element').trim()
    };
  }
  const unblockMatch = /^!unblock\s+(\d{4}-\d{2}-\d{2})$/i.exec(trimmed);
  if (unblockMatch) {
    return {
      command: 'unblock',
      dateYmd: unblockMatch[1]
    };
  }

  // 2. Sanctuary Broadcast command: !broadcast ... or !announce ...
  const broadcastMatch = /^!(?:broadcast|announce)\s+([\s\S]+)$/i.exec(trimmed);
  if (broadcastMatch) {
    return {
      command: 'broadcast',
      msgType: 'announcement',
      rxCategory: 'nejang',
      rxTitle: 'Sanctuary Practice Notice',
      body: broadcastMatch[1].trim(),
      isPinned: 1
    };
  }

  // 3. Pinned Sowa Rigpa Prescription Plate: !rx [#category] ... or message tagged with #ngakso/#nejang/#horme/#lha/#diet
  const startsWithRx = /^!rx\b/i.test(trimmed);
  const tagMatch = /#(ngakso|nejang|horme|lha|diet)\b/i.exec(trimmed);
  if (startsWithRx || tagMatch) {
    const catKey = (tagMatch ? tagMatch[1] : 'ngakso').toLowerCase();
    const meta = RX_CATEGORY_META[catKey] || RX_CATEGORY_META.ngakso;
    const cleanBody = trimmed
      .replace(/^!rx\s*/i, '')
      .replace(/#(ngakso|nejang|horme|lha|diet)\b\s*/gi, '')
      .trim();
    return {
      command: null,
      msgType: 'prescription',
      rxCategory: meta.key,
      rxTitle: meta.label,
      body: cleanBody || trimmed,
      isPinned: 1
    };
  }

  return {
    command: null,
    msgType: 'text',
    rxCategory: '',
    rxTitle: '',
    body: trimmed,
    isPinned: 0
  };
}

/**
 * Build the inline live WebRTC / MatrixRTC room URLs for a thread.
 */
export function buildLiveSanctuaryLinks(thread, env) {
  const cfg = getMatrixConfig(env);
  const slug = thread?.live_room_slug || `meniscus-sanctuary-${thread?.id?.slice(0, 10) || 'circle'}`;
  const videoEmbedUrl = `${cfg.liveCallBaseUrl}/${encodeURIComponent(slug)}#config.prejoinPageEnabled=false&config.startWithVideoMuted=false&config.disableDeepLinking=true`;
  const audioMantraEmbedUrl = `${cfg.liveCallBaseUrl}/${encodeURIComponent(slug)}#config.prejoinPageEnabled=false&config.startWithVideoMuted=true&config.startAudioOnly=true&config.disableDeepLinking=true`;
  const directRoomUrl = `${cfg.liveCallBaseUrl}/${encodeURIComponent(slug)}`;
  const elementRoomUrl = thread?.dedicated_matrix_room_id
    ? `https://app.element.io/#/room/${encodeURIComponent(thread.dedicated_matrix_room_id)}`
    : cfg.sanctuaryRoomId
    ? `https://app.element.io/#/room/${encodeURIComponent(cfg.sanctuaryRoomId)}`
    : 'https://app.element.io';

  return {
    slug,
    videoEmbedUrl,
    audioMantraEmbedUrl,
    directRoomUrl,
    elementRoomUrl
  };
}

/**
 * Serialize a message row for the frontend Meniscus UI wrapper.
 */
function serializeMatrixMessage(row, clientLastReadAt = null, trackUnread = false) {
  let mediaUrl = row.media_url || '';
  if (mediaUrl.startsWith('mxc://')) {
    mediaUrl = `/api/matrix/media?mxc=${encodeURIComponent(mediaUrl)}`;
  }
  const catMeta = RX_CATEGORY_META[row.rx_category] || null;
  const isUnread =
    trackUnread &&
    row.sender_role === 'practitioner' &&
    (!clientLastReadAt || String(row.created_at || '') > String(clientLastReadAt));
  return {
    id: row.id,
    threadId: row.thread_id,
    matrixEventId: row.matrix_event_id || null,
    senderRole: row.sender_role,
    senderName: row.sender_name,
    senderMatrixId: row.sender_matrix_id || null,
    msgType: row.msg_type,
    rxCategory: row.rx_category || null,
    rxTitle: row.rx_title || (catMeta ? catMeta.label : null),
    rxSeed: catMeta ? catMeta.seed : null,
    rxElement: catMeta ? catMeta.element : null,
    body: row.body,
    mediaUrl: mediaUrl || null,
    mediaMime: row.media_mime || null,
    mediaDurationMs: Number(row.media_duration_ms || 0),
    isPinned: Boolean(row.is_pinned),
    isUnread,
    createdAt: row.created_at
  };
}

/**
 * Ensure the shared Specimen 05 / 04 Sanctuary thread ('nejang-sanctuary') exists and is seeded with initial transmissions.
 */
export async function ensureSanctuaryThread(db, env) {
  await ensureMatrixTables(db);
  const cfg = getMatrixConfig(env);
  let thread = await db
    .prepare(`SELECT * FROM matrix_threads WHERE channel_type = 'sanctuary' AND context_id = 'nejang-sanctuary'`)
    .first();

  if (!thread) {
    const nowIso = new Date().toISOString();
    const threadId = 'thr_nejang_sanctuary';
    const liveSlug = 'meniscus-nejang-bumpachen-sanctuary';
    await db
      .prepare(
        `INSERT INTO matrix_threads (
          id, channel_type, context_id, token_hash, title,
          participant_name, participant_email, client_matrix_id,
          matrix_room_id, matrix_root_event_id, dedicated_matrix_room_id,
          live_room_slug, diagnosis_json, last_synced_at, created_at, updated_at
        ) VALUES (?1, 'sanctuary', 'nejang-sanctuary', NULL, ?2, 'Meniscus Practice', '', '', ?3, '', '', ?4, '', ?5, ?5, ?5)`
      )
      .bind(
        threadId,
        'Matrix Né-Jang & Bumpachen Sanctuary',
        cfg.sanctuaryRoomId,
        liveSlug,
        nowIso
      )
      .run();

    // Seed initial pinned Sowa Rigpa practice prescription & harmonic audio transmission
    const seedTime1 = new Date(Date.now() - 3600_000 * 4).toISOString();
    const seedTime2 = new Date(Date.now() - 3600_000 * 2).toISOString();
    const seedTime3 = new Date(Date.now() - 1800_000).toISOString();

    await db
      .prepare(
        `INSERT OR IGNORE INTO matrix_messages (
          id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
          msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
        ) VALUES
        (?1, ?2, 'seed_evt_nejang_rx', 'practitioner', 'Meniscus Practice', ?3,
         'prescription', 'nejang', 'Daily Midday Practice Prescription · 13:00 EST',
         'Begin with Ninefold Stale-Wind Clearing (Loong Ro Gu Truk Sel Wa), then hold the soft lower-belly Bumpa Vase Breath through Abodes 01 (Ears/Kidneys), 06 (Crown Spitsug Wind-Gate), 12 (Heart Chest Circle), and 16 (Bird Shaking Water).',
         '', '', 0, 1, ?4),
        (?5, ?2, 'seed_evt_ngakso_audio', 'practitioner', 'Meniscus Practice', ?3,
         'audio', 'ngakso', 'Ngakso Five-Element Seed Syllable & Singing Bowl Reference (107 Hz · 214 Hz)',
         'Acoustic reference chime for settling life-sustaining wind (sog-dzin rlung) before entering the Twenty-Four Abodes: E (Space) · YAM (Wind) · RAM (Fire) · BAM (Water) · LAM (Earth).',
         '/api/matrix/demo-audio.wav', 'audio/wav', 4000, 1, ?6),
        (?7, ?2, 'seed_evt_welcome', 'practitioner', 'Meniscus Practice', ?3,
         'announcement', 'nejang', 'Midday Matrix Sanctuary Circle',
         'Seal your Nature Codex Name above to check in with the circle, listen to pinned Ngakso audio drops, or unfold the live 1:00 PM audio/video stage directly inside this page.',
         '', '', 0, 0, ?8)`
      )
      .bind(
        'msg_seed_nejang_rx',
        threadId,
        cfg.practitionerUserId || '@meniscus:matrix.org',
        seedTime1,
        'msg_seed_ngakso_audio',
        seedTime2,
        'msg_seed_welcome',
        seedTime3
      )
      .run();

    thread = await db
      .prepare(`SELECT * FROM matrix_threads WHERE id = ?1`)
      .bind(threadId)
      .first();
  } else if (cfg.sanctuaryRoomId && thread.matrix_room_id !== cfg.sanctuaryRoomId) {
    await db
      .prepare(`UPDATE matrix_threads SET matrix_room_id = ?1, updated_at = ?2 WHERE id = ?3`)
      .bind(cfg.sanctuaryRoomId, new Date().toISOString(), thread.id)
      .run();
    thread.matrix_room_id = cfg.sanctuaryRoomId;
  }

  return thread;
}

/**
 * Create or retrieve the 1:1 Private Client Sanctuary thread for a confirmed booking.
 * Also posts the booking + natal Tibetan Astrological Diagnosis card to Element!
 */
export async function ensureBookingMatrixThread({
  db,
  env,
  booking,
  rawManageToken = null,
  diagnosisSummary = null
}) {
  await ensureMatrixTables(db);
  const cfg = getMatrixConfig(env);

  let thread = await db
    .prepare(`SELECT * FROM matrix_threads WHERE channel_type = 'booking' AND context_id = ?1`)
    .bind(booking.id)
    .first();

  if (thread) return thread;

  const nowIso = new Date().toISOString();
  const threadId = `thr_bk_${booking.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20)}`;
  const liveSlug = `meniscus-${booking.reference_code.toLowerCase()}-${booking.id.slice(0, 8)}`;
  const tokenHash = booking.manage_token_hash || (rawManageToken ? await sha256Hex(rawManageToken) : '');
  const diagJson = diagnosisSummary ? JSON.stringify(diagnosisSummary) : '';

  let rootEventId = '';
  if (cfg.isLive) {
    try {
      const startFmt = new Date(booking.start_utc).toLocaleString('en-CA', {
        timeZone: PRACTICE_CONFIG.timezone,
        dateStyle: 'medium',
        timeStyle: 'short'
      });
      const diagLine = diagnosisSummary
        ? `\n🜁 Natal Diagnosis: ${diagnosisSummary.birthYear} ${diagnosisSummary.yearSign} · Mewa ${diagnosisSummary.natalMewa} (${diagnosisSummary.transitLabel})`
        : '';
      const plainBody =
        `[Meniscus Booking · ${booking.reference_code}]\n` +
        `Session: ${booking.session_title} (${booking.mode === 'online' ? 'Online Sanctuary' : 'In-Person Sanctuary'})\n` +
        `Time: ${startFmt} (${PRACTICE_CONFIG.timezone})\n` +
        `Client: ${booking.client_name} <${booking.client_email}>${booking.client_phone ? ` · ${booking.client_phone}` : ''}\n` +
        `Intention: ${booking.intake_intention}` +
        (booking.intake_care_notes ? `\nCare Notes: ${booking.intake_care_notes}` : '') +
        diagLine +
        `\n\n↳ Reply in this Matrix thread with messages, voice notes, or "!rx #ngakso ..." to publish directly to ${booking.client_name}’s Meniscus Sanctuary portal.`;

      const sent = await callMatrixApi(
        cfg,
        'PUT',
        `/_matrix/client/v3/rooms/${encodeURIComponent(cfg.controlRoomId)}/send/m.room.message/${encodeURIComponent(crypto.randomUUID())}`,
        {
          msgtype: 'm.text',
          body: plainBody
        }
      );
      if (sent?.event_id) {
        rootEventId = String(sent.event_id);
      }
    } catch (err) {
      console.warn('Matrix booking root post warning:', err?.message || String(err));
    }
  }

  await db
    .prepare(
      `INSERT INTO matrix_threads (
        id, channel_type, context_id, token_hash, title,
        participant_name, participant_email, client_matrix_id,
        matrix_room_id, matrix_root_event_id, dedicated_matrix_room_id,
        live_room_slug, diagnosis_json, last_synced_at, created_at, updated_at
      ) VALUES (?1, 'booking', ?2, ?3, ?4, ?5, ?6, '', ?7, ?8, '', ?9, ?10, ?11, ?11, ?11)`
    )
    .bind(
      threadId,
      booking.id,
      tokenHash,
      `${booking.session_title} · ${booking.reference_code}`,
      booking.client_name,
      booking.client_email,
      cfg.controlRoomId,
      rootEventId,
      liveSlug,
      diagJson,
      nowIso
    )
    .run();

  // Seed initial welcome & preparation prescription inside the client's 1:1 Sanctuary thread
  const prep = getSessionPrep(booking.session_id);

  await db
    .prepare(
      `INSERT INTO matrix_messages (
        id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
        msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
      ) VALUES
      (?1, ?2, ?3, 'practitioner', 'Meniscus Practice', ?4,
       'prescription', ?5, ?6, ?7, '', '', 0, 1, ?8),
      (?9, ?2, ?10, 'client', ?11, '',
       'text', '', '', ?12, '', '', 0, 0, ?8)`
    )
    .bind(
      crypto.randomUUID(),
      threadId,
      `seed_rx_${booking.id}`,
      cfg.practitionerUserId || '@meniscus:matrix.org',
      prep.cat,
      prep.title,
      prep.body,
      nowIso,
      crypto.randomUUID(),
      `seed_intake_${booking.id}`,
      booking.client_name,
      `Session Intention: ${booking.intake_intention}${booking.intake_care_notes ? `\nCare Notes: ${booking.intake_care_notes}` : ''}`
    )
    .run();

  return db.prepare(`SELECT * FROM matrix_threads WHERE id = ?1`).bind(threadId).first();
}

/**
 * Create a Live Matrix Correspondence Thread when a visitor submits 02 Questions & Correspondence.
 */
export async function createInquiryMatrixThread({
  db,
  env,
  inquiryId,
  senderName,
  senderEmail,
  message
}) {
  await ensureMatrixTables(db);
  const cfg = getMatrixConfig(env);
  const rawToken = generateSecureToken(24);
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  const displaySender = senderName || (senderEmail ? senderEmail.split('@')[0] : 'Visitor');
  const threadId = `thr_inq_${inquiryId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20)}`;
  const liveSlug = `meniscus-correspondence-${inquiryId.slice(0, 8)}`;

  await db
    .prepare(`UPDATE inquiries SET inquiry_token_hash = ?1 WHERE id = ?2`)
    .bind(tokenHash, inquiryId)
    .run();

  let rootEventId = '';
  if (cfg.isLive) {
    try {
      const plainBody =
        `[Meniscus Inquiry · ${displaySender}]\n` +
        (senderEmail ? `Reply Email: ${senderEmail}\n` : '') +
        `Message: ${message}\n\n` +
        `↳ Reply in this Matrix thread in Element (text, voice note, or "!rx ...") and it will appear live inside ${displaySender}’s Meniscus correspondence drawer.`;

      const sent = await callMatrixApi(
        cfg,
        'PUT',
        `/_matrix/client/v3/rooms/${encodeURIComponent(cfg.controlRoomId)}/send/m.room.message/${encodeURIComponent(crypto.randomUUID())}`,
        {
          msgtype: 'm.text',
          body: plainBody
        }
      );
      if (sent?.event_id) {
        rootEventId = String(sent.event_id);
      }
    } catch (err) {
      console.warn('Matrix inquiry root post warning:', err?.message || String(err));
    }
  }

  await db
    .prepare(
      `INSERT INTO matrix_threads (
        id, channel_type, context_id, token_hash, title,
        participant_name, participant_email, client_matrix_id,
        matrix_room_id, matrix_root_event_id, dedicated_matrix_room_id,
        live_room_slug, diagnosis_json, last_synced_at, created_at, updated_at
      ) VALUES (?1, 'inquiry', ?2, ?3, ?4, ?5, ?6, '', ?7, ?8, '', ?9, '', ?10, ?10, ?10)`
    )
    .bind(
      threadId,
      inquiryId,
      tokenHash,
      `Correspondence · ${displaySender}`,
      displaySender,
      senderEmail || '',
      cfg.controlRoomId,
      rootEventId,
      liveSlug,
      nowIso
    )
    .run();

  await db
    .prepare(
      `INSERT INTO matrix_messages (
        id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
        msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
      ) VALUES (?1, ?2, ?3, 'client', ?4, '', 'text', '', '', ?5, '', '', 0, 0, ?6)`
    )
    .bind(
      crypto.randomUUID(),
      threadId,
      rootEventId || `local_inq_${inquiryId}`,
      displaySender,
      message,
      nowIso
    )
    .run();

  const thread = await db.prepare(`SELECT * FROM matrix_threads WHERE id = ?1`).bind(threadId).first();
  return { thread, rawToken };
}

/**
 * Build a D1 statement for a practitioner Element command (!block / !unblock / !broadcast).
 */
function buildPractitionerCommandStatement(db, parsedCmd, sourceEventId = '', sanctuaryThreadId = null) {
  const nowIso = new Date().toISOString();

  if (parsedCmd.command === 'block') {
    return {
      result: { applied: 'block', dateYmd: parsedCmd.dateYmd, reason: parsedCmd.reason },
      stmt: db
        .prepare(
          `INSERT INTO schedule_overrides (date_ymd, is_blocked, reason, source_event_id, updated_at)
           VALUES (?1, 1, ?2, ?3, ?4)
           ON CONFLICT(date_ymd) DO UPDATE SET
             is_blocked = 1,
             reason = excluded.reason,
             source_event_id = excluded.source_event_id,
             updated_at = excluded.updated_at`
        )
        .bind(parsedCmd.dateYmd, parsedCmd.reason || 'Blocked via Element', sourceEventId, nowIso)
    };
  }

  if (parsedCmd.command === 'unblock') {
    return {
      result: { applied: 'unblock', dateYmd: parsedCmd.dateYmd },
      stmt: db
        .prepare(`DELETE FROM schedule_overrides WHERE date_ymd = ?1`)
        .bind(parsedCmd.dateYmd)
    };
  }

  if (parsedCmd.command === 'broadcast' && sanctuaryThreadId) {
    const msgId = crypto.randomUUID();
    return {
      result: { applied: 'broadcast', body: parsedCmd.body },
      stmt: db
        .prepare(
          `INSERT OR IGNORE INTO matrix_messages (
            id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
            msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
          ) VALUES (?1, ?2, ?3, 'practitioner', 'Meniscus Practice', '', 'announcement', 'nejang', ?4, ?5, '', '', 0, 1, ?6)`
        )
        .bind(
          msgId,
          sanctuaryThreadId,
          sourceEventId || `cmd_${msgId}`,
          parsedCmd.rxTitle || 'Sanctuary Practice Notice',
          parsedCmd.body,
          nowIso
        )
    };
  }

  return null;
}

/**
 * Apply a practitioner Element command (!block / !unblock / !broadcast) to D1.
 */
export async function applyPractitionerCommand(db, env, parsedCmd, sourceEventId = '') {
  await ensureMatrixTables(db);
  const sanctuaryThreadId =
    parsedCmd.command === 'broadcast' ? (await ensureSanctuaryThread(db, env)).id : null;
  const built = buildPractitionerCommandStatement(db, parsedCmd, sourceEventId, sanctuaryThreadId);
  if (!built) return null;
  await built.stmt.run();
  return built.result;
}

/**
 * Build a D1 statement to ingest a single Matrix room event into a thread (skips pre-insert SELECT via INSERT OR IGNORE).
 */
export function buildMatrixEventStatements(db, cfg, thread, ev, sanctuaryThreadId = null) {
  if (!ev || ev.type !== 'm.room.message' || !ev.event_id) return [];
  const content = ev.content || {};
  const rawBody = String(content.body || '').trim();
  if (!rawBody) return [];

  // Skip web-originated messages echoed by the bridge
  if (rawBody.startsWith('[Meniscus Web]') || rawBody.startsWith('[Meniscus Booking') || rawBody.startsWith('[Meniscus Inquiry')) {
    return [];
  }

  const senderMatrixId = String(ev.sender || '');
  // Fail-closed practitioner verification: ONLY exact match to MATRIX_PRACTITIONER_USER_ID
  const isPractitioner =
    Boolean(cfg.practitionerUserId) && senderMatrixId === cfg.practitionerUserId;

  const createdIso = ev.origin_server_ts
    ? new Date(Number(ev.origin_server_ts)).toISOString()
    : new Date().toISOString();

  // Check if audio / voice message (m.audio or mxc:// audio attachment)
  if (content.msgtype === 'm.audio' || (content.url && String(content.info?.mimetype || '').startsWith('audio/'))) {
    return [
      db
        .prepare(
          `INSERT OR IGNORE INTO matrix_messages (
            id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
            msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'audio', 'ngakso', 'Ngakso Voice & Mantra Transmission', ?7, ?8, ?9, ?10, ?11, ?12)`
        )
        .bind(
          crypto.randomUUID(),
          thread.id,
          ev.event_id,
          isPractitioner ? 'practitioner' : 'client',
          isPractitioner ? PRACTICE_CONFIG.practitionerName : (thread.participant_name || senderMatrixId),
          senderMatrixId,
          rawBody,
          String(content.url || ''),
          String(content.info?.mimetype || 'audio/ogg'),
          Number(content.info?.duration || 0),
          isPractitioner ? 1 : 0,
          createdIso
        )
    ];
  }

  if (isPractitioner) {
    const parsed = parsePractitionerElementMessage(rawBody);
    if (!parsed) return [];
    if (parsed.command) {
      const built = buildPractitionerCommandStatement(db, parsed, ev.event_id, sanctuaryThreadId);
      return built ? [built.stmt] : [];
    }

    return [
      db
        .prepare(
          `INSERT OR IGNORE INTO matrix_messages (
            id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
            msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
          ) VALUES (?1, ?2, ?3, 'practitioner', ?4, ?5, ?6, ?7, ?8, ?9, '', '', 0, ?10, ?11)`
        )
        .bind(
          crypto.randomUUID(),
          thread.id,
          ev.event_id,
          PRACTICE_CONFIG.practitionerName,
          senderMatrixId,
          parsed.msgType,
          parsed.rxCategory,
          parsed.rxTitle,
          parsed.body,
          parsed.isPinned,
          createdIso
        )
    ];
  }

  // Client or Sanctuary member message from Matrix
  const senderLabel = senderMatrixId.replace(/^@/, '').split(':')[0] || 'Sanctuary Member';
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO matrix_messages (
          id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
          msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'text', '', '', ?7, '', '', 0, 0, ?8)`
      )
      .bind(
        crypto.randomUUID(),
        thread.id,
        ev.event_id,
        thread.channel_type === 'sanctuary' ? 'member' : 'client',
        thread.channel_type === 'sanctuary' ? senderLabel : (thread.participant_name || senderLabel),
        senderMatrixId,
        rawBody,
        createdIso
      )
  ];
}

let lastControlSyncMs = 0;

/**
 * Extract authorized practitioner control-room commands from a Matrix event chunk.
 */
function parseAuthorizedControlCommands(cfg, chunk) {
  if (!cfg.practitionerUserId) return [];
  const commands = [];
  for (const ev of chunk) {
    if (!ev || ev.type !== 'm.room.message' || !ev.event_id) continue;
    if (String(ev.sender || '') !== cfg.practitionerUserId) continue;
    const rawBody = String(ev.content?.body || '').trim();
    if (!rawBody.startsWith('!')) continue;
    const parsed = parsePractitionerElementMessage(rawBody);
    if (parsed?.command) {
      commands.push({ parsed, eventId: ev.event_id });
    }
  }
  return commands;
}

/**
 * Scan the Practitioner Control Room for top-level commands (!block, !unblock, !broadcast)
 * so schedule overrides and sanctuary broadcasts typed in Element take effect immediately.
 */
export async function syncControlRoomCommands(db, env, force = false) {
  const cfg = getMatrixConfig(env);
  if (!cfg.isLive || !cfg.controlRoomId || !cfg.practitionerUserId) return;
  if (!force && lastControlSyncMs && Date.now() - lastControlSyncMs < 4000) return;
  lastControlSyncMs = Date.now();

  try {
    await ensureMatrixTables(db);
    const data = await callMatrixApi(
      cfg,
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(cfg.controlRoomId)}/messages?dir=b&limit=20`
    );
    const chunk = Array.isArray(data?.chunk) ? [...data.chunk].reverse() : [];
    const commands = parseAuthorizedControlCommands(cfg, chunk);
    if (!commands.length) return;

    const needsSanctuary = commands.some(c => c.parsed.command === 'broadcast');
    const sanctuaryThreadId = needsSanctuary ? (await ensureSanctuaryThread(db, env)).id : null;
    const stmts = [];
    for (const c of commands) {
      const built = buildPractitionerCommandStatement(db, c.parsed, c.eventId, sanctuaryThreadId);
      if (built) stmts.push(built.stmt);
    }
    if (stmts.length) {
      await db.batch(stmts);
    }
  } catch (err) {
    console.warn('Control room command sync warning:', err?.message || String(err));
  }
}

/**
 * Sync recent events from Matrix homeserver into D1 (debounced to max once every 3.5 seconds per thread).
 * Runs independent Matrix fetches in parallel and commits all D1 writes in one db.batch() call.
 */
export async function syncThreadFromHomeserver(db, env, thread, force = false) {
  const cfg = getMatrixConfig(env);
  if (!cfg.isLive || !thread) return;

  const lastSyncMs = thread.last_synced_at ? Date.parse(thread.last_synced_at) : 0;
  if (!force && lastSyncMs && Date.now() - lastSyncMs < 3500) {
    return;
  }

  try {
    const targetRoomId =
      thread.dedicated_matrix_room_id ||
      (thread.channel_type === 'sanctuary' ? thread.matrix_room_id || cfg.sanctuaryRoomId : '');

    const shouldSyncControl =
      Boolean(cfg.controlRoomId && cfg.practitionerUserId) &&
      (force || !lastControlSyncMs || Date.now() - lastControlSyncMs >= 4000);
    if (shouldSyncControl) {
      lastControlSyncMs = Date.now();
    }

    const fetchControlSeparately =
      shouldSyncControl && (!targetRoomId || targetRoomId !== cfg.controlRoomId);

    const [controlData, targetRoomData, relData] = await Promise.all([
      fetchControlSeparately
        ? callMatrixApi(
            cfg,
            'GET',
            `/_matrix/client/v3/rooms/${encodeURIComponent(cfg.controlRoomId)}/messages?dir=b&limit=20`
          )
        : Promise.resolve(null),
      targetRoomId
        ? callMatrixApi(
            cfg,
            'GET',
            `/_matrix/client/v3/rooms/${encodeURIComponent(targetRoomId)}/messages?dir=b&limit=25`
          )
        : Promise.resolve(null),
      thread.matrix_room_id && thread.matrix_root_event_id
        ? callMatrixApi(
            cfg,
            'GET',
            `/_matrix/client/v1/rooms/${encodeURIComponent(thread.matrix_room_id)}/relations/${encodeURIComponent(thread.matrix_root_event_id)}/m.thread?limit=30`
          )
        : Promise.resolve(null)
    ]);

    const targetChunk = Array.isArray(targetRoomData?.chunk) ? [...targetRoomData.chunk].reverse() : [];
    const controlChunk = fetchControlSeparately
      ? (Array.isArray(controlData?.chunk) ? [...controlData.chunk].reverse() : [])
      : (shouldSyncControl && targetRoomId === cfg.controlRoomId ? targetChunk : []);
    const relChunk = Array.isArray(relData?.chunk) ? [...relData.chunk].reverse() : [];

    const controlCommands = parseAuthorizedControlCommands(cfg, controlChunk);
    const allThreadEvents = [];
    for (const ev of targetChunk) {
      const relType = ev?.content?.['m.relates_to']?.rel_type;
      if (thread.channel_type === 'sanctuary' && relType === 'm.thread') continue;
      allThreadEvents.push(ev);
    }
    for (const ev of relChunk) {
      allThreadEvents.push(ev);
    }

    const needsBroadcastSanctuary =
      controlCommands.some(c => c.parsed.command === 'broadcast') ||
      (Boolean(cfg.practitionerUserId) &&
        allThreadEvents.some(
          ev =>
            String(ev?.sender || '') === cfg.practitionerUserId &&
            /^!(?:broadcast|announce)\s+/i.test(String(ev?.content?.body || '').trim())
        ));
    const sanctuaryThreadId = needsBroadcastSanctuary
      ? (thread.channel_type === 'sanctuary' ? thread.id : (await ensureSanctuaryThread(db, env)).id)
      : null;

    const stmts = [];
    for (const c of controlCommands) {
      const built = buildPractitionerCommandStatement(db, c.parsed, c.eventId, sanctuaryThreadId);
      if (built) stmts.push(built.stmt);
    }

    const practitionerInsertEntries = [];
    for (const ev of allThreadEvents) {
      const builtStmts = buildMatrixEventStatements(db, cfg, thread, ev, sanctuaryThreadId);
      if (builtStmts.length > 0) {
        const senderMatrixId = String(ev?.sender || '');
        const isPractitioner =
          Boolean(cfg.practitionerUserId) && senderMatrixId === cfg.practitionerUserId;
        const rawBody = String(ev?.content?.body || '').trim();
        const isAudio =
          ev?.content?.msgtype === 'm.audio' ||
          (ev?.content?.url && String(ev?.content?.info?.mimetype || '').startsWith('audio/'));
        if (isPractitioner && thread.channel_type !== 'sanctuary') {
          const parsed = isAudio ? null : parsePractitionerElementMessage(rawBody);
          if (isAudio || (parsed && !parsed.command)) {
            const createdIso = ev?.origin_server_ts
              ? new Date(Number(ev.origin_server_ts)).toISOString()
              : new Date().toISOString();
            practitionerInsertEntries.push({
              stmtIdx: stmts.length,
              createdIso,
              body: isAudio ? (rawBody || 'New voice transmission') : (parsed?.body || rawBody)
            });
          }
        }
        stmts.push(...builtStmts);
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const eligibleForNotify =
      canNotifyClientReply(thread, nowMs) &&
      practitionerInsertEntries.some(
        e => !thread.client_last_notified_at || e.createdIso > thread.client_last_notified_at
      );

    stmts.push(
      db
        .prepare(
          `UPDATE matrix_threads
           SET last_synced_at = ?1,
               client_last_notified_at = COALESCE(?2, client_last_notified_at)
           WHERE id = ?3`
        )
        .bind(nowIso, eligibleForNotify ? nowIso : null, thread.id)
    );
    const batchResults = await db.batch(stmts);

    if (eligibleForNotify) {
      const newlyInserted = practitionerInsertEntries.filter(
        e => Number(batchResults?.[e.stmtIdx]?.meta?.changes || 0) > 0
      );
      if (newlyInserted.length > 0) {
        thread.client_last_notified_at = nowIso;
        const latest = newlyInserted[newlyInserted.length - 1];
        await sendThreadReplyNotification({
          env,
          thread,
          senderRole: 'practitioner',
          senderName: PRACTICE_CONFIG.practitionerName,
          messageBody: latest.body
        }).catch(err => {
          console.warn('Practitioner reply email warning:', err?.message || String(err));
        });
      }
    }
  } catch (err) {
    console.warn('Matrix sync warning:', err?.message || String(err));
  }
}

/**
 * Post a message from the Meniscus website UI wrapper into a thread (and forward to Matrix homeserver).
 */
export async function postMessageToMatrixThread({
  db,
  env,
  thread,
  senderRole = 'client',
  senderName = '',
  body = '',
  mediaUrl = '',
  mediaMime = '',
  mediaDurationMs = 0
}) {
  await ensureMatrixTables(db);
  const cfg = getMatrixConfig(env);
  const nowIso = new Date().toISOString();
  const cleanName = String(senderName || thread.participant_name || 'Guest').trim().slice(0, 100);
  const cleanBody = String(body || '').trim().slice(0, 4000);

  let msgType = mediaUrl ? 'audio' : 'text';
  let rxCategory = mediaUrl ? 'ngakso' : '';
  let rxTitle = mediaUrl ? 'Ngakso Voice & Mantra Transmission' : '';
  let finalBody = cleanBody;
  let isPinned = mediaUrl && senderRole === 'practitioner' ? 1 : 0;

  if (senderRole === 'practitioner' && !mediaUrl) {
    const parsed = parsePractitionerElementMessage(cleanBody);
    if (parsed?.command) {
      const cmdResult = await applyPractitionerCommand(db, env, parsed, `local_cmd_${Date.now()}`);
      return { commandResult: cmdResult };
    }
    if (parsed) {
      msgType = parsed.msgType;
      rxCategory = parsed.rxCategory;
      rxTitle = parsed.rxTitle;
      finalBody = parsed.body;
      isPinned = parsed.isPinned;
    }
  }

  let matrixEventId = null;
  if (cfg.isLive) {
    try {
      const targetRoomId =
        thread.dedicated_matrix_room_id ||
        thread.matrix_room_id ||
        (thread.channel_type === 'sanctuary' ? cfg.sanctuaryRoomId : cfg.controlRoomId);

      const payload = {
        msgtype: 'm.text',
        body:
          senderRole === 'practitioner'
            ? finalBody
            : `[Meniscus Web] ${cleanName}: ${finalBody}`
      };

      // Attach as m.thread relation if this is a booking/inquiry thread inside the control room
      if (!thread.dedicated_matrix_room_id && thread.matrix_root_event_id && thread.channel_type !== 'sanctuary') {
        payload['m.relates_to'] = {
          rel_type: 'm.thread',
          event_id: thread.matrix_root_event_id,
          is_falling_back: true,
          'm.in_reply_to': {
            event_id: thread.matrix_root_event_id
          }
        };
      }

      const sent = await callMatrixApi(
        cfg,
        'PUT',
        `/_matrix/client/v3/rooms/${encodeURIComponent(targetRoomId)}/send/m.room.message/${encodeURIComponent(crypto.randomUUID())}`,
        payload
      );
      if (sent?.event_id) {
        matrixEventId = String(sent.event_id);
      }
    } catch (err) {
      console.warn('Matrix send message warning:', err?.message || String(err));
    }
  }

  const msgId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO matrix_messages (
        id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
        msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`
    )
    .bind(
      msgId,
      thread.id,
      matrixEventId || `local_${msgId}`,
      senderRole,
      cleanName,
      senderRole === 'practitioner' ? (cfg.practitionerUserId || '@meniscus:matrix.org') : (thread.client_matrix_id || ''),
      msgType,
      rxCategory,
      rxTitle,
      finalBody,
      mediaUrl,
      mediaMime,
      mediaDurationMs,
      isPinned,
      nowIso
    )
    .run();

  const shouldNotifyClient =
    senderRole === 'practitioner' && canNotifyClientReply(thread, Date.now());

  if (shouldNotifyClient) {
    await db
      .prepare(
        `UPDATE matrix_threads
         SET updated_at = ?1,
             client_last_notified_at = ?1
         WHERE id = ?2`
      )
      .bind(nowIso, thread.id)
      .run();
    thread.client_last_notified_at = nowIso;
    await sendThreadReplyNotification({
      env,
      thread,
      senderRole: 'practitioner',
      senderName: cleanName,
      messageBody: finalBody
    }).catch(err => {
      console.warn('Practitioner post email warning:', err?.message || String(err));
    });
  } else {
    await db
      .prepare(`UPDATE matrix_threads SET updated_at = ?1 WHERE id = ?2`)
      .bind(nowIso, thread.id)
      .run();
  }

  const row = await db.prepare(`SELECT * FROM matrix_messages WHERE id = ?1`).bind(msgId).first();
  return { message: row };
}

/**
 * Connect a client's personal Matrix ID (@user:homeserver) to their booking/inquiry/sanctuary thread.
 * For 1:1 threads, provisions a dedicated Matrix room and invites both client and practitioner.
 * For the Nejang Sanctuary, invites the user to MATRIX_SANCTUARY_ROOM_ID.
 */
export async function connectClientMatrixId({ db, env, thread, matrixUserId }) {
  await ensureMatrixTables(db);
  const cleanId = String(matrixUserId || '').trim();
  if (!/^@[a-zA-Z0-9._=\-/]+:[a-zA-Z0-9.-]+(?::\d+)?$/.test(cleanId)) {
    const err = new Error('Please enter a valid Matrix ID such as @yourname:matrix.org');
    err.status = 400;
    throw err;
  }

  const cfg = getMatrixConfig(env);
  const nowIso = new Date().toISOString();
  let dedicatedRoomId = thread.dedicated_matrix_room_id || '';
  let inviteMode = 'linked_on_portal';
  let inviteSucceeded = false;

  if (thread.channel_type === 'sanctuary' && (!cfg.sanctuaryRoomId || cfg.sanctuaryRoomId === cfg.controlRoomId)) {
    console.warn('Matrix sanctuary invite refused: MATRIX_SANCTUARY_ROOM_ID is unset or matches MATRIX_CONTROL_ROOM_ID');
    const err = new Error('Sanctuary Matrix room is not separately configured for member invites.');
    err.status = 503;
    throw err;
  }

  if (cfg.isLive) {
    try {
      if (thread.channel_type === 'sanctuary') {
        await callMatrixApi(
          cfg,
          'POST',
          `/_matrix/client/v3/rooms/${encodeURIComponent(cfg.sanctuaryRoomId)}/invite`,
          { user_id: cleanId }
        );
        dedicatedRoomId = cfg.sanctuaryRoomId;
        inviteMode = 'live_invited';
        inviteSucceeded = true;
      } else {
        const inviteList = [cleanId];
        if (cfg.practitionerUserId && cfg.practitionerUserId !== cleanId) {
          inviteList.push(cfg.practitionerUserId);
        }
        const created = await callMatrixApi(cfg, 'POST', `/_matrix/client/v3/createRoom`, {
          name: `Meniscus Sanctuary · ${thread.title}`,
          topic: 'Sowa Rigpa 1:1 Sanctuary · Ngakso Mantra, Né-Jang & Prescriptions',
          preset: 'trusted_private_chat',
          is_direct: true,
          invite: inviteList
        });
        if (created?.room_id) {
          dedicatedRoomId = String(created.room_id);
          inviteMode = 'live_room_created';
          inviteSucceeded = true;
        } else {
          inviteMode = 'linked_on_portal';
          inviteSucceeded = false;
        }
      }
    } catch (err) {
      console.warn('Matrix room invite fallback:', err?.message || String(err));
      inviteMode = 'linked_on_portal';
      inviteSucceeded = false;
    }
  } else {
    inviteMode = 'linked_on_portal';
    inviteSucceeded = false;
  }

  // Keep client_matrix_id scoped strictly to 1:1 booking/inquiry threads; never overwrite shared sanctuary state
  if (thread.channel_type !== 'sanctuary') {
    await db
      .prepare(
        `UPDATE matrix_threads
         SET client_matrix_id = ?1,
             dedicated_matrix_room_id = ?2,
             updated_at = ?3
         WHERE id = ?4`
      )
      .bind(cleanId, dedicatedRoomId, nowIso, thread.id)
      .run();
  } else {
    await db
      .prepare(`UPDATE matrix_threads SET updated_at = ?1 WHERE id = ?2`)
      .bind(nowIso, thread.id)
      .run();
  }

  const systemNote = inviteSucceeded
    ? `Connected personal Matrix identity ${cleanId}. You may continue right here inside the Meniscus Sanctuary UI or open the room in Element.`
    : `Saved Matrix identity ${cleanId} on this portal, but the Element room invite could not be completed right now. Continue messaging right here in your browser.`;

  await db
    .prepare(
      `INSERT INTO matrix_messages (
        id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
        msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
      ) VALUES (?1, ?2, ?3, 'system', 'Matrix Bridge', ?4, 'text', '', '', ?5, '', '', 0, 0, ?6)`
    )
    .bind(
      crypto.randomUUID(),
      thread.id,
      `sys_connect_${Date.now()}`,
      cleanId,
      systemNote,
      nowIso
    )
    .run();

  const updated = await db.prepare(`SELECT * FROM matrix_threads WHERE id = ?1`).bind(thread.id).first();
  return {
    thread: updated,
    matrixUserId: cleanId,
    dedicatedRoomId,
    inviteMode,
    inviteSucceeded
  };
}

/**
 * Mark a 1:1 client thread as read at the current timestamp.
 */
export async function markMatrixThreadRead(db, threadId) {
  await ensureMatrixTables(db);
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `UPDATE matrix_threads
       SET client_last_read_at = ?1,
           updated_at = ?1
       WHERE id = ?2`
    )
    .bind(nowIso, threadId)
    .run();
  return {
    clientLastReadAt: nowIso,
    unreadCount: 0
  };
}

const MESSAGE_COLUMNS = `
  id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
  msg_type, rx_category, rx_title, body, media_url, media_mime,
  media_duration_ms, is_pinned, created_at
`;
const MAX_STREAM_MESSAGES = 50;
const MAX_PINNED_MESSAGES = 20;

const ALLOWED_PROXY_AUDIO_MIMES = new Set([
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
  'audio/x-m4a'
]);

/**
 * Load bounded serialized thread state (thread metadata, live call links, pinned prescriptions, recent stream)
 */
export async function loadSerializedThreadState(db, env, thread, _rawToken = '') {
  await ensureMatrixTables(db);
  await syncThreadFromHomeserver(db, env, thread);

  const lastReadAt = thread.client_last_read_at || null;
  const trackUnread = thread.channel_type !== 'sanctuary';

  const [streamRes, pinnedRes, unreadRow] = await Promise.all([
    db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS}
         FROM matrix_messages
         WHERE thread_id = ?1 AND is_pinned = 0 AND msg_type != 'prescription'
         ORDER BY created_at DESC
         LIMIT ?2`
      )
      .bind(thread.id, MAX_STREAM_MESSAGES)
      .all(),
    db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS}
         FROM matrix_messages
         WHERE thread_id = ?1 AND (is_pinned = 1 OR msg_type = 'prescription')
         ORDER BY created_at DESC
         LIMIT ?2`
      )
      .bind(thread.id, MAX_PINNED_MESSAGES)
      .all(),
    trackUnread
      ? db
          .prepare(
            `SELECT COUNT(*) AS unread_count
             FROM matrix_messages
             WHERE thread_id = ?1
               AND sender_role = 'practitioner'
               AND (?2 IS NULL OR created_at > ?2)`
          )
          .bind(thread.id, lastReadAt)
          .first()
      : Promise.resolve({ unread_count: 0 })
  ]);

  const streamRows = [...(streamRes?.results || [])].reverse();
  const pinnedRows = [...(pinnedRes?.results || [])].reverse();
  const messages = streamRows.map(r => serializeMatrixMessage(r, lastReadAt, trackUnread));
  const pinnedPrescriptions = pinnedRows.map(r => serializeMatrixMessage(r, lastReadAt, trackUnread));
  const unreadCount = Number(unreadRow?.unread_count || 0);
  const cfg = getMatrixConfig(env);

  let diagnosis = null;
  if (thread.diagnosis_json) {
    try {
      diagnosis = JSON.parse(thread.diagnosis_json);
    } catch {}
  }

  return {
    thread: {
      id: thread.id,
      channelType: thread.channel_type,
      contextId: thread.context_id,
      title: thread.title,
      participantName: thread.participant_name,
      clientMatrixId: thread.client_matrix_id || null,
      matrixRoomId: thread.dedicated_matrix_room_id || thread.matrix_room_id || cfg.controlRoomId,
      hasDedicatedRoom: Boolean(thread.dedicated_matrix_room_id),
      bridgeMode: cfg.isLive ? 'matrix_live' : 'edge_sandbox',
      homeserver: cfg.homeserver,
      requiresPasscode: thread.channel_type === 'sanctuary' && Boolean(cfg.sanctuaryPasscode),
      clientLastReadAt: lastReadAt,
      liveSanctuary: buildLiveSanctuaryLinks(thread, env),
      diagnosis
    },
    unreadCount,
    pinnedPrescriptions,
    messages
  };
}

/**
 * Proxy an authorized Matrix mxc://server/mediaId audio stream securely through the Cloudflare Worker.
 * Requires thread authorization + verified DB membership in matrix_messages and enforces audio MIME allowlist + sandbox CSP.
 */
export async function proxyMatrixMedia(db, env, mxcUri, rawToken = '') {
  const cleanMxc = String(mxcUri || '').trim();
  const match = /^mxc:\/\/([^/]+)\/(.+)$/.exec(cleanMxc);
  if (!match) {
    return new Response('Invalid mxc:// media URI', {
      status: 400,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  if (!db) {
    return new Response('Database unavailable', { status: 503 });
  }

  let authorizedThread = null;
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    authorizedThread = await db
      .prepare(`SELECT id FROM matrix_threads WHERE token_hash = ?1`)
      .bind(tokenHash)
      .first();
    if (!authorizedThread) {
      const booking = await db
        .prepare(`SELECT id FROM bookings WHERE manage_token_hash = ?1 AND status != 'pending_payment'`)
        .bind(tokenHash)
        .first();
      if (booking) {
        authorizedThread = await db
          .prepare(`SELECT id FROM matrix_threads WHERE channel_type = 'booking' AND context_id = ?1`)
          .bind(booking.id)
          .first();
      }
    }
    if (!authorizedThread) {
      return new Response('Unauthorized media access', {
        status: 403,
        headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
      });
    }
  } else {
    authorizedThread = await db
      .prepare(`SELECT id FROM matrix_threads WHERE channel_type = 'sanctuary' AND context_id = 'nejang-sanctuary'`)
      .first();
  }

  if (!authorizedThread) {
    return new Response('Media not found', {
      status: 404,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  const membership = await db
    .prepare(`SELECT id FROM matrix_messages WHERE thread_id = ?1 AND media_url = ?2 LIMIT 1`)
    .bind(authorizedThread.id, cleanMxc)
    .first();

  if (!membership) {
    return new Response('Media not found in authorized thread', {
      status: 404,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  const [, serverName, mediaId] = match;
  const cfg = getMatrixConfig(env);
  if (!cfg.accessToken) {
    return new Response('Matrix media proxy unavailable', {
      status: 503,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  // Authenticated Matrix v1 media endpoint only (deprecated v3 fallback removed)
  const url = `${cfg.homeserver}/_matrix/client/v1/media/download/${encodeURIComponent(serverName)}/${encodeURIComponent(mediaId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${cfg.accessToken}` }
  });

  if (!res.ok) {
    return new Response('Matrix media not found', {
      status: 404,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  const rawContentType = res.headers.get('Content-Type') || '';
  const baseMime = rawContentType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_PROXY_AUDIO_MIMES.has(baseMime)) {
    try {
      await res.body?.cancel();
    } catch {}
    return new Response('Unsupported media type', {
      status: 415,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  return new Response(res.body, {
    status: 200,
    headers: {
      'Content-Type': baseMime,
      'Content-Disposition': 'attachment',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
      'X-Frame-Options': 'DENY',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

/**
 * Generate a 4-second 16-bit PCM WAV file of a Tibetan singing-bowl harmonic chord
 * (107 Hz Om'Mir fundamental + 160.5 Hz Thae'Mir fifth + 214 Hz Ky'Mir octave + 428 Hz shimmer)
 * so the Swiss Monospace Audio Player in the Sanctuary can play an authentic harmonic chime out-of-the-box.
 */
export function generateNgaksoDemoWav() {
  const sampleRate = 22050;
  const durationSec = 4;
  const numSamples = sampleRate * durationSec;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  function writeAscii(offset, str) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, 1, true);  // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);  // Block align
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  const twoPi = Math.PI * 2;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.035);
    const decay1 = Math.exp(-t * 0.55);
    const decay2 = Math.exp(-t * 0.85);
    const decay3 = Math.exp(-t * 1.45);
    const beat = 1 + 0.08 * Math.sin(twoPi * 1.618 * t);

    const f1 = Math.sin(twoPi * 107.0 * t) * 0.44 * decay1;
    const f2 = Math.sin(twoPi * 160.5 * t) * 0.28 * decay1;
    const f3 = Math.sin(twoPi * 214.0 * t) * 0.22 * decay2;
    const f4 = Math.sin(twoPi * 321.0 * t) * 0.10 * decay3;
    const sample = Math.max(-1, Math.min(1, attack * beat * (f1 + f2 + f3 + f4)));
    view.setInt16(44 + i * 2, Math.round(sample * 26000), true);
  }

  return new Uint8Array(buffer);
}
