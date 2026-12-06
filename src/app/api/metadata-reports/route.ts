import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { createMetadataReport } from "@/lib/repo/metadata-reports";
import { metadataReportSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const POST = route(
  {
    auth: "user",
    body: metadataReportSchema,
    limit: { bucket: "metadata-report", by: "ip", limit: 10, windowMs: 24 * 60 * 60 * 1000 },
  },
  ({ user, body }) => {
    if (user.isAdmin) {
      throw new ApiError(403, "Las cuentas de administración no envían informes de metadatos.");
    }
    const report = createMetadataReport({
      bookId: body.bookId,
      reporterId: user.id,
      reason: body.reason,
      details: body.details,
    });
    return json({ report }, 201);
  },
);
