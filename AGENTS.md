# ERT Operations

Follow the [shared development standards](DEVELOPMENT-STANDARDS.md) and the [local requirement ledger](docs/REQUIREMENT-LEDGER.md).

Read the requirement baseline, parity ledger and staging runbook before changing behavior. Keep all ERT business authorization in the shared backend. Use synthetic records and deterministic checks for PRs. Preserve phase boundaries and evidence. Never introduce a second authoritative copy of existing SharePoint data.

Keep the baseline requirement records append-only and attest status separately against exact commits, CI runs and review evidence. Updates to an approved requirement are new entries that reference the superseded requirement. Never store real PII, live secrets, auth codes or operational records in Git. Do not modify production tenant permissions, Power Apps, workflows, website or DNS without the separate approval stated in the release plan.

## Completion and oversight

Trace every proposed change to an owner-approved requirement and, for parity work, to evidence of the published workflow. Latest owner corrections take precedence over older ledger entries. Treat assistant proposals as discovery. Keep the current scope and dispositions in `docs/status.md`.

On continuation, read the linked GitHub issue, requirements and PR discussion first. Complete independently executable work as one coherent acceptance batch. Record routine progress, exact commits, test outputs and unresolved requirements in GitHub. Keep owner involvement for genuinely blocked decisions or a consolidated verified candidate. If interrupted, checkpoint the exact next action and remaining evidence before handing off. Production release and permission changes retain their separately stated approvals.

Use the shared CSS controls, toolbars and action groups. Check actual desktop and mobile browser geometry and review representative screenshots before declaring a visual change complete. Use title case for named sections and the exact label Vessel Jobs.

Run the affected deterministic checks locally before pushing. ERT CI runs once on the pull request and again on the protected main revision after merge. A newer PR revision supersedes the earlier run on the same PR. Keep the Verify ERT check, signed staging acceptance, and security and recovery gates intact. Check the current candidate and the exact failed step before rerunning CI.
