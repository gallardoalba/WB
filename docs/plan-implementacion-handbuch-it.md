# Plan de implementación: mejoras inspiradas en el *Handbuch IT in Bibliotheken*

- **Estado:** implementado en la rama `feature/plan-handbuch-it`; en revisión
- **Ámbito:** repositorio principal de Wanderbibliothek
- **Base:** evaluación del [Handbuch IT in Bibliotheken](https://it-in-bibliotheken.de/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de))
- **Principio rector:** adoptar prácticas de biblioteca que mejoren el catálogo y la comunidad sin convertir Wanderbibliothek en un BMS institucional.

---

## 1. Resumen ejecutivo

Wanderbibliothek ya tiene una base sólida: catálogo con ISBN, búsqueda FTS5, listas, intercambios, mensajería E2E, moderación, backups, SBOM/SLSA, imágenes firmadas, tarjetas sociales y bot de Mastodon. El manual aporta sobre todo **disciplina en metadatos, descubrimiento, accesibilidad, privacidad operativa y comunicación**.

Este plan se organiza en trece paquetes de trabajo pequeños y reversibles. Los principales son:

1. Identificadores y datos de autoridad.
2. Exportación de citas.
3. Facetas y recuperación de búsquedas sin resultados.
4. Búsquedas guardadas y alertas.
5. Calidad de datos y reporte de errores.
6. UX, personas y accesibilidad.
7. Seguridad y privacidad operativa.
8. Comunicación, API pública e interoperabilidad.
9. Experiencia móvil, offline y centro de ayuda.
10. Ciclo de vida tecnológico, dependencias y continuidad.

La segunda revisión del manual añade los paquetes 12 y 13 y refuerza el descubrimiento geográfico, la gobernanza del cambio, el mapa de datos, el registro legal y el kit para bibliotecas aliadas.

La IA generativa se descarta explícitamente: solo se conservan sugerencias deterministas de duplicados y etiquetas. **No se adopta** BMS/ILS, MARC21/PICA, Z39.50/SRU, SIP2/NCIP/PAIA, Solr/Elasticsearch, repositorios digitales, METS/MODS ni IIIF.

---

## 1.1. Estado de implementación en esta rama

| Área | Estado |
| --- | --- |
| Catálogo, identificadores, citas, facetas, alertas, API y newsletter web | Implementado y cubierto por pruebas automatizadas |
| Administración de metadatos y reportes | Implementado; el tiempo de resolución se mide con el informe de calidad |
| Accesibilidad | Comprobación automatizada con axe; revisión manual pendiente según `docs/accesibilidad-manual.md` |
| Restauración | Simulacro local reproducible con `npm run simulacro:restauracion` y evidencia registrada |
| Seguridad operativa | Runbooks y tabla de evidencias en `docs/security-drills.md`; simulacro de incidente y rotación real pendientes |
| App Android, push y caché offline | Fuera de este repositorio; no se presenta como implementado hasta verificarlo en la app real |
| Licencia del manual | CC BY 4.0 según el apartado 1.5; el pie de la edición aún muestra 3.0 DE, confirmar con la publicación antes de reutilizar textos |

La documentación distingue explícitamente entre código implementado, prueba automatizada y procedimiento operativo pendiente. No se considera “terminado” un paquete solo por tener una página o un runbook.

---

## 2. Objetivos y no-objetivos

### Objetivos

- Mejorar la calidad y la interoperabilidad del catálogo.
- Hacer el descubrimiento más útil sin añadir infraestructura pesada.
- Reducir el riesgo operativo y documentar las garantías de privacidad.
- Mejorar la accesibilidad y la experiencia de las tareas clave.
- Dar a la comunidad canales de comunicación y participación sostenibles.
- Medir el impacto con datos propios, agregados y sin analítica de terceros.

### No-objetivos

- Sustituir SQLite/FTS5 por un motor de búsqueda externo.
- Implantar un sistema de gestión bibliotecaria institucional.
- Gestionar préstamo, adquisiciones, licencias o presupuesto de biblioteca.
- Digitalizar fondos, alojar repositorios o servir IIIF.
- Incorporar IA generativa ni enviar datos a modelos o proveedores externos.
- Copiar el manual sin adaptarlo al contexto de intercambio entre particulares.

---

## 3. Principios de diseño

1. **Cambios pequeños y reversibles.** Migraciones aditivas, feature flags cuando haga falta y rollback documentado.
2. **SQLite primero.** FTS5 y consultas de agregación antes que nuevas bases de datos.
3. **Datos abiertos, personas protegidas.** JSON-LD, citas y API pública de solo lectura; nunca datos personales en catálogo público.
4. **Privacidad por diseño.** Sin analítica de terceros, retención definida, minimización y consentimiento explícito.
5. **Accesibilidad como requisito.** WCAG 2.2 AA como objetivo, con pruebas automatizadas y revisión manual.
6. **Interoperabilidad sin dependencia.** Formatos estándar y APIs documentadas; nada de lock-in.
7. **Documentación y atribución.** ADRs, guías operativas y crédito al manual cuando se reutilicen ideas.

---

## 4. Línea base

Ya existe y se reutiliza:

- `works`, `books` y `listings` como aproximación a obra/edición/ejemplar.
- Búsqueda y filtros con SQLite FTS5.
- Importación de metadatos por ISBN (DNB/Open Library).
- Categorías, etiquetas, portadas, listas de lectura y libros similares.
- Mensajería E2E v1/v2, notificaciones y correo transaccional.
- Moderación, 2FA, exportación y borrado de cuenta.
- Backups cifrados, restauración, SBOM, SLSA, imágenes firmadas y health checks.
- Pruebas unitarias/integración, Playwright, axe y presupuesto de bytes.
- Bot y analítica de Mastodon en el repositorio `@wanderbibliothek/mastodon`.

Lo que falta o está incompleto:

- Identificadores persistentes y datos de autoridad.
- Exportación de citas.
- Facetas y búsquedas guardadas.
- Flujo de reporte de errores de metadatos.
- Declaración de accesibilidad y programa de usabilidad.
- Runbook de incidentes, `security.txt` y página de estado.
- API pública documentada.
- Newsletter/digest con doble opt-in.

---

## 5. Paquetes de trabajo

Cada paquete incluye objetivo, alcance, diseño técnico, pruebas, criterios de aceptación y esfuerzo orientativo.

### WP1. Identificadores y datos de autoridad

**Objetivo:** que cada obra y cada autoría tengan identificadores estables y verificables.

**Alcance**

- Tabla `book_identifiers` para ISBN, Wikidata, GND, ORCID, ISNI, OCLC, DOI y URLs de referencia.
- Tabla `entities` y `book_contributors` para autores, traductores, editoriales y otros roles, con `authority_id` opcional.
- Normalización de identificadores y validación de ISBN.
- Reconciliación asistida con Wikidata/GND; revisión humana antes de guardar.
- `sameAs` en JSON-LD.

**Diseño técnico**

- Migraciones aditivas en `src/lib/db/migrations.ts` (`v80`–`v84`), actualizando `SCHEMA_VERSION`.
- Repositorio `src/lib/repo/identifiers.ts`; las entidades y contribuyentes viven en el mismo módulo.
- Endpoints internos de administración para proponer y aprobar identificadores.
- Vista de ficha con identificadores y enlaces externos.
- Script de importación/reconciliación en `scripts/`.

**Esquema propuesto**

```sql
CREATE TABLE book_identifiers (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  scheme TEXT NOT NULL,
  value TEXT NOT NULL,
  url TEXT,
  source TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (scheme, value)
);

CREATE TABLE entities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  preferred_name TEXT NOT NULL,
  sort_name TEXT,
  wikidata_id TEXT,
  gnd_id TEXT,
  orcid TEXT,
  isni TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE book_contributors (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, entity_id, role)
);
```

**Pruebas**

- Validación de ISBN y normalización de esquemas.
- Reconciliación con datos simulados de Wikidata/GND.
- JSON-LD válido y con `sameAs`.
- Migración idempotente y compatible con datos existentes.

**Criterios de aceptación**

- Una obra puede tener varios identificadores y varios contribuyentes.
- La ficha muestra enlaces verificables.
- El JSON-LD valida con el validador de schema.org.
- No se rompen `books`, `works` ni `listings` existentes.

**Esfuerzo:** M/L (4-6 semanas). **Depende de:** WP2 para citas y WP9 para API pública.

---

### WP2. Exportación de citas

**Objetivo:** que cualquier persona pueda citar una obra en su gestor bibliográfico.

**Alcance**

- Formatos RIS, BibTeX y CSL-JSON.
- Botón de descarga en la ficha y en los resultados de búsqueda.
- Metadatos: título, autoría, editorial, año, ISBN, idioma, URL canónica y fecha de consulta.

**Diseño técnico**

- `src/lib/citation.ts` con formateadores puros y probados.
- Ruta `src/app/api/werk/[id]/citation/route.ts` con `format` validado por Zod.
- Enlaces `rel="alternate"` en la ficha.
- Sin datos personales ni de ejemplares concretos.

**Pruebas**

- Formatos exactos para casos con uno y varios autores.
- Caracteres especiales, títulos largos y autores institucionales.
- Respuesta 404 para obra inexistente.
- E2E de descarga.

**Criterios de aceptación**

- RIS y BibTeX abren en Zotero y gestores habituales.
- El contenido es estable y no incluye datos privados.
- Cobertura de pruebas y documentación actualizadas.

**Esfuerzo:** S (3-5 días).

---

### WP3. Facetas y recuperación de búsquedas sin resultados

**Objetivo:** mejorar el descubrimiento sin cambiar de motor de búsqueda.

**Alcance**

- Facetas por categoría, etiqueta, idioma, ciudad, estado del ejemplar y disponibilidad.
- Conteos coherentes con la búsqueda actual.
- Chips de filtros activos y limpieza de filtros.
- Sugerencias cuando no hay resultados: sinónimos, etiquetas cercanas, obras similares y ampliación de ciudad.
- Registro agregado de búsquedas sin resultados para mejorar el catálogo.
- Vista de mapa/lista por ciudad y proximidad, con agregación y sin direcciones exactas.

**Diseño técnico**

- Endpoint `GET /api/catalog/facets` con consultas `GROUP BY` sobre las tablas existentes.
- Índices SQLite para las columnas usadas en facetas.
- Componente de facetas en `/descubrir` y en la vista móvil.
- Cache corto en proceso si el catálogo crece.
- Agregación por ciudad o barrio; nunca coordenadas de personas ni direcciones exactas.

**Pruebas**

- Conteos de facetas iguales a los resultados filtrados.
- Combinaciones de facetas y orden.
- Búsquedas sin resultados con sugerencias.
- E2E de filtros y accesibilidad con axe.

**Criterios de aceptación**

- Añadir o quitar una faceta no pierde el resto de filtros.
- La URL es compartible y el estado se puede reconstruir.
- La tasa de búsquedas sin resultados se puede medir.
- El mapa no permite inferir direcciones ni identificar personas.

**Esfuerzo:** M (2-3 semanas).

---

### WP4. Búsquedas guardadas y alertas

**Objetivo:** que quien busca un libro pueda recibir avisos cuando aparezca.

**Alcance**

- Guardar una búsqueda con nombre.
- Alertas por nuevos ejemplares que cumplan los filtros.
- Frecuencia configurable y baja fácil.
- Reutilización de notificaciones y correo existentes.

**Diseño técnico**

- Tabla `saved_searches` con consulta serializada en JSON validado.
- Tarea de mantenimiento que evalúa búsquedas y crea notificaciones.
- Límite por cuenta y por día para evitar abusos.
- Enlace de baja en cada aviso.

**Esquema propuesto**

```sql
CREATE TABLE saved_searches (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  query_json TEXT NOT NULL,
  last_run_at TEXT,
  created_at TEXT NOT NULL
);
```

**Pruebas**

- Serialización y validación de filtros.
- No duplicar avisos para el mismo ejemplar.
- Límites por cuenta.
- E2E de alta y baja.

**Criterios de aceptación**

- Una búsqueda guardada genera como máximo un aviso por ejemplar nuevo.
- La baja funciona desde el correo y desde la cuenta.
- No se envían correos sin consentimiento.

**Esfuerzo:** M (1-2 semanas).

---

### WP5. Calidad de datos y reporte de errores

**Objetivo:** convertir la corrección de fichas en un proceso visible y medible.

**Alcance**

- Botón «informar de un error en esta ficha».
- Cola de revisión en administración.
- Informe periódico de calidad: campos vacíos, ISBN inválidos, duplicados probables, autores sin autoridad.
- Normalización de espacios, mayúsculas y títulos.

**Diseño técnico**

- Tabla `metadata_reports` o reutilización de `reports` con un tipo específico.
- Repositorio y endpoints con cuota y moderación.
- Script `scripts/calidad-catalogo.ts` para informes.
- Panel de administración con filtros y estados.

**Pruebas**

- Alta, resolución y descarte de reportes.
- Cálculo de métricas de calidad.
- Permisos y cuotas.
- E2E del formulario.

**Criterios de aceptación**

- Cualquier persona puede reportar sin exponer datos personales.
- La administración ve una cola priorizada.
- El informe de calidad se puede ejecutar sin tocar producción.

**Esfuerzo:** S/M (1-2 semanas).

---

### WP6. UX, personas y accesibilidad

**Objetivo:** mejorar las tareas clave con evidencia, no con intuiciones.

**Alcance**

- 4-5 personas documentadas.
- 5 pruebas de usabilidad con método *think aloud*.
- Métricas de éxito de tareas: publicar, buscar, pedir, cancelar, reportar.
- Declaración de accesibilidad pública (WCAG 2.2 AA / BITV como referencia).
- Checklist de los 13 puntos del *Servicestandard* (DIN SPEC 66336).

**Diseño técnico**

- `docs/personas.md` y `docs/usabilidad.md`.
- Página `/barrierefreiheit` con compromiso, limitaciones conocidas y contacto.
- Plantilla de issue para hallazgos de usabilidad.
- Revisión con axe y pruebas manuales de teclado y lector de pantalla.

**Pruebas**

- axe en las páginas clave.
- Navegación completa con teclado.
- Contraste y zoom al 200 %.
- Guion de prueba con 5 personas.

**Criterios de aceptación**

- La declaración de accesibilidad está publicada y es honesta.
- Los hallazgos críticos tienen issue y prioridad.
- Las tareas clave tienen una métrica base.

**Esfuerzo:** S/M (1-2 semanas de preparación y ejecución).

---

### WP7. Seguridad y privacidad operativa

**Objetivo:** documentar y probar lo que ya se hace bien, y cerrar huecos operativos.

**Alcance**

- `/.well-known/security.txt`.
- Runbook de incidentes y contactos.
- Simulacro de restauración de backup.
- Página de estado o monitorización externa.
- Registro de subencargados, retención y modelo de amenazas.
- Política de actualización de dependencias y revisión de CVEs.
- Mapa de datos: qué dato vive dónde, finalidad, base legal, retención y acceso.
- Registro legal: RGPD, BITV, términos, responsabilidad y contratos.
- Revisión trimestral de accesos y permisos.
- Formación básica de seguridad para administración y moderación.
- Límites y documentación de las garantías E2E.

**Diseño técnico**

- `public/.well-known/security.txt`.
- `docs/incident-response.md`, `docs/data-retention.md`, `docs/threat-model.md`.
- `docs/data-map.md`, `docs/legal-register.md`, `docs/access-review.md`, `docs/security-training.md`.
- `src/app/status/page.tsx` con estado de base, jobs y versión (sin secretos).
- Scripts de verificación de backups y restauración ya existentes, documentados.
- Registro de decisiones de seguridad en `docs/adr/`.

**Pruebas**

- Restauración completa en entorno de prueba.
- Comprobación de `security.txt`.
- Revisión de logs sin datos personales.
- Checklist de incidente simulada.

**Criterios de aceptación**

- Cualquier persona puede reportar una vulnerabilidad.
- El equipo sabe qué hacer en la primera hora de un incidente.
- La restauración se ha probado en los últimos 90 días.
- La política de retención coincide con el código.
- Existe un mapa de datos y un registro legal revisados.
- Los accesos se revisan al menos cada trimestre.

**Esfuerzo:** S/M (1-2 semanas).

---

### WP8. Comunicación, comunidad y newsletter

**Objetivo:** sostener la comunicación sin depender de plataformas opacas.

**Alcance**

- Calendario editorial y plantillas de contenido.
- Newsletter o digest con doble opt-in.
- Texto alternativo obligatorio en imágenes sociales.
- RSS/Atom y evaluación de ActivityPub.
- Presencia activa en `openbiblio.social`.
- Guía de estilo y tono.
- Gestión del cambio: anuncio previo, notas de release, periodo de comentarios y migración de hábitos.
- Sección «Novedades» en web/app y resumen mensual.
- Ayuda contextual enlazada al centro de ayuda.

**Diseño técnico**

- Reutilizar la cola de correo y las notificaciones existentes.
- Tabla de suscripciones con token de confirmación y baja.
- Plantillas de correo sin seguimiento.
- `docs/comunicacion.md` con pilares, frecuencia y ejemplos.
- `docs/change-management.md` con el proceso de anuncio, prueba y adopción.
- Reutilizar las tarjetas sociales y los textos del bot de Mastodon.

**Pruebas**

- Alta, confirmación y baja.
- No enviar a direcciones no confirmadas.
- Enlaces de baja válidos y de un solo uso.
- Texto alternativo en las tarjetas.

**Criterios de aceptación**

- Ningún correo se envía sin consentimiento verificable.
- La baja es inmediata y visible.
- El calendario editorial cubre al menos un trimestre.
- Cada cambio relevante tiene anuncio, notas y canal de comentarios.

**Esfuerzo:** M (1-2 semanas).

---

### WP9. API pública e interoperabilidad

**Objetivo:** permitir que otras personas y proyectos reutilicen el catálogo sin exponer datos personales.

**Alcance**

- API de solo lectura: obras, ediciones, disponibilidad agregada y metadatos.
- Especificación OpenAPI publicada.
- Exportación CSV/JSON del catálogo.
- Evaluar Atom/OAI-PMH para bibliotecas aliadas.
- Kit para bibliotecas aliadas: CSV/JSON, RIS/BibTeX, widget de búsqueda embebible y guía de integración.
- Límites de uso, cache y documentación.

**Diseño técnico**

- Rutas `src/app/api/public/works/route.ts` y `.../[id]/route.ts`.
- Serializador que excluya usuarios, ciudades exactas si se considera, y datos de contacto.
- `src/app/api/public/openapi.json/route.ts` o archivo estático generado.
- `src/app/api/public/export/route.ts` para CSV/JSON.
- Rate limit por IP y por token si se añade.
- Documentación en `docs/api-publica.md` y `docs/partners.md`.

**Pruebas**

- Contratos JSON estables.
- Ausencia de datos personales.
- Límites y errores.
- Validación de OpenAPI.

**Criterios de aceptación**

- La API responde sin sesión y no revela personas.
- La documentación permite integrarse en una tarde.
- Los cambios de contrato se anuncian y versionan.
- Una biblioteca aliada puede importar el catálogo y enlazar las fichas sin hablar con el equipo.

**Esfuerzo:** M (1-2 semanas).

---

### WP10. Sugerencias deterministas (sin IA generativa)

**Objetivo:** ayudar a revisar el catálogo con reglas explícitas y datos propios.

**Alcance**

- Detección de duplicados por título, autoría, ISBN y palabras compartidas.
- Sugerencia de etiquetas a partir del género y de otras obras de la misma categoría.
- Ninguna generación de texto, resumen, normalización automática ni proveedor externo.
- IA generativa descartada explícitamente; no se enviarán datos a modelos.

**Diseño técnico**

- Funciones puras y consultas SQLite; sin llamadas de red.
- Resultados como sugerencia, nunca aplicación automática.
- Revisión humana en administración.

**Pruebas**

- Casos de duplicado y no duplicado.
- Etiquetas sugeridas sin repetir las existentes.
- Sin dependencias externas ni datos personales.

**Criterios de aceptación**

- Todo el comportamiento se explica por reglas y datos del catálogo.
- No hay modelos generativos ni proveedores externos.
- Las sugerencias se revisan antes de aplicar.

**Esfuerzo:** S (ya implementado en la API de administración). **IA generativa: descartada.**

---

### WP11. Operación, observabilidad y documentación

**Objetivo:** que el proyecto siga siendo mantenible por una persona.

**Alcance**

- ADRs para decisiones importantes.
- Runbooks de despliegue, rollback, backup y mantenimiento.
- Panel de métricas técnicas sin datos personales.
- Revisión periódica de dependencias y CVEs.
- Actualización de `DOCUMENTATION.md`, `docs/architecture-map.md` y contadores de pruebas.

**Pruebas**

- `npm run check` en cada release.
- Simulacro de rollback.
- Revisión de documentación contra el código.

**Criterios de aceptación**

- Una persona nueva puede desplegar siguiendo la guía.
- Cada release tiene notas y rollback probado.
- La documentación no contradice el código.

**Esfuerzo:** continuo.

---

### WP12. Experiencia móvil, offline y centro de ayuda

**Objetivo:** que la app y la web cubran las tareas reales también con mala conexión, y que cualquier persona encuentre ayuda sin depender de soporte manual.

**Alcance**

- Revisar la app Android: navegación, accesibilidad, deep links, notificaciones push y cache offline de estantería/listas.
- Centro de ayuda con FAQ, guías paso a paso, vídeos cortos y textos en los tres idiomas.
- Estado vacío y onboarding consistentes entre web y app.
- Enlaces de ayuda contextuales en las tareas clave.

**Diseño técnico**

- `src/app/hilfe/page.tsx` (o ruta localizada equivalente) con contenido estático y componentes compartidos.
- Reutilizar el sistema de i18n y la documentación existente.
- Deep links documentados (`/werk/...`, `/obra/...`, `/estanteria`).
- Cache offline en la app con almacenamiento local y sincronización explícita.
- Medición de uso de ayuda sin datos personales.

**Pruebas**

- Navegación con teclado y lector de pantalla en web.
- Pruebas manuales en Android con red lenta y sin conexión.
- Enlaces profundos desde Mastodon y correo.
- axe en el centro de ayuda.

**Criterios de aceptación**

- Las tareas clave tienen ayuda contextual y FAQ.
- La app permite consultar estantería y listas guardadas sin conexión.
- La documentación de deep links y push está publicada.
- El centro de ayuda es accesible y está traducido.

**Esfuerzo:** M (2-3 semanas). **Depende de:** WP6.

---

### WP13. Ciclo de vida tecnológico, dependencias y continuidad

**Objetivo:** reducir el riesgo de que el proyecto dependa de una sola persona, de una librería sin mantenimiento o de un servicio que pueda desaparecer.

**Alcance**

- Inventario de dependencias, servicios externos y responsables.
- Radar tecnológico: versiones soportadas, fechas de fin de soporte y plan de actualización.
- Plan de salida para servicios críticos (correo, hosting, analítica, Mastodon, proveedores ISBN).
- Factor bus: documentación de decisiones, accesos y runbooks; revisión de accesos.
- Calendario operativo: backups, restauración, certificados, dependencias y revisión de permisos.
- Sostenibilidad: tamaño de imágenes, cache, energía del hosting y longevidad del dispositivo.

**Diseño técnico**

- `docs/technology-radar.md`, `docs/service-inventory.md`, `docs/exit-strategy.md`, `docs/operations-calendar.md`, `docs/access-review.md`.
- Reutilizar SBOM y `npm audit`/Trivy; añadir un informe trimestral.
- Revisión de dependencias en cada release y ventana de actualización.
- Registro de decisiones en ADRs.

**Pruebas**

- Simulacro de sustitución de un servicio no crítico.
- Restauración completa y rollback.
- Revisión trimestral de accesos y dependencias.

**Criterios de aceptación**

- Cada servicio crítico tiene responsable, plan de salida y documentación.
- Las dependencias sin soporte tienen plan de actualización o sustitución.
- El calendario operativo se cumple y se revisa.
- El proyecto puede sobrevivir a la ausencia temporal de una persona clave.

**Esfuerzo:** S/M continuo. **Depende de:** WP7.

---

## 6. Hoja de ruta

### 0-30 días

- `security.txt`, declaración de accesibilidad y página de estado.
- Personas y plan de usabilidad.
- Auditoría de JSON-LD y exportación de citas.
- Botón de reporte de errores y primer informe de calidad.
- Centro de ayuda mínimo y FAQ.
- Mapa de datos y registro legal inicial.
- Inventario de dependencias y servicios.
- Revisión de accesos.
- ADR inicial y actualización de documentación.

### 30-90 días

- Facetas y recuperación de búsquedas sin resultados.
- Búsquedas guardadas y alertas.
- Tabla de identificadores y reconciliación con Wikidata/GND.
- API pública de lectura y OpenAPI.
- Newsletter/digest con doble opt-in.
- Runbook de incidentes y simulacro de restauración.
- Móvil/offline: estantería y listas guardadas.
- Gestión del cambio y «Novedades».
- Kit para bibliotecas aliadas.
- Radar tecnológico y plan de salida.

### 90-180 días

- Modelo de entidades y contribuyentes.
- Enlaces a copias digitales y páginas de autor.
- Sugerencias deterministas de duplicados y etiquetas (sin IA generativa).
- Interoperabilidad con bibliotecas aliadas.
- Trust & safety: reputación, incidencias y logística.
- Push y deep links de la app.
- Simulacro de sustitución de servicio.
- Revisión de sostenibilidad y ciclo de vida.
- Segunda ronda de usabilidad y accesibilidad.

---

## 7. Métricas de éxito

- **Catálogo:** porcentaje de obras con ISBN, con identificador de autoridad y sin duplicados.
- **Descubrimiento:** tasa de búsquedas sin resultados, uso de facetas y conversión búsqueda → solicitud.
- **Calidad:** tiempo medio de resolución de reportes de metadatos.
- **UX:** éxito de tareas clave y hallazgos críticos de accesibilidad.
- **Operación:** backups verificados, tiempo de restauración, CVEs críticas corregidas.
- **Comunicación:** altas confirmadas en newsletter, bajas y engagement en Mastodon.
- **Interoperabilidad:** integraciones documentadas y uso de la API pública.
- **Ayuda y móvil:** uso del centro de ayuda, tareas resueltas sin soporte y uso offline.
- **Continuidad:** dependencias sin soporte, revisiones de acceso y simulacros completados.

---

## 8. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Convertir el proyecto en un BMS | No-objetivos explícitos y revisión de alcance |
| Migraciones rompen datos | Migraciones aditivas, backup previo y rollback probado |
| Datos de autoridad erróneos | Revisión humana y fuentes citadas |
| API pública abusada | Solo lectura, cuotas, cache y sin datos personales |
| Automatización opaca | Solo reglas deterministas, revisión humana y datos del catálogo |
| Newsletter se percibe como spam | Doble opt-in, baja clara y frecuencia moderada |
| Mantenimiento insostenible | Cambios pequeños, feature flags y documentación |
| Deuda de accesibilidad | axe en CI, revisión manual y declaración pública |

---

## 9. Gobernanza y documentación

- **ADRs** en `docs/adr/` para decisiones de arquitectura y datos.
- **Issues** con plantilla de problema, propuesta y criterios de aceptación.
- **Release notes** con cambios, migraciones y rollback.
- **Atribución:** citar el *Handbuch IT in Bibliotheken* ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de)) cuando se reutilicen ideas o textos.
- **Revisión comunitaria:** publicar el roadmap y abrir periodos de comentarios antes de cambios grandes.

---

## 10. Anexos

### A. Endpoints propuestos

```text
GET  /api/werk/[id]/citation?format=ris|bibtex|csl-json
GET  /api/catalog/facets
GET  /api/saved-searches
POST /api/saved-searches
DELETE /api/saved-searches/[id]
POST /api/metadata-reports
GET  /api/public/works
GET  /api/public/works/[id]
GET  /api/public/openapi.json
GET  /.well-known/security.txt
GET  /barrierefreiheit
GET  /status
GET  /hilfe
GET  /was-ist-neu
GET  /api/public/export?format=csv|json
```

### B. Archivos previstos

```text
src/lib/repo/identifiers.ts
src/lib/repo/entities.ts
src/lib/repo/saved-searches.ts
src/lib/repo/metadata-reports.ts
src/lib/citation.ts
src/lib/facets.ts
src/app/api/werk/[id]/citation/route.ts
src/app/api/catalog/facets/route.ts
src/app/api/saved-searches/route.ts
src/app/api/metadata-reports/route.ts
src/app/api/public/works/route.ts
src/app/api/public/export/route.ts
src/app/barrierefreiheit/page.tsx
src/app/status/page.tsx
src/app/hilfe/page.tsx
src/app/was-ist-neu/page.tsx
public/.well-known/security.txt
docs/adr/
docs/incident-response.md
docs/threat-model.md
docs/data-retention.md
docs/data-map.md
docs/legal-register.md
docs/access-review.md
docs/security-training.md
docs/change-management.md
docs/partners.md
docs/technology-radar.md
docs/service-inventory.md
docs/exit-strategy.md
docs/operations-calendar.md
docs/api-publica.md
docs/personas.md
docs/comunicacion.md
scripts/calidad-catalogo.ts
```

### C. Definition of Done

Cada paquete se considera terminado cuando:

- Tiene migración probada y reversible.
- Tiene pruebas unitarias/integración y, si aplica, E2E.
- Respeta accesibilidad y privacidad.
- Está documentado y con notas de release.
- Pasa `typecheck`, `lint`, tests, cobertura y build.
- Se ha desplegado en staging o se ha validado con el build de producción.

---

## 11. Fuente

Este plan se inspira en el [Handbuch IT in Bibliotheken](https://it-in-bibliotheken.de/), en especial los capítulos 2 (infraestructura), 3 (IT-Management), 4 (proyecto), 5 (análisis de requisitos), 6 (privacidad y seguridad), 7 (datos y metadatos), 9 (descubrimiento), 10 (digitalización), 12 (IA, descartada en su parte generativa), 13 (comunicación) y 14 (competencias). La segunda revisión se centró en los capítulos 2, 3, 4 y 14. El manual se publica bajo CC BY 4.0.
