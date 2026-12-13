# Threat model

## Assets
- Accounts, sessions, emails, cities and encrypted messages.
- Catalogue and availability.
- Keys, backups and operation secrets.

## Main threats
- Session or administration token theft.
- Spam, scraping and quota abuse.
- Impersonation and fake accounts.
- Leaks through logs, backups or providers.
- Compromised or unmaintained dependencies.

## Current mitigations
- 2FA for administration, httpOnly sessions, session hash, quotas and origin checks.
- E2E messaging; the server does not read the content. v2 uses vodozemac for new and migrated sessions and keeps libolm only as receive-only history.
- Encrypted backups, SBOM, SLSA and signed images.
- Data retention and minimisation.

## Limits
- The server sees delivery and activity metadata that is necessary.
- TOFU on keys: verifying fingerprints is the responsibility of the people involved.
- A compromised device can read future messages.
- The vodozemac wrapper and migration have not had an independent cryptographic audit; migrated sessions keep a libolm receive-only fallback until a continuity probe is possible.
- WASM/JS integrity is pinned in the bundle and verified against the same-origin manifest; an independent signed root is still pending. Plaintext and pickles live in JS/IndexedDB by design and cannot be cryptographically wiped there.
