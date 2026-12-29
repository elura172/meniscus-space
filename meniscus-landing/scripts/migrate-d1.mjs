#!/usr/bin/env node
import { execFileSync } from 'node:child_process';

const DEFAULT_DATABASE_NAME = 'meniscus-bookings';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv) {
  let databaseName = DEFAULT_DATABASE_NAME;
  let migrationsDir = './migrations';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--name') {
      databaseName = argv[i + 1] ?? DEFAULT_DATABASE_NAME;
      i += 1;
    } else if (arg === '--dir') {
      migrationsDir = argv[i + 1] ?? './migrations';
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { databaseName, migrationsDir };
}

async function resolveDatabaseId({ apiToken, accountId, explicitId, databaseName }) {
  if (explicitId) {
    if (!UUID_RE.test(explicitId)) {
      throw new Error(
        `CLOUDFLARE_D1_DATABASE_ID must be a valid D1 database UUID, received ${JSON.stringify(explicitId)}.`
      );
    }
    return explicitId;
  }

  if (!accountId) {
    throw new Error(
      'Set CLOUDFLARE_ACCOUNT_ID (or CLOUDFLARE_D1_DATABASE_ID) to resolve the D1 database ID.'
    );
  }

  const endpoint = new URL(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database`
  );
  endpoint.searchParams.set('name', databaseName);

  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    const snippet = (await response.text()).slice(0, 300);
    throw new Error(
      `Failed to look up D1 database ${JSON.stringify(databaseName)} (HTTP ${response.status}): ${snippet}`
    );
  }

  const payload = await response.json();
  if (!payload?.success || !Array.isArray(payload.result)) {
    throw new Error(
      `Unexpected Cloudflare D1 lookup response for ${JSON.stringify(databaseName)}.`
    );
  }

  const match = payload.result.find(entry => entry?.name === databaseName);
  if (!match?.uuid || !UUID_RE.test(match.uuid)) {
    throw new Error(
      `D1 database ${JSON.stringify(databaseName)} was not found in account ${accountId}.`
    );
  }

  return match.uuid;
}

async function main() {
  const { databaseName, migrationsDir } = parseArgs(process.argv.slice(2));
  const apiToken = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const explicitId = String(process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim();

  if (!apiToken) {
    console.error('CLOUDFLARE_API_TOKEN is required to apply D1 migrations.');
    process.exit(1);
  }

  const databaseId = await resolveDatabaseId({
    apiToken,
    accountId,
    explicitId,
    databaseName
  });

  console.log(`Applying D1 migrations from ${migrationsDir} to ${databaseName} (${databaseId})...`);
  execFileSync(
    'npx',
    ['--no-install', 'cf', 'd1', 'migrations', 'apply', databaseId, '--dir', migrationsDir],
    {
      stdio: 'inherit',
      env: process.env
    }
  );
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
