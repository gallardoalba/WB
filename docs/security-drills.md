# Simulacros de seguridad

## Trimestral
- Restauración de backup.
- Revisión de accesos y 2FA.
- Comprobación de `security.txt`.
- Revisión de dependencias y CVEs.

## Anual
- Sustitución de un servicio no crítico.
- Ejercicio de comunicación de incidente.
- Revisión del modelo de amenazas.
- Revisión de retención y contratos.

Registrar fecha, participantes, resultado y acciones.

## Estado de evidencias

| Procedimiento | Estado |
| --- | --- |
| Restauración de backup | Ejecutada el 2026-12-05 con el esquema v81; repetir tras la v83 |
| Revisión de accesos y 2FA | Pendiente de la próxima revisión trimestral |
| `security.txt` | Comprobado en CI; revisar caducidad cada trimestre |
| Dependencias y CVEs | Revisión automatizada; informe trimestral pendiente |
| Simulación de incidente | Pendiente |
| Sustitución de servicio no crítico | Pendiente |

## Registro

- **2026-12-05 — Restauración real (local).** Copia cifrada de 2,1 MB generada con `db:backup`; restaurada con `db:restore-drill` en un directorio limpio. Resultado: integridad `ok`, 66 tablas, esquema v81 (histórico; la base actual está en v83), 1 libro de prueba, restauración aceptada por el código actual. Aviso sin impacto: la base de prueba no tenía carpeta de portadas.
