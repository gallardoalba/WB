import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { duplicateCandidates, suggestTags } from "@/lib/repo/ai-suggestions";
import { route } from "@/lib/route";

export const GET = route({ auth: "admin" }, ({ request }) => {
  const bookId = new URL(request.url).searchParams.get("bookId");
  if (!bookId) throw new ApiError(422, "Falta el id de la obra.");
  return json({ candidates: duplicateCandidates(bookId), tags: suggestTags(bookId) });
});
