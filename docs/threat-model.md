# Modelo de amenazas

## Activos
- Cuentas, sesiones, correos, ciudades y mensajes cifrados.
- Catálogo y disponibilidad.
- Claves, backups y secretos de operación.

## Amenazas principales
- Robo de sesión o de token de administración.
- Spam, scraping y abuso de cuotas.
- Suplantación de identidad y cuentas falsas.
- Fugas por logs, backups o proveedores.
- Dependencias comprometidas o sin mantenimiento.

## Mitigaciones actuales
- 2FA para administración, sesiones httpOnly, hash de sesión, cuotas y origen.
- Mensajería E2E; el servidor no lee el contenido.
- Backups cifrados, SBOM, SLSA e imágenes firmadas.
- Retención y minimización de datos.

## Límites
- El servidor ve metadatos de entrega y actividad necesaria.
- TOFU en claves: la verificación de huellas es responsabilidad de las personas.
- Un dispositivo comprometido puede leer mensajes futuros.
