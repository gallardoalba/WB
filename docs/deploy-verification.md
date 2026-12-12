# Verifying a release (software and content)

Long procedure for verifying software and content. The operational summary is in [`deploy/README.md`](../deploy/README.md).

An instance can claim "I run this code" in three ways, from least to most proof.
The first two are already implemented and do not depend on trusting whoever
administers the server; the third is infrastructure and is explained at the end
so that nobody believes it is covered.

### 1. What code it claims to be serving

`GET /api/version` is public and returns, without anyone's data:

```json
{
  "commit": "4e32f58…",
  "commitUrl": "https://github.com/gallardoalba/WB/commit/4e32f58…",
  "image": "sha256:…",
  "builtAt": "2026-11-15T10:20:30.000Z",
  "repository": "https://github.com/gallardoalba/WB",
  "sourceUrl": "https://github.com/gallardoalba/WB/tree/4e32f58…"
}
```

If the installation does not know which commit it runs, the fields are `null`:
nothing is invented. The footer shows the same commit when it exists.

- **systemd from code:** `deploy/deploy.sh` writes `.build-info.json` in each
  release with the clone's commit and the build time. That is what this mode
  has, but there is no digest to publish: for that, use
  [signed image deployment](signed-image-deployment.md).
- **Docker:** the commit and time enter as *build args* and remain inside the
  image (`docker inspect` shows them in `org.opencontainers.image.revision`).
  The digest is published if you deploy with `WANDERBIBLIOTHEK_IMAGE` pinned by
  digest, because the reference is what contains it.

### 2. That the image came from this repository

Every `v*` tag runs `.github/workflows/release.yml`, which:

- builds and publishes to GHCR **by digest**;
- attaches SLSA provenance (`mode=max`) and an SBOM of the image;
- signs with cosign in keyless mode, with the workflow's own identity;
- publishes a release with `sbom.cdx.json`, `SHA256SUMS`, `image-digest.txt`
  and `image-reference.txt`.

To deploy a verified release, pin the digest in `.env` and do not let Compose
build:

```bash
# .env
WANDERBIBLIOTHEK_IMAGE=ghcr.io/gallardoalba/wb@sha256:…

./deploy/verify-release.sh      # reads WANDERBIBLIOTHEK_IMAGE
docker compose pull
docker compose up -d --no-build
```

`deploy/verify-release.sh` requires `cosign` and checks the signature against
this repository and this workflow; if `slsa-verifier` is present, it also checks
the provenance. It rejects a reference without a digest: a tag can move and the
signature would not follow it.

```bash
cosign verify ghcr.io/gallardoalba/wb@<digest> \
  --certificate-identity-regexp '^https://github\.com/gallardoalba/WB/\.github/workflows/release\.yml@refs/tags/.*$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com

slsa-verifier verify-image ghcr.io/gallardoalba/wb@<digest> \
  --source-uri github.com/gallardoalba/WB
```

The image does not promise bit-for-bit reproducibility: Next, npm and
filesystem timestamps mean two builds can differ even when the code is the same.
The vodozemac WASM inside it **is** path-normalized and reproducible since
1.3.3; its reference hash is `src/lib/vodozemac/wasm.sha256` and is checked in CI
and at release time.
What binds the image to the code is the SLSA provenance: it says which workflow,
which commit and which steps produced it, and the keyless signature says that
workflow belongs to this repository. To audit the contents, rebuild from that
commit with `docker build --build-arg APP_COMMIT_SHA=<sha>` and compare the
behaviour and files you care about; if you need byte-for-byte equality, that is
the next step (Nix or `rebuilderd`), not something claimed today.

### 3. That public content is not rewritten silently

`/api/transparency` publishes **signed snapshots of the public catalogue**. Each
one contains:

- `merkleRoot`: Merkle root of all public works;
- `payloadHash`: SHA-256 of the exact NDJSON that can be downloaded;
- `previousRoot`: root of the previous snapshot (chain);
- `signature` and `publicKey`: Ed25519 signature in base64 and the key it was
  signed with (or `null` if the instance has no key).

The content is downloaded from `/api/transparency/export`
(`application/x-ndjson`, one work per line) and **carries only what is already
public**: title, authorship, edition, category and language, number of copies
and cities. Never who holds each copy, nor emails, nor personal identifiers.
That is why it can be served without a session and without redacting anything.

The maintenance cron creates one snapshot per day. To sign them, generate an
Ed25519 key (PKCS#8 in base64, which is what the variable accepts) and put it in
the service environment:

```bash
node -e "const{generateKeyPairSync}=require('crypto');process.stdout.write(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))" > /tmp/wb-transparency.key
# TRANSPARENCY_SIGNING_KEY=$(cat /tmp/wb-transparency.key)   → edit /etc/wanderbibliothek/env
sudo systemctl restart wanderbibliothek
rm /tmp/wb-transparency.key
npm run transparency:snapshot       # or wait for the cron
```

Verify from outside, without the server's database or code:

```bash
npm run transparency:verify -- --url https://your-domain
```

The verifier downloads the snapshot and its NDJSON, recomputes the hash and
root, checks the signature and that the chain of roots has no broken links. If
you are an external witness, keep the key fingerprint and the root you saw and
pass them with `--snapshot <id> --key-fingerprint <sha256> --pin <root>`: if the
instance rewrites that snapshot or starts signing with another key, the check
fails. Without a signature, the verifier exits with an error: an unsigned
snapshot is useful for comparing content, not as cryptographic proof.


Protocol v2 needs this key: device activation fails with `503` if it is missing,
because a device without a signed directory proof cannot open sessions. The
client and the witness pin the operator public key. **Rotating it is a deliberate
operation**, not a hot swap: publish the new key only after updating the witness
file/anchor and asking users to re-activate v2 in their devices. A new key with
new snapshot ids and no overlap is rejected by the witness (`compareWithWitness`)
and by clients that already pinned the old one.
What it guarantees: that a change to what is published leaves a trace and that a
past snapshot cannot be replaced by another without breaking the signature or
the chain. What it does not guarantee: that the process responding is exactly
that image. Only hardware attestation (next section) provides that.

And one thing it does **not** guarantee on its own: that the instance shows the
same history to everyone. The signature is yours, so two coherent histories can
both be signed. What catches that is somebody keeping what they saw:

```bash
npm run transparency:witness -- --url https://your-domain --file /srv/witness/roots.jsonl
npm run transparency:witness -- --url https://your-domain --file /srv/witness/roots.jsonl --check
```

The first form verifies every signature and both hash chains (catalogue and key
directory) and appends one line per snapshot; `--check` only verifies and fails
if a pinned root, a signature or a public key changed, if a snapshot stopped
being published, or if a chain broke. The `testigo` workflow does this daily and
keeps the file as an artifact — but an artifact held only by the instance that
is being watched proves nothing, so copy it somewhere else (another repository,
another machine, someone else's hands). That copy is the witness.

### 4. Cryptographic proof of the process (not implemented)

If the threat model includes whoever administers the server or the machine's
provider, signing images is not enough: boot and filesystem measurements must be
taken, and a proof that can be verified outside must be published.

- **TPM 2.0 + measured boot + IMA/dm-verity**, with an attestation server such as
  [Keylime](https://keylime.dev/). The host publishes a TPM-signed *quote* with
  the PCRs; the verifier compares it against the expected state. It covers the
  kernel, initramfs and file integrity, not the database configuration.
- **Confidential computing**: AMD SEV-SNP or Intel TDX (Azure/GCP Confidential
  VM) or AWS Nitro Enclaves. Projects such as
  [Constellation](https://constellation.edgeless.systems/) build verifiable
  Kubernetes with `constellation verify`. Here trust moves to the CPU
  manufacturer; it does not disappear.

Neither is integrated into this repository and neither can be enabled from the
application: they depend on the host, the hypervisor and, in practice, on a
second channel to publish the *quote*. Until they exist, Wanderbibliothek's
transparency is **detectable, not impossible**: open code, a signed image, a
published commit and signed snapshots of the content.

