# SharePoint reconciliation

Read-only verification, December 10, 2026. This record contains no operational rows, user details, or credentials. The version 17 source and 13-screen reconciliation remain in the approved assessment and parity ledger.

| Source | Observed records | Join and implementation |
|---|---:|---|
| Training Tracker / BoatMaster | 16 | SharePoint item ID is the vessel key used by the crew rotation list. Only title is read by the PWA adapter. |
| Training Tracker / Boat Crew Rotation Schedule | 26 | All 26 rows belong to 2026 and have BoatLookupLookupId values matching BoatMaster. The schedule item ID is canonical. Read crew, year and date bounds. Preserve annual rotations with both bounds blank. |
| Training Tracker / Training Completion Tracker | 25 | All 25 ScheduleID values resolve to rotations. No duplicate ScheduleID was observed. Status includes 24 Completed and one In Progress. CompletedBy is a SharePoint choice and is not an authorization source. |
| Equipment Management / ERT Fleet Assignments | 16 | All 16 VesselLocationID values resolve to Locations. All 16 titles have one normalized BoatMaster title candidate. These are reconciliation leads only. Approve the BoatMaster ID to Locations ID crosswalk before assigning access. |
| Equipment Management / Locations | 21 | Location ID is a second identifier namespace. Equal numbers between Locations and BoatMaster do not establish a relationship. |
| Equipment Management / MovementHistory | 14 | ItemLookupId, FromLocationLookupId and ToLocationLookupId are the existing movement joins. Existing Power Apps movements use separate writes. Any replacement writer must prove safe recovery and single movement acknowledgment. |

The authenticated SharePoint reader uses explicit training and equipment site and list IDs with selected projections. Fleet assignment uses the latest effective date at or before the business day. Ties, missing crosswalk, invalid dates, duplicate tracker status, expired grants or changed fleets suppress instructor access. The owner sees reconciliation counts. The contractor must have an immutable Entra object mapping, an exact vessel/fleet scope and a rotation grant. A title, display name or legacy choice never grants access.

The existing connector authenticated for the read-only data check. This does not establish that the new Render service can obtain a scoped token or that contractors can sign in to it. The new Graph client, scoped test registration and exact redirect need tenant-side verification. Do not substitute the observed connector credential, use a production n8n credential, or mutate live lists for this check.

Power Apps remains the live writer. The new PWA adapter exposes reads only. Exact attendee workbook fields, document libraries/file ACLs, approved n8n training and equipment handoffs, and SharePoint write recovery remain gate items. See [parity](parity.md).
