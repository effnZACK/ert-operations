# Annual vessel scheduling

Crew A and Crew B identify training cycles for a specific vessel and training year. A current-year schedule starts without copied dates. The owner records which vessel or fleet contact to ask, copies the prepared message to the existing communication channel and records the reply. The owner may save tentative dates or approve them when confirmed. A tentative revision preserves the approved window and the approved changes create recipient-scoped PWA notices. Crew B shows the same-year Crew A window and status for planning. No dates are carried forward or pushed to Crew B automatically.

| Requirement | Implementation and evidence | Remaining live work |
| --- | --- | --- |
| ERT-SCH-001 | Vessel ID, year and cohort form the key. Current-year date validation and historical filtering are covered by domain and HTTP checks. | Resolve duplicate or incomplete source rows before enabling production writes. |
| ERT-SCH-002 | Contact request draft, reply recording and flags appear in the synthetic PWA. Legacy confirmation provenance is treated as unknown in the read-only projection. | Connect authoritative contacts by existing identifiers and verify live read. |
| ERT-SCH-003 | PWA shows Crew A context without filling in Crew B dates. Covered by the annual-cycle test. | Validate representative vessel scheduling with the owner interface. |
| ERT-SCH-004 | Versioned transitions, idempotent mutations, scoped assignments and PWA notices. Tests cover pending revision, approved revision during training, replay and other-instructor denial. | Verify signed notices. External delivery requires an approved existing workflow integration. |
| ERT-SCH-005 | Immutable synthetic snapshots, structured JSON and owner-only deterministic PDF. The HTTP suite checks archive permissions and document content. | Reconcile live archive contents and choose the approved SharePoint document library or OneDrive folder before enabling archival delivery. |
| ERT-SCH-006 | The shared owner scheduling endpoint uses the same authorization and mutation as the synthetic PWA. The existing aggregate token is denied. | Implement the Command Center client after the owner identity and shared persistence are verified. |
| ERT-SCH-007 | Separate tenant-only Entra registrations for staging sign-in and workload reads. Unit checks exercise the token boundary and Graph list allowlist. | Tool access must support exact list grants, credential setup and a signed test identity. Live sign-in and list reads are pending. |

The legacy read path joins BoatMaster to rotations using Boat lookup ID, to completion rows using ScheduleID, and to Equipment Management fleet assignments using the reviewed BoatMaster-to-Equipment Location ID crosswalk. A source year comes from the rotation. A completion retains its original schedule reference and dates. Existing assignments require a reviewed actor and exact fleet, vessel and rotation grant. A person name or title does not grant access. Historical SharePoint data remains in place. See [source reconciliation](sharepoint-reconciliation.md) for known counts and review cases.

The owner API at `/api/v1/owner/scheduling` returns a training-year projection and accepts versioned commands. Its PDF and JSON archives are owner-only. The PWA uses `/api/v1/scheduling/notices` for the signed-in instructor's changes. Synthetic SQLite exercises transactional consistency and is disposable. It does not mirror SharePoint and does not define the production system of record. Production storage and outbound delivery remain gated behind signed read verification, migration reconciliation and separate release approval.

## Staging follow-up and archive delivery

The owner queue uses BoatMaster to include vessels with zero current-year records. Missing cycle, unconfirmed dates, outdated dates, pending revisions and ambiguous source records are separate reasons. A completed cycle drops out of the queue. Missing records are review candidates. Prior-year dates never satisfy a current-year follow-up. Reusable email drafts include a subject and body that the owner can copy to Outlook. Recording that the request was sent updates its status without sending mail from staging.

The Command Center staging entry opens the same authenticated owner schedule; ERT remains the permission and business-rule authority. In Microsoft read-only mode, the owner may inspect sourced follow-ups and dates. The underlying list data does not provide approval provenance, so the read-only view cannot confirm dates or enable editing.

SharePoint exposes an existing Training Tracker Documents library. The designated [Annual Training Archives folder](https://ertrainers.sharepoint.com/sites/TrainingTracker/Shared%20Documents/Annual%20Training%20Archives) exists in Training Tracker Documents. Review human access before placing training archives in it. The folder currently inherits the library access. A separate approved test destination and writer permission are still pending. The tested delivery adapter targets a fixed folder with a content-derived file name and create-only conflict handling. No production upload is enabled. Staging tests use synthetic data and a fixture storage endpoint.

For an isolated staging archive test, use `ERT_ARCHIVE_MODE=synthetic` with the approved test drive, folder and tenant storage host in `ERT_ARCHIVE_DRIVE`, `ERT_ARCHIVE_FOLDER` and `ERT_ARCHIVE_HOST`. The separately permissioned `ERT_ARCHIVE_CLIENT` uses its own `ERT_ARCHIVE_CERTIFICATE` and `ERT_ARCHIVE_PRIVATE_KEY` (or an existing dedicated `ERT_ARCHIVE_SECRET`). The render service rejects archive delivery configuration in locked and SharePoint read-only modes. In synthetic mode the owner can explicitly save the generated staging PDF. Leave these settings absent until a test folder and credential have been approved.

For the archive writer, use a separate application and a write grant on only the approved folder with `Files.SelectedOperations.Selected`. Do not bind the production folder to synthetic output. Validate a same-content retry and concurrent submission against the test folder, then prove unrelated-folder reads and writes are denied. The runtime checks the configured drive ID, folder ID, exact folder name and folder type before opening an upload session. Production delivery requires approval after verification.


## 2027 planning

The owner view defaults to 2027. Select a vessel and Crew A or Crew B, then use **Set Crew A dates** or **Set Crew B dates**. Both crew windows are shown together. Earlier seasons are available for review and export. Availability is evaluated against today in America/Chicago with inclusive edges. An otherwise eligible undated Crew A is available for the season. Once an agreed date window exists, availability follows that window. Crew B without approved dates is unavailable. Earlier windows are never copied.

An instructor assigned to a 2027 vessel can suggest Crew B dates once verified Crew A completion exists for that vessel, fleet and year. The owner can approve or decline under **Crew B suggestions awaiting approval**. Until approval, the current schedule stays in effect. Pending preserves any training already entered. Completion records the historical completion and any attendance already entered. The published app allows instructors to finish after starting a training record without a separate attendance prerequisite. Write workflows are verified against isolated synthetic records. The Microsoft staging connection continues to allow read-only operations.

### Owner planning drafts on Microsoft staging

The signed owner can select a vessel and save either or both draft date windows. Leave both fields blank for a crew to omit or clear its draft. Download the draft CSV for a portable copy by BoatMaster ID. With the restricted staging blob configured, drafts persist across signed-in devices. Otherwise drafts stay in the browser profile for the signed account until site data is cleared. A signed owner session and the live read-only roster are required to open the editor. Draft dates do not change current availability, send notices, or appear in training archives or Command Center.

Deployment keeps Microsoft staging read-only at the shared API. Operational publishing requires a separately authorized write path and a verified migration. The CSV is a planning handoff and does not automatically import or publish to SharePoint.

## 2027 Crew Sequence

The fleet and vessel roster supplies season-opening Crew A eligibility. An eligible instructor can claim and start Crew A without rotation dates during the season. Claim or owner assignment creates one durable training job for the vessel, year and crew. If dates are agreed, the owner or assigned instructor can record the current-year window. A dated job is available only within that window. Training status remains visible separately so pending and completed work can be distinguished from calendar availability.

Crew B remains hidden from instructor views and endpoints until verified Crew A completion for that vessel, fleet and training year. The owner can prepare dates while Crew B is locked. An eligible assigned instructor can suggest Crew B dates after Crew A is complete, subject to owner approval. Offline practice downloads cover Crew A. The application refreshes eligibility before restoring Crew B after a reconnect.

The signed owner practice workspace uses January 1 of the planning year when testing before that year begins. Microsoft SharePoint mode continues to use the real Central Time calendar.

## Fleet applicability and Coming Soon

The existing Fleet Assignments roster supplies the verified fleet. ASC uses Crew A only. GRN uses Crew A and Crew B, with the existing same-vessel, same-season Crew A prerequisite for instructor Crew B access. The synthetic north and south fleets exercise the GRN and ASC rules respectively. Existing out-of-policy Crew B history stays in the archive with a review flag and stays out of current training totals. Progress counts use the linked roster and matching-year completion records. Older SharePoint rows are reviewed against the available fleet mapping without rewriting their source.

Instructors start in Available Today. Coming Soon includes eligible, valid current planning-year windows opening within the next seven Central calendar days. A date in Coming Soon never enables an early claim. Pending and In Progress provides a dedicated view of assigned work.
