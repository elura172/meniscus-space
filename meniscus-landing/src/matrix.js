import { PRACTICE_CONFIG } from '../practice.config.js';
import { sha256Hex, generateSecureToken } from './crypto.js';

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
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`
      )
      .run();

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
  const sanctuaryRoomId = String(
    env?.MATRIX_SANCTUARY_ROOM_ID || env?.MATRIX_ROOM_ID || controlRoomId
  ).trim();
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
function serializeMatrixMessage(row, rawToken = '') {
  let mediaUrl = row.media_url || '';
  if (mediaUrl.startsWith('mxc://')) {
    const tokenParam = rawToken ? `&token=${encodeURIComponent(rawToken)}` : '';
    mediaUrl = `/api/matrix/media?mxc=${encodeURIComponent(mediaUrl)}${tokenParam}`;
  }
  const catMeta = RX_CATEGORY_META[row.rx_category] || null;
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
  const prepBySession = {
    initial: {
      cat: 'ngakso',
      title: 'Pre-Session Preparation · Vocal Resonance & Settling',
      body: 'Keep warm water or herbal tea nearby. If joining online, a quiet space where you can rest your eyes during the five acoustic resonance tones (E · YAM · RAM · BAM · LAM) is ideal.'
    },
    ongoing: {
      cat: 'nejang',
      title: 'Pre-Session Preparation · Breath & Movement (Né-Jang)',
      body: 'Wear comfortable, unrestrictive clothing for gentle seated joint-clearing movements (Né-Jang) and soft lower-belly vessel breath (Bumpachen).'
    },
    immersion: {
      cat: 'horme',
      title: 'Pre-Session Preparation · Warm Herbal Compress (Hor-mé)',
      body: 'For online sessions, you may optionally prepare 1 tsp freshly ground nutmeg (or cumin) tied in a small cotton square with a small bowl of warm sesame oil so we can work through the tension points together.'
    }
  };
  const prep = prepBySession[booking.session_id] || prepBySession.initial;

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
 * Apply a practitioner Element command (!block / !unblock / !broadcast) to D1.
 */
export async function applyPractitionerCommand(db, env, parsedCmd, sourceEventId = '') {
  await ensureMatrixTables(db);
  const nowIso = new Date().toISOString();

  if (parsedCmd.command === 'block') {
    await db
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
      .run();
    return { applied: 'block', dateYmd: parsedCmd.dateYmd, reason: parsedCmd.reason };
  }

  if (parsedCmd.command === 'unblock') {
    await db
      .prepare(`DELETE FROM schedule_overrides WHERE date_ymd = ?1`)
      .bind(parsedCmd.dateYmd)
      .run();
    return { applied: 'unblock', dateYmd: parsedCmd.dateYmd };
  }

  if (parsedCmd.command === 'broadcast') {
    const sanctuaryThread = await ensureSanctuaryThread(db, env);
    const msgId = crypto.randomUUID();
    await db
      .prepare(
        `INSERT OR IGNORE INTO matrix_messages (
          id, thread_id, matrix_event_id, sender_role, sender_name, sender_matrix_id,
          msg_type, rx_category, rx_title, body, media_url, media_mime, media_duration_ms, is_pinned, created_at
        ) VALUES (?1, ?2, ?3, 'practitioner', 'Meniscus Practice', '', 'announcement', 'nejang', ?4, ?5, '', '', 0, 1, ?6)`
      )
      .bind(
        msgId,
        sanctuaryThread.id,
        sourceEventId || `cmd_${msgId}`,
        parsedCmd.rxTitle || 'Sanctuary Practice Notice',
        parsedCmd.body,
        nowIso
      )
      .run();
    return { applied: 'broadcast', body: parsedCmd.body };
  }

  return null;
}

/**
 * Ingest a single Matrix room event into a D1 thread if not already stored.
 */
async function ingestMatrixEventIntoThread(db, env, thread, ev) {
  if (!ev || ev.type !== 'm.room.message' || !ev.event_id) return false;
  const content = ev.content || {};
  const rawBody = String(content.body || '').trim();
  if (!rawBody) return false;

  // Skip web-originated messages echoed by the bridge
  if (rawBody.startsWith('[Meniscus Web]') || rawBody.startsWith('[Meniscus Booking') || rawBody.startsWith('[Meniscus Inquiry')) {
    return false;
  }

  const existing = await db
    .prepare(`SELECT id FROM matrix_messages WHERE matrix_event_id = ?1`)
    .bind(ev.event_id)
    .first();
  if (existing) return false;

  const cfg = getMatrixConfig(env);
  const senderMatrixId = String(ev.sender || '');
  const isPractitioner =
    !cfg.practitionerUserId ||
    senderMatrixId === cfg.practitionerUserId ||
    (thread.client_matrix_id && senderMatrixId !== thread.client_matrix_id);

  const createdIso = ev.origin_server_ts
    ? new Date(Number(ev.origin_server_ts)).toISOString()
    : new Date().toISOString();

  // Check if audio / voice message (m.audio or mxc:// audio attachment)
  if (content.msgtype === 'm.audio' || (content.url && String(content.info?.mimetype || '').startsWith('audio/'))) {
    await db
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
      .run();
    return true;
  }

  if (isPractitioner) {
    const parsed = parsePractitionerElementMessage(rawBody);
    if (!parsed) return false;
    if (parsed.command) {
      await applyPractitionerCommand(db, env, parsed, ev.event_id);
      return true;
    }

    await db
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
      .run();
    return true;
  }

  // Client or Sanctuary member message from Matrix
  const senderLabel = senderMatrixId.replace(/^@/, '').split(':')[0] || 'Sanctuary Member';
  await db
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
    .run();
  return true;
}

let lastControlSyncMs = 0;

/**
 * Scan the Practitioner Control Room for top-level commands (!block, !unblock, !broadcast)
 * so schedule overrides and sanctuary broadcasts typed in Element take effect immediately.
 */
export async function syncControlRoomCommands(db, env, force = false) {
  const cfg = getMatrixConfig(env);
  if (!cfg.isLive || !cfg.controlRoomId) return;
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
    for (const ev of chunk) {
      if (!ev || ev.type !== 'm.room.message' || !ev.event_id) continue;
      const rawBody = String(ev.content?.body || '').trim();
      if (!rawBody.startsWith('!')) continue;
      const parsed = parsePractitionerElementMessage(rawBody);
      if (parsed?.command) {
        await applyPractitionerCommand(db, env, parsed, ev.event_id);
      }
    }
  } catch (err) {
    console.warn('Control room command sync warning:', err?.message || String(err));
  }
}

/**
 * Sync recent events from Matrix homeserver into D1 (debounced to max once every 3.5 seconds per thread).
 */
export async function syncThreadFromHomeserver(db, env, thread, force = false) {
  const cfg = getMatrixConfig(env);
  if (!cfg.isLive || !thread) return;

  await syncControlRoomCommands(db, env, force);

  const lastSyncMs = thread.last_synced_at ? Date.parse(thread.last_synced_at) : 0;
  if (!force && lastSyncMs && Date.now() - lastSyncMs < 3500) {
    return;
  }

  try {
    // 1. If thread has a dedicated 1:1 Matrix room (or is the Nejang Sanctuary room), pull latest room messages
    const targetRoomId =
      thread.dedicated_matrix_room_id ||
      (thread.channel_type === 'sanctuary' ? thread.matrix_room_id || cfg.sanctuaryRoomId : '');

    if (targetRoomId) {
      const data = await callMatrixApi(
        cfg,
        'GET',
        `/_matrix/client/v3/rooms/${encodeURIComponent(targetRoomId)}/messages?dir=b&limit=25`
      );
      const chunk = Array.isArray(data?.chunk) ? [...data.chunk].reverse() : [];
      for (const ev of chunk) {
        // If controlRoomId == sanctuaryRoomId, only ingest non-thread root messages into Sanctuary
        const relType = ev?.content?.['m.relates_to']?.rel_type;
        if (thread.channel_type === 'sanctuary' && relType === 'm.thread') continue;
        await ingestMatrixEventIntoThread(db, env, thread, ev);
      }
    }

    // 2. If thread is anchored to a root event inside MATRIX_CONTROL_ROOM_ID, pull its m.thread replies!
    if (thread.matrix_room_id && thread.matrix_root_event_id) {
      const relData = await callMatrixApi(
        cfg,
        'GET',
        `/_matrix/client/v1/rooms/${encodeURIComponent(thread.matrix_room_id)}/relations/${encodeURIComponent(thread.matrix_root_event_id)}/m.thread?limit=30`
      );
      const chunk = Array.isArray(relData?.chunk) ? [...relData.chunk].reverse() : [];
      for (const ev of chunk) {
        await ingestMatrixEventIntoThread(db, env, thread, ev);
      }
    }

    await db
      .prepare(`UPDATE matrix_threads SET last_synced_at = ?1 WHERE id = ?2`)
      .bind(new Date().toISOString(), thread.id)
      .run();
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

  await db
    .prepare(`UPDATE matrix_threads SET updated_at = ?1 WHERE id = ?2`)
    .bind(nowIso, thread.id)
    .run();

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
  let inviteMode = 'sandbox';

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
        }
      }
    } catch (err) {
      console.warn('Matrix room invite fallback:', err?.message || String(err));
      inviteMode = 'linked_on_portal';
    }
  } else {
    dedicatedRoomId = thread.channel_type === 'sanctuary'
      ? cfg.sanctuaryRoomId
      : `!meniscus_${thread.id.slice(0, 10)}:matrix.org`;
  }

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
      `Connected personal Matrix identity ${cleanId}. You may continue right here inside the Meniscus Sanctuary UI or open the room in Element.`,
      nowIso
    )
    .run();

  const updated = await db.prepare(`SELECT * FROM matrix_threads WHERE id = ?1`).bind(thread.id).first();
  return {
    thread: updated,
    matrixUserId: cleanId,
    dedicatedRoomId,
    inviteMode
  };
}

/**
 * Load full serialized thread state (thread metadata, live call links, pinned prescriptions, chronological feed)
 */
export async function loadSerializedThreadState(db, env, thread, rawToken = '') {
  await ensureMatrixTables(db);
  await syncThreadFromHomeserver(db, env, thread);

  const rowsRes = await db
    .prepare(`SELECT * FROM matrix_messages WHERE thread_id = ?1 ORDER BY created_at ASC`)
    .bind(thread.id)
    .all();
  const rows = rowsRes?.results || [];
  const allMessages = rows.map(r => serializeMatrixMessage(r, rawToken));
  const pinnedPrescriptions = allMessages.filter(m => m.isPinned || m.msgType === 'prescription');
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
      liveSanctuary: buildLiveSanctuaryLinks(thread, env),
      diagnosis
    },
    pinnedPrescriptions,
    messages: allMessages
  };
}

/**
 * Proxy a Matrix mxc://server/mediaId audio or image stream securely through the Cloudflare Worker.
 */
export async function proxyMatrixMedia(env, mxcUri) {
  const match = /^mxc:\/\/([^/]+)\/(.+)$/.exec(String(mxcUri || '').trim());
  if (!match) {
    return new Response('Invalid mxc:// media URI', { status: 400 });
  }
  const [, serverName, mediaId] = match;
  const cfg = getMatrixConfig(env);

  // Try authenticated Matrix v1 media endpoint first, then v3 media download fallback
  const endpoints = [
    `${cfg.homeserver}/_matrix/client/v1/media/download/${encodeURIComponent(serverName)}/${encodeURIComponent(mediaId)}`,
    `${cfg.homeserver}/_matrix/media/v3/download/${encodeURIComponent(serverName)}/${encodeURIComponent(mediaId)}`
  ];

  for (const url of endpoints) {
    const headers = {};
    if (cfg.accessToken) {
      headers.Authorization = `Bearer ${cfg.accessToken}`;
    }
    const res = await fetch(url, { headers });
    if (res.ok) {
      return new Response(res.body, {
        status: 200,
        headers: {
          'Content-Type': res.headers.get('Content-Type') || 'audio/ogg',
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    }
  }

  return new Response('Matrix media not found', { status: 404 });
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
