# ERT Microsoft staging setup

Entra admin consent was verified on December 10, 2026 for the staging reader's application scope `Lists.SelectedOperations.Selected`. The default delegated `User.Read` request was removed from that reader before consent. The following steps complete the setup in one session with an administrator who can manage permissions on both approved sites.

## 1. Confirm the four resources and capture their current access

Use an existing administrator tool that is already authorized on the two sites. Microsoft's Selected permissions overview describes a site-scoped grant manager with `Sites.Selected` plus Owner or FullControl. The runtime reader receives only four list-level `read` entries. Stop if the current tool requests broader approval. The December 10 SharePoint settings check verified that all four lists inherit access from their parent sites. Microsoft documents that assigning application permissions at list level can break inheritance. The owner approved the four inheritance changes on December 10 subject to preserving effective user and group access. Capture existing role assignments and verify effective instructor and Power Apps access before applying the grants. Do not alter any existing user or group assignments.

| Site | List | List GUID |
| --- | --- | --- |
| Training Tracker | BoatMaster | `882117c3-3ae4-48d3-8afa-3bb0fabdda93` |
| Training Tracker | Boat Crew Rotation Schedule | `bcc91352-c0c2-4a4d-ba48-c9dd215d7c96` |
| Training Tracker | Training Completion Tracker | `bfd118a2-28f2-4541-8bee-c91bf949ba7f` |
| Equipment Management | ERT Fleet Assignments | `8e4e0f68-8bde-4f67-8ca2-e081de76a4ce` |

Training Tracker site ID is `ertrainers.sharepoint.com,4ad30308-2615-4600-9371-6d17fb94928e,5e717524-fdfa-417f-b995-fdf21d19ef03`. Equipment Management site ID is `ertrainers.sharepoint.com,889ef77c-a2dc-45b1-945f-dcae8480c15e,7532b314-f6c4-4a1e-88b7-a41dc8382741`.

Use the administrator tool to inspect each list's application permissions first. Where the entry is missing, create the permission on that list for the reader client ID `8cffb040-8d53-4592-9d01-d90f52030731` with the single role `read`. The Graph request body is:

```json
{
  "roles": ["read"],
  "grantedToV2": {
    "application": {
      "id": "8cffb040-8d53-4592-9d01-d90f52030731"
    }
  }
}
```

The documented creation endpoint is `POST /v1.0/sites/{siteId}/lists/{listId}/permissions`. Prefer an existing approved admin tool for the one-time grant. Capture each resulting permission ID and verify existing effective access. Use the stable v1.0 items API for runtime reads. Microsoft references [Selected permissions](https://learn.microsoft.com/graph/permissions-selected-overview) and [create list permission](https://learn.microsoft.com/graph/api/list-post-permissions?view=graph-rest-1.0).

### Run the grant helper from an approved administrator workstation

Run `node scripts/staging-list-grants.mjs` for a no-network plan. Start with an existing authorized site-scoped administrator client. Open a short-lived Graph admin session and supply its token locally as `ERT_GRANT_ADMIN_TOKEN` using your approved credential mechanism. Do not paste the token into chat, a GitHub issue, a command argument, or shell history. Do not use the runtime reader or request admin scopes on it.

Run `node scripts/staging-list-grants.mjs inspect` first. If the admin connection cannot inspect the four targets, stop there. With the recorded Power Apps and instructor baseline confirmed, run `node scripts/staging-list-grants.mjs grant boats`. Compare existing effective user and group permissions before taking the next list. Repeat the same sequence with `rotations`, `completion`, and `fleet`. The helper checks out-of-pattern grants, records the resulting permission ID and avoids creating a second matching grant. The human access comparison remains a separate SharePoint check.

If a suitably scoped admin client does not exist, Microsoft documents `Sites.Selected` plus the Owner role on the two sites for a grant manager. An existing authorized site-permission administrator must bootstrap those roles. The Graph site-grant endpoint requires `Sites.FullControl.All` on that bootstrap client. The documented direct list-grant endpoint also lists delegated `Sites.ReadWrite.All`. Either tenant-wide delegated authorization would be a separate, temporary administrative decision. Neither is part of the approved application runtime permissions. [Microsoft site-grant documentation](https://learn.microsoft.com/graph/api/site-post-permissions?view=graph-rest-1.0)

## 2. Bind staging identities and credentials

Use two different certificate pairs. In Entra, upload only the public certificate to each app registration. A tenant administrator can instead create a short-lived client secret for each registration through the console and place it directly in Render's secret settings. Keep credential values out of chat, Git, downloads and logs.

- The web sign-in app is `ERT Instructor Staging Sign-in` with client ID `018fbcb5-84df-4355-99ad-25572c3a4b27`. Its registered callback is `https://ert-operations-staging.onrender.com/auth/callback`. Bind the verified owner and approved instructor test accounts by their exact tenant object IDs.
- The separate workload app is `ERT Instructor Staging SharePoint Reader`. It obtains its own token for the four approved list reads. The app has no document archive access.
- For certificates, set the PEM pairs as `ERT_ENTRA_CERTIFICATE` / `ERT_ENTRA_PRIVATE_KEY` and `ERT_GRAPH_CERTIFICATE` / `ERT_GRAPH_PRIVATE_KEY` through Render's secret settings. An existing valid secret may instead use the corresponding `_SECRET` setting. Configure one method per identity.

## 3. Validate the boundary

Configure the four list bindings and reviewed vessel/fleet/rotation mappings in staging. Verify the reader can retrieve all four lists and cannot read a control list or write records. Verify an owner, an assigned instructor, and an unassigned account. Check at least one wrong vessel or fleet and one historical rotation on mobile. Apply the staging runbook and share evidence without tokens or training records. Leave staging locked until step 1 and step 2 are complete.

## Change record and rollback

Use [the shared oversight issue](https://github.com/effnZACK/ert-operations/issues/2) for the sanitized baseline, grant IDs and test outcomes. Keep instructor identity details and sign-in evidence in tenant-controlled storage. Roll out one list at a time and verify effective access before proceeding. Capture any pre-existing unique child permissions separately when present.

If any comparison fails, stop and remove only the newly added application grant using its saved permission ID. Check for intervening intentional changes and confirm the original parent roles are still present before resetting list inheritance in SharePoint. A reset removes the list's unique grants, so never reset a list with unrelated new grants before reconciling them. Confirm the inherited status and original roles again and repeat the published app read checks. Leave staging locked if the boundary is incomplete.

For the live negative read check, set `ERT_GRAPH_DENIED_LIST` and `ERT_GRAPH_DENIED_ITEM` to the IDs of an unrelated list and a specific item independently verified on the training site. The reader requests only that exact item ID and discards the body. A collection response cannot prove the reader can access an existing item. Graph must return HTTP 403 or 404 before the app reads the approved lists. A 404 is evidence of refusal only for a list independently proven to exist at the configured path. The owner reconciliation response reports `outsideListDenied: true` with the exact upstream HTTP status after that check and all four approved reads complete. Keep this setting out of synthetic fixtures unless they implement the same denial.
