#!/usr/bin/env bash
#
# Despliegue de Wanderbibliothek a partir del repositorio de GitHub.
#
#   sudo deploy/deploy.sh                     # última versión de main
#   sudo deploy/deploy.sh --ref v1.4.0        # una etiqueta o un commit
#   sudo deploy/deploy.sh --dry-run           # enseña lo que haría
#   sudo deploy/deploy.sh --rollback          # vuelve a la release anterior
#
# Crea una release nueva en `<PROJECT_ROOT>/releases/<fecha>-<commit>`, la
# compila, hace una copia de la base, cambia el enlace `current`, reinicia el
# servicio y comprueba `/api/health`. Si la comprobación falla, deja el enlace
# donde estaba y reinicia la versión anterior: el despliegue no puede dejar el
# sitio roto.
#
# Todo se puede ajustar por entorno (útil para probar en un directorio propio):
#   REPO_URL, BRANCH, PROJECT_ROOT, RELEASES_DIR, CURRENT_LINK, SERVICE,
#   HEALTH_URL, KEEP, NODE_BIN, NPM_BIN.
set -euo pipefail

# ── Presentación ───────────────────────────────────────────────────────────
BOLD=$'\033[1m'
GREEN=$'\033[0;32m'
YELLOW=$'\033[0;33m'
RED=$'\033[0;31m'
CYAN=$'\033[0;36m'
DIM=$'\033[2m'
NC=$'\033[0m'

STEP=0
OK=0
FAIL=0

step() { STEP=$((STEP + 1)); printf '\n%s── Paso %d: %s%s\n' "$BOLD" "$STEP" "$1" "$NC"; }
ok()   { OK=$((OK + 1));     printf '    %sOK%s    %s\n' "$GREEN" "$NC" "$1"; }
warn() { printf '    %sAVISO%s %s\n' "$YELLOW" "$NC" "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '    %sFALLO%s %s\n' "$RED" "$NC" "$1" >&2; }
# Las variables `NEXT_PUBLIC_*` se incrustan en el bundle **al compilar**: si el
# build no las ve, el navegador se queda sin ellas aunque estén en el entorno del
# servicio (le pasa a la clave pública de Turnstile). Se exportan una a una y
# solo esas: el resto del fichero lleva la base real y las claves, que no pintan
# nada en una compilación.
cargar_publicas() {
  [ -r "$ENV_FILE" ] || return 0
  local linea clave valor
  while IFS= read -r linea; do
    case "$linea" in
      NEXT_PUBLIC_*=*)
        clave=${linea%%=*}
        valor=${linea#*=}
        valor=${valor%\"}; valor=${valor#\"}
        valor=${valor%\'}; valor=${valor#\'}
        export "$clave=$valor"
        ;;
    esac
  done < "$ENV_FILE"
}
# ── Configuración ──────────────────────────────────────────────────────────
REPO_URL="${REPO_URL:-https://github.com/gallardoalba/WB.git}"
BRANCH="${BRANCH:-main}"
PROJECT_ROOT="${PROJECT_ROOT:-/srv/wanderbibliothek}"
RELEASES_DIR="${RELEASES_DIR:-$PROJECT_ROOT/releases}"
CURRENT_LINK="${CURRENT_LINK:-$PROJECT_ROOT/current}"
SERVICE="${SERVICE:-wanderbibliothek}"
APP_USER="${APP_USER:-wanderbibliothek}"
NGINX_SITE="${NGINX_SITE:-/etc/nginx/sites-available/wanderbibliothek}"
BACKUP_SERVICE="${BACKUP_SERVICE:-wanderbibliothek-backup.service}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/health}"
HEALTH_TRIES="${HEALTH_TRIES:-30}"
ENV_FILE="${ENV_FILE:-/etc/wanderbibliothek/env}"
KEEP="${KEEP:-3}"
NODE_BIN="${NODE_BIN:-node}"
NPM_BIN="${NPM_BIN:-npm}"

REF=""
DRY_RUN=0
SKIP_BACKUP=0
DO_ROLLBACK=0
START_TIME=$(date +%s)

usage() {
  sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Opciones:
  --ref <ref>        Etiqueta, rama o commit a desplegar (por defecto: BRANCH).
  --keep <n>         Releases que se conservan (por defecto 3).
  --skip-backup      No hace copia de la base antes de cambiar de versión.
  --rollback         Vuelve a la release anterior y sale.
  --dry-run          Enseña los comandos sin ejecutarlos.
  -h, --help         Esta ayuda.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:-}"; shift 2 ;;
    --keep) KEEP="${2:-}"; shift 2 ;;
    --skip-backup) SKIP_BACKUP=1; shift ;;
    --rollback) DO_ROLLBACK=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Opción desconocida: %s\n\n' "$1" >&2; usage; exit 2 ;;
  esac
done

case "$KEEP" in
  ""|*[!0-9]*) fail "--keep necesita un número entero (por ejemplo, --keep 3)"; exit 1 ;;
esac
[ "$KEEP" -ge 1 ] || { fail "--keep debe ser al menos 1"; exit 1; }

# ── Utilidades ─────────────────────────────────────────────────────────────
# `run` es el único sitio que ejecuta cosas que cambian el sistema: con
# --dry-run solo las imprime.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '    %s→ %s%s\n' "$DIM" "$*" "$NC"
    return 0
  fi
  "$@"
}

need() {
  command -v "$1" >/dev/null 2>&1 || { fail "falta el comando «$1»"; exit 1; }
}

current_release() {
  [ -L "$CURRENT_LINK" ] && readlink -f "$CURRENT_LINK" || true
}

previous_release() {
  # La release más reciente que no es la activa.
  local active
  active="$(current_release)"
  ls -1dt "$RELEASES_DIR"/*/ 2>/dev/null | while read -r candidate; do
    candidate="${candidate%/}"
    [ "$candidate" = "$active" ] && continue
    [ -e "$candidate/.failed" ] && continue
    printf '%s\n' "$candidate"
    break
  done
}

health_ok() {
  local tries=$1
  local n=1
  while [ "$n" -le "$tries" ]; do
    if curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    n=$((n + 1))
  done
  return 1
}

activate() {
  local release=$1
  run ln -sfn "$release" "$CURRENT_LINK"
  run systemctl restart "$SERVICE"
}

# ── Reversión ──────────────────────────────────────────────────────────────
if [ "$DO_ROLLBACK" -eq 1 ]; then
  target="$(previous_release)"
  if [ -z "$target" ]; then
    fail "no hay otra release en $RELEASES_DIR"
    exit 1
  fi
  step "Volver a $(basename "$target") (si la base ya se migró a una versión más nueva, restaura la copia previa al despliegue)"
  activate "$target"
  if [ "$DRY_RUN" -eq 0 ] && health_ok "$HEALTH_TRIES"; then
    ok "servicio sano en la versión anterior"
  elif [ "$DRY_RUN" -eq 0 ]; then
    fail "la versión anterior tampoco responde en $HEALTH_URL"
    exit 1
  fi
  exit 0
fi

# ── Paso 1: comprobaciones ────────────────────────────────────────────────
# Una instancia que ya ejecuta la imagen firmada no se actualiza con este
# script: `systemctl restart` arrancaría el contenedor con la imagen anterior
# mientras `current` cambia por detrás. Mezclar los dos modos deja el servidor
# en un estado que no corresponde a ninguno.
if [ -f /etc/wanderbibliothek/image.env ] && \
   grep -q "wanderbibliothek-container" /etc/systemd/system/wanderbibliothek.service 2>/dev/null; then
  fail "esta instancia se despliega por imagen firmada: usa deploy/deploy-image.sh (o wanderbibliothek-deploy-image)"
  exit 1
fi
if [ "$DRY_RUN" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then
  printf 'Hay que ejecutarlo como root:  sudo %s\n' "$0" >&2
  exit 1
fi

printf '%s\n' "${CYAN}${BOLD}"
printf '  ╔══════════════════════════════════════════════════╗\n'
printf '  ║        Wanderbibliothek  ·  Despliegue           ║\n'
printf '  ╚══════════════════════════════════════════════════╝\n'
printf '%s\n' "$NC"

step "Comprobar el entorno"
for cmd in git "$NODE_BIN" "$NPM_BIN" curl; do need "$cmd"; done
if command -v systemctl >/dev/null 2>&1; then
  systemctl cat "$SERVICE" >/dev/null 2>&1 || warn "no encuentro la unidad $SERVICE"
else
  warn "sin systemd: el servicio no se podrá reiniciar desde aquí"
fi

NODE_VERSION="$("$NODE_BIN" -v)"
NODE_MAJOR="${NODE_VERSION#v}"
NODE_MAJOR="${NODE_MAJOR%%.*}"
if [ "$NODE_MAJOR" -lt 24 ]; then
  fail "Node $NODE_VERSION es demasiado antiguo: hacen falta 24 o más"
  exit 1
fi
ok "Node $NODE_VERSION"
[ -d "$RELEASES_DIR" ] || { fail "no existe $RELEASES_DIR (¿está instalada la aplicación?)"; exit 1; }
ok "releases en $RELEASES_DIR"

# ── Paso 2: resolver la versión ────────────────────────────────────────────
step "Resolver la versión a desplegar"
TARGET_REF="${REF:-$BRANCH}"
REMOTE_LINE="$(git ls-remote "$REPO_URL" "$TARGET_REF" 2>/dev/null | head -1)"
if [ -z "$REMOTE_LINE" ]; then
  # Puede ser un commit suelto: se clona y se resuelve después.
  warn "«$TARGET_REF» no es una rama ni una etiqueta del remoto; se probará como commit"
  COMMIT=""
else
  COMMIT="$(printf '%s' "$REMOTE_LINE" | cut -f1)"
fi
ok "referencia $TARGET_REF${COMMIT:+ → ${COMMIT:0:12}}"

STAMP="$(date -u +%Y-%m-%dT%H-%M-%S)"
SHORT="${COMMIT:0:12}"
[ -n "$SHORT" ] || SHORT="$(date -u +%H%M%S)"
RELEASE_DIR="$RELEASES_DIR/$STAMP-$SHORT"

ACTIVE_BEFORE="$(current_release)"
if [ -n "$ACTIVE_BEFORE" ]; then
  ok "activa ahora: $(basename "$ACTIVE_BEFORE")"
else
  warn "no hay enlace current todavía (primer despliegue)"
fi

# ── Paso 3: traer el código ────────────────────────────────────────────────
step "Traer el código de GitHub"
run git clone --quiet --branch "$TARGET_REF" --depth 1 "$REPO_URL" "$RELEASE_DIR" \
  || {
    # Un commit concreto no se puede pedir con --branch: clonar y hacer checkout.
    # El intento anterior puede haber dejado el directorio a medias.
    run rm -rf "$RELEASE_DIR"
    run git clone --quiet "$REPO_URL" "$RELEASE_DIR"
    run git -C "$RELEASE_DIR" -c advice.detachedHead=false checkout --quiet "$TARGET_REF"
  }
if [ "$DRY_RUN" -eq 1 ]; then
  ok "se clonaría en $RELEASE_DIR"
else
  DEPLOYED_COMMIT="$(git -C "$RELEASE_DIR" rev-parse --short HEAD)"
  ok "clonado en $(basename "$RELEASE_DIR") (${DEPLOYED_COMMIT})"
  # El código se instala y compila como el usuario del servicio: un postinstall
  # comprometido no debe poder leer /etc/wanderbibliothek/env como root.
  if id "$APP_USER" >/dev/null 2>&1; then
    chown -R "$APP_USER:$APP_USER" "$RELEASE_DIR"
  else
    warn "no existe el usuario $APP_USER: se compila como root (crea el usuario para evitarlo)"
  fi
fi

AS_APP=()
if [ "$(id -u)" -eq 0 ] && id "$APP_USER" >/dev/null 2>&1; then
  AS_APP=(sudo -u "$APP_USER")
fi

# ── Paso 4: copia de la base ───────────────────────────────────────────────
step "Copia de seguridad de la base"
if [ "$SKIP_BACKUP" -eq 1 ]; then
  warn "omitida a propósito (--skip-backup)"
elif systemctl cat "$BACKUP_SERVICE" >/dev/null 2>&1; then
  # Las migraciones no se deshacen solas: la copia va antes de tocar nada.
  if run systemctl start "$BACKUP_SERVICE"; then
    [ "$DRY_RUN" -eq 0 ] && ok "copia hecha con $BACKUP_SERVICE"
  else
    fail "la copia falló; no se despliega"
    exit 1
  fi
else
  warn "no hay $BACKUP_SERVICE: se continúa sin copia (revisa la instalación)"
fi

# ── Paso 5: compilar ───────────────────────────────────────────────────────
step "Instalar dependencias y compilar"
# Las `NEXT_PUBLIC_*` tienen que estar **antes** del build: se incrustan en el
# bundle. Ver `cargar_publicas`.
cargar_publicas
if [ "$DRY_RUN" -eq 1 ]; then
  run "${AS_APP[@]}" "$NPM_BIN" --prefix "$RELEASE_DIR" ci
  run "${AS_APP[@]}" "$NPM_BIN" --prefix "$RELEASE_DIR" run build
  run "${AS_APP[@]}" "$NPM_BIN" --prefix "$RELEASE_DIR" prune --omit=dev
else
  # El build necesita TypeScript, Tailwind y los tipos: se instala todo y
  # después se recortan las dependencias de desarrollo.
  if "${AS_APP[@]}" "$NPM_BIN" --prefix "$RELEASE_DIR" ci >/tmp/wanderbibliothek-npm-ci.log 2>&1; then
    ok "dependencias instaladas"
  else
    tail -20 /tmp/wanderbibliothek-npm-ci.log >&2
    fail "falló npm ci"
    exit 1
  fi
  if "${AS_APP[@]}" "$NPM_BIN" --prefix "$RELEASE_DIR" run build >/tmp/wanderbibliothek-build.log 2>&1; then
    ok "build terminado"
    # Identidad de lo desplegado: `/api/version` y el pie de página la publican
    # para que se pueda contrastar con el repositorio. Se escribe después del
    # build y no se versiona (`.gitignore`).
    printf '{"commit":"%s","builtAt":"%s"}\n' \
      "$(git -C "$RELEASE_DIR" rev-parse HEAD)" \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$RELEASE_DIR/.build-info.json"
  else
    tail -30 /tmp/wanderbibliothek-build.log >&2
    fail "falló el build (detalle en /tmp/wanderbibliothek-build.log)"
    exit 1
  fi
  if "${AS_APP[@]}" "$NPM_BIN" --prefix "$RELEASE_DIR" prune --omit=dev >/dev/null 2>&1; then
    ok "dependencias de desarrollo retiradas"
  else
    warn "no se pudieron retirar las devDependencies (no es bloqueante)"
  fi

  # La caché de Next (imágenes optimizadas y datos) se escribe **en caliente**:
  # `sharp` codifica cada talla una vez y la guarda. El build la deja como root y
  # la unidad la declara en `ReadWritePaths`, así que solo falta cederla al
  # usuario del servicio; sin esto cada visita recompone la imagen en CPU.
  # De paso se tira la caché de compilación (`turbopack`, ~80 MB por release),
  # que en producción no se usa.
  if id -u "$APP_USER" >/dev/null 2>&1; then
    rm -rf "$RELEASE_DIR/.next/cache/turbopack"
    install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$RELEASE_DIR/.next/cache"
    ok "caché de Next podada y cedida al usuario del servicio"
  fi
fi

# ── Paso 6: activar ────────────────────────────────────────────────────────
step "Activar la versión nueva"
activate "$RELEASE_DIR"
[ "$DRY_RUN" -eq 0 ] && ok "enlace current → $(basename "$RELEASE_DIR") y servicio reiniciado"

# ── Paso 7: el vhost de nginx ──────────────────────────────────────────────
# Este script cambia el código, no la configuración del proxy, y ahí estaba la
# trampa: la regla vieja de `/api/requests/` (con barra final) seguía en el
# servidor aunque el repositorio ya la hubiera corregido. Con ella, nginx manda
# `/api/requests` a `/api/requests/`, Next lo devuelve a `/api/requests` y la
# app solo puede decir «el servidor responde con una redirección».
step "Revisar el vhost de nginx"
if ! command -v nginx >/dev/null 2>&1; then
  warn "no hay nginx en este host: no hay vhost que revisar"
elif [ ! -f "$NGINX_SITE" ]; then
  warn "no encuentro $NGINX_SITE: revisa el vhost a mano"
elif grep -qE 'location[[:space:]]+/api/requests/[[:space:]]*\{' "$NGINX_SITE"; then
  # Se cambia solo esa línea: los certificados que puso certbot, las cabeceras
  # y el resto de ubicaciones se quedan como están.
  if run sed -i 's|location /api/requests/ {|location ^~ /api/requests {|' "$NGINX_SITE" \
    && run nginx -t \
    && run systemctl reload nginx; then
    ok "/api/requests se sirve sin barra final (se acabó el bucle 301/308)"
  else
    warn "no se pudo actualizar el vhost: hazlo a mano (ver deploy/README.md)"
  fi
else
  ok "el vhost no tiene la regla que provocaba el bucle"
fi

# ── Paso 8: comprobación (con vuelta atrás) ────────────────────────────────
step "Comprobar el servicio"
if [ "$DRY_RUN" -eq 1 ]; then
  ok "se comprobaría $HEALTH_URL"
elif health_ok "$HEALTH_TRIES"; then
  ok "$HEALTH_URL responde"
else
  fail "$HEALTH_URL no responde tras $HEALTH_TRIES s"
  if [ -n "$ACTIVE_BEFORE" ]; then
    touch "$RELEASE_DIR/.failed" 2>/dev/null || true
    printf '    %sVolviendo a %s%s\n' "$YELLOW" "$(basename "$ACTIVE_BEFORE")" "$NC"
    activate "$ACTIVE_BEFORE"
    if health_ok 10; then
      fail "despliegue revertido: se sigue sirviendo la versión anterior"
    else
      fail "la versión anterior tampoco responde: revisa journalctl -u $SERVICE"
    fi
  else
    fail "no hay versión anterior a la que volver"
  fi
  exit 1
fi

# ── Paso 9: invalidar caché de portadas ────────────────────────────────────
step "Invalidar la caché de imágenes de nginx"
if [ "$DRY_RUN" -eq 1 ]; then
  ok "se invalidaría /var/cache/nginx/wb_images"
elif [ -d /var/cache/nginx/wb_images ]; then
  if find /var/cache/nginx/wb_images -type f -delete; then
    ok "caché de portadas y versiones optimizadas invalidada"
  else
    fail "no se pudo invalidar la caché de nginx; revisa /var/cache/nginx/wb_images"
    exit 1
  fi
else
  warn "no existe /var/cache/nginx/wb_images; no hay caché de imágenes que invalidar"
fi

# ── Paso 10: limpiar releases antiguas ─────────────────────────────────────
step "Conservar las últimas $KEEP releases"
if [ "$DRY_RUN" -eq 1 ]; then
  printf '    %s→ se borrarían las anteriores a las %s más recientes%s\n' "$DIM" "$KEEP" "$NC"
else
  ACTIVE_NOW="$(current_release)"
  removed=0
  while read -r old; do
    old="${old%/}"
    [ "$old" = "$ACTIVE_NOW" ] && continue
    rm -rf "$old"
    removed=$((removed + 1))
    printf '    %sborrada %s%s\n' "$DIM" "$(basename "$old")" "$NC"
  done < <(ls -1dt "$RELEASES_DIR"/*/ 2>/dev/null | tail -n +"$((KEEP + 1))")
  ok "$removed release(s) retirada(s)"
fi

# ── Resumen ────────────────────────────────────────────────────────────────
ELAPSED=$(( $(date +%s) - START_TIME ))
printf '\n%s══════════════════════════════════════════════════%s\n' "$BOLD" "$NC"
printf '   %sDespliegue terminado%s · %s pasos OK, %s fallos\n' "$GREEN" "$NC" "$OK" "$FAIL"
printf '   Versión activa: %s\n' "$(basename "$RELEASE_DIR")"
[ "$DRY_RUN" -eq 1 ] && printf '   %s(simulación: no se ha tocado nada)%s\n' "$DIM" "$NC"
printf '%s══════════════════════════════════════════════════%s\n' "$BOLD" "$NC"
