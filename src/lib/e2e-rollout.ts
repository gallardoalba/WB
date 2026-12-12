/**
 * Control de despliegue de C2.5.
 *
 * El modo se lee de variables `NEXT_PUBLIC_*` porque la decisión se toma en el
 * cliente: `off`, `canary` (porcentaje estable por cuenta) o `all`. Un valor
 * inválido cae a `off`; nunca se activa por accidente.
 */
export type RolloutMode = "off" | "canary" | "all";

/**
 * El camino v2 ya está implementado y probado; sigue sujeto a la cohorte de
 * C2.5 y a que C2.6 cierre recuperación/OTK antes de un canario real.
 */
export const VODOZEMAC_MESSAGE_PATH_READY = true;

export type RolloutDecision = {
  mode: RolloutMode;
  canaryPercent: number;
  bucket: number;
  enabled: boolean;
};

type RolloutEnv = {
  NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT?: string;
  NEXT_PUBLIC_E2E_VODOZEMAC_CANARY?: string;
};

/**
 * Lectura del entorno por defecto.
 *
 * Cada variable se referencia como una propiedad literal de `process.env`: es
 * la única forma en la que Next la incrusta en el bundle del cliente. Leerla a
 * través de una variable (`env.<nombre>`) no se inlinea y el flag quedaría
 * siempre en `off`.
 */
function defaultEnv(): RolloutEnv {
  return {
    NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT,
    NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: process.env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY,
  };
}

export function rolloutMode(env: RolloutEnv = defaultEnv()): RolloutMode {
  const value = (env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT ?? "off").trim().toLowerCase();
  return value === "all" || value === "canary" ? value : "off";
}

export function canaryPercent(env: RolloutEnv = defaultEnv()): number {
  const raw = Number(env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY ?? "0");
  if (!Number.isFinite(raw)) return 0;
  return Math.min(100, Math.max(0, Math.floor(raw)));
}

/** Bucket estable 0–99 por cuenta; la misma cuenta cae siempre en el mismo. */
export function rolloutBucket(userId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < userId.length; index += 1) {
    hash ^= userId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 100;
}

export function rolloutDecision(
  userId: string,
  env: RolloutEnv = defaultEnv(),
): RolloutDecision {
  const mode = rolloutMode(env);
  const percent = canaryPercent(env);
  const bucket = rolloutBucket(userId);
  return {
    mode,
    canaryPercent: percent,
    bucket,
    enabled: mode === "all" || (mode === "canary" && bucket < percent),
  };
}

/** La migración sólo se ofrece a la cohorte habilitada. */
export function canMigrateToVodozemac(
  userId: string,
  env: RolloutEnv = defaultEnv(),
): boolean {
  return rolloutDecision(userId, env).enabled;
}
