# Vessel inventory and resource reconciliation

Read-only SharePoint traversal and projection against the December 11, 2026 Central roster. The connector used its existing delegated identity. The staging application's existing four-list Graph grant does not cover EquipmentItems, Categories or Locations. Manager and vessel portal sign-in remains restricted to practice roles. No source equipment rows or identifiers are copied into the repository.

## Inventory

The 739 EquipmentItems records include 599 vessel-linked rows, 133 at known non-vessel locations and seven with unresolved locations. One category, four barcodes and one title are missing across the entire source list. All 599 vessel-linked rows passed through the production-intended row projection, with one missing barcode on Calumet. The EquipmentItems projection has no verified readiness column. All 599 remain status unknown until a status source and its meaning are verified. A present inspection or expiration date does not establish readiness by itself.

| Fleet | Vessel | Asset source rows | Missing category | Missing barcode |
| --- | --- | ---: | ---: | ---: |
| ASC | American Century | 48 | 0 | 0 |
| ASC | American Integrity | 29 | 0 | 0 |
| ASC | American Spirit | 39 | 0 | 0 |
| ASC | Burns Harbor | 43 | 0 | 0 |
| ASC | Indiana Harbor | 43 | 0 | 0 |
| ASC | W.J. McCarthy | 41 | 0 | 0 |
| GRN | American Courage | 48 | 0 | 0 |
| GRN | American Mariner | 29 | 0 | 0 |
| GRN | Calumet | 35 | 0 | 1 |
| GRN | Defiance/Ashtabula | 33 | 0 | 0 |
| GRN | H. Lee White | 36 | 0 | 0 |
| GRN | John J. Boland | 38 | 0 | 0 |
| GRN | Manitowoc | 24 | 0 | 0 |
| GRN | Olive/Menominee | 50 | 0 | 0 |
| GRN | Sam Laud | 39 | 0 | 0 |
| GRN | Victory/Maumee | 24 | 0 | 0 |

All 20 category records were read. The per-vessel counts are source rows and projection counts, not stock quantities. Stock Policies and Stock Batches each returned zero rows. Existing First Aid Checklist does not establish an orderable bill of materials, verified pack sizes or inventory units. Practice product and unit labels remain synthetic. Preserve the approved no-charge classification when an orderable catalog can be matched.

## Instructor Resources

The Documents library contains 10 folders and 31 files across Class Materials and its descendants, four files under Instructor Documents, and the guide and plan at root. The separate Training Materials library is empty. The Resources directory lists 44 verified destinations for an instructor with GRN scope and 43 without it. Entries include nested folders, checklists and videos. The annual test, answer key and vessel contacts are withheld as direct entries pending review of version, sensitivity and effective role access. Existing SharePoint folder and file authorization applies to every native URL. Metadata enumeration under the connected owner account does not establish actual instructor permission. No material is copied or stored for offline use.

## Equipment requests and remaining acceptance

The staging owner can use either practice view to select one of three same-model meters by exact identifier. A signed fixture verifies the grouped meter and no-charge consumable request, stale assignment rejection, duplicate asset rejection across portal roles, cross-vessel denial, retry with one acknowledgement and unchanged equipment records.

The grouped serializer retains `item` and `quantity` in the existing `ItemsJSON` shape and adds line identity, asset ID, vessel, identifier, category, assignment revision and reason. The published n8n intake remains single-item. The live request index, Command Center approval, dispatch and returned-asset path are unverified for a group, and no production invocation has been enabled. A verified isolated copy of that path must confirm uniqueness, compare the entire canonical payload on replay, and preserve the original asset ID in every lifecycle record.

Open Issue #4 requirements also include existing signed instructor resource access, exact authorized vessel guide coverage, current specimen collector source, owner-managed travel tips, and the monthly reimbursement template and policy. Indexed SharePoint searches did not identify the latter business sources. Add no guessed expiration rules, reimbursement fields or pack sizes. The travel reimbursement requirement is monthly only.
