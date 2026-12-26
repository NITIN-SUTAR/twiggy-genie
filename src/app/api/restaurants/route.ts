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
  // Only include numeric filters when present AND positive; never send 0/NaN/empty.
  const rawMaxPrice = params.get("maxPrice");
  const maxPrice = rawMaxPrice !== null && rawMaxPrice !== "" && Number(rawMaxPrice) > 0 ? Number(rawMaxPrice) : undefined;
  const rawMinRating = params.get("minRating");
  const minRating = rawMinRating !== null && rawMinRating !== "" && Number(rawMinRating) > 0 ? Number(rawMinRating) : undefined;
  const rawMaxEta = params.get("maxEta");
  const maxEta = rawMaxEta !== null && rawMaxEta !== "" && Number(rawMaxEta) > 0 ? Number(rawMaxEta) : undefined;
  // vegOnly is on only when explicitly "true".
  const vegOnly = params.get("vegOnly") === "true" ? true : undefined;
  const rawSpice = params.get("spiceLevel");
  const spiceLevel = rawSpice === "mild" || rawSpice === "medium" || rawSpice === "spicy" ? rawSpice : undefined;

  const filters: SearchParams = { query, cuisine, vegOnly, spiceLevel, maxPrice, minRating, maxEta };

  try {
    const { results, hint } = await searchRestaurants(user.id, filters);
    return Response.json({ results, hint });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 500 });
  }
}
