# Security policy

Wanderbibliothek handles accounts, sessions, personal data (city, biography,
email) and end-to-end encrypted messaging. Security bugs are treated as a
priority.

## Supported versions

The project ships as an application, not as a library: only the **latest version
of the `main` branch** gets security support. If you self-host a copy, update
before reporting.

## How to report a vulnerability

**Do not open a public issue.** Use the repository's **Security → Report a
vulnerability** tab (GitHub Security Advisories): it is private and does not
expose your email or the details of the bug.

Include, if you can:

- impact and exploitation scenario;
- steps to reproduce it (version or commit, relevant configuration);
- whether it affects other people's data or only the attacker's own.

Response commitment: acknowledgement within **72 hours** and a first assessment
within **7 days**. Once the bug is fixed the corresponding advisory will be
published and you will be credited if you want.

## Scope

These are considered vulnerabilities, among others:

- bypassing authentication, two-step verification or role authorisation (for
  example, suspending an account or appointing the team without being an
  administrator);
- reading or modifying another account's data (listings, requests,
  notifications, lists);
- breaking message encryption, leaking message content to the server or
  exposing private keys;
- XSS, CSRF, SQL injection, SSRF, open redirects;
- bypassing request limits or quotas;
- exposing secrets, session tokens or personal data in responses, logs or
  headers;
- privilege escalation in the deployment process.

**Out of scope**: brute force or spam with accounts of your own, volumetric
denial of service against a specific instance, social engineering, content
published by other people (use the report button) and automated scanner results
without demonstrated impact.

## Encryption protocol and threat model

Exchange and direct messages are end-to-end encrypted. There are two protocols
during the transition:

- **v1** ([`docs/e2e-protocol.md`](docs/e2e-protocol.md)) uses static identity
  keys and has **no forward secrecy, no post-compromise security and no
  anti-replay**. A leaked v1 key decrypts every message encrypted to it, past
  and future; key rotation stops future exposure but does not rewrite history.
  These limitations are accepted for v1 and are not vulnerabilities by
  themselves.
- **v2** ([`docs/e2e-protocol-v2.md`](docs/e2e-protocol-v2.md)) uses a Double
  Ratchet from libolm and provides forward secrecy and post-compromise
  security after a fresh ratchet. Its remaining limits are explicit: TOFU on
  first contact, no post-quantum protection, metadata is not hidden, and the
  binding/format has not had an independent cryptographic audit.

v1 remains available until `E2E_V1_SUNSET`. Do not report the documented v1
limitations as vulnerabilities unless the assumptions in its document have
changed. Reports about a concrete break of either design (key substitution the
safety number does not reveal, an envelope that crosses threads, plaintext in
the database, a v2 replay accepted) are in scope.

## Good practice for self-hosters

- Always serve over **HTTPS**: the session cookie is `__Host-` and the browser
  drops it over HTTP.
- Set `APP_ENCRYPTION_KEY`, `WANDERBIBLIOTHEK_BACKUP_KEY`, a mail provider
  (`BREVO_API_KEY` + `MAIL_FROM` or `MAIL_WEBHOOK_URL`), `MAINTENANCE_TOKEN` and
  `TRUST_PROXY=1` before opening public registration. In production a missing
  mandatory key aborts startup with a clear log error.
- Enable Cloudflare Turnstile (`TURNSTILE_SECRET` +
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY`) before opening public registration; without
  it sign-up only has the honeypot, the signed challenge and rate limits.
- Enable two-step verification on the administration account.
- Keep backups encrypted and **off** the server.
- Do not publish the `.data/` directory or the contents of
  `/var/lib/wanderbibliothek`.
- Deploy by **digest**, not by tag, and verify the signature before starting:
  `./deploy/verify-release.sh` (needs `cosign`). `/api/version` shows the commit
  and the digest being served.
- Set `TRANSPARENCY_SIGNING_KEY` so the public catalogue snapshots are signed;
  without a key they are published with no cryptographic proof and
  `/api/transparency` says so.
