# Shared development standards

## Source of authority

Start from protected main and read the repository's AGENTS.md, local requirement ledger, and linked release evidence. Keep mandatory rules and authoritative ledgers in that tree. A historical PR, exact commit link or older documentation branch may explain provenance. Work Register records assignment authority, owner decisions, incidents, and exact verification evidence. Product requirements and supporting tests remain owned by each project. Keep the approved baseline and independent review, security, staging, and exact production approval boundaries in effect.

## Emergency recovery

1. Open an incident in the Work Register. Record the repo, blocked revision and environment, known-good revision and artifact, native failure and suspected cause. Stop release retries when the outcome is uncertain. Reconcile the provider's live deployment, runner lease or GitHub review before retrying. Continue unrelated authorized development.
2. The owner activates recovery and names the affected systems, approved actions, expiry, and independent verifier. A development agent may collect sanitized evidence and prepare a candidate. Credential restoration and deployment are performed by the owner or authorized isolated operator. Keep branch protection, required checks, independent latest-revision review, and environment approvals in force. Use a separately eligible reviewer or restore the approved reviewer identity while preserving repository scope, short-lived tokens, and key isolation. No self-approval, shared reviewer keys, fabricated status, or bypass grants.
3. For deployment failure, verify the service state and restore the existing protected deployment path. If service recovery calls for a rollback, identify an already reviewed artifact and verify its provenance, exact digest, target, data compatibility, and required restore evidence. Obtain the owner's exact target and revision approval before any production change, then use the normal protected release or approved rollback lane. If an independent reviewer or safe recovery lane is unavailable, hold that affected action.
4. Close the incident with the activation and expiry, exact review and artifact evidence, restoration or rollback result, health and signed acceptance, credential revocation or rotation where due, and a native readback of required rules and environment approvals. Exercise the procedure with synthetic evidence after a material recovery-lane change. Owner decision and independent verification are distinct records.

## Change size and maintainability

Submit one coherent, independently testable change per PR. Include stable requirements, acceptance, affected boundaries, evidence to rerun, and release or recovery impact. Split changes with unrelated risks or distinct rollback paths. Combine tiny dependent changes that share acceptance into one review and release candidate. CI reports patch size for discussion. No line-count threshold requires a release, extra reviewer, or automatic split.

VerityFab server.py has a no-net-growth target enforced against the exact protected base in the existing required synthetic regression job. Prefer moving related behavior to a tested module while preserving route contracts, authorization, calculations, schema, and packaging. Use incremental extractions in the work that already touches those responsibilities. Record an unavoidable exception with its rationale and removal plan for owner decision in the normal review process. The size guard remains active until a reviewed change updates the rule.

## Delivery evidence

Reuse target tests early, consolidate regression into the existing required CI run, and reuse exact applicable evidence. Use measured causes to reduce repeat work through clearer acceptance, relevant fixtures, smaller boundaries, or recovery tooling. Additional approvals are justified only by an existing security or release boundary.

Record the first ready-for-review time when available, merge time, and separate deployment lead time in the existing PR and Work Register. Label creation-to-merge as a proxy when review readiness is unavailable. Use a defined cohort and report sample count and median. Record material rework with a cause and linked before/after evidence. Use the count of PRs with evidenced material rework divided by reviewed PRs in that cohort. Track post-release regressions separately using confirmed, linked regressions divided by releases with an equal observation window. Record missing evidence and coverage. Ordinary iteration, formatting, infrastructure flake, and owner scope expansion are distinct from confirmed behavior corrections.

Use the VerityFab CI module measurements to identify high-complexity code for incremental extraction. Compare physical lines and a structural decision count by module and function. Report findings and an improvement action in the existing requirement ledger and Work Register. Avoid duplicate evidence stores or additional routine handoffs.
