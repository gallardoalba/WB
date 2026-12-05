/**
 * Informe de calidad del catálogo, sin escribir nada.
 *
 *   npm run calidad:catalogo
 */
import { metadataQualityReport } from "../src/lib/repo/metadata-reports";

const report = metadataQualityReport();
console.log(JSON.stringify(report, null, 2));
