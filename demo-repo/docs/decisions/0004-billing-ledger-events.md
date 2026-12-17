# ADR-004: Billing and Ledger communicate only through events

## Status
Accepted (2025-06-02).

## Context
In Q1 2025 a synchronous REST call from Billing to Ledger caused a 47-minute outage when Ledger was slow (INC-212).

## Decision
The Billing service must never call the Ledger service directly over HTTP or gRPC.
All Billing to Ledger interactions go through the payments event bus (Kafka topic `ledger.commands.v1`).
Every event consumer must be idempotent and keyed by `payment_id`.

