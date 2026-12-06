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

- A stolen session is no longer enough to read future messages or destroy the
  account.
- Export uses `POST` so the code is not placed in the URL; `GET` is kept only for
  accounts without 2FA.
- Key and device changes generate security notices.

## Evidence

- `src/app/api/account/{keys,devices,password,delete,export}/route.ts`
- `src/lib/repo/devices.ts`, `src/lib/repo/users.ts`
- `src/lib/repo/totp.ts`, `src/lib/repo/totp-recovery.ts`
- `tests/sensitive-routes.test.ts`, `e2e/seguridad.spec.ts`
