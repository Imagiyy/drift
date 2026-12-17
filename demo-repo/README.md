# Lumen Pay

Demo payments monorepo for **Drift**.

- `docs/decisions/` — Architecture Decision Records synced automatically by Drift (Option D).
- `services/billing/` — Invoice & charge orchestration (must communicate with Ledger only over Kafka events).
- `services/ledger/` — Ledger command consumer.

