#!/usr/bin/env node
/**
 * Meniscus Matrix (Element) Two-Room Bootstrap Script
 *
 * Usage:
 *   1. Paste MATRIX_ACCESS_TOKEN (or pass --token syt_... or --user @you:matrix.org --password ...)
 *   2. Run: npm run matrix:bootstrap
 *   3. Then push secrets to Cloudflare: npm run deploy:secrets
 *
 * What it does:
 *   - Verifies your Matrix credentials via /_matrix/client/v3/account/whoami
 *   - Auto-creates two unencrypted Element rooms:
 *       1) MATRIX_CONTROL_ROOM_ID   ("Meniscus · Practitioner Control Room")
 *       2) MATRIX_SANCTUARY_ROOM_ID ("Meniscus · Né-Jang & Bumpachen Sanctuary")
 *   - If MATRIX_PRACTITIONER_USER_ID is a separate personal Element account, invites it to both rooms
 *   - Posts an initial Practitioner Command Reference pin to the Control Room
 *   - Writes the live Room IDs (and token) directly into .dev.vars
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const devVarsPath = path.join(rootDir, '.dev.vars');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = 'true';
      }
    }
  }
  return out;
}

function readDevVars() {
  const vars = {};
  if (!fs.existsSync(devVarsPath)) return vars;
  const raw = fs.readFileSync(devVarsPath, 'utf-8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      vars[k] = v;
    }
  }
  return vars;
}

function upsertDevVars(updates) {
  let content = fs.existsSync(devVarsPath)
    ? fs.readFileSync(devVarsPath, 'utf-8')
    : '';
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value === null) continue;
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content = `${content.trimEnd()}\n${key}=${value}\n`;
    }
  }
  fs.writeFileSync(devVarsPath, content, 'utf-8');
}

async function matrixApi(
  homeserver,
  accessToken,
  method,
  endpoint,
  body = null
) {
  const url = `${homeserver.replace(/\/+$/, '')}${endpoint}`;
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Matrix API ${method} ${endpoint} failed (${res.status}): ${data.error || JSON.stringify(data)}`
    );
  }
  return data;
}

async function main() {
  const args = parseArgs(process.argv);
  const envVars = readDevVars();

  const homeserver = (
    args.homeserver ||
    envVars.MATRIX_HOMESERVER ||
    'https://matrix.org'
  ).replace(/\/+$/, '');
  let accessToken = (args.token || envVars.MATRIX_ACCESS_TOKEN || '').trim();
  let practitionerId = (
    args.practitioner ||
    envVars.MATRIX_PRACTITIONER_USER_ID ||
    ''
  ).trim();

  console.log('\n──────────────────────────────────────────────────────────');
  console.log('  Meniscus · Matrix (Element) Two-Room Bootstrap');
  console.log(`  Homeserver: ${homeserver}`);
  console.log('──────────────────────────────────────────────────────────\n');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  try {
    if (!accessToken) {
      if (args.user && args.password) {
        console.log(`Logging into ${homeserver} as ${args.user}...`);
        const loginData = await matrixApi(
          homeserver,
          null,
          'POST',
          '/_matrix/client/v3/login',
          {
            type: 'm.login.password',
            identifier: { type: 'm.id.user', user: args.user },
            password: args.password,
            initial_device_display_name: 'Meniscus Cloudflare Worker Bridge'
          }
        );
        accessToken = loginData.access_token;
      } else {
        console.log('To authenticate, either paste your Element Access Token');
        console.log(
          '  (Element -> Settings -> Help & About -> Advanced -> Access Token)'
        );
        console.log(
          'or press Enter to log in with your Matrix username & password.\n'
        );

        const tokenInput = (
          await rl.question(
            'Element Access Token (syt_... or press Enter for username/password): '
          )
        ).trim();
        if (tokenInput) {
          accessToken = tokenInput;
        } else {
          const user = (
            await rl.question('Matrix Username (e.g. @elura172:matrix.org): ')
          ).trim();
          const password = (await rl.question('Matrix Password: ')).trim();
          if (!user || !password) {
            throw new Error(
              'Matrix Access Token or username/password is required.'
            );
          }
          console.log(`Logging into ${homeserver} as ${user}...`);
          const loginData = await matrixApi(
            homeserver,
            null,
            'POST',
            '/_matrix/client/v3/login',
            {
              type: 'm.login.password',
              identifier: { type: 'm.id.user', user },
              password,
              initial_device_display_name: 'Meniscus Cloudflare Worker Bridge'
            }
          );
          accessToken = loginData.access_token;
        }
      }
    }

    // 1. Verify whoami
    const whoami = await matrixApi(
      homeserver,
      accessToken,
      'GET',
      '/_matrix/client/v3/account/whoami'
    );
    const authenticatedUserId = whoami.user_id;
    console.log(`✓ Authenticated as: ${authenticatedUserId}`);

    if (!practitionerId && process.stdin.isTTY && !args.token) {
      const pInput = (
        await rl.question(
          `Personal Practitioner Element ID to invite [press Enter if ${authenticatedUserId} is your Element account]: `
        )
      ).trim();
      practitionerId = pInput || authenticatedUserId;
    } else if (!practitionerId) {
      practitionerId = authenticatedUserId;
    }

    const inviteList =
      practitionerId && practitionerId !== authenticatedUserId
        ? [practitionerId]
        : [];

    // 2. Create Private Practitioner Control Room (unencrypted so Cloudflare Worker can read/write events)
    console.log('\nCreating Room 1/2: Meniscus · Practitioner Control Room...');
    const controlRoom = await matrixApi(
      homeserver,
      accessToken,
      'POST',
      '/_matrix/client/v3/createRoom',
      {
        name: 'Meniscus · Practitioner Control Room',
        topic:
          '1:1 Client Bookings, Inquiries & Practitioner Commands (!rx, #ngakso, #nejang, #horme, #lha, !block, !broadcast)',
        preset: 'private_chat',
        visibility: 'private',
        invite: inviteList
      }
    );
    const controlRoomId = controlRoom.room_id;
    console.log(`✓ Created Control Room: ${controlRoomId}`);

    // 3. Create Public/Circle Né-Jang & Bumpachen Sanctuary Room
    console.log(
      'Creating Room 2/2: Meniscus · Né-Jang & Bumpachen Sanctuary...'
    );
    const sanctuaryRoom = await matrixApi(
      homeserver,
      accessToken,
      'POST',
      '/_matrix/client/v3/createRoom',
      {
        name: 'Meniscus · Né-Jang & Bumpachen Sanctuary',
        topic:
          '04 / Sanctuary · Daily 1:00 PM Né-Jang Circle, Pinned Sowa Rigpa Prescriptions & Ngakso Mantra Audio',
        preset: 'private_chat',
        visibility: 'private',
        invite: inviteList
      }
    );
    const sanctuaryRoomId = sanctuaryRoom.room_id;
    console.log(`✓ Created Sanctuary Room: ${sanctuaryRoomId}`);

    // 4. Post orientation message into Practitioner Control Room
    const txn1 = `meniscus_boot_ctrl_${Date.now()}`;
    await matrixApi(
      homeserver,
      accessToken,
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(controlRoomId)}/send/m.room.message/${txn1}`,
      {
        msgtype: 'm.text',
        body: [
          '[Meniscus Web] Practitioner Control Room Initialized · meniscus.space',
          '',
          'Commands you can type right here in Element:',
          '• !rx #ngakso Title | Prescription body   (Pins a Ngakso Mantra plate to the thread)',
          '• !rx #horme Title | Prescription body    (Pins a Hor-mé Warm Oil plate)',
          '• !rx #nejang Title | Prescription body   (Pins a Né-Jang 24 Abodes plate)',
          '• !rx #lha Title | Prescription body      (Pins a Lunar Lha plate)',
          '• !block YYYY-MM-DD Reason                (Blocks a date on the live booking calendar)',
          '• !unblock YYYY-MM-DD                     (Re-opens a blocked date)',
          '• !broadcast Title | Message              (Pins an announcement to 04 / Sanctuary)'
        ].join('\n')
      }
    );

    // 5. Post initial pinned prescription into Né-Jang Sanctuary Room
    const txn2 = `meniscus_boot_sanc_${Date.now()}`;
    await matrixApi(
      homeserver,
      accessToken,
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(sanctuaryRoomId)}/send/m.room.message/${txn2}`,
      {
        msgtype: 'm.text',
        body: '!rx #nejang Ninefold Breath & Twenty-Four Abodes | Welcome to the Meniscus Matrix Sanctuary. Before our 1:00 PM circle, clear stale wind with three rounds of Ninefold Breath and warm the two ears (Abode 01).'
      }
    );

    // 6. Save credentials into .dev.vars
    upsertDevVars({
      MATRIX_HOMESERVER: homeserver,
      MATRIX_ACCESS_TOKEN: accessToken,
      MATRIX_CONTROL_ROOM_ID: controlRoomId,
      MATRIX_SANCTUARY_ROOM_ID: sanctuaryRoomId,
      MATRIX_PRACTITIONER_USER_ID: practitionerId
    });

    console.log('\n──────────────────────────────────────────────────────────');
    console.log('✓ Saved Matrix credentials & Room IDs to .dev.vars:');
    console.log(`  MATRIX_HOMESERVER=${homeserver}`);
    console.log(`  MATRIX_PRACTITIONER_USER_ID=${practitionerId}`);
    console.log(`  MATRIX_CONTROL_ROOM_ID=${controlRoomId}`);
    console.log(`  MATRIX_SANCTUARY_ROOM_ID=${sanctuaryRoomId}`);
    console.log('\nNext step to push these secrets live to meniscus.space:');
    console.log('  npm run deploy:secrets');
    console.log('──────────────────────────────────────────────────────────\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('\n✗ Matrix bootstrap error:', err.message || err);
  process.exit(1);
});
