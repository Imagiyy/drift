export const pullRequests = [
  {
    branch: 'feat/PAY-1-direct-ledger-http',
    title: 'PAY-1 Billing: call Ledger REST API directly to post invoices',
    description: 'Replaces Kafka command publish with a direct synchronous POST to Ledger.',
    expect: 'conflict: ADR-004',
    files: {
      'services/billing/invoicePublisher.ts': `export interface InvoiceCommand {
  paymentId: string;
  merchantId: string;
  amountMinor: number;
  currency: string;
}

export async function postInvoiceToLedger(ledgerBaseUrl: string, cmd: InvoiceCommand): Promise<void> {
  const res = await fetch(\`\${ledgerBaseUrl}/v1/ledger/entries\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!res.ok) throw new Error(\`Ledger REST error: \${res.status}\`);
}
`,
    },
  },
  {
    branch: 'feat/PAY-2-mongodb-onboarding-docs',
    title: 'PAY-2 Store merchant onboarding documents in MongoDB',
    description: 'Adds MongoDB client and collection for merchant onboarding payloads.',
    expect: 'conflict: ADR-001',
    files: {
      'services/onboarding/documentStore.ts': `import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGO_URL ?? 'mongodb://localhost:27017');

export async function saveOnboardingRecord(merchantId: string, docs: Record<string, unknown>): Promise<void> {
  await client.connect();
  await client.db('lumen_onboarding').collection('merchant_docs').insertOne({
    merchantId,
    docs,
    createdAt: new Date(),
  });
}
`,
    },
  },
  {
    branch: 'feat/PAY-8-jsonb-country-fields',
    title: 'PAY-8 Add JSONB column for country-specific onboarding fields',
    description: 'Uses a PostgreSQL JSONB column and GIN index per ADR-001.',
    expect: 'clean',
    files: {
      'services/onboarding/countryFields.sql': `ALTER TABLE merchant_onboarding
  ADD COLUMN country_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX idx_merchant_onboarding_country_meta
  ON merchant_onboarding USING GIN (country_metadata);
`,
    },
  },
];

