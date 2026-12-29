#!/usr/bin/env node

function parseArgs(argv) {
  let url = '';
  let retries = 6;
  let delayMs = 5000;
  let timeoutMs = 10000;
  let expectService = '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') {
      url = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--retries') {
      retries = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
    } else if (arg === '--delay-ms') {
      delayMs = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
    } else if (arg === '--timeout-ms') {
      timeoutMs = Number.parseInt(argv[i + 1] ?? '', 10);
      i += 1;
    } else if (arg === '--expect-service') {
      expectService = argv[i + 1] ?? '';
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!url) {
    throw new Error('Missing required --url argument.');
  }
  if (!Number.isInteger(retries) || retries < 1) {
    throw new Error(`Invalid --retries value: ${retries}`);
  }
  if (!Number.isInteger(delayMs) || delayMs < 0) {
    throw new Error(`Invalid --delay-ms value: ${delayMs}`);
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100) {
    throw new Error(`Invalid --timeout-ms value: ${timeoutMs}`);
  }

  return { url, retries, delayMs, timeoutMs, expectService };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function checkOnce({ url, timeoutMs, expectService }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': 'meniscus-cd-smoke-check/1.0'
      },
      signal: controller.signal
    });

    const text = await res.text();
    if (res.status !== 200) {
      return {
        ok: false,
        reason: `Expected HTTP 200, received ${res.status} (${text.slice(0, 200)})`
      };
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return {
        ok: false,
        reason: `Expected JSON body, received: ${text.slice(0, 200)}`
      };
    }

    if (payload?.ok !== true) {
      return {
        ok: false,
        reason: `Expected JSON payload with ok=true, received: ${text.slice(0, 200)}`
      };
    }

    if (expectService && payload?.service !== expectService) {
      return {
        ok: false,
        reason: `Expected service=${JSON.stringify(expectService)}, received ${JSON.stringify(payload?.service)}`
      };
    }

    return { ok: true, status: res.status, payload };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err)
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let lastReason = 'unknown error';

  for (let attempt = 1; attempt <= options.retries; attempt += 1) {
    const result = await checkOnce(options);
    if (result.ok) {
      console.log(
        `Smoke check passed on attempt ${attempt}/${options.retries}: ${options.url} -> HTTP ${result.status} (${JSON.stringify(result.payload)})`
      );
      return;
    }

    lastReason = result.reason;
    console.warn(
      `Smoke check attempt ${attempt}/${options.retries} failed for ${options.url}: ${lastReason}`
    );

    if (attempt < options.retries) {
      await sleep(options.delayMs);
    }
  }

  console.error(
    `Smoke check failed after ${options.retries} attempt(s) for ${options.url}: ${lastReason}`
  );
  process.exit(1);
}

main();
