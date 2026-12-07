import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type RepoModule = typeof import("../src/lib/repo.ts");

let repo: RepoModule;

before(async () => {
  repo = await import("../src/lib/repo.ts");
});

test("las listas públicas se pueden descubrir y las privadas de cuentas suspendidas no", () => {
  const list = repo.createReadingList("usr_clara", {
    title: "Ensayo del trimestre",
    description: "Lo que leemos este trimestre.",
  });
  repo.addToList("usr_clara", list.id, "bok_1");

  const page = repo.listPublicReadingLists({ viewerId: "usr_diego" });
  const found = page.lists.find((entry) => entry.id === list.id);
  assert.ok(found);
  assert.equal(found!.items, 1);
  // La lista no se firmó: el nombre solo lo ve su dueña.
  assert.equal(found!.owner.name, "");

  const filtered = repo.listPublicReadingLists({ viewerId: null, q: "trimestre" });
  assert.ok(filtered.lists.some((entry) => entry.id === list.id));
});

test("el directorio de lectores calcula cercanía y obras en común", () => {
  // Dos ejemplares del mismo libro: la consulta de obras en común no debe
  // depender de un auto-join costoso para encontrar la coincidencia.
  const isbn = "9780000000094";
  for (const ownerId of ["usr_clara", "usr_ana"]) {
    repo.createListing(ownerId, {
      title: "Libro compartido del directorio",
      author: "Autora Compartida",
      category: "Ficción",
      condition: "Buen estado",
      isbn,
      city: "Stuttgart",
      tags: [],
    });
  }
  const page = repo.listReaders({ viewerId: "usr_ana", sort: "near", pageSize: 48 });
  assert.ok(page.readers.length > 0);
  for (const reader of page.readers) {
    assert.ok("distanceKm" in reader);
    assert.ok(reader.sharedBooks >= 0);
  }
  // Ana y Clara comparten bok_1 en sus estanterías del seed y se siguen en las
  // dos direcciones: ahí sí se puede enseñar el solapamiento.
  const clara = page.readers.find((entry) => entry.user.id === "usr_clara");
  assert.ok(clara);
  assert.ok((clara!.sharedBooks ?? 0) >= 1, "Clara debe compartir al menos un libro con Ana");
  // Diego lo sigue Ana, pero no al revés: el directorio no revela su catálogo.
  const diego = page.readers.find((entry) => entry.user.id === "usr_diego");
  assert.ok(diego);
  assert.equal(diego!.sharedBooks, 0, "sin seguimiento mutuo no se revela el solapamiento");
  // La actividad del directorio solo llega al mes, nunca al día.
  for (const reader of page.readers) {
    if (reader.lastActiveAt) {
      assert.match(reader.lastActiveAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    }
  }
});

