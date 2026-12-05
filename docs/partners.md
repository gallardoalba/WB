# Kit para bibliotecas aliadas

- **API de solo lectura**: `/api/public/works` y `/api/public/works/{id}`.
- **Exportación paginada**: `/api/public/export?format=csv|json&limit=1000&offset=0`; máximo 5000 obras por página, con `X-Total-Count`, `X-Limit` y `X-Offset`.
- **Citas**: RIS, BibTeX y CSL-JSON en `/api/werk/{id}/citation`.
- **OpenAPI**: `/api/public/openapi.json`.

La API no publica quién tiene cada ejemplar ni datos de contacto. Las ciudades y cantidades son agregadas.
