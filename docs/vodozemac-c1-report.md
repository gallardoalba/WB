# Informe C1: envoltura vodozemac y compatibilidad con libolm

- **Estado:** C1 cerrado; las observaciones de auditoría de alcance C1 están
  corregidas. Las puertas de migración C2 siguen abiertas.
- **Fecha:** 2026-12-08.
- **Alcance:** spike de [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)
  §9 y ADR-0006. No incluye C2.1 ni cambios en la aplicación.
- **Versiones:** `libolm 3.2.15` (`@matrix-org/olm`), `vodozemac 0.12.0`,
  `rustc/cargo 1.97.1`, `wasm-bindgen-cli 0.2.130`, target
  `wasm32-unknown-unknown`.

## Artefactos

| Artefacto | Valor |
|---|---|
| Envoltura | `src/lib/vodozemac/` |
| Build | `npm run vodozemac:build` |
| Interoperabilidad | `npm run vodozemac:interop` |
| Humo de navegador | `npm run vodozemac:smoke` |
| Corpus público | `tests/fixtures/vodozemac-vectors.json` |
| SHA-256 del corpus | `c7f76df5aebba8f3c913640656004b3f69fd7dc2262cac01da51e44c8843cd78` |
| SHA-256 del WASM web | `51af03c54b46ecd6887254e30ded58e780b67a98b77820b09ce759e1ba78bdc8` |
| Tamaño del WASM web | 850 KiB |
| Build manifest | `pkg-web/build-manifest.json` (toolchain, target, hash) |
| Hash de referencia | `src/lib/vodozemac/wasm.sha256` |
| CI | job `vodozemac` en `.github/workflows/ci.yml` |

> **Nota de estado (1.3.5):** este informe conserva el hash `51af…` del artefacto
> C1 y su recuento original de pruebas. La referencia vigente de la build
> reproducible está siempre en `src/lib/vodozemac/wasm.sha256`; `96d3…` fue la de
> 1.3.3/1.3.4. CI y la release verifican el hash estricto. El corpus y la
> toolchain no cambian.

El WASM y el corpus se regeneran; el hash del WASM depende de la toolchain
fijada en `src/lib/vodozemac/rust-toolchain.toml`, de la dependencia y del
código, y desde 1.3.3 de una normalización fija de rutas. El corpus no contiene
claves privadas.

## Matriz de compatibilidad

| Productor | Consumidor | Pre-key | Normal | Fuera de orden | Replay | Estado |
|---|---|---|---|---|---|---|
| libolm | libolm | actual | actual | actual | actual | línea base |
| libolm | vodozemac | pasa | pasa | pasa | pasa | medido |
| vodozemac | libolm | pasa | pasa | pasa | pasa | medido |
| vodozemac | vodozemac | pasa | pasa | pasa | pasa | medido |

Además, la suite comprueba:

- firmas Ed25519 canónicas de bundle y OTK en las dos direcciones, incluyendo
  rechazo de mensajes alterados;
- importación de una cuenta libolm conservando identidad y firma;
- claves de un solo uso libolm que sobreviven a la importación y se consumen
  con la primera sesión entrante;
- importación de una sesión libolm y continuación bidireccional, incluidos
  mensajes fuera de orden y replay (evidencia A01);
- consumo de OTK en la sesión entrante;
- pickles nativos de cuenta y sesión de vodozemac;
- replay de un mensaje ya consumido **después de restaurar un pickle**;
- handles compartidos de `InboundResult.session()` que sobreviven a
  `InboundResult.free()`;
- 300 ciclos de creación/liberación de cuentas y uso después de `free()`;
- claves en base64 sin relleno;
- UTF-8 multibyte intacto.

## Controles de seguridad añadidos

- **Clave de pickle nativa:** obligatoriamente 64 caracteres hexadecimales. Se
  eliminó el fallback a SHA-256. `fromLibolmPickle` conserva los bytes UTF-8 de
  la clave que espera libolm.
- **OTK:** `generateOneTimeKeys` rechaza más de `maxOneTimeKeys()` (50) con
  `code: "resource-limit"`.
- **Errores:** objetos `Error` con `code` estable y `recoverable`:
  `invalid-key`, `invalid-pickle`, `invalid-message`, `invalid-signature`,
  `invalid-plaintext`, `resource-limit` y `session-error`.
- **Plaintext:** `takePlaintext()` consume la copia de Rust y
  `InboundResult::drop` zeroiza el `String`. No se promete borrado seguro de
  strings de JavaScript ni de otras copias WASM.
- **Sesiones compartidas:** documentado y probado que `session()` comparte el
  `Rc<RefCell<Session>>`; no se deben tratar dos handles como sesiones
  independientes.
- **Exportación inversa:** no se expone `toLibolmPickle`, y una prueba impide que
  reaparezca por accidente.
- **Integridad:** el humo del navegador descarga el WASM, calcula su SHA-256,
  lo compara con `integrity.json` y solo entonces llama a `init()`.
  `vodozemac:verify` compara el artefacto con `wasm.sha256`, versionado en el
  repositorio; la verificación en el cargador real sigue siendo C2.
- **Reproducibilidad:** toolchain fijada en `rust-toolchain.toml`; no hay
  optimizador opcional y `build-manifest.json` registra versiones y hash. La
  comparación cruzada formal de builds queda en C2.

## Relleno y presupuesto del sobre

Medido con la sesión ya establecida y el adaptador de `seal` de la aplicación:

| Texto UTF-8 | Cuerpo real | `envelopeBodyLength` |
|---|---:|---:|
| 0 bytes | 427 | 856 |
| 400 bytes | 768 | 1 196 |
| 40 000 bytes | 53 676 | 54 104 |

Dos textos de 400 bytes (uno con `ñ`) producen el mismo cuerpo, lo que confirma
que el relleno agrupa por bloques y que vodozemac cifra los bytes exactos. El
cuerpo real queda por debajo del presupuesto en todos los casos, incluido el
cerca del límite.

## Humo de navegador

`npm run vodozemac:smoke` sirve `pkg-web` en `127.0.0.1`, verifica la integridad
del WASM y prueba Chromium, Firefox y WebKit (configurable con
`VODOZEMAC_BROWSERS`). Comprueba `init()`, creación de cuentas,
`crypto.getRandomValues`, firma/verificación, límite de OTK, establecimiento Olm
completo, `takePlaintext`, pickle de cuenta y rechazo de un número excesivo de
OTK. La verificación local se hizo en Chromium y Firefox; WebKit se ejecuta en
CI con `npx playwright install --with-deps`, porque este entorno no tiene sus
librerías de sistema.

## Respuesta a la auditoría

| Hallazgo | Estado en C1 |
|---|---|
| H-01 contrato de clave de pickle | Corregido: 64 hex obligatorios, sin SHA-256. |
| H-02 borrado de memoria | Documentado y limitado: zeroización Rust, sin garantía en JS/WASM. |
| H-03 límite de OTK | Corregido: máximo 50, error `resource-limit`. |
| H-04 errores no estructurados | Corregido: `Error` con `code` y `recoverable`. |
| H-05 sesiones compartidas | Documentado y probado con handles y `free()`. |
| H-06 autenticación del protocolo | Frontera del wrapper cubierta con vectores bundle/OTK; integración completa en C2. |
| H-07 replay tras restauración | Corregido: prueba específica tras pickle. |
| H-08 migración de identidad | Puerta C2; no se implementa en este PR. |
| H-09 separación legacy | Puerta C2; no se implementa en este PR. |
| H-10 downgrade | Corregido en frontera: no hay export y hay prueba de ausencia. |
| H-11 copia de plaintext | Mitigado: `takePlaintext` y zeroización al destruir; JS no garantiza borrado. |
| H-12 integridad del WASM | Mejorado: `wasm.sha256` de referencia, verificación en build y smoke; carga real es C2. |
| H-13 reproducibilidad | Cerrado en 1.3.3: toolchain fijada, sin `wasm-opt` opcional, rutas de Cargo normalizadas y hash reproducible verificado en CI y release. |
| H-14 entorno real de navegador | Mejorado: smoke en Chromium/Firefox/WebKit; CSP y producción quedan en C2. |

Las puertas C2 (migración transaccional, concurrencia, separación legacy,
persistencia y anti-downgrade completo) no se implementan aquí: hacerlo dentro
de C1 mezclaría el spike con la migración real y no tendría la evidencia que el
propio plan exige.

## Reproducción

```bash
rustup toolchain install 1.97.1 --profile minimal --target wasm32-unknown-unknown
rustup default 1.97.1
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm run vodozemac:interop
VODOZEMAC_BROWSERS=chromium,firefox,webkit npm run vodozemac:smoke
npm run vodozemac:verify
npm test
```

El corpus se regenera con `node --import tsx scripts/vodozemac-vectors.ts` y se
valida en `npm test`.
