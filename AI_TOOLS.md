# Min-Ila | AI-Assisted Engineering Disclosure

AI tools supported development of the backend; the engineering team retained responsibility for decisions, source review, validation and release. This disclosure combines the original team attribution, the recorded [audit remediation reports](docs/audit-remediation.md) and [continuation ledger](docs/audit-remediation-ledger.md), and the owner's documented workflow for the final integration and this submission.

## Tools used and their roles

| Tool | Purpose | Concrete use in this project |
| --- | --- | --- |
| ChatGPT (OpenAI) | Requirements analysis, architectural reasoning, documentation, troubleshooting and review planning | Supported system/database/API design discussions; helped evaluate audit findings, define owner-approved order recovery and TLS policies, plan Git checkpoints, review reported verification and prepare evaluation documentation from the source archive. |
| OpenAI Codex | Repository-aware implementation, code review, debugging and tests | Implemented audit corrections including authentication authority/flow handling, File evidence upgrade support, idempotency cleanup indexing, API errors and related regression work; preserved implementation state and an audit ledger for continuation. |
| Claude (Anthropic, claude.ai) | Submission review and diagram preparation | Reviewed the evaluation documents against the repository. Produced the three source diagrams from registered modules, seeded grants and request authorization code, and a disposable PostgreSQL database migrated through all 37 migrations. The submission uses reviewed versions under [docs/architecture/](docs/architecture/). |
| Claude / Claude Code (Anthropic) | Supplementary review, implementation continuation and verification | Recovered the interrupted Codex work, compared upstream changes, verified the inherited fixes, implemented same-order rescheduling recovery and the remaining CLI/readiness/index corrections, regenerated contracts and ran regression suites. A later session aligned the strict appointment boundary and verified the existing stable cleanup cutoff. |

The older AI disclosure also mentions limited use of Claude's free tier. The later Claude Code work was substantially broader; it is included explicitly here. No unsupported claim about percentage of generated code, individual model versions or exclusive authorship is made.

## Structural consolidation and final review

ChatGPT supported structural planning and review of the submission evidence. Codex traced imports and build paths, compared the PR #22 merge stages, resolved and staged eight conflicts, relocated the source, and adjusted configuration and documentation paths. Codex ran regression, build, contract, migration-status and isolated HTTPS checks. [Testing evidence](TESTING.md) separates the post-refactoring checks from the historical PR #22 results.

## Human engineering oversight

The owner reviewed requirements, approved the business transition from `AWAITING_APPROVAL` to `DRAFT` for eligible expired appointments, approved verified TLS for remote production dependencies, and selected an independent remediation branch. The owner controlled commits, upstream integration and release decisions. During the final sync, Codex staged the approved conflict resolutions for owner review. AI output was treated as a proposal or implementation to verify, not as evidence by itself.

Validation included TypeScript compilation, lint and formatting, unit tests, real disposable PostgreSQL and Redis integration tests, HTTP/E2E tests, migration and schema checks, generated-contract comparisons, and measured query plans. The final ledger records 2,674 passing tests and 8 external/fixture-dependent skips. The checks are evidence for exercised behaviors, not a proof of absence of defects. Provider-dependent production admission remains separately controlled.

## Responsible use and limitations

- Keep credentials, private keys, tokens, real customer data and unredacted provider responses out of prompts and the submission repository.
- Use the actual code, migrations and measured results as the source of technical claims; do not fabricate test runs, provider verification or benchmarks.
- Require human approval for lifecycle, financial, production-security and deployment policy changes. Do not allow an AI tool to open release gates merely to satisfy tests.
- Preserve audit history, historical migrations, ownership checks, concurrency guarantees and meaningful assertions when modifying code.
- ChatGPT drafted the supplied evaluation documents. Claude reviewed them against the source, migrations, fixture settings and remediation ledger. That review did not execute the test suites.

The submission is evaluated on engineering reasoning, maintainability and verifiable behavior, not on the number of AI-generated files or prompts. The team remains accountable for the final project.
