import { SCHEMA_VERSION } from "./db/schema";

export type HealthSnapshot = {
  status: number;
  body: {
    status: "ok" | "error";
    database: "ok" | "unknown";
    schema: "ok" | "newer";
    schemaVersion: number;
    proxy?: "trusted" | "direct";
  };
};

/**
 * Construye la respuesta de `/api/health` a partir de lo que ya se ha leído.
 *
 * Se separa del handler para poder probar el caso importante sin montar un
 * contexto de Next: una base más nueva que el código no puede responder «ok».
 */
export function healthSnapshot(input: {
  databaseOk: boolean;
  schemaVersion: number;
  trustedProxy: boolean;
}): HealthSnapshot {
  if (input.schemaVersion > SCHEMA_VERSION) {
    return {
      status: 503,
      body: {
        status: "error",
        database: input.databaseOk ? "ok" : "unknown",
        schema: "newer",
        schemaVersion: input.schemaVersion,
      },
    };
  }
  return {
    status: 200,
    body: {
      status: "ok",
      database: input.databaseOk ? "ok" : "unknown",
      schema: "ok",
      schemaVersion: input.schemaVersion,
      proxy: input.trustedProxy ? "trusted" : "direct",
    },
  };
}
