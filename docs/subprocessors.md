# Subencargados y proveedores

| Proveedor | Función | Datos | Contrato | Alternativa |
|---|---|---|---|---|
| Hosting/VPS | ejecución | base y tráfico | según operador | contenedor + volumen |
| Brevo o webhook de correo | entrega de correo | dirección, asunto y texto | DPA del proveedor | webhook propio |
| Open Library / DNB | metadatos ISBN | ISBN y consulta | API pública | alta manual |
| GitHub | código y releases | código y artefactos | términos del servicio | autoalojado |
| Mastodon | comunicación | contenido público | términos de la instancia | RSS propio |

No se envían mensajes E2E ni datos de la bandeja a ningún proveedor. Revisar este registro en cada cambio de proveedor.
