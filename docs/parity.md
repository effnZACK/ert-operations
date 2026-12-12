# Power Apps parity

Published version 17 is the baseline. The assessment indexes 2,675 formula-valued properties across 13 screens and the app object, seven bound SharePoint lists, and the workflow estate. Its source package checksum is `96402620bd6838a240978ae70dd213bcfb572a3a0e52624ad1a3509d2de425fd`. Use the approved assessment revision for formula and link evidence. The source package and embedded admin PIN remain outside the repository.

| Existing screen | Baseline behavior | Implemented or still required |
|---|---|---|
| scrMain | Training and owner inventory entry | Scoped job workspace and synthetic owner UI. Synthetic owner inventory is selectable. |
| scrTrainingHome | Available, in progress, history and admin entry | Unified job list and owner controls. Dedicated history filters open. |
| scrAvailableBoats | Inclusive or undated window, exclude started/completed | Published formula includes both window boundaries and treats two blank dates as available, then excludes In Progress and Completed rows by ScheduleID. The published formula has no explicit season filter. The 2027 workspace derives undated Crew A eligibility from the roster, uses inclusive boundaries for agreed dates and keeps earlier seasons in History. The new instructor view hides Crew B until verified Crew A completion for the same vessel, fleet and year. |
| scrInProgressBoats | Linked schedule and presenter | Synthetic job state and assigned instructor. Graph assignment mapping open. |
| scrTrainingDetail | Vessel, crew, dates, captain/PH contacts, notes, start/finish | Synthetic dates, attendance, pending and completion actions, including isolated offline Crew A outcomes, and Crew B date proposals for owner approval after verified Crew A completion. Confidential contact shortcuts and notes retention open. |
| scrTrainingHistory | Sort by completion, display vessel, crew, instructor and date | Completed jobs visible. Dedicated sort, completion date and reports open. |
| scrAdminAccess | Client-side PIN | Owner server authorization tested. Entra tenant binding and effective ACL still open. |
| scrAdminBoatSelect | Browse all schedules | Owner sees all synthetic jobs. Role and data reconciliations needed for live list. |
| scrAdminBoatEdit | Change dates and notes, notify, return | Synthetic date update and version checks. Notes and historical edge cases open. |
| scrInventoryHome | Barcode scan, manual match, clear, add | Synthetic barcode text search and asset creation. Camera scanning remains open. |
| scrItem | Asset form, inspect, expire or move/history | Synthetic owner asset form and inspection shortcuts, plus instructor issue intake and owner-only service review in practice. Instructors can see their report status. Graph writes, equipment dispatch and external repair delivery remain open. |
| scrMove | Location move and matching history | Atomic synthetic location/history change tested with replay. SharePoint requires durable one-operation recovery across lists. |
| scrHistory | Descending asset movement history | Synthetic descending history with date, actor, locations and notes. Confirm original SharePoint lookup and ordering. |

Outside Canvas, reconcile instructor materials and distribution, attendance/Excel log, crew privacy, vessel captain coordination, customer approval, report delivery, equipment requests/dispatch/repair, existing approved n8n responsibilities before raising a parity or cutover claim. A CSV count summary is a pilot output. The original workbook's attendee fields, tabs and formatting require their own tests.

Contractors use the existing monthly process until the separately approved monthly reimbursement workflow is reconciled. Per-vessel expense submission remains excluded. The existing template and policy must be verified before adding reimbursement fields or rates. See [approved scope and evidence](status.md).
