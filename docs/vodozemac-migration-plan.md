# Vodozemac migration plan: libolm to maintained ratchet

- **Status:** draft for review; C1 is closed with the report in
  [`vodozemac-c1-report.md`](./vodozemac-c1-report.md). C2.1 backend adapter and
  runtime, C2.2 account/session migration/trust and C2.3 persistence/recovery
  are implemented. See [`vodozemac-c2.1-report.md`](./vodozemac-c2.1-report.md),
  [`vodozemac-c2.2-report.md`](./vodozemac-c2.2-report.md),
  [`vodozemac-c2.3-report.md`](./vodozemac-c2.3-report.md),
  [`vodozemac-c2.4-report.md`](./vodozemac-c2.4-report.md) and
  [`vodozemac-c2.5-report.md`](./vodozemac-c2.5-report.md). C2.4 deja la
  integración y el camino de mensajes v2; C2.5 está cerrado con flags, runbook,
  cohortes y drill de rollback. C2.6 está en revisión y **no aprobado**; ver
  [`vodozemac-c2.6-report.md`](./vodozemac-c2.6-report.md),
  [`vodozemac-c2.6-audit-package.md`](./vodozemac-c2.6-audit-package.md) y
  [`vodozemac-closure-matrix.md`](./vodozemac-closure-matrix.md).
  **Nota operativa (2026-12-12):** C2.6 sigue sin aprobación externa. La
  release 1.3.1 activó `all` por decisión del operador; 1.3.2/1.3.3 corrigieron
  el fallback, la recuperación y la reproducibilidad. Este plan conserva el
  estado original de la revisión.
- **Document order:** 1 of 2 — this migration starts the update; the federation
  plan is the second document.
- **Date:** 2026-12-08
- **Scope:** migration of the client-side E2E ratchet from libolm to vodozemac,
  with dual-stack history and a forward-only device migration.
- **Audience:** maintainers, client implementers, security reviewers and
  instance operators.
- **Related:** [`e2e-protocol-v2.md`](./e2e-protocol-v2.md) (current protocol),
  [`federation-plan.md`](./federation-plan.md) (federated messaging and
  exchanges), `src/lib/e2e-v2.ts`, `src/lib/e2e-v2-device.ts`,
  `src/lib/e2e-v2-chat.ts`, `src/lib/e2e-v2-idb.ts` and
  `src/lib/olm-runtime.ts`.

## 1. Executive summary

libolm is deprecated, C/C++ and has had CVEs. The project already documents
vodozemac as the migration target (`docs/e2e-protocol-v2.md` §12). This document
makes that migration an independent project and the prerequisite for federated
DMs and exchanges.

Invariants:

- No new cryptographic primitive: vodozemac replaces libolm as the
  implementation of the same Olm/Double Ratchet family.
- The server never receives private keys and never decrypts.
- New sessions never use libolm after the cutover.
- Old v2 history remains readable during the transition; it is never
  re-encrypted in place.
- The local device state remains encrypted at rest with the existing
  non-extractable IndexedDB key.
- A failed migration must not silently fall back to libolm for new sessions.
- Migrated devices are forward-only; rollback is a client release, not a
  per-device downgrade.

The migration is deliberately independent from federation. Catalogue,
instance identity and signed transport can proceed in parallel; federated DMs
and exchanges are blocked until this plan is complete and audited.

### 1.1 Position in the update plan

**If only one workstream starts now, it is this migration.** The recommended
order is:

| Order | Workstream | Can start | Blocks |
|---|---|---|---|
| 1 | Vodozemac migration (C1, C2.1–C2.6 and C3) and audit | now | federated DMs and exchanges |
| 2 (parallel) | Federation catalogue, instance identity, signed transport and admin (F0–F4) | now; it does not depend on the ratchet | DMs/exchanges still need it |
| 3 | Federated DMs (F5–F7) | after C2.6 and F6 | federated exchanges |
| 4 | Federated exchanges (F8–F9) | after federated DMs | — |
| 5 | Federation hardening, witness, defederation and final audit (F10) | after exchanges | production |

Rules:

- Catalogue federation **may ship before this migration**; federated messaging
  may not.
- Federated DMs/exchanges must not be enabled while new sessions can still use
  libolm.
- The external migration audit and the federation review are separate gates,
  both required before DMs/exchanges.
- If capacity is limited, the migration goes first and federation foundations
  wait; if there is a second workstream, it is catalogue/identity, not DMs.

## 2. Review findings

The earlier federation draft treated the ratchet migration as a later cleanup.
Reviewing the actual code and the v2 protocol surfaced these corrections:

| # | Finding | Correction |
|---|---|---|
| 1 | Migration was buried inside the federation plan. | Extracted to this independent plan, with its own ADR, work packages and release. |
| 2 | Wire compatibility with libolm was assumed. | A spike must produce a producer/consumer matrix before choosing v2-compatible or v3. |
| 3 | Pickle/session import was assumed. | The plan has an explicit import path and a new-device fallback. |
| 4 | Reusing a device id with different keys would be unsafe. | Identity keys must match; otherwise a new device is published, the old one revoked and the safety number changes. |
| 5 | An old client could overwrite a newer state. | Older clients must fail closed on a newer `stateVersion`. |
| 6 | Per-device rollback was implied. | Migrated devices are forward-only; rollback is a client release, not a state downgrade. |
| 7 | v3 capability could be hidden by a hostile server. | If v3 is needed, the capability must be bound into the signed bundle/leaf and remembered by clients. |
| 8 | WASM supply chain was not specified. | Pin the wrapper and toolchain, commit hashes, SRI/SHA-256, SBOM and license notices. |
| 9 | Safety-number changes were not handled. | If keys change, the UI must force re-verification and explain the change. |
| 10 | Dual-stack session state was underspecified. | Each session stores its library and protocol; pins remain shared. |
| 11 | The audit scope was vague. | Audit the wrapper, pickles, state migration, v3 changes and WASM chain separately from federation. |
| 12 | Federation could start DMs on libolm. | Federation DMs/exchanges are gated on C2.6 and this plan's audit. |
| 13 | One session slot per peer/device would lose old history if a libolm session cannot be imported. | Keep a separate `legacySessions` map for libolm sessions that are receive-only; new sends use `sessions` (vodozemac). |
| 14 | A server-side libolm sunset is not enforceable if v2 is wire-compatible and the server cannot tell which library produced an envelope. | In wire-compatible mode the sunset is a client-release policy plus metrics; if server enforcement is required, add a signed library capability and a protocol rule. |
| 15 | Safety-number semantics after migration were unstated. | If identity keys are preserved, the safety number does not change; a new device identity changes it and forces re-verification. |

### 2.1 External security audit response

An independent document review produced 29 findings. This plan accepts them as a
design review, not as a certification. They are grouped here with the required
evidence and the section where the plan now addresses them.

**Critical blockers**

| ID | Finding | Required evidence or change | Section |
|---|---|---|---|
| A01 | Importing a session does not prove it can continue the conversation. | Distinguish imported-validated, imported-not-continuable, unimportable and history-only sessions. Require bidirectional continuation evidence: send/receive chains, counters, skipped keys, pre-key and out-of-order messages. Production migration uses a trial continuation with a new-session fallback. | §7, §8, §9, §13 |
| A02 | The new-identity fallback is not a transactional recovery. | Persist and resume a recovery state machine: pending, identity-generated, published, old-revocation-pending, completed, blocked. Publish-before-revoke, idempotency and reconciliation with the server device list. | §7, §8, §14 |
| A03 | A failed dual decryption can mutate ratchet state. | Decrypt on a cloned/pickled working session; persist only on success. A failure in the active or legacy backend must not alter the other or leave partial state. | §7, §8, §13 |
| A04 | Local IndexedDB atomicity does not cover the server. | Persist pending operations (publish, revoke, OTK, migration) with operation ids and idempotency; reconcile against the server on startup and after network errors. | §7, §8, §14 |

**High findings**

| ID | Finding | Required evidence or change | Section |
|---|---|---|---|
| A05 | Safety-number semantics contradict the v3 capability set. | Keep the safety number based on the device identity keys. Track protocol capabilities separately, signed and persisted. If the semantics ever change, version it and tell the user. | §7, §10 |
| A06 | Anti-downgrade capability is not persisted. | Store observed peer capabilities in the encrypted device state, keyed by logical actor/device; reconstruct from the signed bundle and key-directory proof. Hiding a previously seen capability is an error. | §7, §10 |
| A07 | `legacySessions` semantics are too narrow. | Define receive-only, not immutable: a legacy session may advance when an old client sends. It is never used to send. Define lifecycle and removal. | §7, §8, §14 |
| A08 | Lock scope and exclusion are underspecified. | Document `navigator.locks` scope, tabs/workers, suspended tabs, abandoned locks, and require the lock for every state read-modify-write (send, receive, migrate, recover, OTK, device changes). | §8 |
| A09 | OTK lifecycle is underspecified. | Add a state machine: generated, pending-publish, published, claimed, consumed, unknown/network, expired. Reconcile by server count/tombstones; never revive a claimed key. | §8, §13 |
| A10 | Rollback is too narrowly defined. | Add a client/state compatibility matrix and separate rollback for frontend, server, schema, IndexedDB, identity, session and unsynced messages. | §14 |
| A11 | The threat model under-covers local migration. | Add malicious extensions, compromised local storage, corrupted pickles, state manipulation, concurrent client versions and XSS session use to the threat model. | §4 |
| A16 | Reproducible builds are optional. | Make them a requirement or document the limitation and compensate with pinned toolchain, provenance, signed artifacts and source-to-artifact comparison. | §11 |
| A17 | WASM memory management lacks acceptance criteria. | Long-session, repeated-open/close, failure, free and reinitialization tests. Do not promise secure erasure the runtime cannot guarantee. | §11, §13 |
| A18 | Fail-closed behavior is defined only globally. | Define behavior per failure: WASM load, integrity, init, crypto operation, session corruption and persistence failure. | §8, §14 |
| A19 | Tests do not cover migration mid-conversation. | Add peers migrating at different times, messages in flight, old/new clients and pending pre-key messages. | §13 |
| A20 | Crypto concurrency is not tested. | Add concurrent send from two tabs, receive while sending, concurrent persistence, shared-session updates and interrupted recovery. | §13 |
| A21 | Identity regression tests are missing. | Add identical/different identity or signing keys, revoked, substituted, duplicated, stale directory and inconsistent transparency. | §13 |
| A22 | No independent reference vectors. | Build a versioned corpus of inputs, outputs, versions, serialization and verification results, used by CI and the auditor. | §11, §13 |
| A24 | ADR-0006 must decide, not restate questions. | ADR must resolve compatibility target, session-import meaning, migration validity, identity fallback, old-client policy, wrapper requirements and accepted risks. | §16 |
| A26 | Audit closure criteria are missing. | Critical findings block; high findings require fix or formal acceptance by security owner; medium have owner/date; record audited code/artifact versions. | §15 |
| A27 | History recoverability is not a matrix. | Define and show what is preserved: cached plaintext, old envelopes with imported session, old envelopes with legacy session, pending messages, lost-device history. | §14 |
| A28 | The role of the account password is ambiguous. | State explicitly: password authenticates to the server and authorizes a new device; it does not derive or recover E2E private keys. | §8, §14 |
| A29 | Restoring an old local state is not detected. | Add a monotonic state generation, last-known server/device state and reconciliation. An older local state must fail closed, not silently roll back the ratchet. | §7, §8, §14 |

**Medium findings**

| ID | Finding | Required evidence or change | Section |
|---|---|---|---|
| A12 | `RatchetBackend` lacks a formal contract. | Document pre/postconditions, state mutation, error taxonomy, concurrency and freed-handle behavior. | §6 |
| A13 | Engine session ids are treated as universal ids. | Separate logical peer/device identity, local storage key and engine session id. Never use the engine id as a storage key. | §6, §7 |
| A14 | Retention of old accounts/sessions is date-only. | Define verifiable retention: old messages resolved, peers migrated, sunset reached, recovery path documented. | §14 |
| A15 | Metrics can leak sensitive labels. | Allow only result/reason/lib/protocol/version labels; no user, device, conversation, key, pickle or envelope content. | §14 |
| A23 | Performance has no acceptance budgets. | Set p95 budgets for load, init, encrypt, decrypt, memory, migration and recovery on minimum browsers. | §13 |
| A25 | C2 is too broad. | Split into C2.1 adapter/runtime, C2.2 account/session migration, C2.3 persistence/recovery, C2.4 client/server integration, C2.5 controlled rollout, C2.6 audit/approval. | §16 |

### 2.2 Security gates

The audit is accepted with the following gates:

| Gate | Requirements | Blocks |
|---|---|---|
| G1 | A01 continuity evidence and session classification | C2.2 |
| G2 | A02 recovery state machine and reconciliation | C2.2/C2.3 |
| G3 | A03 clone/persist decryption isolation | C2.2 |
| G4 | A04 local/remote operation reconciliation | C2.3 |
| G5 | A05/A06/A09 trust semantics: identity-only safety number, persisted capabilities, OTK state machine | C2.2/C2.4 |
| G6 | A07/A08/A29 legacy-session semantics, lock scope and restore detection | C2.3 |
| G7 | A11/A16–A23 threat model, reproducible builds, WASM memory, fail-closed taxonomy, tests, vectors and performance budgets | C2.6 |
| G8 | A24/A26 ADR decisions and audit closure; A25 split | C2.6 |

C1 may start immediately. C2.1 may start after C1. C2.2–C2.5 may start only
after the relevant G1–G6 design and test plan is approved. C2.6, federated DMs
and federated exchanges may not start until all critical findings are closed and
all high findings are closed or formally accepted by the security owner.
Critical findings cannot be accepted by the implementer alone.

## 3. Goals and non-goals

### 3.1 Goals

- Replace the deprecated ratchet implementation with maintained vodozemac.
- Preserve device identity keys and sessions where possible.
- Preserve old history and avoid breaking existing conversations.
- Keep the protocol/wire format compatible where possible; introduce v3 only
  if the spike proves incompatibility.
- Provide a clear dual-stack transition and a libolm sunset.
- Produce auditable evidence: compatibility matrix, WASM hashes, migration
  tests and an external review.

### 3.2 Non-goals

- Changing the E2E protocol design or adding new cryptographic primitives.
- Post-quantum protection.
- Re-encrypting existing ciphertext in place.
- Making a migrated device downgradable to libolm.
- Federating DMs or exchanges; that is the federation plan.
- Solving client-build trust or XSS, which remain as documented in v2.

## 4. Threat model and risks

The migration inherits the v2 hostile-server model and adds implementation and
supply-chain risks:

- A bug in the Rust/WASM wrapper could corrupt sessions or state.
- The wrapper is maintained by this project; it needs ownership, CI and
  dependency updates.
- Pickle import may not preserve sessions; users may see safety-number changes
  or lose the ability to continue old sessions on that device.
- Dual-stack increases client complexity and test surface.
- WASM size, startup time and older-browser support must be measured.
- A mistaken library swap could reintroduce a downgrade or a session
  divergence.
- The migration touches the most sensitive client code; it needs an ADR,
  threat-model review and external audit.

Local migration threats (A11):

- A malicious browser extension or XSS can ask the page to use the
  non-extractable device key while the session is open; non-extractability
  protects export, not use.
- Local storage or IndexedDB compromise can expose metadata and the encrypted
  state; the local plaintext cache is encrypted with the same local key.
- Corrupted or malicious libolm pickles can crash the migration or produce a
  different identity; import must validate keys and session state.
- State manipulation or an older local state restoration can roll back the
  ratchet or the migration marker.
- Two client versions or tabs can run concurrently during rollout.
- WASM/JS integrity failure can serve a modified crypto implementation.

Residual risks after migration:

- vodozemac is memory-safe compared with libolm, but the wrapper and binding are
  still code that can contain bugs.
- No post-quantum protection.
- The server still sees metadata (who talks to whom, timing).
- A malicious or compromised client build can still use the device key.
- Releasing a WASM handle does not guarantee secure erasure of secrets from the
  process; the plan does not promise that.

## 5. Current libolm surface

The current protocol wrapper is `src/lib/e2e-v2.ts`. It already isolates the
ratchet behind a small adapter:

| Export | Use | Migration action |
|---|---|---|
| `init()` | Loads and verifies libolm. | Add a parallel runtime selector; keep libolm only for receive-only history. |
| `createAccount()` | Creates a libolm account and one-time keys. | Keep the same exported function; create via the selected backend and keep the bundle/OTK shapes. |
| `identityKeys()` | Curve25519 + Ed25519 public keys. | Same conceptual keys; verify the wrapper returns the same base64 encoding. |
| `sign()` | Ed25519 bundle/OTK signatures. | Same signatures; wrapper must preserve the v2 domain prefix and encoding. |
| `verifySignature()` | Verifies Ed25519. | Use the wrapper or a shared verifier; do not reimplement Ed25519. |
| `deviceKeys()` / `oneTimeKeys()` | Signed bundle and OTKs. | Keep `src/lib/e2e-v2-format.ts` unchanged for v2. |
| `markKeysAsPublished()` | Prevents republishing. | Same semantics; verify vodozemac's bookkeeping. |
| `oneTimeKeyCapacity()` | Device cap. | Same cap; measure the wrapper. |
| `verifyBundle()` | Pins identity/signing pair and verifies signatures. | Library-agnostic; keep it. |
| `startSession()` / `startVerifiedSession()` | Outbound Olm session. | Backend switch: libolm for legacy, vodozemac for new. |
| `acceptSession()` | Inbound pre-key session and OTK consumption. | Backend switch; ensure OTK removal semantics match. |
| `seal()` / `unseal()` | 256-byte padding and conversation binding. | Keep unchanged; it is protocol, not library. |
| `envelopeBodyLength()` / `fitsInEnvelope()` / `fitsForDevices()` | HTTP budget. | Recalibrate the base64 overhead against vodozemac; keep a safety margin. |
| `encrypt()` / `decrypt()` | Ratchet encryption and replay rejection. | Backend switch; keep the `{type, body}` shape. |
| `sessionId()` | Stable session id. | Verify format; it is used for local keys only. |
| `forgetSession()` | Free WASM memory. | Same explicit free discipline. |
| `pickleAccount()` / `unpickleAccount()` | Device state. | Add a library tag; import libolm pickles where possible. |
| `pickleSession()` / `unpickleSession()` | Session state. | Add per-session library/protocol metadata. |

Other touchpoints:

- `src/lib/e2e-v2-format.ts`: bundle/OTK domain strings. Keep v2 strings; add
  v3 strings only if wire-incompatible.
- `src/lib/olm-runtime.ts`: script loader and SRI/hash verification. Add
  `src/lib/vodozemac-runtime.ts` with the same fail-closed model.
- `scripts/olm-assets.ts`: copies libolm to `public/olm/`. Add
  `scripts/vodozemac-assets.ts` and `public/vodozemac/`.
- `src/lib/e2e-v2-device.ts`: `DeviceApi`, session lifecycle, pins, directory
  proofs, trust resets. Keep the policy; change the session storage shape to
  record which library/protocol a session uses.
- `src/lib/e2e-v2-chat.ts`: the bridge that opens devices, encrypts/decrypts
  threads and computes safety numbers. It currently captures a global `httpApi`;
  federated transport is injected separately (federation plan). The crypto
  migration also needs an injected ratchet backend.
- `src/lib/e2e-v2-idb.ts`: IndexedDB schema. Add `stateVersion`, dual account
  fields and per-session library tags; bump the DB version and add an upgrade
  path.
- `src/lib/e2e-v2-safety.ts`: safety number stays based on the device identity
  keys. Protocol capabilities are tracked separately (A05); if the semantics
  ever change, version the number and explain it in the UI.
- `src/lib/e2e-v2-directory.ts`: device proof verification. Add protocol
  capabilities only if v3 bundles/leafs change.
- Server: `src/lib/repo/devices.ts` (bundle/OTK validation),
  `src/lib/transparency.ts` and `src/lib/key-directory-format.ts` (leaf format),
  and `src/lib/validation.ts` (bundle envelope): the existing `olmKey` (43
  base64 chars), `olmSignature` (86 chars) and `oneTimeKeyId` (1–16 chars)
  schemas must accept the vodozemac encoding. If they do not, update them
  without weakening validation; the storage columns are `TEXT`. Migrations only
  if v3 changes the envelope protocol or device capabilities.
- UI: account settings, device dialogs, message badges and migration notices.
- Tests: see §13.

## 6. Ratchet backend interface

Keep the exported `e2e-v2.ts` API stable and introduce an internal interface so
both libraries can coexist during the transition:

```ts
export type RatchetLib = "libolm" | "vodozemac";

export type RatchetOneTimeKey = { keyId: string; key: string };

export type RatchetAccount = {
  lib: RatchetLib;
  free(): void;
  identityKeys(): { identityKey: string; signingKey: string };
  sign(message: string): string;
  /** Claves sin firmar: el protocolo v2 las firma al publicarlas. */
  oneTimeKeys(): RatchetOneTimeKey[];
  generateOneTimeKeys(count: number): void;
  markKeysAsPublished(): void;
  removeOneTimeKeys(session: RatchetSession): void;
  pickle(key: string): string;
};

export type RatchetSession = {
  lib: RatchetLib;
  encrypt(plaintext: string): { type: 0 | 1; body: string };
  decrypt(type: number, body: string): string;
  sessionId(): string;
  pickle(key: string): string;
  free(): void;
};

export type RatchetInbound = {
  session: RatchetSession;
  /** Primer plaintext ya descifrado; vodozemac no permite repetir ese decrypt. */
  plaintext: string;
};

export type RatchetBackend = {
  lib: RatchetLib;
  createAccount(oneTimeKeys: number): Promise<RatchetAccount>;
  unpickleAccount(pickle: string, key: string): Promise<RatchetAccount>;
  startOutbound(account: RatchetAccount, bundle: DeviceBundle): Promise<RatchetSession>;
  startInbound(
    account: RatchetAccount,
    senderIdentityKey: string,
    prekey: Envelope,
  ): Promise<RatchetInbound>;
  unpickleSession(pickle: string, key: string): Promise<RatchetSession>;
  oneTimeKeyCapacity(): Promise<number>;
  verify(message: string, signature: string, signingKey: string): Promise<boolean>;
};
```

The adapter maps the actual vodozemac names to these methods. The spike confirms
whether vodozemac exposes the raw `Account`/`Session` primitives; if it does not,
this interface is the boundary where the project adapts its own wrapper.
`startInbound` returns the first plaintext because vodozemac consumes that
message while creating the session; the caller must not decrypt it again.

### 6.1 Contract guarantees (A12)

The wrapper must define, for every method:

- **Preconditions:** valid account/session, not freed, expected protocol.
- **Postconditions:** which state is mutated and whether the operation is
  idempotent.
- **Errors:** a typed error that distinguishes invalid input, session state,
  integrity failure, WASM/memory failure, persistence and internal errors.
- **Persistence:** the caller is responsible for persisting only after a
  successful operation. A failure must leave the caller's last persisted state
  intact.
- **Concurrency:** the wrapper is not thread-safe; every mutation is serialized
  by the account state lock (§8).
- **Lifetime:** after `free()` the handle is invalid. Use-after-free is a bug;
  the wrapper must fail loudly, not silently reuse memory.

Suggested error shape:

```ts
type RatchetErrorKind =
  | "invalid-input"
  | "session-state"
  | "integrity"
  | "wasm"
  | "persistence"
  | "internal";

class RatchetError extends Error {
  kind: RatchetErrorKind;
  recoverable: boolean;
}
```

Mutation contract:

| Operation | Mutates | Notes |
|---|---|---|
| `createAccount` | new account | Generates keys; no existing state. |
| `unpickleAccount` | creates a handle | Does not mutate the input pickle. |
| `startOutbound` | account/session | Treat as a mutation; persist the resulting session only on success. |
| `startInbound` | account/session | Consumes the one-time key; persist only on success. |
| `encrypt` | session | Advances the sending chain. |
| `decrypt` | session | Advances the receiving chain; a failed attempt must not be persisted. |
| `pickle` | none | Serializes the current state. |
| `free` | invalidates handle | Caller must not use it afterwards. |
| `verify` | none | Pure verification. |

The caller must not assume that a failed operation leaves a mutable WASM object
unchanged. For `decrypt`, use a cloned/pickled working session and persist only
on success (A03). For `startInbound`, persist only after the account and session
are both correct.

### 6.2 Identifiers (A13)

Do not conflate three different identifiers:

- **Logical peer key:** the account/device identity used for pins, trust and
  conversation selection, e.g. `<actorKey>:<deviceId>`.
- **Local storage key:** the key used by `DeviceState.sessions`; stable across
  library implementations.
- **Engine session id:** the value returned by the library's `session_id()`;
  useful for diagnostics only. Never use it as a storage key or as the identity
  of a conversation.

The safety number is based on the logical peer/device identity keys, not on the
engine session id.

## 7. Device state schema

Current `DeviceState` (simplified):

```ts
type DeviceStateV1 = {
  userId: string;
  deviceId: string;
  account: string;                  // libolm account pickle
  sessions: Record<string, string>; // libolm session pickles
  pins: Record<string, PinnedDevice>;
  knownDevices?: Record<string, true>;
  pickleKey: string;
  directoryKey?: string | null;
  verified?: Record<string, VerifiedDevice>;
  lastSnapshot?: { id: string; createdAt: string; root: string; itemCount: number };
  published?: boolean;
  decrypted?: Record<string, string>;
};
```

Target state (dual-stack):

```ts
type PendingOperation = {
  id: string;
  kind: "publish-device" | "revoke-device" | "publish-otk" | "migrate" | "recovery";
  payload: string;
  idempotencyKey: string;
  status: "pending" | "sent" | "confirmed" | "failed";
  attempts: number;
  lastError?: string;
  createdAt: string;
};

type RecoveryState = {
  state: "pending" | "identity-generated" | "published" | "revoking-old" | "completed" | "blocked";
  oldDeviceId: string;
  newDeviceId: string;
  startedAt: string;
  lastError?: string;
};

type PeerCapabilities = {
  protocols: number[];
  snapshotId: string;
  checkedAt: string;
};

type DeviceStateV2 = {
  stateVersion: 2;
  stateGeneration: number;
  userId: string;
  deviceId: string;
  accounts: {
    libolm?: string;                // receive-only legacy
    vodozemac?: string;             // new sessions
  };
  sessions: Record<string, {
    lib: "libolm" | "vodozemac";
    protocol: 2 | 3;
    pickle: string;
  }>;
  /**
   * Sesiones libolm que no se pudieron importar. Son receive-only: pueden
   * avanzar al recibir de un cliente antiguo, pero nunca se usan para enviar.
   * La clave sigue siendo `${cuenta}:${device}`.
   */
  legacySessions?: Record<string, string>;
  pins: Record<string, PinnedDevice>;
  knownDevices?: Record<string, true>;
  peerCapabilities?: Record<string, PeerCapabilities>;
  pendingOps?: PendingOperation[];
  recovery?: RecoveryState;
  /** Marca monotónica separada para detectar una restauración antigua (A29). */
  lastServerDeviceAt?: string | null;
  pickleKey: string;
  directoryKey?: string | null;
  verified?: Record<string, VerifiedDevice>;
  lastSnapshot?: { id: string; createdAt: string; root: string; itemCount: number };
  published?: boolean;
  decrypted?: Record<string, string>;
};
```

Compatibility rules:

- A missing `stateVersion` is version 1.
- `sessions` values that are strings are libolm v2 sessions.
- `sessions` is the active send path. It is vodozemac after migration; an
  imported libolm session may remain there only if the wrapper can continue it.
- `legacySessions` is **receive-only**, not immutable: it may advance when an
  old client sends a new message, but it is never used to encrypt. Remove it
  when the peer device is revocable/migrated or at the documented sunset.
- If both maps have an entry for the same peer/device, decryption tries the
  active session first and then the legacy one; sending always uses the active
  session.
- Each decrypt attempt works on a cloned session and persists only on success
  (A03). A failed active attempt does not mutate the legacy session, and vice
  versa.
- `stateGeneration` increments on every successful state write. A separate
  IndexedDB marker stores the highest generation ever seen; a state with a lower
  generation is treated as an old restoration and fails closed (A29).
- `lastServerDeviceAt` is updated when the device list is fetched. If the server
  reports a newer device change than the local state, reconcile before sending
  (A02/A04).
- `pendingOps`, `recovery`, `peerCapabilities`, `pins`, `knownDevices`,
  `verified`, `lastSnapshot` and `decrypted` are persisted in the encrypted
  state and shared by both libraries.
- The outer AES-GCM state remains unchanged; only the plaintext JSON schema
  changes.
- The IndexedDB DB version is bumped with a migration that reads v1 records and
  writes v2 without deleting the old value until the transaction commits.

## 8. Migration algorithm

Run inside `withLock(userId)`:

1. Load the device state. If `stateVersion === 2`, return.
2. Verify that the current device is the one published in the server (compare
   identity/signing keys) as the existing runtime does.
3. Try to import the libolm account into vodozemac. The exact API names must be
   confirmed by the spike; the wrapper is expected to expose an import helper
   equivalent to `fromLibolmPickle(pickle, pickleKey)`.
   - Compare the imported identity and signing keys with the libolm account. If
     either differs, abort the import.
4. Import sessions one by one with the equivalent session import helper and
   classify each one:
   - `imported-validated`: imported and proven to continue in the harness.
   - `imported-unverified`: imported but not yet proven to continue; keep it
     active and fall back to a new session if the first continuation fails.
   - `receive-only`: unimportable libolm session kept in `legacySessions`; it may
     advance when an old client sends, but never encrypts.
   - `history-only`: no active session; old ciphertext may be unreadable.
   The classification is part of the state and the UI. A session id and a single
   known-message decrypt are not enough for “continuity” (A01); the harness must
   prove bidirectional continuation.
5. Write the new state with `stateVersion: 2`, `stateGeneration: 1`, the
   vodozemac account, `sessions` and `legacySessions`. Keep the old libolm
   account pickle as `accounts.libolm` for old history until the sunset.
6. If import fails or the keys differ, run the persisted recovery state machine
   (A02):
   - `pending`: generate a new vodozemac account and a new device id; persist
     before any network call.
   - `identity-generated`: publish the new device. Requires the account password
     (and TOTP when active) because the account already has an identity.
   - `published`: revoke the old device. Persist `revoking-old` first.
   - `revoking-old`: retry revoke idempotently. If the server already shows it
     revoked, continue.
   - `completed`: publish a fresh OTK batch and mark the recovery complete.
   - `blocked`: show the error and a retry path; do not open new sessions.
   Publish-before-revoke: if publication fails, the old device stays active and
   is not revoked. If publication succeeds but revocation fails, the new device
   is active, the old one remains active and must be warned about; retry until
   the state is `completed`. If the user closes the browser, resume from the
   persisted state and reconcile with the server device list. The old libolm
   state is kept for old history; the new identity changes the safety number.
7. If the identity keys are preserved, the safety number does **not** change.
   If a new device identity is created, the safety number changes and peers must
   re-verify it. The password authenticates the account and authorizes the new
   device; it does **not** derive or recover the E2E private key.
8. Persist the state atomically with a new `stateGeneration` and any
   `pendingOps`. If IndexedDB aborts, reload the old state and retry; never leave
   a partially migrated state. Update the separate highest-generation marker and
   fail closed if a later load sees an older generation (A29).
9. Publish/replenish one-time keys through the OTK state machine (A09):
   generated → pending-publish → published → claimed/consumed; unknown after a
   network error; expired on rotation. Reconcile using the server device list
   and tombstones. If the identity is preserved and the account import preserves
   pending one-time keys, they remain valid; otherwise publish a fresh batch and
   treat the old pending keys as unusable. A new device revokes the old one and
   ignores its pending keys. A claimed key is never republished.
10. On send, use `sessions` (vodozemac). If an imported session exists, try to
    continue it; if that fails, create a new pre-key session, keep the old one as
    legacy if it may still decrypt old history, and show a notice. Never encrypt
    with `legacySessions`.
11. On receive, try the active session on a cloned/pickled working state first
    and the legacy libolm session second, also on a clone. Persist only on
    success. `legacySessions` may advance but never encrypts.
12. Reconcile local and remote state on startup and after a network error
    (A04): device list, pending publish/revoke, OTK count, key-directory
    snapshot. Use operation ids and idempotency; do not assume a failed HTTP
    response means the operation did not happen.
13. Show a one-time UI notice if the safety number changed, a session was
    downgraded to receive-only, or some history is no longer recoverable.

Edge cases:

- Two tabs migrating at once: the lock serializes; the second sees
  `stateVersion === 2`.
- An older client that opens a newer `stateVersion` must fail closed and must
  not create a new device or overwrite the state.
- IndexedDB quota or encryption failure: keep v1, show an actionable error.
- Account missing but sessions present: treat as corrupted; new device.
- Server publish fails after local migration: keep the local state, retry
  publication, do not open federated sessions.
- Browser does not support the wrapper WASM: disable new E2E sessions but allow
  reading already cached plaintext; do not silently use libolm for sends.
- Old client opens a v2 state: it cannot parse it; this is why rollback is
  forward-only for migrated devices (§14).
- A peer/device has both an active vodozemac session and a legacy libolm
  session: sending uses only the active one; the legacy one may advance while
  receiving from an old client, and is tried only after the active one fails.
- A pending one-time key was published under the old libolm device: if the
  identity was preserved and the account import preserves it, it can still be
  used; otherwise a fresh batch is published and the old pending keys are
  ignored. A new device revokes the old one and ignores its pending keys.
- The server device list is newer than the local `lastServerDeviceAt`: reconcile
  before sending, not after a failure.
- A local state is older than the highest `stateGeneration` marker, or the
  server reports a device change after the local snapshot: fail closed and ask
  for recovery instead of silently rolling back the ratchet (A29).
- A crypto operation fails: do not persist the working state, do not fall back
  to plaintext or libolm for new sessions, and classify the error per §14.
- The lock covers every state mutation: send, receive, migration, recovery,
  OTK replenishment, device publish/revoke and trust reset. A tab or worker that
  cannot take the lock must fail closed (A08).

### 8.1 Lock scope

- Use `navigator.locks` with a per-account name, held across the full
  read-modify-write and the IndexedDB transaction.
- The lock is shared by same-origin tabs and workers; do not assume a worker can
  bypass it.
- The browser releases the lock when the tab closes or crashes; do not add an
  application-level TTL that could let a second tab enter while the first is
  still alive.
- A suspended tab must not hold the lock indefinitely; if it does, the UI says
  the crypto state is busy rather than proceeding unlocked.
- If Web Locks is unavailable, fail closed: no migration, no send, no receive
  write.
- The lock covers migration, recovery, send, receive, OTK replenishment, device
  publish/revoke and trust reset. Reading cached plaintext may proceed without
  the lock.

### 8.2 One-time-key lifecycle (A09)

| State | Meaning | Action |
|---|---|---|
| generated | Created in the account, not yet published | Include in the next bundle. |
| pending-publish | Request sent or about to be sent | Retry with the same operation id on failure. |
| published | Server accepted the keys | Mark as published locally. |
| claimed | Server handed a key out (tombstone) | Never republish it. |
| consumed | Used in a session; removed locally | Forget it. |
| unknown | Network error; server state unknown | Reconcile using the device list and tombstone; do not assume failure. |
| expired | Sunset/rotation | Remove; do not reuse. |

The server tombstone is the source of truth for claimed keys. A migration must
not revive a key whose publication response was lost; reconcile first.

### 8.3 Fail-closed behavior (A18)

| Failure | Behavior |
|---|---|
| WASM load or integrity failure | Disable new E2E sessions; allow cached plaintext; no libolm send. |
| Init failure | Retry with a bounded backoff; otherwise disable new sessions and show the error. |
| Crypto operation failure | Discard the working clone, do not persist, do not send; keep the last valid state. |
| Session corruption | Mark that session unusable, keep other sessions, offer reset/new session. |
| Persistence failure | Do not report the message as sent; reload the last persisted state; retry. |
| Identity recovery partial failure | Resume from the persisted recovery state; do not complete or wipe state. |
| Server publish/revoke ambiguous | Reconcile with the device list before retrying; use idempotency. |
| Restore of an older state | Fail closed and require reconciliation/recovery; never silently roll back. |

No failure path may fall back to plaintext or to a new libolm session.

## 9. Wire compatibility spike

The spike must produce a matrix, not a hunch:

| Producer | Consumer | Pre-key (type 0) | Normal (type 1) | Out-of-order | Replay |
|---|---|---|---|---|---|
| libolm | libolm | current | current | current | current |
| libolm | vodozemac | required | required | required | required |
| vodozemac | libolm | required | required | required | required |
| vodozemac | vodozemac | required | required | required | required |

Also test:

- Account pickle import both ways if `libolm-compat` supports it.
- Session pickle import both ways.
- **Continuity**, not only import: after importing a session, send and receive
  several messages in both directions, including out-of-order, skipped keys,
  a pre-key message and a replay, and verify chains and counters remain in sync
  (A01).
- Identity and signing key encoding (base64, no padding variations).
- One-time-key ids and signatures.
- Bundle signature message exactly as `src/lib/e2e-v2-format.ts`.
- Engine `session_id()` is not used as a local storage key; storage uses the
  logical peer/device key (A13).
- Sealed record `{v:2,c,t}` and padding bytes: vodozemac must encrypt the exact
  UTF-8 bytes, not reinterpret them.
- Base64 overhead for the envelope budget; update `envelopeBodyLength` if the
  wrapper changes it, with a conservative margin.
- An independent versioned corpus of reference vectors, generated outside the
  wrapper, used in CI and by the auditor (A22).

If the matrix is green, keep `wanderbibliothek:v2` and avoid a protocol bump. If
any cell fails, a v3 envelope and dual-read are required (§10).

### 9.1 C1 spike results (2026-12-08)

The C1 wrapper is in `src/lib/vodozemac/`; the repeatable suite is
`npm run vodozemac:interop` (libolm 3.2.15, vodozemac 0.12.0). Results:

| Producer | Consumer | Pre-key | Normal | Out-of-order | Replay | State |
|---|---|---|---|---|---|---|
| libolm | libolm | current | current | current | current | baseline |
| libolm | vodozemac | pass | pass | pass | pass | measured |
| vodozemac | libolm | pass | pass | pass | pass | measured |
| vodozemac | vodozemac | pass | pass | pass | pass | measured |

Also measured:

- A libolm account pickle imports into vodozemac with the same identity and
  signing keys; its unpublished one-time keys survive and are consumed by the
  first inbound session.
- A libolm session pickle imports into vodozemac and continues in both
  directions, including out-of-order messages and replay rejection (A01
  evidence, not only import).
- Native vodozemac account and session pickles round-trip.
- Identity keys use unpadded base64; signatures verify across both libraries.
- Multibyte UTF-8 plaintext is preserved byte-for-byte.

Not green / deliberately unsupported:

- **vodozemac account → libolm pickle:** vodozemac 0.12.0 exports an account
  that libolm opens with the same public keys but that produces invalid
  signatures. The wrapper does not expose this direction; migration is
  import-only and forward-only.
- **vodozemac session → libolm pickle:** vodozemac exposes no libolm session
  export. Only the reverse import exists.

C1 is closed. The browser smoke, public reference-vector corpus (A22), bundle
and one-time-key signature vectors, sealed-record/padding and envelope overhead
measurements, key/error contracts, shared-session/replay tests and the
memory/free lifecycle test are recorded in
[`vodozemac-c1-report.md`](./vodozemac-c1-report.md). The C1-scope observations
from the external audit are addressed there; the C2 gates remain open.

## 10. v3 protocol, if needed

Only if the spike proves wire incompatibility:

- New envelope protocol `3`; sealed record version `3`.
- Device bundle advertises `protocols: [2,3]`; the signed bundle includes the
  capability. The key-directory leaf must bind the capability (or a bundle hash)
  so a hostile server cannot hide v3 and force v2.
- Server `device_keys` gains `protocols` (or a capabilities JSON), signed by the
  device; validation rejects unknown protocols.
- `message_envelopes.protocol` and `dm_message_envelopes.protocol` accept `3`.
- Client:
  - never create a new v2 session when both devices support v3;
  - allow v2 only when the peer has no v3 capability;
  - persist observed capabilities in the encrypted `peerCapabilities` map,
    keyed by logical peer/device and bound to the signed bundle and directory
    proof (A06); a capability seen once and hidden later is an error, like a
    hidden device;
  - re-check capabilities from the signed bundle on restart and after key
    rotation; a cleared local state starts a new TOFU, which the UI states;
  - dual-read v2 and v3 history;
  - keep the safety number based on the device identity keys, and show a
    separate signed capability/protocol warning when a peer loses or changes a
    capability. Do not silently fold protocol capabilities into the safety
    number unless that semantic change is versioned and explained (A05).
- Server rules mirror the v2 anti-downgrade: once both devices advertise v3, a
  v2-only new-session message is refused.
- Sunset: after the migration window, refuse new v2 sessions; keep v2 history
  readable until the final libolm removal.
- A new schema migration is required for the capabilities and the key-directory
  leaf version; never edit a published migration.

In the **wire-compatible** case the server cannot tell which library produced a
v2 envelope, so a server-side libolm sunset is not enforceable by protocol
alone. The sunset is then a client minimum-version policy plus migration
metrics. If server-side enforcement is required, add a signed `crypto` or
`library` capability to the device bundle and a server rule that refuses new
sessions from a library after the sunset; that is a bundle/protocol change and
needs its own versioning and team review. Do not pretend the server can enforce
what it cannot see.

## 11. Wrapper build and assets

- Pin the vodozemac crate version and commit; commit `Cargo.lock` for the wrapper.
- Use a fixed Rust toolchain and `wasm-bindgen` version; document them in the
  wrapper README and CI.
- Build `wasm32-unknown-unknown` with `--release`; run `wasm-opt -Oz` only if it
  does not break the wrapper; record the tool versions.
- **Reproducible build (A16):** make it a requirement where feasible. If the
  Rust/wasm-bindgen toolchain cannot reproduce byte-for-byte, document the
  limitation and compensate with a pinned toolchain, locked crates, signed
  artifacts, SLSA-style provenance and a comparison between the audited binary
  and the distributed one. A hash alone proves integrity, not source
  correspondence. The build sequence is:

```bash
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir dist \
  target/wasm32-unknown-unknown/release/wanderbibliothek_ratchet.wasm
wasm-opt -Oz dist/wanderbibliothek_ratchet_bg.wasm \
  -o dist/wanderbibliothek_ratchet_bg.wasm
sha256sum dist/* > dist/SHA256SUMS
```

- Run `cargo audit` and `cargo deny` (or the equivalent) in CI; fail on a
  high/critical advisory with a fix, report the rest.
- Build an independent, versioned reference-vector corpus (A22) and run it in
  CI and against the audited artifact.
- Produce `vodozemac.js` (or the bindgen JS) and `vodozemac_bg.wasm` with a
  content hash, a signature and provenance metadata.
- Verify the hash at build time and at runtime, as `scripts/olm-assets.ts` does
  for libolm.
- Serve from `public/vodozemac/` with `application/wasm`, long cache and
  immutable hashes; keep the integrity manifest next to it. Suggested files:
  `public/vodozemac/vodozemac.js`, `public/vodozemac/vodozemac_bg.wasm`,
  `public/vodozemac/integrity.json`.
- Use SRI for the JS and SHA-256 for the WASM; fail closed in production if the
  manifest is missing or the hash does not match. The runtime should expose the
  same `verifyVodozemacAssets()` pattern as `olm-runtime.ts`.
- Record the upstream vodozemac license, the wrapper license and third-party
  notices; update `NOTICE` and the SBOM. Do not fetch the wrapper from a CDN.
- Keep `wasm-unsafe-eval` in CSP only where required; no remote scripts.
- Lazy-load the ratchet; both libolm and vodozemac may be present during the
  transition, so measure the initial page budget.
- Free every WASM handle explicitly. Test repeated open/close, long
  conversations, failed decrypts, multiple sessions and runtime
  reinitialization for leaks and use-after-free (A17).
- Do not claim secure erasure of secrets from WASM memory; freeing a handle is
  not a guaranteed zeroization primitive.

## 12. Server and database impact

If the migration stays wire-compatible:

- No database change.
- `device_keys` and transparency continue to verify the same bundle and OTK
  signatures.
- The server does not need to know which library produced an envelope.
- A server-side libolm sunset cannot be enforced from the envelope alone; it is
  a client policy plus metrics unless a signed library capability is added
  (§10).

If v3 is required:

- Add `device_keys.protocols` (signed) and include it in the key-directory leaf
  or a bundle hash.
- Extend envelope validation to protocol 3 and the new sealed-record shape.
- Keep the v2 read path and anti-downgrade checks.
- Add a new additive migration and schema snapshot; do not modify an already
  published migration.
- Update transparency snapshots, key-directory consistency proofs and witness
  checks for the new leaf format.
- Add an operator-controlled sunset (for example `E2E_LIBOLM_SUNSET`) analogous
  to `E2E_V1_SUNSET`: after the date, the server refuses *new* libolm sessions
  but still serves old envelopes for history. The maintenance report counts
  libolm sessions and envelopes so the date is set with data.
- The server still stores only ciphertext and public keys.

## 13. Tests and evidence

Unit:

- Wrapper known-answer tests for identity keys, bundle/OTK signatures,
  encrypted/decrypted round-trip, pre-key and normal messages.
- Cross-library matrix §9, including replay, out-of-order and session ids.
- Pickle import/export, corrupted pickle, wrong key.
- Sealed record padding and conversation binding byte-for-byte.
- Envelope length estimator against actual ciphertext for short, long and
  multibyte messages.
- Dual decryption with `sessions` and `legacySessions`; no encrypt path uses
  `legacySessions`; a legacy session can advance while receiving from an old
  client (A07).
- A failed decrypt on a cloned session does not mutate the persisted active or
  legacy session and can be retried (A03).
- Session continuity: several messages in both directions after import,
  including out-of-order, skipped keys and a pre-key message (A01).
- Versioned reference vectors generated outside the wrapper (A22).
- Performance budgets p95: load, init, encrypt, decrypt, migration and recovery
  on the minimum supported browsers (A23).

State migration:

- v1 state fixture (generated in the test, never a real secret) -> v2.
- Import success preserves device keys and sessions.
- Import failure creates a new device and keeps old history receive-only.
- Identity recovery state machine: pending, identity-generated, published,
  revoking-old, completed, blocked (A02).
- Publish succeeds/revoke fails and publish fails/revoke never happens; resume
  after reload and reconcile with the server device list.
- Interrupted IndexedDB transaction leaves a retryable state.
- Two tabs migrate once; send/receive/migration/recovery/OTK/device changes are
  serialized by the same lock (A08/A20).
- Server publish failure after local migration is retryable.
- Local state older than the highest `stateGeneration` or older than the server
  device state fails closed (A29).
- Safety number unchanged when identity keys are preserved; changed and
  re-verified when a new device identity is created.
- Safety-number change notification.
- Pending one-time keys remain valid after import when the account import
  preserves them; otherwise a fresh batch is published. A new device ignores the
  old device's pending keys and the tombstone prevents reuse.
- OTK state machine: generated, pending-publish, published, claimed, consumed,
  unknown/network, expired (A09).
- Old client refuses a newer `stateVersion` without overwriting it.

Browser E2E:

- Load the WASM with SRI; block the asset and verify fail-closed.
- Open old history, migrate, send a new message, re-open the thread.
- Migrate peers at different times; messages in flight; old client/new client;
  pending pre-key messages (A19).
- Two tabs sending/receiving concurrently; persistence interruption and
  recovery (A20).
- Exercise a second browser/device and safety number.
- Identity regressions: same keys, different identity/signing key, revoked,
  substituted, duplicated, stale directory and inconsistent transparency (A21).
- Measure WASM size, initial load and decrypt latency against the budgets.

If v3 is selected:

- v2/v3 dual-read and new-session selection.
- No v2 fallback once both devices advertise v3.
- A hidden v3 capability is rejected, like a hidden device, including across a
  restart of the persisted `peerCapabilities` state.
- Capability binding in the signed bundle/key-directory leaf.
- Envelope coverage and conversation binding for v3.

Security:

- Tampered JS/WASM, missing integrity manifest, CSP violation.
- Malformed wrapper input, panic/exception handling.
- No plaintext or private key in IndexedDB plaintext, logs or server DB.
- No pickles, messages, keys, envelopes or handles in error logs (A15).
- Metrics labels limited to result/reason/lib/protocol/version; no user,
  device, conversation or key ids (A15).
- No new libolm session after cutover; libolm receive count only for old
  history.
- Property/fuzz tests for wrapper inputs and sealed record parsing.

Performance budgets (A23): measure them in C1 on the minimum supported browsers
and approve them in C2.6. At minimum, record p95 WASM init, encrypt, decrypt,
migration time per device and recovery retry time, and keep the federated page
within the existing byte budget in `e2e/rendimiento.spec.ts`. No measured budget
means no C2.6 approval.

Evidence to attach to the migration PR:

- Cross-library matrix output.
- Continuity and concurrency test logs.
- WASM build hashes, signatures and toolchain versions.
- Reference-vector corpus results.
- Migration/recovery test logs.
- Browser support and performance numbers against the budgets.
- External audit findings and resolutions.

## 14. Rollout, sunset and rollback

Rollout:

1. Internal devices and two test instances.
2. Differential tests and a staging cohort.
3. Canary users/devices only after G1–G6 are approved and C2.6 is open; watch
   migration failures, legacy receives and safety-number changes.
4. Full rollout; keep the old client supported until adoption is high.
5. Set `E2E_LIBOLM_SUNSET` and watch the legacy-session count. If v3 or a
   signed library capability is in place, the server refuses new libolm sessions
   after the date; in wire-compatible mode the sunset is a client
   minimum-version policy and a metric, not a server-enforced protocol rule.
6. Remove libolm assets and the receive-only path after the documented sunset
   and retention conditions.

Rollback and compatibility:

- A migrated device cannot be safely rolled back to a libolm client if the
  state schema changed and the ratchet advanced. Do not promise a per-device
  downgrade.
- Keep a pre-migration state backup only for diagnostics, not as a silent
  rollback path: restoring it can lose messages sent after the backup and can
  roll back the ratchet.
- Deployment rollback is possible only before the new client is widely used;
  after that, the forward path is a fixed client release, not an old image.
- If the wrapper has a critical bug, disable new sessions via the client
  feature flag/server minimum version, tell users, and ship a fix; do not
  silently return to libolm for new sessions.
- A user who needs to recover can reset the device (new identity, new safety
  number) while old history remains on the old device if available.

Client/state compatibility matrix:

| Client | State v1 | State v2 | State v3 |
|---|---|---|---|
| Old client (pre-C2) | VersionError | blocked | blocked |
| Transition client | read/migrate | compatible | blocked |
| New vodozemac client | read/migrate | compatible | compatible |

Rollback layers:

| Layer | Action | Limitation |
|---|---|---|
| Frontend | ship a fixed client | old client cannot parse newer state |
| Server | previous image | does not change client state |
| Database schema | restore pre-deploy backup | required if the schema migrated |
| IndexedDB | restore a diagnostic backup | may lose post-backup messages and ratchet progress |
| Identity | reset device | new safety number |
| Session | new pre-key session | old history via legacy/receive-only |
| Unsynced messages | resend or recover from server envelopes | server cannot decrypt |

History recoverability matrix:

| Case | Recoverable |
|---|---|
| Already decrypted and cached | yes, until the local cache limit |
| Old envelope, imported/validated session | yes |
| Old envelope, receive-only legacy session | yes while the legacy state exists |
| Pending message from an old client | yes if the receive-only session can advance |
| Message after a new device identity | only on the old device that had the key |
| Lost device or cleared browser data | no; the server has no plaintext |

Account password:

- Authenticates to the server, authorizes the new device and protects the
  account.
- It does **not** derive, restore or decrypt E2E private keys. A forgotten
  password or a lost device means a new device identity and a new safety number;
  it does not recover old plaintext.

Retention:

- Keep `accounts.libolm` and `legacySessions` only while old messages are
  unresolved or a peer is not migrated.
- Remove them when the sunset is reached, the peer device is migrated or
  revoked, and a documented recovery path exists.
- Do not base removal only on a date; use these conditions and metrics.
- Remove libolm assets after the same gate.

Metrics (allowed labels only; no user, device, conversation or key ids):

- `wb_crypto_migration_total{result="ok|failed|new-identity"}`
- `wb_crypto_migration_failures_total`
- `wb_libolm_legacy_receive_total`
- `wb_vodozemac_session_total`
- `wb_v3_session_total` if applicable
- `wb_wasm_load_failures_total`
- `wb_crypto_state_restore_blocked_total`
- `wb_crypto_pending_ops_total`

Error logs must not include pickles, messages, keys, envelopes or handles.

## 15. Audit scope

The external review should cover:

- the wrapper binding and memory ownership;
- the WASM build and integrity chain;
- the cross-library compatibility evidence;
- pickle import and state migration, including failure paths;
- the v3 envelope/capability/key-directory changes, if any;
- the client anti-downgrade and safety-number behavior;
- the server's validation of bundles, OTKs and envelope protocol;
- no plaintext/private-key leakage.

The review must happen before federated DMs and exchanges are enabled.

Audit closure criteria:

| Severity | Closure |
|---|---|
| Critical | Fixed and re-tested; cannot be accepted by the implementer alone; blocks C2.6 and any real-user migration. |
| High | Fixed or formally accepted by the security owner and maintainers, with a written risk decision and expiration; blocks production. |
| Medium | Owner and date; must be closed before production or explicitly deferred. |
| Low | Tracked; may be deferred with a note. |

The final report must record the exact code commit, wrapper revision and WASM
hash audited. Findings from a different artifact do not close the gate.

## 16. Work packages

`docs/adr/0006-vodozemac-migration.md` must be ratified before C2 starts. C1
was the spike that produced the evidence; ADR-0006 must decide, not merely
restate open questions:

- Whether v2-compatible continuity or v3 is required.
- What “importing a session” means and what evidence proves continuity.
- What makes a migration valid.
- What happens when identity keys cannot be preserved.
- The policy for old clients and the sunset.
- The wrapper and WASM requirements.
- The accepted residual risks and the audit closure owners.

C2 is split so a failure can be attributed to a component (A25):

| ID | Package | Depends on | Main files | Acceptance |
|---|---|---|---|---|
| C1 | Vodozemac spike, wrapper and reference vectors | ADR-0006 | `src/lib/vodozemac/`, `scripts/vodozemac-{build,interop,smoke,verify,vectors}`, `tests/vodozemac-vectors.test.ts`, corpus | Wire/pickle/continuity report; WASM hashes; browser smoke; independent vectors. |
| C2.1 | Backend adapter and runtime | C1 | `e2e-ratchet`, `e2e-libolm`, `e2e-vodozemac`, `vodozemac-runtime` | Contract tests, error taxonomy, memory tests. |
| C2.2 | Account/session migration and trust semantics | C2.1 | `e2e-migration`, safety/capability, state schema | Continuity evidence, classification, safety number and capabilities. |
| C2.3 | Persistence, recovery and reconciliation | C2.2 | `e2e-v2-idb`, pending ops, recovery machine, locks | Atomic/retryable migration, recovery matrix, restore detection. |
| C2.4 | Client/server integration | C2.3 | device API, bundle/OTK, key directory, UI | Publish/revoke/OTK reconciliation and user notices. |
| C2.5 | Controlled rollout | C2.4 | flags, metrics, runbook | Canary, staging, rollback drill. |
| C2.6 | Audit and approval | C2.5 | audit evidence, closure matrix | All criticals closed; highs fixed/accepted; no unresolved blocker. |
| C3 | Libolm sunset and cleanup | C2.6 | ops, metrics, `E2E_LIBOLM_SUNSET` | Retention conditions, asset removal, libolm receive-only path removed. |

## 17. File-level checklist

| File | Change |
|---|---|
| `src/lib/e2e-v2.ts` | Split protocol policy from ratchet backend; keep exported API; add backend selection. |
| `src/lib/e2e-ratchet.ts` (new) | `RatchetBackend`, `RatchetAccount`, `RatchetSession` interfaces. |
| `src/lib/e2e-libolm.ts` (new) | Current libolm adapter extracted from `e2e-v2.ts`. |
| `src/lib/e2e-vodozemac.ts` (new) | Vodozemac adapter via the wrapper. |
| `src/lib/vodozemac-runtime.ts` (new) | WASM load, SRI/hash verification, init once. |
| `src/lib/e2e-migration.ts` (new) | State versioning, pickle import, new-device fallback, notices. |
| `src/lib/e2e-recovery.ts` (new) | Persisted identity recovery state machine, pending ops and reconciliation. |
| `src/lib/e2e-v2-device.ts` | Per-session `lib`/`protocol`; choose backend; pins unchanged. |
| `src/lib/e2e-v2-chat.ts` | Inject backend; migration facade; safety number. |
| `src/lib/e2e-v2-idb.ts` | DB version upgrade, `stateVersion`, separate `stateGeneration` marker, dual account/sessions. |
| `src/lib/e2e-v2-format.ts` | v3 domain strings only if needed; v2 unchanged. |
| `src/lib/e2e-v2-safety.ts` | Keep the identity-based safety number; capabilities are separate. |
| `src/lib/e2e-v2-directory.ts` | Capability binding in bundle/leaf if v3; safety number unchanged. |
| `scripts/vodozemac-assets.ts` (new) | Build/copy/hash manifest. |
| `scripts/vodozemac-vectors.ts` (new) | Generate the independent reference-vector corpus. |
| `scripts/olm-assets.ts` | Keep for legacy; eventual removal. |
| `src/lib/olm-runtime.ts` | Legacy receive-only path; clear sunset. |
| `public/olm/`, `public/vodozemac/` | Assets and integrity manifests. |
| `src/lib/repo/devices.ts` | Bundle/OTK validation; protocol capabilities if v3. |
| `src/lib/transparency.ts`, `src/lib/key-directory-format.ts` | Leaf format and snapshots if v3. |
| `src/lib/db/migrations.ts`, `schema.ts` | New additive migration only if v3 requires storage. |
| `src/components/account-settings.tsx` | Migration state, safety-number notice, reset. |
| `tests/vodozemac-*.test.ts`, `tests/e2e-migration.test.ts`, `tests/e2e-recovery.test.ts`, `tests/vodozemac-vectors.test.ts` | Wrapper, interop, continuity, state migration, recovery and reference vectors. |
| `e2e/crypto-migration.spec.ts` | Browser migration, SRI, old history, new sessions. |
| `docs/adr/0006-vodozemac-migration.md` | Decisions, evidence, audit. |

## 18. Relationship to federation

The program order is: **migration first; federation foundations in parallel;
DMs after C2.6; exchanges after DMs; hardening last**. Catalogue federation may
ship before this migration; federated messaging may not.

- Catalogue federation, instance identity, manifests and signed transport can
  proceed before this migration.
- Federated DMs and exchanges require C2.6 and the external audit.
- The wire version (`v2`-compatible or `v3`) must be decided before the
  federation messaging phases are finalized.
- The federation plan references this document and does not duplicate its
  implementation details.

## 19. Open questions

1. Does vodozemac expose raw `Account`/`Session` primitives, or is a wrapper
   required? If a wrapper, who owns it and how is it maintained?
2. Does the wrapper support importing libolm account and session pickles in the
   browsers the project supports?
3. Is the wire format byte-compatible? If not, is v3 acceptable?
4. Can the capability be bound into the signed key directory without a breaking
   leaf-format change? If not, v3 should be avoided or delayed.
5. What is the maximum acceptable WASM size and load time on the slowest
   supported browser?
6. What is the rollout and sunset window, and which client versions are the
   minimum before federated DMs/exchanges?
7. What client-release policy applies when a migrated device hits a critical
   wrapper bug? The state is forward-only; the remaining choice is the minimum
   version/fix path, not a per-device downgrade.
8. Confirm the audit split with the auditor: wrapper/migration here and
   federation separately, with a combined go/no-go gate.
