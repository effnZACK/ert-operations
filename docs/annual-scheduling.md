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

SharePoint exposes an existing Training Tracker Documents library. A dedicated owner-only archive folder and separate writer permission still need review. The tested delivery adapter targets a fixed folder with a content-derived file name and create-only conflict handling. No production upload is enabled. Staging tests use synthetic data and a fixture storage endpoint.
