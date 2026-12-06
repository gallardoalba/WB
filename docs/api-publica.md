# Public API

Base: `https://wanderbibliothek.org`

- `GET /api/public/works?limit=50&offset=0`
- `GET /api/public/works/{id}`
- `GET /api/public/export?format=csv|json&limit=1000&offset=0`
- `GET /api/public/openapi.json`

The export returns a bounded page of the catalogue, not the entire catalogue in
memory: **1000 works** by default and at most **5000** per response. It accepts
`limit` and `offset` and returns `X-Total-Count`, `X-Limit` and `X-Offset` to
page through the catalogue.

Public API responses use **`Cache-Control: no-store`**: a change of visibility,
city or copies does not remain in intermediate caches. The in-process index is
invalidated on mutation and also checks `PRAGMA data_version` to detect writes
from other connections; the in-memory copy never serves data from a previous
revision.

Read-only, without personal data, with per-IP quotas. Contract changes are
announced in “What's new”.
