# Revisión manual de accesibilidad

La suite axe cubre barreras automáticas, pero WCAG 2.2 AA exige comprobaciones que ninguna herramienta demuestra sola. Esta lista separa lo comprobado de lo pendiente.

## Automatizado

- [x] axe en portada, catálogo, ficha, lectoras, acceso, ayuda, barrierefreiheit, novedades, estado, newsletter, informe de metadatos y búsquedas guardadas.
- [x] Presupuesto de tipos y campos de texto de al menos 16 px.
- [x] `prefers-reduced-motion` en la suite axe.

## Manual pendiente

- [ ] Recorrido completo con teclado: publicar, buscar, pedir, cancelar, reportar y gestionar alertas.
- [ ] Foco visible y orden lógico en diálogos, errores y paneles que se abren.
- [ ] NVDA en Windows y VoiceOver en macOS/iOS.
- [ ] Zoom al 200 % y 400 % sin pérdida de contenido ni desplazamiento horizontal inesperado.
- [ ] Contraste real de estados deshabilitados, avisos y errores.
- [ ] Anuncios dinámicos con `aria-live` en resultados, filtros y mensajes de guardado.
- [ ] Revisión con red lenta y conexión intermitente.
- [ ] Pruebas con personas usuarias y registro de hallazgos con fecha, tarea y resultado.

## Registro

Cada pasada manual debe anotar: fecha, revisión, navegador/sistema, lector de pantalla, tareas, hallazgos, issues abiertas y si se considera bloqueante. Los hallazgos críticos se enlazan desde la declaración pública de accesibilidad.
