import { unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { addToCart } from "@/lib/commerce-service";

/**
 * Direct cart quantity stepper. Accepts `{ dishId, quantity }` where quantity is the
 * delta: positive adds that many, 0 or negative removes the dish. This is used by the
 * sidebar's `- 1 +` controls so users can change quantities without re-prompting Genie.
 */
export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  const body = await req.json().catch(() => null);
  const dishId = typeof body?.dishId === "string" ? body.dishId : "";
  const quantity = typeof body?.quantity === "number" ? body.quantity : NaN;

  if (!dishId || !Number.isFinite(quantity)) {
    return Response.json({ error: "dishId and a numeric quantity are required." }, { status: 400 });
  }

  try {
    const summary = await addToCart(user.id, dishId, quantity);
    return Response.json(summary);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 400 });
  }
}
