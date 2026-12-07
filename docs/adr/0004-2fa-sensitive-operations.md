# ADR-0004: Second factor on sensitive operations

- Status: accepted
- Date: 2026-12-02

## Context

2FA protects sign-in, but a stolen session could change the encryption key, add a
device, change the password, export data or delete the account without the code.
Those operations allow reading future messages, locking the account holder out
or destroying the account.

## Decision

With 2FA active, require a TOTP or recovery code to:

- enrol or rotate encryption keys (`/api/account/keys`);
- add, rotate or reactivate devices (`/api/account/devices/:id`);
- change the password (`/api/account/password`);
- delete the account (`/api/account/delete`);
- export data (`POST /api/account/export`);
- change the email address.

The password remains an additional requirement where it already was. Recovery
codes are accepted as an exit and are consumed once. Replenishing one-time keys
for an already authorised device does not require 2FA because it does not grant
access to messages.

## Consequences

- A stolen session is no longer enough to read future messages, export the
  account or destroy it.
- Export always uses `POST` with the account password (and the 2FA code when
  active), so neither the password nor the code is placed in the URL; the old
  session-only `GET` no longer exists.
- Revoking a device re-authenticates when more than one device is active, so a
  stolen session cannot revoke them all and leave encrypted messaging without
  keys. Revoking the last active device stays available for lost-device
  recovery.
- Key and device changes generate security notices.

## Evidence

- `src/app/api/account/{keys,devices,password,delete,export}/route.ts`
- `src/lib/repo/devices.ts`, `src/lib/repo/users.ts`
- `src/lib/repo/totp.ts`, `src/lib/repo/totp-recovery.ts`
- `tests/sensitive-routes.test.ts`, `e2e/seguridad.spec.ts`
