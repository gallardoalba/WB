# Plan de usabilidad

## Objetivo
Comprobar las tareas clave con personas reales y convertir hallazgos en issues accionables.

## Personas
Ver `docs/personas.md`. Cada ronda debe incluir al menos una persona con poca familiaridad tecnológica y otra que use lector de pantalla o teclado.

## Tareas
1. Publicar un libro con ISBN y portada.
2. Buscar un título y filtrar por ciudad e idioma.
3. Pedir un ejemplar y acordar la entrega.
4. Cancelar una solicitud.
5. Guardar una búsqueda y entender el aviso.
6. Reportar un error en una ficha.
7. Informar de un error en una ficha.

## Método
- 5 personas por ronda, think-aloud.
- Sesiones de 30-45 minutos, entorno tranquilo.
- Registrar éxito, tiempo, errores y citas literales.
- Consentimiento y anonimización.

## Salida
- Issues con severidad (`bloqueante`, `grave`, `mejora`) y evidencia.
- Resumen en `docs/usabilidad.md` con fecha y versión.
- Revisión de accesibilidad con axe y teclado en cada ronda.

## Checklist DIN SPEC 66336
Revisar los 13 puntos del Servicestandard: entender necesidades, problema y objetivos, responsabilidad, probar y adaptar, reutilizar, accesibilidad, estándares abiertos, privacidad, seguridad, open source, disponibilidad, medición y marco legal.

## Estado

- Kit y plantilla de issues preparados.
- Revisión heurística inicial (2026-12-05): se revisaron las tareas clave de catálogo, facetas, sin resultados, ayuda, boletín y reporte de metadatos.
- Auditoría automatizada: axe pasa en las páginas de servicio y en el catálogo sin resultados; la suite completa de Chromium pasa.
- **Pendiente:** la ronda con 5 personas reales requiere agenda y participantes; no se sustituye por pruebas automáticas.
