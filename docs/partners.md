# Kit for partner libraries

- **Read-only API**: `/api/public/works` and `/api/public/works/{id}`.
- **Paginated export**: `/api/public/export?format=csv|json&limit=1000&offset=0`; maximum 5000 works per page, with `X-Total-Count`, `X-Limit` and `X-Offset`.
- **OpenAPI**: `/api/public/openapi.json`.

The API does not publish who holds each copy or contact data. Cities and counts are aggregated.
