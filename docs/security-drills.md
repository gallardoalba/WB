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
| Restauración de backup | Ejecutada el 2026-12-05 con el esquema v84 mediante `npm run simulacro:restauracion`; RTO 628 ms (589 ms de arranque + 34 ms de copia/restauración), 5/5 comprobaciones |
| Revisión de accesos y 2FA | Pendiente de la próxima revisión trimestral |
| `security.txt` | Comprobado en CI; revisar caducidad cada trimestre |
| Dependencias y CVEs | Revisión automatizada; informe trimestral pendiente |
| Simulación de incidente | Pendiente |
| Rotación de secretos | Script disponible (`npm run rotate:secrets`); ejecución real pendiente |
| Revocación de accesos administrativos | Pendiente de la próxima revisión |
| Rollback de versión | Procedimiento documentado; ensayo pendiente |
| Sustitución de servicio no crítico | Pendiente |

## Registro

- **2026-12-05 — Simulacro local con v84.** `npm run simulacro:restauracion -- --source /tmp/opencode/e2e-audit7/wb.db`: copia consistente, restauración en directorio vacío, migración v84, arranque de `next start`, `/api/health` en 589 ms y simulacro completo en 628 ms, con 5/5 comprobaciones (salud, versión, catálogo, exportación y portada). Informe en `.data/reports/restauracion-2026-12-05T16-42-36-941Z.json`.
- **2026-12-05 — Restauración real (local).** Copia cifrada de 2,1 MB generada con `db:backup`; restaurada con `db:restore-drill` en un directorio limpio. Resultado: integridad `ok`, 66 tablas, esquema v81 (histórico; la base actual está en v84), 1 libro de prueba, restauración aceptada por el código actual. Aviso sin impacto: la base de prueba no tenía carpeta de portadas.
