#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function parseArgs(argv) {
  let secretsList = '';
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--secrets') {
      secretsList = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const secretNames = secretsList
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);

  return { secretNames, dryRun };
}

function collectSecrets(secretNames, env) {
  const secrets = {};
  for (const name of secretNames) {
    const raw = env[name];
    if (typeof raw === 'string' && raw.length > 0) {
      secrets[name] = raw;
    }
  }
  return secrets;
}

function main() {
  const { secretNames, dryRun } = parseArgs(process.argv.slice(2));

  if (!dryRun && !String(process.env.CLOUDFLARE_API_TOKEN || '').trim()) {
    console.error('CLOUDFLARE_API_TOKEN is required to deploy to Cloudflare Workers.');
    process.exit(1);
  }

  const secrets = collectSecrets(secretNames, process.env);
  const secretKeys = Object.keys(secrets);
  let tempSecretsPath = null;

  try {
    const cfArgs = ['--no-install', 'cf', 'deploy', '--prebuilt', '--mode', 'production'];

    if (secretKeys.length > 0) {
      const nonce = randomBytes(12).toString('hex');
      tempSecretsPath = join(tmpdir(), `cf-secrets-${process.pid}-${nonce}.json`);
      writeFileSync(tempSecretsPath, JSON.stringify(secrets), { mode: 0o600 });
      chmodSync(tempSecretsPath, 0o600);
      cfArgs.push('--secrets-file', tempSecretsPath);
      console.log(`Deploying prebuilt Worker with ${secretKeys.length} environment secret(s) from CI.`);
    } else {
      console.log('Deploying prebuilt Worker without overwriting existing Worker secrets.');
    }

    if (dryRun) {
      cfArgs.push('--dry-run');
    }

    execFileSync('npx', cfArgs, {
      stdio: 'inherit',
      env: process.env
    });
  } finally {
    if (tempSecretsPath) {
      rmSync(tempSecretsPath, { force: true });
    }
  }
}

main();
