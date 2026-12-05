# API pública

Base: `https://wanderbibliothek.org`

- `GET /api/public/works?limit=50&offset=0`
- `GET /api/public/works/{id}`
- `GET /api/public/export?format=csv|json&limit=1000&offset=0`
- `GET /api/public/openapi.json`
- `GET /api/werk/{id}/citation?format=ris|bibtex|csl-json`

La exportación devuelve una página acotada del catálogo, no el catálogo entero en memoria: por defecto **1000 obras** y como máximo **5000** por respuesta. Acepta `limit` y `offset` y devuelve `X-Total-Count`, `X-Limit` y `X-Offset` para recorrer el catálogo por páginas.

Las respuestas de la API pública usan **`Cache-Control: no-store`**: un cambio de visibilidad, ciudad o ejemplares no se queda en cachés intermedias. El índice en proceso se invalida al mutar y, además, comprueba `PRAGMA data_version` para detectar escrituras de otras conexiones; la copia en memoria nunca sirve datos de una revisión anterior.

Solo lectura, sin datos personales, con cuotas por IP. Los cambios de contrato se anuncian en «Novedades».
