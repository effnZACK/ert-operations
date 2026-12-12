# Command Center ERT owner summary

Command Center can read ERT counts from `GET /api/v1/integrations/command-center/summary`. This is an API contract for the separate authorized Command Center owner assignment. It does not deploy, alter, or assign users in Command Center.

The endpoint is disabled by default and in locked mode. When explicitly configured, a dedicated disposable or production-approved service credential authorizes only this one read. Store its SHA-256 hex digest in Render as `ERT_COMMAND_CENTER_DIGEST` and its opaque bearer value in the authorized Command Center server's secret store. Do not use the user's browser session, the instructor registration secret, or a Graph token for this endpoint. Use HTTPS. Command Center checks its owner identity and authorization before calling, never forwards the token to a client, and never logs request authorization. Rotate both sides together and remove the Render setting to revoke. No call with this bearer can write records or read ordinary owner or instructor endpoints.

Schema version 1 has fields for source mode, available, assigned, inProgress and completed aggregate counts, and a dataQuality mapping of reconciliation counts. The response excludes job identifiers, instructor names, vessel names, contacts, document links and personal information. Synthetic source data is for verification only. A security review of the Command Center proxy and its existing owner auth is required before enabling the connector with live records.

## Annual vessel scheduling

The shared backend provides an owner-session scheduling API in synthetic staging. Command Center can use the same service when signed owner delegation and shared persistence are verified. The aggregate summary credential cannot read scheduling, download archives, or issue commands. See [annual scheduling](annual-scheduling.md) for the current contract and acceptance gates.

The staging navigation destination is `https://ert-operations-staging.onrender.com/?view=annual-scheduling`. ERT keeps the requested view through its sign-in flow and opens it for the owner role. The Command Center link carries no credential. No production service or route uses this staging destination.

The existing summary also returns `annualTraining` with the selected year, vessel count, completed vessels, required crews and completed crews. The shared ERT policy counts Crew A only for ASC and both crews for GRN. This field is additive and includes no record identifiers.

## Grouped Vessel Request Handoff

The production Unified Service Request Intake uses its authoritative request index. The PWA basket currently records one synthetic acknowledgement in Scheduling Practice. A future live handoff must send one stable operation ID and one verified destination, with each source item or asset ID, line type, unit, quantity and applicable replacement reason. The existing intake should return one canonical request ID and retain per-line outcomes for Command Center review. Retries must return that original request. The current published intake contract has not been qualified for grouped lines. Dispatch, payment and stock movements retain their existing approval boundaries.

### Existing intake compatibility

A read-only review of the published ERT Unified Service Request Intake found one input item, quantity, vessel and external reference in its current matching contract. It already stores an `ItemsJSON` array in one request-index row, but the published write populates only one line and retry matching checks for a matching individual line. Its acknowledgement is for one request. A basket cannot be dropped into that payload or sent as independently retried item calls without losing its one-group acknowledgement.

The compatible extension is a versioned grouped payload at the existing intake and request index. Preserve the current scalar input for existing callers. Validate each line before writing, use one group key and stable line identifiers, and compare the full canonical line set on retries. Keep the original `ItemsJSON` format readable by existing consumers. Store the validated group in one index row where supported, return the canonical request after confirmation, and prevent dispatch of any incomplete group. Confirm the index uniqueness constraint and downstream compatibility in an isolated workflow before enabling the handoff. Test that against isolated request-index data before enabling dispatch handoff.

### Exact asset line contract

`groupedIntake` produces the versioned group key and full payload fingerprint from server-validated practice lines. It generates one existing-index-shaped record with `RecordKey`, `Fleet`, `VesselID`, and `ItemsJSON`. Every line retains the existing `item` and `quantity` fields and carries a stable `lineId`. Replacement lines preserve the authoritative equipment source ID, vessel, category, identifier, assignment revision and reason. The submitted destination must come from the signed actor’s scoped vessel projection and the asset must still belong to it when the approved writer accepts it. Apply the same check before dispatch. Returned-asset tracking must correlate the original equipment source ID and line ID. Preserve the old scalar contract for all existing senders.

This serializer is exercised in ERT practice; no hosted n8n write or Command Center approval action is enabled. An isolated test of the existing workflow must prove one unique index row, same-ID replay after an uncertain acknowledgement, no dispatch before approval and exact original-asset continuity through return.

### Owner practice handoff

The [staging equipment request view](https://ert-operations-staging.onrender.com/?practice=1&view=equipment-requests) keeps its destination through Microsoft sign-in. Only the signed owner in the Owner practice role can read or advance its queue. The queue uses one group in the existing isolated practice store. The live equipment intake, SharePoint request index and aggregate integration credential have no route to write this state.

Practice covers owner approval, recording dispatch and recording each original asset returned. Dispatch checks the exact asset and assignment again. Return requires the stable request line and original source asset. The version and operation ID prevent duplicate and stale approvals, dispatch records and returns. This view records milestones inside the simulation. It has no production fulfillment actions. It is available as a handoff target for the Command Center owner UI. An actual Command Center installation and its n8n/index lifecycle still require separate integrated acceptance.
