#!/usr/bin/env node
/**
 * Push a decision snapshot JSON file to the Bitbucket companion app's
 * `decision-bridge` webtrigger with an HMAC signature.
 *
 *   DRIFT_BRIDGE_URL=https://... DRIFT_BRIDGE_SECRET=<secret> \
 *     node scripts/bridge/sync.mjs snapshot.json
 *
 * Snapshot shape: { pages: [ { pageId, title, spaceKey?, version?, contentHash?,
 *   url?, ownerAccountId?, decisions: [ { statement, rationale?, scope?, tags?,
 *   source_quote, confidence } ] } ] }
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const snapshotPath = process.argv[2];
const url = process.env.DRIFT_BRIDGE_URL?.trim();
const secret = process.env.DRIFT_BRIDGE_SECRET?.trim();

if (!snapshotPath || !url || !secret) {
  console.error(
    'Usage: DRIFT_BRIDGE_URL=<webtrigger-url> DRIFT_BRIDGE_SECRET=<secret> node scripts/bridge/sync.mjs <snapshot.json>',
  );
  process.exit(1);
}

let parsedUrl;
try {
  parsedUrl = new URL(url);
} catch {
  console.error('DRIFT_BRIDGE_URL must be a valid URL.');
  process.exit(1);
}
const isLocalHttp =
  parsedUrl.protocol === 'http:' && (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1');
if (parsedUrl.protocol !== 'https:' && !isLocalHttp) {
  console.error('DRIFT_BRIDGE_URL must use https:// (or http://localhost for local testing).');
  process.exit(1);
}

const body = readFileSync(snapshotPath, 'utf8');
if (Buffer.byteLength(body, 'utf8') > 512 * 1024) {
  console.error('Snapshot payload exceeds the 512 KB decision-bridge limit.');
  process.exit(1);
}
JSON.parse(body);
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

const res = await fetch(url, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Drift-Signature': signature,
    'X-Drift-Timestamp': timestamp,
  },
  body,
});

const text = await res.text().catch(() => '');
if (!res.ok) {
  console.error(`Bridge sync failed: ${res.status} ${text.slice(0, 200)}`);
  process.exit(1);
}
console.log(`Bridge sync ok: ${res.status} ${text.slice(0, 200)}`);
