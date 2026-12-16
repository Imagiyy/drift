// Demo Confluence pages for the fictional company "Lumen Pay".
export const pages = [
  {
    title: 'ADR-001: PostgreSQL is our system of record',
    body: `
<h2>Status</h2><p>Accepted (2025-03-12). Owner: Platform team.</p>
<h2>Context</h2><p>We evaluated PostgreSQL, MongoDB and DynamoDB for ledger, billing and customer data. We need strong transactional guarantees for money movement.</p>
<h2>Decision</h2>
<p>We use PostgreSQL as the system of record for all ledger, billing and customer data.</p>
<p>New services must not introduce MongoDB or any other document database for transactional data.</p>
<p>Analytics workloads read from the warehouse replica, never from the primary database.</p>
<h2>Consequences</h2><p>Teams needing flexible schemas should use JSONB columns in PostgreSQL.</p>`,
  },
  {
    title: 'ADR-004: Billing and Ledger communicate only through events',
    body: `
<h2>Status</h2><p>Accepted (2025-06-02).</p>
<h2>Context</h2><p>In Q1 2025 a synchronous REST call from Billing to Ledger caused a 47-minute outage when Ledger was slow (INC-212).</p>
<h2>Decision</h2>
<p>The Billing service must never call the Ledger service directly over HTTP or gRPC.</p>
<p>All Billing to Ledger interactions go through the payments event bus (Kafka topic <code>ledger.commands.v1</code>).</p>
<p>Every event consumer must be idempotent and keyed by <code>payment_id</code>.</p>`,
  },
  {
    title: 'Security standards: authentication and secrets',
    body: `
<h2>Tokens</h2>
<p>Access tokens expire after 15 minutes. Refresh tokens are rotated on every use and expire after 7 days.</p>
<p>We do not issue long-lived API keys to end users; integrations use OAuth 2.0 client credentials.</p>
<h2>Secrets</h2>
<p>Secrets are stored only in Vault. Secrets must never be committed to git or placed in environment files in the repository.</p>
<h2>Logging</h2>
<p>PII (names, emails, card numbers, IBANs) is never written to application logs. Use the <code>redact()</code> helper.</p>`,
  },
  {
    title: 'API guidelines',
    body: `
<p>All public APIs are versioned in the URL path under <code>/v{n}</code>. Breaking changes require a new major version, and the previous version is supported for at least 12 months.</p>
<p>We decided against GraphQL for the public API; public APIs are REST with JSON. GraphQL is allowed only for the internal back-office BFF.</p>
<p>All list endpoints use cursor-based pagination. Offset pagination is not allowed on public APIs.</p>
<p>Monetary amounts are represented as integer minor units (e.g. cents) with an ISO 4217 currency code, never as floating point numbers.</p>`,
  },
  {
    title: 'Frontend conventions',
    body: `
<p>The customer dashboard is built with React and TypeScript. We use TanStack Query for server state; we chose not to adopt Redux for new code.</p>
<p>All user-facing strings go through the i18n layer; hard-coded English strings are not allowed in components.</p>
<p>We support the latest two versions of Chrome, Firefox, Safari and Edge.</p>`,
  },
  {
    title: 'Team rituals and meeting notes (Nov)',
    body: `
<p>Standup moved to 9:45. Retro every second Thursday.</p>
<p>Open question: should we try trunk-based development? Not decided yet; revisit in January.</p>
<p>TODO: Priya to share the on-call rotation spreadsheet.</p>`,
  },
];
