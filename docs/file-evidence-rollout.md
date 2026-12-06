# I2-W04 File evidence rollout

1. Apply and commit M05 before deploying readers that select the new File columns. It adds twelve columns and two partial indexes. The existing rows keep their status, metadata and associations. The migration has no data backfill.
2. Deploy the compatible File and Catalog readers and attachment guard together. Verify URL omission on the administrative File read, finalize response and public and administrative Catalog reads. Verify that unchanged associations and authorized detachment work and new or replacement attachments remain gated.
3. Account for links issued by earlier builds. The existing lifetime is 15 minutes from signing. Clear any affected response caches outside the application and allow outstanding links to expire, or contain access through the deployment's provider controls if immediate withdrawal is necessary. A database or application deployment alone cannot invalidate a previously issued provider URL.
4. Implement the private scanner in I2-W05. Establish an explicitly supported scan policy and verify signature freshness under that policy.
5. In I2-W06, verify the protected original by storage key, immutable provider asset ID and current revision. Verify the actual MIME type, size and digest, and scan the same bytes. Establish and verify the no-overwrite and no-reuse namespace invariant. Prove that protected delivery serves the pinned original. A Cloudinary delivery URL version alone does not establish this guarantee.
6. In I2-W06, commit durable reconcile intents, bounded retry and review state. Recheck status, generation, lease where applicable and original identity before committing evidence and the audited READY transition. Remediate legacy records under Audit, preserving existing Catalog references. Apply M06 only after compatible writers and legacy remediation are in place.
7. Enable R6 only after authorized end-to-end verification of the provider, scanner, Audit, reconciliation and containment behavior. R5 cover attachment depends on that R6 evidence path.

Retain M05 if the application needs to roll back. Its down migration stops before changing the schema so accumulated evidence stays available. Deploy a compatible build that enforces the File publication fence, or close the affected delivery surfaces during rollback. A build that signs links based on READY alone is unsafe even if the M05 columns remain present.

Batch 01 adds durable reservations and leases, and moves Catalog's provider observation outside the attachment transaction. The production module still has no publication authority or worker dispatch binding. The server-side Cloudinary observation compares asset ID, revision and format before and after the original download. Deployment must independently prove the namespace and exact-delivery guarantees before enabling a publication authority.

On an M05 database, inventory noncanonical file metadata and unaudited legacy READY rows before M06. Use the audited remediation path to demote legacy READY rows, clear incomplete evidence, and preserve their associations. Resolve remaining invalid rows under the controlled rollout process. A fresh installation can apply the full migration ledger. A historical database must complete the M05 preparation before strict M06 enforcement.

## Upgrade commands

Set and verify `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE` for the intended database. Apply the documented TLS settings when required. Rehearse on a disposable restore first. Take a verified backup and stop File and Catalog writers, worker dispatch and incompatible readers for the upgrade. Keep those surfaces paused through final readiness and publication checks.

```powershell
npm run build
npm run migration:show
```

For a **fresh database** or a **compatible database with M06 recorded**, run the ordinary pending migration command. For a database that has the 22-migration pre-M05 baseline or the 23-migration M05 baseline, run the preparation command first. If earlier ledger entries are missing, advance through the approved historical release to the pre-M05 baseline before using this procedure.

```powershell
# Pre-M06 historical target only
node dist/database/prepare-file-evidence.cli.js --apply

# All targets
npm run migration:run
npm run migration:show
.\node_modules\.bin\typeorm-ts-node-esm.cmd schema:log -d project/src/database/data-source.ts
```

The preparation command locks File before Catalog, adds M05 when pending, moves unverified READY files to PENDING for normal reconciliation, writes one existing File audit event per change, and applies M06 in the same transaction. The sanitized result reports the number of files moved and how many service and package references point to them. File IDs, uploaded metadata and Catalog associations stay in place. Incomplete evidence is cleared so reconciliation must observe the original again. Audit events identify affected files without recording storage credentials or signed links.

If preparation fails or is interrupted, the migration entries, quarantine updates and audit inserts roll back together. Run `migration:show` again, investigate the maintenance lock or incompatible legacy metadata on the isolated restore, and retry after correcting the cause. The command can be rerun after success. If a later migration fails, retain the committed File evidence stage and retry the pending migrations after confirming the failure cause. Use the migration ledger and a read-only schema comparison to confirm completion before checking `GET /v1/health/ready`.

Publication eligibility requires the existing authenticated original observation and current private scanner policy. Only the approved reconciliation or finalize path can restore eligibility, and only with real provider and scanning evidence. Keep publication gated until that path has passed the provider and scanner verification for the target deployment.

An ambiguous upload retains its reserved storage identity. Retrying with the same idempotency key observes that original and checks its exact bytes. A missing or unavailable original stays pending for bounded observation and eventually enters review. Worker retries perform read-only original observation and scanning. Logical deletion preserves the tombstone and performs no provider deletion.
