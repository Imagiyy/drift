import { createHmac, timingSafeEqual } from 'node:crypto';

const DEFAULT_MAX_SKEW_SECONDS = 300;

export function signHmacPayload(secret: string, timestamp: string, body: string): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `sha256=${digest}`;
}

export interface VerifyHmacInput {
  secret: string;
  signatureHeader?: string | null;
  timestampHeader?: string | null;
  body: string;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}

/**
 * Verify `X-Drift-Signature` (`sha256=<hex>`) and `X-Drift-Timestamp` (epoch seconds)
 * using constant-time comparison and replay-window validation.
 */
export function verifyHmacSignature(input: VerifyHmacInput): boolean {
  const { secret, signatureHeader, timestampHeader, body } = input;
  if (!secret || !signatureHeader || !timestampHeader) return false;

  const trimmedTs = timestampHeader.trim();
  if (!/^\d+$/.test(trimmedTs)) return false;
  const tsNum = Number(trimmedTs);
  if (!Number.isSafeInteger(tsNum) || tsNum <= 0) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxSkew = input.maxSkewSeconds ?? DEFAULT_MAX_SKEW_SECONDS;
  if (Math.abs(now - tsNum) > maxSkew) return false;

  const expected = signHmacPayload(secret, trimmedTs, body);
  const actual = signatureHeader.trim();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
