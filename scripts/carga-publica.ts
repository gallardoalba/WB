/**
 * Prueba de carga de solo lectura contra una instancia de Wanderbibliothek.
 *
 *   npm run carga:publica -- --base-url http://localhost:3100 --duration 15 --concurrency 8
 *
 * Solo toca rutas públicas y de salud: no crea cuentas, no publica ejemplares y
 * no escribe en la base. Está pensada para staging o para una copia local, no
 * para lanzarla contra producción sin avisar.
 */
export type LoadSample = {
  path: string;
  ms: number;
  status: number;
  ok: boolean;
  rateLimited: boolean;
};

export type LoadOptions = {
  baseUrl: string;
  paths: string[];
  concurrency: number;
  durationMs: number;
  timeoutMs: number;
  maxP95Ms: number;
  maxErrorRate: number;
  maxRateLimitedRate: number;
};

export type LoadSummary = {
  total: number;
  ok: number;
  rateLimited: number;
  errors: number;
  errorRate: number;
  rateLimitedRate: number;
  requestsPerSecond: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
};

const DEFAULT_PATHS = [
  "/api/health",
  "/api/public/works?limit=50",
  "/api/public/export?format=json&limit=100",
  "/",
];

/** Percentil por rango más cercano; no interpola, que aquí sobra precisión. */
export function percentile(values: number[], percent: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1),
  );
  return sorted[index]!;
}

export function summarize(samples: LoadSample[], elapsedMs: number): LoadSummary {
  const total = samples.length;
  const ok = samples.filter((sample) => sample.ok).length;
  const rateLimited = samples.filter((sample) => sample.rateLimited).length;
  const errors = total - ok - rateLimited;
  const latencies = samples.map((sample) => sample.ms);
  return {
    total,
    ok,
    rateLimited,
    errors,
    errorRate: total === 0 ? 1 : errors / total,
    rateLimitedRate: total === 0 ? 0 : rateLimited / total,
    requestsPerSecond: elapsedMs > 0 ? total / (elapsedMs / 1_000) : 0,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    maxMs: latencies.reduce((max, value) => Math.max(max, value), 0),
  };
}

export function thresholdFailure(summary: LoadSummary, options: LoadOptions): string | null {
  if (summary.total === 0) return "no se completó ninguna petición.";
  if (summary.errorRate > options.maxErrorRate) {
    return `tasa de error ${(summary.errorRate * 100).toFixed(2)} % por encima del umbral.`;
  }
  if (summary.p95Ms > options.maxP95Ms) {
    return `p95 ${summary.p95Ms.toFixed(0)} ms por encima del umbral.`;
  }
  if (summary.rateLimitedRate > options.maxRateLimitedRate) {
    return `tasa de respuestas 429 ${(summary.rateLimitedRate * 100).toFixed(2)} % por encima del umbral.`;
  }
  return null;
}

export function parseArgs(argv: string[]): LoadOptions {
  const options: LoadOptions = {
    baseUrl: process.env.BASE_URL ?? "http://localhost:3000",
    paths: [],
    concurrency: 8,
    durationMs: 15_000,
    timeoutMs: 5_000,
    maxP95Ms: 1_500,
    maxErrorRate: 0.01,
    maxRateLimitedRate: 1,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    const value = argv[index + 1];
    const take = () => {
      if (!value) throw new Error(`${arg} necesita un valor.`);
      index += 1;
      return value;
    };
    if (arg === "--base-url") options.baseUrl = take();
    else if (arg === "--path") options.paths.push(take());
    else if (arg === "--concurrency") options.concurrency = Number(take());
    else if (arg === "--duration") options.durationMs = Number(take()) * 1_000;
    else if (arg === "--timeout") options.timeoutMs = Number(take());
    else if (arg === "--max-p95") options.maxP95Ms = Number(take());
    else if (arg === "--max-error-rate") options.maxErrorRate = Number(take());
    else if (arg === "--max-rate-limited") options.maxRateLimitedRate = Number(take());
    else if (arg === "--help" || arg === "-h") {
      throw new Error("uso: carga:publica --base-url URL [--path RUTA] [--duration SEGUNDOS] [--concurrency N] [--timeout MS] [--max-p95 MS] [--max-error-rate 0.01] [--max-rate-limited 1]");
    } else {
      throw new Error(`opción desconocida: ${arg}`);
    }
  }

  if (!/^https?:\/\//.test(options.baseUrl)) throw new Error("--base-url debe ser http o https.");
  if (!Number.isFinite(options.concurrency) || options.concurrency < 1) {
    throw new Error("--concurrency debe ser un entero positivo.");
  }
  if (!Number.isFinite(options.durationMs) || options.durationMs < 1_000) {
    throw new Error("--duration debe ser al menos 1 segundo.");
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 100) {
    throw new Error("--timeout debe ser al menos 100 ms.");
  }
  if (!Number.isFinite(options.maxP95Ms) || options.maxP95Ms < 1) {
    throw new Error("--max-p95 debe ser positivo.");
  }
  if (!Number.isFinite(options.maxErrorRate) || options.maxErrorRate < 0 || options.maxErrorRate > 1) {
    throw new Error("--max-error-rate debe estar entre 0 y 1.");
  }
  if (
    !Number.isFinite(options.maxRateLimitedRate) ||
    options.maxRateLimitedRate < 0 ||
    options.maxRateLimitedRate > 1
  ) {
    throw new Error("--max-rate-limited debe estar entre 0 y 1.");
  }
  if (options.paths.length === 0) options.paths = DEFAULT_PATHS;
  options.baseUrl = options.baseUrl.replace(/\/+$/, "");
  return options;
}

async function fetchOnce(
  baseUrl: string,
  path: string,
  timeoutMs: number,
): Promise<LoadSample> {
  const started = performance.now();
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "wanderbibliothek-carga/1.0" },
    });
    await response.arrayBuffer();
    return {
      path,
      ms: performance.now() - started,
      status: response.status,
      ok: response.status >= 200 && response.status < 400,
      rateLimited: response.status === 429,
    };
  } catch {
    return { path, ms: performance.now() - started, status: 0, ok: false, rateLimited: false };
  }
}

function printSummary(summary: LoadSummary, options: LoadOptions): void {
  console.log(
    `Peticiones: ${summary.total} · OK: ${summary.ok} · limitadas: ${summary.rateLimited} (${(summary.rateLimitedRate * 100).toFixed(2)} %) · errores: ${summary.errors} (${(summary.errorRate * 100).toFixed(2)} %)`,
  );
  console.log(
    `RPS: ${summary.requestsPerSecond.toFixed(1)} · p50: ${summary.p50Ms.toFixed(0)} ms · p95: ${summary.p95Ms.toFixed(0)} ms · p99: ${summary.p99Ms.toFixed(0)} ms · máx: ${summary.maxMs.toFixed(0)} ms`,
  );
  console.log(
    `Umbrales: p95 <= ${options.maxP95Ms} ms · error <= ${(options.maxErrorRate * 100).toFixed(2)} % · limitadas <= ${(options.maxRateLimitedRate * 100).toFixed(2)} %`,
  );
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  console.log(
    `Carga de lectura contra ${options.baseUrl} · ${options.concurrency} workers · ${(options.durationMs / 1_000).toFixed(0)} s`,
  );

  // Un fallo de warmup suele ser una URL mal puesta o un servidor sin build:
  // mejor decirlo antes de llenar la salida de errores repetidos.
  for (const path of options.paths) {
    const sample = await fetchOnce(options.baseUrl, path, options.timeoutMs);
    // Un 429 en warmup solo significa que la ventana de cuota venía gastada;
    // los workers lo contarán como respuesta limitada, no como fallo de red.
    if (!sample.ok && !sample.rateLimited) {
      throw new Error(`warmup falló en ${path} (HTTP ${sample.status}); revisa la URL y el servidor.`);
    }
  }

  const start = performance.now();
  const deadline = start + options.durationMs;
  const samples: LoadSample[] = [];
  let cursor = 0;

  await Promise.all(
    Array.from({ length: options.concurrency }, async () => {
      while (performance.now() < deadline) {
        const path = options.paths[cursor++ % options.paths.length]!;
        samples.push(await fetchOnce(options.baseUrl, path, options.timeoutMs));
      }
    }),
  );

  const summary = summarize(samples, performance.now() - start);
  printSummary(summary, options);
  console.log(`CARGA_RESULT=${JSON.stringify(summary)}`);

  const failure = thresholdFailure(summary, options);
  if (failure) throw new Error(failure);
}

if (process.argv[1]?.endsWith("carga-publica.ts")) {
  main().catch((error: unknown) => {
    console.error(`Carga fallida: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
