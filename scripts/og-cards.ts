/**
 * Genera por adelantado las tarjetas sociales de las obras.
 *
 *   npm run og:generate                 # todas las que falten o estén viejas
 *   npm run og:generate -- --force      # vuelve a pintarlas todas
 *   npm run og:generate -- --limit 20   # solo veinte por pasada
 *   npm run og:generate -- --book bok_x # una obra concreta
 *
 * El cron de mantenimiento llama a la misma función cada quince minutos; este
 * comando sirve para dejar el catálogo listo justo después de desplegar.
 */
import { ensureMissingOgCards, ensureOgCard } from "../src/lib/og-card";

function valueAfter(args: string[], flag: string): string | null {
  const index = args.indexOf(flag);
  if (index === -1) return null;
  return args[index + 1] ?? "";
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const rawLimit = valueAfter(args, "--limit");
  const limit = rawLimit === null ? Number.POSITIVE_INFINITY : Number(rawLimit);
  if (!(limit > 0)) {
    throw new Error("--limit necesita un número mayor que cero.");
  }

  const book = valueAfter(args, "--book");
  if (book !== null) {
    if (!book) throw new Error("--book necesita el id de una obra.");
    const generated = await ensureOgCard(book, { force });
    console.log(generated ? `Tarjeta generada para ${book}.` : `${book} ya tenía tarjeta.`);
    return;
  }

  const result = await ensureMissingOgCards({ limit, force });
  console.log(
    `${result.checked} obra(s) revisadas: ${result.generated} tarjeta(s) generadas, ` +
      `${result.failed} fallida(s), ${result.remaining} pendiente(s).`,
  );
  if (result.failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
