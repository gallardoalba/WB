# Informe C1: envoltura vodozemac y compatibilidad con libolm

- **Estado:** C1 cerrado.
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
| SHA-256 del WASM web | `1535dd82290a4b85ca38f3bdcb6bf7706d1468868d78ea4fa2a6d95d9121decf` |
| Tamaño del WASM web | 837 KiB, sin `wasm-opt` |
| CI | job `vodozemac` en `.github/workflows/ci.yml` |

El WASM y el corpus se regeneran; el hash del WASM depende de la toolchain y
del código. El corpus no contiene claves privadas.

## Matriz de compatibilidad

| Productor | Consumidor | Pre-key | Normal | Fuera de orden | Replay | Estado |
|---|---|---|---|---|---|---|
| libolm | libolm | actual | actual | actual | actual | línea base |
| libolm | vodozemac | pasa | pasa | pasa | pasa | medido |
| vodozemac | libolm | pasa | pasa | pasa | pasa | medido |
| vodozemac | vodozemac | pasa | pasa | pasa | pasa | medido |

Además, la suite comprueba:

- firmas Ed25519 en las dos direcciones;
- importación de una cuenta libolm conservando identidad y firma;
- claves de un solo uso libolm que sobreviven a la importación y se consumen
  con la primera sesión entrante;
- importación de una sesión libolm y continuación bidireccional, incluidos
  mensajes fuera de orden y replay (evidencia A01);
- pickles nativos de cuenta y sesión de vodozemac;
- claves en base64 sin relleno;
- UTF-8 multibyte intacto;
- 300 ciclos de creación/liberación de cuentas y uso después de `free()`.

## Relleno y presupuesto del sobre

Medido con la sesión ya establecida y el adaptador de `seal` de la aplicación:

| Texto UTF-8 | Cuerpo real | `envelopeBodyLength` |
|---|---:|---:|
| 0 bytes | 427 | 856 |
| 400 bytes | 768 | 1196 |
| 40 000 bytes | 53 676 | 54 104 |

Dos textos de 400 bytes (uno con `ñ`) producen el mismo cuerpo, lo que confirma
que el relleno agrupa por bloques y que vodozemac cifra los bytes exactos. El
cuerpo real queda por debajo del presupuesto en todos los casos, incluido el
cerca del límite.

## Humo de navegador

`npm run vodozemac:smoke` sirve `pkg-web` en `127.0.0.1` y carga el módulo ESM
en Chromium. Comprueba `init()`, creación de cuentas, `crypto.getRandomValues`,
firma/verificación, establecimiento Olm completo y pickle de cuenta. Pasa.

## Limitaciones conocidas

- `Account::to_libolm_pickle` de vodozemac 0.12.0 exporta una cuenta que libolm
  abre con las mismas claves públicas pero con la que libolm firma de forma
  inválida. La envoltura **no expone** esa dirección; la migración es solo
  libolm → vodozemac y no admite downgrade.
- vodozemac no exporta sesiones a pickle libolm. Solo existe la importación.
- `wasm-opt` no estaba instalado en la medición; el WASM no está optimizado.
  El build lo usa automáticamente si está disponible.

## Reproducción

```bash
rustup toolchain install 1.97.1 --profile minimal --target wasm32-unknown-unknown
rustup default 1.97.1
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm run vodozemac:interop
npm run vodozemac:smoke
npm test
```

El corpus se regenera con `node --import tsx scripts/vodozemac-vectors.ts` y se
valida en `npm test`.
