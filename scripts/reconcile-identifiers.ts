/**
 * Importa identificadores de obras desde un CSV.
 *
 *   npm run identifiers:import -- identificadores.csv
 *   npm run identifiers:import -- identificadores.csv --dry-run
 *
 * Columnas: bookId,scheme,value[,url,source]
 * El esquema se valida igual que en la API; una fila inválida no detiene el
 * resto y se informa al final.
 */
import { readFileSync } from "node:fs";

import { addBookIdentifier } from "../src/lib/repo/identifiers";
import type { IdentifierScheme } from "../src/lib/identifiers";

function lines(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(",").map((cell) => cell.trim()));
}

async function main() {
  const [, , file, ...flags] = process.argv;
  if (!file) throw new Error("Uso: npm run identifiers:import -- identificadores.csv [--dry-run]");
  const dryRun = flags.includes("--dry-run");
  const rows = lines(readFileSync(file, "utf8"));
  const header = rows.shift()?.map((cell) => cell.toLowerCase()) ?? [];
  const index = (name: string) => header.indexOf(name);
  if (index("bookid") === -1 || index("scheme") === -1 || index("value") === -1) {
    throw new Error("El CSV necesita las columnas bookId,scheme,value.");
  }

  let imported = 0;
  const failed: string[] = [];
  for (const row of rows) {
    const bookId = row[index("bookid")] ?? "";
    const scheme = (row[index("scheme")] ?? "") as IdentifierScheme;
    const value = row[index("value")] ?? "";
    const url = index("url") >= 0 ? row[index("url")] || undefined : undefined;
    const source = index("source") >= 0 ? row[index("source")] || undefined : undefined;
    try {
      if (!dryRun) addBookIdentifier(bookId, { scheme, value, url, source });
      imported += 1;
    } catch (error) {
      failed.push(`${bookId} ${scheme} ${value}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`${dryRun ? "Simulación: " : ""}${imported} identificador(es) importados.`);
  if (failed.length > 0) {
    console.error(`${failed.length} fila(s) con error:`);
    for (const line of failed) console.error(`  ${line}`);
    process.exitCode = 1;
  }
}

void main();
