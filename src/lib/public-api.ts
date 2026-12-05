import { getPublicWork, listPublicWorksPage } from "./repo/public-works";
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
  const page = listPublicWorksPage({ limit, offset });
  return { total: page.total, limit, offset, works: page.works.map(summaryFromWork) };
}

/** Límites de la exportación: una página acotada, no el catálogo entero en RAM. */
export const PUBLIC_EXPORT_DEFAULT_LIMIT = 1_000;
export const PUBLIC_EXPORT_MAX_LIMIT = 5_000;

export function publicWorksExport(
  options: { limit?: number; offset?: number } = {},
): { total: number; limit: number; offset: number; works: PublicWorkSummary[] } {
  const requestedLimit = options.limit ?? PUBLIC_EXPORT_DEFAULT_LIMIT;
  const requestedOffset = options.offset ?? 0;
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(PUBLIC_EXPORT_MAX_LIMIT, Math.max(1, Math.trunc(requestedLimit)))
    : PUBLIC_EXPORT_DEFAULT_LIMIT;
  const offset = Number.isFinite(requestedOffset)
    ? Math.max(0, Math.trunc(requestedOffset))
    : 0;
  const page = listPublicWorksPage({ limit, offset });
  return { total: page.total, limit, offset, works: page.works.map(summaryFromWork) };
}

export function publicWorksCsv(works: PublicWorkSummary[]): string {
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
    // Neutraliza fórmulas de hoja de cálculo sin romper los valores que
    // empiezan por espacios y luego por =, +, - o @.
    const safe = /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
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

const PUBLIC_WORK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "title",
    "author",
    "category",
    "language",
    "isbn",
    "publisher",
    "year",
    "series",
    "pages",
    "copies",
    "cities",
    "url",
  ],
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    author: { type: "string" },
    category: { type: "string" },
    language: { type: "string" },
    isbn: { type: ["string", "null"] },
    publisher: { type: ["string", "null"] },
    year: { type: ["string", "null"] },
    series: { type: ["string", "null"] },
    pages: { type: ["integer", "null"] },
    copies: { type: "integer", minimum: 1 },
    cities: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["city", "copies"],
        properties: {
          city: { type: "string" },
          copies: { type: "integer", minimum: 1 },
        },
      },
    },
    url: { type: "string", format: "uri" },
  },
} as const;

const PUBLIC_IDENTIFIER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["id", "scheme", "value", "url", "source", "createdAt"],
  properties: {
    id: { type: "string" },
    scheme: {
      type: "string",
      enum: ["isbn", "wikidata", "gnd", "orcid", "isni", "oclc", "doi", "url"],
    },
    value: { type: "string" },
    url: { type: ["string", "null"], format: "uri" },
    source: { type: ["string", "null"] },
    createdAt: { type: "string", format: "date-time" },
  },
} as const;

const PUBLIC_CONTRIBUTOR_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["entityId", "kind", "name", "role", "position", "wikidataId", "gndId", "orcid", "isni"],
  properties: {
    entityId: { type: "string" },
    kind: { type: "string" },
    name: { type: "string" },
    role: { type: "string" },
    position: { type: "integer" },
    wikidataId: { type: ["string", "null"] },
    gndId: { type: ["string", "null"] },
    orcid: { type: ["string", "null"] },
    isni: { type: ["string", "null"] },
  },
} as const;

const PAGINATED_WORKS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["total", "limit", "offset", "works"],
  properties: {
    total: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1 },
    offset: { type: "integer", minimum: 0 },
    works: { type: "array", items: { $ref: "#/components/schemas/PublicWorkSummary" } },
  },
} as const;

const ERROR_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["error"],
  properties: {
    error: { type: "string" },
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          message: { type: "string" },
        },
      },
    },
    reference: { type: "string" },
  },
} as const;

const LIMIT_PARAMETER = {
  name: "limit",
  in: "query",
  required: false,
  description: "Máximo de obras devueltas.",
  schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
} as const;

const OFFSET_PARAMETER = {
  name: "offset",
  in: "query",
  required: false,
  description: "Obras que se saltan antes de empezar la página.",
  schema: { type: "integer", minimum: 0, default: 0 },
} as const;

export const PUBLIC_OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "Wanderbibliothek public catalogue API",
    version: "1.0.0",
    description:
      "Solo lectura. No incluye datos personales ni permite mutaciones. Los cambios de contrato se anuncian en «Novedades».",
  },
  servers: [{ url: siteUrl() }],
  paths: {
    "/api/public/works": {
      get: {
        summary: "Lista de obras públicas",
        parameters: [LIMIT_PARAMETER, OFFSET_PARAMETER],
        responses: {
          "200": {
            description: "Lista paginada de obras",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PaginatedWorks" },
              },
            },
          },
          "429": {
            description: "Demasiadas peticiones",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
        },
      },
    },
    "/api/public/works/{id}": {
      get: {
        summary: "Detalle público de una obra",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Obra con identificadores y contribuyentes",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PublicWorkDetail" },
              },
            },
          },
          "404": {
            description: "Obra no encontrada o sin ejemplares",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
          "429": {
            description: "Demasiadas peticiones",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
        },
      },
    },
    "/api/public/export": {
      get: {
        summary: "Exporta una página del catálogo en CSV o JSON",
        parameters: [
          {
            name: "format",
            in: "query",
            schema: { type: "string", enum: ["csv", "json"], default: "json" },
          },
          {
            name: "limit",
            in: "query",
            description: "Máximo de obras por exportación.",
            schema: {
              type: "integer",
              minimum: 1,
              maximum: PUBLIC_EXPORT_MAX_LIMIT,
              default: PUBLIC_EXPORT_DEFAULT_LIMIT,
            },
          },
          OFFSET_PARAMETER,
        ],
        responses: {
          "200": {
            description: "Página del catálogo exportada",
            headers: {
              "X-Total-Count": {
                description: "Total de obras públicas en el catálogo.",
                schema: { type: "integer" },
              },
              "X-Limit": {
                description: "Límite aplicado a esta respuesta.",
                schema: { type: "integer" },
              },
              "X-Offset": {
                description: "Desplazamiento aplicado a esta respuesta.",
                schema: { type: "integer" },
              },
            },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PaginatedWorks" },
              },
              "text/csv": { schema: { type: "string" } },
            },
          },
          "429": {
            description: "Demasiadas peticiones",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      PublicWorkSummary: PUBLIC_WORK_SCHEMA,
      PublicIdentifier: PUBLIC_IDENTIFIER_SCHEMA,
      PublicContributor: PUBLIC_CONTRIBUTOR_SCHEMA,
      PublicWorkDetail: {
        allOf: [
          { $ref: "#/components/schemas/PublicWorkSummary" },
          {
            type: "object",
            required: ["identifiers", "contributors"],
            properties: {
              identifiers: {
                type: "array",
                items: { $ref: "#/components/schemas/PublicIdentifier" },
              },
              contributors: {
                type: "array",
                items: { $ref: "#/components/schemas/PublicContributor" },
              },
            },
          },
        ],
      },
      PaginatedWorks: PAGINATED_WORKS_SCHEMA,
      Error: ERROR_SCHEMA,
    },
  },
} as const;
