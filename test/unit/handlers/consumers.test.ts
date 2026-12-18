import { InvocationError, InvocationErrorCode } from '@forge/events';
import { describe, expect, it } from 'vitest';
import { briefConsumer } from '../../../src/handlers/consumers/brief';
import { checkIssueConsumer } from '../../../src/handlers/consumers/checkIssue';
import { checkPullRequestConsumer } from '../../../src/handlers/consumers/checkPullRequest';
import { indexPageConsumer } from '../../../src/handlers/consumers/indexPage';
import { runMigrationsConsumer } from '../../../src/handlers/consumers/migrations';
import { retryFor } from '../../../src/handlers/consumers/retry';
import { staleConsumer } from '../../../src/handlers/consumers/stale';
import {
  mockMigrationRunner,
  mockRequestBitbucket,
  mockRequestConfluence,
  mockRequestJira,
} from '../../helpers/forgeMocks';

describe('consumer retry and error handling', () => {
  it('classifies 429 and quota errors as upstream rate limits with 120s backoff', () => {
    const err = retryFor(new Error('FORGE_LLMS_USAGE_QUOTA_EXCEEDED 429')) as unknown as {
      retryAfter?: number;
      retryReason?: string;
      retryData?: unknown;
    };
    expect(err).toBeInstanceOf(InvocationError);
    expect(err.retryAfter).toBe(120);
    expect(err.retryReason).toBe(InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED);
    expect(err.retryData).toEqual({});
  });

  it('classifies transient failures with 30s retry backoff', () => {
    const err = retryFor(new Error('ECONNRESET')) as unknown as {
      retryAfter?: number;
      retryReason?: string;
      retryData?: unknown;
    };
    expect(err).toBeInstanceOf(InvocationError);
    expect(err.retryAfter).toBe(30);
    expect(err.retryReason).toBe(InvocationErrorCode.FUNCTION_RETRY_REQUEST);
    expect(err.retryData).toEqual({});
  });

  it('returns InvocationError instead of throwing from indexPageConsumer and checkIssueConsumer', async () => {
    mockRequestConfluence.mockRejectedValueOnce(new Error('429 RATE_LIMIT_EXCEEDED'));
    const idxErr = await indexPageConsumer({ body: { pageId: 'p-1' } } as never);
    expect(idxErr).toBeInstanceOf(InvocationError);

    mockRequestJira.mockRejectedValueOnce(new Error('503 Service Unavailable'));
    const chkErr = await checkIssueConsumer({ body: { issueKey: 'PAY-1' } } as never);
    expect(chkErr).toBeInstanceOf(InvocationError);

    mockRequestJira.mockRejectedValueOnce(new Error('429 RATE_LIMIT_EXCEEDED'));
    const briefErr = await briefConsumer({ body: { issueKey: 'PAY-1' } } as never);
    expect(briefErr).toBeInstanceOf(InvocationError);

    mockRequestBitbucket.mockRejectedValueOnce(new Error('503 Service Unavailable'));
    const prErr = await checkPullRequestConsumer({
      body: { workspace: 'ws', repoSlug: 'lumen-payments', prId: 7 },
    } as never);
    expect(prErr).toBeInstanceOf(InvocationError);

    mockRequestBitbucket.mockRejectedValueOnce(new Error('429 RATE_LIMIT_EXCEEDED'));
    const staleErr = await staleConsumer({
      body: { kind: 'pr-merged', workspace: 'ws', repoSlug: 'lumen-payments', prId: 7 },
    } as never);
    expect(staleErr).toBeInstanceOf(InvocationError);

    mockMigrationRunner.run.mockRejectedValueOnce(new Error('503 DDL quota exceeded'));
    const migErr = await runMigrationsConsumer();
    expect(migErr).toBeInstanceOf(InvocationError);
  });
});
