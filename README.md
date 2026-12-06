# Min-Ela Backend

Min-Ela is a moving and box-rental service. The backend gives customers a way to register, manage their accounts and addresses, check service coverage, and browse available services and packages. It also establishes shared authorization, audit, and persistence for future operational workflows.

The integration candidate combines the Administrative MVP with Orders, Pricing and Quotes from develop.

## Technology stack

| Area                   | Technology                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| Runtime and API        | Node.js 24 LTS (24.15 or later, below 25), NestJS 12, Express, TypeScript ESM (NodeNext), REST and OpenAPI |
| Persistence            | PostgreSQL 18, TypeORM migrations, Redis and ioredis                                                       |
| Identity and messaging | Auth0, jose for JWT verification, and MsgPlus for SMS delivery                                             |
| Media and geography    | Cloudinary and sharp for images, Turf and bundled GeoJSON for coverage, and an OSRM routing adapter        |
| Verification           | Vitest, Supertest, Oxlint and GitHub Actions                                                               |

Local TypeScript imports use the emitted `.js` extension.

## Current architecture

The backend is a modular monolith. NestJS modules share providers through dependency injection and expose a versioned REST API under `/v1`. Customer routes use Auth0 bearer access tokens. Released Staff routes use the Staff session and browser CSRF protections. The global access guard checks the current local account and grants required by each route.

PostgreSQL stores durable application records, audit events and idempotency state. Redis handles short-lived OTP proofs, contact operation state and rate limits. The backend calls MsgPlus for OTP delivery and Cloudinary for catalog images. Geography resolves coverage with local GeoJSON. Its OSRM adapter is registered and exported, with no registered HTTP caller. See the [system architecture diagram](docs/architecture/system-architecture.svg).

## Submission deliverables

| Deliverable           | Files                                                                                                                                                                                                                                                                        | Scope                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Project overview      | [Project overview](docs/project-overview.md)                                                                                                                                                                                                                                 | Project goals and integration baseline                                                                           |
| System architecture   | [SVG](docs/architecture/system-architecture.svg), [Mermaid source](docs/architecture/system-architecture.mmd)                                                                                                                                                                | Runtime boundaries and external dependencies                                                                     |
| API contract          | [OpenAPI](openapi.json), [Postman collection](postman_collection.json)                                                                                                                                                                                                       | Canonical 70-operation default mount                                                                             |
| Swagger export        | [Swagger JSON](swagger.json)                                                                                                                                                                                                                                                 | Same generated default contract as OpenAPI.                                                                      |
| Data model            | [Implemented ERD](docs/architecture/implemented-erd.svg), [PlantUML source](docs/architecture/implemented-erd.puml), [MVP design ERD](docs/architecture/erd_mvp.svg), [MVP design source](docs/design-reference/ERDMINELAFINAL.puml), [Migrations](project/src/database/migrations/) | The implemented ERD records the submission baseline. The integrated schema is described by the migration ledger. |
| Testing               | [Backend test guide](test/README.md)                                                                                                                                                                                                                                         | Suites, isolated services, and smoke diagnostics                                                                 |
| CI/CD                 | [CI/CD guide](docs/ci-cd.md), [GitHub Actions workflow](.github/workflows/ci.yml)                                                                                                                                                                                            | Automated checks and builds. Deployment is not automated.                                                        |
| Performance           | [Performance optimization](docs/performance-optimization.md)                                                                                                                                                                                                                 | Implemented optimizations and future recommendations                                                             |
| Roles and permissions | [SVG](docs/architecture/role-permission-design.svg), [Mermaid source](docs/architecture/role-permission-design.mmd)                                                                                                                                                          | Seeded grants, guard flow and ownership enforcement                                                              |
| AI tools              | [AI tools disclosure](docs/ai-tools.md)                                                                                                                                                                                                                                      | Team use and accountability                                                                                      |

## Repository structure

| Path                                               | Contents                                                                                             |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [`project/src/`](project/src/)                                     | Application bootstrap, feature modules and shared providers                                          |
| [`project/src/catalog/`](project/src/catalog/), [`project/src/files/`](project/src/files/) | Catalog and Files features |
| [`project/src/database/`](project/src/database/)                   | TypeORM configuration, migrations and seeds                                                          |
| [`test/`](test/)                                   | Unit, integration, HTTP end-to-end and smoke diagnostics. Feature unit specs also live under `project/src/`. |
| [`.github/workflows/`](.github/workflows/)         | Backend CI configuration                                                                             |
| [`docs/`](docs/)                                   | Submission documentation and diagrams                                                                |
| [`docs/design-reference/`](docs/design-reference/) | Product design and engineering reference material                                                    |

## Frontend handoff

The default application mounts 70 HTTP operations, including 30 Admin operations with closed production admission. Customer Demo adds four operations in development and test. The controlled Staff composition covers 107 operations. The combined local target covers 111 and includes both controlled Staff and Customer Demo. [Default OpenAPI](openapi.json) · [Default Postman collection](postman_collection.json) · [Staff handoff](docs/frontend/batch-03/FRONTEND_INTEGRATION.md) · [Combined target](docs/frontend/customer-demo/openapi.target.json)

## Local setup

1. Use Node.js 24 LTS (at least 24.15). The CI workflow reads `.nvmrc`.
2. Run `npm ci` in the repository root. Create an ignored local `.env` from [.env.example](.env.example) if needed. Keep actual credentials in that file or inject them through the deployment environment.
3. Use a local PostgreSQL 18 instance and dedicated development database. Configure `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE`. For a disposable PostgreSQL instance, the example below binds its port to loopback. Start Redis with `docker compose up -d redis` or set `REDIS_URL` to an existing local instance.
4. Configure Auth0 and MsgPlus for the target environment from [.env.example](.env.example), including the customer allowlists, API audience, signed claim namespace and a backend-only Management API client with `read:users`. Configure `OTP_HMAC_SECRET` with 32 random bytes in hex. Keep the same secret for an existing OTP namespace. Set an exact `CORS_ALLOWED_ORIGINS` list when the SPA uses a different origin from the development defaults.
5. Verify the database target and run `npm run migration:show` followed by `npm run migration:run` on a fresh database. Use the staged File rollout for a pre-M06 database. Migrations create the schema and seed RBAC, governorates and areas. Run `npm run build` and then `node dist/database/seeds/seed.js` to seed Catalog. New services and packages are initially inactive. Start the server and check `GET /v1/health/ready`. [Database upgrade procedure](docs/file-evidence-rollout.md)
6. Configure `OSRM_BASE_URL` when testing the routing adapter. Cloudinary values are optional for startup and all three are required for storage operations. [OSRM setup](docs/osrm-setup.md) · [Environment example](.env.example)

For an optional local PostgreSQL container, use PowerShell 7 or supply the password through your local environment. Set `DB_PORT=15433`, `DB_USERNAME=postgres`, `DB_DATABASE=min_ela` and the matching `DB_PASSWORD` in the development `.env`.

```powershell
$env:POSTGRES_PASSWORD = Read-Host -MaskInput 'Local PostgreSQL password'
docker run --rm -d --name min-ela-dev-postgres -p 127.0.0.1:15433:5432 --env POSTGRES_PASSWORD --env POSTGRES_DB=min_ela postgres:18-alpine
Remove-Item Env:POSTGRES_PASSWORD
docker exec min-ela-dev-postgres pg_isready -U postgres -d min_ela
docker compose up -d redis
```

`npm run migration:generate -- project/src/database/migrations/Name` compares entities against the configured PostgreSQL database. Review the generated SQL before applying it. The CLI needs only the `DB_*` variables. Runtime does not synchronize tables, run migrations, or install extensions automatically. PostgreSQL 18 was used to verify migrations and constraints. Configure PostgreSQL credentials and network access for the intended environment before running any migration command.

`npm run build` emits the runtime to `dist/`. Use `npm run start:prod` to run the compiled application with `NODE_ENV=production`. When launching `dist/main.js` directly for a deployment, set `NODE_ENV=production` in the process environment.

### Swagger and the Auth0 test application

Development serves Swagger UI at `http://localhost:3000/docs` and the OpenAPI contract at `http://localhost:3000/docs-json` unless `SWAGGER_ENABLED=false`. Production disables both. To regenerate the handoff contract after an API metadata change, start the app with Swagger enabled, then run these commands from the repository root.

```powershell
curl.exe --fail --silent --show-error http://localhost:3000/docs-json -o openapi.json
npx --no-install prettier --write openapi.json
```

The repository contains backend diagnostics. For browser sign-in testing, use the Auth0 Dashboard SPA Quickstart sample or the minimal SDK setup in [AUTH_FLOW.md](AUTH_FLOW.md#مثال-sdk). Run that sample separately with your staging Auth0 values. Register its actual callback and logout URLs and its web origin in Auth0, then allow its origin in the Backend CORS list. [Auth0 SPA Quickstart](https://auth0.com/docs/quickstart/spa/vanillajs)

## HTTP configuration

| Variable                         | Behavior                                                                                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`, `PORT`               | Development and port 3000 by default. In test mode the runtime skips loading dotenv files.                                                                                                                                                                                     |
| `CORS_ALLOWED_ORIGINS`           | Comma-separated exact origins with no paths or trailing slash. Omission allows localhost and 127.0.0.1 on port 5173 in development; production and test default to no cross-origin access. An empty value disables cross-origin access. Production accepts HTTPS origins only. |
| `CORS_ALLOW_CREDENTIALS`         | Defaults to `false`. Production requires an explicit allowlist to enable credentials.                                                                                                                                                                                          |
| `TRUSTED_PROXY_ADDRESSES`        | Comma-separated IP addresses or CIDRs for the deployment's trusted proxy hops. Omission uses the socket peer and ignores forwarded IPs. Configure the proxy to overwrite forwarding headers from untrusted clients and limit direct app access appropriately.                  |
| `HTTP_BODY_LIMIT_BYTES`          | JSON and form limit, defaults to 102400, valid range 1024–1048576.                                                                                                                                                                                                             |
| `SWAGGER_ENABLED`                | Defaults to enabled in development and disabled in test. Production always disables Swagger and rejects `true`. Development paths are `/docs` and `/docs-json`.                                                                                                                |
| `HTTP_RATE_LIMIT_WINDOW_SECONDS` | Fixed window for the HTTP limiter, defaults to 60 seconds.                                                                                                                                                                                                                     |

The REST API defaults to URI version 1. `GET /v1/health/live` reports process liveness. `GET /v1/health/ready` requires the running build's migration ledger, key schema objects and Redis within a one-second response budget. Empty, older, inconsistent and unexpectedly advanced ledgers return a sanitized 503. Each dependency has at most one probe in flight. All responses carry an application-generated `X-Request-Id`. Error bodies follow the `{ error: { code, message, details } }` contract.

### Production dependency transport

Plaintext is supported for a service listening only on the application's own loopback interface. Private networks and separate containers count as remote. For remote PostgreSQL set `DB_TLS=true` and use the DNS name on the server certificate. Use a `rediss://` URL for remote Redis and an `https://` URL for remote OSRM. All TLS connections verify server certificates. Set `DB_TLS_CA_PEM` and `REDIS_TLS_CA_PEM` to the appropriate PEM CA bundles for a private issuer. For an OSRM private issuer, load the trust anchor at process startup with `NODE_EXTRA_CA_CERTS`; setting it in a dotenv file after Node starts cannot load the CA. Verify connectivity and hostname matching from the deployment environment before cutover.

## Implemented modules and status

- `AuthModule` verifies Auth0 access tokens and applies the global access guard. Account policies use the current local user from `UsersModule`. Permission policies additionally look up the named grant from `RolesModule`. `Auth0Module` wraps Management API user reads.
- `UsersModule` owns shared self-account operations and contact management. `CustomerModule` owns registration and provisioning. Both use `AuditModule` for transactional user events and `IdempotencyModule` for request replay and durable phone proof consumption.
- `RolesModule` and `PermissionsModule` own role grants and the permission catalog respectively. The three RBAC read contracts and grants exist. The admin controllers require verified MFA before registration, so the routes remain inactive. Permission definitions and grants are code-managed.
- `OtpModule` owns phone verification. Its callers import it directly. It depends on `RedisModule` for storage and `SmsModule` for sending; both provide infrastructure. The Syrian phone normalizer is shared.
- `GeographyModule` owns governorates, areas, delivery zones, customer addresses and OSRM routing. Governorate and area reads and rate-limited map-pin resolution are public. Address operations require an eligible customer with `OWN` and enforce ownership at the record level. Administrative Geography requires a verified Staff session, an active local `ADMIN` account and the operation's `ALL` grant. Admin Geography writes commit with their central audit records. The default release composition keeps Staff admission and Admin Geography closed.
- `CatalogModule` lists public active services and packages. `FilesModule` implements catalog image storage with Cloudinary. Admin Catalog and Files require a verified Staff session and exact `ALL` grants. Writes commit with typed Audit, and Catalog covers depend on trusted File evidence. The matrix includes the Admin component-update grant.
- `InventoryModule` registers the warehouse persistence model and has no HTTP routes.
- `DatabaseModule` configures TypeORM. Runtime and migration CLI discover all entities and migrations through the shared configuration.

**Commerce and deferred work.** Orders exposes seven Customer order operations, including order details and timeline. Quotes adds four Customer operations for request, history, detail and rejection. Production quote issuance requires Finance-approved policy. Pricing retains five mounted operations with production admission closed. Broader booking and fulfillment workflows remain deferred. Social contact step-up and Google email sync are implemented behind flags that default off.

### Route access policies

Every controller method declares an access policy. Missing metadata demands authentication and then denies access. `@Public()` allows anonymous access. `@IdentityOnly()` authenticates a JWT and supports unprovisioned identities. `@ActiveAccount()` requires a current active local account. `@RequirePermission(code, scopes)` also requires the named grant and an explicitly supported scope. `@CurrentAccess()` reads the guard's trusted local user ID, Auth0 subject, role, permission and scope.

`ALL` and `OWN` are enabled for endpoints that declare them. `GET /v1/me` projects the account already loaded by the guard. `PATCH /v1/me` filters and locks the row by the trusted local user ID, subject, role and active status in its transaction. `GET /v1/me/permissions` reads grants for the current role. `WAREHOUSE` and `ASSIGNED` require the corresponding resource predicates before activation. `TEAM` fails closed. See the [resource authorization contract](docs/design-reference/Backend_Engineering_Playbook.md#171-hybrid-authorization).

Use `@RateLimit(policy)` on sensitive routes. It charges Redis buckets per IP and globally before JWT verification, then per verified subject. When a quota is exceeded the API returns 429 with `Retry-After`. The annotated route returns 503 when Redis is unavailable. These are engineering defaults per HTTP window, adjustable in `http-rate-limiter.ts`; the window is configurable via environment.

| Policy             | Per IP | Per identity | Global |
| ------------------ | -----: | -----------: | -----: |
| `otp-send`         |     15 |            8 |    300 |
| `otp-verify`       |     30 |           15 |    600 |
| `registration`     |     20 |           10 |    300 |
| `authentication`   |     30 |           15 |    600 |
| `location-resolve` |     30 |            — |    600 |

Location resolution uses the IP and global buckets only. It returns 429 with `Retry-After` on quota exhaustion and 503 when Redis protection is unavailable.

## Customer registration and Auth0 setup

Use separate customer and staff applications and connections in the same Auth0 tenant. In the Auth0 Dashboard, enable customer connections only for the intended customer applications and keep staff connections isolated. Configure the customer app to request an access token for `AUTH0_AUDIENCE` and enable the email verification flow. Set the actual customer application IDs in `AUTH0_CUSTOMER_CLIENT_IDS` as a subset of `AUTH0_ALLOWED_CLIENT_IDS`. Set the exact customer connection names in `AUTH0_CUSTOMER_CONNECTIONS`. Grant the backend Management API application `read:users` for the user lookup. [Auth0 Management API user lookup](https://tus.auth0.com/docs/api/management/v2/users/get-users-by-id)

Registration combines the JWT client, fresh Auth0 account data and local account status. Customer eligibility requires exactly one provider identity whose provider and user ID match the verified subject, an allowlisted connection, and an unblocked Auth0 account. OTP and provisioning also require a verified email. Linked identities and local staff or inactive accounts are ineligible. The local customer account is first created by provisioning. See the [registration and self-account HTTP contract](docs/design-reference/Min_Ela_API_Specification_v1.md#31-customer-iam-contract).

OTP shares its per-identity, per-canonical-phone and global sending limits across registration, normal phone change and the internal recovery purpose. Redis scripts enforce limits and evidence transitions atomically on standalone Redis. OTP challenges store an HMAC digest. An ambiguous SMS result keeps the original reservation and receives no automatic SMS retry.

## Provisioning and audit consistency

OTP verification issues a 15-minute proof bound to the Auth0 subject and canonical phone. The server claims it for at most 30 seconds, bounded by the proof expiry, using the request idempotency row ID as the attempt ID. Redis keeps the proof ID and lease token internal.

1. Load the Auth0 profile before opening a PostgreSQL transaction. Inside the transaction, serialize the actor, scope and key using a unique constraint and recheck local account eligibility. A matching completed request can replay for its current active customer account before the OTP claim step.
2. Claim the Redis proof and reserve its digest under a fixed internal actor and scope. PostgreSQL enforces proof uniqueness across all actors and request keys. Within the same transaction, the service inserts the user, appends the creation audit and completes the request record. Existing unique constraints on subject, case-insensitive email, and phone prevent duplicate accounts and produce a generic registration conflict.
3. After staging all SQL writes, Redis checks that the exact proof and claim token are still valid. This is the authorization point for those writes. A stale claim at this point rolls back all four writes. Expiry after this point permits the already authorized transaction to commit. Competing transactions still have to acquire the PostgreSQL uniqueness locks and can never commit a second redemption. Redis and PostgreSQL have separate failure domains. A provider-side change after the Auth0 read applies on the next registration request.
4. After a confirmed rollback, release only the matching claim. After an ambiguous `COMMIT`, read the matching completed request and proof marker from PostgreSQL. If the outcome is still unknown, retain the claim and return `503 REGISTRATION_RETRY`. Retry with the same key. PostgreSQL serializes that retry, and an unresolved Redis lease can delay a retry until expiry. Redis cleanup after a confirmed commit is best effort. Once the HTTP limiter can reach Redis, an eligible retry can replay without the proof.

The request record hashes the verified Auth0 subject, header key, and a JSON tuple of the normalized first name, last name and phone. Its replay window is 24 hours. Provisioning stores a minimal completion marker. A matching replay returns the original registration names from the validated request and the current contact values from the eligible account, including for legacy records. Legacy response snapshots expire normally and are eligible for bounded cleanup. Internal proof markers have indefinite retention and carry no response body.

Transactional audit writes use the caller's transaction. Creation records the role and status. Profile and contact changes record changed field names and the server-generated request ID. No-op changes produce no audit entry. Shared account routes apply local role and status changes on the next protected request. Sensitive contact routes fetch the Auth0 profile afresh before entering a database transaction.

## Contact management and Auth0 rollout

`POST /v1/me/contacts/sync` synchronizes the normalized, verified Auth0 email for the current account. An empty request returns `unchanged` when the address matches. Password customers still use recent Auth0 password evidence for an email mutation or phone change. Google and Apple customers can use the existing phone-change routes with Backend Step-up OTP after it is enabled. Enabled Google email sync begins at `POST /v1/me/contacts/email/send-otp` and completes through `POST /v1/me/contacts/sync` with `{ operationId, code }` and `Idempotency-Key`. A successful change returns `{ "status": "updated" }`. Use `GET /v1/me` for current values. [Contact API contract](docs/design-reference/Min_Ela_API_Specification_v1.md#32-contact-management)

| Setting                                                   | Behavior                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH0_ALLOWED_CLIENT_IDS`                                | Global API Access Token client allowlist.                                                                                                                                                                                                                                                                                                                      |
| `AUTH0_CUSTOMER_CLIENT_IDS`, `AUTH0_CUSTOMER_CONNECTIONS` | Required customer application IDs and exact Auth0 connection names. Every customer ID must also appear in the global API client allowlist.                                                                                                                                                                                                                     |
| `AUTH0_CUSTOMER_CLIENT_CONNECTIONS`                       | JSON object mapping customer client IDs to connection-name arrays. Required for multiple customer clients in production or whenever the namespace is configured. Each configured customer client needs at least one entry from the connection allowlist. With one customer client, omitting the map assigns the whole customer connection list to that client. |
| `AUTH0_STAFF_CLIENT_IDS`, `AUTH0_STAFF_CONNECTIONS`       | Optional paired allowlists. Staff clients must be globally allowed and disjoint from customer clients. Staff connections must also be disjoint. Staff sign-in requires signed connection evidence.                                                                                                                                                             |
| `AUTH0_ACCESS_CLAIM_NAMESPACE`                            | Required in production, including when recent authentication is disabled. Use an owned HTTPS URL without a trailing slash, fragment or query. When configured, registration and protected local account routes require its signed access-token connection claim.                                                                                               |
| `AUTH0_RECENT_AUTHENTICATION_ENABLED`                     | Defaults to `false`. Gates password-authorized email mutations and new password phone-change operations. Enable after verifying real password evidence in the intended tenant.                                                                                                                                                                                 |
| `SOCIAL_CONTACT_STEP_UP_ENABLED`                          | Defaults to `false`. Gates Google and Apple phone changes and requires the signed connection namespace.                                                                                                                                                                                                                                                        |
| `GOOGLE_EMAIL_SYNC_ENABLED`                               | Defaults to `false`. Requires social step-up and the customer `google-oauth2` connection. Enable separately after validating same-subject verified email changes in the intended tenant.                                                                                                                                                                       |

Production rejects a missing, malformed or disallowed signed connection claim with HTTP 403, including a globally listed connection assigned to a different customer client. Registration and contact operations also compare the claim with a fresh Management API profile for the same single, unblocked provider identity. Ordinary authenticated account operations use the signed application and connection together with the local account and its current grants.

Development and test retain compatibility with older customer tokens when the namespace is omitted. Ordinary account routes then use the verified customer client and enrolled subject. Registration and contact sync still require a fresh eligible provider identity. Configuring the namespace activates the strict claim requirement in those environments too. Google and Apple can use ordinary customer flows when their exact connections are enabled for the application and attested in the API access token. Recent authentication requires supported Auth0 database password evidence.

1. In Auth0 Dashboard, use **Applications → Applications** and **Authentication → Database / Social** to map each connection only to the application category it serves. Use **Applications → APIs** to confirm the custom API audience and RS256, and grant the Management API client `read:users`. Leave staff configuration empty until its separate apps and connection are provisioned.
2. Configure validated callback URLs and Authorization Code with PKCE. For password contact operations, start Universal Login with `max_age=0` and the custom API audience. The frontend SDK validates OAuth state, PKCE and the ID Token nonce and checks `auth_time` for its own login flow. Send the API Access Token to Min-Ela. Keep the same Access Token throughout each in-flight phone change or Google email sync. Restart the operation after token renewal. [Auth0 force reauthentication](https://auth0.com/docs/authenticate/login/max-age-reauthentication)
3. Keep the existing Post Login Action contract. Emit `<namespace>/connection` from trusted `event.connection.name` for the approved `event.client.client_id` and `event.resource_server.identifier`. For an Auth0 database connection in the approved OIDC Authorization Code flow (`oidc-basic-profile`), `<namespace>/recent-authentication` uses `{ "method": "pwd", "authenticatedAt": <Unix seconds>, "connection": "<actual connection>" }` with the provider's actual password-event timestamp. Omit recent evidence on refresh, silent renewal, unsupported methods or missing timestamps. The social flow uses the signed connection and a local OTP. [Action event fields](https://auth0.com/docs/actions/reference/post-login/post-login-event-object) · [Access Token custom claims](https://auth0.com/docs/actions/reference/post-login/post-login-api-object) · [Auth0 session reuse guidance](https://support.auth0.com/center/s/article/differentiate-user-logins-from-session-reuse-sso-in-post-login-actions)
4. In staging, verify the existing connection claim and password flow on sign-in, session reuse and renewal. Reissue tokens that predate the connection claim. Keep both social flags off in the deployment until staging checks pass. Enable phone changes for the supported connections first. Test Google profile freshness and enable Google email sync separately. [Auth0 refresh-token custom claims](https://support.auth0.com/center/s/article/Will-the-access-token-received-via-refresh-token-have-the-custom-claim) · [Live test steps](test/README.md#live-testing-social-contact-step-up)

### Social contact step-up

Backend Step-up OTP is local authorization for one contact operation. Auth0 Free remains the sign-in provider. The OTP creates neither an Auth0 MFA claim nor a provider reauthentication event. For phone changes, possession of the registered phone is the step-up. Verifying the proposed number proves it can receive messages. Both proofs are required and serve different purposes within the same operation.

Challenges expire in 300 seconds. A social proof expires at the earlier of 600 seconds after successful verification or the signed token's expiry. Password operations keep their existing 600-second password-evidence window and registration keeps its 900-second OTP proof TTL. Across purposes, the 60-second cooldown applies alongside send limits of 5 per subject and canonical phone and 100 globally per 3600 seconds. The failure limit is 5 per subject and phone per existing window. Social proofs bind the subject, local account, purpose, token fingerprint, server operation ID, contact values and account revision.

Redis holds short-lived proofs and leases. PostgreSQL commits the contact update, audit event, unique proof consumption and idempotent result in one transaction. The final Redis check can still reject the staged SQL writes. A matching committed request can replay its minimal result during the 24-hour window for a currently eligible account. Replay of a Google email result also requires the email flags to remain enabled.

### Provider email changes and recovery

Google email sync reads the new address from Auth0 with `read:users` and reads it again after OTP verification. It requires `email_verified` plus either a Gmail address or a matching Google hosted-domain value from Auth0's `idp_tenant_domain`. Google can have historically verified an external-domain address that it does not host. Apple email mutations stay disabled because Auth0 may retain the original value after an upstream change. Eligible no-op sync stays available for both. [Google address authority](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) · [Auth0 hosted-domain field](https://support.auth0.com/center/s/article/How-to-get-hd-claim-from-google-sign-in-to-verify-user-belongs-to-a-Google-Workspace-or-Cloud-Organization-account) · [Auth0 Apple email behavior](https://support.auth0.com/center/s/article/Apple-emails-are-not-being-updated-in-Auth0)

Auth0 profile ownership remains with the upstream provider. Keep identity keyed by the Auth0 subject. Password-account email changes at the provider require a separately approved workflow. [Auth0 root profile attributes](https://support.auth0.com/center/s/article/Updating-User-Profile-Root-Attributes)

An actual local email update records `USER_EMAIL_UPDATED` with PostgreSQL's clock after acquiring the account lock. Its timestamp starts the local 24-hour recovery protection period. Eligibility would begin at or after the most recent marker plus 24 hours, provided trusted provider history and required proof also qualify. A return to an earlier address writes a new marker. The record survives Redis loss and external idempotency cleanup. Auth0's current profile cannot reveal every unobserved provider email change or restoration. The approved PostgreSQL schema records observed changes and leaves unknown provider history unresolved.

Phone Recovery, Account Linking, Staff Contact Management and routine Staff Account Recovery are deferred to Post-MVP. Emergency Admin recovery uses the restricted Batch 03 ceremony. Lost-phone recovery still requires operation-bound proof delivered to the previously registered email, trustworthy provider history and approved security notifications. [IAM Decision Register](min-ela-docs/IAM_Decision_Register.md)

### Bounded idempotency maintenance

An external response is replayable until its PostgreSQL expiration boundary. The opt-in cleanup processes an explicit allowlist of public request scopes, including eligible expired File reservations. It orders each batch by expiration and ID and skips locked rows. Live requests, internal proof and Staff receipts, and Audit history stay protected. To run a reviewed batch, build the app, verify the intended `DB_*` target and check migration status. Run the following command from the repository root. Each invocation accepts 1 through 1000 records.

```powershell
@'
import db from './dist/database/data-source.js';
import { IdempotencyService } from './dist/idempotency/idempotency.service.js';
await db.initialize();
try {
  console.log(await new IdempotencyService().cleanupExpiredRequests(db.manager, 100));
} finally {
  await db.destroy();
}
'@ | node --input-type=module
```

## Verification

Run `npx --no-install tsc --noEmit`, `npm run lint`, `npx --no-install prettier --check "project/src/**/*.ts" "test/**/*.ts"`, `npm test`, `npm run build` and `npm run test:smoke:build`. Run `npm run test:integration` and `npm run test:e2e` with the dedicated PostgreSQL and Redis fixtures in [the test guide](test/README.md). The integration suite checks migrations, seeds and schema drift. The IAM E2E suite compares the live Swagger document with the saved OpenAPI JSON and verifies Postman route coverage. Automated tests use Auth0 and SMS test doubles. Live-provider checks use the separate staging procedure.
