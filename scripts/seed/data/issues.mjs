// Demo Jira issues for "Lumen Pay".
// conflict: what Drift should catch. none: control issues that must NOT be flagged.
export const issues = [
  {
    summary: 'Billing: call Ledger REST API directly to post invoice entries',
    description:
      'Waiting for Kafka adds latency to invoice finalisation. Proposal: Billing calls POST /ledger/entries on the Ledger service synchronously after an invoice is finalised, and retries on 5xx.',
    expect: 'conflict: ADR-004',
  },
  {
    summary: 'Store merchant onboarding documents in MongoDB',
    description:
      'Onboarding payloads vary per country. Spin up a MongoDB cluster for the onboarding service and store KYC submissions and merchant profiles there.',
    expect: 'conflict: ADR-001',
  },
  {
    summary: 'Extend access token lifetime to 24 hours for mobile app',
    description:
      'Mobile users complain about being logged out. Change the access token TTL from 15 minutes to 24 hours for the iOS and Android apps.',
    expect: 'conflict: security standards',
  },
  {
    summary: 'Add GraphQL endpoint to public merchant API',
    description:
      'Merchants want flexible queries. Expose a public GraphQL endpoint at api.lumenpay.example/graphql alongside REST.',
    expect: 'conflict: API guidelines',
  },
  {
    summary: 'Debug logging for failed card payments',
    description:
      'To debug declines, log the full request payload including cardholder name, card number and email when a card payment fails.',
    expect: 'conflict: security standards (PII logging)',
  },
  {
    summary: 'Use float for FX conversion amounts in payouts API',
    description:
      'Return converted payout amounts as decimal numbers (e.g. 12.34) in the /v2/payouts response for readability.',
    expect: 'risk/conflict: API guidelines (minor units)',
  },
  {
    summary: 'Add dark mode toggle to customer dashboard',
    description:
      'Add a dark mode toggle in settings using CSS variables. Persist the preference in local storage. Strings go through i18n.',
    expect: 'none',
  },
  {
    summary: 'Add JSONB column for country-specific onboarding fields',
    description:
      'Add a JSONB column country_fields to the merchants table in PostgreSQL to hold country-specific KYC fields.',
    expect: 'none (complies with ADR-001)',
  },
];
