/**
 * Endpoint del cron de mantenimiento.
 *
 * El timer dispara cada 15 minutos (4 pasadas por hora) y el endpoint se
 * protege con un limitador propio. Ese límite llegó a ser 6/h: cualquier
 * despliegue o prueba manual que llamara a mano dejaba la siguiente pasada sin
 * ejecutar (429) y la unidad de systemd aparecía como `failed` sin que nada
 * estuviera roto. Aquí se fija que el margen cubre de sobra el ritmo real y que
 * el token sigue siendo obligatorio.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.MAINTENANCE_TOKEN = "token-de-prueba";

let POST: (request: Request) => Promise<Response>;
let ogDir: string;

before(async () => {
  // Las tarjetas sociales del mantenimiento no deben acabar en el repositorio.
  ogDir = mkdtempSync(path.join(tmpdir(), "wb-cron-og-"));
  process.env.WANDERBIBLIOTHEK_OG_CACHE = ogDir;
  // Se importa después de fijar el entorno: el módulo lee `MAINTENANCE_TOKEN`
  // en cada llamada, pero la base se abre al importar.
  ({ POST } = await import("../src/app/api/cron/maintenance/route.ts"));
});

after(() => {
  rmSync(ogDir, { recursive: true, force: true });
});

const llamada = (token = "token-de-prueba") =>
  POST(
    new Request("http://localhost:3000/api/cron/maintenance", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    }),
  );

test("sin el token correcto no se ejecuta nada", async () => {
  const response = await llamada("otro-token");
  assert.equal(response.status, 401);
});

test("ocho pasadas seguidas no se topan con el limitador", async () => {
  const codigos: number[] = [];
  for (let pasada = 0; pasada < 8; pasada += 1) {
    codigos.push((await llamada()).status);
  }
  assert.deepEqual(
    codigos,
    Array.from({ length: 8 }, () => 200),
    "el doble del ritmo del timer tiene que caber en la ventana",
  );
});

test("los intentos con token incorrecto no bloquean al cron válido", async () => {
  for (let intento = 0; intento < 30; intento += 1) {
    const response = await llamada("token-que-no-vale");
    assert.equal(response.status, 401, "un token incorrecto no ejecuta el mantenimiento");
  }
  const valido = await llamada();
  assert.equal(valido.status, 200, "la ventana del cron válido no se comparte con los fallos");
});
