import { describe, expect, it } from 'vitest';
import { signHmacPayload, verifyHmacSignature } from '../../../src/lib/hmac';

describe('HMAC verification', () => {
  const secret = 'test-bridge-secret';
  const body = JSON.stringify({ decisions: [{ id: 'd-1' }] });

  it('accepts a valid signature inside the clock skew window', () => {
    const now = 1_700_000_000;
    const ts = String(now - 30);
    const sig = signHmacPayload(secret, ts, body);

    expect(
      verifyHmacSignature({
        secret,
        signatureHeader: sig,
        timestampHeader: ts,
        body,
        nowSeconds: now,
      }),
    ).toBe(true);
  });

  it('rejects tampered body, wrong secret, missing headers, and expired timestamps', () => {
    const now = 1_700_000_000;
    const ts = String(now);
    const sig = signHmacPayload(secret, ts, body);

    expect(
      verifyHmacSignature({ secret, signatureHeader: sig, timestampHeader: ts, body: body + ' ', nowSeconds: now }),
    ).toBe(false);
    expect(
      verifyHmacSignature({ secret: 'wrong', signatureHeader: sig, timestampHeader: ts, body, nowSeconds: now }),
    ).toBe(false);
    expect(
      verifyHmacSignature({ secret, signatureHeader: 'sha256=bad', timestampHeader: ts, body, nowSeconds: now }),
    ).toBe(false);
    expect(
      verifyHmacSignature({ secret, signatureHeader: sig, timestampHeader: String(now - 600), body, nowSeconds: now }),
    ).toBe(false);
    expect(
      verifyHmacSignature({ secret, signatureHeader: undefined, timestampHeader: ts, body, nowSeconds: now }),
    ).toBe(false);
    expect(
      verifyHmacSignature({
        secret,
        signatureHeader: signHmacPayload(secret, `${now}.5`, body),
        timestampHeader: `${now}.5`,
        body,
        nowSeconds: now,
      }),
    ).toBe(false);
    expect(
      verifyHmacSignature({
        secret,
        signatureHeader: signHmacPayload(secret, `0x${now.toString(16)}`, body),
        timestampHeader: `0x${now.toString(16)}`,
        body,
        nowSeconds: now,
      }),
    ).toBe(false);
  });
});
