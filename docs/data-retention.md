# Retención de datos

| Dato | Retención | Notas |
|---|---|---|
| Sesiones | hasta expiración | se purgan en mantenimiento |
| Notificaciones leídas | 90 días | las no leídas, 180 |
| Eventos de actividad | 180 días | agregados para métricas |
| Reportes resueltos | 1 año | auditoría de moderación aparte |
| Apelaciones resueltas | 2 años | texto libre |
| Auditoría de moderación | 730 días | configurable |
| Búsquedas sin resultados | 180 días | solo texto normalizado, día y contador; sin usuario ni IP |
| Suscripciones al boletín | mientras estén confirmadas o pendientes | se conservan hasta baja o purga manual |
| Correos pendientes | según cola | se purgan al entregar o fallar |
| Backups | según política del host | cifrados y fuera del servidor |

Cualquier cambio debe reflejarse en `/datenschutz` y en el código.
