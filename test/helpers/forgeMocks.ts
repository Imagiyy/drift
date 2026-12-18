import { vi } from 'vitest';

export interface FakeQueuePush {
  queueKey: string;
  events: unknown[];
}

export const queuePushes: FakeQueuePush[] = [];

export class FakeQueue {
  constructor(private readonly opts: { key: string }) {}
  async push(payload: unknown): Promise<void> {
    const events = Array.isArray(payload) ? payload : [payload];
    queuePushes.push({ queueKey: this.opts.key, events });
  }
}

export class FakeInvocationError extends Error {
  readonly retryAfter?: number;
  readonly retryReason?: string;
  readonly retryData?: unknown;
  constructor(opts: { retryAfter?: number; retryReason?: string; retryData?: unknown } = {}) {
    super(opts.retryReason ?? 'InvocationError');
    this.retryAfter = opts.retryAfter;
    this.retryReason = opts.retryReason;
    this.retryData = opts.retryData;
  }
}

export const FakeInvocationErrorCode = {
  FUNCTION_RETRY_REQUEST: 'FUNCTION_RETRY_REQUEST',
  FUNCTION_UPSTREAM_RATE_LIMITED: 'FUNCTION_UPSTREAM_RATE_LIMITED',
} as const;

export const mockChat = vi.fn();
export const mockRequestConfluence = vi.fn();
export const mockRequestJira = vi.fn();
export const mockRequestBitbucket = vi.fn();
export const mockRequestTeamworkGraph = vi.fn();
export const mockRequestGraph = vi.fn();
export const mockExecuteRaw = vi.fn(async (): Promise<{ rows: unknown[] }> => ({ rows: [] }));
export const mockPrepare = vi.fn((_query?: string) => {
  const bound = {
    execute: vi.fn(async (): Promise<{ rows: unknown }> => ({ rows: [] })),
  };
  return {
    bindParams: vi.fn((..._args: unknown[]) => bound),
    execute: bound.execute,
  };
});

export const mockGetAppContext = vi.fn(() => ({
  installationAri: { installationId: 'test-install' },
}));

export const mockMigrationRunner = {
  enqueue: vi.fn(() => mockMigrationRunner),
  run: vi.fn(async () => [] as string[]),
};

export function resetForgeMocks(): void {
  queuePushes.length = 0;
  mockChat.mockReset();
  mockRequestConfluence.mockReset();
  mockRequestJira.mockReset();
  mockRequestBitbucket.mockReset();
  mockRequestTeamworkGraph.mockReset();
  mockRequestGraph.mockReset();
  mockExecuteRaw.mockClear();
  mockPrepare.mockClear();
  mockMigrationRunner.enqueue.mockClear();
  mockMigrationRunner.run.mockClear();
  mockGetAppContext.mockReset();
  mockGetAppContext.mockImplementation(() => ({
    installationAri: { installationId: 'test-install' },
  }));
}
