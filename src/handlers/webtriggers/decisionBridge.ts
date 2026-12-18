import { createHash } from 'node:crypto';
import * as repo from '../../db/repo';
import { verifyHmacSignature } from '../../lib/hmac';
import { errMessage, log } from '../../lib/log';
import { applyDecisionSnapshotSync } from '../../services/bridge';

export interface StaticWebTriggerRequest {
  body?: string;
  headers?: Record<string, string | string[] | undefined>;
}

export interface StaticWebTriggerResponse {
  outputKey: 'synced' | 'unauthorized' | 'bad-request';
}

function readHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target) continue;
    return Array.isArray(v) ? v[0] : v;
  }
  return undefined;
}

/**
 * Inbound HMAC-verified static web trigger allowing an authenticated sync job
 * to push Confluence decision snapshots into a Bitbucket install's Forge SQL
 * without opening outbound `permissions.external` egress.
 */
const MAX_BRIDGE_BODY_BYTES = 512 * 1024;

export async function decisionBridge(req: StaticWebTriggerRequest): Promise<StaticWebTriggerResponse> {
  const secret = process.env.DRIFT_BRIDGE_SECRET ?? '';
  const rawBody = req.body ?? '';
  const bodyBytes = Buffer.byteLength(rawBody, 'utf8');
  if (bodyBytes > MAX_BRIDGE_BODY_BYTES) {
    log.warn('bridge.webhook.too_large', { bytes: bodyBytes });
    return { outputKey: 'bad-request' };
  }
  const signatureHeader = readHeader(req.headers, 'x-drift-signature');
  const timestampHeader = readHeader(req.headers, 'x-drift-timestamp');
  const valid = verifyHmacSignature({
    secret,
    signatureHeader,
    timestampHeader,
    body: rawBody,
  });

  if (!valid) {
    log.warn('bridge.webhook.unauthorized', { hasSecret: Boolean(secret) });
    return { outputKey: 'unauthorized' };
  }

  // Prevent replay of captured signed requests within the 300s timestamp window.
  const replayId = createHash('sha256')
    .update(`bridge-replay\0${(timestampHeader ?? '').trim()}\0${(signatureHeader ?? '').trim()}`)
    .digest('hex')
    .slice(0, 32);
  const firstSeen = await repo.claimAudit({
    id: replayId,
    actorAccountId: 'decision-bridge',
    action: 'bridge.webhook_seen',
    targetType: 'webtrigger',
    targetId: replayId,
    details: { timestamp: (timestampHeader ?? '').trim() },
  });
  if (!firstSeen) {
    log.warn('bridge.webhook.replayed', { replayId });
    return { outputKey: 'unauthorized' };
  }

  try {
    const parsed: unknown = JSON.parse(rawBody);
    await applyDecisionSnapshotSync(parsed);
    return { outputKey: 'synced' };
  } catch (e) {
    await repo.deleteAuditById(replayId);
    log.warn('bridge.webhook.invalid', { error: errMessage(e) });
    return { outputKey: 'bad-request' };
  }
}
