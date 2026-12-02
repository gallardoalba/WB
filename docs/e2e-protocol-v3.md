# Wanderbibliothek v3 — opaque mailboxes (draft)

Status: **draft, not deployed**. The feature flag `E2E_V3` is off by default.
This document describes the storage layer and the sealed-sender envelope. It
does **not** claim that v3 is available to users yet, and it does not change the
v2 wire format.

## 1. The problem

v2 encrypts message content, but the server still stores the pair in
`dm_threads(user_a, user_b)` and `requests(requester_id, owner_id)`. An operator
with database access can answer “do A and B talk to each other?” even if the
messages themselves are unreadable. The same is true for the envelope key ids:
they identify the recipient device.

v3 removes the account identifiers from the message-delivery path. It is a new
protocol, not a hardening pass on v2. The work is split into layers so that each
one can be reviewed before the next one is exposed:

1. opaque mailbox storage;
2. sealed-sender envelopes;
3. unlinkable delivery and retrieval tokens;
4. anonymous transport;
5. batching, delay and cover traffic.

This repository currently contains **layer 1** (the tables, the mailbox id
derivation and the tests), **layer 2** (the sealed-sender envelope format and
its client-side sealing/verification) and the feature flag. Layers 3–5 are not
implemented.

## 2. Threat model

The intended property is:

> Given the application database, its backups, and the application/nginx logs,
> the operator cannot map an opaque mailbox to an account or learn which two
> accounts exchange v3 messages.

Out of scope:

- a compromised client, XSS, or a malicious browser extension;
- a global network observer;
- timing and volume correlation (layer 5 reduces it, but cannot remove it);
- a relay or gateway that sees the client IP (layer 4 separates those roles);
- old v2 rows, old logs and old backups, which have to expire or be purged
  separately;
- metadata that the user deliberately publishes (profile, listings, reviews).

The mailbox id is a capability. Anyone who has it can read or write that
mailbox; that is why layers 3 and 4 are required before exposing an endpoint.

## 3. Mailbox identifiers

Two devices derive the same pair of directional mailboxes from their shared
secret. The derivation is client-side and uses HKDF-SHA-256:

```text
salt = "wanderbibliothek:v3:mailbox-salt"
info = "wanderbibliothek:v3:mailbox" NUL first_device NUL second_device NUL direction NUL epoch
id   = HKDF-SHA-256(shared_secret, salt, info, 32 bytes) as lowercase hex
```

- `first_device` and `second_device` are sorted by their opaque device ids, so
  both sides build the same `info`.
- `direction` is `first-to-second` or `second-to-first`.
- `epoch` is a non-negative integer. Rotating it changes both directions; the
  clients must rotate together.
- The result is 64 lowercase hexadecimal characters. It is the only identifier
  the server sees.

Test vector (shared secret = 32 bytes of `0x07`):

```text
from device-a to device-b, epoch 0:
426f39bf25e2c4906dd502893dd77fb99720e063dba15c078553e72d8e3d04d6

from device-b to device-a, epoch 0:
5696f44b6357e427d6f1940bf92eff71c311034b368eaf5359a1f18202534e1b

from device-a to device-b, epoch 1:
d8347f5e4a19aadb8f5ccb73d4cc0c3b44f8f9b4ff9e0211a259c64027a72b3d
```

Implementation: `src/lib/e2e-v3-mailbox.ts` (`deriveV3MailboxId`,
`isV3MailboxId`).

## 4. Stored data

Migration v77 creates two additive tables:

```sql
v3_mailboxes (
  id TEXT PRIMARY KEY CHECK (length(id) = 64),
  epoch INTEGER NOT NULL CHECK (epoch >= 0),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)

v3_mailbox_envelopes (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES v3_mailboxes(id) ON DELETE CASCADE,
  ciphertext BLOB NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 65536),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)
```

There is deliberately **no** `user_id`, `sender_id`, `recipient_id`,
`device_id` or `account_id`. The envelope is opaque: the server does not parse
it, decrypt it, or infer its conversation. `ciphertext` is the libolm body with
a one-byte type prefix; there is no separate IV because libolm carries its own
nonce and MAC inside the body. The `id` of the envelope is random and is not
used for routing.

The initial TTL is 30 days for the mailbox and the envelope. Expired envelopes
are not returned and `purgeExpiredV3Mailboxes()` removes the mailbox; the
cascade removes its envelopes.

Repository: `src/lib/repo/v3-mailbox.ts`.

## 5. Sealed sender

The sealed envelope is built by `src/lib/e2e-v3-envelope.ts` and its canonical
format lives in `src/lib/e2e-v3-format.ts`. The content inside the libolm
ciphertext is:

```json
{
  "v": 3,
  "mailboxId": "<64 hex>",
  "epoch": 0,
  "counter": 0,
  "conversation": "request:rq_...",
  "sender": {
    "deviceId": "...",
    "identityKey": "<curve25519, base64>",
    "signingKey": "<ed25519, base64>"
  },
  "signature": "<ed25519, base64>",
  "text": "..."
}
```

The sender signs a canonical JSON array prefixed with
`wanderbibliothek:v3:sealed\0`. The array contains the version, mailbox id,
epoch, counter, conversation, sender device id, identity key, signing key and
text. Because it is a JSON array, a NUL or a quote in the text cannot move a
field. The signature is inside the ciphertext, so the server never sees the
sender identity or the signing key.

On read, the client:

1. decrypts with the established libolm session;
2. validates the payload shape and checks the mailbox, epoch and conversation;
3. compares the sender keys with the pinned pair, if there is one (TOFU plus a
   security number shown by the client);
4. verifies the Ed25519 signature against the pinned signing key;
5. accepts the counter through a sliding anti-replay window (256 entries) and
   only then returns the text.

A failed signature, a different pinned key, a payload moved to another mailbox
or conversation, or a repeated/out-of-window counter produces an error and no
text. This matters because libolm can decrypt a replayed ciphertext after a
client-state rollback; the counter window is the second line of defence.

The plaintext is padded to 256-byte blocks. Before signing, the **serialized
canonical message** is capped at 32 KiB, not just the raw text: JSON escaping can
grow quotes and control characters up to six times, and libolm's signer and
verifier are not reliable near 64 KiB. The conversation, device id, public keys
and signature also have small fixed caps. That leaves room for base64 and libolm
inside the 64 KiB envelope and keeps oversized input away from the WASM signer.
The size check runs before the ratchet, so an oversized message does not consume
a session key.

Limits of this layer:

- it assumes an established libolm session; first contact and the prekey mailbox
  are not implemented;
- it protects the sender identity and content from the server, but the server
  still sees the mailbox id, the deposit time and the envelope size;
- it does not hide the account session or the client IP: layers 3 and 4 are
  still required;
- `V3ReplayWindow` is client state; persisting and restoring it is the caller's
  responsibility until the client state module exists.

Tests: `tests/v3-envelope.test.ts` cover opacity, pinned identity, tampering,
mailbox/epoch/conversation binding, replay and out-of-order counters, oversized
messages and storage round-trips.

## 6. What is still missing before an endpoint

The storage and envelope layers are internal on purpose. Exposing a mailbox
endpoint now would create an unauthenticated capability URL with no abuse
control. The next layers must land first:

- **Initial contact.** A prekey mailbox or handshake must let a new pair learn
  the first mailbox id without publishing the pair.
- **Unlinkable tokens.** Issuance must be account-bound and redemption
  unlinkable (VOPRF/Privacy Pass or equivalent). Token redemption must not store
  a user id; double spend must be detectable without identifying the holder.
- **Anonymous transport.** OHTTP with an independent relay or Tor. Without it,
  the server sees the account session and the mailbox at the same time.
- **Abuse control.** Quotas per token/epoch, rate limits at the relay, and a
  policy for compromised accounts.
- **Client state.** Encrypted local contact state, multi-device fan-out,
  mailbox rotation and recovery. None of this belongs on the server.
- **Retention and deletion.** A client-driven way to delete mailboxes; old v2
  rows and backups must have their own expiry plan.

The planned API shape is documented in the v3 tracking issue, not implemented
here:

```text
POST /api/v3/mailbox/:mailboxId/envelopes   (anonymous + token)
GET  /api/v3/mailbox/:mailboxId/envelopes   (anonymous + token)
POST /api/v3/mailbox/handshake              (prekey mailbox)
POST /api/v3/tokens/issue                   (authenticated)
```

## 7. Rollout

- Migration v77 is additive; v2 and v1 continue to work.
- `E2E_V3` defaults to off. There is no route or UI that reads the v3 tables.
- The tests check determinism, direction, epoch rotation, validation, isolation
  between mailboxes, expiry, purge, the absence of identity columns, sealed
  sender opacity, pinned identity, tampering and replay.
- A mailbox id is a secret in practice: do not log it, put it in analytics, or
  expose it in a URL until layers 3 and 4 are in place.
- Historical v2 pairs remain until the v2 sunset. Importing posts or pairing
  accounts does not rewrite those rows.

## 8. Open questions

1. Which shared secret does the client use for the first mailbox, given that v2
   uses libolm sessions and v3 must survive a device change?
2. How is the prekey mailbox authenticated without revealing the recipient to
   the relay?
3. Which VOPRF/Privacy Pass profile and issuer model fits a single small
   instance?
4. How do exchanges and listings use v3 without making the listing owner
   linkable?
5. Which client-side contact-state format survives a browser reset, and what is
   the recovery story?
6. What is the retention period for mailbox rows and backups?

## 9. References

- v2 metadata limits: [`docs/e2e-protocol-v2.md`](./e2e-protocol-v2.md) §9 and
  §9.1.
- Tracking issue: `#70`.
- Migration: `src/lib/db/migrations.ts` (`migrateToV77`).
- Derivation and storage: `src/lib/e2e-v3-mailbox.ts`,
  `src/lib/repo/v3-mailbox.ts`.
- Sealed sender: `src/lib/e2e-v3-format.ts`, `src/lib/e2e-v3-envelope.ts`.
- Tests: `tests/v3-mailbox.test.ts`, `tests/v3-envelope.test.ts`.
