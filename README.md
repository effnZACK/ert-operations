# ERT Operations

One ERT backend for the instructor PWA, owner Command Center, and future customer portal. WordPress is the public entry point. SharePoint remains authoritative for live operational records, n8n for its existing workflow orchestration, and QuickBooks for accounting.

## Run locally

Use Node 24. Run `npm ci --ignore-scripts`, `npm run check:register`, `npm test`, and `npm run verify`. Run `npm start` and open http://localhost:3000 for the synthetic workspace. It listens only on loopback. Select the Instructor role. Start the Northstar job, add attendance and complete it to download a summary CSV. Switch roles to check owner review or the customer projection. All names and records in this mode are synthetic.

Render fails closed in locked mode. Synthetic hosted mode requires an independently supplied 32-character or longer staging key and HTTPS. In-memory synthetic staging state resets on redeploy or restart. The local tests use SQLite only to exercise acknowledgment durability and exact-once processing across a restart. It is never used to hold or mirror live SharePoint records.

## Release evidence

- [Power Apps baseline and parity](docs/parity.md)
- [Deployment and integration runbook](docs/staging.md)
- [Immutable requirement baseline](docs/requirements.ndjson)

The existing live Power Apps app, SharePoint access and records, n8n workflows and DNS remain outside the current deployment. Staging acceptance is not authorization to migrate instructors.
