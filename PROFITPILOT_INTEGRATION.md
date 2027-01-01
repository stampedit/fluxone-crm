# Future FluxOne ↔ ProfitPilot Integration Contract

This document is a safety contract only. It does **not** activate a production ProfitPilot integration.

## Purpose

When a FluxOne lead is marked `won`, a future authorized workflow may create or update the corresponding ProfitPilot client and prepare service scheduling/billing data without duplicate or corrupted records.

## Required preconditions

Do not integrate until all of the following are true:

1. ProfitPilot exposes a documented, authenticated API or stable server action for client creation/update.
2. ProfitPilot supports idempotency keys or a unique external-source reference.
3. Both applications use the same verified account/workspace mapping.
4. Contract value, billing frequency, service address and start date are explicit owner-confirmed fields.
5. The integration can be tested against a staging ProfitPilot workspace with rollback or safe deletion.
6. No production write occurs without owner or authorized-admin confirmation.

## Proposed source-of-truth mapping

FluxOne remains the customer-acquisition source. ProfitPilot becomes the service operations/billing system after contract close.

| FluxOne field | ProfitPilot target | Rules |
| --- | --- | --- |
| `leads.id` | external acquisition reference / idempotency key | Required to prevent duplicates. |
| `business_name` | client business name | Required. |
| `contact_name` or `primary_contact_name` | primary contact name | Optional but recommended. |
| `email` or `primary_contact_email` | primary contact email | Must already exist; never fabricate. |
| `phone` or `primary_contact_phone` | primary contact phone | Optional. |
| `address`, `city`, `state`, `zip` | service/billing address | Owner must confirm before transfer. |
| `monthly_recurring_revenue` | recurring contract amount | Transfer only after owner confirmation. |
| `proposal_value` | proposed/quoted value | Reference only unless explicitly accepted. |
| `won_at` | contract start/sale date reference | Do not treat as service start date unless confirmed. |
| `won_reason` | internal acquisition note | Optional; do not send sensitive sales notes to customer-facing records. |

## Duplicate prevention

ProfitPilot writes must include a deterministic external reference such as:

```text
fluxone:lead:<lead uuid>
```

Before creating a client, the integration must search ProfitPilot by that external reference and by normalized business name plus normalized address. If either matches, it must stop for human reconciliation rather than creating a duplicate.

## Safe workflow

1. Owner marks a FluxOne lead `won` and enters confirmed monthly recurring revenue.
2. FluxOne displays a “Prepare ProfitPilot client” review screen or agent action.

3. The owner confirms business name, contacts, service address, amount, frequency and service start date.
4. FluxOne sends one idempotent create/update request to ProfitPilot.
5. ProfitPilot returns its client ID.
6. FluxOne stores only the ProfitPilot client reference and synchronization status; it does not duplicate operational billing data.
7. Failures remain visible and retryable only while no ambiguous remote write occurred.

## Explicitly prohibited

- Automatic writes merely because a status changed.
- Creating clients from estimated pipeline value without owner confirmation.
- Overwriting existing ProfitPilot client, invoice, schedule or payment data.
- Sharing FluxOne service-role keys or database access with ProfitPilot.
- Importing ProfitPilot data back into FluxOne without field-level validation.
- Production activation before staging verification and owner approval.

## Future implementation boundary

A safe implementation should expose a narrow FluxOne action such as `prepare_profitpilot_client` that returns a review payload. A separate explicit `confirm_profitpilot_client` action should perform the external write. Until ProfitPilot's interface is verified, neither action should perform production writes.
