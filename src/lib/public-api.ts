import { getPublicWork, listPublicWorks, publicWorkCount } from "./repo/public-works";
import { listBookContributors, listBookIdentifiers } from "./repo/identifiers";
import { siteUrl } from "./site";

export type PublicWorkSummary = {
  id: string;
  title: string;
  author: string;
  category: string;
  language: string;
  isbn: string | null;
  publisher: string | null;
  year: string | null;
  series: string | null;
  pages: number | null;
  copies: number;
  cities: { city: string; copies: number }[];
  url: string;
};

function workUrl(id: string): string {
  return `${siteUrl().replace(/\/+$/, "")}/werk/${id}`;
}

function summaryFromWork(work: NonNullable<ReturnType<typeof getPublicWork>>): PublicWorkSummary {
  return {
    id: work.id,
    title: work.title,
    author: work.author,
    category: work.category,
    language: work.language,
    isbn: work.isbn,
    publisher: work.publisher,
    year: work.year,
    series: work.series,
    pages: work.pages,
    copies: work.copies,
    cities: work.cities,
    url: workUrl(work.id),
  };
}

export function publicWorkSummary(id: string): PublicWorkSummary | null {
  const work = getPublicWork(id);
  // `getPublicWork` también resuelve libros sin ejemplares; la API pública solo
  // publica lo que está disponible en el catálogo.
  if (!work || work.copies === 0) return null;
  return summaryFromWork(work);
}

export function publicWorkDetail(id: string): (PublicWorkSummary & {
  identifiers: ReturnType<typeof listBookIdentifiers>;
  contributors: ReturnType<typeof listBookContributors>;
}) | null {
  const summary = publicWorkSummary(id);
  if (!summary) return null;
  return {
    ...summary,
    identifiers: listBookIdentifiers(summary.id),
    contributors: listBookContributors(summary.id),
  };
}

export function publicWorksPage(options: { limit?: number; offset?: number } = {}): {
  total: number;
  limit: number;
  offset: number;
  works: PublicWorkSummary[];
} {
  const requestedLimit = options.limit ?? 50;
  const requestedOffset = options.offset ?? 0;
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(100, Math.max(1, Math.trunc(requestedLimit)))
    : 50;
  const offset = Number.isFinite(requestedOffset)
    ? Math.max(0, Math.trunc(requestedOffset))
    : 0;
  const works = listPublicWorks({ limit, offset }).map(summaryFromWork);
  return { total: publicWorkCount(), limit, offset, works };
}

export function publicWorksAll(): { total: number; works: PublicWorkSummary[] } {
  const works = listPublicWorks().map(summaryFromWork);
  return { total: works.length, works };
}

export function publicWorksCsv(): string {
  const works = listPublicWorks();
  const header = [
    "id",
    "title",
    "author",
    "isbn",
    "category",
    "language",
    "publisher",
    "year",
    "copies",
    "cities",
    "url",
  ];
  const escape = (value: string | number | null | undefined) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = works.map((work) => [
    work.id,
    work.title,
    work.author,
    work.isbn,
    work.category,
    work.language,
    work.publisher,
    work.year,
    work.copies,
    work.cities.map((city) => `${city.city} (${city.copies})`).join("; "),
    workUrl(work.id),
  ]);
  return `${[header, ...rows].map((row) => row.map(escape).join(",")).join("\n")}\n`;
}

export const PUBLIC_OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "Wanderbibliothek public catalogue API",
    version: "1.0.0",
    description: "Solo lectura. No incluye datos personales ni permite mutaciones.",
  },
  servers: [{ url: siteUrl() }],
  paths: {
    "/api/public/works": {
      get: {
        summary: "Lista de obras públicas",
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          { name: "offset", in: "query", schema: { type: "integer", minimum: 0 } },
        ],
        responses: { "200": { description: "Lista paginada de obras" } },
      },
    },
    "/api/public/works/{id}": {
      get: {
        summary: "Detalle público de una obra",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Obra con identificadores y contribuyentes" },
          "404": { description: "Obra no encontrada" },
        },
      },
    },
    "/api/public/export": {
      get: {
        summary: "Exporta el catálogo en CSV o JSON",
        parameters: [
          { name: "format", in: "query", schema: { type: "string", enum: ["csv", "json"] } },
        ],
        responses: { "200": { description: "Catálogo exportado" } },
      },
    },
  },
} as const;
