# API pública

Base: `https://wanderbibliothek.org`

- `GET /api/public/works?limit=50&offset=0`
- `GET /api/public/works/{id}`
- `GET /api/public/export?format=csv|json&limit=1000&offset=0`
- `GET /api/public/openapi.json`
- `GET /api/werk/{id}/citation?format=ris|bibtex|csl-json`

La exportación devuelve una página acotada del catálogo, no el catálogo entero en memoria: por defecto **1000 obras** y como máximo **5000** por respuesta. Acepta `limit` y `offset` y devuelve `X-Total-Count`, `X-Limit` y `X-Offset` para recorrer el catálogo por páginas.

Las respuestas públicas se cachean como máximo **60 segundos** y el índice en proceso se invalida al cambiar perfil, visibilidad o ejemplares. La ventana de caché HTTP no debe usarse para ocultar cambios de privacidad: si necesitas certeza inmediata, añade un parámetro de versión o consulta sin caché intermedia.

Solo lectura, sin datos personales, con cuotas por IP. Los cambios de contrato se anuncian en «Novedades».
