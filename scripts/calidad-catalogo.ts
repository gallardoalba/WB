/**
 * Informe de calidad del catálogo y de búsquedas sin resultados.
 *
 *   npm run calidad:catalogo
 */
import { metadataQualityReport } from "../src/lib/repo/metadata-reports";
import { topSearchMisses } from "../src/lib/search-misses";

const report = metadataQualityReport();
const misses = topSearchMisses(20);
console.log(JSON.stringify({ calidad: report, busquedasSinResultados: misses }, null, 2));
