# vodozemac wrapper (C1)

Envoltura mínima de `vodozemac 0.12.x` para el spike C1 de
[`docs/vodozemac-migration-plan.md`](../../../docs/vodozemac-migration-plan.md).
Todavía **no** está conectada a la aplicación: sirve para demostrar que el
formato Olm de libolm se puede leer y continuar con vodozemac.

## Requisitos

- Rust estable con `wasm32-unknown-unknown`.
- `wasm-bindgen-cli` de la misma versión que la dependencia `wasm-bindgen`
  (0.2.130 para este spike).
- Opcional: `wasm-opt` (Binaryen) para reducir el WASM.
- Para `vodozemac:smoke`, Chromium instalado por Playwright
  (`npx playwright install chromium`).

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

`vodozemac:build` compila el crate y genera `pkg-web` y `pkg-node`; los dos
directorios y `target/` están ignorados por git. `vodozemac:interop` ejecuta las
pruebas contra el `@matrix-org/olm` que ya usa la aplicación. `vodozemac:smoke`
carga el artefacto web en Chromium y `vodozemac:c1` ejecuta las dos cosas.
`vodozemac:vectors` regenera el corpus público de `tests/fixtures/`.

## Superficie

- `VodAccount`: claves de identidad, firma Ed25519, claves de un solo uso,
  pickles nativos, importación de pickles libolm y creación de sesiones.
- `VodSession`: cifrar/descifrar, id, `hasReceivedMessage`, pickles nativos e
  importación de pickles libolm.
- `verifySignature`: comprobación Ed25519 sin abrir una cuenta.
- `createInboundSession` devuelve `{ session, plaintext }`: vodozemac descifra el
  pre-key y consume la clave de un solo uso al crear la sesión. La capa
  TypeScript **no debe volver a descifrar** ese primer sobre.

Las claves de pickle nativas se derivan de la cadena hex de 32 bytes que ya usa
`DeviceState`; para los pickles libolm se usan los bytes UTF-8 de esa misma
cadena, que es lo que espera libolm.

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
- Los pickles nativos de vodozemac (cuenta y sesión) hacen round-trip.

Limitación conocida: `Account::to_libolm_pickle` de vodozemac 0.12.0 exporta una
cuenta nativa que libolm puede abrir y cuyas claves públicas coinciden, pero con
la que **libolm genera firmas inválidas**. La envoltura no expone esa dirección:
la migración solo importa libolm y nunca vuelve a exportar hacia libolm. No se
debe usar `to_libolm_pickle` para degradar dispositivos.
