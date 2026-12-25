import { unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { searchRestaurants, type SearchParams } from "@/lib/commerce-service";

/** Lightweight discovery endpoint for the Explore tab: safe restaurants + sample dishes. */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  const params = new URL(req.url).searchParams;
  const query = params.get("query") ?? undefined;
  const cuisine = params.get("cuisine") ?? undefined;
  const vegOnly = params.get("vegOnly") === "1";
  const spiceLevel = params.get("spiceLevel") ?? undefined;

  const filters: SearchParams = { query, cuisine, vegOnly };
  if (spiceLevel === "mild" || spiceLevel === "medium" || spiceLevel === "spicy") {
    filters.spiceLevel = spiceLevel;
  }

  try {
    const { results, hint } = await searchRestaurants(user.id, filters);
    return Response.json({ results, hint });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 500 });
  }
}
