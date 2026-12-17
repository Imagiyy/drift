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
export async function decisionBridge(req: StaticWebTriggerRequest): Promise<StaticWebTriggerResponse> {
  const secret = process.env.DRIFT_BRIDGE_SECRET ?? '';
  const rawBody = req.body ?? '';
  const valid = verifyHmacSignature({
    secret,
    signatureHeader: readHeader(req.headers, 'x-drift-signature'),
    timestampHeader: readHeader(req.headers, 'x-drift-timestamp'),
    body: rawBody,
  });

  if (!valid) {
    log.warn('bridge.webhook.unauthorized', { hasSecret: Boolean(secret) });
    return { outputKey: 'unauthorized' };
  }

  try {
    const parsed: unknown = JSON.parse(rawBody);
    await applyDecisionSnapshotSync(parsed);
    return { outputKey: 'synced' };
  } catch (e) {
    log.warn('bridge.webhook.invalid', { error: errMessage(e) });
    return { outputKey: 'bad-request' };
  }
}

