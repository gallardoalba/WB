# Wanderbibliothek

**Books travel, ideas connect people.**

Wanderbibliothek is a community project with no commercial purpose: a place to share the books that have shaped us and give them new readers. Nothing is sold, there is no advertising and no data is sold.

**Live instance:** [wanderbibliothek.org](https://wanderbibliothek.org) — the interface is available in German, Spanish and English.

## Why it exists

Some books stay with us because of what they mean and the mark they leave. Passing them on is a way of sharing what we learned from them and of treating the library as a commons rather than a private collection.

Knowledge is not something each of us owns and keeps to ourselves, but a commons that grows through circulation. A book passed from hand to hand gives rise to new readings, conversations and disagreements. That is why this platform is about books that matter, not about stock.

## What you can do

- **Share books.** List a book with its condition and city. An ISBN fetches the bibliographic record from Open Library and the German National Library; covers are uploaded by readers.
- **Exchange books.** One reader requests a book, the owner accepts, and both confirm the hand-over; neither side can close an exchange alone. After it is completed, both can rate each other. The copy that changed hands stays in the history and the receiver gets a copy of their own, paused until they activate it.
- **No addresses, no shipping.** The platform never asks for postal addresses, postcodes or delivery details. Readers arrange the hand-over directly.
- **Private messages.** Every exchange opens an end-to-end encrypted conversation. Mutual followers can message by default; each account can restrict messages to people it has already exchanged a book with.
- **Lists and nearby readers.** Create public or private reading lists and browse the reader directory by distance. The community view gathers conversations, activity, readers and lists.
- **Self-hosted and lightweight.** The whole platform runs on a single small server with SQLite. Catalogue and city lookups are made server-side and cached; the browser only contacts Cloudflare Turnstile when it is enabled and its push service after the reader opts in.
- **Germany and Austria.** City search and distance filters cover both countries; other municipalities can be selected, but have no precomputed distance. Cross-border exchanges are arranged directly between readers.

## Principles

**Reciprocity.** Nobody has to give something back. Anyone can request any book, and whoever has it is free to give it away or exchange it. Every contribution helps keep books in circulation; there is no currency, no balance and no points.

**Non-profit and no market.** The project charges nothing and shows no advertising. It does not sell data. There is no premium tier and no paid placement: everything the platform offers is available to every account.

**Books as commons.** Once you have read a book, it can travel on to someone else. The platform handles hand-overs, not ownership: passing a copy on does not lose it, it puts it back into circulation.

**Transparency.** The source code is open, the documentation is public and every release is published as a signed image with an SBOM and SLSA provenance. Each instance publishes the commit and image digest it runs, and snapshots of the public catalogue (signed when the operator configures `TRANSPARENCY_SIGNING_KEY`), so what happens can be checked rather than taken on trust.

**Privacy.** Signing up asks for a name, a city, an email address and a password, which is stored only as a hash; the biography is optional. There is no third-party analytics and no tracking pixels: notifications and activity data stay in the database and are purged (read notifications after 90 days; notifications and activity events after 180). You can export your data as JSON or delete the account permanently.

**Autonomy.** No dependence on a corporate platform or a payment provider. Anyone can run their own instance.

## Run it yourself

Requires Node.js 24 or newer.

```bash
git clone https://github.com/gallardoalba/WB.git wanderbibliothek
cd wanderbibliothek

npm install
npm run dev        # http://localhost:3000
```

The SQLite database is created automatically on first startup. In development mode, it is populated with demo data.

For production deployments, you need at least `NEXT_PUBLIC_SITE_URL` over HTTPS, `APP_ENCRYPTION_KEY`, `WANDERBIBLIOTHEK_BACKUP_KEY`, `MAINTENANCE_TOKEN` and an email provider (`BREVO_API_KEY` + `MAIL_FROM`, or `MAIL_WEBHOOK_URL` for anything else). Production refuses to start if a mandatory key is missing. The full guide is in [`deploy/README.md`](deploy/README.md).

Create an admin account with `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters, removed from the environment after the first start), or run `npm run admin:create`.

## Verifying a deployment

An instance can show what it runs instead of asking for trust:

- **`/api/version`** publishes the commit, image digest and build time, with links to the exact source. If the deployment does not know them, the fields are `null` rather than invented.
- **Signed releases.** Every `v*` tag is built into a GHCR image pinned by digest, with an SBOM and SLSA provenance from `slsa-github-generator`, signed with cosign in keyless mode. `deploy/verify-release.sh` checks both signatures against this repository.
- **Signed content.** With `TRANSPARENCY_SIGNING_KEY` configured, `/api/transparency` publishes daily Ed25519-signed snapshots of the public catalogue (Merkle root + payload hash). Anyone can download the exact NDJSON and recompute it with `npm run transparency:verify -- --url …`; `--key-fingerprint` and `--pin` let an external witness fix the signing key and the Merkle root between checks. It contains only what is already public: never who owns a copy.

None of this proves by itself that the answering process is the signed image; without hardware attestation (TPM 2.0 or a confidential VM), tampering is **detectable**, not impossible. [`docs/deploy-verification.md`](docs/deploy-verification.md) explains what each layer covers and what is deliberately left out; [`docs/signed-image-deployment.md`](docs/signed-image-deployment.md) covers deploying by digest and rolling back.

## Documentation and contributing

A summary is available in the application at `/techdoc`; the full reference is [`DOCUMENTATION.md`](DOCUMENTATION.md).

- [`DOCUMENTATION.md`](DOCUMENTATION.md) covers architecture, routes, the data model, security and operations.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) explains the local environment, the checks a change has to pass, and the commit, migration and translation conventions.
- [`GOVERNANCE.md`](GOVERNANCE.md) says who decides what, how moderation and sanctions work, and how appeals are reviewed.
- [`deploy/README.md`](deploy/README.md) walks through production setup with systemd, nginx, TLS, backups and timers.

Project updates are posted on Mastodon at [@wanderbibliothek@openbiblio.social](https://openbiblio.social/@wanderbibliothek).

## License and credits

The code is under the **GNU Affero General Public License v3.0** (AGPL-3.0). It is copyleft: anyone who modifies it and offers it as a network service must also offer the corresponding source. The cover photograph keeps its own license and is credited in [`NOTICE`](NOTICE); the old cover typeface was retired.
