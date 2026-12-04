# Signed image deployment

Despliegue por imagen firmada. El resumen operativo está en [`deploy/README.md`](../deploy/README.md).

The deployment described in [`deploy/README.md`](../deploy/README.md) builds from code and runs `next start`
directly. It works, but then **there is no OCI artefact** and `/api/version`
publishes `image: null`: the commit is self-reported and there is no signature
tying the running files to the GitHub release.

This section changes only the web service to the signed GHCR image. Data stays
on the host, backups and timers do not change, and neither does nginx. The
difference is that `/api/version` starts publishing the digest, and anyone can
check it with `cosign verify` and `slsa-verifier`.

### Requirements

```bash
sudo apt-get update && sudo apt-get install -y docker.io
sudo systemctl enable --now docker

# cosign (official binary; the rest of Sigstore is not needed)
curl -fsSL https://github.com/sigstore/cosign/releases/latest/download/cosign-linux-amd64 \
  -o /tmp/cosign && sudo install -m 755 /tmp/cosign /usr/local/bin/cosign
```

The image is public: no `docker login` is needed to pull it.

### Initial unit installation

```bash
# 1. Wrapper that starts the container with the host mounts.
sudo install -m 755 deploy/run-container.sh /usr/local/sbin/wanderbibliothek-container
sudo install -Dm644 deploy/backup-key.sh /usr/local/lib/wanderbibliothek/backup-key.sh

# 2. systemd unit (replaces the code service's unit).
sudo cp -a /etc/systemd/system/wanderbibliothek.service \
  /etc/systemd/system/wanderbibliothek.service.source   # rollback
sudo install -m 644 deploy/wanderbibliothek-image.service \
  /etc/systemd/system/wanderbibliothek.service
sudo systemctl daemon-reload

# 3. Next cache writable by the host user.
sudo install -d -m 700 -o wanderbibliothek -g wanderbibliothek \
  /var/lib/wanderbibliothek/next-cache

# 4. The deploy command, available without depending on the clone.
sudo install -m 755 deploy/deploy-image.sh /usr/local/sbin/wanderbibliothek-deploy-image

# 5. First image, verified and pinned by digest.
sudo deploy/deploy-image.sh --ref 1.1.12        # v1.1.12 also works
```

`deploy-image.sh` pulls the tag, resolves the digest, **verifies the keyless
signature** against this repository, writes `/etc/wanderbibliothek/image.env`
(root-owned 600) and restarts the service. If `/api/health` does not respond, it
restores the previous image and starts again.

The image tag has no `v` prefix (`1.1.12`), but `--ref` accepts both forms. After
a successful deploy from the checkout, the script updates the installed copy in
`/usr/local/sbin/wanderbibliothek-deploy-image`; `wanderbibliothek-deploy-image
--version` prints its revision.

Check:

```bash
curl -fsS http://127.0.0.1:3000/api/version | python3 -m json.tool
# "commit": "e8d969c…", "image": "sha256:844acd…"

docker inspect --format '{{.Config.Labels}}' \
  "$(sed -n 's/^WANDERBIBLIOTHEK_IMAGE=//p' /etc/wanderbibliothek/image.env)"
```

### Decoupling operations from `current`

In an existing installation, first deploy a signed image (the current release,
for example), then run the installer from the checkout:

```bash
sudo wanderbibliothek-deploy-image --ref 1.1.12
```

And then:

```bash
sudo deploy/install-image-operations.sh
```

The installer only works if it detects that systemd is already running image
mode. It keeps dated copies of the units, the hardening file and the nginx
vhost; replaces the asset paths under `current` with the proxy to the container,
installs backup/watchdog in `/usr/local/sbin`, restarts the service, checks
health and enables the timers. If nginx does not validate, it restores the
vhost; if the restart or the health check fails, it restores the vhost, the units
and the previous wrappers and tries to restart the service. It does not delete
the checkout or disable `deploy.sh`.

Explicit test of the backup in image mode:

```bash
sudo systemctl start wanderbibliothek-backup.service
sudo journalctl -u wanderbibliothek-backup.service -n 40 --no-pager
```

The backup and covers are generated with the running image's code. The encrypted
database, the backup files and the watchdog stay on the host; the key is not
published or copied to external storage together with the data.

### Upgrading and rolling back

```bash
sudo deploy/deploy-image.sh --ref 1.1.12        # new signed release
sudo deploy/deploy-image.sh --rollback          # back to the previous one

# or, if installed in /usr/local/sbin:
sudo wanderbibliothek-deploy-image --ref 1.1.12
sudo wanderbibliothek-deploy-image --version
```

The application's real rollback is changing the digest. After installing the
decoupling, `current` is no longer a dependency of the web, backup or watchdog
services, nginx or their units; it can be kept for administrative tools and as
an explicit code-deployment alternative.

### What does not change

- **Database and covers**: they remain in `/var/lib/wanderbibliothek`, mounted
  at `/data`. The container runs with the host `wanderbibliothek` user's UID/GID
  so that files keep their owner.
- **Backups**: the one-shot container uses the same digest as the active web
  container; the data and the key remain under the host's control.
- **nginx and TLS**: nginx keeps TLS and proxies HTML and assets to
  `127.0.0.1:3000`. Maintenance and watchdog jobs remain host services.

### Going back to code deployment

```bash
sudo cp -a /etc/systemd/system/wanderbibliothek.service.source \
  /etc/systemd/system/wanderbibliothek.service
sudo install -m 644 deploy/wanderbibliothek-hardening.conf \
  /etc/systemd/system/wanderbibliothek.service.d/hardening.conf
sudo systemctl daemon-reload
sudo systemctl restart wanderbibliothek
```

Do not mix the two modes: if you go back to `deploy.sh` with the image unit
installed, the service will keep starting the container. Restore the unit before
deploying from code.

