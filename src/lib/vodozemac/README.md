# vodozemac wrapper (C1)

Envoltura mínima de `vodozemac 0.12.x` para el spike C1 de
[`docs/vodozemac-migration-plan.md`](../../../docs/vodozemac-migration-plan.md).
Todavía **no** está conectada a la aplicación: sirve para demostrar que el
formato Olm de libolm se puede leer y continuar con vodozemac.

## Requisitos

- Rust 1.97.1 con `wasm32-unknown-unknown`; queda fijado en
  `rust-toolchain.toml`.
- `wasm-bindgen-cli` de la misma versión que la dependencia `wasm-bindgen`
  (0.2.130 para este spike).
- Para `vodozemac:smoke`, los navegadores de Playwright
  (`npx playwright install chromium firefox webkit`).

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
```

## Compilar y probar

Desde la raíz del repositorio:

```bash
npm run vodozemac:build
npm run vodozemac:interop
```

`vodozemac:build` compila el crate y genera `pkg-web`, `pkg-node`,
`integrity.json` y `build-manifest.json`; los dos directorios y `target/` están
ignorados por git. No se usa `wasm-opt`: el hash depende solo de la toolchain
fijada, la dependencia y el código. `vodozemac:verify` compara el WASM con el
hash de referencia versionado en `src/lib/vodozemac/wasm.sha256`. Desde 1.3.3 la
build normaliza las rutas de Cargo con `--remap-path-prefix`; el hash de
referencia es el de esa build reproducible y CI lo comprueba en modo estricto.
Los informes C1 conservan el hash de su compilación original.

`src/lib/vodozemac/reference.json` fija en el bundle los hashes del WASM **y del
JS** además del manifiesto del mismo origen; `scripts/vodozemac-build.ts` falla
si no coinciden. Para actualizarlos tras cambiar el wrapper:
`VODOZEMAC_UPDATE_REFERENCE=1 npm run vodozemac:build` y versionar
`reference.json` y `wasm.sha256`. Sigue sin ser una raíz externa: un origen
comprometido que también sustituya el bundle puede sortearla.

## Memoria y handles

Vodozemac zeroiza sus claves internas al destruir cuentas y sesiones, y
`InboundResult` vacía el `String` de Rust en `takePlaintext`. Los strings de
JavaScript, el plaintext cacheado y los pickles no se pueden borrar de forma
segura; el cliente guarda los últimos mensajes descifrados dentro del estado
cifrado a propósito. Las sesiones usan `Rc<RefCell<Session>>`: los handles
comparten estado, son monohilo y el adaptador libera cada handle; no se solapan
operaciones asíncronas sobre la misma sesión.
`vodozemac:interop` ejecuta las pruebas contra el `@matrix-org/olm` que ya usa la
aplicación. `vodozemac:smoke` verifica el SHA-256 del WASM antes de inicializarlo
y lo prueba en Chromium, Firefox y WebKit (configurable con
`VODOZEMAC_BROWSERS`). `vodozemac:c1` ejecuta todo. `vodozemac:vectors` regenera
el corpus público de `tests/fixtures/`.

## Superficie

- `VodAccount`: claves de identidad, firma Ed25519, claves de un solo uso,
  pickles nativos, importación de pickles libolm y creación de sesiones.
  `generateOneTimeKeys` rechaza más de `maxOneTimeKeys()` (50) con
  `code: "resource-limit"`.
- `VodSession`: cifrar/descifrar, id, `hasReceivedMessage`, pickles nativos e
  importación de pickles libolm. `InboundResult.session()` devuelve un handle que
  **comparte** el estado de la sesión; no son sesiones independientes.
- `verifySignature`: comprobación Ed25519 sin abrir una cuenta.
- `createInboundSession` devuelve `{ session, plaintext }`: vodozemac descifra el
  pre-key y consume la clave de un solo uso al crear la sesión. La capa
  TypeScript **no debe volver a descifrar** ese primer sobre. Usa
  `takePlaintext()` para consumir el texto y evitar una copia adicional.
- Los errores son objetos `Error` de JavaScript con `code` estable
  (`invalid-key`, `invalid-pickle`, `invalid-message`, `invalid-signature`,
  `invalid-plaintext`, `resource-limit`, `session-error`) y `recoverable`.

Los pickles nativos exigen una clave de **64 caracteres hexadecimales** (32
bytes); no hay fallback a SHA-256 ni a contraseñas. Los pickles libolm usan los
bytes UTF-8 de la cadena de clave que ya espera libolm.

Vodozemac zeroiza sus claves internas al destruir cuentas y sesiones, y
`InboundResult` zeroiza su `String` de plaintext. Los strings de JavaScript, los
pickles serializados y otras copias de la memoria WASM no ofrecen una garantía
de borrado criptográfico; no se promete.

El informe completo, con hashes, matriz, medidas de sobre y el humo de
navegador, está en
[`docs/vodozemac-c1-report.md`](../../../docs/vodozemac-c1-report.md).

## Resultado de interoperabilidad

Comprobado el 2026-12-08 con libolm 3.2.15 y vodozemac 0.12.0:

- Firmas Ed25519 de libolm y vodozemac se verifican en la otra biblioteca.
- Un pickle de cuenta libolm se importa en vodozemac conservando identidad y
  firma.
- Sesiones en ambas direcciones: pre-key, respuesta, mensajes posteriores y
  entrega fuera de orden; el replay se rechaza en los dos consumidores.
- Un pickle de sesión libolm se importa en vodozemac y la conversación continúa
  en ambos sentidos.
- Las claves de un solo uso de una cuenta libolm sobreviven a la importación y
  se consumen al aceptar la primera sesión.
- Los pickles nativos de vodozemac (cuenta y sesión) hacen round-trip con una
  clave hex explícita; una clave mal formada falla con `invalid-key`.
- El replay de un mensaje ya consumido se rechaza después de restaurar un
  pickle, no solo en memoria.
- Los handles compartidos de una sesión sobreviven a `InboundResult.free()`.
- Las firmas canónicas de bundle y OTK se verifican en ambos sentidos.
- `generateOneTimeKeys` está acotado y las pruebas de navegador cubren Chromium,
  Firefox y WebKit.

Limitación conocida: `Account::to_libolm_pickle` de vodozemac 0.12.0 exporta una
cuenta nativa que libolm puede abrir y cuyas claves públicas coinciden, pero con
la que **libolm genera firmas inválidas**. La envoltura no expone esa dirección:
la migración solo importa libolm y nunca vuelve a exportar hacia libolm. No se
debe usar `to_libolm_pickle` para degradar dispositivos.
