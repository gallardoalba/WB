# Replacing a site that already runs on the server

Guide to replacing an existing site without losing the previous one. The operational summary is in [`deploy/README.md`](../deploy/README.md).

This section is for a host that **already serves another site** (for example a
WordPress with nginx or Apache) and wants to put Wanderbibliothek in its place
without losing anything. The rule is not to touch what works until the new site
responds over HTTPS on its own name.

### 1. Inventory before installing

```bash
ss -ltnp | grep -E ':(80|443|3000)\b'          # who occupies the ports
systemctl list-units --type=service --state=running --no-pager | head -30
ls -l /etc/nginx/sites-enabled/                 # nginx
ls -l /etc/apache2/sites-enabled/ 2>/dev/null   # Apache, if present
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Ports}}' 2>/dev/null
df -h / ; free -h ; nproc                       # disk, RAM, cores
```

Write down the current domain, its `root`/`proxy_pass` and where its database
lives: that is what must be copied in step 2.

### 2. Back up the current site (before touching anything)

```bash
sudo tar -C /etc -czf /root/backup-etc-$(date +%F).tar.gz nginx apache2 2>/dev/null
# WordPress example: files, database and configuration
sudo tar -C /var/www -czf /root/backup-www-$(date +%F).tar.gz .
mysqldump --single-transaction -u root -p --all-databases | gzip > /root/backup-db-$(date +%F).sql.gz
# Docker: volumes and compose of the running project
docker run --rm -v <volume>:/v -v /root:/backup alpine tar -czf /backup/docker-<volume>.tar.gz -C /v .
```

Without this backup there is no way back: the old site is not "uninstalled", it
is switched off.

### 3. Install Wanderbibliothek in parallel

Follow sections 2 to 5 of [`deploy/README.md`](../deploy/README.md) as they are. There is no conflict with the
current site: the application listens on `127.0.0.1:3000` and only its own
`server_name` publishes it.

To test without touching the domain, publish first on a subdomain
(`wander.your-domain.de`): create the A record in advance and request the
certificate for it alone.

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/wanderbibliothek
sudo sed -i 's/biblioteca.example.com/wander.your-domain.de/g' /etc/nginx/sites-available/wanderbibliothek
sudo ln -s /etc/nginx/sites-available/wanderbibliothek /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d wander.your-domain.de
```

In `/etc/wanderbibliothek/env`, `NEXT_PUBLIC_SITE_URL` must be **exactly** that
name with `https://`, or the `__Host-` cookie is not stored and login loops.

### 4. Switching the domain

With the new site already responding on the subdomain:

```bash
# 1) Change only the server_name; do not touch certificate paths or redirects.
#    Create a separate www vhost that redirects to the canonical name (`deploy/README.md` §5).
sudo sed -i 's/^\([[:space:]]*server_name[[:space:]]\+\)wander\.your-domain\.de;/\1your-domain.de;/' \
  /etc/nginx/sites-available/wanderbibliothek
sudo sed -i 's|^NEXT_PUBLIC_SITE_URL=.*|NEXT_PUBLIC_SITE_URL=https://your-domain.de|' \
  /etc/wanderbibliothek/env

# 2) The old site's vhost stops listening on that name: disable it, do not delete it.
sudo unlink /etc/nginx/sites-enabled/<old-site>
sudo systemctl stop <old-service>        # php8.x-fpm, apache2, the container…

# 3) Certificate for the final domain and reload.
sudo certbot --nginx -d your-domain.de -d www.your-domain.de
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl restart wanderbibliothek
```

If the domain pointed to **another IP**, lower the A record's TTL a day in
advance and change it; the certificate cannot be requested until DNS resolves to
the new server (`dig +short your-domain.de`).

`NEXT_PUBLIC_SITE_URL` is read on every start (sitemap, `robots.txt`, canonical
and environment-checker warnings), so restarting the service is enough: there is
no need to rebuild the release.

### 5. Verification and rollback

```bash
curl -fsS https://your-domain.de/api/health
BASE_URL=https://your-domain.de npm --prefix /srv/wanderbibliothek/current run smoke
systemctl --no-pager status wanderbibliothek | head -12
systemctl list-timers 'wanderbibliothek-*' --no-pager
sudo journalctl -u wanderbibliothek -n 40 --no-pager | grep -F '[env]'
```

If something fails, rollback is three commands: re-enable the old site's symlink
(`ln -s`), start its service and reload nginx. The old site's files are still in
place: **do not delete anything from it until the new site has been running for
a week** with working backups.

### 6. Keeping the old domain alive (301)

If the previous site's domain is going to stop having content, it is better for
it to redirect to the new one rather than return an error: saved links and
search engines keep working.

```nginx
# /etc/nginx/sites-available/<old-domain>-redirect
server {
    listen 80;
    listen [::]:80;
    server_name <old-domain> www.<old-domain>;
    return 301 https://<new-domain>$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name <old-domain> www.<old-domain>;
    ssl_certificate     /etc/letsencrypt/live/<old-domain>/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/<old-domain>/privkey.pem;
    return 301 https://<new-domain>$request_uri;
}
```

An easily forgotten detail: **the redirect only works if the old domain's
certificate is valid**. With expired TLS the browser shows a warning and never
reads the `301`. Check renewal beforehand (`sudo certbot renew --dry-run`,
`systemctl list-timers 'certbot*'`) and, if the domain is left without content,
keep that vhost as the only thing it serves.

### 7. What must not be missing before opening to the public

- `LEGAL_CONTROLLER`, `LEGAL_ADDRESS` and `LEGAL_CONTACT_EMAIL`: without them the
  Impressum and privacy policy are incomplete (mandatory in Germany). See
  the legal checklist in `deploy/README.md` §13.
- `BREVO_API_KEY` and `MAIL_FROM` (or a `MAIL_WEBHOOK_URL`) with a real provider
  and an authenticated domain: without email, accounts cannot be confirmed and
  passwords cannot be reset.
- An administration account created and **with 2FA enabled**; then remove
  `ADMIN_EMAIL`/`ADMIN_PASSWORD` from the environment.
- Tested backups: run `wanderbibliothek-backup.service` by hand once and restore
  into a test database. Keep a copy of `WANDERBIBLIOTHEK_BACKUP_KEY` off the
  server (the service needs its own copy in the environment) and move the
  backups elsewhere with `WANDERBIBLIOTHEK_BACKUP_HOOK`.
- Provider firewall: ports 80 and 443 open. If the panel blocks SMTP (some
  providers do by default), it does not matter: the application sends over
  HTTPS to Brevo's API, not over SMTP.
