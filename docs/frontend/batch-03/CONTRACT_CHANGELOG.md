# Batch 03 contract changelog

## Baselines

The expected distributed `Min-Ila-Reports/openapi.target.json` and `Min-Ila-Reports/FRONTEND_INTEGRATION.md` were absent. The comparison uses the [repository OpenAPI snapshot](baseline/openapi.json), [integration notes](baseline/FRONTEND_INTEGRATION.md), [Postman snapshot](baseline/postman_collection.json) and Phase 9’s design overlay. Differences from the distributed frontend handoff remain unverified.

## Develop integration candidate

Orders exposes seven Customer bearer operations and Quotes adds five, including the ORD-01 recovery command. Existing Customer paths and Staff session, CSRF and grants retain their Batch 03 behavior. The full contract covers 107 operations. The default composition mounts 70, including 30 Admin operations with closed admission.

All five Pricing operations now use the Staff session cookie and current TOTP assurance. Remove the legacy bearer header from Pricing clients and send the session CSRF token and portal Origin on writes. The exact Admin `ALL` grants, DTOs, write idempotency, standalone retirement conflict and read-only taxes remain in the contract. Production Pricing admission is closed. The Customer Quotes API exposes request, history, detail and rejection. Production quote issuance remains closed pending Finance policy.

Historical Catalog action labels remain visible in Audit metadata. Authorized Audit detail reads expose only approved change fields. New Pricing audit events retain structured rate facts and omit submitted free text.

## Changes affecting clients

| Affected operations                                                                     | Change                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 46 target Admin operations and three shared `/me` operations                            | Staff uses the local session cookie and exact origin plus CSRF on unsafe requests. This supersedes historical Staff bearer descriptions. Customer bearer admission on shared operations stays available.                                                         |
| Credential-protected operations                                                         | Mixed Staff browser and bearer mechanisms return `400 INVALID_AUTHORIZATION_HEADER`. Duplicate bearer fields retain the invalid-header rejection.                                                                                                                |
| `GET /v1/admin/customers`                                                               | Supports Phase 9’s `name` filter and optional `firstName` and `lastName` field filters. Supplied filters combine with AND. Names are literal case-insensitive matches with wildcard escaping.                                                                    |
| `GET /v1/admin/customers` and `GET /v1/admin/customers/{userId}`                        | `providerOperation` reports the latest durable account intent. Existing safe names, local ID, status and creation time remain the projection.                                                                                                                    |
| `POST /v1/admin/audit-events/{eventId}/details`                                         | Registered changes and reason codes are projected from typed Audit facts. `changedFields` is a sorted comma-separated allowlist. Recovery attribution uses the trusted role and operator reference only for registered recovery events.                          |
| `POST /v1/staff-auth/totp/enrollment` and `POST /v1/staff-auth/totp/enrollment/confirm` | Setup is restricted to verified current onboarding or the exact authorized recovery marker. Ordinary activated accounts are expected to hold their existing factor. The approved schema records initial enrollment at activation. A missing factor stays denied. |
| `POST /v1/admin/files/{fileId}/finalize` and `GET /v1/admin/files/{fileId}`             | File processing is a state field. A trusted delivery URL is optional and is omitted when original or scan evidence cannot be confirmed. Multipart input still uses the original declared metadata.                                                               |
| `POST /v1/staff-auth/login` and Staff workflow views                                    | Login accepts an absent body or a permitted destination. Auth0 navigation, flow expiry, TOTP challenges, session deadlines and CSRF are explicit.                                                                                                                |
| `POST /v1/staff-onboarding/phone/send-otp`                                              | Uses the narrow Staff response with `resendAfterSeconds` from the Phase 9 DTO register. The sample overlay referenced a legacy Customer component with additional fields. The Customer OTP schema remains in use on its own routes.                              |
| Staff and Customer lifecycle operations                                                 | Suspension and deactivation commit local status with an asynchronous work-state projection. Staff reactivation returns 202 and a Staff detail polling location. Customer suspension requires explicit acknowledgment.                                            |
| Warehouses and Staff assignment                                                         | Phase 9 and the existing Inventory rule check paired coordinates before enabling assignment eligibility. Operational activation is a separate flag. Both flags remain false on create.                                                                           |

The [target](openapi.target.json) and [current](openapi.current.json) documents have separate route inventories. Batch 03 compares HTTP method, path, operation ID, declared success status and design grant against both Nest compositions, checks schema references, and verifies Postman operation parity. The controlled Swagger snapshot also shows which body and response declarations originate from controllers. Runtime payload and error verification is tracked by the [live verification plan](LIVE_VERIFICATION.md).

## Audit remediation contract changes

| Surface | Change |
| --- | --- |
| `GET /v1/staff-auth/context` | A definitively invalid flow cookie can be replaced with a fresh, anonymous `START` flow and CSRF token. Staff requests through a trusted proxy accept an explicit HTTPS port 443. Origin matching remains exact. |
| Service unavailability | Six approved service codes now reach the HTTP client in the existing sanitized 503 envelope. See the [public error registry](../../../API_ERROR_CODES.md). |
| `GET /v1/health/ready` | Readiness includes build-compatible PostgreSQL migration history and schema checks. Incompatible state returns the existing `503 NOT_READY` response. |
| Availability | An appointment starting at the current instant is excluded from returned windows, matching booking eligibility. |
| `POST /v1/orders/{orderId}/recover-for-rescheduling` | New Customer bearer command (ORD-01), mounted by default. Requires `orders.update` OWN, `expectedVersion` and `Idempotency-Key`. An `AWAITING_APPROVAL` order with no accepted quote and a saved appointment that has started returns to `DRAFT` under the same ID and the next version. Saved windows are cleared. The active quote becomes `SUPERSEDED`, or `EXPIRED` past its own expiry, and cannot be accepted. A development inspection result is cleared. Conflicts: `ORDER_VERSION_CONFLICT`, `ORDER_RECOVERY_NOT_ELIGIBLE`, `ORDER_APPOINTMENT_NOT_EXPIRED`, `ORDER_RECOVERY_DRAFT_EXISTS`, `ORDER_RECOVERY_CONFLICT`. |
| `GET /v1/orders/{orderId}/timeline` | Can include a `STATUS_CHANGED` event from `AWAITING_APPROVAL` to `DRAFT` after recovery. |
| Customer Demo | Quote issuance, assessment, acceptance and timeline are described using the enabled composition. Four demo-only operations are marked as nonproduction in the combined target. The Staff release configuration is unchanged. |

The [combined OpenAPI target](../customer-demo/openapi.target.json) and [combined Postman collection](../customer-demo/postman.target.json) are for controlled local integration.
