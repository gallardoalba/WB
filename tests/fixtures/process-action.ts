import { catalogParamsSchema } from "../../src/lib/validation";
import { resolveMetadataReport } from "../../src/lib/repo/metadata-reports";
import { subscribeNewsletter } from "../../src/lib/repo/newsletter";
import { createSavedSearch } from "../../src/lib/repo/saved-searches";

const [action, ...args] = process.argv.slice(2);

try {
  if (action === "newsletter-subscribe") {
    console.log(JSON.stringify({ ok: true, status: subscribeNewsletter(args[0]!) }));
  } else if (action === "metadata-resolve") {
    console.log(
      JSON.stringify({
        ok: true,
        report: resolveMetadataReport(args[0]!, args[1]!, "resolved").id,
      }),
    );
  } else if (action === "saved-search-create") {
    const query = catalogParamsSchema.parse({ category: "Concurrencia" });
    console.log(
      JSON.stringify({
        ok: true,
        search: createSavedSearch(args[0]!, { name: args[1]!, query }).id,
      }),
    );
  } else {
    throw new Error(`acción desconocida: ${action}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
