/**
 * Invariantes del vhost de producción (`deploy/nginx.conf`).
 *
 * Aquí no hay nginx: lo que se comprueba es lo que se puede romper sin que
 * nadie lo note hasta que un servidor recibe tráfico. Las tres trampas que
 * cubre este fichero: una caché de imágenes que sirve WebP a quien pidió JPEG,
 * un `add_header` dentro de un `location` que borra los del servidor, y una
 * llave que abre caché sin definir la zona.
 *
 * `nginx -t` sigue siendo el que valida el fichero; esto solo evita los fallos
 * de diseño que la sintaxis no ve.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../deploy/nginx.conf", import.meta.url), "utf8");

/** Cuerpo de un bloque `location <patrón> { … }`, con las llaves contadas. */
function location(pattern: string): string | null {
  const start = source.indexOf(`location ${pattern} {`);
  if (start < 0) return null;
  let depth = 0;
  for (let index = source.indexOf("{", start); index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return null;
}

/**
 * Todos los bloques `location` del fichero, contando llaves.
 *
 * Antes esto era una expresión regular con un grupo perezoso dentro de otro
 * cuantificador, y CodeQL tenía razón en quejarse: sobre un texto con muchos
 * saltos podía retroceder de forma exponencial. Contar llaves es lo que hace
 * nginx y no se atasca con nada.
 */
function bloquesDeLocation(): { nombre: string; texto: string }[] {
  const lineas = source.split("\n");
  const bloques: { nombre: string; texto: string }[] = [];
  let inicio = -1;
  let profundidad = 0;
  for (let i = 0; i < lineas.length; i += 1) {
    const linea = lineas[i]!;
    if (inicio < 0 && /^    location /.test(linea) && linea.trimEnd().endsWith("{")) {
      inicio = i;
    }
    if (inicio < 0) continue;
    profundidad += linea.split("{").length - 1 - (linea.split("}").length - 1);
    if (profundidad <= 0 && i > inicio) {
      const nombre = /^    location (.*)\{$/.exec(lineas[inicio]!)?.[1]?.trim() ?? "?";
      bloques.push({ nombre, texto: lineas.slice(inicio, i + 1).join("\n") });
      inicio = -1;
      profundidad = 0;
    }
  }
  return bloques;
}

test("el registro no deja ids de personas ni el Referer", () => {
  // `$uri` conserva `/api/direct/usr_…` y `/u/usr_…`; el `Referer` añade el
  // perfil desde el que se navega. Las dos cosas convierten el log en un grafo
  // social, así que se registra la plantilla de `$wb_log_uri` y no el Referer.
  assert.match(source, /map \$uri \$wb_log_uri \{/);
  assert.ok(source.includes("~^(/api/direct/)[^/]+$"), "falta normalizar /api/direct/:userId");
  assert.ok(
    source.includes("~^(/api/direct/)[^/]+(/.*)?$"),
    "falta el comodín para subrutas inexistentes",
  );
  assert.ok(
    source.includes("~^/(u|libro|obra|werk|listas)/[^/]+(/.*)?$"),
    "faltan las páginas con perfil o ficha",
  );
  assert.match(
    source,
    /log_format wb '\$remote_addr - \$remote_user \[\$time_local\] "\$request_method \$wb_log_uri \$server_protocol" '/,
  );
  assert.equal(/\$http_referer/.test(source), false, "el Referer no debe registrarse");
});

test("la zona de caché de imágenes se declara antes de usarse", () => {
  const zone = source.indexOf("proxy_cache_path /var/cache/nginx/wb_images");
  const firstUse = source.indexOf("proxy_cache wb_images;");

  assert.ok(zone >= 0, "falta proxy_cache_path");
  assert.match(source, /keys_zone=wb_images:16m/);
  assert.ok(firstUse > zone, "la zona se usa antes de declararla");
});

test("las imágenes optimizadas se cachean separando el formato negociado", () => {
  const image = location("^~ /_next/image");
  assert.ok(image, "falta la ubicación /_next/image");
  assert.match(image, /proxy_cache wb_images;/);
  // `Vary: Accept` no lo mira la caché de nginx: si el formato no entra en la
  // clave, el WebP guardado para un navegador se sirve a quien pidió JPEG.
  assert.match(image, /proxy_cache_key "[^"]*\$wb_image_format"/);
  assert.match(source, /map \$http_accept \$wb_image_format \{[\s\S]*image\/webp[\s\S]*image\/avif/);
});

test("las portadas originales también se cachean, sin tocar las escrituras", () => {
  const covers = location("^~ /api/cover/");
  assert.ok(covers, "falta la ubicación /api/cover/");
  assert.match(covers, /proxy_cache wb_images;/);
  // nginx solo cachea GET/HEAD; se deja escrito para que no se «arregle» con
  // `proxy_cache_methods` y se cacheen los PUT de subida.
  assert.doesNotMatch(covers, /proxy_cache_methods/);
  assert.match(covers, /client_max_body_size 8m;/);
});

test("las ubicaciones con caché repiten las cabeceras del servidor", () => {
  // Un `add_header` dentro de un `location` sustituye a los del `server`: si se
  // añade `X-Cache-Status` sin repetir `Alt-Svc`, HTTP/3 deja de anunciarse en
  // esas respuestas sin que falle nada.
  for (const pattern of ["^~ /_next/image", "^~ /api/cover/"]) {
    const block = location(pattern);
    assert.ok(block);
    assert.match(block, /add_header X-Cache-Status \$upstream_cache_status always;/);
    assert.match(block, /add_header Alt-Svc /);
  }
});

test("las rutas de operación no se publican en Internet", () => {
  // Las dos aceptan un token en cabecera y no una cookie: el mantenimiento
  // escribe y las métricas leen. Ninguna tiene por qué estar al alcance de
  // fuera, y un `location` exacto gana a los de prefijo, así que basta con
  // declararlas.
  for (const ruta of ["/api/metrics", "/api/cron/maintenance"]) {
    // Las dos se declaran como `location = /ruta`, coincidencia exacta.
    const bloque = location(`= ${ruta}`);
    assert.ok(bloque, `falta el location de ${ruta}`);
    assert.match(bloque, /allow 127\.0\.0\.1;/, `${ruta}: falta permitir el propio host`);
    assert.match(bloque, /deny all;/, `${ruta}: falta cerrar el resto`);
    assert.match(bloque, /proxy_pass http:\/\/127\.0\.0\.1:3000;/, `${ruta}: falta el proxy`);
  }
});

test("la caché de imágenes no abre las rutas de operación", () => {
  // Una caché delante de una ruta con token guardaría la respuesta de quien
  // acertó y se la serviría a otro: las rutas de operación no van por ahí.
  const cache = location("/api/cover/") ?? "";
  assert.equal(cache.includes("metrics"), false);
  assert.equal(cache.includes("cron"), false);
});

test("cada respuesta lleva el id de petición exactamente una vez", () => {
  // `add_header` dentro de un `location` SUSTITUYE a los del `server`: tenerlo
  // solo arriba dejaba las imágenes y los ficheros estáticos sin id, y en las
  // rutas de la app lo mandaban dos veces (la aplicación y nginx). Aquí se fija
  // la forma que funciona: ninguna cabecera suelta en el servidor y el id
  // repetido en cada ubicación que define cabeceras propias.
  assert.equal(
    /^    add_header X-Request-Id/m.test(source),
    false,
    "en el servidor no vale: las location con add_header propio no lo heredan",
  );

  const conAddHeader = bloquesDeLocation().filter((bloque) => /^\s+add_header /m.test(bloque.texto));
  assert.ok(
    conAddHeader.length >= 4,
    `esperaba al menos cuatro ubicaciones con cabeceras, hay ${conAddHeader.length}`,
  );
  for (const { nombre, texto } of conAddHeader) {
    assert.match(
      texto,
      /add_header X-Request-Id \$request_id always;/,
      `la ubicación ${nombre} no manda el id`,
    );
  }
});

test("el WASM del cifrado viaja comprimido", () => {
  // libolm se sirve como `.wasm` (153 KB). Sin `application/wasm` en
  // `gzip_types`, nginx lo manda sin comprimir aunque el resto sí lo esté.
  const tipos = /gzip_types([\s\S]*?);/.exec(source)?.[1] ?? "";
  assert.match(tipos, /application\/wasm/, "gzip_types debe incluir application/wasm");
});
