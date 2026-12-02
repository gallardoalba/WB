/**
 * Arranque del servidor: se comprueba el entorno antes de servir la primera
 * petición. En desarrollo no hace nada.
 *
 * Next ejecuta `register()` una vez por proceso; durante `next build` también
 * puede invocarse para prerenderizar, y ahí no tiene sentido exigir TLS ni
 * proveedor de correo (el build no necesita ninguno de los dos).
 */
export async function register() {
  // Solo el servidor de Node: los runtime de borde no comparten este entorno.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE?.startsWith("phase-production-build")) return;
  if (process.env.NODE_ENV !== "production") return;

  const { assertEnv } = await import("./lib/env-check");
  assertEnv();
  // Migrar durante el arranque, no en la primera petición: así el healthcheck
  // no compite con una migración larga y una base más nueva falla en seguida.
  const { getDb } = await import("./lib/db");
  getDb();
}

/**
 * Errores de servidor no capturados por el envoltorio de rutas: render de
 * páginas, componentes de servidor, SSE y tareas. Se mandan al mismo sistema
 * de alertas que los errores de API, con la ruta ya privacy-safe del contexto.
 */
export const onRequestError = async (
  error: unknown,
  request: { path: string; method: string },
  context: { routePath?: string; routeType?: string },
): Promise<void> => {
  const { privacySafePath, reportError } = await import("./lib/observability");
  reportError(error, {
    source: "request",
    path: privacySafePath(request.path),
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
  });
};
