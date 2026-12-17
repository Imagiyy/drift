# ADR-001: PostgreSQL is our system of record

## Status
Accepted (2025-03-12). Owner: Platform team.

## Context
We evaluated PostgreSQL, MongoDB and DynamoDB for ledger, billing and customer data. We need strong transactional guarantees for money movement.

## Decision
We use PostgreSQL as the system of record for all ledger, billing and customer data.
New services must not introduce MongoDB or any other document database for transactional data.
Analytics workloads read from the warehouse replica, never from the primary database.

## Consequences
Teams needing flexible schemas should use JSONB columns in PostgreSQL.

