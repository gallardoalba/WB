import { json } from "@/lib/api";
import { listMetadataReports } from "@/lib/repo/metadata-reports";
import { route } from "@/lib/route";

export const GET = route({ auth: "admin" }, ({ request }) => {
  const status = new URL(request.url).searchParams.get("status") ?? "open";
  return json({ reports: listMetadataReports(status === "all" ? "open" : status) });
});
