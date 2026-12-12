# Deploying on a server (systemd + nginx)

Recipe for running Wanderbibliothek on your own Linux host, with TLS, a
supervised service, scheduled jobs and backups. The application is a single
Node instance with SQLite: it **cannot** be replicated horizontally (see
"Known limits").

## 0. Quick path: the two scripts

If you would rather not run the sections one by one, the repository ships two:

```bash
# First installation on an empty server (Debian/Ubuntu, as root).
sudo deploy/bootstrap.sh --domain your-domain.de --email you@example.com

# Every new version: fetch the code from GitHub and switch release.
sudo /srv/wanderbibliothek/current/deploy/deploy.sh
```

- **`deploy/bootstrap.sh`** installs Node 24, nginx and certbot, creates the user
  and directories, clones and builds, generates `/etc/wanderbibliothek/env` with
  new secrets, installs the service and timers, publishes the vhost and requests
  the certificate. It does not overwrite an existing `env` or a vhost without
  keeping a copy, and it refuses to continue if Apache occupies ports 80/443.
- **`deploy/deploy.sh`** creates a release under `releases/<date>-<commit>`,
  builds it, **backs up the database** before changing anything, moves
  `current`, restarts and checks `/api/health`. If the check fails, it rolls
  back to the previous version by itself. It accepts `--ref` (tag, branch or
  commit), `--rollback`, `--keep N`, `--skip-backup` and `--dry-run`.

### Choosing the deployment mode

| Mode | What it runs | Upgrade | Recommended use |
|---|---|---|---|
| **Signed image** | The immutable GHCR digest; backup and public assets come from that same image. The watchdog is installed at a fixed host path. | `wanderbibliothek-deploy-image --ref 1.1.12` (or `v1.1.12`) | Recommended so that third parties can compare the artefact with GitHub. |
| **Code** | The release under `current`; the backup uses its script and the host's Node application. | `current/deploy/deploy.sh` | Alternative for hosts without Docker or for development. |

`deploy.sh` is kept as a deliberate alternative, not as the image instance's
upgrade path. Once the decoupling described in “Signed image deployment” is installed, systemd,
nginx and the scheduled jobs in image mode no longer need `current`. This makes
the announced digest, the served assets and the code of the backup consistent;
it is not an attestation of the host, and a person with root access can still
change Docker, systemd or nginx.

`bootstrap.sh` and `deploy.sh` both accept `--dry-run` and explain each step with
`OK`, `AVISO` (warning) and `FALLO` (failure). What neither script can guess —
email, Impressum, administration account — is listed at the end of the run.

The signed image built by `release.yml` includes the vodozemac WASM assets and
the rollout flag compiled into the client (`all`/`100` by default since 1.3.1,
overridable with repository variables). That flag is **not** read from
`/etc/wanderbibliothek/image.env`: changing the cohort requires a new image.
The code deployment mode (`deploy.sh`) needs
`npm run vodozemac:build && npm run vodozemac:assets` before `npm run build` when
the rollout is active; the build fails if the assets are missing.

`deploy-image.sh --ref` accepts the image tag with or without the `v` prefix
(`1.1.12` or `v1.1.12`). After a successful deploy it leaves the same revision
installed in `/usr/local/sbin/wanderbibliothek-deploy-image`, so the next run
does not fall back to an older wrapper; `wanderbibliothek-deploy-image
--version` shows which revision is installed.
The following sections are the manual, step-by-step version, useful for
understanding what each thing does or for debugging.

## 1. Requirements

- Debian 13 or similar, with **nginx >= 1.25.1** for `http2 on` and HTTP/3;
  1 vCPU and 1 GB of RAM are enough to start. Ubuntu 24.04 ships nginx 1.24 and
  Debian 12 / Ubuntu 22.04 ship 1.18–1.22: use the compatibility notes below.
- Node.js 24 (NodeSource or a system-wide nvm install).
- nginx and certbot: `sudo apt install nginx certbot python3-certbot-nginx`.
- `build-essential` and `python3` in case `better-sqlite3` has no prebuilt
  binary for your Node version.

### nginx version and older systems

The full vhost uses `http2 on;`, `listen 443 quic` and `ssl_reject_handshake`,
so it needs **nginx >= 1.25.1**. Debian 13 satisfies this; Ubuntu 24.04 ships
nginx 1.24 and needs the compatibility variant.

On Debian 12 / Ubuntu 22.04 (`nginx 1.18–1.22`), `bootstrap.sh` detects the
version and keeps the simple HTTP proxy vhost instead of installing the full
one. To use the hardening, rate limits, SSE and HTTP/3, upgrade nginx or apply
this compatible variant by hand:

- replace `listen 443 ssl;` + `http2 on;` with `listen 443 ssl http2;`;
- remove the two `listen 443 quic` lines and the `Alt-Svc` header (keep HTTP/2);
- keep `ssl_reject_handshake on;` on nginx >= 1.19.4; remove it on older versions.

With 1 GB of RAM, `npm run build` is the most memory-hungry part: add 2 GB of
swap before building (`fallocate -l 2G /swapfile && chmod 600 /swapfile &&
mkswap /swapfile && swapon /swapfile`, plus `/etc/fstab`), or build on your
machine and copy the release already built.

## 2. User and directories

```bash
sudo useradd --system --home /srv/wanderbibliothek --shell /usr/sbin/nologin wanderbibliothek
sudo mkdir -p /srv/wanderbibliothek/releases /var/lib/wanderbibliothek /var/backups/wanderbibliothek
sudo chown -R wanderbibliothek:wanderbibliothek /srv/wanderbibliothek /var/lib/wanderbibliothek /var/backups/wanderbibliothek
```

- `/srv/wanderbibliothek/releases/<timestamp>-<commit>/` — each deployed version.
- `/srv/wanderbibliothek/current` — symlink to the active version.
- `/var/lib/wanderbibliothek/wanderbibliothek.db` — the database (outside the application).
- `/var/backups/wanderbibliothek/` — backups.
- `/etc/wanderbibliothek/env` — service environment variables (root only).

## 3. Installing dependencies

```bash
cd /srv/wanderbibliothek/releases/<timestamp>-<commit>
npm ci
npm run build
```

`npm ci` also installs devDependencies because the **build** needs TypeScript
and Tailwind; ESLint is only needed for `npm run lint`. At runtime
`npm ci --omit=dev` is enough: `tsx` (used by
`admin:create`, `db:backup`, `user:verify` and `smoke`) is a production
dependency on purpose. If you prefer a slimmer release, after `npm run build`
you can run `npm prune --omit=dev`.

The build does **not** need a database or environment variables: it can be done
in CI and the artefact deployed.

## 4. Environment

```bash
sudo mkdir -p /etc/wanderbibliothek
sudo install -m 600 -o root -g root deploy/env.example /etc/wanderbibliothek/env
sudo -e /etc/wanderbibliothek/env          # fill in URL, email and secrets
```

Generate the secrets with `openssl rand -hex 32`. The required variables and
their consequences are commented in the file itself; the summary:

| Variable | If missing |
|---|---|
| `NEXT_PUBLIC_SITE_URL` (https) | Sitemap and canonical point to localhost; with `http://` the browser discards the `__Host-` cookie and login loops |
| `BREVO_API_KEY` + `MAIL_FROM` (or `MAIL_WEBHOOK_URL`) | Nobody can confirm their email (required to publish in production) or reset their password |
| `APP_ENCRYPTION_KEY` | The TOTP secret cannot be stored; without 2FA, administration returns 403 in production |
| `APP_ENCRYPTION_OLD_KEYS` | Only used when **rotating** the key: the new one in `APP_ENCRYPTION_KEY`, the previous one here so it can still be read |
| `MAINTENANCE_TOKEN` | Startup fails: without it the cron would return 404 and retention and mail retries stop. With `WANDERBIBLIOTHEK_SKIP_ENV_CHECK=1`, it returns 404 |
| `TRUST_PROXY=1` | All requests share the global quota: one client can exhaust the site's login |
| `WANDERBIBLIOTHEK_DB` | The database is created inside the release and lost on the next deployment |
| `WANDERBIBLIOTHEK_BACKUP_KEY` | Startup fails: without it the backup would be stored in plain text with emails, password hashes and messages inside, and that backup leaves the server |
| `LEGAL_CONTROLLER` / `LEGAL_ADDRESS` / `LEGAL_CONTACT_EMAIL` | `/datenschutz` and `/aviso-legal` show a notice that data is missing; the Impressum is mandatory in Germany |

Production options that change behaviour but are not required to start:
`TRANSPARENCY_SIGNING_KEY` (signed catalogue snapshots and v2 device
activation; without it v2 answers 503), `E2E_V1_SUNSET` (date from which v1
envelopes are rejected), `SSE_MAX_STREAMS` (global live-stream cap, default
`500`), `WANDERBIBLIOTHEK_OG_CACHE` (directory for the pre-rendered social
cards; defaults to `og` next to the database) and
`WANDERBIBLIOTHEK_BACKUP_OLD_KEYS` / `_KEY_ID` for key rotation.
See `deploy/env.example` for the full list.

On startup, `[env]` also warns (without blocking) about errors that would only
be noticed weeks later: a `MAINTENANCE_TOKEN` shorter than 24 characters,
relative database or backup paths, a non-numeric `TRUSTED_PROXY_HOPS` and a
half-configured `ADMIN_EMAIL`/`ADMIN_PASSWORD`. The backup key is not on that
list: if empty or mistyped, it **prevents startup**, because what is at stake is
a database with plain-text emails and hashes.

`NEXT_PUBLIC_TURNSTILE_SITE_KEY` (optional captcha) is read on the server on
every request, so defining it in the service environment — including Docker —
is enough: nothing needs rebuilding. It always goes together with
`TURNSTILE_SECRET`; with the secret and without the key, registration rejects
every signup and the app refuses to start rather than remain in that state
silently.

> **Prefer containers?** Jump to the [Docker section](#11-docker) below: the
> same environment works, with `WANDERBIBLIOTHEK_DB=/data/wanderbibliothek.db`.

### Email: Brevo, integrated into the application

Delivery is handled inside the code (`src/lib/mailer.ts`): with
`BREVO_API_KEY` and `MAIL_FROM` defined, messages go straight to
`POST https://api.brevo.com/v3/smtp/email`. There is no adapter, no Worker and
no second public URL to protect. The application sends account confirmation,
password reset, email-change confirmation and notice to the previous address,
suspension/appeal notices and generic notification emails (capped per recipient
per hour). The free plan (300 per day) is fine for a small instance, but plan
for more if it grows.

1. **Account**: brevo.com. The company is Sendinblue SAS (Paris) and data is
   processed in the EU. Even so, before assuming there is nothing to declare in
   `/datenschutz`, review the data-processing agreement, its sub-processors and
   access from outside the EEA: the European headquarters does not decide
   everything.
2. **Authenticate the domain**: *Senders, Domains & Dedicated IPs → Domains* →
   add `wanderbibliothek.org`. Brevo shows the exact records: two or three
   **DKIM CNAMEs**, a **DMARC TXT** record and the **SPF** `include:`. In netcup
   CloudDNS they are pasted as-is; if the domain already has an SPF record (for
   email, for example), the `include:` entries are merged into **one** line.
3. **API key**: *SMTP & API → API Keys (v3)*, with send permission. It goes in
   `BREVO_API_KEY`; the sender goes in `MAIL_FROM`.

```bash
sudo -e /etc/wanderbibliothek/env
#   BREVO_API_KEY=xkeysib-…
#   MAIL_FROM="Wanderbibliothek <no-reply@wanderbibliothek.org>"
sudo systemctl restart wanderbibliothek
```

Five pitfalls that produce hard-to-read 401/400 responses:

- **Unauthorised IP.** If you enable *Security → Authorised IPs* in Brevo, the
  API only accepts requests from those addresses: add the server's address or
  leave the option disabled. The log will say `Brevo rejected the send 401 ·
  unauthorized` and the message already points to that screen.
- **Unverified sender.** `MAIL_FROM` must come from a domain (or a standalone
  sender) validated in the account, never from a third-party domain.
- **Free-domain sender.** A `MAIL_FROM` with `@gmail.com`, `@protonmail.com` or
  similar cannot align with DMARC — you do not control its SPF or DKIM — and
  Gmail rejects it or sends it to spam. The sender must belong to the
  authenticated domain, even if the mailbox does not exist (`no-reply@`).
- **The Brevo code goes at the root.** The `brevo-code:<hash>` TXT record is
  published at `@`, not at a subdomain called `brevo-code`: placed there, Brevo
  treats it as missing even if `dig` returns it.
- **"Records do not match" when DNS is already published.** It is negative
  caching: on the laptop, `systemd-resolved` (`sudo resolvectl flush-caches`);
  in Brevo's verifier, the `NXDOMAIN` it cached before the records were created,
  for the SOA minimum TTL. Check with `dig @1.1.1.1` before touching anything.

`DMARC` is better as `p=none` at first: if something fails, emails still arrive
and the report says what happened.

### Other providers: `MAIL_WEBHOOK_URL`

The second path is a generic webhook: `POST` with
`{"to": "…", "subject": "…", "text": "…"}` and, if you define
`MAIL_WEBHOOK_TOKEN`, `Authorization: Bearer <token>`. The application does not
set a sender, so the adapter decides the `from`. It works for Resend
(`POST /emails`, a US company), Scaleway TEM or Mailjet (EU), Amazon SES (you
must leave the *sandbox*) or your own Worker. If you define this URL **and**
`BREVO_API_KEY`, the webhook is used and startup warns that the Brevo key is
going unused.

On either path there are two steps that get forgotten and then land in spam:
publishing **SPF and DKIM** (and a `DMARC` record at `p=none` to start) in the
domain's DNS, not only in the provider's panel, and using a sender from your own
domain, not a `no-reply@` from someone else's.

**Test it** without waiting for someone to register: the script sends a test
email through the same path as real ones (it does not touch the database). It
reads `/etc/wanderbibliothek/env` on its own — what you export by hand takes
precedence — so there is no need to repeat the key in the command. Run it with
plain `sudo`: with `sudo -u wanderbibliothek` it cannot read the file (it is
root-owned 600) and would say "no provider configured" even with the key set.

```bash
sudo npm --prefix /srv/wanderbibliothek/current run mail:test -- you@example.com
```

If it prints `Accepted by the provider`, the rest — the queue, one-time links —
works too. To see the full flow, request a reset from `/restablecer` and check
the log:

```bash
sudo journalctl -u wanderbibliothek -n 50 | grep '\[mail\]'
```

If `delivery failed: the message remains in the queue` appears, the specific
reason — the 401 or the 400 with Brevo's `code` — is one line above. The cron
(`/api/cron/maintenance`) retries with increasing backoff up to five times.

**Check that the domain inspires trust.** `mail:test` says whether the provider
accepts the message; it does not say whether the mailbox will want it. That
depends on three DNS records and the real queue. Unlike `mail:test`,
`mail:health` does not read `/etc/wanderbibliothek/env`; load it first or export
the mail variables and `WANDERBIBLIOTHEK_DB`:

```bash
sudo sh -c 'set -a; . /etc/wanderbibliothek/env; set +a; \
  exec npm --prefix /srv/wanderbibliothek/current run mail:health'
# or as JSON, to chain it:
sudo sh -c 'set -a; . /etc/wanderbibliothek/env; set +a; \
  exec npm --prefix /srv/wanderbibliothek/current run mail:health -- --json'
```

It reads `MAIL_FROM` to learn the domain and `MAIL_DKIM_SELECTOR` (the name the
provider gives: `brevo`, `s1`, `mail`…) to look up the public key. It checks
SPF, DMARC — warning if it is at `p=none`, which observes failures but does not
protect the domain — and the DKIM signature; it also counts pending emails,
those lost within 24 h and the delay in minutes of the oldest one. It exits 1
if there is something to fix, and the watchdog checks the queue on its own
every 15 minutes.

## 5. Service, proxy and scheduled jobs

```bash
sudo cp deploy/wanderbibliothek.service deploy/wanderbibliothek-maintenance.service \
        deploy/wanderbibliothek-maintenance.timer deploy/wanderbibliothek-backup.service \
        deploy/wanderbibliothek-backup.timer deploy/wanderbibliothek-watchdog.service \
        deploy/wanderbibliothek-watchdog.timer deploy/wanderbibliothek-verify.service \
        deploy/wanderbibliothek-verify.timer /etc/systemd/system/
sudo install -m 755 deploy/run-backup-container.sh /usr/local/sbin/wanderbibliothek-backup
sudo install -m 755 deploy/run-verify-backup.sh /usr/local/sbin/wanderbibliothek-verify
sudo install -m 755 deploy/watchdog.sh /usr/local/sbin/wanderbibliothek-watchdog
sudo install -Dm644 deploy/backup-key.sh /usr/local/lib/wanderbibliothek/backup-key.sh
# Hardening: ProtectSystem=strict, memory limits and the writable Next cache
# (`ReadWritePaths`), where `sharp` stores the resized images.
sudo install -Dm644 deploy/wanderbibliothek-hardening.conf \
  /etc/systemd/system/wanderbibliothek.service.d/hardening.conf
sudo ln -sfn /srv/wanderbibliothek/releases/<timestamp>-<commit> /srv/wanderbibliothek/current
sudo systemctl daemon-reload
sudo systemctl enable --now wanderbibliothek wanderbibliothek-maintenance.timer \
  wanderbibliothek-backup.timer wanderbibliothek-watchdog.timer \
  wanderbibliothek-verify.timer

# Proxy image cache (covers): nginx needs it created and writable.
sudo install -d -o www-data -g www-data -m 700 /var/cache/nginx/wb_images
# AI crawler blocking by User-Agent (`http` context).
sudo install -m 644 deploy/nginx-ai.conf /etc/nginx/conf.d/wanderbibliothek-ai.conf
# `nginx.conf` declares the 80 and 443 `default_server` to close the connection
# for anyone arriving via the bare IP or a domain we do not serve. Debian ships
# its own in `sites-enabled/default`: with both, `nginx -t` fails with
# "duplicate default server".
sudo rm -f /etc/nginx/sites-enabled/default

# On a clean server the 443 block cannot start until the certificate exists.
# Stop nginx, obtain it on port 80, then install the full vhost.
sudo systemctl stop nginx
sudo certbot certonly --standalone -d biblioteca.example.com
sudo cp deploy/nginx.conf /etc/nginx/sites-available/wanderbibliothek
sudo ln -s /etc/nginx/sites-available/wanderbibliothek /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl start nginx
```

`deploy/bootstrap.sh` does this in the right order (HTTP-only vhost, certbot,
then the full vhost); the manual version above is for hosts that already have
the certificate or prefer `certbot certonly`.

The unit listens on `127.0.0.1:3000`; nginx serves the public side. The
`^~ /api/requests` location (the exact route and everything below it) runs
without buffering and with a long timeout: that is where the live messaging
channel (SSE) lives. ⚠ That prefix must also match the listing **without** a
trailing slash: with `location /api/requests/` the request fell into
`location /`, Next replied 301 to `/api/requests/` and the rule sent it back to
`/api/requests` (a loop the app does not follow). If the app says "the server
redirects in a loop", this `nginx.conf` has not been copied and reloaded.

The `nginx.conf` in `deploy/` adds several protections the application cannot
provide on its own:

- **Edge rate limiting** (`limit_req`): 10 requests/minute per IP on
  `/api/auth/*` and **120/minute (2 per second, with a burst of 120)** on the
  rest. The app already limits in SQLite, but every rejected attempt is still a
  write: the proxy limit keeps a flood from turning the disk into the
  bottleneck. The burst covers a normal page load (~30 files at once) and still
  cuts sweeps of hundreds of requests; with 300/minute and a burst of 300 **no
  scanner touched it**. If you put a CDN in front, configure `real_ip` or the
  limit will group all visitors under the CDN's IP.
- **Scanner routes with `444`**: `.php`, `.env`, `/.git`, `/wp-*`, `.sql`,
  `.bak`, `.old`, `.swp` and `.DS_Store` close the connection without a response
  and without reaching Node. They are logged in `access.log` with status 444, so
  the `wb-nginx-scan` jail keeps counting them. No real application route
  contains those patterns.
- **`/api/cron/maintenance` and `/api/metrics` only from the host itself**
  (`allow 127.0.0.1;`): the token already protects them, but there is no reason
  to expose a write job or an endpoint that accepts the same secret without a
  cookie.
- **TLS without session tickets** (nginx does not rotate that key by itself).
- **Compression and static files at the edge.** The vhost enables `gzip` (with
  `gzip_proxied any`; without it, it does not compress what comes from Node) and
  proxies `/icons/` and `/hero/` to the application, so they come from the same
  image that generated the HTML. Assets under `/_next/static/` also go through
  that container: this prevents the operational checkout's files from mixing
  with those of the
  deployed image.
  Next serves those assets with immutable caching only when they exist; the hash
  is separated per commit so browsers do not reuse 404s from a previous version.
  That is why the app runs with `compress: false` in `next.config.ts`:
  compressing in both places only wasted CPU.
- **Edge image cache** (`proxy_cache`, `wb_images` zone). Covers — the heaviest
  thing the application serves — and their resized `/_next/image` versions are
  stored in `/var/cache/nginx/wb_images` (1 GB at most, one month untouched) and
  served by nginx without reaching Node. The key is the URL, which carries the
  cover version (`?v=…`): replacing an image is a new key, so there is nothing
  to invalidate by hand. `/_next/image` negotiates WebP or AVIF with `Accept`
  and replies `Vary: Accept`; since nginx's cache does not look at `Vary`, the
  format is part of the key (`$wb_image_format`, three values at most) so a
  browser is not served the WebP stored for another. Only `GET`/`HEAD` are
  cached: uploading or deleting a cover (`PUT`/`DELETE`) still reaches the
  application. Both deployment scripts clear this cache after the new version
  passes its health check, so legacy covers are fetched through metadata
  sanitization. To see what it does, look at the `X-Cache-Status` header (`HIT`,
  `MISS`, `STALE`, `UPDATING`); to clear it manually,
  `sudo find /var/cache/nginx/wb_images -type f -delete`.
- **HTTP/3** (`listen 443 quic` + `Alt-Svc`) with Debian's `http_v3_module`.
  UDP must be open: `sudo ufw allow 443/udp`. If the browser does not negotiate
  it, it continues over HTTP/2 with no change.
- **No `POST` to the root.** The application has no Server Actions, so a
  `POST /` can only be a probe: `location = /` closes it with `444`. The
  fail2ban filter counts those lines as scanning.
- **Separate quota for `/es/…` and `/en/…`** (`wb_lang`, 60/minute with a burst
  of 30): they are the same pages as the unprefixed route, for SEO, and a
  crawler walks all of them. A human visits one or two.
- **AI crawlers**: `deploy/nginx-ai.conf` replies `403` by User-Agent (with
  `robots.txt` and the sitemap exempt). ⚠ Its list must match
  `AI_TRAINING_BOTS` in `src/app/robots.ts`; when adding one, change both.

If you also use fail2ban (recommended), two jails cover the edge. The templates
are in `deploy/fail2ban/`:

```bash
sudo cp deploy/fail2ban/wb-nginx-scan.conf /etc/fail2ban/filter.d/
sudo cp deploy/fail2ban/wanderbibliothek.local /etc/fail2ban/jail.d/
sudo fail2ban-client reload
```

```ini
[wb-nginx-scan]     # 5 scanner 4xx responses in 1 h → 1 day ban
filter = wb-nginx-scan
logpath = /var/log/nginx/wanderbibliothek.access.log

[wb-nginx-limit]    # 5 "limiting requests" in 10 min → 1 h ban
filter = nginx-limit-req
logpath = /var/log/nginx/wanderbibliothek.error.log
ignoreip = 127.0.0.1/8 ::1 <server public IP>
```

The second jail's `ignoreip` matters: fail2ban already ignores its own IP
(`ignoreself`), but it is worth writing it down because the host may request its
own public URL (smoke tests, uptime checks, monitoring), and banning the public
IP would also cut those requests.

### `www` and the canonical form

The file's `server_name` is a single name. If you also want to serve `www.`,
**do not add it to the same block**: redirect it to the canonical host. The
session is a `__Host-` cookie (bound to the exact host) and the messaging
encryption keys live in IndexedDB per origin, so anyone arriving via `www.`
would, in practice, be another person: another session and other keys, with the
old messages unreadable.

```nginx
# /etc/nginx/sites-available/wanderbibliothek-www
server {
    listen 80;
    listen [::]:80;
    server_name www.your-domain.de;
    return 301 https://your-domain.de$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name www.your-domain.de;
    ssl_certificate     /etc/letsencrypt/live/your-domain.de/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.de/privkey.pem;
    return 301 https://your-domain.de$request_uri;
}
```

Request the certificate with both names (`certbot --nginx -d your-domain.de -d
www.your-domain.de`) so the `www` block has valid TLS; otherwise the browser
stops before reading the redirect. And in `NEXT_PUBLIC_SITE_URL` always use
**the canonical form**.

## 6. First start

```bash
sudo systemctl start wanderbibliothek
sudo journalctl -u wanderbibliothek -f          # look for [env] lines
curl -fsS https://biblioteca.example.com/api/health
```

The first database access creates the database and applies every pending
migration (from v3 onward), so it may take a few seconds: run the `curl`
yourself instead of leaving it to the first visitor.

If the environment is incomplete, `assertEnv()` throws during `register()`
(`[env] ERROR …`), the process exits and systemd retries it until
`StartLimitBurst`; `/api/health` never becomes healthy. Only
`WANDERBIBLIOTHEK_SKIP_ENV_CHECK=1` lets it start anyway, for test environments.

Administration:

Operational scripts (`admin:create`, `mail:health`, `informe:moderacion`,
`rotate:secrets`) do not read `/etc/wanderbibliothek/env` on their own. Load it
first, or pass at least
`WANDERBIBLIOTHEK_DB=/var/lib/wanderbibliothek/wanderbibliothek.db`; otherwise
they can create a second database under `current/.data`.

```bash
sudo -u wanderbibliothek sh -c '
  read -rsp "Admin password (>= 12 chars): " ADMIN_PASSWORD; echo
  export ADMIN_PASSWORD
  export WANDERBIBLIOTHEK_DB=/var/lib/wanderbibliothek/wanderbibliothek.db
  exec npm --prefix /srv/wanderbibliothek/current run admin:create -- admin@biblioteca.example.com
'
```

Go to `/cuenta`, enable two-step verification (mandatory for moderating in
production) and then **delete `ADMIN_PASSWORD`** from the environment:

```bash
sudo -e /etc/wanderbibliothek/env      # remove ADMIN_EMAIL and ADMIN_PASSWORD
sudo systemctl restart wanderbibliothek
```

Final check:

```bash
BASE_URL=https://biblioteca.example.com npm --prefix /srv/wanderbibliothek/current run smoke
```

## 7. Deploying a new version

```bash
# 1) Back up before touching anything (migrations do not undo themselves)
sudo systemctl start wanderbibliothek-backup.service

# 2) New release and build (or let deploy.sh do steps 1–4)
cd /srv/wanderbibliothek/releases
sudo -u wanderbibliothek git clone --depth 1 --branch <tag> \
  https://github.com/gallardoalba/WB.git <release>
cd <release>
sudo -u wanderbibliothek npm ci
sudo -u wanderbibliothek npm run build

# 3) Switch the symlink and restart
sudo ln -sfn /srv/wanderbibliothek/releases/<release> /srv/wanderbibliothek/current
sudo systemctl restart wanderbibliothek

# 4) Check, and roll back if something goes wrong
curl -fsS https://biblioteca.example.com/api/health
BASE_URL=https://biblioteca.example.com npm --prefix /srv/wanderbibliothek/current run smoke
# rollback:
# sudo ln -sfn /srv/wanderbibliothek/releases/<previous-release> /srv/wanderbibliothek/current && sudo systemctl restart wanderbibliothek
```

This manual version omits what `deploy.sh` does for you: it writes
`.build-info.json`, fixes ownership and the Next cache, refreshes the nginx
proxy cache and rolls back automatically if `/api/health` fails. Prefer the
script; use these commands only to understand or debug a step.

Old releases can be deleted once that date's backup is off the server.

Since the November 2026 version, `deploy.sh` also updates the nginx vhost: if it
finds the old `location /api/requests/` rule it changes it to
`location ^~ /api/requests` and reloads nginx. Previously it did not touch the
proxy, so a fix in `deploy/nginx.conf` never reached the server — which is how
the `/api/requests` redirect loop appeared.

## 8. Backups and restore

- **Every 6 hours** (`wanderbibliothek-backup.timer`, at 00:20, 06:20, 12:20 and
  18:20, with up to 15 minutes of jitter; it used to be daily, but the database
  is ~2 MB and the RPO drops from 24 h to 6 h), with `integrity_check` and
  rotation of 14 backups.
- **Every Sunday at 05:10** (with up to 20 minutes of jitter),
  `wanderbibliothek-verify.timer` decrypts the most recent backup and opens it
  in full with the same code that serves the site.
  If restore is not possible, the unit fails and the reason is left in
  `journalctl -u wanderbibliothek-verify`.
- With `WANDERBIBLIOTHEK_BACKUP_KEY` backups are encrypted (AES-256-GCM) and the
  plain `.db` is deleted. The service needs the key in
  `/etc/wanderbibliothek/env` to encrypt new backups, so **keep a copy of it off
  the server** as a continuity secret; do not delete it from the server. Without
  the key the backup would be left in plain text with emails and hashes inside,
  so `env-check` treats it as an **error** and the service does not start (an
  **empty** variable counts as missing: that was the reason backups were stored
  unencrypted). `WANDERBIBLIOTHEK_SKIP_ENV_CHECK=1` still exists for test
  environments that accept the gap.
- A backup on the same disk as the database does not protect against what
  happens most often (the disk or the server itself disappears entirely).
  `deploy/backup-pull.sh` **pulls** the backups to the laptop, which works even
  behind NAT:

  ```bash
  # Once: the key, off the server and with tight permissions.
  ssh wanderbibliothek 'sudo sed -n "s/^WANDERBIBLIOTHEK_BACKUP_KEY=//p" /etc/wanderbibliothek/env' \
    > ~/.config/wanderbibliothek/backup-key
  chmod 600 ~/.config/wanderbibliothek/backup-key

  # Daily: the units in `deploy/backup-pull-user.{service,timer}`.
  # Edit ExecStart in the .service to the absolute path of backup-pull.sh.
  install -Dm644 deploy/backup-pull-user.service ~/.config/systemd/user/wanderbibliothek-backup-pull.service
  install -Dm644 deploy/backup-pull-user.timer   ~/.config/systemd/user/wanderbibliothek-backup-pull.timer
  systemctl --user daemon-reload
  systemctl --user enable --now wanderbibliothek-backup-pull.timer
  loginctl enable-linger "$USER"   # runs even when you are not logged in
  ```

  The script pulls, rotates (30 backups), **decrypts the most recent one and
  checks that it opens as SQLite**: a backup that cannot be restored is not a
  backup. It runs `sudo` on the server over SSH, so that user needs
  passwordless/TTY-less sudo for the `tar` command (or adjust the script).
- `WANDERBIBLIOTHEK_BACKUP_HOOK` allows the opposite: sending them from the
  server (`rsync`, `rclone`, S3); `env-check` warns if there is neither a hook
  nor an external copy. In image mode, the backup runs with the active
  container's digest (and fails if it does not match `image.env`), without
  network and as the app's unprivileged UID. The web process does not receive
  the backup key or the hook command: the wrapper validates the key on the host
  and passes only a non-secret indicator to the web process. The hook then runs
  on the host, also as that UID and with a clean environment (path, HOME and
  `BACKUP_FILE`), so app keys are not leaked to external tools and third-party
  tools do not get into the image. If the provider requires credentials, store
  them in the app user's configuration, outside `/etc/wanderbibliothek/env`.
  In code mode `scripts/backup.ts` does the same: the hook is launched with
  `PATH`, `HOME`, `USER` and `BACKUP_FILE`, not with the service environment.
  Practical consequence: a hook that needs credentials must read them from its
  own file (the `rclone` configuration in the user's HOME), not from variables
  in `/etc/wanderbibliothek/env`.
- **Restore rehearsal**: `npm run db:verify` decrypts the most recent backup (or
  the one passed to it), opens it read-only as the application would, runs
  `integrity_check` and `foreign_key_check`, checks the schema version and
  counts the main tables. It exits with an error if the backup cannot be
  restored, so it works for a periodic check:

  ```bash
  WANDERBIBLIOTHEK_BACKUP_KEY="$(cat ~/.config/wanderbibliothek/backup-key)" \
    npm run db:verify -- ~/backups/wanderbibliothek-2026-11-14T03-20-00-000Z.db.enc
  ```

- **Bare-metal drill**: `npm run db:restore-drill` goes one step further. It
  decrypts the backup into an **empty** directory, opens it as a fresh install
  would and applies the current code's migrations. It fails on a corrupt backup,
  a broken foreign key, a missing table or a backup from a **newer** schema
  (restoring that with the old release would lose data). `deploy/restore-drill.sh`
  wraps it and, when `WANDERBIBLIOTHEK_IMAGE` (pinned by digest) and
  `WANDERBIBLIOTHEK_DRILL_ENV` are set, boots that image against the restored
  directory on a spare port and waits for `/api/health` and `/api/version`:

  ```bash
  WANDERBIBLIOTHEK_BACKUP_KEY="$(cat ~/.config/wanderbibliothek/backup-key)" \
    ./deploy/restore-drill.sh ~/backups/wanderbibliothek-2026-11-14T03-20-00-000Z.db.enc

  # Including the boot step (env-file with the production secrets, plain KEY=value):
  WANDERBIBLIOTHEK_BACKUP_KEY=… WANDERBIBLIOTHEK_IMAGE="$(cat /etc/wanderbibliothek/image.env | sed -n 's/^WANDERBIBLIOTHEK_IMAGE=//p')" \
    WANDERBIBLIOTHEK_DRILL_ENV=/root/wb-drill.env ./deploy/restore-drill.sh /ruta/copia.db.enc
  ```

  The drill never touches the live data directory: it works on a temporary
  directory, binds the container to `127.0.0.1`, and removes everything on exit.
  Run it on a clean host (or at least with an empty directory) before trusting a
  backup; the weekly `db:verify` timer checks integrity, foreign keys, schema and tables.

Restore (rehearse it before you need it):

```bash
sudo systemctl stop wanderbibliothek
# `--import tsx` resolves from the working directory, so you have to be in the
# release: from `/` the command fails with
# "Cannot find package 'tsx'" and the restore never starts.
cd /srv/wanderbibliothek/current
sudo -u wanderbibliothek WANDERBIBLIOTHEK_BACKUP_KEY="$KEY" \
  node --import tsx scripts/decrypt-backup.ts \
  /var/backups/wanderbibliothek/wanderbibliothek-2026-11-04T03-20-00-000Z.db.enc /tmp/restore.db
sudo install -m 600 -o wanderbibliothek -g wanderbibliothek /tmp/restore.db /var/lib/wanderbibliothek/wanderbibliothek.db
sudo rm -f /tmp/restore.db
sudo rm -f /var/lib/wanderbibliothek/wanderbibliothek.db-wal /var/lib/wanderbibliothek/wanderbibliothek.db-shm
sudo systemctl start wanderbibliothek
curl -fsS https://biblioteca.example.com/api/health
```

If the backup was not encrypted, skip `decrypt-backup.ts` and copy the `.db`
directly. The key does live in `/etc/wanderbibliothek/env` on the server so new
backups keep being encrypted; the copy you extract above is the off-server
continuity copy.

### Watchdog (health, disk, backups and certificate)

`deploy/watchdog.sh` is run by `wanderbibliothek-watchdog.timer` every 15 minutes
as root and checks (certificate path derived from `NEXT_PUBLIC_SITE_URL`, or `CERT`) that `/api/health` responds and reports
`proxy: "trusted"`, that the disk is not above 85 %, that the latest backup is
less than 12 h old and that the certificate does not expire in less than 14
days. Anything that fails goes to the journal; if you define
`ERROR_WEBHOOK_URL` in `/etc/wanderbibliothek/env`, a JSON payload is also sent
to that webhook. The thresholds can be changed with `MAX_DISK_PCT`,
`MAX_BACKUP_AGE_H` and `MIN_CERT_DAYS`.

In addition, with `MAINTENANCE_TOKEN` defined, it requests
`/api/metrics?format=prometheus` and watches what the health probe cannot see:

| What | Variable | Default |
|---|---|---|
| Emails given up as lost within 24 h | — | any value > 0 warns |
| Emails in a failed state | `MAX_MAIL_FAILED` | `0` |
| Delay of the oldest email | `MAX_MAIL_WAIT_MIN` | `120` |
| WAL size (checkpoint not completing) | `MAX_WAL_MB` | `512` |
| Server error ratio | `MAX_ERROR_PCT` | `5` |
| Minimum requests to compute it | `MIN_REQUESTS_ERRORS` | `50` |

An email that the provider accepts and the mailbox sends to spam leaves no
trace: the database marks it as delivered and the person never sees their link.
That is why the queue is watched here and the domain records are checked with
`npm run mail:health` (see the email section).

`/api/metrics` is **host-only** in nginx, like maintenance: it accepts the same
token without a cookie, and there is no reason to publish it. Read it like this:

```bash
# Keep the token out of argv/`ps`: write a 0600 curl config once.
sudo sh -c 'umask 077; printf "header = \"Authorization: Bearer %s\"\n" \
  "$(sed -n "s/^MAINTENANCE_TOKEN=//p" /etc/wanderbibliothek/env)" > /root/.wb-curl'
sudo curl -fsS -K /root/.wb-curl \
  "http://127.0.0.1:3000/api/metrics?format=prometheus" | head
```

```bash
sudo systemctl start wanderbibliothek-watchdog.service   # test it by hand
sudo journalctl -u wanderbibliothek-watchdog -n 20
```

Each run also leaves a line in `/var/lib/wanderbibliothek/watchdog.csv` with the
time, HTTP code, time to first byte, disk, memory, hours since the last backup,
certificate days and status. The journal says what happened in the last quarter
of an hour; the CSV lets you look at the week (`awk -F, '$8 != "ok"' …`) when
someone says "it was slow yesterday".

The service invokes `/usr/local/sbin/wanderbibliothek-watchdog`, not a path in
the checkout. `bootstrap.sh` installs it and `install-image-operations.sh`
refreshes it in image mode; `deploy.sh` does **not** reinstall the units or the
wrappers. `deploy-image.sh` refreshes its own installed copy after a successful
deploy when it runs from the checkout. If you change the other wrappers,
reinstall them as in section 5 and run `systemctl daemon-reload`.

With `WATCHDOG_PING_URL` (for example a healthchecks.io check), each run sends a
`GET` to that URL and, when something fails, to `<URL>/fail`: the external
service can then notify you by email or Telegram without opening another port on
the server.

### External availability (`uptime-check.sh`)

The watchdog lives **on** the server: if the whole server goes down, the
watchdog goes down with it and nobody is alerted. `deploy/uptime-check.sh`
closes that gap from another machine (the laptop, a home box, a container at
another provider):

```bash
URL=https://your-domain/api/health ./deploy/uptime-check.sh   # one run
```

It requests the configured URL (by default
`https://wanderbibliothek.org/api/health`) with a timeout, stores state in
`~/.local/state/wanderbibliothek/` and only sends a desktop notification on
**changes** (DOWN once when the failure starts, RECOVERED when it returns), so
it does not repeat the alert on every run. The units in
`deploy/wanderbibliothek-uptime.{service,timer}` run it every five minutes on
that machine:

```bash
mkdir -p ~/.local/bin ~/.local/state/wanderbibliothek
install -m 755 deploy/uptime-check.sh ~/.local/bin/wanderbibliothek-uptime-check
install -m 644 deploy/wanderbibliothek-uptime.service deploy/wanderbibliothek-uptime.timer ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now wanderbibliothek-uptime.timer
```

To monitor another instance, set `URL` in a user drop-in before enabling the
timer:

```ini
# ~/.config/systemd/user/wanderbibliothek-uptime.service.d/url.conf
[Service]
Environment=URL=https://your-domain/api/health
```

## 9. Quick diagnosis

| Symptom | Usual cause |
|---|---|
| The service does not start and the log says `[env] ERROR …` | A required variable from section 4 is missing; `/api/health` never becomes healthy |
| Login "works" but there is no session after reloading | The site is served over HTTP: the `__Host-` cookie needs TLS |
| Verification emails do not arrive | The provider is missing (`BREVO_API_KEY` + `MAIL_FROM`, or `MAIL_WEBHOOK_URL`) or the provider rejects it; the reason appears in `journalctl \| grep '\[mail\]'` and retries in the cron outbox |
| `/admin` and moderation routes return 403 | The admin account does not have 2FA enabled (or `APP_ENCRYPTION_KEY` is missing) |
| 429 for everyone | `TRUST_PROXY` not enabled: all IPs share the `direct` quota |
| 429 only on `/api/auth/*`, `/api/account/password` or `/api/account/totp` with `limit_req` in the log | The nginx limit: 10 requests/minute per IP. Raise `rate`/`burst` if there is a CDN in front without `real_ip` |
| `/api/cron/maintenance` returns 403 when called from outside | Correct: nginx only lets it in from loopback |
| New messages do not appear on their own | nginx buffering on `/api/requests/` |
| When requesting a book, the app says "the server responds with a redirect" and the site says "No connection to the server" | The vhost still has `location /api/requests/ {` (with a slash). nginx sends `/api/requests` to `/api/requests/`, Next sends it back to `/api/requests`, and the 301/308 bites its own tail. It shows with `curl -sI https://your-domain/api/requests \| grep -i location`. Fix (one line, without touching the rest of the file, which belongs to certbot): `sudo sed -i 's\|location /api/requests/ {\|location ^~ /api/requests {\|' /etc/nginx/sites-available/wanderbibliothek && sudo nginx -t && sudo systemctl reload nginx`. `deploy.sh` fixes it automatically on the next deployment |
| A new cover takes a while to appear | Proxy cache: the correct URL carries `?v=…` (generated by the app on upload). If `curl -sI` of the image returns `X-Cache-Status: HIT` with the old image, it was uploaded without a version: clear `/var/cache/nginx/wb_images` |
| Uploading a cover returns **413** | nginx's `client_max_body_size` (128 KB globally, intended for JSON). The `/api/cover/` route needs its own `location` with 8 MB; the proxy log says so: `error.log` → `client intended to send too large body`. Without that, the image does not even reach the application |
| The disk grows and the database does not shrink | Normal: SQLite does not compact on delete; maintenance runs `PRAGMA optimize` and `wal_checkpoint(TRUNCATE)` |
| There are no backups in `/var/backups/wanderbibliothek` | Check `journalctl -u wanderbibliothek-backup`; if the log mentions `tsx`, the release was installed without production dependencies or `WorkingDirectory` is missing |
| `Failed to start server … EADDRINUSE` | Another `next start` or a `.next` from another release is running |

### Access and attack report

`deploy/informe-accesos.sh` builds the day's report from the laptop: it connects
over SSH, reads the `ssh` journal, the nginx access logs (including rotated
ones), `/var/log/fail2ban.log` and the database, and prints a summary of failed
attempts, tried usernames, bans, probes blocked with `444`, `5xx` responses,
failed logins on `/api/auth/login` and service status. It is read-only: it writes
nothing and triggers no nginx limits.

```bash
./deploy/informe-accesos.sh            # today (server day)
./deploy/informe-accesos.sh --ayer     # the previous day
./deploy/informe-accesos.sh --dias 7   # seven days ago
npm run informe:accesos -- --json      # one JSON line, for cron or a webhook
```

Two details worth knowing:

- **logrotate does not run exactly at midnight**: `access.log.1` may contain the
  first hour of the day. The script reads the rotated files and filters by the
  line's date, so the day's total is complete (looking only at the current
  `access.log` leaves those requests out).
- **IPs with successful SSH access are automatically excluded** from the
  attacker list (including the laptop that runs the report). If you need to add more:
  `WB_EXCLUIR=1.2.3.4,5.6.7.8 ./deploy/informe-accesos.sh`.

It exits with code 1 when there is something to review (5xx, `Accepted
password` over SSH, `/api/health` not 200 or fail2ban with no bans despite
failures), so a cron wrapper can use that status to send the JSON to your
`ERROR_WEBHOOK_URL`.

## Continuity and handover

An instance should not depend on a single person. Before opening registration:

- Create at least **two administration accounts** (`npm run admin:create`). The second can remain inactive, but it must exist and have the second factor configured.
- To moderate without administering, create a moderation account (`npm run moderator:create`): it reviews reports and hides content, but does not suspend accounts.
- Keep an encrypted copy of the database and of `WANDERBIBLIOTHEK_BACKUP_KEY` **off the server**; without that key, backups cannot be restored.
- Document who controls the domain, DNS, the server provider, email and the repository.
- Write down the handover procedure: which credentials must be transferred, where the backups are and how a restore is checked (`npm run db:verify`).
- Once a year, check that the second person can log in, restore a backup and publish a change.
- Once a year, publish the moderation report (`npm run informe:moderacion -- --days 365`). It prints aggregate figures with no names: reports and their outcome, measures applied, active suspensions and appeals with their average response time. Run it from the release with `WANDERBIBLIOTHEK_DB=/var/lib/wanderbibliothek/wanderbibliothek.db`; like the other operational scripts, it does not read `/etc/wanderbibliothek/env`.

The rules of conduct, moderation and appeals are published at `/normas`; the
reference document is [`GOVERNANCE.md`](../GOVERNANCE.md).

## 10. Known limits

- **A single instance.** SQLite has one writer, so several replicas require
  PostgreSQL. The live channel is not the problem: the in-memory bus only saves
  latency and the source of truth is read from the database, so two processes
  agree within up to 15 s.
- **Every upgrade restarts the process.** There is no blue/green: the service
  stops, the new image or release starts and `/api/health` is checked; if it
  fails, it rolls back to the previous one. That is a few seconds without
  service, and there is no high availability: two replicas require PostgreSQL.
- **The operation scripts need `tsx`**, which is in `dependencies` on purpose
  (it is not a devDependency): that way they also work with
  `npm ci --omit=dev` and inside the image.
- **The database is not migrated backwards**: for a deployment that changes the
  schema, the previous backup is the rollback path.
- **Logs go to journald** (`journalctl -u wanderbibliothek`) on a host, and to
  `docker compose logs` in a container. With `ERROR_WEBHOOK_URL`, errors are also
  forwarded to an external service. The privacy policy promises 14 days of
  server logs, so install the retention that comes with the project instead of
  trusting the distribution's default:

  ```bash
  sudo install -m 644 deploy/logrotate-wanderbibliothek /etc/logrotate.d/wanderbibliothek
  sudo install -d /etc/systemd/journald.conf.d
  sudo install -m 644 deploy/journald-14-days.conf \
    /etc/systemd/journald.conf.d/90-wanderbibliothek.conf
  sudo systemctl restart systemd-journald
  ```
- **The off-server backup pulls a `tar` archive over SSH to one of your machines**
  (`deploy/backup-pull.sh`). A copy in a bucket (S3, Backblaze B2, R2) requires
  an account and its keys; when those exist, the place it fits is
  `WANDERBIBLIOTHEK_BACKUP_HOOK` (it receives the path in `$BACKUP_FILE`, so
  `rclone copy "$BACKUP_FILE" remote:`) or a separate Litestream that replicates
  the WAL. Neither is enabled by default: without credentials it cannot be
  tested, and a backup that has never been restored is not a backup.
- **Outbound traffic is not restricted by default.** Push subscriptions make
  the server POST to a URL chosen by the browser. The code accepts only `https`
  on port 443 and a known list of push providers (`isAllowedPushEndpoint`), but
  a hostname allowlist does not stop a compromised DNS answer from pointing at
  an internal address. `deploy/restrict-egress.sh` loads the second barrier —
  it drops outbound traffic to RFC 1918 ranges, link-local and the cloud
  metadata addresses, and leaves the rest of the internet reachable:

  ```bash
  ./deploy/restrict-egress.sh                  # show the rules
  sudo ./deploy/restrict-egress.sh --apply     # load them for the current boot

  # Persist them across reboots with your nftables setup, for example:
  sudo nft list ruleset > /etc/nftables.conf
  sudo systemctl enable --now nftables
  # (or create a dedicated oneshot unit that runs the --apply command)
  sudo ./deploy/restrict-egress.sh --apply --docker
  ```

  Check what the instance really needs before applying it: an SMTP relay or a
  database on a private network would be cut off by design.
- **`ERROR_WEBHOOK_URL` and `WATCHDOG_PING_URL` are empty**: the code uses them
  if they exist, but the destination is chosen by the operator (Slack,
  healthchecks.io, an email). There is deliberately no default.

## 11. Docker

An alternative to the systemd service for development or a small self-hosted
instance. It is not equivalent to the image/systemd mode: Compose gives the web
process the backup key, so production should prefer the signed-image path. The
`Dockerfile` is multi-stage (the runtime only carries production dependencies) and
`docker-compose.yml` mounts two volumes: data and backups.

```bash
cp deploy/env.example .env
# Fill in at least: NEXT_PUBLIC_SITE_URL, APP_ENCRYPTION_KEY,
# WANDERBIBLIOTHEK_BACKUP_KEY, MAINTENANCE_TOKEN and a mail provider
# (BREVO_API_KEY + MAIL_FROM or MAIL_WEBHOOK_URL). Without them the container
# exits and restarts; /api/health never becomes healthy.
docker compose up -d --build
docker compose ps               # it must be "healthy"
curl -fsS http://127.0.0.1:3000/api/health
```

`NEXT_PUBLIC_TURNSTILE_SITE_KEY` (captcha) goes in the container's `.env` like
any other variable: it is read on the server on every request and is not
embedded at build time.

```bash
# in the container's .env, next to the rest
NEXT_PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAA…
docker compose up -d
```

`docker-compose.yml` already sets the container data paths:
`WANDERBIBLIOTHEK_DB=/data/wanderbibliothek.db` and
`WANDERBIBLIOTHEK_BACKUP_DIR=/backups`. Do not replace them with host paths.

The application listens on the host's `127.0.0.1:3000`: put the same nginx from
`deploy/nginx.conf` in front (the `proxy_pass` already points to
`127.0.0.1:3000`). To test locally, `http://localhost:3000` is enough: the
browser treats localhost as a secure context and accepts the `__Host-` cookie.

Jobs and administration inside the container:

```bash
# Administrator (first time only): read the password without echoing it and
# pass it through the environment, never as an argument.
docker compose exec app sh -c '
  read -rsp "Admin password (>= 12 chars): " ADMIN_PASSWORD; echo
  export ADMIN_PASSWORD
  exec node --import tsx scripts/create-admin.ts admin@your-domain
'

# Verify an email by hand
docker compose exec -T app node --import tsx scripts/verify-user.ts someone@example.com

# Backup
# (the /backups volume is what you should take off the server)
```

Schedule from the **host** (systemd timer or cron), not inside the container:

```cron
# /root/.wb-curl is 0600 and holds:
#   header = "Authorization: Bearer <MAINTENANCE_TOKEN>"
# (see the metrics example above; the token never appears in argv).
*/15 * * * *  curl -fsS -K /root/.wb-curl -X POST http://127.0.0.1:3000/api/cron/maintenance
20 3 * * *    cd /srv/wanderbibliothek && docker compose exec -T app node --import tsx scripts/backup.ts
```

Notes:

- `docker compose exec` needs the container running; if the service is down,
  start it first with `docker compose start app`.
- The `HEALTHCHECK` (and compose's) queries `/api/health`: if the environment is
  incomplete, the container exits and restarts, and `docker compose logs` shows
  the `[env] ERROR …` lines.
- Releases are changed with `docker compose pull` + `up -d --no-build` if the
  image is pinned by digest, or with `docker compose build` + `up -d` if it is
  built on the server. The data volume survives in both cases.
- The image build is validated in CI (the `imagen` job); there is no need to
  build it on the server.

## Verifying a release and deploying a signed image

An instance can show what it runs instead of asking for trust:

- **`/api/version`** publishes the commit, image digest and build time, with
  links to the exact source. If the deployment does not know them, the fields
  are `null` rather than invented.
- **Signed releases.** Every `v*` tag is built into a GHCR image pinned by
  digest, with an SBOM and SLSA provenance from `slsa-github-generator`, signed
  with cosign in keyless mode. `deploy/verify-release.sh` checks both signatures
  against this repository.
- **Signed content.** With `TRANSPARENCY_SIGNING_KEY` configured,
  `/api/transparency` publishes daily Ed25519-signed snapshots of the public
  catalogue (Merkle root + payload hash). Anyone can download the exact NDJSON
  and recompute it with `npm run transparency:verify -- --url …`;
  `--key-fingerprint` and `--pin` let an external witness fix the signing key and
  the Merkle root between checks. It contains only what is already public: never
  who owns a copy.

None of this proves by itself that the answering process is the signed image;
without hardware attestation (TPM 2.0 or a confidential VM), tampering is
**detectable**, not impossible.

The long procedures live in two focused documents:

- [`docs/deploy-verification.md`](../docs/deploy-verification.md): what a
  release claims to run, how to verify the image, the content and the limits of
  the cryptographic proof.
- [`docs/signed-image-deployment.md`](../docs/signed-image-deployment.md):
  initial units, decoupling `current`, upgrading, rolling back and returning to
  code deployment.

Operational summary: deploy by digest (`deploy/deploy-image.sh --digest …`),
verify with `deploy/verify-release.sh`, keep the previous digest for rollback,
and never enable a third-party attestation as a substitute for the checks you
can run yourself. The image is signed with cosign keyless and its SLSA
provenance is emitted by `slsa-github-generator`; `verify-release.sh` runs
cosign and, when installed, `slsa-verifier`.

## 12. Privacy and data retention

What the database stores and how long it lives, so that the privacy policy you
publish tells the truth (Art. 5(1)(e) and 13 GDPR/DSGVO):

| Data | Where | Retained |
|---|---|---|
| Name, email, city, biography, language | `users` | Until the person deletes their account |
| Password | `users.password_hash` (scrypt, parameters inside the hash) | Same; never in plain text |
| Sessions | `sessions` | 14 sliding days, 30 at most |
| Confirmation and reset links | `account_tokens` | 24 h / 1 h; single use |
| Sent emails (body with links) | `jobs` (`kind = 'mail'`) | 7 days for delivered and lost ones |
| Visitor IP (quotas and brute-force protection) | `throttle`, `auth_attempts` | Daily pseudonym, never the address; ≤ 1 day |
| Platform notifications | `notifications` | 90 days if read, 180 either way |
| Public activity (wall) | `events` | 180 days |
| Moderation audit | `admin_audit` | `AUDIT_RETENTION_DAYS` (0 = forever) |
| Appeals | `appeals` | 730 days after they are submitted; the sanction reason and date are copied into the appeal, so it still makes sense once the audit is pruned |
| Reports | `reports` | 1 year after they are submitted |
| Messages | `messages` | Only the encrypted envelope and metadata; the text is decrypted by browsers |

Account deletion: the user row is anonymised; sessions, notifications, lists,
blocks, tokens, read markers, personal notes on their copies and
**device keys** (`user_keys` and `public_key_history`, which `ON DELETE CASCADE`
does not reach because the `users` row is not deleted) are deleted; **direct
conversations are deleted in full** for both parties, and exchange messages and
reviews are kept with the author already anonymised because they are part of
other people's history. The database uses `secure_delete`, so deleted content
does not remain in the file's free pages.

Safeguards the application already provides: quotas store a **daily pseudonym**
of the IP address (an HMAC with a salt derived from `APP_ENCRYPTION_KEY`, not the
address), **covers are downloaded on the server** and cached in
`WANDERBIBLIOTHEK_COVER_CACHE` (the browser does not contact Open Library), the
catalogue is visible without a session but work pages (`/werk/<id>`), the
catalogue, copy pages, lists and profiles are `noindex` and omitted from the
sitemap, `robots.txt` blocks the private views, and registration requires
**declaring that you are 16 or older**.

Three decisions remain yours:

1. **Controller data.** `/datenschutz` and `/aviso-legal` already exist, in
   Spanish, German and English, with what the code actually does. They are completed with
   `LEGAL_CONTROLLER`, `LEGAL_ADDRESS`, `LEGAL_CONTACT_EMAIL` and, where
   applicable, `LEGAL_VAT_ID`; without them the pages show a visible notice that
   they are incomplete and startup reminds you in the log. The text is still a
   technical draft: review it with whoever assumes legal responsibility.
2. **Backups.** Each backup contains data that may already have been deleted
   from the database: the most recent `WANDERBIBLIOTHEK_BACKUP_KEEP` are kept
   (14 by default, one every six hours) and the external copy keeps 30. The
   policy states this; do not restore a backup for normal use.
3. **Third parties that see the visitor.** Your email provider (it receives the
   email and the notice text, never the content of encrypted messages),
   Cloudflare if you enable Turnstile, and the hosting provider.
   Open Library/Internet Archive only sees the server's IP when requesting a
   cover.

What the platform does **not** do: no analytics, no fonts, no advertising
cookies (only the session cookie, which is necessary and does not require a
consent banner); the service worker does not cache responses and the private
encryption key never leaves the browser.

## 13. Legal checklist before opening

The application publishes `/datenschutz` and `/aviso-legal` with what the code
actually does, but there are decisions that **only the person operating the
service can make**. `npm run smoke` fails if the legal pages are incomplete, so
this checklist cannot be silently forgotten.

- [ ] Defined in `/etc/wanderbibliothek/env`: `LEGAL_CONTROLLER`,
      `LEGAL_ADDRESS`, `LEGAL_CONTACT_EMAIL` and, if they exist, `LEGAL_REGISTER`,
      `LEGAL_VAT_ID` and `LEGAL_PHONE`.

      To avoid editing it by hand:

      ```bash
      sudo -E npm --prefix /srv/wanderbibliothek/current run legal:env -- \
        --name "Name or company name" \
        --address "Street 1, 00000 City, Germany" \
        --email privacy@yourdomain.example \
        --register "Vereinsregister Amtsgericht …, VR 12345" \
        --vat DE000000000 --phone "+49 …" \
        --write /etc/wanderbibliothek/env
      sudo systemctl restart wanderbibliothek
      ```

      The command only replaces the `LEGAL_*` lines; the rest of the file
      (secrets, paths) is left intact. Without `--write` it prints the block for
      you to paste.
- [ ] Legal form decided (individual, association, GmbH…). Which Impressum
      fields are mandatory depends on it: an association needs the register and
      its number; a GmbH also needs its representative.
- [ ] Checked whether a data protection officer must be appointed (Art. 37
      GDPR). For a platform of this size there usually is none, but it is a
      documented decision, not an assumption.
- [ ] Email provider identified (name and country) and a **data-processing
      agreement** signed; if outside the EEA, with standard contractual clauses.
- [ ] Hosting provider identified and under a processing agreement.
- [ ] Competent supervisory authority for the controller's registered office
      (Baden-Württemberg: LfDI).
- [ ] A real restore from backup has been rehearsed on the **current schema
      (v79)** and the retention period declared in the policy confirmed. The
      last documented drill ran on v48 and is no longer evidence for today's
      schema; repeat it and record the date and `user_version`.
- [ ] Text reviewed by whoever assumes legal responsibility: what is there is an
      accurate technical draft, not legal advice.

## Rotating the encryption key

`APP_ENCRYPTION_KEY` protects each account's TOTP secret. Values store the id
of the key they were encrypted with, so it can be changed without losing
anything. `rotate:secrets` only touches columns that exist in the current
schema (the old shipping columns were removed), so it works on legacy and v79
databases:

`rotate:secrets` does not read `/etc/wanderbibliothek/env`; export the production
database and the keys first, or it may rotate the wrong database.

```bash
cd /srv/wanderbibliothek/current
export WANDERBIBLIOTHEK_DB=/var/lib/wanderbibliothek/wanderbibliothek.db
# 1. The new key as active; the previous one only for reading.
export APP_ENCRYPTION_KEY=<new-32-bytes>
export APP_ENCRYPTION_OLD_KEYS=<previous>
npm run rotate:secrets -- --dry-run   # report, writes nothing

# 2. Real rotation: re-encrypts and checks that what was written can be read.
npm run rotate:secrets

# 3. When it says "0 of 0 values rotated", remove APP_ENCRYPTION_OLD_KEYS
#    and restart the service.
```

If the report lists values that cannot be decrypted, **do not remove the old
key**: it means another previous one is missing from
`APP_ENCRYPTION_OLD_KEYS`.

The same command encrypts any secrets left **in plain text** (development
databases restored on the server). In production an unencrypted value is no
longer read: `decryptSecret` fails on purpose, so the warning arrives before
anyone uses an account with a plain-text TOTP. Run `--dry-run` after a restore
and, if any appear, run the rotation without `--dry-run`.

## Replacing a site that already runs on the server

Step-by-step guide: [`docs/migrating-existing-site.md`](../docs/migrating-existing-site.md).
It covers inventory, backup, parallel installation, changing only `server_name`,
separate `www`, verification and rollback.
