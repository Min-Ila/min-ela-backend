# Min-Ila frontend integration, Batch 03

The Batch 03 Staff target covers 107 operations, including 51 under `/v1/admin`. The default application mounts 70 operations, including 30 Admin operations with closed gates. The combined local target covers 111 operations with the four nonproduction Customer Demo routes. [Staff target](openapi.target.json) · [Default mount](openapi.current.json) · [Controlled Staff Swagger](openapi.controlled.json) · [Combined target](../customer-demo/openapi.target.json) · [Contract changelog](CONTRACT_CHANGELOG.md)

Use the [machine-readable verification inventory](contract-verification.json) to compare routes, authorization, release gates, schema declarations and Postman coverage with an external handoff. The inventory includes fingerprints for the target operations and components.

## Origins and credentials

- Public routes and Customer routes use the public API origin as their base. Each versioned path already starts with `/v1`. Send the Customer Auth0 API access token as `Authorization: Bearer …` on Customer routes that require it. The Customer application and connection must be supported by the existing Customer policy.
- Serve the Staff API beneath the exact Staff Portal HTTPS host, such as through a same-origin proxy. Keep Customer requests on their own origin where feasible. For Staff requests use browser credentials and omit `Authorization`. An attempt with both Staff cookies and a bearer header returns `400 INVALID_AUTHORIZATION_HEADER`. Duplicate or malformed credentials can also fail authentication.
- Staff receives host-only `__Host-staff_flow` and `__Host-staff_session` cookies. They use `Secure`, `HttpOnly`, `SameSite=Lax` and `Path=/`. The server checks the origin on unsafe browser requests and requires the flow- or session-bound `X-CSRF-Token`. Use the token from the latest view after cookie rotation. Never store cookies, CSRF values, OTPs, invitation credentials or setup URIs in logs, telemetry or durable browser storage.
- Shared `/v1/me` operations use the current admitted credential. Staff writes require the session cookie and CSRF. A Staff Auth0 bearer cannot enter the shared business routes.

## Staff navigation and onboarding

1. Use `GET /v1/staff-auth/context` to obtain the short-lived flow and its CSRF token. For invitations, make a deliberate `POST /v1/staff-onboarding/accept` with the token. The onboarding link puts its verifier in the fragment. Remove the fragment from browser history after reading it.
2. For onboarding, follow the state in `FlowView.step`. Auth0 password setup starts at `POST /v1/staff-onboarding/password` and returns an allowlisted navigation URL. Start a fresh interactive login through `POST /v1/staff-auth/login`. Use top-level navigation for the returned Auth0 URL. The callback is browser-bound and returns an allowlisted 303 redirect.
3. Confirm email and phone through their independent proof steps. SMTP acceptance changes the invitation delivery state and does not establish ownership. After eligibility, the server permits restricted TOTP enrollment. Keep the QR or setup URI in memory and use six ASCII digits with a 30-second authenticator period. Confirm the challenge and wait for the activation step.
4. Call activation with a stable `Idempotency-Key`. The response includes a UUID user ID and a decimal-string employee number. A fresh login and operational TOTP are required after activation.
5. For an active account, complete interactive Auth0 sign-in, start the TOTP challenge and submit the matching challenge ID plus code. Use the independent browser-bound session after a successful admission. If recovery applies, the flow guides the user to the current restricted recovery reenrollment step or shows that recovery authorization is required. An expired recovery authorization leaves the account closed.

A definitive stale flow can restart at `START` with a replacement cookie and CSRF token. Keep a single context initialization in flight and use the fresh token for subsequent writes. Follow the admitted session endpoint once signed in. If the context endpoint returns 503, surface temporary unavailability and keep the current credential until a later context check succeeds.

## Staff session

`GET /v1/staff-auth/session` returns the admitted user, role, session ID, idle deadline, absolute deadline, MFA deadline and current CSRF token. Inspect it on focus and after connectivity returns. `POST /v1/staff-auth/session/continue` records eligible activity. Deadlines are enforced server-side. `DELETE /v1/staff-auth/session` revokes the presented session with CSRF protection and returns 204. An expired or revoked session requires a new interactive login followed by TOTP.

## Admin authorization and mutations

The target contract marks the release slice and exact grant for each Admin operation. The application checks the current ADMIN role and required persisted `ALL` scope. A protected disclosure commits its Audit fact before returning values. Treat `403` as a denial even when a button was enabled from an earlier permissions screen.

Use one idempotency key per logical operation when required. Retry with the same key and exactly the same command. On conflict with a different command, stop the replay and review the request. Staff and Customer directories support bounded offset pages and sort newest first. The Customer `name` filter is a trimmed, case-insensitive literal search. Optional `firstName` and `lastName` filters can restrict specific fields. Employee numbers and warehouse area identifiers use strings wherever the contract defines a bigint.

Staff and Customer suspension and deactivation return the committed local status. Provider work may still be queued, running, retrying or in review. Display **This MVP provides no Customer reactivation. Suspension removes access immediately.** before Customer suspension and include `acknowledgeNoReactivation: true`. Staff reactivation returns 202 and a `Location` pointing to Staff detail. Poll the detail until the provider state and local status settle. Fresh Staff interactive authentication and TOTP are required following reactivation.

## Orders, Pricing and Quotes

Orders exposes seven Customer operations, including order detail and timeline. Quotes exposes request, history, detail and rejection. Both use the Customer bearer and exact OWN grants. Production quote issuance requires Finance-approved expiry, rounding and tax policy. The [Orders and Quotes handoff](../../../FRONTEND_ORDERS_HANDOFF.md) defines versioning and replay.

For all five Pricing operations, replace the old Staff `Authorization: Bearer` header with the Staff browser session. Complete Staff sign-in and TOTP on the configured Staff portal origin, then send the server-issued `__Host-staff_session` cookie through the browser or Postman cookie jar. Create, replace and retire require the portal `Origin`, `X-CSRF-Token` from the session response and `Idempotency-Key`. Each operation requires its exact Admin `ALL` grant and current TOTP assurance. The API rechecks authorization in the operation's database transaction, including before a replay. Production Pricing admission stays closed.

## Files

Upload requires multipart form data with one binary `file` part and the declared MIME type, byte size, purpose and optional checksum. An upload 201 returns a file ID. Finalize or inspect the file by ID. Render a link only when the server supplies `viewUrl` for a verified original. `processing` may be `PENDING`, `RETRY_SCHEDULED`, `REVIEW_REQUIRED` or `COMPLETE`. Some legacy or rejected views may have no trusted URL. Keep provider fields and signed links out of logs and avoid retaining links after the specified lifetime.

## Errors and local tooling

Use the stable `error.code`, and keep `X-Request-Id` for diagnostics. Use a new sign-in for authentication expiry, wait for `Retry-After` when provided, and refresh the relevant resource after stale-generation or assignment conflicts. Parse paginated results from the documented `items`, `total`, `page`, `limit` and `totalPages` fields.

Import [postman_collection.json](postman_collection.json) with [postman_environment.example.json](postman_environment.example.json). Use separate private environments and cookie jars for Customer and Staff use. The collection includes two Customer contact-sync scenarios. Staff requests require the controlled deployment’s HTTPS host and current cookie jar. Use only the disposable addresses, phone numbers and test resources approved for the integration exercise.
