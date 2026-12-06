#!/usr/bin/env bash
#
# Arranca Wanderbibliothek como contenedor. Lo invoca la unidad de systemd
# (`wanderbibliothek.service`) y no se ejecuta a mano en producción.
#
# La imagen va fijada por **digest** en `/etc/wanderbibliothek/image.env`; este
# script solo monta los datos del host, pasa el entorno y arranca. El digest se
# publica en `/api/version` como `image`, que es lo que permite verificarlo con
# `cosign verify`.
#
# Variables (las escribe `deploy/deploy-image.sh`):
#   WANDERBIBLIOTHEK_IMAGE        referencia `repo@sha256:…` (obligatoria)
#   WANDERBIBLIOTHEK_RUN_UID/GID  usuario del host dueño de los datos
#   WANDERBIBLIOTHEK_HOST_DATA    carpeta con la base y las portadas
#   WANDERBIBLIOTHEK_HOST_BACKUPS carpeta de copias
#   WANDERBIBLIOTHEK_HOST_CACHE   caché de Next (escribible por ese usuario)
set -euo pipefail

fail() { printf 'FALLO: %s\n' "$*" >&2; exit 1; }

: "${WANDERBIBLIOTHEK_IMAGE:?falta WANDERBIBLIOTHEK_IMAGE (ver /etc/wanderbibliothek/image.env)}"

DOCKER="${DOCKER_BIN:-/usr/bin/docker}"
CONTAINER="${WANDERBIBLIOTHEK_CONTAINER:-wanderbibliothek}"
DATA_DIR="${WANDERBIBLIOTHEK_HOST_DATA:-/var/lib/wanderbibliothek}"
BACKUP_DIR="${WANDERBIBLIOTHEK_HOST_BACKUPS:-/var/backups/wanderbibliothek}"
CACHE_DIR="${WANDERBIBLIOTHEK_HOST_CACHE:-$DATA_DIR/next-cache}"
RUN_UID="${WANDERBIBLIOTHEK_RUN_UID:-999}"
RUN_GID="${WANDERBIBLIOTHEK_RUN_GID:-988}"
PORT="${WANDERBIBLIOTHEK_PORT:-127.0.0.1:3000}"
# Límite de CPU del contenedor. El sitio es de bajo tráfico; 1,5 vCPU deja
# margen para picos sin que un bucle pueda acaparar el host.
CPUS="${WANDERBIBLIOTHEK_CPUS:-1.5}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_KEY_LIBRARY=/usr/local/lib/wanderbibliothek/backup-key.sh
if [ ! -r "$BACKUP_KEY_LIBRARY" ]; then BACKUP_KEY_LIBRARY="$SCRIPT_DIR/backup-key.sh"; fi
[ -r "$BACKUP_KEY_LIBRARY" ] || fail "falta el validador de clave de copia"
. "$BACKUP_KEY_LIBRARY"

BACKUP_KEY_CONFIGURED=0
if validate_backup_key "${WANDERBIBLIOTHEK_BACKUP_KEY:-}"; then
  BACKUP_KEY_CONFIGURED=1
elif [ "${WANDERBIBLIOTHEK_SKIP_ENV_CHECK:-}" != "1" ]; then
  fail "falta una clave de copia válida; no se inicia la aplicación"
fi

# Docker **no** interpreta las comillas del fichero de entorno: las deja
# literales (`MAIL_FROM="Nombre <correo>"`), mientras que systemd sí las quita.
# Eso rompía el arranque (`parseSender`) y habría publicado las comillas de
# LEGAL_* en las páginas legales. Se reconstruye el env-file con los valores ya
# parseados por systemd, es decir, los mismos que veía el proceso del host.
ENV_RUN="${WANDERBIBLIOTHEK_RUN_ENV:-/run/wanderbibliothek/env}"
install -d -m 700 "$(dirname "$ENV_RUN")"
umask 077
: > "$ENV_RUN"
chmod 600 "$ENV_RUN"
while IFS= read -r key; do
  case "$key" in
    WANDERBIBLIOTHEK_BACKUP_KEY|WANDERBIBLIOTHEK_BACKUP_HOOK|WANDERBIBLIOTHEK_BACKUP_KEY_CONFIGURED|WANDERBIBLIOTHEK_BACKUP_OFFSITE)
      continue
      ;;
  esac
  if [ -n "${!key+x}" ]; then printf '%s=%s\n' "$key" "${!key}" >> "$ENV_RUN"; fi
done < <(sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' /etc/wanderbibliothek/env 2>/dev/null)
if [ "$BACKUP_KEY_CONFIGURED" -eq 1 ]; then
  printf 'WANDERBIBLIOTHEK_BACKUP_KEY_CONFIGURED=1\n' >> "$ENV_RUN"
fi
BACKUP_OFFSITE="${WANDERBIBLIOTHEK_BACKUP_OFFSITE:-}"
if [ -n "${WANDERBIBLIOTHEK_BACKUP_HOOK:-}" ]; then BACKUP_OFFSITE=1; fi
printf 'WANDERBIBLIOTHEK_BACKUP_OFFSITE=%s\n' "$BACKUP_OFFSITE" >> "$ENV_RUN"

# Si un arranque anterior dejó el contenedor con el mismo nombre, se retira:
# systemd ya paró el cliente y un choque de nombre impediría arrancar.
"$DOCKER" rm -f "$CONTAINER" >/dev/null 2>&1 || true

# Endurecimiento: rootfs de solo lectura. La app solo escribe en /data, en la
# caché de Next y en /tmp (HOME apunta al tmpfs). /backups se monta en solo
# lectura: quien escribe las copias es el servicio de backup, no la app.
exec "$DOCKER" run --rm --name "$CONTAINER" --init \
  --env-file "$ENV_RUN" \
  -e WANDERBIBLIOTHEK_DB=/data/wanderbibliothek.db \
  -e WANDERBIBLIOTHEK_BACKUP_DIR=/backups \
  -e APP_IMAGE="$WANDERBIBLIOTHEK_IMAGE" \
  -e NODE_OPTIONS=--max-old-space-size=1024 \
  -e TZ=Europe/Berlin \
  --read-only \
  -e HOME=/tmp \
  -v "$DATA_DIR:/data" \
  -v "$BACKUP_DIR:/backups:ro" \
  -v "$CACHE_DIR:/app/.next/cache" \
  -p "$PORT:3000" \
  --user "$RUN_UID:$RUN_GID" \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --pids-limit 256 \
  --memory 1500m \
  --memory-swap 1500m \
  --cpus "$CPUS" \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --log-driver json-file \
  --log-opt max-size=10m \
  --log-opt max-file=3 \
  --stop-timeout 30 \
  "$WANDERBIBLIOTHEK_IMAGE"
