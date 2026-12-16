import { InvocationError, InvocationErrorCode } from '@forge/events';
import { errMessage } from '../../lib/log';

/**
 * Forge retries a consumer when it *returns* an InvocationError. Rate limits
 * (429 from Forge LLM or REST) back off longer; other errors retry with the
 * platform's exponential backoff, capped at 4 retries by Forge.
 */
export function retryFor(e: unknown): InvocationError {
  const rateLimited = /\b429\b|RATE_LIMIT|TOKEN_LIMIT|USAGE_QUOTA/i.test(errMessage(e));
  return new InvocationError(
    rateLimited
      ? { retryAfter: 120, retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED, retryData: {} }
      : { retryAfter: 30, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST, retryData: {} },
  );
}
