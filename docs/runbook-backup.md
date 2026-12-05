# Runbook de backup y restauración

1. Comprobar la última copia y su fecha.
2. Descargar y verificar la copia cifrada.
3. Restaurar en un entorno aislado.
4. Ejecutar `PRAGMA quick_check` y comprobar `/api/health`.
5. Probar login, catálogo y una operación de solo lectura.
6. Documentar duración, incidencias y versión.
7. Repetir al menos cada 90 días y conservar el registro.
8. Para el ensayo rápido en desarrollo o staging: `npm run build && npm run simulacro:restauracion -- --source <base-o-copia>`.
