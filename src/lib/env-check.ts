/**
 * Comprobación del entorno de despliegue.
 *
 * El objetivo es que una configuración incompleta se vea **al arrancar** y no
 * tres días después, cuando alguien intenta verificar su correo o activar la
 * administración. Cada regla explica la consecuencia real de la variable que
 * falta, porque el mensaje es lo que se lee en el `journalctl` del servidor.
 *
 * Solo se aplica en producción: en desarrollo no hay TLS, ni proveedor de
 * correo, ni cron, y la app está pensada para funcionar sin nada de eso.
 */

import { createPrivateKey } from "node:crypto";

import { parseSender } from "./mailer";

export type EnvSeverity = "error" | "warn";

export type EnvIssue = {
  /** Nombre de la variable afectada. */
  key: string;
  severity: EnvSeverity;
  message: string;
};

export type EnvLike = Record<string, string | undefined>;

const has = (env: EnvLike, key: string) => Boolean(env[key]?.trim());

/** Las claves de 32 bytes (cifrado y copias) van en hexadecimal o en base64. */
function isKeyOf32Bytes(value: string): boolean {
  const raw = value.trim();
  const bytes = /^[a-f0-9]{64}$/i.test(raw)
    ? Buffer.from(raw, "hex").length
    : Buffer.from(raw, "base64").length;
  return bytes === 32;
}

/** La clave de cifrado debe ser de 32 bytes, en hexadecimal o en base64. */
function isValidEncryptionKey(value: string): boolean {
  return isKeyOf32Bytes(value);
}

/**
 * ¿Es una clave privada Ed25519 en PKCS#8?
 *
 * Se comprueba aquí, y no importando `transparency.ts`, porque ese módulo abre
 * la base de datos: la revisión del entorno corre antes de que exista conexión.
 */
function isEd25519Pkcs8(value: string): boolean {
  try {
    const raw = value.trim();
    const key = raw.includes("BEGIN")
      ? createPrivateKey(raw)
      : createPrivateKey({ key: Buffer.from(raw, "base64"), format: "der", type: "pkcs8" });
    return key.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

/** Ruta absoluta: una relativa depende del directorio de la release. */
function isAbsolutePath(value: string): boolean {
  return value.trim().startsWith("/");
}

/**
 * Devuelve los problemas del entorno. Con `WANDERBIBLIOTHEK_SKIP_ENV_CHECK=1` no se
 * comprueba nada: sirve para un entorno de pruebas donde se asume la carencia.
 */
export function checkEnv(env: EnvLike = process.env): EnvIssue[] {
  if (env.NODE_ENV !== "production") return [];
  if (env.WANDERBIBLIOTHEK_SKIP_ENV_CHECK === "1") return [];

  const issues: EnvIssue[] = [];
  const error = (key: string, message: string) => issues.push({ key, severity: "error", message });
  const warn = (key: string, message: string) => issues.push({ key, severity: "warn", message });

  const siteUrl = env.NEXT_PUBLIC_SITE_URL?.trim() ?? "";
  if (!siteUrl) {
    error(
      "NEXT_PUBLIC_SITE_URL",
      "Falta la URL pública: el sitemap y los canonical apuntarían a localhost.",
    );
  } else if (!siteUrl.startsWith("https://")) {
    // La cookie de sesión es __Host- (exige Secure): sobre HTTP el navegador la
    // descarta y el acceso entra en bucle.
    error(
      "NEXT_PUBLIC_SITE_URL",
      "Debe empezar por https://: la cookie de sesión es __Host- y el navegador la descarta sobre HTTP.",
    );
  }

  // Correo: o la API de Brevo (clave y remitente) o un webhook propio. Sin
  // ninguno de los dos no hay confirmación de cuenta ni recuperación.
  if (!has(env, "MAIL_WEBHOOK_URL") && !has(env, "BREVO_API_KEY")) {
    error(
      "MAIL_WEBHOOK_URL",
      "Sin proveedor de correo (`BREVO_API_KEY` + `MAIL_FROM`, o `MAIL_WEBHOOK_URL`) nadie puede confirmar su cuenta (en producción es obligatorio para publicar) ni recuperar la contraseña.",
    );
  } else if (!has(env, "MAIL_WEBHOOK_URL")) {
    // Con Brevo el remitente no es opcional: la API lo exige y, sin él, cada
    // envío acabaría en un 400 que solo se ve en la cola del cron.
    if (!has(env, "MAIL_FROM")) {
      error(
        "MAIL_FROM",
        "Brevo necesita un remitente autenticado en la cuenta: `MAIL_FROM=\"Wanderbibliothek <no-reply@tu-dominio>\"`.",
      );
    } else if (!parseSender(env.MAIL_FROM)) {
      error(
        "MAIL_FROM",
        "No es una dirección válida: se admite `correo@dominio` o `Nombre <correo@dominio>`.",
      );
    }
  } else if (has(env, "BREVO_API_KEY")) {
    warn(
      "BREVO_API_KEY",
      "Están el webhook y Brevo a la vez: manda el webhook y esta clave no se usa. Deja solo uno de los dos.",
    );
  }

  // La transparencia verificable solo existe si la instantánea va firmada. La
  // clave es opcional por defecto —una instancia de pruebas no la necesita—,
  // pero quien anuncie transparencia puede exigirla y fallar al arrancar en
  // vez de publicar raíces que nadie puede comprobar.
  if (env.REQUIRE_TRANSPARENCY_SIGNING === "1") {
    if (!has(env, "TRANSPARENCY_SIGNING_KEY")) {
      error(
        "TRANSPARENCY_SIGNING_KEY",
        "Con `REQUIRE_TRANSPARENCY_SIGNING=1` la clave es obligatoria: sin ella las instantáneas se publican sin firma y la transparencia no se puede verificar. Genera una con `npm run transparency:key`.",
      );
    } else if (!isEd25519Pkcs8(env.TRANSPARENCY_SIGNING_KEY!)) {
      error(
        "TRANSPARENCY_SIGNING_KEY",
        "No es una clave Ed25519 en PKCS#8 (PEM o base64). Genera una con `npm run transparency:key`.",
      );
    }
  } else if (!has(env, "TRANSPARENCY_SIGNING_KEY")) {
    // El protocolo v2 comprueba que el dispositivo ajeno está en el directorio
    // firmado antes de abrir sesión. Sin clave de firma esas instantáneas van
    // sin firma, la prueba no vale y v2 no se puede usar: se cae a v1, y donde
    // las dos partes tienen dispositivo el servidor lo rechaza.
    warn(
      "TRANSPARENCY_SIGNING_KEY",
      "Sin esta clave las instantáneas del directorio van sin firma y el cifrado v2 no puede verificar dispositivos: los mensajes se quedan en el protocolo v1. Genera una con `npm run transparency:key`.",
    );
  }

  // Un apagado de v1 con fecha ilegible no apaga nada: `v1Sunset()` devuelve
  // `null` y el servidor sigue aceptando el protocolo viejo mientras el operador
  // cree lo contrario.
  if (has(env, "E2E_V1_SUNSET")) {
    const fecha = new Date(env.E2E_V1_SUNSET!.trim());
    if (Number.isNaN(fecha.getTime())) {
      error(
        "E2E_V1_SUNSET",
        "No es una fecha ISO 8601 válida: con este valor el apagado de v1 no se aplica. Ejemplo: `2027-01-31T00:00:00Z`.",
      );
    }
  }

  if (!has(env, "APP_ENCRYPTION_KEY")) {
    error(
      "APP_ENCRYPTION_KEY",
      "Sin clave no se pueden guardar secretos TOTP, y sin 2FA la administración responde 403 en producción.",
    );
  } else if (!isValidEncryptionKey(env.APP_ENCRYPTION_KEY!)) {
    error(
      "APP_ENCRYPTION_KEY",
      "Debe tener 32 bytes en hexadecimal (64 caracteres) o en base64.",
    );
  }

  // La bandera existe para una base de desarrollo sin clave. En producción
  // dejaría los secretos TOTP y los datos de envío legibles en el fichero (y en
  // cualquier copia sin cifrar), así que se trata como configuración inválida.
  if (has(env, "WANDERBIBLIOTHEK_ALLOW_PLAINTEXT")) {
    error(
      "WANDERBIBLIOTHEK_ALLOW_PLAINTEXT",
      "No se admite en producción: guardaría secretos de 2FA y datos de envío sin cifrar. Configura APP_ENCRYPTION_KEY y retira la bandera.",
    );
  }

  // Claves antiguas para poder rotar sin perder los secretos ya guardados.
  const clavesAntiguas = (env.APP_ENCRYPTION_OLD_KEYS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of clavesAntiguas) {
    const separator = entry.indexOf(":");
    const clave = separator > 0 ? entry.slice(separator + 1) : entry;
    if (!isValidEncryptionKey(clave)) {
      error(
        "APP_ENCRYPTION_OLD_KEYS",
        `La entrada «${entry.slice(0, 16)}…» no es una clave de 32 bytes (hex o base64).`,
      );
    }
  }
  if (clavesAntiguas.length > 0 && !has(env, "APP_ENCRYPTION_KEY_ID")) {
    warn(
      "APP_ENCRYPTION_KEY_ID",
      "Sin un id para la clave activa se usa uno derivado de la propia clave: funciona, pero un nombre legible («2026-11») hace más fácil saber qué clave toca retirar de APP_ENCRYPTION_OLD_KEYS.",
    );
  }

  if (!has(env, "MAINTENANCE_TOKEN")) {
    error(
      "MAINTENANCE_TOKEN",
      "Sin MAINTENANCE_TOKEN el cron responde 404 y no se purgan sesiones, cuotas, avisos ni correos: los plazos de retención publicados no se cumplen. Genera uno con `openssl rand -hex 32`.",
    );
  } else if ((env.MAINTENANCE_TOKEN ?? "").trim().length < 24) {
    warn(
      "MAINTENANCE_TOKEN",
      "Es más corto de 24 caracteres: un token débil protege una tarea de escritura expuesta a Internet. Genéralo con `openssl rand -hex 32`.",
    );
  }

  if (env.TRUST_PROXY !== "1") {
    warn(
      "TRUST_PROXY",
      "Detrás de un proxy, todas las peticiones comparten la cuota de la clave «direct»: un cliente puede agotar los límites de todo el sitio.",
    );
  } else if (has(env, "TRUSTED_PROXY_HOPS")) {
    const hops = Number.parseInt(env.TRUSTED_PROXY_HOPS ?? "", 10);
    if (!Number.isFinite(hops) || hops < 1) {
      warn(
        "TRUSTED_PROXY_HOPS",
        "No es un entero ≥ 1: se usarán 1 salto, así que con un CDN delante la IP del cliente sería la del CDN y todas sus visitas compartirían cuota.",
      );
    } else if (hops > 10) {
      // `trustedProxyHops()` recorta a 10 en silencio; aquí se dice, porque con
      // más saltos la IP elegida no es la del cliente y la cuota se reparte mal.
      warn(
        "TRUSTED_PROXY_HOPS",
        "Es mayor que 10, el máximo que se aplica: se usarán 10 saltos. Revisa la cadena de proxies o quedará una IP equivocada.",
      );
    }
  }

  if (env.SEED_DEMO === "1" || env.SEED_DEMO === "true") {
    error(
      "SEED_DEMO",
      "SEED_DEMO no puede estar activo en producción: crearía cuentas de demostración con contraseña conocida, incluida una administradora.",
    );
  }

  if (has(env, "ADMIN_PASSWORD")) {
    warn(
      "ADMIN_PASSWORD",
      "Retírala del entorno cuando el administrador ya exista: no hace falta para arrancar y queda legible en la configuración del servicio.",
    );
  }

  // Un par a medias no crea la cuenta y el operador se queda esperando: se
  // avisa ahora, no cuando falle el primer acceso a /admin.
  if (has(env, "ADMIN_EMAIL") !== has(env, "ADMIN_PASSWORD")) {
    warn(
      has(env, "ADMIN_EMAIL") ? "ADMIN_PASSWORD" : "ADMIN_EMAIL",
      "El administrador inicial necesita las dos variables: con solo una no se crea ninguna cuenta. Usa `npm run admin:create` si prefieres hacerlo a mano.",
    );
  }

  // Las páginas legales se alimentan de estas variables. Sin ellas, el aviso
  // legal queda visiblemente incompleto. La plantilla actual está basada en
  // Alemania (§ 5 DDG); en Austria el operador debe revisar el ECG y, si aplica,
  // el MedienG.
  const legalMissing = ["LEGAL_CONTROLLER", "LEGAL_ADDRESS", "LEGAL_CONTACT_EMAIL"].filter(
    (key) => !has(env, key),
  );
  if (legalMissing.length > 0) {
    warn(
      legalMissing[0]!,
      `Faltan datos del responsable (${legalMissing.join(", ")}): /datenschutz y /aviso-legal se publican incompletos. La plantilla del aviso legal se basa en Alemania (§ 5 DDG); si el operador está establecido en Austria, debe revisar además el § 5 ECG y, cuando corresponda, el § 25 MedienG. La política de privacidad es exigible por el RGPD.`,
    );
  }

  if (env.REQUIRE_EMAIL_VERIFICATION === "0") {
    warn(
      "REQUIRE_EMAIL_VERIFICATION",
      "Permite publicar y escribir sin confirmar el correo; el aviso de cuenta sin verificar deja de proteger nada.",
    );
  }

  if (!has(env, "ERROR_WEBHOOK_URL")) {
    warn(
      "ERROR_WEBHOOK_URL",
      "Los errores solo quedan en la consola del servicio; no habrá aviso si algo falla de madrugada.",
    );
  }

  if (!has(env, "WANDERBIBLIOTHEK_DB")) {
    warn(
      "WANDERBIBLIOTHEK_DB",
      "La base quedará dentro del directorio de la aplicación (.data/): un despliegue nuevo se la lleva por delante.",
    );
  } else if (!isAbsolutePath(env.WANDERBIBLIOTHEK_DB!)) {
    warn(
      "WANDERBIBLIOTHEK_DB",
      "Es una ruta relativa: se resuelve contra el directorio de la release y una actualización puede dejar la base atrás. Usa una ruta absoluta fuera de la aplicación.",
    );
  }

  // Copias de seguridad. Sin clave la copia se guarda en claro con correos,
  // hashes de contraseña y los mensajes dentro, y esa copia acaba fuera del
  // servidor (gancho externo, `backup-pull.sh`, una extracción manual cuando
  // algo se rompe). Por eso faltar la clave **impide arrancar**: es preferible
  // un error al desplegar a una base legible circulando. En modo imagen, el
  // envoltorio valida la clave en el host y expone solo este indicador.
  const imageBackupKeyValidated =
    env.WANDERBIBLIOTHEK_BACKUP_KEY_CONFIGURED === "1" &&
    /^.+@sha256:[a-f0-9]{64}$/i.test(env.APP_IMAGE ?? "");
  if (!has(env, "WANDERBIBLIOTHEK_BACKUP_KEY") && !imageBackupKeyValidated) {
    error(
      "WANDERBIBLIOTHEK_BACKUP_KEY",
      "Sin clave, la copia se guarda en claro: el fichero lleva correos, hashes de contraseña y el texto cifrado de los mensajes. Genérala con `openssl rand -hex 32` y guárdala fuera del servidor.",
    );
  } else if (
    has(env, "WANDERBIBLIOTHEK_BACKUP_KEY") &&
    !isKeyOf32Bytes(env.WANDERBIBLIOTHEK_BACKUP_KEY!)
  ) {
    error(
      "WANDERBIBLIOTHEK_BACKUP_KEY",
      "No son 32 bytes en hexadecimal (64 caracteres) ni en base64: la copia fallaría y no habría respaldo cifrado. Genérala con `openssl rand -hex 32`.",
    );
  }
  // Una copia en el mismo disco que la base no protege de lo que más pasa
  // (el disco y el servidor se van juntos). Se puede sacar de aquí con el gancho
  // o trayéndola desde otra máquina (`deploy/backup-pull.sh`), que es lo
  // recomendado cuando el servidor no tiene destino al que empujar.
  if (!has(env, "WANDERBIBLIOTHEK_BACKUP_HOOK") && env.WANDERBIBLIOTHEK_BACKUP_OFFSITE !== "1") {
    warn(
      "WANDERBIBLIOTHEK_BACKUP_HOOK",
      "La copia se queda en el mismo servidor que la base: si se pierde el disco, se pierden las dos. Define un gancho que la suba fuera (`rclone`, `scp`, `restic`…) o trae las copias desde otra máquina con `deploy/backup-pull.sh` y marca `WANDERBIBLIOTHEK_BACKUP_OFFSITE=1`.",
    );
  }
  // El registro es el punto de entrada favorito de los robots. Sin captcha
  // solo lo frenan la cuota por IP, el campo trampa y la verificación de correo.
  //
  // Las dos mitades van juntas o no van: con el secreto y sin la clave, el
  // servidor exige un token que el navegador no puede producir y **nadie puede
  // registrarse**; con la clave y sin el secreto, el widget se pinta para nada.
  // Y el caso que dolió de verdad: la clave se horneaba en el bundle al
  // compilar, así que la imagen construida en la CI salió sin ella mientras el
  // servidor seguía teniendo el secreto. Ahora la clave se lee en el servidor en
  // cada petición, y si falta, esto no arranca.
  if (has(env, "TURNSTILE_SECRET") && !has(env, "NEXT_PUBLIC_TURNSTILE_SITE_KEY")) {
    error(
      "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
      "Hay `TURNSTILE_SECRET` pero no la clave pública: el formulario no pintaría el widget y el registro rechazaría todas las altas («Completa la verificación humana»). Define `NEXT_PUBLIC_TURNSTILE_SITE_KEY` o quita el secreto para desactivar Turnstile.",
    );
  } else if (!has(env, "TURNSTILE_SECRET")) {
    warn(
      "TURNSTILE_SECRET",
      "Turnstile está apagado: el registro solo tiene la cuota por IP, el campo trampa y el tiempo mínimo. Con `TURNSTILE_SECRET` y `NEXT_PUBLIC_TURNSTILE_SITE_KEY` se activa sin tocar código.",
    );
  }
  if (
    has(env, "WANDERBIBLIOTHEK_BACKUP_DIR") &&
    !isAbsolutePath(env.WANDERBIBLIOTHEK_BACKUP_DIR!)
  ) {
    warn(
      "WANDERBIBLIOTHEK_BACKUP_DIR",
      "Es una ruta relativa: las copias acabarían dentro de la release y se perderían en el siguiente despliegue. Usa una ruta absoluta.",
    );
  }

  return issues;
}

/** Líneas listas para el registro del servidor. */
export function formatEnvIssues(issues: EnvIssue[]): string[] {
  return issues.map(
    (issue) => `[env] ${issue.severity === "error" ? "ERROR" : "AVISO"} ${issue.key}: ${issue.message}`,
  );
}

/**
 * Imprime los problemas y, si hay alguno grave, aborta el arranque: es
 * preferible un servicio que no levanta y un error claro a una web que parece
 * funcionar y rechaza a todo el mundo.
 */
export function assertEnv(
  env: EnvLike = process.env,
  log: (line: string) => void = console.error,
): EnvIssue[] {
  const issues = checkEnv(env);
  for (const line of formatEnvIssues(issues)) log(line);

  const errors = issues.filter((issue) => issue.severity === "error");
  if (errors.length > 0) {
    throw new Error(
      `Entorno de producción incompleto (${errors.map((issue) => issue.key).join(", ")}). ` +
        "Revisa deploy/README.md; para arrancar igualmente define WANDERBIBLIOTHEK_SKIP_ENV_CHECK=1.",
    );
  }
  return issues;
}
