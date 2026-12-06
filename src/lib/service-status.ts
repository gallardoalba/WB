/**
 * Veredicto de la página pública de estado.
 *
 * Solo usa lo que esa página puede leer sin exponer métricas internas: la base
 * de datos y la cola de correo. El panel de administración añade disco, copias
 * y latencia, así que puede ponerse en «atención» por motivos que aquí no se
 * ven; lo que no puede pasar es que esta página diga «correcto» con la base
 * caída, con correos fallidos o con la cola parada.
 */
export type ServiceVerdict = "ok" | "warning" | "error";

/** Estado del envío de correo, en los tres niveles que entiende la página. */
export type MailHealth = "normal" | "delayed" | "failing";

/**
 * Minutos de espera a partir de los cuales la cola se considera atascada.
 *
 * Los correos salen en segundos; cinco minutos ya es un retraso que se nota al
 * esperar la confirmación de la cuenta.
 */
export const MAIL_DELAY_MINUTES = 5;

export function mailHealth({
  failedJobs,
  overdueMinutes,
}: {
  failedJobs: number;
  overdueMinutes: number;
}): MailHealth {
  if (failedJobs > 0) return "failing";
  return overdueMinutes >= MAIL_DELAY_MINUTES ? "delayed" : "normal";
}

export function serviceVerdict({
  database,
  mail,
}: {
  database: boolean;
  mail: MailHealth;
}): ServiceVerdict {
  if (!database) return "error";
  return mail === "normal" ? "ok" : "warning";
}
