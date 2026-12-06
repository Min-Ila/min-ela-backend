# Orders draft business rules (local foundation)

Copy this validators/ directory into project/src/orders/ on feature/orders.
Depends on the already-added order DTO types only. No new dependencies,
providers, controllers, database migrations, or changes to other modules.

## Decisions and boundaries

- DTOs validate syntax and primitive values; these functions check known domain
  applicability, merged phase chronology, and local draft completion.
- Service kinds are internal semantic values, not Catalog slugs or IDs. Map
  immutable service identities in the integration step; never use numeric IDs
  or translated names as branching rules. Unsupported services must be refused
  by the caller before these typed functions are invoked.
- Use a single small rule matrix and pure functions; no factory, strategy
  subclasses, Nest provider or DB access until real differences justify them.
- validateDraftPatch returns immediate issue codes for supplied fields. It
  expects a structurally validated DTO. Load/authenticate/authorize the draft
  first, then check the proposed update. The service maps issues to the
  existing BusinessException format (400), and must not persist invalid edits.
- Pass a single server clock instant (new Date()) per operation. For an edited
  window, `now < startAt < endAt` must hold (the shared
  `project/src/common/time/bookable-window.ts` rule also used by Scheduling, Booking
  and Order Recovery); a window starting exactly at now is rejected.
  Previously saved expired windows stay readable and do not block unrelated
  edits; the completion check reports them. Equal adjacent endpoints are
  allowed; overlap or wrong phase order is not. Explicit null clears a phase.
- checkDraftRequirements returns only local missing fields and issues, NOT a
  readyForNextAction flag. The future orchestration service adds active Catalog,
  package eligibility, current address coverage, relevant assessment prerequisites,
  and operational/quote checks before computing the actual DTO readiness.
  In particular, an inspection choice is not approval or creation of an inspection
  or authorization to issue a FINAL quote. The missing tripCount prompt may be
  resolved by entering a count or explicitly requesting assessment.
- For ordinary Full Moving, origin/destination, moving window and at least one
  property value are checked. Scope-dependent box windows, optional box input
  and available extras require trusted package/component scope. FullMovingScope
  is a local projection of resolved phase/contact mapping and allowed extras,
  NOT a Catalog interface or commercial rule. This code does not infer
  box phases from package inclusions.
  With no scope, do not guess optional box phases or additions; reject them on
  input and report unresolved scope for completion. If switching packages, pass
  scope for the proposed package, not the old one. Full Moving trips remain
  server-derived, never raw client input. Actual included/extra quantity semantics,
  package eligibility and exact operational stop mapping stay pending Catalog.
- The check of existing invalid extras flags them for review instead of blocking
  an unrelated edit. Storage is separate from the component list; all four
  services accept it but the period is required for completion when selected.
  The service must clear the period when requested=false; these checks do not
  mutate data.
- Build DraftRuleState from persisted order data. addressFields reflects logical
  snapshot presence (not just address IDs). For Box Rental + Moving, origin maps
  to delivery/pickup and destination to dropoff/return. Confirm both required
  snapshots when projecting each logical address; a saved address deletion
  must not erase a snapshot. Actual mapping awaits Geography. For moving
  use a single phase window for both pickup/dropoff.
- No ownership, coverage, permission, version/transaction, package eligibility,
  contact defaults, price, commercial bounds, OSRM, reservations or persistence
  logic is claimed here. These are required in integration/service layers when
  applicable. No new API contract, data model or package scope is published.

## Verify

npm run build
npm test -- project/src/orders/validators/draft-rules.spec.ts

Seven targeted cases: incomplete step, irrelevant fields, persisted chronology,
past windows, explicit assessment, storage, and server-owned package scope.
DTO tests already cover structural validation. Later integration tests should
focus on authorization and ownership, concurrent draft creation/version conflicts,
atomic restart and rollback using PostgreSQL, not repetitive pure-function tests.
