# Federation implementation plan

- **Status:** draft for review. No code or schema changes are implied by this
  document. The libolm-to-vodozemac migration is a separate prerequisite plan.
- **Document order:** 2 of 2 — read after
  [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md). Federation
  foundations may run in parallel, but DMs and exchanges are gated by the
  migration.
- **Date:** 2026-12-08
- **Scope:** federation of catalogue, end-to-end messaging and exchanges between
  Wanderbibliothek instances.
- **Audience:** maintainers, instance operators, security reviewers and
  implementers.
- **Related:** [`e2e-protocol-v2.md`](./e2e-protocol-v2.md),
  [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md),
  [`public-api.md`](./public-api.md), [`deploy-verification.md`](./deploy-verification.md),
  [`threat-model.md`](./threat-model.md), [`data-retention.md`](./data-retention.md),
  `src/lib/governance.ts` and [`exit-strategy.md`](./exit-strategy.md).

## 1. Executive summary

Federation should be built in layers, with an invariant that does not change:

> **An instance may transport and store ciphertext, but it must never be able to
> read user messages.**

The plan reuses the existing E2E protocol family (device identity, signed
bundles, one-time keys, sealed conversation ids and key transparency). The ratchet
migration from libolm to vodozemac is a separate prerequisite plan
([`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)); this plan
gates federated DMs and exchanges on it. It adds:

1. **Catalogue federation.** Each instance ingests signed public catalogue
   snapshots from instances it explicitly trusts.
2. **Cross-instance E2E messaging.** Users address each other as
   `@handle@instance`; instances relay opaque E2E envelopes (v2-compatible or
   v3) between each other.
3. **Cross-instance exchanges.** A user may request a copy from another
   instance. The owner instance coordinates the exchange state, and the two
   parties use the E2E transport to arrange the handover.

The design is deliberately conservative:

- federation is **closed by default** (instance allowlist plus per-user and
  per-listing opt-in);
- there is **no global user directory**;
- messages use the **post-libolm protocol only** (v2-compatible vodozemac or
  v3), with no fallback to v1 between instances;
- the instance of the listing owner is the **canonical exchange coordinator**;
- exchange completion is **bilateral**: both parties must confirm; the owner
  instance cannot complete an exchange alone;
- encrypted content is **not moderated**: instances moderate contact,
  behaviour, instances, blocks and reports, not plaintext.

The plan introduces no new cryptographic primitive. Ed25519 is already used by
the project; the ratchet migration from deprecated libolm to maintained
vodozemac is tracked separately (§6.0) and is a prerequisite for federated DMs
and exchanges. Federation adds transport, instance identity and cross-instance
key-directory verification around that maintained base.

### 1.1 Delivery order

**The critical path starts with the vodozemac migration.** The recommended
update order is:

| Order | Workstream | Can start | Unblocks |
|---|---|---|---|
| 1 | Vodozemac migration ([`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md), C1, C2.1–C2.6 and C3) and audit | now | federated DMs and exchanges |
| 2 (parallel) | Federation foundations: catalogue, instance identity, signed transport, allowlist and admin (F0–F4) | now; independent of the ratchet | catalogue release and the messaging phases |
| 3 | Federated DMs and contacts (F5–F7) | after C2.6 and F6 | federated exchanges |
| 4 | Federated exchanges (F8–F9) | after federated DMs | hardening |
| 5 | Hardening, witness, defederation and final audit (F10) | after exchanges | production |

Rules:

- If only one workstream starts now, it is the **migration**.
- Catalogue federation may ship **before** the migration because it does not
  open E2E sessions.
- Federated DMs and exchanges must not be enabled while new sessions can still
  use libolm.
- The migration audit and the federation review are separate gates; both are
  required before DMs/exchanges.
- If capacity is limited, the second workstream is catalogue/identity, never
  DMs.

Suggested release slices:

1. **R1 — Vodozemac migration** by default. If a visible low-risk release is
   needed first, **R1 — catalogue/identity** and the migration becomes R2.
2. **R2 — the other foundation workstream**: catalogue/identity or the
   migration.
3. **R3 — federated DMs**, only after the migration, C2.6 and its audit.
4. **R4 — federated exchanges**, only after DMs.
5. **R5 — hardening**, witness, defederation and final audit.

The exact R-numbering is less important than the rule: **migration and
foundations may swap as the first visible release; DMs and exchanges may not
start before the migration and its audit.**

## 2. Review of the previous draft

The following gaps were found while reviewing the earlier federation proposal.
Each one is addressed by a specific section of this plan.

| # | Finding | Correction |
|---|---|---|
| 1 | Exchange authority was undefined: both instances could claim the canonical state. | The owner instance is the coordinator, with monotonic `version` values and optimistic concurrency (§6.6.3). |
| 2 | Remote key lookup could become an enumeration/stalking tool. | Key lookup and one-time-key claims require an accepted contact or an accepted exchange, a signed peer request and per-relationship quotas (§6.4). |
| 3 | The owner identity could leak before acceptance. | Owner handle/profile are hidden until `accepted`; `declined` and `cancelled` events carry no owner actor (§6.6.4, §6.6.10). |
| 4 | Free-text messages before acceptance would allow unsolicited encrypted content and key exposure. | No free-text payload before acceptance; only predefined structured reasons; E2E starts after acceptance (§6.6.2). |
| 5 | Concurrent accept/cancel/complete could produce divergent states. | Command/event versioning, `previousEventHash`, idempotency keys and stale-command rejection (§6.6.3). |
| 6 | Completion could be declared by one side. | Both confirmations are signed; the completed state carries their hashes and is rejected by the requester if its own confirmation is missing (§6.6.5). |
| 7 | The received copy for the requester was undefined. | A local `federation_received_copies` record with signed provenance; never published as an available listing (§6.6.6). |
| 8 | An incident could block an exchange forever with no resolution path. | Incidents freeze transitions, are resolved by local moderation and have an expiry/escalation path; no incident details cross instances (§6.6.8). |
| 9 | Instance identity, key rotation, cloning and backup were underspecified. | Stable `instanceId`, dedicated Ed25519 federation key, dual-signed rotation, clone detection and key backup requirements (§6.1, §14.2). |
| 10 | Key pinning and user confirmation were missing. | Manifest and directory keys are pinned; a mismatch blocks federation; administrators confirm fingerprints; witnesses cover multiple instances (§6.4). |
| 11 | Exchange requests had no anonymous per-listing reference. | Signed peer-only listing lookup for opted-in listings, with a content hash (§6.3, §6.6.1). |
| 12 | Federated exchanges could be opened without an E2E-capable device. | Both parties must have an active post-libolm E2E device before the exchange can be accepted or messages opened (§6.6.1). |
| 13 | Consent, controller roles and deletion propagation were missing. | Explicit federation notice, remote policy link, consent records, data export/deletion matrix (§10). |
| 14 | Replay, SSRF, body limits and abuse controls were not concrete. | Signed request format, nonce/timestamp/idempotency, SSRF-safe fetcher and quotas (§6.7, §9). |
| 15 | The plan could not be tested end to end. | Two-instance harness, adversarial cases, database/log assertions and state-machine tests (§13). |
| 16 | Version negotiation and interoperability were absent. | Manifest protocol/version/features, unknown-field tolerance and deprecation rules (§6.1). |
| 17 | The operational impact on SQLite, backups and rollout was missing. | Instance identity in backups, outbox/backpressure, monitoring, kill switch and phased rollout (§12, §14). |
| 18 | Remote content could be rendered as HTML or remote images. | Plain text only, length limits, no HTML and no remote images in the federation UI (§9). |
| 19 | Defederation and exit behaviour were undefined. | Blocked instances are read-only, queues expire, data is minimized and the exit strategy is documented (§10.4). |
| 20 | Federated reviews/activity could create new privacy and harassment surfaces. | Reviews and public exchange activity are not federated in the first version (§6.6.11). |
| 21 | The plan built federated E2E on libolm, a deprecated C/C++ ratchet with a history of CVEs and no maintained upstream. | The migration is extracted to the separate [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md). This plan keeps it as an external prerequisite and gates federated DMs and exchanges on C2.6 and the audit blockers (§6.0, Phase 4). |

### 2.1 External federation audit response

An independent document review of this plan produced F-01–F-14. This plan
accepts them as design gates; none is a demonstrated vulnerability in running
code because none of this is implemented yet.

| ID | Severity | Finding | Required change | Section |
|---|---|---|---|---|
| F-01 | High | Request canonicalization and signing are not fully normative. | Specify exact method/path/query/body encoding, header set, separators, Unicode, hashing and signature format; add shared test vectors. | §6.7, Appendix C, §13 |
| F-02 | High | Replay/idempotency windows and restore behavior are underspecified. | Bind nonce/idempotency to instance, operation, recipient and body hash; durable nonces; define DB-restore and queue-expiry behavior; atomic insert. | §6.7, §11, §13 |
| F-03 | High | Witness independence, quorum and disagreement recovery are missing. | Define witness policy, independence, quorum per federation policy, disagreement handling and recovery. | §6.4, §10.4, §14 |
| F-04 | High | SSRF/DNS policy is not a single specified egress component. | Centralize all outbound federation traffic: all A/AAAA, effective socket address, IPv4-mapped IPv6, ports, redirects, timeouts, size and resolver behavior. | §6.7, §9 |
| F-05 | High | Identity key loss/compromise recovery is not defined. | Separate scheduled rotation, lost-key recovery and emergency compromise; require peer-admin re-verification; keep it separate from backup restore. | §6.1, §14 |
| F-06 | High | Exchange confirmation and incident/cancellation can conflict. | Separate commercial state, delivery confirmation and moderation; a valid confirmation is not undone retroactively; define auditable admin cancellation. | §6.6, §8 |
| F-07 | Medium | Conversation metadata can correlate actors despite sealed content. | Document the visibility matrix and consider opaque per-conversation ids; do not confuse content encryption with graph protection. | §6.5, §6.6.10, §10 |
| F-08 | Medium | Revoked-device behavior does not distinguish reasons and pending messages. | Define policies per revocation reason and what pending envelopes/sessions remain readable. | §6.5, §8 |
| F-09 | Medium | Remote identities are stored as text without referential guarantees. | Add transactional validation and explicit orphan handling for remote actors/listings/messages. | §7, §8 |
| F-10 | Medium | Outbox recovery after a restart/crash is not fully defined. | Define leases, reclaim of `sending` rows, idempotent retries and dead-letter handling. | §7, §8, Appendix B/F |
| F-11 | High | Distributed deletion is best-effort with no receipts or incomplete-deletion report. | Add deletion receipts, status, retries, expiry and an admin report of incomplete deletion. | §10.3, §14, §7 |
| F-12 | Medium | Interoperability contract is not formal enough. | Define required/optional fields, signed responses, error codes, unknown-field behavior, versioning and incompatibility policy. | §6.7, Appendix C |
| F-13 | High | Recovery/compromise test cases are missing. | Add tests for backup during exchange, identity-key loss, compromised instance, partial DB corruption, crash during confirmations, witness disagreement, deletion with pending messages, outbox restart and version compatibility. | §13 |
| F-14 | Low | Documentation phase numbering can confuse. | Keep §1.1 and the phase table as the single dependency source; avoid competing sequences. | §1.1, §12, Appendix K |

### 2.2 Federation security gates

| Gate | Requirements | Blocks |
|---|---|---|
| G-F1 | F-01 normative signature spec and shared vectors | Federated transport F2/F6 |
| G-F2 | F-02 durable replay/idempotency and restore policy | Federated transport F2/F6 |
| G-F3 | F-04 central egress/SSRF policy | Any outbound federation |
| G-F4 | F-05 identity recovery procedures | Instance key rotation/emergency recovery |
| G-F5 | F-03 witness policy and disagreement handling | Key transparency and DMs |
| G-F6 | F-06 exchange state dimensions and admin rules | Federated exchanges F8/F9 |
| G-F7 | F-09/F-10/F-11 referential validation, outbox recovery and deletion receipts | DMs/exchanges/deletion in production |
| G-F8 | F-12/F-13/F-14 contract, recovery tests and documentation | Production federation |

Catalogue federation may proceed with G-F1/G-F3 for its own fetch path and
signature verification. DMs and exchanges require their full gates and the
external vodozemac gate. F-07/F-08 must be documented before DMs; F-13 must be
closed before production.

## 3. Goals and non-goals

### 3.1 Goals

- Let an instance offer its public catalogue to explicitly trusted instances.
- Let users on different instances exchange end-to-end encrypted messages.
- Let users on different instances request, accept, complete and cancel a
  physical book exchange.
- Keep each instance authoritative over its own accounts, devices, listings and
  moderation decisions.
- Make key substitution, replay, downgrade and cross-conversation envelope
  movement detectable or impossible.
- Preserve the current privacy guarantees: no plaintext at rest, no private
  keys on servers, no personal data in the public catalogue.

### 3.2 Non-goals for the first version

- Global accounts or single sign-on across instances.
- A global user directory or federated follow graph.
- Anonymity from instances: each instance still sees its user's contacts and
  timing.
- Sealed sender, batching or delay that hides the social graph.
- Group messaging.
- Post-quantum protection.
- Federated reviews, public exchange activity or reputation.
- Moderation of encrypted content.
- Open federation by default.

## 4. Threat model

The model extends the v2 "hostile server" model to a network of mutually
distrustful instances.

### 4.1 Adversaries

- A malicious or compromised **remote instance**.
- A malicious or compromised **local instance**.
- A **network attacker** between instances.
- A **spammer** or abusive user with an account on an allowlisted instance.
- A **seized or compromised device**.
- A **malicious client build** served by an instance.

### 4.2 Guarantees

- Instances never store plaintext message bodies or private keys.
- Only the intended recipient devices can decrypt a message.
- A remote instance cannot forge a message from a device it does not control.
- A device key substitution is detectable through the signed key directory,
  pinning and the device safety number.
- A one-time key is handed out at most once, including across instances.
- A message cannot be moved to another conversation: the conversation id is
  sealed inside the ciphertext.
- Once both sides have post-libolm E2E devices, a cross-instance message cannot
  be downgraded to v1 or to an older ratchet version.
- Exchange completion requires both parties' signed confirmations.
- In an exchange, the owner identity is not revealed to the requester before
  acceptance. A direct-message contact naturally requires a known handle.

### 4.3 Residual risks

- Each instance sees the contact graph of its own users and the instance pair of
  federated messages.
- A remote instance can drop, delay or block messages; this appears as gaps.
- A compromised operator key can rewrite that instance's own directory; pinning,
  consistency proofs and external witnesses detect it, but do not make it
  impossible.
- A malicious client build or XSS can use the device key to decrypt the open
  thread, as in v2.
- libolm is deprecated, C/C++ and not memory-safe. The migration is planned
  separately ([`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md));
  federated DMs and exchanges stay disabled until it is complete. There is still
  no post-quantum protection after the migration; the federation layer does not
  change that limit.
- Encrypted content cannot be scanned by instances; abuse handling is based on
  contact, metadata, reports and blocking.
- Messages delivered to another instance are governed by that instance's
  retention and deletion policy.
- The owner instance coordinates its listing's exchange state and can delay or
  refuse an exchange; it cannot complete one without the requester's signed
  confirmation.
- The owner instance can hide or delay its own listings and key-directory
  snapshots; peers detect rollback or substitution only through pinning,
  consistency proofs and witnesses.

## 5. Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Scope | Catalogue, E2E direct messages and exchanges. | Requested functionality; exchanges are the physical counterpart of the catalogue. |
| Federation mode | Closed by default: instance allowlist, per-user and per-listing opt-in. | Minimizes unsolicited contact, abuse and accidental data exposure. |
| Discovery | No global user directory. Exact handle, invitation link or federated listing. | Avoids enumeration and stalking. |
| Handles | Opt-in, not derived from email, user-chosen or opaque. | Prevents leaking the email local part and limits linkability. |
| Protocol | Custom signed JSON over HTTPS; Ed25519 instance signatures; vodozemac E2E inside (v2-compatible or v3). | Reuses the project's crypto family; avoids ActivityPub's missing exchange/E2E semantics. |
| Messaging version | Post-libolm only between instances: v2-compatible vodozemac or v3, never v1. | v1 lacks device identity, forward secrecy and a trustworthy directory. |
| Key lookup | Signed server-to-server requests, proxied by the home instance; the client verifies all signatures and proofs. | Keeps user IPs away from the remote instance and avoids an open device directory. |
| Transparency | Signed catalogue and key-directory snapshots are mandatory; pinning and multi-instance witnesses. | Makes key substitution and rollback detectable. |
| Exchange authority | The owner instance is the canonical coordinator. | One ordered state machine is safer than bilateral consensus for a first version. |
| Owner identity (exchanges) | Hidden until acceptance; never in a decline. | Privacy by default; a DM contact already requires a known handle. |
| Pre-acceptance content | No free text; only predefined structured reasons. | Prevents unsolicited encrypted content and key enumeration. |
| Completion | Bilateral, signed confirmations. | Mirrors the local flow; prevents one-sided closure. |
| Received copy | Local provenance record; never a public available listing. | Preserves the requester's shelf without re-publishing the remote owner. |
| Reviews/activity | Not federated. | Avoids new harassment and linkability surfaces. |
| Moderation | Contact, behaviour, instances, blocks and reports; no ciphertext scanning. | Honest about what can be enforced. |
| Crypto base | The libolm to vodozemac migration is a separate prerequisite ([`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)); federated DMs and exchanges stay disabled until it is complete and audited. | libolm is deprecated, not memory-safe and has had CVEs; federating on it would multiply the lifetime of the deprecated protocol. |
| Audit | External security review of the vodozemac migration (separate plan) and of the federation layer before DMs and exchanges are enabled in production. | Both changes touch the trust boundary; audit them with separate scopes and a combined go/no-go gate. |

## 6. Architecture

### 6.0 Cryptographic prerequisite (external)

The migration from deprecated libolm to maintained vodozemac is planned
separately in [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).
It is a prerequisite for federated DMs and exchanges, not for catalogue,
instance identity or signed transport.

- Catalogue, identity and transport may proceed in parallel.
- Phases 5 (DMs) and 6 (exchanges) stay disabled until C2.6 is approved, all
  critical audit findings are closed and high findings are fixed or formally
  accepted.
- The external plan decides whether the wire format stays v2-compatible or needs
  v3. If v3 is required, this plan's v3 rules in Appendix C.10 apply.
- No federated session may use libolm. Old libolm history is receive-only during
  the external transition.
- The federation implementation must not duplicate the migration; it references
  the external plan.

### 6.1 Instance identity

Every installation has a stable identity:

- `instanceId`: a random UUID generated at install, independent of the domain.
- A dedicated Ed25519 federation key, stored outside the repository and
  included in encrypted backups.
- A signed manifest at `GET /.well-known/wanderbibliothek`.

Manifest fields:

```json
{
  "protocol": "wanderbibliothek-federation-v1",
  "protocolVersion": 1,
  "minProtocol": 1,
  "instanceId": "0f6e…",
  "name": "Wanderbibliothek",
  "baseUrl": "https://wanderbibliothek.org",
  "federationPublicKey": "…SPKI base64…",
  "federationKeyFingerprint": "sha256:…",
  "signatures": [
    { "keyFingerprint": "sha256:…", "signature": "…" }
  ],
  "transparencyKeyFingerprint": "sha256:…",
  "policyUrl": "https://…/normas",
  "abuseContact": "…",
  "clientVersion": "1.2.4",
  "features": ["catalog-v1", "keys-v1", "dm-v1", "exchange-v1"],
  "endpoints": {
    "keys": "/api/federation/v1/keys",
    "claim": "/api/federation/v1/claim",
    "deliver": "/api/federation/v1/deliver",
    "catalog": "/api/transparency",
    "exchanges": "/api/federation/v1/exchanges"
  }
}
```

Rules:

- The manifest is signed by the federation key.
- An administrator adds an instance by URL, fetches the manifest, sees the
  fingerprint and confirms it. First contact is trust-on-first-use with an
  explicit human step.
- A changed federation key or transparency key pauses federation with that
  instance until an administrator confirms the rotation.
- The federation key is separate from the transparency signing key and from any
  user or TOTP key.
- There is no public instance directory in the first version. An administrator
  adds each peer manually by URL.
- Federation is mutual in practice: the receiving instance must have the sender
  instance on its allowlist. A one-sided allowlist is not enough.
- Federation is disabled until the key and `instanceId` exist. The feature flag
  `FEDERATION_ENABLED` defaults to `0`.
- A clone of an instance must generate a new `instanceId` and a new federation
  key. Cloning the identity is treated as impersonation. The bootstrap/install
  path must detect a copied `instance_identity` and refuse to run federation
  until the operator explicitly creates a new identity.
- Domain changes are allowed if the manifest remains signed by the same key and
  `instanceId`; handles change and peers are notified. The cryptographic actor
  identity does not change.

**Version negotiation.** The manifest declares `protocol`, a monotonic
`protocolVersion`, a `minProtocol`, `clientVersion` and a list of `features`.
Peers reject an unknown major protocol, ignore unknown features and ignore
unknown JSON fields. Removing or changing a feature requires a new protocol
version and a documented deprecation window.

**Key rotation.** A new federation key is published in a manifest carrying two
signatures: one from the old key and one from the new key. Peers keep the old
key as verify-only during a grace period, mark the instance as "rotation
pending" until an administrator confirms the new fingerprint, and witness the
new root. An unannounced key change is treated as an impersonation attempt.

**Identity recovery (F-05).** Rotation assumes the old key can still sign. That
is not always true. Define three separate procedures:

1. **Scheduled rotation.** Old key available: dual-signed manifest, grace
   period, explicit peer confirmation.
2. **Lost key, no compromise.** The old key cannot sign. Publish a new manifest
   signed by the new key, mark the instance `recovery-pending`, and require
   out-of-band re-verification by the administrators of every allowlisted peer.
   Do not auto-accept a new key; do not reuse the old key's fingerprint.
3. **Emergency compromise.** Assume the attacker can sign. Peers must be able to
   quarantine the instance, stop federation, reject new snapshots and require a
   fresh identity/key confirmation out of band. If the transparency key is also
   compromised, rotate it and restart witness anchors; treat old snapshots as
   untrusted until re-anchored.

Identity recovery is separate from backup restore. Restoring an old key or an
old manifest after a rotation must not silently reactivate the old identity; it
requires the same explicit re-verification. The operator runbook must record
which procedure was used and when.

### 6.2 Handles and actor identity

- A user gets a federated handle only after opting in.
- The handle is not derived from the email address. It is chosen by the user or
  generated as an opaque pseudonym.
- Handles are unique per instance and validated against reserved route names.
- `@handle@host` is the visible address. The canonical actor identity is
  `wbfed1:<instanceId>:<userId>`.
- Retired handles remain as aliases for a grace period.
- Reusing a handle produces a different canonical actor; remote clients must
  re-verify the safety number.
- `GET /.well-known/webfinger?resource=acct:handle@host` resolves the actor.
- The local proxy resolves a remote handle only when the target instance is on
  the allowlist; otherwise it returns a generic error. This prevents the
  instance from becoming an open WebFinger/SSRF proxy.
- The actor document exposes only public fields allowed by the user's profile
  and city privacy settings.

### 6.3 Catalogue federation

The public catalogue is already signed and contains no personal data. The first
federation layer reuses it.

1. Fetch the remote manifest and pin its federation and transparency keys.
2. Fetch the latest transparency snapshot and its NDJSON payload.
3. Verify the signature, `payloadHash`, Merkle root and chain to the previous
   root.
4. Map remote works to local works by strong identifiers (ISBN, GND, Wikidata,
   Open Library). Fall back to the existing title/author work key with lower
   confidence; do not auto-merge ambiguous cases.
5. Store remote works in `federated_works`, not in local `books` or `listings`.
6. Show remote works with an origin badge, the last successful sync and a link
   to the origin instance. If an instance stops responding, mark its works as
   stale rather than deleting them immediately.
7. Never hotlink remote covers; use a placeholder or the remote page.

For exchange requests, the public work snapshot is not enough: it does not
identify individual copies. The requester instance asks the owner instance for
the anonymous, opted-in listings of a work:

```text
POST /api/federation/v1/works/:workId/listings
```

Signed by the requester instance. Response:

```json
[
  {
    "listingId": "lst_…",
    "city": "Stuttgart",
    "condition": "Buen estado",
    "tags": ["…"],
    "updatedAt": "…",
    "contentHash": "…"
  }
]
```

Only listings with `federated_requests = 1` and an available status are
returned. The owner identity is not included. The response is signed by the
owner instance and verified by the requester instance before it is shown or
used in a request. `contentHash` is
`sha256(stableJson({ listingId, city, condition, tags, updatedAt }))`; the owner
instance recomputes it before accepting a request and rejects a mismatch.

**Semantic poisoning.** A valid signature proves origin and integrity, not that
the bibliographic metadata is correct. Remote metadata must carry visible
provenance and be treated as untrusted for merge purposes. Strong identifiers
(ISBN, GND, Wikidata, Open Library) take precedence; ambiguous title/author
matches are not auto-merged; local metadata reports and moderation can correct
or hide a remote record without altering the source. The UI must not present
remote metadata as locally verified.

### 6.4 Key distribution and transparency

Each instance remains authoritative for its own users' devices.

New signed peer endpoints:

- `POST /api/federation/v1/keys`: returns the actor's active devices and the
  signed key-directory snapshot with inclusion proofs.
- `POST /api/federation/v1/keys/:deviceId/proof`: a per-device inclusion proof.
- `POST /api/federation/v1/claim`: claims a one-time key for a target device.

Authorization:

- Key lookup and claims are allowed only when there is an accepted contact or an
  accepted exchange between the two users.
- The requesting instance signs the request; the target instance verifies the
  signature, the allowlist and the relationship.
- Quotas apply per requesting instance, per actor and per target device.
- There is no public device directory and no open enumeration.

The client verifies, before opening any session:

- the remote manifest and its pinned federation key;
- the signed directory snapshot and the inclusion proof;
- the device bundle signature;
- the one-time-key signature;
- that the snapshot is not older than the last one this device used;
- the consistency proof when the root changes.

The local instance may cache and proxy these responses, but it is never the
trust anchor. A client that cannot verify the chain blocks the session and says
so.

The device safety number must include the two `instanceId` values, the canonical
actor ids, the device keys and, preferably, the federation key fingerprints.
This makes a key substitution visible when users compare the number.

**Witness policy (F-03).** A signature proves the operator signed a root, not
that the root is complete or current. Each instance defines a witness policy per
peer:

- minimum one witness operated by a different operator, with different keys and
  hosting from the instance being watched;
- optional quorum for high-assurance peers, configured in the allowlist;
- witnesses pin the operator key and roots from the first snapshot; a key change
  requires explicit re-anchoring;
- a witness that stops publishing has a grace window; after it, the peer is
  marked stale and new key-directory proofs are not accepted without operator
  confirmation;
- disagreement between witnesses pauses new sessions with that peer and raises
  an admin alert; it is not resolved by choosing the newest date;
- recovery after history corruption or a restore starts a new anchor and tells
  the user that continuity is broken; it is never silent.

Witness roots are copied outside the instance; an artifact held only by the
same operator is not independent evidence.

### 6.5 Federated E2E messaging

If the vodozemac migration is wire-compatible, the existing v2 envelope format
is unchanged. If it is not, the project introduces v3; the federation layer then
transports v3 envelopes with a v2 read-only history. In both cases the federation
layer adds an outer transport wrapper.

#### 6.5.1 Contact establishment

- A user's federated DM policy is `nobody` (default), `allowlisted` or
  `accepted contacts`.
- A contact request is signed by the requester instance and carries only the
  handle, public profile fields, instance and a predefined reason category. No
  free text is allowed.
- The requester already knows the target handle; a contact request is a
  permission to message, not an identity reveal. The target sees the
  requester's handle and public profile. No additional private profile fields
  are exposed.
- The target user accepts or declines locally. Acceptance is a signed event.
  Contacts are stored on both instances.
- Before acceptance there is no device lookup, no key claim and no message.
- Requests are rate-limited, expire and obey instance allowlists and blocks.
- An accepted exchange also opens a contact for its thread; no separate contact
  request is needed.

#### 6.5.2 Message flow

1. Alice on A opens a contact with Bob on B. The contact must be accepted, or
   an exchange must have been accepted.
2. A fetches Bob's device list and proofs from B through a signed peer request.
3. A verifies signatures and pins Bob's device pairs.
4. A claims one one-time key per Bob device through a signed peer request.
5. The client verifies each one-time key and opens an E2E session with the
   post-libolm implementation.
6. The client encrypts one envelope per Bob device with conversation
   `dm:fed:<sha256(canonical actor pair)>` or `request:fed:<exchangeId>`.
7. A stores the message and the outbound envelopes, and queues a signed delivery
   to B.
8. B verifies the instance signature, relationship, envelope coverage, size and
   idempotency, stores the message and envelopes, and returns a signed ACK.
9. Bob's client fetches the thread from B, verifies Alice's device against A's
   signed directory and decrypts.
10. Replies follow the same path in the opposite direction.

Rules:

- Contact requests follow the same pre-acceptance rule as exchanges: no free
  text. They carry only the handle, instance, public profile fields and a
  predefined reason category.
- No v1 fallback between instances.
- A recipient without an active post-libolm E2E device cannot receive federated
  messages; the sender sees a clear `NO_DEVICE` error.
- The sender instance validates that the sender device is active and belongs to
  the sender before storing or enqueueing anything.
- The sender instance stores its own message metadata and the recipient
  envelopes until delivery/ACK; the sender's own history remains local plaintext
  on the sending device, as in v2 today.
- The recipient instance enforces that envelopes cover all its active devices of
  the recipient user. A device added between lookup and delivery causes
  `409 FALTAN_SOBRES` and a retry.
- Delivery is idempotent by `(senderInstanceId, messageId)` and retried with
  exponential backoff.
- Email and push notifications are generic; remote handles and message content
  are never sent to providers.

#### 6.5.3 Metadata visibility (F-07)

The conversation id (`dm:fed:<hash>` or `request:fed:<id>`) is sealed inside the
ciphertext for integrity, but it also appears in the transport and in the
database. Both instances can correlate the pair, timing, message volume and
device ids; a hash of identifiable actor ids is **not** anonymity. Document this
in the privacy notice and the visibility matrix. Do not claim that E2EE hides
the social graph. Opaque per-conversation ids can be added later, but they do not
remove the instance-level timing and pair metadata.

#### 6.5.4 Revoked devices (F-08)

The v2 rule (no new sessions, existing sessions may open pending messages) is
the default, but the reason matters:

| Reason | New sessions | Pending messages | Extra action |
|---|---|---|---|
| Voluntary removal | No | Existing sessions may open | Security notice |
| Lost device | No | Existing sessions may open if the device still has them | Owner can revoke from another device |
| Stolen/compromised | No | Do not assume readable; prefer dropping new envelopes | Security notice, password change, review devices |
| Account deletion | No | Removed with the account/retention | Tombstones in key directory |

A revoked device never receives a new pre-key session. The recipient instance
stops serving its envelopes when it learns of a compromise revocation; the
sender prunes it on the next directory check. Old plaintext already on the
device cannot be erased remotely.

### 6.6 Exchange federation

#### 6.6.1 Preconditions and listing opt-in

- The requester and owner must both have federation enabled.
- The owner must enable federated exchange requests on the specific listing:
  `listings.federated_requests = 1`, default `0`.
- Both parties must have an active post-libolm E2E device before an exchange can
  be accepted or messages opened.
- The requester must have a federated handle. The owner must choose and enable
  one before accepting; the UI prompts for it when needed.
- The requester must accept the federation notice and the remote instance
  policy before sending the request.

#### 6.6.2 Anonymous listing discovery and request

The requester's instance fetches the anonymous listing references of the remote
work (§6.3). The requester selects one.

The requester's instance sends a signed `exchange.requested` event to the owner
instance:

```json
{
  "protocol": "wanderbibliothek-federation-v1",
  "type": "exchange.requested",
  "eventId": "evt_…",
  "requester": {
    "instanceId": "…",
    "userId": "usr_…",
    "handle": "ana@a.example"
  },
  "listing": {
    "remoteListingId": "lst_…",
    "contentHash": "…"
  },
  "work": {
    "remoteWorkId": "wrk_…",
    "workKey": "ol:…"
  },
  "createdAt": "…",
  "expiresAt": "…"
}
```

No free-text payload is allowed before acceptance. The owner instance validates:

- signature, allowlist, requester federation settings and quotas;
- listing exists, is available, has `federated_requests = 1` and the hash
  matches;
- the owner's user accepts federated exchange requests;
- neither party is blocked.

The owner instance creates the canonical exchange in `pending` with `version = 1`,
notifies the owner and returns a signed ACK with the canonical exchange id to the
requester instance. The owner sees the requester's handle and public profile,
the listing and the date. The requester does not see the owner's handle yet.

#### 6.6.3 State machine and commands

States:

- `pending`
- `accepted`
- `declined`
- `cancelled`
- `completed`
- `expired`

`incident_open` is a boolean flag, not a state: it freezes the transitions of an
`accepted` exchange until local moderation resolves the incident.

Transitions mirror `src/lib/request-flow.ts`:

| From | To | Who |
|---|---|---|
| `pending` | `accepted` | owner |
| `pending` | `declined` | owner |
| `pending` | `cancelled` | requester |
| `pending` | `expired` | owner instance maintenance |
| `accepted` | `completed` | both confirmations required |
| `accepted` | `cancelled` | either, if neither has confirmed |
| `accepted` | `expired` | owner instance maintenance after the window |
| `accepted` (incident flag set) | `accepted` (flag cleared) | local moderation resolution |
| `accepted` (incident flag set) | `cancelled` | coordinator after an unresolved incident window |

Rules:

- The owner instance is the canonical coordinator.
- Every command carries `expectedVersion` and an idempotency key.
- Every state event carries `version`, `previousEventHash` and a signature.
- Stale, reordered or duplicate commands are rejected or ignored.
- Once one party confirms delivery, cancellation/decline is refused.
- On acceptance, the listing is reserved and other pending requests for the
  same listing are expired.
- A negative state must not include the owner's actor.

#### 6.6.4 Acceptance and owner identity reveal

When the owner accepts:

1. The owner instance verifies the current state/version and that the listing is
   still available.
2. In one transaction it:
   - reserves the listing;
   - increments the exchange version;
   - expires the other pending requests for the listing;
   - stores the accepted state;
   - emits `exchange.state` with `state = "accepted"`.
3. The accepted event includes the owner's public actor: handle, display name,
   profile URL and the instance policy URL. It excludes email and private
   fields.
4. The requester instance verifies the event signature, state/version and that
   the owner actor belongs to the owner instance.
5. The requester instance creates the remote owner actor and enables the E2E
   thread.
6. A `declined` event excludes the owner actor; the requester only sees a
   generic decline reason.

#### 6.6.5 Bilateral completion

Completion mirrors the local flow:

- Each party can confirm the delivery from its own instance.
- The owner confirmation is recorded locally.
- The requester confirmation is a signed command to the owner instance.
- The owner instance completes only when both confirmations exist and neither
  was superseded.
- The completed event carries hashes of both signed confirmations.
- The requester instance verifies that its own confirmation hash is present; it
  refuses a completed state that claims to include it without the signed
  command.
- On completion the owner instance marks the listing `given`; the requester
  instance creates a local received copy.
- Confirmation is irreversible: after a confirmation, cancel/decline is
  refused.

#### 6.6.6 Received copy and provenance

The requester instance creates a local received copy that mirrors
`createReceivedCopy()` without inventing a local exchange:

- a local `books` row, reusing an existing work by strong identifier when
  possible; otherwise create it from the signed remote catalogue metadata and
  mark `books.source_instance_id` and `books.source_remote_id`;
- a local `listings` row owned by the requester with `status = 'paused'`,
  `from_federation_exchange_id` set and never available publicly;
- a `federation_received_copies` row with `book_id`, `listing_id`,
  `remote_exchange_id`, `remote_instance_id`, `remote_work_id`,
  `remote_listing_id`, `received_at` and `provenance_hash`;
- the provenance hash binds the metadata actually used to the signed remote
  snapshot.

If the work already exists locally by identifier, the copy links to it. If not,
the instance creates the local record with federated provenance. It is never
published as an available copy and does not alter the remote owner's data.

#### 6.6.7 Message thread

- Messages are allowed only after `accepted`.
- The conversation id is `request:fed:<exchangeId>` sealed inside the E2E
  ciphertext.
- The same transport as DMs is used, with `kind = "request"`.
- The recipient instance rejects messages for a non-accepted or closed exchange.
- Messages close when the exchange reaches a terminal state; the thread remains
  readable according to retention.
- No free text, address, email or phone number is included in exchange events.

#### 6.6.8 Incidents, moderation and defederation

- Either party can open an incident. It sets `incident_open` and freezes
  completion and cancellation, mirroring the local incident rule.
- Incident details stay on the instance that opens the report. The other
  instance receives only the fact that the exchange is frozen.
- Local moderation can resolve its own report and emit `incident-resolved`.
  The coordinator records the resolution and the exchange returns to
  `accepted`, or it is cancelled by the coordinator if the report concludes that
  the exchange cannot continue.
- If an incident remains unresolved beyond the configured window, the
  coordinator may cancel the exchange with an `incident-unresolved` reason after
  recording the local moderation decision. This prevents a permanent deadlock.
- No cross-instance arbitration is automatic. The abuse contacts are published
  in the manifests.
- If an instance is blocked, new exchanges and deliveries to it stop; pending
  exchanges are cancelled and existing threads become read-only. Data handling
  follows the retention policy.

#### 6.6.9 State dimensions and consistency (F-06)

Do not collapse three different dimensions into one status:

| Dimension | Values | Owner |
|---|---|---|
| Commercial state | pending, accepted, cancelled, declined, completed, expired | Owner coordinator |
| Delivery confirmation | none, owner-confirmed, requester-confirmed, both | Each participant, recorded by coordinator |
| Moderation | none, incident-open, incident-resolved, admin-cancelled | Local moderation, recorded |

Rules:

- A valid confirmation is **irreversible**. An incident opened afterwards does
  not erase it. It can block a missing confirmation, but it cannot turn a
  confirmed delivery back into “not delivered” without an explicit, audited
  administrative decision.
- Administrative cancellation after a confirmation is a **moderation action**,
  not a normal participant transition. It requires a moderator, a signed event,
  an audit record and a stated reason. The listing and any received copy are
  reconciled explicitly; the UI shows the dispute.
- A reservation is released only if no confirmation exists. If both
  confirmations exist, the listing is `given`; if only one exists, the exchange
  stays accepted/incident and the listing stays reserved until moderation or
  expiry.
- Account deletion during an exchange cancels pending/accepted exchanges with no
  confirmation and freezes one with a confirmation for moderation/retention;
  completed history stays per policy.
- If the requester instance misses events, it pulls the canonical state; version
  gaps freeze local transitions until reconciled.
- The owner instance is a single availability point for its listing. If it is
  down, acceptance/completion pauses; expiry is applied when it returns; the
  requester can report or cancel when reachable.

Atomic operations (one transaction per step):

- accept + reserve + expire other pending requests + event;
- each confirmation update + event;
- completion + listing `given` + received copy + event;
- cancel/decline + release reservation + event;
- incident open/resolve + moderation record + event.

#### 6.6.10 Visibility matrix

| Data | Requester instance | Owner instance | Requester user | Owner user | Public |
|---|---|---|---|---|---|
| Work metadata | yes | yes | yes | yes | yes (signed catalogue) |
| Anonymous listing (city, condition, hash) | yes | yes | yes | yes | no |
| Requester handle | yes | yes | yes | yes | no |
| Owner handle | only after acceptance | yes | only after acceptance | yes | no |
| Requester email | no | no | yes | no | no |
| Owner email | no | no | no | yes | no |
| Message ciphertext | yes | yes | yes | yes | no |
| Message plaintext | no | no | sender device cache | recipient device cache | no |
| Exchange state | yes | yes | yes | yes | no |
| Incident details | reporter instance | no | reporter | no | no |
| Reviews | no | no | local only | local only | no |

#### 6.6.11 Not federated

- Public exchange activity.
- Reviews.
- Follow graphs.
- Follower-only or private profile fields.
- Email addresses, phone numbers, physical addresses or handover codes.

### 6.7 Transport and signed requests

#### 6.7.1 Normative signature (F-01)

Every server-to-server request is signed over exactly:

```text
WANDERBIBLIOTHEK-FEDERATION-V1 REQUEST
<METHOD>
<request-target>
<sha256(raw body) as lowercase hex>
<timestamp>
<nonce>
<instanceId>
<idempotency-key-or-empty>
```

`request-target` is the exact path plus `?query` as sent, with percent-encoding
preserved: no decoding, re-encoding, dot-segment removal or default-port
normalization. The receiver signs the URL it parsed from the request; a proxy
that normalizes the URL makes the signature fail closed. The body is the exact
UTF-8 byte sequence; JSON is serialized once, canonically (sorted keys, no
insignificant whitespace), hashed and sent as those bytes. Timestamp is ISO-8601
UTC; nonce is 32 random bytes in base64url; the signature is Ed25519 over the
UTF-8 canonical string, base64. Signature version is the domain string above;
any change to the format needs a new version.

Headers:

```text
X-WB-Instance
X-WB-Key-Fingerprint
X-WB-Timestamp
X-WB-Nonce
X-WB-Signature
Idempotency-Key
Content-Type: application/json
```

The signed `Idempotency-Key` header is required on mutations; an empty value is
used only for reads. Publish a shared test-vector corpus with fixed test keys
(never production keys), canonical requests, bodies and expected signatures.
Two implementations that use Ed25519 but canonicalize differently are not
interoperable.

#### 6.7.2 Replay and idempotency (F-02)

- Insert `(instance_id, nonce)` atomically after signature verification; the
  primary key is the uniqueness guarantee.
- Persist nonces and the idempotency store in SQLite, not in memory. Nonce TTL
  is 10 minutes. After restoring an older database, set
  `federation_instances.nonce_epoch = now` and reject requests with a timestamp
  earlier than the epoch until peers retry. This is the documented restore
  behavior and must be tested.
- Bind an idempotency key to `(instance, operation, recipient, request hash)`.
  Same key with a different hash is `409`; never reuse a response for a
  different payload.
- Two concurrent requests with the same nonce/key: one wins, the other gets
  `409`.
- Outbox rows are signed at send time. If a row is too old for the timestamp
  window, re-sign it with a fresh timestamp/nonce; if it is beyond retention,
  fail it and surface the error.

#### 6.7.3 Central egress and SSRF (F-04)

All outbound federation traffic goes through one egress component; endpoints
must not implement their own fetch. The component:

- accepts only `https:` and the configured port (443 by default);
- rejects userinfo, fragments and non-absolute URLs;
- resolves all A and AAAA records and rejects if any is loopback, private,
  link-local, multicast, unspecified, documentation, CGNAT or metadata;
- rejects IPv4-mapped IPv6 reserved forms;
- connects to the validated address (custom DNS lookup/socket pin) instead of
  re-resolving, preventing DNS rebinding;
- verifies the effective peer address, not only the DNS answer;
- disables redirects and compressed bodies (or enforces a decompressed limit);
- enforces timeout, maximum response size and content type;
- treats the response as untrusted plain text.

A compromised or misconfigured resolver must not turn the instance into an
internal-network proxy.

#### 6.7.4 Interoperability contract (F-12)

- Define required and optional fields per request/response; unknown fields are
  ignored, unknown major versions are rejected.
- Responses that carry state are signed with the same scheme and a response
  domain string.
- Errors use stable codes and generic messages; no user/listing enumeration.
- Version negotiation uses the manifest `protocol`, `protocolVersion`,
  `minProtocol` and `features`.
- Removing a field or changing semantics requires a new version and a
  deprecation window. Compatibility is tested with fixtures, not assumptions.

#### 6.7.5 Limits and errors

- Clock skew: ±5 minutes; nonce TTL: 10 minutes; idempotency: 7 days.
- Strict body-size, JSON-depth and envelope-count limits; per-endpoint quotas.
- Allowlist checks before any database write.
- Generic errors that do not reveal whether a user, listing or exchange exists.

## 7. Data model

A new schema migration (for example, v86) adds the following. Existing local
message tables are not rewritten.

### 7.1 Instance identity and trust

- `instance_identity`: single row with `instance_id`, `created_at`, federation
  public key, key fingerprints.
- `federation_instances`: `id`, `base_url`, `instance_id`, `name`,
  `federation_public_key`, `key_fingerprint`, `transparency_key_fingerprint`,
  `status` (`pending|allowed|blocked`), `policy_url`, `abuse_contact`,
  `protocol_version`, `last_seen_at`, `last_key_snapshot_id`,
  `nonce_epoch`, `last_restore_at`, `key_recovery_state`, `created_at`.
- `federation_nonces`: `instance_id`, `nonce`, `seen_at`; primary key
  `(instance_id, nonce)`, index and expiry. Restore sets `nonce_epoch`.
- `federation_idempotency`: `instance_id`, `idempotency_key`, `operation`,
  `request_hash`, `response_status`, `response_body`, `created_at`; unique
  `(instance_id, idempotency_key)`. This is the durable idempotency store.
- `federation_outbox`: `id`, `instance_id`, `kind`, `payload`,
  `idempotency_key`, `status`, `attempts`, `next_attempt_at`, `locked_until`,
  `locked_by`, `last_error`, `created_at`. Expired leases are reclaimed.
- `federation_events`: idempotent signed events that are not exchange state,
  such as `message.deleted` and `actor.deleted`: `instance_id`, `event_id`,
  `type`, `payload`, `signature`, `received_at`; unique
  `(instance_id, event_id)`.
- `federation_deletion_receipts`: `instance_id`, `actor_id`, `event_id`,
  `status` (`pending|accepted|applied|incomplete`), `attempts`, `last_error`,
  `received_at`, `confirmed_at`; unique `(instance_id, event_id)`. It supports
  retries and the incomplete-deletion report (F-11).

### 7.2 Catalogue

- `federated_works`: `instance_id`, `remote_id`, `work_key`, `title`, `author`,
  `identifiers_json`, `cities_json`, `content_hash`, `updated_at`,
  `tombstoned`, `last_fetched_at`.
- `federation_cursors`: `instance_id`, `last_snapshot_id`, `last_root`,
  `last_sync_at`.

### 7.3 Actors and contacts

- `remote_actors`: `id`, `instance_id`, `remote_user_id`, `handle`,
  `display_name`, `profile_url`, `status` (`pending|active|blocked`),
  `key_snapshot_id`, `last_fetched_at`.
- `federation_contacts`: `local_user_id`, `remote_actor_id`, `status`,
  `created_at`, `accepted_at`.
- `user_handles`: `handle`, `user_id`, `created_at`, `retired_at`.
- `federation_user_settings`: `user_id`, `allow_federated_dms`,
  `allow_federated_exchanges`, `federated_handle_enabled`, `created_at`.

Remote identifiers (`remote_user_id`, `remote_listing_id`, `remote_thread_id`)
are not foreign keys to local tables. Every handler must validate that the
referenced remote actor/listing/thread belongs to the stated instance and to the
authenticated relationship. If a remote actor disappears, mark it orphaned and
do not silently reassign its messages or exchanges to another actor (F-09).
`remote_actor_id` is a local FK where possible; textual remote ids receive
application-level validation in the same transaction.

### 7.4 Key cache

- `federation_key_snapshots`: `instance_id`, `snapshot_id`, `created_at`,
  `item_count`, `merkle_root`, `payload_hash`, `previous_root`, `signature`,
  `public_key`, `fetched_at`.

### 7.5 Exchanges

- `listings.federated_requests` (`INTEGER NOT NULL DEFAULT 0`).
- `listings.from_federation_exchange_id` (nullable, unique where not null).
- `books.source_instance_id` and `books.source_remote_id` (nullable) for works
  first seen through federation.
- `federation_exchanges`: `id`, `canonical_exchange_id`, `request_id`,
  `requester_instance_id`, `version`, `state`, `local_role`, `local_user_id`,
  `remote_actor_id`, `local_listing_id`, `remote_listing_id`, `work_key`,
  `listing_hash`, `owner_confirmed_at`, `requester_confirmed_at`,
  `incident_open`, `moderation_state` (`none|incident-open|incident-resolved|
  admin-cancelled`), `moderation_audit_id`, `expires_at`, `last_event_hash`,
  `created_at`, `updated_at`. The owner instance mints
  `canonical_exchange_id`; the requester instance stores its own `request_id`
  until the canonical id arrives. Unique `(requester_instance_id, request_id)`
  and unique `(requester_instance_id, canonical_exchange_id)`.
- `federation_exchange_events`: `exchange_id`, `event_id`, `type`, `version`,
  `previous_event_hash`, `payload`, `instance_id`, `signature`, `received_at`;
  unique `(exchange_id, event_id)`.
- `federation_received_copies`: `local_user_id`, `remote_exchange_id`,
  `remote_instance_id`, `book_id`, `listing_id`, `remote_work_id`,
  `remote_listing_id`, `created_at`, `provenance_hash`; unique
  `(local_user_id, remote_exchange_id)`.

### 7.6 Federated messaging

- `federation_dm_threads`: `id`, `local_user_id`, `remote_actor_id`,
  `kind` (`dm|request`), `exchange_id`, `conversation`, `remote_thread_id`,
  `status`, `created_at`, `last_message_at`, `last_read_at` (local unread
  counter; no read receipt is sent to the remote instance in the first version).
- `federation_dm_messages`: `id`, `thread_id`, `direction`,
  `remote_message_id`, `sender_instance_id`, `sender_user_id`,
  `sender_device_id`, `created_at`, `received_at`, `delivered_at`, `status`,
  `deleted_at`.
- `federation_dm_envelopes`: `message_id`, `recipient_device_id`, `protocol`,
  `type`, `body`.

`conversation` is stored and transported outside the ciphertext even though it is
also sealed inside it. It is metadata visible to both instances and must be
documented as such; a hash of actor ids is not an anonymity mechanism (F-07).

Indexes:

- unique `(instance_id, remote_user_id)` on `remote_actors`;
- unique `(instance_id, remote_message_id)` on `federation_dm_messages`;
- unique `(exchange_id, event_id)` on `federation_exchange_events`;
- outbox by `(status, next_attempt_at)`;
- messages by `(thread_id, created_at)`;
- envelopes by `(message_id, recipient_device_id)`;
- nonces by `(instance_id, nonce)` and `seen_at`;
- idempotency by `(instance_id, idempotency_key)`;
- deletion receipts by `(instance_id, status, created_at)`;
- orphan remote actors by `(instance_id, status)`.

No table stores plaintext message bodies, private keys or remote passwords.

## 8. API surface

### 8.1 Public discovery

- `GET /.well-known/wanderbibliothek`
- `GET /.well-known/webfinger?resource=acct:handle@host`
- `GET /api/federation/v1/actors/:userId`
- `GET /api/federation/v1/version`

### 8.2 Signed instance-to-instance endpoints

- `POST /api/federation/v1/works/:workId/listings`
- `POST /api/federation/v1/keys`
- `POST /api/federation/v1/keys/:deviceId/proof`
- `POST /api/federation/v1/claim`
- `POST /api/federation/v1/contact-request`
- `POST /api/federation/v1/contact-response`
- `POST /api/federation/v1/exchanges/request`
- `GET /api/federation/v1/exchanges/:id` (canonical state pull)
- `POST /api/federation/v1/exchanges/:id/command`
- `POST /api/federation/v1/exchanges/:id/state`
- `POST /api/federation/v1/deliver` (`kind = "dm" | "request"`)
- `POST /api/federation/v1/events` for incident resolution,
  `message.deleted`, `actor.deleted`, `deletion.receipt` and future events
- `GET /api/federation/v1/exchanges/:id` (canonical state pull)

All of them use the signed-request format, allowlist, per-endpoint quotas and
idempotency described in §6.7. Verifying the instance signature does **not**
authorize the operation: each handler also checks the actor, the relationship and
the target resource in the same transaction (F-12).

### 8.3 Local user APIs

- `GET/POST /api/account/federation/settings`
- `GET /api/account/federation/resolve?handle=…`
- `GET /api/account/federation/peers/:actorKey/keys`
- `GET /api/account/federation/peers/:actorKey/keys/:deviceId/proof`
- `POST /api/account/federation/peers/:actorKey/claim`
- `GET/POST /api/account/federation/contacts`
- `POST /api/account/federation/contacts/:id/accept|decline|block`
- `GET/POST /api/federation/exchanges`
- `POST /api/federation/exchanges/:id/accept|decline|cancel|confirm-complete|incident`
- `GET /api/federation/exchanges/:id`

### 8.4 Administration

- `GET/POST/DELETE /api/admin/federation/instances`
- `POST /api/admin/federation/instances/:id/confirm-key`
- `POST /api/admin/federation/instances/:id/block`
- `POST /api/admin/federation/instances/:id/sync`
- `GET /api/admin/federation/outbox`
- `GET /api/admin/federation/queue`
- `GET /api/admin/federation/exchanges`
- `GET /api/admin/federation/deletions` (incomplete-deletion report, F-11)
- `POST /api/admin/federation/instances/:id/recovery` (scheduled, lost-key,
  emergency procedures, F-05)

### 8.5 Wrapper

Create a dedicated `federationRoute()` that:

- does not use browser session cookies;
- verifies the instance signature before reading business data;
- applies timestamp, nonce and idempotency checks;
- validates the body with Zod;
- applies per-instance and per-endpoint quotas;
- writes an audit record without secrets;
- returns generic errors;
- enforces a maximum body/depth/envelope count per endpoint;
- rejects unknown major protocols and ignores unknown fields.

Do not reuse `route()` with `auth: "none"` without the signature check.

## 9. Security controls

- No new cryptographic primitive. The ratchet used for federated DMs is the
  post-libolm implementation defined by the separate migration plan.
- Key pinning for instance manifests, transparency keys and device pairs.
- Signed directory snapshots, inclusion proofs and consistency proofs.
- One-time-key tombstones prevent cross-instance reuse.
- Anti-downgrade: post-libolm protocol only for federation; no v1, and no
  fallback from v3 to v2 after v3 is available.
- Conversation id sealed in the ciphertext.
- Bilateral completion with signed confirmation hashes.
- Owner identity hidden until acceptance.
- Signed, versioned exchange events with `previousEventHash`.
- Normative request canonicalization, shared test vectors and signed responses.
- Durable nonce and idempotency stores with restore behavior; idempotency bound
  to instance, operation, recipient and body hash.
- One centralized egress component with SSRF/DNS rebinding protection; no
  endpoint-specific fetchers.
- Witness policy with independence, optional quorum, disagreement handling and
  re-anchoring.
- Deletion receipts and an incomplete-deletion admin report.
- Body, depth, envelope-count and message-size limits per endpoint.
- Rate limits per instance, actor, device, listing and exchange.
- Plain-text-only rendering of remote fields; no HTML, remote scripts, frames or
  remote images. The instance CSP remains self-only.
- No user enumeration in errors.
- No plaintext, tokens or private keys in logs.
- Instance federation key backed up and never committed.
- Clone detection and explicit key rotation.
- Multi-instance witness for transparency roots.
- Admin audit for instance trust changes, blocks and key rotations.

## 10. Privacy, legal and governance

### 10.1 Consent

- Federation is off by default.
- A user must explicitly enable federated DMs and/or exchanges.
- Before the first contact with an instance, the user sees its domain, policy
  URL, abuse contact and the data that will be shared.
- Consent is recorded locally and included in the account export.
- Federated exchange screens carry safety guidance: meet in a public place, do
  not put addresses or handover codes in exchange events, use the E2E thread for
  logistics, and report or block. The instances do not intermediate payments,
  shipping or identity documents.
- Consent can be withdrawn without deleting the account: disabling federation
  stops new contacts/exchanges; existing threads become read-only and are
  retained or deleted under the documented retention policy. The UI explains
  what remains on each instance.

### 10.2 Data minimisation

- Catalogue federation shares only public work metadata and aggregate cities.
- Exchange events carry only state, handles, anonymous listing references and
  timestamps.
- No email, phone, address, handover code or free text crosses instances in
  events.
- Messages are opaque envelopes.
- Remote profiles are reduced to the fields the remote instance already makes
  public.
- Conversation ids, actor pairs, instance ids, device ids and timestamps are
  visible to the instances. A hash of identifiable actors does not provide
  anonymity; E2EE protects content, not the social graph (F-07).

### 10.3 Controller roles and retention

- Each instance is an independent controller for the data it stores.
- Sending a request or message transfers data to another controller; the user is
  informed before the first contact.
- Delivered messages and exchange history are retained under the receiving
  instance's policy.
- Delete-for-everyone is a signed `message.deleted` event; the recipient
  instance removes its envelope copy and marks the message deleted, and clients
  clear the matching local cache entry when they receive it. It is best-effort:
  a client that never comes online may not apply it.
- Account deletion revokes devices and sends a signed `actor.deleted` event to
  instances with active threads or exchanges; the remote instance prunes keys,
  closes threads, cancels pending or accepted exchanges and applies its
  retention policy to completed history.
- Each `actor.deleted` and message deletion has a receipt: accepted, applied,
  incomplete or pending. Retries and an admin report make incomplete deletion
  visible; a remote instance that is offline or malicious may leave data behind
  (F-11).
- Retention differs per instance; the user is shown that delivering data to
  another instance means accepting that instance's retention policy. A common
  federation policy is not a substitute for each operator's legal obligations.
- Exchange event metadata is kept long enough to resolve incidents and legal
  obligations, then minimised or deleted according to the configured retention.
- The account export includes federated contacts, exchange events and message
  metadata/envelopes.

### 10.4 Defederation and exit

- An administrator can block an instance. New deliveries and exchanges stop;
  existing threads become read-only.
- Queued outbound events expire.
- Remote actor data is minimized or deleted according to retention, except for
  audit/legal obligations.
- The instance can be exported and restored without federating; federation keys
  and `instanceId` are part of the backup.
- Losing the federation key means peers must re-pin the instance; it is not
  silently regenerated.

### 10.5 Moderation limits

Instances cannot scan ciphertext. They can:

- restrict which instances may federate;
- require contact/exchange acceptance;
- rate-limit and expire requests;
- block actors and instances;
- handle reports and incidents;
- publish abuse contacts.

Users must be told this explicitly.

## 11. Failure modes and recovery

| Scenario | Behaviour |
|---|---|
| Remote instance down | Key lookup, claims and delivery fail; outbox retries; local catalogue and local messaging keep working. |
| Snapshot stale or rolled back | Client rejects the session and asks to re-verify; witness detects the rollback. |
| Device revoked | Sender prunes it on send; receiver refuses a new pre-key session; existing sessions may open pending messages. |
| Device key changed | Client blocks and asks for a new safety-number comparison. |
| Instance federation key rotated | Federation pauses until an administrator confirms the new fingerprint. |
| Instance federation key lost | Recovery procedure with out-of-band peer-admin re-verification; no auto-accept. |
| Instance federation key compromised | Quarantine the instance, stop federation, re-anchor keys/transparency out of band, review snapshots. |
| Cloned instance | New identity required; the old identity is treated as compromised/impersonated. |
| Witness disagreement or disappearance | Pause new key-directory trust with that peer, alert admins and require re-anchoring. |
| Outbox crash with `sending` rows | Reclaim expired leases, retry idempotently; never lose a row silently. |
| Crash during a bilateral confirmation | The coordinator keeps the signed confirmation and resumes; the other side pulls canonical state. |
| Backup restored during an active exchange | Restore is treated as stale; state is reconciled from the coordinator; confirmation/listing are not silently rolled back. |
| Incomplete distributed deletion | Receipt stays pending/incomplete; retries and the admin report surface it. |
| Malicious or compromised instance | Allowlist block, no new sessions/deliveries, existing threads read-only, audit and defederation. |
| Version incompatible | Reject unknown major, keep local data, show an upgrade/allowlist error; no silent downgrade. |
| Missing envelope | Recipient instance rejects with `409 FALTAN_SOBRES`; sender refreshes devices and retries. |
| Duplicate delivery | Idempotency returns the existing result; no duplicate message. |
| Replay | Nonce/timestamp or ratchet rejects. |
| Outbox full | Backpressure, bounded retries, visible failure to the sender. |
| Owner instance down | Exchange pauses; expiry is handled when it returns; requester can report/cancel when possible. |
| Incident open | Completion and cancellation freeze; local moderation resolves. |
| Account deletion | Devices revoked; local data removed/anonymised; remote instances notified; delivered data follows remote retention. |
| Instance blocked | New federation stops; existing threads read-only. |
| Crypto migration fails for a device | The device creates a new identity, publishes it, warns that the safety number changed and keeps old history available for receive-only reads; new federated DMs wait until the migration is verified. |
| Database restore older than a pinned snapshot | Clients refuse the rollback; re-activation starts a new trust anchor. |

## 12. Implementation phases

The phase numbers are for traceability, not a promise of strict sequence. The
actual delivery order is the one in §1.1: **migration first**, foundations in
parallel, DMs, exchanges, hardening. Phase 4 is the external prerequisite and
gates Phases 5 and 6.

Phase gates from §2.2: Phase 1 requires G-F1/G-F3 for its fetch path; Phase 2
requires G-F1/G-F2/G-F3; Phase 3 requires G-F5; Phase 5 requires F-07/F-08 and
C2.6; Phase 6 requires G-F6; Phase 7 requires G-F7/G-F8.

### Phase 0: ADR, specification and threat model

Deliverables:

- `docs/adr/0005-federation.md` (to be ratified).
- `docs/federation-v1.md` with the manifest, signing canonicalization and test
  vectors, signed-request format, endpoints, errors, states, witness policy and
  compatibility rules.
- `docs/federation-threat-model.md`.
- Review by security/privacy maintainers.

The crypto migration ADR and wire-version decision belong to the separate
[`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).

Acceptance: no code until the threat model and the exchange state machine are
reviewed. Phases 1 and 2 may start while the external migration is in progress;
Phases 5 and 6 may not.

### Phase 1: Catalogue federation

- Manifest, allowlist, transparency ingestion, `federated_works`.
- Search union and origin badge.
- No personal data.

Acceptance: two instances share a catalogue; a blocked/down instance does not
break the local catalogue; signatures and chains are verified; the egress policy
blocks SSRF/DNS rebinding (G-F3); remote metadata is shown with provenance and
not auto-merged (F-01/F-04).

### Phase 2: Instance identity and signed transport

- `instance_identity`, federation key, manifest, WebFinger.
- `federationRoute()`, normative signed requests, nonce/timestamp/idempotency.
- Central egress/SSRF policy, quotas and audit.
- Admin instance management, key confirmation and recovery procedures.

Acceptance: valid signed requests succeed; invalid signatures, replay, unknown
instances, restore/replay and SSRF attempts fail. Shared signature vectors pass
(G-F1/G-F2/G-F3); identity recovery is documented (G-F4).

### Phase 3: Remote keys and claims

- `keys`, `proof`, `claim`.
- Remote `DeviceApi` implementation.
- Client verification of manifest, snapshot, proof, bundle and one-time key.
- Key cache and consistency checks.

Acceptance: in the test harness, a client opens a session with a verified remote
device; a substituted key, invalid proof, stale snapshot, replayed claim or
witness disagreement is rejected (G-F5). Production DMs wait for C2.6 and the
Phase 4 migration gate.

### Phase 4: External cryptographic prerequisite

- The libolm to vodozemac migration is planned, implemented, audited and
  released separately in [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).
- This plan consumes its completion evidence: the chosen wire version
  (`v2`-compatible or `v3`), the audit result and the libolm sunset date.
- No migration code, state schema or WASM wrapper is duplicated here.

Acceptance: the external migration plan is complete and audited (C2.6); all
critical audit findings are closed and high findings are fixed or formally
accepted; new sessions use vodozemac only and no federated session uses libolm.
Until then, Phases 5 and 6 remain disabled.

### Phase 5: Federated DMs

- Contacts, contact requests, remote actors, threads and messages.
- Delivery, ACK, outbox and retries.
- UI badge and safety number.
- Generic notifications.

Acceptance: two users on different instances exchange messages using the
migrated protocol (v2-compatible vodozemac or v3); no plaintext exists in either
database or logs; conversation metadata is documented (F-07); revocation reasons
have explicit pending-message behavior (F-08); instance down, missing envelope,
duplicate and replay are handled.

### Phase 6: Federated exchanges

- Listing opt-in, anonymous listing lookup.
- Exchange request, accept/decline, reservation, owner reveal.
- E2E thread after acceptance.
- Bilateral completion and received copy.
- Incidents, expiry, blocks and defederation.
- Privacy visibility and consent notice.

Acceptance: the exchange acceptance criteria in Phase 6 above and the
adversarial cases in §13.4 pass; messages exist only after acceptance; decline
does not reveal the owner; completion requires both signed confirmations;
confirmation is not undone by an incident without an audited admin action (F-06);
no address/email/free text is present in events.

### Phase 7: Hardening and operations

- Multi-instance witness with policy/quorum and disagreement drills.
- Key rotation, lost-key and compromise-recovery drills.
- Backup/restore including federation identity, during active exchanges.
- Outbox restart/lease-reclaim drill.
- Metrics, queue dashboards and alerts.
- Deletion receipts and incomplete-deletion report drills (F-11).
- Three-instance test environment with a malicious/compromised instance (F-13).
- External audit of the federation layer (the migration audit is in the
  separate plan).
- Documentation and operator runbooks; one dependency table (F-14).

Acceptance: the drills pass and the audit has no unresolved critical or high
finding; G-F7/G-F8 are closed.

## 13. Testing strategy

### 13.1 Unit

- Manifest and request canonicalization/signature verification, including query
  strings, path encoding and shared test vectors (F-01).
- Nonce durability, idempotency binding to operation/recipient/body hash,
  DB-restore nonce epoch and queue expiry (F-02).
- Snapshot/inclusion/consistency verification and witness disagreement.
- Handle validation and alias resolution.
- Exchange state machine, versions, conflict and stale commands.
- Completion hashes, received-copy creation and moderation/confirmation
  separation (F-06).
- Deduplication, tombstones, deletion receipts and outbox lease reclaim.
- Conversation canonicalization, metadata visibility and safety number.

### 13.2 Integration with two or more instances

- Two SQLite databases and two federation keys for the happy path.
- A third **malicious or compromised** instance for adversarial tests (F-13).
- Catalogue sync, allowlist and block.
- Contact acceptance and DM E2E.
- Exchange request/accept/decline/cancel/expire/complete/incident.
- Owner identity visibility.
- Listing reservation/release.
- Instance down, retry and idempotency.
- Key rotation, lost key, key compromise and clone detection (F-05).
- Witness disagreement, disappearance and re-anchoring (F-03).
- Backup restore during an active exchange; crash during bilateral confirmation.
- Partial DB corruption and outbox restart/lease reclaim.
- Account deletion with pending messages and incomplete-deletion report (F-11).
- Version incompatibility and unknown fields (F-12).
- SSRF, DNS rebinding and malicious remote responses.

Crypto interop and device migration are exercised by the external migration
plan; federation tests only consume the chosen wire version.

### 13.3 Browser E2E

- Two browser contexts and two instances.
- Contact request, acceptance and DM.
- Contact decline does not reveal the target handle.
- No key lookup, claim or message is possible before contact acceptance.
- Exchange request, accept, E2E thread, bilateral completion.
- Safety-number comparison.
- Blocking and read-only behaviour.
- Accessibility of the new screens.

Device migration and WASM integrity browser tests live in the external
migration plan.

### 13.4 Adversarial and failure cases

- Invalid signature, stale timestamp, replayed nonce, replayed request after a
  DB restore, same idempotency key with a different body.
- Signature canonicalization mismatch: query string changed, path encoding
  changed, Unicode body changed, header set changed.
- Forged manifest, changed key, cloned instance, lost or compromised instance
  key (F-05).
- Substituted device key or one-time key.
- Missing, extra or duplicated envelope.
- Envelope moved to another conversation.
- v1 downgrade attempt.
- Oversized body, excessive JSON depth, too many envelopes.
- DNS rebinding, redirect to a private IP, metadata endpoint, IPv4-mapped IPv6.
- Duplicate delivery, out-of-order state, stale version.
- Witness disagreement/disappearance and stale snapshot (F-03).
- Owner decline must not leak the owner actor.
- Unauthorized accept/decline/cancel/complete.
- Incident freeze, confirmation/incident conflict and audited admin
  cancellation (F-06).
- One-sided allowlist rejected by the receiving instance.
- Listing unavailable before acceptance.
- Account deletion cancels pending/accepted exchanges, closes threads and
  records deletion receipts (F-11).
- Stale catalogue marked, not silently deleted; poisoned metadata is not
  auto-merged.
- Contact and exchange requests reject free text and owner identity leakage.
- Conversation metadata visibility matches the documented matrix (F-07).
- Account export includes federated contacts, exchanges and message metadata.
- Account deletion sends `actor.deleted`, cancels local pending/accepted
  exchanges and removes local federated rows according to retention.
- v3 downgrade attempt if the external migration chooses v3.
- Database/log assertions: no plaintext, no private keys, no tokens.

### 13.5 Property and load

- State-machine property tests for convergence.
- Signature and canonicalization fuzz tests.
- Outbox and delivery load tests.
- Catalogue ingestion load test with many works.
- Retention and cleanup jobs.

### 13.6 CI

- Federation disabled by default; tests enable it with generated keys and a
  temporary database.
- Two local servers with separate `WANDERBIBLIOTHEK_DB` paths.
- No access to production databases, secrets or backups.

### 13.7 Crypto migration

The wrapper, pickle import, dual-stack, WASM integrity and device migration
tests live in [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).
Federation tests only consume the chosen wire version and verify that no
federated session uses libolm.

## 14. Operational impact

### 14.1 Configuration

- `FEDERATION_ENABLED` (default `0`): master switch.
- `FEDERATION_CATALOG_ENABLED` (default `0`): catalogue ingestion and display.
- `FEDERATION_DM_ENABLED` (default `0`): contacts and E2E direct messages.
- `FEDERATION_EXCHANGE_ENABLED` (default `0`): federated exchanges.
- `FEDERATION_SIGNING_KEY`.
- `FEDERATION_INSTANCE_ID` (or the `instance_identity` row generated at install).
  Enabling any federation feature without a key or instance id must fail closed
  at startup, the same way other production secrets are validated.
- `FEDERATION_DELIVERY_TIMEOUT_MS`, `FEDERATION_MAX_BODY_BYTES`,
  `FEDERATION_RETENTION_DAYS`, `FEDERATION_MAX_RETRIES`.
- Allowlist and user opt-ins live in the database.

### 14.2 Backups and restore

- Encrypted backups must include `instance_identity` and the federation key.
- A restore that loses them must not silently generate a new identity; peers
  would treat it as a new instance and require re-pinning.
- Restore drills must verify federation identity and key presence without
  reading their values.

### 14.3 Migrations

- New migration with `SCHEMA_VERSION` bump.
- Backfill only null-safe, idempotent data (handles are opt-in; no automatic
  email-derived handles).
- Update the schema snapshot and run install/upgrade tests.
- Use a feature flag; no federation code runs while disabled.

### 14.4 Monitoring and audit

- Per-instance queue depth, delivery failures, signature failures, key
  confirmations, witness staleness, deletion receipts and blocked requests.
- No per-user content or handles in logs; metrics labels are limited to
  result/reason/instance-class, never user/device/conversation/key ids.
- Admin audit for instance changes, key confirmation/recovery, blocks, rotation,
  admin cancellations and incomplete deletion.
- Status page and Prometheus metrics remain aggregate.

### 14.5 Rollout

1. Land the code with federation disabled.
2. Enable catalogue federation with one test instance.
3. Complete the external vodozemac migration through C2.6
   ([`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)) and its
   security review; libolm becomes receive-only for old history.
4. Enable DMs with a pilot instance only after C2.6 and the federation security
   review.
5. Enable exchanges after the DM and exchange acceptance criteria pass.
6. Keep the kill switch documented.

### 14.6 Recovery runbooks (F-03/F-05/F-10/F-11)

- **Scheduled instance key rotation:** dual-signed manifest, grace period,
  peer-admin confirmation, witness re-anchor; never auto-accept.
- **Lost instance key:** new manifest signed by the new key, peer-admin
  out-of-band re-verification, `recovery-pending` state, no old-key trust.
- **Compromised instance key:** quarantine the instance, block federation,
  rotate federation and transparency keys, re-anchor witnesses and review
  snapshots; do not silently keep the old identity.
- **Witness disagreement:** pause new key-directory trust with that peer, raise
  an alert, compare roots and re-anchor only after an explicit decision.
- **Outbox stuck:** reclaim expired `locked_until`, retry idempotently, inspect
  the dead-letter/failed queue; never leave a row in `sending` forever.
- **Backup restored during an exchange:** reconcile against the coordinator,
  keep signed confirmations, do not silently roll back the listing or received
  copy; use the pre-deploy backup if a schema migration must be rolled back.
- **Incomplete deletion:** inspect `federation_deletion_receipts`, retry, and
  publish the aggregate incomplete count in the admin report.

## 15. Open parameter decisions

These do not change the architecture:

- Pending exchange expiry: 14 days (proposed).
- Accepted exchange without completion: 30 days, with incident/escalation.
- Federated envelope retention: align with `MESSAGE_RETENTION_DAYS`; undelivered
  outbox: 30 days.
- Exchange event metadata: one year after the terminal state; minimised
  afterwards unless a legal obligation requires longer retention.
- Retired handle aliases: one year by default, configurable; a handle is not
  reassigned while its alias is active.
- Predefined request reasons: a short closed list, never free text.
- Federated reviews: no.
- Public federated activity: no.
- Global federated directory: no.
- Audit timing: the external migration audit plus the federation review before
  Phase 5 (DMs) and Phase 6 (exchanges) in production.
- Whether to expose anonymous federated listing references in a future signed
  catalogue feed instead of the peer-only lookup: defer.

## 16. References

- [`e2e-protocol-v2.md`](./e2e-protocol-v2.md): device identity, envelopes,
  key transparency and anti-downgrade.
- [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md): libolm to
  vodozemac migration, state schema, WASM assets, tests and sunset.
- `src/lib/transparency.ts`: signed snapshots, Merkle roots and Ed25519.
- `src/lib/e2e-v2-device.ts`: device API, session establishment and safety
  numbers.
- `src/lib/repo/devices.ts`: device registry, one-time keys and tombstones.
- `src/lib/request-flow.ts` and `src/lib/repo/requests.ts`: local exchange state
  machine and bilateral completion.
- [`public-api.md`](./public-api.md): catalogue export and OpenAPI.
- [`deploy-verification.md`](./deploy-verification.md): signed release and
  transparency proofs.
- [`data-retention.md`](./data-retention.md): retention and deletion.
- `src/lib/governance.ts`: moderation, sanctions and instance governance.
- [`exit-strategy.md`](./exit-strategy.md): export and continuity.

## Appendix A. Implementation file map

The following is a suggested file map. Names may change during implementation;
the boundaries should not.

| Area | New files | Responsibility |
|---|---|---|
| Instance identity | `src/lib/federation/identity.ts`, `scripts/federation-keygen.ts` | `instanceId`, federation key, fingerprints, manifest, clone detection, scheduled/lost/compromised recovery procedures. |
| Canonicalisation and signatures | `src/lib/federation/canonical.ts`, `src/lib/federation/signature.ts`, `tests/fixtures/federation-signature-vectors.ts` | Stable JSON, raw request-target/query signing, response/manifest/event signing, shared test vectors. |
| Signed transport | `src/lib/federation/http.ts`, `src/lib/federation/egress.ts`, `src/lib/federation/ssrf.ts`, `src/lib/federation/errors.ts` | One outbound egress component: signature, all A/AAAA validation, IPv4-mapped, port/timeout/size, no redirects, response limits and error codes. |
| Inbound wrapper | `src/lib/federation/route.ts` | Read raw body, verify instance signature, timestamp, nonce, idempotency, quotas and audit. |
| Manifest/WebFinger | `src/app/api/federation/v1/manifest/route.ts`, `src/app/api/federation/v1/webfinger/route.ts`, `src/lib/federation/actor.ts` plus a `src/proxy.ts` rewrite from `/.well-known/*` | Public instance and actor discovery. Use the rewrite if a dot-prefixed App Router folder is not served; do not rely on a static file because the manifest is dynamic and signed. |
| Catalogue | `src/lib/federation/catalog.ts`, `src/lib/repo/federated-works.ts`, `scripts/federation-sync.ts` | Ingest signed transparency snapshots, map works, cursors and tombstones. |
| Witness/doctor | `scripts/federation-witness.ts`, `scripts/federation-doctor.ts`, `src/lib/federation/witness.ts` | Multi-instance root witness, independence/quorum policy, disagreement and re-anchor, key/health/config diagnostics. |
| Instance registry | `src/lib/repo/federation-instances.ts` | Allowlist, key pinning, sync status and blocks. |
| Key discovery | `src/lib/federation/keys.ts`, `src/lib/repo/federated-keys.ts` | Remote device list/proof cache, claim proxy and relationship authorization. |
| Contacts | `src/lib/federation/contacts.ts`, `src/lib/repo/federated-contacts.ts` | Contact requests, acceptance, blocks and DM policy. |
| Messages | `src/lib/federation/delivery.ts`, `src/lib/repo/federated-messages.ts` | Outbound envelope delivery, inbound storage, ACKs, idempotency and delete events. |
| Exchanges | `src/lib/federation/exchanges.ts`, `src/lib/repo/federated-exchanges.ts` | State machine, commands, events, reservation, completion and received copies. |
| Outbox/worker | `src/lib/federation/outbox.ts`, `src/lib/federation/idempotency.ts`, `scripts/federation-worker.ts` | Durable queue, nonce/idempotency store, leases/reclaim, retries, dead letters and reconciliation. |
| Deletion | `src/lib/federation/deletion.ts`, `src/lib/repo/federated-deletions.ts` | Deletion receipts, retries, incomplete-deletion report and admin UI. |
| Client remote transport | `src/lib/e2e-v2-remote.ts`, `src/lib/federation-client.ts` | Remote `DeviceApi`, proxy calls and actor resolution. |
| Crypto migration | External: [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md) | Prerequisite ratchet migration; not implemented in this plan. |
| UI | `src/components/federation-settings.tsx`, `federation-instance-admin.tsx`, `federated-contact-request.tsx`, `federated-exchange-dialog.tsx`, `federated-badge.tsx`, `remote-listing-list.tsx` | User settings, contacts, exchanges, admin and source badges. |
| Inbound routes | `src/app/api/federation/v1/**` | Signed peer endpoints. |
| Local routes | `src/app/api/account/federation/**`, `src/app/api/federation/**` | Authenticated browser-facing settings, contacts and exchange actions. |
| Admin routes | `src/app/api/admin/federation/**`, `src/app/admin/federation/page.tsx` | Instance allowlist, key confirmation, recovery, queue, deletion report and blocks. |

Existing files that will change:

- `src/lib/db/migrations.ts`, `src/lib/db/schema.ts`: v86 migration.
- `src/lib/repo/account.ts`: account export and deletion include federated
  contacts, exchange metadata, message metadata/envelopes and received copies.
- `src/lib/validation.ts`: manifest, signed request, contact, exchange, settings
  and listing-opt-in schemas.
- `src/lib/env-check.ts`: fail closed when federation is enabled without a key
  or instance id.
- `src/lib/throttle.ts`: federation buckets.
- `src/lib/prometheus.ts`: federation metrics.
- `src/app/api/cron/maintenance/route.ts`: outbox retry, catalogue sync trigger,
  expired requests and nonce cleanup.
- `src/lib/e2e-v2-chat.ts`, `src/lib/e2e-v2-device.ts`,
  `src/lib/e2e-v2-safety.ts`: inject the transport/peer reference instead of
  hard-coding the local `httpApi`. The ratchet implementation itself is supplied
  by the external migration plan.
- `src/components/account-settings.tsx`, `exchanges-list.tsx`,
  `wanderbibliothek-app.tsx`, `site-shell.tsx`: federation entry points and
  badges.
- `src/lib/i18n.ts`: new strings in Spanish, German and English.
- `src/lib/technical.ts`, `src/lib/technical-en.ts`, `DOCUMENTATION.md`,
  `CONTRIBUTING.md`: route/file/test counts and architecture description.
- `deploy/env.example`, `deploy/README.md`, `docs/data-retention.md`,
  `src/lib/governance.ts`, `docs/exit-strategy.md`: operator and legal updates.

New tests and fixtures:

- `tests/federation-manifest.test.ts`
- `tests/federation-signature.test.ts`
- `tests/federation-http.test.ts`
- `tests/federation-catalog.test.ts`
- `tests/federation-instances.test.ts`
- `tests/federation-keys.test.ts`
- `tests/federation-contacts.test.ts`
- `tests/federation-messages.test.ts`
- `tests/federation-exchanges.test.ts`
- `tests/federation-outbox.test.ts`
- `tests/federation-ssrf.test.ts`
- `tests/federation-migrations.test.ts`
- `tests/fixtures/federation-harness.ts`
- `e2e/federation.spec.ts`

## Appendix B. Schema migration v86

The migration is additive. It does not rewrite local message tables and does
not backfill personal data.

### B.1 New tables

```sql
CREATE TABLE IF NOT EXISTS instance_identity (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  instance_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  federation_public_key TEXT,
  federation_key_fingerprint TEXT,
  transparency_key_fingerprint TEXT
);

CREATE TABLE IF NOT EXISTS federation_instances (
  id TEXT PRIMARY KEY,
  base_url TEXT NOT NULL UNIQUE,
  instance_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  federation_public_key TEXT,
  key_fingerprint TEXT,
  pending_key_fingerprint TEXT,
  rotation_started_at TEXT,
  transparency_key_fingerprint TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'allowed', 'blocked')),
  policy_url TEXT,
  abuse_contact TEXT,
  protocol_version INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  last_key_snapshot_id TEXT,
  nonce_epoch TEXT,
  last_restore_at TEXT,
  key_recovery_state TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS federation_nonces (
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (instance_id, nonce)
);

CREATE TABLE IF NOT EXISTS federation_events (
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  signature TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (instance_id, event_id)
);

CREATE TABLE IF NOT EXISTS federation_deletion_receipts (
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'applied', 'incomplete')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  received_at TEXT,
  confirmed_at TEXT,
  PRIMARY KEY (instance_id, event_id)
);

CREATE TABLE IF NOT EXISTS federation_idempotency (
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER,
  response_body TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (instance_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS federation_outbox (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'retry', 'delivered', 'failed', 'expired')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  locked_until TEXT,
  locked_by TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (instance_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS federation_cursors (
  instance_id TEXT PRIMARY KEY REFERENCES federation_instances(id) ON DELETE CASCADE,
  last_snapshot_id TEXT,
  last_root TEXT,
  last_sync_at TEXT
);

CREATE TABLE IF NOT EXISTS federated_works (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  remote_id TEXT NOT NULL,
  remote_url TEXT,
  work_key TEXT,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  identifiers_json TEXT NOT NULL DEFAULT '[]',
  cities_json TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT NOT NULL,
  updated_at TEXT,
  tombstoned INTEGER NOT NULL DEFAULT 0,
  last_fetched_at TEXT NOT NULL,
  UNIQUE (instance_id, remote_id)
);

CREATE TABLE IF NOT EXISTS remote_actors (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  remote_user_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  profile_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'declined', 'blocked', 'deleted')),
  key_snapshot_id TEXT,
  last_fetched_at TEXT,
  UNIQUE (instance_id, remote_user_id)
);

CREATE TABLE IF NOT EXISTS federation_contacts (
  id TEXT PRIMARY KEY,
  local_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remote_actor_id TEXT NOT NULL REFERENCES remote_actors(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'declined', 'blocked')),
  request_reason TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  UNIQUE (local_user_id, remote_actor_id)
);

CREATE TABLE IF NOT EXISTS user_handles (
  handle TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  retired_at TEXT
);

CREATE TABLE IF NOT EXISTS federation_user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  allow_federated_dms INTEGER NOT NULL DEFAULT 0,
  allow_federated_exchanges INTEGER NOT NULL DEFAULT 0,
  federated_handle_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS federation_key_snapshots (
  instance_id TEXT NOT NULL REFERENCES federation_instances(id) ON DELETE CASCADE,
  snapshot_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  item_count INTEGER NOT NULL,
  merkle_root TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  previous_root TEXT,
  signature TEXT,
  public_key TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (instance_id, snapshot_id)
);

CREATE TABLE IF NOT EXISTS federation_exchanges (
  id TEXT PRIMARY KEY,
  canonical_exchange_id TEXT,
  request_id TEXT NOT NULL,
  requester_instance_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL
    CHECK (state IN ('pending', 'accepted', 'declined', 'cancelled', 'completed', 'expired')),
  local_role TEXT NOT NULL CHECK (local_role IN ('requester', 'owner')),
  local_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remote_actor_id TEXT REFERENCES remote_actors(id) ON DELETE SET NULL,
  local_listing_id TEXT REFERENCES listings(id) ON DELETE SET NULL,
  remote_listing_id TEXT,
  work_key TEXT,
  listing_hash TEXT,
  owner_confirmed_at TEXT,
  requester_confirmed_at TEXT,
  incident_open INTEGER NOT NULL DEFAULT 0,
  moderation_state TEXT NOT NULL DEFAULT 'none'
    CHECK (moderation_state IN ('none', 'incident-open', 'incident-resolved', 'admin-cancelled')),
  moderation_audit_id TEXT,
  expires_at TEXT,
  last_event_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (requester_instance_id, request_id),
  UNIQUE (requester_instance_id, canonical_exchange_id)
);

CREATE TABLE IF NOT EXISTS federation_exchange_events (
  exchange_id TEXT NOT NULL REFERENCES federation_exchanges(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  version INTEGER NOT NULL,
  previous_event_hash TEXT,
  payload TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (exchange_id, event_id)
);

CREATE TABLE IF NOT EXISTS federation_received_copies (
  id TEXT PRIMARY KEY,
  local_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remote_exchange_id TEXT NOT NULL,
  remote_instance_id TEXT NOT NULL,
  book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
  listing_id TEXT REFERENCES listings(id) ON DELETE SET NULL,
  remote_work_id TEXT,
  remote_listing_id TEXT,
  created_at TEXT NOT NULL,
  provenance_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS federation_dm_threads (
  id TEXT PRIMARY KEY,
  local_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remote_actor_id TEXT NOT NULL REFERENCES remote_actors(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('dm', 'request')),
  exchange_id TEXT REFERENCES federation_exchanges(id) ON DELETE SET NULL,
  conversation TEXT NOT NULL,
  remote_thread_id TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'closed')),
  created_at TEXT NOT NULL,
  last_message_at TEXT,
  last_read_at TEXT
);

CREATE TABLE IF NOT EXISTS federation_dm_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES federation_dm_threads(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('out', 'in')),
  remote_message_id TEXT,
  sender_instance_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  sender_device_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  received_at TEXT,
  delivered_at TEXT,
  status TEXT NOT NULL DEFAULT 'stored'
    CHECK (status IN ('stored', 'delivered', 'failed', 'deleted')),
  deleted_at TEXT,
  UNIQUE (sender_instance_id, remote_message_id)
);

CREATE TABLE IF NOT EXISTS federation_dm_envelopes (
  message_id TEXT NOT NULL REFERENCES federation_dm_messages(id) ON DELETE CASCADE,
  recipient_device_id TEXT NOT NULL,
  protocol INTEGER NOT NULL CHECK (protocol IN (2, 3)),
  type INTEGER NOT NULL CHECK (type IN (0, 1)),
  body TEXT NOT NULL,
  PRIMARY KEY (message_id, recipient_device_id)
);
```

The envelope protocol accepts `2` and `3` from the start so a v3 decision does
not require editing the published federation migration. If the external
migration rejects v3, only `2` is written. The existing local
`message_envelopes` and `dm_message_envelopes` columns have no restrictive check
and accept both values.

### B.2 Existing-table changes

```sql
ALTER TABLE books ADD COLUMN source_instance_id TEXT;
ALTER TABLE books ADD COLUMN source_remote_id TEXT;
ALTER TABLE listings ADD COLUMN federated_requests INTEGER NOT NULL DEFAULT 0;
ALTER TABLE listings ADD COLUMN from_federation_exchange_id TEXT;
```

Use the existing idempotent `columns()` pattern in `migrations.ts` so installs
and upgrades are safe. Add a unique partial index:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS listings_from_federation_exchange
  ON listings(from_federation_exchange_id)
  WHERE from_federation_exchange_id IS NOT NULL;
```

### B.3 Indexes

```sql
CREATE INDEX IF NOT EXISTS federation_outbox_due
  ON federation_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS federation_nonces_seen
  ON federation_nonces(seen_at);
CREATE INDEX IF NOT EXISTS federated_works_work_key
  ON federated_works(work_key);
CREATE INDEX IF NOT EXISTS federated_works_instance
  ON federated_works(instance_id, tombstoned);
CREATE INDEX IF NOT EXISTS remote_actors_handle
  ON remote_actors(handle);
CREATE INDEX IF NOT EXISTS federation_contacts_user
  ON federation_contacts(local_user_id, status);
CREATE INDEX IF NOT EXISTS user_handles_user
  ON user_handles(user_id);
CREATE INDEX IF NOT EXISTS federation_exchanges_user
  ON federation_exchanges(local_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS federation_exchange_events_exchange
  ON federation_exchange_events(exchange_id, version);
CREATE UNIQUE INDEX IF NOT EXISTS federation_received_copies_unique
  ON federation_received_copies(local_user_id, remote_exchange_id);
CREATE UNIQUE INDEX IF NOT EXISTS federation_dm_threads_unique_dm
  ON federation_dm_threads(local_user_id, remote_actor_id)
  WHERE kind = 'dm';
CREATE UNIQUE INDEX IF NOT EXISTS federation_dm_threads_unique_exchange
  ON federation_dm_threads(exchange_id)
  WHERE exchange_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS federation_dm_threads_user
  ON federation_dm_threads(local_user_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS federation_dm_messages_thread
  ON federation_dm_messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS federation_deletion_receipts_status
  ON federation_deletion_receipts(instance_id, status, received_at);
```

### B.4 Migration procedure

1. Bump `SCHEMA_VERSION` to `86` and add `migrateToV86` to the idempotent
   ladder.
2. Add nullable columns only; backfill no personal data. Handles are opt-in and
   are not derived from email addresses.
3. Create `instance_identity` with a random UUID using `INSERT OR IGNORE`.
   The identity persists across upgrades and restores; it is never regenerated
   silently. If a federation key is configured, store its public key and
   fingerprints; otherwise leave them null and keep federation disabled. A
   cloned database used under a new domain must run an explicit
   `federation:new-identity` operation or it is treated as a clone.
4. Create the new tables and indexes. Existing data is untouched.
5. Run `npm run db:schema-snapshot`.
6. Add install-from-empty and upgrade-from-v85 tests.
7. Run the backup/restore drill before enabling federation in production.
8. Rollback: if the migration has run, restore the pre-deploy database backup
   and the previous image. The new tables are ignored by old code, but the
   documented rollback for schema changes is backup + image.

### B.5 Retention and cleanup

- Purge expired nonces every maintenance run (TTL 10 minutes).
- Reclaim outbox rows whose `locked_until` expired; do not leave them in
  `sending` after a crash. Retry idempotently.
- Delete delivered outbox rows after 30 days; failed/expired after retention.
- Purge idempotency records after 7 days.
- Expire pending exchanges after 14 days and accepted exchanges after 30 days.
- Keep terminal exchange event metadata for one year, then minimise.
- Purge deletion receipts after the deletion retention window; keep an aggregate
  incomplete-deletion count for the admin report.
- Delete stale remote actors and works after the configured staleness window
  (suggested 90 days) unless they have an active exchange.
- Delete federation message envelopes with their message and with account
  deletion.

## Appendix C. Wire protocol details

### C.1 Canonical JSON and signatures

- Use the existing `stableJson()` in `src/lib/transparency.ts` for canonical
  JSON (keys sorted, no insignificant whitespace).
- Sign UTF-8 bytes with Ed25519.
- Public key format: SPKI DER, base64.
- Fingerprint: `sha256:` + lowercase hex SHA-256 of the SPKI DER.
- Domain separation strings:

```text
WANDERBIBLIOTHEK-FEDERATION-V1 MANIFEST\n<sha256(stableJson(manifest without signatures))>
WANDERBIBLIOTHEK-FEDERATION-V1 REQUEST\n<METHOD>\n<request-target>\n<sha256(raw body)>\n<timestamp>\n<nonce>\n<instanceId>\n<idempotency-key-or-empty>
WANDERBIBLIOTHEK-FEDERATION-V1 RESPONSE\n<status>\n<sha256(raw body)>\n<timestamp>\n<nonce>\n<instanceId>
WANDERBIBLIOTHEK-FEDERATION-V1 EVENT\n<type>\n<sha256(stableJson(payload without signature))>
```

- `request-target` includes the query string exactly as sent, with
  percent-encoding preserved. No decoding, re-encoding, dot-segment removal or
  default-port normalization. Method is uppercase ASCII.
- Requests are signed over the **raw body bytes** the sender actually sends.
  The sender serialises canonical JSON once, signs those bytes and sends exactly
  those bytes. The receiver reads the raw body, hashes it, verifies, then parses.
- Publish shared test vectors: fixed test keys, canonical request lines, body
  hashes and expected signatures. Interoperability requires identical
  canonicalization, not just Ed25519.
- Manifests and exchange events are signed over canonical JSON without their
  signature fields.
- Responses that carry state (ACKs, key listings, listing lookups) are signed
  with the same scheme. TLS alone is not the only integrity check.
- Use Node `crypto.verify` or the existing `src/lib/ed25519.ts`; do not
  reimplement Ed25519.

### C.2 Manifest

```json
{
  "protocol": "wanderbibliothek-federation-v1",
  "protocolVersion": 1,
  "minProtocol": 1,
  "instanceId": "0f6e…",
  "name": "Wanderbibliothek",
  "baseUrl": "https://wanderbibliothek.org",
  "federationPublicKey": "…",
  "federationKeyFingerprint": "sha256:…",
  "transparencyKeyFingerprint": "sha256:…",
  "policyUrl": "https://wanderbibliothek.org/normas",
  "abuseContact": "…",
  "clientVersion": "1.2.4",
  "features": ["catalog-v1", "keys-v1", "dm-v1", "exchange-v1"],
  "endpoints": {
    "keys": "/api/federation/v1/keys",
    "claim": "/api/federation/v1/claim",
    "deliver": "/api/federation/v1/deliver",
    "catalog": "/api/transparency",
    "exchanges": "/api/federation/v1/exchanges"
  },
  "signatures": [
    { "keyFingerprint": "sha256:…", "signature": "…" }
  ]
}
```

Validation: parse with Zod, reject unknown major protocol, ignore unknown
features and unknown fields, verify at least one signature with the pinned key
(or both during rotation), and store the fingerprint on first contact.

WebFinger response:

```json
{
  "subject": "acct:ana@a.example",
  "links": [
    {
      "rel": "self",
      "type": "application/json",
      "href": "https://a.example/api/federation/v1/actors/usr_…"
    }
  ]
}
```

Actor document:

```json
{
  "id": "wbfed1:<instanceId>:usr_…",
  "instanceId": "…",
  "handle": "ana@a.example",
  "displayName": "Ana",
  "profileUrl": "https://a.example/u/usr_…",
  "instanceKeyFingerprint": "sha256:…",
  "transparencyKeyFingerprint": "sha256:…",
  "dmPolicy": "accepted-contacts",
  "exchangePolicy": "opted-in"
}
```

The actor document exposes only public profile fields allowed by the user's
settings. It never includes email, private city precision or follower-only
content. Serve WebFinger as `application/jrd+json`, the manifest as
`application/json`, and both with a short public cache.

### C.2.1 Public discovery rate limits

`/.well-known/wanderbibliothek` and `/.well-known/webfinger` are public and
rate-limited per IP. The local proxy resolves handles only for allowlisted
instances, so the instance does not become an open WebFinger proxy. A missing
handle returns a generic 404; no search endpoint exists.

### C.3 Signed request headers

```text
X-WB-Instance: <instanceId>
X-WB-Key-Fingerprint: <sha256:…>
X-WB-Timestamp: <ISO-8601 UTC>
X-WB-Nonce: <base64url 32 bytes>
X-WB-Signature: <base64 Ed25519>
Idempotency-Key: <UUID>            # required on mutating endpoints
Content-Type: application/json
```

The receiver:

1. Checks the instance is known and `allowed` (not `pending` or `blocked`).
2. Checks `X-WB-Key-Fingerprint` matches the pinned key, or a key presented in
   a valid rotation manifest and pending admin confirmation.
3. Checks the timestamp is within ±300 seconds.
4. Reads the raw body with a hard size limit.
5. Verifies the signature against the selected federation key.
6. Inserts the nonce atomically after authentication; a duplicate is rejected.
7. Parses JSON with Zod and depth/size limits.
8. Checks the idempotency key and request hash; a different body with the same
   key returns `409`.
9. Applies quotas and business rules.
10. Stores the response for idempotency and returns it.

### C.4 Responses and errors

Response body:

```json
{
  "ok": true,
  "requestId": "req_…",
  "data": {}
}
```

Responses that carry state also include `X-WB-Instance`, `X-WB-Timestamp`,
`X-WB-Nonce` (echoing the request nonce) and `X-WB-Signature`, signed with the
response domain string from Appendix C.1. The caller verifies the response
signature before applying state. Signed peer responses use
`Cache-Control: no-store`; the public manifest may use
`Cache-Control: public, max-age=60`.

Interoperability rules (F-12): required fields are listed per endpoint; unknown
fields are ignored; unknown protocol majors are rejected; response fields are
never repurposed; removing or changing a field needs a new protocol version and
a deprecation window. Error codes are stable and generic; they never disclose
whether a user, listing or exchange exists.

Error body:

```json
{
  "ok": false,
  "requestId": "req_…",
  "error": {
    "code": "FED_RELATIONSHIP_REQUIRED",
    "message": "No hay una relación aceptada con ese actor."
  }
}
```

Suggested codes and statuses:

| Code | HTTP | Meaning |
|---|---|---|
| `FED_INVALID_SIGNATURE` | 401 | Missing or invalid signature. |
| `FED_UNKNOWN_INSTANCE` | 403 | Instance not allowlisted. |
| `FED_BLOCKED` | 403 | Instance or actor blocked. |
| `FED_CLOCK_SKEW` | 401 | Timestamp outside the window. |
| `FED_REPLAY` | 409 | Nonce already used. |
| `FED_IDEMPOTENCY_CONFLICT` | 409 | Same key, different body. |
| `FED_INVALID_BODY` | 422 | Zod/schema failure. |
| `FED_BODY_TOO_LARGE` | 413 | Size/depth/envelope limit. |
| `FED_NOT_FOUND` | 404 | Generic missing actor/listing/exchange. |
| `FED_RELATIONSHIP_REQUIRED` | 403 | No accepted contact/exchange. |
| `FED_QUOTA` | 429 | Rate limit. |
| `FED_STALE_VERSION` | 409 | Exchange command version mismatch. |
| `FED_CONFLICT` | 409 | State transition conflict. |
| `FED_NO_DEVICE` | 409 | Recipient has no active post-libolm E2E device. |
| `FED_MISSING_ENVELOPES` | 409 | Envelopes do not cover all recipient devices. |
| `FED_LISTING_UNAVAILABLE` | 409 | Listing removed, paused, reserved or not opted in. |
| `FED_INCIDENT_OPEN` | 409 | Exchange frozen by an incident. |
| `FED_POLICY_DENIED` | 403 | User or instance policy rejects the action. |
| `FED_TEMPORARILY_UNAVAILABLE` | 503 | Retry later. |

### C.5 Key lookup and claim payloads

Key lookup request:

```json
{ "actorId": "usr_…", "includeProofs": true }
```

Response data:

```json
{
  "actorId": "usr_…",
  "handle": "bob@b.example",
  "devices": [
    {
      "deviceId": "…",
      "identityKey": "…",
      "signingKey": "…",
      "bundleSignature": "…",
      "revokedAt": null
    }
  ],
  "snapshot": {
    "id": "ks_…",
    "createdAt": "…",
    "itemCount": 12,
    "merkleRoot": "…",
    "payloadHash": "…",
    "previousRoot": "…",
    "signature": "…",
    "publicKey": "…"
  },
  "proofs": {
    "deviceId": { "index": 3, "path": [] }
  }
}
```

Claim request:

```json
{
  "targetActorId": "usr_…",
  "targetDeviceId": "…",
  "sender": {
    "instanceId": "…",
    "userId": "usr_…",
    "deviceId": "…"
  }
}
```

Claim response:

```json
{
  "bundle": {
    "deviceId": "…",
    "identityKey": "…",
    "signingKey": "…",
    "bundleSignature": "…",
    "oneTimeKey": {
      "keyId": "…",
      "key": "…",
      "signature": "…"
    }
  }
}
```

The target instance authorizes the claim only for an active contact or an
accepted exchange, enforces per-instance/actor/device quotas, and deletes the
one-time key in the same transaction.

### C.6 Delivery payload

```json
{
  "kind": "dm",
  "thread": {
    "kind": "dm",
    "conversation": "dm:fed:…",
    "remoteThreadId": null
  },
  "message": {
    "id": "msg_…",
    "createdAt": "…",
    "sender": {
      "instanceId": "…",
      "userId": "usr_…",
      "deviceId": "…"
    },
    "recipient": {
      "userId": "usr_…"
    },
    "envelopes": [
      {
        "recipientDeviceId": "…",
        "type": 0,
        "body": "…"
      }
    ]
  }
}
```

For exchange messages, `kind` is `request`, `thread.kind` is `request`,
`thread.conversation` is `request:fed:<canonicalExchangeId>` and
`thread.remoteThreadId` is the canonical exchange id. The recipient instance
checks that the exchange is `accepted` and that the sender is a participant.

### C.7 Contact and exchange payloads

Contact request:

```json
{
  "requester": {
    "instanceId": "…",
    "userId": "usr_…",
    "handle": "ana@a.example",
    "displayName": "Ana"
  },
  "target": { "handle": "bob@b.example" },
  "reason": "exchange|direct-message|other",
  "createdAt": "…",
  "expiresAt": "…"
}
```

Contact response:

```json
{ "contactId": "ct_…", "status": "accepted", "targetActor": { "handle": "bob@b.example", "displayName": "Bob" } }
```

For `declined`, `targetActor` is omitted. For `accepted`, it contains only the
public handle and display name; no email or private profile fields.

Exchange request:

```json
{
  "requestId": "req_…",
  "requester": {
    "instanceId": "…",
    "userId": "usr_…",
    "handle": "ana@a.example"
  },
  "listing": {
    "remoteListingId": "lst_…",
    "contentHash": "…"
  },
  "work": {
    "remoteWorkId": "wrk_…",
    "workKey": "ol:…"
  },
  "createdAt": "…",
  "expiresAt": "…"
}
```

Response data: `{ "exchangeId": "exf_…", "version": 1, "state": "pending" }`.
The requester instance stores the canonical id and uses it for every later
command and for the E2E conversation.

Exchange command (requester to owner):

```json
{
  "commandId": "cmd_…",
  "exchangeId": "exf_…",
  "type": "cancel|confirm-complete|incident|resolve-incident",
  "expectedVersion": 3,
  "payload": {},
  "createdAt": "…"
}
```

Exchange state event (owner to requester):

```json
{
  "eventId": "evt_…",
  "exchangeId": "exf_…",
  "version": 4,
  "state": "accepted",
  "previousEventHash": "…",
  "ownerActor": {
    "instanceId": "…",
    "userId": "usr_…",
    "handle": "bob@b.example",
    "displayName": "Bob"
  },
  "ownerConfirmed": false,
  "requesterConfirmed": false,
  "incidentOpen": false,
  "createdAt": "…",
  "expiresAt": "…"
}
```

The `declined` state must omit `ownerActor`. The `completed` state includes the
hashes of both signed confirmations; the requester instance verifies its own
hash against the command it sent.

### C.8 Delete and actor events

```json
{
  "type": "message.deleted",
  "messageId": "msg_…",
  "conversation": "dm:fed:…",
  "senderInstanceId": "…",
  "createdAt": "…"
}
```

```json
{
  "type": "actor.deleted",
  "actor": { "instanceId": "…", "userId": "usr_…" },
  "createdAt": "…"
}
```

Both are signed by the actor's instance and are idempotent by
`(instanceId, eventId)`.

The receiving instance answers with a signed receipt:

```json
{
  "type": "deletion.receipt",
  "eventId": "evt_…",
  "actor": { "instanceId": "…", "userId": "usr_…" },
  "status": "accepted|applied|incomplete",
  "createdAt": "…"
}
```

The originating instance stores it in `federation_deletion_receipts`, retries
`pending/incomplete` receipts and surfaces an aggregate incomplete count in the
admin report (F-11).

### C.9 Limits

Suggested limits, configurable:

| Limit | Value |
|---|---|
| Inbound body size | 64 KiB for key/contact/exchange/delivery |
| JSON depth | 20 |
| Envelopes per message | 5 (existing device cap) |
| Catalogue page | 5000 works per export limit (existing) |
| Nonce TTL | 10 minutes |
| Idempotency TTL | 7 days |
| Outbound timeout | 10 seconds |
| Outbound response size | 512 KiB for signed peer endpoints; catalogue sync uses a separate streaming limit (suggested 32 MiB) |
| Catalogue payload | verify `payloadHash` before processing; stream, do not buffer unbounded |
| Outbox attempts | 10 |
| Outbox backoff | 30 s, 2 min, 10 min, 1 h, 6 h, 24 h |
| Outbox age | 30 days |
| Contact request expiry | 14 days |
| Exchange pending expiry | 14 days |
| Exchange accepted expiry | 30 days |
| Incident unresolved window | 30 days |

### C.10 Crypto protocol version

The external migration plan decides whether the new library is wire-compatible
with v2 or requires v3. If v3 is required, federation supports it as follows:

- If the vodozemac spike proves the Olm wire format is compatible, keep
  `wanderbibliothek:v2`; no envelope or server schema change is needed.
- If it is not compatible, introduce `wanderbibliothek:v3`:
  - `message_envelopes.protocol` and `dm_message_envelopes.protocol` accept
    `2 | 3`;
  - clients dual-read v2 and v3; new sessions use v3 once both devices advertise
    it;
  - the anti-downgrade rule refuses a new v2 session after v3 is available;
  - old v2 history remains readable with libolm during the sunset;
  - no ciphertext is re-encrypted in place.
- The key directory leaf includes a bundle version only if the signed bundle
  format changes.
- Any schema change required by v3 is a new additive migration after v86; never
  edit an already published migration.
- The server never decrypts and does not depend on the ratchet library.

## Appendix D. Exchange state machine pseudocode

The local `src/lib/request-flow.ts` remains the source of truth for roles and
transitions. The federation coordinator reuses its `canTransition` semantics
with command names and version checks.

```ts
type ExchangeCommand =
  | { type: "cancel"; expectedVersion: number }
  | { type: "confirm-complete"; expectedVersion: number }
  | { type: "incident"; expectedVersion: number; reason: IncidentReason }
  | { type: "resolve-incident"; expectedVersion: number; decision: "continue" | "cancel" };

function applyCommand(exchange: ExchangeRow, command: ExchangeCommand, actor: Actor) {
  if (exchange.state === "completed" || exchange.state === "declined" ||
      exchange.state === "cancelled" || exchange.state === "expired") {
    throw new StaleOrClosed();
  }
  if (command.expectedVersion !== exchange.version) throw new StaleVersion();
  if (exchange.incidentOpen && command.type !== "resolve-incident") throw new IncidentOpen();

  switch (command.type) {
    case "cancel":
      requireParticipant(actor);
      if (exchange.ownerConfirmedAt || exchange.requesterConfirmedAt) {
        throw new CancelAfterConfirmation();
      }
      return transition(exchange, "cancelled");
    case "confirm-complete":
      requireParticipant(actor);
      setConfirmation(exchange, actor);
      if (exchange.ownerConfirmedAt && exchange.requesterConfirmedAt) {
        return transition(exchange, "completed");
      }
      return sameStateWithNewConfirmation(exchange);
    case "incident":
      requireParticipant(actor);
      if (exchange.state !== "accepted") throw new InvalidState();
      return setIncident(exchange, true);
    case "resolve-incident":
      requireModerator(actor.instance);
      return resolveIncident(exchange, command.decision);
  }
}
```

Coordinator rules:

- Accept/decline are owner-local actions, not remote commands.
- The owner instance increments `version` and appends an event for every state
  change.
- The requester instance applies owner events only if `version` is contiguous
  and `previousEventHash` matches.
- If a gap is detected, the requester fetches the current canonical state with
  `GET /api/federation/v1/exchanges/:id`.
- Duplicate commands return the current state; stale commands return
  `FED_STALE_VERSION`.
- Accept reserves the listing and expires other pending requests in the same
  transaction.
- Completion marks the listing `given` and creates the requester's received
  copy exactly once.

## Appendix E. Client integration

### E.1 Peer reference

The client must distinguish local peers from remote actors while preserving the
existing `DeviceApi` contract.

```ts
type PeerRef =
  | { kind: "local"; userId: string }
  | {
      kind: "remote";
      instanceId: string;
      userId: string;
      handle: string;
      actorKey: string; // "fed:" + instanceId + ":" + userId
      instanceKeyFingerprint: string;
      transparencyKeyFingerprint: string;
    };
```

`actorKey` is the key for sessions, pins, verified devices and known devices.
It must never collide with a local `userId`.

### E.2 Remote DeviceApi

`src/lib/e2e-v2-remote.ts` implements the existing `DeviceApi`:

- `listDevices(peerUserId)` calls the local authenticated proxy
  `GET /api/account/federation/peers/:actorKey/keys`, which fetches and caches
  the remote response.
- `deviceProof(userId, deviceId)` calls the local proxy proof endpoint.
- `claim(userId, deviceId)` calls the local proxy claim endpoint; the local
  server performs the signed peer claim synchronously and returns the verified
  bundle.
- `consistencyProof(fromId, toId)` calls the local proxy; the client verifies
  the proof against the pinned remote key.
- `publish` and `ownDevices` are local-only; the remote adapter throws if
  called.

The browser never contacts the remote instance directly. This keeps the user's
IP away from the remote instance and avoids CORS/CSP changes. The local instance
is a relay, not a trust anchor.

### E.3 Refactor of `e2e-v2-chat.ts`

`e2e-v2-chat.ts` currently captures a global `httpApi`. It must accept a
transport and a peer key:

```ts
type E2ETransport = {
  api: DeviceApi;
  peerKey: string;
  safetyAccountId: string;
};
```

- Local threads keep using the existing `httpApi` and local `userId`.
- Federated threads use the remote adapter and `actorKey`.
- `encryptV2`, `decryptV2`, `rememberSentV2`, `safetyWith` and `forgetPeerV2`
  receive the transport/peer key instead of assuming the local peer.
- The local plaintext cache key remains `conversation:messageId`.
- The anti-downgrade maps (`pins`, `knownDevices`, `sessions`, `verified`) are
  keyed by `actorKey`.

### E.4 Conversation ids

- DM: `dm:fed:` + base64url(SHA-256(sorted canonical actor ids joined by a NUL
  byte)).
- Exchange: `request:fed:` + canonical exchange id.
- Local conversations remain `dm:<idA>:<idB>` and `request:<id>`.
- The E2E sealed record contains this string; a mismatch blocks decryption.
- The same conversation id is stored/transported outside the ciphertext and is
  visible to both instances. The actor-pair hash is not anonymity; do not
  present it as such (F-07).

### E.5 Safety number

Extend `v2SafetyNumber` to accept the canonical instance-aware account strings
and the federation key fingerprints. The `PeerRef` carries the instance key
fingerprint and the transparency key fingerprint resolved from the manifest;
the safety number includes both, the canonical actor ids and every device key.
The UI displays the same 60 digits and blocks when the value changes. A device
addition, instance key rotation, transparency key rotation or actor change must
produce a different number.

### E.6 Device state migration (external plan)

Device state schema and migration are owned by
[`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md). The federation
transport does not choose the crypto library; it consumes the post-migration
state and must never open a new libolm session.

## Appendix F. Server services and workers

### F.1 Inbound wrapper

`federationRoute()` steps:

1. Reject browser cookies and non-JSON content types.
2. Read the raw body with the size limit.
3. Verify the instance signature and timestamp.
4. Insert the nonce atomically; reject duplicates.
5. Check the idempotency key and stored request hash.
6. Parse with Zod and apply per-instance quotas.
7. Call the service inside a SQLite transaction where required.
8. Store the response for idempotency and sign it.
9. Audit the event without secrets.

The wrapper must not call `requireUser()` or `requireAdmin()`. Federation
authentication is the instance signature; user actions are authorized by the
originating instance and by local relationship/state checks.

The browser-facing local endpoints (settings, contacts, exchange actions,
resolve/keys/claim proxies) use the existing `route()` wrapper with a real
session, same-origin guard and quotas. Do not expose them through
`federationRoute()`.

### F.2 Outbox worker

- Rows are claimed with `UPDATE ... WHERE status = 'pending' AND next_attempt_at <= now ... RETURNING`.
- A lease (`locked_until`, `locked_by`) prevents double sending on overlapping
  cron requests. On startup and every maintenance run, reclaim rows whose
  `locked_until` expired; do not leave them in `sending` forever (F-10).
- The outbox stores the canonical, unsigned payload; the worker signs it at send
  time with the current federation key and records the key fingerprint used.
- Delivery is signed and idempotent; the ACK is verified and the row is marked
  `delivered`. A duplicate ACK or retry does not create a second message.
- Failures store `last_error` and the next backoff; after the maximum age the
  row becomes `expired`/failed and is visible in the admin queue.
- If a queued row is older than the timestamp window, re-sign with a fresh
  timestamp/nonce; if it is beyond retention, fail it and surface the error.
- Triggers: `after()` immediately after enqueue, the maintenance cron every
  minute, and a local script for operations.
- The worker processes a bounded batch to keep the single SQLite writer
  responsive; idempotency records are durable.
- Exchange state events and message deliveries share the queue. Message
  envelopes may arrive out of order; the ratchet keeps skipped keys and the UI
  sorts by creation time. Exchange state is ordered by `version` and
  `previousEventHash`; a gap triggers a canonical state pull.

### F.3 Catalogue sync

- A maintenance job fetches each allowed instance's latest transparency
  snapshot and NDJSON.
- Verify signature, payload hash, Merkle root and chain before writing.
- Process in a transaction per page; update cursor after commit.
- On a successful full snapshot, mark remote works absent from it as tombstoned
  after a grace period; do not delete them on a single failed or partial fetch.
- On failure, keep the previous data and mark the instance stale; do not delete.
- Full snapshot first; a delta feed can be added later without changing the
  verification path.

### F.4 Claim and key lookup proxy

- Local authenticated endpoints resolve the remote actor and verify that the
  local user has an accepted contact or exchange.
- The local claim endpoint requires the user's session and verifies that the
  supplied sender device id is an active device of that user; it never trusts an
  arbitrary client-supplied device.
- The local server signs the peer request, performs the fetch synchronously with
  a short timeout, and returns the signed response to the browser.
- The browser re-verifies the snapshot, proof, bundle and one-time key; a
  malicious local proxy cannot substitute keys.
- The local instance may cache the snapshot and device list for a short TTL, but
  never caches one-time keys.

### F.5 Exchange coordinator

- The owner instance owns the canonical exchange row, version and event hash
  chain.
- Accept/decline/expire/complete are local transactions that also enqueue state
  events.
- Remote commands are validated against the canonical state and version.
- The requester instance mirrors state and can pull the canonical state on a
  gap.
- Completion and received-copy creation are idempotent by canonical exchange id.
- Inbound messages and exchange state changes use the existing `notify()`
  helper with `private: true` and generic text. Email and push never include the
  remote handle, instance or message content; the in-app view does.
- Account deletion first collects the remote instance ids with active
  threads/exchanges, enqueues `actor.deleted` and cancellation events, then
  removes the local federated rows. The outbox is keyed by instance, not user,
  so those events survive the user cascade.

## Appendix G. SSRF and inbound hardening

All outbound federation traffic goes through the single egress component in
Appendix A (F-04). It must:

- accept only `https:` URLs and the configured port (443 by default);
- reject userinfo, fragments and non-absolute URLs;
- resolve the hostname with `dns.lookup({ all: true })` and reject if **any** A
  or AAAA record is loopback, private, link-local, multicast, unspecified,
  documentation, CGNAT or metadata;
- reject IPv4-mapped IPv6 reserved forms;
- pin the resolved address for the connection (custom `lookup` in `https.request`
  or an `undici` dispatcher) and verify the effective socket address, not only
  the DNS answer, to prevent DNS rebinding;
- use TLS with normal certificate validation and SNI;
- disable redirects;
- enforce a timeout and a maximum response size;
- reject non-JSON content types;
- reject compressed bodies unless the decompressed limit is enforced;
- treat the response as untrusted plain text;
- never render remote HTML, scripts, frames or images.

Inbound federation must:

- not accept browser credentials;
- require a known and allowed instance;
- require a valid timestamp, nonce and signature;
- enforce body size, JSON depth, envelope count and field lengths;
- rate-limit per instance, actor, device, listing and exchange, using buckets
  such as `federation:keys:instance`, `federation:claim:actor`,
  `federation:deliver:instance`, `federation:contact:instance`,
  `federation:exchange:instance` and `federation:catalog:instance`;
- return generic errors and no user/listing enumeration;
- log failure codes and instance ids, not bodies or handles.

## Appendix H. UI work

- **Account settings:** enable federated DMs, enable federated exchanges, choose
  or rotate a federated handle, manage contacts and blocks, show the federation
  notice and remote policy link, and explain consent withdrawal and what remains
  on each instance.
- **Crypto migration:** the federation UI only needs a “migration required”
  state and must not open federated sessions until the external plan completes.
  The migration screens themselves are defined in
  [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).
- **Contact requests:** inbox with accept/decline, no free text, reason category
  and instance badge.
- **Exchange list:** local and federated exchanges separated by a badge; remote
  instance and handle; commercial state, confirmation state and moderation state
  shown separately; safety number; report/block; audited admin cancellation.
- **Remote listing:** anonymous city/condition/tags, “request on instance X”,
  opt-in state and last sync.
- **Admin:** add instance by URL, show fingerprint and policy, confirm key,
  sync, block, outbox queue/reclaim, failure counts, last successful sync,
  witness policy/disagreement, identity recovery and incomplete-deletion report.
  Admin routes use the existing `auth: "admin"` wrapper and the production 2FA
  requirement; every trust change is written to `admin_audit`.
- **Empty/error states:** instance unavailable, stale catalogue, no E2E device,
  key mismatch, migration required, blocked instance, incident open, witness
  disagreement, outbox stuck, incomplete deletion, version incompatible.
- **Metadata notice:** explain that instances see the conversation pair, timing
  and device metadata even though content is E2EE.
- **i18n:** all new strings in ES/DE/EN; tests enforce the dictionary.
- **Accessibility:** dialogs, focus, labels, keyboard navigation, axe checks.

## Appendix I. Test matrix

| Area | Unit | Integration | E2E |
|---|---|---|---|
| Manifest/signature | `federation-manifest`, `federation-signature` | yes | no |
| Signed transport/SSRF | `federation-http`, `federation-ssrf` | yes | no |
| Catalogue | `federation-catalog` | two instances | badge/stale UI |
| Instance allowlist/admin | `federation-instances` | yes | admin page |
| Key lookup/claim | `federation-keys` | two instances | safety number |
| Contacts | `federation-contacts` | yes | accept/decline |
| DMs | `federation-messages` | two instances | two browsers |
| Exchanges | `federation-exchanges` | two instances | full flow |
| Recovery/compromise | `federation-recovery` | key loss, key compromise, backup restore, crash | admin flow |
| Witness | `federation-witness` | disagreement/disappearance | no |
| Deletion | `federation-deletion` | pending/incomplete receipts | admin report |
| Outbox/retry | `federation-outbox` | lease reclaim, restart, failure injection | instance down |
| Schema migration | `federation-migrations`, schema snapshot | install/upgrade | no |
| Security | signature, replay, SSRF, enumeration | adversarial/malicious instance | no |

Crypto migration tests (wrapper, interop, dual-stack, WASM integrity and device
state) are in [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).

Database assertions:

- no message plaintext columns;
- no private keys, tokens or passwords;
- envelopes only in `federation_dm_envelopes`;
- deleted/expired rows are removed by retention jobs;
- idempotency, nonce and deletion-receipt rows are bounded;
- no orphan remote ids survive a failed transaction.

Two-or-more-instance harness:

- generate two `instanceId`s and two federation keys for the happy path;
- add a third malicious/compromised instance for adversarial tests;
- run servers on separate ports and separate `WANDERBIBLIOTHEK_DB` paths;
- use a fake peer for malicious responses (bad signature, stale timestamp,
  replayed nonce, redirect, private IP, oversized body);
- enable federation only in the harness; production defaults to disabled.

## Appendix J. Operations and rollout checklist

1. Generate the federation key on the host with `npm run federation:keygen`
   under `umask 077`; write it to a `0600` file owned by the service user and
   include it in the host's encrypted secret backup. Do not print it to shell
   history or logs and never commit it.
2. Add `FEDERATION_ENABLED=1`, the per-feature flags for the phase being
   enabled, and the key to the service environment only after the migration and
   backup drill.
3. Confirm the instance manifest and fingerprint from outside.
4. Add one test instance, confirm its fingerprint manually and sync the
   catalogue. Define the witness policy for that peer: independent operator,
   quorum (if any), disagreement handling and re-anchor procedure.
5. Complete the external vodozemac migration through C2.6
   ([`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)) before
   enabling DMs: wrapper, device state migration, recovery, safety-number
   changes, libolm sunset and its audit.
6. Enable federated DMs for one pilot user and one pilot peer instance only
   after the crypto audit.
7. Enable federated exchanges for one listing and test request/accept/cancel/
   completion/incident, including an incident after one confirmation and an
   audited admin cancellation.
8. Run the three-instance matrix (legitimate, failing, malicious/compromised)
   and the recovery drills: key loss, key compromise, backup restore during an
   exchange, outbox restart, witness disagreement and incomplete deletion.
9. Monitor outbox depth, signature failures, sync age, delivery failures,
   deletion receipts and witness staleness.
   Suggested Prometheus metrics:
   `wb_federation_outbox_pending`, `wb_federation_outbox_failures_total`,
   `wb_federation_delivery_seconds`, `wb_federation_signature_failures_total`,
   `wb_federation_instances_allowed`,
   `wb_federation_catalog_last_sync_age_seconds`,
   `wb_federation_exchanges_pending`, `wb_federation_key_claims_total`,
   `wb_federation_deletion_incomplete`,
   `wb_federation_witness_stale`.
   Crypto migration metrics are defined in the separate migration plan.
10. Keep the kill switch documented: disable the feature flags, block instances
    and stop the worker without losing local functionality.
11. On rollback, restore the previous image and, if the schema migrated, the
    pre-deploy database backup.
12. On restore, verify `instance_identity` and the federation key presence; a
    missing key requires re-pinning by peers and the F-05 recovery procedure.

Verification commands expected in the implementation PRs:

```bash
npm test
npm run lint
npm run typecheck
npm run test:e2e
npm run db:schema-snapshot
npm run docs:map
npm run docs:map:check
npm run validate -- --full
git diff --check
```

## Appendix K. Work packages

The crypto migration work packages C1, C2.1–C2.6 and C3 live in
[`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md) and are an
external prerequisite for F7 and F8. They are not duplicated here. F7/F8 require
C2.6 (audit and approval), not just an implementation build.

Audit gates in the package table: F-01/F-02/F-04 gate F2 and any outbound
transport; F-03 gates F5; F-05 is part of F4; F-06 is part of F8/F9; F-09/F-10
and F-11 gate F7/F8/F10; F-13 is part of F10.

| ID | Package | Depends on | Main files | Acceptance |
|---|---|---|---|---|
| F0 | ADR, spec and threat model | — | `docs/adr/0005-federation.md`, `docs/federation-v1.md`, `docs/federation-threat-model.md` | Reviewed security/privacy design. |
| F1 | Schema v86 and identity | F0 | migrations, schema, `instance_identity` | Install/upgrade pass, snapshot updated, no personal backfill. |
| F2 | Manifest, signatures and signed transport | F1 | `federation/identity`, `canonical`, `signature`, `http`, `route` | Valid/invalid signatures, replay and SSRF tests. |
| F3 | Catalogue federation | F2 | `federation/catalog`, `repo/federated-works`, `scripts/federation-sync` | Two-instance catalogue, stale/blocked handling. |
| F4 | Admin instance management | F2 | admin routes/components, `repo/federation-instances` | Add/confirm/block/sync with audit. |
| F5 | Key lookup and claims | F2, F4 | `federation/keys`, `repo/federated-keys` | Relationship-gated lookup/claim, no enumeration. |
| F6 | Remote client transport | F5 | `e2e-v2-remote`, refactor `e2e-v2-chat` | Client verifies remote proofs and opens an E2E session. |
| F7 | Contacts and DMs | F6, C2.6 (external) | `federation/contacts`, `delivery`, `repo/federated-messages` | E2E DM on the migrated ratchet, no plaintext, retries and revocation. |
| F8 | Exchange core | F7, C2.6 (external) | `federation/exchanges`, `repo/federated-exchanges` | Request/accept/decline/cancel/expire state. |
| F9 | Exchange messages and completion | F8 | exchange thread, confirmations, received copies | Bilateral completion and owner privacy. |
| F10 | Incidents, hardening and audit | F9 | incident flow, metrics, witness, docs | Frozen/resolved incidents, audit, restore drills. |

## Appendix L. Implementation risks

- **Refactor risk in `e2e-v2-chat.ts`:** injecting the transport touches the
  local E2E paths. Keep local tests green at every step and add a regression test
  for local DMs before enabling remote transport.
- **SQLite contention:** the outbox worker, catalogue sync and request traffic
  share a single writer. Keep batches small, use `BEGIN IMMEDIATE`, avoid
  network calls inside transactions and measure queue latency.
- **Trust anchoring:** a local proxy must not become the trust anchor. Every
  client path must verify remote signatures, proofs and consistency. Tests must
  use a malicious proxy that returns valid-looking but unsigned/incorrect data.
- **State-machine races:** versioning and idempotency must be enforced inside
  the transaction, not only in the service layer. Test concurrent accept/cancel/
  confirm.
- **Migration and restore:** the federation key is not in the database. Backups
  must include it; a restore without it requires re-pinning. Test both.
- **Privacy regressions:** a convenience feature (e.g. richer remote profile,
  remote images, global search) can undo the design. Enforce the visibility
  matrix in tests and code review.
- **I18n and documentation counters:** every new route/test/string must update
  the repository contracts and counts.
- **Canonicalization drift:** two Ed25519 implementations that canonicalize
  differently are not interoperable. Share vectors and fail closed on mismatch.
- **Witness theater:** a witness on the same operator/infrastructure is not
  independent. Document the policy and test disagreement, not only the happy
  path.
- **Instance key recovery:** a lost or compromised key cannot use the normal
  dual-signature rotation. Test the three recovery procedures and peer-admin
  re-verification.
- **Exchange decision conflict:** a confirmation followed by an incident must
  not silently produce two conflicting “truths”. Test the moderation/confirmation
  dimension explicitly.
- **Deletion theater:** a sent `actor.deleted` is not proof of deletion. Test
  receipts, retries and the incomplete-deletion report.
- **Two-instance optimism:** two cooperative instances do not model a malicious
  or compromised peer. Add a third-instance environment.
- **External crypto migration:** wrapper ownership, pickle import, dual-stack
  and WASM size are tracked in
  [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md). Federation must
  not start DMs until those risks are closed.
- **Audit dependency:** do not enable DMs/exchanges in production before the
  external migration audit (Phase 4) and the federation review (Phase 7), and
  do not close F-01–F-13 without the evidence listed in §2.1.

## Appendix M. Open implementation questions

These are engineering choices to close during Phase 0/1, not product decisions:

- Exact HTTP client implementation for DNS pinning: Node `https.request` with a
  filtered `lookup`, or an `undici` dispatcher with a custom connector.
- Whether signed responses are mandatory for every endpoint or only for ACKs and
  key/listing lookups.
- Whether the outbox worker runs only from the maintenance cron or also from an
  `after()` hook; the plan assumes both with leases.
- Whether to store nonces hashed or in clear; both are non-personal, but hashing
  bounds accidental log exposure.
- Whether `federation_events` and `federation_exchange_events` can be merged
  into one append-only event table after the first implementation.
- Whether the catalogue sync uses the existing transparency export directly or
  a smaller federation catalogue view for large instances.
- Whether federated handles are generated by the server or chosen by the user
  first; the plan assumes user choice with a generated suggestion.
- Whether `delete-for-everyone` ships with Phase 5 or Phase 7.
- Whether the admin allowlist is one global list or per-feature lists
  (catalogue/DM/exchange); one list is simpler, per-feature is stricter.
- Whether the instance federation key is stored in the environment file or a
  dedicated `0600` file; the plan recommends the dedicated file plus encrypted
  host backup.
- Exact request-target normalization: which proxy/server component may normalize
  paths and how a mismatch is surfaced; the plan signs the raw target and fails
  closed.
- Witness policy: minimum independence and whether quorum is per allowlist or a
  network-wide requirement.
- Identity recovery: who re-verifies a lost/compromised instance key and how the
  emergency procedure is published.
- Exchange moderation: which admin role can cancel after a confirmation and what
  audit/UI record is produced.
- Deletion receipts: retention and aggregation for the incomplete-deletion
  report.
- Malicious-instance harness: whether the third instance is a real deployment
  or a controllable fake peer.

Crypto migration questions (wrapper, pickles, wire compatibility, v3, WASM
assets and sunset) are in
[`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md).
