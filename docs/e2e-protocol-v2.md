# End-to-end encryption v2: protocol, threat model and migration

Status: **implemented on both sides**, with the limits listed here and in §13.
Protocol version `wanderbibliothek:v2`. v1
([`e2e-protocol.md`](./e2e-protocol.md)) stays in service until the operator sets
`E2E_V1_SUNSET`; this document says in every section what exists and what does
not. This revision corresponds to release **1.1.11** (4 December 2026).

## 0. Why v2 exists

v1 encrypts with a static ECDH key derived per conversation. The server cannot
read the text, but:

- a seized device plus the stored envelopes decrypts the whole history (no
  forward secrecy);
- the server can fabricate a message attributed to anyone (the AAD binds a
  sender id the server can write);
- anyone who talks to you is visible to the server, with times and volumes.

The threat model assumed here is a **hostile server**: whoever runs it —or
whoever can compel or compromise them— has legal power over the operator,
technical ability to reach the database, and physical access to devices that
are seized. Under that assumption the three points above are not acceptable,
and the fix is not a stronger cipher alone.

**v2 changes the model, not just the algorithms.** The ratchet is not written
here: it is [libolm](https://gitlab.matrix.org/matrix-org/olm) (Audited,
Apache-2.0, WASM), the same Double Ratchet implementation Matrix used for
years. This repository contributes the protocol binding, key publication,
envelopes, storage and tests — not a new cipher.

## 1. Goals and non-goals

Goals:

1. Forward secrecy: a device compromised today does not read yesterday.
2. Post-compromise security: after a fresh DH ratchet, the session heals.
3. Sender authentication inside the session: only the two participants hold the
   ratchet keys, so a forged envelope fails the MAC even if the server writes
   the sender id. No public per-message signatures, so deniability survives.
4. Identity per **device**, not per platform slot.
5. Key distribution that a server cannot silently rewrite undetected (see §6).

Non-goals, stated so nobody assumes them:

- Anonymity and unlinkability. The server still sees who talks to whom.
- Protection against a malicious **client build**. §8 explains the limit.
- Post-quantum confidentiality. It is planned as a later revision; v2 does not
  claim it (§12).
- "As strong as Signal". The ratchet is the same family; the trust layer around
  it is smaller, and §6 lists what the server can still do.

## 2. Identity and devices

| Concept | Value |
|---|---|
| Device identity | libolm `Account` (Curve25519 identity key + Ed25519 signing key) |
| Device id | Random 18-byte base64url (24 characters), generated on the device |
| Account ↔ device | `device_keys(user_id, device_id)` — one row per device |
| Private material | IndexedDB, never exported, never sent |
| Server knows | device id, public identity key, one-time public keys |

A user can have several devices. Adding one no longer replaces another: each
device has its own session and its own key. **Losing a device loses that
device's history**, not the account's.

Devices are published with:

- `identity_key` (Curve25519, base64);
- `signing_key` (Ed25519, base64);
- a **bundle signature**: Ed25519 over
  `wanderbibliothek:v2:bundle|<device_id>|<identity_key>|<signing_key>`;
- up to 50 one-time keys per publication, each one signed: Ed25519 over
  `wanderbibliothek:v2:otk|<device_id>|<key_id>|<key>`. The server keeps at most
  100 pending keys per device (libolm's own cap) and drops the oldest beyond
  that; the device generates a new batch when the published count runs low;
- optionally, a **state checkpoint** (`state_generation`) with its own Ed25519
  signature over `wanderbibliothek:v2:state|<device_id>|<generation>`. The
  server stores the greatest value it has seen and rejects the publication if
  the signature is missing or invalid. Clients that do not send it keep working;
  migrated clients use it to detect a restored local state that is older than
  the one the server already saw.

The server records the id of every key it hands out in
`device_one_time_keys_used` (schema v75). A retried publication that contains a
key already claimed is ignored: a lost response cannot resurrect a one-time key.
The client also discards the unpublished batch of an interrupted publication
and generates a new one, so the same key id is never published twice.

libolm does not sign one-time keys — X3DH signs a *signed prekey*, olm has no
equivalent — so these signatures are the only thing that stops a server from
handing out a key of its own and sitting in the middle of the handshake without
breaking any MAC. The server verifies both signatures before storing anything
(`src/lib/ed25519.ts`); the client verifies them again before opening a session
(§3), because the server is not trusted either.

Publishing is gated:

| Operation | Requires |
|---|---|
| First device of an account with no identity at all | Nothing (trust on first use, like v1), unless 2FA is active: then the code is required |
| First v2 device of an account that already published a v1 key | Password (there is already an identity to protect); plus the 2FA code when active |
| Replenishing one-time keys | Nothing: the bundle signature proves the device |
| Adding another device | Password |
| Changing an existing device's identity | Password |
| Reactivating a revoked device | Password |

The password matters because the bundle signature only proves *possession of a
device key*, not that the person at the keyboard is the account holder. Every
change other than replenishment raises a security notification, and a change of
identity also notifies the people who talk to that account.

Removing the only active device does not ask for a password: it is the way out
for someone who lost the device and can only sign in elsewhere. With more than
one active device the request is re-authenticated with the password (and the
2FA code when active), because a stolen session could otherwise revoke every
device and leave encrypted messaging without keys.

Removing a device marks it revoked and drops its one-time keys. The revocation
appends a line to the key-directory log and **signs a new snapshot immediately**,
so the inclusion proof stops saying `revoked:-` the same day. Peers re-check the
directory for devices with an existing session every few hours. A valid
`revoked:<date>` proof is not an error: on send it lets the client prune the
device and continue with the remaining active devices. On receive, a pending
message from before the revocation still opens with the session it already had,
but a pre-key that would establish a new session with the revoked device is
refused. New sends to that device stop. A suspended account publishes no devices
and its one-time keys cannot be claimed.

Revocation is **not a remote wipe**: it stops new sessions and new messages for
that device, but it cannot erase what the device already decrypted, the ratchet
sessions it holds or its private keys. A device that was compromised before
being revoked stays compromised for the history it had; only its future is cut.

## 3. Session establishment

libolm's outbound session is a Triple-DH over the initiator's identity key, the
initiator's ephemeral key and one of the responder's one-time keys. The first
message is a *pre-key message*: it carries what the responder needs to build the
session.

1. Initiator fetches the peer device bundle (`GET /api/users/:id/devices`).
2. Initiator claims one one-time key (`POST …/devices/:deviceId/claim`). The
   server deletes the pending key and records its id in the v75 tombstone inside
   the same transaction: **a one-time key is handed out at most once**, and a
   later publication cannot revive it. Claiming is capped per caller *and* per
   target device, so nobody can drain a stranger's keys with a handful of
   accounts.
3. Initiator **verifies** the bundle signature and the one-time-key signature
   with the device's signing key, and — if it has seen the device before —
   requires the **pair** `(identity_key, signing_key)` to be the one it stored,
   verifying against that stored key rather than the one that arrived
   (`startVerifiedSession`). Pinning only the identity key is not enough: the
   bundle signs itself, so a server that keeps the victim's identity key and
   swaps in its own signing key would still produce a valid-looking bundle. A
   bundle that does not verify never opens a session, and the client says so
   instead of silently falling back to v1.
4. Initiator builds the outbound session and sends a pre-key message.
5. Responder builds the inbound session from the pre-key message, consumes the
   used one-time key from its account, and replies with normal messages. If the
   sender device was revoked after the message was sent, an existing session may
   still open that pending message; the server tombstone and the directory proof
   are what stop a new session from being established with that device.

If no one-time key is left, the claim returns `409` and the client waits for the
peer to publish more; there is no fallback to an unauthenticated handshake.

## 4. Envelopes

```
type: 0 | 1            # pre-key message | normal message
body: base64           # libolm ciphertext (includes its own MAC and header)
recipientDeviceId: string  # device the envelope is for
```

The conversation (`request:<id>` or `dm:<idA>:<idB>`) is **not** a field on the
wire: it is passed separately to the ratchet and sealed inside the plaintext.

An envelope travels **inside the message it belongs to**, not in a separate
mailbox: `message_envelopes` and `dm_message_envelopes` gained `protocol` (1 =
v1 slot, 2 = v2 device) and `type`. Keeping one row per recipient device in the
same tables is what lets the thread, the unread counters, the notifications, the
export and the retention work for both protocols without a second copy of all of
it.

The row that holds the message keeps `sender_device_id` (a dedicated column, not
the v1 `key_id`: the v1 associated data is derived from `key_id` and mixing them
would make every v1 envelope unreadable). The sender's identity key is **not**
stored with the envelope: the receiver takes it from the signed device registry,
which is what stops this server from inventing a sender.

Server-side rules, all tested:

- the author participates in the thread; the recipients are that thread's other
  party and **only** them;
- the sender device is the caller's own and is not revoked;
- a suspended account neither sends nor receives;
- **the whole request fits the 64 KiB JSON limit**: one envelope per device
  multiplies the body, so the client computes the budget after listing the
  recipient devices and refuses a long message before advancing the ratchet
  (`MAX_JSON_BODY_BYTES`, `fitsForDevices`);
- **the envelope covers every active device** of the other party: one for each,
  no duplicates, no extras. The rule is checked twice, the second time *inside*
  the transaction that writes the message, so a device added by another process
  between the check and the `INSERT` cannot slip through (today's deployment is
  a single process and both calls are synchronous, so there is no window; the
  guarantee does not rely on that). A message that leaves one device out is refused
  (`409`, `FALTAN_SOBRES`) instead of being stored half-delivered. This is the
  same rule v1 already had. The cost is a race — a device added between the
  client reading the list and sending the message gets the request rejected —
  and the answer is to reload and send again, not to weaken the rule;
- once both sides have a v2 device, a v1-only message is **refused** (`409`):
  the conversation cannot fall back to the protocol without forward secrecy
  (§10). The client enforces the same rule locally: if it ever pinned a device
  for that peer, an empty or shortened device list is an error, not a reason to
  send v1. A missing pinned device must come with a valid inclusion proof of its
  revocation; an active device hidden by the server blocks the send;
- **v1 and v2 cannot travel together** (`409`). The client only sends one of
  the two; a message with both would leave in the database a copy encrypted
  with the per-conversation static key, which is exactly what v2 removes, so
  the server does not take it even from a modified client.

What is encrypted is not the bare text but a sealed record:

```
{"v":2,"c":"request:<id>","t":"<text>"}   ++ padding to a multiple of 256 bytes
```

Two consequences, both tested:

- **Length**: the ciphertext only reveals which 256-byte block the message
  falls into, not its exact size (the padding is computed over the UTF-8 bytes,
  which is what libolm encrypts). v1.0.26 introduced this padding for v1 and v2
  keeps it.
- **Conversation**: libolm has no associated data, and a ratchet session is per
  device pair, not per thread. Without the conversation inside the sealed
  record, a hostile server could move a stored ciphertext to another thread with
  the same peer and the client would display it there as if it belonged to that
  thread. `decrypt(session, envelope, conversation)` refuses anything whose
  sealed record names a different conversation.

The server still refuses to move an envelope between conversations, but that is
a second line, not the only one: the check that counts happens inside the
ciphertext.

## 5. Replay, order and deletion

- libolm rejects a message key that was already used (replay).
- The envelope is part of the message, not a mailbox: it is deleted with the
  message (the foreign key cascades). Deleting an account removes its direct
  messages/threads and their envelopes; exchange history is anonymised and kept,
  so exchange envelopes remain part of that retained history. There is no
  separate mailbox retention. **Acknowledging is not required to delete
  anything.**
- The client keys its session, pin and verification tables by
  `account:device`, not by the bare device id: the id is chosen by the client
  and public, so two accounts can publish the same one, and a bare id would let
  a device inherit the trust and the ratchet of a stranger.
- Out-of-order messages are kept as skipped keys, capped per session; beyond
  the cap the oldest are dropped and those messages are unrecoverable by
  design.
- After decryption the message key is deleted by libolm, so the same envelope
  cannot be opened twice. The client therefore keeps the decrypted text of what
  it has already read in its device state —encrypted at rest like the rest of
  that state— and rebuilds the thread from it. That is a deliberate trade-off:
  forward secrecy protects against the server and the network, not against a
  compromised device that holds the local history.
- The WASM session object is freed after each operation, but its pickled ratchet
  stays in the device state and is reused across reloads. Closing a dialog does
  **not** delete the session. Sessions and pins are forgotten when the user
  explicitly resets trust for that peer (`forgetPeerV2`), removes the device
  (`forgetV2Device`), when a device is pruned after revocation, or when a peer's
  device keys change (the old session is dropped before blocking). After that,
  the next send establishes a new session.
- The local plaintext cache keeps the last **500** messages
  (`DECRYPTED_CACHE_LIMIT`). Older entries are dropped as new ones arrive, so
  after a reload a thread is rebuilt from that recent cache. The server keeps
  the envelopes, but without the device state it cannot decrypt them; this is
  the same trade-off as forward secrecy — a lost device loses its history.
- The `verified` mark is keyed by `account:device` and stores the `(identity,
  signing)` pair that was checked: it is reused while those keys are the same —
  re-proving inclusion on every message buys nothing, because the pin is what
  detects a substitution — and a change of either key sends the device back
  through the directory check.
- A browser that has no device for the account **cannot read v2-only messages**:
  the sender sees a published device on the account and does not add the v1
  copy. The way out is to activate v2 in that browser from «My account». The
  interface says so in that section, and it is the same model as linking a new
  device in any ratchet-based messenger.

## 6. What the server can still do (and what stops it)

| Attack | v2 answer | Residual |
|---|---|---|
| Read message bodies | No: ratchet keys never leave devices | — |
| Forge a message as another user | Fails the session MAC | Compromised **sender device** can still forge its own messages |
| **Re**attribute an authentic message to someone else | The client resolves the author from the signed registry by `sender_device_id` and refuses a mismatch | A hostile server can still hide the message; it cannot make it appear to be from someone who never signed it, once the client checks it |
| Swap the one-time key handed to the initiator | The key is signed by the device and the client verifies it before opening a session | — |
| Substitute a device identity key | The bundle is signed by the device, device keys are in the key-transparency set (§7) and safety numbers compare them | The signature proves a device key, not a person: only the transparency check or an out-of-band comparison binds it to the account |
| Add a device to someone's account | Password for anything but the first device; notification to the owner; the device enters the committed set (§7) | A hostile operator can still add one and rely on nobody checking |
| Move an envelope to another conversation | The conversation is inside the ciphertext and `decrypt` refuses a mismatch | — |
| Force the thread back to v1 | Anti-downgrade rule (§10): v2 is required once both devices have published keys, and a message that carries v1 envelopes alongside v2 ones is refused | The last client on v1 can still read what it wrote; it cannot write |
| Replay an envelope | Rejected by the ratchet | — |
| Drop or delay messages | Not prevented | Visible as gaps |
| Learn who talks to whom | Not prevented | §9 |

## 7. Key transparency

v1's catalogue snapshots are **not** a key directory. Since 1.0.26 there is a
separate signed snapshot of the key directory (`/api/transparency/keys`), a
Merkle root, a hash chain, and per-account inclusion proofs
(`/api/account/keys/proof`).

The list is an **append-only log** (`key_directory_log`, v73–v74) and the snapshot is
built from it in insertion order. That is not an implementation detail: a
consistency proof can only show that a new tree extends an old one if the leaves
that were already published stay where they were. While the list was rebuilt from
the current state, rotating a key changed a leaf in the middle and no such proof
existed. A change that matters —a new device, a different identity, a revocation,
a v1 key rotation— appends a line; replenishing one-time keys does not, because
it changes nothing the directory is about. Directory-changing publishes are
capped per account and day so one account cannot grow every snapshot without
bound, and inclusion/consistency lines are cached by snapshot id. The log keeps history: an old line is
never rewritten, and the client reads the last one for a slot.

Lines (`keyDirectoryLines`):

- each v1 platform slot: `account|slot|fingerprint|updated_at`;
- each v2 device:
  `account|device:<device_id>|<identity_key>|<signing_key>|updated_at|revoked:<date|->`.
  The signed leaf carries **both** device keys: identity Curve25519 and signing
  Ed25519. Without the second, a hostile server could change only the signing
  key in the device list, the client would pin it on the first prekey and later
  sends would fail. The last field is what makes inclusion mean something about
  *state*: without it a proof only shows the device was once in the directory,
  so the leaf of a revoked device would verify forever. The client opens a
  session only when the leaf says `revoked:-`; a valid `revoked:<date>` proof is
  accepted only to prune the device on send or to explain why a new inbound
  session is refused. A successful check is reused for up to six hours; after
  that, or when either key changes, the proof is fetched again.
  A v1 slot deleted with its account gets a `revoked:<date>` tombstone line so
  the append-only history does not present it as still active.

Deleting an account appends a revocation line for every v2 device and a
tombstone for every v1 slot before removing the rows from `device_keys`,
`device_one_time_keys` and `user_keys`. The append-only history is kept —that is
what a transparency log is— but it no longer ends in an «active» line for a
person who is gone. The operator signing key is **required** for v2: without
`TRANSPARENCY_SIGNING_KEY` activation fails with `503` instead of publishing a
device whose proof nobody can verify. Rotating that key changes the operator
identity; the client and the witness pin it, so rotation is a deliberate
operation (new witness file and client re-activation), never an automatic
acceptance of a new key.

What the client checks before trusting a device (`verifyDeviceProof`):

- the line is **exactly** the one for that account and that device —
  `account|device:<id>|<identity_key>|<signing_key>|` — not just "somewhere in
  this text the expected key appears". The `deviceId` is chosen by the client and public, so a
  hostile account can publish a device with the same id and its own keys; a
  substring check would accept that line, which is signed and included, as if it
  were the peer's. This is the whole point of binding the leaf to the account;
- the proof is well formed: integer index inside the tree, `left`/`right` sides
  and SHA-256 hashes, so a malformed structure is rejected instead of being
  interpreted;
- the line walks up to the snapshot root and the snapshot is signed by the
  operator key pinned on first use;
- the leaf's **state** is checked, not just its presence: the directory keeps
  history, so a revoked device is still in the tree. A `revoked:<date>` leaf is
  a valid proof of retirement, not a forged proof; the caller decides whether to
  prune it (send) or refuse a new session (receive);
- the snapshot is **not older** than the last one this device already used;
- and, when the root changed, that the new snapshot **contains** the old one: the
  client asks `GET /api/transparency/keys/consistency?from=<id>&to=<id>` and
  verifies the RFC 6962 consistency proof against the two signed roots it holds.
  This is what stops a second history: the operator can sign two coherent
  directories, but cannot make one contain the other without a hash collision.
  The same proof is what the witness checks on `--check`, so it no longer depends
  on comparing files whose integrity the operator controls.

Still missing, and not claimed anywhere else: a witness that is not the operator
(§13), and the equivalent proof for the *catalogue* log — the key directory is
what a client needs; the catalogue has no client-side verifier yet.

That failure is closed on purpose, and an operator should know what it looks
like: if the instance is restored from a backup older than a snapshot the client
already used, the client will refuse to continue with that peer and say so
(`the directory … does not continue the one already verified`). The way out is to activate
the device again in that browser, which starts the anchor from scratch — the same
trust-on-first-use it had the first time.

The snapshot is created once a day, and **device-directory changes refresh it**
at that moment: a new device, a different identity, a reactivation and a
revocation. A v1 slot rotation appends a log line but does not force a new
snapshot; it becomes visible with the next daily one.
Without that, the latest snapshot kept the old line and peers could not verify
the new one until the next day. The witness now exists, but it is the operator's
own: because the signature is theirs, one operator can sign two coherent
histories and both would verify. What catches that is someone keeping the roots
they saw. `npm run
transparency:witness` fetches `/api/transparency` and `/api/transparency/keys`,
checks every signature and both hash chains, and appends one line per snapshot
(`id`, `createdAt`, `merkleRoot`, `previousRoot`, `itemCount`, `signature`,
`publicKey`, `seenAt`) to a JSONL file; `--check` re-verifies without writing and
fails if a pinned root changed, a signature changed, the operator public key
changed, a log stopped publishing snapshots or a chain broke. The operator key is
pinned from the first snapshot the witness sees; rotating it is a deliberate
operation that needs a new witness file or an explicit human decision, never an
automatic acceptance of a new key. The daily `testigo` workflow runs it, **recovers the file from the
previous successful run** (otherwise the comparison would only span the
snapshots of one day, which is useless for detection) and keeps it as an
artifact; if there is history and it cannot be recovered, the run fails instead
of pretending it is the first day. An artifact only counts as evidence if it is
also copied **outside** the instance: an artifact that only the witness holds is worth nothing once the
witness is the one being watched. The consistency proof already joins every new
root to the one the witness pinned, even if the pinned snapshot has left the
API's twenty-snapshot window. Until the external copies exist, the log still
detects substitution only the day somebody diffs two roots; §2's bundle
signature is what makes a substitution visible to a client that checks it.

What does exist is the out-of-band check: `v2SafetyNumber` hashes every device
of both sides **and the two account ids**. Each side is a header with the account
id followed by NUL-separated `deviceId|identityKey|signingKey` lines (sorted by
device id); the two sides are joined by a NUL and iterated SHA-512 5200 times
into the 60 digits the interface shows. Adding a device changes the
number, so a comparison made before stops being valid — which is the point.
The first comparison is still trust-on-first-use: a server that substitutes the
list before anyone compares is not detected by the number alone. The interface
stores the last compared value per person and blocks when it changes.

## 8. Client trust

Anything the server serves runs with the user's keys. Mitigations: strict CSP
with nonces, no third-party scripts, signed releases with SBOM and provenance,
and — the real fix — reproducible builds plus a native client later. Until a
user can verify the build they run, v2 protects against a passive or database-
level adversary, not against an operator who ships malicious JavaScript. This is
documented in `/techdoc` and must not be sold otherwise.

**Two more limits of the local state.** AES-GCM proves each record is intact and
was written with that key; it does not prove it is the *newest* record. An
attacker who keeps a copy of an older device state and can put it back (a
restored profile, a cloned disk) would roll the ratchet back — a counter inside
the same store rolls back with it, so real freshness needs an external anchor or
hardware. And the state is shared by every tab, so `withLock` requires
`navigator.locks` and **fails** without it rather than running unprotected: a
ratchet two tabs write over each other ends with a conversation that silently
stops decrypting, which is worse than saying the browser cannot do it.

**XSS is the same limit, and it is worth saying plainly.** The device key stored
in IndexedDB is non-extractable, so a script cannot export it; it can still ask
the browser to *use* it, decrypt the open thread and exfiltrate the plaintext.
The local cache of decrypted messages (§5) is encrypted with the same key and has
the same property. The CSP, the absence of third-party scripts and the encrypted
state raise the cost; they do not turn XSS into a non-event.

### Recovery and trust reset

The protocol does not hide a key change: it stops. Recovery is a deliberate
operation, not an automatic acceptance of the new keys.

- **The peer changed device or keys.** Sending and receiving fail with a
  verification error, because the pinned `(identity, signing)` pair no longer
  matches. The user compares the new safety number (§7) over another channel;
  the interface offers “I have compared the new fingerprint and want to continue”, which
  calls `forgetPeerV2` for that account. That removes the peer's sessions, pins,
  verification marks and `knownDevices` entries, but keeps this browser's own
  identity. The next send pins the new device and establishes a new session.
- **The device was revoked.** A valid revocation proof prunes it on send. On
  receive, a pending message may still open with the session it already had, but
  a pre-key cannot create a new session. Reactivating the same device id requires
  the account password and new keys; peers see a new fingerprint.
- **The server publishes different keys for this browser.** Before using the
  device, the client compares the server's own-device list with the local
  identity and signing keys. A mismatch disables v2 for that browser and tells
  the person to activate it again from “My account”; it is not silently accepted.
- **Browser data was lost or restored from an old profile.** The private ratchet
  state is gone, so the history that device had decrypted is unreadable. The
  user activates a new device; peers see a new safety number and must compare it.
- **The operator signing key was rotated.** The operator key is pinned on first
  use by the client and the witness. Rotation is a planned operation: it needs a
  new witness file and reactivation of the clients; an automatic acceptance
  would defeat the pin.
- **The database was restored from a backup older than a snapshot the client
  already used.** The client refuses to continue because the new snapshot does
  not contain the old root. Reactivating the device starts the directory anchor
  from scratch, with the same TOFU trust as the first activation.

## 9. Metadata

v2 does not hide who talks to whom. The server still stores the pair in
`dm_threads(user_a, user_b)` and `requests(requester_id, owner_id)`, and the
*sealed sender*, anonymous-mailbox and batching work that would remove it is a
protocol change, not a hardening pass. What the implementation does reduce:

1. Retention: a v2 envelope is part of its message and disappears with it (and
   with the account); there is no separate mailbox with its own clock.
2. Message size: padded to 256-byte blocks inside the sealed record (§4),
   so the length only narrows the message to a bucket.
3. Conversation ids: `request:` uses the request id; `dm:` is derived from the two account ids (sorted), not random. Logs store the route template, not the ids.
4. Request logs store the route template (`/api/direct/:userId`), not the id;
   nginx does the same with `$wb_log_uri` and does not log the `Referer` (§9.1).
5. The one-time-key claim keeps two independent quotas (caller and target)
   instead of a `caller:target` key in the `throttle` table (§9.1).
6. Notifications that identify another person keep their text in the in-app
   inbox, but the email and push copies carry a generic text and an opaque
   `/api/notifications/<id>/go` link whose destination is an internal page that still requires the session for any action
   (§9.1). `device_one_time_keys_used` still does not record who claimed a key.
7. Sealed sender, batching and delay: still evaluated; each costs latency and
   abuse control. Removing the pair from the database requires the mailbox
   design: two opaque mailbox ids derived from the pairwise ECDH secret, a
   sealed sender, and unlinkable tokens for quota and delivery, so that the
   server routes without knowing either account.

### 9.1 What the reductions do and do not cover

The log and notification changes remove *copies* of the graph that used to leak
to third parties (the mail provider, the push service, the journal) and to
anyone reading a log. They do not remove the two tables above: an operator with
access to the database still sees the pair. That is the honest limit of v2.

## 10. Migration

0. While both protocols coexist, a client **tries v2 first**. If the peer has
   any device, the message goes out **only** in v2: shipping a v1 copy as well
   would hand the server a static-key ciphertext of every message, which is the
   hole v2 exists to close. v1 envelopes are produced only while this browser
   has not activated v2 or the peer has no device; the server refuses a v1-only
   message once the peer has a v2 device. This keeps the rollout non-breaking
   without keeping the weaker copy around.
1. Clients publish a device bundle on first use. v1 `user_keys` rows are **not**
   converted into v2 devices: they remain v1 slots until the account activates a
   real v2 device.
2. A thread uses v2 as soon as the other person has a device (0); while nobody
   on the other side has one, it stays on v1. Both formats coexist; the server
   stores and returns either.
3. A message is never re-encrypted in place: rewriting ciphertext would break
   the ratchet.
4. v1 is removed once no thread has produced a v1 envelope in 90 days. The
   switch is `E2E_V1_SUNSET`: an ISO date after which the server answers `410`
   to any message carrying a v1 envelope. It is not silent — the maintenance
   report counts `legacyV1Messages` (v1 envelopes in the last 30 days) so the
   date is set with numbers in hand, not by hope.

**Anti-downgrade rule.** The server chooses which envelopes it returns, so it
can always try to keep a thread on v1 — where it can forge senders and read
history after a seizure. Therefore:

- once both devices have published a bundle, the thread is **v2 only**; a
  missing one-time key is a visible `409` and a retry, never a fall back;
- the **client** remembers the devices it pinned for each peer. If the server
  returns an empty list, or omits a pinned device, an empty list is not «the
  peer has no device»: it is an error unless the missing device comes with a
  valid inclusion proof of its revocation. The server-side rule is a second
  line, not the only one, because a hostile server can ignore its own rules;
- v1 remains available while this browser has not activated v2 or the peer has
  no v2 device, including new threads; there is no per-thread age gate. Once the
  peer has a device, the server refuses a v1-only message, and the client never
  falls back to v1 after a missing or invalid directory proof;
- the server refuses v1-only messages once the peer has a device. The client
  still decrypts v1 envelopes for threads that legitimately have them; the
  anti-downgrade enforcement lives on the server, not in the receiving client.

## 11. Acceptance tests

Required before calling v2 done:

- handshake between two devices, including the one-time key being consumed once;
- replay rejected; out-of-order accepted within the cap; beyond the cap
  rejected with a clear error;
- tampered body fails; body moved to another conversation fails;
- a bundle with a swapped identity key or a swapped one-time key is rejected
  before any session is opened;
- two messages of different lengths inside one 256-byte block produce
  ciphertexts of the same size;
- a fresh device cannot read a session it was not part of;
- after `forget`, messages cannot be decrypted with the old state;
- the server never stores plaintext or private keys (schema assertion);
- the client refuses a directory snapshot older than the one it already used,
  one that does not contain it, and a valid proof from another account with the
  same device id;
- a consistency proof generated on the server verifies with the client's own
  implementation for every pair of sizes up to nine leaves, including powers of
  two, odd sizes and the single-leaf tree;
- client verification of a peer's device key against the committed root;
- a valid revocation proof prunes the device on send, while a pending message
  from that device only opens with an existing session; a pre-key from an
  omitted or revoked device cannot establish a new one;
- the server cannot swap the local device's public keys without the client
  disabling v2;
- a claimed one-time key cannot be republished after a lost response (v75
  tombstone), and an interrupted publication does not reuse the old batch;
- an IndexedDB transaction that aborts is not treated as a saved state;
- the anti-downgrade envelope check is repeated inside the transaction that
  writes the message;
- the witness orders snapshots by `itemCount` and rejects a rollback even when
  the dates are forged.

## 12. The ratchet library

The v2 ratchet now has two implementations:

- **vodozemac 0.12** (Rust, maintained) is the backend for new and migrated
  sessions. The project-owned `wasm-bindgen` wrapper lives in
  `src/lib/vodozemac/`; it uses `libolm-compat` to import existing account and
  session pickles. The client migrates explicitly from “My account”; the rollout
  cohort is compiled into the client bundle (`NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT`,
  `all` by default since 1.3.1 by operator decision, overridable with repository
  variables).
- **libolm 3.2.15** remains only as the receive-only legacy path for historical
  sessions and for browsers that have not migrated yet.

libolm was the original choice over writing a ratchet here, and it remains the
weakest historical link:

- **libolm is deprecated upstream.** Matrix rewrote it in Rust as
  [vodozemac](https://github.com/matrix-org/vodozemac) and recommends migrating.
  libolm is C/C++ — not memory-safe — and has had CVEs (CVE-2021-34813,
  CVE-2021-44538).
- No post-quantum protection. Signal has PQXDH and a post-quantum ratchet; this
  does not, so recorded traffic is exposed to a future quantum adversary.
- The `checksums.txt` that `scripts/olm-assets.ts` verifies **ships inside the
  same package**: it catches a corrupted or partially altered file, not a fully
  compromised `node_modules`. What pins the package itself is `npm ci` with the
  lockfile and the registry's integrity hashes.

The wrapper is path-normalized for reproducible WASM builds; its reference hash
is verified in CI and at release time, and each release attaches a CycloneDX SBOM
of its Rust dependencies. The migration preserves identity and sessions and
keeps a receive-only libolm fallback until a continuity probe is possible.

**This repository's binding, envelope format, directory rules and trust layer
have not had an independent cryptographic audit.** libolm has been audited;
that audit does not cover this code. Tests, code review and the threat model
above are necessary, but they are not a substitute for an external audit. The
code being deployed and the rollout being active are not an approval. Until the
external review is closed, this document must not claim "as strong as Signal":
the ratchet is comparable, and the layer around it is not.

## 13. Where the implementation stands

Shipped in this release:

| Piece | Where | Tested in |
|---|---|---|
| vodozemac backend: account, pre-key session, encrypt/decrypt, OTK, pickles, libolm import | `src/lib/e2e-ratchet.ts`, `src/lib/e2e-libolm.ts`, `src/lib/e2e-vodozemac.ts`, `src/lib/vodozemac/` | `scripts/vodozemac-contract.ts`, `tests/e2e-ratchet.test.ts`, `vodozemac:interop` in CI |
| libolm→vodozemac migration and identity recovery | `src/lib/e2e-migration.ts`, `src/lib/e2e-v2-migrate.ts`, `src/lib/e2e-recovery.ts` | `tests/e2e-v2-migrate.test.ts`, `tests/e2e-recovery.test.ts`, `vodozemac:migration`/`client-migration` |
| v2 messages over vodozemac with legacy fallback | `src/lib/e2e-v2-device-v2.ts`, `src/lib/e2e-v2-chat.ts` | `scripts/vodozemac-v2-message.ts`, `e2e/vodozemac-migration.spec.ts` in CI |
| Signed `state_generation` checkpoint (schema v86) rejects a stale local state | `src/lib/db/migrations.ts`, `src/lib/repo/devices.ts`, `src/lib/e2e-v2-migrate.ts` | `tests/devices.test.ts`, `tests/e2e-v2-migrate.test.ts` |
| Rollout cohort and WASM runtime integrity | `src/lib/e2e-rollout.ts`, `src/lib/vodozemac-runtime.ts` | `tests/e2e-rollout.test.ts`, `tests/vodozemac-runtime.test.ts`, release workflow |
| Reproducible WASM (path-normalized) and Rust SBOM | `scripts/vodozemac-build.ts`, `src/lib/vodozemac/wasm.sha256`, `.github/workflows/release.yml` | strict hash in CI/release; `cargo audit`; `rust-sbom.cdx.json` |
| libolm wrapper: account, pre-key session, encrypt/decrypt, `pickle`, bundle and one-time-key signatures | `src/lib/e2e-v2.ts`, `src/lib/e2e-v2-format.ts` | `tests/e2e-v2.test.ts` |
| Sealed record: padding to 256 bytes and conversation inside the ciphertext | `src/lib/e2e-v2.ts` | `tests/e2e-v2.test.ts` |
| Server-side Ed25519 verification of bundle and keys | `src/lib/ed25519.ts` | `tests/devices.test.ts` |
| Device registry, gated publishing, one-time keys handed out once, pruning, revocation | `src/lib/repo/devices.ts`, migrations v70 and v75 | `tests/devices.test.ts` |
| Claimed one-time keys leave a tombstone (`device_one_time_keys_used`) and cannot be republished | `src/lib/repo/devices.ts`, migration v75 | `tests/devices.test.ts` |
| `PUT/DELETE /api/account/devices/:deviceId`, `GET /api/users/:id/devices`, `POST …/devices/:deviceId/claim` | `src/app/api/**/devices*` | the static scan in `tests/route.test.ts` (wrapper, quota and origin for every route file) plus the repository behind them in `tests/devices.test.ts` |
| Device keys in the signed key directory | `src/lib/transparency.ts` | `tests/key-transparency.test.ts` |
| Envelopes carried inside each message (v1 slot or v2 device), refused from outsiders | `src/lib/repo/shared.ts`, `requests.ts`, `direct.ts`, migration v71 | `tests/message-v2.test.ts` |
| Client: open the device, send to every device, decrypt and remember what was read, pin peers (the **full pair**, identity and signing key, on both the send and the receive path) | `src/lib/e2e-v2-device.ts` | `tests/e2e-v2-device.test.ts` |
| Server cannot swap the keys of the local device without the client disabling v2; the account page shows the mismatch | `src/lib/e2e-v2-device.ts`, `src/components/account-settings.tsx` | `tests/e2e-v2-device.test.ts` |
| Device state at rest: `AES-GCM` with a non-extractable key in IndexedDB | `src/lib/e2e-v2-idb.ts` | `tests/e2e-v2-idb.test.ts` |
| Safety number over **all** devices of both sides, iterated SHA-512 (5200) | `src/lib/e2e-v2-safety.ts` | `tests/e2e-v2-safety.test.ts` |
| Client check that a device is in the signed directory (mandatory: without proof no session is opened; inclusion proof + snapshot signature, signer pinned) | `src/lib/e2e-v2-directory.ts`, `GET /api/users/:id/devices/:deviceId/proof` | `tests/e2e-v2-directory.test.ts`, `tests/e2e-v2-device.test.ts` |
| One-time keys replenished on their own when the device runs low | `src/lib/e2e-v2-device.ts` | `tests/e2e-v2-device.test.ts` |
| Cap that keeps the fan-out affordable: 5 devices per account | `src/lib/repo/devices.ts` | `tests/devices.test.ts` |
| Device state serialised across tabs (`navigator.locks`), re-read inside the lock | `src/lib/e2e-v2-chat.ts` | `tests/e2e-v2-locks.test.ts` |
| libolm copied to `/olm/` only if it matches the package's own `checksums.txt`, and `olm.js` loaded with SRI | `scripts/olm-assets.ts`, `src/lib/olm-runtime.ts` | `tests/olm-integrity.test.ts` |
| Anti-downgrade: once both sides have a device, a v1-only message is refused; the client blocks v1 if it ever pinned a device, and a hidden pinned device needs a valid revocation proof | `src/lib/repo/shared.ts`, `src/lib/e2e-v2-device.ts`, requests and direct messages | `tests/message-v2.test.ts`, `tests/e2e-v2-device.test.ts` |
| Bridge for the interface: v2 first, v1 only for peers without a device, decrypt what arrives, activation | `src/lib/e2e-v2-chat.ts`, `src/components/account-settings.tsx`, both message dialogs | `tests/e2e-v2-device.test.ts` |
| v2 accepted by exchange **and** direct messages, with the recipient device checked server-side | `src/lib/repo/requests.ts`, `src/lib/repo/direct.ts`, `src/lib/repo/shared.ts` | `tests/message-v2.test.ts` |
| libolm served from `/olm/` and loaded at runtime, with `wasm-unsafe-eval` in the CSP | `scripts/olm-assets.ts`, `src/lib/olm-runtime.ts`, `src/proxy.ts` | smoke run in a real browser |
| Per-request size budget: one envelope per device, checked against the 64 KiB JSON limit before touching the ratchet | `src/lib/request-limits.ts`, `src/lib/e2e-v2.ts` | `tests/e2e-v2.test.ts` |
| Account deletion revokes and removes v2 device rows, one-time keys and leaves tombstones in the directory | `src/lib/repo/account.ts` | `tests/key-transparency.test.ts` |
| Sunset switch for v1: a date after which v1 envelopes are refused with `410`, and a count of what is left | `src/lib/repo/shared.ts`, `src/lib/repo/maintenance.ts` | `tests/message-v2.test.ts` |
| Account device list: the owner sees their devices and can revoke one; a browser without a device is told in «My account» that it cannot read v2-only messages | `src/components/account-settings.tsx`, `GET /api/account/devices`, `DELETE /api/account/devices/:id` | the static scan in `tests/route.test.ts` |
| Witness: pins catalogue and key roots, verifies signatures and chains, orders by `itemCount`, `--check` fails on a rewritten root, a forged date or a missing snapshot | `src/lib/witness.ts`, `scripts/witness-roots.ts`, `.github/workflows/testigo.yml` | `tests/witness.test.ts` |

How far the interface goes: activating v2 in “My account” publishes the device.
Exchanges and direct messages **prefer v2 and send only v2** when the peer has
a device, falling back to v1 —one envelope per slot, no ratchet— only while this
browser has not activated v2 or the peer has none (§10). They decrypt whatever
arrives, so the rollout does not cut anyone off, and the thread shows the device
safety number (§7) next to the v1 one.

Not implemented yet, and therefore **not** claimed by the documentation: a
witness that is not the operator (§7 — the script exists, the independent copy is
a human step), the consistency proof for the catalogue log (§7), v1 actually
being switched off (the switch exists, the date is an operator decision), a
continuity probe for migrated sessions (the legacy fallback remains until then),
safe compaction of OTK tombstones, an independent root for the WASM/JS manifest
(the reproducible hash and Rust SBOM improve verifiability), a full rollback
proof for a complete device+meta restore (the signed checkpoint detects it and
fails closed, but an external root is still needed), and an independent
cryptographic audit of this binding and protocol (§12).

## 14. Change control

`wanderbibliothek:v2`, the envelope fields and the `conversation` strings are
part of the protocol. Changing them requires a new version, dual-read in both
clients, and an entry here.

### Revision history

- **1.3.7** (14 December 2026): no wire-format change. Hardening from the
  encryption and message-exchange audit: cached plaintext is bound to sender
  and device, v2 UI no longer depends on v1 keys and paginates older v2
  messages, safety-number changes block sending, libolm pre-keys recheck the
  directory, new devices are created with vodozemac, v1 history survives key
  rotation and minor cache/OTK/directory issues are fixed.
- **1.3.6** (13 December 2026): no wire-format change. Adds interrupted-save and
  restore/replay tests, a local libolm/vodozemac session-id continuity check and
  pinned WASM/JS reference hashes in the bundle.
- **1.3.5** (12 December 2026): no wire-format change. A pre-key whose
  application payload is invalid no longer loses the inbound session after the
  OTK is consumed; the session is persisted before the payload is validated.
- **1.3.4** (12 December 2026): no wire-format change; documentation-only
  release. It records the active vodozemac rollout, the reproducible WASM hash,
  the Rust SBOM and the pending external audit.
- **1.3.3** (12 December 2026): no wire-format change. The decryption fallback
  only discards an imported session that has not yet decrypted; a message from
  an old libolm session cannot remove a new vodozemac session. The WASM build is
  path-normalized and its reference hash is verified in CI and release.
- **1.3.2** (12 December 2026): no wire-format change. Decryption fallback and
  recovery fixes: a migrated session recovered through libolm discards the
  broken vodozemac session, and identity recovery is persisted across reloads.
- **1.3.1** (12 December 2026): no wire-format change. The vodozemac backend and
  migration are enabled by default at build time; the cohort flag stays an
  operator decision embedded in the client bundle.
- **1.3.0** (12 December 2026): the Olm envelope format does not change. Device
  publication accepts an optional signed `state_generation` checkpoint
  (`wanderbibliothek:v2:state|<device_id>|<generation>`) to reject a stale
  local state; clients that omit it keep working. The release also ships the
  vodozemac backend and its migration, offered only when the operator enables
  the rollout cohort (off by default).
- **1.2.4** (8 December 2026): no wire-format change. Account export requires
  the password and, with 2FA, the code; the session-only `GET` was removed.
  Revoking a device with more than one active re-authenticates, while removing
  the last device stays available for lost-device recovery. Reader-directory
  activity is month-level and shared works require mutual follows; list notes
  are owner-only. Account deletion removes the newsletter, export includes it,
  and HMAC master keys fail closed in production.
- **1.1.11** (4 December 2026): no wire-format change. The release workflow
  emits container provenance with `slsa-github-generator`, so `slsa-verifier`
  can validate the published image in addition to cosign.
- **1.1.10** (4 December 2026): no wire-format change. The project page is
  rewritten in the three languages with more precise privacy, reciprocity and
  language claims. `/techdoc` becomes a short overview that points to
  `DOCUMENTATION.md`, now the full reference (routes, data, security,
  environment, tests and operations).
- **1.1.9** (4 December 2026): no wire-format change. The fediverse account
  moves to `@wanderbibliothek@openbiblio.social`; the site's `<link rel="me">`,
  the JSON-LD `sameAs` and the footer link now point there so the new profile
  can be verified.
- **1.1.8** (3 December 2026): no wire-format change. Deployment hotfix:
  the pre-deploy backup now runs before `image.env` is rewritten, so the
  backup guard verifies the image that is still active.
- **1.1.7** (3 December 2026): no wire-format change. Documentation audit
  (v1/v2 threat models, DM ids, safety number, envelope/device details),
  secret-rotation and nginx/bootstrap fixes, and the impact/validation tooling
  added around the repository.
- **1.1.6** (1 December 2026): metadata minimisation without a wire-format
  change: request logs store route templates and nginx drops the `Referer`; the
  one-time-key claim no longer writes a `caller:target` quota key; the login
  attempt counter no longer stores an account+IP key; and email or push
  notifications that identify another person use a generic text and an opaque
  `/api/notifications/<id>/go` link. Direct-message notifications now point to
  the `/mensajes` inbox and store no sender, and a regression test enforces
  `private: true` on peer notifications. The pair remains in `dm_threads` and
  `requests` (§9.1). No change to `wanderbibliothek:v2`, the envelope fields or
  the conversation strings.
- **1.1.1** (25 November 2026): documentation correction for the v75 one-time-key
  tombstone, revocation versus pending messages, trust reset, the 500-message
  local cache, the real v1 fallback rule, updated acceptance tests and the
  vodozemac migration path. No wire-format change.
- **1.1.0** (25 November 2026): first stable v2 release; schema v75.
