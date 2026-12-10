# ERT Operations

Read the requirement baseline, parity ledger and staging runbook before changing behavior. Keep all ERT business authorization in the shared backend. Use synthetic records and deterministic checks for PRs. Preserve phase boundaries and evidence. Never introduce a second authoritative copy of existing SharePoint data.

Keep the baseline requirement records append-only and attest status separately against exact commits, CI runs and review evidence. Updates to an approved requirement are new entries that reference the superseded requirement. Never store real PII, live secrets, auth codes or operational records in Git. Do not modify production tenant permissions, Power Apps, workflows, website or DNS without the separate approval stated in the release plan.
