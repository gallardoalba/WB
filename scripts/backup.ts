/**
 * Copia de seguridad consistente de la base SQLite.
 *
 *   npm run db:backup            → .data/backups/wanderbibliothek-<fecha>.db
 *
 * Usa la API `.backup()` de SQLite: no copia el fichero en caliente (con WAL eso
 * puede dar una instantánea incoherente).
 */
import Database from "better-sqlite3";
import { chmodSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encryptBackup, validateBackupKey } from "./backup-crypto";

/**
 * En producción no se genera una copia en claro: una ejecución manual sin el
 * entorno del servicio dejaría correos, hashes y sesiones legibles.
 */
export function assertBackupKeyConfigured(env = process.env): void {
  if (!env.WANDERBIBLIOTHEK_BACKUP_KEY && env.NODE_ENV === "production") {
    throw new Error(
      "WANDERBIBLIOTHEK_BACKUP_KEY es obligatoria en producción: la copia no se guarda sin cifrar.",
    );
  }
}

async function main() {
  assertBackupKeyConfigured();
  if (process.env.WANDERBIBLIOTHEK_BACKUP_KEY) validateBackupKey();
  const source = process.env.WANDERBIBLIOTHEK_DB ?? path.join(process.cwd(), ".data", "wanderbibliothek.db");
  const targetDir =
    process.env.WANDERBIBLIOTHEK_BACKUP_DIR ?? path.join(process.cwd(), ".data", "backups");

  try {
    statSync(source);
  } catch {
    console.error(`No existe la base de datos en ${source}`);
    process.exit(1);
  }

  mkdirSync(targetDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(targetDir, `wanderbibliothek-${stamp}.db`);

  const db = new Database(source, { readonly: true });
  await db.backup(target);
  db.close();

  // La copia contiene hashes y sesiones: mismos permisos que la base.
  try {
    chmodSync(target, 0o600);
  } catch {
    // Sistemas sin permisos POSIX.
  }

  // Verificación de que la copia se puede leer y está íntegra.
  const check = new Database(target, { readonly: true });
  const integrity = String(check.pragma("integrity_check", { simple: true }));
  check.close();
  if (integrity !== "ok") {
    console.error(`La copia no pasó integrity_check: ${integrity}`);
    process.exit(1);
  }

  // El modo `wal` viaja en la cabecera de la base, así que abrir la copia deja
  // `-shm`/`-wal` al lado. La rotación solo miraba `*.db`/`*.db.enc` y esos
  // sidecars se acumulaban para siempre (en el servidor y en la copia externa).
  for (const sufijo of ["-shm", "-wal"]) {
    try {
      unlinkSync(`${target}${sufijo}`);
    } catch {
      // No siempre existen: SQLite solo los crea si abrió en modo escritura.
    }
  }

  // Si hay clave, la copia se guarda cifrada y el .db plano se elimina.
  let finalFile = target;
  if (process.env.WANDERBIBLIOTHEK_BACKUP_KEY) {
    finalFile = `${target}.enc`;
    try {
      encryptBackup(target, finalFile);
      unlinkSync(target);
    } catch (error) {
      // Si el cifrado falla, el .db plano no puede quedarse en el directorio
      // de copias: contiene correos, hashes y mensajes.
      try {
        unlinkSync(target);
      } catch {
        // Nada que limpiar.
      }
      throw error;
    }
    console.log(`Copia cifrada en ${finalFile}`);
  }

  // Rotación: se conservan las N copias más recientes.
  const keep = Math.max(1, Number(process.env.WANDERBIBLIOTHEK_BACKUP_KEEP ?? 14) || 14);
  const backups = readdirSync(targetDir)
    .filter((name) => /^wanderbibliothek-.*\.db(\.enc)?$/.test(name))
    .sort()
    .reverse();
  for (const old of backups.slice(keep)) {
    try {
      unlinkSync(path.join(targetDir, old));
      console.log(`Copia antigua eliminada: ${old}`);
    } catch (error) {
      console.warn(`No se pudo borrar ${old}`, error);
    }
  }

  // Barrido de los sidecars que dejaron las versiones anteriores del script.
  const restos = readdirSync(targetDir).filter((name) =>
    /^wanderbibliothek-.*\.db-(shm|wal)$/.test(name),
  );
  for (const resto of restos) {
    try {
      unlinkSync(path.join(targetDir, resto));
    } catch {
      // Si otro proceso lo tiene abierto, se queda para la próxima.
    }
  }
  if (restos.length > 0) console.log(`Sidecars huérfanos retirados: ${restos.length}`);

  // Las portadas no viajan en la base: sin esto, perder el disco deja el
  // catálogo sin caras. Van en su propio archivo (cifrado con la misma clave) y
  // con rotación propia, porque cambian poco: una semana basta.
  const coversDir = path.join(path.dirname(source), "covers");
  try {
    const ficheros = readdirSync(coversDir);
    if (ficheros.length > 0) {
      const tarball = path.join(targetDir, `covers-${stamp}.tar.gz`);
      execFileSync("tar", ["-czf", tarball, "-C", path.dirname(coversDir), "covers"], {
        stdio: "pipe",
      });
      try {
        chmodSync(tarball, 0o600);
      } catch {
        // Sistemas sin permisos POSIX.
      }
      let portadas = tarball;
      if (process.env.WANDERBIBLIOTHEK_BACKUP_KEY) {
        portadas = `${tarball}.enc`;
        encryptBackup(tarball, portadas);
        unlinkSync(tarball);
      }
      const keepCovers = Math.max(1, Number(process.env.WANDERBIBLIOTHEK_COVERS_KEEP ?? 7) || 7);
      const antiguos = readdirSync(targetDir)
        .filter((name) => /^covers-.*\.tar\.gz(\.enc)?$/.test(name))
        .sort()
        .reverse();
      for (const old of antiguos.slice(keepCovers)) {
        try {
          unlinkSync(path.join(targetDir, old));
        } catch {
          // Si no se puede borrar, se reintenta en la siguiente pasada.
        }
      }
      console.log(`Portadas en ${portadas} (${ficheros.length} ficheros, se conservan ${keepCovers})`);
    }
  } catch (error) {
    // Una copia de la base sin portadas sigue sirviendo: se avisa y se continúa.
    console.warn("No se pudieron copiar las portadas", error);
  }

  // Gancho opcional para copia externa (rsync, rclone, S3…).
  //
  // El comando lo elige quien administra (`WANDERBIBLIOTHEK_BACKUP_HOOK`): es un
  // gancho, no una entrada de usuario. Lo que **no** hereda es el entorno del
  // servicio, donde viven la clave de cifrado, el token del mantenimiento y el
  // secreto del captcha; solo recibe lo que necesita para encontrar la copia.
  // Es el mismo `env -i` que usa el envoltorio de la imagen (`deploy/run-backup-container.sh`),
  // para que las dos formas de desplegar se comporten igual.
  const hook = process.env.WANDERBIBLIOTHEK_BACKUP_HOOK;
  if (hook) {
    try {
      execFileSync("/bin/sh", ["-c", hook], {
        stdio: "inherit",
        env: {
          PATH:
            process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          HOME: process.env.HOME ?? "/",
          USER: process.env.USER ?? "wanderbibliothek",
          LOGNAME: process.env.LOGNAME ?? process.env.USER ?? "wanderbibliothek",
          BACKUP_FILE: finalFile,
          // No es un secreto y `ProcessEnv` la exige (Next la declara
          // obligatoria); el gancho no la usa para nada.
          NODE_ENV: process.env.NODE_ENV ?? "production",
        },
      });
    } catch (error) {
      console.error("El gancho de copia externa falló", error);
      process.exit(1);
    }
  }

  console.log(`Copia creada en ${finalFile} (integridad OK, se conservan ${keep})`);
  console.log(`WANDERBIBLIOTHEK_BACKUP_RESULT=${path.basename(finalFile)}`);
}

// Solo se ejecuta como script; importarlo desde una prueba no lanza la copia.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
