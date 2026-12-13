# ADR-0006: Migrate the E2E ratchet from libolm to vodozemac

- **Status:** implemented and deployed. C1 and the C2 code are in production;
  the operator activated the rollout (`all`) in 1.3.1 and 1.3.2/1.3.3 fixed the
  decryption fallback, recovery and reproducibility; 1.3.5 keeps the inbound
  session when a prekey payload is invalid. Formal ratification and
  the external cryptographic audit remain pending (see
  [`vodozemac-c1-report.md`](../vodozemac-c1-report.md)).
- **Date:** 2026-12-08

## Context

libolm is deprecated upstream, is C/C++ and has had CVEs. Wanderbibliothek v2
uses libolm in the browser for the Olm Double Ratchet. The project already
documents vodozemac as the migration target (`docs/e2e-protocol-v2.md` §12), but
the migration was not an independent workstream.

Federated DMs and exchanges would turn the E2E wire format into a long-lived
contract between instances. Migrating after federation would be harder and would
extend the life of a deprecated library. The migration is therefore a
prerequisite for federated messaging, not a later cleanup.

The detailed implementation plan is
[`docs/vodozemac-migration-plan.md`](../../docs/vodozemac-migration-plan.md).

## Decision

1. Replace libolm with **vodozemac 0.12.x** through a minimal, project-owned
   `wasm-bindgen` wrapper. The wrapper exposes only the primitives the project
   uses: account creation, identity keys, bundle/OTK signatures, outbound and
   inbound sessions, encrypt/decrypt, session id and pickles.
2. Keep the current E2E protocol and server envelope format **v2-compatible**.
   C1 proved byte compatibility for pre-key and normal messages in both
   directions, and out-of-order/replay handling on both consumers. Introduce
   `wanderbibliothek:v3` only if later evidence proves incompatibility; v3 uses
   dual-read, signed protocol capabilities and anti-downgrade.
3. Keep libolm only as a receive-only legacy path for old history during the
   transition. It is never used to encrypt a new message after cutover.
4. Preserve device identity keys and sessions when `libolm-compat` can import
   them. If import fails, create a new device identity, publish it, revoke the
   old one and force a safety-number re-verification. The wrapper exposes only
   the import direction: vodozemac 0.12.0 can export a native account to a
   libolm pickle that libolm opens with the same public keys, but libolm then
   produces invalid signatures, so there is no safe downgrade path.
5. Keep the safety number tied to the device identity keys. Protocol
   capabilities are tracked separately in signed, persisted state.
6. Persist and resume identity recovery as a state machine:
   pending, identity-generated, published, revoking-old, completed, blocked.
7. Do not enable federated DMs or exchanges until this migration is complete,
   audited and its critical findings are closed.

## Consequences

- The wrapper becomes project code and needs ownership, CI, pinned toolchain,
  hashes, SBOM, license notices and an external review.
- `DeviceState` gains versioning, dual accounts, per-session library tags, a
  receive-only legacy session map, pending operations, peer capabilities and a
  monotonic generation marker.
- A failed migration must fail closed. It must not silently fall back to libolm
  for new sessions.
- Migrated devices are forward-only. Rollback is a client release, not a
  per-device state downgrade.
- The server remains crypto-library agnostic and never decrypts. If v3 is
  required, device capabilities and the key-directory leaf format change.
- The C2 work package is split into C2.1–C2.6 so failures are attributable.
- No supported vodozemac→libolm account or session export exists. Migration is
  forward-only; `to_libolm_pickle` must never be used to downgrade a device.

## Evidence

- `docs/vodozemac-migration-plan.md`: C1 spike, state migration, tests, gates,
  rollout and audit.
- `docs/e2e-protocol-v2.md` §12: current libolm limits and migration target.
- `src/lib/e2e-v2.ts`, `src/lib/e2e-v2-device.ts`, `src/lib/e2e-v2-chat.ts`,
  `src/lib/e2e-v2-idb.ts`, `src/lib/olm-runtime.ts`.
- `tests/e2e-v2*.test.ts`, `tests/message-v2.test.ts`,
  `tests/key-transparency.test.ts`.
- C1 report, WASM hashes and vectors:
  [`docs/vodozemac-c1-report.md`](../vodozemac-c1-report.md).
- External audit: pending before final acceptance.

## C1 evidence (2026-12-08)

- Toolchain: `rustc 1.97.1`, `cargo 1.97.1`, `wasm-bindgen-cli 0.2.130`,
  target `wasm32-unknown-unknown`; `wasm-opt` was not installed.
- Wrapper: `src/lib/vodozemac/` (Rust + `wasm-bindgen`), build with
  `npm run vodozemac:build`, interop with `npm run vodozemac:interop`.
- Interop suite against libolm 3.2.15: Ed25519 cross-verification, libolm account
  import preserving identity, one-time keys surviving import, vodozemac inbound
  consuming the one-time key, libolm→vodozemac and vodozemac→libolm pre-key and
  normal messages, out-of-order delivery, replay rejection, libolm session
  import with bidirectional continuation, and native vodozemac account/session
  pickle round-trips. All pass.
- `vodozemac:0.12.0` `Account::to_libolm_pickle` is rejected for native accounts
  because the exported libolm account produces invalid signatures; the wrapper
  does not expose it.
- C1 is closed: browser smoke, public reference vectors, bundle/OTK signature
  vectors, sealed-record padding, envelope overhead, key/error contracts and
  WASM lifecycle tests are recorded in `docs/vodozemac-c1-report.md`. The
  external audit is still required before C2 acceptance.
