# Scheduling write boundary

The ERT owner signs into the standard staging application using Microsoft Entra. When the single private Azure blob grant is configured, the owner can enter an explicitly labeled Scheduling Practice area. Its three synthetic roles are available only behind the same signed owner session. Requests use a distinct namespace and synthetic vessel IDs. The existing SQLite scheduling transactions are reused for decisions, history and idempotency. The disposable practice database snapshot and its write receipts are stored with conditional updates inside the same authorized staging blob, separate from tentative real owner drafts. Instructor practice roles can access their assignments and roster jobs within their seeded vessel scopes. Real SharePoint remains read-only.

Command Center opens the existing annual-scheduling deep link to **Schedule & Approvals**. ERT owns the queue and authorization. The existing Command Center summary bearer remains aggregate read-only and cannot read or make approval decisions.

## Proposed production grant

The only proposed list-level target is Training Tracker site
ertrainers.sharepoint.com,4ad30308-2615-4600-9371-6d17fb94928e,5e717524-fdfa-417f-b995-fdf21d19ef03,
list bcc91352-c0c2-4a4d-ba48-c9dd215d7c96. The application ID and an item-level grant manifest do not exist yet. The current reader is excluded from the proposal.

| Resource | Grant and use |
| --- | --- |
| Training Tracker / Boat Crew Rotation Schedule | A separate scheduling writer application with certificate auth and consent for Lists.SelectedOperations.Selected. If publishing must create dated schedule items after cutover, a separate approval is required for grant write on this exact list. Use ListItems.SelectedOperations.Selected for updates if the approved publishing scope can be limited to existing items. |
| BoatMaster, Fleet Assignments and TrainingTracker | Continue to read through the current workload identity. Assignment, pending/completion writes and workflow notifications each retain their own change approval. |
| Other sites/lists, archives and QuickBooks | No grants for the scheduling writer. |

Before production authorization, reconcile the exact site/list IDs against the signed read configuration, capture effective ACLs and inheritance, check existing ERT and Power Apps access, and test write on a separately approved isolated equivalent. Reject prior-year records and unauthorized identities at the application layer. Confirm one (BoatMaster lookup ID, year, crew) row per cycle, conditional updates, operation replay, preserved audit and approvals, and denied unrelated reads/writes. A list-wide grant is needed for creation and is broader than item-level access. Review the exact list and rollback plan before authorization. Remove the dedicated writer's permission to revoke without changing the reader. The Azure staging grant cannot enable production writes.

[Microsoft Graph Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)

## Read-only 2027 review

In the signed owner Schedule & Approvals view, SharePoint Record Check compares the selected planning year against the authorized BoatMaster roster and the reconciled rotation projection. A roster-eligible Crew A and a Crew B awaiting Crew A completion are separate categories from a missing Crew B record after eligibility. Unresolved fleet links are reported separately. Existing rows may still require dates, confirmation or assignment. A duplicate, unresolved fleet link, invalid source record, or training already in progress or completed is classified separately. Rows from earlier years contribute only to the history count. Unknown years and unmatched crew records are surfaced for review rather than inferred.

Use the report to determine which dated records could receive item-scoped updates. Roster eligibility requires no precreated SharePoint rows. New schedule records and any list-level access require a separate decision after isolated verification. The report inventories records without publishing changes.

The published Power Apps availability formula permits rows with both dates blank and lacks an explicit training-year filter. The 2027 roster overlay avoids inserting blank rows into the live rotation list. Before any separately approved publication, reconcile one current-year match per vessel and crew, preserve older rows and validate the exact published formula against an isolated list or copy. Apply no production changes from the planning view.
