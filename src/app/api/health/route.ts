import { connection } from "next/server";
import { getDb } from "@/lib/db";
import { healthSnapshot } from "@/lib/health";
import { route } from "@/lib/route";
import { hasClientIp } from "@/lib/throttle";

export const GET = route({ auth: "none" }, async () => {
  await connection();
  try {
    const db = getDb();
    const { value } = db.prepare("SELECT 1 AS value").get() as { value: number };
    const schemaVersion = db.pragma("user_version", { simple: true }) as number;
    const snapshot = healthSnapshot({
      databaseOk: value === 1,
      schemaVersion,
      trustedProxy: hasClientIp(),
    });
    return Response.json(snapshot.body, {
      status: snapshot.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[health] base de datos no disponible", error);
    return Response.json({ status: "error" }, { status: 503 });
  }
});
