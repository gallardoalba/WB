# ADR 0001: identificadores persistentes y persistencia

## Contexto
El catálogo usa ISBN y texto libre para autoría. Para interoperar con Wikidata/GND/ORCID y citar mejor, hacen falta identificadores estables.

## Decisión
- Añadir `book_identifiers`, `entities` y `book_contributors`.
- Mantener SQLite y migraciones aditivas.
- No adoptar MARC/PICA ni un BMS.

## Consecuencias
- Más calidad y enlaces externos.
- Migración y revisión humana de datos.
- Compatibilidad con el catálogo actual.
