import { localDatabase } from "./db";

/**
 * El acceso tiene un límite de **20 entradas por cuenta cada 15 minutos** y la
 * suite entra muchas veces con las mismas cuentas de demostración. Con dos
 * pasadas seguidas se agotaba la cuota y las pruebas fallaban por un 429 que no
 * tenía nada que ver con lo que estaban comprobando (el botón de cuenta no
 * aparecía porque el login se había rechazado).
 *
 * Antes de cada ejecución se vacía la tabla de cuotas de la base **local** de
 * desarrollo. No se toca nada si las pruebas apuntan a un servidor ajeno
 * (`PLAYWRIGHT_BASE_URL`), porque ahí la base no es nuestra.
 */
export default function globalSetup(): void {
  // Si alguien apunta WANDERBIBLIOTHEK_DB a una base real, esta suite la
  // vaciaría. Solo se acepta una ruta explícita que parezca de pruebas, salvo
  // permiso explícito.
  const explicit = process.env.WANDERBIBLIOTHEK_DB?.trim();
  if (
    explicit &&
    !/(^|\/)(tmp|e2e)(\/|$)|e2e/i.test(explicit) &&
    process.env.E2E_ALLOW_DB_WRITE !== "1"
  ) {
    throw new Error(
      `WANDERBIBLIOTHEK_DB=${explicit} no parece una base de pruebas. Usa una ruta con «e2e»/tmp o define E2E_ALLOW_DB_WRITE=1.`,
    );
  }
  // Contra un servidor ajeno no se toca nada. Si es local se limpia su base,
  // que es la que declara `WANDERBIBLIOTHEK_DB` (o la de `.data` por defecto).
  const db = localDatabase();
  if (!db) return;
  try {
    db.prepare("DELETE FROM throttle").run();
    // Los fallos de reautenticación también gastan una ventana; una pasada
    // anterior no debe dejar bloqueadas a las cuentas demo.
    db.prepare("DELETE FROM auth_attempts").run();
    // Las conversaciones directas y las claves van con el navegador que las
    // usó: se limpian para que cada pasada empiece sin mensajes ni huellas de
    // ejecuciones anteriores (si no, la segunda pasada encontraba una clave
    // publicada que no era la del navegador nuevo).
    for (const sql of [
      "DELETE FROM dm_messages",
      "DELETE FROM dm_threads",
      "DELETE FROM dm_reads",
      "DELETE FROM notifications WHERE type = 'direct'",
      "DELETE FROM public_key_history",
      // v40: las ranuras activas están en `user_keys`; borrar solo las columnas
      // antiguas dejaba una clave publicada de la pasada anterior.
      "DELETE FROM user_keys",
      // v2: los dispositivos viven en su propia tabla. Si no se limpian, cada
      // pasada deja uno publicado que este navegador no puede abrir y el tope de
      // cinco acaba rechazando la activación.
      // El registro y las instantáneas también se vacían: el tope diario de
      // cambios cuenta las líneas del registro y arrastraba las de pasadas
      // anteriores, así que la segunda ejecución fallaba con un 429.
      "DELETE FROM device_one_time_keys",
      "DELETE FROM device_keys",
      "DELETE FROM key_directory_log",
      "DELETE FROM key_snapshots",
      "UPDATE users SET public_key = NULL, public_key_id = NULL",
    ]) {
      db.prepare(sql).run();
    }
  } catch {
    // Base aún sin migrar o bloqueada: el servidor la creará al arrancar.
  } finally {
    db?.close();
  }
}
