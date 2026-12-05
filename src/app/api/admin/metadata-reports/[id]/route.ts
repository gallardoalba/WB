import { json } from "@/lib/api";
import { resolveMetadataReport } from "@/lib/repo/metadata-reports";
import { metadataReportResolveSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const PATCH = route<typeof metadataReportResolveSchema, "admin", { id: string }>(
  {
    auth: "admin",
    body: metadataReportResolveSchema,
    limit: { bucket: "admin:metadata-report", limit: 60, windowMs: 60 * 60 * 1000 },
  },
  ({ user, params, body }) =>
    json({ report: resolveMetadataReport(params.id, user.id, body.status) }),
);
