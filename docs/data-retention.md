# Retención de datos

| Dato | Retención | Notas |
|---|---|---|
| Sesiones | hasta expiración | se purgan en mantenimiento |
| Notificaciones leídas | 90 días | las no leídas, 180 |
| Eventos de actividad | 180 días | agregados para métricas |
| Reportes resueltos | 1 año | auditoría de moderación aparte |
| Apelaciones resueltas | 2 años | texto libre |
| Auditoría de moderación | 730 días | configurable |
| Búsquedas sin resultados | 180 días | texto normalizado máximo 60 caracteres, día y contador; se descartan correo, teléfono y URL; puede contener nombres propios; sin usuario ni IP; `purgeSearchMisses(180)` |
| Suscripciones al boletín | bajas: 1 año; pendientes con token caducado hace más de 90 días; confirmadas: hasta la baja | `purgeNewsletterSubscriptions()` en el cron de mantenimiento |
| Correos pendientes | según cola | se purgan al entregar o fallar |
| Backups | según política del host | cifrados y fuera del servidor |

Cualquier cambio debe reflejarse en `/datenschutz` y en el código.
