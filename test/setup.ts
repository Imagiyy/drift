import { beforeEach, vi } from 'vitest';
import {
  FakeInvocationError,
  FakeInvocationErrorCode,
  FakeQueue,
  mockChat,
  mockExecuteRaw,
  mockGetAppContext,
  mockMigrationRunner,
  mockPrepare,
  mockRequestBitbucket,
  mockRequestConfluence,
  mockRequestGraph,
  mockRequestJira,
  mockRequestTeamworkGraph,
  resetForgeMocks,
} from './helpers/forgeMocks';

const asClient = () => ({
  requestConfluence: mockRequestConfluence,
  requestJira: mockRequestJira,
  requestBitbucket: mockRequestBitbucket,
  requestTeamworkGraph: mockRequestTeamworkGraph,
  requestGraph: mockRequestGraph,
});

vi.mock('@forge/api', () => ({
  default: {
    asApp: asClient,
    asUser: asClient,
  },
  getAppContext: mockGetAppContext,
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, str, i) => acc + str + (i < values.length ? String(values[i]) : ''), ''),
  assumeTrustedRoute: (url: string) => url,
}));

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: mockPrepare,
    executeRaw: mockExecuteRaw,
  },
  migrationRunner: mockMigrationRunner,
}));

vi.mock('@forge/llm', () => ({
  chat: mockChat,
}));

vi.mock('@forge/events', () => ({
  Queue: FakeQueue,
  InvocationError: FakeInvocationError,
  InvocationErrorCode: FakeInvocationErrorCode,
}));

beforeEach(() => {
  resetForgeMocks();
});
