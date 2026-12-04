# SCHEMA-R01 · Staff IAM physical schema

Phase 8's named field register governs M09 and M13. The six new tables have 82 columns in total.

| Table                          | Physical columns |
| ------------------------------ | ---------------: |
| `staff_profiles`               |                5 |
| `staff_onboardings`            |               25 |
| `auth_account_security`        |               12 |
| `auth_sessions`                |               14 |
| `auth_mfa_factors`             |               12 |
| `identity_provider_operations` |               14 |

The full mapped schema is 21 tables, 236 columns, 27 foreign keys and 31 migrations. The reconciliation changes the documentation and retains every named field.

M09 preserves the invitation and bootstrap subtype checks, the four restrictive foreign keys, permanent bootstrap uniqueness, open email/phone/subject reservations, the expiry index and the generation/closure trigger. M13 preserves the exclusive owner, both restrictive foreign keys, target-kind checks, generation/attempt bounds, paired due/lease/finish fields, intent and running-target uniqueness, work indexes and the transition trigger. Source and offline metadata checks cover these structures. Runtime constraint and race cases require isolated PostgreSQL.
