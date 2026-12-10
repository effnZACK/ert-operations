# Scheduling write boundary

The ERT owner signs into the standard staging application using Microsoft Entra. When the single private Azure blob grant is configured, the owner can enter an explicitly labeled Scheduling Practice area. Its three synthetic roles are available only behind the same signed owner session. Requests use a distinct namespace and synthetic vessel IDs. The existing SQLite scheduling transactions are reused for decisions, history and idempotency. The disposable practice database snapshot and its write receipts are stored with conditional updates inside the same authorized staging blob, separate from tentative real owner drafts. Instructor practice roles can access only their seeded assignments. Real SharePoint remains read-only.

Command Center opens the existing annual-scheduling deep link to **Schedule & Approvals**. ERT owns the queue and authorization. The existing Command Center summary bearer remains aggregate read-only and cannot read or make approval decisions.

## Proposed production grant

The only proposed list-level target is Training Tracker site
ertrainers.sharepoint.com,4ad30308-2615-4600-9371-6d17fb94928e,5e717524-fdfa-417f-b995-fdf21d19ef03,
list bcc91352-c0c2-4a4d-ba48-c9dd215d7c96. The application ID and an item-level grant manifest do not exist yet. The current reader is excluded from the proposal.

| Resource | Grant and use |
| --- | --- |
| Training Tracker / Boat Crew Rotation Schedule | A separate scheduling writer application with certificate auth and consent for Lists.SelectedOperations.Selected. Grant write on this exact list if production must create the missing 2027 items. If all items are precreated, prefer ListItems.SelectedOperations.Selected with write on only the precreated 2027 items. |
| BoatMaster, Fleet Assignments and TrainingTracker | Continue to read through the current workload identity. Assignment, pending/completion writes and workflow notifications each retain their own change approval. |
| Other sites/lists, archives and QuickBooks | No grants for the scheduling writer. |

Before production authorization, reconcile the exact site/list IDs against the signed read configuration, capture effective ACLs and inheritance, check existing ERT and Power Apps access, and test write on a separately approved isolated equivalent. Reject prior-year records and unauthorized identities at the application layer. Confirm one (BoatMaster lookup ID, year, crew) row per cycle, conditional updates, operation replay, preserved audit and approvals, and denied unrelated reads/writes. A list-wide grant is needed for creation and is broader than item-level access. Review the exact list and rollback plan before authorization. Remove the dedicated writer's permission to revoke without changing the reader. The Azure staging grant cannot enable production writes.

[Microsoft Graph Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)
