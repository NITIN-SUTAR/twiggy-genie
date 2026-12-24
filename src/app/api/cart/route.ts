import { unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { clearCart, viewCart } from "@/lib/commerce-service";

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();
  return Response.json(await viewCart(user.id));
}

export async function DELETE(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();
  return Response.json(await clearCart(user.id));
}
