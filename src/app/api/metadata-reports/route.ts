import { json } from "@/lib/api";
import { createMetadataReport } from "@/lib/repo/metadata-reports";
import { metadataReportSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const POST = route(
  {
    auth: "optional",
    body: metadataReportSchema,
    limit: { bucket: "metadata-report", by: "ip", limit: 10, windowMs: 24 * 60 * 60 * 1000 },
  },
  ({ user, body }) => {
    const report = createMetadataReport({
      bookId: body.bookId,
      reporterId: user?.id ?? null,
      reason: body.reason,
      details: body.details,
    });
    return json({ report }, 201);
  },
);
