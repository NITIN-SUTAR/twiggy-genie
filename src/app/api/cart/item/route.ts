import { unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { addToCart } from "@/lib/commerce-service";

/**
 * Direct cart quantity stepper. Accepts `{ dishId, quantity }` where quantity is a DELTA:
 * positive adds that many, and 0 or negative removes the dish entirely (addToCart deletes
 * on <= 0). Always returns 200 with the updated cart JSON on success (including after a
 * removal), so the sidebar stepper never hangs.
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
    // addToCart treats quantity as a delta and deletes when <= 0, returning the fresh cart.
    const summary = await addToCart(user.id, dishId, quantity);
    return Response.json(summary, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 400 });
  }
}
