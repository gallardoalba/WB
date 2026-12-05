import { ApiError } from "@/lib/errors";
import {
  citationContentType,
  citationExtension,
  citationRecord,
  formatCitation,
  CITATION_FORMATS,
  type CitationFormat,
} from "@/lib/citation";
import { listBookContributors, listBookIdentifiers } from "@/lib/repo/identifiers";
import { getPublicWork } from "@/lib/repo/public-works";
import { route } from "@/lib/route";
import { siteUrl } from "@/lib/site";

function parseFormat(value: string | null): CitationFormat {
  const format = value ?? "ris";
  if (!(CITATION_FORMATS as readonly string[]).includes(format)) {
    throw new ApiError(422, "El formato de cita no es válido.");
  }
  return format as CitationFormat;
}

export const GET = route<undefined, "none", { id: string }>(
  { auth: "none", limit: { bucket: "citation", by: "ip", limit: 120, windowMs: 60_000 } },
  ({ request, params }) => {
    const work = getPublicWork(params.id);
    if (!work) throw new ApiError(404, "Esa obra no existe.");

    const format = parseFormat(new URL(request.url).searchParams.get("format"));
    const contributors = listBookContributors(work.id)
      .filter((contributor) => contributor.role === "author" || contributor.role === "editor")
      .map((contributor) => contributor.name);
    const identifiers = listBookIdentifiers(work.id);
    const isbn =
      identifiers.find((identifier) => identifier.scheme === "isbn")?.value ?? work.isbn;

    const record = citationRecord({
      title: work.title,
      author: work.author,
      authors: contributors,
      publisher: work.publisher,
      year: work.year,
      isbn,
      url: `${siteUrl().replace(/\/+$/, "")}/werk/${work.id}`,
      language: work.language,
      accessed: new Date().toISOString().slice(0, 10),
    });
    const body = formatCitation(record, format);
    return new Response(body, {
      headers: {
        "content-type": citationContentType(format),
        "content-disposition": `attachment; filename="werk-${work.id}.${citationExtension(format)}"`,
        "cache-control": "public, max-age=3600",
      },
    });
  },
);
