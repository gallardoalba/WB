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
- E2E messaging; the server does not read the content.
- Encrypted backups, SBOM, SLSA and signed images.
- Data retention and minimisation.

## Limits
- The server sees delivery and activity metadata that is necessary.
- TOFU on keys: verifying fingerprints is the responsibility of the people involved.
- A compromised device can read future messages.
